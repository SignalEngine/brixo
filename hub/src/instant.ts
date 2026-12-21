import type { DatabaseSync } from 'node:sqlite'
import { pickOpener } from './clips.js'
import type { Card, QuickHit } from './deskCards.js'
import { CAL_FAIL_LINE, CAL_HEADING, cardVeto, isWholeClean, matchCalendar, matchShoppingAdd, type CalDay } from './quickCards.js'
import type { InstantAction, Route, TurnJev } from './talk-jev.js'
import { NAME } from './wakeName.js'

// Plain-code guards for the instant lane. No LLM runs here: a doubt means the slow path.

const UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty']
const NUM_WORD: Record<string, number> = { ...Object.fromEntries(UNITS.map((w, i) => [w, i])), thirty: 30 }
const TENS_UNIT = /\btwenty[ -](one|two|three|four|five|six|seven|eight|nine)\b/g

export function normalise(words: string): string {
  let s = words.toLowerCase()
  s = s.replace(/[.,!?;:]/g, ' ')
  s = s.replace(new RegExp(String.raw`^\s*(hey\W+)?${NAME}\b\s*`), '')
  s = s.replace(/\b(can|could) you\b/g, ' ').replace(/\bplease\b/g, ' ')
  s = s.replace(TENS_UNIT, (_, u: string) => String(20 + NUM_WORD[u]))
  s = s.replace(/\b[a-z]+\b/g, (w) => (Object.hasOwn(NUM_WORD, w) ? String(NUM_WORD[w]) : w))
  s = s.replace(/\bbed room\b/g, 'bedroom')
  s = s.replace(/\b(light|lamp)['’]s\b/g, '$1s') // STT writes "Light's out." for "lights out"
  s = s.replace(/\s+/g, ' ').trim()
  return s.replace(/^((?:turn |switch )?(?:the )?)(light|lamp)( (?:on|off|out))$/, '$1$2s$3') // bare "light out" = all lights; STT drops the s and Jev then doubts which lamp
}

const NEGATION = /\b(not|don't|dont|never|except|unless|if|when|until|after|before)\b/
export const TIME = /\bin (\d+|an?|a few|a couple of) (second|sec|minute|min|hour|moment|bit|while)s?\b|\bat \d|\b(tonight|tomorrow|later)\b/
const QUESTION = /^(are|is|did|do|does|what|which|why|how|can i)\b/
const POLITE = new RegExp(String.raw`^\s*((hey\W+)?${NAME}\W*)?(can|could) you\b`, 'i') // "Can you turn on X?" is a command (Robin, 2026-11-16)

/** True → slow path, Jev is not asked for an action. `raw` is the words before normalise: a "?" there is a question. */
export function veto(norm: string, raw = norm): boolean {
  return NEGATION.test(norm) || TIME.test(norm) || QUESTION.test(norm) || (raw.includes('?') && !POLITE.test(raw))
}

const STOP = new Set(['the', 'a', 'an', 'to', 'on', 'off', 'of', 'my', 'in', 'turn', 'switch', 'set', 'put', 'all', 'it', 'up', 'down'])
const isLamp = (w: string) => /^(lights?|lamps?)$/.test(w)
const toks = (s: string) => s.toLowerCase().split(/\s+/).filter(Boolean)
const isNum = (w: string) => /^\d+%?$/.test(w)

const VERBS: Record<string, string[]> = {
  hoover_clean: ['hoover', 'vacuum', 'clean'], hoover_start: ['hoover', 'vacuum', 'start', 'begin', 'run'], // not 'clean': a misheard bare "Clean." started it (2026-11-22)
  hoover_dock: ['hoover', 'vacuum', 'dock', 'home', 'back', 'return', 'send', 'charge'], hoover_pause: ['hoover', 'vacuum', 'pause', 'stop'],
  heater: ['heater', 'degrees'], lights: ['percent'],
  laptop_quick: ['open', 'launch', 'start', 'switch', 'snap', 'maximise', 'minimise', 'left', 'right', 'laptop', 'screen', 'window', 'this', 'the', 'maximize', 'minimize', 'full', 'hide'],
  play: ['music', 'play', 'resume'], pause: ['music', 'pause', 'stop'], next: ['music', 'song', 'next', 'skip'], previous: ['music', 'song', 'previous', 'back'],
}

// Jev picks the move; the words must say the same one, so a wrong pick never moves a window the other way.
function saysWindow(norm: string, action = ''): boolean {
  const words = toks(norm), left = words.includes('left'), right = words.includes('right')
  if (action === 'snap_left') return left && !right
  if (action === 'snap_right') return right && !left
  if (action === 'maximise') return words.some((w) => /^maximi[sz]e$/.test(w)) || /\bfull screen\b/.test(norm)
  if (action === 'minimise') return words.includes('hide') || words.some((w) => /^minimi[sz]e$/.test(w))
  return false
}

// A window word means a window request: never answer it by opening an app.
const WINDOW_WORDS = /\b(snap|left|right|minimi[sz]e|maximi[sz]e|hide|full screen)\b/
// A side and a size in one ask is neither: "maximise the window on the left" must not run as a snap.
const SIZE_WORDS = /\b(maximi[sz]e|minimi[sz]e|hide|full screen)\b/, SIDE_WORDS = /\b(snap|left|right)\b/
const CROSSED: Record<string, RegExp> = { snap_left: SIZE_WORDS, snap_right: SIZE_WORDS, maximise: SIDE_WORDS, minimise: SIDE_WORDS }

/** Every word is accounted for: a stop word, or a word this action uses. Anything left over → false (slow path). */
export function explained(norm: string, a: InstantAction): boolean {
  const words = toks(norm)
  const used = new Set<string>(a.type === 'music' ? VERBS[a.cmd] ?? [] : VERBS[a.type] ?? [])
  if (a.type === 'lights') {
    if (a.name) {
      const name = toks(a.name)
      const own = name.filter((t) => !isLamp(t)) // "Floor Lamp": "floor" must be said, "lamp" alone could be any lamp
      if (!(own.length ? own : name).every((t) => words.includes(t))) return false // the lamp must be said, not guessed
      name.forEach((t) => used.add(t))
    } else {
      const bare = words.some(isLamp) && words.some((w) => w === 'on' || w === 'off' || w === 'out')
      if (!words.includes('all') && !bare) return false
    }
    if (a.colour) toks(a.colour).forEach((t) => used.add(t))
    if (a.on === false) used.add('out')
    const saysOff = words.includes('off') || words.includes('out')
    if (saysOff !== (a.on === false)) return false // "lights off" must be an off action, an off action must say off
  }
  if (a.type === 'laptop_quick') {
    const app = toks(a.args.name ?? '')
    if (a.cmd === 'launch' ? WINDOW_WORDS.test(norm) || !app.some((t) => words.includes(t)) : !saysWindow(norm, a.args.action) || CROSSED[a.args.action ?? '']?.test(norm)) return false
    app.forEach((t) => used.add(t))
  }
  if (a.type === 'hoover_clean') {
    for (const room of a.rooms) {
      const t = toks(room)
      if (!t.every((x) => words.includes(x))) return false // the whole room name, never a part of it
      t.forEach((x) => used.add(x))
    }
  }
  if (a.type === 'heater' && a.temp !== null && !words.includes(String(a.temp))) return false
  return words.every((w) => STOP.has(w) || isLamp(w) || used.has(w) || (isNum(w) && (a.type === 'lights' || a.type === 'heater')))
}

/** Runs the device at once. `early` resolves 'slow' at waitMs if the device has not answered (play "one sec"); `done` is the device's own line. A failure or a throw is never a confirm. */
export function runInstant(
  a: InstantAction,
  run: (a: InstantAction) => Promise<{ ok: boolean; reply: string; needsYes?: true }>,
  waitMs = 600,
): { early: Promise<'slow'>; done: Promise<{ ok: boolean; line: string; needsYes?: true }> } {
  let timer: ReturnType<typeof setTimeout> | undefined
  const early = new Promise<'slow'>((res) => { timer = setTimeout(() => res('slow'), waitMs) })
  const done = run(a).then(
    (r) => ({ ok: r.ok, line: r.reply, ...(r.needsYes ? { needsYes: r.needsYes } : {}) }),
    () => ({ ok: false, line: "Couldn't reach it. Try again in a minute." }),
  ).finally(() => clearTimeout(timer))
  return { early, done }
}

const PRONOUN = /\b(it|that|them|this|these|those)\b/

/** Self-filling phrase table: a phrase that ran one instant action ok twice on the slow path runs from here next time, no Jev call. The veto still runs first (the caller's job). */
export function createPhraseTable(db: DatabaseSync) {
  const get = db.prepare('SELECT action, ok FROM instant_phrases WHERE phrase = ?')
  return {
    get(norm: string): InstantAction | null {
      const r = get.get(norm) as { action: string; ok: number } | undefined
      if (!r || r.ok < 2) return null
      try { return JSON.parse(r.action) as InstantAction } catch { return null }
    },
    learn(norm: string, a: InstantAction, ok: boolean): void {
      if (!norm || PRONOUN.test(norm)) return // "it" points at something the table cannot see
      const action = JSON.stringify(a)
      const row = get.get(norm) as { action: string; ok: number } | undefined
      const next = !ok ? 0 : row && row.action === action ? row.ok + 1 : 1
      if (!ok && !row) return
      db.prepare('INSERT INTO instant_phrases (phrase, action, ok, updated) VALUES (?, ?, ?, ?) ON CONFLICT(phrase) DO UPDATE SET action = excluded.action, ok = excluded.ok, updated = excluded.updated').run(norm, action, next, new Date().toISOString())
    },
    /** A lamp was renamed or added: rows that name it are gone. Rows for "all lamps" stay. */
    forgetLamp(name: string): void {
      db.prepare("DELETE FROM instant_phrases WHERE lower(json_extract(action, '$.name')) = lower(?)").run(name)
    },
  }
}

export const INSTANT_MIN_P = 0.8 // Jev's weaker answer must reach this. Robin picked 0.8 (2026-11-16): the replay had 0 wrong-device at 0.8 and 0.9
export const ASIDE_MIN_P = 0.8 // a follow-up said to a person in the room is dropped at this. Robin picked 0.8 (2026-11-16): 0 of 30 real follow-ups reached it
export const CARD_MIN_P = 0.9 // Jev's weaker card answer must reach this. Labelled set, scripts/quickcards-eval.ts, 2026-11-17: at 0.9 and 0.95, 0 wrong cards, 0 of 15 near-misses carded, 18 of 25 asks answered (17 at 0.97); 40 Jev calls, p50 189 ms, p95 343 ms, 0 timeouts. Never below 0.9
export const CAL_WAIT_MS = 1000 // the calendar has not answered by then: "One sec." is said while the loading card shows

/** What a talk turn does before the talk model starts. `instant` runs the device now; `opener` is the line for a slow turn. */
export type Prep = {
  opener: string
  aside?: true // a follow-up said to someone else: the caller drops the turn
  close?: number // Jev's p(only a closing remark); absent when Jev was not asked
  feel?: TurnJev['feel'] // how he sounds, from Jev
  // later: set when card is a loading card (the calendar): the final card. It never rejects.
  instant: null | { action?: InstantAction; kind?: 'weather' | 'card'; added?: true; card?: Card; later?: Promise<Card>; early: Promise<'slow'>; done: Promise<{ ok: boolean; line: string; needsYes?: true }> }
}

export type PrepareDeps = {
  jev: { turn(words: string, lamps: string[], rooms: string[]): Promise<TurnJev | null> }
  jevOn: boolean // false: no Jev key, so nothing is asked
  lamps: () => string[] // cached names, refreshed on wake
  rooms: () => string[]
  phrases: ReturnType<typeof createPhraseTable>
  run: (a: InstantAction) => Promise<{ ok: boolean; reply: string; needsYes?: true }>
  minP?: number
  laptopReady?: () => boolean // connected and no job running; else a laptop ask takes the slow path, which says why
  laptopOnline?: () => boolean // not connected still goes to the laptop, which says so with no model
  quick?: { match(norm: string): QuickHit | null; build(hit: QuickHit): { card: Card; line: string } } // quick cards: a whole-line ask shows a Hub app card, no model
  cardMinP?: number
  shopKnown?: (item: string) => boolean // an item seen before (shopping, kitchen, foods): a verb-less add needs it
  shop?: (items: string[]) => { card: Card; line: string } // fast shopping add: adds the rows (shoppingAddFor) and gives the shopping card and its line
  calendar?: (day: CalDay) => Promise<{ card: Card; line: string }> // fast calendar card for one London day; settles within CARD_BUDGET_MS
  calWaitMs?: number
  log: (rec: Record<string, unknown>) => void // counts per day: lane, route, jev, veto
  weather?: (norm: string) => string | null // a local weather answer from the cached forecast, or null
  onTurn?: (words: string, route: Route | null) => void // the server keeps the route so `act` can pick the model
  timeoutMs?: number // Jev's own limit, to tell a timeout from another failure in the log
  now?: () => number
  rand?: () => number
}

/** Order: normalise → follow-up aim → weather → card list → calendar day (desk only) → veto → shopping add → whole-clean words → phrase table → one Jev call (action, then card). An instant action needs the veto clear, Jev sure (both orders agree, p ≥ minP) and every word explained. Any doubt = slow path. */
export function createPrepare(d: PrepareDeps) {
  let last: string | null = null
  const now = d.now ?? Date.now
  return async (words: string, _timer?: unknown, mayRun: () => boolean = () => true, followUp = false, aimOnly = false, desk = true): Promise<Prep> => {
    const norm = normalise(words)
    // A quick card turn. null = the build failed: carry on down the normal path. The log never holds the words.
    const cardTurn = (hit: QuickHit, via: 'list' | 'jev'): Prep | null => {
      d.onTurn?.(words, null)
      if (!mayRun()) { d.log({ lane: 'card', kind: hit.app, via, stopped: true }); return { opener: '', instant: null } }
      let b: { card: Card; line: string }
      try { b = d.quick!.build(hit) } catch { return null }
      d.log({ lane: 'card', kind: hit.app, via })
      return { opener: '', instant: { kind: 'card', card: b.card, early: new Promise<'slow'>(() => {}), done: Promise.resolve({ ok: true, line: b.line }) } }
    }
    // The calendar card for today or tomorrow: the loading card now, the final card and the line when Google answers. Never the words in the log.
    const calTurn = (day: CalDay): Prep => {
      d.onTurn?.(words, null)
      if (!mayRun()) { d.log({ lane: 'card', kind: 'calendar', day, via: 'list', stopped: true }); return { opener: '', instant: null } }
      d.log({ lane: 'card', kind: 'calendar', day, via: 'list' })
      const heading = CAL_HEADING[day]
      let timer: ReturnType<typeof setTimeout> | undefined
      const early = new Promise<'slow'>((res) => { timer = setTimeout(() => res('slow'), d.calWaitMs ?? CAL_WAIT_MS) })
      const built = Promise.resolve().then(() => d.calendar!(day))
        .catch(() => ({ card: { kind: 'calendar', state: 'error', heading, lines: ['Calendar not connected'] } as Card, line: CAL_FAIL_LINE }))
        .finally(() => clearTimeout(timer))
      return { opener: '', instant: { kind: 'card', card: { kind: 'calendar', state: 'loading', heading, lines: [] }, later: built.then((b) => b.card), early, done: built.then((b) => ({ ok: b.card.state !== 'error', line: b.line })) } }
    }
    // A shopping add by code. null = the add threw: carry on down the normal path.
    const shopTurn = (items: string[]): Prep | null => {
      if (!mayRun()) { d.onTurn?.(words, null); d.log({ lane: 'shop', n: items.length, stopped: true }); return { opener: '', instant: null } }
      let b: { card: Card; line: string }
      try { b = d.shop!(items) } catch { return null }
      d.onTurn?.(words, null)
      d.log({ lane: 'shop', n: items.length })
      return { opener: '', instant: { kind: 'card', added: true, card: b.card, early: new Promise<'slow'>(() => {}), done: Promise.resolve({ ok: true, line: b.line }) } }
    }
    // A follow-up asks Jev first, before weather and the table: "lights off" said to a partner must not run from the table.
    let early: { jev: TurnJev | null; state: 'ok' | 'timeout' | 'error' } | null = null
    if (followUp && d.jevOn) {
      const t0 = now()
      const j = await d.jev.turn(norm, d.lamps(), d.rooms())
      early = { jev: j, state: j ? 'ok' : now() - t0 >= (d.timeoutMs ?? 400) - 10 ? 'timeout' : 'error' }
      if (j && j.aside >= ASIDE_MIN_P) {
        d.onTurn?.(words, null)
        d.log({ lane: 'aside', p: j.aside })
        return { opener: '', instant: null, aside: true }
      }
    }
    if (aimOnly) return { opener: '', instant: null } // the caller runs its own timer or look turn: only the aside question was asked
    // Before the veto (it blocks questions): a weather question is said from the hourly local forecast, no model, no web.
    const wx = d.weather?.(norm) ?? null
    if (wx) {
      d.onTurn?.(words, null)
      if (!mayRun()) { d.log({ lane: 'weather', route: null, jev: 'skipped', veto: false, stopped: true }); return { opener: '', instant: null } } // the voice cap is spent: the caller ends the session
      d.log({ lane: 'weather', route: null, jev: 'skipped', veto: false })
      return { opener: '', instant: { kind: 'weather', early: new Promise<'slow'>(() => {}), done: Promise.resolve({ ok: true, line: wx }) } }
    }
    // Before the veto too ("how many in the spa?" is a question): the whole line is a card ask, or a daily tick.
    const hit = d.quick?.match(norm) ?? null
    if (hit) { const p = cardTurn(hit, 'list'); if (p) return p }
    // Before the veto too (a question, and "tomorrow" is a time word): the whole line asks for today's or tomorrow's calendar. Desk only: without the card the count alone is no answer.
    const day = d.calendar && desk ? matchCalendar(norm) : null
    if (day) return calTurn(day)
    const vetoed = veto(norm, words)
    // After the veto (it writes rows): the whole line adds plain items to the shopping list.
    const items = d.shop && !vetoed ? matchShoppingAdd(words, d.shopKnown) : null
    if (items) { const p = shopTurn(items); if (p) return p }
    // "hoover" / "release dusty" alone: a whole clean from the words, no table and no Jev.
    const whole: InstantAction | null = !vetoed && isWholeClean(norm) ? { type: 'hoover_start' } : null
    const saved = vetoed || whole ? null : d.phrases.get(norm)
    // A saved lamp or room that no longer exists is never run: the table may predate a rename made while the hub was down.
    const lower = (xs: string[]) => new Set(xs.map((x) => x.toLowerCase()))
    const fromTable = !saved ? null
      : saved.type === 'lights' && saved.name && !lower(d.lamps()).has(saved.name.toLowerCase()) ? null
      : saved.type === 'hoover_clean' && !saved.rooms.every((r) => lower(d.rooms()).has(r.toLowerCase())) ? null
      : saved
    let jev: TurnJev | null = null
    let state: 'ok' | 'timeout' | 'error' | 'skipped' = 'skipped'
    if (early && !fromTable && !whole) ({ jev, state } = early)
    else if (!fromTable && !whole && d.jevOn) {
      const t0 = now()
      jev = await d.jev.turn(norm, d.lamps(), d.rooms())
      state = jev ? 'ok' : now() - t0 >= (d.timeoutMs ?? 400) - 10 ? 'timeout' : 'error'
    }
    const sure = whole ?? fromTable ?? (jev && !vetoed && jev.action && jev.p >= (d.minP ?? INSTANT_MIN_P) && explained(norm, jev.action) ? jev.action : null)
    const action = sure?.type === 'laptop_quick' && !d.laptopReady?.() && d.laptopOnline?.() !== false ? null : sure
    // No action, and Jev is sure in both option orders that the whole line asks to see one card. Jev never ticks a daily.
    if (!action && d.quick && jev && jev.action === null && jev.route === 'other' && jev.card && jev.card.p >= (d.cardMinP ?? CARD_MIN_P) && !cardVeto(norm)) {
      const p = cardTurn({ app: jev.card.app }, 'jev'); if (p) return p
    }
    const heard = jev ? { close: jev.close, feel: jev.feel } : {}
    d.onTurn?.(words, jev?.route ?? null)
    // The turn may have died (or the voice cap run out) while Jev was thinking: then no device runs.
    const go = action !== null && mayRun()
    d.log({ lane: go ? (whole ? 'words' : fromTable ? 'table' : 'instant') : 'slow', route: jev?.route ?? null, jev: whole || fromTable ? 'skipped' : state, veto: vetoed, ...(action && !go ? { stopped: true } : {}) })
    if (action && go) {
      const instant = runInstant(action, d.run)
      // A saved phrase that fails starts over; one that works is left alone.
      if (fromTable) void instant.done.then((r) => { if (!r.ok) d.phrases.learn(norm, action, false) })
      return { opener: '', instant: { action, ...instant }, ...heard }
    }
    const opener = pickOpener(jev?.group ?? 'command', last, d.rand)
    last = opener
    return { opener, instant: null, ...heard }
  }
}

/** Lamps renamed, added or removed since the last look: every row naming one of them goes (unchanged lamps keep theirs), so a stale name can never reach a different lamp. */
export function lampsChanged(prev: string[], next: string[], phrases: ReturnType<typeof createPhraseTable>): void {
  if (!prev.length) return // first look since start: nothing to compare with
  const a = new Set(prev.map((n) => n.toLowerCase())), b = new Set(next.map((n) => n.toLowerCase()))
  if (a.size === b.size && [...a].every((n) => b.has(n))) return
  for (const n of new Set([...a, ...b])) if (!(a.has(n) && b.has(n))) phrases.forgetLamp(n) // only the names that came or went
}
