import type { DatabaseSync } from 'node:sqlite'
import { randomBytes } from 'node:crypto'
import { londonTime, type CalEvent } from './calendar.js'
import { runningBlock } from './blocks.js'
import { dailiesToday, listDailies, toggleTick } from './dailies.js'
import { unitsToday } from './alcohol.js'
import { addDays, blocksOn, laneMinutes, laneTargets, localDay } from './day.js'
import { proteinTarget, proteinToday } from './evening.js'
import { shoppingAddFor, shoppingList } from './foods.js'
import { gymToday } from './gym.js'
import { HooverTrial, type Hoover } from './hoover.js'
import { DEFAULT_SEX, kcalTarget, profileSex, stepsOn } from './kcal.js'
import { appOn, featureOn } from './features.js'
import { dayShape, healthStatus, napMinutes, nightDetail, nightSummary } from './night.js'
import { homePlace, NO_PLACE_WEATHER, placeKey } from './home.js'
import { namesOtherPlace } from './weatherSay.js'
import { sleepRegularity } from './body.js'
import { stressSummary } from './stress.js'
import { CAL_FAIL_LINE, CAL_HEADING, matchCard, sameTitle, tickTitle, type CalDay, type CardApp, type QuickApp } from './quickCards.js'
import { getReminder, londonToUtc, whenLabel } from './reminders.js'
import { readSpa } from './spa.js'
import type { Store } from './store.js'
import { NO_TARGET, burnLine, burntWords, foodHero, napLine, proteinLine, sleepLength, sleepSpoken, stepsWords, type HealthRow } from '../web/src/healthWords.js'
import { kcalToday, todayTasks } from './todayParts.js'
import { waterToday } from './water.js'
import { NAME } from './wakeName.js'

// Cards the desk robot shows while it answers. Server code builds every card from real rows and fixed sources:
// no card text ever comes from the model, and nothing fetched here (weather, a Wikipedia title) is ever given to a model.
// The one exception is the 'reply' card (quiet mode): it is the reply itself, shown in place of his voice.
export type CardKind = 'calendar' | 'meal' | 'tasks' | 'timer' | 'reminder' | 'weather' | 'picture' | 'camera' | 'reply' | 'app' | 'recipe'
// rows: up to 3 table rows of [time, temperature, rain] under the lines (weather). image: a Hub path. seconds: a timer's length (0 = stopped). holdMs: how long the face keeps the card (reply, habits).
// keep: sent on a ding turn, so the face does not close it when the ding ends.
// app + data (kind 'app'): a Hub app card and the data the app's own component draws; lines[0] is the spoken line.
export type Card = { kind: CardKind; state: 'loading' | 'ok' | 'empty' | 'error'; heading: string; lines: string[]; rows?: string[][]; image?: string; seconds?: number; holdMs?: number; sticky?: boolean; keep?: true; app?: CardApp; data?: unknown }

// The desk menu's app tiles that the phone sends to Hub (russian has its own message; 'games' is the phone's own sub-grid).
export const MENU_APPS = ['health', 'sleep', 'water', 'tasks', 'shopping', 'cook', 'weather', 'reminders', 'mail', 'work', 'heaters', 'hoover', 'reading', 'music', 'history', 'spa'] as const
export type MenuApp = typeof MENU_APPS[number]
export const isMenuApp = (v: unknown): v is MenuApp => (MENU_APPS as readonly unknown[]).includes(v)
export const MENU_CARD_MS = 300_000 // a menu card stays this long, and Jarvis knows it is on screen for the same time (the page has the same number)

const MAX_LINES = 5, LINE_CHARS = 28, HEADING_CHARS = 22
// Cut at a word boundary with an ellipsis: the face shows one row per line and cannot wrap.
export function clip(s: string, max: number): string {
  const t = s.replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  const cut = t.slice(0, max - 1)
  const at = t[max - 1] === ' ' ? cut.length : cut.lastIndexOf(' ') // the cut may already sit at the end of a word
  return (at > max / 2 ? cut.slice(0, at) : cut).trimEnd() + '…'
}
const card = (kind: CardKind, state: Card['state'], heading: string, lines: string[], more: Partial<Card> = {}): Card =>
  ({ kind, state, heading: clip(heading, HEADING_CHARS), lines: lines.slice(0, MAX_LINES).map((l) => clip(l, LINE_CHARS)), ...more })

