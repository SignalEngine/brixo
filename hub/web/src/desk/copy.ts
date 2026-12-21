import type { Look, Mood } from './faceState'

// Copy Me on the desk robot: Jarvis shows a row of hand shapes, Robin copies them in order, each won round adds one. The phone runs the game
// (desk-app CopyGame.kt) and sends a whole picture with every change; this page only draws the latest 'desk-game' event with game 'copy'.
export type CopyShape = 'rock' | 'paper' | 'scissors'
export type CopyState = 'ready' | 'show' | 'turn' | 'won' | 'miss' | 'over' | 'cancelled'
export type MissPhase = 'read' | 'seq' | 'new'
// len: the row's length now (after a won round: the next one's). n: shapes counted. i: the shape showing (-1 a gap, null: none). seq: the row
// (show and miss only). read / exp: the shape he showed and the one expected (miss). down: "Hand down". dim: the last 3 s of the wait.
// steady: "Hold it steady". left: tries left at this length. span, best, isNew: game over. intro: the first ready picture. sticky: a ?game=copy preview.
export type CopyView = {
  game: 'copy'; state: CopyState; len: number; n: number; i: number | null; seq: CopyShape[]; read: CopyShape | null; exp: CopyShape | null; down: boolean; dim: boolean; steady: boolean
  ph: MissPhase | null; left: number; span: number; best: number; isNew: boolean; intro: boolean; why: string | null; at: number; sticky?: boolean
}
const STATES: readonly CopyState[] = ['ready', 'show', 'turn', 'won', 'miss', 'over', 'cancelled']
const SHAPES: readonly string[] = ['rock', 'paper', 'scissors']
// How long each picture may stay with no newer event (the phone's own limits: 8 s a shape, 1.5 s a won or miss line, 10 s the over picture).
export const COPY_HOLD_MS: Record<CopyState, number> = { ready: 5000, show: 3000, turn: 12_000, won: 3000, miss: 4000, over: 12_000, cancelled: 3000 }
export const isCopy = (v: unknown): v is CopyView => !!v && typeof v === 'object' && (v as { game?: unknown }).game === 'copy'
export const copyAlive = (v: CopyView, now: number): boolean => v.sticky === true || now - v.at < COPY_HOLD_MS[v.state]

// The picture after one Copy Me event. Junk: the picture stays. 'off': no game (another game's picture stays).
export function copyView<T>(prev: T | null, ev: unknown, now: number): T | CopyView | null {
  const e = ev as Record<string, unknown> | null
  if (!e || typeof e !== 'object' || e.game !== 'copy') return prev
  if (e.state === 'off') return isCopy(prev) ? null : prev
  if (!STATES.includes(e.state as CopyState)) return prev
  const state = e.state as CopyState
  const int = (v: unknown, max: number, or: number) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max ? (v as number) : or)
  const shape = (v: unknown): CopyShape | null => (typeof v === 'string' && SHAPES.includes(v) ? (v as CopyShape) : null)
  const seq = Array.isArray(e.seq) ? e.seq.filter((x) => shape(x)).map((x) => x as CopyShape).slice(0, 99) : []
  if ((state === 'show' || (state === 'miss' && e.ph === 'seq')) && seq.length === 0) return prev
  const ph = state === 'miss' && (e.ph === 'read' || e.ph === 'seq' || e.ph === 'new') ? e.ph : null
  if (state === 'miss' && !ph) return prev
  return {
    game: 'copy', state, len: int(e.len, 99, 2), n: int(e.n, 99, 0), i: Number.isInteger(e.i) && (e.i as number) >= -1 && (e.i as number) < seq.length ? (e.i as number) : null, seq,
    read: state === 'turn' || state === 'miss' ? shape(e.read) : null, exp: state === 'miss' ? shape(e.exp) : null,
    down: state === 'turn' && e.down === true, dim: state === 'turn' && e.dim === true, steady: state === 'turn' && e.steady === true,
    ph, left: state === 'miss' ? int(e.left, 2, 0) : 0, span: state === 'over' ? int(e.span, 99, 0) : 0, best: state === 'over' ? int(e.best, 99, 0) : 0, isNew: state === 'over' && e.new === true,
    intro: state === 'ready' && e.intro === true, why: state === 'cancelled' && typeof e.why === 'string' ? e.why : null, at: now,
  }
}
// Open eyes only (the rps rule): calm while he plays; the plain face otherwise.
export const copyMood = (v: CopyView): Mood | Look | undefined => (v.state === 'cancelled' || v.state === 'miss' ? undefined : 'calm')

