import type { DatabaseSync } from 'node:sqlite'
import { localDay } from '../day.js'
import { featureOn } from '../features.js'

/** Sleep and steps come from the health extra: with it off, no game code reads, shows or pays them. Earned points stay. */
export const healthOn = (): boolean => featureOn('health')

// Light helpers shared by the ledger-side modules. Keep this file free of heavy imports: day.ts imports the ledger, so anything
// the ledger reaches is loaded while day.ts is still starting, and a cycle through a module with top-level work crashes the boot.
export const noon = (day: string) => `${day}T12:00:00Z`

// Seconds of sleep that ended on London `day`: sessions of an hour or more only (naps are ignored).
export function nightSeconds(db: DatabaseSync, day: string): number {
  const rows = db.prepare('SELECT end, duration_s FROM sleep_sessions WHERE duration_s >= 3600 AND end >= ?').all(new Date(Date.parse(noon(day)) - 48 * 3600_000).toISOString()) as { end: string; duration_s: number }[]
  return rows.filter((r) => localDay(r.end) === day).reduce((n, r) => n + r.duration_s, 0)
}

// Water drunk on a London day, in ml.
export function waterMl(db: DatabaseSync, day: string): number {
  return (db.prepare("SELECT value, at FROM logs WHERE kind = 'water' AND at >= ?").all(new Date(Date.parse(noon(day)) - 48 * 3600_000).toISOString()) as { value: number | null; at: string }[])
    .filter((x) => localDay(x.at) === day).reduce((n, x) => n + (x.value ?? 0), 0)
}