// Which card fits this turn. What an action saved (its entry keys) wins; otherwise his own words. Never the model's words.
// Order: an explicit "picture of X" is a picture; then his own data (weather, calendar, tasks); then "show me X", which is a
// picture search only when X is not his ("show me my calendar" must never search Wikipedia for "my calendar").
const PICTURE_OF = /\b(?:picture|photo|image)s? of (.+)/i
const SHOW_ME = /\bshow me (.+)|\bwhat does (.+?) look like\b/i
const thing = (s: string | undefined) => s?.replace(/[.?!,]+$/, '').replace(/[,\s]+please$/i, '').replace(/^(?:a|an|the|some)\s+/i, '').trim()
// The card kind for an action's keys: every key one kind, else null (mixed, a memory). log_N is any log (water, habit, metric too): cardFor gives no card for those, so they caption.
export function keyCard(keys: string[]): 'meal' | 'reminder' | 'tasks' | null {
  const kinds = new Set(keys.map((k) => (/^log_\d+$/.test(k) ? 'meal' : /^reminder:\d+$/.test(k) ? 'reminder' : /^task_\d+$/.test(k) ? 'tasks' : null)))
  return kinds.size === 1 ? [...kinds][0] : null
}
// Whole words only: "rainbow" and "rainfall" are not weather.
const WEATHER_WORDS = new Set(['weather', 'forecast', 'forecasts', 'rain', 'rains', 'raining', 'rainy', 'rained', 'umbrella']) // the old list (weather|rain*|umbrella|forecast) on whole words; "hot dog" stays a picture
const hasWeatherWord = (words: string): boolean => words.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).some((w) => WEATHER_WORDS.has(w))
export function cardKindFor(q: { words: string; keys: string[] }): { kind: CardKind; query?: string } | null {
  if (q.keys.some((k) => /^log_\d+$/.test(k))) return { kind: 'meal' }
  if (q.keys.some((k) => /^reminder:\d+$/.test(k))) return { kind: 'reminder' }
  if (q.keys.some((k) => /^task_\d+$/.test(k))) return { kind: 'tasks' }
  const of = thing(PICTURE_OF.exec(q.words)?.[1])
  if (of) return { kind: 'picture', query: of }
  if (hasWeatherWord(q.words)) return namesOtherPlace(q.words) ? null : { kind: 'weather' } // a weather word AND another place: no card at all, and not the "show me" picture search below (the spoken path answers it); no weather word: on to the next route
  if (/\b(calendar|diary|schedule|meetings?|appointments?|my day)\b/i.test(q.words)) return { kind: 'calendar' }
  if (/\b(tasks?|to-dos?|todos?)\b/i.test(q.words)) return { kind: 'tasks' }
  const m = SHOW_ME.exec(q.words)
  const query = thing(m?.[1] ?? m?.[2])
  if (query && !/^my\b/i.test(query)) return { kind: 'picture', query }
  return null
}

