// What the Talk screen shows, as a pure function of the messages Hub sends. No DOM.
export type TalkState = 'connecting' | 'listening' | 'thinking' | 'speaking' | 'ended'
export type TalkView = {
  state: TalkState
  you: string // his latest words
  lily: string // her current turn: a new turn replaces it
  turn: number | null // which turn `lily` belongs to
  acting: boolean
  result: string | null // what an action returned; cleared when he next speaks
  ask: { id: number; text: string; name?: boolean } | null
  error: string | null
}
// 'ready' is not from Hub: the client sends it once mic, speaker and socket are open.
export type TalkMsg =
  | { type: 'ready' }
  | { type: 'state'; state: 'listening' | 'thinking' | 'speaking' }
  | { type: 'you'; text: string; final?: boolean }
  | { type: 'clause'; turn: number; text: string }
  | { type: 'ask'; id: number; text: string; name?: boolean }
  | { type: 'asked'; id: number }
  | { type: 'acting' }
  | { type: 'actDone'; text: string; more?: boolean }
  | { type: 'error'; message: string }
  | { type: 'ended'; reason?: string }
  | { type: 'duck' | 'restore' | 'flush' | 'timing' | 'turnDone' | 'visemes' }

const ENDED: Record<string, string> = {
  error: 'Lost the connection.',
  silence: 'Ended after a quiet spell.',
  time: 'Ended: that hit the time limit.',
}

export const initialView = (): TalkView => ({ state: 'connecting', you: '', lily: '', turn: null, acting: false, result: null, ask: null, error: null })

export function talkView(v: TalkView, m: TalkMsg): TalkView {
  if (v.state === 'ended') return v // nothing changes after the end
  switch (m.type) {
    case 'ready': return { ...v, state: 'listening' }
    case 'state': return { ...v, state: m.state }
    case 'you': return { ...v, you: m.text, result: null, error: null }
    case 'clause': return m.turn === v.turn ? { ...v, lily: `${v.lily} ${m.text}`.trim(), error: null } : { ...v, turn: m.turn, lily: m.text, error: null }
    case 'ask': return { ...v, ask: { id: m.id, text: m.text, ...(m.name ? { name: true } : {}) } }
    case 'asked': return v.ask?.id === m.id ? { ...v, ask: null } : v
    case 'acting': return { ...v, acting: true, result: null }
    case 'actDone': return { ...v, acting: m.more === true, result: m.text || null }
    case 'error': return { ...v, error: m.message }
    case 'ended': return { ...v, state: 'ended', acting: false, ask: null, error: v.error ?? ENDED[m.reason ?? ''] ?? null }
    default: return v // duck, restore, flush, timing, turnDone: audio business, not the screen's. visemes: the desk robot's mouth; this page has none
  }
}

// The recent conversation shown above the live words (GET /api/turns): the same one Telegram and the app share.
export type TalkTurn = { at: string; source: 'telegram' | 'app' | 'talk' | 'say' | 'push'; who: 'james' | 'lily'; text: string }
export type TalkTurnRow = { who: string; text: string; tag: string | null }
export const SOURCE_TAG: Record<string, string> = { telegram: 'on Telegram', say: 'from a session' }

// The most recent `max` turns, oldest first, as rows. Only Telegram and session turns get a tag; an unknown source gets none rather than a guess.
export function turnRows(turns: TalkTurn[] | null | undefined, max = 12, name = 'Brixo'): TalkTurnRow[] {
  if (!Array.isArray(turns)) return []
  return turns.slice(-max).map((t) => ({ who: t.who === 'james' ? 'You' : name, text: t.text, tag: SOURCE_TAG[t.source] ?? null }))
}
