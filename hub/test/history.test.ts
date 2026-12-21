import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createApi } from '../src/api.js'
import { createStore } from '../src/store.js'
import { addBook } from '../src/books.js'
import { setPlace } from '../src/bookMemory.js'
import { historyOn } from '../src/history.js'

const D = '2026-11-03' // November: London = UTC
const NOW = '2026-11-07T12:00:00.000Z'
const blank = { value: null, unit: null, proteinG: null, carbsG: null, fatG: null, photoPath: null, raw: 'x', alcoholUnits: null }

function fixture() {
  const db = openDb(':memory:')
  const store = createStore(db)
  return { db, store }
}
const metric = (store: ReturnType<typeof createStore>, name: string, value: number, unit: string, at: string) =>
  store.addLog({ ...blank, kind: 'metric', side: 'life', name, value, unit, kcal: null, at })

describe('GET /api/history', () => {
  it('400 on a bad day, 400 on a future day, 200 on a past day', async () => {
    const app = createApi(openDb(':memory:'))
    expect((await app.request('/api/history')).status).toBe(400)
    expect((await app.request('/api/history?day=nope')).status).toBe(400)
    expect((await app.request('/api/history?day=2026-02-30')).status).toBe(400)
    expect((await app.request('/api/history?day=2999-01-01')).status).toBe(400)
    const ok = await app.request('/api/history?day=2026-11-03')
    expect(ok.status).toBe(200)
    expect((await ok.json()).day).toBe('2026-11-03')
  })
})

