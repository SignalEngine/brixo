import type { Look, Mood } from './faceState'
import { GAME_LINES, type Line, type LineMoment } from './gameLines'

// Rock paper scissors on the desk robot. The phone runs the game (desk-app RpsGame.kt): it sees the pumps, fixes Jarvis's pick, reads his hand and
// keeps the score. This page only draws the latest 'desk-game' event. Each event is a whole picture of the game, so a page that loads mid-game
// is right from its first event. the first score = his, jarvis = Jarvis's; his = his shape, pick = Jarvis's.
export type Shape = 'rock' | 'paper' | 'scissors'
// dots1, dots2: start pumps 1 and 2 from idle. Not a game picture: a small dot row, nothing else on the face changes.
export type GameState = 'ready' | 'count' | 'shoot' | 'reveal' | 'again' | 'match' | 'cancelled' | 'dots1' | 'dots2'
export type Winner = 'james' | 'jarvis' | 'draw'
// n: count = his pumps so far (1-3); again = misses in a row; dots = 1 or 2. voice: this ready picture opens a game started by voice or from the game menu (he has not pumped yet).
// sticky: a ?game= preview, never dropped. low: the fist or the throw was below the camera's picture ("Lift your hand"). line: what Jarvis says at this picture (set by the face page; null = the plain words). at: when this page got the event.
export type GameView = { state: GameState; n: number; round: number; james: number; jarvis: number; pick: Shape | null; his: Shape | null; winner: Winner | null; why: string | null; voice: boolean; low: boolean; line: Line | null; at: number; sticky?: boolean }
const SHAPES: readonly Shape[] = ['rock', 'paper', 'scissors']
const STATES: readonly GameState[] = ['ready', 'count', 'shoot', 'reveal', 'again', 'match', 'cancelled', 'dots1', 'dots2']
// How long each picture may stay with no newer event. The phone moves on sooner (RpsGame.kt); this is the backstop for a phone that went quiet.
// The match picture has no page timer: the phone holds it 6 s and sends 'off'. cancelled and the start dots end by this hold.
export const GAME_HOLD_MS: Record<GameState, number> = { ready: 25_000, count: 25_000, shoot: 3000, reveal: 5000, again: 5000, match: Infinity, cancelled: 2500, dots1: 1200, dots2: 1200 }

// The picture after one 'desk-game' event. Not a game event, or one that cannot be drawn: the picture stays. 'off': no game.
// Jarvis's pick is in the event from the 3rd pump on (for Hub's log), but it is only in the picture at the reveal: at "Shoot!" his side
// shows a closed fist, so his hand cannot be copied.
export function gameView(prev: GameView | null, ev: unknown, now: number): GameView | null {
  const e = ev as Record<string, unknown> | null
  if (!e || typeof e !== 'object' || e.game !== 'rps') return prev
  if (e.state === 'off') return null
  if (!STATES.includes(e.state as GameState)) return prev
  const int = (v: unknown, max: number) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max ? (v as number) : 0)
  const shape = (v: unknown): Shape | null => (SHAPES.includes(v as Shape) ? (v as Shape) : null)
  const counted = e.state === 'count' ? int(e.n, 3) : 0
  const state: GameState = e.state === 'count' && counted === 0 ? 'ready' : (e.state as GameState)
  const n = state === 'count' ? counted : state === 'again' ? int(e.n, 3) : state === 'dots1' ? 1 : state === 'dots2' ? 2 : 0
  const pick = state === 'reveal' ? shape(e.pick) : null
  const his = state === 'reveal' ? shape(e.his) : null
  const winner: Winner | null = state === 'reveal' && (e.winner === 'james' || e.winner === 'jarvis' || e.winner === 'draw') ? e.winner
    : state === 'match' && (e.winner === 'james' || e.winner === 'jarvis') ? e.winner : null
  if ((state === 'reveal' && (!pick || !his || !winner)) || (state === 'match' && !winner)) return prev
  return { state, n, round: Math.max(1, int(e.round, 99)), james: int(e.james, 2), jarvis: int(e.jarvis, 2), pick, his, winner, why: state === 'cancelled' && typeof e.why === 'string' ? e.why : null, voice: state === 'ready' && (e.by === 'voice' || e.by === 'menu'), low: (state === 'ready' || state === 'again') && e.low === true, line: null, at: now }
}
export const gameAlive = (v: GameView | null, now: number): v is GameView => !!v && (v.sticky === true || now - v.at < GAME_HOLD_MS[v.state])
// 1 or 2 while the picture is the start dots, else 0.
export const startDots = (v: GameView | null): 0 | 1 | 2 => (v?.state === 'dots1' ? 1 : v?.state === 'dots2' ? 2 : 0)

