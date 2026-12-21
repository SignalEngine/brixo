import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { addBook } from '../src/books.js'
import { bookMemory, findBook, setPlace } from '../src/bookMemory.js'
import { audibleTick, importAudible, type AudibleRow } from '../src/audible.js'

const AT = '2026-11-06T10:00:00.000Z'
const rows = JSON.parse(readFileSync(new URL('./fixtures/audible-library.json', import.meta.url), 'utf8')) as AudibleRow[]
const mk = () => openDb(':memory:')
const book = (db: ReturnType<typeof mk>, t: string) => findBook(db, t)!

describe('importAudible matching', () => {
  it('Dune and Audible "Dune Messiah" are two books', () => {
    const db = mk()
    addBook(db, { title: 'Dune', author: null }, AT)
    importAudible(db, [{ asin: 'B1', title: 'Dune Messiah', authors: null, series_title: null, series_sequence: null, percent_complete: 10, is_finished: false }], AT)
    expect(db.prepare('SELECT title FROM books ORDER BY id').all()).toEqual([{ title: 'Dune' }, { title: 'Dune Messiah' }])
  })
  it('new and matched Audible books become audio, a type he set is kept', () => {
    const db = mk()
    addBook(db, { title: 'Dune', author: null }, AT)
    addBook(db, { title: 'Emma', author: null }, AT)
    db.prepare("UPDATE books SET format = 'paper' WHERE title = 'Emma'").run()
    const row = (asin: string, title: string): AudibleRow => ({ asin, title, authors: null, series_title: null, series_sequence: null, percent_complete: 10, is_finished: false })
    importAudible(db, [row('B1', 'Dune'), row('B2', 'Emma'), row('B3', 'Hyperion')], AT)
    expect(db.prepare('SELECT title, format FROM books ORDER BY id').all()).toEqual([{ title: 'Dune', format: 'audio' }, { title: 'Emma', format: 'paper' }, { title: 'Hyperion', format: 'audio' }])
  })
  it('a percent that has not moved keeps the old place time', () => {
    const db = mk()
    const row: AudibleRow = { asin: 'B1', title: 'Dune', authors: null, series_title: null, series_sequence: null, percent_complete: 10, is_finished: false }
    importAudible(db, [row], AT)
    importAudible(db, [row], '2026-11-07T10:00:00.000Z')
    expect(bookMemory(db, book(db, 'Dune').id)!.place.at).toBe(AT)
    importAudible(db, [{ ...row, percent_complete: 12 }], '2026-11-08T10:00:00.000Z')
    expect(bookMemory(db, book(db, 'Dune').id)!.place).toMatchObject({ pct: 12, at: '2026-11-08T10:00:00.000Z' })
  })
  it('rows with no series columns (the real export) all import', () => {
    const db = mk()
    const bare = [{ asin: 'A1', title: 'One', authors: 'X', percent_complete: 0, is_finished: true }, { asin: 'A2', title: 'Two', authors: 'Y', percent_complete: 29, is_finished: false }] as unknown as AudibleRow[]
    expect(importAudible(db, bare, AT)).toEqual({ added: 2, updated: 0 })
    expect(book(db, 'Two').status).toBe('reading')
  })
})

