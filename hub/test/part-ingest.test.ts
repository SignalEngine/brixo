import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Action } from '../src/ai.js'
import { ingestPhotos, ingestText, type IngestDeps } from '../src/ingest.js'
import { CHOOSE_Q, DONE_LINE } from '../src/partJobs.js'
import { addTurn } from '../src/turns.js'
import { fakeAi } from './fakes.js'
import { AT, setup, tmp } from './partFakes.js'

// The words go through the real ingest code; the AI model, the picture engine and Print Engineer are fakes.
afterEach(() => vi.unstubAllEnvs())
const ORNAMENT = 'design me something like a Christmas ornament'
const act = (a: Action) => fakeAi({ actions: [a] })

function rig(over: Partial<IngestDeps> = {}) {
  const s = setup()
  const named: string[] = []
  const yesNo: string[] = []
  const deps: IngestDeps = {
    allowStack: true, source: 'talk', partJobs: s.jobs, stack: { exec: async () => { throw new Error('no session may start') } },
    confirmStack: async (q) => { yesNo.push(q); return false },
    nameStack: async (q) => { named.push(q); return null },
    ...over,
  }
  return { ...s, named, yesNo, deps }
}

describe('Christmas ornament: the 23 December sentence', () => {
  it('Christmas ornament by voice: one question at once, no yes/no, the job is saved', async () => {
    const r = rig()
    const out = await ingestText(r.store, act({ type: 'part_design', text: ORNAMENT }), ORNAMENT, AT, null, r.deps)
    expect(r.named).toHaveLength(1)
    expect(r.named[0]).toContain('?')
    expect(r.yesNo).toEqual([]) // "Start a new session?" is never asked
    expect(out.reply).toBe("No rush, I've kept it. Say carry on when you're ready.")
    expect(r.store.db.prepare('SELECT status, title FROM part_jobs').all()).toEqual([{ status: 'question', title: 'Christmas ornament' }])
    expect(out.untrusted).toBe(true)
  })
  it('Christmas ornament as text: the reply is the first question and the job waits', async () => {
    const r = rig({ source: 'app', nameStack: undefined, confirmStack: undefined })
    const out = await ingestText(r.store, act({ type: 'part_design', text: ORNAMENT }), ORNAMENT, AT, null, r.deps)
    expect(out.reply).toBe('What shape? Star, Ball or Snowflake.')
    expect(r.row(1).status).toBe('question')
  })
})