// A rock paper scissors picture (noughts and crosses and connect 4 pictures carry a game name).
export const isRps = (v: unknown): v is GameView => !!v && typeof v === 'object' && !('game' in (v as object))
// The moment Jarvis has a line for: a round's result, the match's result, a throw he did not catch. null: nothing to say.
export function lineMoment(v: GameView): LineMoment | null {
  if (v.state === 'reveal') return v.winner === 'james' ? 'win' : v.winner === 'jarvis' ? 'lose' : 'draw'
  if (v.state === 'match') return v.winner === 'james' ? 'matchwin' : 'matchlose'
  return v.state === 'again' ? 'again' : null
}
// The picture with Jarvis's line for it. Any other picture (or another game's) comes back as it is.
export function withLine<T>(v: T, pick: (m: LineMoment) => Line): T {
  if (!isRps(v)) return v
  const m = lineMoment(v)
  return m ? { ...v, line: pick(m) } : v
}

// The face while a game is on. Only looks with plain open eyes: flat, closed or symbol eyes read as the mute mark on the small face.
// Jarvis wins: calm (smug, sideeye and excited were passed over: half-closed lids, or ^ ^ eyes). He loses: surprised. A draw, or a hand he did not catch: curious.
export function gameMood(v: GameView): Mood | Look | undefined {
  if (v.state === 'reveal' || v.state === 'match') return v.winner === 'jarvis' ? 'calm' : v.winner === 'james' ? 'surprised' : 'curious'
  return v.state === 'again' ? 'curious' : undefined
}

export const COUNT_WORDS = ['Rock…', 'Paper…', 'Scissors…'] as const
const RESULT: Record<Winner, string> = { james: 'You win', jarvis: 'Brixo wins', draw: 'Draw' }
const WHY: Record<string, string> = { hand: "Can't see your hand", idle: 'No pumps for a while', camera: 'My camera is off' }
// The panel's words for a picture, top to bottom. top: small line above; big: the one big word; lines: what to read or do; score: the score, big
// (You first); after: lines under the score; sub: a small extra, hidden in landscape; say: for a screen reader. Every line is at most 20 characters.
export type GameText = { top: string; big: string; lines: string[]; score: string; after: string[]; sub: string; say: string }
export function gameText(v: GameView): GameText {
  const t: GameText = { top: `Round ${v.round} · ${v.james}–${v.jarvis}`, big: '', lines: [], score: '', after: [], sub: '', say: '' }
  const score = `${v.james} – ${v.jarvis}`
  if (v.state === 'ready') return v.voice
    ? { ...t, top: 'You · Brixo', lines: ['Show me your hand', 'Pump 3 times'], sub: 'Fist side-on', say: 'Rock paper scissors. Show me your hand, then pump your fist 3 times, side on.' }
    : { ...t, top: 'You · Brixo', lines: ['Pump 3 times', v.low ? 'Lift your hand' : 'Fist side-on'], sub: 'First to 2', say: 'Rock paper scissors. Pump your fist 3 times, side on.' }
  if (v.state === 'count') return { ...t, big: COUNT_WORDS[v.n - 1] ?? '', say: (COUNT_WORDS[v.n - 1] ?? '').replace('…', '') }
  if (v.state === 'shoot') return { ...t, big: 'Shoot!', say: 'Shoot.' }
  if (v.state === 'reveal') return { ...t, lines: [v.line?.text ?? RESULT[v.winner!]], score, say: `You played ${v.his}, Brixo played ${v.pick}. ${RESULT[v.winner!]}. You ${v.james}, Brixo ${v.jarvis}.` }
  if (v.state === 'again') return { ...t, lines: [v.line?.text ?? "Didn't catch that", 'Go again', v.low ? 'Lift your hand' : v.n >= 2 ? 'Fingers up, still' : 'Fingers up'], say: "Didn't catch that. Go again, fingers up." }
  if (v.state === 'match') return { ...t, top: '', lines: [v.line?.text ?? (v.winner === 'james' ? 'You win!' : 'Brixo wins')], score, after: ['Play again: pump 3x'], say: matchText(v) }
  if (v.state === 'cancelled') return { ...t, top: '', lines: ['Game stopped', ...(WHY[v.why ?? ''] ? [WHY[v.why ?? '']] : [])], say: 'Game stopped.' }
  return { ...t, top: '' } // the start dots: no words
}
// The match result for a screen reader: the winner and the score, higher number first.
export const matchText = (v: GameView): string => `${v.winner === 'james' ? 'You win' : 'Brixo wins'} ${Math.max(v.james, v.jarvis)}–${Math.min(v.james, v.jarvis)}`

