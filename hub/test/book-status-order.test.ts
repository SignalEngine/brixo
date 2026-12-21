import { describe, it, expect } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { ingestPhotos } from '../src/ingest.js'
import { addBook, listBooks } from '../src/books.js'
import { addFact, bookMemory, setPlace } from '../src/bookMemory.js'
import type { KindleItem } from '../src/ai.js'
import { fakeAi } from './fakes.js'

const AT = '2026-11-06T10:00:00.000Z', LATER = '2026-11-06T11:00:00.000Z'
const P = (n: number) => ({ jpeg: Buffer.from([n]), photoPath: `data/photos/${n}.jpg` })
const shot = (...items: KindleItem[]) => fakeAi({ understandPhoto: async () => ({ isFood: false, meal: null, description: null, kindleLibrary: items }) })
const kitem = (title: string, pct: number | null): KindleItem => ({ title, author: null, pct, flag: null })
const status = (db: ReturnType<typeof openDb>, t: string) => (db.prepare('SELECT status FROM books WHERE title = ?').get(t) as { status: string }).status

function api() {
  const db = openDb(':memory:')
  const app = createApi(db, { ai: fakeAi(), rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } })
  const OWNER = { 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' }
  const req = (method: string, path: string, body?: unknown, who: Record<string, string> = OWNER) => app.request(path, { method, headers: { 'content-type': 'application/json', ...who }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) })
  return { db, req }
}

describe('paused status', () => {
  it('the status route accepts paused and the list carries it', async () => {
    const t = api(); const b = addBook(t.db, { title: 'Dune' }, AT)!
    const r = await t.req('PATCH', `/api/books/${b.id}`, { status: 'paused' })
    expect(r.status).toBe(200)
    expect(await r.json()).toMatchObject({ status: 'paused' })
    expect(listBooks(t.db)[0].status).toBe('paused')
    expect((await t.req('PATCH', `/api/books/${b.id}`, { status: 'finished' })).status).toBe(400)
  })

  it('the spoiler gate treats paused like reading: only what is behind his place shows', () => {
    const db = openDb(':memory:'); const b = addBook(db, { title: 'Dune' }, AT)!
    setPlace(db, b.id, { chapter: 5, page: null, pct: null, source: 'chat' }, AT)
    addFact(db, b.id, { name: 'Early', chapter: 2, page: null, fact: 'a', look: null }, AT)
    addFact(db, b.id, { name: 'Late', chapter: 9, page: null, fact: 'b', look: null }, AT)
    db.prepare("UPDATE books SET status = 'paused' WHERE id = ?").run(b.id)
    expect(bookMemory(db, b.id)!.characters.map((c) => c.name)).toEqual(['Early'])
  })
})

describe('sync does not override his status', () => {
  it('Kindle sync with an unchanged % leaves a Not started book Not started', async () => {
    const s = createStore(openDb(':memory:'))
    await ingestPhotos(s, shot(kitem('Vampire', 1)), [P(1)], undefined, AT)
    s.db.prepare("UPDATE books SET status = 'want' WHERE title = 'Vampire'").run()
    await ingestPhotos(s, shot(kitem('Vampire', 1)), [P(1)], undefined, LATER)
    expect(status(s.db, 'Vampire')).toBe('want')
  })
  it('a forward % move flips want and paused to reading', async () => {
    const s = createStore(openDb(':memory:'))
    await ingestPhotos(s, shot(kitem('A', 1), kitem('B', 1)), [P(1)], undefined, AT)
    s.db.prepare("UPDATE books SET status = 'want' WHERE title = 'A'").run()
    s.db.prepare("UPDATE books SET status = 'paused' WHERE title = 'B'").run()
    await ingestPhotos(s, shot(kitem('A', 5), kitem('B', 5)), [P(1)], undefined, LATER)
    expect([status(s.db, 'A'), status(s.db, 'B')]).toEqual(['reading', 'reading'])
  })
  it('a % that moves back does not flip a paused book; read stays read', () => {
    const db = openDb(':memory:'); const a = addBook(db, { title: 'A' }, AT)!, b = addBook(db, { title: 'B' }, AT)!
    setPlace(db, a.id, { chapter: null, page: null, pct: 40, source: 'kindle' }, AT)
    db.prepare("UPDATE books SET status = 'paused' WHERE id = ?").run(a.id)
    setPlace(db, a.id, { chapter: null, page: null, pct: 30, source: 'kindle' }, LATER)
    expect(status(db, 'A')).toBe('paused')
    db.prepare("UPDATE books SET status = 'read' WHERE id = ?").run(b.id)
    setPlace(db, b.id, { chapter: 3, page: null, pct: null, source: 'chat' }, LATER)
    expect(status(db, 'B')).toBe('read')
  })
  it('his own chat or photo place starts the book even from Not started / Paused', () => {
    const db = openDb(':memory:'); const a = addBook(db, { title: 'A' }, AT)!, b = addBook(db, { title: 'B' }, AT)!
    db.prepare("UPDATE books SET status = 'paused' WHERE id = ?").run(b.id)
    setPlace(db, a.id, { chapter: 5, page: null, pct: null, source: 'chat' }, AT)
    setPlace(db, b.id, { chapter: 5, page: null, pct: null, source: 'photo' }, AT)
    expect([status(db, 'A'), status(db, 'B')]).toEqual(['reading', 'reading'])
  })
})

