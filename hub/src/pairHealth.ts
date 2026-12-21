// Steps and sleep posted by the phone (POST /api/health), saved into the Hub's own tables.
import type { DatabaseSync } from 'node:sqlite'
import { ingestBrixoSleep } from './night.js'
import { createStore } from './store.js'
import { upsertSteps } from './steps.js'

export type HealthPost = { connected: boolean; day: string; steps: number | null; sleep: { start: string; end: string; minutes: number } | null }

const whole = (v: unknown, max: number): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max
// ISO with a zone (Z or +hh:mm): a time with no zone would be read in the Hub's own zone.
const ISO = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-](\d{2}):(\d{2}))$/
const realDay = (d: string) => { const t = Date.parse(`${d}T00:00:00Z`); return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d }
// The date part as written must be a real day (Date.parse alone rolls 02-30 into March); clock parts and offset in range.
const iso = (v: unknown): v is string => {
  if (typeof v !== 'string' || v.length > 40) return false
  const m = ISO.exec(v)
  return !!m && realDay(m[1]) && +m[2] <= 23 && +m[3] <= 59 && (m[4] === undefined || +m[4] <= 59) && (m[5] === undefined || (+m[5] <= 14 && +m[6] <= 59)) && !Number.isNaN(Date.parse(v))
}

/** The phone's body, or null when any part is wrong. */
export function parseHealth(b: Record<string, unknown>): HealthPost | null {
  const { connected, day, steps = null, sleep = null } = b
  if (typeof connected !== 'boolean' || typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !realDay(day)) return null
  if (steps !== null && !whole(steps, 200_000)) return null
  if (sleep === null) return { connected, day, steps, sleep: null }
  const s = sleep as Record<string, unknown>
  if (typeof s !== 'object' || !iso(s.start) || !iso(s.end) || !whole(s.minutes, 26 * 60)) return null
  const span = (Date.parse(s.end) - Date.parse(s.start)) / 60_000
  if (span <= 0 || span > 26 * 60 + 5 || s.minutes > span + 5) return null // 26 h cap: night.ts deletes every stored night inside start..end
  return { connected, day, steps, sleep: { start: s.start, end: s.end, minutes: s.minutes } }
}

/** Saves a post into steps and sleep_sessions. An old robot APK still posts connected:false: it changes nothing. */
export function saveHealth(db: DatabaseSync, p: HealthPost, at: string): void {
  if (!p.connected) return
  const store = createStore(db)
  store.setSetting('health_connected', '1')
  store.setSetting('health_last_post', at) // a post with no steps and no night writes no row, and still counts
  if (p.steps !== null) upsertSteps(db, p.day, p.steps, at) // the Hub keeps the larger count
  if (p.sleep) {
    const start = new Date(p.sleep.start).toISOString(), end = new Date(p.sleep.end).toISOString()
    ingestBrixoSleep(db, start, end, p.sleep.minutes)
  }
}
