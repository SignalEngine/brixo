import type { DatabaseSync } from 'node:sqlite'
import { addDays, localDay } from './day.js'
import { londonToUtc } from './reminders.js'

// Health Connect Webhook payload -> vitals / sleep / exercise tables. The real Zepp payload is unverified,
// so every parser skips what it can't read and none throws.

type Rec = Record<string, unknown>
const recs = (v: unknown): Rec[] => (Array.isArray(v) ? v.filter((r): r is Rec => !!r && typeof r === 'object') : [])
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const iso = (v: unknown): string | null => {
  if (typeof v !== 'string') return null
  const t = Date.parse(v)
  return Number.isNaN(t) ? null : new Date(t).toISOString()
}

type Stage = 'awake' | 'light' | 'deep' | 'rem' | 'sleeping' | 'unknown'
const STAGE_NAMES: Record<string, Stage> = {
  awake: 'awake', out_of_bed: 'awake', awake_in_bed: 'awake', light: 'light', deep: 'deep', rem: 'rem', sleeping: 'sleeping', unknown: 'unknown',
}
const STAGE_CODES: Record<string, Stage> = { '0': 'unknown', '1': 'awake', '2': 'sleeping', '3': 'awake', '4': 'light', '5': 'deep', '6': 'rem', '7': 'awake' }
const stageOf = (v: unknown): Stage => {
  const k = String(v ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_')
  return STAGE_NAMES[k] ?? STAGE_CODES[k] ?? 'unknown'
}
interface SleepStage { stage: Stage; start: string; end: string }

// Nights Robin wrote off as an anomaly. Each pull re-sends past days, so their rows have to be refused as well as deleted.
// shortcut: a constant for one night; make it a setting if he ever wants this from the app.
const WRITTEN_OFF: string[][] = []
const writtenOff = (time: string) => WRITTEN_OFF.some(([from, to]) => Date.parse(time) >= Date.parse(from) && Date.parse(time) < Date.parse(to))

function upsertVital(db: DatabaseSync, type: string, time: string, value: number, min: number | null, max: number | null): void {
  if (writtenOff(time)) return
  db.prepare('INSERT INTO vitals (type, time, value, min, max) VALUES (?, ?, ?, ?, ?) ON CONFLICT(type, time) DO UPDATE SET value = excluded.value, min = excluded.min, max = excluded.max').run(type, time, value, min, max)
}

// The watch's own calories from moving so far today. Not its heart rate: getToday skips minutes with no reading (it can lag by tens of minutes)
// and stops short of now, so its minutes can't be placed. Health Connect's rows carry real times.
export function saveWatchKcal(db: DatabaseSync, kcal: number, nowIso: string): void {
  upsertVital(db, 'watch_kcal', `${localDay(nowIso)}T12:00:00.000Z`, kcal, null, null)
  db.prepare("INSERT INTO settings (key, value) VALUES ('watch_kcal_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(nowIso)
}

// payload key, vitals type, value field name, valid range
const VITALS: [string, string, string, number, number][] = [
  ['heart_rate', 'hr', 'bpm', 20, 300],
  ['heart_rate_variability', 'hrv', 'rmssd_millis', 0, 1000],
  ['oxygen_saturation', 'spo2', 'percentage', 0, 100],
  ['respiratory_rate', 'resp', 'rate', 0, 100],
  ['skin_temperature', 'skin_temp', 'delta_celsius', -15, 15],
  ['resting_heart_rate', 'rhr', 'bpm', 20, 300],
]

function ingestVitals(db: DatabaseSync, payload: Rec, key: string, type: string, field: string, lo: number, hi: number): void {
  for (const r of recs(payload[key])) {
    const time = iso(r.time)
    const inRange = (n: number | null): n is number => n !== null && n >= lo && n <= hi
    const avg = num(r[`avg_${field}`]) ?? num(r.avg) ?? num(r[field])
    if (!time || !inRange(avg)) continue
    const min = num(r[`min_${field}`]) ?? num(r.min)
    const max = num(r[`max_${field}`]) ?? num(r.max)
    upsertVital(db, type, time, avg, inRange(min) ? min : null, inRange(max) ? max : null)
  }
}

/** The one writer of a night: the overlap delete, then the upsert (newest post wins). Every source goes through here. */
function saveNight(db: DatabaseSync, start: string, end: string, durationS: number, stages: string): void {
  db.prepare('DELETE FROM sleep_sessions WHERE start < ? AND end > ? AND start != ?').run(end, start, start) // same night re-sent with a different start
  db.prepare('INSERT INTO sleep_sessions (start, end, duration_s, stages) VALUES (?, ?, ?, ?) ON CONFLICT(start) DO UPDATE SET end = excluded.end, duration_s = excluded.duration_s, stages = excluded.stages')
    .run(start, end, durationS, stages)
}

/** A night posted by the Brixo phone app (no stages). Skips a written-off night, like the webhook and the pull. */
export function ingestBrixoSleep(db: DatabaseSync, start: string, end: string, minutes: number): void {
  if (writtenOff(start)) return
  // A staged night from the webhook or the pull is richer than this summary: keep it when it covers half the phone night or more.
  const a = Date.parse(start), b = Date.parse(end)
  const rows = db.prepare("SELECT start, end FROM sleep_sessions WHERE start < ? AND end > ? AND stages != '[]'").all(end, start) as { start: string; end: string }[]
  const covered = rows.reduce((n, r) => {
    const o = Math.min(Date.parse(r.end), b) - Math.max(Date.parse(r.start), a)
    return n + (o > 0 ? o : 0) // a row whose times do not parse gives NaN, which is not > 0
  }, 0)
  if (covered >= (b - a) / 2) return
  saveNight(db, start, end, minutes * 60, '[]')
}

function ingestSleep(db: DatabaseSync, payload: Rec): void {
  for (const r of recs(payload.sleep)) {
    const end = iso(r.session_end_time)
    const dur = num(r.duration_seconds)
    if (!end || dur === null || dur <= 0) continue
    const start = iso(r.start_time) ?? new Date(Date.parse(end) - dur * 1000).toISOString()
    if (writtenOff(start)) continue
    const stages: SleepStage[] = []
    for (const s of recs(r.stages)) {
      const a = iso(s.start_time)
      const d = num(s.duration_seconds)
      const b = iso(s.end_time) ?? (a && d !== null ? new Date(Date.parse(a) + d * 1000).toISOString() : null)
      if (a && b && b > a) stages.push({ stage: stageOf(s.stage), start: a, end: b })
    }
    saveNight(db, start, end, Math.round(dur), JSON.stringify(stages))
  }
}

function ingestExercise(db: DatabaseSync, payload: Rec): void {
  for (const r of recs(payload.exercise)) {
    const start = iso(r.start_time)
    const dur = num(r.duration_seconds)
    const end = iso(r.end_time) ?? (start && dur !== null ? new Date(Date.parse(start) + dur * 1000).toISOString() : null)
    if (!start || !end || end <= start) continue
    const type = typeof r.type === 'string' || typeof r.type === 'number' ? String(r.type) : 'unknown'
    const title = typeof r.title === 'string' && r.title.trim() ? r.title.trim() : null
    db.prepare('INSERT INTO exercise_sessions (start, end, type, title) VALUES (?, ?, ?, ?) ON CONFLICT(start) DO UPDATE SET end = excluded.end, type = excluded.type, title = excluded.title').run(start, end, type, title)
  }
}

export function ingestHealth(db: DatabaseSync, payload: unknown): void {
  if (!payload || typeof payload !== 'object') return
  const p = payload as Rec
  for (const [key, type, field, lo, hi] of VITALS) ingestVitals(db, p, key, type, field, lo, hi)
  // How far the phone's data reaches. Older watch apps wrote hr rows too, so vitals alone couldn't answer this.
  const now = new Date().toISOString()
  const phoneHr = recs(p.heart_rate).filter((r) => { const bpm = num(r.avg_bpm) ?? num(r.avg) ?? num(r.bpm); return bpm !== null && bpm >= 20 && bpm <= 300 }).map((r) => iso(r.time)).filter((t): t is string => !!t && t <= now).sort().at(-1)
  if (phoneHr) db.prepare("INSERT INTO settings (key, value) VALUES ('phone_hr_at', ?) ON CONFLICT(key) DO UPDATE SET value = MAX(value, excluded.value)").run(phoneHr)
  ingestSleep(db, p)
  ingestExercise(db, p)
}

// ---- nightly summary ----

const hhmm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' })
const MIN = 60_000
const mins = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / MIN
const round1 = (n: number) => Math.round(n * 10) / 10

export interface Usual { rhr: number | null; hrv_avg: number | null; skin_temp_delta: number | null }
export interface NightSummary {
  day: string; asleep_min: number; bed: string; wake: string
  deep_min: number | null; rem_min: number | null; light_min: number | null; awake_min: number | null
  hr_low: number | null; hrv_avg: number | null; spo2_min: number | null; spo2_min_at: string | null; spo2_below90_min: number | null
  resp_avg: number | null; skin_temp_delta: number | null; rhr: number | null
  usual: Usual; flags: string[]; building: number | null // building = nights of baseline so far, while under 4
}
export type Core = Omit<NightSummary, 'usual' | 'flags' | 'building'>

interface VRow { time: string; value: number; min: number | null }
const vitalsBetween = (db: DatabaseSync, type: string, from: string, to: string) =>
  db.prepare('SELECT time, value, min FROM vitals WHERE type = ? AND time >= ? AND time <= ? ORDER BY time').all(type, from, to) as unknown as VRow[]
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)

interface Session { start: string; end: string; duration_s: number; stages: SleepStage[] }

// The night that ENDED on London `day`: the longest session ending between 12:00 the day before and 14:00 that day.
function sessionFor(db: DatabaseSync, day: string): Session | null {
  const from = londonToUtc(addDays(day, -1), '12:00')
  const to = londonToUtc(day, '14:00')
  const s = db.prepare('SELECT start, end, duration_s, stages FROM sleep_sessions WHERE end >= ? AND end <= ? ORDER BY duration_s DESC, start LIMIT 1').get(from, to) as { start: string; end: string; duration_s: number; stages: string } | undefined
  if (!s) return null
  let stages: SleepStage[] = []
  try { stages = JSON.parse(s.stages) } catch { /* treated as summary mode */ }
  return { start: s.start, end: s.end, duration_s: s.duration_s, stages }
}

export const asleepOf = (s: Pick<Session, 'stages' | 'duration_s'>): number =>
  s.stages.length > 0 ? Math.round(s.stages.filter((x) => x.stage !== 'awake').reduce((t, x) => t + mins(x.start, x.end), 0)) : Math.round(s.duration_s / 60)

// cache: one caller asking for several nights (the talk context asks for 7) works each night out once. It lives for that one call only.
function core(db: DatabaseSync, day: string, cache?: Map<string, Core | null>): Core | null {
  if (!cache) return coreOf(db, day)
  if (!cache.has(day)) cache.set(day, coreOf(db, day))
  return cache.get(day)!
}
function coreOf(db: DatabaseSync, day: string): Core | null {
  const s = sessionFor(db, day)
  if (!s) return null
  const stages = s.stages
  const sum = (...which: Stage[]) => Math.round(stages.filter((x) => which.includes(x.stage)).reduce((t, x) => t + mins(x.start, x.end), 0))
  const has = stages.length > 0
  const asleep = asleepOf(s)

  // Lowest average over a full 5-minute window that starts at a sample, inside the session, with a sample in its last minute.
  const hr = vitalsBetween(db, 'hr', s.start, s.end)
  let hrLow: number | null = null
  // One pass: the rows are in time order, so the window's three edges only ever move forward (was a scan of every row per row).
  const at = hr.map((r) => Date.parse(r.time)), endMs = Date.parse(s.end)
  let lo = 0, last = 0, hi = 0 // lo: first row at this time; last: first row 4 min on; hi: first row 5 min on
  for (let i = 0; i < hr.length; i++) {
    if (at[lo] < at[i]) lo = i
    while (last < hr.length && at[last] - at[i] < 4 * MIN) last++
    while (hi < hr.length && at[hi] - at[i] < 5 * MIN) hi++
    if (endMs - at[i] < 5 * MIN) continue
    if (last === hr.length || at[last] - at[i] > 5 * MIN) continue // no sample in the window's last minute
    let sum = 0
    for (let j = lo; j < hi; j++) sum += hr[j].value
    const m = sum / (hi - lo)
    if (hrLow === null || m < hrLow) hrLow = m
  }
  const spo2 = vitalsBetween(db, 'spo2', s.start, s.end)
  // A sample under 90 counts for the gap to the next sample, at most 5 minutes (the last counts 1).
  let below = 0
  spo2.forEach((r, i) => {
    if ((r.min ?? r.value) >= 90) return
    below += i + 1 < spo2.length ? Math.min(5, mins(r.time, spo2[i + 1].time)) : 1
  })
  const spo2Low = spo2.reduce<VRow | null>((low, r) => (!low || (r.min ?? r.value) < (low.min ?? low.value) ? r : low), null)
  // Only rows near the London day are read (was every resting-HR row ever); localDay below still picks the day.
  const rhrToday = db.prepare("SELECT time, value FROM vitals WHERE type = 'rhr' AND time >= ? AND time < ? ORDER BY time").all(londonToUtc(addDays(day, -1), '00:00'), londonToUtc(addDays(day, 2), '00:00')) as unknown as VRow[]
  const rhrDay = rhrToday.filter((r) => localDay(r.time) === day).at(-1)?.value ?? null
  const avg = (type: string) => mean(vitalsBetween(db, type, s.start, s.end).map((r) => r.value))
  const orNull = (n: number | null, f = round1) => (n === null ? null : f(n))
  const lowBpm = orNull(hrLow)
  return {
    day, asleep_min: asleep, bed: hhmm.format(new Date(s.start)), wake: hhmm.format(new Date(s.end)),
    deep_min: has ? sum('deep') : null, rem_min: has ? sum('rem') : null, light_min: has ? sum('light') : null, awake_min: has ? sum('awake') : null,
    hr_low: lowBpm, hrv_avg: orNull(avg('hrv')), spo2_min: spo2Low ? spo2Low.min ?? spo2Low.value : null, spo2_min_at: spo2Low ? hhmm.format(new Date(spo2Low.time)) : null,
    spo2_below90_min: spo2.length ? Math.round(below) : null, resp_avg: orNull(avg('resp')), skin_temp_delta: orNull(avg('skin_temp'), (n) => Math.round(n * 100) / 100),
    rhr: rhrDay ?? lowBpm,
  }
}

const BASELINE_NIGHTS = 7
const MIN_NIGHTS = 4

// Population SD of the previous 7 nights that have the value.
function baseline(db: DatabaseSync, day: string, pick: (c: Core) => number | null, cache?: Map<string, Core | null>) {
  const xs: number[] = []
  for (let i = 1; i <= BASELINE_NIGHTS; i++) {
    const c = core(db, addDays(day, -i), cache)
    const v = c ? pick(c) : null
    if (v !== null) xs.push(v)
  }
  const m = mean(xs)
  return { n: xs.length, mean: m, sd: m === null ? 0 : Math.sqrt(xs.reduce((t, x) => t + (x - m) ** 2, 0) / xs.length) }
}

// The night that ENDED on London `day`: the longest session ending between 12:00 the day before and 14:00 that day.
export function nightSummary(db: DatabaseSync, day: string, cache?: Map<string, Core | null>): NightSummary | null {
  const c = core(db, day, cache)
  if (!c) return null
  const b = { rhr: baseline(db, day, (x) => x.rhr, cache), hrv_avg: baseline(db, day, (x) => x.hrv_avg, cache), skin_temp_delta: baseline(db, day, (x) => x.skin_temp_delta, cache) }
  const ready = (k: keyof Usual) => b[k].n >= MIN_NIGHTS
  const usual: Usual = { rhr: null, hrv_avg: null, skin_temp_delta: null }
  for (const k of ['rhr', 'hrv_avg', 'skin_temp_delta'] as const) if (ready(k)) usual[k] = round1(b[k].mean!)
  const flags: string[] = []
  if (ready('rhr') && c.rhr !== null && c.rhr > b.rhr.mean! + b.rhr.sd) flags.push('Resting HR higher than usual')
  if (ready('hrv_avg') && c.hrv_avg !== null && c.hrv_avg < b.hrv_avg.mean! - b.hrv_avg.sd) flags.push('HRV lower than usual')
  if (ready('skin_temp_delta') && c.skin_temp_delta !== null && c.skin_temp_delta > b.skin_temp_delta.mean! + b.skin_temp_delta.sd && c.skin_temp_delta >= 0.5) flags.push('Skin warmer than usual — watch for a cold')
  const most = Math.max(b.rhr.n, b.hrv_avg.n, b.skin_temp_delta.n)
  return { ...c, usual, flags, building: most < MIN_NIGHTS && (c.rhr !== null || c.hrv_avg !== null || c.skin_temp_delta !== null) ? most : null }
}

export interface NightDetail {
  start: string; end: string
  stages: SleepStage[]
  hr: { time: string; value: number }[] // 5-minute means from the session start
  history: { day: string; asleep_min: number }[] // last 14 London days ending `day`, oldest first, nights only
}

// Chart data for the sleep card. Kept off NightSummary, which feeds focus.ts and the AI context.
export function nightDetail(db: DatabaseSync, day: string): NightDetail | null {
  const s = sessionFor(db, day)
  if (!s) return null
  const t0 = Date.parse(s.start)
  const buckets = new Map<number, number[]>()
  for (const r of vitalsBetween(db, 'hr', s.start, s.end)) {
    const k = Math.floor((Date.parse(r.time) - t0) / (5 * MIN))
    buckets.set(k, [...(buckets.get(k) ?? []), r.value])
  }
  const hr = [...buckets].sort((a, b) => a[0] - b[0]).map(([k, v]) => ({ time: new Date(t0 + k * 5 * MIN).toISOString(), value: round1(mean(v)!) }))
  const history: NightDetail['history'] = []
  const seen = new Set<string>() // the daily windows overlap 12:00-14:00: a session ending then counts once, on its latest day, as nightSummary shows it
  for (let i = 0; i < 14; i++) {
    const d = addDays(day, -i)
    const n = sessionFor(db, d)
    if (n && !seen.has(n.start)) { seen.add(n.start); history.unshift({ day: d, asleep_min: asleepOf(n) }) }
  }
  return { start: s.start, end: s.end, stages: s.stages, hr, history }
}

// Minutes of sleep ending on London `day` other than that day's night.
export function napMinutes(db: DatabaseSync, day: string): number {
  const night = sessionFor(db, day)
  const rows = db.prepare('SELECT start, end, duration_s FROM sleep_sessions WHERE end >= ? AND end <= ?').all(londonToUtc(addDays(day, -1), '12:00'), londonToUtc(addDays(day, 1), '12:00')) as { start: string; end: string; duration_s: number }[]
  return Math.round(rows.filter((r) => localDay(r.end) === day && r.start !== night?.start).reduce((t, r) => t + r.duration_s / 60, 0))
}

// One sentence for the day, no score. Null when there is no night.
export function dayShape(n: NightSummary | null, napMin = 0): string | null {
  if (!n) return null
  if (!(n.asleep_min < 360 || n.flags.length)) return "Good night's sleep: a fine start to a full day."
  return napMin > 0
    ? 'Shorter or rougher night, but you got a nap in: start with an easy task.'
    : 'Shorter or rougher night: start with an easy task, and a 15-minute nap between 1 and 3 pm would help.'
}

// Which vitals have any row in the last 3 days (plus 'sleep' for a session), and the newest reading.
export function healthStatus(db: DatabaseSync, nowIso: string): { lastData: string | null; types: string[] } {
  const since = new Date(Date.parse(nowIso) - 3 * 86_400_000).toISOString()
  const v = db.prepare('SELECT type, MAX(time) AS t FROM vitals WHERE time >= ? GROUP BY type ORDER BY type').all(since) as { type: string; t: string }[]
  const sl = db.prepare('SELECT MAX(end) AS t FROM sleep_sessions WHERE end >= ?').get(since) as { t: string | null }
  const types = v.map((r) => r.type)
  if (sl.t) types.push('sleep')
  const times = [...v.map((r) => r.t), ...(sl.t ? [sl.t] : [])].sort()
  return { lastData: times.at(-1) ?? null, types }
}

// Health Connect sends some workout types as its numeric codes.
const HC_EXERCISE: Record<string, string> = { '8': 'Bike ride', '56': 'Run', '70': 'Strength', '79': 'Walk', '81': 'Weights' }

export function exerciseOn(db: DatabaseSync, day: string): { title: string; min: number }[] {
  return (db.prepare('SELECT start, end, type, title FROM exercise_sessions ORDER BY start').all() as { start: string; end: string; type: string; title: string | null }[])
    .filter((r) => localDay(r.start) === day).map((r) => ({ title: r.title ?? HC_EXERCISE[r.type] ?? (/^\d+$/.test(r.type) ? 'Workout' : r.type), min: Math.round(mins(r.start, r.end)) }))
}
