import type { DatabaseSync } from 'node:sqlite'
import { statXp } from './ledger.js'
import { CLASSES, STATS, type Stat } from './rules.js'

// Top two stats by xp (a tie goes to the earlier stat in STATS order) name the class.
export function classOf(db: DatabaseSync): { name: string; stats: [Stat, Stat] } {
  const sx = statXp(db)
  const top = [...STATS].sort((a, b) => sx[b] - sx[a] || STATS.indexOf(a) - STATS.indexOf(b)).slice(0, 2).sort((a, b) => STATS.indexOf(a) - STATS.indexOf(b)) as [Stat, Stat]
  return { name: CLASSES[top.join('+')], stats: top }
}
