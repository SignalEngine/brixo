import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { createApi } from '../src/api.js'
import { normalizeActions } from '../src/ai.js'
import { ingestText } from '../src/ingest.js'
import { addBook, listBooks } from '../src/books.js'
import { logReading, readingTotals } from '../src/reading.js'
import { addDaily, dailiesToday, dailyStreak, listDailies, matchDaily, toggleTick, getDaily } from '../src/dailies.js'
import { eveningNote, sendEvening } from '../src/evening.js'
import { kcalTarget } from '../src/kcal.js'
import { saveGym } from '../src/gym.js'
import { totalXp } from '../src/day.js'
import { createBot } from '../src/bot.js'
import { fakeAi } from './fakes.js'

const NOW = '2026-10-29T19:00:00.000Z' // Thursday evening, GMT
const setup = () => { const db = openDb(':memory:'); return { db, store: createStore(db) } }
const blank = { kcal: null, proteinG: null, carbsG: null, fatG: null, photoPath: null, value: null, unit: null }
const call = (app: ReturnType<typeof createApi>, path: string, method = 'GET', body?: unknown) =>
  app.request(path, { method, headers: { 'content-type': 'application/json' }, ...(method !== 'GET' ? { body: JSON.stringify(body ?? {}) } : {}) })
const profile = (store: ReturnType<typeof createStore>, kg = 80) => {
  for (const [name, value, unit] of [['weight', kg, 'kg'], ['height', 180, 'cm'], ['age', 40, 'years']] as const) {
    store.addLog({ ...blank, kind: 'metric', side: 'life', name, value, unit, raw: name, at: '2026-10-28T08:00:00.000Z' })
  }
}
const meal = (store: ReturnType<typeof createStore>, kcal: number, proteinG: number, at = '2026-10-29T12:00:00.000Z') =>
  store.addLog({ ...blank, kind: 'meal', side: 'life', name: 'meal', kcal, proteinG, raw: 'meal', at })
const block = (db: ReturnType<typeof openDb>, lane: 'client' | 'own' | 'fun', min: number, endedAt = '2026-10-29T15:00:00.000Z') =>
  db.prepare('INSERT INTO blocks (side, lane, planned_min, started_at, ended_at, completed) VALUES (?, ?, ?, ?, ?, 1)')
    .run(lane === 'fun' ? 'life' : 'work', lane, min, new Date(Date.parse(endedAt) - min * 60_000).toISOString(), endedAt)

