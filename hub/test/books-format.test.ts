import { describe, it, expect } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { addBook, listBooks } from '../src/books.js'
import { setPlace } from '../src/bookMemory.js'
import { fakeAi } from './fakes.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const AT = '2026-11-06T10:00:00.000Z'

describe('books.format backfill', () => {
  it('fills format once from source / pos_source, only where NULL', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'fmt-')), 'h.db')
    const first = openDb(path)
    const mk = (title: string, source: string, posSource: string | null) => {
      first.prepare('INSERT INTO books (title, at, source, pos_source) VALUES (?, ?, ?, ?)').run(title, AT, source, posSource)
    }
    mk('A', 'audible', null); mk('K', 'kindle', null); mk('P', 'manual', 'photo'); mk('M', 'manual', null); mk('AK', 'audible', 'photo')
    first.exec('ALTER TABLE books DROP COLUMN format') // simulate a DB from before the column
    first.close()
    const db = openDb(path)
    const f = (t: string) => (db.prepare('SELECT format FROM books WHERE title = ?').get(t) as { format: string | null }).format
    expect([f('A'), f('K'), f('P'), f('M'), f('AK')]).toEqual(['audio', 'kindle', 'paper', null, 'audio'])
    // a format Robin set survives a reopen (no second backfill)
    db.prepare("UPDATE books SET format = 'paper' WHERE title = 'A'").run()
    db.close()
    expect((openDb(path).prepare("SELECT format FROM books WHERE title = 'A'").get() as { format: string }).format).toBe('paper')
  })
})

function setup() {
  const db = openDb(':memory:')
  const app = createApi(db, { ai: fakeAi({}) })
  const req = (method: string, path: string, body?: unknown) => app.request(path, { method, headers: { 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) })
  return { db, req }
}

describe('POST /api/books/:id/format', () => {
  it('sets a valid format and returns the Book', async () => {
    const t = setup(); const b = addBook(t.db, { title: 'Baited', author: 'RR Haywood' }, AT)!
    const r = await t.req('POST', `/api/books/${b.id}/format`, { format: 'kindle' })
    expect(r.status).toBe(200)
    expect(await r.json()).toMatchObject({ id: b.id, format: 'kindle' })
  })
  it('400 on a bad format, 404 on an unknown id', async () => {
    const t = setup(); const b = addBook(t.db, { title: 'Baited' }, AT)!
    expect((await t.req('POST', `/api/books/${b.id}/format`, { format: 'vinyl' })).status).toBe(400)
    expect((await t.req('POST', `/api/books/${b.id}/format`, {})).status).toBe(400)
    expect((await t.req('POST', '/api/books/9999/format', { format: 'audio' })).status).toBe(404)
    expect((await t.req('POST', '/api/books/abc/format', { format: 'audio' })).status).toBe(404)
  })
})

describe('list carries format, place, cover', () => {
  it('has the place and a null format on a fresh book', async () => {
    const t = setup(); const b = addBook(t.db, { title: 'Brigands' }, AT)!
    setPlace(t.db, b.id, { chapter: 4, page: 60, pct: null, source: 'photo' }, AT)
    const list = (await (await t.req('GET', '/api/books')).json()) as any[]
    expect(list[0]).toMatchObject({ format: null, cover: false, place: { chapter: 4, page: 60, pct: null, at: AT } })
    expect(listBooks(t.db)[0].place.at).toBe(AT)
  })
})
