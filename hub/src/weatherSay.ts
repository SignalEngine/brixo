import { localDay } from './day.js'
import type { Store } from './store.js'
import { homePlace, NO_PLACE_WEATHER, placeKey } from './home.js'
import { normalise } from './instant.js'

// The home place (home.ts): the same one water.ts uses for the heat extra.
const url = (p: { lat: number; lon: number }) => `https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&current=temperature_2m,weather_code&forecast_days=7&timezone=Europe/London`
const KEY = 'weather_forecast'
const HOUR = 3_600_000
const STALE = 3 * HOUR // an older cache is not said as fact: the turn goes to the slow path
const RETRY = 10 * 60_000 // after a failed fetch
const NOW_FRESH = 90 * 60_000 // 'Right now' is said only from a cache this young

type Daily = { time: string[]; weather_code: number[]; temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_probability_max: (number | null)[] }
type Cache = { place?: string; at: string | null; tried?: string; data: { current?: { temperature_2m?: number; weather_code?: number }; daily: Daily } | null }

// Only a cache made for this place counts: another place, a removed place or an old cache with no place is no cache.
const read = (store: Store, place: { lat: number; lon: number }): Cache | null => { try { const c = JSON.parse(store.getSetting(KEY, 'null')); return c?.place === placeKey(place) ? c : null } catch { return null } }

/** Keeps the local 7-day forecast at most an hour old, so a spoken weather question never waits on the network. */
export async function forecastTick(store: Store, nowIso: string, fetchFn: typeof fetch, env: Record<string, string | undefined> = process.env): Promise<void> {
  const place = homePlace(env)
  if (!place) return // no place set: no request
  const c = read(store, place), now = Date.parse(nowIso)
  if (c?.at && now - Date.parse(c.at) < HOUR) return
  if (c?.tried && now - Date.parse(c.tried) < RETRY) return
  try {
    const r = await fetchFn(url(place), { signal: AbortSignal.timeout(10_000) })
    const data = r.ok ? await r.json() : null
    const dl = data?.daily
    const num = (v: unknown) => v === null || (typeof v === 'number' && Number.isFinite(v))
    if (!Array.isArray(dl?.time) || !dl.time.every((t: unknown) => typeof t === 'string') || !['weather_code', 'temperature_2m_max', 'temperature_2m_min', 'precipitation_probability_max'].every((k) => Array.isArray(dl[k]) && dl[k].length === dl.time.length && dl[k].every(num))) throw new Error('bad forecast')
    const keep = { current: data.current, daily: Object.fromEntries(['time', 'weather_code', 'temperature_2m_max', 'temperature_2m_min', 'precipitation_probability_max'].map((k) => [k, dl[k]])) }
    store.setSetting(KEY, JSON.stringify({ place: placeKey(place), at: nowIso, data: keep })) // only the checked fields
  } catch {
    store.setSetting(KEY, JSON.stringify({ place: placeKey(place), at: c?.at ?? null, data: c?.data ?? null, tried: nowIso })) // keep the last good one
  }
}

const SKY: [number[], string][] = [[[0], 'clear'], [[1], 'mostly clear'], [[2], 'partly cloudy'], [[3], 'cloudy'], [[45, 48], 'fog'], [[51, 53, 55, 56, 57], 'drizzle'], [[61, 80], 'light rain'], [[63, 81], 'rain'], [[65, 82], 'heavy rain'], [[66, 67], 'freezing rain'], [[71, 73, 75, 77, 85, 86], 'snow'], [[95, 96, 99], 'thunder']]
const sky = (code: number) => SKY.find(([c]) => c.includes(code))?.[1] ?? 'mixed'
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const dow = (ymd: string) => new Date(`${ymd}T12:00:00Z`).getUTCDay()
const isTime = (w: string) => /^(today|todays|tomorrow|tomorrows|weekend|week)$/.test(w) || DAYS.includes(w)
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
// A local weather question uses only these words. Any other word (a place, "next", a number, "add") sends the turn down the slow path.
const TRIGGER = new Set(['weather', 'forecast', 'rain', 'raining', 'rainy', 'snow', 'snowing', 'umbrella', 'coat', 'jacket'])
const ALLOWED = new Set([...TRIGGER, 'should', 'what', 'whats', 'how', 'hows', 'is', 'its', 'it', 'will', 'going', 'gonna', 'to', 'be', 'the', 'a', 'an', 'like', 'do', 'does', 'i', 'me', 'we', 'need', 'for', 'in', 'on', 'at', 'of', 'any', 'look', 'looking', 'tell', 'give', 'check', 'get', 'about', 'so', 'ok', 'okay', 'hey', 'out', 'outside', 'here', 'today', 'todays', 'tomorrow', 'tomorrows', 'this', 'weekend', 'week', 'ahead', 'and', 'or', ...DAYS]) // no part-of-day words: the answer is whole-day only
const FILLER = new Set(['hey', 'ok', 'okay', 'so'])
const YES_NO = new Set(['will', 'is', 'gonna', 'going', 'does', 'do', 'should'])
const ASK = new Set([...YES_NO, 'what', 'whats', 'how', 'hows', 'tell', 'give', 'check', 'get'])
const VERB = new Set(['is', 'its', 'be', 'like', 'need', 'look', 'looking', 'will', 'going', 'gonna', 'do', 'does', 'should', 'i', 'we']) // a non-question with these is a statement ("the weather is nice")

