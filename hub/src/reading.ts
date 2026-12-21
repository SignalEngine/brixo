import type { DatabaseSync } from 'node:sqlite'
import { listBooks, setBookStatus, type Book } from './books.js'
import { addDays, localDay, mondayOf } from './day.js'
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
// Pages forward on `day` across books: each book's furthest mark up to that day minus its furthest before it (no earlier mark = 0).
const pagesMovedOn = (db: DatabaseSync, day: string): number =>
  (db.prepare(`SELECT COALESCE(SUM(MAX(0, upto - before)), 0) AS n FROM (
     SELECT MAX(CASE WHEN day <= ? THEN page END) AS upto, MAX(CASE WHEN day < ? THEN page END) AS before
     FROM page_marks GROUP BY book_id) WHERE before IS NOT NULL`).get(day, day) as { n: number }).n

export function readingTotals(db: DatabaseSync, day: string): { today: number; week: number } {
  const monday = mondayOf(day), sunday = addDays(monday, 6)
  const rows = db.prepare("SELECT value, at FROM logs WHERE kind = 'reading' AND value IS NOT NULL").all() as { value: number; at: string }[]
  const logged = new Map<string, number>()
  for (const r of rows) { const d = localDay(r.at); logged.set(d, (logged.get(d) ?? 0) + r.value) }
  // A day with no minutes logged but his page moved forward: about 2 min a page (Robin chose this 2026-11-10).
  const minutesOn = (d: string) => logged.get(d) ?? PAGE_MIN * pagesMovedOn(db, d)
  let week = 0
  for (let d = monday; d <= sunday; d = addDays(d, 1)) week += minutesOn(d)
  return { today: minutesOn(day), week }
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
