// Edge Spot on the desk robot: a fast-look touch game. A shape flashes in the middle and a star near the edge; he taps which shape, then
// where the star was. The flash is counted in screen frames (edgeLoop.ts) and gets shorter as he gets better (an adaptive staircase); the
// score is his threshold in ms, lower is better. The phone owns the game's life (desk-app EdgeGame.kt: start, stop, idle, best, again) and
// sends a whole picture with every change; this page runs the rounds and draws. Pure TS here: no DOM, no rAF, no Date.
import type { Look, Mood } from './faceState'

export const EDGE = { START: 30, MIN: 1, MAX: 60, STAGES: 3, DECOYS: [0, 3, 7], ROUNDS: 20, REVERSALS: 6, AFTER: 4, OPEN_WRONGS: 2, FIX_MS: 600, FIX_LONG_MS: 1000, MASK_MS: 250, FEEDBACK_MS: 700, TICK_MS: 1000 / 60, CAL_MIN: 30, CAL_MAX: 120, PRACTICE: 2, PRACTICE_TICKS: 90, AUTO_MS: 1000, LATE_MS: 1 } as const

// ---- The staircase: levels are ticks (one tick = 1/60 s), whole numbers. 3-down-1-up after an opening phase.
export type Stair = { level: number; round: number; opening: boolean; wrongs: number; streak: number; dir: -1 | 0 | 1; points: number[]; counted: number; done: boolean }
export const newStair = (start: number = EDGE.START): Stair => ({ level: start, round: 0, opening: true, wrongs: 0, streak: 0, dir: 0, points: [], counted: 0, done: false })
const down = (l: number, k: number) => Math.max(EDGE.MIN, Math.min(l - 1, Math.round(l * k)))
const up = (l: number, k: number) => Math.min(EDGE.MAX, Math.max(l + 1, Math.round(l * k)))
export function stairStep(s: Stair, ok: boolean): Stair {
  const round = s.round + 1
  let { level, opening, wrongs, streak } = s
  if (opening) {
    if (ok) level = down(level, 0.5)
    else { level = up(level, 2); wrongs++; if (wrongs >= EDGE.OPEN_WRONGS) opening = false }
    streak = 0
  } else if (ok) {
    streak++
    if (streak === 3) { level = down(level, 0.8); streak = 0 }
  } else { level = up(level, 1.25); streak = 0 }
  const points = [...s.points]
  let counted = s.counted
  let dir = s.dir
  if (level !== s.level) {
    const d = level < s.level ? -1 : 1
    if (s.dir !== 0 && d !== s.dir) { points.push(s.level); if (round > EDGE.AFTER) counted++ }
    dir = d
  }
  return { level, round, opening, wrongs, streak, dir, points, counted, done: round >= EDGE.ROUNDS || counted >= EDGE.REVERSALS }
}
export const stairScore = (s: Stair): number => (s.points.length >= 4 ? s.points.slice(-4).reduce((a, b) => a + b, 0) / 4 : s.level)

// ---- One game's rounds.
export type EdgeShape = 'car' | 'truck'
export type EdgePhase = 'ready' | 'fix' | 'flash' | 'mask' | 'shape' | 'spot' | 'right' | 'wrong' | 'done'
export type EdgeRow = { r: number; lvl: number; frames: number; shown: number; shape: EdgeShape; spot: number; said: EdgeShape; tap: number; ok: boolean; next: number; rev: number; stage: number; nd: number; practice?: boolean }
export type EdgeResult = { ms: number; frameMs: number; rounds: number; ticks: number }
// prac: practice rounds done (2 = none left). num: the number of the round on screen. practice: the round on screen is a practice round.
// auto: start by itself 1 s after the first frame (thumbs-up again). tap: the spot he tapped.
export type EdgeRun = {
  phase: EdgePhase; stair: Stair; fixed: number; rand: () => number; deltas: number[]; lastT: number | null; frameMs: number; k: number; lvl: number; shape: EdgeShape; spot: number
  said: EdgeShape | null; tap: number; phaseAt: number; left: number; flashAt: number; shown: number; late: boolean; rows: EdgeRow[]; result: EdgeResult | null
  prac: number; num: number; practice: boolean; fixMs: number; auto: boolean; bornAt: number | null
  stage: number; decoys: number[] // stage: 1-3. decoys: the spots of this round's fake stars.
}
export function newRun(o?: { fixed?: number; rand?: () => number; auto?: boolean; stage?: number; from?: number }): EdgeRun {
  const fixed = o?.fixed ?? 0
  const auto = o?.auto === true
  const stage = Number.isInteger(o?.stage) && o!.stage! >= 1 && o!.stage! <= EDGE.STAGES ? o!.stage! : 1
  const from = Number.isInteger(o?.from) && o!.from! >= EDGE.MIN && o!.from! <= EDGE.MAX ? o!.from! : EDGE.START
  return {
    phase: 'ready', stair: newStair(from), fixed, rand: o?.rand ?? Math.random, deltas: [], lastT: null, frameMs: 1000 / 60, k: 1, lvl: 30, shape: 'car', spot: 0, said: null, tap: -1,
    phaseAt: 0, left: 0, flashAt: 0, shown: 0, late: false, rows: [], result: null, prac: fixed > 0 || auto ? EDGE.PRACTICE : 0, num: 1, practice: false, fixMs: EDGE.FIX_MS, auto, bornAt: null, stage, decoys: [],
  }
}
export const edgeCanStart = (r: EdgeRun): boolean => r.phase === 'ready' && r.deltas.length >= EDGE.CAL_MIN