describe('reading action', () => {
  it('normalizes minutes 1-600 and a book|audio format; bad ones are dropped', () => {
    const raw = { actions: [
      { type: 'reading', minutes: 120, format: 'book', title: 'Dune' },
      { type: 'reading', minutes: 45, format: 'audio', title: null },
      { type: 'reading', minutes: 0, format: 'book' }, { type: 'reading', minutes: 601, format: 'book' },
      { type: 'reading', minutes: 1.5, format: 'book' }, { type: 'reading', minutes: 30, format: 'ebook' }, { type: 'reading', minutes: 30 },
    ] }
    expect(normalizeActions(raw, new Set())).toEqual([
      { type: 'reading', minutes: 120, format: 'book', title: 'Dune' },
      { type: 'reading', minutes: 45, format: 'audio', title: null },
    ])
  })

  it('capture logs a reading row, starts a want book, and replies with the week total', async () => {
    const { db, store } = setup()
    addBook(db, { title: 'Dune', author: 'Frank Herbert' }, NOW)
    const ai = fakeAi({ actions: [{ type: 'reading', minutes: 120, format: 'book', title: 'dune' }] })
    const r = await ingestText(store, ai, 'read 2 hours of dune', NOW)
    expect(r.reply).toBe('Reading logged: 2h 0m (book) · 2h 0m this week')
    expect(store.logsOn('2026-10-29').filter((l) => l.kind === 'reading')).toMatchObject([{ name: 'Dune', value: 120, unit: 'book', side: 'life' }])
    expect(listBooks(db)[0].status).toBe('reading')
  })

  it('an unknown or missing title keeps its own name / "Reading" and touches no book', () => {
    const { db, store } = setup()
    addBook(db, { title: 'Dune' }, NOW)
    expect(logReading(store, { minutes: 30, format: 'audio', title: 'Some Other' }, NOW).log.name).toBe('Some Other')
    expect(logReading(store, { minutes: 30, format: 'audio', title: null }, NOW).log.name).toBe('Reading')
    expect(listBooks(db)[0].status).toBe('want')
  })

  it('a book already read stays read', () => {
    const { db, store } = setup()
    db.prepare("UPDATE books SET status = 'read'").run()
    addBook(db, { title: 'Old' }, NOW); db.prepare("UPDATE books SET status = 'read' WHERE title = 'Old'").run()
    logReading(store, { minutes: 10, format: 'book', title: 'old' }, NOW)
    expect(listBooks(db).find((b) => b.title === 'Old')!.status).toBe('read')
  })

  it('week totals are London Mon-Sun: Monday 00:30 BST (Sunday 23:30Z) is the new week', () => {
    const { store } = setup()
    const at = (iso: string, minutes: number) => logReading(store, { minutes, format: 'book' }, iso)
    at('2026-10-18T22:30:00.000Z', 100) // Sun 23:30 BST: last week
    at('2026-10-18T23:30:00.000Z', 20) // Mon 19 Oct 00:30 BST: this week
    at('2026-10-21T10:00:00.000Z', 40) // Wed
    at('2026-10-25T12:00:00.000Z', 5) // Sun 25 Oct: still this week
    at('2026-10-26T00:05:00.000Z', 7) // Mon 26 Oct: next week
    expect(readingTotals(store.db, '2026-10-21')).toEqual({ today: 40, yesterday: 0, week: 65 })
    expect(readingTotals(store.db, '2026-10-26')).toEqual({ today: 7, yesterday: 5, week: 7 })
  })

  it('a day with page moves and no minutes logged counts 2 min a page; logged minutes replace the guess that day', () => {
    const { db, store } = setup()
    const book = addBook(db, { title: 'Baited' }, NOW)!
    const mark = (page: number, day: string) => db.prepare('INSERT INTO page_marks (book_id, page, at, day) VALUES (?, ?, ?, ?)').run(book.id, page, `${day}T09:00:00.000Z`, day)
    mark(67, '2026-11-08'); mark(76, '2026-11-10')
    expect(readingTotals(db, '2026-11-10')).toEqual({ today: 18, yesterday: 0, week: 18 })
    expect(readingTotals(db, '2026-11-08')).toEqual({ today: 0, yesterday: 0, week: 0 }) // first mark: nothing to measure from
    logReading(store, { minutes: 10, format: 'book' }, '2026-11-10T20:00:00.000Z')
    expect(readingTotals(db, '2026-11-10')).toEqual({ today: 10, yesterday: 0, week: 10 }) // what he logged, though the guess is larger
  })

  it('Audible listening counts by itself, on its own day; a logged listen of the same day is not added twice', () => {
    const { db, store } = setup()
    const a = addBook(db, { title: 'Heard' }, NOW)!, b = addBook(db, { title: 'Other' }, NOW)!
    const listen = (id: number, min: number, heard: string) => db.prepare('INSERT INTO book_listens (book_id, at, position_ms, heard_at) VALUES (?, ?, ?, ?)').run(id, heard, min * 60_000, heard)
    listen(a.id, 0, '2026-11-08T21:00:00.000Z'); listen(a.id, 15, '2026-11-08T21:20:00.000Z') // Sunday: last week, but still "yesterday"
    listen(a.id, 30, '2026-11-09T08:00:00.000Z'); listen(a.id, 40, '2026-11-09T08:10:00.000Z') // the 15 min before today's first sample are today's
    listen(b.id, 500, '2026-11-09T09:00:00.000Z'); listen(b.id, 505, '2026-11-09T09:10:00.000Z') // another book: never measured from this one
    expect(readingTotals(db, '2026-11-09')).toEqual({ today: 30, yesterday: 15, week: 30 })
    logReading(store, { minutes: 35, format: 'audio' }, '2026-11-09T20:00:00.000Z')
    expect(readingTotals(db, '2026-11-09').today).toBe(35)
    logReading(store, { minutes: 30, format: 'book' }, '2026-11-09T21:00:00.000Z')
    expect(readingTotals(db, '2026-11-09')).toEqual({ today: 65, yesterday: 15, week: 65 })
  })

  it('each book counts once a day, whatever told us about it; different books add up', () => {
    const { db, store } = setup()
    const a = addBook(db, { title: 'Heard' }, NOW)!, b = addBook(db, { title: 'Elsewhere' }, NOW)!
    const listen = (min: number, heard: string) => db.prepare('INSERT INTO book_listens (book_id, at, position_ms, heard_at) VALUES (?, ?, ?, ?)').run(a.id, heard, min * 60_000, heard)
    listen(0, '2026-11-09T08:00:00.000Z'); listen(40, '2026-11-09T08:40:00.000Z')
    const today = () => readingTotals(db, '2026-11-09').today
    logReading(store, { minutes: 30, format: 'book', book: a }, '2026-11-09T09:00:00.000Z') // the card's switch was left on Book
    expect(today()).toBe(30) // what he logged wins, as on the History page
    logReading(store, { minutes: 30, format: 'audio', book: b }, '2026-11-09T10:00:00.000Z') // played in another app
    expect(today()).toBe(60)
    logReading(store, { minutes: 5, format: 'audio', title: 'Not on his list' }, '2026-11-09T11:00:00.000Z')
    expect(today()).toBe(65)
  })
  it('a short title, or a book called "Reading", is not counted twice', () => {
    const { db, store } = setup()
    const a = addBook(db, { title: 'Heard: Book One' }, NOW)!
    for (const [min, heard] of [[0, '2026-11-09T08:00:00.000Z'], [40, '2026-11-09T08:40:00.000Z']] as const) db.prepare('INSERT INTO book_listens (book_id, at, position_ms, heard_at) VALUES (?, ?, ?, ?)').run(a.id, heard, min * 60_000, heard)
    logReading(store, { minutes: 40, format: 'book', title: 'Heard' }, '2026-11-09T09:00:00.000Z') // short title, switch left on Book
    expect(readingTotals(db, '2026-11-09').today).toBe(40)
    addBook(db, { title: 'Reading' }, NOW)
    logReading(store, { minutes: 30, format: 'book' }, '2026-11-09T10:00:00.000Z')
    expect(readingTotals(db, '2026-11-09').today).toBe(70)
  })
  it('a title in other-case Russian letters still counts, and 3 min heard does not hide 30 pages', () => {
    const { db, store } = setup()
    logReading(store, { minutes: 30, format: 'book', title: 'война' }, '2026-11-09T09:00:00.000Z')
    addBook(db, { title: 'Война' }, NOW)
    expect(readingTotals(db, '2026-11-09').today).toBe(30)
    const { db: db2 } = setup()
    const b = addBook(db2, { title: 'Both' }, NOW)!
    for (const [page, day] of [[10, '2026-11-08'], [40, '2026-11-09']] as const) db2.prepare('INSERT INTO page_marks (book_id, page, at, day) VALUES (?, ?, ?, ?)').run(b.id, page, `${day}T20:00:00.000Z`, day)
    for (const [min, heard] of [[0, '2026-11-09T08:00:00.000Z'], [3, '2026-11-09T08:10:00.000Z']] as const) db2.prepare('INSERT INTO book_listens (book_id, at, position_ms, heard_at) VALUES (?, ?, ?, ?)').run(b.id, heard, min * 60_000, heard)
    expect(readingTotals(db2, '2026-11-09').today).toBe(60)
    logReading(createStore(db2), { minutes: 1, format: 'book' }, '2026-11-09T21:00:00.000Z')
    expect(readingTotals(db2, '2026-11-09').today).toBe(3) // his log replaces the page guess, never what Audible measured
  })
  it('a page he gives for a book Audible heard is not added on top', () => {
    const { db } = setup()
    const a = addBook(db, { title: 'Heard' }, NOW)!
    for (const [min, heard] of [[0, '2026-11-09T08:00:00.000Z'], [40, '2026-11-09T08:40:00.000Z']] as const) db.prepare('INSERT INTO book_listens (book_id, at, position_ms, heard_at) VALUES (?, ?, ?, ?)').run(a.id, heard, min * 60_000, heard)
    for (const [page, day] of [[10, '2026-11-08'], [20, '2026-11-09']] as const) db.prepare('INSERT INTO page_marks (book_id, page, at, day) VALUES (?, ?, ?, ?)').run(a.id, page, `${day}T09:00:00.000Z`, day)
    expect(readingTotals(db, '2026-11-09').today).toBe(40)
  })
  it('a book that plays on while he sleeps counts only up to when he fell asleep', () => {
    const { db } = setup()
    const a = addBook(db, { title: 'Heard' }, NOW)!
    for (let m = 0; m <= 120; m += 10) { const at = new Date(Date.parse('2026-11-09T00:05:00.000Z') + m * 60_000).toISOString(); db.prepare('INSERT INTO book_listens (book_id, at, position_ms, heard_at) VALUES (?, ?, ?, ?)').run(a.id, at, m * 60_000, at) }
    expect(readingTotals(db, '2026-11-09').today).toBe(120)
    db.prepare("INSERT INTO sleep_sessions (start, end, duration_s, stages) VALUES ('2026-11-09T00:30:00.000Z', '2026-11-09T08:00:00.000Z', 27000, '[]')").run()
    expect(readingTotals(db, '2026-11-09').today).toBe(25)
    db.prepare('UPDATE sleep_sessions SET stages = ?').run(JSON.stringify([{ stage: 'light', start: '2026-11-09T00:30:00.000Z', end: '2026-11-09T01:15:00.000Z' }, { stage: 'awake', start: '2026-11-09T01:15:00.000Z', end: '2026-11-09T02:05:00.000Z' }]))
    expect(readingTotals(db, '2026-11-09').today).toBe(75) // awake again from 01:15
  })

  it('POST /api/reading: 201 with the reply; bad minutes, format or book are 400', async () => {
    const { db } = setup()
    const app = createApi(db)
    const book = addBook(db, { title: 'Dune' }, NOW)!
    const ok = await call(app, '/api/reading', 'POST', { minutes: 30, format: 'audio', bookId: book.id })
    expect(ok.status).toBe(201)
    expect(await ok.json()).toMatchObject({ kind: 'reading', name: 'Dune', value: 30, unit: 'audio', reply: 'Reading logged: 30m (audio) · 30m this week' })
    expect(listBooks(db)[0].status).toBe('reading')
    for (const b of [{ minutes: 0, format: 'book' }, { minutes: 601, format: 'book' }, { minutes: 1.5, format: 'book' }, { minutes: '30', format: 'book' }, { format: 'book' }, { minutes: 30, format: 'cd' }, { minutes: 30, format: 'book', bookId: 999 }]) {
      expect((await call(app, '/api/reading', 'POST', b)).status).toBe(400)
    }
    expect(db.prepare("SELECT COUNT(*) AS n FROM logs WHERE kind = 'reading'").get()).toEqual({ n: 1 })
  })

  it('PATCH /api/logs/:id: a reading log needs whole minutes 1-600; other logs are unaffected', async () => {
    const { db } = setup()
    const app = createApi(db)
    const r = await (await call(app, '/api/reading', 'POST', { minutes: 30, format: 'book' })).json()
    for (const value of [0, 601, 1.5, -5, '30']) expect((await call(app, `/api/logs/${r.id}`, 'PATCH', { value })).status).toBe(400)
    expect((await call(app, `/api/logs/${r.id}`, 'PATCH', { value: 45 })).status).toBe(200)
    expect(db.prepare('SELECT value FROM logs WHERE id = ?').get(r.id)).toEqual({ value: 45 })
    const m = await (await call(app, '/api/logs', 'POST', { kind: 'meal', name: 'toast', kcal: 200 })).json()
    expect((await call(app, `/api/logs/${m.id}`, 'PATCH', { value: 0 })).status).toBe(200)
  })

  it('/api/today (life) carries reading totals and the books being read; work does not', async () => {
    const { db } = setup()
    const app = createApi(db)
    const b = addBook(db, { title: 'Dune', author: 'Frank Herbert' }, NOW)!
    await call(app, '/api/reading', 'POST', { minutes: 25, format: 'book', bookId: b.id })
    const life = await (await call(app, '/api/today?side=life')).json()
    expect(life.reading).toEqual({ todayMin: 25, yesterdayMin: 0, weekMin: 25, current: [{ id: b.id, title: 'Dune', author: 'Frank Herbert' }] })
    expect(life.logs.filter((l: any) => l.kind === 'reading')).toHaveLength(1)
    expect((await (await call(app, '/api/today?side=work')).json()).reading).toBeUndefined()
  })
})

