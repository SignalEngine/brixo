import { fixHeard } from './heardFix.js'
import { lang, spokenName } from './learnLang.js'
import type { EchoCapture } from './echoCapture.js'
import { spawn, type ChildProcessByStdio } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import type { Duplex, Readable, Writable } from 'node:stream'
import { WebSocket, WebSocketServer } from 'ws'
import { LAPTOP_WORDS, TALK_PROMPT, claudeEnv, fillOwner, markSubLimited, stripSpoken } from './ai.js'
import { NAME, callsHim } from './wakeName.js'
import { geminiTalk, isLimitEnvelope } from './gemini.js'
import { noteClaudeQuota } from './sessionQuota.js'
import { londonHm } from './turns.js'
import { NO_TIMER, type Timer } from './timing.js'
import { looksFailed, ONE_SEC, pickBridge } from './clips.js'
import { normalise, type Prep } from './instant.js'
import { matchCard } from './quickCards.js'
import { isAffirmation, isTickAsk, isTickYes } from './proposals.js'
import { moodOfVoice, splitMood, stripMoodTags, type Mood } from './moods.js'
import { CHIME } from './chime.js'
import { missingOpenForm, missingSureForm, applyTarget, forFace, askedPeople, applyAdapted, CALORIES_AGAIN, CALORIES_ASK, carryOn, CARRY_ON, haveAll, usedAsk, usedRows, cookCmd, cookLookAsk, cookStep, haveAnswer, HELD_ASK_MS, kcalAnswer, MISSING_FAIL, NO_TARGET_LINE, peopleAnswer, readyLine, cookModeAsk, dishAnswer, recipeAsk, RECIPE_FAIL, SPLIT_LINE, untickedAll, usedAnswer, usedLine, type Cook, type CookCmd, type LabelResult, type Recipe, type WaitingCook } from './cooking.js'
import { buildRecipe, newCook } from './cookSlides.js'
import type { Adapted } from './cookResearch.js'
import { sameFood } from './foods.js'
import { cookRinging, stopTimer } from './cookTimers.js'
import { randomBytes } from 'node:crypto'
import type { EngineerEnd, EngineerIo } from './partCall.js'
import { ALARM_STOP, CAMERA_OFF, CAPTION_MS, TIMER_UNDO, CARD_BUDGET_MS, HOOVER_ERROR, HOOVER_LOADING, MENU_CARD_MS, TIMER_STOP, cardKindFor, isMenuApp, keyCard, parseTimer, replyCard, timerWords, type Card, type CardKind, type MenuApp } from './deskCards.js'
import { createOnScreen, type ScreenHolder } from './onScreen.js'
import { QUIET_LOOK_MS, QUIET_OFF_LINE, QUIET_ON_LINE, quietAsk } from './quiet.js'
import { MOOD_ON_LINE, VOICE_MOODS, moodAsk, moodLine, type VoiceMood } from './voiceMood.js'
import { pickProgressLine } from './clips.js'
import { GAME_GONE_LINE, gameAsk, retiredAsk, type DeskGame } from './deskGames.js'
import { ruMatches } from './russian.js'
import { DRILL_ANSWER_MS, DRILL_GAP_MS, DRILL_GOOD, DRILL_MAX, DRILL_MISS, DRILL_MS, DRILL_NEXT, DRILL_WITH_ME, drillNewLine, DRILL_TEST_AFTER, DRILL_NEW, drillNothing, DRILL_QUIET, drillStart, DRILL_STOP, objectUnknown, PICK_LINE, ruAsk, ruCard, russianAsk, type RuEar } from './russianDrill.js'
const BARE_STOP = /^\W*(stop|wait|shut up|enough|quiet|hang on)\W*$/i
const ACT_STOP = /^\W*(stop|shut up|enough|quiet)\W*$/i // silences a running action; "wait" / "hang on" are a pause, not this (review r2)
const BARE_NAME = new RegExp(`^\\W*(?:(?:hey|ok|okay)[\\s,]+)?${NAME}\\W*$`, 'i')
const LATE_STOP_MS = 6000
// He stopped in the middle of a phrase ("can you remind me to"): wait for the rest before answering. Never "on", "like" or a bare "about": "turn the lamp on", "what's the weather like", "the recipe I was talking about".
const UNFINISHED_MS = 2500
const UNFINISHED = /(?:\b(?:to|and|but|or|because|if|the|an?|my|your|of|for|(?:tell me|something) about|u+[hm]+|e+r+m*|i want to know|i was (?:just )?(?:thinking|saying|wondering)(?: about)?)\W*|,\s*|--\s*|\.\.\.\s*)$/i
const HALT = /^\W*(stop|shut up|enough|quiet|never ?mind)\W*$/i // while he thinks: drop the question too ("wait" and "hang on" keep it)
const FILLER = new RegExp(`^(?:u+[hm]+|a+h+|e+r+m*|h+m+|m+h*m+|hey|yeah|ok|okay|${NAME})$`, 'i')
// His voice from the speaker reaches the desk mic just after he stops (Logitech mic, 12-02: "Timer set for 2 minutes." came back "Set for two minutes." and set it again).
const TAIL_MS = 700 // words begun this soon after a question that are its own last words are its echo; later they are his answer
const ECHO_AFTER_MS = 6000 // live 12-02: the echo's EndOfTurn came 3.9 s after his reply finished

const TIME_PREFIX = /^\[\d\d:\d\d\] /
import { buildContext, londonNow } from './ingest.js'
import { partRequest } from './stack.js'
import type { Store } from './store.js'
import { TALK_PATH, forwardedIp, pathOf, sameOrigin } from './voiceRelay.js'
import { visemeStream, type Alignment, type Viseme } from './visemes.js'
import { laptopDone, laptopLine, type LaptopRecent, type LastSaid } from './laptop.js'

// Talk test: a live spoken conversation with Lily. SAY replies are chat; ACT hands his words to d.act. The state machine (Conversation) has everything external injected.

