import type { DatabaseSync } from 'node:sqlite'
import { chapterAt } from './audibleLive.js'
import { bookMemory } from './bookMemory.js'
import { clip } from './ai.js'

// "You fell asleep around 23:40 in X": from the listen samples of the night, shown only on the morning card.
const AFTER_MS = 10 * 60_000
const londonHm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' })
const mmss = (ms: number) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
const chLabel = (n: number | null) => (n === null ? 'the start' : n === 0 ? 'the Prologue' : `Ch ${n}`)

export type SleepKey = { text: string; data: string }
export type FellAsleep = { line: string; key: SleepKey }

// Where the audio was when he dropped off: the last sample at or before sleep start; with none, the night's last sample minus the time since sleep start at 1x (Audible gives no speed).
export function fellAsleep(db: DatabaseSync, session: { start: string; end: string }): FellAsleep[] {
  const start = Date.parse(session.start), end = Date.parse(session.end)
  const books = db.prepare("SELECT DISTINCT l.book_id AS id, b.title FROM book_listens l JOIN books b ON b.id = l.book_id WHERE b.asin IS NOT NULL").all() as { id: number; title: string }[]
  const out: FellAsleep[] = []
  for (const b of books) {
    const rows = db.prepare('SELECT position_ms, heard_at FROM book_listens WHERE book_id = ? ORDER BY heard_at, id').all(b.id) as { position_ms: number; heard_at: string }[]
    const inNight = rows.filter((r) => Date.parse(r.heard_at) > start + AFTER_MS && Date.parse(r.heard_at) < end)
    if (!inNight.length) continue
    const last = inNight[inNight.length - 1], pre = rows.filter((r) => Date.parse(r.heard_at) <= start).pop()
    const est = pre ? pre.position_ms : Math.max(0, last.position_ms - (Date.parse(last.heard_at) - start))
    if (last.position_ms - est < AFTER_MS) continue // the sample did not move 10 min past where he dropped off: the audio stopped
    const from = chapterAt(db, b.id, est), to = chapterAt(db, b.id, last.position_ms)
    const startMs = from === null ? 0 : (db.prepare('SELECT start_ms FROM book_chapters WHERE book_id = ? AND n = ? ORDER BY start_ms LIMIT 1').get(b.id, from) as { start_ms: number } | undefined)?.start_ms ?? 0
    const into = Math.max(0, est - startMs)
    const kept = to !== null && to !== from ? `It kept playing to ${chLabel(to)}.` : `It kept playing for about ${Math.round((last.position_ms - est) / 60_000)} min.`
    const line = `You fell asleep around ${londonHm.format(new Date(start))} in ${clip(b.title, 80)}, about ${chLabel(from)} (${Math.round(into / 60_000)} min in). ${kept} Rewind to ${chLabel(from)}, ${mmss(into)}.`
    out.push({ line, key: { text: 'What did I miss?', data: `fm:${b.id}:${from ?? 0}:${to ?? from ?? 0}` } })
  }
  return out.slice(0, 2)
}

// The "What did I miss?" answer: his notes for those chapters, only those bookMemory's gate shows.
export function missedRecap(db: DatabaseSync, bookId: number, from: number, to: number): string {
  const m = bookMemory(db, bookId)
  const notes = (m?.notes ?? []).filter((n) => n.chapter >= from && n.chapter <= to)
  return notes.length ? clip(`${m!.book.title}, what you missed:\n${notes.map((n) => `Ch ${n.chapter}: ${clip(n.note, 400)}`).join('\n')}`, 3500) : 'I have no notes for those chapters yet.' // under Telegram's 4,096
}
