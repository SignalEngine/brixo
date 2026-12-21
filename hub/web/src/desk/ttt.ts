import type { Look, Mood } from './faceState'
import { gameAlive, gameMood, gameView, startDots, GAME_HOLD_MS, type GameView } from './game'

// Noughts and crosses on the desk robot. The phone runs the game (desk-app TttGame.kt): it sees his pointing finger,
// takes his taps, picks Jarvis's squares and says who won. This page only draws the latest 'desk-game' event with game 'ttt'. Each event
// is a whole picture. He is X, Jarvis is O. Squares are 0-8, row * 3 + col.
export type Mark = 'X' | 'O' | null
export type TttState = 'ready' | 'turn' | 'think' | 'result' | 'cancelled'
export type TttWinner = 'james' | 'jarvis' | 'draw'
// cur: the square his finger is on (-1 none); fill: ms its ring takes to fill (0: no fill, the square is taken); last: the square just
// marked (-1 none); move: the square Jarvis is about to take (think only); line: the three winning squares. sticky: a ?game=ttt preview.
export type TttView = { game: 'ttt'; state: TttState; board: Mark[]; cur: number; fill: number; last: number; move: number; winner: TttWinner | null; line: number[] | null; why: string | null; at: number; sticky?: boolean }
const STATES: readonly TttState[] = ['ready', 'turn', 'think', 'result', 'cancelled']
// How long each picture may stay with no newer event (the phone's own limits are 60 s a go and 0.6 s a think). The result has no page
// timer: the phone holds it 6 s and sends 'off'.
export const TTT_HOLD_MS: Record<TttState, number> = { ready: 65_000, turn: 65_000, think: 3000, result: Infinity, cancelled: 4000 }

// Either game's picture. Only one game runs at a time (the phone sees to that).
export type Picture = GameView | TttView
export const isTtt = (v: Picture | null | undefined): v is TttView => !!v && (v as TttView).game === 'ttt'

// The picture after one noughts and crosses event. Junk: the picture stays. 'off': no game (a rock paper scissors picture stays).
export function tttView(prev: Picture | null, ev: unknown, now: number): Picture | null {
  const e = ev as Record<string, unknown> | null
  if (!e || typeof e !== 'object' || e.game !== 'ttt') return prev
  if (e.state === 'off') return isTtt(prev) ? null : prev
  if (!STATES.includes(e.state as TttState) || typeof e.board !== 'string' || !/^[XO.]{9}$/.test(e.board)) return prev
  const state = e.state as TttState
  const cell = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 8 ? (v as number) : -1)
  const board: Mark[] = [...e.board].map((c) => (c === '.' ? null : (c as 'X' | 'O')))
  const cur = state === 'turn' ? cell(e.cur) : -1
  const fill = cur >= 0 && board[cur] === null && Number.isInteger(e.fill) && (e.fill as number) > 0 && (e.fill as number) <= 5000 ? (e.fill as number) : 0
  const winner: TttWinner | null = state === 'result' && (e.winner === 'james' || e.winner === 'jarvis' || e.winner === 'draw') ? e.winner : null
  const line = winner && winner !== 'draw' && Array.isArray(e.line) && e.line.length === 3 && e.line.every((c) => cell(c) >= 0) ? (e.line as number[]) : null
  if (state === 'result' && (!winner || (winner !== 'draw' && !line))) return prev
  const last = cell(e.cell)
  return { game: 'ttt', state, board, cur, fill, last: last >= 0 && board[last] !== null ? last : -1, move: state === 'think' ? cell(e.move) : -1, winner, line, why: state === 'cancelled' && typeof e.why === 'string' ? e.why : null, at: now }
}