const MAX_SESSION_MS = 30 * 60_000
const SILENCE_MS = 60_000
const DUCK_MS = 700
const RELEASE_WAIT_MS = 700 // after he lets go: Flux gets this long to finish his last words
const RELEASE_ENDED_MS = 200 // Flux had already ended his turn when he let go: a short floor, in case a last word is still on its way
const HEARD_WAIT_MS = 500
const MENU_PICK_MS = 10_000 // a menu pick with no card this long after its message came in is dropped, kept or not: the page says "Couldn't open" then (faceState MENU_OPEN_MS)
const COOK_ASK_LINE = 'What are you cooking?' // the Cook tile with nothing saved: said, and the card's heading
type Say = 'normal' | 'owed' | 'filler'
const CLOSE_MIN_P = 0.8 // a closing remark ("cheers") this sure gets the chime and no model
const FEEL_MIN_P = 0.7 // how he sounds, this sure, shows on the face at once
const FEEL_FACE: Record<string, Mood> = { happy: 'happy', excited: 'excited', stressed: 'worried', tired: 'sleepy', sad: 'sorry' } // neutral: no change
const SAYS_COULD_NOT = /couldn['’]t|can['’]t/i // anywhere in the line: "Saved as a note — couldn't sort it." saved something, and still must be heard
const CAP_PROBE = 40 // characters: about one short result line ("Kitchen light set to blue.")
// Background speech (the TV, a call) on the desk, Robin 2026-11-29: a long line with no command is dropped when the session opened on a weak
// wake (TV sessions scored 0.55 and 0.61; his real long lines 0.70+). The after-reply drop was removed 2026-12-01: it dropped his requests.
const BG_WORDS = 8, WEAK_WAKE = 0.65
const NAME_WAIT_MS = 2500 // the wake's sound arrives about 1 s after the wake and the check takes about 0.2 s
const NO_SPEECH_MS = 6000 // hands-free: a wake word with nothing said after it ends the session
const ASKED_WAIT_MS = 12000 // hands-free: after a reply that ends in a question
const COOK_HOLD_MS = 20_000 // cooking: the open listening after a step is read, or a step timer rang, lasts this long
const RECIPE_OPENER = 'Let me find a good one.'
const PEOPLE_ASK = 'How many people?'
const PEOPLE_AGAIN = 'How many people? Say a number.'
const PEOPLE_DEFAULT_OPENER = "I'll make it for two."
const DRAIN_BACKSTOP_MS = 5000
const HISTORY_LINES = 16 // about 8 exchanges: a longer history makes the persona drift
const BYTES_PER_SEC = 48_000 // her audio: 24 kHz, 16-bit mono
const CONFIRM_MS = 20_000
const OWED_MS = 90_000 // his answer is still being worked on (a first design question takes 10 to 60 s): the mic wait does not end the talk under it
// A yes that also says "allow this from now on" (plan 16): it must already be a yes, so "no, but allow it" stays a no.
const YES_ALLOW = /^(yes|yeah|yep|yup|sure|ok|okay|go ahead|do it|do that|please do that|please do)\b[ ,.!]*(?:(?:please|go ahead|do it|do that|thanks)[ ,.!]*)*(?:and )?(?:(?:always )?allow (?:this|that|it)(?: from now on| every time| always)?|from now on|always|automate (?:this|that|it))(?:[ ,.!]+(?:please|thanks|thank you))*[.!]?$/i
export const YES = /^(yes|yeah|yep|yup|sure|ok|okay|go ahead|do it|do that|please do that|please do)([ ,]+(please|go ahead|do it|do that|thanks))*[.!]?$/i // the whole answer: "okay, cancel that" is not a yes
const BUBBLE_NO = /^(no|nope|nah|not now|no thanks|no thank you|later)[.!]?$/i // the whole answer to a desk bubble
const BUBBLE_LEAD = new RegExp(String.raw`^\W*(?:hey\W+)?${NAME}\b\W*`, 'i')
export const PLAIN_NO = /^(no|nope|nah|don't|dont|cancel|leave it|not now)([ ,]+(thanks|thank you|leave it|not now))*[.!]?$/i // the whole answer: nothing left to run as a turn
// Desk robot: "what's this?" takes one photo with the phone's front camera. The words must be about a thing in front of him.
export const LOOK = /\b(what'?s|what is) (this|that)\b(?! (week|month|year|morning|afternoon|evening|weekend)\b)|\blook at (this|that)\b|\bwhat am i holding\b/i
const LOOK_WAIT_MS = 6000 // from the end of her line: the phone takes the photo when the line has played
const LOOK_LINE = "Hold it up to the front camera, I'll look in 3, 2, 1."
const LOOK_NOTHING = "I couldn't see anything."
const LOOK_DENIED = "I can't use the camera. Allow it in Settings."
const PHOTO_MAX_BYTES = 4 * 1024 * 1024
type Photo = Buffer | 'denied' | null // null: no picture, not a JPEG, too big, or too late
const VOICE_PARALLEL = 2 // his ElevenLabs plan refuses a handful of requests at once (429, measured), and Hub's other voice lines share it

export type Clause = { text: string; voice: string }

const TAGS = /\[[a-z ]+\]\s*/gi
export const clean = (raw: string): Clause => {
  const voice = stripMoodTags(stripSpoken(raw)) // no 300-character clip: that is for one-shot lines
  return { voice, text: voice.replace(TAGS, '').replace(/\s+/g, ' ').trim() }
}

// A clause ends at . ! ? followed by whitespace (or the end, once the model is done), or at , ; : followed by whitespace once it holds 25 characters. "5.3" never splits.
export function splitClauses(buf: string, final: boolean): { clauses: Clause[]; rest: string } {
  const out: Clause[] = []
  let start = 0
  const cut = (end: number) => { const c = clean(buf.slice(start, end)); if (c.text) out.push(c); start = end }
  for (let i = 0; i < buf.length; i++) {
    const ch = buf[i]
    const next = buf[i + 1]
    if ('.!?'.includes(ch)) {
      if (next === undefined ? final : /\s/.test(next)) cut(i + 1)
      else if (next === undefined) break // wait for the next character
    } else if (',;:'.includes(ch) && next !== undefined && /\s/.test(next) && buf.slice(start, i + 1).trim().length >= 25) cut(i + 1)
  }
  if (final) cut(buf.length)
  return { clauses: out, rest: final ? '' : buf.slice(start) }
}

// What he actually heard: whole clauses played, the proportion of the current one cut back to a word boundary, then a marker.
// A clause with no audio sent never played, so it is not counted.
export function heardText(clauses: { text: string; bytes: number }[], seconds: number): string {
  let t = 0
  const parts: string[] = []
  for (const c of clauses) {
    const dur = c.bytes / BYTES_PER_SEC
    if (dur === 0) continue
    if (seconds >= t + dur) { parts.push(c.text); t += dur; continue }
    const left = seconds - t
    if (left > 0) {
      const n = Math.floor(c.text.length * (left / dur))
      let part = c.text.slice(0, n)
      if (n < c.text.length && !/\s/.test(c.text[n])) part = part.replace(/\s*\S*$/, '')
      if (part.trim()) parts.push(part.trim())
    }
    break
  }
  return [...parts, '[he cut in]'].join(' ')
}

const wordsOf = (s: string) => s.toLowerCase().match(/[a-z0-9']+/g) ?? []
// raw minus a leading run of consumed's words, compared as words (Flux may re-case or re-punctuate earlier words; "what" is not "whatever").
export function afterWords(raw: string, consumed: string): string {
  const want = wordsOf(consumed)
  if (!want.length) return raw
  const tokens = raw.split(/\s+/).filter(Boolean)
  let i = 0, k = 0
  while (i < tokens.length && k < want.length) {
    const w = wordsOf(tokens[i])
    if (w.some((x, j) => x !== want[k + j])) return raw
    k += w.length; i++
  }
  return k >= want.length ? tokens.slice(i).join(' ') : raw
}
// Numbers are neutral in the echo test: speech-to-text hears her "20:47" as "twenty forty seven".
const NUMBER = /^(\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|half)$/
// One letter off counts as hers ("sat" for "set"): her echo through the speaker comes back slightly misheard.
function oneOff(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || a.slice(i) === b.slice(i + 1)
}
const isHers = (x: string, said: ReadonlySet<string>) => said.has(x) || (x.length >= 3 && [...said].some((y) => y.length >= 3 && oneOff(x, y)))
// A real interrupt: a stop word, or 2+ words of which at least half are not in what she said this turn.
export function isRealInterrupt(text: string, said: ReadonlySet<string>): boolean {
  if (/\b(stop|wait|no|hang on)\b/i.test(text)) return true
  const w = wordsOf(text)
  return w.length >= 2 && w.filter((x) => !said.has(x)).length * 2 >= w.length
}
// Heard over her own voice (the desk mic stays open while she speaks): her echo comes back so misheard that word matching
// cannot tell it from his ("cheese string, 60 kcal" came back as "she's ringlocked, sixty kilobytes", heard live).
// So only a stop word or her wake name cuts her off, and only with a word that is not hers (her echo can carry her own "no" or "wait").
const OVER_WORD = new RegExp(String.raw`\b(stop|wait|no|hang on|${NAME})\b`, 'gi')
const IS_NAME = new RegExp(`^${NAME}$`, 'i')
const CUT_VERB = /^(?:cancel|stop|wait|pause|mark|set|turn|skip|next|quiet|play|open|close|add|remove|delete|undo|tick|done|finish|end|start|call|read|show|hide|louder|quieter)$/
export function isOverInterrupt(text: string, said: ReadonlySet<string>): boolean {
  // Judge from each stop word on; mostly his words there = his echo misheard ("Carry on with the test" came back "Hang on with the test", heard live).
  // A later plain "Stop." after echo of his words still counts; a later "no"/"wait" does not ("Got you" came back "No queue").
  // Her wake name counts wherever it is, and never uses up that first slot (her reply may say her own name).
  let first = true
  for (const m of text.matchAll(OVER_WORD)) {
    if (!IS_NAME.test(m[1])) {
      if (!first && m[1].toLowerCase() !== 'stop') continue
      first = false
    }
    // After his name only the words that follow are judged: her echo misheard as the name ("David's reply's off" came back "Jarvis replies off them", live 12-02) is not him. A bare name still cuts in.
    const w = wordsOf(text.slice(m.index)).filter((x) => !NUMBER.test(x) && !(IS_NAME.test(m[1]) && IS_NAME.test(x) && !said.has(x))) // her own name said back stays hers
    if (!w.length) return true
    if (IS_NAME.test(m[1]) && w.some((x) => CUT_VERB.test(x) && !said.has(x))) return true // "Jarvis cancel the timer" over "the timer is set": a command word of his own after the name
    const hers = w.filter((x) => isHers(x, said)).length
    if (hers < w.length && hers * 2 <= w.length) return true
  }
  return false
}
// His words heard over her voice start with her echo ("Dropped it. Forget... No. Cancel the timer", heard live): drop that lead so only his words become the turn.
// His question heard back at the start of Robin's answer ("And what are you cooking? Habanara.", live 12-04): the whole last clause, word
// for word, after at most one filler, is cut. A partial match is left alone: "Tofu, or leave it out?" "leave it out" is his answer.
export function dropQuestionEcho(text: string, q: string): string {
  const qw = wordsOf(q)
  if (qw.length < 3) return text
  const tokens = text.split(/\s+/).filter(Boolean)
  const first = wordsOf(tokens[0] ?? '').join('')
  let i = first !== qw[0] && /^(?:and|so|um|uh|er)$/.test(first) ? 1 : 0 // his question may itself start with "So" (review r2 F1)
  for (const w of qw) { if (wordsOf(tokens[i] ?? '').join('') !== w) return text; i++ }
  return tokens.slice(i).join(' ')
}

// Is text just the end of her line, one letter off at most per word? Three words or more: one or two may be his quick answer ("… or something new?" "Something new").
export function isTailOf(text: string, line: string): boolean {
  const w = wordsOf(text), end = wordsOf(line).slice(-w.length)
  return w.length > 2 && w.length === end.length && w.every((x, i) => x === end[i] || (x.length >= 3 && oneOff(x, end[i]!)))
}

export function dropHerLead(text: string, said: ReadonlySet<string>): string {
  const tokens = text.split(/\s+/).filter(Boolean)
  let i = 0
  while (i < tokens.length && wordsOf(tokens[i]).every((x) => isHers(x, said) || NUMBER.test(x))) i++
  return tokens.slice(i).join(' ')
}

// The wake word cut her off (desk phone): in the Flux turn around it, everything up to and including his "Jarvis" (her echo, then the wake
// word, said once or more) is not part of what he asks. null: the word is not in the text.
const WAKE_LEAD = new RegExp(String.raw`^.*?\b${NAME}\b(?:\W+${NAME}\b)*\W*`, 'is')
export function afterWake(text: string): string | null {
  const m = WAKE_LEAD.exec(text)
  return m ? text.slice(m[0].length) : null
}

export type VisemeItem = { visemes: [number, Viseme][] }
export type FluxMsg = { type?: string; event?: string; transcript?: string; trigger?: string; end_of_turn_confidence?: number }
export type ModelHandlers = { text(t: string): void; end(ok: boolean): void }
export type TalkDeps = {
  timedProgress?: boolean
  flux: { send(pcm: Buffer): void; close(): void }
  client: { json(m: Record<string, unknown>): void; audio(b: Buffer): void; close(): void }
  model: { start(input: string, h: ModelHandlers): { kill(): void }; warm?(): void; cool?(): void; drop?(): void }
  voice: { stream(text: string, signal: AbortSignal): AsyncIterable<Buffer | VisemeItem> } // visemes: the mouth shapes of the audio after them, ms from the clause start
  cap: { reserve(text: string): boolean; release(text: string): void; force?(text: string): void } // force: count a line past the cap (an action's result after the device ran)
  context: (heard: string) => string // today's private data: goes on stdin, never on a command line
  laptopRecent?: () => LaptopRecent | null // his laptop job in the last 3 minutes (laptop.ts)
  laptopHalt?: () => void // a spoken stop: the running laptop job presses nothing by a saved rule from now on (laptop.ts halt)
  wakeNamed?: (score: number) => Promise<boolean | null> // was his name in the sound of the wake with this score? null = not known (wakeCheck.ts)
  lastSaid?: LastSaid // what Brixo said last, shared by every session (laptop.ts)
  clock: { now(): number; after(ms: number, fn: () => void): () => void }
  log: (rec: Record<string, unknown>) => void
  // His words only (never the model's text) go to act; confirm speaks a question and resolves with his spoken yes. Returns the line to say.
  // prev: his utterance before this one in this call, if any (his own words); lilyLast: the last thing she said aloud in this call. Together they decide whether a short answer is joined to what it answers.
  // timer: this turn's timing; act marks its own stages on it (act_ingest, act_speak).
  // Resolves with her line, or with the line and the entry keys this action saved (the desk card is built from those keys). failed: a device said no, so the result gets a miss bridge. answered: the line holds more than what was saved (an answer), so it must be spoken.
  act: (words: string, confirm: (question: string) => Promise<boolean | 'allow'>, prev?: string, lilyLast?: string, timer?: Timer, afterActionsOff?: boolean, askName?: (question: string) => Promise<string | null>, part?: Pick<EngineerIo, 'show' | 'why'>) => Promise<string | { line: string; keys: string[]; failed?: true; answered?: true; plain?: true }>
  timer?: () => Timer // a new turn's timing, started when he lets go of the key
  // The shared conversation (turns.ts): SAY turns record here. ACT turns are recorded by ingestText, so never here.
  name?: () => string // what he calls the assistant; read per call
  record?: (who: 'james' | 'lily', text: string) => void
  // The recent conversation from every surface, oldest first, to start this call's history from.
  recent?: () => { who: 'james' | 'lily'; text: string; at?: string }[]
  modelName: string
  // Desk robot (hands-free sessions only). card builds what the face shows for a turn from his words and what an action saved; it is server code, never the model.
  card?: (q: { words: string; keys: string[] }) => Promise<Card | null>
  hooverCard?: () => Promise<Card> // desk: the hoover's app card after a hoover action; never throws
  menuCard?: (app: Exclude<MenuApp, 'cook'>) => Promise<Card> // the desk menu's app tiles
  screen?: ScreenHolder // what a menu tile has put on the face, for the next voice turn; outside the session
  // "What's this?": his words and the one photo the phone took. Returns the line to say. Never called without a real JPEG.
  look?: (words: string, jpeg: Buffer, timer?: Timer) => Promise<string>
  // Talk speed: runs before the talk model. An instant action runs the device now and the model never starts; otherwise it gives this turn's opener line.
  // mayRun: asked once, right before a device would run; false = the turn died or the voice cap is spent, so nothing runs.
  // desk: a hands-free (desk) session, where a card can be shown.
  prepare?: (words: string, timer?: Timer, mayRun?: () => boolean, followUp?: boolean, aimOnly?: boolean, desk?: boolean) => Promise<Prep>
  wake?: () => void // the session opened: refresh names, open connections
  rand?: () => number // picks bridge lines; default Math.random
  // Desk quiet mode (hands-free sessions only): replies are shown as a card and never spoken. Kept outside the session, so it survives a restart.
  quiet?: { get(): boolean; set(on: boolean): void }
  // His chosen voice mood (voiceMood.ts). Kept outside the session, like quiet.
  voiceMood?: { get(): VoiceMood; set(m: VoiceMood): void }
  moodText?(m: VoiceMood): string
  moodSaid?(m: VoiceMood, text: string): void
  // A bare yes / no with a bubble on the desk and no spoken question open answers the bubble: returns the line to say, or null (no live bubble: the words go on as usual).
  bubble?: (answer: 'yes' | 'no') => string | { line: string; card?: Card } | null // a Yes may bring the card its kind opens
  // Desk cooking mode: the saved recipe (get applies the 3 h idle end), and the one model call that writes a new one. null from write = bad JSON or no answer.
  // look: "what's this?" while a recipe is up: the photo read against the recipe (the tick is saved by it). Never the food log.
  // v2 (plan 2026-11-24): write takes the people; started runs once a recipe lands (research); food = is this line a cooking ask (not the TV); ask answers it or adds slides; finish logs the split.
  cook?: {
    get(): Cook | null; set(c: Cook | WaitingCook | null): void
    state?(): Cook | WaitingCook | null // the saved row including the waiting stub (get hides it): the calories question is open only while its stub is there
    write(dish: string, people: number): Promise<Recipe | null>
    started?(c: Cook): void
    look?(jpeg: Buffer): Promise<LabelResult>
    food?(words: string, c: Cook): Promise<boolean>
    ask?(words: string): Promise<{ line: string; cook: Cook | null; changed: boolean }>
    finish?(): { line: string; cook: Cook | null }
    // v3: what is not ticked at the end of Get out (the question; null = failed), his answer applied (null = failed or too slow), his kitchen list (names, remove, add)
    missingAsk?(c: Cook, ids: string[]): Promise<string | null>
    missingAdapt?(c: Cook, ids: string[], answer: string): Promise<Adapted | null>
    kitchen?: { list(): string[]; remove(item: string): void; add(item: string): void }
  }
  // The desk's Engineer tile and call-back (ingest.ts engineerTalk). Code only: no talk model.
  engineer?: (io: EngineerIo) => Promise<EngineerEnd>
  // Desk Russian (src/russianDrill.ts): the drill and the object game. All of it is code; no model.
  russian?: {
    next(): { mode: 'intro' | 'test'; card: { id: number; en: string; ru: string; say: string; sounds?: string | null; pic?: string | null; kind?: string; known?: boolean } } | null // today's queue without letters; only cards whose Russian clip is saved
    introduced(cardId: number): void
    grade(cardId: number, ok: boolean, heard: string): void
    ear(): RuEar
    mic?(): boolean // false = the voice test found that nothing can hear this language
    picked?(): boolean // false = no language picked yet: every ask answers with where to pick one
    object?(jpeg: Buffer): Promise<{ en: string; ru: string; say: string; sounds?: string | null } | null>
  }
}

type DrillCard = { id: number; en: string; ru: string; say: string; sounds?: string | null; pic?: string | null; kind?: string; known?: boolean }
type VClause = Clause & { chunks: (Buffer | VisemeItem)[]; done: boolean; bytes: number; started: boolean; carry: Buffer; gotByte: boolean; released: boolean; timer?: Timer; optional?: boolean; skipped?: boolean; progress?: boolean; ctrl?: AbortController } // optional: a bridge or filler; progress is never filed as a reply
type Turn = {
  n: number; user: string; t0: number; clauses: VClause[]; cur: number; buf: string; nextVoice: number; voicesOpen: number
  model?: { kill(): void }; ctrl: AbortController; modelDone: boolean; dead: boolean; sentAny: boolean; doneSent: boolean
  playEnd?: number; jamesPushed: boolean; contextChars: number
  voiceMood?: VoiceMood // the mood the prompt was built with, so a mid-turn mood change never files this reply under the new mood
  opener?: string // from prepare: what she says while an action runs, in place of 'On it.'
  weather?: boolean // an instant weather answer: spoken like a reply, not a device result
  quick?: boolean // a quick card turn: spoken like a reply, not a device result
  lane?: 'say' | 'act' | 'meant'; repaired?: boolean; laneBuf: string; acting: boolean; replyOnly: boolean; endAfter?: boolean; timer: Timer
  card?: CardKind // the card shown for this turn, if any
  quiet: boolean; shown: string // quiet: desk quiet mode, this turn is shown and never spoken; shown: the reply text on its card so far
  closing?: (ok: boolean) => void // an Engineer line that ends the talk, not yet given to a turn
  played?: (ok: boolean) => void // told when that line was heard to its end, or cut
  lookArm?: () => void // a look turn: starts the photo wait once her line has been sent
  after?: () => void // runs when this turn's audio has finished (the Russian drill's next step)
  afterActionsOff?: boolean // his "done" came straight after the switched-off line
  unsaid?: string // the line a chime stood in for: kept in the history as if she had said it
  tail?: Clause // spoken after an action's result line (the object game's Russian word)
  moodTag?: Mood | null; mood?: Mood; moodSent?: boolean // moodTag: the tag the model wrote before its lane word; mood: the last one sent to the desk face
  t: { spawn?: number; firstToken?: number; firstClause?: number; firstVoiceByte?: number; firstSound?: number }
  progressCancels: (() => void)[]; progressReady: boolean
  progressOnly?: boolean; progressParent?: Turn
}
type MenuPick = { app: MenuApp; at: number; gen: number; kept: boolean; cancel: () => void } // at: when its message came in; gen: the face's generation it was made in; kept: a turn was running
type State = 'listening' | 'thinking' | 'speaking'
// An Engineer talk owns the mic while it runs (engHears). q: the question he had heard when he began this line; text/upd: his answer so far; stopping: a "stop" not yet ended by Flux; raw: this Flux turn so far; heard: his first words in a call, recorded once accepted.
type EngTalk = { call: boolean; why: 'silence' | 'stop' | null; q: Confirming | null; began: number; text: string; upd: string; wait: (() => void) | null; stopping: boolean; accepted: boolean; heard: string; raw: string }
type Confirming = { id: number; res(v: boolean | 'allow'): void; cancel?: () => void; turn?: Turn; heard: boolean; tick?: boolean; text?: (said: string) => void } // tick: "tick them all" is a yes to this one. text: a question whose answer is his next words, never a yes
const saysYes = (c: Confirming, text: string): boolean => YES.test(text) || (!!c.tick && isTickYes(text))
type FluxTurn = { speaking: boolean; real: boolean; answering: Confirming | null; asking: boolean }

const DING_CARD_MS = 1500 // a slow card does not hold the ding: past this the line is the caption

export class Conversation {
  private state: State = 'listening'
  private turn: Turn | null = null
  private last: Turn | null = null // the latest turn: what she said, for the echo test
  private count = 0
  private pick: MenuPick | null = null // the one menu card still on its way; pickLive is the only judge of whether it may still be shown
  private ownScreen = createOnScreen() // tests and callers with no shared holder
  private get screen(): ScreenHolder { return this.d.screen ?? this.ownScreen }
  private history: string[] = []
  private answered: Turn | null = null // the reply he has already said something after (ASKED_WAIT_MS applies once)
  private lastEndedAt = -1e9 // when his last reply finished: a bare "stop" just after it is a late barge-in, not a new ask
  private dishWait = false // "What are you cooking?" was asked: his next line is the dish (Robin 12-04)
  private peopleAsk: { dish: string; tries: number; guess: Promise<Recipe | null>; stage: 'people' | 'kcal'; people?: number } | null = null // "How many people?" (stage people) or "Calories each?" (kcal) is open; guess: the recipe, already being written
  private missingHeld: { ids: string[] } | null = null // v3: the missing-items question is open (the saved cook carries missing)
  private usedHeld: { ids: string[]; rows: string[]; tries: number } | null = null // v3: "Used up the …?" is open
  private heldCancel: (() => void) | null = null // the 30 s expiry of whichever held question is open
  private ringing = false // the phone opened this session because its timer alarm is ringing: a bare "stop" stops it
  private jamesSaid: string[] = [] // his utterances in this call, oldest first
  private lastBridge: string | null = null
  private lastProgress = new Map<string, string>()
  private lilySaid: string[] = [] // what she said aloud in this call, oldest first
  private held = ''
  private cur: FluxTurn | null = null
  // Push to talk: the key is held while he speaks; the turn is sent on release.
  private holding = false
  private followWait = false // the hands-free wait right after a reply: a line here may be said to someone else in the room
  private overLvl: number[] = [] // RMS while she speaks: logged every 4 s, to see if his voice survives the phone's echo cancelling
  private lvl: number[] = [] // RMS of each mic chunk while he holds the floor (not over her voice): logged per turn, to tune a mic boost
  private releasing: (() => void) | null = null // cancels the release timer
  private auto = false // hands-free hold (desk robot): Flux's EndOfTurn is the release
  private noSpeech: (() => void) | null = null // cancels the hands-free no-speech timer
  private overSpeech = false // an auto hold taken while she speaks: Flux hears her echo too, so only real words count, and they cut her off
  private running = new Set<Turn>() // actions still working (their turn may already be over: the opener played, she is listening)
  private more: (() => void) | null = null // he stopped mid-phrase: waiting for the rest
  private from = { follow: false, opened: null as number | null, dish: false } // how the running turn's line came in, for goesOn
  private stopped = false // his last word was a bare "stop": he is quiet and still listens; a second one closes the talk
  private cutStop = false // he cut in over her voice with "stop": she just goes quiet, no new turn (Robin 12-01)
  private herLead: Set<string> | null = null // he cut in over her voice: her words at the start of this Flux turn are dropped
  private wakeLead = false // the wake word cut her off: in the Flux turn around it, his words start after his "Jarvis"
  private doneAt = -1e9 // when his last reply finished playing: the echo test runs a short while after it
  private echoTail = false // she just finished: the Flux turn that began over her voice still ends with her words, so the echo test runs until it ends
  private repairNext = false // the next turn is a MEANT repair: it may not repair again
  private openScore: number | null = null // the wake score that opened this session, until its first line
  private wakeSeen = false // the phone's opening report has come: a later one is not a new wake
  private nameGate: { heard: FluxMsg[]; nameless: boolean } | null = null // a wake whose name is not proven yet: what Flux heard waits here, so the phone shows and says nothing
  private handsFree = false // this session used a hands-free hold at least once (the desk robot)
  private pressTimer: Timer | null = null // timing of the turn this release may start
  private pttText = '' // EndOfTurn text gathered during this press
  private endedLast = false // the last Flux event of this press was EndOfTurn: nothing more is being said
  private lastUpdate = '' // latest Update transcript (consumed stripped) not yet ended
  private lastRaw = '' // that Update's transcript as Flux sent it
  private consumed = '' // text already sent from the current Flux turn
  private ducked = false
  private duckCancel: (() => void) | null = null
  private over = false
  private cancels: (() => void)[] = []
  private silenceCancel: (() => void) | null = null
  private fixable = false
  private heardWait: { turn: number; res(s: number): void } | null = null
  private pending: Promise<void> | null = null
  private actChain: Promise<unknown> = Promise.resolve()
  private actN = 0
  private workAt = -1e9 // when the work now running for him last had words from him
  private confirming: Confirming | null = null
  private eng: EngTalk | null = null // an Engineer talk is running
  private early = false // the Flux turn now open began inside the normal wait: it is answered even when that wait runs out before its first words
  private owed = false // the mic is still open only because a slow action owes him a result: the room is not answered (see onFlux)
  private leftIt = false // he ended the talk himself: stop, mute, or the menu
  private timedOut = false // the last question to him got silence
  private askN = 0
  private waiting: Array<() => void> = []
  private lookWait: { turn: number; res(p: Photo): void } | null = null // the photo a look turn is waiting for
  private drill: { started: number; n: number; right: number; misses: number; card: DrillCard | null; mode: 'intro' | 'test' | 'repeat' | 'teach'; asked: number; taught: Set<number>; later: { card: DrillCard; at: number }[]; ear: RuEar | null; cancel: (() => void) | null } | null = null // the Russian drill, while it runs

  private name: string
  private bye: RegExp

  constructor(private d: TalkDeps) {
    this.name = d.name?.() ?? 'Brixo'
    // The setting allows only letters, spaces, ' and -. Speech may space "Mary-Jo" differently, and \\b doesn't know accented letters.
    this.bye = new RegExp(`\\bbye,? ${this.name.split(/[\s'-]+/).join("[\\s'-]*")}(?![\\p{L}\\p{M}\\p{N}])`, 'iu')
    d.model.warm?.()
    try { d.wake?.() } catch (e) { console.error('talk wake failed', e instanceof Error ? e.message : 'error') }
    try { this.history = (d.recent?.() ?? []).map((t) => this.hline(t.who === 'james' ? '{owner}' : this.name, t.text, t.at)) } catch (e) { console.error('talk history not loaded', e instanceof Error ? e.message : 'error') }
    this.cancels.push(d.clock.after(MAX_SESSION_MS, () => this.end('time')))
    this.touch()
  }

  private send(m: Record<string, unknown>) {
    if (this.over) return
    if (m.type === 'show') this.screen.take() // any card takes the face: what the menu put up is forgotten and a menu card still being built is dropped (landPick sends its own before it records it)
    this.d.client.json(m)
  }
  private setState(s: State) { if (this.state !== s) { this.state = s; this.send({ type: 'state', state: s }) } }
  private touch() {
    this.silenceCancel?.()
    // Her audio arrives far faster than it plays, so silence only counts once she has finished.
    this.silenceCancel = this.d.clock.after(SILENCE_MS, () => { if (this.state === 'listening' && !this.holding && !this.releasing && !this.actN && !this.waiting.length) this.end('silence'); else this.touch() })
  }

  onMic(pcm: Buffer) {
    if (this.over) return
    if (this.holding && !this.overSpeech && this.lvl.length < 2000) this.lvl.push(rmsOf(pcm))
    if (this.overSpeech) { this.overLvl.push(rmsOf(pcm)); if (this.overLvl.length >= 50) { this.d.log({ overLevel: levelOf(this.overLvl) }); this.overLvl = [] } }
    this.drill?.ear?.send(pcm)
    this.d.flux.send(pcm)
  }

  onClient(m: { type?: string; turn?: number; seconds?: number; [k: string]: unknown }) {
    if (m.type === 'devices') { if (typeof m.wakeScore === 'number' && !this.turn) this.openScore = m.wakeScore; if (typeof m.wakeScore === 'number' && !this.wakeSeen) { this.wakeSeen = true; if (m.wakeScore >= 0 && this.d.wakeNamed) this.checkName(m.wakeScore) } return this.d.log(m) } // Bluetooth debugging: which mic and output Chrome offers
    if (m.type === 'russian' || m.type === 'app' || m.type === 'mood' || m.type === 'engineer') this.nameGate = null // he tapped a tile: the session is his, and room talk heard before the tap is not part of it
    const cur = this.turn
    if (m.type === 'drained' && cur && cur.n === m.turn && cur.doneSent) return this.finish(cur)
    const t = this.turn
    if (m.type === 'end') { if (typeof m.why === 'string' && !this.over) this.d.log({ endWhy: m.why.slice(0, 12) }); if (m.why === 'menu' || m.why === 'button' || m.why === 'mute') this.leftIt = true; this.end('end') } // the phone says why (mute, card, error, audio)
    else if (m.type === 'answer') { if (this.confirming && this.confirming.id === m.id) { this.settle(m.yes === true); this.next() } } // a tap is tied to the exact question on screen
    else if (m.type === 'cutIn') { if (!this.over && this.state === 'speaking' && this.turn) this.interrupt(true) } // the same path a real interrupt takes
    else if (m.type === 'stop') this.clientStop(m) // the desk phone cut her voice itself while she was speaking: a wave, the wake word, or a clap
    else if (m.type === 'hold') { if (m.ring === true) { this.ringing = true; this.d.lastSaid?.said('(timer ringing)') } this.hold(m.auto === true, m.over === true) } // ring: the phone's alarm is going off
    else if (m.type === 'release') this.release()
    else if (m.type === 'russian') { if (!this.over && this.d.russian && this.d.russian.mic?.() !== false && !this.drill && !this.turn) if (this.d.russian.picked?.() === false) this.drillSay([PICK_LINE], null); else this.drillBegin('', 'menu') } // the desk's game menu: the Russian tile
    else if (m.type === 'engineer') this.engineerTalk(m.call === true) // the desk's Engineer tile, or he calls back
    else if (m.type === 'app') this.menuPick(m.app) // the desk's game menu: an app tile
    else if (m.type === 'mood') this.menuMood(m.mood) // the desk's game menu: a voice mood tile
    else if (m.type === 'heard') { const w = this.heardWait; if (w && w.turn === m.turn) w.res(Number(m.seconds) || 0) }
    else if (m.type === 'photo') {
      const w = this.lookWait
      if (!w || w.turn !== m.turn) return // late, or for another turn
      const b64 = m.jpegBase64
      const jpeg = typeof b64 === 'string' && b64.length <= PHOTO_MAX_BYTES * 1.4 ? Buffer.from(b64, 'base64') : null
      w.res(m.denied === true ? 'denied' : jpeg && jpeg.length >= 3 && jpeg.length <= PHOTO_MAX_BYTES && jpeg[0] === 0xff && jpeg[1] === 0xd8 ? jpeg : null)
    }
    else if (m.type === 'firstSound' && t && t.n === m.turn && t.t.firstSound === undefined) t.t.firstSound = this.d.clock.now() - t.t0
  }

  // The desk phone stopped her voice itself (it has already cut the sound there). The turn is cut and keeps what he heard (the phone measured it).
  // A wave: the same outcome as a heard "stop" over her voice; a hands-free session ends with reason 'stop'.
  // The wake word ("Jarvis" said over her voice) or one clap: the session keeps listening, as after a fresh wake word; after the wake word his words start after his "Jarvis".
  // Logged: what stopped it, ms from the wave, wake word or clap being noticed to the sound cut, and the score (wake 0-1, clap in dB).
  private clientStop(m: { turn?: number; [k: string]: unknown }) {
    const t = this.turn
    if (this.over || this.state !== 'speaking' || !t || t.n !== m.turn) return
    const num = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, v)) : null)
    const wake = m.by === 'wake', clap = m.by === 'clap'
    this.d.log(wake || clap ? { stop: wake ? 'wake' : 'clap', turn: t.n, ms: num(m.ms, 60_000), score: num(m.score, wake ? 1 : 99) } : { stop: m.by === 'wave' ? 'wave' : 'client', turn: t.n, ms: num(m.ms, 60_000) })
    const hers = this.said()
    const eng = this.eng, open = this.confirming?.turn === t ? this.confirming : null
    if (eng && (wake || clap) && open) { // his name over an Engineer question: only the voice stops, the question stays open for his answer
      open.turn = undefined; this.confirming = null
      this.interrupt(true)
      this.heardWait?.res(num(m.seconds, 3600) ?? 0)
      this.confirming = open; open.heard = true
      eng.q = open; eng.began = this.d.clock.now(); this.wakeLead = wake
      if (eng.raw && afterWake(eng.raw) === null) this.consumed = eng.raw // words from before the cut are not his answer
      this.holding = true; this.armConfirm(); this.armNoSpeech(); return this.touch()
    }
    if (eng && !wake && !clap) eng.why = 'stop'
    if (eng && (wake || clap) && t.endAfter) { eng.why = 'stop'; this.eng = null } // his name over the last line of a call: he heard it, and now he wants to talk
    this.interrupt(true)
    this.heardWait?.res(num(m.seconds, 3600) ?? 0)
    if (!this.auto) return
    if (!wake && !clap) return this.end('stop') // hands-free: no re-hold, wait for the wake word, as a heard bare "stop"
    this.overSpeech = false; this.echoTail = false; this.herLead = hers; this.wakeLead = wake; this.followWait = false
    this.stopped = true // the cut itself was his first "stop"
    this.holding = true; this.armNoSpeech(); this.touch() // 6 s for his words, then a quiet end
  }

  // Robin 24 Dec: he woke on room talk (score 0.99, as a real call) and answered it. The wake's own sound says whether his name was said:
  // 23 of 49 answered wakes had no name in it. No name there and none in the first line = the session ends unseen. Not known in time = as before.
  private checkName(score: number) {
    const gate: NonNullable<typeof this.nameGate> = this.nameGate = { heard: [], nameless: false }
    const t0 = this.d.clock.now()
    const settle = (named: boolean | null) => {
      if (this.over || this.nameGate !== gate || gate.nameless) return
      this.d.log({ wakeName: named === null ? 'unknown' : named ? 'said' : 'none', ms: this.d.clock.now() - t0 })
      if (named !== false) return this.openGate()
      gate.nameless = true
      for (const m of [...gate.heard]) if (this.nameGate === gate) this.namelessHeard(m)
    }
    this.cancels.push(this.d.clock.after(NAME_WAIT_MS, () => settle(null)))
    void this.d.wakeNamed!(score).then(settle, () => settle(null))
  }
  private openGate() {
    const g = this.nameGate, lvl = this.lvl
    this.nameGate = null
    for (const m of g?.heard ?? []) { this.onFlux(m); if (m.event === 'StartOfTurn') this.lvl = lvl } // a late StartOfTurn must not drop the mic level measured since
  }
  private namelessHeard(m: FluxMsg) {
    const text = (m.transcript ?? '').trim()
    if (callsHim(text)) { this.d.log({ wakeName: 'heard' }); return this.openGate() }
    if (m.event === 'EndOfTurn' && text) this.notForHim(text)
  }
  private notForHim(text: string) {
    this.d.log({ notForHim: text.slice(0, 120) })
    this.send({ type: 'nothing' }); this.end('no-name') // the phone closes a wake it never showed without a sound
  }

  private hold(auto = false, over = false) {
    if (this.over) return
    if (this.drill) return void this.touch() // the drill listens by itself: the phone's holds change nothing
    this.touch()
    if (this.eng) { this.auto = true; this.handsFree = true; this.holding = true; return this.armNoSpeech() } // the talk listens by itself: a hold never cuts its line or moves his words
    this.more?.(); this.more = null // the wait for the rest is over: this hold gathers it
    this.echoTail = this.overSpeech && auto && !over
    this.overSpeech = auto && over && this.state === 'speaking' && !!this.turn
    if (this.overSpeech) { // listen over her voice: she keeps talking until he says something real
      this.auto = true; this.handsFree = true; this.holding = true
      this.releasing?.(); this.releasing = null
      if (this.pttText) { this.held = `${this.held} ${this.pttText} ${this.lastUpdate}`.trim(); if (this.lastRaw) this.consumed = this.lastRaw } // a line of his own began in the wait: keep the half sentence for after it
      this.pttText = ''; this.lastUpdate = ''; this.lastRaw = ''; this.followWait = false
      return this.armNoSpeech()
    }
    this.followWait = auto && !!this.last && !this.turn && this.state === 'listening' // the desk's auto hold after 'drained'
    this.auto = auto
    if (auto && !this.handsFree) { this.handsFree = true; if (this.d.quiet) this.send({ type: 'quiet', on: this.quietNow() }) } // the desk phone: its face shows the quiet badge
    this.releasing?.(); this.releasing = null // pressed again: keep gathering, do not send yet
    this.holding = true
    this.armNoSpeech()
    this.endedLast = false
    if (this.cur) this.cur.speaking = false // he chose to talk: no echo test
    // Pressed while she is thinking: he has more to say. Stop that answer and keep his words for this press, as a StartOfTurn would
    // (a second press inside the same Flux turn brings no StartOfTurn). An action's turn is never cancelled: words() holds his words for it.
    // Pressed as she started speaking: the screen may not know yet, so the server cuts her in itself (interrupt is a no-op once turn is null).
    if (this.state === 'speaking' && this.turn) this.interrupt(true)
    const t = this.turn
    if (this.state === 'thinking' && t && t.lane !== 'act' && !t.replyOnly) {
      this.held = t.user
      this.kill(t)
      this.dropRobin(t)
      this.turn = null
      this.setState('listening')
    }
  }

  // Hands-free: no words sent as a turn within 6 s of the hold, or of the last words Flux heard, ends the session as 'nothing'.
  // Words Flux heard but never ended (an Update, then an empty EndOfTurn or silence) must not leave the session open.
  private armNoSpeech() {
    this.noSpeech?.()
    const held = this.missingHeld || this.usedHeld || this.peopleAsk?.stage === 'kcal' // a held question lives HELD_ASK_MS: the session must outlast it
    const asked = !!this.confirming?.text || (!!this.eng && !!this.confirming) || (!!this.last && this.answered !== this.last && /\?\s*$/.test(this.lily(this.last).trim())) // her reply asked him something: he needs time to answer (Robin 12-02: the mic shut while he thought)
    const ms = held ? HELD_ASK_MS + 5000 : ((this.last || this.ringing) && this.cookNow()) || this.peopleAsk ? COOK_HOLD_MS : asked ? ASKED_WAIT_MS : NO_SPEECH_MS // cooking: he may be stirring before he says "next"
    this.noSpeech = this.auto && this.holding ? this.d.clock.after(ms, () => {
      if (this.pick) { if (this.pickLive(this.pick)) return this.armNoSpeech(); return this.endPick(this.pick) } // a menu card is on its way: the session waits for it
      if (this.drill) return // the drill has its own 8 s answer wait
      if (this.state === 'speaking') return this.armNoSpeech() // she is still talking: the wait starts once she stops
      if (this.eng) {
        const { eng, confirming: c } = this
        if (c && eng.q === c && (eng.text || eng.upd)) return this.engAnswer(eng) // no end came: answer with what there is
        if (c ? !c.heard : this.waiting.length || (this.actN && this.d.clock.now() - this.workAt < OWED_MS)) return this.armNoSpeech()
        return this.end('quiet')
      }
      if ((this.held || this.pttText) && !this.turn) { this.holding = false; return this.finalize() } // he went on, but no end came: answer what there is
      const ignored = this.nameGate?.nameless && this.nameGate.heard.map((m) => (m.transcript ?? '').trim()).filter(Boolean).at(-1)
      if (ignored) return this.notForHim(ignored) // still talking, no name yet
      if (this.actN && !this.confirming && this.d.clock.now() - this.workAt < OWED_MS) { this.owed = true; return this.armNoSpeech() } // he is owed a result
      if (this.last) return this.end('quiet') // the follow-up wait after a reply: he had nothing more, a normal end and no 'nothing heard' face
      this.send({ type: 'nothing' }); this.end('nothing')
    }) : null
  }

  // Hands-free: his EndOfTurn cleared the hold. Words that start no turn must not leave the mic deaf until SILENCE_MS: listen again, and the 6 s quiet wait ends it.
  private reHold() { if (this.auto && !this.over && !this.holding && !this.turn && !this.held && !this.waiting.length && this.state === 'listening') { this.holding = true; this.armNoSpeech() } }

  // He is still talking after letting go: a short wait chosen at release gets the full one again.
  private rearm() { if (this.releasing) { this.releasing(); this.releasing = this.d.clock.after(RELEASE_WAIT_MS, () => this.finalize()) } }

  private release() {
    if (this.over || !this.holding) return
    this.holding = false
    this.armNoSpeech() // off: the hold is over
    this.pressTimer = this.d.timer?.() ?? null
    this.releasing = this.d.clock.after(this.endedLast ? RELEASE_ENDED_MS : RELEASE_WAIT_MS, () => this.finalize())
  }

  // Release is over: whatever he said during the press becomes one turn.
  private finalize() {
    this.releasing?.(); this.releasing = null
    if (this.over) return
    let text = (this.pttText + ' ' + this.lastUpdate).trim()
    if (this.fixable && !this.lastUpdate && !this.held) { const f = fixHeard(text); if (f !== text) { this.d.log({ heardFix: text.slice(0, 60) }); text = f } } // a known mishearing of a whole command, judged on the whole line
    this.fixable = false
    if (this.lastUpdate) this.consumed = this.lastRaw
    this.pttText = ''; this.lastUpdate = ''; this.lastRaw = ''
    if (!text) { this.pressTimer = null; this.cur = null; return this.next() }
    const old = this.cur
    this.cur = { speaking: false, real: true, answering: old ? old.answering : this.confirming?.heard ? this.confirming : null, asking: old ? old.asking : !!this.confirming }
    this.words('EndOfTurn', text)
    this.pressTimer = null // his words started no turn (a yes, a bye, held for an action): nothing to time
    this.next()
  }

  onFlux(m: FluxMsg) {
    if (this.over || m.type !== 'TurnInfo') return
    if (this.nameGate) {
      if (!this.turn && !this.ringing && !this.drill && !this.pick) { this.nameGate.heard.push(m); if (this.nameGate.nameless) this.namelessHeard(m); return }
      this.openGate() // a tap or an alarm has taken the session over: it is his
    }
    if (m.event === 'StartOfTurn') this.early = false // a turn begun in an Engineer talk or a drill never counts as begun in the normal wait
    if (this.drill) { if (!this.turn && m.event === 'EndOfTurn' && DRILL_STOP.test((m.transcript ?? '').trim())) { this.drillDrop(); this.end('stop') } return } // Flux is English only: in a drill only a bare "stop" counts
    const raw = (m.transcript ?? '').trim()
    const alarm = (this.ringing || this.cookRingingNow()) && ALARM_STOP.test(raw)
    if (this.eng && !alarm) return this.engHears(this.eng, m.event, raw) // a ringing alarm owns "stop"
    if (this.owed && !this.early && m.event !== 'StartOfTurn') { // past the normal wait only his name, a bare "stop" or an answer to a ringing alarm counts
      if (this.actN && !this.confirming && !this.turn && !callsHim(raw) && !(m.event === 'EndOfTurn' && (alarm || ACT_STOP.test(raw)))) {
        if (m.event === 'EndOfTurn') { if (raw) this.d.log({ overHeard: raw.slice(0, 120) }); this.consumed = raw }
        return
      }
      this.owed = false
    }
    if (m.event === 'StartOfTurn') {
      this.early = !this.owed
      this.lvl = []
      this.consumed = ''
      this.echoTail = false
      this.herLead = null
      this.cutStop = false
      this.endedLast = false
      this.rearm()
      if (this.holding || this.releasing) { this.startOfTurn(); if (this.cur) this.cur.speaking = false }
      return
    }
    if (!this.holding && !this.releasing && !this.goesOn(m.event, raw)) return // the mic was silence: anything now is noise or a late tail
    // A Flux turn can span two presses: its transcript still starts with what the first press already sent.
    let text = afterWords(raw, this.consumed)
    let lone = text === raw // nothing cut off the front: a mishearing fix may only judge his whole line
    if (!this.consumed) text = text.replace(/^\W*(?:ar)?vis\b\W*/i, '') // the desk's wake pre-roll can carry the tail of "Jarvis" in ("vis what's the weather", 2026-11-17)
    const woke = this.wakeLead ? afterWake(text) : null
    if (m.event === 'EndOfTurn') this.wakeLead = false // only the Flux turn around the wake word
    if (woke !== null) text = woke
    else if (this.herLead) { const t = dropHerLead(text, this.herLead); lone &&= t === text; text = t }
    if (this.overSpeech || this.echoTail) {
      if (!text || !isOverInterrupt(text, this.said())) { // her echo, or nothing yet
        if (m.event === 'EndOfTurn') { if (raw && this.overSpeech) this.d.log({ overHeard: raw.slice(0, 120) }); this.consumed = raw; this.echoTail = false } // heard over her, not a cut-in: shows whether a missed "stop" reached Flux at all
        return
      }
      this.overSpeech = false; this.echoTail = false
      this.cutStop = /\bstop\b/i.test(text)
      this.stopAct(text)
      this.herLead = this.said(); text = dropHerLead(text, this.herLead); lone = false
      if (this.state === 'speaking' && this.turn) this.interrupt(true) // he cut in: the same path a cutIn takes
    }
    if (m.event === 'Update') {
      this.lastUpdate = text; this.lastRaw = raw
      if (text && this.confirming?.text && this.confirming.heard) this.armConfirm() // he is answering: the limit counts from his last word
      if (text) { this.more?.(); this.more = null; this.endedLast = false; this.rearm(); this.touch(); this.armNoSpeech() }
      this.send({ type: 'you', text: (this.pttText + ' ' + text).trim(), final: false })
    } else if (m.event === 'EndOfTurn') {
      // Just after his reply, in the wait for a follow-up: 2+ words (numbers aside: "Five hundred" answers him) that are all his own are his echo, not Robin.
      // Not after a question: the answer may pick his own words ("Tofu, or leave it out?" "leave it out").
      // Not after a quiet-mode reply (shown, never spoken: no echo; its card says "Say 'Brixo, talk mode'", review 12-02).
      // A command is not proof it was him: his spoken "Talk mode on." heard back would confirm itself again (review r2).
      // Not when his words are joining a line of his (held): that would leave him in silence.
      // Not for a question that takes any words as its answer: it may name its options and end in a full stop ("Hinged, or you pick.").
      if (this.followWait && !this.pttText && !this.held && !this.confirming?.text && this.d.clock.now() - this.doneAt < ECHO_AFTER_MS && !this.last?.quiet && !this.last?.clauses.at(-1)?.text.trim().endsWith('?') && wordsOf(text).filter((x) => !NUMBER.test(x)).length >= 2 && !dropHerLead(text, this.said())) {
        this.d.log({ echoAfter: text.slice(0, 120) }); this.consumed = raw; this.lastUpdate = ''; this.lastRaw = ''
        return
      }
      const askedQ = this.followWait && !this.pttText && this.d.clock.now() - this.doneAt < ECHO_AFTER_MS && !this.last?.quiet ? this.last?.clauses.at(-1)?.text.trim() : undefined
      if (askedQ?.endsWith('?')) {
        const rest = dropQuestionEcho(text, askedQ)
        if (rest !== text) {
          this.d.log({ echoLead: text.slice(0, 120) })
          if (!rest) { this.consumed = raw; this.lastUpdate = ''; this.lastRaw = ''; return }
          text = rest
        }
      }
      this.fixable = !this.pttText && lone // one whole Flux turn so far
      if (text && this.lvl.length) this.d.log({ micLevel: levelOf(this.lvl), heard: text, ...(m.trigger ? { endedBy: m.trigger, sure: m.end_of_turn_confidence } : {}) }) // endedBy timeout: a 5 s pause, not a finished sentence
      if (text) this.answered = this.last // he has answered her question: the long wait is used up
      this.lvl = []
      this.pttText = (this.pttText + ' ' + text).trim()
      this.consumed = raw; this.lastUpdate = ''; this.lastRaw = ''
      this.endedLast = true
      if (this.cutStop) { // "stop" over her voice with only her echo after it ("…pricing -- Stop. -- plus search console", Robin 12-01): a plain stop
        this.cutStop = false
        const parts = this.pttText.split(/\bstop\b/i), before = wordsOf(parts.at(-2) ?? '')
        const tt = this.turn ?? this.last, herAll = new Set([...(tt?.clauses.map((c) => c.text) ?? []), tt?.buf ?? ''].flatMap(wordsOf)) // all her reply, said or still queued ("Search Console")
        if (!/^(?:no|not|don'?t|never|didn'?t)$/.test(before.at(-1) ?? '') && wordsOf(parts.at(-1) ?? '').every((w) => isHers(w, herAll))) { this.d.log({ stopOnly: this.pttText.slice(0, 120) }); this.pttText = 'stop' }
      }
      if (this.auto && this.holding && this.pttText) {
        if (!text && this.more) return // a sound in the wait
        this.more?.(); this.more = null
        const send = () => { this.more = null; if (this.over || !this.holding) return; if (this.drill) { this.pttText = ''; return } this.holding = false; this.armNoSpeech(); this.pressTimer = this.d.timer?.() ?? null; this.pressTimer?.mark('eot'); this.finalize() }
        if (text && UNFINISHED.test(this.pttText)) { this.d.log({ unfinished: this.pttText.slice(-60) }); this.more = this.d.clock.after(UNFINISHED_MS, send) }
        else send() // hands-free: his turn ended, send now with no release wait
      }
      else if (this.releasing) this.finalize()
    }
  }

  // The mic during an Engineer talk. Only words begun after he heard the whole open question answer it. A bare "stop" ends the talk and keeps the
  // job. Everything else is the room or his own echo: it is dropped, so it can never run a command, cut a line or be answered later.
  private engHears(eng: EngTalk, event: string | undefined, raw: string) {
    const now = this.d.clock.now(), end = event === 'EndOfTurn'
    if (event === 'StartOfTurn') {
      this.consumed = ''; this.lvl = []; eng.raw = ''; eng.upd = ''; eng.stopping = false; eng.began = now
      eng.q = this.state === 'listening' && this.confirming?.heard ? this.confirming : null
      return
    }
    eng.raw = end ? '' : raw
    let text = afterWords(raw, this.consumed)
    if (this.wakeLead) { text = afterWake(text) ?? text; if (end) this.wakeLead = false }
    if (end) this.consumed = raw
    if (end && this.bye.test(text)) return this.end('bye')
    const c = this.confirming, answering = !!c && eng.q === c && this.state === 'listening'
    const his = text.replace(BUBBLE_LEAD, '')
    eng.stopping = answering ? ACT_STOP.test(his) : HALT.test(his) || ACT_STOP.test(dropHerLead(text, this.said())) // only a "stop" alone, or after his own echo: "Kids, quiet!" is the room
    if (eng.stopping && end) return this.end('stop') // never on an Update: the line may go on ("stop by the shop")
    if (!answering) { if (end && text) this.d.log({ overHeard: text.slice(0, 120) }); return }
    if (text) { eng.wait?.(); eng.wait = null; this.touch(); this.armConfirm(); this.armNoSpeech() }
    if (!end) { eng.upd = text; if (text) this.send({ type: 'you', text: `${eng.text} ${text}`.trim(), final: false }); return }
    eng.upd = ''
    const line = this.last?.quiet ? '' : this.last?.clauses.at(-1)?.text.trim() ?? ''
    if (!eng.text && line) {
      if (eng.began - this.doneAt < TAIL_MS && isTailOf(text, line)) return this.d.log({ echoAfter: text.slice(0, 120) })
      if (line.endsWith('?') && now - this.doneAt < ECHO_AFTER_MS) text = dropQuestionEcho(text, line)
    }
    if (!eng.text && BARE_STOP.test(text)) return // "wait", "hang on": he is thinking
    if (!text && (!eng.text || eng.wait)) return // a sound
    eng.text = `${eng.text} ${text}`.trim()
    if (text && UNFINISHED.test(eng.text)) { this.d.log({ unfinished: eng.text.slice(-60) }); eng.wait = this.d.clock.after(UNFINISHED_MS, () => { eng.wait = null; if (this.eng === eng) this.engAnswer(eng) }) }
    else this.engAnswer(eng)
  }
  private engAnswer(eng: EngTalk) {
    const text = `${eng.text} ${eng.upd}`.trim(), c = this.confirming
    eng.wait?.(); eng.wait = null; eng.text = ''; eng.upd = ''
    if (this.over || !text || !c || eng.q !== c) return
    eng.q = null
    this.answered = this.last
    this.send({ type: 'you', text, final: true })
    if (c.text) this.settleText(text); else this.settle(saysYes(c, text) || YES_ALLOW.test(text))
    this.holding = true; this.armNoSpeech(); this.next()
  }

  // Hands-free, while he thinks (Robin 27 Dec: "he stops listening halfway through my sentence or if I'm thinking"): a pause sent half a sentence.
  // Real words stop that answer and join what he said, as a press does. An action is never cancelled: his words are only logged.
  private goesOn(event: string | undefined, raw: string): boolean {
    const t = this.turn, text = afterWords(raw, this.consumed)
    if (!this.auto || this.state !== 'thinking' || !t || !wordsOf(text).some((x) => !FILLER.test(x))) return false
    const joined = t.lane !== 'act' && !t.replyOnly && !t.doneSent && !(t.quiet && t.shown) // quiet mode: an answer on the screen stays
    if (joined || event === 'EndOfTurn') this.d.log({ thinkHeard: text.slice(0, 120), joined })
    // The joined line is judged as the first half was: a follow-up may be for someone else, a weak wake may be the room.
    if (joined) { const f = this.from; this.hold(true); this.followWait = f.follow; this.openScore = f.opened; this.dishWait = f.dish }
    return joined
  }

  private startOfTurn() {
    this.touch()
    // Only words he starts after hearing the whole question can answer it.
    this.cur = { speaking: this.state === 'speaking', real: false, answering: this.confirming?.heard ? this.confirming : null, asking: !!this.confirming }
    if (this.state === 'thinking' && this.turn) {
      // He only paused: stop the answer, keep his words for the next EndOfTurn.
      const t = this.turn
      if (t.lane === 'act' || t.replyOnly) return // an action's turn is never cancelled, it can't be rerun: his words wait for it to end
      this.held = t.user
      this.kill(t)
      this.dropRobin(t)
      this.turn = null
      this.setState('listening')
    } else if (this.cur.speaking && !this.holding && !this.releasing) {
      this.ducked = true
      this.send({ type: 'duck' })
      this.duckCancel?.()
      this.duckCancel = this.d.clock.after(DUCK_MS, () => { this.duckCancel = null; this.restore() })
    }
  }

  // Not simply the last line: an action's result can land after it.
  // One conversation line with the London time it was said, so she can place it in the day.
  private hline(who: string, text: string, at?: string): string {
    const hm = londonHm(at ?? new Date().toISOString())
    return `[${hm}] ${who}: ${text}`
  }

  private dropRobin(t: Turn) {
    if (!t.jamesPushed) return
    const i = this.history.findLastIndex((l) => l.replace(TIME_PREFIX, '') === `{owner}: ${t.user}`)
    if (i >= 0) this.history.splice(i, 1)
  }

  private restore() { if (this.ducked) { this.ducked = false; this.send({ type: 'restore' }) } }

  private said(): Set<string> { return new Set((this.turn ?? this.last)?.clauses.flatMap((c) => (c.skipped ? [] : wordsOf(c.text))) ?? []) }

  private words(ev: 'Update' | 'EndOfTurn', text: string) {
    if (ev === 'Update' && !text && !this.cur) return // Flux sends these through silence: nobody is talking
    if (ev === 'EndOfTurn' && this.bye.test(text)) return this.end('bye')
    if (text) this.touch()
    const cur = this.cur ?? (this.cur = { speaking: this.state === 'speaking', real: false, answering: null, asking: false })
    if (cur.speaking && !cur.real) {
      // He started while she was talking: only words that are not hers count. Once she has finished, a short
      // answer like "fine" is his; a longer run of only her words is still her echo.
      const finished = this.state !== 'speaking'
      const his = text && (isRealInterrupt(text, this.said()) || (finished && ev === 'EndOfTurn' && wordsOf(text).length < 2))
      if (!his) { if (ev === 'EndOfTurn') { this.cur = null; this.reHold() } return }
      cur.real = true
      this.duckCancel?.(); this.duckCancel = null
      if (!finished) { this.stopAct(text); this.interrupt(true) }
    }
    if (ev === 'Update') { if (text) this.send({ type: 'you', text, final: false }); return }
    this.cur = null
    // A noise stopped her answer and held his words: answer them rather than sit in silence.
    if (!text) return this.reHold()
    if (this.state === 'listening' && !this.held && BARE_NAME.test(text)) { this.d.log({ bareName: text.slice(0, 40) }); return this.reHold() }
    this.send({ type: 'you', text, final: true })
    if (this.state === 'listening') {
      if (this.confirming?.text && cur.answering === this.confirming && !BARE_STOP.test(text)) return this.settleText(text) // his words are the answer: never a yes, never a turn of their own
      if (this.confirming && !this.confirming.text && cur.answering === this.confirming && YES_ALLOW.test(text)) return this.settle('allow')
      if (this.confirming && !this.confirming.text && cur.answering === this.confirming && saysYes(this.confirming, text)) return this.settle(true) // the very question he heard, not a later one
      if (this.d.bubble && !this.held && !this.confirming && !cur.asking) { // an open spoken question, heard or not, owns the word
        const said = text.replace(BUBBLE_LEAD, '').trim(), ans = isAffirmation(said) ? 'yes' : BUBBLE_NO.test(said) ? 'no' : null
        const got = ans ? this.d.bubble(ans) : null, line = typeof got === 'string' ? got : got?.line
        if (line) return this.sayFixed(text, line, typeof got === 'object' && got ? got.card : undefined)
      }
      this.settle(false)
      if (cur.asking && PLAIN_NO.test(text)) return this.reHold()
      // Robin 16 Nov: a bare "stop" as he cuts in, or just after the reply ended, means silence: no answer turn.
      if (BARE_STOP.test(text) && !this.held && this.stopAct(text)) return this.reHold() // the stop that silenced an action: no turn of its own
      if (BARE_STOP.test(text) && !this.held && !this.ringing && !this.cookRingingNow() && (this.stopped || this.d.clock.now() - this.lastEndedAt < LATE_STOP_MS)) {
        if (!this.auto) return
        if (this.stopped) return this.end('stop')
        this.stopped = true // Robin 27 Dec: he says "stop" to put him right, so the mic stays open 6 s for the rest
        this.followWait = true // or he said it to talk to someone else
        return this.reHold()
      }
      if (this.auto && this.held && HALT.test(text)) { // he stopped the thinking
        this.held = ''
        if (!this.ringing && !this.cookRingingNow()) { this.stopAct(text); this.stopped = true; this.followWait = true; return this.reHold() } // a ringing alarm owns the word
      }
      this.startTurn(this.held ? `${this.held} ${text}` : text)
    } else if (this.turn && (this.turn.lane === 'act' || this.turn.replyOnly)) { if (BARE_STOP.test(text) && this.stopAct(text)) return; this.held = this.held ? `${this.held} ${text}` : text }
  }

  // "Stop" while an action runs (Robin 12-06: a 15 s search spoke on after "stop"): the action still finishes, its line is shown, never spoken.
  private stopAct(text: string): boolean {
    if (ACT_STOP.test(text) && !this.ringing && !this.cookRingingNow()) this.d.laptopHalt?.() // R10-4: a spoken stop turns saved rules off for a running laptop job, a scheduled one too (no turn of its own)
    if (!this.running.size || !ACT_STOP.test(text) || this.ringing || this.cookRingingNow()) return false // a ringing alarm owns "stop" (review P2-2); "don't stop" / "stop the timer" are not this (P3)
    for (const t of this.running) { t.quiet = true; this.send({ type: 'flush', turn: t.n }); this.d.log({ actStopped: t.n }) }
    return true
  }

  private mkTurn(user: string): Turn {
    const repaired = this.repairNext; this.repairNext = false; this.stopped = false
    return { repaired, n: ++this.count, user, t0: this.d.clock.now(), clauses: [], cur: 0, buf: '', nextVoice: 0, voicesOpen: 0, ctrl: new AbortController(), modelDone: false, dead: false, sentAny: false, doneSent: false, jamesPushed: false, contextChars: 0, t: {}, laneBuf: '', acting: false, replyOnly: false, timer: NO_TIMER, quiet: this.quietNow(), shown: '', progressCancels: [], progressReady: false }
  }
  private quietNow(): boolean { try { return this.handsFree && this.d.quiet?.get() === true } catch (e) { console.error('talk quiet not read', e instanceof Error ? e.message : 'error'); return false } }

  private scheduleProgress(t: Turn, resumed = false) {
    if (!this.d.timedProgress || t.quiet) return
    for (const [i, ms] of [4000, 8000, 15000].entries()) {
      t.progressCancels.push(this.d.clock.after(resumed ? ms : Math.max(0, ms - (this.d.clock.now() - t.t0)), () => {
        if (this.over || t.dead || t.progressReady || this.confirming?.turn === t || (resumed ? !t.acting || !!this.turn : this.turn !== t || t.modelDone)) return
        const mood = t.voiceMood ?? this.moodNow()
        const key = `${mood}:${i}`
        const line = pickProgressLine(mood, i, this.lastProgress.get(key) ?? null, this.d.rand ?? Math.random)
        this.lastProgress.set(key, line)
        if (resumed) return this.speakProgress(t, line)
        this.mood(t, 'thinking', false)
        this.addClause(t, clean(line), undefined, 'filler', true, true)
      }))
    }
  }

  private speakProgress(parent: Turn, line: string) {
    const t = this.mkTurn('')
    t.replyOnly = true; t.lane = 'say'; t.modelDone = true; t.progressOnly = true; t.progressParent = parent; t.voiceMood = parent.voiceMood
    this.turn = t
    this.setState('thinking')
    this.mood(t, 'thinking', false)
    this.addClause(t, clean(line), undefined, 'filler', true, true)
    this.drain(t)
  }

  private progressIsReady(t: Turn) {
    t.progressReady = true
    for (const cancel of t.progressCancels.splice(0)) cancel()
    const child = this.turn?.progressOnly && this.turn.progressParent === t ? this.turn : null
    if (child && !child.sentAny) {
      this.kill(child)
      if (this.turn === child) { this.turn = null; this.setState('listening'); this.next() }
    } else if (child) { this.progressIsReady(child); child.modelDone = true }
    for (const c of t.clauses) {
      if (!c.progress || c.started) continue // let a clause already playing finish
      c.ctrl?.abort()
      c.skipped = true; c.done = true; c.chunks = []
      this.give(c)
    }
    this.drain(t)
    if (child?.sentAny) this.drain(child)
  }

  private startTurn(user: string, fed = false) {
    this.from = { follow: this.followWait, opened: this.openScore, dish: this.dishWait }
    this.settle(false) // anything else he asks for ends an open question
    this.held = ''
    const followUp = this.auto && this.followWait && !!this.last && !new RegExp(String.raw`^\W*(hey\W+)?${NAME}\b`, 'i').test(user) // "(Hey) Jarvis …" is always to him
    this.followWait = false
    const opened = this.openScore; this.openScore = null
    // A long line after a weak wake with no name in it may be the room talking. A follow-up is never dropped here (1 Dec: his requests were).
    const bg = this.handsFree && !fed && !this.repairNext && !followUp && !this.ringing && opened !== null && opened >= 0 && opened < WEAK_WAKE
      && user.trim().split(/\s+/).length >= BG_WORDS && !new RegExp(String.raw`^\W*(hey\W+)?${NAME}\b`, 'i').test(user)
    const wantsPart = partRequest(user)
    let shortcut: (() => void) | null = wantsPart && !bg ? () => {
      this.dishWait = false
      this.dropPeopleAsk()
      const cooking = this.cookNow()
      if (cooking && this.heldStillOpen()) this.dropCookQuestion(cooking)
      this.directActTurn(user)
    } : null
    if (shortcut && !(followUp && this.d.prepare)) return shortcut()
    if (!wantsPart && this.handsFree && this.d.cook) { // cooking mode: by code, no model (docs/superpowers/plans/2026-11-24-cooking-v2-plan.md)
      let cooking = this.cookNow()
      const open = this.ringing || followUp // open: no wake word was said for this line
      const saved = this.cookSaved()
      this.heldStillOpen()
      this.adoptHeld(saved, user)
      const had = !!(this.missingHeld || this.usedHeld)
      if (cooking && had && this.heldAnswer(user, cooking, open)) return // v3: an answer to a held question
      if (cooking && had) cooking = this.cookNow() // a dropped question rewrote the saved cook: never run the rest of the line on the old copy
      if (saved?.stage === 'logged' && new RegExp(String.raw`^\W*(?:(?:hey\W+)?${NAME}\W+)?close(?: it| the recipe)?\W*$`, 'i').test(user)) return this.cookTurn(user, saved, { kind: 'stop' }) // the logged screen: "close"
      if (this.peopleAsk && !cooking && this.peopleAsk.stage === 'kcal') {
        const a = this.peopleAsk, k = kcalAnswer(user)
        if (new RegExp(String.raw`^\W*(hey\W+)?${NAME}\b`, 'i').test(user)) this.dropPeopleAsk() // a wake-word line is for him, never the number
        else if (k !== null) { this.peopleAsk = null; this.clearHeld(); return this.recipeTurn(user, a.dish, a.people!, a.guess, k === 'skip' ? NO_TARGET_LINE : RECIPE_OPENER, k === 'skip' ? null : k) }
        else if (a.tries === 0) { a.tries = 1; return this.sayFixed(user, CALORIES_AGAIN) }
        else { this.peopleAsk = null; this.clearHeld(); return this.recipeTurn(user, a.dish, a.people!, a.guess, NO_TARGET_LINE, null) }
      } else if (this.peopleAsk && !cooking) {
        const a = this.peopleAsk, n = peopleAnswer(user)
        if (n !== null) return this.kcalAsk(user, a.dish, n, n === 2 ? a.guess : this.d.cook.write(a.dish, n).catch(() => null))
        if (new RegExp(String.raw`^\W*(hey\W+)?${NAME}\b`, 'i').test(user)) this.dropPeopleAsk()
        else if (a.tries === 0) { a.tries = 1; return this.sayFixed(user, PEOPLE_AGAIN) }
        else return this.kcalAsk(user, a.dish, 2, a.guess, PEOPLE_DEFAULT_OPENER) // two misses: for two, and the calories are still asked
      }
      let cmd = cooking ? cookCmd(user, cooking) : null
      if (cooking && !cmd && !open && /^\W*(?!(?:the|a|up|coming|what'?s|who'?s|is|and|so|then)\b)[a-z']+[\s,.]+next\W*$/i.test(user)) cmd = { kind: 'next' } // after the wake word only (never open listening: a TV "The next."): a misheard "Jarvis, next" ("Swaz next.", Robin 11-25)
      if (cooking && !cmd && cookRinging(cooking, Date.now()).length && ALARM_STOP.test(user)) cmd = { kind: 'timerStop', name: null } // "okay" / "thanks" to a ringing cook timer
      if (cooking && cmd) return this.cookTurn(user, cooking, cmd)
      // Robin 11-24: while a recipe is up, "what's this" reads the pack against the recipe, never the food log. Open listening: the whole line only. After the wake word: any look ask, bar "what's this in Russian".
      if (cooking && this.d.cook.look && !LAPTOP_WORDS.test(user) && (open ? cookLookAsk(user) : LOOK.test(user) && !(this.d.russian && russianAsk(user) === 'object'))) return this.cookLookTurn(user)
      // Robin 11-22: open listening while cooking acts on cooking words only; a line that is no fixed phrase goes to the food check (the TV is ignored)
      const plainStop = (this.ringing && ALARM_STOP.test(user)) || TIMER_STOP.test(user)
      if (cooking && !plainStop && !fed && !matchCard(normalise(user))) { // a whole-line card ask ("show me my tasks") skips the food check: the card path below answers it
        if (this.d.cook.food && this.d.cook.ask) return this.foodGate(user, cooking, open)
        if (open) { this.d.log({ cookIgnored: user.slice(0, 40) }); return this.end('cook-ignore') }
      }
      if (!this.ringing && !cooking && cookModeAsk(user)) {
        this.dishWait = true
        this.sayFixed(user, 'What are you cooking?')
        return
      }
      const waited = this.dishWait && !new RegExp(String.raw`^\W*(hey\W+)?${NAME}\b`, 'i').test(user) && !matchCard(normalise(user)) // his answer to "What are you cooking?". A cut-in wake line arrives with the name stripped: dishAnswer's NOT_DISH turns away its question or command (review r1)
      this.dishWait = false
      const dish = this.ringing || cooking ? null : recipeAsk(user) ?? (waited ? dishAnswer(user) : null) // a recipe ask during a cook is a change ask (the food gate), not a new recipe
      if (dish) {
        const n = askedPeople(user)
        if (n !== null) return this.kcalAsk(user, dish, n, this.d.cook.write(dish, n).catch(() => null))
        this.peopleAsk = { dish, tries: 0, stage: 'people', guess: this.d.cook.write(dish, 2).catch(() => null) } // the recipe for two is written while he answers
        this.sayFixed(user, PEOPLE_ASK)
        this.waitingCard(dish, null)
        return
      }
    }
    const vm = this.d.voiceMood ? moodAsk(user) : null // "be grumpy" / "back to normal": by code, no model, desk or not
    if (vm) return this.voiceMoodTurn(user, vm)
    if (!wantsPart && this.handsFree) { // a desk timer is set and stopped by code: no model, so it cannot get the length wrong
      const mode = this.d.quiet ? quietAsk(user) : null // "quiet mode" / "talk mode": by code, no model
      if (mode) return this.modeTurn(user, mode === 'on')
      const game = gameAsk(user) // "rock paper scissors", "focus game", "edge spot", "join the dots", "countdown", "games": by code, no model
      if (game) return this.gameTurn(user, game)
      if (retiredAsk(user)) return this.sayFixed(user, GAME_GONE_LINE) // noughts and crosses / Copy Me came off the menu 2026-11-24: one fixed line, no model, no desk event
      let ru = this.d.russian ? russianAsk(user) : null // "Russian": the drill, by code; "what's this in Russian": the object game
      if (ru && this.d.russian!.picked?.() === false) ru = 'pick'
      if (ru === 'pick') return this.sayFixed(user, PICK_LINE)
      if (ru === 'drill' && this.d.russian!.mic?.() === false) ru = null // nothing can hear this language: as with no listening key
      if (ru === 'drill') return this.drillBegin(user)
      const justSet = /^Timer set\b/.test(this.lilySaid.at(-1) ?? '') // "No, cancel that" right after a timer was set takes it back
      const stop = TIMER_STOP.test(user) || (this.ringing && ALARM_STOP.test(user)) || (justSet && TIMER_UNDO.test(user)) // a stop phrase always stops, even with a length in it ("cancel the ten-minute timer")
      const asked = /\btimer\b[^?]*\?\s*$/i.test(this.lilySaid.at(-1) ?? '') // she just asked "did you want a timer?": a bare "two minutes" answers it
      const seconds = stop ? null : parseTimer(user, asked)
      if (stop || seconds !== null) shortcut = () => { const rang = stop && this.ringing && !this.cookNow(); if (stop) this.ringing = false; this.timerTurn(user, seconds ?? 0, rang) } // cooking: the session stays open after the alarm, for "next"
      else if (ru === 'object' && this.d.russian?.object) shortcut = () => this.objectTurn(user)
      else if (this.d.look && LOOK.test(user) && !LAPTOP_WORDS.test(user)) shortcut = () => this.lookTurn(user)
      if (shortcut && !(followUp && this.d.prepare)) return shortcut() // a follow-up asks Jev first: "what's this?" to a partner must not take a photo
    }
    // "Done" after the switched-off line: straight to the action (ingest.ts re-runs his request). No talk model, and no "cheers" ding.
    if (!shortcut && laptopDone(user) && this.d.lastSaid?.actionsOff() && this.d.laptopRecent?.()?.actionsOff) return this.directActTurn(user, true)
    const t = this.mkTurn(user)
    if (this.pressTimer) { t.timer = this.pressTimer; this.pressTimer = null; t.timer.mark('release_wait') }
    this.turn = t
    this.setState('thinking')
    const go = () => {
      if (t.dead || this.over) return
      this.scheduleProgress(t)
      this.history.push(this.hline('{owner}', user)); t.jamesPushed = true; this.jamesSaid.push(user)
      const input = this.history.slice(-HISTORY_LINES).join('\n')
      const on = this.d.screen?.get()
      const onLine = on && this.d.clock.now() - on.at < MENU_CARD_MS ? `\nOn screen now ({owner} is looking at it): ${on.text}` : ''
      const lap = this.d.laptopRecent?.()
      const lapLine = lap ? `\n${laptopLine(lap.words)}` : ''
      const mood = this.moodNow()
      t.voiceMood = mood
      let moodPart = ''
      if (mood !== 'normal') {
        let text = moodLine(mood)
        try { text = this.d.moodText?.(mood) ?? text } catch (e) { console.error('talk mood prompt failed', e instanceof Error ? e.message : 'error') }
        moodPart = `\nmood: ${text.replace(/\s*\n\s*/g, ' ')}` // one line, so the floor and the lists stay under the mood label
      }
      const prompt = `${this.d.context(user)}${moodPart}${onLine}${lapLine}\n\nConversation so far:\n${input}`
      t.contextChars = prompt.length
      t.timer.mark('context')
      t.t.spawn = this.d.clock.now() - t.t0
      t.model = this.d.model.start(prompt, {
        text: (s) => this.guarded(t, () => this.modelText(t, s)),
        end: (ok) => this.guarded(t, () => this.modelEnd(t, ok)),
      })
      if (t.lane === 'act') t.model.kill() // the lane was decided before start() returned
    }
    const begin = () => { if (this.pending) void this.pending.then(() => this.guarded(t, go)); else this.guarded(t, go) }
    if (!this.d.prepare) return begin()
    // A prepare that throws is a slow-path turn with the default opener, never a lost turn.
    let capOut = false
    const mayRun = () => { if (t.dead || this.over) return false; if (!t.quiet && !this.capFits()) { capOut = true; return false } return true }
    void this.d.prepare(user, t.timer, mayRun, followUp, !!shortcut, this.handsFree).catch((e: unknown) => { console.error('talk prepare failed', e instanceof Error ? e.message : 'error'); return null }).then((prep) => this.guarded(t, () => {
      if (t.dead || this.over) return
      if (capOut) return this.capSpent()
      if (prep?.aside) { // said to someone else in the room: no reply, no history, and the follow-up wait starts again
        this.d.log({ aside: t.n }); this.kill(t); this.turn = null; this.setState('listening')
        this.answered = null; this.followWait = true; this.holding = true; return this.armNoSpeech() // not his answer: her question's long wait stands
      }
      if (shortcut) { this.kill(t); this.turn = null; if (t.timer !== NO_TIMER) this.pressTimer = t.timer; return shortcut() } // not an aside: the timer or look runs as before
      if (bg && !prep?.instant && !matchCard(normalise(user))) { // background speech: dropped like an aside
        this.d.log({ bgDropped: 'weak-wake', turn: t.n, ...(opened !== null ? { score: opened } : {}) }); this.kill(t); this.turn = null; this.setState('listening')
        this.answered = null; this.followWait = true; this.holding = true; return this.armNoSpeech() // not his answer: her question's long wait stands
      }
      const feel = prep?.feel
      if (feel && feel.p >= FEEL_MIN_P && Object.hasOwn(FEEL_FACE, feel.pick)) this.mood(t, FEEL_FACE[feel.pick], false) // not "sent": the reply's own mood still follows
      if (prep?.instant) return this.instantTurn(t, prep.instant)
      const askedHim = /\?\s*$/.test(this.lilySaid.at(-1) ?? '') // his "ok" may answer it: the model replies
      if (this.handsFree && !this.confirming && !askedHim && !t.quiet && (prep?.close ?? 0) >= CLOSE_MIN_P) { // "cheers": a ding, no model, then the call ends
        t.replyOnly = true; t.lane = 'say'; t.endAfter = !this.actN && !this.waiting.length // a job still running: its result is owed, so the call stays open (review fix2)
        this.history.push(this.hline('{owner}', user)); this.jamesSaid.push(user)
        this.d.log({ close: t.n, p: prep!.close })
        return this.chime(t) // not recorded: a lone "thanks" would sit unanswered in the Hub chat
      }
      if (prep?.opener) t.opener = prep.opener
      begin()
    }))
  }

  // The device already ran (or is running) in prepare. No model: say "One sec." if it is slow, then its line, like a timer turn.
  private instantTurn(t: Turn, i: NonNullable<Prep['instant']>) {
    this.scheduleProgress(t)
    t.replyOnly = true; t.lane = 'say'; t.weather = i.kind === 'weather'; t.quick = i.kind === 'card'
    this.history.push(this.hline('{owner}', t.user)); this.jamesSaid.push(t.user)
    if (t.weather) this.showCard(t, { words: t.user, keys: [] }) // the desk weather card, as the slow path shows it
    // A quick card: sent here, before any clause, so the card is on the face before the line. Quiet mode shows it too (t.card stops the reply card).
    // A calendar card starts as loading dots; its final card follows when the fetch lands (i.later never rejects and settles within CARD_BUDGET_MS).
    if (i.kind === 'card' && i.card) {
      t.card = i.card.kind
      if (this.handsFree) {
        this.send({ type: 'show', turn: t.n, card: i.card, final: !i.later })
        if (i.later) void i.later.then((c) => this.send({ type: 'show', turn: t.n, card: c, final: true }))
      }
      t.timer.mark('card')
    }
    if (i.kind !== 'card') t.timer.mark('instant') // drain marks first_audio on whichever clause plays first ("One sec." or the line)
    // A hoover action on the desk: the loading card now, the hoover's own card once the action is done. Never awaited: the line does not wait for it.
    if (i.action && (i.action.type === 'hoover_clean' || i.action.type === 'hoover_start') && this.handsFree && this.d.hooverCard) {
      t.card = 'app'
      const show = (card: Card, final: boolean) => this.send({ type: 'show', turn: t.n, card, final })
      show(HOOVER_LOADING, false)
      let settled = false
      const end = (card: Card) => { if (settled) return; settled = true; cancel(); show(card, true) }
      const cancel = this.d.clock.after(CARD_BUDGET_MS, () => end(HOOVER_ERROR)) // past the budget the phone has stopped waiting: a later card is dropped
      void i.done.then((r) => (r.ok ? this.d.hooverCard!() : this.d.hooverCard!().then((c) => ((c.data as { why?: string } | undefined)?.why === 'trial' ? c : HOOVER_ERROR)))).then(end, () => end(HOOVER_ERROR)) // a failed action: the trial card when that is why, else the generic one
    }
    void Promise.race([i.done.then(() => 'done' as const), i.early]).then(async (w) => {
      if (w === 'slow') this.guarded(t, () => this.addClause(t, clean(ONE_SEC), undefined, 'filler'))
      const r = await i.done
      // It needs his spoken yes, and nothing ran: the same words take the slow path, which asks.
      if (r.needsYes) return this.guarded(t, () => { if (t.dead || this.over) return; t.replyOnly = false; this.startAct(t) })
      try { this.d.record?.('james', t.user); this.d.record?.('lily', r.line) } catch (e) { console.error('talk turn not recorded', e instanceof Error ? e.message : 'error') }
      this.guarded(t, () => {
        if (t.dead || this.over) return
        const device = !t.weather && !t.quick
        if ((device || i.added) && r.ok && this.handsFree && !t.quiet) return this.chime(t, clean(r.line).text, !!t.card) // the desk: it worked, so a ding says so
        if (device && !r.ok) this.mood(t, 'sorry')
        this.progressIsReady(t)
        this.addClause(t, clean(r.line), undefined, device ? 'owed' : 'normal'); if (this.over) return; t.modelDone = true; this.drain(t) // a device result is owed past the cap (it already ran); a weather answer or a quick card's line is not
      })
    })
  }

  // The desk's "done" ding in place of a line, and the end of the turn. It goes out as a clause with no words, so the phone and drain() treat it
  // like any reply: first audio, turnDone, drained. It is already voiced (done): no TTS, no voice cap, and pumpVoices steps over it.
  // unsaid: the line it stands in for. carded: the result is on the face already; if not, the line is shown as a short caption.
  private chime(t: Turn, unsaid?: string, carded = false, timer?: Timer) {
    this.progressIsReady(t)
    t.unsaid = unsaid
    if (unsaid) this.d.lastSaid?.said(unsaid) // the ding stands in for this line
    if (unsaid && !carded) { t.card = 'reply'; this.send({ type: 'show', turn: t.n, card: { ...replyCard(unsaid), holdMs: CAPTION_MS, keep: true }, final: true }) }
    this.mood(t, 'happy') // always sent: the face keeps the last mood until a new one comes
    t.t.firstClause ??= this.d.clock.now() - t.t0
    t.clauses.push({ text: '', voice: '', chunks: [CHIME], done: true, bytes: 0, started: false, carry: Buffer.alloc(0), gotByte: true, released: true, timer })
    t.modelDone = true
    this.drain(t)
  }

  // A menu pick and its card. One rule for every kind of pick: the card is dropped (not shown, not recorded as on screen) if before it lands
  // a newer pick came, any other card was sent (this session or a newer one), he closed the loading card, a new menu came up, or 10 s passed since the pick.
  private menuPick(app: unknown) {
    if (this.over || !this.d.menuCard) return
    if (!isMenuApp(app)) return this.d.log({ menu: 'unknown', app: String(app).slice(0, 20) })
    this.dishWait = false // a tile is a new ask
    if (this.pick) this.endPick(this.pick)
    const p: MenuPick = { app, at: this.d.clock.now(), gen: this.screen.take(), kept: !!this.turn, cancel: () => {} }
    p.cancel = this.d.clock.after(MENU_PICK_MS, () => this.endPick(p))
    this.pick = p
    this.touch()
    if (!p.kept) this.showMenu(p)
  }
  private pickLive(p: MenuPick): boolean { return this.pick === p && !this.over && this.screen.gen() === p.gen && !this.screen.closed() && this.d.clock.now() - p.at < MENU_PICK_MS }
  // Landed or dropped. The 6 s wait for his next words starts from here.
  private endPick(p: MenuPick, landed = false) {
    if (this.pick !== p) return
    p.cancel(); this.pick = null
    if (!landed && !this.handsFree && !this.turn) return this.end('card') // a card-only tile session (no hold) whose card was dropped: end it now, or the phone's wake word stays off until its 13 s wait (review P2)
    if (!this.over && !this.turn) this.armNoSpeech() // a reply-only turn (sayAlone) cancelled the 6 s wait on purpose (review r2)
  }
  // The one way a menu card reaches the face and the on-screen context.
  private landPick(p: MenuPick, send: () => void, text: string): boolean {
    const live = this.pickLive(p)
    if (live) {
      send()
      const said = text.replace(/\s+/g, ' ').trim().slice(0, 600)
      if (said) this.screen.set({ app: p.app, at: this.d.clock.now(), text: said })
    }
    this.endPick(p, live)
    return live
  }
  // A pick made while a turn ran: shown once no turn runs. Called last wherever a turn ends.
  private showKeptPick() {
    const p = this.pick
    if (!p?.kept || this.turn || this.over) return
    p.kept = false
    if (!this.pickLive(p)) return this.endPick(p)
    this.showMenu(p)
  }
  private showMenu(p: MenuPick) {
    const app = p.app
    this.d.log({ menu: 'app', app })
    const landCard = (card: Card, text: string) => this.landPick(p, () => this.send({ type: 'show', turn: this.count, card, final: true }), text)
    if (app === 'cook') {
      let saved: Cook | WaitingCook | null = null
      try { saved = (this.d.cook?.state ?? this.d.cook?.get)?.() ?? null } catch (e) { console.error('talk cooking not read', e instanceof Error ? e.message : 'error') }
      if (!saved) { // a plain card at once, nothing spoken: a tile does not listen (Robin 12-08). "Let's cook …" is the voice path's own recipe ask
        const card: Card = { kind: 'meal', state: 'ok', heading: COOK_ASK_LINE, lines: ["Say 'Hey Jarvis', then: Let's cook <dish>"], sticky: true, holdMs: MENU_CARD_MS }
        landCard(card, [card.heading, ...card.lines].join(' '))
        return
      }
      const c = saved
      this.landPick(p, () => this.showCook(this.count, c), c.stage === 'waiting' ? `recipe for ${c.dish} being written` : c.recipe.title)
      return
    }
    void this.d.menuCard!(app).then((c) => {
      landCard({ ...c, sticky: true, holdMs: MENU_CARD_MS }, [c.heading, ...c.lines, ...(c.rows ?? []).flat()].join(' '))
    }, (e) => { console.error('menu card failed', e instanceof Error ? e.message : 'error'); this.endPick(p) })
  }

  // seconds 0 = stop. The countdown itself lives on the phone: the timer card carries the seconds there.
  // rang: "stop" to a ringing alarm ends the session after the reply, no follow-up listening (Robin 11-22: the room's talk came in after it).
  private timerTurn(user: string, seconds: number, rang = false) {
    const line = seconds ? `Timer set for ${timerWords(seconds)}.` : 'Timer stopped.'
    const r = this.mkTurn(user); r.replyOnly = true; r.lane = 'say'; r.card = 'timer'; r.endAfter = rang
    if (this.pressTimer) { r.timer = this.pressTimer; this.pressTimer = null; r.timer.mark('release_wait') }
    this.history.push(this.hline('{owner}', user)); this.jamesSaid.push(user)
    try { this.d.record?.('james', user); this.d.record?.('lily', line) } catch (e) { console.error('talk turn not recorded', e instanceof Error ? e.message : 'error') }
    this.turn = r
    this.setState('thinking')
    this.send({ type: 'show', turn: r.n, card: { kind: 'timer', state: 'ok', heading: 'Timer', lines: [], seconds } satisfies Card, final: true })
    this.guarded(r, () => { this.addClause(r, clean(line)); r.modelDone = true; this.drain(r) })
  }
  private cookSaved(): Cook | null { try { return this.d.cook?.get() ?? null } catch (e) { console.error('talk cooking not read', e instanceof Error ? e.message : 'error'); return null } }
  private cookNow(): Cook | null { const c = this.cookSaved(); return c && c.stage !== 'logged' ? c : null } // the logged screen is not cooking: only "close" acts on it
  private cookRingingNow() { const c = this.cookNow(); return !!c && cookRinging(c, Date.now()).length > 0 }
  // The recipe card on the face: the whole saved state plus Hub's clock (null = cooking is over, the face drops it).
  private showCook(turn: number, c: Cook | WaitingCook | null) { this.send({ type: 'show', turn, card: { kind: 'recipe', state: c ? 'ok' : 'empty', heading: c?.recipe?.title ?? '', lines: [], data: c ? { ...(c.recipe ? forFace(c) : c), now: Date.now() } : null } satisfies Card, final: true }) }
  // Between his ask and the recipe: the face shows his words and "Getting your recipe…" (people null: the question is open).
  private waitingCard(dish: string, people: number | null, asking?: 'kcal') {
    const w: WaitingCook = { v: 2, id: 'waiting', stage: 'waiting', recipe: null, dish: dish.slice(0, 80), people, at: new Date().toISOString(), ...(asking ? { asking } : {}) }
    try { this.d.cook!.set(w) } catch (e) { console.error('talk cooking not saved', e instanceof Error ? e.message : 'error'); return }
    this.showCook(this.count, w)
  }
  private clearWaiting() { // the question or the recipe is lost: the waiting card goes (never over a real cook)
    try { if (!this.cookSaved()) { this.d.cook!.set(null); this.showCook(this.count, null) } } catch (e) { console.error('talk cooking not cleared', e instanceof Error ? e.message : 'error') }
  }
  private dropPeopleAsk() { // the question is lost (a new ask, or the session ended)
    if (!this.peopleAsk) return
    this.peopleAsk = null
    this.clearHeld()
    this.clearWaiting()
  }
  // ---- v3: three held questions, all by code and all expiring after HELD_ASK_MS ----
  private armHeld(fn: () => void) {
    this.clearHeld()
    const fire = () => {
      this.heldCancel = null
      if (this.over) return
      if (this.state !== 'listening' || this.turn) { this.heldCancel = this.d.clock.after(2000, fire); return } // she is talking: the 30 s are not over until she is quiet
      fn()
    }
    this.heldCancel = this.d.clock.after(HELD_ASK_MS, fire)
  }
  private clearHeld() { this.heldCancel?.(); this.heldCancel = null }
  // A face tap or another command may have rewritten the saved cook since the question was asked: a held question the saved row no longer carries is dropped, with no speech. true: one is still open.
  private heldStillOpen(): boolean {
    const c = this.cookSaved()
    if (this.missingHeld && !c?.missing) this.missingHeld = null
    if (this.usedHeld && !c?.usedAsk) this.usedHeld = null
    const a = this.peopleAsk
    if (a?.stage === 'kcal' && this.d.cook?.state) {
      let w: Cook | WaitingCook | null = null
      try { w = this.d.cook.state() } catch (e) { console.error('talk cooking not read', e instanceof Error ? e.message : 'error') }
      if (!(w?.stage === 'waiting' && w.dish === a.dish.slice(0, 80))) this.peopleAsk = null
    }
    const open = !!(this.missingHeld || this.usedHeld || this.peopleAsk?.stage === 'kcal')
    if (!open) this.clearHeld()
    return open
  }
  // A question a face tap opened (deskApi) is answerable by voice too, but only by a line that is surely an answer:
  // the face owns it (no expiry, no 30 s window), so small talk and commands run as normal turns and leave it on the face.
  private adoptHeld(c: Cook | null, user: string) {
    if (c?.stage !== 'cook') return
    if (!this.missingHeld && c.missing?.line && c.missing.tries === 0 && missingSureForm(user)) this.missingHeld = { ids: c.missing.ids }
    if (!this.usedHeld && c.usedAsk) {
      const names = c.usedAsk.ids.map((id) => c.recipe.ingredients.find((i) => i.id === id)?.item ?? id)
      if (usedAnswer(user, names) === null) return
      let rows: string[] = []
      try { rows = this.d.cook?.kitchen?.list() ?? [] } catch (e) { console.error('kitchen not read', e instanceof Error ? e.message : 'error') }
      this.usedHeld = { ids: c.usedAsk.ids, rows: usedRows(c, rows, c.usedAsk.ids), tries: 0 }
    }
  }
  private dropHeld() { // the session ended: an open question goes, the recipe stays as it is
    this.clearHeld()
    const c = this.missingHeld || this.usedHeld || this.cookSaved()?.missing ? this.cookSaved() : null
    this.missingHeld = null; this.usedHeld = null
    if (c && (c.missing || c.usedAsk)) { const { missing: _m, usedAsk: _u, ...rest } = c; try { this.d.cook!.set(rest) } catch (e) { console.error('talk cooking not saved', e instanceof Error ? e.message : 'error') } }
  }
  private putCook(c: Cook | null) {
    try { this.d.cook!.set(c) } catch (e) { console.error('talk cooking not saved', e instanceof Error ? e.message : 'error'); return }
    this.showCook(this.count, c)
  }
  // Jarvis speaks with nobody having just spoken (an expiry): a reply-only turn with no Robin line.
  private sayAlone(line: string, card?: CardKind) { // card: one is already up for this line, so quiet mode adds no reply card over it
    this.noSpeech?.(); this.noSpeech = null // a turn the timer started: the 6 s wait must not end the session under it
    const r = this.mkTurn(''); r.replyOnly = true; r.lane = 'say'; r.card = card
    try { this.d.record?.('lily', line) } catch (e) { console.error('talk turn not recorded', e instanceof Error ? e.message : 'error') }
    this.turn = r
    this.setState('thinking')
    this.guarded(r, () => { this.addClause(r, clean(line)); r.modelDone = true; this.drain(r) })
  }
  private kcalAsk(user: string, dish: string, people: number, guess: Promise<Recipe | null>, preface?: string) {
    this.peopleAsk = { dish, tries: 0, guess, stage: 'kcal', people } // the recipe is already being written while he answers
    this.armHeld(() => { this.heldStillOpen(); const a = this.peopleAsk; if (!a || a.stage !== 'kcal') return; this.peopleAsk = null; this.recipeTurn('', a.dish, a.people!, a.guess, NO_TARGET_LINE, null, true) }) // an expiry: nobody spoke, so no Robin line
    this.sayFixed(user, preface ? `${preface} ${CALORIES_ASK}` : CALORIES_ASK)
    this.waitingCard(dish, people, 'kcal')
  }
  // Leaving Get out with items unticked: the model writes one question (a swap, or leave it out); the face shows "Checking swaps…" until it lands.
  private missingBegin(user: string, c: Cook) {
    this.putCook(c)
    const ids = c.missing!.ids
    const t = this.mkTurn(user)
    if (this.pressTimer) { t.timer = this.pressTimer; this.pressTimer = null; t.timer.mark('release_wait') }
    this.turn = t
    this.setState('thinking')
    this.history.push(this.hline('{owner}', user)); t.jamesPushed = true; this.jamesSaid.push(user)
    this.guarded(t, () => this.startAct(t, async () => {
      let q: string | null = null
      try { q = this.d.cook!.missingAsk ? await this.d.cook!.missingAsk(c, ids) : null } catch (e) { console.error('cook missing ask failed', e instanceof Error ? e.message : 'error') }
      if (this.over || t.dead) return ''
      const cur = this.cookSaved()
      if (!cur || cur.id !== c.id || !cur.missing) return '' // he moved on, or ended cooking, while the model wrote
      if (!q) { this.putCook(carryOn(cur, new Date().toISOString())); t.card = 'recipe'; return MISSING_FAIL }
      const more = untickedAll(cur).length - ids.length
      const line = more > 0 ? `${q} …and ${more} more.` : q
      this.putCook({ ...cur, missing: { ids, line, tries: 0 } })
      this.missingHeld = { ids }
      this.armHeld(() => this.expireMissing())
      t.card = 'recipe'
      return line
    }, ONE_SEC))
  }
  private expireMissing() {
    this.heldStillOpen()
    const c = this.cookSaved(); this.missingHeld = null
    if (!c?.missing || c.missing.tries > 0) return // a face tap is adapting it: the tap owns the answer now
    this.putCook(carryOn(c, new Date().toISOString()))
    this.sayAlone(CARRY_ON)
  }
  private expireUsed() {
    this.heldStillOpen()
    const c = this.cookSaved(); this.usedHeld = null
    if (!c?.usedAsk) return
    const { usedAsk: _u, ...rest } = c
    const r = cookStep(rest, { kind: 'stop' }, new Date().toISOString())
    this.putCook(r.cook)
    this.sayAlone(`${CARRY_ON} ${r.line}`)
  }
  // "Used up the chicken and the rice?": ticked ingredients that match a row on his kitchen list. null: nothing to ask.
  private usedAskFor(c: Cook): { cook: Cook; line: string } | null {
    const k = this.d.cook?.kitchen
    if (!k || this.usedHeld) return null
    const u = usedAsk(c, k.list())
    if (!u) return null
    this.usedHeld = { ids: u.ids, rows: u.rows, tries: 0 }
    this.armHeld(() => this.expireUsed())
    return { cook: { ...c, usedAsk: { ids: u.ids, line: u.line, tries: 0 }, at: new Date().toISOString() }, line: u.line }
  }
  private usedFinish(user: string, c: Cook, rows: string[]) {
    this.clearHeld(); this.usedHeld = null
    const { usedAsk: _u, ...rest } = c
    const r = cookStep(rest, { kind: 'stop' }, new Date().toISOString())
    for (const row of rows) { try { this.d.cook!.kitchen?.remove(row) } catch (e) { console.error('kitchen not updated', e instanceof Error ? e.message : 'error') } }
    const taken = rows.length ? `Taken the ${rows.join(' and the ')} off your kitchen list. ` : ''
    this.cookSpeak(user, { cook: r.cook, line: `${taken}${r.line}` }, 'stop')
  }
  private dropCookQuestion(c: Cook) {
    this.clearHeld()
    const now = new Date().toISOString()
    if (this.missingHeld) {
      this.missingHeld = null
      this.putCook(carryOn(c, now))
    } else if (this.usedHeld) {
      this.usedHeld = null
      const { usedAsk: _u, ...rest } = c
      this.putCook(cookStep(rest, { kind: 'stop' }, now).cook)
    }
  }

  // One answer to an open missing or used-up question. true: handled here. false: carry on as a normal line (a wake word, or a cooking command).
  private heldAnswer(user: string, c: Cook, open = false): boolean {
    const wake = new RegExp(String.raw`^\W*(hey\W+)?${NAME}\b`, 'i').test(user)
    const now = () => new Date().toISOString()
    if (this.missingHeld) {
      const cmd = cookCmd(user, c)
      if (wake && cmd?.kind !== 'next' && cmd?.kind !== 'stop') { this.dropCookQuestion(c); return false } // the question is dropped: recipe as it is, step 1. "Jarvis, next" and "Jarvis, done" take the path below: cookStep runs them on step 0 and lands on step 1
      if (cmd) { if (cmd.kind === 'next' || cmd.kind === 'stop') { this.clearHeld(); this.missingHeld = null } return false } // cookStep clears the saved question
      if (open && !missingOpenForm(user)) { this.reHold(); return true } // open listening (no wake word) never answers a question that writes data, bar a short known answer; the question stays held
      if (haveAnswer(user)) { // he has it all: tick every unticked item, step 1, no model call
        this.clearHeld()
        this.missingHeld = null
        this.cookSpeak(user, cookStep(haveAll(c), { kind: 'next' }, now()), 'next') // everything ticked, so cookStep goes to step 1 and asks nothing
        return true
      }
      if (user.trim().split(/\s+/).length > 8) { this.reHold(); return true } // long and not a swap answer: the TV, not him
      this.missingAnswer(user, c)
      return true
    }
    const h = this.usedHeld!
    const names = h.ids.map((id) => c.recipe.ingredients.find((i) => i.id === id)?.item ?? id)
    if (wake) { this.dropCookQuestion(c); return false } // dropped: nothing removed, the split screen opens
    const cmd = cookCmd(user, c)
    if (cmd && cmd.kind !== 'stop') { this.clearHeld(); this.usedHeld = null; const { usedAsk: _u, ...rest } = c; this.putCook(rest); return false }
    const a = cmd ? 'none' : usedAnswer(user, names)
    if (a === null) {
      if (h.tries === 0) { h.tries = 1; this.sayFixed(user, c.usedAsk?.line ?? usedLine(names)); return true }
      this.usedFinish(user, c, []); return true // two misses: nothing removed
    }
    const rows = a === 'all' ? h.rows : a === 'none' ? [] : h.rows.filter((r) => a.some((n) => sameFood(r, n)))
    this.usedFinish(user, c, rows)
    return true
  }
  // His answer to the missing question goes to the model, which adapts the recipe (10 s at most). Any failure: carry on as written.
  private missingAnswer(user: string, c: Cook) {
    const ids = this.missingHeld!.ids
    this.clearHeld()
    const busy: Cook = { ...c, missing: { ids, line: c.missing?.line ?? '', tries: 1 } } // tries 1: the face says it is changing the recipe
    this.putCook(busy)
    const t = this.mkTurn(user)
    if (this.pressTimer) { t.timer = this.pressTimer; this.pressTimer = null; t.timer.mark('release_wait') }
    this.turn = t
    this.setState('thinking')
    this.history.push(this.hline('{owner}', user)); t.jamesPushed = true; this.jamesSaid.push(user)
    this.guarded(t, () => this.startAct(t, async () => {
      let r: Adapted | null = null
      try { r = this.d.cook!.missingAdapt ? await this.d.cook!.missingAdapt(busy, ids, user) : null } catch (e) { console.error('cook missing adapt failed', e instanceof Error ? e.message : 'error') }
      if (this.over || t.dead) return ''
      const cur = this.cookSaved()
      if (!cur || cur.id !== c.id || !cur.missing) { this.heldStillOpen(); return '' }
      t.card = 'recipe'
      const a = applyAdapted(cur, ids, r, this.d.cook!.kitchen, new Date().toISOString())
      this.putCook(a.cook)
      if (r?.cannot) this.armHeld(() => this.expireMissing()) // the question stays open: he says carry on or stop cooking
      else this.missingHeld = null
      return a.line
    }, ONE_SEC))
  }
  // A cooking command: code on the saved recipe. The step's line is spoken; timers live in the saved cook (Hub is the single source).
  private cookTurn(user: string, c: Cook, cmd: CookCmd) {
    const now = Date.now(), wasRinging = this.ringing
    this.ringing = false
    const rang = cookRinging(c, now)
    // a cook timer rings: any cooking phrase stops the first one, then the phrase runs. Otherwise the phone's own alarm stops, as before.
    if (rang.length && cmd.kind !== 'timerStop' && cmd.kind !== 'timerPause' && cmd.kind !== 'timerResume') c = stopTimer(c, null, now).cook
    else if (wasRinging && !rang.length) this.send({ type: 'show', turn: this.count, card: { kind: 'timer', state: 'ok', heading: 'Timer', lines: [], seconds: 0 } satisfies Card, final: true })
    let r: { cook: Cook | null; line: string; missing?: string[] }
    if (cmd.kind === 'log') {
      try { this.d.cook!.set(c) } catch (e) { console.error('talk cooking not saved', e instanceof Error ? e.message : 'error') }
      r = this.d.cook!.finish?.() ?? { cook: c, line: "I can't log from here." }
    } else {
      const ask = cmd.kind === 'stop' ? this.usedAskFor(c) : null // v3: "Used up the …?" before the split
      r = ask ?? cookStep(c, cmd, new Date(now).toISOString())
      if (!ask && r.missing) return this.missingBegin(user, r.cook!)
    }
    this.cookSpeak(user, r, cmd.kind)
  }
  // Saves the cook, shows it and says the line (a turn with no model).
  private cookSpeak(user: string, r: { cook: Cook | null; line: string }, kind: string) {
    try { this.d.cook!.set(r.cook) } catch (e) { console.error('talk cooking not saved', e instanceof Error ? e.message : 'error'); return void this.send({ type: 'error', message: 'Could not save the recipe' }) }
    this.d.log({ cook: kind, step: r.cook?.step ?? null, timers: r.cook?.timers.length ?? 0 })
    this.showCook(this.count, r.cook)
    const t = this.mkTurn(user); t.replyOnly = true; t.lane = 'say'; t.card = 'recipe'
    if (this.pressTimer) { t.timer = this.pressTimer; this.pressTimer = null; t.timer.mark('release_wait') }
    this.history.push(this.hline('{owner}', user)); this.jamesSaid.push(user)
    try { this.d.record?.('james', user); this.d.record?.('lily', r.line) } catch (e) { console.error('talk turn not recorded', e instanceof Error ? e.message : 'error') }
    this.turn = t
    this.setState('thinking')
    this.guarded(t, () => { this.addClause(t, clean(r.line)); t.modelDone = true; this.drain(t) })
  }
  // "How do you make X?" and then the people: the recipe for two may already be written (guess). One model call, shown like a look turn.
  private recipeTurn(user: string, dish: string, people: number, guess?: Promise<Recipe | null>, opener = RECIPE_OPENER, target: number | null = null, alone = false) {
    if (alone) { this.noSpeech?.(); this.noSpeech = null } // an expiry started this turn: the 6 s no-speech wait must not end the session mid-write
    const t = this.mkTurn(user)
    if (this.pressTimer) { t.timer = this.pressTimer; this.pressTimer = null; t.timer.mark('release_wait') }
    this.turn = t
    this.setState('thinking')
    if (!alone) { this.history.push(this.hline('{owner}', user)); t.jamesPushed = true; this.jamesSaid.push(user) }
    this.d.log({ recipe: dish.slice(0, 60), people, guessed: !!guess })
    this.waitingCard(dish, people)
    this.guarded(t, () => this.startAct(t, async () => {
      let r: Recipe | null = guess ? await guess : null
      if (!r) { try { r = await this.d.cook!.write(dish, people) } catch (e) { console.error('talk recipe failed', e instanceof Error ? e.message : 'error') } }
      if (this.over || t.dead) { this.clearWaiting(); return '' } // the session or turn ended while the recipe was written: save nothing he did not see
      if (!r) { this.clearWaiting(); return RECIPE_FAIL }
      let c = newCook(r, new Date().toISOString(), randomBytes(6).toString('hex'))
      if (target) c = applyTarget(c, target) // v3: the recipe is scaled in code, no new model wait
      this.d.cook!.set(c)
      try { this.d.cook!.started?.(c) } catch (e) { console.error('cook research not started', e instanceof Error ? e.message : 'error') }
      t.card = 'recipe'; this.showCook(t.n, c)
      return readyLine(c.recipe, c.clamped)
    }, opener))
  }
  // A line that is no fixed cooking phrase while a recipe is up: one cheap check whether it is a cooking ask (the TV is not). Fails closed: not food.
  private foodGate(user: string, c: Cook, open: boolean) {
    const t = this.mkTurn(user)
    if (this.pressTimer) { t.timer = this.pressTimer; this.pressTimer = null; t.timer.mark('release_wait') }
    this.turn = t
    this.setState('thinking')
    void this.d.cook!.food!(user, c).catch(() => false).then((food) => this.guarded(t, () => {
      if (t.dead || this.over) return
      if (food) return this.cookAskTurn(t, user)
      if (open) { this.d.log({ cookIgnored: user.slice(0, 40) }); this.kill(t); this.turn = null; return this.end('cook-ignore') }
      this.kill(t); this.turn = null; this.setState('listening')
      if (t.timer !== NO_TIMER) this.pressTimer = t.timer
      this.repairNext = t.repaired ?? false // the food check used up the turn: a second MEANT in a row must still act (review: MEANT loop)
      this.startTurn(user, true) // a wake-word line that is not food: a normal turn, about 2 s later
    }))
  }
  private cookAskTurn(t: Turn, user: string) {
    this.history.push(this.hline('{owner}', user)); t.jamesPushed = true; this.jamesSaid.push(user)
    this.startAct(t, async () => {
      const r = await this.d.cook!.ask!(user)
      if (this.over || t.dead) return ''
      if (r.changed && r.cook) { t.card = 'recipe'; this.showCook(t.n, r.cook) }
      this.d.log({ cook: 'ask', changed: r.changed })
      try { this.d.record?.('james', user); this.d.record?.('lily', r.line) } catch (e) { console.error('talk turn not recorded', e instanceof Error ? e.message : 'error') }
      return r.line
    }, ONE_SEC)
  }
  // A desk game by voice: by code, no model, nothing spoken. The phone is told which game, then the talk ends: the game runs on the phone and its face. 'menu' opens the game menu.
  private gameTurn(user: string, game: DeskGame) {
    this.d.log({ game, by: 'voice' })
    try { this.d.record?.('james', user) } catch (e) { console.error('talk turn not recorded', e instanceof Error ? e.message : 'error') }
    this.send({ type: 'game', game })
    this.end('game')
  }
  // "Quiet mode" / "talk mode" (desk): by code, no model. The setting is saved, the phone is told (its face shows the badge),
  // and one fixed line answers: shown as a card in quiet mode, spoken in talk mode.
  private modeTurn(user: string, on: boolean) {
    try { this.d.quiet!.set(on) } catch (e) {
      console.error('talk quiet not saved', e instanceof Error ? e.message : 'error')
      return void this.send({ type: 'error', message: 'Could not change the mode' })
    }
    this.d.log({ quiet: on })
    this.send({ type: 'quiet', on })
    this.sayFixed(user, on ? QUIET_ON_LINE : QUIET_OFF_LINE)
  }
  private moodNow(): VoiceMood { try { return this.d.voiceMood?.get() ?? 'normal' } catch (e) { console.error('talk mood not read', e instanceof Error ? e.message : 'error'); return 'normal' } }
  private voiceMoodTurn(user: string, m: VoiceMood) {
    try { this.d.voiceMood!.set(m) } catch (e) {
      console.error('talk mood not saved', e instanceof Error ? e.message : 'error')
      return void this.send({ type: 'error', message: 'Could not change the mode' })
    }
    this.d.log({ voiceMood: m })
    this.sayFixed(user, MOOD_ON_LINE[m])
  }
  private menuMood(v: unknown) {
    if (this.over) return
    if (!this.d.voiceMood) return this.d.log({ menu: 'unknown', mood: 'no store' }) // same as the voice path: no mood store, no mood
    if (!(VOICE_MOODS as readonly unknown[]).includes(v)) return this.d.log({ menu: 'unknown', mood: String(v).slice(0, 20) })
    const m = v as VoiceMood
    if (this.turn) {
      try { this.d.voiceMood!.set(m); this.d.log({ voiceMood: m }) }
      catch (e) { console.error('talk mood not saved', e instanceof Error ? e.message : 'error') }
      return
    }
    this.voiceMoodTurn('(menu: ' + m + ' mood)', m)
  }
  // One fixed line answers (no model): the turn is recorded and the line is spoken like a model's reply.
  private sayFixed(user: string, line: string, card?: Card) {
    const r = this.mkTurn(user); r.replyOnly = true; r.lane = 'say'
    if (this.pressTimer) { r.timer = this.pressTimer; this.pressTimer = null; r.timer.mark('release_wait') }
    this.history.push(this.hline('{owner}', user)); this.jamesSaid.push(user)
    try { this.d.record?.('james', user); this.d.record?.('lily', line) } catch (e) { console.error('talk turn not recorded', e instanceof Error ? e.message : 'error') }
    this.turn = r
    this.setState('thinking')
    this.progressIsReady(r)
    if (card && this.handsFree) { r.card = card.kind; this.send({ type: 'show', turn: r.n, card, final: true }) } // the desk face shows it with the line
    this.guarded(r, () => { this.addClause(r, clean(line)); r.modelDone = true; this.drain(r) })
  }

  // "What's this?": no model. The phone is told to take one photo when her line has played; the answer is spoken like an action's result,
  // so the turn stays open (no turnDone) and the phone does not end the session while it waits.
  private lookTurn(user: string) {
    const t = this.mkTurn(user)
    if (this.pressTimer) { t.timer = this.pressTimer; this.pressTimer = null; t.timer.mark('release_wait') }
    this.turn = t
    this.setState('thinking')
    this.history.push(this.hline('{owner}', user)); t.jamesPushed = true; this.jamesSaid.push(user)
    this.guarded(t, () => this.startAct(t, async () => {
      const p = await this.photo(t)
      if (p === 'denied') { t.card = 'camera'; this.send({ type: 'show', turn: t.n, card: CAMERA_OFF, final: true }); return LOOK_DENIED }
      return p ? this.d.look!(user, p, t.timer) : LOOK_NOTHING
    }, LOOK_LINE))
  }

  // The Engineer tile, or he calls him back: one action turn of code that asks its questions aloud.
  // The design card. It holds only the job number: the page reads the rest behind the owner gate.
  private showJob(t: Turn, job: number) { this.send({ type: 'show', turn: t.n, card: { kind: 'app', app: 'engineer', state: 'ok', heading: 'Engineer', lines: [], sticky: true, data: { job } } satisfies Card, final: true }) }

  // The talk ended before the question could be asked: he never heard it, so it counts as silence and he is told another way. Not when he left on purpose.
  private unasked() { return this.over && !this.leftIt }
  private engineerTalk(call: boolean) {
    if (this.over || !this.d.engineer || this.eng || this.drill || this.turn || this.confirming) return
    const eng: EngTalk = this.eng = { call, why: null, q: null, began: 0, text: '', upd: '', wait: null, stopping: false, accepted: !call, heard: '', raw: '' }
    const t = this.mkTurn('')
    if (this.pressTimer) { t.timer = this.pressTimer; this.pressTimer = null }
    this.holding = false; this.noSpeech?.(); this.releasing?.(); this.releasing = null // the tile's hold is over: he speaks first
    this.more?.(); this.more = null; if (this.lastRaw) this.consumed = this.lastRaw // half a line from before the tap is not part of it
    this.pttText = ''; this.lastUpdate = ''; this.lastRaw = ''; this.held = ''; this.cur = null; this.overSpeech = false; this.echoTail = false; this.followWait = false
    this.turn = t
    this.setState('thinking')
    const put = (who: 'james' | 'lily', text: string) => { try { this.d.record?.(who, text) } catch (e) { console.error('talk turn not recorded', e instanceof Error ? e.message : 'error') } }
    const io: EngineerIo = {
      call,
      ask: async (q) => { if (this.over) { if (this.unasked()) eng.why = 'silence'; return null } eng.why = null; put('lily', q); const a = await this.askName(t, q); if (a !== null) { if (eng.accepted) put('james', a); else eng.heard = a } return a },
      confirm: async (q) => { eng.why = null; const yes = (await this.ask(t, q)) !== false; if (yes) put('lily', q); return yes }, // a no: the room's words are not kept
      show: (job) => this.showJob(t, job),
      say: (line) => { put('lily', line); this.whenFree(t, () => { this.deliver(t, line) }) },
      why: () => eng.why ?? (this.unasked() ? 'silence' : null),
      accept: () => { eng.accepted = true; if (eng.heard) put('james', eng.heard) },
    }
    this.guarded(t, () => this.startAct(t, async () => {
      const r = await this.d.engineer!(io).finally(() => { if (!call) this.whenFree(t, () => { eng.wait?.(); this.eng = null; this.holding = false; this.noSpeech?.() }) }) // a tile talk stays open: from its last line it is an ordinary one again
      const line = typeof r === 'string' ? r : r.line
      if (typeof r !== 'string') t.closing = r.played ?? (() => {})
      if (!line) { t.closing?.(false); t.closing = undefined; this.end('quiet') } else put('lily', line)
      return line
    }, ''))
  }

  private directActTurn(user: string, afterActionsOff = false) {
    const t = this.mkTurn(user)
    t.afterActionsOff = afterActionsOff // taken before the action opener replaces the last spoken line
    if (this.pressTimer) { t.timer = this.pressTimer; this.pressTimer = null; t.timer.mark('release_wait') }
    this.turn = t
    this.setState('thinking')
    this.history.push(this.hline('{owner}', user)); t.jamesPushed = true; this.jamesSaid.push(user)
    this.guarded(t, () => this.startAct(t))
  }

  // "What's this?" while a recipe is up: a look turn whose photo goes to d.cook.look (the pack against the recipe), never to d.look (the food log).
  // t.card is left alone: in quiet mode the answer line must still show as the reply card; the recipe panel takes its own 'recipe' card.
  private cookLookTurn(user: string) {
    if (this.ringing) { this.ringing = false; this.send({ type: 'show', turn: this.count, card: { kind: 'timer', state: 'ok', heading: 'Timer', lines: [], seconds: 0 } satisfies Card, final: true }) } // as cookTurn: the alarm stops first
    const t = this.mkTurn(user)
    if (this.pressTimer) { t.timer = this.pressTimer; this.pressTimer = null; t.timer.mark('release_wait') }
    this.turn = t
    this.setState('thinking')
    this.history.push(this.hline('{owner}', user)); t.jamesPushed = true; this.jamesSaid.push(user)
    this.guarded(t, () => this.startAct(t, async () => {
      const p = await this.photo(t)
      if (p === 'denied') { t.card = 'camera'; this.send({ type: 'show', turn: t.n, card: CAMERA_OFF, final: true }); return LOOK_DENIED }
      if (!p) return LOOK_NOTHING
      const r = await this.d.cook!.look!(p)
      this.d.log({ cook: 'look', ticked: r.ticked }) // never the words or what was seen
      if (r.cook) this.showCook(t.n, r.cook)
      try { this.d.record?.('james', user); this.d.record?.('lily', r.line) } catch (e) { console.error('talk turn not recorded', e instanceof Error ? e.message : 'error') }
      return r.line
    }, LOOK_LINE))
  }

  // "What's this in Russian?": a look turn whose answer is the English noun, then the Russian word from its saved clip (the tail), and a card.
  private objectTurn(user: string) {
    const t = this.mkTurn(user)
    if (this.pressTimer) { t.timer = this.pressTimer; this.pressTimer = null; t.timer.mark('release_wait') }
    this.turn = t
    this.setState('thinking')
    this.history.push(this.hline('{owner}', user)); t.jamesPushed = true; this.jamesSaid.push(user)
    this.guarded(t, () => this.startAct(t, async () => {
      const p = await this.photo(t)
      if (p === 'denied') { t.card = 'camera'; this.send({ type: 'show', turn: t.n, card: CAMERA_OFF, final: true }); return LOOK_DENIED }
      if (!p) return LOOK_NOTHING
      const o = await this.d.russian!.object!(p)
      if (!o) return objectUnknown()
      t.tail = { text: o.ru, voice: o.say }; t.card = 'reply'
      this.send({ type: 'show', turn: t.n, card: ruCard(o.ru, o.en, null, o.sounds), final: true })
      return `That's ${o.en}. In ${lang().spoken}:`
    }, LOOK_LINE))
  }

  // ---- The Russian drill: asks in English, hears Russian, grades by code. No model. ----
  private drillDrop() {
    const d = this.drill
    if (!d) return
    this.drill = null
    d.cancel?.(); d.ear?.close()
    this.d.log({ russian: 'dropped' })
  }
  // Says the parts one after another as one turn; then runs `then` (the next drill step), or ends the session when there is none.
  private drillSay(parts: (string | Clause)[], then: (() => void) | null, card?: Card) {
    const r = this.mkTurn(''); r.replyOnly = true; r.lane = 'say'; r.quiet = false // quiet mode: the drill speaks anyway
    if (then) r.after = then; else r.endAfter = true
    this.turn = r; this.setState('thinking')
    if (card && this.handsFree) { r.card = 'reply'; this.send({ type: 'show', turn: r.n, card, final: true }) }
    this.guarded(r, () => { for (const p of parts) this.addClause(r, typeof p === 'string' ? clean(p) : p); if (this.over) return; r.modelDone = true; this.drain(r) })
  }
  private drillBegin(user: string, by: 'voice' | 'menu' = 'voice') {
    this.d.log({ russian: 'drill', by })
    if (by === 'voice') { // a menu pick has no words of his to keep
      try { this.d.record?.('james', user) } catch (e) { console.error('talk turn not recorded', e instanceof Error ? e.message : 'error') }
      this.history.push(this.hline('{owner}', user)); this.jamesSaid.push(user)
    }
    this.drill = { started: this.d.clock.now(), n: 0, right: 0, misses: 0, card: null, mode: 'test', asked: 0, taught: new Set(), later: [], ear: null, cancel: null }
    this.drillSay([drillStart()], () => this.drillNext())
  }
  private drillNext(after = false) {
    const d = this.drill
    if (!d || this.over) return
    const over = this.d.clock.now() - d.started >= DRILL_MS || d.n >= DRILL_MAX
    d.asked++
    const back = over ? -1 : d.later.findIndex((l) => l.at <= d.asked) // a card taught earlier in this drill, now tested
    const next = over ? null : back >= 0 ? { mode: 'test' as const, card: d.later.splice(back, 1)[0].card } : this.safeNext() ?? (d.later.length ? { mode: 'test' as const, card: d.later.shift()!.card } : null)
    if (!next) { this.drill = null; return this.drillSay([d.n ? `Drill done. ${d.right} of ${d.n} right. More tomorrow.` : drillNothing()], null) }
    const c = next.card
    d.card = c
    // Teach first: a new card, or one not yet right twice and not taught in this drill. Shown (Russian, sounds-like, picture), heard, said with Jarvis; tested later.
    d.mode = next.mode === 'intro' ? 'intro' : c.known === false && !d.taught.has(c.id) ? 'teach' : 'test'
    if (d.mode === 'test') return this.drillSay(after ? [DRILL_NEXT, c.en] : [c.en], () => this.drillListen(), ruAsk(c.en, c.pic))
    d.taught.add(c.id)
    this.drillSay([drillNewLine(c.kind), c.en, { text: c.ru, voice: c.say }], () => this.drillListen(), ruCard(c.ru, c.en, c.pic, c.sounds))
  }
  private safeNext() { try { return this.d.russian!.next() } catch (e) { console.error('russian next failed', e instanceof Error ? e.message : 'error'); return null } }
  private drillListen() {
    const d = this.drill
    if (!d || this.over) return
    d.cancel = this.d.clock.after(DRILL_GAP_MS, () => { // no ear yet: the mic's sound goes nowhere until the gap is over
      if (this.drill !== d || this.over) return
      const ear = this.d.russian!.ear()
      d.ear = ear
      ear.onFinal((t) => { if (this.drill === d && d.ear === ear) this.drillResult(t) })
      d.cancel = this.d.clock.after(DRILL_ANSWER_MS, () => this.drillResult(''))
      this.touch()
    })
    this.touch()
  }
  private drillResult(heard: string) {
    const d = this.drill
    if (!d || !d.ear || !d.card || this.over) return
    d.ear.close(); d.ear = null; d.cancel?.(); d.cancel = null
    const c = d.card
    if (d.mode === 'repeat') { // his try with Jarvis after a miss: shown, logged, never graded
      this.d.log({ russian: 'repeat', card: c.id, heard: heard.slice(0, 80) })
      if (heard) this.send({ type: 'you', text: heard, final: true })
      return this.drillNext(true)
    }
    if (d.mode === 'intro' || d.mode === 'teach') {
      if (d.mode === 'intro') try { this.d.russian!.introduced(c.id) } catch (e) { console.error('russian intro failed', e instanceof Error ? e.message : 'error') }
      this.d.log({ russian: d.mode, card: c.id, heard: heard.slice(0, 80) })
      if (heard) this.send({ type: 'you', text: heard, final: true })
      if (d.mode === 'teach') d.later.push({ card: c, at: d.asked + DRILL_TEST_AFTER + 1 }) // an intro card comes back through next() (ripe after 2 others)
      return this.drillNext()
    }
    const ok = ruMatches(c.ru, heard)
    d.later = d.later.filter((l) => l.card.id !== c.id) // tested now: no second test from the taught list
    try { this.d.russian!.grade(c.id, ok, heard) } catch (e) { console.error('russian grade failed', e instanceof Error ? e.message : 'error') }
    d.n++; if (ok) d.right++
    d.misses = heard ? 0 : d.misses + 1
    this.d.log({ russian: 'answer', card: c.id, ok, heard: heard.slice(0, 80) })
    this.send({ type: 'you', text: heard, final: true })
    if (d.misses >= 2) { this.drill = null; return this.drillSay([DRILL_QUIET], null) }
    if (ok) return this.drillSay([DRILL_GOOD, { text: c.ru, voice: c.say }], () => this.drillNext(), ruCard(c.ru, c.en, c.pic, c.sounds))
    this.drillSay([DRILL_WITH_ME, { text: c.ru, voice: c.say }], () => { if (this.drill === d) { d.mode = 'repeat'; this.drillListen() } }, ruCard(c.ru, c.en, c.pic, c.sounds))
  }

  // One photo from the phone, or null 6 s after her line ended. Never hangs: a turn that dies, or the session ending, settles it.
  private photo(t: Turn): Promise<Photo> {
    return new Promise<Photo>((res) => {
      let cancel: (() => void) | undefined
      const done = (p: Photo) => { if (this.lookWait?.turn === t.n) this.lookWait = null; cancel?.(); t.lookArm = undefined; res(p) }
      if (this.over || t.dead) return res(null)
      this.lookWait = { turn: t.n, res: done }
      // The phone is told to look only now, after the last audio of her line was sent: told earlier, it could snap in a gap before "3, 2, 1".
      const arm = () => { if (t.quiet) { this.d.client.audio(Buffer.alloc(QUIET_LOOK_MS * 48)); t.playEnd = this.d.clock.now() + QUIET_LOOK_MS } // quiet mode: silence stands in for the spoken "3, 2, 1" (24 kHz 16-bit = 48 bytes a ms), so the phone still waits before the photo
        this.send({ type: 'look', turn: t.n }); cancel = this.d.clock.after(Math.max(0, (t.playEnd ?? 0) - this.d.clock.now()) + LOOK_WAIT_MS, () => done(null)) }
      if (t.cur >= t.clauses.length) arm(); else t.lookArm = arm // drain() arms it when the line has been sent
    })
  }

  // The desk face's card for this turn. It is never awaited: the spoken reply does not wait for a calendar, the weather or a picture.
  // final marks the last card of the turn, so the phone knows a slow one is still coming after a loading card.
  // Resolves true when there is a card to see (a slow one counts as soon as its loading dots are up), false when there is none.
  private showCard(t: Turn, q: { words: string; keys: string[] }, keep = false): Promise<boolean> {
    const none = Promise.resolve(false)
    if (!this.handsFree || !this.d.card) return none
    const k = cardKindFor(q)
    if (!k) return none
    if (t.quiet && k.kind !== 'picture') return none // quiet mode: the reply itself is the card; only a picture is shown in its place
    t.card = k.kind
    const show = (card: Card) => this.send({ type: 'show', turn: t.n, card: keep ? { ...card, keep: true } : card, final: card.state !== 'loading' })
    const heading = k.kind[0].toUpperCase() + k.kind.slice(1)
    const slow = k.kind === 'picture' || k.kind === 'weather' || k.kind === 'calendar' // network fetches: the loading card keeps the phone's socket open until they land
    const failed = () => show({ kind: k.kind, state: 'error', heading, lines: ['Not available'] })
    if (slow) show({ kind: k.kind, state: 'loading', heading, lines: [] })
    let p: Promise<Card | null>
    try { p = this.d.card(q) } catch (e) { p = Promise.reject(e) }
    // One budget for the build: past it the card has failed, and a card that arrives later is dropped (the phone has stopped waiting).
    let settled = false
    let seen!: (v: boolean) => void
    const shown = new Promise<boolean>((res) => { seen = res })
    if (slow) seen(true)
    const end = (fn: () => void, card = false) => { if (settled) return; settled = true; cancel(); fn(); seen(card) }
    const cancel = this.d.clock.after(CARD_BUDGET_MS, () => end(failed))
    void p.then((c) => end(() => { if (c) show(c); else if (slow) failed() }, !!c), () => end(failed))
    return shown
  }

  // A throw here (database, spawn, cap) has no owner above it and could stop the whole Hub: fail this turn only.
  private guarded(t: Turn, fn: () => void) {
    try { fn() } catch (e) {
      console.error('talk turn failed', e instanceof Error ? e.message : 'error')
      this.send({ type: 'error', message: 'Could not get an answer' })
      this.endTimer(t)
      if (t.sentAny && this.turn === t) return this.interrupt(false) // he is hearing her: stop the sound and keep what played
      this.kill(t)
      this.dropRobin(t)
      if (this.turn === t) { this.turn = null; this.setState('listening'); this.next() }
    }
  }

  // The first word of the reply picks the lane: SAY (spoken) or ACT (his words go to d.act). Text is held until that word is complete.
  private decideLane(t: Turn, whole: string) {
    const m = /^\s*((?:\[[^\]]*\]\s*)*)(\S+)\s?([\s\S]*)$/.exec(whole)! // voice tags may come first
    const word = m[2].replace(/[^a-z]/gi, '').toUpperCase() // the model may write ACT. or **ACT**
    const { mood, rest } = splitMood(m[1]) // the mood tag is for the desk face, never the voice
    t.moodTag = mood
    if (word === 'ACT' || (word === 'MEANT' && t.repaired)) return this.startAct(t, undefined, t.opener) // a second repair in a row acts on it
    if (word === 'MEANT') { t.lane = 'meant'; t.buf = rest + m[3]; return } // his words were misheard: the plain command comes next, and runs as if he said it
    t.lane = 'say'
    this.showCard(t, { words: t.user, keys: [] })
    t.buf += word === 'SAY' ? rest + m[3] : rest + whole.trimStart().slice(m[1].length)
  }

  // The desk face draws the mood. Hands-free (desk) sessions only; push to talk gets no new messages.
  private mood(t: Turn, mood: Mood, isReply = true) { // isReply: false for his mood, shown before the reply has one
    if (isReply) t.moodSent = true
    if (!this.handsFree) return
    t.mood = mood
    this.send({ type: 'mood', turn: t.n, mood })
  }

  // Does a ding stand in for this act result? Only for a plain "saved". Spoken: nothing saved, a reminder (like a timer), an answer with the save, or a line that says something failed.
  private dingsFor(r: string | { line: string; keys: string[]; answered?: true; plain?: true }, line: string): boolean {
    if (typeof r === 'string' || !r.plain || !line || !r.keys.length || r.keys.some((k) => k.startsWith('reminder:'))) return false
    return !r.answered && !looksFailed(line) && !SAYS_COULD_NOT.test(line)
  }

  // work: what to wait for in place of d.act (a look turn's photo); opener: what she says while it runs.
  private startAct(t: Turn, work?: () => Promise<string>, opener = 'On it.') {
    t.lane = 'act'; t.acting = true; this.running.add(t)
    this.send({ type: 'acting' })
    t.model?.kill()
    this.mood(t, t.moodTag ?? 'calm')
    if (!t.quiet && !this.capFits()) { t.timer.end(); return this.capSpent() } // openers are free clips: check there is voice left for the result line before anything runs
    const heard: Timer = { mark: () => t.timer.extra('act_opener', this.d.clock.now() - t.t0), extra() {}, end() {} } // drain marks it when the opener's first audio goes out; act_opener = ms from turn start (after release_wait) to that audio, an extra so act_ingest keeps its meaning
    if (opener && (!t.quiet || work)) this.addClause(t, clean(opener), heard) // quiet mode: no "On it." card, the thinking face shows he is working (a look turn's line is an instruction, so it is shown)
    if (this.over) return void t.timer.end() // the voice cap ended the session: nothing should change that he can't hear about
    this.actN++; this.workAt = this.d.clock.now()
    const prev = this.jamesSaid.at(-1) === t.user ? this.jamesSaid.at(-2) : this.jamesSaid.at(-1) // the live call only, never lines seeded from earlier
    let failed = false, missed = false // failed: the action threw; missed: it ran but a device said no (its line is still shown)
    // carded: a card stands in for the line only when it shows all that was saved: one entry of a card kind. A ding turn starts no card from his words (a late one would cover the caption).
    let ding: { carded: boolean } | null = null // the desk: it saved something, so the face shows it and a ding stands in for the line
    // The card is built from the keys this action itself returned: another session's action can finish in between.
    const run = async () => { if (this.over) return ''; this.timedOut = false; try { if (work) return await work(); const r = await this.d.act(t.user, (q) => this.ask(t, q), prev, this.lilySaid.at(-1), t.timer, !!t.afterActionsOff, (q) => { this.timedOut = this.unasked(); return this.askName(t, q) }, { show: (job) => this.showJob(t, job), why: () => (this.timedOut || this.unasked() ? 'silence' : null) }); const line = typeof r === 'string' ? r : r.line; if (typeof r !== 'string' && r.failed) missed = true; const keys = typeof r === 'string' ? [] : r.keys; const dings = this.handsFree && !t.quiet && !missed && this.dingsFor(r, clean(line).text); const shown = dings && keyCard(keys) === null ? Promise.resolve(false) : this.showCard(t, { words: t.user, keys }, dings); if (dings) ding = { carded: keys.length === 1 && keyCard(keys) !== null && (await new Promise<boolean>((res) => { const off = this.d.clock.after(DING_CARD_MS, () => res(false)); void shown.then((v) => { off(); res(v) }) })) }; return line } catch (e) { failed = true; console.error('talk act failed', e instanceof Error ? e.message : 'error'); return "That didn't work." } }
    const p = this.actChain.then(run) // one action at a time
    this.actChain = p
    void p.then((line) => {
      this.actN--; t.acting = false; this.running.delete(t)
      this.send({ type: 'actDone', text: failed ? '' : clean(line).text, more: this.actN > 0 })
      this.progressIsReady(t)
      // The action's timing ends when its result line is first heard, or now if nobody will hear it.
      // A bridge follows from her opener ("Giving it a search now." ... "Right, so." ... result). None on a look turn or an empty result.
      const lead = !ding && !work && clean(line).text ? (this.lastBridge = pickBridge(opener, failed || missed || looksFailed(clean(line).text), this.lastBridge, this.d.rand, clean(line).text)) : undefined
      const done = ding // set inside run(), which TypeScript cannot see
      this.whenFree(t, () => {
        const said = done ? this.deliverChime(t, clean(line).text, done.carded, t.timer) : this.deliver(t, line, t.timer, 'owed', lead, failed || missed ? 'sorry' : undefined)
        if (!said || !clean(line).text) t.timer.end()
        const closing = t.closing
        if (closing) { t.closing = undefined; if (said) { said.endAfter = true; said.played = closing } else closing(false) }
      })
      if (!this.over) this.touch()
    })
  }

  // Says an action's line. Returns the turn speaking it, or null when nobody will hear it (another turn is running, or the session is over).
  // mode: 'owed' for a result (the device ran); a question is 'normal' (nothing has run yet).
  private deliver(t: Turn, line: string, timer?: Timer, mode: Say = 'normal', lead?: string, face?: Mood): Turn | null {
    if (this.over) return null
    const c = clean(line)
    if (this.turn === t && !t.dead && !t.modelDone) {
      this.guarded(t, () => { this.progressIsReady(t); if (c.text) { this.mood(t, face ?? moodOfVoice(c.voice)); if (lead) this.addClause(t, clean(lead), timer, mode, true); this.addClause(t, c, lead ? undefined : timer, mode); if (t.tail) { this.addClause(t, t.tail, undefined, mode); t.tail = undefined } } if (this.over) return; t.modelDone = true; this.drain(t) })
      return this.turn === t && !this.over ? t : null
    }
    if (!c.text) return null
    if (this.turn) return null
    {
      const r = this.ownTurn()
      if (t.quiet) r.quiet = true // a stopped action: its line is shown, not spoken
      this.guarded(r, () => { this.progressIsReady(t); this.mood(r, face ?? moodOfVoice(c.voice)); if (lead) this.addClause(r, clean(lead), timer, mode, true); this.addClause(r, c, lead ? undefined : timer, mode); if (t.tail) { this.addClause(r, t.tail, undefined, mode); t.tail = undefined } r.modelDone = true; this.drain(r) })
      return this.turn === r ? r : null
    }
  }

  // A turn of its own for an action's result: the turn that asked for it has ended.
  private ownTurn(): Turn {
    const r = this.mkTurn(''); r.replyOnly = true; r.lane = 'say'
    this.turn = r
    this.setState('thinking')
    return r
  }

  // As deliver(), with the ding in place of the line. null when nobody will hear it.
  private deliverChime(t: Turn, line: string, carded: boolean, timer: Timer): Turn | null {
    if (this.over) return null
    const mine = this.turn === t && !t.dead && !t.modelDone
    if (!mine && this.turn) return null
    const to = mine ? t : this.ownTurn()
    this.guarded(to, () => this.chime(to, line, carded, timer))
    return this.turn === to && !this.over ? to : null
  }

  // An action's line waits for whatever she is saying now, so he hears every result and question.
  private whenFree(t: Turn, fn: () => void) {
    if (!this.over && this.turn && (this.turn !== t || t.modelDone)) this.waiting.push(fn)
    else fn()
  }

  // She and he are both quiet: his held words go first, then any action line that waited. An open question holds both back.
  private next() {
    while (!this.over && !this.turn && !this.cur && (this.eng || (!this.holding && !this.releasing)) && !this.confirming) { // a press is still gathering his words
      if (this.held) return this.startTurn(this.held)
      const fn = this.waiting.shift()
      if (!fn) return
      fn() // an empty line starts no turn, so the loop moves on to the next
    }
  }

  // A spoken question from an action. The next thing he says settles it.
  private ask(t: Turn, q: string): Promise<boolean | 'allow'> {
    return new Promise<boolean | 'allow'>((res) => {
      this.whenFree(t, () => {
        if (this.over) return res(false)
        this.progressIsReady(t)
        this.settle(false)
        const c: Confirming = { id: ++this.askN, res, heard: false, tick: isTickAsk(q) }
        this.confirming = c
        this.send({ type: 'ask', id: c.id, text: clean(q).text })
        this.armConfirm()
        // heard stays false until finish() sees her voice actually played it: a yes to anything less would mean nothing.
        c.turn = this.deliver(t, q) ?? undefined
        if (!c.turn && this.confirming === c) this.settle(false)
      })
    })
  }
  // A spoken question whose answer is whatever he says next ("What should I call it?"). A tap, a timeout or "stop" gives null; it can never be a yes.
  private askName(t: Turn, q: string): Promise<string | null> {
    return new Promise<string | null>((res) => {
      this.whenFree(t, () => {
        if (this.over) return res(null)
        this.progressIsReady(t)
        this.settle(false)
        const c: Confirming = { id: ++this.askN, res: () => res(null), text: res, heard: false }
        this.confirming = c
        this.send({ type: 'ask', id: c.id, text: clean(q).text, name: true }) // the screen keeps the talk key: he answers by saying a name
        this.armConfirm()
        c.turn = this.deliver(t, q) ?? undefined
        if (!c.turn && this.confirming === c) this.settle(false)
      })
    })
  }
  private settleText(said: string) {
    const c = this.confirming; if (!c?.text) return
    this.workAt = this.d.clock.now()
    this.confirming = null; c.cancel?.(); this.send({ type: 'asked', id: c.id }); c.text(said)
  }
  private armConfirm() { const c = this.confirming; if (!c) return; c.cancel?.(); c.cancel = this.d.clock.after(CONFIRM_MS, () => { this.timedOut = true; if (this.eng) this.eng.why = 'silence'; this.settle(false); this.next() }) }
  private settle(v: boolean | 'allow') {
    const c = this.confirming; if (!c) return
    this.workAt = v ? this.d.clock.now() : -1e9 // a no: nothing more is owed
    this.confirming = null; c.cancel?.(); this.send({ type: 'asked', id: c.id }); c.res(v)
    const t = c.turn
    if (v && t?.lane === 'act' && t.acting && !t.dead) { t.progressReady = false; this.scheduleProgress(t, true) }
  }

  private modelText(t: Turn, s: string) {
    if (t.dead || this.over || t.lane === 'act') return
    if (t.t.firstToken === undefined) t.timer.mark('first_token')
    t.t.firstToken ??= this.d.clock.now() - t.t0
    if (!t.lane) {
      t.laneBuf += s
      if (!/^\s*(?:\[[^\]]*\]\s*)*[^\s[]\S*\s/.test(t.laneBuf)) return // first word not complete yet
      this.decideLane(t, t.laneBuf)
      if (t.lane === 'act' || t.lane === 'meant') return
    } else t.buf += s
    if (t.lane === 'meant') return // nothing is spoken: the fixed command runs at the end
    const r = splitClauses(t.buf, false)
    t.buf = r.rest
    if (t.lane === 'say' && r.clauses.length) this.progressIsReady(t)
    for (const c of r.clauses) this.addClause(t, c)
  }

  private modelEnd(t: Turn, ok: boolean) {
    if (t.dead || this.over || t.lane === 'act') return
    if (!t.lane && t.laneBuf.trim()) {
      this.decideLane(t, t.laneBuf)
      if (t.lane === 'act') return
    }
    const second = t.lane === 'meant' ? /\bSAY\b([\s\S]*)$/.exec(t.buf) : null // it changed its mind mid-reply: reasoning before SAY is never a command
    if (second) { t.lane = 'say'; t.buf = second[1]; this.showCard(t, { words: t.user, keys: [] }) }
    if (t.lane === 'meant') { // run the plain command he meant, as a new turn: the desk shortcuts (timer, modes, games) see it first
      const fixed = t.buf.replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 200)
      this.d.log({ meant: fixed.slice(0, 60), heard: t.user.slice(0, 60) })
      this.endTimer(t); this.kill(t); this.dropRobin(t); this.turn = null
      if (!ok || !fixed) { this.setState('listening'); return this.next() }
      this.repairNext = true
      return this.startTurn(fixed)
    }
    this.progressIsReady(t)
    if (!ok) this.send({ type: 'error', message: 'Could not get an answer' })
    else for (const c of splitClauses(t.buf, true).clauses) this.addClause(t, c)
    if (t.dead || this.over) return
    if (!t.clauses.some((c) => !c.progress && !c.skipped)) {
      if (ok) this.send({ type: 'error', message: 'Could not get an answer' })
      this.endTimer(t)
      this.kill(t)
      this.dropRobin(t)
      this.turn = null
      this.setState('listening')
      this.next()
      return
    }
    t.modelDone = true
    this.drain(t)
  }

  // Is there voice left today for a typical result line? Saved clips are free, so a free opener never proves it.
  private capFits() { const probe = 'x'.repeat(CAP_PROBE); if (!this.d.cap.reserve(probe)) return false; this.d.cap.release(probe); return true }
  // The line is shown as text when it cannot be spoken: the device may already have run.
  private capSpent(line?: string) { this.send({ type: 'error', message: line ? `Daily voice limit reached. ${line}` : 'Daily voice limit reached' }); this.end('cap') }

  // owed: an action's result line. The device already ran, so he must hear it even past the cap; capFits stops the next action.
  // filler: "One sec." while a device runs. Out of voice, it is skipped: ending here would lose the owed result.
  private addClause(t: Turn, c: Clause, timer?: Timer, mode: Say = 'normal', optional = mode === 'filler', progress = false) {
    if (t.dead) return void timer?.end()
    if (c.text && !progress) this.d.lastSaid?.said(c.text)
    if (t.quiet) return this.quietClause(t, c, timer, mode, optional)
    if (!this.d.cap.reserve(c.voice) && !(mode === 'owed' && this.d.cap.force && (this.d.cap.force(c.voice), true))) {
      this.d.lastSaid?.said('') // not spoken: a line that was never heard does not count
      if (mode === 'filler') return void timer?.end()
      timer?.end()
      return this.capSpent(c.text)
    }
    t.t.firstClause ??= this.d.clock.now() - t.t0
    if (!t.moodSent && !progress) this.mood(t, t.moodTag ?? moodOfVoice(c.voice)) // a SAY reply's first clause: the model's tokens arrive in pieces, so its voice tag is only whole here
    const v: VClause = { ...c, chunks: [], done: false, bytes: 0, started: false, carry: Buffer.alloc(0), gotByte: false, released: false, timer, optional, progress, ...(progress ? { ctrl: new AbortController() } : {}) }
    t.clauses.push(v)
    this.pumpVoices(t)
  }
  // Quiet mode (desk): the clause is shown on the face and never spoken. No voice is reserved or asked for. A filler or bridge is dropped.
  // The card holds the reply so far; a result line (owed) starts it again, so a look turn ends on its answer, not on "Hold it up".
  // A turn with a card of its own (a timer, a picture, "Camera is off") keeps that card: its line goes to the history only.
  private quietClause(t: Turn, c: Clause, timer: Timer | undefined, mode: Say, optional: boolean) {
    if (timer) { timer.mark('act_first_audio'); timer.end() }
    if (optional) return
    t.t.firstClause ??= this.d.clock.now() - t.t0
    if (!t.moodSent) this.mood(t, t.moodTag ?? moodOfVoice(c.voice))
    if (!t.clauses.length && t.lane !== 'act') { t.timer.mark('first_audio'); t.timer.end() }
    t.clauses.push({ ...c, chunks: [], done: true, bytes: 0, started: true, carry: Buffer.alloc(0), gotByte: false, released: true })
    t.shown = mode === 'owed' ? c.text : `${t.shown} ${c.text}`.trim()
    this.touch()
    if (!t.card || t.card === 'reply') { t.card = 'reply'; this.send({ type: 'show', turn: t.n, card: replyCard(t.shown), final: true }) }
    this.drain(t) // nothing to play: moves past the clause, so a look turn's photo wait can start
  }

  private pumpVoices(t: Turn) {
    while (!t.dead && t.voicesOpen < VOICE_PARALLEL && t.nextVoice < t.clauses.length) { const v = t.clauses[t.nextVoice++]; if (!v.done) this.startVoice(t, v) } // the ding arrives already voiced
  }

  private startVoice(t: Turn, v: VClause) {
    t.voicesOpen++
    void (async () => {
      try {
        for await (const raw of this.d.voice.stream(v.voice, v.ctrl?.signal ?? t.ctrl.signal)) {
          if (t.dead) return
          if (v.progress && t.progressReady && !v.started) continue
          if (!Buffer.isBuffer(raw)) { v.chunks.push(raw); continue } // sent with the audio that follows it (or when the clause is done)
          t.t.firstVoiceByte ??= this.d.clock.now() - t.t0
          v.gotByte = true
          const b = Buffer.concat([v.carry, raw])
          const even = b.length - (b.length % 2) // whole 16-bit samples only
          if (even) v.chunks.push(b.subarray(0, even))
          v.carry = b.subarray(even)
          this.drain(t)
        }
      } catch {
        if (!t.dead && v.optional) {
          // A bridge line failed: skip it and say the rest. An unheard bridge hands its timer to the result after it.
          this.give(v)
          if (v.timer && !v.started) { const next = t.clauses[t.clauses.indexOf(v) + 1]; if (next && !next.timer && !next.started) next.timer = v.timer; else v.timer.end() }
          v.timer = undefined
        } else if (!t.dead) {
          this.give(v)
          this.send({ type: 'error', message: 'Voice failed' })
          this.interrupt(false)
        }
      } finally {
        v.done = true
        t.voicesOpen--
        if (v.optional && !v.gotByte) v.skipped = true // never heard (threw or streamed nothing): kept out of what she said
        if (!t.dead) { if (!v.gotByte) this.give(v); this.drain(t); this.pumpVoices(t) }
      }
    })()
  }

  private give(v: VClause) { if (!v.released && !v.gotByte) { v.released = true; try { this.d.cap.release(v.voice) } catch (e) { console.error('talk release failed', e instanceof Error ? e.message : 'error') } } }

  // Sends audio strictly in clause order, whichever clause's voice answers first.
  private drain(t: Turn) {
    if (t.dead || this.over) return
    while (t.cur < t.clauses.length) {
      const c = t.clauses[t.cur]
      if (!c.chunks.length || (!c.started && !c.chunks.some(Buffer.isBuffer))) { if (c.done) { t.cur++; continue } return } // shapes alone never start a clause
      if (!c.started) {
        c.started = true
        if (c.timer) { c.timer.mark('act_first_audio'); c.timer.end() }
        // An action's "On it." is not an answer: its turn is timed to the result line instead.
        if (!t.sentAny && t.lane !== 'act') { t.timer.mark('first_audio'); t.timer.end() }
        if (!t.sentAny) { t.sentAny = true; this.restore(); this.setState('speaking') }
        this.touch()
        this.send({ type: 'clause', turn: t.n, text: c.text })
      }
      for (const b of c.chunks.splice(0)) {
        if (!Buffer.isBuffer(b)) { this.send({ type: 'visemes', turn: t.n, list: b.visemes }); continue }
        this.d.client.audio(b); c.bytes += b.length
        // A running end time: an action's turn can have a long gap between clauses.
        t.playEnd = Math.max(t.playEnd ?? 0, this.d.clock.now()) + (b.length / BYTES_PER_SEC) * 1000
      }
      if (!c.done) return
      t.cur++
    }
    if (t.lookArm) { const arm = t.lookArm; t.lookArm = undefined; arm() } // her "hold it up" line has been sent: the photo wait starts when it ends
    if (t.modelDone && !t.doneSent) {
      t.doneSent = true
      this.send(t.quiet ? { type: 'turnDone', turn: t.n, quiet: true } : { type: 'turnDone', turn: t.n }) // quiet: the phone beeps once, the answer is on the screen
      // The browser says when playback has really drained; this is only the backstop if it never does.
      const end = (t.playEnd ?? this.d.clock.now()) + DRAIN_BACKSTOP_MS
      this.cancels.push(this.d.clock.after(Math.max(0, end - this.d.clock.now()), () => this.finish(t)))
    }
  }

  // A SAY turn goes into the shared conversation, his words then hers as he heard them. ACT turns and their result lines are recorded by ingestText.
  private record(t: Turn, lily: string) {
    if (t.lane !== 'say' || t.replyOnly || !t.jamesPushed) return
    try {
      this.d.record?.('james', t.user); this.d.record?.('lily', lily)
      const said = lily.replace(/\s*\[call ended\]$/, '').trim() // a hang-up marker is log text, not a line he said
      if (t.voiceMood && t.voiceMood !== 'normal' && said) this.d.moodSaid?.(t.voiceMood, said)
    } catch (e) { console.error('talk turn not recorded', e instanceof Error ? e.message : 'error') }
  }
  private lily(t: Turn) { return [...t.clauses.filter((c) => !c.skipped && !c.progress).map((c) => c.text), t.unsaid].filter(Boolean).join(' ') }
  private timing(t: Turn, interrupted: boolean) {
    return { turn: t.n, ...t.t, model: this.d.modelName, contextChars: t.contextChars, replyChars: this.lily(t).length, interrupted, lane: t.lane, mood: t.mood, card: this.handsFree ? t.card ?? null : undefined }
  }

  // Her audio has finished playing: the whole reply counts as heard.
  private finish(t: Turn) {
    if (t.dead || this.over || this.turn !== t) return
    this.endTimer(t)
    t.played?.(true); t.played = undefined
    if (t.progressOnly) {
      this.turn = null
      this.setState('listening')
      this.touch()
      this.next()
      return
    }
    if (this.lily(t)) { this.history.push(this.hline(this.name, this.lily(t))); this.lilySaid.push(this.lily(t)) } // a closing remark's ding says nothing
    this.record(t, this.lily(t))
    const tm = this.timing(t, false)
    this.send({ type: 'timing', ...tm })
    this.d.log({ ...tm, you: t.user, lily: this.lily(t) })
    this.doneAt = this.d.clock.now()
    this.last = t; this.turn = null; this.lastEndedAt = t.lane !== 'act' && (!t.replyOnly || t.weather || t.quick) ? this.d.clock.now() : -1e9 // after music, the hoover or a device's spoken result ("Playing."), "stop" is for the device
    if (t.endAfter) return this.end('quiet')
    this.setState('listening')
    this.touch()
    if (t.after) { const fn = t.after; t.after = undefined; fn(); return this.showKeptPick() } // the drill's next step
    if (this.confirming?.turn === t) {
      if (t.quiet || t.clauses.at(-1)?.bytes) { this.confirming.heard = true; this.armConfirm() } // the 20 s count from here
      else { this.unvoiced(); this.settle(false) } // the voice produced nothing for the question
    }
    this.next()
    this.showKeptPick() // last: whatever starts now (held words, a waiting line) goes first
  }

  private kill(t: Turn) {
    if (this.confirming?.turn === t) this.settle(false) // the question died with its turn
    t.dead = true
    t.played?.(false); t.played = undefined
    for (const cancel of t.progressCancels.splice(0)) cancel()
    if (this.lookWait?.turn === t.n) this.lookWait.res(null) // nobody will hear the line: do not wait for a photo
    t.model?.kill()
    t.ctrl.abort()
    for (const c of t.clauses) { c.ctrl?.abort(); this.give(c) }
    this.endClauseTimers(t)
  }

  // A turn that failed or ended still writes its spans so far. One he cancelled by pressing again (kill alone) writes nothing: it was never answered.
  // An action's timer is not ended here: it runs until its result line is heard.
  private endTimer(t: Turn) { if (t.lane !== 'act') t.timer.end(); this.endClauseTimers(t) }
  private endClauseTimers(t: Turn) { for (const c of t.clauses) c.timer?.end() } // a result line that never played

  // The voice failed on an open question: he never heard it, so he is told another way.
  private unvoiced() { if (!this.confirming) return; this.timedOut = true; if (this.eng) this.eng.why = 'silence' }
  // He cut in (or the voice failed): stop everything, tell the browser, and keep only what he heard.
  private interrupt(cutIn: boolean) {
    this.drillDrop()
    if (!cutIn) this.unvoiced()
    this.settle(false)
    const t = this.turn
    if (!t) return
    if (t.progressOnly) {
      if (t.progressParent) this.progressIsReady(t.progressParent)
      this.kill(t)
      this.turn = null
      this.send({ type: 'flush', turn: t.n })
      this.setState('listening')
      this.next()
      return
    }
    const tm = this.timing(t, true)
    this.send({ type: 'timing', ...tm })
    this.endTimer(t)
    this.kill(t)
    this.turn = null; this.last = t; if (cutIn) this.lastEndedAt = t.lane !== 'act' && (!t.replyOnly || t.weather || t.quick) ? this.d.clock.now() : -1e9 // Robin 16 Nov: "stop" means stop talking, no "OK, I'll stop"
    this.send({ type: 'flush', turn: t.n })
    this.setState('listening')
    const played = new Promise<number>((res) => {
      const cancel = this.d.clock.after(HEARD_WAIT_MS, () => res(0))
      this.heardWait = { turn: t.n, res: (s) => { cancel(); res(s) } }
    })
    const p: Promise<void> = played.then((seconds) => {
      this.heardWait = null
      const heard = t.clauses.filter((c) => !c.progress)
      const lily = cutIn ? heardText(heard, seconds) : heard.filter((c) => c.bytes).map((c) => c.text).join(' ')
      if (t.jamesPushed || t.replyOnly) { this.history.push(this.hline(this.name, lily)); this.lilySaid.push(lily) }
      this.record(t, lily)
      this.d.log({ ...tm, you: t.user, lily })
      if (this.pending === p) this.pending = null
      this.next()
      this.showKeptPick() // last, and not while his new words are a turn
    })
    this.pending = p
  }

  end(reason: string, notify = true) {
    if (this.over) return
    if (notify) this.send({ type: 'ended', reason })
    this.over = true
    this.leftIt ||= reason === 'stop' || reason === 'bye'
    const progressParent = this.turn?.progressParent
    if (progressParent) {
      progressParent.progressReady = true
      for (const cancel of progressParent.progressCancels.splice(0)) cancel()
    }
    this.d.log({ ended: reason, handsFree: this.handsFree }) // why the session ended, never what was said: a hands-free 'nothing' is a false wake-up
    this.d.model.cool?.()
    this.silenceCancel?.(); this.duckCancel?.(); this.releasing?.(); this.releasing = null; this.noSpeech?.()
    this.pick?.cancel(); this.pick = null
    if (this.eng?.stopping) this.leftIt = true // his "stop" had not been ended by Flux yet
    if (!this.leftIt && this.confirming) this.timedOut = true // silence, a lost line, undocked: he is told another way
    if (this.eng) { this.eng.wait?.(); if (this.leftIt) this.eng.why = 'stop'; else if (this.confirming) this.eng.why = 'silence' }
    this.settle(false)
    this.drillDrop()
    this.dropPeopleAsk() // a lost people question clears the waiting card at once
    this.dropHeld()
    for (const fn of this.waiting.splice(0)) fn() // a waiting question answers no; a waiting line goes nowhere
    for (const c of this.cancels) c()
    if (this.turn) { this.endTimer(this.turn); this.record(this.turn, `${this.lily(this.turn)} [call ended]`.trim()); this.kill(this.turn) } // a hang-up mid-reply still counts as said
    this.heardWait?.res(0)
    this.lookWait?.res(null)
    this.d.flux.close()
    this.d.client.close()
  }
}

// ---- Real adapters ----

const FLUX_URL = 'wss://api.deepgram.com/v2/listen?model=flux-general-en&encoding=linear16&sample_rate=16000&keyterm=Brixo&keyterm=Jarvis&keyterm=stop&keyterm=timer&keyterm=minute&keyterm=Russian&eot_threshold=0.9' // 27 Dec, made-up sentences with a 2 s pause in the middle: 0.8 cut off 13 of 16, 0.9 7 of 16, for 0.24 s more wait after a finished one. Before: 0.8 (default 0.7): 11-18..22 cut him off mid-sentence 8 times
/** The listening keyterm is the language's spoken name; with no language there is none. */
export const fluxUrl = (name: string | null): string => FLUX_URL.replace('&keyterm=Russian', name ? `&keyterm=${name}` : '')
const MODEL_TIMEOUT_MS = 30_000
// Sonnet, not Haiku: measured on live talk, Haiku's first token median 2.9 s (34 turns) vs Sonnet 2.0 s (293 turns), 2026-12-06.
export const TALK_MODEL = () => process.env.TALK_MODEL ?? 'claude-sonnet-5-5'

// A short answer to her question means nothing alone ("the second one"): it goes in with the utterance it answers, both his own words.
// Only when her last spoken line in this call was a question. A yes or go-ahead is not joined: ingestText runs what she just offered.
export const joinShortReply = (prev: string | undefined, words: string, lilyLast?: string): string =>
  prev && lilyLast?.trim().endsWith('?') && words.trim().split(/\s+/).length <= 6 && !isAffirmation(words) && !partRequest(words) && !partRequest(prev) ? `${prev.slice(0, 300)} (then he said: ${words})` : words

export function talkContext(store: Store, heard: string, nowIso: string): string {
  return `London now: ${londonNow(nowIso)}\nToday: ${JSON.stringify(buildContext(store, heard, nowIso))}`
}

// One `claude -p` per turn, streaming text deltas. No API key in the child env: it uses this machine's Claude login.
export type TalkFallback = (input: string, h: ModelHandlers) => { kill(): void } | undefined
// Claude hit its usage limit before saying anything: the same turn goes to Gemini (only when GEMINI_API_KEY is set).
/** The talk prompt with the language being learnt in it. shortcut: a warm spare keeps the old name for one turn after a change. */
export const talkPrompt = (): string => TALK_PROMPT.replace('the Russian drill', () => `the ${spokenName()} drill`)
const defaultFallback: TalkFallback = (input, h) => (process.env.GEMINI_API_KEY ? geminiTalk(talkPrompt())(input, h) : undefined)
export function claudeModel(model: string, run = spawn, fallback: TalkFallback = defaultFallback): TalkDeps['model'] {
  // A started process waiting on stdin saves its startup time on the next turn (measured about 250 ms).
  // shortcut: one spare shared by all sessions, so with two open the survivor of one ending starts cold. Fix if Talk ever runs on two devices.
  let spare: ChildProcessByStdio<Writable, Readable, Readable> | null = null, warmed = false
  const keyed = new WeakSet<object>() // children started on the API key, not the subscription
  const launch = () => {
    const env = claudeEnv()
    const child = run('claude', ['-p', '--model', model, '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence', '--system-prompt', fillOwner(talkPrompt()), '--tools', ''], { env, stdio: ['pipe', 'pipe', 'pipe'] })
    child.once('close', () => { if (spare === child) spare = null })
    child.once('error', () => { if (spare === child) spare = null })
    child.stdin.on('error', () => {})
    if (env.ANTHROPIC_API_KEY) keyed.add(child)
    return child
  }
  const self: TalkDeps['model'] = {
    warm() { warmed = true; try { spare ??= launch() } catch { /* the next turn starts cold */ } },
    cool() { warmed = false; self.drop!() },
    drop() { spare?.kill('SIGTERM'); spare = null }, // the spare's prompt is out of date; a live call still pre-warms the next one
    start(input, h) {
      if (spare && keyed.has(spare) !== !!claudeEnv().ANTHROPIC_API_KEY) { spare.kill('SIGTERM'); spare = null } // billing switched since it was started
      const child = spare ?? launch()
      spare = null
      let killed = false, finished = false, buf = '', sent = false, handed: { kill(): void } | undefined
      const finish = (ok: boolean) => { if (finished || killed || handed) return; finished = true; clearTimeout(timer); h.end(ok) }
      const timer = setTimeout(() => { child.kill('SIGTERM'); finish(false) }, MODEL_TIMEOUT_MS)
      child.on('error', () => finish(false))
      child.stdin.end(JSON.stringify({ type: 'user', message: { role: 'user', content: fillOwner(input) } }) + '\n')
      if (warmed) { try { spare = launch() } catch { /* the next turn starts cold */ } } // ready for his next turn
      const line = (l: string) => {
        try {
          const j = JSON.parse(l)
          const text = j.type === 'stream_event' && j.event?.type === 'content_block_delta' ? j.event.delta?.text : undefined
          if (typeof text === 'string' && text && !killed) { sent = true; h.text(text) }
          else if (!sent && !killed && !handed && !finished && isLimitEnvelope(j)) {
            // Subscription limit: the same turn again on the API key; a limit on the key goes to Gemini.
            if (!keyed.has(child)) noteClaudeQuota(j.result)
            const f = !keyed.has(child) && process.env.ANTHROPIC_API_KEY ? (markSubLimited(), self.start(input, h)) : fallback(input, h)
            if (f) { handed = f; clearTimeout(timer) }
          }
        } catch { /* not JSON: ignore */ }
      }
      child.stdout.on('data', (b: Buffer) => { buf += b.toString(); const parts = buf.split('\n'); buf = parts.pop()!; parts.forEach(line) })
      let err = '' // the last stderr text: 11-18..22 had 7 error faces with no cause logged
      child.stderr?.on('data', (b: Buffer) => { err = (err + b.toString()).slice(-300) })
      child.on('close', (code) => {
        if (buf) line(buf)
        if (code !== 0 && !killed && !handed) console.warn(`[talk] claude exit ${code}${keyed.has(child) ? ' (api key)' : ''}: ${err.trim().split('\n').at(-1)?.slice(0, 200) ?? ''}`)
        finish(code === 0)
      })
      return { kill() { killed = true; clearTimeout(timer); child.kill('SIGTERM'); handed?.kill() } }
    },
  }
  return self
}

// ElevenLabs streaming PCM (24 kHz) for one clause.
export function elevenVoice(o: { key?: string; voiceId: () => string; model: string; fetch?: typeof fetch }): TalkDeps['voice'] {
  return {
    async *stream(text, signal) {
      if (!o.key) throw new Error('tts: no key')
      const res = await (o.fetch ?? fetch)(`https://api.elevenlabs.io/v1/text-to-speech/${o.voiceId()}/stream/with-timestamps?output_format=pcm_24000`, {
        method: 'POST', headers: { 'xi-api-key': o.key, 'content-type': 'application/json' }, body: JSON.stringify({ text, model_id: o.model }), signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]), // covers the body read too
      })
      if (res.status !== 200 || !res.body) throw new Error(`tts ${res.status}`)
      // Newline-separated JSON, one object per piece of audio; a network chunk can end mid-line.
      const shapes = visemeStream(), text8 = new TextDecoder()
      let buf = '', timed = false
      const read = function* (line: string): Generator<Buffer | VisemeItem> {
        if (!line.trim()) return
        const j = JSON.parse(line) as { audio_base64?: string; alignment?: Alignment | null }
        if (j.alignment) timed = true
        const visemes = j.alignment ? shapes.push(j.alignment) : []
        if (visemes.length) yield { visemes } // before the audio they belong to
        if (j.audio_base64) yield Buffer.from(j.audio_base64, 'base64')
      }
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        const parts = (buf + text8.decode(chunk, { stream: true })).split('\n')
        buf = parts.pop()!
        for (const line of parts) yield* read(line)
      }
      yield* read(buf)
      if (timed) yield { visemes: shapes.end() } // no timings at all: no shapes, the desk keeps its sound-band mouth
    },
  }
}

