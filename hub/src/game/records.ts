import type { DatabaseSync } from 'node:sqlite'
import { addDays, localDay } from '../day.js'
import { healthOn, nightSeconds } from './data.js'
import { award } from './ledger.js'
import type { Stat } from './rules.js'
import { kindStreak } from './streaks.js'

interface Rec { health?: true; id: string; stat: Stat; period: 'day' | 'week'; label: (v: number) => string; values: (db: DatabaseSync, upTo: string) => Map<string, number> }

const mondayOf = (day: string) => addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7))
const hm = (min: number) => `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, '0')}m`

const RECORDS: Rec[] = [
  { id: 'focus_week', stat: 'FOCUS', period: 'week', label: (v) => `Best focus week: ${hm(v)}`, values: (db) => {
    const m = new Map<string, number>()
    for (const b of db.prepare("SELECT started_at, ended_at, planned_min FROM blocks WHERE completed = 1 AND ended_at IS NOT NULL AND (lane IS NULL OR lane != 'fun')").all() as { started_at: string; ended_at: string; planned_min: number }[]) {
      const min = Math.min(b.planned_min, Math.max(0, (Date.parse(b.ended_at) - Date.parse(b.started_at)) / 60_000)), w = mondayOf(localDay(b.ended_at))
      m.set(w, (m.get(w) ?? 0) + min)
    }
    return m
  } },
  { health: true, id: 'steps_day', stat: 'STR', period: 'day', label: (v) => `Best steps day: ${v.toLocaleString('en-GB')}`, values: (db) => new Map((db.prepare('SELECT day, count FROM steps').all() as { day: string; count: number }[]).map((r) => [r.day, r.count])) },
  { health: true, id: 'sleep_run', stat: 'VIT', period: 'day', label: (v) => `Longest sleep run: ${v} days`, values: (db, upTo) => {
    const ends = db.prepare('SELECT end FROM sleep_sessions WHERE duration_s >= 3600').all() as { end: string }[]
    const days = [...new Set(ends.map((e) => localDay(e.end)))].sort()
    const m = new Map<string, number>()
    if (!days.length) return m
    const hit = new Set(days.filter((d) => nightSeconds(db, d) >= 7 * 3600))
    const rest = new Set((db.prepare("SELECT reason FROM xp_events WHERE reason LIKE 'rest:%'").all() as { reason: string }[]).map((r) => r.reason.slice(5)))
    for (let d = days[0]; d <= upTo; d = addDays(d, 1)) m.set(d, kindStreak(hit, rest, d).run)
    return m
  } },
  { id: 'chapters_week', stat: 'INT', period: 'week', label: (v) => `Most chapters in a week: ${v}`, values: (db) => {
    const m = new Map<string, number>()
    for (const r of db.prepare("SELECT at FROM xp_events WHERE reason LIKE 'int:%' AND reason NOT LIKE '%:base:%' AND reason NOT LIKE 'undo:%' AND points > 0").all() as { at: string }[]) { const w = mondayOf(localDay(r.at)); m.set(w, (m.get(w) ?? 0) + 1) }
    return m
  } },
]

const getSet = (db: DatabaseSync, k: string): string | null => (db.prepare('SELECT value FROM settings WHERE key = ?').get(k) as { value: string } | undefined)?.value ?? null
const put = (db: DatabaseSync, k: string, v: string) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v)

// Finished days and weeks, oldest first, each compared with his own history. The first period seen is the baseline and pays nothing;
// a later one that beats the best by at least 1 pays once. History before game_start moves the best but never pays.
export function checkRecords(db: DatabaseSync, nowIso: string): void {
  const today = localDay(nowIso), start = localDay(getSet(db, 'game_start') ?? nowIso)
  for (const r of RECORDS) {
    if (r.health && !healthOn()) continue
    const lastFull = r.period === 'day' ? addDays(today, -1) : addDays(mondayOf(today), -1) // last finished day / Sunday
    // Rebuilt from the data on every sync, so a total that grows late or an edited log revises the record. Each period's award key is
    // unique, so a record already paid is never paid twice and never taken back.
    const vals = [...r.values(db, lastFull)].filter(([p]) => (r.period === 'day' ? p <= lastFull : addDays(p, 6) <= lastFull)).sort(([a], [b]) => (a < b ? -1 : 1))
    if (!vals.length) continue
    let best: number | null = null
    for (const [p, v] of vals) {
      if (best === null) best = v
      else if (v >= best + 1) {
        const end = r.period === 'day' ? p : addDays(p, 6)
        if (end >= start) award(db, { key: `record:${r.id}:${p}`, stat: r.stat, xp: 20, gold: 10, at: `${end}T12:00:00Z`, meta: { record: r.label(v) } })
        best = v
      }
    }
    put(db, `record_best:${r.id}`, String(best))
  }
}

export function recordList(db: DatabaseSync) {
  return RECORDS.filter((r) => !r.health || healthOn()).flatMap((r) => { const b = getSet(db, `record_best:${r.id}`); return b === null ? [] : [{ id: r.id, label: r.label(Number(b)), value: Number(b) }] })
}
