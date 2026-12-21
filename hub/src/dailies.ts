import type { DatabaseSync } from 'node:sqlite'
import { addDays, awardXp, localDay } from './day.js'
import { DAYS, isDay, type Day } from './reminders.js'

export interface Daily { id: number; title: string; days: Day[]; position: number }
export interface DailyToday { id: number; title: string; done: boolean; streak: number }

type Row = { id: number; title: string; days: string; position: number }
const toDaily = (r: Row): Daily => ({ id: r.id, title: r.title, days: JSON.parse(r.days) as Day[], position: r.position })

const WEEKDAY: Day[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
export const weekdayOf = (day: string): Day => WEEKDAY[new Date(`${day}T12:00:00Z`).getUTCDay()]

// Non-empty, no repeats, in Mon..Sun order; null when it is not a weekday list.
export function parseDays(v: unknown): Day[] | null {
  if (!Array.isArray(v) || !v.length || !v.every(isDay)) return null
  return DAYS.filter((d) => v.includes(d))
}

export const listDailies = (db: DatabaseSync): Daily[] =>
  (db.prepare('SELECT id, title, days, position FROM dailies WHERE active = 1 ORDER BY position, id').all() as Row[]).map(toDaily)

export const getDaily = (db: DatabaseSync, id: number): Daily | null => {
  const r = db.prepare('SELECT id, title, days, position FROM dailies WHERE id = ? AND active = 1').get(id) as Row | undefined
  return r ? toDaily(r) : null
}

export function addDaily(db: DatabaseSync, d: { title: string; days?: Day[] }, at: string): Daily {
  const next = (db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM dailies WHERE active = 1').get() as { n: number }).n
  const r = db.prepare('INSERT INTO dailies (title, days, position, at) VALUES (?, ?, ?, ?)').run(d.title, JSON.stringify(d.days ?? DAYS), next, at)
  return getDaily(db, Number(r.lastInsertRowid))!
}

// position = the 0-based place among the active dailies; the rest are renumbered 0..n-1.
export function updateDaily(db: DatabaseSync, id: number, f: { title?: string; days?: Day[]; position?: number }): Daily | null {
  const cur = getDaily(db, id)
  if (!cur) return null
  db.prepare('UPDATE dailies SET title = ?, days = ? WHERE id = ?').run(f.title ?? cur.title, JSON.stringify(f.days ?? cur.days), id)
  if (f.position !== undefined) {
    const order = listDailies(db).map((d) => d.id).filter((x) => x !== id)
    order.splice(Math.max(0, Math.min(f.position, order.length)), 0, id)
    const set = db.prepare('UPDATE dailies SET position = ? WHERE id = ?')
    order.forEach((x, i) => set.run(i, x))
  }
  return getDaily(db, id)
}

// Ticks are kept: removing a daily only hides it.
export const removeDaily = (db: DatabaseSync, id: number): boolean => db.prepare('UPDATE dailies SET active = 0 WHERE id = ? AND active = 1').run(id).changes > 0

const ticked = (db: DatabaseSync, id: number): Set<string> =>
  new Set((db.prepare('SELECT day FROM daily_ticks WHERE daily_id = ?').all(id) as { day: string }[]).map((r) => r.day))

// Consecutive scheduled days ticked, ending today if ticked, else yesterday. Days it is not scheduled are skipped, not misses.
export function dailyStreak(db: DatabaseSync, d: Daily, today: string): number {
  const done = ticked(db, d.id)
  let n = 0
  for (let day = today, i = 0; i < 800; day = addDays(day, -1), i++) {
    if (!d.days.includes(weekdayOf(day))) continue
    if (done.has(day)) n++
    else if (day !== today) break // today is not a miss until it ends
  }
  return n
}

// Today's active dailies (London weekday), in order.
export function dailiesToday(db: DatabaseSync, nowIso: string): DailyToday[] {
  const today = localDay(nowIso), wd = weekdayOf(today)
  return listDailies(db).filter((d) => d.days.includes(wd)).map((d) => ({ id: d.id, title: d.title, done: ticked(db, d.id).has(today), streak: dailyStreak(db, d, today) }))
}

// Toggles today's tick. The first tick of the day for a daily is worth XP once; unticking and ticking again is not.
// null when the daily is gone or not scheduled today.
// onlyDone: a Done key on data that may be stale must never untick.
export function toggleTick(db: DatabaseSync, id: number, nowIso: string, onlyDone = false): { done: boolean; streak: number } | null {
  const d = getDaily(db, id)
  const today = localDay(nowIso)
  if (!d || !d.days.includes(weekdayOf(today))) return null
  if (ticked(db, id).has(today)) {
    if (!onlyDone) db.prepare('DELETE FROM daily_ticks WHERE daily_id = ? AND day = ?').run(id, today)
  } else {
    db.prepare('INSERT INTO daily_ticks (daily_id, day, at) VALUES (?, ?, ?)').run(id, today, nowIso)
    const key = `${id}:${today}`
    if (!db.prepare('SELECT 1 FROM xp_events WHERE reason = ?').get(`daily:${key}`)) awardXp(db, 'daily', nowIso, key)
  }
  return { done: ticked(db, id).has(today), streak: dailyStreak(db, d, today) }
}

// The best match for words Robin typed: exact title first, else the first title (3+ chars) contained in the words (all case-insensitive).
export function matchDaily(list: DailyToday[], words: string): DailyToday | null {
  const w = words.trim().toLowerCase()
  if (!w) return null
  return list.find((d) => d.title.toLowerCase() === w) ?? list.find((d) => d.title.length >= 3 && w.includes(d.title.toLowerCase())) ?? null
}