/** A spoken answer from the cached local forecast, or null when this is not a local weather question or the cache is not fresh. `norm` is normalise()d words. */
export function weatherLine(norm: string, store: Store, nowIso: string, env: Record<string, string | undefined> = process.env): string | null {
  const place = homePlace(env)
  const line = answer(norm, store, nowIso, place)
  if (!line || place === null || !place.name) return line // no place: say so; no place name: say the line bare
  return `${place.name} ${line[0].toLowerCase()}${line.slice(1)}` // named, so a follow-up about another place is not mistaken for it
}

const plain = (s: string) => s.toLowerCase().replace(/['’]/g, '').replace(/\s+/g, ' ').trim()
const homeKey = (name: string | null | undefined) => (name ? plain(normalise(name)) : '') // the home name goes through the same normaliser as the utterance
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Takes "in/for/at <home name>" out of a normalised line, or returns it unchanged. A bare word is never a place ("rain" as a home name must not eat the weather verb). */
const withoutHome = (norm: string, home: string): string => (home ? ` ${plain(norm)} `.replace(new RegExp(`\\s(?:in|for|at)(?: the)? ${escapeRe(home)}(?=\\s)`), ' ').trim() : plain(norm))
// A word after in/for/at that is not a place: a time phrase (noon, midnight, night, the weekend, weekdays, today, tonight, tomorrow, a number, am/pm, o'clock), an article or "here".
const NOT_PLACE = new Set(['all', 'case', 'it', 'bit', 'while', 'lunch', 'lunchtime', 'run', 'work', 'walk', 'the', 'this', 'that', 'these', 'those', 'today', 'todays', 'tomorrow', 'tomorrows', 'tonight', 'night', 'noon', 'midnight', 'now', 'next', 'week', 'weekend', 'weekends', 'weekday', 'weekdays', 'morning', 'afternoon', 'evening', 'am', 'pm', 'oclock', "o'clock", 'moment', 'here', 'home', 'my', 'our', 'a', 'an', 'some', 'any', 'few', 'couple', 'coming', 'rest', 'of', 'hour', 'hours', 'day', 'days', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', ...DAYS])
/** True when every word is a time word (a day, a part of the day, a count, am/pm, an article or a joiner): "noon", "the weekend", "tomorrow morning". "Night Safari" is not: one non-time word makes it a place. */
export function isTimePhrase(words: string[]): boolean {
  return words.length > 0 && words.every((w) => NOT_PLACE.has(w) || /^\d/.test(w) || w === 'on' || w === 'and' || w === 'or')
}
const CLAUSE = new Set(['will', 'would', 'is', 'isnt', 'are', 'does', 'do', 'should', 'can', 'could', 'what', 'whats', 'how', 'hows', 'whether'])
/** True when the words name a place that is not the home place ("weather in paris"): such a request must not get the home forecast.
 *  A place phrase is in/for/at plus the words up to the next in/for/at; it is a place unless all of them are time words. The home name is taken out first. */
export function namesOtherPlace(words: string, env: Record<string, string | undefined> = process.env): boolean {
  const home = homeKey(homePlace(env)?.name)
  const all = withoutHome(normalise(words), home).split(/\s+/).filter(Boolean)
  const isPrep = (w: string) => w === 'in' || w === 'for' || w === 'at'
  // A new clause ends the phrase: "in the morning, will it rain" (the comma is gone after normalising).
  const ends = (w: string) => isPrep(w) || CLAUSE.has(w) || TRIGGER.has(w) || w === 'rains'
  for (let i = 0; i < all.length; i++) {
    if (!isPrep(all[i])) continue
    let j = i + 1
    while (j < all.length && !ends(all[j])) j++
    if (j > i + 1 && !isTimePhrase(all.slice(i + 1, j))) return true
  }
  return false
}

function answer(norm: string, store: Store, nowIso: string, place: ReturnType<typeof homePlace>): string | null {
  // Only "in/for/at <the configured home name>" is accepted as a place, matched after the same normalising as the utterance; any other place goes to the normal route.
  const text = withoutHome(norm, homeKey(place?.name))
  const all = text.split(/\s+/).filter(Boolean)
  const words = all.slice(Math.max(0, all.findIndex((w) => !FILLER.has(w))))
  if (words.some((w, i) => i > 0 && (w === 'tell' || w === 'give' || w === 'check' || w === 'get'))) return null // a second ask in the line ("tomorrow get me a coat")
  if (!words.some((w) => TRIGGER.has(w)) || !words.every((w) => ALLOWED.has(w))) return null
  // Shape, not just words: "I need a coat" is a shopping add, "I like the weather" is chat.
  const first = words[0]
  if (words.includes('like') && !['what', 'whats', 'how', 'hows'].includes(first)) return null
  if (words.some((w) => w === 'weather' || w === 'forecast')) {
    if (!ASK.has(first) && words.some((w) => VERB.has(w))) return null // a noun phrase ("weather tomorrow") is fine
  } else {
    const rainy = words.some((w) => /^(rain|raining|rainy|snow|snowing)$/.test(w)) && words.includes('it')
    const kit = words.includes('need') && words.some((w) => /^(umbrella|coat|jacket)$/.test(w))
    if (!YES_NO.has(first) || !(rainy || kit) || words.includes('like')) return null
  }
  // "and"/"or" only join day words ("saturday or sunday"); any other joined ask ("and get me a coat") goes to the slow path
  if (words.some((w, i) => (w === 'and' || w === 'or') && !(isTime(words.slice(0, i).reverse().find((x) => !['the', 'this', 'on', 'for'].includes(x)) ?? '') && isTime(words.slice(i + 1).find((x) => !['the', 'this', 'on', 'for'].includes(x)) ?? '')))) return null
  const c = place ? read(store, place) : null
  const age = c?.at ? Date.parse(nowIso) - Date.parse(c.at) : NaN
  if (!place) return NO_PLACE_WEATHER // after the checks that the whole line is one weather request
  if (!c?.data || !(age >= 0 && age <= STALE)) return null // NaN (bad date) counts as stale
  const d = c.data.daily
  const i0 = d.time.indexOf(localDay(nowIso))
  if (i0 < 0) return null
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
  const day = (i: number, name: string) => {
    const p = d.precipitation_probability_max[i]
    if (!ok(d.temperature_2m_min[i]) || !ok(d.temperature_2m_max[i]) || !ok(d.weather_code[i])) return null
    return `${name}: ${sky(d.weather_code[i])}, ${Math.round(d.temperature_2m_min[i])} to ${Math.round(d.temperature_2m_max[i])} degrees${typeof p === 'number' ? `, ${p}% chance of rain` : ''}.`
  }
  const name = (i: number) => (i === i0 ? 'Today' : i === i0 + 1 ? 'Tomorrow' : cap(DAYS[dow(d.time[i])]))
  const when = words.find(isTime) // two days or a range: the first one said decides
  if (when === 'weekend') {
    const k = d.time.findIndex((t, i) => i >= i0 && (dow(t) === 6 || dow(t) === 0)) // on a Sunday: just today
    if (k < 0) return null
    if (dow(d.time[k]) === 6 && k + 1 >= d.time.length) return null // Sunday not held: never say half a weekend
    const list = dow(d.time[k]) === 6 ? [k, k + 1] : [k]
    const lines = list.map((i) => day(i, name(i)))
    return lines.every(Boolean) ? lines.join(' ') : null
  }
  if (when === 'week') {
    if (d.time.length - i0 < 7) return null // never call part of a week "this week"
    const idx = d.time.map((_, i) => i).filter((i) => i >= i0)
    const highs = idx.map((i) => d.temperature_2m_max[i]).filter(ok).map(Math.round)
    if (!highs.length) return null
    const head = `This week: highs ${Math.min(...highs)} to ${Math.max(...highs)} degrees.`
    const rain = idx.map((i) => d.precipitation_probability_max[i])
    if (!rain.every(ok)) return head // an unknown day could be the wettest: say nothing about rain
    const wet = idx.reduce((b, i) => (d.precipitation_probability_max[i]! > d.precipitation_probability_max[b]! ? i : b), idx[0])
    const pw = d.precipitation_probability_max[wet]!
    return `${head} ${pw < 20 ? 'Dry all week.' : `Wettest is ${i0 === wet ? 'today' : name(wet)}, ${pw}% chance of rain.`}`
  }
  if (when === 'tomorrow' || when === 'tomorrows') return i0 + 1 < d.time.length ? day(i0 + 1, 'Tomorrow') : null
  const wd = DAYS.indexOf(when ?? '')
  if (wd >= 0) {
    const i = d.time.findIndex((t, k) => k >= i0 && dow(t) === wd)
    return i < 0 ? null : day(i, name(i))
  }
  const cur = c.data.current
  const young = age <= NOW_FRESH
  const today = day(i0, 'Today')
  if (!today) return null
  const now = young && ok(cur?.temperature_2m) && ok(cur?.weather_code) ? `Right now ${Math.round(cur.temperature_2m)} degrees and ${sky(cur.weather_code)}. ` : ''
  return now + today
}