function nextRound(r: EdgeRun, t: number): void {
  r.practice = r.prac < EDGE.PRACTICE
  r.num = r.practice ? r.prac + 1 : r.stair.round + 1
  r.shape = r.rand() < 0.5 ? 'car' : 'truck'
  r.spot = Math.floor(r.rand() * 8)
  r.decoys = []
  const nd = EDGE.DECOYS[r.stage - 1]
  if (nd > 0) { // fake stars: nd of the 7 other spots, never the star's (drawn only at stage 2 and 3, so stage 1 uses the same random numbers as before)
    const others = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => i !== r.spot)
    for (let i = others.length - 1; i > 0; i--) { const j = Math.floor(r.rand() * (i + 1)); const t = others[i]; others[i] = others[j]; others[j] = t }
    r.decoys = others.slice(0, nd).sort((a, b) => a - b)
  }
  r.said = null
  r.tap = -1
  r.lvl = r.fixed > 0 ? r.fixed : r.practice ? EDGE.PRACTICE_TICKS : r.stair.level
  r.fixMs = r.stair.round < 3 ? EDGE.FIX_LONG_MS : EDGE.FIX_MS
  r.phase = 'fix'
  r.phaseAt = t
}

// One rAF callback (t = its timestamp). phase: the phase changed (write it at once). draw: redraw the panel. over: the finished game, once.
export function edgeFrame(r: EdgeRun, t: number): { phase: boolean; draw: boolean; over: EdgeResult | null; quit: boolean } {
  const dt = r.lastT === null ? 0 : t - r.lastT
  r.lastT = t
  if (r.bornAt === null) r.bornAt = t
  const was = r.phase
  let draw = false
  let over: EdgeResult | null = null
  let quit = false
  if (r.phase === 'ready') {
    if (dt > 0 && r.deltas.length < EDGE.CAL_MAX) { r.deltas.push(dt); if (r.deltas.length === EDGE.CAL_MIN) draw = true }
    if (r.auto && edgeCanStart(r) && t - r.bornAt >= EDGE.AUTO_MS) edgeStart(r, t)
  } else if (r.phase === 'fix') {
    if (t - r.phaseAt >= r.fixMs - r.frameMs / 2) { r.phase = 'flash'; r.flashAt = t; r.left = r.lvl * r.k }
  } else if (r.phase === 'flash') {
    r.left -= Math.max(1, Math.round(dt / r.frameMs))
    if (r.left <= 0) { r.shown = Math.round((t - r.flashAt) / r.frameMs); r.late = t - r.flashAt > r.lvl * r.k * r.frameMs + EDGE.LATE_MS; // late: longer than asked by more than the clock's own noise, in ms (not the rounded count; review r2/r3 F1)
      r.phase = 'mask'; r.phaseAt = t }
  } else if (r.phase === 'mask') {
    if (t - r.phaseAt >= EDGE.MASK_MS - r.frameMs / 2) r.phase = 'shape'
  } else if (r.phase === 'right' || r.phase === 'wrong') {
    if (t - r.phaseAt >= EDGE.FEEDBACK_MS) {
      if (!r.stair.done && r.rows.length >= EDGE.ROUNDS * 2) { r.phase = 'done'; quit = true } // the cap: too many late flashes; the game stops with NO score (review r2 F2)
      else if (r.stair.done) {
        r.phase = 'done'
        r.result = { ms: Math.round(stairScore(r.stair) * r.k * r.frameMs), frameMs: Math.round(r.frameMs * 100) / 100, rounds: r.stair.round, ticks: stairScore(r.stair) }
        over = r.result
      } else nextRound(r, t)
    }
  }
  const changed = r.phase !== was
  if (changed && r.phase !== 'flash' && r.phase !== 'mask') draw = true
  return { phase: changed, draw, over, quit }
}
export function edgeStart(r: EdgeRun, _t: number): boolean {
  if (!edgeCanStart(r)) return false
  const sorted = [...r.deltas].sort((a, b) => a - b)
  r.frameMs = sorted[Math.floor(sorted.length / 2)]
  r.k = Math.max(1, Math.round(EDGE.TICK_MS / r.frameMs))
  nextRound(r, _t)
  return true
}
export function edgeShape(r: EdgeRun, s: EdgeShape): boolean {
  if (r.phase !== 'shape') return false
  r.said = s
  r.phase = 'spot'
  return true
}
export function edgeSpot(r: EdgeRun, spot: number, t: number): EdgeRow | null {
  if (r.phase !== 'spot' || r.said === null) return null
  const ok = r.said === r.shape && spot === r.spot
  r.tap = spot
  let row: EdgeRow
  if (r.practice) {
    r.prac++
    row = { r: r.prac, lvl: r.lvl, frames: r.lvl * r.k, shown: r.shown, shape: r.shape, spot: r.spot, said: r.said, tap: spot, ok, next: r.stair.level, rev: r.stair.counted, stage: r.stage, nd: r.decoys.length, practice: true }
  } else {
    if (!r.late) r.stair = stairStep(r.stair, ok) // a flash shown longer than asked (a late frame) is not scored: same level, same round again (review P1)
    row = { r: r.stair.round, lvl: r.lvl, frames: r.lvl * r.k, shown: r.shown, shape: r.shape, spot: r.spot, said: r.said, tap: spot, ok, next: r.stair.level, rev: r.stair.counted, stage: r.stage, nd: r.decoys.length }
  }
  r.rows.push(row)
  r.phase = ok ? 'right' : 'wrong'
  r.phaseAt = t
  return row
}

