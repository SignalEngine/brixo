import type { DatabaseSync } from 'node:sqlite'

const FRESH_MS = 2 * 3600_000

export interface StressSummary { avg: number | null; now: number | null }

export function saveStress(db: DatabaseSync, day: string, hourly: number[], current: { value: number; time: number } | null, nowIso: string): void {
  const cur = current && current.value > 0 ? current : null
  db.prepare(
    `INSERT INTO watch_stress (day, hourly, current, current_at, at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(day) DO UPDATE SET hourly = excluded.hourly, current = excluded.current, current_at = excluded.current_at, at = excluded.at`,
  ).run(day, JSON.stringify(hourly), cur ? cur.value : null, cur ? new Date(cur.time * 1000).toISOString() : null, nowIso)
}

// The chip and sheet on Home: the latest reading whatever its age (it shows its time), and the hours. Null until the watch sends a reading today.
export function stressDay(db: DatabaseSync, day: string, nowIso: string) {
  const s = stressSummary(db, day, nowIso)
  if (!s || s.avg === null) return null
  const r = db.prepare('SELECT hourly, current, current_at, at FROM watch_stress WHERE day = ?').get(day) as { hourly: string; current: number | null; current_at: string | null; at: string }
  const hourly = JSON.parse(r.hourly) as number[]
  const lastHour = hourly.findLastIndex((v) => v > 0)
  return { avg: s.avg, hourly, last: r.current !== null && r.current_at ? { value: r.current, at: r.current_at } : { value: hourly[lastHour], at: r.at } }
}

// avg = mean of the non-zero hours (0 means no reading); now only while the reading is under 2 h old.
export function stressSummary(db: DatabaseSync, day: string, nowIso: string = new Date().toISOString()): StressSummary | null {
  const r = db.prepare('SELECT hourly, current, current_at FROM watch_stress WHERE day = ?').get(day) as { hourly: string; current: number | null; current_at: string | null } | undefined
  if (!r) return null
  const vals = (JSON.parse(r.hourly) as number[]).filter((v) => v > 0)
  const avg = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null
  const age = r.current_at === null ? NaN : Date.parse(nowIso) - Date.parse(r.current_at)
  const fresh = r.current !== null && age >= -5 * 60_000 && age <= FRESH_MS // a reading from the future (bad watch clock) is not fresh
  return { avg, now: fresh ? r.current : null }
}
