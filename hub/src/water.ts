import { featureOn } from './features.js'
import { atDesk, popUpHadIt, POPUP_WAIT_MS } from './deskFirst.js'
import { localDay, londonMinuteOfDay } from './day.js'
import { activityOn, readProfile } from './kcal.js'
import { londonToUtc } from './reminders.js'
import type { Store } from './store.js'
import { homePlace, placeKey } from './home.js'

export type WaterExtra = { why: 'gym' | 'heat'; ml: number }
export type Water = { ml: number; goal: number; base: number; extras: WaterExtra[]; heatC: number | null; glass: number; byNow: number; lastId: number | null }

const START = 7 * 60, END = 22 * 60 // London minutes: the day's drinking runs 07:00 to 22:00

export const WATER_BASE_ML = 2000, WATER_CAP_ML = 3000
const weatherUrl = (p: { lat: number; lon: number }) => `https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&daily=temperature_2m_max&timezone=Europe/London&forecast_days=1`

// Today's forecast max, cached once per London day. Called from the server tick, never from a request.
export async function weatherTick(store: Store, nowIso: string, fetchFn: typeof fetch, env: Record<string, string | undefined> = process.env): Promise<void> {
  const place = homePlace(env)
  if (!place) return // no place set: no request, no heat extra
  const day = localDay(nowIso)
  try { const w = JSON.parse(store.getSetting('weather_today', 'null')); if (w?.day === day && w?.place === placeKey(place)) return } catch { /* unreadable: refetch */ }
  let maxC: number | null = null
  try {
    const r = await fetchFn(weatherUrl(place), { signal: AbortSignal.timeout(10_000) })
    const n = r.ok ? ((await r.json()) as { daily?: { temperature_2m_max?: unknown[] } }).daily?.temperature_2m_max?.[0] : null
    if (typeof n === 'number' && Number.isFinite(n)) maxC = n
  } catch { /* no heat extra today */ }
  store.setSetting('weather_today', JSON.stringify({ day, place: placeKey(place), maxC })) // a failure is stored too: at most one fetch a day
}

// Only today's max for the place that is set now: a changed or removed place, or an old entry with no place, gives no heat extra.
const todayMaxC = (store: Store, day: string, env: Record<string, string | undefined>): number | null => {
  const place = homePlace(env)
  if (!place) return null
  try { const w = JSON.parse(store.getSetting('weather_today', 'null')); return w?.day === day && w.place === placeKey(place) && typeof w.maxC === 'number' ? w.maxC : null } catch { return null }
}

export function waterGoal(store: Store, nowIso: string, env: Record<string, string | undefined> = process.env): { goal: number; base: number; extras: WaterExtra[]; heatC: number | null } {
  const day = localDay(nowIso)
  const base = Number(store.getSetting('water_goal_ml', String(WATER_BASE_ML)))
  const limit = Number(store.getSetting('water_limit_ml', ''))
  const capped = (n: number) => (limit >= 500 ? Math.min(n, limit) : n) // the doctor's limit wins in every branch
  if (store.getSetting('water_adapt', 'on') === 'off') return { goal: capped(base), base, extras: [], heatC: null }
  const extras: WaterExtra[] = []
  const gymMin = activityOn(store.db, day, 70, 40).gymMin // kg and age only feed the kcal figures, not gymMin
  const gym = Math.min(600, Math.round((gymMin * 7) / 50) * 50)
  if (gym > 0) extras.push({ why: 'gym', ml: gym })
  const heatC = todayMaxC(store, day, env)
  if (heatC !== null && heatC >= 25) extras.push({ why: 'heat', ml: heatC >= 30 ? 500 : 250 })
  return { goal: capped(Math.min(base + extras.reduce((n, e) => n + e.ml, 0), WATER_CAP_ML)), base, extras, heatC }
}

export function waterToday(store: Store, nowIso: string): Water {
  const day = localDay(nowIso)
  const { goal, base, extras, heatC } = waterGoal(store, nowIso), glass = Number(store.getSetting('water_glass_ml', '300'))
  const logs = store.logsOn(day).filter((l) => l.kind === 'water')
  const frac = Math.min(1, Math.max(0, (londonMinuteOfDay(nowIso) - START) / (END - START)))
  return {
    ml: logs.reduce((n, l) => n + (l.value ?? 0), 0), goal, base, extras, heatC, glass,
    byNow: Math.round((goal * frac) / 50) * 50,
    lastId: logs.length ? logs[logs.length - 1].id : null,
  }
}