// ---- timers: worked out by code, never the model ----
const NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 }
const TENS = /\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[\s-]+(one|two|three|four|five|six|seven|eight|nine)\b/gi // "twenty five minutes" set 5 minutes (27 Dec)
const UNIT: Record<string, number> = { s: 1, m: 60, h: 3600 }
const LENGTH = new RegExp(`\\b(\\d+(?:\\.\\d+)?|${Object.keys(NUM).sort((a, b) => b.length - a.length).join('|')})[\\s-]*(seconds?|secs?|minutes?|mins?|hours?|hrs?)\\b`, 'gi')
export const TIMER_MIN_S = 5, TIMER_MAX_S = 14_400
// "set a 10 minute timer" -> 600. null: no timer asked for, or a length outside 5 s to 4 h.
// Asking shapes: a timer word with a set verb or in a short ask ("two-minute timer", "set time up for two minutes"), "set two minutes",
// or a bare length right after she asked about a timer (asked). A long line that only mentions a timer is talk, not an ask
// ("your two minute timer is already down" is her own line heard back).
// Flux drops the r or hears "time of" (11-19..22: "this two minute time", "Time of about six minutes", "It's in the time of one minute").
const TIMER_WORD = /\b(timer|time up|countdown|count down|time (of|for))\b|\b(seconds?|minutes?|mins?|hours?)[\s-]+time\b/i, SET_VERB = /\b(set|start|put|make|give|need|want|change|switch|reset|restart|update)\b/i // 11-19: "Change that timer to an eight minute timer" went to the model
export function parseTimer(words: string, asked = false): number | null {
  if (/\b(left|remaining)\b/i.test(words)) return null // "how long is left on my 10 minute timer" asks, it does not set
  words = words.replace(/\bimminent\b/gi, 'a minute') // 11-20: "a minute timer" heard as "Imminent timer"
  const n = words.trim().split(/\s+/).length
  // Halves (11-29: "is six and a half minute time" set nothing): "six and a half minutes", "a minute and a half", "half an hour", "six point five".
  const num = (w: string) => NUM[w.toLowerCase()] ?? Number(w)
  words = words.replace(TENS, (_, t, u) => String(num(t) + num(u))).replace(/\bhalf an? (hour|minute)\b/gi, '0.5 $1')
    .replace(/\b(\w+) point five\b/gi, (x, w) => Number.isFinite(num(w)) ? `${num(w)}.5` : x)
    .replace(/\b(\w+)[\s-]+and[\s-]+a[\s-]+half[\s-]+(seconds?|minutes?|mins?|hours?|hrs?)\b/gi, (x, w, u) => Number.isFinite(num(w)) ? `${num(w) + 0.5} ${u}` : x)
    .replace(/\b(an?|one|\d+(?:\.\d+)?|\w+) (seconds?|minutes?|hours?) and a half\b/gi, (x, w, u) => Number.isFinite(num(w)) ? `${num(w) + 0.5} ${u}` : x)
  const ask = TIMER_WORD.test(words) ? SET_VERB.test(words) || n <= 7 || (asked && n <= 14) : (/^\s*(set|start)\b/i.test(words) && n <= 6) || (asked && n <= 4)
  if (!ask) return null
  // A sentence said twice in a row is a repeat, not more time: "Two minute timer. Two minute timer." set 4 min (11-22).
  // shortcut: only exact repeats count; a reworded repeat ("set a 2 minute timer. 2 minute timer.") still adds, upgrade if the log shows it
  words = words.split(/(?<=[.!?])\s+/).filter((x, i, a) => i === 0 || x.trim().toLowerCase() !== a[i - 1].trim().toLowerCase()).join(' ')
  let total = 0, found = false
  for (const m of words.matchAll(LENGTH)) {
    const k = NUM[m[1].toLowerCase()] ?? Number(m[1])
    total += k * UNIT[m[2][0].toLowerCase()]; found = true
  }
  total = Math.round(total)
  return found && total >= TIMER_MIN_S && total <= TIMER_MAX_S ? total : null
}
// The alarm is ringing: a short stop word stops it. Only in a ring session, so a bare "stop" never cancels a running countdown.
export const ALARM_STOP = new RegExp(String.raw`^\W*((ok(ay)?|no|nope|oh|yeah|yes|right|alright|${NAME}|hey\W+${NAME})\b\W*)*(stop|shut up|enough|quiet|silence|thanks?|thank you|cancel|off|ok(ay)?|got it|alright)\b[\w\s,.!']{0,20}$`, 'i')
// Flux mishears "cancel" as "counsel" or "council" (live 2026-11-16).
// Said just after "Timer set for …": takes that timer back ("No. No. Cancel that.", "scrap it", "never mind").
export const TIMER_UNDO = /^\W*((no|nope|oh|wait|ok(ay)?|right|alright)\b\W*)*(cancel|undo|scrap|delete|forget|never ?mind)\b(\W*(that|it|this|the timer))?(\s*,\s*\w+)?\W*$/i // ", Dana": a misheard tail word
export const TIMER_STOP = /\bdot\s+(the\s+|my\s+)?timers?\W*$|\b(cancel(led)?|counsel|council|stop|clear|end|kill|turn off|switch off)\b.*\btimers?\b/i // 'dot the timer' = 'stop' misheard (11-22): only when the line ends there
export function timerWords(seconds: number): string {
  const part = (n: number, unit: string) => (n ? [`${n} ${unit}${n === 1 ? '' : 's'}`] : [])
  return [...part(Math.floor(seconds / 3600), 'hour'), ...part(Math.floor((seconds % 3600) / 60), 'minute'), ...part(seconds % 60, 'second')].join(' ')
}

// ---- pictures: fetched by Hub, kept in memory, served by Hub ----
export type PictureStore = { put(buf: Buffer, type: string): string; get(id: string): { buf: Buffer; type: string } | undefined }
export function createPictureStore(keep = 10): PictureStore {
  const m = new Map<string, { buf: Buffer; type: string }>()
  return {
    put(buf, type) { const id = randomBytes(8).toString('hex'); m.set(id, { buf, type }); while (m.size > keep) m.delete(m.keys().next().value!); return id },
    get: (id) => m.get(id),
  }
}

// "What's this?" with the camera not allowed on the phone: where to allow it. The face adds a Retry button to this card.
export const CAMERA_OFF: Card = { kind: 'camera', state: 'error', heading: 'Camera is off', lines: ['Settings > Apps > Brixo', 'Permissions > Camera > Allow'] }
// Quiet mode: the reply as a card. The text is what he would have heard (voice tags already removed), cut to REPLY_CHARS at a word.
// The face draws it as one wrapping block with no heading and keeps it holdMs: 4 s and 400 ms a word, 8 s to 30 s.
export const REPLY_CHARS = 240
export const CAPTION_MS = 3000 // a ding's result with no card of its own is shown as this short reply card (the page has the same number)
export function replyCard(text: string): Card {
  const t = clip(text, REPLY_CHARS)
  return { kind: 'reply', state: 'ok', heading: '', lines: [t], holdMs: Math.min(30_000, Math.max(8000, 4000 + t.split(' ').length * 400)) }
}

export type CardDeps = {
  events?: (fromIso: string, toIso: string) => Promise<CalEvent[] | null>
  fetch: typeof fetch; now: string; pictures: PictureStore
  cache?: Map<string, { at: number; card: Card }> // the server's one map: weather is kept 10 minutes
  signal?: AbortSignal // one budget for the whole card: every fetch of the build ends with it
}

