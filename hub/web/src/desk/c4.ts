import type { Look, Mood } from './faceState'
import { pictureAlive, pictureDots, pictureHold, pictureMood, pictureOf, type Picture } from './ttt'
import { copyAlive, copyMood, copyView, COPY_HOLD_MS, isCopy, type CopyView } from './copy'
import { isMenu, menuAlive, menuMood, menuView, MENU_HOLD_MS, type MenuView } from './menu'
import { edgeAlive, edgeMood, edgeView, EDGE_HOLD_MS, isEdge, type EdgeView } from './edge'
import { dotsAlive, dotsMood, dotsView, DOTS_HOLD_MS, isDots, type DotsView } from './dots'
import { cdAlive, cdMood, cdView, CD_HOLD_MS, isCountdown, type CdView } from './countdown'

// Connect 4 on the desk robot: the game of the 5-minute focus break. The phone runs it (desk-app FocusGame.kt): it sees his pointing
// finger, takes his taps, picks Jarvis's columns, says who won and ends the break at 5 minutes. This page only
// draws the latest 'desk-game' event with game 'c4'. Each event is a whole picture. He is X, Jarvis is O. Cells are 0-41, row * 7 + col,
// row 0 at the top.
export type Disc = 'X' | 'O' | null
export type C4State = 'ready' | 'turn' | 'think' | 'result' | 'over' | 'cancelled'
export type C4Winner = 'james' | 'jarvis' | 'draw'
// cur: the column his finger is over (-1 none); fill: ms its ring takes to fill (0: no fill, the column is full); last: the cell of the
// disc just dropped (-1 none); move: the column Jarvis is about to play (think only); line: the four winning cells; g: the game of this
// break (1, 2, ...); left: ms of the break left when this picture came (at). lock: the seconds before a next game may start (a result
// picture comes again each second with 3, 2, 1, 0). warn: his go is 5 s from a stop. sticky: a ?game=c4 preview (its clock stands still).
export type C4View = { game: 'c4'; state: C4State; board: Disc[]; cur: number; fill: number; last: number; move: number; winner: C4Winner | null; line: number[] | null; why: string | null; g: number; left: number; lock: number; warn: boolean; at: number; sticky?: boolean }
const STATES: readonly C4State[] = ['ready', 'turn', 'think', 'result', 'over', 'cancelled']
// How long each picture may stay with no newer event (the phone's own limits: 60 s a go, 0.6 s a think, 30 s a result, 4 s the two ends).
export const C4_HOLD_MS: Record<C4State, number> = { ready: 65_000, turn: 65_000, think: 3000, result: 35_000, over: 4000, cancelled: 4000 }
export const C4_LOW_MS = 30_000 // the last 30 s: the clock uses the alert colour

// Any game's picture, or the game menu's. Only one runs at a time (the phone sees to that).
export type Scene = Picture | C4View | MenuView | CopyView | EdgeView | DotsView | CdView
export const isC4 = (v: Scene | null | undefined): v is C4View => !!v && (v as C4View).game === 'c4'
// The top disc of a column: its cell, or -1 when the column is empty.
export const c4Top = (board: Disc[], col: number): number => { for (let r = 0; r < 6; r++) if (board[r * 7 + col]) return r * 7 + col; return -1 }

