import { atDesk, popUpHadIt, POPUP_WAIT_MS } from './deskFirst.js'
import type { DatabaseSync } from 'node:sqlite'
import { addDays, localDay, londonMinuteOfDay } from './day.js'
import { isTime, londonToUtc } from './reminders.js'
import type { Store } from './store.js'

const LEAD_MIN = 45
const GAP_MIN = 3 * 60
const MIN_NIGHTS = 5
const TIPS = [
  "Bedroom on the cool side, own duvet if you're swapping hot and cold.",
  'Heating timer for your wake time, not before.',
  'Screens down from now; earplugs on the side.',
  'Same wake time tomorrow, even if tonight runs late.',
]
const hm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
// Minutes on an axis that runs noon to noon, so 23:30 and 00:30 sort in order.
const shifted = (min: number) => (min < 12 * 60 ? min + 1440 : min)

// Median London start time of the sleep sessions that began 19:00-03:00 in the 14 nights before `day`'s noon; the `bedtime` setting with fewer than 5 such nights.
// A night with two sessions counts once, by its earliest start.
export function bedtimeEstimate(db: DatabaseSync, day: string): string {
  const saved = (db.prepare("SELECT value FROM settings WHERE key = 'bedtime'").get() as { value: string } | undefined)?.value
  const fallback = isTime(saved) ? saved : '23:00'
  const from = londonToUtc(addDays(day, -14), '12:00'), to = londonToUtc(day, '12:00')
  const starts = (db.prepare('SELECT start FROM sleep_sessions WHERE start >= ? AND start < ? ORDER BY start').all(from, to) as { start: string }[]).map((r) => r.start)
  const nights = new Map<string, number>()
  for (const s of starts) {
    const m = londonMinuteOfDay(s)
    if (m >= 3 * 60 && m < 19 * 60) continue
    const night = localDay(new Date(Date.parse(s) - 12 * 3_600_000).toISOString()) // noon to noon
    if (!nights.has(night)) nights.set(night, shifted(m))
  }
  if (nights.size < MIN_NIGHTS) return fallback
  const v = [...nights.values()].sort((a, b) => a - b), mid = v.length >> 1
  return hm(Math.round(v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2))
}

// The push text, built by code: no model call and no aside.
export function winddownText(store: Store, night: string, now: string): string {
  const meals = store.db.prepare("SELECT at FROM logs WHERE kind = 'meal' AND (is_drink IS NULL OR is_drink = 0) AND at >= ? AND at <= ? ORDER BY at DESC LIMIT 1").all(londonToUtc(night, '00:00'), now) as { at: string }[]
  const last = meals[0]?.at
  const [h, mi] = bedtimeEstimate(store.db, night).split(':').map(Number)
  const left = Math.round((shifted(h * 60 + mi) - shifted(londonMinuteOfDay(now))) / 5) * 5 // the ping can wait for a pop-up, so count from now
  const lines = [left > 0 ? `Wind down: bed in about ${left} min.` : 'Wind down: time for bed.']
  if (!last || Date.parse(now) - Date.parse(last) >= GAP_MIN * 60_000) {
    lines.push(`${last ? `Last ate at ${hm(londonMinuteOfDay(last))}.` : 'Nothing logged since this morning.'} A small planned snack now (yoghurt, oats or a banana) can stop hunger waking you.`)
  }
  lines.push(TIPS[Math.floor(Date.parse(`${night}T00:00:00Z`) / 86_400_000) % TIPS.length])
  return lines.join('\n')
}

// Once a night, 45 min before the estimated bedtime, never after it. A night runs noon to noon, so a bedtime after midnight still belongs to the evening before.
export async function winddownTick(store: Store, now: string, send: (text: string) => Promise<unknown>): Promise<void> {
  if (store.getSetting('winddown_on', '1') === '0') return
  const night = londonMinuteOfDay(now) < 12 * 60 ? addDays(localDay(now), -1) : localDay(now)
  if (store.getSetting('winddown_sent_day', '') === night) return
  const [h, mi] = bedtimeEstimate(store.db, night).split(':').map(Number)
  const lead = shifted(h * 60 + mi) - LEAD_MIN // minutes after the night's midnight; may pass 24:00
  const at = Date.parse(londonToUtc(addDays(night, lead >= 1440 ? 1 : 0), hm(lead)))
  const t = Date.parse(now)
  if (t < at || t >= at + LEAD_MIN * 60_000) return
  const popUp = popUpHadIt(store, 'wind_down', now)
  if (popUp === 'live') return
  if (popUp) return store.setSetting('winddown_sent_day', night)
  // At the desk the pop-up gets 20 min to appear; the night stays open until then.
  if (atDesk(store, now) && store.getSetting('bubble_wind_down', 'on') === 'on' && t - at < POPUP_WAIT_MS) return
  store.setSetting('winddown_sent_day', night)
  try {
    await send(winddownText(store, night, now))
  } catch (e) {
    store.setSetting('winddown_sent_day', '')
    throw e
  }
}
