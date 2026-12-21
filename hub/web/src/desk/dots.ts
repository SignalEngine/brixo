// Join the Dots on the desk robot: a pen trail game (Trail Making Test part B). 25 circles, 1-13 and A-L; he draws one line 1-A-2-B-3-C...
// as fast as he can. A wrong circle is an error: the line goes back to the last right circle and the clock keeps running. The phone owns
// the game's life (desk-app DotsGame.kt: start, stop, idle, best, again); this page makes the layout, reads the pen and keeps the clock.
import type { Look, Mood } from './faceState'

export const DOTS = { N: 25, PRACTICE_N: 8, CAP_MS: 300_000, R_MIN: 23, R_MAX: 34, R_CELL: 0.23, GAP: 0.4, MARGIN: 0.35, CORE: 0.6, EDGE: 2, STEP_MIN: 0.8, STEP_MAX: 2.6, STEP_MEAN: 5 / 3, BAND: 0.05, TRIES: 200, FALLBACK: 5, ATTEMPTS: 200, TRAIL_STEP: 2, WRONG_MS: 1200, COUNT_MS: 4000, TOUCH_MS: 5000, PEN_NEAR_MS: 500, PRACTICE_SALT: 0x5bd1e995 } as const
export const dotsLabel = (i: number): string => (i % 2 === 0 ? String(i / 2 + 1) : 'ABCDEFGHIJKL'[(i - 1) / 2])
export const mulberry32 = (a: number) => () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }

// The board's size in px for a screen: the same sums as .desk-dots-board in desk.css. Change both together.
export function dotsBox(vw: number, vh: number): { w: number; h: number } {
  const gu = Math.min(Math.min(vw, vh) / 100, (0.885 * vh) / 100)
  return vw > vh ? { w: vw - 46 * gu, h: vh - 4 * gu } : { w: vw - 4 * gu, h: vh - 24 * gu }
}
export type Pt = { x: number; y: number }
// cell: the side of the square each of the 25 circles would have to itself. r: a circle's radius in px (a whole number, 23 at least = 46 px wide).
export type DotsGeom = { w: number; h: number; cell: number; r: number }
export function dotsGeom(w: number, h: number): DotsGeom {
  const cell = Math.sqrt((w * h) / DOTS.N)
  return { w, h, cell, r: Math.min(DOTS.R_MAX, Math.max(DOTS.R_MIN, Math.round(DOTS.R_CELL * cell))) }
}
export const segDist = (p: Pt, a: Pt, b: Pt): number => {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}
// len: the path's length in cells. tries: the attempt that worked.
export type DotsLayout = { n: number; seed: number; g: DotsGeom; pts: Pt[]; len: number; tries: number }

// A fair trail of n circles, the same for the same (w, h, n, seed). A walk: each circle is put a chosen step from the one before it, and kept only when
// (b) it is at least a gap from every circle, (c) it is clear of every earlier line, (d) the new line is clear of every earlier circle.
// Each step aims at what is left of the path's fixed length, so every layout is as long as every other. null: no fair layout fits.
export function dotsLayout(w: number, h: number, n: number, seed: number): DotsLayout | null {
  const g = dotsGeom(w, h), rand = mulberry32(seed)
  const inset = g.r + DOTS.EDGE, dMin = (2 + DOTS.GAP) * g.r, clear = (1 + DOTS.MARGIN) * g.r
  const lo = DOTS.STEP_MIN * g.cell, hi = DOTS.STEP_MAX * g.cell, target = (n - 1) * DOTS.STEP_MEAN * g.cell
  if (w < 2 * inset + 1 || h < 2 * inset + 1) return null
  for (let attempt = 1; attempt <= DOTS.ATTEMPTS; attempt++) {
    const pts: Pt[] = [{ x: inset + rand() * (w - 2 * inset), y: inset + rand() * (h - 2 * inset) }]
    let used = 0
    while (pts.length < n) {
      const prev = pts[pts.length - 1], left = n - pts.length
      const base = Math.max(lo, Math.min(hi, (target - used) / left))
      let placed = false
      for (let t = 0; t < DOTS.TRIES && !placed; t++) {
        const len = left === 1 ? base : Math.max(lo, Math.min(hi, base * (0.5 + rand())))
        const ang = rand() * 2 * Math.PI
        const p = { x: prev.x + len * Math.cos(ang), y: prev.y + len * Math.sin(ang) }
        if (p.x < inset || p.x > w - inset || p.y < inset || p.y > h - inset) continue
        let ok = true
        for (let j = 0; ok && j < pts.length; j++) {
          if (Math.hypot(p.x - pts[j].x, p.y - pts[j].y) < dMin) ok = false
          else if (j < pts.length - 1 && segDist(p, pts[j], pts[j + 1]) < clear) ok = false
          else if (j < pts.length - 1 && segDist(pts[j], prev, p) < clear) ok = false
        }
        if (ok) { pts.push(p); used += len; placed = true }
      }
      if (!placed) break
    }
    if (pts.length === n && Math.abs(used - target) <= DOTS.BAND * target) return { n, seed, g, pts, len: used / g.cell, tries: attempt }
  }
  return null
}

