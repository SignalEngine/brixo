import type { DatabaseSync } from 'node:sqlite'
import { localDay, londonMinuteOfDay } from './day.js'
import { featureOn } from './features.js'
import { readGym, TOLD_SHIFT_WHY, TOLD_WHAT } from './gym.js'
import { gymDay } from './evening.js'

export interface Profile { kg: number; cm: number; age: number; male: boolean }
export interface KcalTarget {
  target: number; tdee: number; bmr: number; source: 'estimate' | 'fitted'; goalKgWeek: number
  fittedDay: string | null; weighIns: number; loggedDays: number
  range: [number, number] | null // fitted burn ± 1.96 standard errors; null until fitted
  dayShift: number // + on a gym day, − on a rest day; the week's total is unchanged
  shiftWhy: string | null // what sized dayShift, for the target sheet
  stepsBonus: number; steps: { today: number; baseline: number } | null
  held: boolean // setting `tdee_hold` = '1': he asked to keep the burn, so the weekly refit is off
  burn: Burn
}

const WINDOW = 28 // days ending yesterday
const REFIT_DAYS = 7
const MIN_WEIGH_INS = 10 // morning weigh-ins in the window
const MIN_SPAN_DAYS = 14
const MIN_LOGGED_DAYS = 14
const MORNING_MIN = 12 * 60 // London time: before noon is a morning weigh-in
export const MIN_LOGGED_KCAL = 1000
const KCAL_PER_KG = 6000 // measured about 6,000 by week 6 (Heymsfield, Kiel), not the old flat 7,700
const KCAL_PER_KG_LOST = 30 // a lighter body burns less: moves the fitted burn between refits
const MAX_WEIGHT_SHIFT = 300 // so a mistyped weigh-in can't swing the burn
const dayMs = 86_400_000
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * dayMs).toISOString().slice(0, 10)
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / dayMs)

export const bmr = (p: Profile): number => 10 * p.kg + 6.25 * p.cm - 5 * p.age + (p.male ? 5 : -161)
const ACTIVITY_FACTOR = 1.375
export const seedTdee = (p: Profile): number => Math.round(bmr(p) * ACTIVITY_FACTOR)
export const GOALS = ['0', '0.25', '0.5', '0.7'] as const // kg lost per week; 0 = stay the same; 0.7 = a 600 kcal/day gap
// Each 0.1 kg/week is about an 86 kcal/day gap. Never below 1500.
const targetFor = (tdee: number, goalKgWeek: number): number => Math.max(1500, Math.round((tdee - goalKgWeek * KCAL_PER_KG / 7) / 10) * 10)
const readGoal = (db: DatabaseSync): number => {
  const v = (db.prepare("SELECT value FROM settings WHERE key = 'goal_kg_week'").get() as { value: string } | undefined)?.value
  return v !== undefined && (GOALS as readonly string[]).includes(v) ? Number(v) : 0.5
}

function latest(db: DatabaseSync, name: string, units: (string | null)[]): number | null {
  const rows = db.prepare("SELECT value, unit FROM logs WHERE kind = 'metric' AND lower(name) = ? AND value IS NOT NULL ORDER BY at DESC, id DESC").all(name) as { value: number; unit: string | null }[]
  return rows.find((r) => units.includes(r.unit?.toLowerCase() ?? null))?.value ?? null
}

// The sex a calorie target is built on: the setting, then env BODY_SEX (male|female), then DEFAULT_SEX. null = not known.
// The copy has no default: a new install is asked.
export const DEFAULT_SEX: string | null = null
export function profileSex(db: DatabaseSync, env: Record<string, string | undefined> = process.env, fallback: string | null = DEFAULT_SEX): 'male' | 'female' | null {
  const set = (db.prepare("SELECT value FROM settings WHERE key = 'sex'").get() as { value: string } | undefined)?.value
  if (set !== undefined) return set === 'female' ? 'female' : 'male'
  const e = env.BODY_SEX?.trim().toLowerCase()
  if (e === 'male' || e === 'female') return e
  return fallback === null ? null : fallback === 'female' ? 'female' : 'male'
}

