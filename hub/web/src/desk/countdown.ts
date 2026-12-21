// Countdown on the desk robot: the numbers round of the TV show. Six number tiles and a target (101-999); he combines tiles with + − × ÷
// to make it before the clock runs out. One daily board, then endless boards. The phone owns the game's life (desk-app CountdownGame.kt:
// start, which board, idle, streak, best, again); this page deals the board, solves it, keeps the clock and takes his steps.
import type { Look, Mood } from './faceState'
import { mulberry32 } from './dots'
import { isoDay } from '../time'

export const CD = { CLOCK_MS: 45_000, ASK_MS: 60_000, MAX_MS: 1_800_000, DONE_MS: 1200, TICK_MS: 250, BAD_MS: 1500, TOUCH_MS: 5000, T_MIN: 101, T_MAX: 999, TRIES: 200, MAX_OFF: 99_999, DAILY_SALT: 0x43443031, DAILY_WAYS_MIN: 30, DAILY_WAYS_MAX: 152, SMALL: [1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10], LARGE: [25, 50, 75, 100] } as const
export type Op = 'add' | 'sub' | 'mul' | 'div'
export const OPS: readonly Op[] = ['add', 'sub', 'mul', 'div']
export const CD_SIGN: Record<Op, string> = { add: '+', sub: '−', mul: '×', div: '÷' }
export type CdStep = { a: number; op: Op; b: number; c: number }
export const cdLine = (s: CdStep): string => `${s.a} ${CD_SIGN[s.op]} ${s.b} = ${s.c}`
// TV scoring from the distance to the target.
export const cdPoints = (off: number): number => (off === 0 ? 10 : off <= 5 ? 7 : off <= 10 ? 5 : 0)
// The London day as days since 1970-01-01 (the phone sends the same number: LocalDate.toEpochDay).
export const londonDay = (ms: number): number => { const [y, m, d] = isoDay(new Date(ms).toISOString()).split('-').map(Number); return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000) }

// One step under the TV rules: whole numbers above zero only. a is the tile he tapped first.
export function cdApply(a: number, op: Op, b: number): { ok: true; c: number } | { ok: false; why: 'neg' | 'frac' } {
  if (op === 'add') return { ok: true, c: a + b }
  if (op === 'mul') return { ok: true, c: a * b }
  if (op === 'sub') return a > b ? { ok: true, c: a - b } : { ok: false, why: 'neg' }
  return a % b === 0 ? { ok: true, c: a / b } : { ok: false, why: 'frac' }
}
// The step validator: plays steps on a board. Each step must use two tiles that are there, obey cdApply and state its true result. null: not legal.
export function cdReplay(nums: readonly number[], steps: readonly CdStep[]): number[] | null {
  const xs = [...nums]
  for (const s of steps) {
    const i = xs.indexOf(s.a); if (i < 0) return null
    xs.splice(i, 1)
    const j = xs.indexOf(s.b); if (j < 0) return null
    xs.splice(j, 1)
    const r = cdApply(s.a, s.op, s.b)
    if (!r.ok || r.c !== s.c) return null
    xs.push(r.c)
  }
  return xs
}

const shuffle = <T>(xs: T[], rand: () => number): T[] => { for (let i = xs.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); const t = xs[i]; xs[i] = xs[j]; xs[j] = t } return xs }
export type CdBoard = { nums: number[]; target: number; large: number }
// A board, the same for the same (seed, large). large: how many of 25 50 75 100 (0-4); left out = drawn from the seed. Tiles are shown biggest first.
export function cdDeal(seed: number, large?: number): CdBoard {
  const rand = mulberry32(seed)
  const L = large ?? Math.floor(rand() * 5)
  const nums = [...shuffle([...CD.LARGE], rand).slice(0, L), ...shuffle([...CD.SMALL], rand).slice(0, 6 - L)].sort((x, y) => y - x)
  return { nums, target: CD.T_MIN + Math.floor(rand() * (CD.T_MAX - CD.T_MIN + 1)), large: L }
}