// One 'desk-game' event, whichever game it is from.
export function pictureOf(prev: Picture | null, ev: unknown, now: number): Picture | null {
  if ((ev as { game?: unknown } | null)?.game === 'ttt') return tttView(prev, ev, now)
  if (!isTtt(prev)) return gameView(prev, ev, now)
  return gameView(null, ev, now) ?? prev // a rock paper scissors event while noughts and crosses shows: only a picture replaces it, never an 'off' or junk
}
export const pictureAlive = (v: Picture | null, now: number): v is Picture => (isTtt(v) ? v.sticky === true || now - v.at < TTT_HOLD_MS[v.state] : gameAlive(v, now))
export const pictureDots = (v: Picture | null): 0 | 1 | 2 => (isTtt(v) ? 0 : startDots(v))
export const pictureHold = (v: Picture | null): number => (!v ? Infinity : isTtt(v) ? TTT_HOLD_MS[v.state] : GAME_HOLD_MS[v.state])
// Open eyes only (the rps rule): his go: calm. Jarvis wins: calm. He loses: surprised. A draw: curious. Jarvis's go and a stopped game: the plain face.
export const tttMood = (v: TttView): Mood | Look | undefined =>
  v.state === 'ready' || v.state === 'turn' ? 'calm' : v.state !== 'result' ? undefined : v.winner === 'jarvis' ? 'calm' : v.winner === 'james' ? 'surprised' : 'curious'
export const pictureMood = (v: Picture): Mood | Look | undefined => (isTtt(v) ? tttMood(v) : gameMood(v))

export const TTT_CELLS = ['top left', 'top middle', 'top right', 'middle left', 'the middle', 'middle right', 'bottom left', 'bottom middle', 'bottom right'] as const
const RESULT: Record<TttWinner, string> = { james: 'You win!', jarvis: 'Brixo wins', draw: 'Draw' }
const WHY: Record<string, string> = { hand: "Can't see your hand", idle: 'No move for a while', camera: 'My camera is off' }
// The panel's words. top: the status line beside Stop (at most 12 characters); lines: what to do, under the board (at most 20 each);
// sub: a small extra, hidden in landscape; say: for a screen reader.
export type TttText = { top: string; lines: string[]; sub: string; say: string }
export function tttText(v: TttView): TttText {
  if (v.state === 'ready') return { top: 'Your go', lines: ['Point to play'], sub: "You're X", say: "Noughts and crosses. You're X. Point at a square and hold, or tap it." }
  if (v.state === 'turn') return { top: 'Your go', lines: [v.cur < 0 ? 'Point to play' : v.board[v.cur] ? 'Taken, move on' : 'Hold to place'], sub: '', say: v.last >= 0 ? `Brixo took ${TTT_CELLS[v.last]}. Your go.` : '' }
  if (v.state === 'think') return { top: "Brixo's go", lines: [], sub: '', say: v.last >= 0 ? `You took ${TTT_CELLS[v.last]}.` : '' }
  if (v.state === 'result') return { top: RESULT[v.winner!], lines: ['Good game'], sub: '', say: RESULT[v.winner!] } // no fists prompt: the result owns the hands, then the menu rests 3 s (review P3-2)
  return { top: 'Game stopped', lines: WHY[v.why ?? ''] ? [WHY[v.why ?? '']] : [], sub: '', say: 'Game stopped.' }
}
// The win line's ends in a 3 x 3 box (each square is 1 wide): from the middle of the first square to the middle of the last, .3 longer at each end.
export function tttLineEnds(line: number[]): [number, number, number, number] {
  const x1 = (line[0] % 3) + 0.5, y1 = Math.floor(line[0] / 3) + 0.5, x2 = (line[2] % 3) + 0.5, y2 = Math.floor(line[2] / 3) + 0.5
  const dx = Math.sign(x2 - x1) * 0.3, dy = Math.sign(y2 - y1) * 0.3
  return [x1 - dx, y1 - dy, x2 + dx, y2 + dy]
}