// The picture after one connect 4 event. Junk: the picture stays. 'off': no game (another game's picture stays).
export function c4View(prev: Scene | null, ev: unknown, now: number): Scene | null {
  const e = ev as Record<string, unknown> | null
  if (!e || typeof e !== 'object' || e.game !== 'c4') return prev
  if (e.state === 'off') return isC4(prev) ? null : prev
  if (!STATES.includes(e.state as C4State) || typeof e.board !== 'string' || !/^[XO.]{42}$/.test(e.board)) return prev
  const state = e.state as C4State
  const int = (v: unknown, max: number, or: number) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max ? (v as number) : or)
  const board: Disc[] = [...e.board].map((c) => (c === '.' ? null : (c as 'X' | 'O')))
  const cur = state === 'turn' ? int(e.cur, 6, -1) : -1
  const fill = cur >= 0 && board[cur] === null ? int(e.fill, 5000, 0) : 0 // board[cur] is the column's top cell: empty = the column has room
  const winner: C4Winner | null = state === 'result' && (e.winner === 'james' || e.winner === 'jarvis' || e.winner === 'draw') ? e.winner : null
  const line = winner && winner !== 'draw' && Array.isArray(e.line) && e.line.length === 4 && e.line.every((c) => int(c, 41, -1) >= 0) ? (e.line as number[]) : null
  if (state === 'result' && (!winner || (winner !== 'draw' && !line))) return prev
  const played = int(e.col, 6, -1)
  return { game: 'c4', state, board, cur, fill, last: played < 0 ? -1 : c4Top(board, played), move: state === 'think' ? int(e.move, 6, -1) : -1, winner, line,
    why: state === 'cancelled' && typeof e.why === 'string' ? e.why : null, g: int(e.g, 99, 1) || 1, left: state === 'over' ? 0 : int(e.left, 300_000, 0), lock: state === 'result' ? int(e.lock, 3, 0) : 0, warn: state === 'turn' && e.warn === true, at: now }
}

// One 'desk-game' event, whichever game (or the menu) it is from.
export function sceneOf(prev: Scene | null, ev: unknown, now: number): Scene | null {
  const g = (ev as { game?: unknown } | null)?.game
  if (g === 'menu') return menuView(prev, ev, now)
  if (g === 'c4') return c4View(prev, ev, now)
  if (g === 'copy') return copyView(prev, ev, now)
  if (g === 'edge') return edgeView(prev, ev, now)
  if (g === 'dots') return dotsView(prev, ev, now)
  if (g === 'countdown') return cdView(prev, ev, now)
  if (!isC4(prev) && !isMenu(prev) && !isCopy(prev) && !isEdge(prev) && !isDots(prev) && !isCountdown(prev)) return pictureOf(prev, ev, now)
  return pictureOf(null, ev, now) ?? prev // another game's event while connect 4 or the menu shows: only a picture replaces it, never an 'off' or junk
}
export const sceneAlive = (v: Scene | null, now: number): v is Scene => (isCountdown(v) ? cdAlive(v, now) : isDots(v) ? dotsAlive(v, now) : isEdge(v) ? edgeAlive(v, now) : isCopy(v) ? copyAlive(v, now) : isMenu(v) ? menuAlive(v, now) : isC4(v) ? v.sticky === true || now - v.at < C4_HOLD_MS[v.state] : pictureAlive(v, now))
export const sceneDots = (v: Scene | null): 0 | 1 | 2 => (isC4(v) || isMenu(v) || isCopy(v) || isEdge(v) || isDots(v) || isCountdown(v) ? 0 : pictureDots(v))
export const sceneHold = (v: Scene | null): number => (isCountdown(v) ? CD_HOLD_MS[v.state] : isDots(v) ? DOTS_HOLD_MS[v.state] : isEdge(v) ? EDGE_HOLD_MS[v.state] : isCopy(v) ? COPY_HOLD_MS[v.state] : isMenu(v) ? MENU_HOLD_MS[v.state] : isC4(v) ? C4_HOLD_MS[v.state] : pictureHold(v))
// Open eyes only (the rps rule): his go and "Back to work": calm. Jarvis wins: calm. He loses: surprised. A draw: curious. Jarvis's go and a stopped game: the plain face.
export const c4Mood = (v: C4View): Mood | Look | undefined =>
  v.state === 'ready' || v.state === 'turn' || v.state === 'over' ? 'calm' : v.state !== 'result' ? undefined : v.winner === 'jarvis' ? 'calm' : v.winner === 'james' ? 'surprised' : 'curious'
