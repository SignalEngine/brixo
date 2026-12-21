import type { DatabaseSync } from 'node:sqlite'
import { setPlace } from './bookMemory.js'
import { logReading } from './reading.js'
import { toBook, type Book } from './books.js'
import type { Store } from './store.js'
import { localDay } from './day.js'

// Pages read on `day`: the furthest mark up to that day minus the furthest before it. null = no earlier mark to measure from.
export function pagesOn(db: DatabaseSync, bookId: number, day: string): number | null {
  const max = (cmp: '<' | '<=') => (db.prepare(`SELECT MAX(page) AS m FROM page_marks WHERE book_id = ? AND day ${cmp} ?`).get(bookId, day) as { m: number | null }).m
  const before = max('<')
  if (before === null) return null
  return (max('<=') ?? before) - before // never negative: the furthest page up to D is at least the furthest before it, so going back reads 0
}

// ---- Timed sessions: Start at page A, Stop at page B, and the book gets its own speed ----
export const SESSION_MIN = 5, SESSION_MAX = 600 // minutes
const key = (bookId: number) => `read_session:${bookId}`

// A page he states with no chapter keeps the chapter he is already in; setPlace would blank it.
export function placePage(db: DatabaseSync, bookId: number, page: number, at: string, lastNight = false): void {
  const cur = db.prepare('SELECT pos_chapter FROM books WHERE id = ?').get(bookId) as { pos_chapter: number | null } | undefined
  setPlace(db, bookId, { chapter: cur?.pos_chapter ?? null, page, pct: null, source: 'chat' }, at, lastNight)
}

export const sessionOf = (store: Store, bookId: number): { page: number; at: string } | null => {
  try { const s = JSON.parse(store.getSetting(key(bookId), '')) as { page?: unknown; at?: unknown }; return typeof s.page === 'number' && typeof s.at === 'string' ? { page: s.page, at: s.at } : null } catch { return null }
}

export const pagesPerHour = (db: DatabaseSync, bookId: number): number | null =>
  (db.prepare('SELECT pages_per_hour AS p FROM books WHERE id = ?').get(bookId) as { p: number | null } | undefined)?.p ?? null

export function startRead(store: Store, bookId: number, page: number, at: string): void {
  store.setSetting(key(bookId), JSON.stringify({ page, at }))
}

export type StopResult = { ok: true; minutes: number; pages: number; pagesPerHour: number; reply: string } | { ok: false; status: 409 | 400; error: string }

export function stopRead(store: Store, book: Book, page: number, at: string): StopResult {
  const s = sessionOf(store, book.id)
  if (!s) return { ok: false, status: 409, error: 'No session started' }
  store.setSetting(key(book.id), '')
  const minutes = Math.round((Date.parse(at) - Date.parse(s.at)) / 60_000)
  if (page <= s.page) return { ok: false, status: 400, error: 'Stop page must be past the start page' }
  if (!(minutes >= SESSION_MIN && minutes <= SESSION_MAX)) return { ok: false, status: 400, error: `A session is ${SESSION_MIN}-${SESSION_MAX} minutes` }
  const pages = page - s.page, now = pages / (minutes / 60)
  const old = pagesPerHour(store.db, book.id)
  const pph = old ? Math.round(((old * 2 + now) / 3) * 10) / 10 : now
  placePage(store.db, book.id, page, at)
  const r = logReading(store, { minutes, format: 'book', book }, at)
  store.db.prepare('UPDATE books SET pages_per_hour = ? WHERE id = ?').run(pph, book.id)
  return { ok: true, minutes, pages, pagesPerHour: pph, reply: `${book.title}: ${pages} pages in ${minutes} min, about ${Math.round(pph)} pages an hour.` + (r.reply ? ` ${r.reply}` : '') }
}

export const bookRow = (db: DatabaseSync, id: number): Book | null => {
  const r = db.prepare('SELECT * FROM books WHERE id = ?').get(id) as Parameters<typeof toBook>[0] | undefined
  return r ? toBook(r) : null
}

export type Minutes = { min: number; how: 'timed' | 'pages' | 'audible' }

// Minutes with this book on `day`. A logged read wins; a paper book with a timed speed turns pages into minutes; Audible adds up the forward moves
// between that day's position samples, each capped by the real time between the two samples. No source = null: hours are never invented.
export function minutesOn(db: DatabaseSync, bookId: number, day: string): Minutes | null {
  const book = db.prepare('SELECT title, format, pages_per_hour AS pph FROM books WHERE id = ?').get(bookId) as { title: string; format: string | null; pph: number | null } | undefined
  if (!book) return null
  // Reading logs carry the title, not the book: with two books of one title, a log can't be told apart, so neither gets it.
  const twin = (db.prepare('SELECT count(*) n FROM books WHERE lower(title) = lower(?)').get(book.title) as { n: number }).n > 1
  const logged = twin ? 0 : (db.prepare("SELECT value, at FROM logs WHERE kind = 'reading' AND value IS NOT NULL AND lower(name) = lower(?)").all(book.title) as { value: number; at: string }[])
    .filter((r) => localDay(r.at) === day).reduce((t, r) => t + r.value, 0)
  if (logged > 0) return { min: logged, how: 'timed' }
  if (book.format === 'paper' && book.pph) {
    const pages = pagesOn(db, bookId, day)
    if (pages !== null && pages > 0) return { min: Math.round((pages / book.pph) * 60), how: 'pages' }
  }
  const samples = (db.prepare('SELECT position_ms, heard_at FROM book_listens WHERE book_id = ? ORDER BY heard_at, id').all(bookId) as { position_ms: number; heard_at: string }[])
  let ms = 0
  for (let i = 1; i < samples.length; i++) {
    const moved = samples[i].position_ms - samples[i - 1].position_ms, gap = Date.parse(samples[i].heard_at) - Date.parse(samples[i - 1].heard_at)
    // A pair counts on the day it ended; one starting the day before only when the poll was running across midnight (gap within 30 min).
    if (localDay(samples[i].heard_at) !== day || (localDay(samples[i - 1].heard_at) !== day && gap > 30 * 60_000)) continue
    if (moved > 0 && gap > 0) ms += Math.min(moved, gap)
  }
  const min = Math.round(ms / 60_000)
  return min > 0 ? { min, how: 'audible' } : null
}

export type ReadingDayRow = { bookId: number; title: string; format: string | null; pages: number | null; minutes: number | null; how: Minutes['how'] | null }

// Every book with pages or minutes on `day`, for the History page. A paper book without a timed speed has pages only.
export function readingOn(db: DatabaseSync, day: string): ReadingDayRow[] {
  const rows: ReadingDayRow[] = []
  for (const b of db.prepare('SELECT id, title, format FROM books ORDER BY id').all() as { id: number; title: string; format: string | null }[]) {
    const pages = pagesOn(db, b.id, day), m = minutesOn(db, b.id, day)
    if ((pages ?? 0) > 0 || m) rows.push({ bookId: b.id, title: b.title, format: b.format, pages: pages !== null && pages > 0 ? pages : null, minutes: m?.min ?? null, how: m?.how ?? null })
  }
  return rows
}