describe('historyOn', () => {
  it('an empty day: zeros, nulls, empty lists', () => {
    const { db } = fixture()
    expect(historyOn(db, D, NOW)).toEqual({
      day: D,
      food: { kcal: 0, proteinG: 0, kcalTarget: null, meals: [] },
      weight: { kg: null, weekChangeKg: null },
      health: { sleepMin: null, steps: null, restingHr: null },
      books: [],
      work: { blocks: 0, focusMin: 0, done: [] },
    })
  })

  it('food: that day\'s meals and drinks only, kcal and protein summed, other days left out', () => {
    const { db, store } = fixture()
    store.addLog({ ...blank, kind: 'meal', side: 'life', name: 'toast', kcal: 200, proteinG: 8, at: `${D}T08:00:00.000Z` })
    store.addLog({ ...blank, kind: 'meal', side: 'life', name: 'tea', kcal: 40, proteinG: null, at: `${D}T10:00:00.000Z` })
    store.addLog({ ...blank, kind: 'meal', side: 'life', name: 'other day', kcal: 999, proteinG: 99, at: '2026-11-04T08:00:00.000Z' })
    const f = historyOn(db, D, NOW).food
    expect(f.kcal).toBe(240)
    expect(f.proteinG).toBe(8)
    expect(f.meals).toEqual([
      { name: 'toast', kcal: 200, proteinG: 8, at: `${D}T08:00:00.000Z` },
      { name: 'tea', kcal: 40, proteinG: null, at: `${D}T10:00:00.000Z` },
    ])
  })

  it('food.kcalTarget is the current target once a profile exists, null before', () => {
    const { db } = fixture()
    expect(historyOn(db, D, NOW).food.kcalTarget).toBeNull()
  })

  it('weight: that day\'s weigh-in (last one wins), change vs the weigh-in 7 days earlier', () => {
    const { db, store } = fixture()
    metric(store, 'weight', 71.0, 'kg', '2026-10-27T07:00:00.000Z')
    metric(store, 'weight', 70.7, 'kg', `${D}T06:00:00.000Z`)
    metric(store, 'weight', 70.6, 'kg', `${D}T07:00:00.000Z`)
    expect(historyOn(db, D, NOW).weight).toEqual({ kg: 70.6, weekChangeKg: -0.4 })
  })

  it('weight: falls back to a weigh-in 7±2 days earlier, nothing outside that', () => {
    const { db, store } = fixture()
    metric(store, 'weight', 71.0, 'kg', '2026-10-25T07:00:00.000Z') // 9 days back: in range
    metric(store, 'weight', 70.0, 'kg', `${D}T07:00:00.000Z`)
    expect(historyOn(db, D, NOW).weight).toEqual({ kg: 70.0, weekChangeKg: -1 })
    const b = fixture()
    metric(b.store, 'weight', 71.0, 'kg', '2026-10-24T07:00:00.000Z') // 10 days back: out
    metric(b.store, 'weight', 70.0, 'kg', `${D}T07:00:00.000Z`)
    expect(historyOn(b.db, D, NOW).weight).toEqual({ kg: 70.0, weekChangeKg: null })
  })

  it('weight: the weigh-in exactly 7 days back wins over a nearer-looking one at 6 or 8', () => {
    const { db, store } = fixture()
    metric(store, 'weight', 69.0, 'kg', '2026-10-28T07:00:00.000Z') // 6 back
    metric(store, 'weight', 71.0, 'kg', '2026-10-27T07:00:00.000Z') // 7 back
    metric(store, 'weight', 72.0, 'kg', '2026-10-26T07:00:00.000Z') // 8 back
    metric(store, 'weight', 70.0, 'kg', `${D}T07:00:00.000Z`)
    expect(historyOn(db, D, NOW).weight.weekChangeKg).toBe(-1)
  })

  it('weight: no weigh-in that day gives null even if neighbours exist; pounds are ignored', () => {
    const { db, store } = fixture()
    metric(store, 'weight', 70.0, 'kg', '2026-11-02T07:00:00.000Z')
    metric(store, 'weight', 200, 'lb', `${D}T07:00:00.000Z`)
    expect(historyOn(db, D, NOW).weight).toEqual({ kg: null, weekChangeKg: null })
  })

  it('health: sleep is the night ending that morning, steps and resting HR are that day\'s', () => {
    const { db } = fixture()
    db.prepare('INSERT INTO sleep_sessions (start, end, duration_s, stages) VALUES (?, ?, ?, ?)').run('2026-11-02T23:00:00.000Z', `${D}T07:00:00.000Z`, 8 * 3600, '[]')
    db.prepare('INSERT INTO steps (day, count, at) VALUES (?, ?, ?)').run(D, 7421, NOW)
    db.prepare('INSERT INTO steps (day, count, at) VALUES (?, ?, ?)').run('2026-11-04', 111, NOW)
    db.prepare("INSERT INTO vitals (type, time, value) VALUES ('rhr', ?, 58)").run(`${D}T12:00:00.000Z`)
    db.prepare("INSERT INTO vitals (type, time, value) VALUES ('rhr', ?, 77)").run('2026-11-04T12:00:00.000Z')
    expect(historyOn(db, D, NOW).health).toEqual({ sleepMin: 480, steps: 7421, restingHr: 58 })
  })

  it('health: a typed "sleep 7 h" metric shows when no watch night exists, as the Sleep tile does', () => {
    const { db, store } = fixture()
    metric(store, 'sleep', 7, 'h', `${D}T08:00:00.000Z`)
    expect(historyOn(db, D, NOW).health.sleepMin).toBe(420)
  })

  it('books: the day\'s reading rows from the reading log', () => {
    const { db } = fixture()
    const id = addBook(db, { title: 'Paper Book', author: 'A' }, '2026-11-01T10:00:00.000Z')!.id
    const mark = (page: number, at: string) => setPlace(db, id, { chapter: null, page, pct: null, source: 'chat' }, at)
    mark(100, '2026-11-02T20:00:00.000Z')
    mark(130, `${D}T20:00:00.000Z`)
    expect(historyOn(db, D, NOW).books).toEqual([{ bookId: id, title: 'Paper Book', pages: 30, minutes: null, how: null }])
    expect(historyOn(db, '2026-11-05', NOW).books).toEqual([])
  })

  it('work: completed blocks on the day (both sides, fun excluded), their minutes, tasks done that day', () => {
    const { db } = fixture()
    const blk = db.prepare('INSERT INTO blocks (side, lane, planned_min, started_at, ended_at, completed, notified) VALUES (?, ?, ?, ?, ?, ?, 1)')
    blk.run('work', 'client', 45, `${D}T09:00:00.000Z`, `${D}T09:45:00.000Z`, 1)
    blk.run('life', null, 30, `${D}T18:00:00.000Z`, `${D}T18:30:00.000Z`, 1)
    blk.run('work', 'fun', 20, `${D}T20:00:00.000Z`, `${D}T20:20:00.000Z`, 1)
    blk.run('work', 'own', 25, `${D}T11:00:00.000Z`, `${D}T11:10:00.000Z`, 0)
    blk.run('work', 'own', 25, '2026-11-04T09:00:00.000Z', '2026-11-04T09:25:00.000Z', 1)
    const t = db.prepare("INSERT INTO tasks (title, side, lane, status, created_at, done_at) VALUES (?, 'work', ?, ?, ?, ?)")
    t.run('Invoice Acme', 'client', 'done', '2026-11-01T09:00:00.000Z', `${D}T12:00:00.000Z`)
    t.run('Done another day', 'own', 'done', '2026-11-01T09:00:00.000Z', '2026-11-04T12:00:00.000Z')
    t.run('Still open', 'own', 'open', '2026-11-01T09:00:00.000Z', null)
    expect(historyOn(db, D, NOW).work).toEqual({ blocks: 2, focusMin: 75, done: [{ title: 'Invoice Acme', lane: 'client' }] })
  })
})