// Weight, height and age on file; needs no sex (the protein target uses it).
export function readBody(db: DatabaseSync): { kg: number; cm: number; age: number } | null {
  const kg = latest(db, 'weight', ['kg', null])
  const cm = latest(db, 'height', ['cm'])
  const age = latest(db, 'age', ['years'])
  return kg === null || cm === null || age === null ? null : { kg, cm, age }
}

export function readProfile(db: DatabaseSync, env: Record<string, string | undefined> = process.env, fallback: string | null = DEFAULT_SEX): Profile | null {
  const b = readBody(db), sex = profileSex(db, env, fallback)
  return b && sex ? { ...b, male: sex === 'male' } : null
}

// Last morning weigh-in (London, before noon) of each day. An afternoon one is heavier from food and water.
export function morningWeights(db: DatabaseSync): Map<string, number> {
  const wRows = db.prepare("SELECT value, at FROM logs WHERE kind = 'metric' AND lower(name) = 'weight' AND value IS NOT NULL AND (unit IS NULL OR lower(unit) = 'kg') ORDER BY at, id").all() as { value: number; at: string }[]
  const perDay = new Map<string, number>()
  for (const r of wRows) if (londonMinuteOfDay(r.at) < MORNING_MIN) perDay.set(localDay(r.at), r.value)
  return perDay
}

interface Fit { tdee: number | null; half: number | null; weighIns: number; loggedDays: number }

// Energy balance over the 28 days ending yesterday: average intake minus the stored energy the morning-weight slope says.
// Only morning weigh-ins count (an afternoon one is heavier from food and water); too little data returns tdee null.
const OUTLIER_DAYS = 3
const OUTLIER_KG = 1.5

export function fitTdee(db: DatabaseSync, today: string, bmrNow: number): Fit {
  const end = addDays(today, -1)
  const start = addDays(end, -(WINDOW - 1))
  const all = [...morningWeights(db)].filter(([d]) => d >= start && d <= end).map(([d, w]) => ({ x: daysBetween(start, d), w })).sort((a, b) => a.x - b.x)
  // A weigh-in far from the days around it is water (hangover, salty meal), not fat: 94.75 after drinks on 14 Nov 2026 moved the fit ~130 kcal.
  const pts = all.filter((p) => {
    const near = all.filter((o) => o !== p && Math.abs(o.x - p.x) <= OUTLIER_DAYS).map((o) => o.w).sort((a, b) => a - b)
    return near.length < 2 || Math.abs(p.w - near[Math.floor(near.length / 2)]) <= OUTLIER_KG
  })

  const kcalByDay = new Map<string, number>()
  for (const r of db.prepare("SELECT kcal, at FROM logs WHERE kind = 'meal' AND kcal IS NOT NULL").all() as { kcal: number; at: string }[]) {
    const d = localDay(r.at)
    if (d >= start && d <= end) kcalByDay.set(d, (kcalByDay.get(d) ?? 0) + r.kcal)
  }
  // A day under 1000 kcal is a half-logged day, not a real intake: counting it would drag the burn estimate down.
  for (const [d, k] of kcalByDay) if (k < MIN_LOGGED_KCAL) kcalByDay.delete(d)
  const out: Fit = { tdee: null, half: null, weighIns: pts.length, loggedDays: kcalByDay.size }
  if (pts.length < MIN_WEIGH_INS || kcalByDay.size < MIN_LOGGED_DAYS || pts[pts.length - 1].x - pts[0].x < MIN_SPAN_DAYS) return out
  const n = pts.length
  const mx = pts.reduce((a, p) => a + p.x, 0) / n
  const mw = pts.reduce((a, p) => a + p.w, 0) / n
  const sxx = pts.reduce((a, p) => a + (p.x - mx) ** 2, 0)
  const slope = pts.reduce((a, p) => a + (p.x - mx) * (p.w - mw), 0) / sxx // kg per day
  const sse = pts.reduce((a, p) => a + (p.w - mw - slope * (p.x - mx)) ** 2, 0)
  const se = Math.sqrt(sse / (n - 2) / sxx)
  const intake = [...kcalByDay.values()].reduce((a, b) => a + b, 0) / kcalByDay.size
  out.tdee = Math.round(Math.min(bmrNow * 2.2, Math.max(bmrNow * 1.1, intake - slope * KCAL_PER_KG)))
  out.half = Math.round(1.96 * se * KCAL_PER_KG)
  return out
}