// ---- The phone's picture on the page.
export type EdgeState = 'play' | 'over' | 'cancelled'
// by: how the game started (again: no second Tap to start). pv: a frozen run for a ?game=edge preview. sticky: a preview.
// stage: this game's level (1-3). from: its start flash in ticks. nstage: the next game's level (over). intro: the first game at this level.
export type EdgeView = { game: 'edge'; state: EdgeState; g: number; best: number; ms: number; isNew: boolean; fms: number; why: string | null; by: string | null; at: number; stage: number; from: number; nstage: number; intro: boolean; sticky?: boolean; pv?: EdgeRun }
const STATES: readonly EdgeState[] = ['play', 'over', 'cancelled']
// How long each picture may stay with no newer event (the phone's own limits: 30 s with no tap, 10 s the result, 2.5 s the stop).
export const EDGE_HOLD_MS: Record<EdgeState, number> = { play: 35_000, over: 12_000, cancelled: 3000 }
export const isEdge = (v: unknown): v is EdgeView => !!v && typeof v === 'object' && (v as { game?: unknown }).game === 'edge'
export const edgeAlive = (v: EdgeView, now: number): boolean => v.sticky === true || now - v.at < EDGE_HOLD_MS[v.state]
// The run for a picture: a preview's frozen run, or a new one at the phone's stage and start flash. Again at a new stage is not automatic: the ready screen and practice show.
export const runOf = (v: EdgeView, fixed: number): EdgeRun => v.pv ?? newRun({ fixed, auto: v.by === 'again' && !v.intro, stage: v.stage, from: v.from })