const FAST_ML = 800, FAST_WINDOW_MS = 60 * 60_000
export const FAST_WARN = "That's over 0.8 L in an hour. Sip from here; thirst is a good guide."
// Call after a water log is saved: the warning once per hour, or null.
export function fastDrinkWarn(store: Store, nowIso: string): string | null {
  const now = Date.parse(nowIso)
  const last = Number(store.getSetting('water_fast_last', '0'))
  if (now - last < FAST_WINDOW_MS) return null
  // A rolling hour, not today's logs: 23:45 and 00:15 count together.
  const { ml: inHour } = store.db.prepare("SELECT COALESCE(SUM(value), 0) AS ml FROM logs WHERE kind = 'water' AND at > ? AND at <= ?").get(new Date(now - FAST_WINDOW_MS).toISOString(), nowIso) as { ml: number }
  if (inHour <= FAST_ML) return null
  store.setSetting('water_fast_last', String(now))
  return FAST_WARN
}

// Behind the line by less than this is not worth a ping: the nudge and the "only if behind on water" reminders both use it.
export const WATER_BEHIND_MIN_ML = 400
export const behindOnWater = (w: Water): boolean => w.byNow - w.ml >= WATER_BEHIND_MIN_ML

const litres = (ml: number) => String(Number((ml / 1000).toFixed(2)))
export const waterLine = (w: Water) => `Water: ${litres(w.ml)} L of ${litres(w.goal)} L`

const NUDGE_SLOTS = ['13:00', '17:00'] // London
const NUDGE_LATE_MS = 30 * 60_000 // a Hub that was down doesn't send a stale nudge

// Each slot once a day: pings only while he is behind the water line; on track it just passes. Marked after the send, so a failed send retries next tick.
// Water is core (tile, log, setting). Only the DEFAULT of its nudge follows health: on with health on, off with health off. A choice he made always wins.
export const waterNudgeDefault = (): 'on' | 'off' => (featureOn('health') ? 'on' : 'off')
export const waterNudgeOn = (store: Store): boolean => store.getSetting('water_nudge', waterNudgeDefault()) === 'on'

export async function waterNudgeTick(store: Store, nowIso: string, send: (text: string) => Promise<unknown>): Promise<void> {
  if (!waterNudgeOn(store)) return
  const day = localDay(nowIso), now = Date.parse(nowIso)
  const slot = NUDGE_SLOTS.findLast((t) => Date.parse(londonToUtc(day, t)) <= now)
  if (!slot || now - Date.parse(londonToUtc(day, slot)) > NUDGE_LATE_MS) return
  const mark = `${day} ${slot}`
  if (store.getSetting('water_nudge_last', '') === mark) return
  const popUp = popUpHadIt(store, 'water', nowIso)
  if (popUp === 'live') return
  if (popUp) return store.setSetting('water_nudge_last', mark)
  // At the desk the pop-up gets 20 min to appear; the slot stays open until then.
  if (atDesk(store, nowIso) && store.getSetting('bubble_water', waterNudgeDefault()) === 'on' && now - Date.parse(londonToUtc(day, slot)) < POPUP_WAIT_MS) return
  const w = waterToday(store, nowIso)
  if (behindOnWater(w)) await send(`⏰ Drink water\n${waterLine(w)}, ${w.byNow - w.ml} ml behind`) // first line fixed: the push retry dedupes on it
  store.setSetting('water_nudge_last', mark)
}

// One drink into the log, the same write the app's +glass and a bubble's Yes both use. Returns the new log id and the fast-drinking warning, if due.
export function logWater(store: Store, ml: number, at: string): { id: number; warn: string | null } {
  const e = store.addLog({ kind: 'water', side: 'life', name: 'Water', value: ml, unit: 'ml', raw: `water ${ml} ml`, at, kcal: null, proteinG: null, carbsG: null, fatG: null, alcoholUnits: null, photoPath: null })
  return { id: e.id, warn: fastDrinkWarn(store, at) }
}
