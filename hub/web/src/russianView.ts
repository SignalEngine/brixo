import type { RuProgress, RuState, RuWord } from './types'

import { pageLang } from './learnView'
/** What the card view needs to draw the say-it drill (the container in RussianCard.tsx owns the state). */
export type DrillWord = { text: string; sounds: string; state: RuWord['state'] | null }
export interface DrillUi {
  on: boolean // false = today's plain flow
  note: string | null // one line for the plain flow (mic off, blocked, daily limit)
  mic: 'idle' | 'rec' | 'checking'
  left: number
  msg: string | null
  words: RuWord[] | null // the latest whole-phrase result (null before the first try)
  stage: 'start' | 'build' | 'row'
  step: { n: number; of: number; words: DrillWord[]; misses: number; passed: boolean } | null
  dots: number
  resets: number
  grade: 'good' | 'again' | null // TEST mode only
  flipped: boolean // "It heard me wrong" was tapped; the next mic result clears it
  count: number
  limit: number
  hands?: boolean // one tap starts a listening session (false = tap on, tap off)
  listening?: boolean; checking?: boolean
  missed?: boolean // the latest result was a miss
  revealed?: boolean // Show answer was tapped: the card is graded Missed whatever the drill does
  practice?: { n: number; of: number } | null // set in a practice round: the schedule is not changed (the round line is its counter)
  onMic(): void; onSlow(): void; onFlip(): void; onMove(): void; onEnough(): void; onNext(): void
}

export const DOTS = 5
/** Build-up steps: the last word first, then the last two, ... then the whole phrase (word index to start from). */
export const stepsFor = (n: number): number[] => Array.from({ length: n }, (_, i) => n - 1 - i)
export const passes = (ws: { state: string }[]): boolean => ws.length > 0 && ws.every((w) => w.state !== 'miss')
export const gradeOf = (ws: { state: string }[]): 'good' | 'again' => (ws.some((w) => w.state === 'miss') ? 'again' : 'good')
export const PRACTICE_LINE = 'Practice only. Your schedule is not changed.'
export const ROUND = 5
export const PRACTICE_ONLY = 'Practice only. Your review dates stay the same.'

// ---- the short round (plan ru-short-round-2026-11-26) ----
export type Round = { kind: 'due' | 'practice'; of: number; done: number; ids?: number[]; reminder: boolean } // ids = the cards a due round has counted (done = ids.length); reminder = started by the practice reminder (or "Another 2 min" after it)
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const ROUND_KEY = 'ru-round'
/** Only reminder rounds are stored, so a stored round is always one. */
export function readRound(store?: Store): Round | null {
  try {
    const r = JSON.parse((store ?? sessionStorage).getItem(ROUND_KEY) ?? 'null')
    if (!r || !Number.isInteger(r.of) || !Number.isInteger(r.done)) return null
    if (r.kind === 'practice') return r.done < r.of ? { kind: r.kind, of: r.of, done: r.done, reminder: true } : null
    const ids = r.ids
    return r.kind === 'due' && r.of > 0 && Array.isArray(ids) && ids.every(Number.isInteger) && ids.length === r.done && r.done < ROUND ? { kind: r.kind, of: r.of, done: r.done, ids, reminder: true } : null
  } catch { return null }
}
export function writeRound(r: Round | null, store?: Store): void {
  try {
    const s = store ?? sessionStorage
    if (r) s.setItem(ROUND_KEY, JSON.stringify({ kind: r.kind, of: r.of, done: r.done, ids: r.ids }))
    else s.removeItem(ROUND_KEY)
  } catch { /* private mode: a reload drops the round */ }
}
let asked = false // a ?round=1 landing waits here until the Russian page has its cards
export function askReminderRound(store?: Store): void { asked = true; writeRound(null, store) }
export function takeReminderRound(): boolean { const a = asked; asked = false; return a }
/** The round a reminder (or "Another 2 min") starts. of 0 = nothing to do: the end screen. */
export function startReminderRound(s: RuState): Round {
  if (s.next) return { kind: 'due', of: Math.min(ROUND, s.progress.due + s.progress.newLeft), done: 0, ids: [], reminder: true }
  const of = Math.min(s.practice.count, ROUND)
  return { kind: of > 0 ? 'practice' : 'due', of, done: 0, reminder: true }
}
/** A card left the round (graded, or Too hard). A due round counts a card id once; a new card's intro never calls this. */
export function countCard(r: Round, id: number): Round {
  if (r.kind === 'practice') return { ...r, done: r.done + 1 }
  const ids = r.ids ?? []
  return ids.includes(id) ? r : { ...r, ids: [...ids, id], done: ids.length + 1 }
}
export const roundRunning = (r: Round, s: RuState): boolean => (r.kind === 'due' ? r.of > 0 && r.done < ROUND && !!s.next : r.done < r.of && !!s.practice.card)
// A Missed card can come back after all <of> cards are counted: n stops at <of>.
export const roundLine = (r: Round): string => `This round: ${Math.min(r.done + 1, r.of)} of ${r.of} · about ${r.of >= 3 ? 2 : 1} min`