export interface FuelWeek { avgKcal: number | null; avgProtein: number | null; days: number; weights: { day: string; kg: number }[]; trend: { day: string; kg: number }[] }

// The 7 days before today: average kcal and protein over real days only (same 1,000 kcal rule as the fit), plus 28 days of morning weights with a ±3-day rolling mean.
export function fuelWeek(db: DatabaseSync, today: string): FuelWeek {
  const start = addDays(today, -7)
  const end = addDays(today, -1)
  const byDay = new Map<string, { kcal: number; protein: number }>()
  for (const r of db.prepare("SELECT kcal, protein_g, at FROM logs WHERE kind = 'meal'").all() as { kcal: number | null; protein_g: number | null; at: string }[]) {
    const d = localDay(r.at)
    if (d < start || d > end) continue
    const v = byDay.get(d) ?? { kcal: 0, protein: 0 }
    v.kcal += r.kcal ?? 0
    v.protein += r.protein_g ?? 0
    byDay.set(d, v)
  }
  const real = [...byDay.values()].filter((v) => v.kcal >= MIN_LOGGED_KCAL)
  const avg = (f: (v: { kcal: number; protein: number }) => number) => (real.length ? Math.round(real.reduce((a, v) => a + f(v), 0) / real.length) : null)
  const from = addDays(today, -28)
  const weights = [...morningWeights(db)].filter(([d]) => d >= from && d <= today).sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, kg]) => ({ day, kg }))
  const trend = weights.map((w) => {
    const near = weights.filter((o) => Math.abs(daysBetween(w.day, o.day)) <= 3)
    return { day: w.day, kg: near.reduce((a, o) => a + o.kg, 0) / near.length }
  })
  return { avgKcal: avg((v) => v.kcal), avgProtein: avg((v) => v.protein), days: real.length, weights, trend }
}

const BASELINE_DAYS = 14
const MIN_BASELINE_DAYS = 7
const KCAL_PER_STEP_PER_KG = 0.0004 // walking ≈ 0.5 kcal/kg/km at ≈ 1,300 steps/km
const MAX_BONUS = 600

// Half of the burn from steps above his usual day (the fitted TDEE already includes the usual movement).
// null until 7 of the 14 days before today have a count.
// Gym days get extra and rest days less, same weekly total: calorie cycling loses the same fat, more fuel for lifting.
// The extra is that day's measured workout burn (Larkspur Lifts effort, length, rest gaps), 0-300. Rest days give back the 4-week average, so the week still balances.
const GYM_EXTRA_KCAL = 150 // until a workout has been measured
const GYM_EXTRA_MAX = 300
const AVG_DAYS = 28
const workout = (db: DatabaseSync, day: string, kg: number) => {
  const w = gymWindows(db, day)
  return { kcal: Math.min(GYM_EXTRA_MAX, Math.round(w.reduce((n, x) => n + x.netMetMin, 0) * kg / 60)), min: Math.round(w.reduce((n, x) => n + (x.end - x.start), 0) / 60_000), told: w.some((x) => x.told) }
}
export function dayShift(db: DatabaseSync, day: string, kg: number): { shift: number; why: string | null } {
  const n = readGym(db)?.weekTarget ?? 0 // sessions a week, from Larkspur Lifts
  if (n === 0 || n === 7) return { shift: 0, why: null }
  const past = Array.from({ length: AVG_DAYS }, (_, i) => workout(db, addDays(day, -1 - i), kg).kcal).filter((k) => k > 0)
  const usual = past.length ? Math.round(past.reduce((a, b) => a + b, 0) / past.length) : GYM_EXTRA_KCAL
  if (!gymDay(db, day)) return { shift: -Math.round(usual * n / (7 - n)), why: `rest day, gives back your usual +${usual} gym extra` }
  const today = workout(db, day, kg)
  return today.kcal > 0 ? { shift: today.kcal, why: today.told ? TOLD_SHIFT_WHY : `today's ${today.min} min workout` } : { shift: usual, why: 'your usual workout, until today\'s is in' }
}