export type DotsPhase = 'ready' | 'practice' | 'count' | 'armed' | 'playing' | 'done'
// One row for Hub's log. start: a trail was laid out (fail: none would fit). join / error: i = the circle entered, want = the one that was next,
// t = ms since the trail's first join, x y = the stroke point, d = its distance from the wanted circle's middle (join: rounded down, error: up).
export type DotsRow =
  | { k: 'start'; r: number; seed: number; w: number; h: number; n: number; practice?: true; fail?: true }
  | { k: 'join' | 'error'; i: number; want: number; t: number; x: number; y: number; d: number; r: number; practice?: true }
export type DotsResult = { ms: number; errors: number; n: number }   // n: circles joined (25 = finished; fewer = stopped at 300 s)
// lay: the trail on screen. joined: circles joined; the next is index joined. live: the stroke now down is on the line. last: its last sample.
// ink: the kept line, one flat [x, y, ...] per joined stretch. tail: the stretch since the last join. wrongI: the wrong circle now red (-1 none).
// nudge: "Draw from 5" is showing. sec: whole seconds on the clock. auto: thumbs-up again (no ready, no practice).
export type DotsRun = { phase: DotsPhase; auto: boolean; seed: number; lay: DotsLayout | null; joined: number; live: boolean; last: Pt | null; ink: number[][]; tail: number[]; errors: number; t0: number | null; sec: number; wrongI: number; wrongAt: number; nudge: boolean; nudgeAt: number; countAt: number; result: DotsResult | null }
export type DotsStep = { rows: DotsRow[]; draw: boolean; over: DotsResult | null }


export const newDots = (o?: { auto?: boolean; seed?: number }): DotsRun => ({
  phase: 'ready', auto: o?.auto === true, seed: ((o?.seed ?? 1) >>> 0) || 1, lay: null, joined: 0, live: false, last: null, ink: [], tail: [], errors: 0, t0: null, sec: 0,
  wrongI: -1, wrongAt: 0, nudge: false, nudgeAt: 0, countAt: 0, result: null,
})
export function dotsBegin(run: DotsRun, w: number, h: number, practice: boolean): DotsRow {
  w = Math.floor(w); h = Math.floor(h) // whole px, so the start row's w, h + seed rebuild this exact layout (review P2)
  const n = practice ? DOTS.PRACTICE_N : DOTS.N
  const seed = practice ? (run.seed ^ DOTS.PRACTICE_SALT) >>> 0 : run.seed
  // brain 2026-11-23: a seed with no fair layout tries the next seeds (up to FALLBACK more); the row logs the seed that was used
  let lay: DotsLayout | null = null
  for (let k = 0; k <= DOTS.FALLBACK && !lay; k++) lay = dotsLayout(w, h, n, (seed + k) >>> 0)
  Object.assign(run, { joined: 0, live: false, last: null, ink: [], tail: [], errors: 0, t0: null, sec: 0, wrongI: -1, nudge: false, result: null, lay })
  if (lay) run.phase = practice ? 'practice' : 'armed'
  return { k: 'start', r: lay ? lay.g.r : dotsGeom(w, h).r, seed: lay ? lay.seed : seed, w, h, n, ...(practice ? { practice: true as const } : {}), ...(lay ? {} : { fail: true as const }) }
}

export function enterT(a: Pt, b: Pt, c: Pt, r: number): number | null {
  const fx = a.x - c.x, fy = a.y - c.y
  if (fx * fx + fy * fy <= r * r) return 0
  const dx = b.x - a.x, dy = b.y - a.y, A = dx * dx + dy * dy
  if (A === 0) return null
  const B = 2 * (fx * dx + fy * dy), disc = B * B - 4 * A * (fx * fx + fy * fy - r * r)
  if (disc < 0) return null
  const s = (-B - Math.sqrt(disc)) / (2 * A)
  return s >= 0 && s <= 1 ? s : null
}