export const gradeLine = (g: 'good' | 'again'): string => (g === 'again' ? 'Counts as Missed. It comes back today.' : 'Counts as Got it. It comes back later.')
export const DIDNT = "Didn't catch that. Hold the phone closer and try again."
export const CHECK_FAILED = "Couldn't check that. Try again."
export const MIC_BLOCKED = (intro: boolean, shown = false) => `The mic is blocked. Allow the microphone for Brixo (or Chrome) in your phone's app settings. For now, ${shown ? 'tap Missed or Got it' : intro ? 'tap Next' : 'use Show answer'}.`
// ---- hands-free (plan ru-handsfree-2026-11-26) ----
export const LISTENING = 'Listening… tap to stop'
export const TAP_ONCE = 'Tap once. Say it, pause, say it again.'
export const SAY_PAUSE = 'Say it, pause, say it again.'
export const SAY_AGAIN = 'Say it again'
export const DIDNT_HANDS = "Didn't catch that. Say it again."
export const QUIET_STOP = 'Stopped listening. Tap the mic to go on.'
export const REVEALED_LINE = 'Counted as missed. Now say it 5 times in a row.'
export const dailyNote = (limit: number) => `Mic drill done for today (${limit} cards). The rest are plain cards. It comes back tomorrow.`

/** The one verdict line and the one main key for the current drill state. */
export function verdictOf(d: DrillUi): { line: string | null; mic: string; next: boolean; dots: boolean; afterParts: boolean } {
  const idle = d.mic === 'idle'
  const ws = d.words
  const miss = (ws ?? []).filter((w) => w.state === 'miss').map((w) => w.text).join(' ')
  let line: string | null = null, mic = ws ? 'Say it again' : `Say it in ${pageLang().spoken}`, next = false, quiet = false, afterParts = false
  if (d.flipped) { line = '✓ Counted as right.'; next = true }
  else if (ws && d.stage === 'build' && d.step) {
    const part = d.step.words.map((w) => w.text).join(' ')
    line = d.step.passed ? '✓ Good' : d.step.n === 1 && !d.step.misses ? `Say “${miss}” again. Start with just: ${part}` : `Now say just: ${part}`
    mic = 'Say this part'
  } else if (ws && d.stage === 'row') {
    // shortcut: "after the build parts" is read as a start miss on 2+ words with one right and no reset; a flip during the build hides it (only the wording and dots differ). Store a flag if that matters.
    const afterBuild = d.dots === 1 && !d.resets && d.grade === 'again' && ws.length > 1 && !miss
    const firstRight = d.dots === 0 && !d.resets && !miss
    if (d.dots >= DOTS) { line = '✓ 5 in a row. Done.'; next = true }
    else if (d.practice && (firstRight || afterBuild)) { line = '✓ Right!'; quiet = !d.msg }
    else if (miss) line = ws.length === 1 ? `No dot. Say “${miss}” again.` : `No dot. Say the whole phrase again. Fix the red word${ws.filter((w) => w.state === 'miss').length > 1 ? 's' : ''}.` // before the dot lines: a miss keeps its dots
    else if (d.dots > 0) line = '✓ Right! Say it again'
    else if (firstRight) line = '✓ Right! Now 5 in a row.'
  }
  if (d.practice && ws && !miss) next = true // a practice round: a passing whole phrase is enough
  if (d.hands) {
    if (!d.flipped && d.dots < DOTS) {
      if (d.msg) line = d.msg === SAY_AGAIN && line ? line : d.msg // keep '✓ Right! Say it again' (finish review: approved verdict shows the tick)
      else if (!ws) line = d.listening ? SAY_PAUSE : TAP_ONCE
    }
    if (d.msg === CHECK_FAILED || d.msg === DIDNT_HANDS) next = false
    return { line, mic: d.listening ? LISTENING : ws ? 'Again' : `Say it in ${pageLang().spoken}`, next: next && !d.listening, dots: true, afterParts }
  }
  if (d.msg) { line = d.msg; mic = 'Say it again'; next = false }
  if (d.mic === 'rec') mic = `Stop · ${d.left} s`
  if (d.mic === 'checking') mic = 'Checking…'
  return { line, mic, next: next && idle, dots: !!ws && d.stage === 'row' && !(quiet && idle), afterParts }
}

