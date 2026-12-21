import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { addDays, localDay, londonMinuteOfDay, mondayOf } from './day.js'
import { londonToUtc } from './reminders.js'

// Gym days come from Larkspur Lifts (its Convex deployment), read-only via the Convex CLI in its repo.
// The plan has no fixed weekdays: Larkspur Lifts keeps a weekly session target, the days he logged and his rest days.
export interface GymState { days: string[]; restDays: string[]; weekTarget: number; rampSteps: string[]; rampTicks: { iso: string; label: string }[]; at: string; sessions: GymSession[]; lastSync?: string | null; told?: string[] }
export interface GymSet { w: number; r: number; e: number | null; at: number | null }
export interface GymExercise { exId: string; name: string; sets: GymSet[] }
export interface GymSession { start: string; end: string; dayId: string | null; exercises: GymExercise[]; mets: number; source?: 'told' }

// The folder of the gym app to read from; null = no app sync
export const GYM_REPO: string | null = null // set up per user: the folder of the gym app; null = no pull
export const GYM_EVERY_MS = 60 * 60_000

export type RunCli = (args: string[]) => Promise<string>
const cli: RunCli = (args) => new Promise((ok, fail) => !GYM_REPO ? fail(new Error('no gym app is set up')) :
  execFile('npx', ['convex', 'data', ...args, '--format', 'jsonl'], { cwd: GYM_REPO, timeout: 120_000, maxBuffer: 64 << 20 }, (e, out) => (e ? fail(e) : ok(out))))

const rows = (out: string): any[] => out.split('\n').flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } })
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)

// One session a day: first exercise started to last one logged. Logged in one go afterwards it looks short, so under 20 minutes counts as an hour ending then.
const SHORT_SESSION_MS = 20 * 60_000
const DEFAULT_SESSION_MS = 60 * 60_000
const MAX_SESSION_MS = 3 * 60 * 60_000
// Gross METs by how the session was done, 2011 Compendium of Physical Activities.
const METS_DEFAULT = 5 // no sets known: the old flat 4 net + 1
const METS_CIRCUIT_VIGOROUS = 8.0 // 02040 circuit training, vigorous
const METS_CIRCUIT_MODERATE = 4.3 // 02045 circuit training, moderate
const METS_RESISTANCE_VIGOROUS = 6.0 // 02050 resistance training, vigorous
const METS_RESISTANCE_LIGHT = 3.5 // 02054 resistance training, multiple exercises, 8-15 reps
// Bands/bodyweight at grind effort: a short-rest circuit sits near 5.6 METs by heart rate; 5 stays under it because wrist HR runs high when lifting.
const METS_UNLOADED_HARD = 5.0
const CIRCUIT_GAP_S = 120 // set plus rest under 2 minutes = circuit pace
const MAX_GAP_MS = 10 * 60_000
const GRIND = 3 // effort rating 3 = grind
const NO_RATING = 2.5

// A workout he told Hub about (a habit row). The same words start a Larkspur Lifts pull in ingest.ts.
export const WORKOUT_WORDS = /\b(work(ed)? ?out|workouts?|gym|lift(ed|ing|s)?|trained|training|did (legs|push|pull|arms|chest|back))\b/i
const NOT_DONE = /\b(skip(ped|ping)?|miss(ed|ing)?|no|not|never|didn['’]?t|don['’]?t|won['’]?t|can['’]?t|tomorrow|later|rest|cancel(l?ed|ling)?|plan(ned|ning)?|book(ed|ing)?|going|gonna|heading|off to)\b/i
export const isToldWorkout = (name: string): boolean => WORKOUT_WORDS.test(name) && !NOT_DONE.test(name)
const EARLY_MIN = 4 * 60 // told before 04:00 London: last night's workout
export const toldDayOf = (at: string): string => (londonMinuteOfDay(at) < EARLY_MIN ? addDays(localDay(at), -1) : localDay(at))
const dayOrNull = (iso: string): string | null => (Number.isFinite(Date.parse(iso)) ? localDay(iso) : null)
export const TOLD_SHIFT_WHY = 'the workout you told me about, not in your gym app yet'
export const TOLD_WHAT = 'told, not in your gym app yet'

