import { readdirSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { addDays, localDay, londonMinuteOfDay, mondayOf } from './day.js'
import { readGym } from './gym.js'
import { londonToUtc } from './reminders.js'

export const FIBRE_TARGET = 30 // g a day, UK SACN 2015
const FLOOR_CAP = 8000, FLOOR_STEP = 1000, FLOOR_ROUND = 500, MIN_DAYS = 7, WINDOW = 14, WAIST_DAYS = 84, PHOTO_EVERY_DAYS = 28
export const PROGRESS_NAME = /^\d{4}-\d{2}-\d{2}-[a-f0-9]{8}\.jpg$/

export interface Body {
  steps: { today: number; floor: number } | null
  lifts: { done: number; target: number; rampToday: boolean } | null
  fibre: { eaten: number; target: number; unknown: number }
  waist: { day: string; cm: number }[]
  photo: { last: string | null; due: boolean; count: number }
}

const median = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
const setting = (db: DatabaseSync, key: string): string | null => (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null

// The floor starts at his 14-day median (rounded up to 500) and rises 1000 each Monday after 5 of the 7 days before met it. It never drops.
function stepFloor(db: DatabaseSync, today: string): { today: number; floor: number } | null {
  const counts = (db.prepare('SELECT count FROM steps WHERE day >= ? AND day < ?').all(addDays(today, -WINDOW), today) as { count: number }[]).map((r) => r.count)
  let st: { floor: number; setOn: string } | null = null
  try { const raw = setting(db, 'step_floor'); st = raw ? JSON.parse(raw) : null } catch { st = null }
  if (!st || !Number.isFinite(st.floor)) {
    if (counts.length < MIN_DAYS) return null
    st = { floor: Math.min(FLOOR_CAP, Math.ceil(median(counts) / FLOOR_ROUND) * FLOOR_ROUND), setOn: today }
    save(db, st)
  } else if (today === mondayOf(today) && st.setOn < today) {
    const met = (db.prepare('SELECT COUNT(*) AS n FROM steps WHERE day >= ? AND day < ? AND count >= ?').get(addDays(today, -7), today, st.floor) as { n: number }).n
    st = { floor: met >= 5 ? Math.max(st.floor, Math.min(FLOOR_CAP, st.floor + FLOOR_STEP)) : st.floor, setOn: today }
    save(db, st)
  }
  const now = (db.prepare('SELECT count FROM steps WHERE day = ?').get(today) as { count: number } | undefined)?.count ?? 0
  return { today: now, floor: st.floor }
}
const save = (db: DatabaseSync, v: { floor: number; setOn: string }) =>
  db.prepare("INSERT INTO settings (key, value) VALUES ('step_floor', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(v))

// Newest progress photo day, from the file names (`YYYY-MM-DD-<8 hex>.jpg`).
export const progressNames = (dir: string): string[] => { try { return readdirSync(dir).filter((n) => PROGRESS_NAME.test(n)).sort() } catch { return [] } }

export function bodyToday(db: DatabaseSync, nowIso: string, progressDir?: string): Body {
  const today = localDay(nowIso)
  const g = readGym(db)
  const monday = mondayOf(today)
  const meals = db.prepare("SELECT fibre_g, at FROM logs WHERE kind = 'meal' AND at >= ? AND at < ?").all(londonToUtc(today, '00:00'), londonToUtc(addDays(today, 1), '00:00')) as { fibre_g: number | null; at: string }[]
  const eaten = meals.reduce((t, m) => t + (m.fibre_g ?? 0), 0)

  const byDay = new Map<string, number>()
  for (const r of db.prepare("SELECT value, at FROM logs WHERE kind = 'metric' AND lower(name) = 'waist' AND value IS NOT NULL AND at >= ? ORDER BY at, id").all(londonToUtc(addDays(today, -WAIST_DAYS), '00:00')) as { value: number; at: string }[]) byDay.set(localDay(r.at), r.value)

  const names = progressDir ? progressNames(progressDir) : []
  const last = names.length ? names[names.length - 1].slice(0, 10) : null
  const gap = last ? (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${last}T00:00:00Z`)) / 86_400_000 : null

  return {
    steps: stepFloor(db, today),
    lifts: g ? { done: g.days.filter((d) => d >= monday && d <= today).length, target: g.weekTarget, rampToday: g.rampTicks.some((t) => t.iso === today) } : null,
    fibre: { eaten: Math.round(eaten * 10) / 10, target: FIBRE_TARGET, unknown: meals.filter((m) => m.fibre_g === null).length },
    waist: [...byDay].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, cm]) => ({ day, cm })),
    photo: { last, due: gap === null || gap >= PHOTO_EVERY_DAYS, count: names.length },
  }
}

export interface Regularity { nights: number; bedSpreadMin: number; wakeSpreadMin: number; wakeAt: string }

const sd = (xs: number[]): number => { const m = xs.reduce((a, x) => a + x, 0) / xs.length; return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / xs.length) }

// One night per London day = the longest session ending that day, so a nap never counts. Bedtime is minutes after 18:00, so 23:50 and 00:10 are 20 apart.
export function sleepRegularity(db: DatabaseSync, nowIso: string): Regularity | null {
  const today = localDay(nowIso)
  const rows = db.prepare('SELECT start, end, duration_s FROM sleep_sessions WHERE end >= ? AND end < ?').all(londonToUtc(addDays(today, -(WINDOW - 1)), '00:00'), londonToUtc(addDays(today, 1), '00:00')) as { start: string; end: string; duration_s: number }[]
  const best = new Map<string, { start: string; end: string; duration_s: number }>()
  for (const r of rows) {
    if ((londonMinuteOfDay(r.start) - 18 * 60 + 1440) % 1440 >= 720) continue // starts 06:00-18:00: a day nap, even when no night was recorded
    const d = localDay(r.end), b = best.get(d); if (!b || r.duration_s > b.duration_s) best.set(d, r)
  }
  const nights = [...best.values()]
  if (nights.length < 5) return null
  const bed = nights.map((n) => (londonMinuteOfDay(n.start) - 18 * 60 + 1440) % 1440)
  const wake = nights.map((n) => londonMinuteOfDay(n.end))
  const w = Math.round(median(wake) / 15) * 15 % 1440
  return { nights: nights.length, bedSpreadMin: Math.round(sd(bed)), wakeSpreadMin: Math.round(sd(wake)), wakeAt: `${String(Math.floor(w / 60)).padStart(2, '0')}:${String(w % 60).padStart(2, '0')}` }
}
