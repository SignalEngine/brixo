import { hhmm } from './time'
import type { DailyToday, Evening, FunStatus, LogEntry, ReadingFormat, ReadingToday, WeekdayId } from './types'

// ---- Reading ----

// 365 -> "6h 05m", 45 -> "45m".
export const readingDur = (min: number): string => (min >= 60 ? `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m` : `${min}m`)

export const readingLine = (r: ReadingToday): string => `Today ${readingDur(r.todayMin)} · This week ${readingDur(r.weekMin)}`

export const NO_BOOK = 'No book on the go'

export const READ_KEYS = [15, 30, 60] as const
export const FORMAT_KEY = 'hub.readFormat'
export const FORMATS: { id: ReadingFormat; label: string }[] = [{ id: 'book', label: 'Book' }, { id: 'audio', label: 'Audio' }]
export const readFormat = (stored: string | null): ReadingFormat => (stored === 'audio' ? 'audio' : 'book')

// The book a key press logs against: the first being read, else none.
export const currentBookId = (r: ReadingToday): number | undefined => r.current[0]?.id

// "09:15 · 30 min · Audio · Dune"; the placeholder name "Reading" (no book named) adds nothing.
export const readingRow = (l: LogEntry): string =>
  [hhmm(l.at), `${l.value ?? 0} min`, l.unit === 'audio' ? 'Audio' : 'Book', l.name === 'Reading' ? null : l.name].filter(Boolean).join(' · ')

// ---- Dailies ----

export const EMPTY_DAILIES = 'Things you do every day (stretch, vitamins, read 10 pages)'
export const ALL_DONE = 'All done for today'

export const streakText = (n: number): string | null => (n >= 2 ? `${n}-day streak` : null)

export type DailyCardState =
  | { kind: 'hidden' } // dailies exist, none scheduled today
  | { kind: 'empty' } // none set up at all
  | { kind: 'list'; allDone: boolean }

export function dailyCardState(dailies: DailyToday[], total: number): DailyCardState {
  if (total === 0 && dailies.length === 0) return { kind: 'empty' }
  if (!dailies.length) return { kind: 'hidden' }
  return { kind: 'list', allDone: dailies.every((d) => d.done) }
}

export const WEEKDAYS: { id: WeekdayId; letter: string; label: string }[] = [
  { id: 'mon', letter: 'M', label: 'Monday' }, { id: 'tue', letter: 'T', label: 'Tuesday' }, { id: 'wed', letter: 'W', label: 'Wednesday' },
  { id: 'thu', letter: 'T', label: 'Thursday' }, { id: 'fri', letter: 'F', label: 'Friday' }, { id: 'sat', letter: 'S', label: 'Saturday' }, { id: 'sun', letter: 'S', label: 'Sunday' },
]

// Flips one weekday, keeping Mon..Sun order. A daily keeps at least one day (the server refuses none).
export function toggleDay(days: WeekdayId[], id: WeekdayId, minOne = true): WeekdayId[] {
  const next = WEEKDAYS.map((d) => d.id).filter((d) => (d === id ? !days.includes(d) : days.includes(d)))
  return minOne && !next.length ? days : next
}

// New 0-based place after moving one step, or null at the end of the list.
export function movedPosition(index: number, dir: -1 | 1, length: number): number | null {
  const to = index + dir
  return to < 0 || to >= length ? null : to
}

// Numbers for the Today ring card. The server's used/left already include the running Fun block, so no clock is needed here.
export function todayRing(dailies: DailyToday[], fun: FunStatus | undefined) {
  const done = dailies.filter((d) => d.done).length
  const top = dailies.reduce<DailyToday | null>((a, d) => (d.streak > 1 && (!a || d.streak > a.streak) ? d : a), null)
  return {
    done,
    total: dailies.length,
    dailyPart: dailies.length ? done / dailies.length : 0,
    funPart: fun && fun.allowance > 0 ? Math.min(1, Math.max(0, fun.used / fun.allowance)) : null,
    funText: fun ? `${fun.left} of ${fun.allowance} min fun left` : null,
    streak: top ? { title: top.title, days: top.streak } : null,
  }
}

// ---- Evening ----

export const eveningLines = (e: Evening | null | undefined): string[] => e?.lines ?? []
