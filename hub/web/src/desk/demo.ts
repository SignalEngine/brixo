import type { Card, DeskState } from './faceState'
import { MOUTH_DELAY_MS, type Viseme } from './mouth'

// ?desk=1&demo=1 in a plain browser: one whole turn, played with the same page events the app sends, so a recording shows the
// real motion (wake, thinking, a spoken reply with mouth shapes, a card, a day reaction). Never runs in the app.
const BANDS: [number, number, number][] = [[0.7, 0.2, 0.1], [0.3, 0.8, 0.3], [0.3, 0.8, 0.3], [0.1, 0.4, 0.9], [0.1, 0.4, 0.9], [0.02, 0.02, 0.01], [0.4, 0.9, 0.3], [0.8, 0.3, 0.1], [0.8, 0.3, 0.1], [0.2, 0.5, 0.9], [0.02, 0.01, 0.01], [0.3, 0.7, 0.2]]
const TALK_MS = 3000, PIECE_MS = 80
const LOADING: Card = { kind: 'calendar', state: 'loading', heading: 'Today', lines: [] }
const TODAY: Card = { kind: 'calendar', state: 'ok', heading: 'Today', lines: ['14:30 Dentist', '16:00 Call with Sam', '19:00 Gym'] }

// "Mum bought five blue boats": what Hub's visemeStream gives for the real ElevenLabs capture (hub/test/fixtures/el-with-timestamps.jsonl). [ms, shape].
export const VISEMES: [number, Viseme][] = [[0, 'mbp'], [80, 'u'], [160, 'mbp'], [320, 'mbp'], [400, 'o'], [544, 'e'], [640, 'rest'], [880, 'fv'], [960, 'e'], [1040, 'fv'], [1200, 'rest'],
  [1360, 'mbp'], [1420, 'l'], [1480, 'u'], [1600, 'rest'], [1760, 'mbp'], [1856, 'o'], [1952, 'ai'], [2048, 'e'], [2560, 'rest']]
export const VISEMES_MS = 2560
type Later = (fn: () => void, ms: number) => unknown
const send = (name: string, detail: unknown) => window.dispatchEvent(new CustomEvent(name, { detail }))
const sayVisemes = (later: Later) => { for (const [ms, shape] of VISEMES) later(() => send('desk-viseme', shape), ms) }

// ?move=talk: she says the sentence once, as the app would send it: speaking, the shapes on time, a jaw value every 40 ms, then waiting.
export function runTalk(later: Later): void {
  send('desk', { app: 'speaking', muted: false } satisfies DeskState)
  sayVisemes(later)
  // the page handles a band MOUTH_DELAY_MS late: the last one must land while she still talks, or it would draw a band shape after the reply
  for (let i = 0; i * 40 < VISEMES_MS - MOUTH_DELAY_MS; i++) later(() => { const j = 0.55 + 0.4 * Math.sin(i * 0.9); send('desk-mouth', [j * 0.5, j, j * 0.4]) }, i * 40)
  later(() => { send('desk-mouth', [0, 0, 0]); send('desk', { app: 'waiting', muted: false } satisfies DeskState) }, VISEMES_MS)
}

export function runDemo(later: Later): void {
  const face = (s: DeskState) => send('desk', s)
  face({ app: 'listening', muted: false })
  later(() => face({ app: 'thinking', muted: false, heard: "what's on my calendar today" }), 1000)
  later(() => {
    send('desk-mood', { mood: 'happy' }); face({ app: 'speaking', muted: false }); send('desk-card', LOADING)
    for (let i = 0; i * PIECE_MS < TALK_MS; i++) later(() => send('desk-mouth', BANDS[i % BANDS.length]), i * PIECE_MS)
    sayVisemes(later)
  }, 2500)
  later(() => send('desk-card', TODAY), 3500)
  later(() => { send('desk-mouth', [0, 0, 0]); face({ app: 'waiting', muted: false }) }, 2500 + TALK_MS)
  later(() => send('desk-react', { mood: 'proud', text: 'Step goal hit' }), 14_000) // after the card has gone (8 s after her voice)
}