describe('importAudible', () => {
  it('finished book is read', () => {
    const db = mk()
    expect(importAudible(db, rows, AT)).toEqual({ added: 3, updated: 0 })
    expect(book(db, 'Dungeons and Dragons: A Short History').status).toBe('read')
  })

  it('in-progress book is reading with pct; 0% is want; series and asin are kept', () => {
    const db = mk()
    importAudible(db, rows, AT)
    const m = bookMemory(db, book(db, 'Brigands and Breadknives').id)!
    expect(m.book.status).toBe('reading')
    expect(m.place).toMatchObject({ chapter: null, pct: 42.5, source: 'audible' })
    expect(book(db, 'Not Started Yet').status).toBe('want')
    expect(db.prepare("SELECT series, series_no, asin, source FROM books WHERE asin = 'B000000002'").get()).toEqual({ series: 'Legends & Lattes', series_no: 3, asin: 'B000000002', source: 'audible' })
  })

  it('audible pct never replaces a photo chapter', () => {
    const db = mk()
    const b = addBook(db, { title: 'Brigands and Breadknives', author: 'Travis Baldree' }, AT)!
    setPlace(db, b.id, { chapter: 11, page: 79, pct: null, source: 'photo' }, AT)
    importAudible(db, rows, '2026-11-06T11:00:00.000Z')
    expect(bookMemory(db, b.id)!.place).toMatchObject({ chapter: 11, page: 79, pct: 42.5, source: 'photo' })
    expect(db.prepare('SELECT count(*) AS n FROM books').get()).toEqual({ n: 3 })
  })

  it('second import updates, does not duplicate', () => {
    const db = mk()
    importAudible(db, rows, AT)
    expect(importAudible(db, rows.map((r) => (r.asin === 'B000000002' ? { ...r, percent_complete: 60 } : r)), '2026-11-07T10:00:00.000Z')).toEqual({ added: 0, updated: 3 })
    expect(db.prepare('SELECT count(*) AS n FROM books').get()).toEqual({ n: 3 })
    expect(bookMemory(db, book(db, 'Brigands').id)!.place.pct).toBe(60)
  })

  it('a dropped book stays dropped; a finished one is read even if it was want', () => {
    const db = mk()
    importAudible(db, rows, AT)
    db.prepare("UPDATE books SET status = 'dropped' WHERE asin = 'B000000002'").run()
    db.prepare("UPDATE books SET status = 'want' WHERE asin = 'B000000001'").run()
    importAudible(db, rows, '2026-11-07T10:00:00.000Z')
    expect(book(db, 'Brigands').status).toBe('dropped')
    expect(book(db, 'Short History').status).toBe('read')
  })

  it('string is_finished "True" counts as finished', () => {
    const db = mk()
    importAudible(db, [{ ...rows[2], is_finished: 'True' }], AT)
    expect(book(db, 'Not Started Yet').status).toBe('read')
  })
})

describe('audibleTick', () => {
  it('with no auth (run returns null) is a no-op', async () => {
    const db = mk()
    await audibleTick(db, AT, async () => null)
    expect(db.prepare('SELECT count(*) AS n FROM books').get()).toEqual({ n: 0 })
    expect(createStore(db).getSetting('audible_last', '')).toBe('')
  })

  it('imports once per London day', async () => {
    const db = mk()
    let runs = 0
    const run = async () => { runs++; return JSON.stringify(rows) }
    await audibleTick(db, AT, run)
    await audibleTick(db, '2026-11-06T18:00:00.000Z', run)
    expect(runs).toBe(1)
    expect(db.prepare('SELECT count(*) AS n FROM books').get()).toEqual({ n: 3 })
    await audibleTick(db, '2026-11-07T08:00:00.000Z', run)
    expect(runs).toBe(2)
  })

  it('a failing export stores nothing, is tried once that day, and never throws', async () => {
    const db = mk()
    let runs = 0
    const bad = async (): Promise<string | null> => { runs++; throw new Error('secret account detail') }
    await audibleTick(db, AT, bad)
    await audibleTick(db, AT, bad)
    expect(runs).toBe(1)
    expect(db.prepare('SELECT count(*) AS n FROM books').get()).toEqual({ n: 0 })
  })

  it('unparseable output stores nothing', async () => {
    const db = mk()
    await audibleTick(db, AT, async () => 'not json')
    expect(db.prepare('SELECT count(*) AS n FROM books').get()).toEqual({ n: 0 })
  })
})

describe('audible author', () => {
  it('same title by a different author is a new book; same author matches', () => {
    const db = openDb(':memory:')
    addBook(db, { title: 'Home', author: 'Toni Morrison' }, AT)
    const row = (authors: string) => ({ asin: authors, title: 'Home', authors, series_title: null, series_sequence: null, percent_complete: 10, is_finished: false })
    importAudible(db, [row('Marilynne Robinson')], AT)
    expect(db.prepare('SELECT count(*) AS n FROM books').get()).toEqual({ n: 2 })
    importAudible(db, [row('Toni Morrison')], AT)
    expect(db.prepare('SELECT count(*) AS n FROM books').get()).toEqual({ n: 2 })
  })
})