// The picture after one Edge Spot event. Junk: the picture stays. 'off': no game (another game's picture stays). 'round' draws nothing.
export function edgeView<T>(prev: T | null, ev: unknown, now: number): T | EdgeView | null {
  const e = ev as Record<string, unknown> | null
  if (!e || typeof e !== 'object' || e.game !== 'edge') return prev
  if (e.state === 'off') return isEdge(prev) ? null : prev
  if (!STATES.includes(e.state as EdgeState)) return prev
  const state = e.state as EdgeState
  const int = (v: unknown, max: number) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max ? (v as number) : 0)
  const ms = int(e.ms, 60_000)
  if (state === 'over' && ms < 1) return prev
  const stage = Number.isInteger(e.stage) && (e.stage as number) >= 1 && (e.stage as number) <= 3 ? (e.stage as number) : 1
  return {
    game: 'edge', state, g: int(e.g, 1_000_000), best: int(e.best, 60_000), ms: state === 'over' ? ms : 0, isNew: state === 'over' && e.new === true,
    fms: typeof e.fms === 'number' && Number.isFinite(e.fms) && e.fms >= 0 && e.fms <= 1000 ? e.fms : 0,
    why: state === 'cancelled' && typeof e.why === 'string' ? e.why : null, by: typeof e.by === 'string' && ['menu', 'voice', 'again'].includes(e.by) ? e.by : null, at: now,
    stage, from: Number.isInteger(e.from) && (e.from as number) >= 1 && (e.from as number) <= 60 ? (e.from as number) : 30,
    nstage: state === 'over' && Number.isInteger(e.nstage) && (e.nstage as number) >= 1 && (e.nstage as number) <= 3 ? (e.nstage as number) : stage, intro: e.intro === true,
  }
}
// Open eyes only (the rps rule): calm while he plays; the plain face when the game stopped.
export const edgeMood = (v: EdgeView): Mood | Look | undefined => (v.state === 'cancelled' ? undefined : 'calm')

// Spots (index 0 = top, clockwise), percent of the panel.
export const EDGE_SPOTS: readonly [number, number][] = [[50, 12], [76.87, 23.13], [88, 50], [76.87, 76.87], [50, 88], [23.13, 76.87], [12, 50], [23.13, 23.13]]
export const EDGE_SPOT_NAMES = ['Top', 'Top right', 'Right', 'Bottom right', 'Bottom', 'Bottom left', 'Left', 'Top left'] as const

const WHY: Record<string, string> = { idle: 'No tap for a while', camera: 'My camera is off' }
// The panel's words, every line at most 20 characters. big: the one thing to look at; lines: under it; small: a muted line; say: for a screen reader.
export type EdgeText = { big: string; lines: string[]; small: string; say: string }
// "Star was bottom right" is 21 characters: past 20 it reads "Star: bottom right".
const starLine = (spot: number) => { const n = EDGE_SPOT_NAMES[spot].toLowerCase(); return `Star was ${n}`.length <= 20 ? `Star was ${n}` : `Star: ${n}` }
export function edgeText(v: EdgeView, run: EdgeRun): EdgeText {
  if (v.state === 'over') {
    const long = `Level ${v.stage} best ${v.best} ms`
    const bestLine = v.isNew ? `Level ${v.stage}: new best` : long.length <= 20 ? long : `Best ${v.best} ms`
    const move = v.nstage > v.stage ? [`Level ${v.nstage} next`] : v.nstage < v.stage ? [`Back to level ${v.nstage}`] : []
    return { big: `${v.ms} ms`, lines: ['Shortest flash seen', bestLine, ...move], small: 'Thumbs up: again',
      say: `Your score: ${v.ms} milliseconds at level ${v.stage}. Best ${v.best}.${v.isNew ? ' New best.' : ''}${move.length ? ` ${move[0]}.` : ''}` }
  }
  if (v.state === 'cancelled') return { big: 'Game stopped', lines: WHY[v.why ?? ''] ? [WHY[v.why ?? '']] : [], small: '', say: 'Game stopped.' }
  const none = { big: '', lines: [] as string[], small: '', say: '' }
  const nd = EDGE.DECOYS[run.stage - 1]
  const count = run.practice ? `Practice ${run.num} of ${EDGE.PRACTICE}` : `Round ${run.num} of ${EDGE.ROUNDS}`
  switch (run.phase) {
    case 'ready':
      if (run.auto) return { big: 'Starting', lines: [], small: '', say: 'Starting.' }
      return {
        big: 'Edge Spot', lines: [`Level ${run.stage} of 3`, 'Look at the dot', 'Tap car or truck', 'Tap where star was', nd > 0 ? `${nd} tilted = fakes` : '20 rounds'], small: v.best > 0 ? `Best ${v.best} ms` : '',
        say: `Edge Spot, level ${run.stage} of 3. A shape flashes in the middle and a star near the edge.${nd > 0 ? ` ${nd} fake stars, tilted, flash with it.` : ''} Say which shape, then where the star was. Tap to start.`,
      }
    case 'fix': return none
    case 'flash': case 'mask': return none
    case 'shape': return { big: '', lines: ['Car or truck?'], small: count, say: 'Car or truck?' }
    case 'spot': return { big: '', lines: ['Where was the star?'], small: count, say: 'Where was the star?' }
    case 'right': case 'wrong': {
      const extra = run.practice ? (run.prac === EDGE.PRACTICE ? ['Now it counts'] : run.decoys.length > 0 ? ['Fakes are tilted'] : []) : run.stair.round === 5 ? ['Flash gets shorter'] : []
      if (run.phase === 'right') return { big: 'Right', lines: extra, small: count, say: 'Right.' }
      const miss = run.said !== run.shape ? [`Shape was ${run.shape}`] : [starLine(run.spot)]
      return { big: 'Wrong', lines: [...miss, ...extra], small: count, say: 'Wrong.' }
    }
    default: return { big: run.result ? `${run.result.ms} ms` : '', lines: [], small: '', say: '' }
  }
}

