import { describe, it, expect, vi, afterEach } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { addBook } from '../src/books.js'
import { fakeAi } from './fakes.js'

afterEach(() => vi.useRealTimers())
function setup() {
  const db = openDb(':memory:')
  const app = createApi(db, { ai: fakeAi({}) })
  const id = addBook(db, { title: 'Paper Book', author: 'A' }, '2026-11-01T10:00:00.000Z')!.id
  const req = (path: string, body?: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })
  const clock = (iso: string) => vi.setSystemTime(new Date(iso))
  vi.useFakeTimers({ toFake: ['Date'] })
  return { db, app, id, req, clock, start: (page: number) => req(`/api/books/${id}/session/start`, { page }), stop: (page: number) => req(`/api/books/${id}/session/stop`, { page }) }
}
const pph = (db: ReturnType<typeof openDb>, id: number) => (db.prepare('SELECT pages_per_hour AS p FROM books WHERE id = ?').get(id) as { p: number | null }).p

describe('timed session (T3)', () => {
  it('start then stop: sets the place, logs minutes, stores the speed', async () => {
    const t = setup()
    t.clock('2026-11-07T20:00:00.000Z'); expect((await t.start(100)).status).toBe(200)
    t.clock('2026-11-07T21:00:00.000Z'); const r = await t.stop(140)
    expect(r.status).toBe(200)
    expect(pph(t.db, t.id)).toBe(40)
    expect(t.db.prepare('SELECT pos_page, pos_source FROM books WHERE id = ?').get(t.id)).toEqual({ pos_page: 140, pos_source: 'chat' })
    expect(t.db.prepare("SELECT name, value, unit FROM logs WHERE kind = 'reading'").all()).toEqual([{ name: 'Paper Book', value: 60, unit: 'book' }])
  })
  it('the second session blends: round((old*2 + this)/3, 1)', async () => {
    const t = setup()
    t.clock('2026-11-07T20:00:00.000Z'); await t.start(100)
    t.clock('2026-11-07T21:00:00.000Z'); await t.stop(140) // 40
    t.clock('2026-11-08T20:00:00.000Z'); await t.start(140)
    t.clock('2026-11-08T21:00:00.000Z'); await t.stop(155) // 15 -> (80+15)/3 = 31.666 -> 31.7
    expect(pph(t.db, t.id)).toBe(31.7)
  })
  it('stop with no start is 409 and changes nothing', async () => {
    const t = setup()
    t.clock('2026-11-07T21:00:00.000Z')
    expect((await t.stop(140)).status).toBe(409)
    expect(pph(t.db, t.id)).toBeNull()
    expect(t.db.prepare("SELECT COUNT(*) AS n FROM logs WHERE kind = 'reading'").get()).toEqual({ n: 0 })
  })
  it.each([['page not past start', 100, 60], ['page before start', 90, 60], ['under 5 minutes', 120, 4], ['over 600 minutes', 120, 601]])('%s is 400, clears the session, stores nothing', async (_n, page, mins) => {
    const t = setup()
    t.clock('2026-11-07T10:00:00.000Z'); await t.start(100)
    t.clock(new Date(Date.parse('2026-11-07T10:00:00.000Z') + mins * 60_000).toISOString())
    expect((await t.stop(page)).status).toBe(400)
    expect(pph(t.db, t.id)).toBeNull()
    expect((await t.stop(130)).status).toBe(409) // session cleared
    expect(t.db.prepare("SELECT COUNT(*) AS n FROM logs WHERE kind = 'reading'").get()).toEqual({ n: 0 })
  })
  it('exactly 5 and exactly 600 minutes are accepted', async () => {
    for (const mins of [5, 600]) {
      const t = setup()
      t.clock('2026-11-07T10:00:00.000Z'); await t.start(100)
      t.clock(new Date(Date.parse('2026-11-07T10:00:00.000Z') + mins * 60_000).toISOString())
      expect((await t.stop(110)).status).toBe(200)
    }
  })
  it('bad page and unknown book are refused', async () => {
    const t = setup()
    expect((await t.start(0)).status).toBe(400)
    expect((await t.req('/api/books/999/session/start', { page: 5 })).status).toBe(404)
    expect((await t.req('/api/books/999/session/stop', { page: 5 })).status).toBe(404)
  })
  it('a place set by stop keeps the chapter he was in', async () => {
    const t = setup()
    t.db.prepare('UPDATE books SET pos_chapter = 7, pos_page = 90, pos_at = ? WHERE id = ?').run('2026-11-07T08:00:00.000Z', t.id)
    t.clock('2026-11-07T20:00:00.000Z'); await t.start(90)
    t.clock('2026-11-07T21:00:00.000Z'); await t.stop(120)
    expect(t.db.prepare('SELECT pos_chapter, pos_page FROM books WHERE id = ?').get(t.id)).toEqual({ pos_chapter: 7, pos_page: 120 })
  })
  it('memory carries pagesPerHour and the open session', async () => {
    const t = setup()
    t.clock('2026-11-07T20:00:00.000Z'); await t.start(100)
    const m = await (await t.req(`/api/books/${t.id}/session/start`, { page: 100 })).json() as any
    expect(m.session).toEqual({ page: 100, at: '2026-11-07T20:00:00.000Z' })
    expect(m.pagesPerHour).toBeNull()
  })
})