// One card build gets this long in all (a picture's search and image fetch share it). The talk session gives up at the same time,
// the phone waits 13 s for the card (DeskSession.CARD_WAIT_MS) and the face's dots turn into "Took too long" at 13 s (CARD_LOAD_MS).
export const CARD_BUDGET_MS = 12_000
/** A desk menu tile's own wait: under conversation's MENU_PICK_MS (10 s), so a slow fetch still lands its error card before the pick is dropped as "Couldn't open". */
export const MENU_BUDGET_MS = 8_000
const budget = (deps: CardDeps) => deps.signal ?? AbortSignal.timeout(CARD_BUDGET_MS)
const weatherUrl = (p: { lat: number; lon: number }) => `https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&current=temperature_2m,weather_code&hourly=temperature_2m,precipitation_probability&forecast_hours=6&timezone=Europe/London`
const WEATHER_KEEP_MS = 10 * 60_000
// WMO weather codes, in plain words.
const SKY: [number[], string][] = [[[0], 'clear'], [[1], 'mostly clear'], [[2], 'partly cloudy'], [[3], 'cloudy'], [[45, 48], 'fog'], [[51, 53, 55, 56, 57], 'drizzle'], [[61, 80], 'light rain'], [[63, 81], 'rain'], [[65, 82], 'heavy rain'], [[66, 67], 'freezing rain'], [[71, 73, 75, 77, 85, 86], 'snow'], [[95, 96, 99], 'thunder']]
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export const noTargetLine = (db: DatabaseSync, fallback: string | null = DEFAULT_SEX): string => featureOn('health') && profileSex(db, process.env, fallback) === null ? 'Add your sex in setup to get a calorie target.' : 'No calorie target yet.'

async function weatherCard(deps: CardDeps): Promise<Card> {
  const nowMs = Date.parse(deps.now)
  const fail = card('weather', 'error', 'Weather', ['Weather not available'])
  const place = homePlace()
  if (!place) return card('weather', 'error', 'Weather', [NO_PLACE_WEATHER])
  const cacheKey = `weather ${placeKey(place)}` // a changed place is a new key: the old place's card is never shown for it
  const kept = deps.cache?.get(cacheKey)
  if (kept && nowMs - kept.at < WEATHER_KEEP_MS) return kept.card
  try {
    const r = await deps.fetch(weatherUrl(place), { signal: budget(deps) })
    if (!r.ok) return fail
    const j = (await r.json()) as { current?: { temperature_2m?: unknown; weather_code?: unknown }; hourly?: { time?: unknown[]; temperature_2m?: unknown[]; precipitation_probability?: unknown[] } }
    const t = j.current?.temperature_2m, h = j.hourly
    if (!num(t) || !Array.isArray(h?.time) || !Array.isArray(h.temperature_2m) || !Array.isArray(h.precipitation_probability)) return fail
    const sky = SKY.find(([codes]) => codes.includes(Number(j.current?.weather_code)))?.[1]
    const rain = h.precipitation_probability.filter(num)
    const rows = [1, 3, 5].flatMap((i) => { const at = h.time![i], c = h.temperature_2m![i], p = h.precipitation_probability![i]; return typeof at === 'string' && num(c) && num(p) ? [[at.slice(11, 16), `${Math.round(c)}°C`, `${Math.round(p)}%`]] : [] })
    const out = card('weather', 'ok', 'Weather', [`Now ${Math.round(t)}°C${sky ? `, ${sky}` : ''}`, ...(rain.length ? [`Rain chance next 6 h: ${Math.round(Math.max(...rain))}%`] : [])], { rows })
    deps.cache?.set(cacheKey, { at: nowMs, card: out })
    return out
  } catch { return fail }
}

// Decision (plan, 13 Nov): Wikipedia's title search, no key. Only an https thumbnail on one of PICTURE_HOSTS is ever fetched.
const PICTURE_HOSTS = ['thumb.wikimedia.org', 'upload.wikimedia.org'], PICTURE_PX = 500, PICTURE_MAX_BYTES = 2 * 1024 * 1024 // 500 is a size Wikimedia serves (640 is refused with a 400, measured 13 Nov)
const AGENT = { 'user-agent': 'HubDesk/1.0' } // Wikimedia asks automated clients to name themselves; nothing about him goes in it
export const imageType = (b: Buffer): string | null => (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'image/png' : null)