describe('trust and switches', () => {
  it('forwarded or pasted text can neither start nor answer a job', async () => {
    const r = rig({ forwarded: true })
    const out = await ingestText(r.store, act({ type: 'part_design', text: ORNAMENT }), ORNAMENT, AT, null, r.deps)
    expect(out.reply).not.toContain('What shape')
    expect(r.store.db.prepare('SELECT COUNT(*) AS n FROM part_jobs').get()).toEqual({ n: 0 })
    expect(r.run).not.toHaveBeenCalled()
    await r.jobs.start({ words: ORNAMENT, at: AT })
    const ans = await ingestText(r.store, act({ type: 'part_answer', text: 'star' }), 'star', AT, null, r.deps)
    expect(ans.reply).not.toContain('How big')
    expect(r.row(1)).toMatchObject({ status: 'question', waiting: 'What shape?' })
    // an app/bot message that is not allowed to drive sessions
    const t = rig({ allowStack: false })
    await ingestText(t.store, act({ type: 'part_design', text: ORNAMENT }), ORNAMENT, AT, null, t.deps)
    expect(t.run).not.toHaveBeenCalled()
  })
  it('engineer off: a design action starts nothing and says the extra is off', async () => {
    vi.stubEnv('HUB_FEATURES', 'work')
    const r = rig()
    const out = await ingestText(r.store, act({ type: 'part_design', text: ORNAMENT }), ORNAMENT, AT, null, r.deps)
    expect(out.reply).toContain('The engineer')
    expect(r.run).not.toHaveBeenCalled()
    expect(r.store.db.prepare('SELECT COUNT(*) AS n FROM part_jobs').get()).toEqual({ n: 0 })
  })
  it('a spoken answer goes to the open job: the next question comes back', async () => {
    const r = rig({ source: 'app', nameStack: undefined, confirmStack: undefined })
    await ingestText(r.store, act({ type: 'part_design', text: ORNAMENT }), ORNAMENT, AT, null, r.deps)
    const out = await ingestText(r.store, act({ type: 'part_answer', text: 'a star' }), 'a star', '2026-12-24T10:05:00.000Z', null, r.deps)
    expect(out.reply).toBe('How big? Small or Big.')
    expect(r.row(1).answers).toContain('a star')
    const none = rig({ source: 'app', nameStack: undefined, confirmStack: undefined })
    expect((await ingestText(none.store, act({ type: 'part_answer', text: 'a star' }), 'a star', AT, null, none.deps)).reply).toBe("I don't have a design waiting for an answer.")
  })
  it('the model sees the open job so it can tell an answer from a new request', async () => {
    const r = rig({ source: 'app', nameStack: undefined, confirmStack: undefined })
    await ingestText(r.store, act({ type: 'part_design', text: ORNAMENT }), ORNAMENT, AT, null, r.deps)
    const ai = fakeAi({ actions: [] })
    await ingestText(r.store, ai, 'a star', '2026-12-24T10:05:00.000Z', null, r.deps)
    expect(ai.inputs.at(-1)?.partJob).toEqual({ title: 'Christmas ornament', waitingFor: 'What shape?' })
  })
  it('a plain yes goes to the job only when its question was the last thing Brixo said', async () => {
    const r = rig({ source: 'app', nameStack: undefined, confirmStack: undefined })
    await ingestText(r.store, act({ type: 'part_design', text: ORNAMENT }), ORNAMENT, AT, null, r.deps)
    await r.jobs.answer(1, 'star').done
    await r.jobs.answer(1, 'small').done
    expect(r.row(1).status).toBe('choose')
    // Brixo's newest line is something else: the yes is not the job's
    addTurn(r.store.db, { at: '2026-12-24T10:06:00.000Z', source: 'app', who: 'lily', text: 'Do you want me to open the heating?' })
    await ingestText(r.store, fakeAi({ actions: [] }), 'yes', '2026-12-24T10:07:00.000Z', null, r.deps)
    expect(r.row(1).status).toBe('choose')
    addTurn(r.store.db, { at: '2026-12-24T10:08:00.000Z', source: 'app', who: 'lily', text: `I've drawn an idea. ${CHOOSE_Q}` })
    const out = await ingestText(r.store, fakeAi({ actions: [] }), 'yes', '2026-12-24T10:09:00.000Z', null, r.deps)
    expect(out.reply).toBe("I'm on it. I'll tell you when there's something to look at.")
    await vi.waitFor(() => expect(r.steps).toContain('design')) // the fake design turn is instant, so the job is already at the look step
  })
})

describe('a photo with a part request', () => {
  it('starts the job with the photo copied in, and asks no yes/no question', async () => {
    const r = rig({ source: 'app', nameStack: undefined, confirmStack: undefined })
    const dir = tmp(), photoPath = join(dir, 'desk.jpg')
    writeFileSync(photoPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
    const ai = fakeAi({ understandPhoto: async () => ({ isFood: false, meal: null, description: 'A desk' }) })
    const out = await ingestPhotos(r.store, ai, [{ jpeg: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), photoPath }], 'Make a part for this. A cable clip for the edge of the desk.', AT, r.deps)
    expect(out.reply).toBe('What shape? Star, Ball or Snowflake.')
    expect(r.row(1).photo).toMatch(/photo\.jpg$/)
    expect(r.yesNo).toEqual([])
  })
  it('engineer off: the old path asks as before and no job is made', async () => {
    vi.stubEnv('HUB_FEATURES', 'work')
    const r = rig({ source: 'app', nameStack: undefined, confirmStack: undefined })
    const dir = tmp(), photoPath = join(dir, 'desk.jpg')
    writeFileSync(photoPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
    const ai = fakeAi({ understandPhoto: async () => ({ isFood: false, meal: null, description: 'A desk' }) })
    await ingestPhotos(r.store, ai, [{ jpeg: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), photoPath }], 'Make a part for this. A cable clip.', AT, { ...r.deps, partJobs: undefined })
    expect(r.store.db.prepare('SELECT COUNT(*) AS n FROM part_jobs').get()).toEqual({ n: 0 })
    expect(r.run).not.toHaveBeenCalled()
  })
})