describe('GET /api/reading/day (T6)', () => {
  it('paper+timed, paper+pages-only and audible each show; empty books do not', async () => {
    const t = setup()
    const mk = (title: string, format: string) => { const b = addBook(t.db, { title }, '2026-11-01T10:00:00.000Z')!.id; t.db.prepare('UPDATE books SET format = ? WHERE id = ?').run(format, b); return b }
    const timed = mk('Timed', 'paper'), pagesOnly = mk('Pages only', 'paper'), aud = mk('Audible', 'audio'); mk('Untouched', 'paper')
    const mark = (b: number, page: number, day: string) => t.db.prepare('INSERT INTO page_marks (book_id, page, at, day) VALUES (?, ?, ?, ?)').run(b, page, day, day)
    for (const b of [timed, pagesOnly]) { mark(b, 100, '2026-11-05'); mark(b, 130, '2026-11-06') }
    t.db.prepare("UPDATE books SET pages_per_hour = 30 WHERE id = ?").run(timed)
    t.db.prepare("INSERT INTO logs (kind, side, name, value, unit, raw, at) VALUES ('reading', 'life', 'Timed', 45, 'book', 'Timed', '2026-11-06T20:00:00.000Z')").run()
    for (const [pos, at] of [[0, '2026-11-06T20:00:00.000Z'], [900_000, '2026-11-06T20:15:00.000Z']] as const) t.db.prepare('INSERT INTO book_listens (book_id, at, position_ms, heard_at) VALUES (?, ?, ?, ?)').run(aud, at, pos, at)
    const rows = await (await t.app.request('/api/reading/day?day=2026-11-06')).json()
    expect(rows).toEqual([
      { bookId: timed, title: 'Timed', format: 'paper', pages: 30, minutes: 45, how: 'timed' },
      { bookId: pagesOnly, title: 'Pages only', format: 'paper', pages: 30, minutes: null, how: null },
      { bookId: aud, title: 'Audible', format: 'audio', pages: null, minutes: 15, how: 'audible' },
    ])
  })
  it('a bad day is 400', async () => {
    const t = setup()
    expect((await t.app.request('/api/reading/day?day=yesterday')).status).toBe(400)
    expect((await t.app.request('/api/reading/day')).status).toBe(400)
  })
})

import { createStore } from '../src/store.js'
import { ingestText } from '../src/ingest.js'
import { morningNote } from '../src/morning.js'
import { runProposal } from '../src/proposals.js'
import { setPlace } from '../src/bookMemory.js'

