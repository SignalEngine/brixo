import WebSocket from 'ws'
import type { Card } from './deskCards.js'
import { FILL } from './deskGames.js'
import { LANGS, lang } from './learnLang.js'
import { soundsOf } from './russian.js'
import { NAME } from './wakeName.js'

// Jarvis's Russian drill: the speech-to-text for his answers (Flux is English only), the asks, and the drill's fixed lines.
export const RU_STT_URL = (model: string, language = lang().stt, rate = 16000) =>
  `wss://api.deepgram.com/v1/listen?model=${model}&language=${language}&encoding=linear16&sample_rate=${rate}&interim_results=true&endpointing=700&utterance_end_ms=1200`

export type RuEar = { send(pcm: Buffer): void; close(): void; onFinal(fn: (text: string) => void): void }

/** One Deepgram stream for one answer. onFinal fires once: with his words, or '' when the stream ends or fails before any. */
export function ruEar(key: string, o: { url?: string; onError?: (e: Error) => void } = {}): RuEar {
  const model = process.env.RUSSIAN_STT_MODEL ?? 'nova-3'
  const ws = new WebSocket(o.url ?? RU_STT_URL(model), { headers: { Authorization: `Token ${key}` } })
  const queue: Buffer[] = []
  const parts: string[] = []
  let open = false, result: string | null = null, delivered = false
  let fn: ((t: string) => void) | null = null
  const deliver = () => { if (result !== null && fn && !delivered) { delivered = true; fn(result) } }
  const fire = (t: string) => { if (result === null) { result = t; deliver() } }
  ws.on('open', () => { open = true; for (const b of queue.splice(0)) ws.send(b) })
  ws.on('message', (data) => {
    let m: { type?: string; is_final?: boolean; speech_final?: boolean; channel?: { alternatives?: { transcript?: string }[] } }
    try { m = JSON.parse(data.toString()) } catch { return }
    if (m.type === 'Results' && m.is_final) {
      const t = m.channel?.alternatives?.[0]?.transcript?.trim()
      if (t) parts.push(t)
      if (m.speech_final === true && parts.length) fire(parts.join(' '))
    } else if (m.type === 'UtteranceEnd' && parts.length) fire(parts.join(' '))
  })
  ws.on('error', (e) => { o.onError?.(e); fire('') })
  ws.on('close', () => fire(''))
  return {
    send(pcm) { if (open) ws.send(pcm); else queue.push(pcm) },
    close() { try { if (open) ws.send(JSON.stringify({ type: 'CloseStream' })); ws.close() } catch { /* already closed */ } },
    onFinal(f) { fn = f; deliver() },
  }
}

// ---- The asks ----
// The ask must be the whole utterance, so "is Russian hard" stays a question for the model.
const PREFIX = `${FILL}(?:(?:let s|lets|let us|can we|could we|shall we|i want to|want to|wanna) )?`
const START = `^${PREFIX}(?:(?:do|start|practice|practise|play|have|open) )?(?:(?:a|some|my|the) )?`
const TAIL = `(?: (?:with me|now|please))*$`
const TEACH = new RegExp(`^${FILL}teach me (?:some )?(?:${[...new Set(LANGS.map((l) => l.spoken.toLowerCase()))].join('|')})${TAIL}`)
/** 'pick' = he asked to be taught a language: the answer is where to pick one. */
export function russianAsk(words: string): 'drill' | 'object' | 'pick' | null {
  const w = words.toLowerCase().replace(/[^a-z]+/g, ' ').trim().replace(new RegExp(`^(?:hey )?${NAME} `), '')
  const n = lang().spoken.toLowerCase()
  const drill = new RegExp(`${START}(?:${n}(?: (?:drill|practice|practise|review|cards|lesson|time|words))?|language (?:drill|practice|practise|lesson))${TAIL}`)
  if (drill.test(w) || new RegExp(`^${PREFIX}learn languages${TAIL}`).test(w)) return 'drill'
  if (new RegExp(`^${FILL}(?:(?:what s|what is|whats) (?:this|that)(?: called)? in ${n}|how do (?:you|i) say (?:this|that) in ${n}|(?:this|that) in ${n})$`).test(w)) return 'object'
  return TEACH.test(w) ? 'pick' : null
}

// DRILL_GAP_MS: the mic opens this long after his voice has drained (Robin 11-27: the speaker's tail was heard as his answer).
export const DRILL_MS = 300_000, DRILL_MAX = 15, DRILL_ANSWER_MS = 8000, DRILL_GAP_MS = 900
export const PICK_LINE = 'Pick a language first. Open Learn languages in the Hub app.'
export const drillStart = () => `${lang().spoken} drill, up to 5 minutes. I say it in English, you say it in ${lang().spoken}. You have 8 seconds each. Say stop any time.`
export const DRILL_NEW = 'New one. Listen, then say it back.'
export const DRILL_GOOD = 'Good.'
export const DRILL_MISS = 'Not quite.'
// After a miss he says it once with Jarvis, ungraded, before the next card (Robin 11-27: his repeat was graded as the next card's answer).
export const DRILL_WITH_ME = 'Not quite. Say it with me.', DRILL_NEXT = 'Next one.'
// A card he has not yet got right twice is taught before it is tested (Robin 11-27: "you've never said it before to me").
export const DRILL_KNOWN_GOOD = 2, DRILL_TEST_AFTER = 2
export const drillNewLine = (kind?: string) => `New ${kind === 'word' ? 'word' : kind === 'letter' ? 'letter' : 'phrase'}. Listen, then say it with me.`
export const drillNothing = () => `No ${lang().spoken} phrases are ready. Open ${lang().spoken} in the Hub app.`
export const DRILL_QUIET = "No answer twice, so we'll stop there."
export const DRILL_STOP = /^\W*(stop|enough|finish|i'?m done|that'?s enough)\W*$/i
export const objectUnknown = () => `I can't name that one in ${lang().spoken} yet.`

/** The card on the desk face: the English as heading, the Russian, its sounds-like, and the card's picture (Robin 11-27: visual learner). */
export const ruCard = (ru: string, en: string, pic?: string | null, sounds?: string | null): Card => ({ kind: 'reply', state: 'ok', heading: en, lines: [ru, soundsOf({ ru, sounds })].filter(Boolean), holdMs: 30_000, ...(pic ? { image: pic } : {}) })
/** The test card: only the English and the picture, so the answer is not on screen. */
export const ruAsk = (en: string, pic?: string | null): Card => ({ kind: 'reply', state: 'ok', heading: '', lines: [en], holdMs: 30_000, ...(pic ? { image: pic } : {}) })