const at = (a: Pt, b: Pt, s: number): Pt => ({ x: a.x + s * (b.x - a.x), y: a.y + s * (b.y - a.y) })
function cap(run: DotsRun): DotsResult { run.phase = 'done'; run.live = false; run.tail = []; run.result = { ms: DOTS.CAP_MS, errors: run.errors, n: run.joined }; return run.result }
function feed(run: DotsRun, x: number, y: number, t: number): DotsStep {
  const out: DotsStep = { rows: [], draw: false, over: null }, L = run.lay
  if (!L || (run.phase !== 'practice' && run.phase !== 'armed' && run.phase !== 'playing')) return out
  if (run.phase === 'playing' && run.t0 !== null && t - run.t0 >= DOTS.CAP_MS) { out.over = cap(run); out.draw = true; return out }
  const practice = run.phase === 'practice', r = L.g.r, core = DOTS.CORE * r, b = { x, y }
  let a = run.last ?? b   // a stroke's first sample is a segment of no length
  run.last = b
  const row = (k: 'join' | 'error', i: number, p: Pt): DotsRow => {
    const c = L.pts[run.joined], d = Math.hypot(p.x - c.x, p.y - c.y)
    return { k, i, want: run.joined, t: Math.min(999_999, Math.max(0, Math.round(t - (run.t0 ?? t)))), x: Math.round(p.x), y: Math.round(p.y), d: k === 'join' ? Math.floor(d) : Math.ceil(d), r, ...(practice ? { practice: true as const } : {}) }
  }
  for (let guard = 0; guard <= L.n && run.joined < L.n; guard++) {
    const next = L.pts[run.joined]
    if (!run.live) {
      // off the line: only circle 1 (nothing joined yet) or the last joined circle puts the stroke on it
      const s = enterT(a, b, run.joined === 0 ? next : L.pts[run.joined - 1], r)
      if (s === null) {
        // a stroke that goes into a circle it cannot join gets one line of help, never an error
        if (run.joined > 0 && !run.nudge && L.pts.some((c, k) => k >= run.joined && Math.hypot(b.x - c.x, b.y - c.y) <= r)) { run.nudge = true; run.nudgeAt = t; out.draw = true }
        break
      }
      a = at(a, b, s); run.live = true; run.nudge = false; run.tail = [a.x, a.y]; out.draw = true
      if (run.joined > 0) continue
      // nothing joined yet: touching circle 1 joins it (below), and in the real trail starts the clock
    } else {
      // on the line: what does the rest of this segment enter first, the next circle or the core of a wrong one? The next circle wins a tie.
      const sn = enterT(a, b, next, r)
      let sw: number | null = null, wi = -1
      for (let k = run.joined + 1; k < L.n; k++) { const s = enterT(a, b, L.pts[k], core); if (s !== null && (sw === null || s < sw)) { sw = s; wi = k } }
      if (sn === null || (sw !== null && sw < sn)) {
        if (sw === null) break
        out.rows.push(row('error', wi, at(a, b, sw)))
        run.errors++; run.live = false; run.tail = []; run.wrongI = wi; run.wrongAt = t; run.nudge = false; out.draw = true
        break
      }
      a = at(a, b, sn)
    }
    if (run.t0 === null) { run.t0 = t; if (run.phase === 'armed') run.phase = 'playing' }
    out.rows.push(row('join', run.joined, a))
    run.tail.push(a.x, a.y)
    if (run.joined > 0) run.ink.push(run.tail)
    run.tail = [a.x, a.y]
    run.joined++; run.wrongI = -1; out.draw = true
    if (run.joined === L.n) {
      run.live = false; run.tail = []
      if (practice) { run.phase = 'count'; run.countAt = t }
      else { run.phase = 'done'; run.result = { ms: Math.max(1, Math.min(DOTS.CAP_MS, Math.round(t - run.t0))), errors: run.errors, n: L.n }; out.over = run.result }
    }
  }
  if (run.live) { const m = run.tail.length; if (m < 2 || Math.hypot(b.x - run.tail[m - 2], b.y - run.tail[m - 1]) >= DOTS.TRAIL_STEP) run.tail.push(b.x, b.y) }
  return out
}