export const londonDay = (d = new Date()): string => d.toLocaleDateString('en-CA', { timeZone: 'Europe/London' })
/** Card ids that had their first mic try today (the localStorage value). */
export const drilledIds = (raw: string | null): number[] => { try { const v = JSON.parse(raw ?? '[]'); return Array.isArray(v) ? v.filter(Number.isInteger) : [] } catch { return [] } }


const plural = (n: number, one: string) => (n === 1 ? `1 ${one}` : `${n} ${one}s`)
// 40 s per distinct card: measured 29 Nov, 22 cards incl. retries = 14 min
export const progressMinutes = (p: RuProgress): number => Math.ceil(((p.due + p.newLeft) * 40) / 60)

/** "12 to review · 3 new · about 10 min · 3 days in a row · 86% right (30 days)". A zero count or an unknown stat is left out; a known recall shows even at 0% (true data). */
export function progressLine(p: RuProgress): string {
  const min = progressMinutes(p)
  const parts = [p.due > 0 && `${p.due} to review`, p.newLeft > 0 && `${p.newLeft} new`, min > 0 && `about ${min} min`, p.streak > 0 && `${plural(p.streak, 'day')} in a row`, p.recall !== null && `${p.recall}% right (30 days)`]
  const line = parts.filter(Boolean).join(' · ')
  return line ? line.charAt(0).toUpperCase() + line.slice(1) : 'Nothing left today'
}

const day = (iso: string) => iso.slice(0, 10)
export function dueText(dueAt: string | null, now: number): string {
  if (!dueAt) return 'due today'
  const n = Math.round((Date.parse(day(dueAt) + 'T12:00:00Z') - Date.parse(day(new Date(now).toISOString()) + 'T12:00:00Z')) / 864e5)
  return n <= 0 ? 'due today' : n === 1 ? 'due tomorrow' : `due in ${n} days`
}

/** "10 Dec" in London time. */
export function backOn(iso: string): string {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/London', day: 'numeric', month: 'short' }).formatToParts(new Date(iso))
  return `${p.find((x) => x.type === 'day')!.value} ${p.find((x) => x.type === 'month')!.value}`
}

export const hintFor = (kind: string): string => (kind === 'letter' ? 'What sound? Think of its word, then tap Show answer.' : `Say it in ${pageLang().spoken}, out loud.`)

/** A story in runs: a run of CAPITAL words (two letters or more each) is one caps part. */
/** The story in runs: the keyword (CAPS) and the English meaning (written [in brackets], shown in CAPS). */
export function storyParts(story: string): { text: string; caps: boolean; meaning: boolean }[] {
  return story.split(/\[([^\]]+)\]/).flatMap((seg, j) => j % 2
    ? [{ text: seg.toUpperCase(), caps: false, meaning: true }]
    : seg.split(/(\b[A-Z][A-Z][A-Z'-]*(?: [A-Z][A-Z][A-Z'-]*)*)/).map((text, i) => ({ text, caps: i % 2 === 1, meaning: false }))).filter((p) => p.text)
}
/** The Russian in runs: a vowel with its stress mark, or ё, is a stress part. */
export function stressParts(ru: string): { text: string; stress: boolean }[] {
  return ru.split(/([а-яёА-ЯЁ]\u0301|[ёЁ])/).map((text, i) => ({ text, stress: i % 2 === 1 })).filter((p) => p.text)
}
/** After a New story tap: 'done' once the story text changed, 'wait' while it is being made, 'failed' when the work ended with the old story. */
export function renewOutcome(before: string | null, card: { mem: { story: string } | null; memBusy: 'story' | 'picture' | null }): 'done' | 'wait' | 'failed' {
  if ((card.mem?.story ?? null) !== before) return 'done'
  return card.memBusy === null ? 'failed' : 'wait'
}