async function pictureCard(query: string, deps: CardDeps): Promise<Card> {
  const fail = card('picture', 'error', query, ["Picture didn't load"])
  const none = card('picture', 'empty', query, ['No picture found'])
  try {
    const r = await deps.fetch(`https://en.wikipedia.org/w/rest.php/v1/search/title?q=${encodeURIComponent(query)}&limit=1`, { headers: AGENT, signal: budget(deps) })
    if (!r.ok) return fail
    const page = ((await r.json()) as { pages?: { title?: unknown; description?: unknown; thumbnail?: { url?: unknown } | null }[] }).pages?.[0]
    const raw = page?.thumbnail?.url
    if (typeof raw !== 'string') return none
    let u: URL
    try { u = new URL(raw.startsWith('//') ? `https:${raw}` : raw) } catch { return none }
    if (u.protocol !== 'https:' || !PICTURE_HOSTS.includes(u.hostname)) return none // any other address is never fetched
    u.search = ''
    u.pathname = u.pathname.replace(/\/\d+px-([^/]+)$/, `/${PICTURE_PX}px-$1`)
    const img = await deps.fetch(u.toString(), { headers: AGENT, redirect: 'error', signal: budget(deps) })
    if (!img.ok || Number(img.headers.get('content-length') ?? 0) > PICTURE_MAX_BYTES) return fail
    const buf = Buffer.from(await img.arrayBuffer())
    const type = imageType(buf)
    if (buf.length > PICTURE_MAX_BYTES || !type) return fail
    const title = typeof page?.title === 'string' ? page.title : query
    return card('picture', 'ok', title, typeof page?.description === 'string' ? [page.description] : [], { image: `/api/desk/picture/${deps.pictures.put(buf, type)}` })
  } catch { return fail }
}

type CalDeps = Pick<CardDeps, 'events' | 'now'>
// Today: from now to the next London midnight. Tomorrow: the whole next London day. n = events that are not cancelled (the card shows at most 5).
async function calendarFor(deps: CalDeps, day: CalDay): Promise<{ card: Card; n: number }> {
  const heading = CAL_HEADING[day]
  const fail = { card: card('calendar', 'error', heading, ['Calendar not connected']), n: 0 }
  if (!deps.events) return fail
  const today = localDay(deps.now)
  const from = day === 'today' ? deps.now : londonToUtc(addDays(today, 1), '00:00')
  const to = londonToUtc(addDays(today, day === 'today' ? 1 : 2), '00:00')
  let list: CalEvent[] | null
  try { list = await deps.events(from, to) } catch { return fail }
  if (!list) return fail
  const lines = list.filter((e) => !e.cancelled).map((e) => `${e.allDay ? 'All day' : londonTime(e.start)} ${e.title}`)
  return { card: lines.length ? card('calendar', 'ok', heading, lines) : card('calendar', 'empty', heading, [day === 'today' ? 'Nothing else today' : 'Nothing tomorrow']), n: lines.length }
}
const calendarCard = async (deps: CalDeps, day: CalDay = 'today'): Promise<Card> => (await calendarFor(deps, day)).card

/** The spoken line of the fast calendar lane: a count only. Event titles are fetched text and are never spoken (they would reach the model through the history). */
export function calendarLine(day: CalDay, state: Card['state'], n: number): string {
  if (state === 'error') return CAL_FAIL_LINE
  if (day === 'today') return n === 0 ? 'Nothing else today.' : n === 1 ? '1 thing left today.' : `${n} things left today.`
  return n === 0 ? 'Nothing tomorrow.' : n === 1 ? '1 thing tomorrow.' : `${n} things tomorrow.`
}

/** The fast calendar lane's card and line for one London day. Never throws, and never later than budgetMs: past it the card says so and a late answer is ignored. */
export async function calendarDayCard(day: CalDay, deps: CalDeps, budgetMs = CARD_BUDGET_MS): Promise<{ card: Card; line: string }> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<{ card: Card; n: number }>((res) => { timer = setTimeout(() => res({ card: card('calendar', 'error', CAL_HEADING[day], ['Took too long']), n: 0 }), budgetMs) })
  const r = await Promise.race([calendarFor(deps, day), late]).finally(() => clearTimeout(timer))
  return { card: r.card, line: calendarLine(day, r.card.state, r.n) }
}

const idOf = (keys: string[], re: RegExp) => keys.flatMap((k) => { const m = re.exec(k); return m ? [Number(m[1])] : [] })
const mealOf = (store: Store, keys: string[]) => idOf(keys, /^log_(\d+)$/).map((id) => store.getLog(id)).find((l) => l?.kind === 'meal')

function mealCard(store: Store, keys: string[], now: string): Card {
  const meal = mealOf(store, keys)
  if (!meal) return card('meal', 'empty', 'Meal', ['No meal found'])
  const day = localDay(now)
  const lines = [`${Math.round(meal.kcal ?? 0)} kcal · ${Math.round(meal.proteinG ?? 0)} g protein`]
  const kt = kcalTarget(store.db, now)
  if (kt) { const left = Math.round(kt.target - store.logsOn(day).reduce((n, l) => n + (l.kcal ?? 0), 0)); lines.push(left >= 0 ? `${left} kcal left today` : `${-left} kcal over today`) }
  const pt = proteinTarget(store.db, day)
  if (pt !== null) { const togo = pt - proteinToday(store.db, day); lines.push(togo > 0 ? `${togo} g protein to go` : 'Protein goal reached') }
  return card('meal', 'ok', meal.name, lines)
}

