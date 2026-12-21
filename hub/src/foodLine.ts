import { kcalTarget } from './kcal.js'
import { eatenToday, proteinTarget, proteinToday } from './evening.js'
import { addDays, localDay, londonMinuteOfDay } from './day.js'
import type { Store } from './store.js'

// One suggestion under a logged meal, chosen by code; the model only names foods. Why these and not sodium or carbs: vault/Research/hub-food-nudges.md
// Never: a salt amount, salt is fine, fewer carbs, skip a meal, drink more, or a reason about his heart.
const DAY_MIN = (h: number) => h * 60
const LOW_INTAKE_KCAL = 1000 // shortcut: my guess, not a clinical figure; ask his team if the silence ever matters
const FISH_AFTER_DAYS = 5 // meals are only tagged from the day this shipped, so no fish line until there is that much history

// full: the fullness line for the meal just logged (src/fullness.ts), said at most once a day like the others.
export function foodLine(store: Store, salty: string[], nowIso: string, full: string | null = null): string | null {
  const db = store.db, day = localDay(nowIso), min = londonMinuteOfDay(nowIso)
  const eaten = eatenToday(db, day), kt = kcalTarget(db, nowIso)
  if (min >= DAY_MIN(20) && eaten < LOW_INTAKE_KCAL) return null // he has eaten little: not the moment for food talk
  const left = kt ? kt.target - eaten : null
  const fresh = (kind: string, days = 1) => {
    const last = store.getSetting(`food_line_${kind}`, '')
    return !last || last <= addDays(day, -days)
  }
  const said = (kind: string, line: string) => { store.setSetting(`food_line_${kind}`, day); return line }

  if (salty.length && fresh('salty')) return said('salty', `Usually salty: ${[...new Set(salty)].slice(0, 3).join(', ')}. Rough guess, not a measurement.`)
  if (full && fresh('full')) return said('full', full)
  if (left !== null && left <= 0) return null
  const dayRest = min >= DAY_MIN(15) && min < DAY_MIN(21)
  const pt = proteinTarget(db, day), gap = pt === null ? 0 : pt - proteinToday(db, day)
  if (dayRest && gap >= 20 && left !== null && left >= 200 && fresh('protein')) return said('protein', `Still ${gap} g protein short. Chicken, fish, eggs or beans would close it.`)
  const meals = db.prepare("SELECT veg_portions AS veg, oily_fish AS fish, at FROM logs WHERE kind = 'meal' AND at >= ?").all(new Date(Date.parse(nowIso) - 8 * 86_400_000).toISOString()) as { veg: number | null; fish: number | null; at: string }[]
  const today = meals.filter((m) => localDay(m.at) === day)
  if (dayRest && today.every((m) => m.veg !== null) && today.reduce((n, m) => n + (m.veg ?? 0), 0) < 2 && fresh('veg')) return said('veg', 'Your veg count is looking lonely. Add a handful at your next meal?')
  const firstTag = (db.prepare("SELECT MIN(at) AS at FROM logs WHERE kind = 'meal' AND oily_fish IS NOT NULL").get() as { at: string | null }).at
  if (firstTag && localDay(firstTag) <= addDays(day, -FISH_AFTER_DAYS) && meals.every((m) => m.fish === 0) && fresh('fish', 7)) return said('fish', 'No oily fish this week. Salmon or sardines would count.')
  if (min >= DAY_MIN(11) && min < DAY_MIN(17) && left !== null && left >= 400 && fresh('kcal')) return said('kcal', "Room for a normal dinner with what's left.")
  return null
}