export function sessionMets(exercises: { sets: GymSet[] }[]): number {
  const sets = exercises.flatMap((x) => x.sets)
  if (!sets.length) return METS_DEFAULT
  const rated = sets.flatMap((x) => (x.e === null ? [] : [x.e]))
  const effort = rated.length ? rated.reduce((a, b) => a + b, 0) / rated.length : NO_RATING
  const ats = sets.flatMap((x) => (x.at === null ? [] : [x.at])).sort((a, b) => a - b)
  const gaps = ats.slice(1).map((t, i) => t - ats[i]).filter((g) => g <= MAX_GAP_MS).sort((a, b) => a - b)
  if (gaps.length) {
    const mid = gaps.length >> 1
    const median = gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2
    if (median <= CIRCUIT_GAP_S * 1000) return effort >= GRIND ? METS_CIRCUIT_VIGOROUS : METS_CIRCUIT_MODERATE
  }
  if (effort < GRIND) return METS_RESISTANCE_LIGHT
  return sets.some((x) => x.w > 0) ? METS_RESISTANCE_VIGOROUS : METS_UNLOADED_HARD
}

// Exercise names live in Larkspur Lifts's library file as `id: "lib_x", name: "Y"`.
export function exerciseNames(src: string = readFileSync(`${GYM_REPO}/src/data/library.ts`, 'utf8')): Map<string, string> {
  return new Map([...src.matchAll(/id:\s*"([^"]+)",\s*name:\s*"([^"]+)"/g)].map((m) => [m[1], m[2]]))
}
const nameOf = (names: Map<string, string>, id: string) => names.get(id) ?? id.replace(/^lib_/, '').replace(/_/g, ' ')

const cleanSets = (sets: unknown): GymSet[] => (Array.isArray(sets) ? sets : []).flatMap((x: any) =>
  typeof x?.w === 'number' && typeof x?.r === 'number' && Number.isFinite(x.w) && Number.isFinite(x.r)
    ? [{ w: x.w, r: x.r, e: typeof x.e === 'number' ? x.e : null, at: typeof x.at === 'number' ? x.at : null }] : [])

type Entry = { iso?: unknown; startedAt?: unknown; ts?: unknown; dayId?: unknown; exId?: unknown; sets?: unknown }
export function gymSessions(entries: Entry[], names: Map<string, string> = new Map()): GymSession[] {
  const byDay = new Map<string, { a: number; b: number; dayId: string | null; ex: { at: number; x: GymExercise }[] }>()
  for (const e of entries) {
    if (typeof e.iso !== 'string' || !isDate(e.iso.slice(0, 10))) continue
    const sameDay = (t: unknown): t is number => typeof t === 'number' && Number.isFinite(t) && Math.abs(t) < 8.64e15 && new Date(t).toISOString().slice(0, 10) === (e.iso as string).slice(0, 10)
    const b = sameDay(e.ts) ? e.ts : Date.parse(e.iso) // logged on a later day: iso says when it happened
    if (!Number.isFinite(b)) continue
    const a = sameDay(e.startedAt) && e.startedAt <= b ? e.startedAt : b
    const key = e.iso.slice(0, 10)
    const day = byDay.get(key) ?? { a, b, dayId: typeof e.dayId === 'string' ? e.dayId : null, ex: [] }
    byDay.set(key, { ...day, a: Math.min(day.a, a), b: Math.max(day.b, b) })
    const sets = cleanSets(e.sets)
    if (sets.length && typeof e.exId === 'string') day.ex.push({ at: a, x: { exId: e.exId, name: nameOf(names, e.exId), sets } })
  }
  return [...byDay.values()].map(({ a, b, dayId, ex }) => {
    const start = b - a < SHORT_SESSION_MS ? b - DEFAULT_SESSION_MS : Math.max(a, b - MAX_SESSION_MS)
    const exercises = ex.sort((x, y) => x.at - y.at).map((o) => o.x)
    return { start: new Date(start).toISOString(), end: new Date(b).toISOString(), dayId, exercises, mets: sessionMets(exercises) }
  }).sort((x, y) => x.start.localeCompare(y.start))
}