type Node = { v: number; sum: number; cnt: number; op: Op | null; l: Node | null; r: Node | null }
// value: the reachable number nearest the target. off: its distance. ops: the fewest operations that make it. sum: the smallest sum of step
// results among those. steps: that way, in an order that can be played. ways: how many different solution trees hit the target exactly.
export type CdSolve = { value: number; off: number; ops: number; sum: number; steps: CdStep[]; ways: number }
const stepsOf = (e: Node, out: CdStep[] = []): CdStep[] => { if (e.op && e.l && e.r) { stepsOf(e.l, out); stepsOf(e.r, out); out.push({ a: e.l.v, op: e.op, b: e.r.v, c: e.v }) } return out }

// Exhaustive: for every subset of the tiles (a bit mask), every value an expression using exactly those tiles can make, with the cheapest
// way to make it (smallest sum of step results) and the number of ways. A subset is built from every split into two smaller subsets.
// Useless steps are left out (x × 1, x ÷ 1, a − b = b): their result is one of the operands, which the smaller subset already has.
// The best answer: nearest the target, then fewest operations, then smallest sum, then smallest value, then first found.
export function cdSolve(nums: readonly number[], target: number): CdSolve {
  const FULL = (1 << nums.length) - 1, T: Map<number, Node>[] = new Array(FULL + 1)
  let best: Node | null = null, bestOff = Infinity, bestOps = Infinity, ways = 0
  const better = (off: number, ops: number, sum: number, v: number) => off < bestOff || (off === bestOff && (ops < bestOps || (ops === bestOps && (sum < best!.sum || (sum === best!.sum && v < best!.v)))))
  for (let m = 1; m <= FULL; m++) {
    if ((m & (m - 1)) === 0) { const e: Node = { v: nums[31 - Math.clz32(m)], sum: 0, cnt: 1, op: null, l: null, r: null }; T[m] = new Map([[e.v, e]]); const off = Math.abs(e.v - target); if (better(off, 0, 0, e.v)) { best = e; bestOff = off; bestOps = 0 }; continue }
    let ops = -1; for (let x = m; x; x &= x - 1) ops++
    const top = m === FULL, map = new Map<number, Node>()
    const put = (v: number, op: Op, l: Node, r: Node) => {
      const sum = l.sum + r.sum + v, cnt = l.cnt * r.cnt
      if (top) { // nothing is built from the full set: judge each value at once, keep no table
        if (v === target) ways += cnt
        const off = Math.abs(v - target)
        if (better(off, ops, sum, v)) { best = { v, sum, cnt, op, l, r }; bestOff = off; bestOps = ops }
        return
      }
      const old = map.get(v)
      if (!old) map.set(v, { v, sum, cnt, op, l, r })
      else { old.cnt += cnt; if (sum < old.sum) { old.sum = sum; old.op = op; old.l = l; old.r = r } }
    }
    for (let a = (m - 1) & m; a > 0; a = (a - 1) & m) {
      const b = m ^ a
      if (a < b) continue // each split once
      for (const x of T[a].values()) for (const y of T[b].values()) {
        const hi = x.v >= y.v ? x : y, lo = x.v >= y.v ? y : x
        put(hi.v + lo.v, 'add', hi, lo)
        if (lo.v > 1) put(hi.v * lo.v, 'mul', hi, lo)
        if (hi.v > lo.v && hi.v - lo.v !== lo.v) put(hi.v - lo.v, 'sub', hi, lo)
        if (lo.v > 1 && hi.v % lo.v === 0) put(hi.v / lo.v, 'div', hi, lo)
      }
    }
    if (top) continue
    for (const e of map.values()) { if (e.v === target) ways += e.cnt; const off = Math.abs(e.v - target); if (better(off, ops, e.sum, e.v)) { best = e; bestOff = off; bestOps = ops } }
    T[m] = map
  }
  return { value: best!.v, off: bestOff, ops: bestOps, sum: best!.sum, steps: stepsOf(best!), ways }
}