describe('review round 1: words for the open job', () => {
  const photoTurn = (r: ReturnType<typeof rig>, at: string, path: string) => addTurn(r.store.db, { at, source: 'app', who: 'james', text: 'photo', media: [{ kind: 'photo', path }] } as Parameters<typeof addTurn>[1])
  const toDesign = async (r: ReturnType<typeof rig>) => {
    await r.jobs.start({ words: ORNAMENT, at: AT })
    await r.jobs.answer(1, 'star').done; await r.jobs.answer(1, 'small').done; await r.jobs.makeHere(1).done
  }
  it.each(['design', 'cancel'] as const)('a photo from before the job: his next words go to the job, whatever the photo check would say (%s)', async (intent) => {
    const r = rig({ source: 'app', nameStack: undefined, confirmStack: undefined })
    photoTurn(r, AT, 'data/photos/2026-12-24/desk.jpg')
    await toDesign(r)
    const partIntent = vi.fn(async () => intent)
    await ingestText(r.store, { ...act({ type: 'part_answer', text: 'make the print file' }), partIntent }, 'make the print file', '2026-12-24T10:05:00.000Z', null, r.deps)
    expect(partIntent).not.toHaveBeenCalled()
    expect(r.finish).toHaveBeenCalledTimes(1)
    expect(r.store.db.prepare('SELECT COUNT(*) AS n FROM part_jobs').get()).toEqual({ n: 1 })
  })
  it('a new photo after the job, then "a bracket for that": a second job with the new photo', async () => {
    const r = rig({ source: 'app', nameStack: undefined, confirmStack: undefined })
    await toDesign(r)
    const shelf = join(tmp(), 'shelf.jpg'); writeFileSync(shelf, Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
    photoTurn(r, '2026-12-24T10:04:00.000Z', shelf)
    await ingestText(r.store, act({ type: 'part_design', text: 'a bracket for that' }), 'I want a bracket for that', '2026-12-24T10:05:00.000Z', null, r.deps)
    expect(r.row(2).photo).toMatch(/photo\.jpg$/)
    expect(r.row(1).status).toBe('design')
  })
  it('a loose photo stays out of a new design that does not point at it', async () => {
    for (const [words, spoken] of [['design me a phone stand that holds my iPad'], ['what is that (then he said: design me a phone stand)', 'design me a phone stand']] as const) {
      const r = rig({ source: 'app', nameStack: undefined, confirmStack: undefined })
      await toDesign(r)
      const lunch = join(tmp(), 'lunch.jpg'); writeFileSync(lunch, Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
      photoTurn(r, '2026-12-24T10:04:00.000Z', lunch)
      await ingestText(r.store, act({ type: 'part_design', text: 'a phone stand' }), words, '2026-12-24T10:05:00.000Z', null, { ...r.deps, ...(spoken ? { originalSpokenText: spoken } : {}) })
      expect(r.row(2).photo).toBeNull()
    }
  })
  it('at the desk, "carry on" reaches the job after another action, and when it was joined to the last request', async () => {
    const r = rig({ nameStack: undefined })
    await r.jobs.start({ words: ORNAMENT, at: AT })
    const water = [{ key: 'log_1' }] as unknown as Parameters<typeof ingestText>[4]
    const ai = fakeAi({ actions: [] })
    expect((await ingestText(r.store, ai, 'carry on', '2026-12-24T10:05:00.000Z', water, r.deps)).reply).toBe('What shape? Star, Ball or Snowflake.')
    const joined = await ingestText(r.store, ai, `${ORNAMENT} (then he said: carry on)`, '2026-12-24T10:06:00.000Z', null, { ...r.deps, originalSpokenText: 'carry on' })
    expect(joined.reply).toBe('What shape? Star, Ball or Snowflake.')
    expect(ai.inputs).toHaveLength(0)
  })
})

describe('review round 2: the new-design check knows the design he is talking about', () => {
  const LATER = '2026-12-24T10:05:00.000Z', PHOTO_AT = '2026-12-24T10:04:00.000Z'
  const app = { source: 'app', nameStack: undefined, confirmStack: undefined } as const
  const count = (r: ReturnType<typeof rig>) => (r.store.db.prepare('SELECT COUNT(*) AS n FROM part_jobs').get() as { n: number }).n
  const lunch = (r: ReturnType<typeof rig>) => addTurn(r.store.db, { at: PHOTO_AT, source: 'app', who: 'james', text: 'lunch', media: [{ kind: 'photo', path: 'data/photos/2026-12-24/lunch.jpg' }] } as Parameters<typeof addTurn>[1])
  const chosen = async (r: ReturnType<typeof rig>) => { await r.jobs.start({ words: ORNAMENT, at: AT }); await r.jobs.answer(1, 'star').done; await r.jobs.answer(1, 'small').done }

  const ALL = ['question', 'choose', 'design', 'failed', 'thinking', 'picturing', 'working', 'finishing', 'done', 'stopped', 'laptop'] as const
  it.each(ALL)('a design that is %s, then a lunch photo: no words reach the new-design check, `understand` gets the design', async (status) => {
    for (const words of ['make it here', 'on the laptop', 'yes', 'no', 'stop', 'make it taller', 'make me a bigger one', 'print it']) {
      const r = rig(app); await chosen(r); lunch(r)
      r.store.db.prepare('UPDATE part_jobs SET status = ?').run(status)
      const partIntent = vi.fn(async () => 'design' as const)
      const ai = { ...fakeAi({ actions: [] }), partIntent }
      await ingestText(r.store, ai, words, LATER, null, r.deps)
      expect([words, partIntent.mock.calls.length, count(r)]).toEqual([words, 0, 1])
      expect(ai.inputs[0]).toMatchObject({ partJob: { title: 'Christmas ornament' } })
    }
  })
  it('desk speech joined to his last words, and a design that moved while he spoke: still not the new-design check', async () => {
    const partIntent = vi.fn(async () => 'design' as const)
    const a = rig({ nameStack: undefined }); await chosen(a); lunch(a)
    await ingestText(a.store, { ...fakeAi({ actions: [] }), partIntent }, 'carry on (then he said: make it here)', LATER, null, { ...a.deps, originalSpokenText: 'make it here' })
    const b = rig(app); await chosen(b); lunch(b)
    b.store.db.prepare("UPDATE part_jobs SET updated_at = '2026-12-24T10:05:04.000Z'").run()
    await ingestText(b.store, { ...act({ type: 'part_answer', text: 'make it here' }), partIntent }, 'make it here', LATER, null, b.deps)
    expect(partIntent).not.toHaveBeenCalled()
    expect([count(a), count(b)]).toEqual([1, 1])
    expect(['working', 'design']).toContain(b.row(1).status)
  })
  it.each(['working', 'done'] as const)('an older stuck design never hides the newer one (%s)', async (status) => {
    const r = rig(app); await chosen(r)
    await r.jobs.start({ words: 'design a bracket', at: AT })
    r.store.db.prepare("UPDATE part_jobs SET status = 'failed', updated_at = '2026-12-24T09:00:00.000Z' WHERE id = 1").run()
    r.store.db.prepare('UPDATE part_jobs SET status = ? WHERE id = 2').run(status)
    expect(r.jobs.current(LATER)?.id).toBe(2)
  })
  it('"make it here" after a lunch photo starts the design of job 1', async () => {
    const r = rig(app); await chosen(r); lunch(r)
    await ingestText(r.store, { ...act({ type: 'part_answer', text: 'make it here' }), partIntent: async () => 'design' }, 'make it here', LATER, null, r.deps)
    expect(['working', 'design']).toContain(r.row(1).status)
  })
  it('a photo caption about the open job is checked with the job in view, a fixed reply not at all', async () => {
    const r = rig(app); await chosen(r)
    const photoPath = join(tmp(), 'a.jpg'); writeFileSync(photoPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
    const partIntent = vi.fn(async () => 'other' as const)
    const ai = { ...fakeAi({ understandPhoto: async () => ({ isFood: false, meal: null, description: 'A desk' }) }), partIntent }
    const send = (caption: string) => ingestPhotos(r.store, ai, [{ jpeg: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), photoPath }], caption, LATER, r.deps)
    await send('make it fit this')
    expect(partIntent).toHaveBeenCalledWith('make it fit this', expect.objectContaining({ title: 'Christmas ornament' }))
    partIntent.mockClear(); await send('make it here')
    expect(partIntent).not.toHaveBeenCalled()
    expect(count(r)).toBe(1)
  })
  it('a job that ended over 2 hours ago is out of view', async () => {
    const r = rig(app); await chosen(r)
    r.store.db.prepare("UPDATE part_jobs SET status = 'done', updated_at = ?").run(AT)
    expect(r.jobs.current(LATER)?.id).toBe(1)
    expect(r.jobs.current('2026-12-24T13:30:00.000Z')).toBeNull()
  })
  it('a finished design keeps its print file whatever he says; he is told where to get or change it', async () => {
    const r = rig(app); await chosen(r); await r.jobs.makeHere(1).done; await r.jobs.approve(1).done
    expect(r.row(1).status).toBe('done')
    const files = r.row(1).files
    for (const words of ['print it', 'can you send me the file', 'make it here', 'on the laptop', 'perfect, love it', 'make it taller']) {
      const out = await ingestText(r.store, act({ type: 'part_answer', text: words }), words, LATER, null, r.deps)
      expect(out.reply).toBe(DONE_LINE)
      expect([r.row(1).status, r.row(1).files]).toEqual(['done', files])
    }
  })
  it('"make it right" and "do it right" are changes, "make it right here" is a yes', async () => {
    for (const [words, step] of [['make it right', 'change'], ['do it right', 'change'], ['make it right here', null]] as const) {
      const r = rig(app); await chosen(r); await r.jobs.makeHere(1).done
      r.jobs.answer(1, words)
      expect([words, r.row(1).next_step]).toEqual([words, step])
    }
  })
})