describe('dailies', () => {
  it('CRUD through the API: add, list today, rename, reorder, remove keeps ticks', async () => {
    const { db } = setup()
    const app = createApi(db)
    const a = await (await call(app, '/api/dailies', 'POST', { title: ' Stretch ' })).json()
    const b = await (await call(app, '/api/dailies', 'POST', { title: 'Vitamins', days: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] })).json()
    expect(a).toMatchObject({ title: 'Stretch', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], position: 0 })
    expect(b.days).toEqual(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']) // stored in Mon..Sun order
    expect((await (await call(app, '/api/dailies')).json()).map((d: any) => d.title)).toEqual(['Stretch', 'Vitamins'])
    expect(await (await call(app, `/api/dailies/${b.id}`, 'PATCH', { title: 'Vitamin D', position: 0 })).json()).toMatchObject({ title: 'Vitamin D', position: 0 })
    expect((await (await call(app, '/api/dailies?all=1')).json()).map((d: any) => [d.title, d.position])).toEqual([['Vitamin D', 0], ['Stretch', 1]])
    await call(app, `/api/dailies/${a.id}/tick`, 'POST')
    expect((await call(app, `/api/dailies/${a.id}`, 'DELETE')).status).toBe(200)
    expect((await (await call(app, '/api/dailies')).json()).map((d: any) => d.title)).toEqual(['Vitamin D'])
    expect(db.prepare('SELECT COUNT(*) AS n FROM daily_ticks').get()).toEqual({ n: 1 })
    expect((await call(app, `/api/dailies/${a.id}`, 'DELETE')).status).toBe(404)
    expect((await call(app, '/api/dailies/999', 'PATCH', { title: 'x' })).status).toBe(404)
    expect((await call(app, '/api/dailies/999/tick', 'POST')).status).toBe(404)
  })

  it('validation: title required, days must be a non-empty weekday list, position a whole number', async () => {
    const { db } = setup()
    const app = createApi(db)
    expect((await call(app, '/api/dailies', 'POST', { title: '  ' })).status).toBe(400)
    for (const days of [[], ['funday'], 'mon', [1]]) expect((await call(app, '/api/dailies', 'POST', { title: 'x', days })).status).toBe(400)
    const d = await (await call(app, '/api/dailies', 'POST', { title: 'x' })).json()
    expect((await call(app, `/api/dailies/${d.id}`, 'PATCH', { days: [] })).status).toBe(400)
    expect((await call(app, `/api/dailies/${d.id}`, 'PATCH', { title: '' })).status).toBe(400)
    expect((await call(app, `/api/dailies/${d.id}`, 'PATCH', { position: -1 })).status).toBe(400)
  })

  it('a Done key never unticks, and stays a tick when already ticked', () => {
    const { db } = setup()
    const d = addDaily(db, { title: 'Coffee' }, NOW)
    expect(toggleTick(db, d.id, NOW, true)?.done).toBe(true)
    expect(toggleTick(db, d.id, NOW, true)?.done).toBe(true)
    expect(toggleTick(db, d.id, NOW)?.done).toBe(false)
  })

  it('only dailies scheduled on the London weekday show; tick on another day is refused', () => {
    const { db } = setup()
    addDaily(db, { title: 'Weekday', days: ['mon', 'tue', 'wed', 'thu', 'fri'] }, NOW)
    const sat = addDaily(db, { title: 'Weekend', days: ['sat', 'sun'] }, NOW)
    expect(dailiesToday(db, NOW).map((d) => d.title)).toEqual(['Weekday']) // Thursday
    expect(dailiesToday(db, '2026-10-31T10:00:00.000Z').map((d) => d.title)).toEqual(['Weekend'])
    expect(toggleTick(db, sat.id, NOW)).toBeNull()
  })

  it('the London day decides: Sunday 23:30Z in BST is already Monday', () => {
    const { db } = setup()
    addDaily(db, { title: 'Mon only', days: ['mon'] }, NOW)
    expect(dailiesToday(db, '2026-10-18T23:30:00.000Z').map((d) => d.title)).toEqual(['Mon only'])
    expect(dailiesToday(db, '2026-10-18T22:30:00.000Z')).toEqual([])
  })

  it('tick toggles today, and the streak counts scheduled days', () => {
    const { db } = setup()
    const d = addDaily(db, { title: 'Stretch' }, NOW)
    expect(toggleTick(db, d.id, NOW)).toEqual({ done: true, streak: 1 })
    expect(dailiesToday(db, NOW)).toEqual([{ id: d.id, title: 'Stretch', done: true, streak: 1 }])
    expect(toggleTick(db, d.id, NOW)).toEqual({ done: false, streak: 0 })
    expect(dailiesToday(db, NOW)[0].done).toBe(false)
  })

  const ticks = (db: ReturnType<typeof openDb>, id: number, days: string[]) => days.forEach((day) => db.prepare('INSERT INTO daily_ticks (daily_id, day, at) VALUES (?, ?, ?)').run(id, day, `${day}T09:00:00.000Z`))
  const MON = '2026-11-02T12:00:00.000Z'

  it('streak: unscheduled days are skipped, a missed scheduled day breaks it, an unticked today is not a miss', () => {
    const { db } = setup()
    const d = addDaily(db, { title: 'Work thing', days: ['mon', 'tue', 'wed', 'thu', 'fri'] }, NOW)
    ticks(db, d.id, ['2026-10-29', '2026-10-30']) // Thu, Fri; Sat/Sun are not scheduled
    expect(dailyStreak(db, getDaily(db, d.id)!, '2026-11-02')).toBe(2) // Mon not yet ticked: counts back from Fri
    ticks(db, d.id, ['2026-11-02'])
    expect(dailyStreak(db, getDaily(db, d.id)!, '2026-11-02')).toBe(3)
    expect(dailiesToday(db, MON)[0]).toMatchObject({ done: true, streak: 3 })
    db.prepare("DELETE FROM daily_ticks WHERE day = '2026-10-30'").run() // Friday missed
    expect(dailyStreak(db, getDaily(db, d.id)!, '2026-11-02')).toBe(1)
  })

  it('streak across a daily with a gap in its own schedule (Mon/Wed/Fri)', () => {
    const { db } = setup()
    const d = addDaily(db, { title: 'Gym', days: ['mon', 'wed', 'fri'] }, NOW)
    ticks(db, d.id, ['2026-10-28', '2026-10-30', '2026-11-02']) // Wed, Fri, Mon; Tue/Thu are off days
    expect(dailyStreak(db, getDaily(db, d.id)!, '2026-11-02')).toBe(3)
  })

  it('XP: +5 once per daily per day; untick then tick again earns nothing; next day earns again', () => {
    const { db } = setup()
    const d = addDaily(db, { title: 'Stretch' }, NOW)
    const e = addDaily(db, { title: 'Vitamins' }, NOW)
    toggleTick(db, d.id, NOW)
    expect(totalXp(db)).toBe(5)
    toggleTick(db, d.id, NOW); toggleTick(db, d.id, NOW) // off, on
    expect(totalXp(db)).toBe(5)
    toggleTick(db, e.id, NOW)
    expect(totalXp(db)).toBe(10)
    toggleTick(db, d.id, '2026-10-30T09:00:00.000Z')
    expect(totalXp(db)).toBe(15)
  })

  it('matchDaily: exact title first, then a title contained in the words (3+ chars)', () => {
    const list = [{ id: 1, title: 'Stretch', done: false, streak: 0 }, { id: 2, title: 'Stretch legs', done: false, streak: 0 }, { id: 3, title: 'Vitamins', done: false, streak: 0 }]
    expect(matchDaily(list, 'stretch legs')?.id).toBe(2)
    expect(matchDaily(list, 'STRETCH')?.id).toBe(1)
    expect(matchDaily(list, 'my stretches')?.id).toBe(1)
    expect(matchDaily(list, 'took vitamins')?.id).toBe(3)
    expect(matchDaily(list, 'vitamin')).toBeNull() // the words are inside the title: no reverse match
    expect(matchDaily(list, 'vit')).toBeNull()
    expect(matchDaily([{ id: 9, title: 'Go', done: false, streak: 0 }], 'go for a walk')).toBeNull() // title under 3 chars
    expect(matchDaily(list, 'walk')).toBeNull()
    expect(matchDaily(list, '  ')).toBeNull()
  })

  it('capture tick: ticks the match, never unticks, an unmatched tick is handled like an unsorted message', async () => {
    const { db, store } = setup()
    const d = addDaily(db, { title: 'Stretch' }, NOW)
    const ai = fakeAi({ actions: [{ type: 'tick', title: 'my stretches' }] })
    expect((await ingestText(store, ai, 'did my stretches', NOW)).reply).toBe('Ticked: Stretch')
    expect(dailiesToday(db, NOW)[0].done).toBe(true)
    expect((await ingestText(store, ai, 'did my stretches', NOW)).reply).toBe('Already ticked today: Stretch')
    expect(dailiesToday(db, NOW)[0].done).toBe(true)
    const none = await ingestText(store, fakeAi({ actions: [{ type: 'tick', title: 'meditation' }] }), 'did meditation', NOW)
    expect(none.reply).toBe("Saved as a note — couldn't sort it.")
    expect(none.saved).toHaveLength(1)
    expect(d.id).toBeGreaterThan(0)
  })

  it('/api/today (life) carries dailies and the total count; /dailies lists ✅/⬜', async () => {
    const { db, store } = setup()
    const app = createApi(db)
    expect(await (await call(app, '/api/today?side=life')).json()).toMatchObject({ dailies: [], dailiesTotal: 0 })
    const a = await (await call(app, '/api/dailies', 'POST', { title: 'Stretch' })).json()
    await call(app, '/api/dailies', 'POST', { title: 'Vitamins' })
    await call(app, `/api/dailies/${a.id}/tick`, 'POST')
    const life = await (await call(app, '/api/today?side=life')).json()
    expect(life.dailies.map((d: any) => [d.title, d.done])).toEqual([['Stretch', true], ['Vitamins', false]])
    expect(life.dailiesTotal).toBe(2)
    const sent: string[] = []
    const bot = createBot('123:abc', 7, { store, ai: fakeAi(), transcribe: async () => '' })
    bot.api.config.use(async (_prev, method, payload) => { if (method === 'sendMessage') sent.push((payload as any).text); return { ok: true, result: { message_id: 1, date: 0, chat: { id: 7, type: 'private' } } } as any })
    bot.botInfo = { id: 1, is_bot: true, first_name: 'h', username: 'h', can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false } as any
    await bot.handleUpdate({ update_id: 1, message: { message_id: 1, date: 0, chat: { id: 7, type: 'private' }, from: { id: 7, is_bot: false, first_name: 'j' }, text: '/dailies', entities: [{ type: 'bot_command', offset: 0, length: 8 }] } } as any)
    expect(sent).toEqual(['✅ Stretch\n⬜ Vitamins'])
  })
})

