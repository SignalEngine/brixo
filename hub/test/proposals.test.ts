import { describe, it, expect } from 'vitest'
import type { Proposal } from '../src/ai.js'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { ingestText } from '../src/ingest.js'
import { ALREADY_DONE, EXPIRED, TIME_PASSED, runProposal, saveProposals } from '../src/proposals.js'
import { createStore } from '../src/store.js'
import { addMemory, allMemory } from '../src/turns.js'
import { fakeAi } from './fakes.js'

const AT = '2026-10-29T10:00:00.000Z'
const store = () => createStore(openDb(':memory:'))
const rows = (s: ReturnType<typeof store>, table: string) => s.db.prepare(`SELECT * FROM ${table} ORDER BY id`).all() as any[]
const TASK: Proposal = { type: 'task', title: 'buy magnesium', side: 'life', lane: null }
const REM: Proposal = { type: 'reminder', text: 'weigh in', side: 'life', lane: null, kind: 'ping', at: '2026-10-30 07:00', repeat: null }

describe('proposals', () => {
  it('labels: task and reminder', () => {
    const s = store()
    const [t, r, rep] = saveProposals(s, [TASK, REM, { ...REM, at: null, repeat: { days: ['mon', 'fri'], time: '07:00' } }], AT)
    expect(t.label).toBe('Add task: buy magnesium')
    expect(r.label).toMatch(/^Remind me: .*07:00 — weigh in$/)
    expect(rep.label).toBe('Remind me: Mon, Fri 07:00 — weigh in')
  })

  it('runs once: second run is "Already done." and creates nothing more', () => {
    const s = store()
    const [p] = saveProposals(s, [TASK], AT)
    const first = runProposal(s, p.id, AT)
    expect(first).toMatchObject({ status: 'ok', reply: 'Task: buy magnesium (life)', entryKeys: [expect.stringMatching(/^task_\d+$/)] })
    expect(runProposal(s, p.id, AT)).toEqual({ status: 'done', reply: ALREADY_DONE })
    expect(s.listTasks()).toHaveLength(1)
  })

  it('a one-off reminder tapped after its time is refused and creates nothing', () => {
    const s = store()
    const [p] = saveProposals(s, [{ ...REM, at: '2026-10-29 10:30' }], AT)
    expect(runProposal(s, p.id, '2026-10-29T10:31:00.000Z')).toEqual({ status: 'expired', reply: TIME_PASSED })
    expect(rows(s, 'reminders')).toHaveLength(0)
  })

  it('older than 24 h expires and creates nothing; unknown id is missing', () => {
    const s = store()
    const [p] = saveProposals(s, [TASK], AT)
    expect(runProposal(s, p.id, '2026-10-30T10:00:01.000Z')).toEqual({ status: 'expired', reply: EXPIRED })
    expect(runProposal(s, p.id, '2026-10-30T10:00:00.000Z').status).toBe('ok') // exactly 24 h still runs
    expect(s.listTasks()).toHaveLength(1)
    expect(runProposal(s, 999, AT).status).toBe('missing')
  })

  it('creates the same rows as the typed equivalent (task and reminder)', async () => {
    const typed = store(), proposed = store()
    const r = await ingestText(typed, fakeAi({ actions: [TASK, REM] }), 'x', AT)
    const [a, b] = saveProposals(proposed, [TASK, REM], AT)
    const ra = runProposal(proposed, a.id, AT), rb = runProposal(proposed, b.id, AT)
    const strip = (rows: any[]) => rows.map(({ id: _i, created_at: _c, ...x }) => x)
    expect(strip(rows(proposed, 'tasks'))).toEqual(strip(rows(typed, 'tasks')))
    expect(strip(rows(proposed, 'reminders'))).toEqual(strip(rows(typed, 'reminders')))
    expect(rows(proposed, 'xp_events')).toEqual(rows(typed, 'xp_events'))
    expect([...('entryKeys' in ra ? ra.entryKeys : []), ...('entryKeys' in rb ? rb.entryKeys : [])]).toEqual(r.entryKeys)
  })

  it('remember: labelled "Remember: …" (cut to fit a key); a tap adds the fact with key memory:<id>', () => {
    const s = store()
    const [short, long] = saveProposals(s, [{ type: 'remember', text: 'Robin is 52' }, { type: 'remember', text: 'Robin hates mushrooms and never wants them in meal ideas at all' }], AT)
    expect(short.label).toBe('Remember: Robin is 52')
    expect(long.label).toMatch(/^Remember: Robin hates mushrooms/)
    expect(long.label.length).toBeLessThanOrEqual(60)
    expect(runProposal(s, short.id, AT)).toEqual({ status: 'ok', reply: 'Remembered: Robin is 52', entryKeys: ['memory:1'] })
    expect(allMemory(s.db).map((m) => m.text)).toEqual(['Robin is 52'])
    expect(runProposal(s, short.id, AT)).toEqual({ status: 'done', reply: ALREADY_DONE })
  })

  it('remember: a tap after the fact is already kept says so and adds no second row', () => {
    const s = store()
    const [p] = saveProposals(s, [{ type: 'remember', text: 'Robin is 52' }], AT)
    addMemory(s.db, 'robin is 52.', AT)
    expect(runProposal(s, p.id, AT)).toEqual({ status: 'ok', reply: 'Already remembered.', entryKeys: [] })
    expect(allMemory(s.db)).toHaveLength(1)
  })

  it('API: capture result carries proposals; run -> 200, again -> 409, expired -> 410, unknown -> 404', async () => {
    const db = openDb(':memory:')
    const ai = fakeAi({ actions: [{ type: 'question', text: 'q' }], answer: async () => ({ answer: 'a', sources: [], proposals: [TASK, REM] }) })
    const app = createApi(db, { ai })
    const post = (path: string, body: unknown = {}) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const cap = await (await post('/api/capture', { text: 'q' })).json()
    expect(cap.proposals).toEqual([{ id: 1, label: 'Add task: buy magnesium' }, { id: 2, label: expect.stringContaining('Remind me:') }])
    const ok = await post('/api/proposals/1/run')
    expect(ok.status).toBe(200)
    expect(await ok.json()).toMatchObject({ reply: 'Task: buy magnesium (life)', entryKeys: [expect.stringMatching(/^task_/)] })
    expect((await post('/api/proposals/1/run')).status).toBe(409)
    db.prepare("UPDATE proposals SET created_at = '2020-01-01T00:00:00.000Z' WHERE id = 2").run()
    expect((await post('/api/proposals/2/run')).status).toBe(410)
    expect((await post('/api/proposals/99/run')).status).toBe(404)
  })
})