describe('morning ask + chat (T5, T3 chat)', () => {
  const mk = () => {
    const db = openDb(':memory:'), store = createStore(db), ai = fakeAi({})
    const paper = (title: string, status = 'reading', format = 'paper', placeAt: string | null = '2026-11-05T20:00:00.000Z') => {
      const id = addBook(db, { title }, '2026-11-01T10:00:00.000Z')!.id
      db.prepare('UPDATE books SET status = ?, format = ? WHERE id = ?').run(status, format, id)
      if (placeAt) setPlace(db, id, { chapter: 3, page: 100, pct: null, source: 'chat' }, placeAt)
      db.prepare('UPDATE books SET status = ? WHERE id = ?').run(status, id) // his own place word starts a book, so set the status after
      return id
    }
    const say = (text: string, at: string, deps = {}) => ingestText(store, ai, text, at, null, { allowStack: true, ...deps })
    return { db, store, paper, say }
  }
  const NOW = '2026-11-07T07:30:00.000Z'

  it('the morning note asks about the paper book only, not audio, not paused, not stale', async () => {
    const t = mk()
    t.paper('Dune'); t.paper('Audio one', 'reading', 'audio'); t.paper('Paused one', 'paused'); t.paper('Stale one', 'reading', 'paper', '2026-10-20T10:00:00.000Z'); t.paper('No place', 'reading', 'paper', null)
    const lines = (await morningNote(t.db, NOW, 'backstop')).lines.join('\n')
    expect(lines).toContain('What page is Dune on? Reply like "page 212".')
    expect(lines.match(/What page is/g)).toHaveLength(1)
  })
  it('no ask when a page mark exists in the last 24 h', async () => {
    const t = mk(); t.paper('Dune')
    t.db.prepare('INSERT INTO page_marks (book_id, page, at, day) VALUES (1, 100, ?, ?)').run('2026-11-06T15:00:00.000Z', '2026-11-06')
    expect((await morningNote(t.db, NOW, 'backstop')).lines.join('\n')).not.toContain('What page is')
  })
  it('"page 212" before noon sets the place and a mark credited to yesterday', async () => {
    const t = mk(); const id = t.paper('Dune')
    const r = await t.say('page 212', NOW)
    expect(r.reply).toContain('Dune')
    expect(t.db.prepare('SELECT pos_chapter, pos_page, pos_source FROM books WHERE id = ?').get(id)).toEqual({ pos_chapter: 3, pos_page: 212, pos_source: 'chat' })
    expect(t.db.prepare('SELECT page, day FROM page_marks WHERE page = 212').get()).toEqual({ page: 212, day: '2026-11-06' })
    expect(r.entryKeys).toHaveLength(1)
  })
  it('"on page 212" works; undo takes the place and the mark back', async () => {
    const t = mk(); const id = t.paper('Dune')
    const r = await t.say('on page 212', NOW)
    const { removeEntry } = await import('../src/ingest.js')
    expect(removeEntry(t.store, r.entryKeys[0], NOW)).toBe(true)
    expect(t.db.prepare('SELECT pos_page FROM books WHERE id = ?').get(id)).toEqual({ pos_page: 100 })
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM page_marks WHERE page = 212').get()).toEqual({ n: 0 })
  })
  it('with two paper books she asks which, with a key each; a tap sets that book and closes the other', async () => {
    const t = mk(); t.paper('Dune'); const b = t.paper('Emma')
    const r = await t.say('page 212', NOW)
    expect(r.reply).toBe('Which book?')
    expect(r.proposals!.map((p) => p.label)).toEqual(['On page: Dune', 'On page: Emma'])
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM page_marks WHERE page = 212').get()).toEqual({ n: 0 })
    expect(runProposal(t.store, r.proposals![1].id, NOW).status).toBe('ok')
    expect(t.db.prepare('SELECT pos_page FROM books WHERE id = ?').get(b)).toEqual({ pos_page: 212 })
    expect(runProposal(t.store, r.proposals![0].id, NOW).status).toBe('done')
  })
  it('a stale paper book is not asked about, so "page 212" goes to the one the morning asked about', async () => {
    const t = mk(); const dune = t.paper('Dune'); t.paper('Emma', 'reading', 'paper', '2026-10-01T20:00:00.000Z')
    const r = await t.say('page 212', NOW)
    expect(r.proposals ?? []).toEqual([])
    expect(t.db.prepare('SELECT pos_page FROM books WHERE id = ?').get(dune)).toEqual({ pos_page: 212 })
  })
  it('undo takes back only its own mark, not an identical-time earlier one', async () => {
    const t = mk(); const id = t.paper('Dune')
    await t.say('page 120', NOW)
    const r = await t.say('page 130', NOW)
    const { removeEntry } = await import('../src/ingest.js')
    expect(removeEntry(t.store, r.entryKeys[0], NOW)).toBe(true)
    expect(t.db.prepare('SELECT page FROM page_marks WHERE book_id = ? AND at = ? ORDER BY id').all(id, NOW)).toEqual([{ page: 120 }])
  })
  it('"page 212" with no paper book falls through to the model; a forwarded message is not obeyed', async () => {
    const t = mk(); const id = t.paper('Audio', 'reading', 'audio')
    await t.say('page 212', NOW)
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM page_marks WHERE page > 200').get()).toEqual({ n: 0 })
    t.paper('Dune')
    await t.say('page 212', NOW, { forwarded: true })
    await t.say('page 213', NOW, { allowStack: false })
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM page_marks WHERE page > 200').get()).toEqual({ n: 0 })
    expect(id).toBeGreaterThan(0)
  })
  it('page out of range is refused', async () => {
    const t = mk(); t.paper('Dune')
    expect((await t.say('page 99999', NOW)).reply).toBe('Page must be 1-5000.')
  })
  it('"start reading" then "stop reading at page N" with one book: speed stored', async () => {
    const t = mk(); const id = t.paper('Dune')
    expect((await t.say('start reading', '2026-11-07T20:00:00.000Z')).reply).toContain('timing from p 100')
    const r = await t.say('stop reading at page 130', '2026-11-07T21:00:00.000Z')
    expect(r.reply).toContain('30 pages in 60 min')
    expect(t.db.prepare('SELECT pages_per_hour AS p FROM books WHERE id = ?').get(id)).toEqual({ p: 30 })
  })
  it('stop with no start says so; start with no known page asks for one', async () => {
    const t = mk(); const id = t.paper('Dune')
    expect((await t.say('stop reading at page 130', NOW)).reply).toBe('No session started')
    t.db.prepare('UPDATE books SET pos_page = NULL WHERE id = ?').run(id)
    expect((await t.say('start reading', NOW)).reply).toContain('What page is Dune on?')
    expect((await t.say('start reading at page 12', NOW)).reply).toContain('timing from p 12')
  })
  it('start/stop with 0 paper books asks which, with 2+ gives keys', async () => {
    const t = mk()
    expect((await t.say('start reading', NOW)).reply).toMatch(/^Which book\?/)
    t.paper('Dune'); t.paper('Emma')
    const r = await t.say('start reading', NOW)
    expect(r.proposals!.map((p) => p.label)).toEqual(['Start reading: Dune', 'Start reading: Emma'])
    expect(runProposal(t.store, r.proposals![0].id, NOW).status).toBe('ok')
    expect(t.db.prepare("SELECT value FROM settings WHERE key = 'read_session:1'").get()).toBeTruthy()
  })
})