export const cdMix = (a: number, k: number): number => (Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) + Math.imul(k + 1, 0xc2b2ae35)) >>> 0
// seed: the seed of the board that was kept. tries: the candidate that passed.
export type CdGame = { board: CdBoard; sol: CdSolve; seed: number; tries: number }
// Today's board: the first candidate of the day with an exact solution inside the difficulty band. 1 or 2 large numbers.
export function cdDaily(day: number): CdGame | null {
  for (let k = 0; k < CD.TRIES; k++) {
    const seed = cdMix(day ^ CD.DAILY_SALT, k), board = cdDeal(seed, 1 + (seed & 1)), sol = cdSolve(board.nums, board.target)
    if (sol.off === 0 && sol.ways >= CD.DAILY_WAYS_MIN && sol.ways <= CD.DAILY_WAYS_MAX) return { board, sol, seed, tries: k + 1 }
  }
  return null
}
// An endless board: the first candidate with an exact solution. 0-4 large numbers.
export function cdEndless(seed0: number): CdGame | null {
  for (let k = 0; k < CD.TRIES; k++) { const seed = cdMix(seed0, k), board = cdDeal(seed), sol = cdSolve(board.nums, board.target); if (sol.off === 0) return { board, sol, seed, tries: k + 1 } }
  return null
}

// ---- His board: taps, clock, result.
// One row for Hub's log. t: ms since the clock started. n: his steps after this row.
export type CdRow =
  | { k: 'start'; seed: number; nums: number[]; target: number; ops: number; ways: number; solve: number; tries: number }
  | { k: 'start'; fail: true }
  | { k: 'step'; a: number; op: Op; b: number; c: number; n: number; t: number }
  | { k: 'bad'; a: number; op: Op; b: number; why: 'neg' | 'frac'; t: number }
  | { k: 'undo'; n: number; t: number }
export type CdMove = CdStep & { i: number; j: number }             // i: the place of a (the result goes there). j: the place of b (it empties)
export type CdBest = { value: number; off: number; steps: CdStep[] } // the closest number he has made, and his steps up to it
export type CdResult = { off: number; n: number; ms: number; value: number; late?: boolean } // n 0: no answer. late: finished in overtime
// ask: the 45 s are up, "Keep going?". over: overtime, no clock (not the picture state 'over', the result).
export type CdPhase = 'ready' | 'playing' | 'ask' | 'over' | 'done'
const onBoard = (p: CdPhase): boolean => p === 'playing' || p === 'over' // he may take steps
export const cdClock = (ms: number): string => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
// slots: the six places (null: used). pick: the place of the tile he tapped (-1 none). op: the sign he tapped. bad: a refused step's reason,
// showing for BAD_MS. left: whole seconds on the clock. doneAt, sent: the board is held DONE_MS before the result goes to the phone.
export type CdRun = { phase: CdPhase; game: CdGame | null; slots: (number | null)[]; steps: CdMove[]; pick: number; op: Op | null; bad: string; badAt: number; best: CdBest | null; t0: number; left: number; used: number; doneAt: number; sent: boolean; result: CdResult | null }
export type CdAct = { rows: CdRow[]; draw: boolean; over: CdResult | null }
export const CD_BAD = { neg: 'Tap the bigger first', frac: 'Not a whole number', first: 'Tap a number first' } as const
export const newCd = (o?: { game?: CdGame | null }): CdRun => ({ phase: 'ready', game: o?.game ?? null, slots: [], steps: [], pick: -1, op: null, bad: '', badAt: 0, best: null, t0: 0, left: CD.CLOCK_MS / 1000, used: 0, doneAt: 0, sent: false, result: null })
const act = (draw = false): CdAct => ({ rows: [], draw, over: null })
// Time on the board: 45 s at most until he keeps going; in overtime always more than 45 s (the phone and Hub read late from it too), 30 min at most.
const tOf = (run: CdRun, now: number) => { const t = Math.round(now - run.t0); return run.phase === 'over' ? Math.max(CD.CLOCK_MS + 1, Math.min(CD.MAX_MS, t)) : Math.max(0, Math.min(CD.CLOCK_MS, t)) }

