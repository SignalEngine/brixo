import type { DatabaseSync } from 'node:sqlite'
import { localDay } from '../day.js'
import { STAT_NAME, type Stat } from './rules.js'
import { healthOn, nightSeconds, waterMl } from './data.js'
import { seasonAt } from './seasons.js'

// Today's water goal needs the weather and gym code (heavy imports), so game/sync.ts, which has them, registers it when it loads.
// Until then Hydrated simply isn't on.
let goalOf: ((db: DatabaseSync, nowIso: string) => number) | null = null
export const setWaterGoal = (f: (db: DatabaseSync, nowIso: string) => number): void => { goalOf = f }

export const waterGoalToday = (db: DatabaseSync, nowIso: string): number => (goalOf ? goalOf(db, nowIso) : 0)

export interface Buff { id: string; label: string; line: string; stats: Stat[] | 'all'; pct: number }

// Today's buffs, worked out from today's data. They fade by themselves at London midnight: tomorrow is a different day.
export function buffsToday(db: DatabaseSync, nowIso: string): Buff[] {
  const day = localDay(nowIso), out: Buff[] = []
  if (healthOn() && nightSeconds(db, day) >= 7 * 3600) out.push({ id: 'well_rested', label: 'Well Rested', line: 'Slept 7 hours or more. +25% on everything today.', stats: 'all', pct: 25 })
  const blocks = (db.prepare("SELECT ended_at FROM blocks WHERE completed = 1 AND ended_at IS NOT NULL AND (lane IS NULL OR lane != 'fun') AND ended_at >= ?").all(new Date(Date.parse(nowIso) - 48 * 3600_000).toISOString()) as { ended_at: string }[])
    .filter((b) => localDay(b.ended_at) === day).length
  if (blocks >= 2) out.push({ id: 'in_the_zone', label: 'In the Zone', line: 'Two focus blocks done. +25% Focus.', stats: ['FOCUS'], pct: 25 })
  const goal = waterGoalToday(db, nowIso)
  if (goal > 0 && waterMl(db, day) >= goal) out.push({ id: 'hydrated', label: 'Hydrated', line: 'Water goal reached. +10% Vitality.', stats: ['VIT'], pct: 10 })
  const read = (db.prepare("SELECT at FROM xp_events WHERE reason LIKE 'int:%' AND points > 0 AND at >= ?").all(new Date(Date.parse(nowIso) - 48 * 3600_000).toISOString()) as { at: string }[]).some((r) => localDay(r.at) === day)
  if (read) out.push({ id: 'bookworm', label: 'Bookworm', line: 'A chapter today. +25% Intelligence.', stats: ['INT'], pct: 25 })
  const season = seasonAt(db, nowIso)
  if (season) out.push({ id: 'season', label: season.name, line: `${STAT_NAME[season.stats[0]]} and ${STAT_NAME[season.stats[1]]} grow +25% this season.`, stats: season.stats, pct: 25 })
  return out
}

// 1 + the matching buffs' percentages, never above 2.
export const multOf = (buffs: Buff[], stat: Stat): number =>
  Math.min(2, 1 + buffs.filter((b) => b.stats === 'all' || b.stats.includes(stat)).reduce((n, b) => n + b.pct, 0) / 100)

export const buffMult = (db: DatabaseSync, stat: Stat, nowIso: string): number => multOf(buffsToday(db, nowIso), stat)