export type TalkAttach = {
  env: Record<string, string | undefined>
  allowed(req: IncomingMessage): boolean // who may talk: the stack-control rule
  model: TalkDeps['model']
  voice: TalkDeps['voice']
  cap: TalkDeps['cap']
  context: TalkDeps['context']
  laptopRecent?: TalkDeps['laptopRecent']
  laptopHalt?: TalkDeps['laptopHalt']
  lastSaid?: TalkDeps['lastSaid']
  wakeNamed?: (score: number, from: string) => Promise<boolean | null> // from: the phone's address
  act: TalkDeps['act']
  engineer?: TalkDeps['engineer']
  timer?: TalkDeps['timer']
  name?: TalkDeps['name']
  record?: TalkDeps['record']
  recent?: TalkDeps['recent']
  log: TalkDeps['log']
  modelName: string
  card?: TalkDeps['card']
  hooverCard?: TalkDeps['hooverCard']
  look?: TalkDeps['look']
  prepare?: TalkDeps['prepare']
  wake?: TalkDeps['wake']
  quiet?: TalkDeps['quiet']
  voiceMood?: TalkDeps['voiceMood']
  moodText?: TalkDeps['moodText']
  moodSaid?: TalkDeps['moodSaid']
  bubble?: TalkDeps['bubble']
  session?: (open: boolean) => void // a talk socket opened (true) or closed (false), once each
  cook?: TalkDeps['cook']
  russian?: TalkDeps['russian']
  menuCard?: TalkDeps['menuCard']
  screen?: TalkDeps['screen']
  echoCapture?: () => EchoCapture | null // the echo study: this session's mic and playback, or null when off
  fluxUrl?: string // tests only
  clock?: TalkDeps['clock']
}