export function cdBegin(run: CdRun, now: number, solveMs: number): CdAct {
  const g = run.game
  if (!g) return { rows: [{ k: 'start', fail: true }], draw: false, over: null }
  Object.assign(run, { phase: 'playing', slots: [...g.board.nums], steps: [], pick: -1, op: null, bad: '', best: null, t0: now, left: CD.CLOCK_MS / 1000, used: 0, doneAt: 0, sent: false, result: null })
  return { rows: [{ k: 'start', seed: g.seed, nums: [...g.board.nums], target: g.board.target, ops: g.sol.ops, ways: g.sol.ways, solve: solveMs, tries: g.tries }], draw: true, over: null }
}
export function cdFinish(run: CdRun, now: number): void {
  if (!onBoard(run.phase) && run.phase !== 'ask') return
  const b = run.best, ms = tOf(run, now), late = run.phase === 'over' ? { late: true } : {}
  run.phase = 'done'; run.doneAt = now; run.pick = -1; run.op = null; run.bad = ''
  run.result = b ? { off: Math.min(b.off, CD.MAX_OFF), n: b.steps.length, ms, value: b.value, ...late } : { off: 0, n: 0, ms, value: 0, ...late }
}
// The deadlines, applied at an action's own now (review P2: a tap between two ticks must not beat the 45 s, the answer's 60 s or the 30 min).
function cdDue(run: CdRun, now: number): boolean {
  const t = now - run.t0
  if (run.phase === 'playing' && t >= CD.CLOCK_MS) { run.phase = 'ask'; run.left = 0; run.pick = -1; run.op = null; run.bad = ''; return true } // an exact hit has already finished the board
  if ((run.phase === 'ask' && t >= CD.CLOCK_MS + CD.ASK_MS) || (run.phase === 'over' && t >= CD.MAX_MS)) { cdFinish(run, now); return true } // no answer: Finish; overtime ends at 30 min
  return false
}
// The two answers to "Keep going?".
export function cdKeepGoing(run: CdRun, now: number): CdAct {
  if (cdDue(run, now) || run.phase !== 'ask') return act(true)
  run.phase = 'over'; run.used = Math.floor((now - run.t0) / 1000)
  return act(true)
}
export function cdFinishAsk(run: CdRun, now: number): CdAct {
  if (cdDue(run, now) || run.phase !== 'ask') return act(true)
  cdFinish(run, now)
  return act(true)
}
// One step on places i and j.
export function cdDo(run: CdRun, i: number, op: Op, j: number, now: number): CdAct {
  if (cdDue(run, now)) return act(true)
  const g = run.game, a = run.slots[i], b = run.slots[j]
  if (!onBoard(run.phase) || !g || i === j || a == null || b == null) return act()
  const r = cdApply(a, op, b), out = act(true)
  run.op = null
  if (!r.ok) { run.bad = CD_BAD[r.why]; run.badAt = now; out.rows.push({ k: 'bad', a, op, b, why: r.why, t: tOf(run, now) }); return out }
  run.slots[i] = r.c; run.slots[j] = null; run.pick = i; run.bad = ''
  run.steps.push({ a, op, b, c: r.c, i, j })
  const off = Math.abs(r.c - g.board.target)
  if (!run.best || off < run.best.off) run.best = { value: r.c, off, steps: run.steps.map((s) => ({ a: s.a, op: s.op, b: s.b, c: s.c })) }
  out.rows.push({ k: 'step', a, op, b, c: r.c, n: run.steps.length, t: tOf(run, now) })
  if (r.c === g.board.target) cdFinish(run, now)
  return out
}
// The Done key (only shown once he has made a number): ends the board now, scoring his closest number.
export function cdDoneKey(run: CdRun, now: number): CdAct {
  if (cdDue(run, now)) return act(true)
  if (!onBoard(run.phase) || !run.best) return act()
  cdFinish(run, now)
  return act(true)
}
export function cdTapTile(run: CdRun, i: number, now: number): CdAct {
  if (cdDue(run, now)) return act(true)
  if (!onBoard(run.phase) || run.slots[i] == null) return act()
  if (run.pick >= 0 && run.pick !== i && run.op) return cdDo(run, run.pick, run.op, i, now)
  run.pick = run.pick === i ? -1 : i; run.op = null; run.bad = ''
  return act(true)
}
export function cdTapOp(run: CdRun, op: Op, now: number): CdAct {
  if (cdDue(run, now)) return act(true)
  if (!onBoard(run.phase)) return act()
  if (run.pick < 0) { run.bad = CD_BAD.first; run.badAt = now; return act(true) }
  run.op = run.op === op ? null : op; run.bad = ''
  return act(true)
}
export function cdUndo(run: CdRun, now: number): CdAct {
  if (cdDue(run, now)) return act(true)
  const m = onBoard(run.phase) ? run.steps.pop() : undefined
  if (!m) return act()
  run.slots[m.i] = m.a; run.slots[m.j] = m.b; run.pick = -1; run.op = null; run.bad = ''
  return { rows: [{ k: 'undo', n: run.steps.length, t: tOf(run, now) }], draw: true, over: null }
}
export function cdTick(run: CdRun, now: number): { draw: boolean; over: CdResult | null } {
  let draw = cdDue(run, now)
  if (run.phase === 'playing') {
    const left = Math.ceil((CD.CLOCK_MS - (now - run.t0)) / 1000)
    if (left !== run.left) { run.left = left; draw = true }
    if (run.bad && now - run.badAt >= CD.BAD_MS) { run.bad = ''; draw = true }
  }
  else if (run.phase === 'over') {
    const used = Math.floor((now - run.t0) / 1000)
    if (used !== run.used) { run.used = used; draw = true }
    if (run.bad && now - run.badAt >= CD.BAD_MS) { run.bad = ''; draw = true }
  }
  if (run.phase === 'done' && !run.sent && run.result && now - run.doneAt >= CD.DONE_MS) { run.sent = true; return { draw: true, over: run.result } }
  return { draw, over: null }
}

