import { describe, it, expect } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/db.js'
import { addBook } from '../src/books.js'
import { setPlace } from '../src/bookMemory.js'
import { minutesOn, pagesOn } from '../src/readingDays.js'

function setup() {
  const db = openDb(':memory:')
  const id = addBook(db, { title: 'Paper Book', author: 'A' }, '2026-11-01T10:00:00.000Z')!.id
  return { db, id }
}
const chat = (page: number | null) => ({ chapter: null, page, pct: null, source: 'chat' as const })
const marks = (db: ReturnType<typeof openDb>, id: number) => db.prepare('SELECT page, day FROM page_marks WHERE book_id = ? ORDER BY id').all(id)

describe('page marks (T1)', () => {
  it('a place set before noon London is credited to the previous day', () => {
    const { db, id } = setup()
    setPlace(db, id, chat(120), '2026-11-07T08:00:00.000Z', true)
    expect(marks(db, id)).toEqual([{ page: 120, day: '2026-11-06' }])
  })
  it('only the morning page answer goes to yesterday: a live place before noon (a timed read) stays on its own day', () => {
    const { db, id } = setup()
    setPlace(db, id, chat(130), '2026-11-07T10:00:00.000Z')
    expect(marks(db, id)).toEqual([{ page: 130, day: '2026-11-07' }])
  })
  it('a place set after noon London is credited to its own day', () => {
    const { db, id } = setup()
    setPlace(db, id, chat(120), '2026-11-07T14:00:00.000Z')
    expect(marks(db, id)).toEqual([{ page: 120, day: '2026-11-07' }])
  })
  it('noon London sharp counts as its own day; BST uses London time', () => {
    const { db, id } = setup()
    setPlace(db, id, chat(50), '2026-07-07T10:59:00.000Z', true) // 11:59 BST -> previous day
    setPlace(db, id, chat(60), '2026-07-08T11:00:00.000Z', true) // 12:00 BST -> own day
    expect(marks(db, id)).toEqual([{ page: 50, day: '2026-07-06' }, { page: 60, day: '2026-07-08' }])
  })
  it('a place with no page makes no mark', () => {
    const { db, id } = setup()
    setPlace(db, id, chat(null), '2026-11-07T08:00:00.000Z')
    expect(marks(db, id)).toEqual([])
  })
  it('a stale place (older than the stored one) stores nothing and marks nothing', () => {
    const { db, id } = setup()
    setPlace(db, id, chat(120), '2026-11-07T14:00:00.000Z')
    setPlace(db, id, chat(90), '2026-11-07T13:00:00.000Z')
    expect(marks(db, id)).toEqual([{ page: 120, day: '2026-11-07' }])
  })
})

describe('page marks seed', () => {
  it('a database from before page marks gets each book\'s current page as its first mark, once', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'marks-')), 'hub.db')
    const db = openDb(file)
    const id = addBook(db, { title: 'Old Book', author: 'A' }, '2026-11-01T10:00:00.000Z')!.id
    db.prepare("UPDATE books SET pos_page = 79, pos_at = '2026-11-06T21:01:50.381Z' WHERE id = ?").run(id)
    db.exec('DROP TABLE page_marks'); db.close()
    const again = openDb(file); again.close()
    const third = openDb(file)
    expect(third.prepare('SELECT page, day FROM page_marks').all()).toEqual([{ page: 79, day: '2026-11-06' }])
  })
})

describe('pagesOn (T2)', () => {
  it('max page up to the day minus max page before it', () => {
    const { db, id } = setup()
    setPlace(db, id, chat(100), '2026-11-05T15:00:00.000Z')
    setPlace(db, id, chat(130), '2026-11-06T15:00:00.000Z')
    setPlace(db, id, chat(125), '2026-11-07T15:00:00.000Z')
    expect(pagesOn(db, id, '2026-11-06')).toBe(30)
    expect(pagesOn(db, id, '2026-11-07')).toBe(0) // went back: not negative
    expect(pagesOn(db, id, '2026-11-05')).toBeNull() // no earlier mark
  })
  it('a day with no mark of its own reads 0 when an earlier mark exists', () => {
    const { db, id } = setup()
    setPlace(db, id, chat(100), '2026-11-05T15:00:00.000Z')
    expect(pagesOn(db, id, '2026-11-06')).toBe(0)
  })
  it('null for a book with no marks', () => {
    const { db, id } = setup()
    expect(pagesOn(db, id, '2026-11-06')).toBeNull()
  })
})