// ?desk=1&game=ttt&state=<name>: one state to look at in a plain browser. With the app present it is ignored.
const marks = (s: string): Mark[] => [...s].map((c) => (c === '.' ? null : (c as 'X' | 'O')))
const BASE = { game: 'ttt', cur: -1, fill: 0, last: -1, move: -1, winner: null, line: null, why: null, at: 0, sticky: true } satisfies Partial<TttView>
const PREVIEW: Record<string, TttView> = {
  ready: { ...BASE, state: 'ready', board: marks('.........') },
  turn: { ...BASE, state: 'turn', board: marks('O...X....'), cur: 2, fill: 1000 },
  turntaken: { ...BASE, state: 'turn', board: marks('O...X....'), cur: 4 },
  turnnone: { ...BASE, state: 'turn', board: marks('O...X....'), last: 0 },
  think: { ...BASE, state: 'think', board: marks('O...X.X..'), last: 6, move: 2 },
  youwin: { ...BASE, state: 'result', board: marks('XOXOX.X.O'), last: 2, winner: 'james', line: [2, 4, 6] },
  jarviswins: { ...BASE, state: 'result', board: marks('XXOXO.O..'), last: 6, winner: 'jarvis', line: [2, 4, 6] },
  draw: { ...BASE, state: 'result', board: marks('XOXXOOOXX'), last: 8, winner: 'draw' },
  cancelled: { ...BASE, state: 'cancelled', board: marks('O...X....'), why: 'hand' },
  cancelledidle: { ...BASE, state: 'cancelled', board: marks('O...X....'), why: 'idle' },
  cancelledcamera: { ...BASE, state: 'cancelled', board: marks('.........'), why: 'camera' },
}
export const TTT_PREVIEWS = Object.keys(PREVIEW)
export function previewTtt(search: string, hasApp: boolean): TttView | null {
  const q = new URLSearchParams(search)
  if (hasApp || q.get('game') !== 'ttt' || q.get('demo') === '1') return null
  return PREVIEW[q.get('state') ?? 'ready'] ?? null
}

// ?desk=1&game=ttt&demo=1 in a plain browser: one scripted game, sent as the phone sends it, at the phone's timings (TttGame.kt): he takes
// the middle (a new cursor: 1.5 s), Jarvis slips, he forks and wins on the diagonal; the result for 6 s; the plain face.
type DemoEvent = Record<string, unknown> & { state: string }
export const TTT_DEMO: [number, DemoEvent][] = (() => {
  const out: [number, DemoEvent][] = []
  const b = [...'.........']
  const e = (ms: number, state: string, more: Record<string, unknown> = {}) => out.push([ms, { game: 'ttt', state, board: b.join(''), cur: -1, fill: 0, n: b.filter((c) => c !== '.').length, ...more, at: ms }])
  const his = (ms: number, cell: number, reply: number) => { b[cell] = 'X'; e(ms, 'think', { cell, via: 'point', move: reply }); b[reply] = 'O'; e(ms + 600, 'turn', { cell: reply, cur: cell }) }
  e(0, 'ready', { by: 'cross' })
  e(1200, 'turn', { cur: 4, fill: 1500 }); his(2700, 4, 1)
  e(3900, 'turn', { cur: 3, fill: 1000 }); e(4200, 'turn', { cur: 0, fill: 1000 }); his(5200, 0, 8)
  e(6400, 'turn', { cur: 3, fill: 1000 }); e(6700, 'turn', { cur: 6, fill: 1000 }); his(7700, 6, 3)
  e(8900, 'turn', { cur: 4 }); e(9200, 'turn', { cur: 2, fill: 1000 })
  b[2] = 'X'; e(10_200, 'result', { cell: 2, via: 'point', winner: 'james', line: [2, 4, 6] })
  e(16_200, 'off', { why: 'done' })
  return out
})()
export function runTttDemo(later: (fn: () => void, ms: number) => unknown): void {
  for (const [ms, ev] of TTT_DEMO) later(() => window.dispatchEvent(new CustomEvent('desk-game', { detail: ev })), ms)
}