// ---- The phone's picture on the page.
export type CdState = 'play' | 'over' | 'cancelled'
// daily: today's board (else endless). day: the London day. seed: the endless board's seed. done: today's daily score when it is done (-1: not).
// run: the points of this run (boards in a row). best: the best run. sticky: a ?game=countdown preview; pv: its frozen run.
export type CdView = { game: 'countdown'; state: CdState; g: number; daily: boolean; day: number; seed: number; done: number; score: number; off: number; steps: number; ms: number; streak: number; run: number; best: number; isNew: boolean; late?: boolean; why: string | null; by: string | null; at: number; sticky?: boolean; pv?: CdRun }
const CD_STATES: readonly CdState[] = ['play', 'over', 'cancelled']
// How long each picture may stay with no newer event (the phone's own limits: 60 s with no touch, 60 s the result, 2.5 s the stop).
export const CD_HOLD_MS: Record<CdState, number> = { play: 65_000, over: 65_000, cancelled: 3000 }
export const isCountdown = (v: unknown): v is CdView => !!v && typeof v === 'object' && (v as { game?: unknown }).game === 'countdown'
export const cdAlive = (v: CdView, now: number): boolean => v.sticky === true || now - v.at < CD_HOLD_MS[v.state]

// The picture after one Countdown event. Junk: the picture stays. 'off': no game (another game's picture stays). 'round' draws nothing.
export function cdView<T>(prev: T | null, ev: unknown, now: number): T | CdView | null {
  const e = ev as Record<string, unknown> | null
  if (!e || typeof e !== 'object' || e.game !== 'countdown') return prev
  if (e.state === 'off') return isCountdown(prev) ? null : prev
  if (!CD_STATES.includes(e.state as CdState)) return prev
  const state = e.state as CdState
  const ok = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max
  const int = (v: unknown, max: number, or = 0) => (ok(v, 0, max) ? (v as number) : or)
  const over = state === 'over'
  if (over && !((e.score === 0 || e.score === 5 || e.score === 7 || e.score === 10) && ok(e.off, 0, 99_999) && ok(e.steps, 0, 5) && ok(e.ms, 0, CD.MAX_MS))) return prev
  return {
    game: 'countdown', state, g: int(e.g, 1_000_000), daily: e.daily === true, day: int(e.day, 100_000), seed: int(e.seed, 2_147_483_647), done: ok(e.done, 0, 10) ? (e.done as number) : -1,
    score: over ? (e.score as number) : 0, off: over ? (e.off as number) : 0, steps: over ? (e.steps as number) : 0, ms: over ? (e.ms as number) : 0,
    streak: int(e.streak, 100_000), run: int(e.run, 1_000_000), best: int(e.best, 1_000_000), isNew: over && e.new === true, ...(over && e.late === true ? { late: true } : {}),
    why: state === 'cancelled' && typeof e.why === 'string' ? e.why : null, by: typeof e.by === 'string' && ['menu', 'voice', 'again'].includes(e.by) ? e.by : null, at: now,
  }
}
// Open eyes only (the rps rule): calm while he plays; the plain face when the game stopped.
export const cdMood = (v: CdView): Mood | Look | undefined => (v.state === 'cancelled' ? undefined : 'calm')
// The board: a preview's frozen one, today's, or the endless board of the seed. null: none found (the game stops).
export const cdGame = (v: CdView): CdGame | null => (v.pv ? v.pv.game : v.state === 'cancelled' ? null : v.daily ? cdDaily(v.day) : cdEndless(v.seed || 1))