const realClock: TalkDeps['clock'] = { now: Date.now, after: (ms, fn) => { const h = setTimeout(fn, ms); return () => clearTimeout(h) } }

export function attachTalk(server: { on(ev: 'upgrade', fn: (req: IncomingMessage, sock: Duplex, head: Buffer) => void): unknown }, a: TalkAttach) {
  const wss = new WebSocketServer({ noServer: true })
  server.on('upgrade', (req, sock, head) => {
    if (pathOf(req) !== TALK_PATH) return // other paths are the relay's
    wss.handleUpgrade(req, sock, head, (browser) => {
      browser.on('error', () => {}) // a refusal below returns early: a bad frame after it would stop the Hub
      const key = a.env.DEEPGRAM_API_KEY
      if (!key) return browser.close(1008, 'voice not configured')
      if (!sameOrigin(req) || !a.allowed(req)) { // before Flux opens or anything is spent
        console.error(`talk refused origin=${sameOrigin(req)} login-header=${!!req.headers['tailscale-user-login']}`)
        return browser.close(1008, 'not allowed')
      }
      const dg = new WebSocket(a.fluxUrl ?? fluxUrl(a.russian?.picked?.() === false ? null : lang().spoken), { headers: { Authorization: `Token ${key}` } })
      const pending: Buffer[] = []
      const rec = a.echoCapture?.() ?? null
      const conv = new Conversation({
        flux: { send: (b) => { if (dg.readyState === WebSocket.OPEN) dg.send(b); else pending.push(b) }, close: () => dg.close() },
        client: {
          json: (m) => { if (browser.readyState === WebSocket.OPEN) browser.send(JSON.stringify(m)) },
          audio: (b) => { rec?.out(b); if (browser.readyState === WebSocket.OPEN) browser.send(b, { binary: true }) },
          close: () => browser.close(),
        },
        model: a.model, voice: a.voice, cap: a.cap, context: a.context, laptopRecent: a.laptopRecent, laptopHalt: a.laptopHalt, lastSaid: a.lastSaid, wakeNamed: a.wakeNamed && ((score) => a.wakeNamed!(score, forwardedIp((h) => req.headers[h]?.toString()))), act: a.act, engineer: a.engineer, timer: a.timer, name: a.name, record: a.record, recent: a.recent, log: a.log, modelName: a.modelName, card: a.card, hooverCard: a.hooverCard, menuCard: a.menuCard, screen: a.screen, look: a.look, prepare: a.prepare, wake: a.wake, quiet: a.quiet, voiceMood: a.voiceMood, moodText: a.moodText, moodSaid: a.moodSaid, bubble: a.bubble, cook: a.cook, russian: a.russian, clock: a.clock ?? realClock,
      })
      a.session?.(true)
      let closed = false
      const gone = () => { if (!closed) { closed = true; a.session?.(false) } }
      browser.on('close', gone); dg.on('close', gone); dg.on('error', gone)
      dg.on('open', () => { for (const b of pending.splice(0)) dg.send(b) })
      dg.on('message', (data) => { try { conv.onFlux(JSON.parse(data.toString())) } catch { /* ignore */ } })
      const fail = (e: Error) => { console.error(`talk error ${e.message.split(key).join('[key]')}`); conv.end('error') }
      dg.on('close', () => conv.end('error')); dg.on('error', fail)
      browser.on('message', (data, binary) => {
        const buf = Buffer.isBuffer(data) ? data : Buffer.concat(Array.isArray(data) ? data : [Buffer.from(data)])
        if (binary) { rec?.mic(buf); return conv.onMic(buf) }
        try { conv.onClient(JSON.parse(buf.toString())) } catch { /* ignore */ }
      })
      browser.on('close', () => conv.end('closed', false)); browser.on('error', fail)
    })
  })
}

// RMS of 16-bit little-endian mono PCM, 0-32768.
export function rmsOf(pcm: Buffer): number {
  const n = pcm.length >> 1
  if (!n) return 0
  let sum = 0
  for (let i = 0; i < n; i++) { const s = pcm.readInt16LE(i * 2); sum += s * s }
  return Math.round(Math.sqrt(sum / n))
}
// One turn's mic level: the loudest chunk, the median of the loudest quarter (his speech) and the quietest tenth (the room).
export function levelOf(l: number[]): { peak: number; speech: number; room: number; n: number } {
  const s = [...l].sort((a, b) => a - b)
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))]
  return { peak: s[s.length - 1], speech: at(0.875), room: at(0.05), n: s.length }
}

export const appendTalkLog = (path: string) => (rec: Record<string, unknown>) => {
  try { appendFileSync(path, JSON.stringify({ at: new Date().toISOString(), ...rec }) + '\n') } catch (e) { console.error('talk log failed', e instanceof Error ? e.message : 'error') }
}