export function stepsBonus(db: DatabaseSync, nowIso: string, kg: number): { steps: number; baseline: number; bonus: number } | null {
  const today = localDay(nowIso)
  const counts = (db.prepare('SELECT count FROM steps WHERE day >= ? AND day < ? ORDER BY count').all(addDays(today, -BASELINE_DAYS), today) as { count: number }[]).map((r) => r.count)
  if (counts.length < MIN_BASELINE_DAYS) return null
  const mid = counts.length >> 1
  const baseline = counts.length % 2 ? counts[mid] : (counts[mid - 1] + counts[mid]) / 2
  const steps = (db.prepare('SELECT count FROM steps WHERE day = ?').get(today) as { count: number } | undefined)?.count ?? 0
  const burn = Math.max(0, steps - baseline) * kg * KCAL_PER_STEP_PER_KG
  return { steps, baseline, bonus: Math.min(MAX_BONUS, Math.round(burn / 2)) }
}

export interface Burn { soFar: number; byMidnight: number; stepsToday: number | null; activeMin: number; gymMin: number; gymKcal: number; gymWhat: string | null; hrUpTo: string | null; watchKcal: number | null }

// Above about a third of his heart-rate range counts as activity: below that it's sitting, coffee or a meal. Three minutes in a row, so a blip doesn't count.
const ACTIVE_RESERVE = 0.3
const ACTIVE_RUN_MIN = 3
const CAPACITY_NET_METS = 9 // heart-rate reserve tracks effort (Swain); assumes about 10 METs flat out, untested on him
const WATCH_KCAL_STALE_MS = 2 * 3_600_000
const WATCH_STRENGTH_METS = 5 // a watch-only strength window has no sets to rate: lifting ≈ 5 METs gross. Wrist heart rate misreads lifting, so a session counts by time and METs less the 1 he'd burn anyway
const SEDENTARY_FACTOR = 1.2 // resting burn plus digestion and pottering, before anything active
const NET_KCAL = (mets: number, kg: number, min: number) => mets * kg * min / 60

type Window = { start: number; end: number; netMetMin: number; told: boolean }
function gymWindows(db: DatabaseSync, day: string): Window[] {
  const from = (r: { start: string; end: string; mets?: number; source?: 'told' }) => ({ start: Date.parse(r.start), end: Date.parse(r.end), mets: r.mets, told: r.source === 'told' })
  const touches = (x: { start: string; end: string }) => localDay(x.start) === day || localDay(x.end) === day
  // A strength workout started on the watch; a run or walk is left to the heart rate.
  const watch = ((featureOn('health') ? db.prepare('SELECT start, end, type, title FROM exercise_sessions').all() : []) as { start: string; end: string; type: string; title: string | null }[])
    .filter((x) => touches(x) && /strength|weight|^(70|81) /i.test(`${x.type} ${x.title ?? ''}`)).map((x) => ({ ...from(x), mets: undefined })) // 70 and 81: Health Connect's numeric codes for the same
  // A told workout has a made-up time. A strength workout the watch timed that day is the same workout: the watch counts and the stand-in is dropped.
  const lifted = (readGym(db)?.sessions ?? []).filter(touches).map(from).filter((x) => !x.told || !watch.length)
  const out: (Window & { parts: typeof lifted })[] = []
  for (const w of [...lifted, ...watch].sort((x, y) => x.start - y.start)) {
    const last = out.at(-1)
    if (last && w.start <= last.end) { last.end = Math.max(last.end, w.end); last.parts.push(w) }
    else out.push({ start: w.start, end: w.end, netMetMin: 0, told: false, parts: [w] })
  }
  // Larkspur Lifts's rating covers its own session; only watch time outside it counts at the watch's flat rate. One Larkspur Lifts session a day, so they don't overlap each other.
  return out.map(({ start, end, parts }) => {
    const rated = parts.filter((p) => p.mets !== undefined)
    const ratedMs = rated.reduce((n, p) => n + (p.end - p.start), 0)
    const ratedMetMs = rated.reduce((n, p) => n + (p.end - p.start) * (p.mets! - 1), 0)
    return { start, end, netMetMin: (ratedMetMs + Math.max(0, end - start - ratedMs) * (WATCH_STRENGTH_METS - 1)) / 60_000, told: parts.some((p) => p.told) }
  })
}