const WHY: Record<string, string> = { idle: 'No touch for a while', camera: 'My camera is off' }
// The panel's words, every line at most 20 characters (the one exception: the muted thumbs-up line, written as the brain's amendment 8 has it).
// big: the one thing to look at; mode and lines: under it; small and best: muted lines; thumbs: the muted result hint; again: the result's button.
export type CdText = { big: string; mode: string; lines: string[]; small: string; best: string; thumbs: string; again: string; say: string; status: string; hint: string }
export function cdText(v: CdView, run: CdRun): CdText {
  const none: CdText = { big: '', mode: '', lines: [], small: '', best: '', thumbs: '', again: '', say: '', status: '', hint: '' }
  const S = CD.CLOCK_MS / 1000, streak = v.streak > 0 ? `Daily streak ${v.streak}` : ''
  if (v.state === 'cancelled') return { ...none, big: 'Game stopped', lines: WHY[v.why ?? ''] ? [WHY[v.why ?? '']] : [], say: 'Game stopped.' }
  if (v.state === 'over') {
    const big = v.steps === 0 ? 'No answer' : v.score === 10 ? 'Exact!' : `${v.off} away`
    const jarvis = run.game ? ` Brixo's way: ${run.game.sol.steps.map(cdLine).join('; ')}.` : ''
    const pts = run.game ? `Target ${run.game.board.target} · ${v.score} pts` : `${v.score} points` // the target beside the score, so the sums can be checked (design-gate 2026-11-25); one line, so it fits sideways
    return { ...none, big, lines: [pts, ...(v.steps > 0 && v.score === 0 ? ['Within 10 scores'] : []), ...(v.late && v.score === 10 ? [`Overtime hit (${cdClock(v.ms)})`] : [])], thumbs: 'Thumbs up: next board', again: v.daily ? 'Play endless' : 'Next board',
      small: v.daily ? streak : `This run: ${v.run}`, best: v.daily ? '' : v.isNew ? 'New best run' : `Best run: ${v.best}`, say: `${big}. ${v.score} points.${v.late && v.score === 10 ? ' Got it in overtime.' : ''}${jarvis}` }
  }
  if (run.phase === 'ready') {
    if (v.done >= 0) return { ...none, big: 'Countdown', mode: 'Daily done today', lines: [`You scored ${v.done}`, 'Endless boards now'], small: v.best > 0 ? `Best run: ${v.best}` : '',
      say: `Countdown. Today's board is done: you scored ${v.done}. Endless boards now. Tap Start.` }
    const mode = v.daily ? "Today's board" : 'Endless board'
    return { ...none, big: 'Countdown', mode, lines: ['Reach the target', 'Tap 2 numbers + sign', 'Exact 10, near 5-7', `${S} seconds a board`], small: v.daily ? streak : v.best > 0 ? `Best run: ${v.best}` : '',
      say: `Countdown. ${mode}. Combine the six numbers with plus, minus, times and divide to make the target. Each number once. ${S} seconds. Tap Start.` }
  }
  const g = run.game, best = run.best
  if (run.phase === 'done') {
    const r = run.result, text = r && r.n > 0 && r.off === 0 ? 'Exact!' : r && !r.late && r.ms >= CD.CLOCK_MS ? "Time's up" : 'Done'
    return { ...none, status: text, say: text === 'Exact!' ? 'Exact!' : text === 'Done' ? 'Done.' : "Time's up." }
  }
  if (run.phase === 'ask') return { ...none, status: best ? `Closest: ${best.value}` : '', say: 'Time is up. Keep going?' }
  const status = run.bad || (best ? `Closest: ${best.value}` : 'Closest counts')
  return { ...none, status, hint: run.bad ? '' : run.pick >= 0 && !run.op ? 'Tap a sign' : 'Tap a number',
    say: run.bad ? run.bad + '.' : g ? `Target ${g.board.target}. Numbers: ${g.board.nums.join(', ')}.` : '' }
}

