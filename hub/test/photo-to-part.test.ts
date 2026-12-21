import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { openDb } from '../src/db.js'
import { ingestPhoto, ingestPhotos, ingestText, ingestVideo } from '../src/ingest.js'
import { copyIntoSession, STACK_DENIED, type Exec } from '../src/stack.js'
import { addTurn } from '../src/turns.js'
import { createStore } from '../src/store.js'
import { fakeAi } from './fakes.js'

// The engineering project folder the code opens parts in (hub/src/stack.ts ENGINEERING_PROJECT). An empty one is made when the machine has none, and removed after.
const PROJECT = `${homedir()}/parts`
const madeProject = !existsSync(PROJECT)
if (madeProject) mkdirSync(PROJECT)
afterAll(() => { if (madeProject) rmSync(PROJECT, { recursive: true, force: true }) })
const AT = '2026-12-18T21:40:00.000Z'
const BEFORE = '2026-12-18T21:39:00.000Z'
const WORDS = 'Make a part for this. A cable clip for the edge of the desk.'
const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'brixo-photo-to-part-'))
  dirs.push(dir)
  const vault = join(dir, 'project')
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]) // a stand-in picture: the AI is faked
  const makePhoto = (name: string) => {
    const photoPath = join(dir, name)
    writeFileSync(photoPath, jpeg)
    return { jpeg, photoPath }
  }
  const store = createStore(openDb(':memory:'))
  const ai = fakeAi({ understandPhoto: async () => ({ isFood: false, meal: null, description: 'A desk' }) })
  const commands: string[][] = []
  const agents: { name: string; pane_id: string; cwd: string; agent_status: string }[] = []
  const exec: Exec = async (_cmd, args) => {
    commands.push([...args])
    if (args[0] === 'workspace') return JSON.stringify({ result: { workspaces: [{ label: 'Brixo', workspace_id: 'w1' }] } })
    if (args[0] === 'tab') return JSON.stringify({ result: { root_pane: { pane_id: 'w1:p2' } } })
    if (args[0] === 'agent' && args[1] === 'list') return JSON.stringify({ result: { agents } })
    return '{}'
  }
  const copyPhotos = vi.fn((_cwd: string, paths: string[]) => copyIntoSession(vault, paths))
  return { store, ai, agents, commands, copyPhotos, makePhoto, vault, deps: { allowStack: true, stack: { exec, copyPhotos } } }
}