// One London day's activity above sitting, from the watch's minute-by-minute heart rate and his gym sessions.
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
function gymWhatOn(db: DatabaseSync, day: string): string | null {
  const parts = (readGym(db)?.sessions ?? []).filter((x) => localDay(x.start) === day && x.exercises.length).map((x) =>
    `${x.dayId ? `${x.dayId}: ` : ''}${plural(x.exercises.length, 'exercise')}, ${plural(x.exercises.reduce((n, e) => n + e.sets.length, 0), 'set')}`)
  return parts.length ? parts.join('; ') : null
}

export function activityOn(db: DatabaseSync, day: string, kg: number, age: number): { hrKcal: number; activeMin: number; gymKcal: number; gymMin: number; gymWhat: string | null; samples: number; hrUpTo: string | null } {
  const health = featureOn('health') // off: water still asks for the gym minutes, but nothing from the watch is read
  const rows = ((health ? db.prepare("SELECT MIN(time) AS time, AVG(value) AS value FROM vitals WHERE type = 'hr' AND time >= ? AND time <= ? GROUP BY substr(time, 1, 16) ORDER BY 1").all(`${addDays(day, -1)}T22`, `${addDays(day, 1)}T02`) : []) as { time: string; value: number }[])
    .filter((r) => localDay(r.time) === day)
  const rest = (!health ? undefined : db.prepare("SELECT value FROM vitals WHERE type = 'rhr' AND time <= ? ORDER BY time DESC LIMIT 1").get(`${addDays(day, 1)}T02`) as { value: number } | undefined)?.value ?? 60
  const reserve = Math.max(40, 208 - 0.7 * age - rest)
  const gym = gymWindows(db, day)
  const inGym = (t: number) => gym.some((w) => t >= w.start && t <= w.end)
  let hrKcal = 0, activeMin = 0, run: number[] = [], prev = 0
  const close = () => {
    if (run.length >= ACTIVE_RUN_MIN) for (const bpm of run) { activeMin++; hrKcal += NET_KCAL((bpm - rest) / reserve * CAPACITY_NET_METS, kg, 1) }
    run = []
  }
  for (const r of rows) {
    const t = Date.parse(r.time)
    if (t - prev > 2 * 60_000) close()
    prev = t
    if (r.value >= rest + ACTIVE_RESERVE * reserve && !inGym(t)) run.push(r.value)
    else close()
  }
  close()
  // Past midnight counts once, on the day it started; its heart rate is skipped on both.
  const today = gym.filter((w) => localDay(new Date(w.start).toISOString()) === day)
  const gymMin = Math.round(today.reduce((n, w) => n + (w.end - w.start), 0) / 60_000)
  const gymKcal = today.reduce((n, w) => n + NET_KCAL(1, kg, w.netMetMin), 0)
  return { hrKcal, activeMin, gymKcal, gymMin, gymWhat: gymWhatOn(db, day) ?? (today.some((w) => w.told) ? TOLD_WHAT : null), samples: rows.length, hrUpTo: rows.at(-1)?.time ?? null }
}

// The watch's own count of calories from moving that day, read straight from it (not the scraps Zepp hands Health Connect).
const watchKcalOn = (db: DatabaseSync, day: string): number | null =>
  (db.prepare("SELECT value FROM vitals WHERE type = 'watch_kcal' AND time = ?").get(`${day}T12:00:00.000Z`) as { value: number } | undefined)?.value ?? null

