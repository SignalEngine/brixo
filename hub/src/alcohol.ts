import type { DatabaseSync } from 'node:sqlite'
import { addDays, localDay, mondayOf } from './day.js'

// UK CMO low-risk guideline: no more than 14 units a week, spread over 3+ days.
export const WEEKLY_UNITS = 14

const round1 = (n: number) => Math.round(n * 10) / 10

// Alcohol units per London day for the Monday..Sunday week containing nowIso.
function weekByDay(db: DatabaseSync, nowIso: string): Map<string, number> {
  const monday = mondayOf(localDay(nowIso)), sunday = addDays(monday, 6)
  const byDay = new Map<string, number>()
  for (const r of db.prepare("SELECT alcohol_units, at FROM logs WHERE kind = 'meal' AND alcohol_units > 0").all() as { alcohol_units: number; at: string }[]) {
    const d = localDay(r.at)
    if (d >= monday && d <= sunday) byDay.set(d, (byDay.get(d) ?? 0) + r.alcohol_units)
  }
  return byDay
}

export const unitsThisWeek = (db: DatabaseSync, nowIso: string): number => round1([...weekByDay(db, nowIso).values()].reduce((a, b) => a + b, 0))
export const unitsToday = (db: DatabaseSync, nowIso: string): number => round1(weekByDay(db, nowIso).get(localDay(nowIso)) ?? 0)
export const drinkDaysThisWeek = (db: DatabaseSync, nowIso: string): number => weekByDay(db, nowIso).size

// The reply line for a drink. A logged drink is already in the week's total; a consider is added on top.
export function alcoholLine(db: DatabaseSync, units: number | null | undefined, nowIso: string, consider: boolean): string | null {
  if (!units) return null
  const w = unitsThisWeek(db, nowIso)
  if (consider) return `≈ ${units} units. If you have it: ${round1(w + units)} of ${WEEKLY_UNITS} units this week.`
  if (w > WEEKLY_UNITS) return `≈ ${units} units. This week: ${w} units — over the ${WEEKLY_UNITS}-unit guideline.`
  const n = drinkDaysThisWeek(db, nowIso)
  return `≈ ${units} units. This week: ${w} of ${WEEKLY_UNITS} units${n >= 2 ? ` over ${n} days` : ''}.`
}
