import type { DatabaseSync } from 'node:sqlite'
import { levelFor, localDay } from '../day.js'
import { checkAchievements } from './achievements.js'
import { buffMult } from './buffs.js'
import { restedLeft } from './rest.js'
import { rankOf, statLevel, STATS, type Stat } from './rules.js'

export interface Gain {
  id: number; stat: Stat | null; xp: number; gold: number; reason: string; combo: number
  levelUp?: number; rankUp?: { stat: Stat; rank: string }; achievement?: string; record?: string
}

export interface AwardArgs { key: string; stat: Stat; xp: number; gold?: number; at: string; capKey?: string; cap?: number; noMult?: boolean; meta?: object }

const COMBO_MS = 10 * 60_000

interface Row { id: number; reason: string; points: number; stat: Stat | null; gold: number; combo: number; meta: string | null }

const toGain = (r: Row): Gain => {
  const m = r.meta ? JSON.parse(r.meta) as Partial<Gain> : {}
  return { id: r.id, stat: r.stat, xp: r.points, gold: r.gold, reason: r.reason, combo: r.combo, ...m }
}

const total = (db: DatabaseSync): number => (db.prepare('SELECT COALESCE(SUM(points), 0) AS n FROM xp_events').get() as { n: number }).n

export function statXp(db: DatabaseSync): Record<Stat, number> {
  const out = Object.fromEntries(STATS.map((s) => [s, 0])) as Record<Stat, number>
  for (const r of db.prepare('SELECT stat, SUM(points) AS n FROM xp_events WHERE stat IS NOT NULL GROUP BY stat').all() as { stat: Stat; n: number }[]) if (r.stat in out) out[r.stat] = r.n
  return out
}

export const gold = (db: DatabaseSync): number => (db.prepare('SELECT COALESCE(SUM(gold), 0) AS n FROM xp_events').get() as { n: number }).n