describe('POST /api/books/order', () => {
  it('writes sort_order = index in one go, shows in the list, survives a reopen of the list', async () => {
    const t = api(); const ids = ['A', 'B', 'C'].map((x) => addBook(t.db, { title: x }, AT)!.id)
    const r = await t.req('POST', '/api/books/order', { ids: [ids[2], ids[0]] })
    expect(r.status).toBe(200)
    const list = (await (await t.req('GET', '/api/books')).json()) as { id: number; sortOrder: number | null }[]
    expect(Object.fromEntries(list.map((b) => [b.id, b.sortOrder]))).toEqual({ [ids[0]]: 1, [ids[1]]: null, [ids[2]]: 0 })
  })
  it('is owner only and validates ids', async () => {
    const t = api(); const b = addBook(t.db, { title: 'A' }, AT)!
    const tv = { 'tailscale-user-login': 'tv@github', 'x-forwarded-for': '100.9.9.9' }
    expect((await t.req('POST', '/api/books/order', { ids: [b.id] }, tv)).status).toBe(403)
    expect((await t.req('POST', '/api/books/order', { ids: [b.id] }, {})).status).toBe(403)
    expect(t.db.prepare('SELECT sort_order FROM books').get()).toEqual({ sort_order: null })
    for (const ids of [[], 'x', [1, 1], [1.5], ['1']]) expect((await t.req('POST', '/api/books/order', { ids })).status).toBe(400)
  })
  it('moving a book to another status keeps its sort_order', async () => {
    const t = api(); const b = addBook(t.db, { title: 'A' }, AT)!
    await t.req('POST', '/api/books/order', { ids: [b.id] })
    await t.req('PATCH', `/api/books/${b.id}`, { status: 'paused' })
    expect(t.db.prepare('SELECT sort_order FROM books').get()).toEqual({ sort_order: 0 })
  })
})

// ---- review fixes round 1 ----
import { importAudible, type AudibleRow } from '../src/audible.js'
import { setBookStatus } from '../src/books.js'
import { logReading } from '../src/reading.js'

const arow = (pct: number | null, finished = false): AudibleRow => ({ asin: 'B1', title: 'Dune', authors: null, series_title: null, series_sequence: null, percent_complete: pct, is_finished: finished })
const hand = (db: ReturnType<typeof openDb>, id: number, st: 'paused' | 'want') => setBookStatus(db, id, st)

describe('S1 backward sync then return is not progress', () => {
  it('setPlace: paused at 40, sync 30, sync 40 stays Paused, sync 41 -> Reading', () => {
    const db = openDb(':memory:'); const a = addBook(db, { title: 'A' }, AT)!
    setPlace(db, a.id, { chapter: null, page: null, pct: 40, source: 'kindle' }, AT)
    hand(db, a.id, 'paused')
    setPlace(db, a.id, { chapter: null, page: null, pct: 30, source: 'kindle' }, '2026-11-06T11:00:00.000Z')
    setPlace(db, a.id, { chapter: null, page: null, pct: 40, source: 'kindle' }, '2026-11-06T12:00:00.000Z')
    expect(status(db, 'A')).toBe('paused')
    setPlace(db, a.id, { chapter: null, page: null, pct: 41, source: 'kindle' }, '2026-11-06T13:00:00.000Z')
    expect(status(db, 'A')).toBe('reading')
  })
  it('Kindle import path: same sequence', async () => {
    const s = createStore(openDb(':memory:'))
    await ingestPhotos(s, shot(kitem('A', 40)), [P(1)], undefined, AT)
    hand(s.db, (s.db.prepare("SELECT id FROM books WHERE title = 'A'").get() as { id: number }).id, 'paused')
    await ingestPhotos(s, shot(kitem('A', 30)), [P(1)], undefined, '2026-11-06T11:00:00.000Z')
    await ingestPhotos(s, shot(kitem('A', 40)), [P(1)], undefined, '2026-11-06T12:00:00.000Z')
    expect(status(s.db, 'A')).toBe('paused')
    await ingestPhotos(s, shot(kitem('A', 41)), [P(1)], undefined, '2026-11-06T13:00:00.000Z')
    expect(status(s.db, 'A')).toBe('reading')
  })
  it('Audible import path: same sequence', () => {
    const db = openDb(':memory:')
    importAudible(db, [arow(40)], AT)
    hand(db, (db.prepare('SELECT id FROM books').get() as { id: number }).id, 'paused')
    importAudible(db, [arow(30)], '2026-11-06T11:00:00.000Z')
    importAudible(db, [arow(40)], '2026-11-06T12:00:00.000Z')
    expect(status(db, 'Dune')).toBe('paused')
    importAudible(db, [arow(41)], '2026-11-06T13:00:00.000Z')
    expect(status(db, 'Dune')).toBe('reading')
  })
  it('chapter baseline: paused at chapter 5, sync chapter 5 stays, 6 flips', () => {
    const db = openDb(':memory:'); const a = addBook(db, { title: 'A' }, AT)!
    setPlace(db, a.id, { chapter: 5, page: null, pct: null, source: 'kindle' }, AT)
    hand(db, a.id, 'paused')
    setPlace(db, a.id, { chapter: 5, page: null, pct: null, source: 'audible' }, LATER)
    expect(status(db, 'A')).toBe('paused')
    setPlace(db, a.id, { chapter: 6, page: null, pct: null, source: 'audible' }, '2026-11-06T12:00:00.000Z')
    expect(status(db, 'A')).toBe('reading')
  })
})

