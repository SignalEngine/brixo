import type { DatabaseSync } from 'node:sqlite'
import { addDays, localDay } from '../day.js'
import { weekdayOf, listDailies } from '../dailies.js'
import { healthOn, nightSeconds } from './data.js'

// "N of the last 7" with rest days counting as hits, and a run that forgives 2 misses in any 7 days.
// Misses are never shown as a reset: run is 0 only when nothing is alive, and the app hides 0.
export function kindStreak(hitDays: Set<string>, restDays: Set<string>, today: string): { of7: number; run: number } {
  const ok = (d: string) => hitDays.has(d) || restDays.has(d)
  let of7 = 0
  for (let i = 0; i < 7; i++) if (ok(addDays(today, -i))) of7++
  const start = ok(today) ? today : addDays(today, -1)
  const span: boolean[] = [] // span[0] = start, span[1] = the day before, ...
  for (let i = 0; i < 800; i++) {
    span.push(ok(addDays(start, -i)))
    // the 7-day window that begins at the day just added (and runs toward the start)
    const misses = span.slice(Math.max(0, i - 6), i + 1).filter((x) => !x).length
    if (misses > 2) { span.pop(); break }
  }
  return { of7, run: span.filter(Boolean).length }
}

export type StreakId = 'sleep' | 'steps' | 'focus' | 'dailies'

export function streaks(db: DatabaseSync, nowIso: string): { id: StreakId; label: string; of7: number; run: number }[] {
  const today = localDay(nowIso)
  const lookback = 120
  const days = Array.from({ length: lookback }, (_, i) => addDays(today, -i))
  const rest = new Set((db.prepare("SELECT reason FROM xp_events WHERE reason LIKE 'rest:%'").all() as { reason: string }[]).map((r) => r.reason.slice(5)))
  const health = healthOn() // health off: the steps and sleep tables are not read at all
  const stepDays = new Set(health ? (db.prepare('SELECT day FROM steps WHERE count >= 7000').all() as { day: string }[]).map((r) => r.day) : [])
  const focusDays = new Set((db.prepare("SELECT ended_at FROM blocks WHERE completed = 1 AND ended_at IS NOT NULL AND (lane IS NULL OR lane != 'fun')").all() as { ended_at: string }[]).map((r) => localDay(r.ended_at)))
  const dailies = listDailies(db)
  const ticks = new Map<number, Set<string>>()
  for (const t of db.prepare('SELECT daily_id, day FROM daily_ticks').all() as { daily_id: number; day: string }[]) (ticks.get(t.daily_id) ?? ticks.set(t.daily_id, new Set()).get(t.daily_id)!).add(t.day)
  const dailyHit = new Set(dailies.length ? days.filter((d) => dailies.filter((x) => x.days.includes(weekdayOf(d))).every((x) => ticks.get(x.id)?.has(d))) : [])
  const sleepDays = new Set(health ? days.filter((d) => nightSeconds(db, d) >= 7 * 3600) : [])
  const mk = (id: StreakId, label: string, hit: Set<string>) => ({ id, label, ...kindStreak(hit, rest, today) })
  return [...(health ? [mk('sleep', 'Sleep 7h+', sleepDays), mk('steps', 'Steps 7,000+', stepDays)] : []), mk('focus', 'Focus block', focusDays), mk('dailies', 'Dailies', dailyHit)]
}