// Raw insert: the one place a ledger row is written. Returns the row id.
export function insertRow(db: DatabaseSync, r: { reason: string; points: number; at: string; stat: Stat | null; gold?: number; mult?: number; combo?: number; seen?: 0 | 1; meta?: object | null }): number {
  return Number(db.prepare('INSERT INTO xp_events (reason, points, at, stat, gold, mult, combo, seen, meta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(r.reason, r.points, r.at, r.stat, r.gold ?? 0, r.mult ?? 1, r.combo ?? 0, r.seen ?? 0, r.meta ? JSON.stringify(r.meta) : null).lastInsertRowid)
}

// A key is taken while it has more awards than undos. After an undo it is free again, so complete → reopen → complete pays once, never twice.
export const hasKey = (db: DatabaseSync, key: string): boolean =>
  (db.prepare('SELECT (SELECT COUNT(*) FROM xp_events WHERE reason = ?) - (SELECT COUNT(*) FROM xp_events WHERE reason = ?) AS n').get(key, `undo:${key}`) as { n: number }).n > 0

// Net xp paid on the London day of `at` by awards whose reason starts with capKey: an undone award frees its space again.
// Each undo row is matched to the award it reverses (not to the day it was undone), so undoing yesterday's award does not free today's cap.
function paidToday(db: DatabaseSync, capKey: string, at: string): number {
  const day = localDay(at), since = new Date(Date.parse(at) - 36 * 3600_000).toISOString()
  const like = capKey.replace(/[\\%_]/g, '\\$&') + '%'
  const gross = (db.prepare("SELECT points, at FROM xp_events WHERE reason LIKE ? ESCAPE '\\' AND reason NOT LIKE 'undo:%' AND at >= ?").all(like, since) as { points: number; at: string }[])
    .filter((x) => localDay(x.at) === day).reduce((n, x) => n + x.points, 0)
  const undone = (db.prepare("SELECT u.points, (SELECT a.at FROM xp_events a WHERE a.reason = substr(u.reason, 6) AND a.id < u.id ORDER BY a.id DESC LIMIT 1) AS award_at FROM xp_events u WHERE u.reason LIKE 'undo:' || ? ESCAPE '\\' AND u.at >= ?").all(like, since) as { points: number; award_at: string | null }[])
    .filter((x) => x.award_at && localDay(x.award_at) === day).reduce((n, x) => n + x.points, 0)
  return gross + undone
}

// The one write path for game points. [] when the key was already paid or the daily cap is full.
export function award(db: DatabaseSync, a: AwardArgs): Gain[] {
  if (hasKey(db, a.key)) return []
  const mult = a.noMult ? 1 : buffMult(db, a.stat, a.at)
  let xp = Math.round(a.xp * mult)
  if (a.capKey !== undefined && a.cap !== undefined) {
    xp = Math.min(xp, a.cap - paidToday(db, a.capKey, a.at))
    if (xp <= 0) return []
  }
  const gold = a.gold ?? 0
  if (xp <= 0 && gold <= 0) return []

  const beforeTotal = total(db)
  const beforeStat = statXp(db)[a.stat]
  const prev = db.prepare("SELECT at, combo FROM xp_events WHERE stat IS NOT NULL AND reason NOT LIKE 'undo:%' AND reason NOT LIKE 'rested:%' ORDER BY id DESC LIMIT 1").get() as { at: string; combo: number } | undefined
  const dt = prev ? Date.parse(a.at) - Date.parse(prev.at) : NaN
  const combo = prev && dt >= 0 && dt < COMBO_MS ? prev.combo + 1 : 1

  const rested = restedBonus(db, a.stat, xp)
  const afterStat = beforeStat + xp + rested
  const rankBefore = rankOf(statLevel(beforeStat)), rankAfter = rankOf(statLevel(afterStat))
  const meta = rankAfter !== rankBefore || a.meta ? { ...a.meta, ...(rankAfter !== rankBefore ? { rankUp: { stat: a.stat, rank: rankAfter } } : {}) } : null
  const id = insertRow(db, { reason: a.key, points: xp, at: a.at, stat: a.stat, gold, mult, combo, meta })
  const gains: Gain[] = [toGain(db.prepare('SELECT * FROM xp_events WHERE id = ?').get(id) as unknown as Row)]
  if (rested > 0) insertRow(db, { reason: `rested:${id}`, points: rested, at: a.at, stat: a.stat, seen: 1 }) // keyed by this award instance, so a repeated key refunds each instance

  for (const x of checkAchievements(db, a.at)) gains.push(toGain(db.prepare('SELECT * FROM xp_events WHERE id = ?').get(x.id) as unknown as Row))
  const lvBefore = levelFor(beforeTotal), lvAfter = levelFor(total(db))
  for (let n = lvBefore + 1; n <= lvAfter; n++) {
    if (hasKey(db, `level:${n}`)) continue
    const lid = insertRow(db, { reason: `level:${n}`, points: 0, at: a.at, stat: null, gold: 50, meta: { levelUp: n } })
    gains.push(toGain(db.prepare('SELECT * FROM xp_events WHERE id = ?').get(lid) as unknown as Row))
  }
  return gains
}

// Banked rested XP doubles up to what is left in the bank; outside the buff cap.
const restedBonus = (db: DatabaseSync, _stat: Stat, xp: number): number => Math.min(xp, restedLeft(db))

export function unseenGains(db: DatabaseSync, limit = 50): Gain[] {
  return (db.prepare("SELECT * FROM xp_events WHERE seen = 0 AND reason NOT LIKE 'undo:%' AND (points != 0 OR gold != 0 OR meta IS NOT NULL) ORDER BY id LIMIT ?").all(limit) as unknown as Row[]).map(toGain)
}

export function markSeen(db: DatabaseSync, ids: number[]): void {
  const st = db.prepare('UPDATE xp_events SET seen = 1 WHERE id = ?')
  for (const id of ids) st.run(id)
}