// ?desk=1&game=edge&state=<name>: one state to look at in a plain browser. With the app present it is ignored.
const frozen = (o: Partial<EdgeRun>): EdgeRun => ({ ...newRun({ rand: () => 0.9 }), deltas: Array(EDGE.CAL_MIN).fill(1000 / 60), frameMs: 1000 / 60, k: 1, prac: EDGE.PRACTICE, shape: 'car', spot: 1, ...o })
const BASE: EdgeView = { game: 'edge', state: 'play', g: 1, best: 0, ms: 0, isNew: false, fms: 0, why: null, by: 'menu', at: 0, stage: 1, from: 30, nstage: 1, intro: false, sticky: true }
const play = (o: Partial<EdgeRun>, best = 0, stage = 1): EdgeView => ({ ...BASE, best, stage, nstage: stage, pv: frozen({ stage, ...o }) })
const seven = { ...newStair(), round: 7 }
const PREVIEW: Record<string, EdgeView> = {
  ready: play({}), readybest: play({}, 142), wait: play({ deltas: [] }),
  fix: play({ phase: 'fix', num: 8, stair: seven }), flash: play({ phase: 'flash' }), flash2: play({ phase: 'flash', shape: 'truck', spot: 6 }), mask: play({ phase: 'mask' }),
  shape: play({ phase: 'shape', num: 8, stair: seven }), spot: play({ phase: 'spot', num: 8, said: 'car', stair: seven }),
  right: play({ phase: 'right', num: 7, said: 'car', tap: 1, stair: seven }), wrong: play({ phase: 'wrong', num: 7, said: 'car', shape: 'car', spot: 3, tap: 4, stair: seven }),
  done: play({ phase: 'done', result: { ms: 58, frameMs: 16.67, rounds: 14, ticks: 3.5 } }),
  over: { ...BASE, state: 'over', ms: 58, best: 58, isNew: true, fms: 16.67, nstage: 2 }, overbest: { ...BASE, state: 'over', ms: 150, best: 58, fms: 16.67 },
  cancelled: { ...BASE, state: 'cancelled', why: 'idle' }, cancelledcamera: { ...BASE, state: 'cancelled', why: 'camera' },
  ready2: play({}, 67, 2), ready3: play({}, 0, 3),
  flash3: play({ phase: 'flash', decoys: [0, 4, 6] }, 0, 2), flash7: play({ phase: 'flash', shape: 'truck', spot: 6, decoys: [0, 1, 2, 3, 4, 5, 7] }, 0, 3),
  practice: play({ phase: 'right', practice: true, prac: 1, num: 1, said: 'car', tap: 1, decoys: [0, 4, 6] }, 0, 2),
  overdown: { ...BASE, state: 'over', ms: 233, best: 117, fms: 16.67, stage: 2, nstage: 1 },
}
export const EDGE_PREVIEWS = Object.keys(PREVIEW)
export function previewEdge(search: string, hasApp: boolean): EdgeView | null {
  const q = new URLSearchParams(search)
  if (hasApp || q.get('game') !== 'edge' || q.get('demo') === '1') return null
  const v = PREVIEW[q.get('state') ?? 'ready']
  return v ? { ...v, pv: v.pv ? { ...v.pv, stair: { ...v.pv.stair } } : undefined } : null
}

// ?desk=1&game=edge&demo=1 in a plain browser: the menu pick, as the phone sends it. The page then plays by touch.
// &stage=2 or 3: with fake stars.
export function runEdgeDemo(later: (fn: () => void, ms: number) => unknown): void {
  const stage = Number(new URLSearchParams(window.location?.search ?? '').get('stage')) || 1
  later(() => window.dispatchEvent(new CustomEvent('desk-game', { detail: { game: 'edge', state: 'play', g: 1, stage, from: 30, best: 0, by: 'menu', at: 0 } })), 0)
}