describe('eveningNote', () => {
  it('does not exist before 17:00 London (BST included)', () => {
    const { db } = setup()
    expect(eveningNote(db, '2026-10-29T16:59:00.000Z')).toBeNull()
    expect(eveningNote(db, '2026-10-29T17:00:00.000Z')).not.toBeNull()
    expect(eveningNote(db, '2026-07-15T15:59:00.000Z')).toBeNull() // 16:59 BST
    expect(eveningNote(db, '2026-07-15T16:00:00.000Z')).not.toBeNull() // 17:00 BST
  })

  it('work line: rest day, light day, well done with lane split (fun excluded, zero lane omitted)', () => {
    const { db } = setup()
    const none = () => eveningNote(db, NOW)!.lines.join('\n')
    expect(none()).not.toMatch(/work blocks|rest day|Light work|Well done/) // no work: no line, and never "rest day"
    block(db, 'fun', 90)
    expect(none()).not.toMatch(/work blocks|rest day|Light work|Well done/)
    block(db, 'own', 20)
    expect(eveningNote(db, NOW)!.lines[0]).toBe('Light work day: 20 min logged.')
    block(db, 'client', 80)
    block(db, 'own', 150)
    expect(eveningNote(db, NOW)!.lines[0]).toBe('Well done: 4h 10m of work today (client 1h 20m, own 2h 50m).')
    const { db: db2 } = setup()
    block(db2, 'client', 60)
    expect(eveningNote(db2, NOW)!.lines[0]).toBe('Well done: 1h 0m of work today (client 1h 0m).')
  })

  it('food line: left before bed with the bedtime setting, over target, and none without a profile', () => {
    const { db, store } = setup()
    expect(eveningNote(db, NOW)!.lines.some((l) => /kcal|Protein/.test(l))).toBe(false) // no profile
    profile(store)
    const target = kcalTarget(db, NOW)!.target
    const fmt = (n: number) => n.toLocaleString('en-GB')
    meal(store, 1200, 95)
    expect(eveningNote(db, NOW)!.lines[0]).toBe(`${fmt(1200)} of ${fmt(target)} kcal so far — ${fmt(target - 1200)} left before bed at 23:00.`)
    store.setSetting('bedtime', '22:30')
    expect(eveningNote(db, NOW)!.lines[0]).toContain('before bed at 22:30.')
    meal(store, 1000, 0)
    expect(eveningNote(db, NOW)!.lines[0]).toBe(`You're ${fmt(2200 - target)} kcal over today's target.`)
  })

  it('protein line: target is kg × g/kg, remaining grams, gym-day suffix only when still short and tomorrow trains', () => {
    const { db, store } = setup()
    profile(store, 80) // 80 kg × 1.8 = 144
    meal(store, 500, 95)
    const protein = () => eveningNote(db, NOW)!.lines.find((l) => l.startsWith('Protein'))
    expect(protein()).toBe('Protein 95 of 128 g — 33 g to go.') // a rest day: 1.6 g/kg
    store.setSetting('training_days', 'thu') // an old weekday setting is ignored: only Larkspur Lifts makes a gym day (2026-11-11)
    expect(protein()).toBe('Protein 95 of 128 g — 33 g to go.')
    store.setSetting('protein_g_per_kg', '2')
    expect(protein()).toBe('Protein 95 of 144 g — 49 g to go.')
    meal(store, 300, 70)
    expect(protein()).toBe('Protein 165 of 144 g — target hit.')
  })

  it('protein from yesterday does not count; a London-day boundary meal does', () => {
    const { db, store } = setup()
    profile(store, 80)
    meal(store, 500, 50, '2026-10-28T23:30:00.000Z')
    expect(eveningNote(db, NOW)!.lines.find((l) => l.startsWith('Protein'))).toBe('Protein 0 of 128 g — 128 g to go.')
  })

  it('dailies left: names the undone ones, singular for one, absent when all done', () => {
    const { db } = setup()
    const a = addDaily(db, { title: 'Stretch' }, NOW), b = addDaily(db, { title: 'Vitamins' }, NOW)
    const has = () => eveningNote(db, NOW)!.lines.find((l) => /dail(y|ies) left/.test(l))
    expect(has()).toBe('2 dailies left: Stretch, Vitamins.')
    toggleTick(db, a.id, NOW)
    expect(has()).toBe('1 daily left: Vitamins.')
    toggleTick(db, b.id, NOW)
    expect(has()).toBeUndefined()
  })

  it('suggestion: a reading book under 30 min today, thanks at 30+, else a want book, else plain', () => {
    const { db, store } = setup()
    const last = () => eveningNote(db, NOW)!.lines.at(-1)
    expect(last()).toBe('Time to relax.')
    const want = addBook(db, { title: 'Want One' }, NOW)!
    expect(last()).toBe('Time to relax: start Want One?')
    const cur = addBook(db, { title: 'Current' }, NOW)!
    db.prepare("UPDATE books SET status = 'reading' WHERE id = ?").run(cur.id)
    expect(last()).toBe('Time to relax: 30 min of Current?')
    logReading(store, { minutes: 29, format: 'book', book: null, title: null }, '2026-10-29T10:00:00.000Z')
    expect(last()).toBe('Time to relax: 30 min of Current?')
    logReading(store, { minutes: 1, format: 'audio' }, '2026-10-29T11:00:00.000Z')
    expect(last()).toBe('Nice reading today. Time to relax.') // 30 min done: not the want book
    expect(want.id).toBeGreaterThan(0)
  })

  it('/api/today (life) carries evening and protein; the rings protein is null without a profile', async () => {
    const { db, store } = setup()
    const app = createApi(db)
    const life = await (await call(app, '/api/today?side=life')).json()
    expect(life.protein).toBeNull()
    expect('evening' in life).toBe(true)
    profile(store, 80); meal(store, 500, 40, new Date().toISOString())
    expect((await (await call(app, '/api/today?side=life')).json()).protein).toEqual({ eaten: 40, target: 128 })
    expect((await (await call(app, '/api/today?side=work')).json()).evening).toBeUndefined()
  })
})