export function dotsDown(run: DotsRun, x: number, y: number, t: number): DotsStep {
  run.last = null
  const out = feed(run, x, y, t)
  if ((run.phase === 'practice' || run.phase === 'armed' || run.phase === 'playing') && !run.live && !run.nudge) { run.nudge = true; run.nudgeAt = t; out.draw = true }
  return out
}
export const dotsMove = (run: DotsRun, x: number, y: number, t: number): DotsStep => feed(run, x, y, t)
export function dotsUp(run: DotsRun): boolean {
  run.last = null
  if (!run.live) return false
  run.live = false; run.tail = []
  return true
}
export function dotsTick(run: DotsRun, now: number): { draw: boolean; over: DotsResult | null; begin: boolean } {
  let draw = false, over: DotsResult | null = null
  if (run.phase === 'playing' && run.t0 !== null) {
    if (now - run.t0 >= DOTS.CAP_MS) { over = cap(run); draw = true }
    else { const s = Math.floor((now - run.t0) / 1000); if (s !== run.sec) { run.sec = s; draw = true } }
  }
  if (run.wrongI >= 0 && now - run.wrongAt >= DOTS.WRONG_MS) { run.wrongI = -1; draw = true }
  if (run.nudge && now - run.nudgeAt >= DOTS.WRONG_MS) { run.nudge = false; draw = true }
  return { draw, over, begin: run.phase === 'count' && now - run.countAt >= DOTS.COUNT_MS }
}

export type DotsPointer = { id: number; type: string; button: number; buttons: number; t: number }
export type DotsInput = { active: number | null; penAt: number }
export const newInput = (): DotsInput => ({ active: null, penAt: -Infinity })
export function dotsPointer(inp: DotsInput, kind: 'down' | 'move' | 'up' | 'cancel', p: DotsPointer): 'down' | 'swap' | 'move' | 'up' | null {
  if (p.type === 'pen') inp.penAt = p.t
  if (kind === 'down') {
    if (p.button !== 0 || (p.buttons & 1) !== 1) return null
    if (p.type === 'pen') { const swap = inp.active !== null && inp.active !== p.id; inp.active = p.id; return swap ? 'swap' : 'down' }
    if (inp.active !== null || p.t - inp.penAt < DOTS.PEN_NEAR_MS) return null
    inp.active = p.id
    return 'down'
  }
  if (kind === 'move') return p.id === inp.active && (p.buttons & 1) === 1 ? 'move' : null
  if (p.id !== inp.active) return null
  inp.active = null
  return 'up'
}

// ---- The phone's picture on the page.
export type DotsState = 'play' | 'over' | 'cancelled'
export type DotsView = { game: 'dots'; state: DotsState; g: number; best: number; ms: number; errors: number; n: number; isNew: boolean; why: string | null; by: string | null; at: number; sticky?: boolean; pv?: DotsRun }
const STATES: readonly DotsState[] = ['play', 'over', 'cancelled']
// How long each picture may stay with no newer event (the phone's own limits: 30 s with no touch, 10 s the result, 2.5 s the stop).
export const DOTS_HOLD_MS: Record<DotsState, number> = { play: 35_000, over: 12_000, cancelled: 3000 }
export const isDots = (v: unknown): v is DotsView => !!v && typeof v === 'object' && (v as { game?: unknown }).game === 'dots'
export const dotsAlive = (v: DotsView, now: number): boolean => v.sticky === true || now - v.at < DOTS_HOLD_MS[v.state]

// The picture after one Join the Dots event. Junk: the picture stays. 'off': no game (another game's picture stays). 'round' draws nothing.
export function dotsView<T>(prev: T | null, ev: unknown, now: number): T | DotsView | null {
  const e = ev as Record<string, unknown> | null
  if (!e || typeof e !== 'object' || e.game !== 'dots') return prev
  if (e.state === 'off') return isDots(prev) ? null : prev
  if (!STATES.includes(e.state as DotsState)) return prev
  const state = e.state as DotsState
  const ok = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max
  const int = (v: unknown, max: number) => (ok(v, 0, max) ? (v as number) : 0)
  if (state === 'over' && !(ok(e.ms, 1, 300_000) && ok(e.errors, 0, 999) && ok(e.n, 1, 25))) return prev
  const over = state === 'over'
  return {
    game: 'dots', state, g: int(e.g, 1_000_000), best: int(e.best, 300_000), ms: over ? (e.ms as number) : 0, errors: over ? (e.errors as number) : 0, n: over ? (e.n as number) : 0,
    isNew: over && e.new === true, why: state === 'cancelled' && typeof e.why === 'string' ? e.why : null,
    by: typeof e.by === 'string' && ['menu', 'voice', 'again'].includes(e.by) ? e.by : null, at: now,
  }
}
// Open eyes only (the rps rule): calm while he plays; the plain face when the game stopped.
export const dotsMood = (v: DotsView): Mood | Look | undefined => (v.state === 'cancelled' ? undefined : 'calm')
export const dotsSecs = (ms: number): string => (ms / 1000).toFixed(1) + ' s'
export const dotsClock = (sec: number): string => Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0')
// An SVG path: one 'M x y L x y ...' per stretch.
export const dotsInk = (ink: number[][]): string =>
  ink.map((st) => { let d = ''; for (let i = 0; i + 1 < st.length; i += 2) d += (i === 0 ? 'M' : ' L') + st[i].toFixed(1) + ' ' + st[i + 1].toFixed(1); return d }).join(' ')