const WHY: Record<string, string> = { hand: "Can't see your hand", camera: 'My camera is off' }
const shapes = (n: number) => `${n} shape${n === 1 ? '' : 's'}`
// The panel's words, every line at most 20 characters. big: the one thing to look at; lines: under it; small: a muted line; say: for a screen reader.
export type CopyText = { big: string; lines: string[]; small: string; say: string }
export function copyText(v: CopyView): CopyText {
  if (v.state === 'ready') return v.intro ? { big: 'Watch me', lines: ['Copy in order'], small: '', say: 'Copy me. Watch the shapes, then copy them in order.' } : { big: 'Ready', lines: [], small: '', say: 'Ready.' }
  if (v.state === 'show') return { big: '', lines: [], small: '', say: v.i !== null && v.i >= 0 ? `${v.seq[v.i]}.` : '' }
  if (v.state === 'turn') {
    const line = v.steady ? 'Hold it steady' : v.down ? 'Hand down' : ''
    return { big: 'Your turn', lines: line ? [line] : [], small: '', say: v.steady ? 'Hold it steady.' : `${v.n} of ${v.len}.` }
  }
  if (v.state === 'won') return { big: `${shapes(v.len)} next`, lines: [], small: '', say: `${shapes(v.len)} next.` }
  if (v.state === 'miss') {
    if (v.ph === 'new') return { big: 'New shapes', lines: [], small: '', say: 'New shapes.' }
    const missed = v.left > 0 ? `Missed. ${v.left} try left` : 'Missed'
    return { big: v.ph === 'read' ? missed : '', lines: [], small: '', say: v.ph === 'read' ? `${missed}. Expected ${v.exp ?? 'a shape'}.` : '' }
  }
  if (v.state === 'over') return { big: shapes(v.span), lines: [`Best ${v.best}`, ...(v.isNew ? ['New best'] : [])], small: 'Thumbs up: again', say: `You got ${v.span}. Best ${v.best}.${v.isNew ? ' New best.' : ''}` }
  return { big: 'Game stopped', lines: WHY[v.why ?? ''] ? [WHY[v.why ?? '']] : [], small: '', say: 'Game stopped.' }
}

// ?desk=1&game=copy&state=<name>: one state to look at in a plain browser. With the app present it is ignored.
const BASE: CopyView = { game: 'copy', state: 'ready', len: 4, n: 0, i: null, seq: [], read: null, exp: null, down: false, dim: false, steady: false, ph: null, left: 0, span: 0, best: 0, isNew: false, intro: false, why: null, at: 0, sticky: true }
const ROW: CopyShape[] = ['rock', 'paper', 'scissors', 'paper']
const PREVIEW: Record<string, CopyView> = {
  ready: { ...BASE, intro: true, len: 2 }, ready2: { ...BASE },
  show: { ...BASE, state: 'show', seq: ROW, i: 1 }, showgap: { ...BASE, state: 'show', seq: ROW, i: -1 },
  turn: { ...BASE, state: 'turn', n: 0 }, turn2: { ...BASE, state: 'turn', n: 2, read: 'paper', down: true },
  steady: { ...BASE, state: 'turn', n: 1, steady: true }, dim: { ...BASE, state: 'turn', n: 2, dim: true },
  won: { ...BASE, state: 'won', len: 5, n: 4 },
  miss: { ...BASE, state: 'miss', seq: ROW, ph: 'read', read: 'rock', exp: 'scissors', left: 1, n: 2 }, miss2: { ...BASE, state: 'miss', seq: ROW, ph: 'read', exp: 'paper', left: 0, n: 1 },
  missseq: { ...BASE, state: 'miss', seq: ROW, ph: 'seq', i: 2, left: 1 }, missnew: { ...BASE, state: 'miss', seq: ROW, ph: 'new', left: 1 },
  over: { ...BASE, state: 'over', span: 5, best: 5, isNew: true }, overbest: { ...BASE, state: 'over', span: 3, best: 6 }, over0: { ...BASE, state: 'over', span: 0, best: 4 },
  cancelled: { ...BASE, state: 'cancelled', why: 'hand' }, cancelledcamera: { ...BASE, state: 'cancelled', why: 'camera' },
}
export const COPY_PREVIEWS = Object.keys(PREVIEW)
export function previewCopy(search: string, hasApp: boolean): CopyView | null {
  const q = new URLSearchParams(search)
  if (hasApp || q.get('game') !== 'copy') return null
  return PREVIEW[q.get('state') ?? 'ready'] ?? null
}