describe('sendEvening (Telegram)', () => {
  const sender = () => { const sent: string[] = []; return { sent, send: async (t: string) => { sent.push(t); return 1 } } }

  it('gym nudge only when the week is tight (sessions owed >= days left counting tomorrow); NOW is Thursday', () => {
    const { db, store } = setup()
    profile(store, 80); meal(store, 500, 95)
    const protein = () => eveningNote(db, NOW)!.lines.find((l) => l.startsWith('Protein'))
    const gym = (days: string[], weekTarget = 3) => saveGym(db, { days, restDays: [], weekTarget, rampSteps: [], rampTicks: [], at: '', sessions: [] })
    gym([]) // owes 3, Fri-Sun = 3 days left: tight
    expect(protein()).toBe('Protein 95 of 128 g — 33 g to go. Tomorrow is a gym day, so get it in tonight.')
    gym(['2026-10-26']) // owes 2 < 3 days left: not tight
    expect(protein()).toBe('Protein 95 of 128 g — 33 g to go.')
    gym(['2026-10-29'], 4) // trained today, owes 3 >= 3: tight
    expect(protein()).toBe('Protein 95 of 144 g — 49 g to go. You trained today, so get it in tonight.')
    gym(['2026-10-26', '2026-10-29'], 4) // trained today, owes 2: not tight, so no "You trained today"
    expect(protein()).toBe('Protein 95 of 144 g — 49 g to go.')
  })

  it('sends once at evening_time, "Evening update" first, and again the next day', async () => {
    const { store } = setup()
    const { sent, send } = sender()
    await sendEvening(store, '2026-10-29T17:59:00.000Z', send)
    expect(sent).toEqual([])
    await sendEvening(store, '2026-10-29T18:00:00.000Z', send)
    expect(sent).toHaveLength(1)
    expect(sent[0].split('\n')[0]).toBe('Evening update')
    expect(sent[0]).not.toContain('No work blocks today')
    await sendEvening(store, '2026-10-29T18:30:00.000Z', send)
    await sendEvening(store, '2026-10-29T23:00:00.000Z', send)
    expect(sent).toHaveLength(1)
    await sendEvening(store, '2026-10-30T18:00:00.000Z', send)
    expect(sent).toHaveLength(2)
  })

  it('evening_time setting moves it; an evening_time before 17:00 waits for the note to exist and is not spent early', async () => {
    const { store } = setup()
    const { sent, send } = sender()
    store.setSetting('evening_time', '16:00')
    await sendEvening(store, '2026-10-29T16:30:00.000Z', send)
    expect(sent).toEqual([])
    await sendEvening(store, '2026-10-29T17:00:00.000Z', send)
    expect(sent).toHaveLength(1)
  })

  it('a failed send is not spent: the next tick tries again', async () => {
    const { store } = setup()
    const sent: string[] = []
    let fail = true
    const send = async (t: string) => { if (fail) throw new Error('telegram down'); sent.push(t); return 1 }
    await expect(sendEvening(store, '2026-10-29T18:00:00.000Z', send)).rejects.toThrow()
    fail = false
    await sendEvening(store, '2026-10-29T18:00:30.000Z', send)
    expect(sent).toHaveLength(1)
  })

  it('BST: 18:00 London is 17:00Z in summer', async () => {
    const { store } = setup()
    const { sent, send } = sender()
    await sendEvening(store, '2026-07-15T16:59:00.000Z', send)
    expect(sent).toEqual([])
    await sendEvening(store, '2026-07-15T17:00:00.000Z', send)
    expect(sent).toHaveLength(1)
  })
})

