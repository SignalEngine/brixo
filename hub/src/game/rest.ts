import type { DatabaseSync } from 'node:sqlite'
import { localDay } from '../day.js'
import { award, insertRow, type Gain } from './ledger.js'

// "Resting today": SPIRIT +5 and a bank of 50 rested XP. Doing it twice in a day pays nothing more.
export function restToday(db: DatabaseSync, nowIso: string): Gain[] {
  const day = localDay(nowIso)
  const gains = award(db, { key: `rest:${day}`, stat: 'SPIRIT', xp: 5, at: nowIso })
  if (gains.length) insertRow(db, { reason: `restbank:${day}`, points: 0, at: nowIso, stat: null, seen: 1, meta: { bank: 50 } })
  return gains
}

// Banked rested XP not yet spent as a bonus on later awards.
export function restedLeft(db: DatabaseSync): number {
  const banked = (db.prepare("SELECT meta FROM xp_events WHERE reason LIKE 'restbank:%'").all() as { meta: string | null }[])
    .reduce((n, r) => n + (r.meta ? Number((JSON.parse(r.meta) as { bank?: number }).bank) || 0 : 0), 0)
  const spent = (db.prepare("SELECT COALESCE(SUM(points), 0) AS n FROM xp_events WHERE reason LIKE 'rested:%' OR reason LIKE 'undo:rested:%'").get() as { n: number }).n // an undone bonus gives its share back
  return Math.max(0, banked - spent)
}

// A finished day with nothing in the ledger banks 25: a gap turns into a boost, not a penalty.
export function bankEmptyDays(db: DatabaseSync, from: string, today: string, addDays: (d: string, n: number) => string): void {
  for (let d = from; d < today; d = addDays(d, 1)) {
    if (db.prepare('SELECT 1 FROM xp_events WHERE reason = ?').get(`restbank:${d}`)) continue
    const lo = new Date(Date.parse(`${d}T12:00:00Z`) - 18 * 3600_000).toISOString(), hi = new Date(Date.parse(`${d}T12:00:00Z`) + 18 * 3600_000).toISOString()
    const rows = db.prepare("SELECT at FROM xp_events WHERE stat IS NOT NULL AND reason NOT LIKE 'undo:%' AND reason NOT LIKE 'rested:%' AND at >= ? AND at <= ?").all(lo, hi) as { at: string }[]
    if (rows.some((r) => localDay(r.at) === d)) continue
    insertRow(db, { reason: `restbank:${d}`, points: 0, at: `${d}T12:00:00Z`, stat: null, seen: 1, meta: { bank: 25 } })
  }
}
