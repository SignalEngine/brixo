import { laptopSetupScript } from './laptop.js'
import { forwardedIp, type Header } from './voiceRelay.js'
import { FEATURE_NAME, featureOn, featuresOn, offReply, routeFeature, shippedFeatures } from './features.js'
import { picturesLeft, smallCopy, sniffImage } from './artDraw.js'
import { foodLine } from './foodLine.js'
import { kitchenAdd, kitchenList, shoppingAdd, shoppingBought, shoppingList } from './foods.js'
import { WEEKLY_UNITS, drinkDaysThisWeek, unitsThisWeek } from './alcohol.js'
import { kcalTarget, fuelWeek, GOALS } from './kcal.js'
import { randomUUID } from 'node:crypto'
import { copyFileSync, createReadStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, extname, isAbsolute, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import type { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { Hono } from 'hono'
import { BUILD_ASK_TIME, currentBuildAsk } from './buildTime.js'
import { pcSave, pcState } from './track.js'
import { pcSetupScript } from './pc.js'
import { bodyLimit } from 'hono/body-limit'
import { normalizeActions, type Ai, type Entry, type Meal } from './ai.js'
import { BlockRunning, FunExhausted, breakItem, funLeft, funUsed, nextUp, runningBlock, startBlock, startError, startFun, stopBlock } from './blocks.js'
import { gameSync } from './game/sync.js'
import { gameSheet } from './game/sheet.js'
import { equip, isSlot, ownedTitles } from './game/gear.js'
import { classOf } from './game/klass.js'
import { ensurePortrait, fileOf, getLook } from './game/portrait.js'
import { memoryFile } from './game/memories.js'
import { restToday } from './game/rest.js'
import { neverQuest, pickQuestById, skipQuest } from './game/quests.js'
import { addTreat, claimTreat, removeTreat } from './game/shop.js'
import { markSeen, unseenGains } from './game/ledger.js'
import { awardXp, blocksOn, laneMinutes, levelFor, laneTargets, localDay, streak, totalXp, weekMinutes, weekStrip } from './day.js'
import { addItem, deleteItem, getItem, itemByLog, latest, search, setItemSummary, updateItemText } from './brain.js'
import type { Announce, Say } from './announce.js'
import { addTurn, allMemory, chatTurns, deleteMemory, recentTurns, type TurnMedia } from './turns.js'
import { replySeen } from './timing.js'
import { checkDoc, docText, saveDoc } from './docs.js'
import { liveAgents, closePaneOf, lilySessions, startingNames, recentPhotoPaths, startSession, tellPane, safeErr, type Exec, type StackDeps } from './stack.js'
import { creatingJudgment, enrichLink, ingestDoc, ingestPhoto, ingestPhotos, ingestText, loggedPast, londonNow, noteWithItem, removeEntry, removeLog, resolveEntries, untranscribedNote, type IngestDeps } from './ingest.js'
import { APP_URL, BREAKDOWN_FAILED, CantBreakDown, breakDown, pickFromChat, setNudge } from './focus.js'
import { correct, getJudgment } from './learn.js'
import { isDay, addReminder, dropReminder, undropReminder, getReminder, londonToUtc, londonWall, nextDue, repeatDays, updateReminder, upcoming, inMonth, isMonth } from './reminders.js'
import { saveStress, stressDay, stressSummary } from './stress.js'
import { saveWatchKcal } from './night.js'
import { upsertSteps } from './steps.js'
import { energyOn, energyValue, isEnergy } from './energy.js'
import { SlopInputError, type SlopCheck } from './slop.js'
import { calendarAddFor, calendarChangeFor } from './calendar.js'
import { createHoover, HooverTrial, type Hoover } from './hoover.js'
import { createHeater, type Heater } from './heater.js'
import { COLOURS, createGovee, type Govee } from './govee.js'
import { createSpotify, type Spotify, type SpotifyCode } from './spotify.js'
import { createUber, UberError, type Uber } from './ubereats.js'
import type { MailService } from './mail/index.js'
import { MailError, RELABEL_ACTIONS } from './mail/sync.js'
import type { MailAction } from './mail/triage.js'
import { importRecaps, researchTask, scrapePages } from './bookFill.js'
import { importResearch, wholeBookTask, researchFilePath, markStarted } from './bookResearch.js'
import { catchUpFor } from './briefs.js'
import { characterId, portraitOf, portraitsOutdated } from './bookArt.js'
import { bookMemory, addNote, setPlace, chapterNum, pageNum, undoOrder } from './bookMemory.js'
import { historyOn } from './history.js'
import { bookRow, pagesPerHour, readingOn, sessionOf, startRead, stopRead } from './readingDays.js'
import { BOOK_FORMATS, BOOK_STATUSES, addBook, isBookFormat, isBookStatus, listBooks, setBookFormat, setBookStatus } from './books.js'
import { addDaily, dailiesToday, listDailies, parseDays, removeDaily, toggleTick, updateDaily } from './dailies.js'
import { MORNING_DEFAULTS } from './morning.js'
import { EVENING_DEFAULTS, eveningNote, leftToday, proteinTarget, proteinToday } from './evening.js'
import { isReadingFormat, isReadingMinutes, logReading, readingTotals } from './reading.js'
import { buttonFeature, runProposalAsync } from './proposals.js'
import { latestReview, writeReview } from './review.js'
import { bodyToday, PROGRESS_NAME, progressNames, sleepRegularity } from './body.js'
import { dayShape, exerciseOn, healthStatus, napMinutes, nightDetail, nightSummary } from './night.js'
import { askCinemaCheck, readCinema } from './cinema.js'
import { checkSpa, readSpa } from './spa.js'
import { PinLimit, createStore } from './store.js'
import { listRoutines, stepWords } from './routines.js'
import { listAllow, setAllowAll, deleteRule } from './laptopAllow.js'
import { kcalToday, todayTasks } from './todayParts.js'
import type { Lane, LogKind, Side, Task } from './types.js'
import type { Voice } from './voices.js'
import { opusDemoToOgg } from './opusDemo.js'
import { fastDrinkWarn, logWater, waterLine, waterNudgeDefault, waterToday } from './water.js'
import { addRussianRoutes, type RussianApiDeps } from './russianApi.js'
import { addLearnRoutes, type LearnApiDeps } from './learnApi.js'
import { VOICE_MOODS } from './voiceMood.js'
import type { PartJobs, R as PartR } from './partJobs.js'
import { BUBBLE_SWITCH_DEFAULTS, bubbleKeyStates, bubbleOpen, bubbleSwitchDefault, queueAppCard, type BubbleSwitch } from './bubbles.js'

const SETTING_DEFAULTS: Record<string, string> = { focus_min: '20', break_min: '5', nudge: 'on', voice: 'on', voice_id: '', assistant_name: 'Brixo', nudge_time: '10:30', pick_time: '08:30', goal_kg_week: '0.5', fun_min_day: '60', client_min: '240', own_min: '120', build_ask_time: BUILD_ASK_TIME, water_goal_ml: '2000', water_glass_ml: '300', water_nudge: 'on', ...BUBBLE_SWITCH_DEFAULTS, bubbles: 'on', bubble_beep: 'on', bubble_comments: 'on', water_adapt: 'on', water_limit_ml: '', winddown_on: '1', brixo_mood: 'normal', owner_name: '', ...EVENING_DEFAULTS, ...MORNING_DEFAULTS }
// His look: stored only once chosen (the phone's cached copy seeds the server the first time), so GET leaves them out until then.
export const ACCENTS = ['teal', 'blue', 'purple', 'pink', 'lime', 'red', 'yellow', 'white'] as const
const LOOK_SETTINGS = new Set(['accent', 'body'])
const MINUTES = new Set(['focus_min', 'break_min'])
// after = the stored names with this request's body on top: the two names are checked as they will be saved.
const settingError = (k: string, v: unknown, after: Record<string, unknown>): string | null => {
  if (MINUTES.has(k)) { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 180 ? null : `${k} must be a whole number of minutes, 1-180` }
  if (k === 'fun_min_day') { const n = Number(v); return typeof v !== 'object' && String(v).trim() !== '' && Number.isInteger(n) && n >= 5 && n <= 480 ? null : 'fun_min_day must be a whole number of minutes, 5-480' }
  if (k === 'client_min' || k === 'own_min') { const n = Number(v); return typeof v !== 'object' && String(v).trim() !== '' && Number.isInteger(n) && n >= 0 && n <= 600 ? null : `${k} must be a whole number of minutes, 0-600` }
  if (k === 'protein_g_per_kg') { const n = Number(v); return typeof v !== 'object' && String(v).trim() !== '' && n >= 0.5 && n <= 3.5 ? null : 'protein_g_per_kg must be a number from 0.5 to 3.5' }
  if (k === 'voice_id') return typeof v === 'string' && /^[A-Za-z0-9]{10,40}$/.test(v) ? null : 'voice_id must be an ElevenLabs voice id'
  if (k === 'brixo_mood') return (VOICE_MOODS as readonly string[]).includes(v as string) ? null : `brixo_mood must be one of ${VOICE_MOODS.join(', ')}`
  if (k === 'accent') return (ACCENTS as readonly string[]).includes(v as string) ? null : `accent must be one of ${ACCENTS.join(', ')}`
  if (k === 'body') return v === 'black' || v === 'white' ? null : 'body must be black or white'
  if (k === 'voice') return v === 'on' || v === 'off' ? null : 'voice must be on or off'
  if (k === 'assistant_name') return typeof v === 'string' && /^\p{L}(?:[\p{L}\p{M} '-]{0,10}[\p{L}\p{M}])?$/u.test(v) && v.toLowerCase() !== 'you' && v.toLowerCase() !== String(after.owner_name).trim().toLowerCase() ? null : 'name must be 1-12 letters, and not your own name' // goes into the talk prompt and the bye word; Robin and You are speaker labels
  if (k === 'owner_name') {
    if (typeof v !== 'string' || v.length > 36 || /[\p{Cc}"\\]/u.test(v)) return 'owner name: up to 36 characters, no quotes or backslashes' // goes into every prompt; the PUT trims it first; '' = not set. 36: "Hi, <name>" fits the 40-char desk caption
    const n = v.toLowerCase() // 'brixo' is the timeline label
    return n && (n === 'brixo' || n === String(after.assistant_name).trim().toLowerCase()) ? "owner name: not the assistant's name or Brixo" : null
  }
  if (k === 'morning_on') return v === 'on' || v === 'off' ? null : 'morning_on must be on or off'
  if (k === 'nudge') return v === 'on' || v === 'off' ? null : 'nudge must be on or off'
  if (k === 'winddown_on') return v === '1' || v === '0' ? null : 'winddown_on must be 1 or 0'
  if (k === 'water_adapt') return v === 'on' || v === 'off' ? null : 'water_adapt must be on or off'
  if (k === 'water_limit_ml') { const n = Number(v); return v === '' || (typeof v !== 'object' && String(v).trim() !== '' && Number.isInteger(n) && n >= 500 && n <= 6000) ? null : 'water_limit_ml must be empty or a whole number of ml, 500-6000' }
  if (k === 'water_nudge' || k === 'bubbles' || k === 'bubble_beep' || k === 'bubble_comments' || k in BUBBLE_SWITCH_DEFAULTS) return v === 'on' || v === 'off' ? null : `${k} must be on or off`
  if (k === 'water_goal_ml' || k === 'water_glass_ml') { const [lo, hi] = k === 'water_goal_ml' ? [500, 6000] : [50, 1500]; const n = Number(v); return typeof v !== 'object' && String(v).trim() !== '' && Number.isInteger(n) && n >= lo && n <= hi ? null : `${k} must be a whole number of ml, ${lo}-${hi}` }
  if (k === 'goal_kg_week') return (GOALS as readonly string[]).includes(String(v)) ? null : 'goal must be 0, 0.25, 0.5 or 0.7 kg a week'
  return typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? null : `${k} must be a time like 09:30`
}

const isSide = (v: unknown): v is Side => v === 'work' || v === 'life'
const isLane = (v: unknown): v is Exclude<Lane, null> => v === 'client' || v === 'own'

// Every route of deskApi.ts, deskMicTest.ts and deskWakeClips.ts lives under this prefix.
export const DESK_PREFIXES = ['/api/desk/']
const HUB_ROOT = fileURLToPath(new URL('..', import.meta.url))
// audio/x-opus-demo: the Zepp watch Recorder's bare Opus packets, wrapped into Ogg before saving
export const AUDIO_EXT: Record<string, string> = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/x-opus-demo': 'ogg' }
const LOG_KINDS: LogKind[] = ['meal', 'metric', 'habit', 'note']

export const mediaKind = (name: string): 'photo' | 'video' | 'doc' => /\.(jpe?g|png|webp)$/i.test(name) ? 'photo' : /\.(mp4|webm|mov)$/i.test(name) ? 'video' : 'doc'
export type SayExtra = { link?: string; file?: string }
export const SAY_FILE_MAX = 50 * 1024 * 1024

export interface ApiDeps extends IngestDeps {
  russian?: RussianApiDeps // saved Russian clips; absent = no audio, no top-up
  learn?: LearnApiDeps
  ai?: Ai
  onOwnerChange?: () => void // a saved new owner_name: drop anything warmed on the old one
  mail?: MailService
  slop?: SlopCheck
  announce?: Announce // Lily's voice on the phone; watch Talk asks for it with ?speak=1
  voices?: { list(): Promise<Voice[]>; current(): string } // Settings' voice picker: ElevenLabs voices and the one in use
  voiceSample?: (voiceId: string) => Promise<Buffer | null> // the picker's Play: the test line through the real model; null = no voice (no key, cap)
  say?: Say // the app's Hear it button: Lily's reply as an audio clip
  partJobs?: PartJobs // the 3D-print design jobs; absent = the /api/part-jobs routes answer 503
  deskAsked?: () => void // the desk page asked for a call: only then may he promise one (partCall.ts)
  stack?: Pick<StackDeps, 'exec' | 'fallback'> // stack control (start/tell/list Claude sessions); absent = off
  stackCallers?: StackCallers // HUB_OWNER_LOGIN set: the owner is that tailscale login + source IP. Absent (a plain install): the pairing code is the owner
  paired?: (c: any) => boolean // the phone's pairing code (Bearer, or the cookie from the Hub's own page). With no stackCallers it IS the owner (stackAllowed); with stackCallers it opens every /api route except the owner-only ones
  rootPeer?: (c: any) => boolean // the TCP peer on loopback is a root process (tailscale serve, hub say); absent = nobody
  push?: (text: string) => Promise<unknown> // launch-failure notices from app-started sessions: into the chat
  telegramOut?: () => boolean // false: hub say goes only to the app's chat and the phone
  appAlert?: (text: string) => Promise<void> // hub say --app-only: phone alert that opens the chat, ignores the voice setting, throws when not accepted
  appAlertReady?: () => boolean // false = nothing can take an alert now; read per call, so a phone that turns alerts on needs no restart
  tell?: (text: string, o?: SayExtra) => Promise<unknown> // a line to Telegram (with an Open link and/or a file for hub say): hub say, and launch-failure notices
  transcribe?: (path: string) => Promise<string>
  hoover?: Hoover // test seam; default is the real robot
  heater?: Heater // test seam; default is the real panel heaters
  spotify?: Spotify // test seam; default reads SPOTIFY_CLIENT_ID and hub/data/spotify-token.json
  govee?: Govee // test seam; default reads GOVEE_API_KEY
  uber?: Uber // test seam; default reads UBER_COOKIE
  pcKey?: string // PC_KEY, written into the Surface setup script; absent = 503 for that download
  laptopKey?: string
  laptopOnline?: () => boolean
  laptopCode?: () => string | null // a new one-use setup code for `hub laptop`; null = no link key
  telegramSet?: boolean // a Telegram bot is set up: the permissions card may name it
  chatKey?: (data: string) => Promise<void> // runs a button from a chat turn as a Telegram tap would, recording her answer; absent = 503
  fetch?: typeof fetch // test seam for Deepgram
  scrapeEnv?: Record<string, string | undefined> // FIRECRAWL_URL + FIRECRAWL_KEY for Fill from web; default process.env. Test seam.
  scrapeFetch?: typeof fetch // test seam for the Firecrawl calls
  // Test seams: where app photos / voice notes are written.
  photosDir?: string
  progressDir?: string // private progress photos; default hub/data/progress
  voicesDir?: string
  docsRoot?: string // documents are saved under <docsRoot>/data/docs and relative media paths resolve against it; default the hub folder
  appUrl?: string // configured Hub origin; test seam for host and setup script checks
}

const blank = { value: null, unit: null, kcal: null, proteinG: null, carbsG: null, fatG: null, alcoholUnits: null, photoPath: null }
const optNum = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export type StackCallers = { login: string; ips: string[] }
// Shown as is under the comic, redo, style and redraw buttons when the tap isn't from Robin's own phone.
const PROGRESS_OWNER_ONLY = 'Progress photos can only be used from your own phone.'
const ART_OWNER_ONLY = 'Pictures can only be started from your own phone.'
const OWNER_ONLY = 'Hub only works from your own phone or PC.'

// Reaching the API proves only tailnet access (his TV is on it too): the tailscale login header and the real source IP must both match, and the peer must be root.
export const stackCallerAllowed = (header: Header, rootPeer: boolean, callers: StackCallers | undefined) =>
  !!callers && rootPeer && header('tailscale-user-login') === callers.login && callers.ips.includes(forwardedIp(header))

// THE owner rule, one place (api.ts stackAllowed and the /oauth gate in server.ts). HUB_OWNER_LOGIN set: the login + IP rule above, unchanged.
// Not set (a plain install, no tailscale login to check): the pairing code is the owner. A same-user process on loopback is NOT (peerUid stays root-only).
export const stackAllowedBy = (header: Header, rootPeer: boolean, callers: StackCallers | undefined, paired: boolean) =>
  callers ? stackCallerAllowed(header, rootPeer, callers) : paired

// The two sign-in redirects come back from Google/Spotify with no Bearer and no Strict cookie. With no HUB_OWNER_LOGIN they pass the owner gate and
// each checks its own one-use state. With it set they stay gated as before.
// A switched-off feature has no routes (ROUTE_FEATURE). Used on /api/* here and on /ingest/* and /mcp/* in server.ts.
export const featureGate = async (c: { req: { path: string }; json: (b: unknown, s: 404) => Response }, next: () => Promise<void>) => {
  const f = routeFeature(c.req.path)
  return f && !featureOn(f) ? c.json({ error: offReply(f) }, 404) : next()
}

export const signInCallback = (method: string, path: string, callers: StackCallers | undefined) =>
  !callers && method === 'GET' && (path === '/oauth/google/callback' || path === '/api/spotify/callback')

// Writes that leave the Hub (mail, calendar, art spend): a paired phone is refused at the global gate unless it is the owner (stackAllowed), one rule for all of them.
const OWNER_ONLY_WRITE = /^\/api\/(mail(\/|$)|events$|cinema\/booked$|russian\/(story|picture)$|learn\/(start|retry|voice|change|ask|for)$)/
export const ownerOnlyWrite = (method: string, path: string) =>
  ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && OWNER_ONLY_WRITE.test(path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path)

export function createApi(db: DatabaseSync, deps: ApiDeps = {}) {
  const store = createStore(db)
  const { ai, transcribe } = deps
  // allowStack is true only on the two direct capture routes below (Robin's own text and voice).
  const hoover = deps.hoover ?? createHoover()
  const heater = deps.heater ?? createHeater()
  const spotify = deps.spotify ?? createSpotify()
  const govee = deps.govee ?? createGovee()
  const uber = deps.uber ?? createUber()
  const ingestDeps: IngestDeps = { partJobs: deps.partJobs, hoover, heater, spotify, govee, uber, fetchPage: deps.fetchPage, onBackground: deps.onBackground, stack: deps.stack && { ...deps.stack, send: deps.push ?? deps.tell, announce: deps.announce }, bookAdded: deps.bookAdded, refreshHealth: deps.refreshHealth, refreshGym: deps.refreshGym, calendarAdd: calendarAddFor(deps.mail), calendarChange: calendarChangeFor(deps.mail), calendarEvents: deps.mail ? (a, b) => deps.mail!.events(a, b) : undefined, openMail: deps.mail ? (at) => deps.mail!.openMail(at) : undefined, art: deps.art, briefWriter: deps.briefWriter, engines: deps.engines }
  // Reaching this API proves only tailnet access, and his TV is on the tailnet too. tailscale serve overwrites the login header
  // and appends the real source IP to x-forwarded-for, so both must match. Hub binds loopback, and non-root users on this box could forge them, so the peer must be root too.
  // A calendar move/delete key or a mail draft: owner only, like the stack (reaching the API proves only tailnet access).
  const ownerProposal = (id: number) => Number.isInteger(id) && /^(cal_|mail_draft)/.test((db.prepare("SELECT json_extract(action, '$.type') t FROM proposals WHERE id = ?").get(id) as { t: string } | undefined)?.t ?? '')
  const stackAllowed = (c: { req: { header: (n: string) => string | undefined } }) =>
    stackAllowedBy((n) => c.req.header(n), !!deps.rootPeer?.(c), deps.stackCallers, !!deps.paired?.(c))
  // /api/say, /recaps, /book-research: a root process on this box with no proxy header (hub say, a research session), or the owner.
  const boxOnly = (c: Parameters<typeof stackAllowed>[0]) => stackAllowed(c) || (!!deps.rootPeer?.(c) && !c.req.header('x-forwarded-for'))
  const callerIp = (c: { req: { header: (n: string) => string | undefined } }) => forwardedIp((n) => c.req.header(n))
  const direct = (c: Parameters<typeof stackAllowed>[0]): IngestDeps => ({ ...ingestDeps, allowStack: stackAllowed(c), source: 'app' })
  const photosDir = deps.photosDir ?? join(HUB_ROOT, 'data/photos')
  const progressDir = deps.progressDir ?? join(HUB_ROOT, 'data/progress')
  const voicesDir = deps.voicesDir ?? join(HUB_ROOT, 'data/voices')
  const dataRoot = deps.docsRoot ?? HUB_ROOT
  const app = new Hono()
  const bad = (c: { json: (b: unknown, s: 400) => Response }, error: string) => c.json({ error }, 400)
  const body = async (c: { req: { json: () => Promise<any> } }) => (await c.req.json().catch(() => null)) ?? {}

  // CSRF: tailnet-only is not enough, any site Robin opens could post a form here. A cross-site
  // fetch can't send application/json without a preflight we never answer, and browsers mark
  // cross-site requests in sec-fetch-site.
  // DNS rebinding: a page on attacker.example can re-point its name at 127.0.0.1, so only our own names are served.
  const appUrl = deps.appUrl ?? APP_URL
  const appOrigin = new URL(appUrl).origin
  const appHost = new URL(appOrigin).hostname
  app.use('/api/*', async (c, next) => {
    const host = new URL(c.req.url).hostname
    // A paired request (Bearer, or the own-origin cookie) cannot come from a rebinding page: the attacker has no code. Only the host name is skipped.
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== appHost && !deps.paired?.(c)) return c.json({ error: 'forbidden' }, 403)
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      const site = c.req.header('sec-fetch-site')
      if (!(c.req.header('content-type') ?? '').startsWith('application/json') || (site && site !== 'same-origin' && site !== 'none')) {
        return c.json({ error: 'forbidden' }, 403)
      }
    }
    await next()
  })
  // Owner only, every route: a root process on the box (hub CLI, cron) with no proxy header, or Robin's own devices via tailscale serve.
  // No rootPeer dep (unit tests) = gate off; server.ts always passes it.
  if (deps.rootPeer) app.use('/api/*', async (c, next) => {
    if (signInCallback(c.req.method, c.req.path, deps.stackCallers)) return next() // the host-name check above already ran; the callback checks its own state
    if (deps.paired?.(c)) { // a paired phone is the owner's phone, except for the external writes (his calendar, Gmail, art spend)
      if (ownerOnlyWrite(c.req.method, c.req.path) && !stackAllowed(c)) return c.json({ error: OWNER_ONLY }, 403)
      return next()
    }
    if (!deps.rootPeer!(c) || (c.req.header('x-forwarded-for') !== undefined && !stackAllowed(c))) return c.json({ error: OWNER_ONLY }, 403)
    await next()
  })
  // A switched-off feature has no routes: one table (ROUTE_FEATURE), after the owner check so a stranger still gets 403.
  app.use('/api/*', featureGate)
  addRussianRoutes(app, db, deps.russian)
  if (deps.learn) addLearnRoutes(app, db, deps.learn)

  // ---- Game (src/game): the sheet, unseen gains, and `gains` on every route that can award ----
  // A route that can award adds the rows its own request created to its JSON as `gains`, marked seen at once (the app plays them now).
  const GAIN_ROUTES = [/^\/api\/tasks\/\d+\/done$/, /^\/api\/tasks\/\d+$/, /^\/api\/blocks\/\d+\/stop$/, /^\/api\/blocks\/past$/, /^\/api\/logs$/, /^\/api\/capture$/, /^\/api\/capture\/(photo|voice)$/, /^\/api\/proposals\/[^/]+\/run$/, /^\/api\/dailies\/\d+\/tick$/, /^\/api\/mail\/\d+\/(done|relabel)$/]
  const syncGame = () => { try { gameSync(db, new Date().toISOString()) } catch (e) { console.error('game sync error', safeErr(e)) } }
  app.use('/api/*', async (c, next) => {
    if ((c.req.method !== 'POST' && c.req.method !== 'PATCH') || !GAIN_ROUTES.some((r) => r.test(c.req.path))) return next()
    const before = (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM xp_events').get() as { n: number }).n
    await next()
    if (c.res.status >= 300 || !(c.res.headers.get('content-type') ?? '').includes('json')) return
    const data = await c.res.clone().json().catch(() => null)
    if (!data || typeof data !== 'object' || Array.isArray(data)) return
    syncGame()
    const gains = unseenGains(db, 500).filter((g) => g.id > before)
    const headers = new Headers(c.res.headers); headers.delete('content-length')
    c.res = new Response(JSON.stringify({ ...data, gains }), { status: c.res.status, headers })
  })
  app.get('/api/game', (c) => { syncGame(); return c.json(gameSheet(db, new Date().toISOString(), deps.engines)) })
  app.get('/api/game/portrait/:file', (c) => {
    const m = /^([0-9a-f]{12})\.jpg$/.exec(c.req.param('file'))
    if (!m) return c.json({ error: 'not found' }, 404)
    const file = fileOf(m[1])
    try { if (!statSync(file).isFile()) throw new Error('not a file') } catch { return c.json({ error: 'not found' }, 404) }
    return new Response(readFileSync(file), { headers: { 'Content-Type': sniffImage(file) ?? 'image/jpeg', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=31536000, immutable' } })
  })
  app.get('/api/game/memory/:file', (c) => {
    const m = /^(\d+)\.jpg$/.exec(c.req.param('file'))
    if (!m) return c.json({ error: 'not found' }, 404)
    const file = memoryFile(Number(m[1]))
    try { if (!statSync(file).isFile()) throw new Error('not a file') } catch { return c.json({ error: 'not found' }, 404) }
    return new Response(readFileSync(file), { headers: { 'Content-Type': sniffImage(file) ?? 'image/jpeg', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=31536000, immutable' } })
  })
  app.post('/api/game/portrait', (c) => {
    if (!stackAllowed(c)) return c.json({ error: ART_OWNER_ONLY }, 403) // drawing spends his daily picture cap: owner only
    if (!deps.engines) return c.json({ error: 'pictures are off' }, 503)
    if (!getLook(store)) return bad(c, 'no look set')
    void ensurePortrait(db, store, deps.engines, new Date().toISOString(), { again: true }).catch(() => {})
    return c.json({ ok: true }, 202)
  })
  // Gear changes the portrait prompt, so a change can start a draw on the next sheet fetch: owner only, like a redraw.
  app.post('/api/game/gear', async (c) => {
    if (!stackAllowed(c)) return c.json({ error: ART_OWNER_ONLY }, 403)
    const b = await body(c)
    if (!isSlot(b.slot) || !(b.item === null || typeof b.item === 'string') || !equip(db, store, b.slot, b.item)) return bad(c, 'slot and an owned item for it (or null for none) are required')
    return c.json({ ok: true })
  })
  app.post('/api/game/title', async (c) => {
    if (!stackAllowed(c)) return c.json({ error: ART_OWNER_ONLY }, 403)
    const b = await body(c)
    if (typeof b.title !== 'string' || !ownedTitles(db, classOf(db).name).includes(b.title)) return bad(c, 'an owned title is required')
    store.setSetting('game_title', b.title)
    return c.json({ ok: true })
  })
  app.get('/api/game/gains', (c) => { syncGame(); return c.json({ gains: unseenGains(db, 50) }) })
  app.post('/api/game/gains/seen', async (c) => {
    const ids = (await body(c)).ids
    if (!Array.isArray(ids) || ids.length > 500 || !ids.every((i) => Number.isInteger(i))) return bad(c, 'ids must be a list of integers')
    markSeen(db, ids)
    return c.body(null, 204)
  })
  app.post('/api/game/treats', async (c) => {
    const b = await body(c)
    const t = typeof b.title === 'string' && typeof b.price === 'number' ? addTreat(db, b.title, b.price, new Date().toISOString()) : null
    return t ? c.json(t, 201) : bad(c, 'title (1-60 characters) and price (1-100000 gold) are required')
  })
  app.delete('/api/game/treats/:id', (c) => (removeTreat(db, Number(c.req.param('id'))) ? c.json({ ok: true }) : c.json({ error: 'not found' }, 404)))
  app.post('/api/game/treats/:id/claim', (c) => {
    const r = claimTreat(db, Number(c.req.param('id')), new Date().toISOString())
    return !r ? c.json({ error: 'not found' }, 404) : r.ok ? c.json(r) : c.json({ short: r.short }, 409)
  })
  app.post('/api/game/quests/:id/:do', (c) => {
    const id = Number(c.req.param('id')), act = c.req.param('do')
    if (act !== 'pick' && act !== 'skip' && act !== 'never') return c.json({ error: 'not found' }, 404)
    const ok = act === 'pick' ? pickQuestById(db, id) !== null : act === 'never' ? neverQuest(db, id) : skipQuest(db, id)
    return ok ? c.json({ ok: true }) : c.json({ error: 'quest not found, or already finished' }, 404)
  })
  app.post('/api/game/rest', (c) => {
    const gains = restToday(db, new Date().toISOString())
    return c.json({ gains })
  })

  // Last 5 distinct habit names from the past 30 days, most recent first.
  const recentHabits = (nowIso: string): string[] => {
    const since = new Date(Date.parse(nowIso) - 30 * 86_400_000).toISOString()
    const rows = db.prepare("SELECT name FROM logs WHERE kind = 'habit' AND at >= ? ORDER BY at DESC, id DESC").all(since) as { name: string }[]
    return [...new Set(rows.map((r) => r.name))].slice(0, 5)
  }

  const funStatus = (now: string) => {
    const day = localDay(now)
    const run = runningBlock(db)
    return { allowance: Number(store.getSetting('fun_min_day', '60')), used: funUsed(db, day, now), left: funLeft(db, day, now), running: run?.lane === 'fun' ? run : null }
  }

  // Life only: the evening note, today's dailies, protein and reading.
  const lifeEvening = (now: string, day: string) => {
    const target = proteinTarget(db, day)
    const totals = readingTotals(db, day)
    return {
      evening: eveningNote(db, now),
      dailies: dailiesToday(db, now),
      dailiesTotal: listDailies(db).length,
      protein: target === null ? null : { eaten: proteinToday(db, day), target },
      reading: { todayMin: totals.today, yesterdayMin: totals.yesterday, weekMin: totals.week, current: listBooks(db).filter((b) => b.status === 'reading').map((b) => ({ id: b.id, title: b.title, author: b.author })) },
    }
  }

  const lifeNight = (day: string, now: string) => {
    const night = nightSummary(db, day), napMin = napMinutes(db, day)
    return { night, napMin, nightDetail: nightDetail(db, day), dayShape: dayShape(night, napMin), healthStatus: healthStatus(db, now), exercise: exerciseOn(db, day), stress: stressSummary(db, day, now), sleepRegularity: sleepRegularity(db, now) }
  }

  // "Book a nap": a Life reminder at 13:30 today, only before 13:30; a second tap returns the same one.
  app.post('/api/nap', (c) => {
    const now = new Date().toISOString()
    const dueAt = londonToUtc(localDay(now), '13:30')
    if (now >= dueAt) return bad(c, 'too late for a nap reminder today')
    const text = 'Nap 15 min'
    const have = (db.prepare("SELECT id FROM reminders WHERE status = 'open' AND side = 'life' AND text = ? AND due_at = ?").get(text, dueAt) as { id: number } | undefined)?.id
    if (have) return c.json(getReminder(db, have))
    return c.json(addReminder(db, { text, side: 'life', lane: 'own', kind: 'ping', dueAt, repeat: null, createdAt: now }), 201)
  })

  app.get('/api/today', (c) => {
    const side = c.req.query('side') ?? 'work'
    if (!isSide(side)) return bad(c, 'side must be work or life')
    const now = new Date().toISOString()
    const day = localDay(now)
    const xp = totalXp(db)
    const today = store.logsOn(day)
    const blocksToday = blocksOn(db, side, day)
    const xpToday = (db.prepare('SELECT points, at FROM xp_events').all() as { points: number; at: string }[])
      .filter((e) => localDay(e.at) === day).reduce((sum, e) => sum + e.points, 0)
    return c.json({
      side,
      logs: today.filter((l) => l.side === side),
      lilyUnseen: (db.prepare("SELECT COUNT(*) n FROM lily_turns WHERE who = 'lily' AND source != 'talk' AND id > ?").get(Number(store.getSetting('chat_seen_id', '0'))) as { n: number }).n,
      kcalToday: kcalToday(store, day),
      lanes: laneMinutes(db, day),
      targets: laneTargets(store.db),
      tasks: todayTasks(store, side, day),
      running: runningBlock(db),
      xp,
      level: levelFor(xp),
      nextLevelXp: 50 * levelFor(xp) ** 2,
      blocksToday,
      xpToday,
      week: weekStrip(db, day),
      streak: streak(db, day),
      breakItem: breakItem(db),
      recentHabits: recentHabits(now),
      energy: energyOn(store, day),
      reminders: upcoming(db, side).map((r) => ({ id: r.id, text: r.text, kind: r.kind, dueAt: r.dueAt, belowWater: r.belowWater, repeat: r.repeat ? repeatDays(r.repeat) : null, at: r.repeat ? null : londonWall(r.dueAt), repeatSpec: r.repeat })),
      stressDay: stressDay(db, day, now),
      ...(side === 'life' ? { fun: funStatus(now) } : {}),
      ...(side === 'life' ? { ...lifeEvening(now, day), ...lifeNight(day, now) } : {}),
      ...(side === 'life' ? { spa: readSpa(day), cinema: readCinema(), kcalTarget: kcalTarget(db, now), fuelWeek: fuelWeek(db, day), alcohol: { week: unitsThisWeek(db, now), days: drinkDaysThisWeek(db, now), limit: WEEKLY_UNITS }, water: waterToday(store, now), body: bodyToday(db, now, progressDir) } : {}),
    })
  })

  app.post('/api/watch/stress', async (c) => {
    const b = await body(c)
    const ok = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 100
    if (!Array.isArray(b.hourly) || b.hourly.length !== 24 || !b.hourly.every(ok)) return bad(c, 'hourly must be 24 numbers 0-100')
    const cur = b.current ?? null
    if (cur !== null && (!ok(cur.value) || !(cur.time > 0 && cur.time < 4e10))) return bad(c, 'current must be {value 0-100, time unix seconds} or null')
    const now = new Date().toISOString(), day = localDay(now)
    saveStress(db, day, b.hourly, cur, now)
    return c.json({ day, ...stressSummary(db, day, now) })
  })

  // The watch's own steps and calories, up to this minute: the phone's route runs hours behind.
  app.post('/api/watch/body', async (c) => {
    const b = await body(c)
    const count = (v: unknown) => v === null || v === undefined || (Number.isInteger(v) && (v as number) >= 0 && (v as number) < 200000)
    if (!count(b.steps) || !count(b.kcal)) return bad(c, 'steps and kcal must be whole numbers or null')
    const at = Number.isInteger(b.at) && Math.abs(b.at - Date.now()) < 3_600_000 ? b.at : Date.now() // when it was read; a wrong watch clock falls back to arrival
    const now = new Date(at).toISOString()
    if (Number.isInteger(b.kcal)) saveWatchKcal(db, b.kcal, now)
    if (Number.isInteger(b.steps)) upsertSteps(db, localDay(now), b.steps, now)
    return c.json({ ok: true })
  })

  app.post('/api/energy', async (c) => {
    const b = await body(c)
    if (!isEnergy(b.level)) return bad(c, 'level must be low, ok or high')
    const at = new Date().toISOString()
    return c.json(store.addLog({ ...blank, kind: 'metric', side: 'life', name: 'energy', raw: `energy ${b.level}`, value: energyValue(b.level), unit: 'level', at }), 201)
  })

  // Undo of the energy key above: that write earned no XP, so this deletes it rather than going through removeLog.
  app.post('/api/energy/:id/undo', (c) => {
    const log = store.getLog(Number(c.req.param('id')))
    if (!log || log.kind !== 'metric' || log.name !== 'energy') return c.json({ error: 'not found' }, 404)
    store.deleteLog(log.id)
    return c.json({ ok: true })
  })

  app.get('/api/review', (c) => {
    const r = latestReview(db)
    return c.json(r ? { week: r.week, text: r.text, createdAt: r.createdAt } : null)
  })

  app.post('/api/review', async (c) => {
    if (!ai) return c.json({ error: 'review is not available' }, 503)
    try {
      const r = await writeReview(store, ai, new Date().toISOString())
      return c.json({ week: r.week, text: r.text, createdAt: r.createdAt })
    } catch {
      return c.json({ error: "Couldn't write the review right now." }, 502)
    }
  })

  app.post('/api/tasks', async (c) => {
    const b = await body(c)
    if (typeof b.title !== 'string' || !b.title.trim()) return bad(c, 'title required')
    if (!isSide(b.side)) return bad(c, 'side must be work or life')
    if (b.lane != null && !isLane(b.lane)) return bad(c, 'lane must be client or own')
    if (b.important !== undefined && typeof b.important !== 'boolean') return bad(c, 'important must be true or false')
    const task = store.addTask({
      important: b.important === true,
      title: b.title.trim(), side: b.side, lane: b.side === 'work' ? (b.lane ?? null) : null,
      estMinutes: typeof b.estMinutes === 'number' ? b.estMinutes : null,
      firstStep: typeof b.firstStep === 'string' && b.firstStep.trim() ? b.firstStep.trim() : null,
    })
    return c.json(task, 201)
  })

  app.post('/api/capture', async (c) => {
    if (!ai) return c.json({ error: 'capture is not available' }, 503)
    const b = await body(c)
    if (typeof b.text !== 'string' || !b.text.trim()) return bad(c, 'text required')
    const r = await ingestText(store, ai, b.text.trim(), new Date().toISOString(), null, direct(c))
    return c.json({ reply: r.reply, entryKeys: r.entryKeys, proposals: r.proposals ?? [] }, 201)
  })

  app.post('/api/proposals/:id/run', async (c) => {
    if (ownerProposal(Number(c.req.param('id'))) && !stackAllowed(c)) return c.json({ error: OWNER_ONLY }, 403) // the gate leaves proposal runs to this check: only calendar and mail-draft ones are the owner's
    const r = await runProposalAsync(store, Number(c.req.param('id')), new Date().toISOString(), deps.mail, ingestDeps.calendarChange ? { change: ingestDeps.calendarChange, events: ingestDeps.calendarEvents } : undefined)
    if (r.status === 'ok') return c.json({ reply: r.reply, entryKeys: r.entryKeys, ...('proposals' in r && r.proposals ? { proposals: r.proposals } : {}) })
    return c.json({ error: r.reply }, r.status === 'missing' ? 404 : r.status === 'done' ? 409 : r.status === 'failed' ? 502 : 410)
  })

  app.get('/api/buildtime', (c) => c.json(currentBuildAsk(store, new Date().toISOString())))

  // PC time from the Surface (src/pc.ts): sync state and the groups still to sort. Owner only: group names come from his window titles.
  app.get('/api/pc', (c) => (stackAllowed(c) ? c.json(pcState(db, new Date().toISOString())) : c.json({ error: 'owner only' }, 403)))
  app.post('/api/pc/answer', async (c) => {
    if (!stackAllowed(c)) return c.json({ error: 'owner only' }, 403)
    const b = await body(c)
    return pcSave(db, b.key, b.choice) ? c.json({ ok: true }) : bad(c, 'choice must be a project key, client, own, skip or clear, with a key')
  })
  // The setup file holds the ingest key: owner only, never cached.
  app.get('/api/pc/setup.ps1', (c) => {
    if (!stackAllowed(c)) return c.json({ error: 'owner only' }, 403)
    if (!deps.pcKey) return c.json({ error: 'not configured' }, 503)
    return c.body(pcSetupScript(deps.pcKey, appOrigin), 200, { 'content-type': 'text/plain; charset=utf-8', 'content-disposition': 'attachment; filename="hub-pc-setup.ps1"', 'cache-control': 'no-store' })
  })

  // Brixo's laptop installer holds the link key: owner only, never cached. The installer then asks status until the Hub sees the link.
  app.get('/api/laptop/setup.ps1', (c) => {
    if (!stackAllowed(c)) return c.json({ error: 'owner only' }, 403)
    if (!deps.laptopKey) return c.json({ error: 'not configured' }, 503)
    return c.body(laptopSetupScript(deps.laptopKey, appOrigin), 200, { 'content-type': 'text/plain; charset=utf-8', 'content-disposition': 'attachment; filename="brixo-laptop-setup.ps1"', 'cache-control': 'no-store' })
  })
  // `hub laptop` asks for the one-use code it shows the owner.
  app.post('/api/laptop/setup-code', (c) => {
    if (!stackAllowed(c)) return c.json({ error: 'owner only' }, 403)
    const code = deps.laptopCode?.()
    return code ? c.json({ code }, 200, { 'cache-control': 'no-store' }) : c.json({ error: 'not configured' }, 503)
  })
  // Read-only list of saved routines: names, step words, schedule, last result. Step words only (the app or button name); never his typed text.
  app.get('/api/laptop/routines', (c) => (stackAllowed(c) ? c.json({ routines: listRoutines(store.db).map((r) => ({ name: r.name, steps: r.steps ? r.steps.map(stepWords) : r.plan, repeat: r.repeat, nextDue: r.nextDue, lastRunAt: r.lastRunAt, lastResult: r.lastResult })) }) : c.json({ error: 'owner only' }, 403)))
  // "Allow from now on" rules. Owner only. Rules are made by voice and Telegram only: no create endpoint.
  app.get('/api/laptop/allow', (c) => (stackAllowed(c) ? c.json({ ...listAllow(store.db), telegram: !!deps.telegramSet }) : c.json({ error: 'owner only' }, 403)))
  app.post('/api/laptop/allow/all', async (c) => {
    if (!stackAllowed(c)) return c.json({ error: 'owner only' }, 403)
    const b = (await c.req.json().catch(() => null)) as { on?: unknown } | null
    if (typeof b?.on !== 'boolean') return c.json({ error: 'on must be true or false' }, 400)
    setAllowAll(store.db, b.on)
    return c.json({ ok: true, all: b.on })
  })
  app.delete('/api/laptop/allow/:id', (c) => {
    if (!stackAllowed(c)) return c.json({ error: 'owner only' }, 403)
    return /^\d{1,9}$/.test(c.req.param('id')) && deleteRule(store.db, Number(c.req.param('id'))) ? c.json({ ok: true }) : c.json({ error: 'not found' }, 404)
  })
  app.get('/api/laptop/status', (c) => (stackAllowed(c) ? c.json({ online: !!deps.laptopOnline?.() }) : c.json({ error: 'owner only' }, 403)))

  // Progress photos are private body photos: their own folder (Lily reads data/photos, not this), owner only, never sent to an AI.
  app.post('/api/progress-photo', bodyLimit({ maxSize: 8 * 1024 * 1024, onError: (c) => c.json({ error: 'photo too large' }, 413) }), async (c) => {
    if (!stackAllowed(c)) return c.json({ error: PROGRESS_OWNER_ONLY }, 403)
    const b = await body(c)
    const jpeg = typeof b.jpegBase64 === 'string' ? Buffer.from(b.jpegBase64, 'base64') : null
    if (!jpeg || jpeg.length < 3 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return bad(c, 'not a JPEG')
    const day = localDay(new Date().toISOString())
    mkdirSync(progressDir, { recursive: true })
    writeFileSync(join(progressDir, `${day}-${randomUUID().replace(/-/g, '').slice(0, 8)}.jpg`), jpeg)
    return c.json({ day }, 201)
  })
  app.get('/api/progress-photos', (c) => {
    if (!stackAllowed(c)) return c.json({ error: PROGRESS_OWNER_ONLY }, 403)
    return c.json(progressNames(progressDir).map((n) => ({ day: n.slice(0, 10), url: `/api/progress-photo/${n}` })))
  })
  app.get('/api/progress-photo/:name', (c) => {
    if (!stackAllowed(c)) return c.json({ error: PROGRESS_OWNER_ONLY }, 403)
    const name = c.req.param('name')
    if (!PROGRESS_NAME.test(name)) return c.json({ error: 'not found' }, 404)
    try { return new Response(readFileSync(join(progressDir, name)), { headers: { 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=31536000, immutable' } }) } catch { return c.json({ error: 'not found' }, 404) }
  })
  app.post('/api/progress-photo/:name/remove', (c) => {
    if (!stackAllowed(c)) return c.json({ error: PROGRESS_OWNER_ONLY }, 403)
    const name = c.req.param('name')
    if (!PROGRESS_NAME.test(name)) return c.json({ error: 'not found' }, 404)
    try { unlinkSync(join(progressDir, name)) } catch { return c.json({ error: 'not found' }, 404) }
    return c.json({ ok: true })
  })

  app.post('/api/capture/photo', bodyLimit({ maxSize: 8 * 1024 * 1024, onError: (c) => c.json({ error: 'photo too large' }, 413) }), async (c) => {
    if (!ai) return c.json({ error: 'capture is not available' }, 503)
    const b = await body(c)
    const jpeg = typeof b.jpegBase64 === 'string' ? Buffer.from(b.jpegBase64, 'base64') : null
    if (!jpeg || jpeg.length < 3 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return bad(c, 'not a JPEG')
    if (b.bookId != null && !(Number.isInteger(b.bookId) && b.bookId > 0)) return bad(c, 'bookId must be a positive whole number')
    const bookId: number | undefined = b.bookId ?? undefined
    const whole = (v: unknown, max: number) => v == null || (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max)
    if (!whole(b.chapter, 500)) return bad(c, 'chapter must be a whole number from 1 to 500')
    if (!whole(b.page, 5000)) return bad(c, 'page must be a whole number from 1 to 5000')
    if ((b.chapter != null || b.page != null) && bookId === undefined) return bad(c, 'chapter and page need a bookId')
    const name = `app-${Date.now()}-${randomUUID().slice(0, 8)}.jpg`
    mkdirSync(photosDir, { recursive: true })
    writeFileSync(join(photosDir, name), jpeg)
    const caption = typeof b.caption === 'string' && b.caption.trim() ? b.caption.trim() : undefined
    const r = await ingestPhoto(store, ai, jpeg, caption, `data/photos/${name}`, new Date().toISOString(), { ...direct(c), bookId, placeChapter: b.chapter ?? undefined, placePage: b.page ?? undefined })
    return c.json({ reply: r.reply, entryKeys: r.entryKeys, proposals: r.proposals ?? [] }, 201)
  })

  app.post('/api/capture/voice', bodyLimit({ maxSize: 8 * 1024 * 1024, onError: (c) => c.json({ error: 'audio too large' }, 413) }), async (c) => {
    if (!ai || !transcribe) return c.json({ error: 'capture is not available' }, 503)
    const b = await body(c)
    const ext = typeof b.mime === 'string' ? AUDIO_EXT[b.mime.split(';')[0].trim()] : undefined
    if (!ext) return bad(c, 'mime must be audio/webm, audio/ogg, audio/mp4 or audio/x-opus-demo')
    if (typeof b.audioBase64 !== 'string' || !b.audioBase64) return bad(c, 'audioBase64 required')
    let audio: Buffer = Buffer.from(b.audioBase64, 'base64')
    if (b.mime.startsWith('audio/x-opus-demo')) {
      const ogg = opusDemoToOgg(audio)
      if (!ogg) {
        // Kept so the next failure can be read: the error alone doesn't say what the watch sent.
        mkdirSync(voicesDir, { recursive: true })
        writeFileSync(join(voicesDir, `bad-${Date.now()}.opus`), audio)
        return bad(c, "Couldn't read that recording. Try again.")
      }
      audio = ogg
    }
    const at = new Date().toISOString()
    mkdirSync(voicesDir, { recursive: true })
    const path = join(voicesDir, `app-${Date.now()}-${randomUUID().slice(0, 8)}.${ext}`)
    writeFileSync(path, audio)
    let transcript = ''
    try {
      transcript = await transcribe(path)
    } catch {
      // handled below: the audio is kept and a note points at it
    }
    if (!transcript) {
      const note = untranscribedNote(store, path, at)
      return c.json({ reply: "Saved the voice note, but couldn't transcribe it.", entryKeys: [`log_${note.id}`] })
    }
    const r = await ingestText(store, ai, transcript, at, null, direct(c))
    // Detached: a slow speak/TTS/ntfy call must not delay the reply to the watch.
    // The watch's own mime means watch Talk, so this doesn't depend on which watch build is installed.
    if (c.req.query('speak') === '1' || String(b.mime).startsWith('audio/x-opus-demo')) deps.announce?.({ heard: transcript, reply: r.reply, nowIso: at }).catch((e) => console.error('announce failed', e instanceof Error ? e.message : 'error'))
    return c.json({ reply: r.reply, entryKeys: r.entryKeys, proposals: r.proposals ?? [], transcript }, 201)
  })

  app.post('/api/speak', bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.json({ error: 'too large' }, 413) }), async (c) => {
    const b = await body(c)
    if (typeof b.reply !== 'string' || !b.reply.trim()) return bad(c, 'reply required')
    const heard = typeof b.heard === 'string' ? b.heard : ''
    try {
      const clip = await deps.say?.({ heard: heard.slice(0, 2000), reply: b.reply.slice(0, b.exact === true ? 6000 : 2000), nowIso: new Date().toISOString(), exact: b.exact === true }) // exact reads a whole brief
      if (clip) return c.body(new Uint8Array(clip), 200, { 'content-type': 'audio/ogg' })
    } catch (e) {
      console.error('speak failed', e instanceof Error ? e.message : 'error')
    }
    return c.body(null, 204)
  })

  app.get('/api/whoami', (c) => c.json({ login: c.req.header('tailscale-user-login') ?? null, ip: callerIp(c) || null, stack: stackAllowed(c) }))

  // A Claude session reporting back: spoken via ntfy (detached), into the chat, and to Telegram only if telegram_out is on (awaited: 502 when it refuses).
  app.post('/api/say', bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.json({ error: 'too large' }, 413) }), async (c) => {
    // hub say comes straight to loopback from a session on this box: no x-forwarded-for. Through tailscale serve it needs a stack caller.
    if (!boxOnly(c)) return c.json({ error: 'not allowed' }, 403)
    const b = await body(c)
    if (typeof b.text !== 'string' || !b.text.trim()) return bad(c, 'text required')
    const text = b.text.trim().slice(0, 1000)
    let link: string | undefined
    if (b.link !== undefined) {
      if (typeof b.link !== 'string') return bad(c, 'link must be an http(s) URL under 2000 characters')
      try {
        const u = new URL(b.link)
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return bad(c, 'link must be http or https')
        link = u.href
      } catch { return bad(c, 'link is not a URL') }
      if (link.length > 2000) return bad(c, 'link must be an http(s) URL under 2000 characters')
    }
    let file: string | undefined
    if (b.file !== undefined) {
      if (!deps.rootPeer?.(c) || c.req.header('x-forwarded-for')) return c.json({ error: 'file only from the box itself' }, 403)
      if (typeof b.file !== 'string' || !isAbsolute(b.file)) return bad(c, 'file must be an absolute path')
      let st: ReturnType<typeof statSync>
      try { st = statSync(b.file) } catch { return bad(c, 'file not found') }
      if (!st.isFile()) return bad(c, 'file is not a regular file')
      if (st.size === 0) return bad(c, 'file is empty')
      if (st.size > SAY_FILE_MAX) return bad(c, 'file over 50 MB')
      file = b.file
    }
    if (b.appOnly !== undefined && typeof b.appOnly !== 'boolean') return bad(c, 'appOnly must be true or false')
    if (b.quiet !== undefined && typeof b.quiet !== 'boolean') return bad(c, 'quiet must be true or false')
    const off = deps.telegramOut?.() === false
    if ((b.appOnly || off) && (!deps.appAlert || deps.appAlertReady?.() === false || (!b.appOnly && !deps.announce))) return c.json({ error: 'phone alerts are not set up' }, 503)
    // The chat's own copy: he may open it after the session has deleted the original.
    // shortcut: copies outlive their turn (turns go after 30 days), add a sweep if data/photos grows.
    let kept: string | undefined
    const drop = () => { if (kept) rmSync(kept, { force: true }) }
    if (file) {
      try {
        mkdirSync(photosDir, { recursive: true })
        kept = join(photosDir, `say-${Date.now()}-${randomUUID().slice(0, 8)}${extname(file)}`)
        copyFileSync(file, kept)
      } catch (e) {
        console.error('say file copy failed', e instanceof Error ? e.message : 'error')
        return c.json({ error: 'could not keep the file' }, 500)
      }
    }
    const say = { heard: '', reply: text, nowIso: new Date().toISOString(), ...(link ? { click: link } : {}) }
    const record = () => addTurn(db, { at: new Date().toISOString(), source: 'say', who: 'lily', text: link ? `${text} ${link}` : text, untrusted: true, ...(kept ? { media: [{ kind: mediaKind(kept), path: kept, name: basename(file!) }] } : {}) })
    // Routine news (a book's research is in): the chat only, no ping. A backfill of 120 books once spent the whole day's ntfy quota.
    if (b.quiet) {
      if (record() === null) { drop(); return c.json({ error: 'the chat did not save it' }, 500) }
      return c.json({ ok: true, alerted: false })
    }
    if (b.appOnly || off) {
      // The chat is the only full copy, so it goes in first: a refused alert (ntfy rate limit) must not lose the message too.
      if (record() === null) { drop(); return c.json({ error: 'the chat did not save it' }, 500) }
      try {
        await (b.appOnly ? deps.appAlert!(text) : deps.announce!(say))
      } catch (e) {
        console.error('say phone alert failed', e instanceof Error ? e.message : 'error')
        return c.json({ ok: true, alerted: false }) // in the chat, not pinged: a retry would only post it twice
      }
      return c.json({ ok: true, alerted: true })
    } else try {
      await deps.tell?.(text, link || file ? { ...(link ? { link } : {}), ...(file ? { file } : {}) } : undefined)
    } catch (e) {
      console.error('say tell failed', e instanceof Error ? e.message : 'error')
      drop()
      return c.json({ error: 'Telegram did not accept it' }, 502)
    }
    // Only after it was accepted: he must not hear about something that never arrived, and a retry must not repeat the voice.
    if (record() === null) drop()
    deps.announce?.(say).catch((e) => console.error('say announce failed', e instanceof Error ? e.message : 'error'))
    return c.json({ ok: true })
  })

  // Stack card: same gate as /api/say's HTTP path. 403 before anything else, 503 when stack control is off.
  const stackGate = (c: Parameters<typeof stackAllowed>[0] & { json: (b: unknown, s: 403 | 503) => Response }) =>
    !stackAllowed(c) ? c.json({ error: 'not allowed' }, 403) : !deps.stack ? c.json({ error: 'off' }, 503) : null
  const stackText = (v: unknown) => (typeof v === 'string' && v.trim() && v.length <= 1000 ? v.trim() : null)
  const stackBody = bodyLimit({ maxSize: 4 * 1024, onError: (c) => c.json({ error: 'too large' }, 413) })

  // The engineer's jobs (partJobs.ts). Same owner gate as the stack card; the extra's own switch is the route table in features.ts.
  const jobGate = (c: Parameters<typeof stackAllowed>[0] & { json: (b: unknown, s: 403 | 503) => Response }) =>
    !stackAllowed(c) ? c.json({ error: 'not allowed' }, 403) : !deps.partJobs ? c.json({ error: 'off' }, 503) : null
  const jobReply = (c: any, r: PartR, ok = 200) => (r.refused ? c.json(r, 409) : r.bad ? c.json({ error: r.reply }, 400) : c.json({ ok: r.ok, reply: r.reply, job: r.job ?? null, ...(r.note ? { note: true } : {}) }, ok))
  const jobOwnedPhoto = (p: string) => !!db.prepare("SELECT 1 FROM lily_turns t, json_each(t.media) m WHERE t.who = 'james' AND json_extract(m.value, '$.kind') = 'photo' AND coalesce(json_extract(m.value, '$.foreign'), 0) = 0 AND json_extract(m.value, '$.path') = ? LIMIT 1").get(p)
  app.get('/api/part-jobs/ready', (c) => jobGate(c) ?? c.json(deps.partJobs!.readiness()))
  app.get('/api/part-jobs', (c) => jobGate(c) ?? c.json({ jobs: deps.partJobs!.list(), done: deps.partJobs!.counts() }))
  // Words, a photo or both. `jpeg` is checked like one photo of /api/chat/send.
  app.post('/api/part-jobs', bodyLimit({ maxSize: 28 * 1024 * 1024, onError: (c) => c.json({ error: 'too large' }, 413) }), async (c) => {
    const no = jobGate(c)
    if (no) return no
    const b = await body(c)
    const text = stackText(b.text)
    if (b.photo !== undefined && b.jpeg !== undefined) return bad(c, 'send one photo')
    if (!text && ((typeof b.text === 'string' && b.text.trim()) || (b.photo === undefined && b.jpeg === undefined))) return bad(c, 'text required')
    let photo = typeof b.photo === 'string' && b.photo && jobOwnedPhoto(b.photo) ? b.photo : undefined
    if (b.photo !== undefined && !photo) return bad(c, 'photo not found')
    if (b.jpeg !== undefined) {
      if (typeof b.jpeg !== 'string') return bad(c, 'not a JPEG')
      const jpeg = Buffer.from(b.jpeg, 'base64')
      if (jpeg.length < 3 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return bad(c, 'not a JPEG')
      if (jpeg.length > 8 * 1024 * 1024) return c.json({ error: 'photo too large' }, 413)
      mkdirSync(photosDir, { recursive: true })
      photo = join(photosDir, `part-${Date.now()}-${randomUUID().slice(0, 8)}.jpg`)
      writeFileSync(photo, jpeg)
    }
    const job = deps.partJobs!.create({ words: text ?? 'Make a part from this photo.', ...(photo ? { photo } : {}), at: new Date().toISOString() })
    void deps.partJobs!.thinkAndTell(job.id).catch((e) => console.error('part job failed', safeErr(e))) // the first question comes later; the screen reads the job
    return c.json({ ok: true, reply: 'Thinking of my first question.', job: deps.partJobs!.get(job.id) }, 202)
  })
  // Before /:id. desk=1 = the docked page, which can take the call.
  app.get('/api/part-jobs/call', (c) => {
    const no = jobGate(c)
    if (no) return no
    if (c.req.query('desk') === '1') deps.deskAsked?.()
    return c.json({ busy: deps.partJobs!.busy(), call: deps.partJobs!.callDue() })
  })
  // The done card: Save was tapped, or it closed without a tap (then the phone gets the notice once).
  for (const how of ['saved', 'unsaved'] as const)
    app.post(`/api/part-jobs/:id/${how}`, async (c) => {
      const no = jobGate(c)
      if (no) return no
      await deps.partJobs![how](Number(c.req.param('id')))
      return c.body(null, 204)
    })
  // An answer from him in the app, once the job took it: it drops a waiting call.
  const heard = (id: number, r: PartR): PartR => { if (r.ok && !r.refused && !r.bad) deps.partJobs!.answered(id); return r }
  app.get('/api/part-jobs/:id', (c) => {
    const no = jobGate(c)
    if (no) return no
    const j = deps.partJobs!.get(Number(c.req.param('id')))
    if (!j) return c.json({ error: 'not found' }, 404)
    if (c.req.query('touch') === '1') deps.partJobs!.looked(j.id, j.status) // he is on this page: no phone alert for what it shows
    return c.json({ job: j })
  })
  // `seen` is what the screen showed. A caller that sends none is not checked.
  const jobLate = (id: number, seen: any): PartR | null =>
    seen && typeof seen.statusAt === 'string' && typeof seen.asking === 'number' ? deps.partJobs!.stale(id, { statusAt: seen.statusAt, asking: seen.asking, ...(typeof seen.agreed === 'string' ? { agreed: seen.agreed } : {}) }) : null
  const jobAction = (name: string, text: boolean, run: (jobs: PartJobs, id: number, t: string) => PartR) =>
    app.post(`/api/part-jobs/:id/${name}`, stackBody, async (c) => {
      const no = jobGate(c)
      if (no) return no
      const id = Number(c.req.param('id'))
      if (!deps.partJobs!.get(id)) return c.json({ error: 'not found' }, 404)
      const b = await body(c)
      const t = text ? stackText(b.text) : ''
      if (t === null) return bad(c, 'text required')
      const late = name === 'stop' ? null : jobLate(id, b.seen) // stop is always allowed
      return jobReply(c, late ?? (name === 'stop' ? run(deps.partJobs!, id, t) : heard(id, run(deps.partJobs!, id, t))))
    })
  jobAction('idea', true, (j, id, t) => j.changeIdea(id, t))
  jobAction('use', false, (j, id) => j.use(id))
  jobAction('keep', false, (j, id) => j.keepLast(id))
  app.post('/api/part-jobs/:id/talk', stackBody, async (c) => {
    const no = jobGate(c)
    if (no) return no
    const id = Number(c.req.param('id'))
    if (!deps.partJobs!.get(id)) return c.json({ error: 'not found' }, 404)
    const b = await body(c)
    const t = stackText(b.text)
    if (t === null) return bad(c, 'text required')
    const r = await deps.partJobs!.chat(id, t, b.again === true)
    return r.lost ? c.json({ error: r.reply, job: r.job }, 502) : jobReply(c, heard(id, r))
  })
  app.post('/api/part-jobs/:id/answers/:n', stackBody, async (c) => {
    const no = jobGate(c)
    if (no) return no
    const id = Number(c.req.param('id'))
    if (!deps.partJobs!.get(id)) return c.json({ error: 'not found' }, 404)
    const b = await body(c)
    const t = stackText(b.text)
    if (t === null) return bad(c, 'text required')
    return jobReply(c, jobLate(id, b.seen) ?? heard(id, deps.partJobs!.editAnswer(id, Number(c.req.param('n')), t)))
  })
  app.get('/api/part-jobs/:id/file/brief', (c) => {
    const no = jobGate(c)
    if (no) return no
    const text = deps.partJobs!.briefText(Number(c.req.param('id')))
    return text === null ? c.json({ error: 'not found' }, 404) : new Response(text, { headers: { 'content-type': 'text/plain; charset=utf-8', 'content-disposition': 'attachment; filename="brief.txt"' } })
  })
  jobAction('answer', true, (j, id, t) => j.answer(id, t))
  jobAction('change', true, (j, id, t) => j.change(id, t))
  jobAction('here', false, (j, id) => j.makeHere(id))
  jobAction('laptop', false, (j, id) => j.toLaptop(id))
  jobAction('approve', false, (j, id) => j.approve(id))
  jobAction('stop', false, (j, id) => j.stop(id))
  jobAction('retry', false, (j, id) => j.retry(id))
  app.get('/api/part-jobs/:id/file/:name', (c) => {
    const no = jobGate(c)
    if (no) return no
    const name = c.req.param('name')
    if (name !== 'idea' && name !== 'look' && name !== 'model' && name !== 'print') return c.json({ error: 'not found' }, 404)
    const n = c.req.query('n') === undefined ? 0 : Number(c.req.query('n'))
    const f = deps.partJobs!.fileOf(Number(c.req.param('id')), name, n)
    if (!f) return c.json({ error: 'not found' }, 404)
    return new Response(readFileSync(f.path), { headers: { 'content-type': f.type, ...(f.download ? { 'content-disposition': `attachment; filename="${f.download.replace(/[^\w. -]/g, '_')}"` } : {}) } })
  })

  app.get('/api/stack', async (c) => {
    const no = stackGate(c)
    if (no) return no
    try {
      const now = new Date().toISOString()
      const agents = await liveAgents(store, deps.stack!.exec, now)
      return c.json({
        agents: agents.map((a) => ({ pane: a.pane, name: a.name, status: a.status, title: a.title, label: a.label, space: a.space, lastActive: a.lastActive, active: a.active })),
        starting: startingNames(store, agents, now),
        lily: lilySessions(store),
      })
    } catch (e) {
      console.error('stack list failed', safeErr(e))
      return c.json({ error: 'unreachable' }, 502)
    }
  })

  app.post('/api/stack/start', stackBody, async (c) => {
    const no = stackGate(c)
    if (no) return no
    const b = await body(c)
    const text = stackText(b.text)
    if (!text) return bad(c, 'text required')
    const project = typeof b.project === 'string' && b.project.trim() ? b.project.trim() : null
    const at = new Date().toISOString()
    const r = startSession({ store, ...ingestDeps.stack! }, { text, project, isNew: b.isNew === true, at, photos: recentPhotoPaths(store, at) })
    return c.json({ reply: r.reply, entryKeys: r.entryKeys })
  })

  app.post('/api/stack/tell', stackBody, async (c) => {
    const no = stackGate(c)
    if (no) return no
    const b = await body(c)
    const text = stackText(b.text)
    const pane = stackText(b.pane)
    if (!text || !pane) return bad(c, 'pane and text required')
    try {
      const agents = await liveAgents(store, deps.stack!.exec, new Date().toISOString())
      const agent = agents.find((a) => a.pane === pane)
      return c.json({ reply: agent ? tellPane({ store, ...ingestDeps.stack! }, agent, text).reply : 'That session has gone.' })
    } catch (e) {
      console.error('stack tell failed', safeErr(e))
      return c.json({ error: 'unreachable' }, 502)
    }
  })

  app.post('/api/stack/close', stackBody, async (c) => {
    const no = stackGate(c)
    if (no) return no
    const b = await body(c)
    const pane = stackText(b.pane)
    if (!pane) return bad(c, 'pane required')
    try {
      const agent = (await liveAgents(store, deps.stack!.exec, new Date().toISOString())).find((a) => a.pane === pane)
      if (!agent) return c.json({ error: 'gone', reply: 'That session has gone.' }, 404)
      if (agent.status === 'working') return c.json({ error: 'busy', reply: `${agent.label} is busy. Try again when it's done.` }, 409)
      await closePaneOf(deps.stack!.exec, agent.pane)
      return c.json({ reply: `Closed ${agent.label}.` })
    } catch (e) {
      console.error('stack close failed', safeErr(e))
      return c.json({ error: 'unreachable' }, 502)
    }
  })

  app.post('/api/capture/undo', async (c) => {
    const b = await body(c)
    if (!Array.isArray(b.entryKeys) || !b.entryKeys.every((k: unknown) => typeof k === 'string')) return bad(c, 'entryKeys required')
    const at = new Date().toISOString()
    return c.json({ removed: undoOrder(b.entryKeys).filter((k: string) => removeEntry(store, k, at, stackAllowed(c) ? ingestDeps.stack : undefined)).length })
  })

  // A button under a chat turn. Only a key stored on that turn can run; the tapped key is claimed before the handler runs so a double tap runs once, and given back if it throws. The turn's other keys stay usable.
  app.post('/api/chat/key', async (c) => {
    if (!deps.chatKey) return c.json({ error: 'buttons are not available' }, 503)
    const b = await body(c)
    if (!Number.isInteger(b.turnId) || typeof b.data !== 'string') return bad(c, 'turnId and data required')
    if (b.data.startsWith('https://')) return bad(c, 'a link is not a button') // a URL never reaches the callback runner
    // This turn must hold this button first (404 for a missing and a foreign button alike); then a switched-off extra stays on its turn, nothing claimed: 409 + offReply.
    const row = db.prepare('SELECT keys FROM lily_turns WHERE id = ?').get(b.turnId) as { keys: string | null } | undefined
    const all = row?.keys ? (JSON.parse(row.keys) as { data: string }[]) : []
    if (!all.some((k) => k.data === b.data)) return c.json({ error: 'no such button' }, 404)
    // A button of a switched-off extra stays on its turn (nothing is claimed) and the app shows the reason: 409 + offReply.
    const offF = buttonFeature(db, b.data)
    if (offF && !featureOn(offF)) return c.json({ error: offReply(offF) }, 409)
    if ((['sc:', 'hv:', 'tp:', 'tf:', 'ht:', 'mu:', 'lt:', 'ub:', 'md:', 'mt:', 'allow:'].some((p) => b.data.startsWith(p)) || ownerProposal(Number(/^p:(\d+)$/.exec(b.data)?.[1]))) && !stackAllowed(c)) return c.json({ error: 'not allowed' }, 403) // a session choice drives the stack; heaters and mail drafts/calendar adds are owner only; PC and folder rules are owner only, as /api/pc is; laptop allow rules are owner only; a calendar change mails guests
    const left = all.filter((k) => k.data !== b.data)
    if (db.prepare('UPDATE lily_turns SET keys = ? WHERE id = ? AND keys = ?').run(left.length ? JSON.stringify(left) : null, b.turnId, row!.keys).changes !== 1) return c.json({ error: 'no such button' }, 404)
    const bubbleKey = /^p:(\d+)$/.exec(b.data), wasOpen = bubbleKey ? bubbleOpen(db, Number(bubbleKey[1])) : false
    try {
      await deps.chatKey(b.data)
      if (bubbleKey && wasOpen) queueAppCard(store, Number(bubbleKey[1]), new Date().toISOString()) // the desk shows the card on its next poll
    } catch (e) {
      // Another key may have gone meanwhile: put back only this one, in its old place.
      const now = db.prepare('SELECT keys FROM lily_turns WHERE id = ?').get(b.turnId) as { keys: string | null }
      const still = now.keys ? (JSON.parse(now.keys) as { data: string }[]) : []
      db.prepare('UPDATE lily_turns SET keys = ? WHERE id = ?').run(JSON.stringify(all.filter((k) => k.data === b.data || still.some((s) => s.data === k.data))), b.turnId)
      console.error('chat key failed', safeErr(e))
      return c.json({ error: "That didn't work. Try again." }, 502)
    }
    return c.json({ ok: true })
  })

  // ---- Lily chat: one conversation, sent and read from the app ----
  const MEDIA_INLINE: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.pdf': 'application/pdf' }
  const CHAT_FAILED = "That didn't work. Your message is saved, try again."

  app.get('/api/chat', (c) => {
    const before = Number(c.req.query('before'))
    const limit = Number(c.req.query('limit'))
    const turns = chatTurns(db, { before: Number.isInteger(before) && before > 0 ? before : undefined, limit: Number.isInteger(limit) && limit > 0 ? limit : undefined })
    replySeen(db, turns.map((t) => t.id))
    return c.json(turns.map((t) => ({
      ...t, media: t.media?.map((m, i) => ({ kind: m.kind, name: m.name, url: `/api/chat/media/${t.id}/${i}` })) ?? null,
      keys: t.keys ? bubbleKeyStates(db, t.keys, new Date().toISOString()) : null, // a desk bubble's button shows Done / Not now / Expired
    })))
  })

  // The file comes from the path stored on that turn, found by turn id and index. Nothing the client sends is ever a path.
  app.get('/api/chat/media/:turnId/:i', (c) => {
    const { turnId, i } = c.req.param()
    if (!/^\d{1,12}$/.test(turnId) || !/^\d{1,3}$/.test(i)) return c.json({ error: 'not found' }, 404)
    const row = db.prepare('SELECT media FROM lily_turns WHERE id = ?').get(Number(turnId)) as { media: string | null } | undefined
    const m = (row?.media ? (JSON.parse(row.media) as TurnMedia[]) : [])[Number(i)]
    if (!m) return c.json({ error: 'not found' }, 404)
    const file = resolve(dataRoot, m.path)
    try { if (!statSync(file).isFile()) throw new Error('not a file') } catch { return c.json({ error: 'not found' }, 404) }
    const type = (m.path.includes('/art/') ? sniffImage(file) : null) ?? MEDIA_INLINE[extname(m.path).toLowerCase()]
    const headers: Record<string, string> = { 'X-Content-Type-Options': 'nosniff', 'Content-Type': type ?? 'application/octet-stream', 'Accept-Ranges': 'bytes' }
    if (!type) headers['Content-Disposition'] = `attachment; filename="${m.name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"`
    // One byte range, so a video can seek. Anything fancier gets the whole file, which a Range request is allowed to.
    const size = statSync(file).size
    const range = /^bytes=(\d*)-(\d*)$/.exec(c.req.header('range') ?? '')
    if (range && (range[1] || range[2])) {
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
      if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
      return new Response(Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream, { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) } })
    }
    return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, { headers: { ...headers, 'Content-Length': String(size) } })
  })

  // Text, up to 5 photos (one album, text = caption), or one document (text = caption). Everything is checked and saved first, then 202 as soon
  // as his turn is recorded: the model carries on in the background and her reply (or a failure line) arrives through GET /api/chat.
  app.post('/api/chat/send', bodyLimit({ maxSize: 28 * 1024 * 1024, onError: (c) => c.json({ error: 'too large' }, 413) }), async (c) => {
    if (!ai) return c.json({ error: 'chat is not available' }, 503)
    const b = await body(c)
    if (b.text !== undefined && typeof b.text !== 'string') return bad(c, 'text must be a string')
    const text = typeof b.text === 'string' && b.text.trim() ? b.text.trim() : undefined
    if (b.jpegs !== undefined && b.doc !== undefined) return bad(c, 'send photos or a document, not both')
    let jpegs: Buffer[] = []
    let doc: { name: string; bytes: Buffer; ext: string } | undefined
    if (b.jpegs !== undefined) {
      if (!Array.isArray(b.jpegs) || b.jpegs.length < 1 || b.jpegs.length > 5 || !b.jpegs.every((x: unknown) => typeof x === 'string')) return bad(c, 'send 1 to 5 photos')
      jpegs = b.jpegs.map((x: string) => Buffer.from(x, 'base64'))
      if (jpegs.some((j) => j.length < 3 || j[0] !== 0xff || j[1] !== 0xd8)) return bad(c, 'not a JPEG')
      if (jpegs.some((j) => j.length > 8 * 1024 * 1024)) return c.json({ error: 'photo too large' }, 413)
    } else if (b.doc !== undefined) {
      if (!b.doc || typeof b.doc.name !== 'string' || typeof b.doc.base64 !== 'string') return bad(c, 'doc needs a name and base64')
      const bytes = Buffer.from(b.doc.base64, 'base64')
      const ok = checkDoc(b.doc.name, bytes)
      if (!ok.ok) return ok.tooBig ? c.json({ error: ok.error }, 413) : bad(c, ok.error)
      doc = { name: b.doc.name, bytes, ext: ok.ext }
    } else if (!text) return bad(c, 'text required')
    // A reply is tied to one of Lily's turns: its entries and its text go to the model; Robin's turn stores the id.
    let replyEntries: Entry[] | null = null, replyTurn: number | undefined, replyText: string | undefined, replyUntrusted = false
    if (b.replyTo !== undefined && b.replyTo !== null) {
      if (!Number.isInteger(b.replyTo) || b.replyTo <= 0) return bad(c, "replyTo must be one of Brixo's messages")
      if (doc || jpegs.length) return bad(c, 'a reply is text only')
      const t = db.prepare("SELECT text, entry_keys, untrusted FROM lily_turns WHERE id = ? AND who = 'lily'").get(b.replyTo) as { text: string; entry_keys: string | null; untrusted: number } | undefined
      if (!t) return bad(c, "replyTo must be one of Brixo's messages")
      let keys: string[] = []
      try { keys = t.entry_keys ? JSON.parse(t.entry_keys) : [] } catch { /* unreadable keys = no entries */ }
      const entries = resolveEntries(store, keys)
      replyEntries = entries.length ? entries : null
      replyTurn = b.replyTo
      replyText = t.text.slice(0, 500)
      replyUntrusted = !!t.untrusted
    }
    const at = new Date().toISOString()
    const photos = jpegs.map((jpeg) => {
      const name = `app-${Date.now()}-${randomUUID().slice(0, 8)}.jpg`
      mkdirSync(photosDir, { recursive: true })
      writeFileSync(join(photosDir, name), jpeg)
      return { jpeg, photoPath: `data/photos/${name}` }
    })
    const docPath = doc ? saveDoc(dataRoot, 'app', doc.ext, doc.bytes) : undefined
    let turnId: number | null = null
    const picked = !doc && !photos.length ? pickFromChat(store, text!, at) : null
    if (picked !== null) {
      turnId = addTurn(db, { at, source: 'app', who: 'james', text: text!, replyTo: replyTurn })
      addTurn(db, { at, source: 'app', who: 'lily', text: picked })
      return c.json({ turnId }, 202)
    }
    const d: IngestDeps = { ...direct(c), onRecorded: (id) => { turnId = id }, ...(replyTurn ? { replyTurn, replyText, replyUntrusted } : {}) }
    const run = doc ? ingestDoc(store, ai, { path: docPath!, name: doc.name, text: docText(join(dataRoot, docPath!), doc.ext) }, text, at, d)
      : photos.length ? ingestPhotos(store, ai, photos, text, at, d)
      : ingestText(store, ai, text!, at, replyEntries, d)
    run.catch((e) => {
      console.error('chat ingest failed', safeErr(e))
      addTurn(db, { at: new Date().toISOString(), source: 'app', who: 'lily', text: CHAT_FAILED, untrusted: true })
    })
    if (turnId === null) return c.json({ error: 'Could not save your message' }, 500)
    return c.json({ turnId }, 202)
  })

  // Undo what a reply made, from the entry keys stored on that turn. Claimed before it runs so it can't run twice.
  app.post('/api/chat/undo', async (c) => {
    const b = await body(c)
    if (!Number.isInteger(b.turnId)) return bad(c, 'turnId required')
    const row = db.prepare('SELECT entry_keys FROM lily_turns WHERE id = ?').get(b.turnId) as { entry_keys: string | null } | undefined
    if (!row?.entry_keys || db.prepare('UPDATE lily_turns SET entry_keys = NULL WHERE id = ? AND entry_keys = ?').run(b.turnId, row.entry_keys).changes !== 1) return c.json({ error: 'nothing to undo' }, 404)
    const at = new Date().toISOString()
    let removed = 0
    const back: string[] = [] // this caller couldn't stop a session, or the removal threw: Undo stays for those
    for (const k of undoOrder(JSON.parse(row.entry_keys) as string[])) {
      try {
        if (k.startsWith('session:') && !stackAllowed(c)) back.push(k)
        else if (removeEntry(store, k, at, ingestDeps.stack)) removed++
      } catch (e) { console.error('chat undo failed', safeErr(e)); back.push(k) }
    }
    if (back.length) db.prepare('UPDATE lily_turns SET entry_keys = ? WHERE id = ?').run(JSON.stringify(back), b.turnId)
    return back.length && !removed ? c.json({ error: "Couldn't undo that." }, 502) : c.json({ removed })
  })

  // The newest chat turn he has looked at; the Lily key's light counts her turns after it.
  app.post('/api/chat/seen', async (c) => {
    const b = await body(c)
    if (!Number.isInteger(b.id) || b.id < 0) return bad(c, 'id required')
    store.setSetting('chat_seen_id', String(Math.max(Number(store.getSetting('chat_seen_id', '0')), b.id)))
    return c.json({ ok: true })
  })

  // Side/lane changes on a captured task are learning labels; otherwise a plain update. Shared by Edit and the ⋯ Move menu.
  const relocate = (task: Task, side: Side | undefined, lane: Lane | null | undefined) => {
    const at = new Date().toISOString()
    const jid = creatingJudgment(store, task)
    const move = (field: 'side' | 'lane', to: string) => {
      if (jid !== null) correct(db, { judgmentId: jid, field, to }, at)
      else if (field === 'side') store.moveTask(task.id, to as Side, to === 'work' ? (task.lane ?? 'client') : null) // Life tasks carry no lane; back to Work lands on Client
      else store.moveTask(task.id, 'work', to as Lane)
    }
    if (side !== undefined && side !== task.side) move('side', side)
    if (lane != null && side !== 'life' && lane !== task.lane) move('lane', lane)
  }

  app.patch('/api/tasks/:id', async (c) => {
    const id = Number(c.req.param('id'))
    const task = store.listTasks().find((t) => t.id === id)
    if (!task) return c.json({ error: 'not found' }, 404)
    if (task.status !== 'open') return c.json({ error: 'task is not open' }, 409)
    const b = await body(c)
    if (b.title !== undefined && (typeof b.title !== 'string' || !b.title.trim())) return bad(c, 'title required')
    if (b.side !== undefined && !isSide(b.side)) return bad(c, 'side must be work or life')
    if (b.lane != null && !isLane(b.lane)) return bad(c, 'lane must be client or own')
    if (b.estMinutes != null && optNum(b.estMinutes) === null) return bad(c, 'estMinutes must be a number')
    if (b.important !== undefined && typeof b.important !== 'boolean') return bad(c, 'important must be true or false')
    if (b.important !== undefined) store.setImportant(id, b.important)
    store.updateTask(id, {
      title: b.title?.trim(),
      estMinutes: b.estMinutes === undefined ? undefined : optNum(b.estMinutes),
      firstStep: b.firstStep === undefined ? undefined : typeof b.firstStep === 'string' && b.firstStep.trim() ? b.firstStep.trim() : null,
    })
    relocate(task, b.side, b.lane)
    return c.json(store.listTasks().find((t) => t.id === id))
  })

  app.post('/api/logs', async (c) => {
    const b = await body(c)
    if (!LOG_KINDS.includes(b.kind)) return bad(c, 'kind must be meal, metric, habit or note')
    if (typeof b.name !== 'string' || !b.name.trim()) return bad(c, 'name required')
    const name = b.name.trim()
    const at = new Date().toISOString()
    const base = { ...blank, kind: b.kind as LogKind, side: 'life' as const, name, raw: name, at }
    if (b.kind === 'metric') {
      const value = optNum(b.value)
      if (value === null) return bad(c, 'value required')
      if (value < 0) return bad(c, 'value must not be negative')
      const log = store.addLog({ ...base, value, unit: typeof b.unit === 'string' ? b.unit : null })
      awardXp(db, 'metric', at, `log:${log.id}`)
      return c.json(log, 201)
    }
    if (b.kind === 'meal') {
      let alcoholUnits: number | null = null
      let tags: Pick<Meal, 'vegPortions' | 'oilyFish'> = {}
      let salty: string[] = []
      let { kcal, proteinG, carbsG, fatG } = { kcal: optNum(b.kcal), proteinG: optNum(b.proteinG), carbsG: optNum(b.carbsG), fatG: optNum(b.fatG) }
      if ([kcal, proteinG, carbsG, fatG].some((v) => v !== null && v < 0)) return bad(c, 'kcal and macros must not be negative')
      if (kcal === null) {
        if (!ai) return c.json({ error: 'capture is not available' }, 503)
        const guess = (await ai.understand({ message: name, entries: [], replyTo: null, now: londonNow(at) }).catch(() => [])).find((a) => a.type === 'meal' && !(a.foodId && !a.kcal)) // a foodId with no numbers is not an estimate
        if (!guess || guess.type !== 'meal') return c.json({ error: "couldn't estimate that — add kcal" }, 422)
        ;({ kcal, proteinG, carbsG, fatG } = { kcal: guess.kcal, proteinG: proteinG ?? guess.proteinG, carbsG: guess.carbsG, fatG: guess.fatG })
        alcoholUnits = guess.alcoholUnits ?? null
        tags = { vegPortions: guess.vegPortions, oilyFish: guess.oilyFish }
        salty = guess.saltyFoods ?? []
      }
      const log = store.addLog({ ...base, kcal, proteinG, carbsG, fatG, alcoholUnits, ...tags })
      awardXp(db, 'meal', at, `log:${log.id}`)
      return c.json({ ...log, left: leftToday(db, at), food: foodLine(store, salty, at) }, 201)
    }
    if (b.kind === 'note') return c.json(noteWithItem(store, 'note', name, name, isSide(b.side) ? b.side : 'life', at), 201) // notes are searchable too
    const log = store.addLog(base)
    if (b.kind === 'habit') awardXp(db, 'habit', at, `log:${log.id}`)
    return c.json(log, 201)
  })

  app.patch('/api/logs/:id', async (c) => {
    const id = Number(c.req.param('id'))
    const existing = store.getLog(id)
    if (!existing) return c.json({ error: 'not found' }, 404)
    const b = await body(c)
    if (existing.kind === 'reading' && b.value != null && !isReadingMinutes(b.value)) return bad(c, 'minutes must be a whole number, 1-600')
    if (b.name !== undefined && (typeof b.name !== 'string' || !b.name.trim())) return bad(c, 'name required')
    if (b.at !== undefined && (typeof b.at !== 'string' || Number.isNaN(Date.parse(b.at)))) return bad(c, 'at must be a time')
    // A number field may be cleared with null, but a non-number is a mistake, not a clear.
    for (const f of ['value', 'kcal', 'proteinG'] as const) {
      const v = optNum(b[f])
      if (b[f] != null && (v === null || v < 0)) return bad(c, `${f} must be a number, not negative`)
    }
    const n = (v: unknown) => (v === undefined ? undefined : optNum(v))
    return c.json(store.updateLog(id, {
      name: b.name?.trim(), value: n(b.value), unit: b.unit === undefined ? undefined : typeof b.unit === 'string' ? b.unit : null,
      kcal: n(b.kcal), proteinG: n(b.proteinG), at: b.at === undefined ? undefined : new Date(b.at).toISOString(),
    }))
  })

  // Same validation as the capture path: text, a future time or a well-formed repeat. Side/lane stay as stored.
  const reminderFromBody = (b: Record<string, any>, side: Side, lane: Lane | null, now: string) => {
    const [a] = normalizeActions({ actions: [{ type: 'reminder', text: b.text, side, lane, kind: b.kind, at: b.at, days: b.repeat?.days, time: b.repeat?.time }] }, new Set(), now)
    if (!a || a.type !== 'reminder') return null
    return { ...a, dueAt: a.repeat ? nextDue(a.repeat, now) : londonToUtc(a.at!.slice(0, 10), a.at!.slice(11)) }
  }
  const BAD_REMINDER = 'reminder needs text and a future time or a repeat'

  app.get('/api/reminders', (c) => {
    const month = c.req.query('month')
    if (!isMonth(month)) return bad(c, 'month must be YYYY-MM')
    return c.json(inMonth(db, month).map((r) => ({ id: r.id, text: r.text, side: r.side, kind: r.kind, dueAt: r.dueAt, belowWater: r.belowWater, repeat: r.repeat ? repeatDays(r.repeat) : null, at: r.repeat ? null : londonWall(r.dueAt), repeatSpec: r.repeat })))
  })

  app.post('/api/reminders', async (c) => {
    const b = await body(c)
    if (!isSide(b.side)) return bad(c, 'side must be work or life')
    const now = new Date().toISOString()
    const a = reminderFromBody(b, b.side, b.lane, now)
    if (!a) return bad(c, BAD_REMINDER)
    return c.json(addReminder(db, { text: a.text, side: a.side, lane: a.lane, kind: a.kind, dueAt: a.dueAt, repeat: a.repeat, createdAt: now, belowWater: b.belowWater === true }), 201)
  })

  app.patch('/api/reminders/:id', async (c) => {
    const r = getReminder(db, Number(c.req.param('id')))
    if (!r || r.status !== 'open') return c.json({ error: 'not found' }, 404)
    const b = await body(c)
    const a = reminderFromBody(b, r.side, r.lane, new Date().toISOString())
    if (!a) return bad(c, BAD_REMINDER)
    return c.json(updateReminder(db, r.id, { text: a.text, kind: a.kind, dueAt: a.dueAt, repeat: a.repeat, belowWater: b.belowWater === undefined ? r.belowWater : b.belowWater === true }))
  })

  app.post('/api/tasks/:id/done', (c) => {
    const id = Number(c.req.param('id'))
    const task = store.listTasks().find((t) => t.id === id)
    if (!task) return c.json({ error: 'not found' }, 404)
    if (task.status === 'dropped') return c.json({ error: 'task was removed' }, 409)
    if (task.status === 'done') return c.json(task)
    return c.json(store.finishTask(id))
  })

  app.post('/api/tasks/:id/reopen', (c) => {
    const id = Number(c.req.param('id'))
    const task = store.listTasks().find((t) => t.id === id)
    if (!task) return c.json({ error: 'not found' }, 404)
    if (task.status === 'open') return c.json(task)
    const parent = task.parentId === null ? null : store.listTasks().find((t) => t.id === task.parentId)
    if (task.status === 'dropped' || parent?.status === 'dropped') return c.json({ error: 'task was removed' }, 409)
    return c.json(store.reopenTask(id))
  })

  app.post('/api/tasks/:id/drop', (c) => {
    const id = Number(c.req.param('id'))
    const task = store.listTasks().find((t) => t.id === id)
    if (!task) return c.json({ error: 'not found' }, 404)
    if (task.status !== 'open') return c.json({ error: 'task is not open' }, 409)
    store.dropTask(id)
    return c.json({ ok: true })
  })

  app.post('/api/tasks/:id/pin', (c) => {
    const task = store.listTasks().find((t) => t.id === Number(c.req.param('id')))
    if (!task) return c.json({ error: 'not found' }, 404)
    if (task.status !== 'open') return c.json({ error: 'task is not open' }, 409)
    try {
      return c.json(store.pin(task.id, localDay(new Date().toISOString())))
    } catch (e) {
      if (e instanceof PinLimit) return c.json({ error: e.message }, 409)
      throw e
    }
  })

  app.post('/api/tasks/:id/unpin', (c) => {
    const task = store.listTasks().find((t) => t.id === Number(c.req.param('id')))
    if (!task) return c.json({ error: 'not found' }, 404)
    return c.json(store.unpin(task.id))
  })

  app.post('/api/tasks/:id/breakdown', async (c) => {
    if (!ai) return c.json({ error: BREAKDOWN_FAILED }, 502)
    const task = store.listTasks().find((t) => t.id === Number(c.req.param('id')))
    if (!task) return c.json({ error: 'not found' }, 404)
    try {
      return c.json(await breakDown(store, ai, task.id), 201)
    } catch (e) {
      if (e instanceof CantBreakDown) return c.json({ error: e.message }, 502)
      throw e
    }
  })

  app.post('/api/tasks/:id/move', async (c) => {
    const b = await body(c)
    if (!isSide(b.side)) return bad(c, 'side must be work or life')
    const id = Number(c.req.param('id'))
    const task = store.listTasks().find((t) => t.id === id)
    if (!task) return c.json({ error: 'not found' }, 404)
    relocate(task, b.side, undefined)
    return c.json({ ok: true })
  })

  app.post('/api/reminders/:id/drop', (c) => {
    const r = getReminder(db, Number(c.req.param('id')))
    if (!r) return c.json({ error: 'not found' }, 404)
    if (r.status !== 'open') return c.json({ error: 'reminder is not open' }, 409)
    dropReminder(db, r.id)
    return c.json({ ok: true })
  })

  app.post('/api/reminders/:id/undrop', (c) => {
    const r = getReminder(db, Number(c.req.param('id')))
    if (!r) return c.json({ error: 'not found' }, 404)
    if (r.status !== 'dropped') return c.json({ error: 'reminder is not dropped' }, 409)
    undropReminder(db, r.id)
    return c.json({ ok: true })
  })

  // Waits for the run (a few seconds) so the app's reload shows the new count.
  app.post('/api/spa/check', async (c) => {
    try { await checkSpa() } catch (e) { console.error('spa check failed', (e as Error).message); return c.json({ error: "couldn't check the spa" }, 502) }
    return c.json({ ok: true })
  })

  app.get('/api/hoover', async (c) => {
    try { return c.json(await hoover.state()) } catch (e) { return c.json({ error: e instanceof HooverTrial ? 'trial' : 'unavailable' }, 503) }
  })

  app.post('/api/hoover', async (c) => {
    if (!stackAllowed(c)) return c.json({ error: 'owner only' }, 403) // moves a physical robot: owner only, like chat keys
    const b = await body(c)
    try {
      if (b.action === 'start') await hoover.start()
      else if (b.action === 'dock') await hoover.dock()
      else if (b.action === 'pause') await hoover.pause()
      else if (b.action === 'clean') {
        if (!Array.isArray(b.ids) || !b.ids.length || !b.ids.every((i: unknown) => Number.isInteger(i))) return bad(c, 'ids required')
        const known = (await hoover.state()).rooms.map((r) => r.id)
        if (!b.ids.every((i: number) => known.includes(i))) return bad(c, 'unknown room')
        await hoover.clean(b.ids)
      } else return bad(c, 'unknown action')
    } catch (e) {
      return c.json({ error: e instanceof HooverTrial ? 'trial' : 'unavailable' }, 503)
    }
    try { return c.json(await hoover.state()) } catch { return c.json({ ok: true }) } // command went through; only the refresh failed
  })

  app.get('/api/heater', async (c) => {
    try { return c.json(await heater.status()) } catch { return c.json({ error: 'unavailable' }, 503) }
  })

  app.post('/api/heater', async (c) => {
    if (!stackAllowed(c)) return c.json({ error: 'owner only' }, 403) // switches real mains heaters: owner only, like the hoover
    const b = await body(c)
    const hasName = typeof b.name === 'string' && b.name.trim() !== ''
    if (b.name !== undefined && b.name !== null && !hasName) return bad(c, 'name must be text')
    if (b.on !== undefined && typeof b.on !== 'boolean') return bad(c, 'on must be true or false')
    if (b.temp !== undefined && !(Number.isInteger(b.temp) && b.temp >= 5 && b.temp <= 40)) return bad(c, 'temp must be a whole number 5 to 40')
    if (b.mode !== undefined && b.mode !== 'High' && b.mode !== 'Low') return bad(c, 'mode must be High or Low')
    if (b.on === undefined && b.temp === undefined && b.mode === undefined) return bad(c, 'nothing to set')
    if (b.on === false && (b.temp !== undefined || b.mode !== undefined)) return bad(c, "can't set temperature or mode while switching off")
    if (!hasName && (b.on !== false || b.temp !== undefined || b.mode !== undefined)) return bad(c, 'all heaters can only be switched off')
    try {
      const r = await heater.set({ name: hasName ? b.name.trim() : undefined, on: b.on, temp: b.temp, mode: b.mode })
      let rows: Awaited<ReturnType<Heater['status']>> | undefined
      try { rows = await heater.status() } catch { /* the command went through; only the refresh failed */ }
      return r.ok ? c.json({ ...r, heaters: rows }) : c.json({ ...r, error: r.reason ?? "that didn't stick", heaters: rows }, 502) // error carries the reason to the app: its call() keeps only that field of a non-2xx
    } catch {
      return c.json({ error: 'unavailable' }, 503)
    }
  })

  // Spotify. Reading the state is open to the tailnet like the hoover's; connecting and every command are owner only.
  app.get('/api/spotify', async (c) => {
    try { return c.json(await spotify.status()) } catch { return c.json({ error: 'unavailable' }, 503) }
  })

  app.get('/api/spotify/login', (c) => {
    if (!stackAllowed(c)) return c.json({ error: 'owner only' }, 403)
    const url = spotify.loginUrl()
    return url ? c.redirect(url, 302) : c.json({ error: 'SPOTIFY_CLIENT_ID is not set' }, 503)
  })

  // Spotify sends his browser back here. The state made by /login is the proof it is his own connect; the result shows on the Music page.
  app.get('/api/spotify/callback', async (c) => {
    const r = await spotify.callback({ code: c.req.query('code'), state: c.req.query('state'), error: c.req.query('error') })
    return c.redirect(`/?tile=music&spotify=${r}`, 302)
  })

  const SPOTIFY_HTTP: Record<SpotifyCode, 403 | 404 | 409 | 429 | 502> = { forbidden: 403, busy: 429, not_found: 404, no_device: 409, not_connected: 409, signed_out: 409, error: 502 }
  app.post('/api/spotify', async (c) => {
    if (!stackAllowed(c)) return c.json({ error: 'owner only' }, 403) // plays sound in his home: owner only, like the hoover
    const b = await body(c)
    if (!['play', 'pause', 'next', 'previous', 'volume'].includes(b.cmd)) return bad(c, 'unknown cmd')
    if (b.query !== undefined && (typeof b.query !== 'string' || b.cmd !== 'play' || !b.query.trim() || b.query.length > 80)) return bad(c, 'query must be text, 80 characters at most, with play')
    if (b.cmd === 'volume' ? !(Number.isInteger(b.volume) && b.volume >= 0 && b.volume <= 100) : b.volume !== undefined) return bad(c, 'volume must be a whole number 0 to 100, with volume')
    const r = await spotify.command({ cmd: b.cmd, query: b.query, volume: b.volume })
    if (!r.ok) return c.json({ error: r.reply, code: r.code }, SPOTIFY_HTTP[r.code ?? 'error']) // error carries the line to the app: its call() keeps only that field of a non-2xx
    let status: Awaited<ReturnType<Spotify['status']>> | undefined
    try { status = await spotify.status() } catch { /* the command went through; only the refresh failed */ }
    return c.json({ ok: true, reply: r.reply, status })
  })

  app.get('/api/lights', async (c) => {
    if (!govee.configured) return c.json({ configured: false, lamps: [] })
    try { return c.json({ configured: true, lamps: await govee.lamps() }) } catch { return c.json({ error: 'unavailable' }, 503) }
  })

  app.post('/api/lights', async (c) => {
    if (!stackAllowed(c)) return c.json({ error: 'owner only' }, 403) // switches lamps in his home: owner only, like the hoover
    const b = await body(c)
    if (b.device !== undefined && (typeof b.device !== 'string' || !b.device || b.device.length > 64)) return bad(c, 'device must be text')
    if (b.name !== undefined && (typeof b.name !== 'string' || !b.name.trim() || b.name.length > 40)) return bad(c, 'name must be text')
    if (b.on !== undefined && typeof b.on !== 'boolean') return bad(c, 'on must be true or false')
    if (b.brightness !== undefined && !(Number.isInteger(b.brightness) && b.brightness >= 1 && b.brightness <= 100)) return bad(c, 'brightness must be a whole number 1 to 100')
    const col = typeof b.colour === 'string' ? b.colour.trim().toLowerCase() : undefined // govee.set lowercases too: 'Blue' is blue
    if (b.colour !== undefined && !(col === 'warm' || col === 'cool' || (col !== undefined && Object.hasOwn(COLOURS, col)))) return bad(c, 'unknown colour')
    if (b.on === undefined && b.brightness === undefined && b.colour === undefined) return bad(c, 'nothing to set')
    if (b.on === false && (b.brightness !== undefined || b.colour !== undefined)) return bad(c, "can't set brightness or colour while switching off")
    const r = await govee.set({ device: b.device, name: b.device ? undefined : b.name, on: b.on, brightness: b.brightness, colour: b.colour })
    return r.ok ? c.json(r) : c.json({ ...r, error: r.reply }, 502)
  })

  // Uber basket: find an item, put it in his basket. Never pays: the client has no checkout path. Owner only, reads included (they use his login).
  const uberDown = (c: { json: (b: unknown, s: 502) => Response }, e: unknown) => {
    if (!(e instanceof UberError)) throw e
    return c.json({ error: e.kind, detail: e.message }, 502)
  }
  const short = (v: unknown) => typeof v === 'string' && !!v.trim() && v.length <= 80
  app.get('/api/basket', async (c) => {
    if (!stackAllowed(c)) return c.json({ error: 'owner only' }, 403)
    const q = c.req.query('q') || undefined, store = c.req.query('store') || undefined
    const storeUuid = c.req.query('storeUuid'), itemUuid = c.req.query('itemUuid'), pick = short(storeUuid) && short(itemUuid) // the app's "Pick": one item by its ids
    if (pick ? q !== undefined && !short(q) : !short(q)) return bad(c, 'q must be 1 to 80 characters')
    if (store !== undefined && !short(store)) return bad(c, 'store must be 1 to 80 characters')
    if (!uber.loggedIn()) return c.json({ connected: false })
    try {
      if (!pick) return c.json(await uber.findItem(q!.trim(), store?.trim(), true))
      const r = await uber.itemResult(storeUuid!, itemUuid!, q?.trim())
      return 'none' in r ? bad(c, 'that item is not on this menu') : c.json(r)
    } catch (e) { return uberDown(c, e) }
  })

  app.post('/api/basket', async (c) => {
    if (!stackAllowed(c)) return c.json({ error: 'owner only' }, 403) // changes his real Uber basket: owner only
    const b = await body(c)
    if (!short(b.storeUuid) || !short(b.itemUuid)) return bad(c, 'storeUuid and itemUuid required')
    if (!(Number.isInteger(b.qty) && b.qty >= 1 && b.qty <= 10)) return bad(c, 'qty must be a whole number 1 to 10')
    const options = b.options ?? (b.option !== undefined ? [b.option] : undefined) // one option id per required group; `option` is the one-group form
    if (options !== undefined && !(Array.isArray(options) && options.length <= 10 && options.every(short))) return bad(c, 'options must be up to 10 ids of 1 to 80 characters')
    if (!uber.loggedIn()) return c.json({ connected: false })
    try {
      const r = await uber.addToBasket({ storeUuid: b.storeUuid, itemUuid: b.itemUuid, qty: b.qty, words: '', options })
      if ('badOption' in r) return bad(c, 'that option is not on this item')
      if ('none' in r) return bad(c, 'that item is not on this menu')
      return c.json(r)
    } catch (e) { return uberDown(c, e) }
  })

  app.post('/api/cinema/check', (c) => {
    askCinemaCheck(new Date().toISOString())
    return c.json({ ok: true })
  })

  // The cinema booker calls this once Spike confirms a booking: the event goes on his calendar, and a Hub ping 2 hours before it.
  app.post('/api/cinema/booked', async (c) => {
    const { date, start, end } = await body(c)
    const hm = /^([01]\d|2[0-3]):[0-5]\d$/, mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !hm.test(start) || !hm.test(end) || start === end) return bad(c, 'needs date YYYY-MM-DD, start and end HH:MM')
    const calendar = ingestDeps.calendarAdd
      ? await ingestDeps.calendarAdd({ title: 'Cinema room', date, time: start, minutes: (mins(end) - mins(start) + 1440) % 1440, notes: 'Booked by Hub. Cancel in Spike if you can\'t go.' })
      : 'no_scope'
    const now = new Date().toISOString(), dueAt = new Date(Date.parse(londonToUtc(date, start)) - 2 * 3600_000).toISOString()
    const reminder = dueAt > now
    if (reminder) addReminder(db, { text: `Cinema room at ${start}, in 2 hours`, side: 'life', lane: null, kind: 'ping', dueAt, repeat: null, createdAt: now })
    return c.json({ calendar, reminder })
  })

  // `hub event` from other Claude sessions: one event on his calendar, the same write Lily uses. No attendees, so never an invite.
  app.post('/api/events', async (c) => {
    const b = await body(c)
    const okTitle = typeof b.title === 'string' && b.title.trim() && b.title.length <= 120 && !/[\r\n]/.test(b.title)
    if (!okTitle || typeof b.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(b.date)) return bad(c, 'needs title (one line, up to 120) and date YYYY-MM-DD')
    if (b.time !== undefined && (typeof b.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time))) return bad(c, 'time is HH:MM')
    if (b.minutes !== undefined && (!Number.isInteger(b.minutes) || b.minutes < 1 || b.minutes > 1440 || b.time === undefined)) return bad(c, 'minutes is 1-1440 and needs time')
    if (b.notes !== undefined && (typeof b.notes !== 'string' || b.notes.length > 2000)) return bad(c, 'notes is text up to 2000')
    const calendar = ingestDeps.calendarAdd
      ? await ingestDeps.calendarAdd({ title: b.title.trim(), date: b.date, time: b.time ?? null, minutes: b.time ? b.minutes ?? 60 : null, notes: b.notes || null })
      : 'no_scope'
    return c.json({ calendar })
  })

  app.post('/api/water', async (c) => {
    const b = await body(c)
    if (!Number.isInteger(b.ml) || b.ml < 1 || b.ml > 3000) return bad(c, 'ml must be a whole number, 1-3000')
    const at = new Date().toISOString()
    const { warn } = logWater(store, b.ml, at)
    return c.json({ ...waterToday(store, at), ...(warn ? { warn } : {}) })
  })

  app.post('/api/logs/:id/remove', (c) => {
    const log = store.getLog(Number(c.req.param('id')))
    if (!log) return c.json({ error: 'not found' }, 404)
    removeLog(store, log, new Date().toISOString())
    return c.json({ ok: true })
  })

  // Everything the watch glance shows, small enough for one Bluetooth message.
  app.get('/api/watch', (c) => {
    const now = new Date().toISOString(), day = localDay(now)
    syncGame()
    const sheet = gameSheet(db, now, deps.engines)
    const qs = sheet.quests as { id: number; title: string; status: string; weekly: number; progress: { have: number; need: number } }[]
    const picked = qs.find((q) => q.status === 'picked' && !q.weekly) ?? qs.find((q) => q.status === 'picked') ?? (qs.some((q) => q.status === 'offered') ? undefined : qs.find((q) => q.status === 'done')) // today's daily before a running weekly; a done one only when nothing is left to pick
    const run = runningBlock(db), m = laneMinutes(db, day), t = laneTargets(db), up = nextUp(db, day), pt = proteinTarget(db, day), kt = kcalTarget(db, now)
    return c.json({
      running: run && { id: run.id, lane: run.lane, side: run.side, startedAt: run.startedAt, plannedMin: run.plannedMin },
      lanes: { client: { min: Math.round(m.client), target: t.client }, own: { min: Math.round(m.own), target: t.own } },
      funLeft: funLeft(db, day, now),
      next: up.task ? { title: up.task.title, lane: up.lane } : null,
      protein: pt === null ? null : { eaten: proteinToday(db, day), target: pt },
      kcal: kt === null ? null : { eaten: store.logsOn(day).reduce((sum, l) => sum + (l.kcal ?? 0), 0), target: kt.target },
      dailies: dailiesToday(db, now).map((d) => ({ id: d.id, title: d.title, done: d.done })),
      energy: energyOn(store, day),
      water: (({ ml, goal }) => ({ ml, goal }))(waterToday(store, now)),
      game: {
        lv: sheet.level, xp: sheet.xp, next: sheet.nextLevelXp, cls: sheet.class.name,
        quest: picked ? { id: picked.id, title: picked.title, progress: `${picked.progress.have}/${picked.progress.need}` } : null,
        offered: qs.filter((q) => q.status === 'offered').length,
        buffs: sheet.buffs.slice(0, 3).map((b) => b.id),
      },
    })
  })
  // The watch Log page: today's dailies and every task to act on, plus tasks ticked today so they can be unticked. Small: one Bluetooth reply.
  app.get('/api/watch/tasks', (c) => {
    const now = new Date().toISOString(), day = localDay(now)
    const row = (t: Task) => ({ id: t.id, title: t.title.slice(0, 30), side: t.side, done: t.status === 'done' })
    const all = store.listTasks()
    const doneToday = all.filter((t) => t.status === 'done' && t.doneAt && localDay(t.doneAt) === day && !all.some((k) => k.parentId === t.id && k.status !== 'dropped'))
    return c.json({
      dailies: dailiesToday(db, now).map((d) => ({ id: d.id, title: d.title.slice(0, 30), done: d.done })),
      // shortcut: 40 tasks, a bound on the Bluetooth reply and watch widgets; the real limit is unmeasured, raise it if he ever has more.
      tasks: [...store.listActive(), ...doneToday].slice(0, 40).map(row),
    })
  })
  app.post('/api/blocks/start', async (c) => {
    const b = await body(c)
    if (!isSide(b.side)) return bad(c, 'side must be work or life')
    if (b.lane != null && !isLane(b.lane)) return bad(c, 'lane must be client or own')
    const invalid = startError(db, { taskId: b.taskId, side: b.side, lane: b.lane ?? null })
    if (invalid) return bad(c, invalid)
    try {
      const block = startBlock(db, { taskId: typeof b.taskId === 'number' ? b.taskId : undefined, side: b.side, lane: b.lane ?? null }, new Date().toISOString())
      return c.json(block, 201)
    } catch (e) {
      if (e instanceof BlockRunning) return c.json({ error: 'a block is already running' }, 409)
      throw e
    }
  })

  app.post('/api/fun/start', async (c) => {
    const b = await body(c)
    if (!Number.isInteger(b.minutes) || b.minutes < 1 || b.minutes > 480) return bad(c, 'minutes must be a whole number, 1-480')
    try {
      return c.json(startFun(db, b.minutes, new Date().toISOString()), 201)
    } catch (e) {
      if (e instanceof BlockRunning || e instanceof FunExhausted) return c.json({ error: e.message }, 409)
      throw e
    }
  })

  app.get('/api/week', (c) => c.json(weekMinutes(db, new Date().toISOString())))

  app.post('/api/blocks/:id/stop', async (c) => {
    const id = Number(c.req.param('id'))
    const row = db.prepare('SELECT ended_at FROM blocks WHERE id = ?').get(id) as { ended_at: string | null } | undefined
    if (!row) return c.json({ error: 'not found' }, 404)
    if (row.ended_at) return c.json({ error: 'block already ended' }, 409)
    const b = await body(c)
    return c.json(stopBlock(db, id, new Date().toISOString(), b.completed === true))
  })

  // Second brain: notes, ideas and links Robin can search. Ideas and notes mirror a note log (like the chat path); links don't.
  app.get('/api/items', (c) => {
    const q = (c.req.query('q') ?? '').trim()
    return c.json(q ? search(db, q, new Date().toISOString()) : latest(db, 20))
  })

  app.post('/api/items', async (c) => {
    const b = await body(c)
    if (b.kind !== 'idea' && b.kind !== 'note' && b.kind !== 'link') return bad(c, 'kind must be idea, note or link')
    if (!isSide(b.side)) return bad(c, 'side must be work or life')
    const at = new Date().toISOString()
    if (b.kind === 'link') {
      const [a] = normalizeActions({ actions: [{ type: 'link', url: b.url, side: b.side }] }, new Set())
      if (!a || a.type !== 'link') return bad(c, 'url must be http or https')
      const item = addItem(db, { kind: 'link', side: a.side, text: a.url, url: a.url }, at)
      if (ai) {
        const bg = enrichLink(store, ai, item.id, a.url, deps.fetchPage) // not awaited: the reply must not wait for the page
        deps.onBackground?.(bg)
      }
      return c.json(item, 201)
    }
    if (typeof b.text !== 'string' || !b.text.trim()) return bad(c, 'text required')
    const text = b.text.trim()
    const log = noteWithItem(store, b.kind, text, text, b.side, at)
    return c.json(itemByLog(db, log.id)!, 201)
  })

  app.patch('/api/items/:id', async (c) => {
    const item = getItem(db, Number(c.req.param('id')))
    if (!item) return c.json({ error: 'not found' }, 404)
    const b = await body(c)
    if (typeof b.text !== 'string' || !b.text.trim()) return bad(c, 'text required')
    const text = b.text.trim()
    updateItemText(db, item.id, text)
    if (item.title) setItemSummary(db, item.id, null, item.summary) // Robin's own label wins over the fetched page title
    if (item.logId !== null && store.getLog(item.logId)) store.updateLog(item.logId, { name: text.slice(0, 60) })
    return c.json(getItem(db, item.id))
  })

  app.delete('/api/items/:id', (c) => {
    const item = getItem(db, Number(c.req.param('id')))
    if (!item) return c.json({ error: 'not found' }, 404)
    const log = item.logId !== null ? store.getLog(item.logId) : undefined
    if (log) removeLog(store, log, new Date().toISOString()) // a note log: deletes the log and its item
    deleteItem(db, item.id)
    return c.json({ ok: true })
  })

  app.post('/api/corrections', async (c) => {
    const b = await body(c)
    if (!Number.isInteger(b.judgmentId)) return bad(c, 'judgmentId required')
    if (b.field !== 'side' && b.field !== 'lane' && b.field !== 'type') return bad(c, 'field must be side, lane or type')
    if (typeof b.to !== 'string') return bad(c, 'to required')
    if (!getJudgment(db, b.judgmentId)) return c.json({ error: 'not found' }, 404)
    try {
      correct(db, { judgmentId: b.judgmentId, field: b.field, to: b.to }, new Date().toISOString())
    } catch (e) {
      return bad(c, (e as Error).message)
    }
    return c.json({ ok: true })
  })

  const settings = () => ({ ...Object.fromEntries(Object.entries(SETTING_DEFAULTS).map(([k, d]) => [k, store.getSetting(k, k === 'water_nudge' ? waterNudgeDefault() : k in BUBBLE_SWITCH_DEFAULTS ? bubbleSwitchDefault(k as BubbleSwitch) : d)])), ...Object.fromEntries([...LOOK_SETTINGS].flatMap((k) => { const v = store.getSetting(k, ''); return v ? [[k, v]] : [] })) })
  // ---- Mail (Gmail triage) ----
  const mail = deps.mail
  const mailId = (c: { req: { param: (k: string) => string } }) => { const n = Number(c.req.param('id')); return Number.isInteger(n) && n > 0 ? n : null }
  app.get('/api/mail', (c) => {
    const side = c.req.query('side')
    if (side !== 'work' && side !== 'life') return c.json({ error: 'side must be work or life' }, 400)
    if (!mail) return c.json({ configured: false, connected: false, status: 'off', calendarWrite: false, items: [], filed: { receipts: 0, newsletters: 0, books: 0, spam: 0 }, actions: [] })
    return c.json(mail.view(side, new Date().toISOString()))
  })
  // Runs a mail action; MailError keeps its own status, anything else is a 502 (Gmail / model failed).
  const mailCall = async (c: any, run: (id: number) => Promise<unknown> | unknown, needsId = true) => {
    const id = needsId ? mailId(c) : 0
    if (!mail || !mail.connected()) return c.json({ error: 'mail not connected' }, 503)
    if (id === null) return c.json({ error: 'bad id' }, 400)
    try { return c.json(await run(id)) } catch (e) {
      if (e instanceof MailError) return c.json({ error: e.message }, e.status)
      return c.json({ error: 'mail request failed' }, 502)
    }
  }
  app.get('/api/mail/:id/message', (c) => mailCall(c, (id) => mail!.message(id)))
  app.post('/api/mail/sync', (c) => mailCall(c, () => mail!.sync(new Date().toISOString()), false))
  app.post('/api/mail/:id/draft', (c) => {
    return ai ? mailCall(c, (id) => mail!.draft(id)) : c.json({ error: 'no ai' }, 503)
  })
  app.post('/api/mail/:id/done', (c) => mailCall(c, (id) => { mail!.done(id); return { ok: true } }))
  app.get('/api/mail/rules', (c) => mailCall(c, () => mail!.rules(), false))
  app.delete('/api/mail/rules/:sender', (c) => mailCall(c, () => { mail!.removeRule(decodeURIComponent(c.req.param('sender'))); return { ok: true } }, false))
  app.get('/api/mail/watch', (c) => mailCall(c, () => mail!.watch(), false))
  app.post('/api/mail/watch', async (c) => {
    const b = await body(c)
    if (typeof b.match !== 'string' || typeof b.label !== 'string') return bad(c, 'match and label are required')
    return mailCall(c, () => { mail!.addWatch(b.match, b.label); return mail!.watch() }, false)
  })
  app.delete('/api/mail/watch/:match', (c) => mailCall(c, () => { mail!.removeWatch(decodeURIComponent(c.req.param('match'))); return { ok: true } }, false))
  app.post('/api/mail/:id/relabel', async (c) => {
    const a = (await body(c)).action
    if (typeof a !== 'string' || !RELABEL_ACTIONS.includes(a as MailAction)) return bad(c, `action must be one of ${RELABEL_ACTIONS.join(', ')}`)
    return mailCall(c, (id) => mail!.relabel(id, a as MailAction))
  })
  app.post('/api/books/from-mail/:id', (c) => mailCall(c, (id) => mail!.bookFromMail(id)))
  app.post('/api/mail/:id/undo', (c) => mailCall(c, async (id) => { await mail!.undo(id); return { ok: true } }))

  // ---- Books list ----
  app.get('/api/books', (c) => c.json(listBooks(db)))
  app.post('/api/books', async (c) => {
    const b = await body(c)
    const title = typeof b.title === 'string' ? b.title.trim() : ''
    if (!title) return bad(c, 'title required')
    const author = typeof b.author === 'string' && b.author.trim() ? b.author.trim() : null
    const book = addBook(db, { title, author }, new Date().toISOString())
    if (book) deps.bookAdded?.()
    return book ? c.json(book, 201) : c.json({ error: 'already on the list' }, 409)
  })
  app.patch('/api/books/:id', async (c) => {
    const id = Number(c.req.param('id'))
    const status = (await body(c)).status
    if (!isBookStatus(status)) return bad(c, `status must be one of ${BOOK_STATUSES.join(', ')}`)
    const book = Number.isInteger(id) ? setBookStatus(db, id, status) : null
    return book ? c.json(book) : c.json({ error: 'not found' }, 404)
  })

  // Owner only. One list of ids in the order he set: sort_order = index, all or nothing.
  app.post('/api/books/order', async (c) => {
    if (!stackAllowed(c)) return c.json({ error: 'owner only' }, 403)
    const ids = (await body(c)).ids
    if (!Array.isArray(ids) || !ids.length || ids.length > 500 || !ids.every((n) => Number.isInteger(n)) || new Set(ids).size !== ids.length) return bad(c, 'ids must be a list of book ids')
    const have = db.prepare(`SELECT count(*) AS n FROM books WHERE id IN (${ids.map(() => '?').join(',')})`).get(...ids) as { n: number }
    if (have.n !== ids.length) return bad(c, 'unknown book id')
    const upd = db.prepare('UPDATE books SET sort_order = ? WHERE id = ?')
    db.exec('BEGIN')
    try { ids.forEach((id: number, i: number) => upd.run(i, id)); db.exec('COMMIT') } catch (e) { db.exec('ROLLBACK'); throw e }
    return c.json({ ok: true })
  })
  app.get('/api/books/:id/cover', (c) => {
    const id = digits(c.req.param('id'))
    const row = id === null ? undefined : db.prepare('SELECT cover FROM books WHERE id = ?').get(id) as { cover: string | null } | undefined
    if (!row?.cover) return c.json({ error: 'not found' }, 404)
    try { return new Response(readFileSync(resolve(dataRoot, row.cover)), { headers: { 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=86400' } }) } catch { return c.json({ error: 'not found' }, 404) }
  })
  // "Catch me up" button: the re-entry brief for one book (stored for 6 h, so a second tap costs nothing).
  app.post('/api/books/:id/catchup', async (c) => {
    const id = Number(c.req.param('id'))
    if (!Number.isInteger(id) || !bookMemory(db, id)) return c.json({ error: 'not found' }, 404)
    return c.json({ text: await catchUpFor(db, '', new Date().toISOString(), () => null, () => ({ id }), deps.briefWriter) })
  })
  app.post('/api/books/:id/format', async (c) => {
    const id = Number(c.req.param('id'))
    const format = (await body(c)).format
    if (!isBookFormat(format)) return bad(c, `format must be one of ${BOOK_FORMATS.join(', ')}`)
    const book = Number.isInteger(id) ? setBookFormat(db, id, format) : null
    return book ? c.json(book) : c.json({ error: 'not found' }, 404)
  })

  // ---- Book memory: what he has read, his place, and web recaps on tap ----
  const bookId = (c: { req: { param: (n: string) => string } }) => { const id = Number(c.req.param('id')); return Number.isInteger(id) ? id : null }
  const memoryOf = async (id: number) => {
    const m = bookMemory(db, id)
    if (!m) return null
    let storySoFar: string | null = null
    if (m.notes.length) {
      const key = [m.place.chapter, m.place.page, m.notes.length, Math.max(...m.notes.map((n) => n.id)), m.notes.reduce((t, n) => t + n.note.length, 0)].join(':')
      const cached = db.prepare('SELECT recap, recap_key FROM books WHERE id = ?').get(id) as { recap: string | null; recap_key: string | null }
      if (cached.recap && cached.recap_key === key && !cached.recap.includes('(from the web)')) storySoFar = cached.recap
      else if (ai) {
        try {
          storySoFar = await ai.storySoFar({ title: m.book.title, notes: m.notes.map((n) => ({ chapter: n.chapter, note: n.note, fromWeb: n.source === 'web' })) })
          db.prepare('UPDATE books SET recap = ?, recap_key = ? WHERE id = ?').run(storySoFar, key, id)
        } catch { /* the memory still loads without a recap */ }
      }
    }
    return { ...m, storySoFar, partlyWeb: storySoFar !== null && m.notes.some((n) => n.source === 'web'), pagesPerHour: pagesPerHour(db, id), session: sessionOf(store, id) }
  }
  app.get('/api/books/:id/memory', async (c) => {
    const id = bookId(c)
    const m = id === null ? null : await memoryOf(id)
    return m ? c.json(m) : c.json({ error: 'not found' }, 404)
  })
  app.post('/api/books/:id/place', async (c) => {
    const id = bookId(c)
    if (id === null || !bookMemory(db, id)) return c.json({ error: 'not found' }, 404)
    const b = await body(c)
    if (b.chapter != null && chapterNum(b.chapter) === null) return bad(c, 'Chapter must be 1-500')
    if (b.page != null && pageNum(b.page) === null) return bad(c, 'Page must be 1-5000')
    const chapter = chapterNum(b.chapter), page = pageNum(b.page)
    if (chapter === null) return bad(c, 'Chapter must be 1-500')
    setPlace(db, id, { chapter, page, pct: null, source: 'chat' }, new Date().toISOString())
    return c.json(await memoryOf(id))
  })
  // A timed read: Start at a page, Stop at a page, and the book gets its own pages-an-hour (src/readingDays.ts).
  app.post('/api/books/:id/session/start', async (c) => {
    const id = bookId(c)
    if (id === null || !bookRow(db, id)) return c.json({ error: 'not found' }, 404)
    const page = pageNum((await body(c)).page)
    if (page === null) return bad(c, 'Page must be 1-5000')
    startRead(store, id, page, new Date().toISOString())
    return c.json(await memoryOf(id))
  })
  app.post('/api/books/:id/session/stop', async (c) => {
    const id = bookId(c), book = id === null ? null : bookRow(db, id)
    if (!book) return c.json({ error: 'not found' }, 404)
    const page = pageNum((await body(c)).page)
    if (page === null) return bad(c, 'Page must be 1-5000')
    const r = stopRead(store, book, page, new Date().toISOString())
    return r.ok ? c.json({ ...r, memory: await memoryOf(book.id) }) : c.json({ error: r.error }, r.status)
  })
  // `hub book-recaps`: a research session files its notes. Same gate as /api/say; chapters at or past his place and chapters with a note are dropped.
  app.post('/api/books/:id/recaps', bodyLimit({ maxSize: 256 * 1024, onError: (c) => c.json({ error: 'too large' }, 413) }), async (c) => {
    if (!boxOnly(c)) return c.json({ error: 'not allowed' }, 403)
    const id = bookId(c)
    const m = id === null ? null : bookMemory(db, id)
    if (!m) return c.json({ error: 'not found' }, 404)
    if (m.place.chapter === null) return bad(c, 'Set which chapter you are on first')
    const b = await body(c)
    if (!Array.isArray(b.recaps) || !b.recaps.every((r: any) => r && Number.isInteger(r.chapter) && typeof r.note === 'string')) return bad(c, 'recaps must be [{chapter, note}]')
    const at = new Date().toISOString(), added = importRecaps(db, id!, b.recaps, at)
    // A chat line only: no phone ping or voice. A bulk import is one call per book, and spoken it used up a day's voice budget (2026-11-07).
    if (added) addTurn(db, { at, source: 'say', who: 'lily', text: `${m.book.title}: added ${added} chapter notes from research.`, untrusted: true })
    return c.json({ added, title: m.book.title })
  })
  // `hub book-research`: a whole-book research file (chapters, characters, places). Same gate as /recaps; the book is named inside the file.
  app.post('/api/book-research', bodyLimit({ maxSize: 4 * 1024 * 1024, onError: (c) => c.json({ error: 'too large' }, 413) }), async (c) => {
    if (!boxOnly(c)) return c.json({ error: 'not allowed' }, 403)
    try { return c.json(importResearch(db, await body(c), new Date().toISOString())) } catch (e) { return bad(c, e instanceof Error ? e.message : 'bad file') }
  })
  // Only on his tap (owner only): one research session reads the whole book and files it with `hub book-research`. Never for an emailed book: its title is someone else's words.
  app.post('/api/books/:id/research', async (c) => {
    if (!stackAllowed(c)) return c.json({ error: 'only you can start research' }, 403)
    const id = bookId(c)
    const m = id === null ? null : bookMemory(db, id)
    if (!m) return c.json({ error: 'not found' }, 404)
    if (m.book.mailId !== null) return bad(c, 'Research is not available for a book from an email')
    if (!deps.stack) return c.json({ error: 'sessions are not set up' }, 503)
    const running = store.db.prepare("SELECT name FROM lily_sessions WHERE text LIKE ? AND status NOT IN ('stopped', 'failed', 'closed') AND started_at >= ? ORDER BY id DESC LIMIT 1")
      .get(`%hub book-research ${researchFilePath(id!)}%`, new Date(Date.now() - 3 * 3_600_000).toISOString()) as { name: string } | undefined
    if (running) return c.json({ session: running.name })
    const r = startSession({ store, ...ingestDeps.stack! }, { text: wholeBookTask(id!, m.book.title, m.book.author), research: true, project: 'brixo', isNew: false, at: new Date().toISOString(), photos: [] })
    const key = markStarted(store, id!, r, new Date().toISOString())
    return key ? c.json({ session: `brixo-${key.slice(8)}` }) : c.json({ error: 'Could not start a session' }, 502)
  })
  // Only on his tap: the web is read for the chapters he has finished and has no note for. Nothing at or past his place is kept.
  app.post('/api/books/:id/web-fill', async (c) => {
    const id = bookId(c)
    const m = id === null ? null : bookMemory(db, id)
    if (!m) return c.json({ error: 'not found' }, 404)
    const pos = m.place.chapter
    if (pos === null) return bad(c, 'Set which chapter you are on first')
    const have = new Set(m.notes.map((n) => n.chapter))
    const missing = Array.from({ length: Math.min(pos - 1, 499) }, (_, i) => i + 1).filter((ch) => !have.has(ch))
    if (!missing.length) return c.json({ added: 0 })
    if (!ai) return c.json({ error: 'no ai' }, 503)
    const at = new Date().toISOString()
    // Each stage only works on the chapters still empty; a stage that fails just hands on to the next.
    const left = () => missing.filter((ch) => !new Set(bookMemory(db, id!)!.notes.map((n) => n.chapter)).has(ch))
    let added = 0, failed = false // failed: a stage errored, so "nothing found" would be a guess
    try { added += importRecaps(db, id!, await ai.webRecaps({ title: m.book.title, author: m.book.author, chapters: missing }), at) }
    catch (e) { failed = true; console.error('book quick fill failed', e instanceof Error ? e.message : 'error') }
    // Gaps left: read chapter-summary pages through our own scraper. Needs FIRECRAWL_URL and FIRECRAWL_KEY.
    const scrapeEnv = deps.scrapeEnv ?? process.env
    if (left().length && scrapeEnv.FIRECRAWL_URL && scrapeEnv.FIRECRAWL_KEY) {
      try {
        const urls = await ai.recapSources({ title: m.book.title, author: m.book.author })
        const pages = await scrapePages(urls, scrapeEnv, deps.scrapeFetch)
        if (pages.length) added += importRecaps(db, id!, await ai.recapsFromPages({ title: m.book.title, author: m.book.author, chapters: left(), pages }), at)
      } catch (e) {
        failed = true; console.error('book scraper fill failed', e instanceof Error ? e.message : 'error')
      }
    }
    // Still gaps: Robin's own app hands them to one research session, which files the notes with `hub book-recaps`.
    // Never for a book that came from an email: its title is someone else's words and would become a session's instructions.
    const gaps = left()
    if (gaps.length && m.book.mailId === null && deps.stack && stackAllowed(c)) {
      const running = store.db.prepare("SELECT name FROM lily_sessions WHERE text LIKE ? AND status NOT IN ('stopped', 'failed', 'closed') AND started_at >= ? ORDER BY id DESC LIMIT 1")
        .get(`%hub book-recaps ${id} %`, new Date(Date.now() - 3 * 3_600_000).toISOString()) as { name: string } | undefined
      if (running) return c.json({ added, session: running.name })
      const r = startSession({ store, ...ingestDeps.stack! }, { text: researchTask(id!, m.book.title, m.book.author, gaps), research: true, project: 'brixo', isNew: false, at, photos: [] }) // a session in this project, never a new folder named after the book
      const key = r.entryKeys.find((k) => k.startsWith('session:'))
      if (key) return c.json({ added, session: `brixo-${key.slice(8)}` })
    }
    if (!added && failed) return c.json({ error: 'Could not reach the web recaps' }, 502)
    return c.json({ added })
  })

  // ---- Book art: comics and pictures. Files are looked up by (art id, panel n); a client never sends a path. ----
  const digits = (v: string) => (/^\d{1,9}$/.test(v) ? Number(v) : null)
  app.get('/api/books/:id/art', (c) => {
    const id = bookId(c)
    if (id === null || !bookMemory(db, id)) return c.json({ error: 'not found' }, 404)
    const arts = db.prepare('SELECT id, kind, chapter, upto_page, status, created_at, meanwhile FROM book_art WHERE book_id = ? ORDER BY created_at DESC, id DESC').all(id) as { id: number; kind: string; chapter: number; upto_page: number | null; status: string; created_at: string; meanwhile: string | null }[]
    const panels = db.prepare('SELECT n, caption, bubbles, loc, status, path FROM book_panels WHERE art_id = ? ORDER BY n')
    return c.json(arts.map((a) => ({
      id: a.id, kind: a.kind, chapter: a.chapter, uptoPage: a.upto_page, status: a.status, createdAt: a.created_at, meanwhile: ((): unknown[] => { try { const m = JSON.parse(a.meanwhile ?? '[]'); return Array.isArray(m) ? m : [] } catch { return [] } })(),
      panels: (panels.all(a.id) as { n: number; caption: string; bubbles: string; loc: string | null; status: string; path: string | null }[]).map((p) => ({
        n: p.n, caption: p.caption, ...(p.loc ? { loc: p.loc } : {}), bubbles: JSON.parse(p.bubbles) as unknown[], status: p.status, ...(p.status === 'ready' ? { url: `/api/art/${a.id}/panel/${p.n}?v=${p.path?.match(/-(\d{13})\.jpg$/)?.[1] ?? 0}` } : {}),
      })),
    })))
  })
  app.get('/api/art/:artId/panel/:n', (c) => {
    const artId = digits(c.req.param('artId')), n = digits(c.req.param('n'))
    const row = artId === null || n === null ? undefined : db.prepare("SELECT path FROM book_panels WHERE art_id = ? AND n = ? AND status = 'ready'").get(artId, n) as { path: string | null } | undefined
    if (!row?.path) return c.json({ error: 'not found' }, 404)
    const file = resolve(dataRoot, row.path)
    try { if (!statSync(file).isFile()) throw new Error('not a file') } catch { return c.json({ error: 'not found' }, 404) }
    return new Response(readFileSync(file), { headers: { 'Content-Type': sniffImage(file) ?? (/\.jpe?g$/i.test(file) ? 'image/jpeg' : 'image/png'), 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=3600' } })
  })
  app.post('/api/books/:id/comic', async (c) => {
    if (!stackAllowed(c)) return c.json({ error: ART_OWNER_ONLY }, 403) // drawing spends his daily picture cap: owner only
    const id = bookId(c)
    if (id === null || !bookMemory(db, id)) return c.json({ error: 'not found' }, 404)
    if (!deps.art) return c.json({ error: 'pictures are not set up' }, 503)
    const chapter = chapterNum((await body(c)).chapter)
    if (chapter === null) return bad(c, 'Chapter must be 1-500')
    return c.json({ reply: deps.art.comic(id, chapter) }, 202)
  })
  // "Make a picture of these pages?" after a page snap: draws his newest photographed page.
  app.post('/api/books/:id/page-picture', (c) => {
    if (!stackAllowed(c)) return c.json({ error: ART_OWNER_ONLY }, 403)
    const id = bookId(c)
    const m = id === null ? null : bookMemory(db, id)
    if (id === null || !m) return c.json({ error: 'not found' }, 404)
    if (!deps.art) return c.json({ error: 'pictures are not set up' }, 503)
    const n = db.prepare("SELECT note, chapter FROM book_notes WHERE book_id = ? AND source = 'photo' ORDER BY id DESC LIMIT 1").get(id) as { note: string; chapter: number } | undefined
    if (!n) return c.json({ reply: 'Snap a page first.' })
    return c.json({ reply: deps.art.scene(id, n.note, n.chapter, n.chapter === m.place.chapter ? m.place.page : null) }, 202)
  })
  app.post('/api/art/:artId/panel/:n/redo', (c) => {
    if (!stackAllowed(c)) return c.json({ error: ART_OWNER_ONLY }, 403)
    const artId = digits(c.req.param('artId')), n = digits(c.req.param('n'))
    if (artId === null || n === null || !db.prepare('SELECT 1 FROM book_panels WHERE art_id = ? AND n = ?').get(artId, n)) return c.json({ error: 'not found' }, 404)
    if (!deps.art) return c.json({ error: 'pictures are not set up' }, 503)
    return c.json({ reply: deps.art.redoPanel(artId, n) }, 202)
  })
  // "Not right?": his comment on one panel. Owner only like Redo; the redraw spends the daily picture cap.
  app.post('/api/art/:artId/panel/:n/feedback', async (c) => {
    if (!stackAllowed(c)) return c.json({ error: ART_OWNER_ONLY }, 403)
    const artId = digits(c.req.param('artId')), n = digits(c.req.param('n'))
    if (artId === null || n === null || !db.prepare('SELECT 1 FROM book_panels WHERE art_id = ? AND n = ?').get(artId, n)) return c.json({ error: 'not found' }, 404)
    if (!deps.art) return c.json({ error: 'pictures are not set up' }, 503)
    const text = (await body(c)).text
    if (typeof text !== 'string' || !text.trim() || text.trim().length > 500) return bad(c, 'Say what is wrong in 1-500 characters')
    return c.json({ reply: deps.art.panelFeedback(artId, n, text.trim()) }, 202)
  })
  app.get('/api/books/:id/art-notes', (c) => {
    const id = bookId(c)
    if (id === null || !bookMemory(db, id)) return c.json({ error: 'not found' }, 404)
    return c.json(db.prepare('SELECT id, note, at FROM book_art_notes WHERE book_id = ? ORDER BY id DESC').all(id))
  })
  app.delete('/api/books/:id/art-notes/:noteId', (c) => {
    if (!stackAllowed(c)) return c.json({ error: ART_OWNER_ONLY }, 403)
    const id = bookId(c), noteId = digits(c.req.param('noteId'))
    if (id === null || noteId === null || !db.prepare('DELETE FROM book_art_notes WHERE id = ? AND book_id = ?').run(noteId, id).changes) return c.json({ error: 'not found' }, 404)
    portraitsOutdated(db, id)
    return c.json({ ok: true })
  })
  app.post('/api/books/:id/style', async (c) => {
    if (!stackAllowed(c)) return c.json({ error: ART_OWNER_ONLY }, 403)
    const id = bookId(c)
    if (id === null || !bookMemory(db, id)) return c.json({ error: 'not found' }, 404)
    if (!deps.art) return c.json({ error: 'pictures are not set up' }, 503)
    const style = (await body(c)).style
    if (typeof style !== 'string' || !style.trim() || style.trim().length > 80) return bad(c, 'Style must be 1-80 characters')
    return c.json({ reply: deps.art.setStyle(id, style.trim()) })
  })
  app.post('/api/books/:id/redraw', async (c) => {
    if (!stackAllowed(c)) return c.json({ error: ART_OWNER_ONLY }, 403)
    const id = bookId(c)
    if (id === null || !bookMemory(db, id)) return c.json({ error: 'not found' }, 404)
    if (!deps.art) return c.json({ error: 'pictures are not set up' }, 503)
    const name = (await body(c)).name
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 60) return bad(c, 'Name required')
    return c.json({ reply: deps.art.redraw(id, name.trim()) }, 202)
  })

  // People tab pictures. Only people bookMemory shows (never past his place); the client names a character id, never a path.
  app.get('/api/books/:id/portraits', (c) => {
    const id = bookId(c)
    const m = id === null ? null : bookMemory(db, id)
    if (id === null || !m) return c.json({ error: 'not found' }, 404)
    const state = deps.art?.portraitState(id) ?? { making: [], failed: false, canDraw: false }
    const people = m.characters.map((p) => {
      const cid = characterId(db, id, p.name)
      const pic = cid === null ? null : portraitOf(db, cid, m)
      const status = cid !== null && state.making.includes(cid) ? 'making' : pic ? 'ready' : 'none'
      return { name: p.name, status, ...(pic ? { url: `/api/books/${id}/portraits/${cid}?v=${Date.parse(pic.made_at)}` } : {}) }
    })
    return c.json({ left: Math.max(0, picturesLeft(db, new Date().toISOString())), failed: state.failed, canDraw: stackAllowed(c) && state.canDraw, people })
  })
  app.get('/api/books/:id/portraits/:characterId', async (c) => {
    const id = bookId(c), cid = digits(c.req.param('characterId'))
    const m = id === null ? null : bookMemory(db, id)
    const row = !m || cid === null ? undefined : db.prepare('SELECT name FROM book_characters WHERE id = ? AND book_id = ?').get(cid, id) as { name: string } | undefined
    const pic = row && m!.characters.some((p) => p.name.toLowerCase() === row.name.toLowerCase()) ? portraitOf(db, cid!, m!) : null
    if (!pic) return c.json({ error: 'not found' }, 404)
    const png = resolve(dataRoot, pic.path)
    const file = c.req.query('full') === '1' ? png : await smallCopy(png)
    return new Response(readFileSync(file), { headers: { 'Content-Type': sniffImage(file) ?? 'image/png', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=3600' } })
  })
  app.post('/api/books/:id/portraits', async (c) => {
    if (!stackAllowed(c)) return c.json({ error: ART_OWNER_ONLY }, 403)
    const id = bookId(c)
    if (id === null || !bookMemory(db, id)) return c.json({ error: 'not found' }, 404)
    if (!deps.art) return c.json({ error: 'pictures are not set up' }, 503)
    const { name, again } = await body(c)
    if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.trim().length > 120)) return bad(c, 'Name must be 1-120 characters')
    if (again !== undefined && typeof again !== 'boolean') return bad(c, 'again must be true or false')
    if (again && name === undefined) return bad(c, 'Name required')
    return c.json({ reply: deps.art.portraits(id, name?.trim(), again === true) }, 202)
  })

  // ---- Kitchen list ----
  app.get('/api/kitchen', (c) => c.json(kitchenList(db)))
  app.post('/api/kitchen', async (c) => {
    const b = await body(c)
    const item = typeof b.item === 'string' ? b.item.trim().slice(0, 60) : ''
    if (!item) return bad(c, 'item required')
    kitchenAdd(db, item, typeof b.qty === 'string' && b.qty.trim() ? b.qty.trim().slice(0, 30) : null, new Date().toISOString())
    return c.json(kitchenList(db).find((k) => k.item.toLowerCase() === item.toLowerCase()), 201)
  })
  app.delete('/api/kitchen/:id', (c) => db.prepare('DELETE FROM kitchen WHERE id = ?').run(Number(c.req.param('id'))).changes ? c.json({ ok: true }) : c.json({ error: 'not found' }, 404))

  // ---- Shopping list ----
  app.get('/api/shopping', (c) => c.json(shoppingList(db)))
  app.post('/api/shopping', async (c) => {
    const b = await body(c)
    const item = typeof b.item === 'string' ? b.item.trim().slice(0, 60) : ''
    if (!item) return bad(c, 'item required')
    shoppingAdd(db, item, typeof b.qty === 'string' && b.qty.trim() ? b.qty.trim().slice(0, 30) : null, new Date().toISOString())
    return c.json(shoppingList(db).find((k) => k.item.toLowerCase() === item.toLowerCase()), 201)
  })
  app.post('/api/shopping/:id/bought', (c) => {
    const row = shoppingList(db).find((k) => k.id === Number(c.req.param('id')))
    if (!row) return c.json({ error: 'not found' }, 404)
    shoppingBought(db, row.item, new Date().toISOString())
    return c.json({ ok: true })
  })
  app.delete('/api/shopping/:id', (c) => db.prepare('DELETE FROM shopping WHERE id = ?').run(Number(c.req.param('id'))).changes ? c.json({ ok: true }) : c.json({ error: 'not found' }, 404))

  // ---- Past time ----
  app.post('/api/blocks/past', async (c) => {
    const b = await body(c)
    if (!isReadingMinutes(b.minutes)) return bad(c, 'minutes must be a whole number, 1-600')
    if (b.lane !== 'client' && b.lane !== 'own' && b.lane !== 'life') return bad(c, 'lane must be client, own or life')
    return c.json(loggedPast(store, { minutes: b.minutes, lane: b.lane }, new Date().toISOString()), 201)
  })

  // ---- Reading log ----
  app.get('/api/reading/day', (c) => {
    const day = c.req.query('day') ?? ''
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) return bad(c, 'day must be YYYY-MM-DD')
    return c.json(readingOn(db, day))
  })
  app.get('/api/history', (c) => {
    const day = c.req.query('day') ?? ''
    const now = new Date().toISOString()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) return bad(c, 'day must be YYYY-MM-DD')
    if (day > localDay(now)) return bad(c, 'day cannot be in the future')
    return c.json(historyOn(db, day, now))
  })
  app.post('/api/reading', async (c) => {
    const b = await body(c)
    if (!isReadingMinutes(b.minutes)) return bad(c, 'minutes must be a whole number, 1-600')
    if (!isReadingFormat(b.format)) return bad(c, 'format must be book or audio')
    let book = null
    if (b.bookId != null) {
      book = Number.isInteger(b.bookId) ? listBooks(db).find((x) => x.id === b.bookId) ?? null : null
      if (!book) return bad(c, 'book not found')
    }
    const r = logReading(store, { minutes: b.minutes, format: b.format, book }, new Date().toISOString())
    return c.json({ ...r.log, reply: r.reply }, 201)
  })

  // ---- Dailies ----
  const dailyId = (c: { req: { param: (k: string) => string } }) => { const n = Number(c.req.param('id')); return Number.isInteger(n) ? n : -1 }
  // Today's by default; ?all=1 is every active daily with its weekdays (the edit sheet).
  app.get('/api/dailies', (c) => c.json(c.req.query('all') === '1' ? listDailies(db) : dailiesToday(db, new Date().toISOString())))
  app.post('/api/dailies', async (c) => {
    const b = await body(c)
    const title = typeof b.title === 'string' ? b.title.trim() : ''
    if (!title) return bad(c, 'title required')
    const days = b.days === undefined ? undefined : parseDays(b.days)
    if (days === null) return bad(c, 'days must be weekdays like mon, tue')
    return c.json(addDaily(db, { title, days }, new Date().toISOString()), 201)
  })
  app.patch('/api/dailies/:id', async (c) => {
    const id = dailyId(c)
    const b = await body(c)
    if (b.title !== undefined && (typeof b.title !== 'string' || !b.title.trim())) return bad(c, 'title required')
    const days = b.days === undefined ? undefined : parseDays(b.days)
    if (days === null) return bad(c, 'days must be weekdays like mon, tue')
    if (b.position !== undefined && !(Number.isInteger(b.position) && b.position >= 0)) return bad(c, 'position must be a whole number')
    const d = updateDaily(db, id, { title: b.title?.trim(), days, position: b.position })
    return d ? c.json(d) : c.json({ error: 'not found' }, 404)
  })
  app.delete('/api/dailies/:id', (c) => (removeDaily(db, dailyId(c)) ? c.json({ ok: true }) : c.json({ error: 'not found' }, 404)))
  app.post('/api/dailies/:id/tick', async (c) => {
    const body = await c.req.json().catch(() => ({})) as { done?: unknown }
    const r = toggleTick(db, dailyId(c), new Date().toISOString(), body?.done === true)
    return r ? c.json(r) : c.json({ error: 'not found, or not scheduled today' }, 404)
  })

  // ---- Slop check: a link or pasted text, judged by Jev ----
  app.post('/api/slop', async (c) => {
    if (!deps.slop) return c.json({ error: 'slop check off' }, 503)
    const b = await c.req.json().catch(() => null) as { input?: unknown } | null
    if (typeof b?.input !== 'string') return bad(c, 'input must be text')
    try { return c.json(await deps.slop.check(b.input)) } catch (e) {
      if (e instanceof SlopInputError) return bad(c, e.message)
      return c.json({ error: 'Could not check that right now. Try again in a minute.' }, 502)
    }
  })

  // What Lily remembers (turns.ts). He adds facts by telling her; the app lists and deletes.
  app.get('/api/memory', (c) => c.json(allMemory(db)))
  app.delete('/api/memory/:id', (c) => (deleteMemory(db, Number(c.req.param('id'))) ? c.json({ ok: true }) : c.json({ error: 'not found' }, 404)))
  // The shared conversation for the Talk screen. No untrusted flag leaves the server.
  app.get('/api/turns', (c) => c.json(recentTurns(db, new Date().toISOString())))

  app.get('/api/voices', async (c) => {
    if (!deps.voices) return c.json({ error: 'voices not available' }, 502)
    try { return c.json({ current: deps.voices.current(), voices: await deps.voices.list() }) } catch { return c.json({ error: "couldn't load the voices" }, 502) }
  })
  // Made once per voice and kept, so replaying spends no voice credits. Delete data/voices/samples after changing the line or model.
  app.get('/api/voices/:id/sample', async (c) => {
    if (!deps.voices || !deps.voiceSample) return c.json({ error: 'voices not available' }, 502)
    const id = c.req.param('id')
    try {
      if (!(await deps.voices.list()).some((v) => v.id === id)) return c.json({ error: 'unknown voice' }, 404)
      const path = join(voicesDir, 'samples', `${id}.ogg`) // id is one ElevenLabs listed, not his input
      if (existsSync(path)) return c.body(new Uint8Array(readFileSync(path)), 200, { 'content-type': 'audio/ogg' })
      const clip = await deps.voiceSample(id)
      if (!clip?.length) return c.json({ error: 'no voice available' }, 503)
      mkdirSync(join(voicesDir, 'samples'), { recursive: true })
      writeFileSync(`${path}.tmp`, clip)
      renameSync(`${path}.tmp`, path) // a crash mid-write must not leave a broken sample that is kept forever
      return c.body(new Uint8Array(clip), 200, { 'content-type': 'audio/ogg' })
    } catch (e) {
      console.error('voice sample failed', e instanceof Error ? e.message : 'error')
      return c.json({ error: "couldn't make the sample" }, 502)
    }
  })
  app.get('/api/settings', (c) => c.json({ ...settings(), features: featuresOn(process.env), extras: shippedFeatures().map((id) => ({ id, name: FEATURE_NAME[id], on: featureOn(id) })) })) // both read-only: PUT hits the unknown-setting 400
  app.get('/api/mood-lines', (c) => c.json(store.moodLines(30)))
  app.post('/api/mood-lines/:id/rate', async (c) => {
    const b = await body(c)
    if (b.rating !== null && b.rating !== 'up' && b.rating !== 'down') return bad(c, 'rating must be up, down, or null')
    const id = Number(c.req.param('id'))
    if (!Number.isSafeInteger(id) || id < 1 || !store.rateMoodLine(id, b.rating)) return c.json({ error: 'not found' }, 404)
    return c.json({ ok: true })
  })
  app.put('/api/settings', async (c) => {
    const b = await body(c)
    if (typeof b.owner_name === 'string') b.owner_name = b.owner_name.trim()
    const entries = Object.entries(b)
    const ownerWas = store.getSetting('owner_name', '')
    const after = { owner_name: ownerWas, assistant_name: store.getSetting('assistant_name', SETTING_DEFAULTS.assistant_name!), ...b }
    for (const [k, v] of entries) {
      if (!(k in SETTING_DEFAULTS) && !LOOK_SETTINGS.has(k)) return bad(c, `unknown setting ${k}`)
      const err = settingError(k, v, after)
      if (err) return bad(c, err)
    }
    const lane = (k: 'client_min' | 'own_min') => String(k in b ? b[k] : store.getSetting(k, SETTING_DEFAULTS[k]))
    if (('client_min' in b || 'own_min' in b) && Number(lane('client_min')) === 0 && Number(lane('own_min')) === 0) return bad(c, 'at least one lane needs minutes')
    for (const [k, v] of entries) {
      if (k === 'nudge') setNudge(store, v === 'on') // same path as the "nudge on" reply: on also clears the back-off
      else store.setSetting(k, String(v))
    }
    if (store.getSetting('owner_name', '') !== ownerWas) deps.onOwnerChange?.()
    return c.json(settings())
  })

  return app
}