function tasksCard(store: Store, keys: string[]): Card {
  const open = store.listTasks(undefined, 'open') // important first
  const keyed = new Set(idOf(keys, /^task_(\d+)$/))
  const lines = [...open.filter((t) => keyed.has(t.id)), ...open.filter((t) => !keyed.has(t.id))].map((t) => t.title)
  return lines.length ? card('tasks', 'ok', 'Tasks', lines) : card('tasks', 'empty', 'Tasks', ['No open tasks'])
}

function reminderCard(store: Store, keys: string[]): Card {
  const r = idOf(keys, /^reminder:(\d+)$/).map((id) => getReminder(store.db, id)).find((x) => x)
  return r ? card('reminder', 'ok', 'Reminder', [whenLabel(r.dueAt), r.text]) : card('reminder', 'empty', 'Reminder', ['No reminder found'])
}

// ---- app cards (quick cards): the Hub app's own card on the desk. Data comes from the same functions as /today; the line is fixed code text. ----
const app = (a: CardApp, state: Card['state'], heading: string, line: string, data: unknown, more: Partial<Card> = {}): Card =>
  ({ kind: 'app', app: a, state, heading, lines: [line], data, ...more }) // not through card(): lines[0] is spoken, so it is never clipped

/** Sync: rows and files only. */
export function appCard(store: Store, a: QuickApp | 'health', now: string): Card {
  const db = store.db, day = localDay(now)
  switch (a) {
    case 'spa': {
      const spa = readSpa(day)
      return app('spa', spa ? 'ok' : 'empty', 'Spa', !spa ? 'No spa reading yet.' : localDay(spa.updatedAt) !== day ? 'No staff count yet today.' : `${spa.headcount} in the spa.`, { spa })
    }
    case 'kcal': {
      const kcal = kcalToday(store, day), target = kcalTarget(db, now), eaten = Math.round(kcal)
      return app('kcal', target ? 'ok' : 'empty', 'Food', !target ? noTargetLine(db) : eaten > target.target ? `${eaten - target.target} over.` : `${target.target - eaten} kcals left.`, { kcal, target })
    }
    case 'tasks': {
      // Two tabs on the desk: Morning (the dailies, tickable) and Work (the work side's open tasks, whatever the clock says).
      const tasks = todayTasks(store, 'work', day), dailies = dailiesToday(db, now), left = dailies.filter((d) => !d.done).length, n = tasks.length
      const work = n === 1 ? '1 work task' : `${n} work tasks`
      const line = !dailies.length && !n ? 'No tasks today.' : !dailies.length ? `${work}.` : `${left} of ${dailies.length} morning tasks left, ${work}.`
      return app('tasks', dailies.length || n ? 'ok' : 'empty', 'Tasks', line, { side: 'work', tasks, dailies, total: listDailies(db).length }, { holdMs: 30000 }) // the desk's longest hold; a touch or scroll restarts it
    }
    case 'sleep': {
      const night = nightSummary(db, day), napMin = napMinutes(db, day)
      const line = night ? `${sleepSpoken(night.asleep_min)} sleep.` : napMin ? `${sleepSpoken(napMin)} nap.` : 'No night in yet.' // spoken: words only (the screen's form is sleepLength)
      return app('sleep', night || napMin ? 'ok' : 'empty', 'Sleep', line, { night, napMin, dayShape: dayShape(night, napMin), healthStatus: healthStatus(db, now) })
    }
    // The menu's Health tile: one line each, in the Hub app's words. Every line is also what Jarvis reads as "on screen".
    case 'health': {
      const kcal = kcalToday(store, day), target = kcalTarget(db, now)
      const hero = foodHero(kcal, target?.target ?? null, target?.steps ? { bonus: target.stepsBonus, today: target.steps.today } : undefined)
      const pt = proteinTarget(db, day), sleep = appCard(store, 'sleep', now), { night, napMin } = sleep.data as { night: { asleep_min: number } | null; napMin: number }
      const lifts = gymToday(db, day).map((x) => x.exercise), units = unitsToday(db, now), steps = stepsOn(db, day) // synced steps need no profile; what he burnt does
      const protein = pt === null ? null : { eaten: proteinToday(db, day), target: pt }
      const said = protein && proteinLine(protein), nap = night && napMin ? napLine(night.asleep_min, napMin) : null
      const gym = lifts.length ? `${lifts.slice(0, 2).join(', ')}${lifts.length > 2 ? ` +${lifts.length - 2} more` : ''}` : null
      const drunk = units ? `${units} ${units === 1 ? 'unit' : 'units'} today` : null
      // the card's rows (a label, then the value) and, under the calories, the same things as sentences for lines
      const rows: HealthRow[] = [
        ...(said ? [{ label: 'Protein', value: said.text.replace(/^Protein (\w)/, (_, c: string) => c.toUpperCase()), frac: said.frac }] : []),
        ...(steps !== null ? [{ label: 'Steps', value: stepsWords(steps) }] : []),
        ...(target ? [{ label: 'Burnt', value: `${burntWords(target.burn.soFar)} so far` }] : []),
        { label: 'Sleep', value: night ? sleepLength(night.asleep_min) : napMin ? `${sleepLength(napMin)} nap` : sleep.lines[0], ...(nap ? { sub: nap } : {}) },
        ...(gym ? [{ label: 'Training', value: gym }] : []),
        ...(drunk ? [{ label: 'Alcohol', value: drunk }] : []),
      ]
      const sentences = [
        ...(said ? [said.text] : []), ...(target ? [burnLine(target.burn)] : steps !== null ? [`${stepsWords(steps)} steps`] : []), sleep.lines[0], ...(nap ? [nap] : []),
        ...(gym ? [`Gym today: ${gym}`] : []), ...(drunk ? [`Alcohol: ${drunk}`] : []),
      ]
      const nothing = !target && pt === null && steps === null && !night && !napMin && !lifts.length && !units
      return { ...app('health', nothing ? 'empty' : 'ok', 'Health', '', { kcal, target, rows }), lines: [...(hero ? [`${hero.num} kcal ${hero.word}`, hero.sub] : [NO_TARGET]), ...sentences] }
    }
    case 'shopping': {
      const items = shoppingList(db)
      return app('shopping', items.length ? 'ok' : 'empty', 'Shopping', items.length ? `${items.length} on the list.` : 'Nothing on the list.', { items })
    }
    case 'water': {
      const water = waterToday(store, now), l = Number((water.ml / 1000).toFixed(2))
      return app('water', 'ok', 'Water', water.ml === 0 ? 'No water logged yet.' : l === 1 ? '1 litre so far.' : `${l} litres so far.`, { water })
    }
    case 'habits': {
      const dailies = dailiesToday(db, now)
      return app('habits', dailies.length ? 'ok' : 'empty', 'Daily', dailies.length ? `${dailies.filter((d) => d.done).length} of ${dailies.length} dailies done.` : 'No dailies today.', { dailies, total: listDailies(db).length }, { holdMs: 20000 })
    }
  }
}

