import { Hono, type Context } from 'hono'
import { featuresOn } from './features.js'
import { currentLang } from './learnLang.js'
import { londonTime, type CalEvent } from './calendar.js'
import { localDay } from './day.js'
import { proteinTarget, proteinToday } from './evening.js'
import { kcalTarget } from './kcal.js'
import { MENU_APPS, clip, imageType, type Card, type PictureStore } from './deskCards.js'
import type { ScreenHolder } from './onScreen.js'
import { applyAdapted, carryOn, cookStep, forFace, haveAll, loadCook, loadCookState, missingTapLine, saveCook, unticked, untickedAll, usedAsk, usedRows, type Cook, type Kitchen, type WaitingCook } from './cooking.js'
import type { Adapted } from './cookResearch.js'
import { cookFinish } from './cookEnd.js'
import { pauseTimer, resumeTimer, startTimer, stopTimer } from './cookTimers.js'
import { readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { addMicTest, type MicTestDeps } from './deskMicTest.js'
import { addWakeClips, type WakeClipsDeps } from './deskWakeClips.js'
import { VOICE_MOODS } from './voiceMood.js'
import type { Store } from './store.js'
import { waterToday } from './water.js'
import { answerOnDesk, currentBubble, markShown, takePendingCard } from './bubbles.js'
import type { DatabaseSync } from 'node:sqlite'
import { ALERT_DEVICE, SPOKEN_TEST, type PhoneAlerts } from './phoneAlerts.js'

// The desk robot's own routes. The face page polls status once a minute for things to react to; nothing here is spoken.
export type DeskEvents = (fromIso: string, toIso: string) => Promise<CalEvent[] | null>
export type DeskStatus = {
  design: 'making' | 'waiting' | null // the engineer's job, for the face's one still line. No title, no words.
  cursor: number
  owner: string // the setting owner_name as saved, '' when unset: the greet says "Hi, <name>" or just "Hi"
  nextMeeting: { title: string; at: string } | null
  kcalLeft: number | null; proteinLeft: number | null; steps: number | null
  water: { ml: number; goal: number } | null // today's water: the face sips when it rises, and nudges when he is behind
  events: { key: string; mood: 'proud' | 'excited' | 'worried'; text: string }[] // text: the 3 s caption under the face, so a silent change of face explains itself
  card: Card | null // a card an app tap opened: handed over once, up to 60 s late
  memory: { id: number; text: string; at: string } | null // a fact Brixo just saved, for 90 s (the desk shows the badge 8 s, once per id): the desk shows a small badge, no beep
  bubble: { id: number; kind: string; text: string; action: boolean; expiresAt: string; beep?: false } | null // the speech bubble to draw (action: it has Yes / Not now)
  cook: ((Cook | WaitingCook) & { now: number }) | null // cooking mode: the saved recipe plus Hub's clock (the face shifts timer ends into its own), so a reloaded face draws it again
}

const ADAPT_CAP_MS = 10_000
export const ADAPT_FAIL_NOTE = "Couldn't change the recipe. Carrying on as written."
const CAL_CACHE_MS = 5 * 60_000
const MEETING_SOON_MS = 10 * 60_000
const DAY_MS = 24 * 3_600_000
// xp_events reasons the face reacts to: a goal hit is proud, a level or a quest is excited. Every other reason is ignored.
const REACTIONS: [RegExp, 'proud' | 'excited', (m: RegExpExecArray) => string][] = [
  [/^steps:/, 'proud', () => 'Step goal hit'], [/^protein:/, 'proud', () => 'Protein goal hit'], [/^water:/, 'proud', () => 'Water goal hit'],
  [/^level:(\d+)/, 'excited', (m) => `Level ${m[1]}`], [/^quest:/, 'excited', () => 'Quest done'],
]

const GAME_STATES = ['ready', 'count', 'shoot', 'reveal', 'again', 'match', 'cancelled', 'off', 'dots1', 'dots2'] // dots1, dots2: start pumps 1 and 2 from idle
const GAME_SHAPES = ['rock', 'paper', 'scissors']
const GAME_WHYS = ['hand', 'idle', 'camera', 'busy', 'tap', 'done', 'menu'] // menu: the Menu button
const GAME_DROPS = ['gap', 'lost', 'open', 'side'] // why a count was dropped (desk-app Rps.kt PumpDrop)
const TTT_STATES = ['ready', 'turn', 'think', 'result', 'cancelled', 'off']
const C4_STATES = ['ready', 'turn', 'think', 'result', 'over', 'cancelled', 'off']
const C4_WHYS = [...GAME_WHYS, 'time'] // time: the break's 5 minutes were up
const MENU_STATES = ['open', 'picked', 'cancelled', 'off', 'hint', 'closed'] // hint: a fist pair was held too high for 1 s ("Lower your fists")
const MENU_WHYS = [...GAME_WHYS, 'voice'] // voice: a game asked for by voice took the menu's place
const MENU_GAMES = ['rps', 'ttt', 'focus', 'copy', 'edge', 'dots', 'countdown', 'russian', 'engineer', 'games', 'back', ...MENU_APPS, 'mood', ...VOICE_MOODS] // every tile name a phone's menu can send
const COPY_STATES = ['ready', 'show', 'turn', 'won', 'miss', 'over', 'cancelled', 'off']
const COPY_SHAPES = ['rock', 'paper', 'scissors']
const EDGE_STATES = ['play', 'round', 'over', 'cancelled', 'off']
const EDGE_SHAPES = ['car', 'truck']
const DOTS_STATES = ['play', 'round', 'over', 'cancelled', 'off']
const DOTS_KINDS = ['start', 'join', 'error']
const CD_STATES = ['play', 'round', 'over', 'cancelled', 'off']
const CD_KINDS = ['start', 'step', 'bad', 'undo']
const CD_OPS = ['add', 'sub', 'mul', 'div']

const MEMORY_FLASH_MS = 90_000 // the desk polls every 60 s, so it must see a fresh memory; the desk itself shows the badge 8 s, once per id
function memoryFlash(db: DatabaseSync, nowIso: string): { id: number; text: string; at: string } | null {
  const r = db.prepare('SELECT id, at, text FROM lily_memory ORDER BY id DESC LIMIT 1').get() as { id: number; at: string; text: string } | undefined
  const age = r ? Date.parse(nowIso) - Date.parse(r.at) : Infinity
  return r && age >= 0 && age <= MEMORY_FLASH_MS ? { id: r.id, text: r.text.split(/\s+/).slice(0, 6).join(' '), at: r.at } : null
}

export function createDeskApi(store: Store, deps: { allowed(c: Context): boolean; events?: DeskEvents; pictures?: PictureStore; now?: () => string; micTest?: MicTestDeps; wakeClips?: WakeClipsDeps; gameLine?: (id: string) => Buffer | null; cookDir?: string; cookAlert?: () => void; cookKitchen?: Kitchen; cookAdapt?: (c: Cook, ids: string[], said: string) => Promise<Adapted | null>; screen?: ScreenHolder; alerts?: Pick<PhoneAlerts, 'claim' | 'release' | 'status' | 'test' | 'push' | 'clips' | 'clip'>; testSay?: (text: string) => Promise<Buffer | null>; design?: () => 'making' | 'waiting' | null }): Hono {
  const app = new Hono()
  const db = store.db
  const now = deps.now ?? (() => new Date().toISOString())
  let cal: { at: number; list: CalEvent[] } | null = null
  const cookDir = deps.cookDir ?? 'data/cook'
  const withNow = <T extends Cook | WaitingCook>(c: T | null): (T & { now: number }) | null => (c ? { ...((c.recipe ? forFace(c) : c) as T), now: Date.parse(now()) } : null)

  const kitchenRows = (): string[] => { try { return deps.cookKitchen?.list() ?? [] } catch (e) { console.error('kitchen not read', e instanceof Error ? e.message : 'error'); return [] } }
  // "Leave out" by tap: the same model and result handling as the voice answer, run after the tap is answered.
  const adaptByTap = async (busy: Cook, ids: string[], adapt: NonNullable<typeof deps.cookAdapt>) => {
    let r: Adapted | null = null, cap: NodeJS.Timeout | undefined
    try { r = await Promise.race([adapt(busy, ids, 'leave it out'), new Promise<null>((res) => { cap = setTimeout(() => res(null), ADAPT_CAP_MS) })]) } catch (e) { console.error('cook missing adapt failed', e instanceof Error ? e.message : 'error') }
    clearTimeout(cap)
    const cur = loadCook(db, now())
    if (!cur || cur.id !== busy.id || !cur.missing) return // he moved on, or ended cooking, while the model wrote
    const a = applyAdapted(cur, ids, r, deps.cookKitchen, now(), 'Tap')
    saveCook(db, r ? a.cook : { ...a.cook, note: ADAPT_FAIL_NOTE })
  }

  // The next 24 h of his diary, read at most once in 5 minutes. Any failure is "no meeting": the face must never show an error for this.
  const upcoming = async (nowMs: number): Promise<CalEvent[]> => {
    if (cal && nowMs - cal.at < CAL_CACHE_MS) return cal.list
    let list: CalEvent[] = []
    try { list = (await deps.events?.(new Date(nowMs).toISOString(), new Date(nowMs + DAY_MS).toISOString())) ?? [] } catch { console.error('desk status: calendar read failed') }
    cal = { at: nowMs, list }
    return list
  }

  app.use('/api/desk/*', async (c, next) => (deps.allowed(c) ? next() : c.json({ error: 'not allowed' }, 403)))

  // Phone alerts in the Brixo app. Each phone makes its own random id; one phone at a time gets the alerts.
  const alerts = deps.alerts
  if (alerts) {
    const device = (v: unknown): v is string => typeof v === 'string' && ALERT_DEVICE.test(v)
    const post = async (c: { req: { json: () => Promise<unknown> } }) => ((await c.req.json().catch(() => null)) ?? {}) as { device?: unknown; name?: unknown; inS?: unknown; spoken?: unknown }
    app.post('/api/desk/alerts/claim', async (c) => {
      const b = await post(c)
      if (!device(b.device) || typeof b.name !== 'string' || b.name.length < 1 || b.name.length > 40) return c.json({ error: 'bad claim' }, 400)
      alerts.claim(b.device, b.name)
      return c.json({ ok: true })
    })
    app.post('/api/desk/alerts/release', async (c) => {
      const b = await post(c)
      if (!device(b.device)) return c.json({ error: 'bad release' }, 400)
      alerts.release(b.device)
      return c.json({ ok: true })
    })
    app.get('/api/desk/alerts/status', (c) => {
      const d = c.req.query('device')
      if (d !== undefined && !device(d)) return c.json({ error: 'bad device' }, 400)
      return c.json({ ...alerts.status(), mine: d !== undefined && store.getSetting('alert_phone', '') === d })
    })
    app.get('/api/desk/alerts/clip', (c) => {
      const d = c.req.query('device'), id = c.req.query('id') ?? ''
      if (!device(d) || !/^[1-9]\d{0,14}$/.test(id)) return c.json({ error: 'bad clip' }, 400)
      if (store.getSetting('alert_phone', '') !== d) return c.json({ error: 'another phone gets the alerts' }, 409)
      const audio = alerts.clip(Number(id))
      if (!audio) return c.json({ error: 'no clip' }, 404)
      return c.body(new Uint8Array(audio), 200, { 'content-type': 'audio/ogg', 'cache-control': 'no-store' })
    })
    app.post('/api/desk/alerts/test', async (c) => {
      const b = await post(c)
      if (!device(b.device) || (b.inS !== 0 && b.inS !== 300) || (b.spoken === true && b.inS !== 0)) return c.json({ error: 'bad test' }, 400)
      if (store.getSetting('alert_phone', '') !== b.device) return c.json({ error: 'another phone gets the alerts' }, 409)
      if (b.spoken !== true) { alerts.test(b.inS); return c.json({ ok: true }) }
      if (!alerts.clips()) return c.json({ error: 'no headphones ticked' }, 409) // before the speech: it costs voice quota
      const audio = await deps.testSay?.(SPOKEN_TEST).catch(() => null)
      if (!audio) return c.json({ error: 'no voice' }, 503)
      if (!alerts.clips()) return c.json({ error: 'no headphones ticked' }, 409) // unticked while the speech was made: never on to ntfy
      await alerts.push({ message: SPOKEN_TEST, audio })
      return c.json({ ok: true })
    })
  }

  app.get('/api/desk/features', (c) => {
    const features = featuresOn(process.env), L = currentLang(db) // the language names the desk menu's lesson tile
    return c.json({ features, ...(features.includes('language') ? { language: L && { code: L.code, spoken: L.spoken } } : {}) })
  }) // which parts of Hub are on; the phone menu hides the rest
  app.get('/api/desk/status', async (c) => {
    const nowIso = now(), nowMs = Date.parse(nowIso), day = localDay(nowIso)
    const sinceRaw = c.req.query('since')
    const since = sinceRaw !== undefined && /^\d+$/.test(sinceRaw) ? Number(sinceRaw) : null // none: the first poll gets a cursor only, so old events never replay
    const cursor = (db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM xp_events').get() as { id: number }).id
    const next = (await upcoming(nowMs)).filter((e) => !e.allDay && !e.cancelled && Date.parse(e.start) >= nowMs).sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0]
    const events: DeskStatus['events'] = []
    if (since !== null) {
      for (const r of db.prepare('SELECT reason FROM xp_events WHERE id > ? ORDER BY id').all(since) as { reason: string }[]) {
        for (const [re, mood, text] of REACTIONS) { const m = re.exec(r.reason); if (m) { events.push({ key: r.reason, mood, text: text(m) }); break } }
      }
      if (store.getSetting('bubbles', 'on') === 'off' && next && Date.parse(next.start) - nowMs <= MEETING_SOON_MS) events.push({ key: `meeting:${next.id}`, mood: 'worried', text: `${clip(next.title, 28)} at ${londonTime(next.start)}` })
    }
    const kt = kcalTarget(db, nowIso)
    const eaten = store.logsOn(day).reduce((sum, l) => sum + (l.kcal ?? 0), 0)
    const pt = proteinTarget(db, day)
    const { ml, goal } = waterToday(store, nowIso)
    const steps = db.prepare('SELECT count FROM steps WHERE day = ?').get(day) as { count: number } | undefined
    const body: DeskStatus = {
      cursor, events,
      owner: store.getSetting('owner_name', '').trim(),
      nextMeeting: next ? { title: next.title, at: next.start } : null,
      kcalLeft: kt ? Math.round(kt.target - eaten) : null,
      proteinLeft: pt === null ? null : pt - proteinToday(db, day),
      steps: steps?.count ?? null,
      water: { ml, goal },
      bubble: currentBubble(store, nowIso),
      memory: memoryFlash(db, nowIso),
      card: takePendingCard(store, nowIso),
      cook: withNow(loadCookState(db, nowIso)),
      design: deps.design?.() ?? null,
    }
    return c.json(body)
  })

  // The desk phone's camera report: of the last frames looked at, how many had a face, and (from an app that looks for hands) how many
  // hand frames had a hand and how many waves and salutes fired. Logged only, so a blind camera or a false wave shows in the journal.
  app.post('/api/desk/camera', async (c) => {
    const b = await c.req.json().catch(() => null) as { frames?: unknown; faces?: unknown; hands?: unknown; waves?: unknown; salutes?: unknown } | null
    const n = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 10_000 ? (v as number) : null)
    const opt = (v: unknown) => (v === undefined ? 0 : n(v)) // an older app sends no hand counts
    const frames = n(b?.frames), faces = n(b?.faces), hands = opt(b?.hands), waves = opt(b?.waves), salutes = opt(b?.salutes)
    if (frames === null || faces === null || hands === null || waves === null || salutes === null) return c.json({ error: 'bad report' }, 400)
    console.log(`desk camera: ${faces}/${frames} frames had a face, hands ${hands}, waves ${waves}, salutes ${salutes}`)
    return c.body(null, 204)
  })

  // Speech bubbles: the face reports it drew one (only drawn ones count for the gap, the 4 a day and the rest rule), and Robin's Yes / Not now tap.
  app.post('/api/desk/bubble/:id/shown', (c) => (markShown(store, Number(c.req.param('id')), now()) ? c.body(null, 204) : c.json({ error: 'no such bubble' }, 404)))
  app.post('/api/desk/bubble/:id/answer', async (c) => {
    const b = await c.req.json().catch(() => null) as { answer?: unknown } | null
    const r = answerOnDesk(store, Number(c.req.param('id')), b?.answer, now())
    return r.status === 200 ? c.json({ ok: true, line: r.line, ...(r.card ? { card: r.card } : {}) }) : c.json({ error: { 400: 'bad answer', 404: 'no such bubble', 409: 'already answered', 410: 'expired' }[r.status] }, r.status)
  })

  // The wake word nearly fired on the desk phone: the best score of one rise above 0.1 that fell back, which model gave it, the mic's
  // loudness over the last 1 s (rms of 16-bit samples) and the routed mic type. Numbers only. Logged, so THRESHOLD can be set from real use.
  app.post('/api/desk/wakenear', async (c) => {
    const b = await c.req.json().catch(() => null) as { peak?: unknown; model?: unknown; rms?: unknown; routed?: unknown } | null
    const ok = !!b && typeof b.peak === 'number' && Number.isFinite(b.peak) && b.peak >= 0 && b.peak <= 1 && (b.model === 'hey_jarvis_v0.1' || b.model === 'jarvis_v1' || b.model === 'jarvis_v2' || b.model === 'brixo_v2') &&
      Number.isInteger(b.rms) && (b.rms as number) >= 0 && (b.rms as number) <= 32768 && Number.isInteger(b.routed) && (b.routed as number) >= -1 && (b.routed as number) <= 100
    if (!ok) return c.json({ error: 'bad wake near' }, 400)
    console.log(`desk wake near: peak ${(b.peak as number).toFixed(2)}, model ${b.model}, rms ${b.rms}, routed ${b.routed}`)
    return c.body(null, 204)
  })

  // Face ID on the desk phone decided who came back: a name and its score, a stranger (name null, the best score seen), or off
  // (the model did not start). Numbers and a name only, never a picture. Logged, so the threshold can be checked on real visits.
  const hideBubbles = () => db.prepare('UPDATE bubbles SET expires_at = ? WHERE answered_at IS NULL AND expires_at > ?').run(now(), now()) // a stranger at the desk: any live bubble goes at once (review r3)
  app.post('/api/desk/who', async (c) => {
    const b = await c.req.json().catch(() => null) as { name?: unknown; score?: unknown; tries?: unknown; off?: unknown; why?: unknown } | null
    if (b?.off === true) { console.log(`desk who: face id off (${typeof b.why === 'string' ? b.why.replace(/[^\w .:,'-]/g, '').slice(0, 120) : 'model did not start'})`); return c.body(null, 204) }
    const name = b?.name, score = b?.score, tries = b?.tries
    const ok = (name === null || (typeof name === 'string' && name.length >= 1 && name.length <= 30 && !/[\r\n]/.test(name))) &&
      typeof score === 'number' && Number.isFinite(score) && score >= -1 && score <= 1 && Number.isInteger(tries) && (tries as number) >= 1 && (tries as number) <= 100
    if (!ok) return c.json({ error: 'bad who' }, 400)
    store.setSetting('desk_last_seen', name === null ? '' : now()); if (name === null) hideBubbles() // face ID on: only a named face is Robin at the desk; a stranger clears it
    console.log(`desk who: ${name === null ? 'stranger' : JSON.stringify(name)}, score ${(score as number).toFixed(3)}, tries ${tries}`)
    return c.body(null, 204)
  })

  // What the desk face did about a person (numbers and a name only, never a picture): seen (at most every 30 s; who: a name, false =
  // a stranger, null = not known yet or face ID off; score: the face detector's), greet (said: the words, or null and why not) and away.
  // Logged, so "he didn't greet me" can be checked against what the camera saw.
  app.post('/api/desk/presence', async (c) => {
    const b = await c.req.json().catch(() => null) as { kind?: unknown; who?: unknown; id?: unknown; score?: unknown; said?: unknown; why?: unknown } | null
    const word = (v: unknown) => typeof v === 'string' && v.length >= 1 && v.length <= 40 && !/[\r\n]/.test(v)
    const score = b?.score ?? null
    if (b?.kind === 'seen' && (b.who === null || b.who === false || word(b.who)) && (score === null || (typeof score === 'number' && Number.isFinite(score) && score >= 0 && score <= 1))) {
      { if (typeof b.who === 'string' || (b.who === null && b.id === false)) store.setSetting('desk_last_seen', now()); else { store.setSetting('desk_last_seen', ''); hideBubbles() } } // still deciding (who null, face ID on) clears it and hides live bubbles too (review r5, r6 F3) // bubbles: a named face counts; an unnamed one only while face ID is off (nobody enrolled: it cannot tell anyone apart, Robin chose 'any face' 12-01); a stranger clears it. Live: live face ID sends null for Robin every time (2405/2405 seen reports, 11-29..12-01)
      console.log(`desk presence: seen, who ${b.who === false ? 'stranger' : JSON.stringify(b.who)}, score ${score === null ? 'none' : (score as number).toFixed(2)}`)
    } else if (b?.kind === 'greet' && ((word(b.said) && b.why === null) || (b.said === null && word(b.why)))) {
      console.log(b.said === null ? `desk presence: no greet (${b.why})` : `desk presence: greet ${JSON.stringify(b.said)}`)
    } else if (b?.kind === 'away') { store.setSetting('desk_last_seen', ''); console.log('desk presence: away') }
    else return c.json({ error: 'bad presence' }, 400)
    return c.body(null, 204)
  })

  // A clip of his hand from the desk phone (21 points a frame, numbers only, never a picture), when a hand left view or after a wave or
  // salute fired. Logged only: the journal lines are the real waves and salutes the gesture rules are tuned and tested on. fired 'pump' = the fist pumps that started a game of rock paper scissors; 'rps' = the frames a throw was read from. 'cross' = the two hands of the crossed arms that started noughts and crosses (one clip each); 'ttt' = the pointing hand of one mark. 'thumbs' = the two fists that started a focus break (one clip each); 'c4' = the pointing hand of one connect 4 disc. 'drop' = the frames of a count that was dropped in a game; 'count' = the frames of a count that reached 3. 'fists' = the two fists that opened the game menu (one clip each); 'menu' = the pointing hand of a pick.
  app.post('/api/desk/hands', async (c) => {
    const b = await c.req.json().catch(() => null) as { brow?: unknown; fired?: unknown; frames?: unknown } | null
    const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 100_000
    const brow = b?.brow ?? null, fired = b?.fired ?? null, frames = b?.frames
    const ok = (brow === null || (num(brow) && Math.abs(brow as number) <= 2)) && (fired === null || fired === 'wave' || fired === 'salute' || fired === 'pump' || fired === 'rps' || fired === 'cross' || fired === 'ttt' || fired === 'thumbs' || fired === 'c4' || fired === 'drop' || fired === 'count' || fired === 'fists' || fired === 'menu') &&
      Array.isArray(frames) && frames.length >= 1 && frames.length <= 40 && frames.every((f) => Array.isArray(f) && f.length === 43 && f.every(num))
    if (!ok) return c.json({ error: 'bad clip' }, 400)
    console.log(`desk hands: fired ${fired ?? 'none'}, brow ${brow ?? 'none'}, ${(frames as unknown[]).length} frames ${JSON.stringify(frames)}`)
    return c.body(null, 204)
  })

  // Join the Dots (game 'dots'): play (by, best); round rows from the page: k start (r, seed, board w and h, n circles; fail = no layout fitted), k join / error (i = the circle entered, want = the one that was next, t ms since the first join, the stroke point x y, d = its distance from the wanted circle's middle, r; practice); over (ms, errors, n joined, best, new); cancelled and off with why.
  // Countdown (game 'countdown'): play (daily, day = London days since 1970, seed of an endless board, done = today's daily score or -1, streak, run = this run's points, best); round rows from the page: k start (the board's seed, nums, target, ops = fewest operations, ways = exact solutions, solve ms, tries; fail = no board), k step (a op b = c, n steps so far, t ms on the clock), k bad (a refused step, why neg|frac), k undo; over (score, off, steps, ms, streak, run, best, new, late = finished in overtime); cancelled and off with why.
  // Rock paper scissors on the desk phone: every change of the game, as the phone sent it to the face page. Logged only. The journal then shows
  // Jarvis's pick fixed at the 3rd pump (a 'count' line with n 3 and the pick) before "Shoot!" and before his hand was read (the 'reveal' line:
  // his shape, the votes of the frames as rock/paper/scissors/unclear, who won). drop + dn: a count was dropped: why, then pumps so far / ms since the last pump / ms since a hand was seen / down travel, rise and sideways ratio in hundredths of a hand / the lowest hand point in hundredths of the picture's height (over 100 = below the picture). low: the panel says "Lift your hand". at: the phone's own clock in ms, so the order holds whatever the network did. Noughts and crosses (game 'ttt'): the board after every change, his square with via point|tap (and for pointing the cursor's place and path), Jarvis's square (move) when he starts to think. Connect 4 (game 'c4', the focus break): the board after every change, the ms of the break left, his column with via point|tap (and for pointing the cursor's place and path), Jarvis's column (move) with how he chose it and the search's score when he starts to think; lock: the seconds before a next game may start, in a result picture sent again each second (3, 2, 1, 0); warn: true in a turn picture sent again 5 s before a stop ("Still there?"). Edge Spot levels (2026-11-24): stage 1-3 (on screen "Level"), from = the start flash in ticks, intro = first game at this stage, nd = fake stars in the round, nstage = the next game's stage. Menu: tiles = the phone's games in tile order (up to 8). Edge Spot (game 'edge'): play (by, best), one round row from the page (r, lvl in ticks, frames asked and shown, shape, spot, said, tap, ok, next level, reversals counted, practice; at is the page's wall clock), over (ms, best, new, fms = the screen's frame time, rounds), cancelled and off with why. The game menu (game 'menu'): open (by fists|voice; fists = gap/level/y/brow/share/ms held), every cursor change, picked (pick, via point|tap, tip, path), cancelled and off with why; hint = a fist pair was held too high for 1 s.
  app.post('/api/desk/game', async (c) => {
    const b = await c.req.json().catch(() => null) as Record<string, unknown> | null
    const int = (v: unknown, max: number) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max
    const one = (v: unknown, of: readonly string[]) => v === undefined || v === null || (typeof v === 'string' && of.includes(v))
    if (b?.game === 'menu') {
      const num = (v: unknown, max: number) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max
      const list = (v: unknown, len: (n: number) => boolean, item: (x: unknown) => boolean) => v === undefined || (Array.isArray(v) && len(v.length) && v.every(item))
      const good = typeof b.state === 'string' && MENU_STATES.includes(b.state) && Number.isInteger(b.cur) && (b.cur as number) >= -1 && (b.cur as number) < (Array.isArray(b.tiles) ? b.tiles.length : 8) && int(b.fill, 5000) && (b.top === undefined || int(b.top, 15)) && one(b.strip, ['up', 'down']) &&
        (b.tall === undefined || typeof b.tall === 'boolean') && list(b.tiles, (n) => n >= 1 && n <= 18, (x) => typeof x === 'string' && MENU_GAMES.includes(x)) && one(b.pick, MENU_GAMES) && one(b.via, ['point', 'tap']) && one(b.by, ['fists', 'arms', 'voice', 'back']) && one(b.why, MENU_WHYS) &&
        list(b.fists, (n) => n === 6, (x) => num(x, 100_000)) && (b.tip === undefined || num(b.tip, 20)) && list(b.path, (n) => n <= 12, (x) => int(x, (Array.isArray(b.tiles) ? b.tiles.length : 8) - 1)) &&
        typeof b.at === 'number' && Number.isFinite(b.at) && b.at >= 0 && b.at <= 1e13
      if (!good) return c.json({ error: 'bad game event' }, 400)
      const bit = (k: string) => (b[k] === undefined || b[k] === null ? '' : ` ${k} ${Array.isArray(b[k]) ? (b[k] as unknown[]).join('/') : String(b[k])}`)
      if (b.state === 'open' && b.by) deps.screen?.menu() // a new menu: what it showed before is off the face, and a card still on its way is not wanted
      if (b.state === 'closed') deps.screen?.close() // the face's own report: he closed the "Opening…" card
      console.log(`desk game: menu ${b.state} cur ${b.cur} fill ${b.fill}${['tall', 'tiles', 'top', 'strip', 'pick', 'via', 'by', 'why', 'fists', 'tip', 'path', 'at'].map(bit).join('')}`)
      return c.body(null, 204)
    }
    if (b?.game === 'edge') {
      const opt = (v: unknown, max: number) => v === undefined || int(v, max)
      const good = typeof b.state === 'string' && EDGE_STATES.includes(b.state) && int(b.g, 1_000_000) &&
        opt(b.r, 20) && opt(b.lvl, 90) && opt(b.frames, 1000) && opt(b.shown, 10_000) && one(b.shape, EDGE_SHAPES) && opt(b.spot, 7) && one(b.said, EDGE_SHAPES) && opt(b.tap, 7) &&
        opt(b.next, 60) && opt(b.rev, 6) && opt(b.ms, 60_000) && opt(b.best, 60_000) && opt(b.rounds, 20) && opt(b.stage, 3) && opt(b.nstage, 3) && opt(b.from, 60) && opt(b.nd, 7) &&
        (b.fms === undefined || (typeof b.fms === 'number' && Number.isFinite(b.fms) && b.fms >= 0 && b.fms <= 1000)) &&
        ['ok', 'new', 'practice', 'intro'].every((k) => b[k] === undefined || typeof b[k] === 'boolean') && (b.state !== 'over' || int(b.ms, 60_000)) && (b.state !== 'round' || int(b.r, 20)) &&
        one(b.by, ['voice', 'menu', 'again']) && one(b.why, GAME_WHYS) && typeof b.at === 'number' && Number.isFinite(b.at) && b.at >= 0 && b.at <= 1e13
      if (!good) return c.json({ error: 'bad game event' }, 400)
      const bit = (k: string) => (b[k] === undefined || b[k] === null ? '' : ` ${k} ${String(b[k])}`)
      console.log(`desk game: edge ${b.state} g ${b.g}${['stage', 'from', 'intro', 'r', 'lvl', 'nd', 'frames', 'shown', 'shape', 'spot', 'said', 'tap', 'ok', 'next', 'rev', 'practice', 'ms', 'best', 'new', 'nstage', 'fms', 'rounds', 'by', 'why', 'at'].map(bit).join('')}`)
      return c.body(null, 204)
    }
    if (b?.game === 'dots') {
    const opt = (v: unknown, max: number) => v === undefined || int(v, max)
    const good = typeof b.state === 'string' && DOTS_STATES.includes(b.state) && int(b.g, 1_000_000) && one(b.k, DOTS_KINDS) &&
      opt(b.i, 24) && opt(b.want, 24) && opt(b.t, 999_999) && opt(b.x, 5000) && opt(b.y, 5000) && opt(b.d, 10_000) && opt(b.r, 200) &&
      opt(b.seed, 4_294_967_295) && opt(b.w, 5000) && opt(b.h, 5000) && opt(b.ms, 300_000) && opt(b.errors, 999) && opt(b.n, 25) && opt(b.best, 300_000) &&
      ['practice', 'fail', 'new'].every((k) => b[k] === undefined || typeof b[k] === 'boolean') &&
      (b.state !== 'over' || (int(b.ms, 300_000) && int(b.errors, 999) && int(b.n, 25))) && (b.state !== 'round' || typeof b.k === 'string') &&
      one(b.by, ['voice', 'menu', 'again']) && one(b.why, GAME_WHYS) && typeof b.at === 'number' && Number.isFinite(b.at) && b.at >= 0 && b.at <= 1e13
    if (!good) return c.json({ error: 'bad game event' }, 400)
    const bit = (k: string) => (b[k] === undefined || b[k] === null ? '' : ` ${k} ${String(b[k])}`)
    console.log(`desk game: dots ${b.state} g ${b.g}${['k', 'i', 'want', 't', 'x', 'y', 'd', 'r', 'practice', 'seed', 'w', 'h', 'fail', 'ms', 'errors', 'n', 'best', 'new', 'by', 'why', 'at'].map(bit).join('')}`)
    return c.body(null, 204)
  }
      if (b?.game === 'countdown') {
        const opt = (v: unknown, max: number) => v === undefined || int(v, max)
        const good = typeof b.state === 'string' && CD_STATES.includes(b.state) && int(b.g, 1_000_000) && one(b.k, CD_KINDS) && one(b.op, CD_OPS) && one(b.why, [...GAME_WHYS, 'neg', 'frac']) &&
          opt(b.day, 100_000) && opt(b.seed, 4_294_967_295) && (b.done === undefined || (Number.isInteger(b.done) && (b.done as number) >= -1 && (b.done as number) <= 10)) &&
          opt(b.streak, 100_000) && opt(b.run, 1_000_000) && opt(b.best, 1_000_000) && opt(b.score, 10) && opt(b.off, 99_999) && opt(b.steps, 5) && opt(b.ms, 1_800_000) &&
          (b.nums === undefined || (Array.isArray(b.nums) && b.nums.length === 6 && b.nums.every((x) => int(x, 100)))) && opt(b.target, 999) && opt(b.ops, 5) && opt(b.ways, 10_000_000) && opt(b.solve, 60_000) && opt(b.tries, 200) &&
          opt(b.a, 1_000_000_000) && opt(b.b, 1_000_000_000) && opt(b.c, 1_000_000_000) && opt(b.n, 5) && opt(b.t, 1_800_000) &&
          ['daily', 'new', 'fail', 'late'].every((k) => b[k] === undefined || typeof b[k] === 'boolean') &&
          (b.state !== 'over' || (int(b.score, 10) && int(b.off, 99_999) && int(b.steps, 5))) && (b.state !== 'round' || typeof b.k === 'string') &&
          one(b.by, ['voice', 'menu', 'again']) && typeof b.at === 'number' && Number.isFinite(b.at) && b.at >= 0 && b.at <= 1e13
        if (!good) return c.json({ error: 'bad game event' }, 400)
        const bit = (k: string) => (b[k] === undefined || b[k] === null ? '' : ` ${k} ${Array.isArray(b[k]) ? (b[k] as unknown[]).join('/') : String(b[k])}`)
        console.log(`desk game: countdown ${b.state} g ${b.g}${['k', 'daily', 'day', 'seed', 'done', 'nums', 'target', 'ops', 'ways', 'solve', 'tries', 'fail', 'a', 'op', 'b', 'c', 'n', 't', 'score', 'off', 'steps', 'ms', 'streak', 'run', 'best', 'new', 'late', 'by', 'why', 'at'].map(bit).join('')}`)
        return c.body(null, 204)
      }
      
    if (b?.game === 'copy') {
      const shapes = (v: unknown, max: number) => v === undefined || (Array.isArray(v) && v.length <= max && v.every((x) => COPY_SHAPES.includes(x as string)))
      const good = typeof b.state === 'string' && COPY_STATES.includes(b.state) && int(b.len, 99) && (b.n === undefined || int(b.n, 99)) && (b.i === undefined || (Number.isInteger(b.i) && (b.i as number) >= -1 && (b.i as number) <= 99)) &&
        shapes(b.seq, 99) && one(b.read, COPY_SHAPES) && one(b.exp, COPY_SHAPES) && one(b.ph, ['read', 'seq', 'new']) && (b.left === undefined || int(b.left, 2)) && (b.span === undefined || int(b.span, 99)) && (b.best === undefined || int(b.best, 99)) &&
        ['down', 'dim', 'steady', 'tick', 'new', 'intro'].every((k) => b[k] === undefined || typeof b[k] === 'boolean') && one(b.by, ['voice', 'menu', 'again']) && one(b.why, GAME_WHYS) && typeof b.at === 'number' && Number.isFinite(b.at) && b.at >= 0 && b.at <= 1e13
      if (!good) return c.json({ error: 'bad game event' }, 400)
      const bit = (k: string) => (b[k] === undefined || b[k] === null ? '' : ` ${k} ${Array.isArray(b[k]) ? (b[k] as unknown[]).join('/') : String(b[k])}`)
      console.log(`desk game: copy ${b.state} len ${b.len}${['n', 'i', 'seq', 'read', 'exp', 'ph', 'left', 'down', 'dim', 'steady', 'tick', 'span', 'best', 'new', 'by', 'why', 'at'].map(bit).join('')}`)
      return c.body(null, 204)
    }
    if (b?.game === 'ttt') {
      const num = (v: unknown, max: number) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max
      const list = (v: unknown, len: (n: number) => boolean, item: (x: unknown) => boolean) => v === undefined || (Array.isArray(v) && len(v.length) && v.every(item))
      const good = typeof b.state === 'string' && TTT_STATES.includes(b.state) && typeof b.board === 'string' && /^[XO.]{9}$/.test(b.board) &&
        Number.isInteger(b.cur) && (b.cur as number) >= -1 && (b.cur as number) <= 8 && int(b.fill, 5000) && int(b.n, 9) &&
        (b.cell === undefined || int(b.cell, 8)) && (b.move === undefined || int(b.move, 8)) && one(b.via, ['point', 'tap']) && one(b.winner, ['james', 'jarvis', 'draw']) &&
        one(b.by, ['cross', 'voice', 'menu', 'again']) && one(b.why, GAME_WHYS) && list(b.line, (n) => n === 3, (x) => int(x, 8)) && list(b.cross, (n) => n === 4, (x) => num(x, 1000)) &&
        list(b.tip, (n) => n === 2, (x) => num(x, 10)) && list(b.path, (n) => n <= 12, (x) => int(x, 8)) && typeof b.at === 'number' && Number.isFinite(b.at) && b.at >= 0 && b.at <= 1e13
      if (!good) return c.json({ error: 'bad game event' }, 400)
      const bit = (k: string) => (b[k] === undefined || b[k] === null ? '' : ` ${k} ${Array.isArray(b[k]) ? (b[k] as unknown[]).join('/') : String(b[k])}`)
      console.log(`desk game: ttt ${b.state} board ${b.board} n ${b.n}${['cur', 'fill', 'cell', 'via', 'move', 'winner', 'line', 'by', 'why', 'cross', 'tip', 'path', 'at'].map(bit).join('')}`)
      return c.body(null, 204)
    }
    if (b?.game === 'c4') {
      const num = (v: unknown, max: number) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max
      const list = (v: unknown, len: (n: number) => boolean, item: (x: unknown) => boolean) => v === undefined || (Array.isArray(v) && len(v.length) && v.every(item))
      const good = typeof b.state === 'string' && C4_STATES.includes(b.state) && typeof b.board === 'string' && /^[XO.]{42}$/.test(b.board) &&
        Number.isInteger(b.cur) && (b.cur as number) >= -1 && (b.cur as number) <= 6 && int(b.fill, 5000) && int(b.n, 42) && int(b.g, 99) && int(b.left, 300_000) &&
        (b.col === undefined || int(b.col, 6)) && (b.move === undefined || int(b.move, 6)) && one(b.via, ['point', 'tap']) && one(b.how, ['win', 'block', 'search', 'random']) &&
        (b.score === undefined || (Number.isInteger(b.score) && Math.abs(b.score as number) <= 100_000)) && one(b.winner, ['james', 'jarvis', 'draw']) &&
        (b.lock === undefined || int(b.lock, 3)) && (b.warn === undefined || typeof b.warn === 'boolean') && one(b.by, ['thumbs', 'voice', 'menu']) && one(b.why, C4_WHYS) && list(b.line, (n) => n === 4, (x) => int(x, 41)) && list(b.fists, (n) => n === 6, (x) => num(x, 1000)) &&
        (b.tip === undefined || num(b.tip, 10)) && list(b.path, (n) => n <= 12, (x) => int(x, 6)) && typeof b.at === 'number' && Number.isFinite(b.at) && b.at >= 0 && b.at <= 1e13
      if (!good) return c.json({ error: 'bad game event' }, 400)
      const bit = (k: string) => (b[k] === undefined || b[k] === null ? '' : ` ${k} ${Array.isArray(b[k]) ? (b[k] as unknown[]).join('/') : String(b[k])}`)
      console.log(`desk game: c4 ${b.state} board ${b.board} n ${b.n}${['g', 'left', 'cur', 'fill', 'col', 'via', 'move', 'how', 'score', 'winner', 'line', 'lock', 'warn', 'by', 'why', 'fists', 'tip', 'path', 'at'].map(bit).join('')}`)
      return c.body(null, 204)
    }
    const ok = !!b && b.game === 'rps' && typeof b.state === 'string' && GAME_STATES.includes(b.state) && int(b.round, 99) && int(b.james, 2) && int(b.jarvis, 2) && int(b.n, 3) &&
      typeof b.at === 'number' && Number.isFinite(b.at) && b.at >= 0 && b.at <= 1e13 && one(b.pick, GAME_SHAPES) && one(b.his, GAME_SHAPES) && one(b.winner, ['james', 'jarvis', 'draw']) &&
      one(b.by, ['pumps', 'voice', 'menu', 'again']) && one(b.why, GAME_WHYS) && (b.votes === undefined || (Array.isArray(b.votes) && b.votes.length === 4 && b.votes.every((v) => int(v, 500)))) &&
      (b.window === undefined || b.window === 1 || b.window === 2) && one(b.drop, GAME_DROPS) && (b.dn === undefined || (Array.isArray(b.dn) && b.dn.length === 7 && b.dn.every((v) => int(v, 99_999)))) && (b.low === undefined || typeof b.low === 'boolean')
    if (!ok || !b) return c.json({ error: 'bad game event' }, 400)
    const part = (k: string) => (b[k] === undefined || b[k] === null ? '' : ` ${k} ${Array.isArray(b[k]) ? (b[k] as number[]).join('/') : String(b[k])}`)
    console.log(`desk game: rps ${b.state} round ${b.round} score ${b.james}-${b.jarvis}${['n', 'pick', 'his', 'winner', 'by', 'why', 'votes', 'window', 'drop', 'dn', 'low', 'at'].map(part).join('')}`)
    return c.body(null, 204)
  })

  // A picture card's image: fetched and checked by Hub (deskCards), so the phone only ever loads it from here.
  app.get('/api/desk/picture/:id', (c) => {
    const p = deps.pictures?.get(c.req.param('id'))
    if (!p) return c.json({ error: 'not found' }, 404)
    return c.body(new Uint8Array(p.buf), 200, { 'content-type': p.type, 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=600' })
  })

  // One of Jarvis's rock paper scissors lines (deskGameLines.ts) as a WAV in his talk voice, for the face page to play. 404: not recorded (yet).
  app.get('/api/desk/game-line/:id', (c) => {
    const wav = deps.gameLine?.(c.req.param('id'))
    if (!wav) return c.json({ error: 'not found' }, 404)
    return c.body(new Uint8Array(wav), 200, { 'content-type': 'audio/wav', 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=3600' })
  })

  // Cooking mode: the saved cook plus Hub's clock (the face polls it while timers run), the finished-dish photo, and his taps.
  app.get('/api/desk/cooking', (c) => c.json({ cook: withNow(loadCookState(db, now())) }))
  app.get('/api/desk/cooking/photo', (c) => {
    const cook = loadCookState(db, now())
    const file = cook && cook.stage !== 'waiting' ? cook.recipe.photo?.file : undefined
    const base = resolve(cookDir) + sep
    if (!file || !resolve(file).startsWith(base)) return c.json({ error: 'not found' }, 404)
    let buf: Buffer
    try { buf = readFileSync(file) } catch { return c.json({ error: 'not found' }, 404) }
    const type = imageType(buf)
    if (!type) return c.json({ error: 'not found' }, 404)
    return c.body(new Uint8Array(buf), 200, { 'content-type': type, 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=600' })
  })
  app.post('/api/desk/cooking', async (c) => {
    const b = (await c.req.json().catch(() => null)) as { op?: unknown; i?: unknown; j?: unknown; name?: unknown; v?: unknown } | null
    const state = loadCookState(db, now())
    if (!state || !b) return c.json({ cook: withNow(state) })
    if (state.stage === 'waiting') { // nothing to tap yet; only closing clears it
      if (b.op === 'stop') { saveCook(db, null); return c.json({ cook: null }) }
      return c.json({ cook: withNow(state) })
    }
    const { note: _shown, ...cook }: Cook = state, at = now(), nowMs = Date.parse(at) // the one-shot note goes with the next op
    const i = Number.isInteger(b.i) ? (b.i as number) : -1, j = Number.isInteger(b.j) ? (b.j as number) : -1
    const slide = cook.recipe.slides[cook.step]
    const flip = (list: number[], n: number) => (i < 0 || i >= n ? list : list.includes(i) ? list.filter((x) => x !== i) : [...list, i].sort((x, y) => x - y))
    const near = (a: number, x: number) => Math.abs(a - x) < 1e-6
    const p = cook.recipe.people
    let next: Cook | null = cook
    // after a used-up answer: the kitchen rows (yes) or none, then done cooking
    const usedDone = (rows: string[]): Cook | null => {
      const { usedAsk: _u, ...rest } = cook
      const done = cookStep(rest, { kind: 'stop' }, at).cook
      for (const row of rows) { try { deps.cookKitchen?.remove(row) } catch (e) { console.error('kitchen not updated', e instanceof Error ? e.message : 'error') } }
      return done
    }
    switch (b.op) {
      case 'got': next = { ...cook, got: flip(cook.got, cook.recipe.ingredients.length) }; break // a tap on an ingredient ticks it, a second tap unticks
      case 'tick': {
        if (i !== cook.step || !slide?.items || j < 0 || j >= slide.items.length) break
        const cur = cook.ticks[String(i)] ?? []
        next = { ...cook, ticks: { ...cook.ticks, [String(i)]: cur.includes(j) ? cur.filter((x) => x !== j) : [...cur, j].sort((x, y) => x - y) } }
        break
      }
      case 'done': next = { ...cook, done: flip(cook.done, cook.recipe.slides.length), started: true }; break
      case 'step':
        // first time off Get out with items unticked: ask on screen, as the voice "next" does. reached 0 only: a second ask mid-cook would let Leave out reset his progress
        if (i === 1 && cook.stage === 'cook' && cook.step === 0 && cook.reached === 0 && !cook.missing && unticked(cook).length) {
          const ids = unticked(cook), more = untickedAll(cook).length - ids.length
          const line = missingTapLine(ids.map((id) => cook.recipe.ingredients.find((g) => g.id === id)!.item)) + (more > 0 ? ` …and ${more} more.` : '')
          next = { ...cook, missing: { ids, line, tries: 0 } }
          break
        }
        if (i >= 0 && i < cook.recipe.slides.length) { next = { ...cook, step: i, reached: Math.max(cook.reached, i), started: true }; delete next.from; if (i !== 0) delete next.missing } // moving on ends a held missing-items question, as cookStep does
        break
      case 'timer': if (i === cook.step && slide?.timer) next = startTimer(cook, { ...slide.timer, slide: i }, nowMs).cook; break
      case 'timerStop': if (typeof b.name === 'string') next = stopTimer(cook, b.name, nowMs, true).cook; break
      case 'timerPause': if (typeof b.name === 'string') next = pauseTimer(cook, b.name, nowMs, true).cook; break
      case 'timerResume': if (typeof b.name === 'string') next = resumeTimer(cook, b.name, nowMs, true).cook; break
      case 'missingGot': if (cook.stage === 'cook' && cook.missing) next = cookStep(haveAll(cook), { kind: 'next' }, at).cook; break
      case 'missingLeave': {
        if (cook.stage !== 'cook' || !cook.missing || cook.missing.tries) break // a second tap while it adapts does nothing
        if (!deps.cookAdapt) { next = carryOn(cook, at); break }
        const ids = cook.missing.ids, busy: Cook = { ...cook, missing: { ...cook.missing, tries: 1 }, at } // tries 1: the face says it is changing the recipe
        saveCook(db, busy)
        void adaptByTap(busy, ids, deps.cookAdapt).catch((e) => console.error('cook missing adapt not saved', e instanceof Error ? e.message : 'error'))
        return c.json({ cook: withNow(busy) })
      }
      case 'finish': {
        if (cook.stage !== 'cook') break
        const ask = deps.cookKitchen ? usedAsk(cook, kitchenRows()) : null
        next = ask ? { ...cook, usedAsk: { ids: ask.ids, line: ask.line, tries: 0 } } : cookStep(cook, { kind: 'stop' }, at).cook
        break
      }
      case 'usedYes': if (cook.stage === 'cook' && cook.usedAsk) next = usedDone(usedRows(cook, kitchenRows(), cook.usedAsk.ids)); break
      case 'usedNo': if (cook.stage === 'cook' && cook.usedAsk) next = usedDone([]); break
      case 'split': {
        const v = typeof b.v === 'number' ? b.v : NaN
        const ok = p === 2 ? [0.5, 0.6, 0.7].some((x) => near(v, x)) : p >= 3 ? near(v, 1 / p) || near(v, 1.5 / p) : false
        if (cook.stage === 'split' && ok) next = { ...cook, split: v }
        break
      }
      case 'log': { const r = cookFinish(store, at); if (r.her) deps.cookAlert?.(); return c.json({ cook: withNow(r.cook) }) }
      case 'skip': if (cook.stage === 'split') next = null; break
      case 'stop': next = null; break
      default: return c.json({ error: 'bad op' }, 400)
    }
    if (next && next !== cook) next = { ...next, at }
    if (next !== cook || _shown) saveCook(db, next)
    return c.json({ cook: withNow(next) })
  })
  if (deps.micTest) addMicTest(app, deps.micTest, now)
  if (deps.wakeClips) addWakeClips(app, deps.wakeClips, now)

  return app
}