// What he burns before anything active. A fitted burn already includes his usual activity, so that comes back off.
function baseBurn(db: DatabaseSync, today: string, tdee: number, fitted: boolean, b: number, kg: number, age: number): number {
  if (!fitted) return b * SEDENTARY_FACTOR
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, -i - 1)).map((day) => ({ day, a: activityOn(db, day, kg, age) })).filter(({ a }) => a.samples >= 600) // a day the watch mostly saw; picking days by their gym sessions would skew the average
  if (days.length < 7) return tdee * (SEDENTARY_FACTOR / ACTIVITY_FACTOR)
  return Math.max(b * 1.05, tdee - days.reduce((n, { day, a }) => { const w = watchKcalOn(db, day); return n + (w === null ? a.hrKcal + a.gymKcal : Math.max(w, a.gymKcal)) }, 0) / days.length)
}

/** The day's synced step count; null when none has synced. Needs no profile. */
export const stepsOn = (db: DatabaseSync, day: string): number | null =>
  (db.prepare('SELECT count FROM steps WHERE day = ?').get(day) as { count: number } | undefined)?.count ?? null

// An estimate, rounded to 10 so it doesn't look exact: the sitting burn shared across the day so far, plus what he has actually done.
// Studies find movement beats heart rate alone, so the watch's own calories count first.
// No watch figure today falls back to heart rate, then to steps above his usual.
export function burnToday(db: DatabaseSync, nowIso: string, base: number, kg: number, age: number, baseline: number | null): Burn {
  const today = localDay(nowIso)
  const stepsToday = stepsOn(db, today)
  const a = activityOn(db, today, kg, age)
  const walked = a.samples || stepsToday === null || baseline === null ? 0 : Math.max(0, stepsToday - baseline) * kg * KCAL_PER_STEP_PER_KG
  const watchKcal = watchKcalOn(db, today)
  // The figure only grows, so one the watch hasn't refreshed in a while is too low: the phone's heart rate can overtake it.
  const sentAt = (db.prepare("SELECT value FROM settings WHERE key = 'watch_kcal_at'").get() as { value: string } | undefined)?.value
  const stale = !sentAt || Date.parse(nowIso) - Date.parse(sentAt) > WATCH_KCAL_STALE_MS
  const moved = watchKcal === null ? a.hrKcal + walked : stale ? Math.max(watchKcal, a.hrKcal + walked) : watchKcal
  // The watch's own figure already counts some of a workout, so on a gym day the bigger of the two counts, never both (heart rate skips gym minutes, so it adds).
  const done = moved === watchKcal ? Math.max(moved, a.gymKcal) : moved + a.gymKcal
  const ten = (n: number) => Math.round(n / 10) * 10
  return { soFar: ten(base * (londonMinuteOfDay(nowIso) / 1440) + done), byMidnight: ten(base + done), stepsToday, activeMin: a.activeMin, gymMin: a.gymMin, gymKcal: ten(a.gymKcal), gymWhat: a.gymWhat, hrUpTo: a.hrUpTo, watchKcal: moved === watchKcal ? watchKcal : null } // null once heart rate has taken over, so nothing credits the watch
}

