import { describe, expect, it, vi } from 'vitest'
import { openDb } from '../src/db.js'
import { ingestPhotos, ingestText } from '../src/ingest.js'
import { startSession, type Exec } from '../src/stack.js'
import { createStore } from '../src/store.js'
import { fakeAi } from './fakes.js'

const AT = '2026-12-19T06:10:00.000Z'
const RAW = 'Start a new session to research and find the best heat protection and curls holding spray. The two suggestions are https://amzn.eu/d/05nXzrzO https://amzn.eu/d/01sEYRHv , she has long hair and we dont want it damaged but needs to hold girls professionally. Find the best products possible via the research tools and avaliable to buy in uk before Xmas make me an artifact comparing the best .'
const INTERPRETATION = 'Research the best heat protection and curl-holding spray, available in the UK before Christmas.'
const KEYWORDS = {
  product: 'ghd Curly Ever After real reviews',
  experience: "curls won't hold long hair",
  drawback: 'heat protectant crunchy sticky waste of money',
  sources: 'Reddit discussions and independent testers',
  range: 'All-time Reddit for evergreen product opinions',
}

function fixture() {
  const store = createStore(openDb(':memory:'))
  const prompts: string[] = []
  const previews: string[] = []
  const exec: Exec = async (_command, args) => {
    if (args[0] === 'agent' && args[1] === 'list') return JSON.stringify({ result: { agents: [{ name: 'brixo-1', pane_id: 'w1:p2', cwd: '/root/project', agent_status: 'working' }] } })
    if (args[0] === 'workspace') return JSON.stringify({ result: { workspaces: [{ label: 'Brixo', workspace_id: 'w1' }] } })
    if (args[0] === 'tab') return JSON.stringify({ result: { root_pane: { pane_id: 'w1:p2' } } })
    if (args[0] === 'agent' && args[1] === 'prompt') {
      const row = store.db.prepare("SELECT text FROM lily_turns WHERE text LIKE '%research keywords%' LIMIT 1").get() as { text: string } | undefined
      if (row) previews.push(row.text)
      prompts.push(args[3])
    }
    return '{}'
  }
  return { store, exec, prompts, previews }
}

describe('product research preview', () => {
  it('replays the curl-spray request with verbatim source and a preview before the prompt', async () => {
    const r = fixture()
    const researchKeywords = vi.fn(async () => KEYWORDS)
    const ai = fakeAi({ actions: [{ type: 'stack_start', text: INTERPRETATION, project: null, isNew: true, productResearch: true }], researchKeywords })
    const photo = { jpeg: Buffer.from([1]), photoPath: '/scratch/photo.jpg' }
    const deps = { allowStack: true, source: 'app' as const, stack: { exec: r.exec, copyPhotos: (_cwd: string, paths: string[]) => paths.map(() => '/scratch/vault/screenshots/photo.jpg') } }
    await ingestPhotos(r.store, fakeAi({ understandPhoto: async () => ({ isFood: false, meal: null, description: 'Photo context' }) }), [photo], undefined, AT, deps)
    const result = await ingestText(r.store, ai, RAW, AT, null, deps)
    expect(result.entryKeys).toEqual(['session:1'])
    await vi.waitFor(() => expect(r.prompts).toHaveLength(1))
    expect(r.previews).toHaveLength(1)
    expect(r.previews[0]).toContain("curls won't hold long hair")
    expect(r.prompts[0]).toContain(RAW)
    expect(r.prompts[0]).toContain(INTERPRETATION)
    expect(r.prompts[0]).toContain(KEYWORDS.drawback)
    expect(r.prompts[0]).toContain('/scratch/vault/screenshots/photo.jpg')
    expect(researchKeywords).toHaveBeenCalledExactlyOnceWith({ message: RAW, interpretation: INTERPRETATION, hasAttachments: true })
    const correction = 'Include a search for whether it leaves residue.'
    await ingestText(r.store, fakeAi({ actions: [{ type: 'stack_tell', target: 'brixo-1', text: correction }] }),
      `Tell brixo-1: ${correction}`, AT, null, deps)
    await vi.waitFor(() => expect(r.prompts).toEqual([expect.any(String), correction]))
    expect(r.store.db.prepare('select count(*) as count from lily_sessions').get()).toEqual({ count: 1 })
  })

  it('stops before the first prompt and reports a preview write failure', async () => {
    const r = fixture()
    const send = vi.fn(async () => {})
    r.store.db.exec(`CREATE TRIGGER reject_preview BEFORE INSERT ON lily_turns
      WHEN NEW.text LIKE '%research keywords%' BEGIN SELECT RAISE(FAIL, 'test preview failure'); END`)
    const result = startSession({ store: r.store, exec: r.exec, send, researchKeywords: async () => KEYWORDS },
      { text: INTERPRETATION, originalText: RAW, project: null, isNew: true, at: AT, productResearch: true })
    await result.launch
    expect(r.prompts).toEqual([])
    expect(send).toHaveBeenCalledWith(expect.stringContaining('posting the research keyword preview'))
    expect(r.store.db.prepare('select status from lily_sessions').get()).toEqual({ status: 'failed' })
  })

  it('rejects a generic-only plan without sending the first session prompt', async () => {
    const r = fixture()
    const generic = 'best heat protectant spray'
    const result = startSession({ store: r.store, exec: r.exec, researchKeywords: async () => ({ ...KEYWORDS, product: generic, experience: generic, drawback: generic }) },
      { text: INTERPRETATION, originalText: RAW, project: null, isNew: true, at: AT, productResearch: true })
    await result.launch
    expect(r.prompts).toEqual([])
    expect(r.store.db.prepare('select status from lily_sessions').get()).toEqual({ status: 'failed' })
  })
})
