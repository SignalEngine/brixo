import type { DatabaseSync } from 'node:sqlite'
import { listBooks, setBookStatus, type Book } from './books.js'
import { addDays, localDay, mondayOf } from './day.js'
import { minutesOn } from './readingDays.js'
import { londonToUtc } from './reminders.js'
import type { Store } from './store.js'
import type { LogEntry } from './types.js'

export const READING_FORMATS = ['book', 'audio'] as const
export type ReadingFormat = (typeof READING_FORMATS)[number]
export const isReadingFormat = (v: unknown): v is ReadingFormat => READING_FORMATS.includes(v as ReadingFormat)
export const isReadingMinutes = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 600

// 150 -> "2h 30m", 45 -> "45m".
export const fmtMin = (min: number): string => (min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${min}m`)

const blank = { kcal: null, proteinG: null, carbsG: null, fatG: null, photoPath: null }

// Reading minutes on one London day, and in the London Mon-Sun week containing `day`.
const PAGE_MIN = 2
// Pages forward on `day` per book: its furthest mark up to that day minus its furthest before it (no earlier mark = 0).
const pagesMovedOn = (db: DatabaseSync, day: string) =>
  db.prepare(`SELECT id, MAX(0, upto - before) AS n FROM (
     SELECT book_id AS id, MAX(CASE WHEN day <= ? THEN page END) AS upto, MAX(CASE WHEN day < ? THEN page END) AS before
     FROM page_marks GROUP BY book_id) WHERE before IS NOT NULL`).all(day, day) as { id: number; n: number }[]

// Audible minutes per book per London day, for days from `from` on: forward moves between position samples, each capped by the real time between the two
// that he was awake (his recorded sleep is left out: the book plays on by itself).
export function audibleMinutes(db: DatabaseSync, from: string, bookId?: number): Map<number, Map<string, number>> {
  const since = new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000).toISOString() // a day early: a pair may start before midnight
  // Each book's last sample before that too: a day without listening leaves no row, and the answer must not depend on `from`.
  const one = bookId === undefined ? '' : 'book_id = ? AND ', args = bookId === undefined ? [since] : [bookId, since]
  const rows = db.prepare(`SELECT book_id, position_ms, heard_at FROM book_listens WHERE ${one}heard_at >= ?
     OR id IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY book_id ORDER BY heard_at DESC, id DESC) n FROM book_listens WHERE ${one}heard_at < ?) WHERE n = 1)
     ORDER BY book_id, heard_at, id`).all(...args, ...args) as { book_id: number; position_ms: number; heard_at: string }[]
  const sleeps = (db.prepare('SELECT start, end, stages FROM sleep_sessions WHERE end >= ?').all(since) as { start: string; end: string; stages: string }[]).flatMap((s) => {
    const stages = JSON.parse(s.stages) as { stage: string; start: string; end: string }[]
    return (stages.length ? stages.filter((x) => x.stage !== 'awake') : [s]).map((x) => [Date.parse(x.start), Date.parse(x.end)])
  })
  const ms = new Map<number, Map<string, number>>()
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i]
    if (a.book_id !== b.book_id) continue
    const moved = b.position_ms - a.position_ms, end = Date.parse(b.heard_at)
    let start = Date.parse(a.heard_at)
    if (!(moved > 0 && end > start)) continue
    // A pair counts on the day it ended. After a long gap from an earlier day only the time since midnight can be that day's,
    // and a big move is a skip ahead or a missed sample, not listening we can date.
    const day = localDay(b.heard_at)
    if (localDay(a.heard_at) !== day && end - start > 30 * 60_000) {
      if (moved > 30 * 60_000) continue
      start = Date.parse(londonToUtc(day, '00:00'))
    }
    const asleep = sleeps.reduce((t, [from, to]) => t + Math.max(0, Math.min(end, to) - Math.max(start, from)), 0)
    const heard = Math.min(moved, end - start - asleep)
    if (heard <= 0) continue
    const days = ms.get(b.book_id) ?? new Map<string, number>()
    ms.set(b.book_id, days.set(day, (days.get(day) ?? 0) + heard))
  }
  for (const days of ms.values()) for (const [d, v] of days) days.set(d, Math.round(v / 60_000))
  return ms
}

export function readingTotals(db: DatabaseSync, day: string): { today: number; yesterday: number; week: number } {
  const monday = mondayOf(day), sunday = addDays(monday, 6), before = addDays(day, -1)
  const rows = db.prepare("SELECT lower(name) AS key, value, at FROM logs WHERE kind = 'reading' AND value IS NOT NULL").all() as { key: string; value: number; at: string }[]
  const books = db.prepare('SELECT id, lower(title) AS key FROM books').all() as { id: number; key: string }[] // lower() as in minutesOn: JS folds non-English letters too, so the two would disagree
  // Each book's day comes from minutesOn, the same rule History uses; a book whose pages moved with no speed to time them counts about
  // 2 min a page here (Robin chose this 2026-11-10). A log that is not exactly one book's title ("Reading", or "Dune" for "Dune: Book One")
  // may be any book he did not log by its title, so it replaces those books' pages and counts against their listening, never on top.
  const heard = audibleMinutes(db, before < monday ? before : monday)
  const total = (d: string) => {
    const logs = rows.filter((r) => localDay(r.at) === d).map((r) => ({ ...r, books: books.filter((b) => b.key === r.key).length }))
    const pages = new Map(pagesMovedOn(db, d).map((p) => [p.id, PAGE_MIN * p.n]))
    const loose = logs.filter((r) => r.books !== 1).reduce((t, r) => t + r.value, 0)
    let named = 0
    let read = 0, listened = 0, measured = 0 // measured: all listening, also of a book whose pages counted for more
    for (const b of books) {
      if (!pages.get(b.id) && !heard.get(b.id)?.get(d) && !logs.some((r) => r.key === b.key)) continue // most of his books, most days: asking each one took a second
      const m = minutesOn(db, b.id, d)
      if (m?.how === 'audible') measured += m.min
      if (m?.how === 'timed') named += m.min
      else if (m?.how === 'audible' && m.min >= (pages.get(b.id) ?? 0)) listened += m.min // a few minutes heard must not hide an evening's pages
      else read += m?.how === 'pages' ? m.min : pages.get(b.id) ?? 0
    }
    return named + (loose ? Math.max(loose, measured) : read + listened)
  }
  let week = 0
  for (let d = monday; d <= sunday; d = addDays(d, 1)) week += total(d)
  return { today: total(day), yesterday: total(before), week }
}

// The book a title names (case-insensitive, whole title), else null.
export const bookByTitle = (db: DatabaseSync, title: string): Book | null => {
  const t = title.trim().toLowerCase()
  return listBooks(db).find((b) => b.title.trim().toLowerCase() === t) ?? null
}

// One reading log row: name = the book's title (or "Reading"), value = minutes, unit = book|audio. A `want` book starts being read.
export function logReading(store: Store, r: { minutes: number; format: ReadingFormat; book?: Book | null; title?: string | null }, at: string): { log: LogEntry; reply: string } {
  const book = r.book ?? (r.title ? bookByTitle(store.db, r.title) : null)
  if (book?.status === 'want' || book?.status === 'paused') setBookStatus(store.db, book.id, 'reading')
  const name = book?.title ?? (r.title?.trim() || 'Reading')
  const log = store.addLog({ ...blank, kind: 'reading', side: 'life', name, value: r.minutes, unit: r.format, raw: name, at })
  const week = readingTotals(store.db, localDay(at)).week
  return { log, reply: `Reading logged: ${fmtMin(r.minutes)} (${r.format}) · ${fmtMin(week)} this week` }
}