const WHY: Record<string, string> = { idle: 'No touch for a while', camera: 'My camera is off' }
const errLine = (n: number) => (n === 0 ? 'No errors' : n === 1 ? '1 error' : n + ' errors')
const secsSay = (ms: number) => (ms / 1000).toFixed(1) + ' seconds'
// The panel's words, every line at most 20 characters. big: the one thing to look at; lines: under it; small: a muted line; status and hint: the board's two lines.
export type DotsText = { big: string; lines: string[]; small: string; say: string; status: string; hint: string }
export function dotsText(v: DotsView, run: DotsRun): DotsText {
  const none: DotsText = { big: '', lines: [], small: '', say: '', status: '', hint: '' }
  if (v.state === 'over') {
    if (v.n === DOTS.N) {
      return { ...none, big: dotsSecs(v.ms), lines: [errLine(v.errors), `Best ${dotsSecs(v.best)}`, ...(v.isNew ? ['New best'] : [])], small: 'Thumbs up: again',
        say: `Your time: ${secsSay(v.ms)}. ${errLine(v.errors)}. Best ${secsSay(v.best)}.${v.isNew ? ' New best.' : ''}` }
    }
    return { ...none, big: "Time's up", lines: [`${v.n} of 25 joined`, ...(v.best > 0 ? [`Best ${dotsSecs(v.best)}`] : [])], small: 'Thumbs up: again', say: `Time's up. ${v.n} of 25 joined.` }
  }
  if (v.state === 'cancelled') return { ...none, big: 'Game stopped', lines: WHY[v.why ?? ''] ? [WHY[v.why ?? '']] : [], say: 'Game stopped.' }
  const A = dotsLabel(Math.max(0, run.joined - 1))
  const wrong = run.wrongI >= 0 && (run.phase === 'practice' || run.phase === 'playing')
  const nudge = run.nudge && !wrong
  switch (run.phase) {
    case 'ready':
      return { ...none, big: 'Join the Dots', lines: ['One line: 1-A-2-B-3…', 'Pen or finger', 'Wrong dot costs time', 'About 2 min', 'Tap 1 to start'], small: v.best > 0 ? `Best ${dotsSecs(v.best)}` : '',
        say: 'Join the Dots. Draw one line through the dots in order: 1, A, 2, B, 3, C and so on. Practice comes first. Tap 1 to start.' }
    case 'practice': {
      const base = { ...none, status: 'Practice', hint: '1-A-2-B-3-C-4-D', say: 'Practice. Draw from 1 to A to 2 to B, up to D.' }
      return wrong ? { ...base, status: 'Not that one', hint: `Go back to ${A}`, say: 'Not that one.' } : nudge ? { ...base, status: run.joined === 0 ? 'Start at 1' : `Draw from ${A}` } : base
    }
    case 'count': return { ...none, big: 'Now it counts', lines: ['1 to 13 and A to L', 'Clock starts at 1', 'No hints this time'], say: 'Now it counts. 25 dots. The clock starts when you touch 1.' }
    case 'armed': return { ...none, status: nudge ? 'Start at 1' : 'Touch 1', hint: 'Clock starts', say: 'Touch 1 to start the clock.' }
    case 'playing': return wrong ? { ...none, status: 'Not that one', hint: `Go back to ${A}`, say: 'Not that one.' } : { ...none, status: nudge ? `Draw from ${A}` : dotsClock(run.sec) }
    default: {
      const r = run.result
      if (!r) return none
      return r.n === DOTS.N ? { ...none, big: dotsSecs(r.ms), lines: [errLine(r.errors)] } : { ...none, big: "Time's up", lines: [`${r.n} of 25 joined`] }
    }
  }
}

