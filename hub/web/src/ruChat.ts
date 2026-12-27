// The chat practice turn machine and its copy (plan ru-chat-mode-2026-11-29). Pure: RussianChat.tsx owns audio and mic.
import { pageLang } from './learnView'
import { passes } from './russianView'
import type { RuWord } from './types'

export const CHAT_KEY = 'Chat practice · about 1 min'
export const CHAT_NO_SOUND = 'No sound yet. It is still being made. Read the English.'
export const CHAT_LISTEN_FIRST = 'Your turn. Listen first.'
export const CHAT_SAY = 'Now you say it'
export const CHAT_NO_SOUND_YOU = 'No sound yet. Read the Russian and say it.'
const FAIL = {
  silence: "Didn't catch that. Tap Try again and say it.",
  check: "Couldn't check that. Tap Try again.",
  blocked: 'The mic is blocked. Phone Settings → Apps → Brixo (or Chrome) → Permissions → Microphone → Allow. Then tap Try again.',
}

// them / nosound = their line; first = your model audio; open = straight to the mic; opening / listening / checking = the mic; passed = ✓; retry = waits for a tap
export type Phase = 'them' | 'nosound' | 'first' | 'opening' | 'listening' | 'checking' | 'passed' | 'retry'
type Line = { who: 'them' | 'you'; audio: boolean }
/** How a line begins. Your line with no audio has nothing to listen to first. */
export const lineStart = (l: Line): 'them' | 'nosound' | 'first' | 'open' => (l.who === 'them' ? (l.audio ? 'them' : 'nosound') : l.audio ? 'first' : 'open')
/** The line above the mic key. */
export function chatStatus(phase: Phase, l: Line, msg: string | null): string | null {
  if (phase === 'retry') return msg
  if (phase === 'them' || phase === 'passed') return null
  if (phase === 'nosound') return CHAT_NO_SOUND
  if (phase === 'first') return CHAT_LISTEN_FIRST
  return l.audio ? CHAT_SAY : CHAT_NO_SOUND_YOU.replace('Russian', pageLang().spoken)
}

export type Turn = {
  i: number // the line he is on; lines.length = the chat is over
  tries: number // failed tries on this line
  misses: number // failed tries in the whole chat
  msg: string | null // why the last try failed
  red: RuWord[] | null // the last missed try, to mark the red words
  marks: ('said' | 'skipped' | undefined)[]
}
export const firstTurn = (): Turn => ({ i: 0, tries: 0, misses: 0, msg: null, red: null, marks: [] })
const mark = (t: Turn, m: 'said' | 'skipped') => { const marks = [...t.marks]; marks[t.i] = m; return marks }
const failed = (t: Turn, msg: string, red: RuWord[] | null): Turn => ({ ...t, tries: t.tries + 1, misses: t.misses + 1, msg, red })

export const failTry = (t: Turn, kind: keyof typeof FAIL): Turn => failed(t, FAIL[kind], null)
/** One answer from the mic check. A pass needs at least one scored word and no miss. */
export function checkTurn(t: Turn, words: RuWord[]): Turn {
  if (!words.length) return failTry(t, 'silence')
  if (passes(words)) return { ...t, msg: null, red: null, marks: mark(t, 'said') }
  return failed(t, `Not quite. Red word: ${words.filter((w) => w.state === 'miss').map((w) => w.text).join(' ')}. Try again.`, words)
}
export const canSkip = (t: Turn): boolean => t.tries >= 2 && !t.marks[t.i]
export const nextLine = (t: Turn): Turn => ({ ...t, i: t.i + 1, tries: 0, msg: null, red: null })
export const skipLine = (t: Turn): Turn => nextLine({ ...t, marks: mark(t, 'skipped') })

export function endLine(t: Turn, lines: { who: 'them' | 'you' }[]): string {
  const said = t.marks.filter((m) => m === 'said').length
  return said ? `Chat done. ${said} of ${lines.filter((l) => l.who === 'you').length} lines said.` : 'Chat done. Try again another time.'
}

/** The script played least recently (never played = oldest; a tie goes to table order). */
export const pickScript = (names: string[], played: Record<string, number>): string =>
  names.reduce((best, n) => ((played[n] ?? 0) < (played[best] ?? 0) ? n : best), names[0])