/** An item already in his shopping list, kitchen or foods (case-insensitive): the check for a shopping add said with no verb. */
export function knownItem(store: Store, item: string): boolean {
  return !!store.db.prepare('SELECT 1 FROM shopping WHERE item = ?1 COLLATE NOCASE UNION ALL SELECT 1 FROM kitchen WHERE item = ?1 COLLATE NOCASE UNION ALL SELECT 1 FROM foods WHERE name = ?1 COLLATE NOCASE LIMIT 1').get(item)
}

/** The fast shopping lane: adds the items by code (shoppingAddFor, as Telegram and the app do; qty null) and builds the shopping app card. The line is shoppingAddFor's own. */
export function shopAddCard(store: Store, items: string[], at: string): { card: Card; line: string; keys: string[] } {
  const r = shoppingAddFor(store.db, { items: items.map((item) => ({ item, qty: null })) }, at)
  return { card: { ...appCard(store, 'shopping', at), lines: [r.line] }, line: r.line, keys: r.keys }
}

export const HOOVER_LOADING: Card = { kind: 'app', app: 'hoover', state: 'loading', heading: 'Hoover', lines: [], data: { state: null } }
export const HOOVER_ERROR: Card = { kind: 'app', app: 'hoover', state: 'error', heading: 'Hoover', lines: [], data: { state: null } }
export const HOOVER_TRIAL_CARD: Card = { ...HOOVER_ERROR, data: { state: null, why: 'trial' } }
/** The hoover's app card after a hoover action. Never throws. */
export async function hooverCard(h: Hoover): Promise<Card> {
  try { return { kind: 'app', app: 'hoover', state: 'ok', heading: 'Hoover', lines: [], data: { state: await h.state() } } } catch (e) { return e instanceof HooverTrial ? HOOVER_TRIAL_CARD : HOOVER_ERROR }
}

export type QuickHit = { app: QuickApp; tick?: { id: number; title: string; done: boolean } }
/** The quick-card lane's two steps: `match` is plain code on the normalised line (the DB is read only for a tick form); `build` ticks the daily (never un-ticks) and builds the card. */
export function createQuick(store: Store, now: () => string = () => new Date().toISOString()): { match(norm: string): QuickHit | null; build(hit: QuickHit): { card: Card; line: string } } {
  return {
    match(norm) {
      const said = tickTitle(norm)
      if (said !== null) {
        const hits = dailiesToday(store.db, now()).filter((d) => sameTitle(said, d.title))
        if (hits.length === 1) return { app: 'habits', tick: { id: hits[0].id, title: hits[0].title, done: hits[0].done } }
      }
      const a = matchCard(norm)
      return a ? { app: a } : null
    },
    build(hit) {
      const at = now()
      let line: string | null = null
      if (hit.tick) {
        if (hit.tick.done) line = 'Already ticked.'
        else { toggleTick(store.db, hit.tick.id, at, true); line = `${hit.tick.title} ticked.` }
      }
      const c = appCard(store, hit.app, at) // after the tick, so the row shows done
      return line === null ? { card: c, line: c.lines[0] } : { card: { ...c, lines: [line] }, line }
    },
  }
}