export const sceneMood = (v: Scene): Mood | Look | undefined => (isCountdown(v) ? cdMood(v) : isDots(v) ? dotsMood(v) : isEdge(v) ? edgeMood(v) : isCopy(v) ? copyMood(v) : isMenu(v) ? menuMood(v) : isC4(v) ? c4Mood(v) : pictureMood(v))
// The ms of the break left now. A preview's clock stands still.
export const c4Left = (v: C4View, now: number): number => (v.sticky ? v.left : Math.max(0, v.left - (now - v.at)))
// The corner clock needs a redraw every second while a connect 4 board shows.
export const c4Ticks = (v: Scene | null, now: number): boolean => isC4(v) && v.state !== 'over' && sceneAlive(v, now)

const RESULT: Record<C4Winner, string> = { james: 'You win!', jarvis: 'Brixo wins', draw: 'Draw' }
const WHY: Record<string, string> = { hand: "Can't see your hand", idle: 'No move for a while', camera: 'My camera is off' }
// The panel's words. lines: under the board, the status first, then what to do (at most 20 characters each, at most 2). big: the one
// line of the "Back to work" picture (at most 12 characters). say: for a screen reader.
export type C4Text = { lines: string[]; big: string; say: string }
export function c4Text(v: C4View): C4Text {
  const colOf = (cell: number) => (cell % 7) + 1
  if (v.state === 'ready') return { lines: [v.g > 1 ? 'New game' : '5 min break', 'Point to play'], big: '', say: 'Connect 4. You go first. Point at a column and hold, or tap it.' }
  if (v.state === 'turn') return { lines: [v.warn ? 'Still there?' : 'Your go', v.cur < 0 ? 'Point to play' : v.board[v.cur] ? 'Full, move on' : 'Hold to drop'], big: '', say: v.last >= 0 ? `Brixo played column ${colOf(v.last)}. Your go.` : '' }
  if (v.state === 'think') return { lines: ['My go'], big: '', say: v.last >= 0 ? `You played column ${colOf(v.last)}.` : '' }
  if (v.state === 'result') return { lines: [RESULT[v.winner!], v.lock > 0 ? `Play again in ${v.lock}` : 'Play again? Point'], big: '', say: `${RESULT[v.winner!]} Point to play again.` }
  if (v.state === 'over') return { lines: [], big: 'Back to work', say: 'The break is over. Back to work.' }
  return { lines: ['Game stopped', ...(WHY[v.why ?? ''] ? [WHY[v.why ?? '']] : [])], big: '', say: 'Game stopped.' }
}
// The win bar's ends in the board's 7 x 7 box (each square is 1 wide; the top row is the cursor's, so a cell's row is one lower): from the
// middle of the first cell to the middle of the last.
export function c4LineEnds(line: number[]): [number, number, number, number] {
  const a = line[0], b = line[3]
  return [(a % 7) + 0.5, Math.floor(a / 7) + 1.5, (b % 7) + 0.5, Math.floor(b / 7) + 1.5]
}