describe('evening settings', () => {
  const put = (app: ReturnType<typeof createApi>, b: unknown) => call(app, '/api/settings', 'PUT', b)

  it('defaults, update, and the round trip', async () => {
    const { db } = setup()
    const app = createApi(db)
    expect(await (await call(app, '/api/settings')).json()).toMatchObject({ bedtime: '23:00', evening_time: '18:00', protein_g_per_kg: '1.8' })
    expect((await put(app, { bedtime: '22:45', evening_time: '19:15', protein_g_per_kg: 2.2 })).status).toBe(200)
    expect(await (await call(app, '/api/settings')).json()).toMatchObject({ bedtime: '22:45', evening_time: '19:15', protein_g_per_kg: '2.2' })
    expect((await put(app, { training_days: 'mon,wed,fri' })).status).toBe(400) // gym days come from Larkspur Lifts now
  })

  it('bad HH:MM is 400; protein_g_per_kg must be 0.5-3.5; training_days is gone', async () => {
    const { db } = setup()
    const app = createApi(db)
    for (const b of [{ bedtime: '25:00' }, { bedtime: '9:30' }, { evening_time: 'late' }, { evening_time: 1830 },
      { protein_g_per_kg: 0.49 }, { protein_g_per_kg: 3.51 }, { protein_g_per_kg: 'lots' }, { protein_g_per_kg: '' }, { protein_g_per_kg: null }]) {
      expect((await put(app, b)).status, JSON.stringify(b)).toBe(400)
    }
    for (const b of [{ protein_g_per_kg: 0.5 }, { protein_g_per_kg: 3.5 }, { protein_g_per_kg: '1.8' }]) expect((await put(app, b)).status).toBe(200)
    expect(await (await call(app, '/api/settings')).json()).toMatchObject({ bedtime: '23:00', protein_g_per_kg: '1.8' }) // bad ones saved nothing
  })

  it('a stored bad bedtime falls back to 23:00 in the note', () => {
    const { db, store } = setup()
    profile(store)
    store.setSetting('bedtime', 'banana')
    expect(eveningNote(db, NOW)!.lines.find((l) => l.includes('before bed'))).toContain('before bed at 23:00.')
  })
})