export async function buildCard(store: Store, k: { kind: CardKind; query?: string; keys: string[] }, deps: CardDeps): Promise<Card> {
  switch (k.kind) {
    case 'calendar': return calendarCard(deps)
    case 'meal': return mealCard(store, k.keys, deps.now)
    case 'tasks': return k.keys.some((x) => /^task_\d+$/.test(x)) ? tasksCard(store, k.keys) : appCard(store, 'tasks', deps.now) // asked to see them: the tickable app (Robin 12-01)
    case 'reminder': return reminderCard(store, k.keys)
    case 'weather': return weatherCard(deps)
    case 'picture': return k.query ? pictureCard(k.query, deps) : card('picture', 'empty', 'Picture', ['No picture found'])
    case 'timer': return card('timer', 'ok', 'Timer', []) // timers are made by the talk session itself, with their seconds
    case 'camera': return CAMERA_OFF // sent by the talk session when the phone refuses the camera
    case 'reply': return replyCard('') // made by the talk session from the reply itself
    case 'app': return card('app', 'error', 'Card', ['Not available']) // app cards are built by appCard / hooverCard
    case 'recipe': return card('recipe', 'empty', '', []) // the recipe card is sent by the talk session's cooking turns
  }
}

/** The card for a menu tile, built with the same functions the voice path uses. Cook is not here: the talk session shows the saved recipe itself. */
export async function menuAppCard(store: Store, a: Exclude<MenuApp, 'cook'>, deps: CardDeps & { hoover?: Hoover }): Promise<Card> {
  if (!appOn(a)) return card('app', 'error', 'Card', ['Not available']) // a tile for an off or left-out extra (a stale phone list): no card, no fetch
  if (a === 'weather') return buildCard(store, { kind: 'weather', keys: [] }, { ...deps, signal: deps.signal ?? AbortSignal.timeout(MENU_BUDGET_MS) })
  if (a === 'hoover') { // no hoover set up: hooverCard's own error card
    // shortcut: the Tuya script keeps running to its own 30 s limit after the tile gives up; kill it via a signal if that ever matters
    let t: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<Card>((res) => { t = setTimeout(() => res(HOOVER_ERROR), MENU_BUDGET_MS) })
    return Promise.race([hooverCard(deps.hoover!), late]).finally(() => clearTimeout(t))
  }
  // These pages fetch for themselves on the desk, as on the phone: the card only picks the kind.
  if (a === 'music') return app('music', 'ok', 'Music', '', {})
  if (a === 'heaters') return app('heaters', 'ok', 'Heaters', '', {})
  if (a === 'history') return app('history', 'ok', 'History', '', {})
  if (a === 'reminders') return app('reminders', 'ok', 'Reminders', '', {})
  if (a === 'reading') return app('reading', 'ok', 'Reading', '', {})
  if (a === 'mail') return app('mail', 'ok', 'Mail', '', {})
  if (a === 'work') { // the focus clock and hour bars take props: these are GET /api/today?side=work's own numbers
    const db = store.db, day = localDay(deps.now)
    const today = { tasks: todayTasks(store, 'work', day), running: runningBlock(db), blocksToday: blocksOn(db, 'work', day), lanes: laneMinutes(db, day), targets: laneTargets(db) }
    return app('work', 'ok', 'Work', '', { today, focusMin: Number(store.getSetting('focus_min', '20')) || 20 })
  }
  if (a === 'sleep') { // the tile shows the whole Last night page: data.today is what GET /api/today gives RecoveryCard. The voice card has none.
    const db = store.db, day = localDay(deps.now), c = appCard(store, 'sleep', deps.now), d = c.data as { night: unknown; napMin: number; dayShape: unknown; healthStatus: unknown }
    return { ...c, data: { ...d, today: { ...d, nightDetail: nightDetail(db, day), sleepRegularity: sleepRegularity(db, deps.now), stress: stressSummary(db, day, deps.now) } } }
  }
  return appCard(store, a, deps.now)
}

// The talk session's card for a turn: null when nothing fits. A log that is not a meal (a weigh-in, water) gets no card.
export async function cardFor(store: Store, q: { words: string; keys: string[] }, deps: CardDeps): Promise<Card | null> {
  const k = cardKindFor(q)
  if (!k || (k.kind === 'meal' && !mealOf(store, q.keys))) return null
  return buildCard(store, { ...k, keys: q.keys }, { ...deps, signal: deps.signal ?? AbortSignal.timeout(CARD_BUDGET_MS) })
}