// ?desk=1&game=c4&state=<name>: one state to look at in a plain browser. With the app present it is ignored.
// A board from its 7 columns, each written from the bottom up.
const grid = (...cols: string[]): Disc[] => { const b: Disc[] = Array(42).fill(null); cols.forEach((s, c) => [...s].forEach((ch, i) => { b[(5 - i) * 7 + c] = ch as 'X' | 'O' })); return b }
const MID = grid('', '', 'O', 'XO', 'X', '', '')
const BASE = { game: 'c4', cur: -1, fill: 0, last: -1, move: -1, winner: null, line: null, why: null, g: 1, left: 272_000, lock: 0, warn: false, at: 0, sticky: true } satisfies Partial<C4View>
const PREVIEW: Record<string, C4View> = {
  ready: { ...BASE, state: 'ready', board: grid('', '', '', '', '', '', ''), left: 300_000 },
  turn: { ...BASE, state: 'turn', board: MID, cur: 5, fill: 1000 },
  turnfull: { ...BASE, state: 'turn', board: grid('', '', '', 'XOXOXO', '', '', ''), cur: 3 },
  turnnone: { ...BASE, state: 'turn', board: MID, last: 37 },
  think: { ...BASE, state: 'think', board: grid('', '', 'O', 'XO', 'X', 'X', ''), last: 40, move: 6 },
  youwin: { ...BASE, state: 'result', board: grid('', '', 'O', 'XO', 'XO', 'X', 'X'), last: 41, winner: 'james', line: [38, 39, 40, 41] },
  jarviswins: { ...BASE, state: 'result', board: grid('X', '', 'OOOO', 'XX', 'X', '', ''), last: 16, winner: 'jarvis', line: [16, 23, 30, 37] },
  draw: { ...BASE, state: 'result', board: grid('XXXOOO', 'OOOXXX', 'XXXOOO', 'OOOXXX', 'XXXOOO', 'OOOXXX', 'XXXOOO'), last: 6, winner: 'draw', left: 41_000 },
  low: { ...BASE, state: 'turn', board: MID, cur: 1, fill: 1000, left: 25_000 },
  over: { ...BASE, state: 'over', board: MID, left: 0 },
  cancelled: { ...BASE, state: 'cancelled', board: MID, why: 'hand' },
  cancelledidle: { ...BASE, state: 'cancelled', board: MID, why: 'idle' },
  cancelledcamera: { ...BASE, state: 'cancelled', board: grid('', '', '', '', '', '', ''), why: 'camera', left: 300_000 },
}
export const C4_PREVIEWS = Object.keys(PREVIEW)
export function previewC4(search: string, hasApp: boolean): C4View | null {
  const q = new URLSearchParams(search)
  if (hasApp || q.get('game') !== 'c4' || q.get('demo') === '1') return null
  return PREVIEW[q.get('state') ?? 'ready'] ?? null
}

// ?desk=1&game=c4&demo=1 in a plain browser: one scripted game, sent as the phone sends it, at the phone's timings (FocusGame.kt), with
// 36 s of the break left so the clock uses the alert colour on the way: the ready picture has its 2 s; he plays 3, 4, 5, Jarvis blocks one end, he
// wins along the bottom on 6; the result counts its lock down (3, 2, 1, 0, a second each); then "Back to work" for 4 s; the plain face.
type DemoEvent = Record<string, unknown> & { state: string }
export const C4_DEMO: [number, DemoEvent][] = (() => {
  const out: [number, DemoEvent][] = []
  const b = Array<string>(42).fill('.')
  const drop = (col: number, who: 'X' | 'O') => { for (let r = 5; r >= 0; r--) if (b[r * 7 + col] === '.') { b[r * 7 + col] = who; return } }
  const e = (ms: number, state: string, more: Record<string, unknown> = {}) => out.push([ms, { game: 'c4', state, board: b.join(''), cur: -1, fill: 0, n: b.filter((c) => c !== '.').length, g: 1, left: Math.max(0, 36_000 - ms), ...more, at: ms }])
  const his = (ms: number, col: number, reply: number, how: string) => { drop(col, 'X'); e(ms, 'think', { col, via: 'point', move: reply, how, score: 0 }); drop(reply, 'O'); e(ms + 600, 'turn', { col: reply, cur: col, fill: 1500 }) }
  e(0, 'ready', { by: 'thumbs' })
  e(2000, 'turn', { cur: 3, fill: 1500 }); his(3500, 3, 3, 'search')
  e(5300, 'turn', { cur: 4, fill: 1000 }); his(6300, 4, 4, 'search')
  e(8100, 'turn', { cur: 5, fill: 1000 }); his(9100, 5, 2, 'block')
  e(10_900, 'turn', { cur: 6, fill: 1000 })
  drop(6, 'X'); e(11_900, 'result', { col: 6, via: 'point', winner: 'james', line: [38, 39, 40, 41], lock: 3 })
  for (const lock of [2, 1, 0]) e(11_900 + (3 - lock) * 1000, 'result', { col: 6, winner: 'james', line: [38, 39, 40, 41], lock })
  e(15_900, 'over', { left: 0, why: 'time' })
  e(19_900, 'off', { why: 'time' })
  return out
})()
export function runC4Demo(later: (fn: () => void, ms: number) => unknown): void {
  for (const [ms, ev] of C4_DEMO) later(() => window.dispatchEvent(new CustomEvent('desk-game', { detail: ev })), ms)
}
