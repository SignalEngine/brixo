import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { ingestText } from '../src/ingest.js'
import { createClaudeCliAi } from '../src/ai.js'
import { fakeAi } from './fakes.js'

const AT = '2026-11-12T10:00:00.000Z'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const stages = (db: ReturnType<typeof openDb>) =>
  Object.fromEntries((db.prepare('SELECT stage, ms FROM turn_timing').all() as { stage: string; ms: number }[]).map((r) => [r.stage, r.ms]))
// Runs a turn to its end on the fake clock.
const run = async <T>(p: Promise<T>): Promise<T> => { await vi.runAllTimersAsync(); return p }

describe('chat turn timing', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(AT)) })
  afterEach(() => vi.useRealTimers())

  it('a question turn writes understand, answer and total, with the model time beside each', async () => {
    const store = createStore(openDb(':memory:'))
    const ai = fakeAi({
      understand: async (_i, _at, onApiMs) => { await sleep(4000); onApiMs?.(3500); return [{ type: 'question', text: 'what is on today' }] },
      answer: async (_i, _at, onApiMs) => { await sleep(6000); onApiMs?.(5200); return { answer: 'Nothing.', sources: [], proposals: [] } },
    })
    const r = await run(ingestText(store, ai, 'what is on today?', AT, null, { source: 'app' }))
    expect(r.reply).toBe('Nothing.')
    const s = stages(store.db)
    expect(s).toMatchObject({ understand: 4000, understand_api: 3500, answer: 6000, answer_api: 5200, total: 10_000 })
    expect(Object.keys(s)).toEqual(expect.arrayContaining(['open', 'answer_context', 'reply_saved']))
    expect((store.db.prepare('SELECT DISTINCT path FROM turn_timing').all() as { path: string }[]).map((x) => x.path)).toEqual(['app'])
    expect((store.db.prepare('SELECT COUNT(DISTINCT turn) c FROM turn_timing').get() as { c: number }).c).toBe(1)
  })

  it('other actions are timed as act_<type>', async () => {
    const store = createStore(openDb(':memory:'))
    const ai = fakeAi({ actions: [{ type: 'web_question', text: 'who won' }], webAnswer: async () => { await sleep(2500); return 'They did.' } })
    await run(ingestText(store, ai, 'who won?', AT, null, { source: 'telegram' }))
    expect(stages(store.db)).toMatchObject({ act_web_question: 2500, total: 2500 })
  })

  it('a throwing ai still writes total', async () => {
    const store = createStore(openDb(':memory:'))
    const ai = fakeAi({ understand: async () => { await sleep(1000); throw new Error('boom') } })
    const r = await run(ingestText(store, ai, 'hello there', AT, null, { source: 'app' }))
    expect(r.reply).toBeTruthy() // the note fallback still answers
    expect(stages(store.db)).toMatchObject({ total: 1000 })
  })

  it('a turn that throws outright still writes its spans so far', async () => {
    const store = createStore(openDb(':memory:'))
    const ai = fakeAi({ actions: [{ type: 'breakdown', key: 'task_1' }] })
    store.addCapture = () => { throw new Error('disk full') }
    const err = ingestText(store, ai, 'hello there', AT, null, { source: 'app' }).catch((e: Error) => e.message)
    expect(await run(err)).toBe('disk full')
    expect(Object.keys(stages(store.db)).sort()).toEqual(['open', 'total'])
  })

  it('no source (internal callers) and talk write no rows: talk has its own timer', async () => {
    const store = createStore(openDb(':memory:'))
    await run(ingestText(store, fakeAi({ actions: [{ type: 'habit', name: 'legs' }] }), 'did legs', AT))
    await run(ingestText(store, fakeAi({ actions: [{ type: 'habit', name: 'legs' }] }), 'did legs', AT, null, { source: 'talk' }))
    expect(stages(store.db)).toEqual({})
  })

  it('the cli adapter hands the envelope duration_api_ms to the caller', async () => {
    vi.useRealTimers()
    const ai = createClaudeCliAi(async () => JSON.stringify({ is_error: false, duration_ms: 4100, duration_api_ms: 3900, structured_output: { actions: [] } }))
    const got: number[] = []
    await ai.understand({ message: 'x', entries: [], replyTo: null, now: 'Thu 2026-11-12 10:00' }, AT, (ms) => got.push(ms))
    expect(got).toEqual([3900])
  })
})