// ?desk=1&game=rps&state=<name>: one state to look at in a plain browser (the design gate has no phone). With the app present it is ignored.
const BASE = { n: 0, round: 2, james: 1, jarvis: 0, pick: null, his: null, winner: null, why: null, voice: false, low: false, line: null, at: 0, sticky: true } satisfies Omit<GameView, 'state'>
const L = (m: LineMoment): Line => ({ moment: m, i: 0, text: GAME_LINES[m][0] })
const PREVIEW: Record<string, GameView> = {
  ready: { ...BASE, state: 'ready', round: 1, james: 0 },
  readylow: { ...BASE, state: 'ready', round: 1, james: 0, low: true },
  readyvoice: { ...BASE, state: 'ready', round: 1, james: 0, voice: true },
  count1: { ...BASE, state: 'count', n: 1 }, count2: { ...BASE, state: 'count', n: 2 }, count3: { ...BASE, state: 'count', n: 3 },
  shoot: { ...BASE, state: 'shoot' },
  youwin: { ...BASE, state: 'reveal', round: 3, james: 2, jarvis: 1, pick: 'scissors', his: 'rock', winner: 'james', line: L('win') },
  jarviswins: { ...BASE, state: 'reveal', round: 1, james: 0, jarvis: 1, pick: 'scissors', his: 'paper', winner: 'jarvis', line: L('lose') },
  draw: { ...BASE, state: 'reveal', round: 3, james: 1, jarvis: 1, pick: 'rock', his: 'rock', winner: 'draw', line: L('draw') },
  again: { ...BASE, state: 'again', n: 1, line: L('again') }, again2: { ...BASE, state: 'again', n: 2, line: L('again') },
  againlow: { ...BASE, state: 'again', n: 1, low: true, line: L('again') },
  matchyou: { ...BASE, state: 'match', round: 3, james: 2, jarvis: 1, winner: 'james', line: L('matchwin') },
  matchjarvis: { ...BASE, state: 'match', round: 2, james: 0, jarvis: 2, winner: 'jarvis', line: L('matchlose') },
  cancelled: { ...BASE, state: 'cancelled', why: 'hand' },
  dots1: { ...BASE, state: 'dots1', n: 1, round: 1, james: 0 }, dots2: { ...BASE, state: 'dots2', n: 2, round: 1, james: 0 },
}
export const GAME_PREVIEWS = Object.keys(PREVIEW)
export function previewGame(search: string, hasApp: boolean): GameView | null {
  const q = new URLSearchParams(search)
  if (hasApp || q.get('game') !== 'rps' || q.get('demo') === '1') return null
  return PREVIEW[q.get('state') ?? 'ready'] ?? null
}

// ?desk=1&game=rps&demo=1 in a plain browser: one scripted match, sent as the phone sends it, at the phone's timings (RpsGame.kt), so a
// recording shows the real motion: the start dots, ready, three rounds (Jarvis wins, he wins, he wins), the match picture for 6 s, the plain face.
// [ms from the start, the event]. One round: 600 ms to the first pump, a pump every 200 ms, "Shoot!" 350 ms after the 3rd, the read 800 ms, the reveal 2200 ms.
type DemoEvent = Record<string, unknown> & { state: string }
export const DEMO: [number, DemoEvent][] = (() => {
  const out: [number, DemoEvent][] = []
  let score = { james: 0, jarvis: 0 }, round = 1
  const e = (ms: number, state: string, more: Record<string, unknown> = {}) => out.push([ms, { game: 'rps', state, round, ...score, n: 0, ...more, at: ms }])
  out.push([0, { game: 'rps', state: 'dots1', round: 0, james: 0, jarvis: 0, n: 1, at: 0 }], [200, { game: 'rps', state: 'dots2', round: 0, james: 0, jarvis: 0, n: 2, at: 200 }])
  let t = 400
  e(t, 'ready', { by: 'pumps' })
  const rounds: [Shape, Shape, Winner][] = [['scissors', 'paper', 'jarvis'], ['rock', 'paper', 'james'], ['scissors', 'rock', 'james']] // Jarvis's pick, his hand, who wins
  for (const [pick, his, winner] of rounds) {
    e(t + 600, 'count', { n: 1 }); e(t + 800, 'count', { n: 2 }); e(t + 1000, 'count', { n: 3, pick }); e(t + 1350, 'shoot', { pick })
    score = { james: score.james + (winner === 'james' ? 1 : 0), jarvis: score.jarvis + (winner === 'jarvis' ? 1 : 0) }
    e(t + 2150, 'reveal', { pick, his, winner, votes: [0, 0, 0, 0], window: 1 })
    t += 2150 + 2200
    if (score.james === 2 || score.jarvis === 2) break
    round++; e(t, 'ready')
  }
  e(t, 'match', { winner: score.james === 2 ? 'james' : 'jarvis' }); e(t + 6000, 'off', { why: 'done' })
  return out
})()
export function runGameDemo(later: (fn: () => void, ms: number) => unknown): void {
  for (const [ms, ev] of DEMO) later(() => window.dispatchEvent(new CustomEvent('desk-game', { detail: ev })), ms)
}