// ?desk=1&game=dots&state=<name>: one state to look at in a plain browser. With the app present it is ignored.
const BEST = 47_300
const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const lines = (pts: Pt[], k: number): number[][] => Array.from({ length: Math.max(0, k - 1) }, (_, i) => [pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y])
const BASE: DotsView = { game: 'dots', state: 'play', g: 1, best: 0, ms: 0, errors: 0, n: 0, isNew: false, why: null, by: 'menu', at: 0, sticky: true }
export const DOTS_PREVIEWS = ['ready', 'readybest', 'practice', 'practicewrong', 'count', 'armed', 'playing', 'wrong', 'nudge', 'lifted', 'done', 'donecap', 'over', 'overbest', 'overcap', 'cancelled', 'cancelledcamera'] as const
export function previewDots(search: string, hasApp: boolean, vw?: number, vh?: number): DotsView | null {
  const q = new URLSearchParams(search)
  if (hasApp || q.get('game') !== 'dots' || q.get('demo') === '1') return null
  const name = q.get('state') ?? 'ready'
  if (!(DOTS_PREVIEWS as readonly string[]).includes(name)) return null
  const win = typeof window !== 'undefined' && window.innerWidth > 0 && window.innerHeight > 0 ? [window.innerWidth, window.innerHeight] : [412, 915]
  const W = vw ?? win[0], H = vh ?? win[1]
  const { w, h } = dotsBox(W, H), seed = Number(q.get('seed')) || 1
  const big = dotsLayout(w, h, DOTS.N, seed), small = dotsLayout(w, h, DOTS.PRACTICE_N, (seed ^ DOTS.PRACTICE_SALT) >>> 0)
  if (!big || !small) return null
  const frozen = (o: Partial<DotsRun>, lay: DotsLayout | null = big): DotsRun => ({ ...newDots({ seed }), lay, ...o })
  const play = (o: Partial<DotsRun>, lay: DotsLayout | null = big, best = 0): DotsView => ({ ...BASE, best, pv: frozen(o, lay) })
  const P = big.pts, Q = small.pts
  const mine = { phase: 'playing' as const, joined: 9, ink: lines(P, 9), t0: 0, sec: 23 }
  const live = { ...mine, live: true, tail: [P[8].x, P[8].y, mid(P[8], P[9]).x, mid(P[8], P[9]).y] }
  const rest = { ...mine, live: false, tail: [] as number[] }
  const res = (ms: number, errors: number, n: number) => ({ ms, errors, n })
  const over = (o: Partial<DotsView>): DotsView => ({ ...BASE, state: 'over', ...o })
  const V: Record<string, DotsView> = {
    ready: play({}, null), readybest: play({}, null, BEST),
    practice: play({ phase: 'practice', joined: 3, ink: lines(Q, 3) }, small), practicewrong: play({ phase: 'practice', joined: 1, wrongI: 4, errors: 1 }, small),
    count: play({ phase: 'count', joined: 8, ink: lines(Q, 8) }, small), armed: play({ phase: 'armed' }),
    playing: play(live), wrong: play({ ...rest, wrongI: 15, errors: 1 }), nudge: play({ ...rest, nudge: true }), lifted: play(rest),
    done: play({ phase: 'done', joined: 25, result: res(BEST, 1, 25) }), donecap: play({ phase: 'done', joined: 17, result: res(300_000, 3, 17) }),
    over: over({ ms: BEST, errors: 1, n: 25, best: BEST, isNew: true }), overbest: over({ ms: 52_100, errors: 0, n: 25, best: BEST }), overcap: over({ ms: 300_000, errors: 3, n: 17, best: BEST }),
    cancelled: { ...BASE, state: 'cancelled', why: 'idle' }, cancelledcamera: { ...BASE, state: 'cancelled', why: 'camera' },
  }
  const v = V[name]
  return { ...v, pv: v.pv ? { ...v.pv, ink: v.pv.ink.map((s) => [...s]), tail: [...v.pv.tail] } : undefined }
}

// ?desk=1&game=dots&demo=1 in a plain browser: the menu pick, as the phone sends it. The page then plays by touch or pen.
export function runDotsDemo(later: (fn: () => void, ms: number) => unknown): void {
  later(() => window.dispatchEvent(new CustomEvent('desk-game', { detail: { game: 'dots', state: 'play', g: 1, best: 0, by: 'menu', at: 0 } })), 0)
}