// ?desk=1&game=countdown&state=<name>: one state to look at in a plain browser. With the app present it is ignored.
export const CD_PREVIEWS = ['ready', 'readystreak', 'readydone', 'playing', 'picked', 'opped', 'step', 'bad', 'low', 'big', 'exact', 'timeup', 'ask', 'overtime', 'over', 'overlate', 'overdaily', 'overmiss', 'overnone', 'cancelled', 'cancelledcamera'] as const
const BASE: CdView = { game: 'countdown', state: 'play', g: 1, daily: true, day: 20781, seed: 0, done: -1, score: 0, off: 0, steps: 0, ms: 0, streak: 0, run: 0, best: 0, isNew: false, why: null, by: 'menu', at: 0, sticky: true }
export function previewCd(search: string, hasApp: boolean): CdView | null {
  const q = new URLSearchParams(search)
  if (hasApp || q.get('game') !== 'countdown' || q.get('demo') === '1') return null
  const name = q.get('state') ?? 'ready'
  if (!(CD_PREVIEWS as readonly string[]).includes(name)) return null
  const seed = Number(q.get('seed'))
  const game = Number.isInteger(seed) && seed > 0 ? cdEndless(seed) : { board: { nums: [75, 50, 8, 7, 3, 2], target: 812, large: 2 }, sol: cdSolve([75, 50, 8, 7, 3, 2], 812), seed: 0, tries: 1 }
  if (!game) return null
  const at = (k: number, o: Partial<CdRun> = {}): CdRun => {
    const r = newCd({ game }); cdBegin(r, 0, 0)
    for (const s of game.sol.steps.slice(0, k)) { const i = r.slots.indexOf(s.a), j = r.slots.findIndex((v, x) => v === s.b && x !== i); cdDo(r, i, s.op, j, 0) }
    return Object.assign(r, { sent: true }, o)
  }
  const N = game.sol.steps.length
  const exact = at(N, { left: 24 })
  const timeup = at(N - 1); cdFinish(timeup, CD.CLOCK_MS); timeup.left = 0
  const ask = at(Math.min(1, N - 1), { phase: 'ask', left: 0 }), overtime = at(Math.min(1, N - 1), { phase: 'over', left: 0, used: 72 })
  const none = at(0); cdFinish(none, CD.CLOCK_MS)
  const bad = at(1, { left: 27 })
  const filled = (r: CdRun) => r.slots.map((v, i) => ({ v, i })).filter((x): x is { v: number; i: number } => x.v != null)
  let hit = false
  for (const x of filled(bad)) for (const y of filled(bad)) {
    if (hit || x.i >= y.i) continue
    const hi = x.v >= y.v ? x : y, lo = hi === x ? y : x
    if (hi.v % lo.v !== 0) { cdDo(bad, hi.i, 'div', lo.i, 0); hit = true }
  }
  const big = at(0, { left: 20 })
  for (let k = 0; k < 2; k++) { const f = filled(big).sort((p, r) => r.v - p.v); cdDo(big, f[0].i, 'mul', f[1].i, 0) }
  const over = (o: Partial<CdView>): CdView => ({ ...BASE, state: 'over', ...o })
  const V: Record<string, CdView> = {
    ready: { ...BASE, pv: newCd({ game }) }, readystreak: { ...BASE, streak: 3, pv: newCd({ game }) }, readydone: { ...BASE, daily: false, seed: 7, done: 10, streak: 3, best: 41, pv: newCd({ game }) },
    playing: { ...BASE, pv: at(0) }, picked: { ...BASE, pv: at(0, { pick: 1 }) }, opped: { ...BASE, pv: at(0, { pick: 1, op: 'add' }) },
    step: { ...BASE, pv: at(1, { left: 31 }) }, bad: { ...BASE, pv: bad }, low: { ...BASE, pv: at(Math.min(2, N - 1), { left: 8 }) }, big: { ...BASE, pv: big },
    exact: { ...BASE, pv: exact }, timeup: { ...BASE, pv: timeup }, ask: { ...BASE, pv: ask }, overtime: { ...BASE, pv: overtime },
    overlate: over({ score: 10, steps: N, ms: 72_000, late: true, run: 10, best: 41, pv: exact }),
    over: over({ daily: false, seed: 7, score: 10, steps: N, ms: 21_500, streak: 3, run: 27, best: 41, pv: exact }),
    overdaily: over({ score: 10, steps: N, ms: 21_500, streak: 4, run: 10, best: 41, pv: exact }),
    overmiss: over({ pv: timeup, daily: false, seed: 7, off: timeup.result!.off, steps: timeup.result!.n, ms: timeup.result!.ms, score: timeup.result!.n ? cdPoints(timeup.result!.off) : 0, run: 17, best: 17, isNew: true }),
    overnone: over({ pv: none, daily: false, seed: 7, ms: 45_000, run: 0, best: 41 }),
    cancelled: { ...BASE, state: 'cancelled', why: 'idle' }, cancelledcamera: { ...BASE, state: 'cancelled', why: 'camera' },
  }
  return V[name]
}

// ?desk=1&game=countdown&demo=1 in a plain browser: the menu pick, as the phone sends it. The page then plays by touch.
export function runCdDemo(later: (fn: () => void, ms: number) => unknown): void {
  const q = new URLSearchParams(window.location.search), daily = q.get('daily') === '1'
  const day = Number(q.get('day')) || londonDay(Date.now()), seed = daily ? 0 : Number(q.get('seed')) || 7
  later(() => window.dispatchEvent(new CustomEvent('desk-game', { detail: { game: 'countdown', state: 'play', g: 1, daily, day, seed, done: -1, streak: 0, run: 0, best: 0, by: 'menu', at: 0 } })), 0)
}