describe('photo-to-part', () => {
  it('opens a new session in the existing project with only the attached photo and exact request', async () => {
    const r = setup()
    const old = r.makePhoto('old.jpg')
    const photo = r.makePhoto('clip.jpg')
    await ingestPhoto(r.store, r.ai, old.jpeg, undefined, old.photoPath, BEFORE, r.deps)
    r.store.db.prepare("INSERT INTO lily_sessions (name, pane, cwd, text, status, started_at) VALUES ('brixo-1','w1:p1',?,'another part','running',?)").run(PROJECT, BEFORE)
    const result = await ingestPhotos(r.store, r.ai, [photo], WORDS, AT, r.deps)
    expect(result.entryKeys).toContain('session:2')
    await vi.waitFor(() => expect(r.commands.filter(c => c[0] === 'agent' && c[1] === 'prompt')).toHaveLength(1))
    expect(r.commands.find(c => c[0] === 'tab')).toContain(PROJECT)
    expect(r.copyPhotos).toHaveBeenCalledExactlyOnceWith(PROJECT, [photo.photoPath])
    const prompt = r.commands.find(c => c[0] === 'agent' && c[1] === 'prompt')![3]
    for (const phrase of [WORDS, 'print-engineer', 'model-forge', 'models/proven-parts/', 'vault/screenshots/clip.jpg']) expect(prompt).toContain(phrase)
    expect(readFileSync(join(r.vault, 'vault/screenshots/clip.jpg'))).toEqual(photo.jpeg)
    r.agents.push({ name: 'brixo-2', pane_id: 'w1:p2', cwd: PROJECT, agent_status: 'working' })
    const followUp = 'Make the clip 20 millimetres wide.'
    const tell = fakeAi({ actions: [{ type: 'stack_tell', target: 'brixo-2', text: followUp, withMedia: false }] })
    await ingestText(r.store, tell, `Tell brixo-2: ${followUp}`, AT, null, r.deps)
    await vi.waitFor(() => expect(r.commands).toContainEqual(['agent', 'prompt', 'w1:p2', followUp]))
    expect(r.commands.filter(c => c[0] === 'tab')).toHaveLength(1)
  })

  it.each([
    'Hey Brixo. Make a part for this.',
    'Hey, Brixo, make a part for this.',
    'Brixo! Make a part for this',
    'Make a 3D part for this',
    'Can you please make a part for this?',
    'Please can you make a part for this',
    'Make a part for this - a clip',
    'Make a part for this; a clip',
    'Make a part for this\na clip for the edge of the desk',
  ])('routes the direct wording %s', async text => {
    const r = setup()
    const result = await ingestPhotos(r.store, r.ai, [r.makePhoto('desk.jpg')], text, AT, r.deps)
    expect(result.entryKeys).toContain('session:1')
    await vi.waitFor(() => expect(r.commands.find(c => c[0] === 'agent' && c[1] === 'prompt')?.[3]).toContain(text))
  })

  it.each(['no, forget it', 'Actually forget it', 'actually no', 'Wait, stop', 'Do not start it', 'Cancel', 'Never mind that', 'Stop please', "no, don't", 'Forget it, thanks', 'A clip for the desk actually forget it', 'A clip for the desk. Actually no', 'A clip for the desk. Actually, cancel', 'No', 'Oh, never mind', 'Sorry, forget it', "Don't bother"])(
    'does not open a session after a final cancellation: %s', async cancellation => {
      const r = setup()
      const result = await ingestPhotos(r.store, r.ai, [r.makePhoto('desk.jpg')], `Make a part for this. ${cancellation}.`, AT, r.deps)
      expect(result.entryKeys).not.toContain('session:1')
      expect(r.commands).toEqual([])
    },
  )

  it.each(['never mind', 'forget it', 'actually no', 'actually, never mind', 'no, stop', 'cancel that', 'wait, stop'])(
    'does not launch if the request is cancelled immediately after a comma: %s', async cancellation => {
      const r = setup()
      const result = await ingestPhotos(r.store, r.ai, [r.makePhoto('desk.jpg')], `Make a part for this, ${cancellation}.`, AT, r.deps)
      expect(result.entryKeys).not.toContain('session:1')
      expect(r.commands).toEqual([])
    },
  )

  it.each(["Don't make it too thick", 'Never mind the scratches on the left', 'It needs an end-stop', 'I want a door-stop', 'Does it need screws? No', 'Buttons: play, pause, stop', 'Labels: OK, cancel', 'Labels: play - pause - stop', 'Labels: play\npause\nstop'])(
    'keeps this design constraint: %s', async constraint => {
      const r = setup()
      const result = await ingestPhotos(r.store, r.ai, [r.makePhoto('desk.jpg')], `Make a part for this. ${constraint}.`, AT, r.deps)
      expect(result.entryKeys).toContain('session:1')
      await vi.waitFor(() => expect(r.commands.some(c => c[3]?.includes(constraint))).toBe(true))
    },
  )

  it.each([false, true])('uses only the explicitly replied-to photo, forwarded = %s', async forwarded => {
    const r = setup()
    const old = r.makePhoto('old.jpg'), newer = r.makePhoto('new.jpg')
    const oldTurn = await ingestPhotos(r.store, r.ai, [old], undefined, '2026-12-18T21:00:00.000Z', { ...r.deps, source: 'app', forwarded })
    await ingestPhotos(r.store, r.ai, [newer], undefined, BEFORE, { ...r.deps, source: 'app' })
    const replyTo = oldTurn.entryKeys.map(key => ({ key, label: 'photo' }))
    const result = await ingestText(r.store, r.ai, WORDS, AT, replyTo, { ...r.deps, source: 'app' })
    if (forwarded) {
      expect(result.entryKeys).toEqual([])
      expect(r.commands).toEqual([])
    } else {
      expect(result.entryKeys).toEqual(['session:1'])
      expect(r.copyPhotos).toHaveBeenCalledExactlyOnceWith(PROJECT, [old.photoPath])
      await vi.waitFor(() => expect(r.commands.some(c => c[1] === 'prompt')).toBe(true))
    }
  })

  it('routes a natural caption once and retains the exact words', async () => {
    const r = setup()
    const door = r.makePhoto('door.jpg')
    const text = 'i want to make something that will hold this cable , lets make something '
    const partIntent = vi.fn(async () => 'design' as const)
    const result = await ingestPhotos(r.store, { ...r.ai, partIntent }, [door], text, AT, r.deps)
    expect(partIntent).toHaveBeenCalledExactlyOnceWith(text)
    expect(result.entryKeys).toContain('session:1')
    expect(r.copyPhotos).toHaveBeenCalledExactlyOnceWith(PROJECT, [door.photoPath])
    await vi.waitFor(() => expect(r.commands.find(c => c[0] === 'agent' && c[1] === 'prompt')?.[3]).toContain(text))
  })

  it('routes a spoken design request only with the owner’s confirmation', async () => {
    const r = setup()
    const door = r.makePhoto('door.jpg')
    await ingestPhotos(r.store, r.ai, [door], undefined, BEFORE, { ...r.deps, source: 'app' })
    const partIntent = vi.fn(async () => 'design' as const)
    const confirmStack = vi.fn(async () => false)
    const text = 'Can we design something to pull this door shut?'
    const result = await ingestText(r.store, { ...r.ai, partIntent }, text, AT, null, { ...r.deps, source: 'talk', confirmStack })
    expect(partIntent).toHaveBeenCalledExactlyOnceWith(text)
    expect(confirmStack).toHaveBeenCalledOnce()
    expect(result.entryKeys).toEqual([])
    expect(r.commands).toEqual([])
  })

  it.each([
    ['Where can I buy a closer for this door?', 'other'],
    ['Let’s design a closer for this door. Actually, forget it.', 'cancel'],
  ] as const)('does not open a session for %s', async (text, intent) => {
    const r = setup()
    const partIntent = vi.fn(async () => intent)
    await ingestPhotos(r.store, { ...r.ai, partIntent }, [r.makePhoto('door.jpg')], text, AT, r.deps)
    expect(partIntent).toHaveBeenCalledExactlyOnceWith(text)
    expect(r.commands).toEqual([])
  })

  it('asks which photo for natural design requests with multiple attachments', async () => {
    const r = setup()
    const partIntent = vi.fn(async () => 'design' as const)
    const result = await ingestPhotos(r.store, { ...r.ai, partIntent }, [r.makePhoto('door-a.jpg'), r.makePhoto('door-b.jpg')],
      'Can we design something to pull this door shut?', AT, r.deps)
    expect(result.reply).toMatch(/one photo/i)
    expect(r.commands).toEqual([])
  })

  it('does not classify a forwarded caption as an engineering request', async () => {
    const r = setup()
    const partIntent = vi.fn(async () => 'design' as const)
    await ingestPhotos(r.store, { ...r.ai, partIntent }, [r.makePhoto('door.jpg')],
      'Can we design something to pull this door shut?', AT, { ...r.deps, forwarded: true, allowStack: false })
    expect(partIntent).not.toHaveBeenCalled()
    expect(r.commands).toEqual([])
  })

  it('uses the single recent owner photo on voice and asks before launching', async () => {
    const r = setup()
    const p = r.makePhoto('desk.jpg')
    await ingestPhotos(r.store, r.ai, [p], undefined, BEFORE, { ...r.deps, source: 'app' })
    const confirmStack = vi.fn(async () => true)
    const result = await ingestText(r.store, r.ai, WORDS, AT, [{ key: 'item:1', label: 'Previously saved link' }], { ...r.deps, source: 'talk', confirmStack })
    expect(confirmStack).toHaveBeenCalledOnce()
    expect(result.entryKeys).toEqual(['session:1'])
    await vi.waitFor(() => expect(r.copyPhotos).toHaveBeenCalledExactlyOnceWith(PROJECT, [p.photoPath]))
  })

  it('does not use a different photo for a reply with no photo context', async () => {
    const r = setup()
    await ingestPhotos(r.store, r.ai, [r.makePhoto('desk.jpg')], undefined, BEFORE, { ...r.deps, source: 'app' })
    const result = await ingestText(r.store, r.ai, WORDS, AT, null, { ...r.deps, source: 'telegram', replyToTelegramMessage: true })
    expect(result.reply).toMatch(/send.*photo/i)
    expect(r.commands).toEqual([])
  })

  it('requires spoken confirmation even if the desk camera supplies a photo', async () => {
    const r = setup()
    const result = await ingestPhotos(r.store, r.ai, [r.makePhoto('desk.jpg')], WORDS, AT, { ...r.deps, source: 'talk' })
    expect(result.reply).toMatch(/confirm/i)
    expect(r.commands).toEqual([])
  })

  it('does not pick an older photo while a newer upload is processing', async () => {
    const r = setup()
    const old = r.makePhoto('old.jpg'), next = r.makePhoto('new.jpg')
    await ingestPhotos(r.store, r.ai, [old], undefined, BEFORE, { ...r.deps, source: 'app' })
    addTurn(r.store.db, { at: AT, source: 'app', who: 'james', text: '[sent a photo]', media: [{ path: next.photoPath, kind: 'photo', name: 'new.jpg' }] })
    const result = await ingestText(r.store, r.ai, WORDS, AT, null, r.deps)
    expect(result.reply).toMatch(/one photo/i)
    expect(r.commands).toEqual([])
  })

  it('uses the specific owner photo from a Telegram reply', async () => {
    const r = setup()
    const old = r.makePhoto('old.jpg'), next = r.makePhoto('new.jpg')
    await ingestPhotos(r.store, r.ai, [old], undefined, BEFORE, { ...r.deps, source: 'telegram' })
    await ingestPhotos(r.store, r.ai, [next], undefined, AT, { ...r.deps, source: 'telegram' })
    const result = await ingestText(r.store, r.ai, WORDS, AT, null, { ...r.deps, source: 'telegram', replyToTelegramMessage: true, replyToTelegramPhoto: old.photoPath })
    expect(result.entryKeys).toEqual(['session:1'])
    expect(r.copyPhotos).toHaveBeenCalledExactlyOnceWith(PROJECT, [old.photoPath])
    await vi.waitFor(() => expect(r.commands.some(c => c[1] === 'prompt')).toBe(true))
  })

  it('does not use a prior photo when the command captions a video', async () => {
    const r = setup()
    const p = r.makePhoto('desk.jpg')
    await ingestPhotos(r.store, r.ai, [p], undefined, BEFORE, r.deps)
    const result = await ingestVideo(r.store, r.ai, 'data/video.mp4', WORDS, AT, r.deps)
    expect(result.reply).toMatch(/send.*photo/i)
    expect(r.commands).toHaveLength(0)
  })

  it('does not launch a pane if the selected file could not be copied', async () => {
    const r = setup()
    const p = r.makePhoto('desk.jpg')
    rmSync(p.photoPath)
    await ingestPhotos(r.store, r.ai, [p], WORDS, AT, r.deps)
    expect(r.store.db.prepare('SELECT status FROM lily_sessions').get()).toMatchObject({ status: 'failed' })
    expect(r.commands.some(c => c[0] === 'tab')).toBe(false)
  })

  it('starts nothing for missing, ambiguous, forwarded or declined requests', async () => {
    const r = setup()
    const a = r.makePhoto('a.jpg'), b = r.makePhoto('b.jpg')
    expect((await ingestText(r.store, r.ai, WORDS, AT, null, r.deps)).reply).toMatch(/send.*photo/i)
    expect((await ingestPhotos(r.store, r.ai, [a], WORDS, BEFORE, { ...r.deps, allowStack: false, forwarded: true })).reply).toBe(STACK_DENIED)
    expect((await ingestPhotos(r.store, r.ai, [a, b], WORDS, AT, { ...r.deps, source: 'app' })).reply).toMatch(/one photo/i)
    expect((await ingestText(r.store, r.ai, WORDS, AT, null, r.deps)).reply).toMatch(/one photo/i)
    await ingestPhotos(r.store, r.ai, [a], WORDS, AT, { ...r.deps, confirmStack: async () => false })
    expect(r.store.db.prepare('SELECT id FROM lily_sessions').all()).toEqual([])
    expect(r.commands).toEqual([])
  })
})
