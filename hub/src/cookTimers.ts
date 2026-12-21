import { parseTimer, timerWords } from './deskCards.js'
import { fillTokens } from './cookScale.js'
import { nameKey, words, type Cook, type CookTimer, type Recipe } from './cookSlides.js'

// Cook timers: pure, the clock is always passed in. endsAt and stoppedAt are Hub epoch ms.
export const MAX_RUNNING = 6

// A paused timer keeps its old endsAt, so every "running" or "ringing" read has to leave it out.
const ticking = (c: Cook): CookTimer[] => c.timers.filter((t) => !t.stoppedAt && t.pausedLeft === undefined).sort((a, b) => a.endsAt - b.endsAt)
export const cookRunning = (c: Cook, now: number): CookTimer[] => ticking(c).filter((t) => t.endsAt > now)
export const cookRinging = (c: Cook, now: number): CookTimer[] => ticking(c).filter((t) => t.endsAt <= now)
export const cookPaused = (c: Cook): CookTimer[] => c.timers.filter((t) => !t.stoppedAt && t.pausedLeft !== undefined).sort((a, b) => a.pausedLeft! - b.pausedLeft!)

/** "10 min", "45 sec", "1 min 30", "1 hr", "1 hr 30"; a name already taken gets " (2)", " (3)". */
export function plainName(seconds: number, taken: string[]): string {
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = seconds % 60
  const base = seconds < 60 ? `${seconds} sec` : h === 0 ? (s === 0 ? `${m} min` : `${m} min ${s}`) : m === 0 && s === 0 ? `${h} hr` : `${h} hr ${m}`
  const used = new Set(taken.map((x) => x.toLowerCase()))
  if (!used.has(base.toLowerCase())) return base
  for (let n = 2; ; n++) if (!used.has(`${base} (${n})`.toLowerCase())) return `${base} (${n})`
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const which = (ts: CookTimer[]) => `Which one: ${ts.map((t) => t.name).join(' or ')}?`

/** The timers he named. exact: the name must match whole (the buttons). */
const named = (ts: CookTimer[], name: string, exact: boolean): CookTimer[] => {
  const want = words(name), secs = exact ? null : parseTimer(`${name} timer`) // "the ten minute timer" is the "10 min" chip
  return ts.filter((t) => (exact ? same(t.name, name) : want.length > 0 && want.every((w) => words(t.name).includes(w)) || nameKey(t.name) === nameKey(name) || (secs !== null && t.seconds === secs)))
}

export function startTimer(c: Cook, t: { name: string; seconds: number; slide: number | null }, now: number): { cook: Cook; line: string } {
  const held = cookPaused(c).find((x) => same(x.name, t.name))
  if (held) return { cook: c, line: `${held.name} is paused. Say resume.` }
  const running = cookRunning(c, now)
  const dup = running.find((x) => same(x.name, t.name))
  if (dup) return { cook: c, line: `${dup.name} is already running. ${timerWords(Math.ceil((dup.endsAt - now) / 1000))} left.` }
  if (running.length >= MAX_RUNNING) return { cook: c, line: "That's six timers already. Stop one first." }
  const timers = [...c.timers.filter((x) => !same(x.name, t.name)), { name: t.name, endsAt: now + t.seconds * 1000, seconds: t.seconds, slide: t.slide }]
  return { cook: { ...c, timers }, line: `${t.name} timer set for ${timerWords(t.seconds)}.` }
}

/** Stop a ringing timer, or cancel a running one. name null: whichever is clear. exact: the name must match whole (the buttons). */
export function stopTimer(c: Cook, name: string | null, now: number, exact = false): { cook: Cook; line: string } {
  const act = (t: CookTimer): { cook: Cook; line: string } =>
    t.pausedLeft === undefined && t.endsAt <= now
      ? { cook: { ...c, timers: c.timers.map((x) => (x === t ? { ...x, stoppedAt: now } : x)) }, line: `${t.name} stopped.` }
      : { cook: { ...c, timers: c.timers.filter((x) => x !== t) }, line: `${t.name} timer cancelled.` }
  if (name === null) {
    const ring = cookRinging(c, now)
    if (ring.length) return act(ring[0])
    const on = [...cookRunning(c, now), ...cookPaused(c)]
    if (on.length === 1) return act(on[0])
    return { cook: c, line: on.length ? which(on) : 'No timer is running.' }
  }
  const hits = named(c.timers.filter((t) => !t.stoppedAt), name, exact)
  if (hits.length === 1) return act(hits[0])
  return { cook: c, line: hits.length ? which(hits) : `There's no ${name} timer.` }
}

/** The one timer a pause or resume means, or the line that says why there is none. `can`: it applies to these; `other`: already that way. */
function choose(name: string | null, exact: boolean, can: CookTimer[], other: CookTimer[], none: string, already: (t: CookTimer) => string): CookTimer | string {
  if (name === null) return can.length === 1 ? can[0] : can.length ? which(can) : other.length === 1 ? already(other[0]) : none
  const hits = named(can, name, exact)
  if (hits.length) return hits.length === 1 ? hits[0] : which(hits)
  const off = named(other, name, exact)
  return off.length ? already(off[0]) : `There's no ${name} timer.`
}
const swap = (c: Cook, a: CookTimer, b: CookTimer): Cook => ({ ...c, timers: c.timers.map((x) => (x === a ? b : x)) })
const left = (ms: number) => `${timerWords(Math.ceil(ms / 1000))} left.`

/** A ringing timer is left alone: only a running one pauses. */
export function pauseTimer(c: Cook, name: string | null, now: number, exact = false): { cook: Cook; line: string } {
  const ring = cookRinging(c, now), rang = name === null ? (cookRunning(c, now).length ? [] : ring) : named(ring, name, exact)
  if (rang.length) return { cook: c, line: `${rang[0].name} is ringing. Say stop.` }
  const t = choose(name, exact, cookRunning(c, now), cookPaused(c), 'No timer is running.', (x) => `${x.name} is already paused.`)
  if (typeof t === 'string') return { cook: c, line: t }
  const ms = t.endsAt - now
  return { cook: swap(c, t, { ...t, pausedLeft: ms }), line: `${t.name} paused, ${left(ms)}` }
}

export function resumeTimer(c: Cook, name: string | null, now: number, exact = false): { cook: Cook; line: string } {
  const t = choose(name, exact, cookPaused(c), cookRunning(c, now), 'Nothing is paused.', () => 'Nothing is paused.')
  if (typeof t === 'string') return { cook: c, line: t }
  if (cookRunning(c, now).length >= MAX_RUNNING) return { cook: c, line: "That's six timers already. Stop one first." }
  const { pausedLeft, ...rest } = t
  return { cook: swap(c, t, { ...rest, endsAt: now + pausedLeft! }), line: `${t.name} going again, ${left(pausedLeft!)}` }
}

/** " Rice has 45 seconds left." for each running timer in its last minute. */
export function soonLine(c: Cook, now: number): string {
  return cookRunning(c, now).filter((t) => t.endsAt - now <= 60_000).map((t) => ` ${t.name} has ${Math.ceil((t.endsAt - now) / 1000)} seconds left.`).join('')
}

/** The first slide after the one that started this timer, skipping slides done while it runs. */
export function timerNext(r: Recipe, t: CookTimer): string | null {
  if (t.slide === null) return null
  const text = r.slides.slice(t.slide + 1).find((s) => s.during?.toLowerCase() !== t.name.toLowerCase())?.text
  return text ? fillTokens(text, r.ingredients) : null
}