describe('S2 a stale finished flag does not override a hand-set status', () => {
  it('Audible: re-import of is_finished keeps Paused; a flag that turns true afterwards marks Read', () => {
    const db = openDb(':memory:')
    importAudible(db, [arow(90, true)], AT)
    const id = (db.prepare('SELECT id FROM books').get() as { id: number }).id
    hand(db, id, 'paused')
    importAudible(db, [arow(90, true)], LATER)
    expect(status(db, 'Dune')).toBe('paused')
    importAudible(db, [arow(90, false)], '2026-11-06T12:00:00.000Z')
    importAudible(db, [arow(100, true)], '2026-11-06T13:00:00.000Z')
    expect(status(db, 'Dune')).toBe('read')
  })
  it('Audible: a book first seen finished after he set Paused is new, so Read', () => {
    const db = openDb(':memory:'); const a = addBook(db, { title: 'Dune' }, AT)!
    hand(db, a.id, 'paused')
    importAudible(db, [arow(100, true)], LATER)
    expect(status(db, 'Dune')).toBe('read')
  })
  it('Kindle: re-import of the read mark keeps Paused; a new read mark marks Read', async () => {
    const s = createStore(openDb(':memory:'))
    const done = (): KindleItem => ({ title: 'A', author: null, pct: null, flag: 'read' })
    await ingestPhotos(s, shot(done()), [P(1)], undefined, AT)
    expect(status(s.db, 'A')).toBe('read')
    hand(s.db, (s.db.prepare("SELECT id FROM books WHERE title = 'A'").get() as { id: number }).id, 'paused')
    await ingestPhotos(s, shot(done()), [P(1)], undefined, LATER)
    expect(status(s.db, 'A')).toBe('paused')
    await ingestPhotos(s, shot(kitem('A', 50)), [P(1)], undefined, '2026-11-06T12:00:00.000Z')
    await ingestPhotos(s, shot(done()), [P(1)], undefined, '2026-11-06T13:00:00.000Z')
    expect(status(s.db, 'A')).toBe('read')
  })
})

describe('S3 logging reading resumes a paused book', () => {
  it('want and paused both become reading', () => {
    const s = createStore(openDb(':memory:'))
    const a = addBook(s.db, { title: 'A' }, AT)!, b = addBook(s.db, { title: 'B' }, AT)!
    s.db.prepare("UPDATE books SET status = 'paused' WHERE id = ?").run(b.id)
    logReading(s, { minutes: 20, format: 'book', book: a }, AT)
    logReading(s, { minutes: 20, format: 'book', book: listBooks(s.db).find((x) => x.id === b.id)! }, AT)
    expect([status(s.db, 'A'), status(s.db, 'B')]).toEqual(['reading', 'reading'])
  })
})

describe('S5 order route validates ids', () => {
  it('an unknown id is a 400 and nothing is written', async () => {
    const t = api(); const a = addBook(t.db, { title: 'A' }, AT)!
    expect((await t.req('POST', '/api/books/order', { ids: [a.id, 9999] })).status).toBe(400)
    expect(t.db.prepare('SELECT sort_order FROM books').get()).toEqual({ sort_order: null })
    expect((await t.req('POST', '/api/books/order', { ids: [a.id] })).status).toBe(200)
  })
})