describe('waits that overlap the understand call', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(AT)) })
  afterEach(() => vi.useRealTimers())
  const total = (db: ReturnType<typeof openDb>) => stages(db).total

  it('the gym refresh runs beside understand: 3 s + 4 s takes 4 s, not 7', async () => {
    const store = createStore(openDb(':memory:'))
    const ai = fakeAi({ understand: async () => { await sleep(4000); return [{ type: 'habit', name: 'legs' }] } })
    const r = await run(ingestText(store, ai, 'did legs at the gym', AT, null, { source: 'app', refreshGym: () => sleep(3000) as Promise<void> }))
    expect(r.reply).toBe('Habit: legs')
    expect(total(store.db)).toBe(4000)
    expect(stages(store.db)).toMatchObject({ understand: 4000, gym_refresh: 0 })
  })

  it('a gym refresh slower than understand is still finished before anything reads its rows', async () => {
    const store = createStore(openDb(':memory:'))
    let gymDone = false, seenByAnswer: boolean | null = null
    const ai = fakeAi({
      understand: async () => { await sleep(4000); return [{ type: 'question', text: 'how was my workout' }] },
      answer: async () => { seenByAnswer = gymDone; return { answer: 'Good.', sources: [], proposals: [] } },
    })
    await run(ingestText(store, ai, 'how was my workout?', AT, null, { source: 'app', refreshGym: async () => { await sleep(6000); gymDone = true } }))
    expect(seenByAnswer).toBe(true)
    expect(stages(store.db)).toMatchObject({ understand: 4000, gym_refresh: 2000, total: 6000 })
  })

  it('a rejecting gym refresh still yields the reply, also when understand fails too', async () => {
    const store = createStore(openDb(':memory:'))
    const boom = async () => { await sleep(1000); throw new Error('larkspur lifts down') }
    const ok = await run(ingestText(store, fakeAi({ actions: [{ type: 'habit', name: 'legs' }] }), 'gym done', AT, null, { source: 'app', refreshGym: boom }))
    expect(ok.reply).toBe('Habit: legs')
    const bad = await run(ingestText(store, fakeAi({ understand: async () => { throw new Error('model down') } }), 'gym done', AT, null, { source: 'app', refreshGym: boom }))
    expect(bad.reply).toBeTruthy()
  })

  it('no gym words: the refresh is not called', async () => {
    const store = createStore(openDb(':memory:'))
    const refreshGym = vi.fn(async () => {})
    await run(ingestText(store, fakeAi({ actions: [{ type: 'habit', name: 'read' }] }), 'read a chapter', AT, null, { source: 'app', refreshGym }))
    expect(refreshGym).not.toHaveBeenCalled()
  })

  it('health words in his own text start the health refresh beside understand, once, and the answer waits for it', async () => {
    const store = createStore(openDb(':memory:'))
    let done = false, seenByAnswer: boolean | null = null
    const refreshHealth = vi.fn(async () => { await sleep(5000); done = true })
    const ai = fakeAi({
      understand: async () => { await sleep(4000); return [{ type: 'question', text: 'how did I sleep' }] },
      answer: async () => { seenByAnswer = done; await sleep(1000); return { answer: 'Well.', sources: [], proposals: [] } },
    })
    await run(ingestText(store, ai, 'how did I sleep?', AT, null, { source: 'app', refreshHealth }))
    expect(refreshHealth).toHaveBeenCalledTimes(1)
    expect(seenByAnswer).toBe(true)
    expect(stages(store.db)).toMatchObject({ understand: 4000, health_refresh: 1000, answer: 1000, total: 6000 }) // was 4 + 5 + 1 = 10 s
  })

  it('health words only in the model question: the refresh runs then, as before', async () => {
    const store = createStore(openDb(':memory:'))
    let done = false, seenByAnswer: boolean | null = null
    const refreshHealth = vi.fn(async () => { await sleep(5000); done = true })
    const ai = fakeAi({
      understand: async () => { await sleep(4000); return [{ type: 'question', text: 'how was his sleep last night' }] },
      answer: async () => { seenByAnswer = done; return { answer: 'Well.', sources: [], proposals: [] } },
    })
    await run(ingestText(store, ai, 'was last night any good?', AT, null, { source: 'app', refreshHealth }))
    expect(refreshHealth).toHaveBeenCalledTimes(1)
    expect(seenByAnswer).toBe(true)
    expect(total(store.db)).toBe(9000)
  })

  it('an early health refresh is awaited before the answer even when the model question has no health word; a failing one still answers', async () => {
    const store = createStore(openDb(':memory:'))
    let done = false, seenByAnswer: boolean | null = null
    const ai = fakeAi({
      understand: async () => { await sleep(1000); return [{ type: 'question', text: 'how is he doing' }] },
      answer: async () => { seenByAnswer = done; return { answer: 'Fine.', sources: [], proposals: [] } },
    })
    await run(ingestText(store, ai, 'how is my recovery?', AT, null, { source: 'app', refreshHealth: async () => { await sleep(3000); done = true } }))
    expect(seenByAnswer).toBe(true)
    const r = await run(ingestText(store, ai, 'how is my recovery?', AT, null, { source: 'app', refreshHealth: async () => { await sleep(500); throw new Error('phone asleep') } }))
    expect(r.reply).toBe('Fine.')
  })
})
