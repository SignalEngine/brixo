import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { createApi } from '../src/api.js'
import { createBot } from '../src/bot.js'
import { ingestText } from '../src/ingest.js'
import { createTask } from '../src/create.js'
import { normalizeActions } from '../src/ai.js'
import { actualMinutes, guessReport, guessSentence, guessSuffix } from '../src/guess.js'
import { fakeAi } from './fakes.js'

const NOW = '2026-10-29T12:00:00.000Z' // Thursday, GMT
const setup = () => { const db = openDb(':memory:'); return { db, store: createStore(db) } }
type S = ReturnType<typeof setup>['store']
const task = (s: S, title: string, o: { lane?: 'client' | 'own' | null; side?: 'work' | 'life'; est?: number | null; parent?: number } = {}) =>
  s.addTask({ title, side: o.side ?? 'work', lane: o.side === 'life' ? null : o.lane === undefined ? 'client' : o.lane, estMinutes: o.est ?? null, firstStep: null, parentId: o.parent })
// A block that ran `ranMin` minutes of a `plannedMin` plan, ended at `endIso`.
const block = (s: S, taskId: number | null, plannedMin: number, ranMin: number, endIso = '2026-10-29T10:00:00.000Z') => {
  const start = new Date(Date.parse(endIso) - ranMin * 60_000).toISOString()
  s.db.prepare('INSERT INTO blocks (task_id, side, lane, planned_min, started_at, ended_at, completed, notified) VALUES (?, ?, ?, ?, ?, ?, ?, 1)')
    .run(taskId, 'work', 'client', plannedMin, start, endIso, ranMin >= plannedMin ? 1 : 0)
}
const finish = (s: S, id: number, doneAt: string) => { s.db.prepare("UPDATE tasks SET status = 'done', done_at = ? WHERE id = ?").run(doneAt, id) }

describe('estMinutes capture', () => {
  const norm = (estMinutes: unknown) => normalizeActions({ actions: [{ type: 'task', title: 'x', side: 'work', lane: 'client', estMinutes }] }, new Set())[0] as any
  it('keeps an integer 1-600, drops anything else', () => {
    expect(norm(15).estMinutes).toBe(15)
    expect(norm(600).estMinutes).toBe(600)
    for (const bad of [0, 601, 1.5, '15', null, undefined]) expect('estMinutes' in norm(bad)).toBe(false)
  })
  it('createTask stores it, and a proposal-shaped task carries it too', () => {
    const { store } = setup()
    const r = createTask(store, { type: 'task', title: 'quote', side: 'work', lane: 'client', estMinutes: 15 })
    expect(r.task.estMinutes).toBe(15)
    expect(createTask(store, { type: 'task', title: 'no guess', side: 'life', lane: null }).task.estMinutes).toBeNull()
  })
})

describe('actualMinutes', () => {
  it('counts stopped blocks, caps at the plan, rolls steps into the parent', () => {
    const { store } = setup()
    const parent = task(store, 'parent')
    const a = task(store, 'step a', { parent: parent.id }), b = task(store, 'step b', { parent: parent.id })
    const solo = task(store, 'solo')
    block(store, a.id, 20, 20)
    block(store, b.id, 20, 8) // stopped early: still 8 minutes spent
    block(store, solo.id, 20, 30) // ran over the plan (cannot, but cap anyway)
    block(store, parent.id, 20, 5)
    store.db.prepare("INSERT INTO blocks (task_id, side, lane, planned_min, started_at) VALUES (?, 'work', 'client', 20, ?)").run(solo.id, NOW) // still running: ignored
    const m = actualMinutes(store.db)
    expect(m.get(a.id)).toBe(20)
    expect(m.get(b.id)).toBe(8)
    expect(m.get(parent.id)).toBe(33)
    expect(m.get(solo.id)).toBe(20)
    expect([...actualMinutes(store.db, [b.id]).keys()]).toEqual([b.id])
  })
})