// shortcut: reads the newest 5000 entries across all users, fine while Larkspur Lifts is small; use an index-backed query if it grows.
export async function pullGym(userId: string, nowIso: string, run: RunCli = cli): Promise<GymState> {
  // Larkspur Lifts's Health Connect imports (dayId "hc|Walk|…") are walks and other apps' workouts: heart rate and exercise_sessions already count them.
  const [entriesOut, settingsOut, stepsOut, telemetryOut] = await Promise.all([
    run(['entries', '--limit', '5000', '--order', 'desc']),
    run(['settings', '--limit', '1000']),
    run(['stepDays', '--limit', '1000', '--order', 'desc']).catch(() => ''),
    run(['telemetry', '--limit', '5000', '--order', 'desc']).catch(() => ''),
  ])
  const allEntries = rows(entriesOut)
  const entries = allEntries.filter((e) => !(typeof e.dayId === 'string' && e.dayId.startsWith('hc|')))
  const days = [...new Set(entries.filter((e) => e.userId === userId && !e.skipped && typeof e.iso === 'string').map((e) => e.iso.slice(0, 10)))].filter(isDate).sort()
  const s = rows(settingsOut).find((r) => r.userId === userId)
  let weekTarget = 3, restDays: string[] = [], rampSteps: string[] = [], rampTicks: GymState['rampTicks'] = []
  try {
    const j = JSON.parse(s?.json ?? '{}')
    const n = Number(j.weekSessions); if (n >= 1 && n <= 7) weekTarget = n
    if (Array.isArray(j.atomic?.rampSteps)) rampSteps = j.atomic.rampSteps.filter((x: unknown): x is string => typeof x === 'string' && x.trim() !== '')
  } catch { /* keep defaults */ }
  try {
    const x = JSON.parse(s?.extrasJson ?? '{}')
    if (Array.isArray(x.restDays)) restDays = x.restDays.filter(isDate)
    // Done or skipped both count, as in Larkspur Lifts's own "next step". Newest only: older days are never read.
    if (Array.isArray(x.atomic)) rampTicks = x.atomic.filter((t: any) => t?.kind === 'ramp' && isDate(t.iso) && typeof t.label === 'string').map((t: any) => ({ iso: t.iso, label: t.label })).slice(-50)
  } catch { /* none */ }
  let names = new Map<string, string>()
  try { names = exerciseNames() } catch { /* names fall back to the ids */ }
  // When his phone last reached Larkspur Lifts's server: the newest of his rows. Health Connect imports count here, they are still a sync.
  const stamps = [...allEntries, ...rows(stepsOut), ...rows(telemetryOut)].filter((r) => r.userId === userId).map((r) => r._creationTime)
    .concat(s?.updatedAt).filter((t): t is number => typeof t === 'number' && t > 0 && t < 8.64e15)
  const lastSync = stamps.length ? new Date(stamps.reduce((a, b) => Math.max(a, b))).toISOString() : null
  return { days, restDays, weekTarget, rampSteps, rampTicks, at: nowIso, lastSync, sessions: gymSessions(entries.filter((e) => e.userId === userId && !e.skipped), names) }
}