describe('minutesOn (T4)', () => {
  const log = (db: ReturnType<typeof openDb>, name: string, value: number, at: string) =>
    db.prepare("INSERT INTO logs (kind, side, name, value, unit, raw, at) VALUES ('reading', 'life', ?, ?, 'book', ?, ?)").run(name, value, name, at)
  const paper = (db: ReturnType<typeof openDb>, id: number, pph: number | null) => db.prepare("UPDATE books SET format = 'paper', pages_per_hour = ? WHERE id = ?").run(pph, id)
  const listen = (db: ReturnType<typeof openDb>, id: number, pos: number, heard: string) => db.prepare('INSERT INTO book_listens (book_id, at, position_ms, heard_at) VALUES (?, ?, ?, ?)').run(id, heard, pos, heard)

  it('timed: logged minutes for that book that day win, even over a pages figure', () => {
    const { db, id } = setup(); paper(db, id, 30)
    setPlace(db, id, chat(100), '2026-11-05T15:00:00.000Z'); setPlace(db, id, chat(130), '2026-11-06T15:00:00.000Z')
    log(db, 'Paper Book', 25, '2026-11-06T20:00:00.000Z'); log(db, 'Paper Book', 5, '2026-11-06T21:00:00.000Z'); log(db, 'Other', 99, '2026-11-06T20:00:00.000Z')
    expect(minutesOn(db, id, '2026-11-06')).toEqual({ min: 30, how: 'timed' })
  })
  it('pages: paper with a speed and pages read -> pages / pph * 60', () => {
    const { db, id } = setup(); paper(db, id, 30)
    setPlace(db, id, chat(100), '2026-11-05T15:00:00.000Z'); setPlace(db, id, chat(130), '2026-11-06T15:00:00.000Z')
    expect(minutesOn(db, id, '2026-11-06')).toEqual({ min: 60, how: 'pages' })
  })
  it('no speed -> null, never an invented figure', () => {
    const { db, id } = setup(); paper(db, id, null)
    setPlace(db, id, chat(100), '2026-11-05T15:00:00.000Z'); setPlace(db, id, chat(130), '2026-11-06T15:00:00.000Z')
    expect(minutesOn(db, id, '2026-11-06')).toBeNull()
  })
  it('no pages read that day -> null', () => {
    const { db, id } = setup(); paper(db, id, 30)
    setPlace(db, id, chat(100), '2026-11-05T15:00:00.000Z')
    expect(minutesOn(db, id, '2026-11-06')).toBeNull()
  })
  it('audible: forward moves between the day\'s samples', () => {
    const { db, id } = setup()
    listen(db, id, 0, '2026-11-06T20:00:00.000Z'); listen(db, id, 10 * 60_000, '2026-11-06T20:10:00.000Z'); listen(db, id, 25 * 60_000, '2026-11-06T20:30:00.000Z')
    expect(minutesOn(db, id, '2026-11-06')).toEqual({ min: 25, how: 'audible' })
  })
  it('audible cap: a 3 h jump in a 10 min gap counts 10 min', () => {
    const { db, id } = setup()
    listen(db, id, 0, '2026-11-06T20:00:00.000Z'); listen(db, id, 3 * 3600_000, '2026-11-06T20:10:00.000Z')
    expect(minutesOn(db, id, '2026-11-06')).toEqual({ min: 10, how: 'audible' })
  })
  it('audible: going back counts nothing', () => {
    const { db, id } = setup()
    listen(db, id, 900_000, '2026-11-06T20:00:00.000Z'); listen(db, id, 100_000, '2026-11-06T20:10:00.000Z')
    expect(minutesOn(db, id, '2026-11-06')).toBeNull()
  })
  it('audible: the day\'s first sample counts what moved since an earlier day, never more than the time since midnight', () => {
    const { db, id } = setup()
    listen(db, id, 600_000, '2026-11-05T22:00:00.000Z'); listen(db, id, 2_100_000, '2026-11-06T08:25:00.000Z')
    expect(minutesOn(db, id, '2026-11-06')).toEqual({ min: 25, how: 'audible' })
    listen(db, id, 3_300_000, '2026-11-07T00:10:00.000Z')
    expect(minutesOn(db, id, '2026-11-07')).toEqual({ min: 10, how: 'audible' })
    listen(db, id, 3_900_000, '2026-11-10T09:00:00.000Z') // days later: the sample before is still found
    expect(minutesOn(db, id, '2026-11-10')).toEqual({ min: 10, how: 'audible' })
    listen(db, id, 14_700_000, '2026-11-12T17:00:00.000Z') // three hours on, across days: a skip or a missed sample
    expect(minutesOn(db, id, '2026-11-12')).toBeNull()
  })
  it('audible: a pair across midnight counts on the day it ended', () => {
    const { db, id } = setup()
    listen(db, id, 0, '2026-11-06T23:55:00.000Z'); listen(db, id, 10 * 60_000, '2026-11-07T00:05:00.000Z')
    expect([minutesOn(db, id, '2026-11-06'), minutesOn(db, id, '2026-11-07')]).toEqual([null, { min: 10, how: 'audible' }])
  })
  it('two books with one title: a reading log is credited to neither', () => {
    const { db, id } = setup()
    db.prepare("UPDATE books SET author = 'B' WHERE id = ?").run(id)
    addBook(db, { title: 'Paper Book', author: 'C' }, '2026-11-01T10:00:00.000Z')
    log(db, 'Paper Book', 30, '2026-11-06T20:00:00.000Z')
    expect(minutesOn(db, id, '2026-11-06')).toBeNull()
  })
  it('nothing at all -> null', () => { const { db, id } = setup(); expect(minutesOn(db, id, '2026-11-06')).toBeNull() })
})