describe('guessReport', () => {
  const doneTask = (s: S, lane: 'client' | 'own' | null, est: number, ran: number, doneAt: string, side: 'work' | 'life' = 'work') => {
    const t = task(s, `t${Math.random()}`, { lane, est, side }); block(s, t.id, 60, ran); finish(s, t.id, doneAt); return t
  }
  it('groups by lane over 7 days incl. today, needs 3 tasks, ratio = actual/guess', () => {
    const { store } = setup()
    doneTask(store, 'client', 10, 20, '2026-10-29T09:00:00.000Z')
    doneTask(store, 'client', 10, 20, '2026-10-23T09:00:00.000Z') // 6 days back: in
    doneTask(store, 'client', 10, 20, '2026-10-26T09:00:00.000Z')
    doneTask(store, 'client', 10, 40, '2026-10-22T09:00:00.000Z') // 7 days back: out
    doneTask(store, 'own', 10, 10, '2026-10-28T09:00:00.000Z')
    doneTask(store, 'own', 10, 10, '2026-10-28T10:00:00.000Z') // only 2 own: no row
    for (let i = 0; i < 3; i++) doneTask(store, null, 30, 30, '2026-10-27T09:00:00.000Z', 'life')
    expect(guessReport(store.db, NOW)).toEqual([
      { lane: 'client', tasks: 3, guessMin: 30, actualMin: 60, ratio: 2 },
      { lane: 'life', tasks: 3, guessMin: 90, actualMin: 90, ratio: 1 },
    ])
  })
  it('skips steps, tasks with no guess or no time spent', () => {
    const { store } = setup()
    const p = doneTask(store, 'client', 10, 10, NOW)
    const step = task(store, 'step', { parent: p.id, est: 20 }); block(store, step.id, 20, 20); finish(store, step.id, NOW)
    const noGuess = task(store, 'ng'); block(store, noGuess.id, 20, 10); finish(store, noGuess.id, NOW)
    const noTime = task(store, 'nt', { est: 10 }); finish(store, noTime.id, NOW)
    expect(guessReport(store.db, NOW)).toEqual([]) // 1 counted task < 3
  })
  it('sentences: about right 0.8-1.25, else Nx your guess', () => {
    expect(guessSentence({ lane: 'client', tasks: 4, guessMin: 100, actualMin: 110, ratio: 1.1 })).toBe('Your client guesses were about right (4 tasks).')
    expect(guessSentence({ lane: 'own', tasks: 3, guessMin: 100, actualMin: 200, ratio: 2 })).toBe('Own work took 2× your guess (3 tasks).')
    expect(guessSentence({ lane: 'life', tasks: 5, guessMin: 100, actualMin: 50, ratio: 0.5 })).toBe('Life work took 0.5× your guess (5 tasks).')
  })
})

describe('done reply and /api/today', () => {
  it('appends guessed/took only when a guess and time exist', async () => {
    const { store } = setup()
    const withGuess = task(store, 'quote', { est: 15 }); block(store, withGuess.id, 20, 12)
    const plain = task(store, 'plain'); block(store, plain.id, 20, 12)
    const ai = (id: number) => fakeAi({ actions: [{ type: 'done', key: `task_${id}` }] })
    expect((await ingestText(store, ai(withGuess.id), 'done with the quote', NOW)).reply).toBe('Done: quote +10 XP — guessed 15 min, took 12 min.')
    expect((await ingestText(store, ai(plain.id), 'done with plain', NOW)).reply).toBe('Done: plain +10 XP')
    expect(guessSuffix(store.db, { id: withGuess.id, estMinutes: null })).toBe('')
  })
  it('/api/today tasks carry actualMin (0 when none)', async () => {
    const db = openDb(':memory:'); const store = createStore(db)
    const a = task(store, 'a', { est: 10 }), b = task(store, 'b')
    block(store, a.id, 20, 7)
    const j = await (await createApi(db).request('/api/today?side=work')).json()
    expect(j.tasks.find((t: any) => t.id === a.id).actualMin).toBe(7)
    expect(j.tasks.find((t: any) => t.id === b.id).actualMin).toBe(0)
  })
})