export function saveGym(db: DatabaseSync, g: GymState): void {
  db.prepare("INSERT INTO settings (key, value) VALUES ('gym_state', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(g))
}

function readRaw(db: DatabaseSync): GymState | null {
  const r = db.prepare("SELECT value FROM settings WHERE key = 'gym_state'").get() as { value: string } | undefined
  try {
    if (!r) return null
    const g = { rampSteps: [], rampTicks: [], sessions: [], lastSync: null, ...JSON.parse(r.value) } as GymState // state saved before ramp steps existed has none
    g.sessions = g.sessions.map((x: Partial<GymSession> & { start: string; end: string }) => ({ exercises: [], dayId: null, mets: METS_DEFAULT, ...x })) // and before the sets were kept
    return g
  } catch { return null }
}

// Larkspur Lifts's state plus any workout he told Hub about on a day Larkspur Lifts has no session. A real session replaces the told one.
export function readGym(db: DatabaseSync): GymState | null {
  const g = readRaw(db)
  if (!g) return null
  const real = new Set<string>(g.days)
  for (const s of g.sessions) for (const d of [dayOrNull(s.start), dayOrNull(s.end)]) if (d) real.add(d)
  const told: string[] = [], extra: GymSession[] = []
  for (const r of db.prepare("SELECT name, at FROM logs WHERE kind = 'habit' ORDER BY at, id").all() as { name: string; at: string }[]) {
    if (!Number.isFinite(Date.parse(r.at)) || !isToldWorkout(r.name)) continue
    const day = toldDayOf(r.at)
    if (real.has(day) || told.includes(day)) continue
    const at = Date.parse(r.at)
    const end = day === localDay(r.at) ? at : Date.parse(londonToUtc(day, '23:59')) // told after midnight: 23:59 the day before (DST-safe)
    told.push(day)
    extra.push({ start: new Date(end - DEFAULT_SESSION_MS).toISOString(), end: new Date(end).toISOString(), dayId: null, exercises: [], mets: METS_DEFAULT, source: 'told' })
  }
  if (!told.length) return { ...g, told }
  return { ...g, days: [...g.days, ...told].sort(), sessions: [...g.sessions, ...extra].sort((x, y) => x.start.localeCompare(y.start)), told }
}

// Tomorrow is a gym day when he did not train today (a rest day between sessions), it isn't a rest day,
// and this week's target isn't met yet (a new week starting tomorrow resets the count).
export function gymTomorrow(g: GymState, day: string): boolean {
  const tomorrow = addDays(day, 1)
  if (g.days.includes(day) || g.restDays.includes(tomorrow)) return false
  const monday = mondayOf(tomorrow)
  const done = g.days.filter((d) => d >= monday && d <= day).length
  return done < g.weekTarget
}

// A tight week: the sessions still owed (target minus days trained from Monday through `doneThrough`) are at least the days left from `from` to Sunday,
// so every remaining day has to be a session. Used to decide when the morning ramp and the evening "get it in" nudge are worth saying.
export function weekTight(g: GymState, from: string, doneThrough: string): boolean {
  const done = g.days.filter((d) => d >= mondayOf(from) && d <= doneThrough).length
  const daysLeft = 7 - ((new Date(`${from}T00:00:00Z`).getUTCDay() + 6) % 7)
  const owed = g.weekTarget - done
  return owed > 0 && owed >= daysLeft
}

export const trainedOn = (g: GymState, day: string): boolean => g.days.includes(day)

// For Lily: what he lifted that day, as lines she can read back ("12×40kg e3").
export function gymToday(db: DatabaseSync, day: string): { exercise: string; sets: string }[] {
  return (readGym(db)?.sessions ?? []).filter((x) => localDay(x.start) === day).flatMap((x) => x.exercises.map((e) => ({
    exercise: e.name,
    sets: e.sets.map((s) => `${s.r}×${s.w > 0 ? `${s.w}kg` : 'bodyweight/band'}${s.e === null ? '' : ` e${s.e}`}`).join(', '),
  })))
}

const syncFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
export const fmtSync = (iso: string): string => { const p = Object.fromEntries(syncFmt.formatToParts(new Date(iso)).map((x) => [x.type, x.value])); return `${p.weekday} ${p.day} ${p.month}, ${p.hour}:${p.minute}` }
export const SIGN_IN_STEP = 'Open your gym app, then the You tab: if it says "Only on this phone", sign in.'
export const FRESH_PULL_MS = 90 * 60_000 // the pull is hourly
export const SILENCE_MS = 72 * 3_600_000 // his normal gaps run to 49 h
const fresh = (g: GymState, nowIso: string): boolean => { const age = Date.parse(nowIso) - Date.parse(g.at); return Number.isFinite(age) && Math.abs(age) <= FRESH_PULL_MS } // a pull this message started is stamped after its time
const setting = (db: DatabaseSync, key: string): string => (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? ''
const setSetting = (db: DatabaseSync, key: string, value: string): void => { db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value) }

// Mismatch, not age: he told Hub he trained on `day`, a fresh pull has no session for it, and nothing from his phone reached Larkspur Lifts that day.
export function syncWarning(g: GymState, day: string, nowIso: string): string | null {
  if (!g.told?.includes(day) || !g.lastSync || !fresh(g, nowIso) || localDay(g.lastSync) >= day) return null
  return `Your gym app last synced ${fmtSync(g.lastSync)}. ${SIGN_IN_STEP}`
}

// What Lily adds while a told workout stands in. onlyWarn (meal lines): only the sign-in warning, once per told day.
export function toldNote(db: DatabaseSync, nowIso: string, o: { onlyWarn?: boolean } = {}): string | null {
  const g = readGym(db), day = toldDayOf(nowIso)
  if (!g?.told?.includes(day)) return null
  const warn = syncWarning(g, day, nowIso)
  if (o.onlyWarn && (!warn || setting(db, 'gym_sync_warned') === day)) return null
  if (warn) setSetting(db, 'gym_sync_warned', day)
  return [`Counted ${day === localDay(nowIso) ? 'today' : 'yesterday'} as a gym day from what you told me.`, warn].filter(Boolean).join(' ')
}

export const silenceText = (lastSync: string): string => `Your gym app has sent nothing since ${fmtSync(lastSync)}. ${SIGN_IN_STEP}`
// Backstop: one message per silence of 72 h or more, in waking hours. Marked after the send, so a failed send retries.
export async function gymSilenceTick(db: DatabaseSync, nowIso: string, send: (text: string) => Promise<unknown>): Promise<void> {
  const g = readRaw(db), min = londonMinuteOfDay(nowIso)
  if (!g?.lastSync || !fresh(g, nowIso) || min < 8 * 60 || min >= 22 * 60) return
  if (Date.parse(nowIso) - Date.parse(g.lastSync) < SILENCE_MS || setting(db, 'gym_silence_warned') === g.lastSync) return
  await send(silenceText(g.lastSync))
  setSetting(db, 'gym_silence_warned', g.lastSync)
}