// null = no profile yet, or health is off. Runs the weekly refit itself (cheap), so callers just ask.
export function kcalTarget(db: DatabaseSync, nowIso: string): KcalTarget | null {
  const p = featureOn('health') ? readProfile(db) : null
  if (!p) return null
  const today = localDay(nowIso)
  const b = bmr(p)
  const row = db.prepare("SELECT value FROM settings WHERE key = 'tdee_fit'").get() as { value: string } | undefined
  let stored: { tdee: number; day: string; kg?: number; half?: number } | null = row ? JSON.parse(row.value) : null
  const fit = fitTdee(db, today, b)
  const held = !!stored && (db.prepare("SELECT value FROM settings WHERE key = 'tdee_hold'").get() as { value: string } | undefined)?.value === '1'
  if (!held && (!stored || daysBetween(stored.day, today) >= REFIT_DAYS) && fit.tdee !== null) {
    stored = { tdee: fit.tdee, day: today, kg: p.kg, half: fit.half ?? undefined }
    db.prepare("INSERT INTO settings (key, value) VALUES ('tdee_fit', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(stored))
  }
  const tdee = stored ? Math.round(stored.tdee - Math.max(-MAX_WEIGHT_SHIFT, Math.min(MAX_WEIGHT_SHIFT, KCAL_PER_KG_LOST * ((stored.kg ?? p.kg) - p.kg)))) : seedTdee(p)
  const goal = readGoal(db)
  const sb = stepsBonus(db, nowIso, p.kg)
  const bonus = sb?.bonus ?? 0
  const { shift, why } = dayShift(db, today, p.kg)
  return { target: targetFor(tdee, goal) + bonus + shift, dayShift: shift, shiftWhy: why, stepsBonus: bonus, burn: burnToday(db, nowIso, baseBurn(db, today, tdee, !!stored, b, p.kg, p.age), p.kg, p.age, sb?.baseline ?? null), steps: sb ? { today: sb.steps, baseline: sb.baseline } : null, goalKgWeek: goal, held, tdee, bmr: Math.round(b), source: stored ? 'fitted' : 'estimate', fittedDay: stored?.day ?? null, range: stored?.half !== undefined ? [tdee - stored.half, tdee + stored.half] : null, weighIns: fit.weighIns, loggedDays: fit.loggedDays }
}

const TOLD_MIN_MOVE = 50 // Robin 2026-11-25: message only when the weekly refit moves the base target 50+ kcal

const burnChecked = new WeakMap<DatabaseSync, { at: number; fit: string | undefined }>()

// Weekly burn refit → one message when the base target moved TOLD_MIN_MOVE+, 09:00-21:00 London. Setting `burn_told` = the fit last reported.
export async function burnChangeTick(db: DatabaseSync, nowIso: string, send: (text: string) => Promise<unknown>): Promise<void> {
  const min = londonMinuteOfDay(nowIso)
  if (min < 9 * 60 || min >= 21 * 60) return
  const get = (key: string) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value
  const told = get('burn_told') ? (JSON.parse(get('burn_told')!) as { tdee: number; day: string }) : null
  const before = get('tdee_fit') ? (JSON.parse(get('tdee_fit')!) as { tdee: number; day: string }) : null
  if (told && before && told.day === before.day && daysBetween(before.day, localDay(nowIso)) < REFIT_DAYS) return // nothing new, no refit due
  // A refit that can't run (too few weigh-ins) would otherwise redo the full kcalTarget every 30 s tick.
  const last = burnChecked.get(db)
  if (last && last.fit === get('tdee_fit') && Date.parse(nowIso) - last.at < 3_600_000) return
  if (!kcalTarget(db, nowIso)) return // runs the refit when due
  burnChecked.set(db, { at: Date.parse(nowIso), fit: get('tdee_fit') })
  const fit = get('tdee_fit') ? (JSON.parse(get('tdee_fit')!) as { tdee: number; day: string }) : null
  if (!fit || (told && told.day === fit.day && told.tdee === fit.tdee)) return
  const save = () => db.prepare("INSERT INTO settings (key, value) VALUES ('burn_told', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify({ tdee: fit.tdee, day: fit.day }))
  if (!told) return void save() // first run: baseline only
  const goal = readGoal(db)
  const was = targetFor(told.tdee, goal), now = targetFor(fit.tdee, goal)
  if (Math.abs(now - was) >= TOLD_MIN_MOVE) {
    const n = (k: number) => k.toLocaleString('en-GB')
    const why = fit.tdee < told.tdee ? 'your weight dropped less than the food you logged predicted' : 'your weight dropped more than the food you logged predicted'
    await send(`Weekly burn check: about ${n(fit.tdee)} kcal a day (was ${n(told.tdee)}), because ${why}. Your base target is now ${n(now)} (was ${n(was)}); gym and rest days still move it.`)
  }
  save()
}