describe('review round 2', () => {
  it('one source\'s finished flag is not "new" because the other source said not finished', async () => {
    const s = createStore(openDb(':memory:'))
    importAudible(s.db, [{ ...arow(100, true), title: 'A' }], AT)
    const id = (s.db.prepare("SELECT id FROM books WHERE title = 'A'").get() as { id: number }).id
    hand(s.db, id, 'paused')
    await ingestPhotos(s, shot(kitem('A', 50)), [P(1)], undefined, LATER) // Kindle: no read ribbon
    importAudible(s.db, [{ ...arow(100, true), title: 'A' }], '2026-11-06T12:00:00.000Z') // unchanged Audible export
    expect(status(s.db, 'A')).toBe('paused')
  })
  it('books already finished before the migration are seeded, so pausing one survives the next export', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'hub-')), 'hub.db')
    const db = openDb(file)
    importAudible(db, [arow(100, true)], AT)
    db.exec('ALTER TABLE books DROP COLUMN sync_finished_audible'); db.exec('ALTER TABLE books DROP COLUMN sync_finished_kindle')
    db.close()
    const db2 = openDb(file)
    expect((db2.prepare('SELECT sync_finished_audible AS a, sync_finished_kindle AS k FROM books').get() as { a: number; k: number | null })).toEqual({ a: 1, k: null })
    hand(db2, (db2.prepare('SELECT id FROM books').get() as { id: number }).id, 'paused')
    importAudible(db2, [arow(100, true)], LATER)
    expect(status(db2, 'Dune')).toBe('paused')
  })
  it('Audible: a forward % on a book placed by photo resumes it; the photo place stays', () => {
    const db = openDb(':memory:')
    importAudible(db, [arow(40)], AT)
    const id = (db.prepare('SELECT id FROM books').get() as { id: number }).id
    setPlace(db, id, { chapter: 9, page: 120, pct: null, source: 'photo' }, AT)
    importAudible(db, [arow(42)], LATER)
    hand(db, id, 'paused')
    importAudible(db, [arow(42)], '2026-11-06T12:00:00.000Z')
    importAudible(db, [arow(41)], '2026-11-06T12:30:00.000Z')
    expect(status(db, 'Dune')).toBe('paused')
    importAudible(db, [arow(50)], '2026-11-06T13:00:00.000Z')
    const b = db.prepare('SELECT status, pos_chapter, pos_source, pos_pct FROM books WHERE id = ?').get(id)
    expect(b).toEqual({ status: 'reading', pos_chapter: 9, pos_source: 'photo', pos_pct: 50 })
  })
  it('Kindle: a forward % on a book placed by photo resumes it; the photo place stays', async () => {
    const s = createStore(openDb(':memory:'))
    await ingestPhotos(s, shot(kitem('A', 30)), [P(1)], undefined, AT)
    const id = (s.db.prepare("SELECT id FROM books WHERE title = 'A'").get() as { id: number }).id
    setPlace(s.db, id, { chapter: 4, page: 60, pct: null, source: 'photo' }, AT)
    hand(s.db, id, 'paused')
    await ingestPhotos(s, shot(kitem('A', 30)), [P(1)], undefined, LATER)
    expect(status(s.db, 'A')).toBe('paused')
    await ingestPhotos(s, shot(kitem('A', 45)), [P(1)], undefined, '2026-11-06T12:00:00.000Z')
    expect(s.db.prepare('SELECT status, pos_chapter, pos_source FROM books WHERE id = ?').get(id)).toEqual({ status: 'reading', pos_chapter: 4, pos_source: 'photo' })
  })
  it('a re-read he set to Reading survives an unchanged finished flag', () => {
    const db = openDb(':memory:')
    importAudible(db, [arow(100, true)], AT)
    setBookStatus(db, (db.prepare('SELECT id FROM books').get() as { id: number }).id, 'reading')
    importAudible(db, [arow(100, true)], LATER)
    expect(status(db, 'Dune')).toBe('reading')
  })
  it('a sync that cannot tell finished (no ribbon, no field) changes nothing', async () => {
    const s = createStore(openDb(':memory:'))
    const done = (): KindleItem => ({ title: 'A', author: null, pct: null, flag: 'read' })
    await ingestPhotos(s, shot(done()), [P(1)], undefined, AT)
    hand(s.db, (s.db.prepare("SELECT id FROM books WHERE title = 'A'").get() as { id: number }).id, 'paused')
    await ingestPhotos(s, shot(kitem('A', null)), [P(1)], undefined, LATER)
    await ingestPhotos(s, shot(done()), [P(1)], undefined, '2026-11-06T12:00:00.000Z')
    expect(status(s.db, 'A')).toBe('paused')
    const db = openDb(':memory:')
    importAudible(db, [arow(100, true)], AT)
    hand(db, (db.prepare('SELECT id FROM books').get() as { id: number }).id, 'paused')
    importAudible(db, [{ ...arow(100), is_finished: null }], LATER)
    importAudible(db, [arow(100, true)], '2026-11-06T12:00:00.000Z')
    expect(status(db, 'Dune')).toBe('paused')
  })
})
