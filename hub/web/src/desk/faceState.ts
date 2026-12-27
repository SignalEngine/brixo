export type Face = 'idle' | 'listening' | 'thinking' | 'talking' | 'nothing' | 'error' | 'offline' | 'muted' | 'sleepy'
export type DeskState = { app: 'waiting' | 'listening' | 'thinking' | 'speaking' | 'nothing' | 'error' | 'offline'; muted: boolean; heard?: string; ask?: string; timerEndsAt?: number; quiet?: boolean; hint?: string } // timerEndsAt: the phone's clock (epoch ms); the app keeps the timer; quiet: desk quiet mode is on (Hub tells the app, the app keeps it); hint: one short line from the app, drawn in the badge's place (a clap that was not loud enough)

// Same quiet window as hub/src/readingPush.ts:6 (22:30 to 07:30, London).
const QUIET_FROM = 22 * 60 + 30, QUIET_TO = 7 * 60 + 30

// Precedence: muted > offline > active states > sleepy > idle. nowMinutes = London minute of day.
export function faceFor(state: DeskState, nowMinutes: number): Face {
  if (state.muted) return 'muted'
  if (state.app === 'speaking') return 'talking'
  if (state.app !== 'waiting') return state.app
  return nowMinutes >= QUIET_FROM || nowMinutes < QUIET_TO ? 'sleepy' : 'idle'
}

// One mood list, the same as hub/src/moods.ts (a test checks they match): Hub picks the mood, the face only draws it.
export const MOODS = ['happy', 'proud', 'excited', 'calm', 'thinking', 'curious', 'surprised', 'sorry', 'worried', 'sleepy', 'dead'] as const
export type Mood = typeof MOODS[number]
// A look of the face's own, drawn through the same data-mood attribute: the "heard nothing" face. Hub never sends one.
export const LOOKS = ['really'] as const
export type Look = typeof LOOKS[number]
export const isMood = (v: unknown): v is Mood => (MOODS as readonly unknown[]).includes(v)

export const MOOD_HOLD_MS = 4000 // a reply's mood stays this long after she stops talking
export const REACTION_MS = 3000  // a day reaction (goal hit, meeting soon)
// The mood to draw now, or null for the plain face. A reply's mood (while speaking, then held) wins over a day reaction.
export function moodNow(o: { mood: Mood | null; app: DeskState['app']; speakingEndedAt: number | null; reaction: { mood: Mood; at: number } | null; now: number }): Mood | null {
  if (o.mood && (o.app === 'speaking' || (o.speakingEndedAt !== null && o.now - o.speakingEndedAt < MOOD_HOLD_MS))) return o.mood
  if (o.reaction && o.app === 'waiting' && o.now - o.reaction.at < REACTION_MS) return o.reaction.mood
  return null
}

const FACES: readonly Face[] = ['idle', 'listening', 'thinking', 'talking', 'nothing', 'error', 'offline', 'muted', 'sleepy']
// ?desk=1&face=<state>: a face to start on when the page runs in a plain browser (the design gate has no app to send states).
// With the app present it is ignored: the app owns the state. A mood (?face=proud) draws the idle face with that mood.
const param = (search: string) => new URLSearchParams(search).get('face')
export function previewFace(search: string, hasApp: boolean): Face | null {
  const f = param(search)
  if (hasApp) return null
  return FACES.includes(f as Face) ? (f as Face) : isMood(f) ? 'idle' : null
}
export function previewMood(search: string, hasApp: boolean): Mood | null {
  const f = param(search)
  return !hasApp && !FACES.includes(f as Face) && isMood(f) ? f : null
}

// A card Hub built for the reply (hub/src/deskCards.ts): the page only draws it. sticky and mood come only from the app's own "Time's up" card.
export type CardKind = 'calendar' | 'meal' | 'tasks' | 'timer' | 'reminder' | 'weather' | 'picture' | 'camera' | 'reply' | 'app' | 'menu' // menu: the page's own "Opening Spa…" card after a menu tile (Hub never sends it)
// An app card (kind 'app') is a Hub app card drawn by the app's own component from `data`. One app list, the same as hub/src/quickCards.ts (a test checks they match).
export const CARD_APPS = ['spa', 'kcal', 'tasks', 'hoover', 'sleep', 'shopping', 'water', 'habits', 'health', 'music', 'heaters', 'history', 'reminders', 'reading', 'mail', 'work', 'engineer'] as const
export type CardApp = typeof CARD_APPS[number]
export const isCardApp = (v: unknown): v is CardApp => (CARD_APPS as readonly unknown[]).includes(v)
export type Card = { kind: CardKind; state: 'loading' | 'ok' | 'empty' | 'error'; heading: string; lines: string[]; rows?: string[][]; image?: string; seconds?: number; sticky?: boolean; keep?: boolean; mood?: Mood; holdMs?: number; app?: CardApp; data?: any }
export const CARD_KINDS: readonly CardKind[] = ['calendar', 'meal', 'tasks', 'timer', 'reminder', 'weather', 'picture', 'camera', 'reply', 'app', 'menu']
export const CARD_HOLD_MS = 8000 // a card stays this long after she stops talking (or after it appears, if nothing is spoken)
export const CARD_HOLD_MAX_MS = 30_000
export const CAPTION_MS = 3000 // the caption under Jarvis's "done" ding (Hub's number, hub/src/deskCards.ts): the one hold under 8 s
// How long this card stays: its own holdMs (the quiet-mode reply: Hub sets it from the length of the text) when it is a sane number, else 8 s.
export const MENU_CARD_MS = 300_000 // a card a menu tile asked for (Hub's number, hub/src/deskCards.ts): the one hold over the 30 s cap
export const MENU_OPEN_MS = 10_000 // a menu tile with no card by then says so
export const isMenuCard = (c: { kind?: unknown; holdMs?: unknown }): boolean => c.kind === 'menu' || c.holdMs === MENU_CARD_MS
export const cardHold = (c: { holdMs?: unknown }): number => (c.holdMs === MENU_CARD_MS || c.holdMs === CAPTION_MS ? c.holdMs : typeof c.holdMs === 'number' && c.holdMs >= CARD_HOLD_MS && c.holdMs <= CARD_HOLD_MAX_MS ? c.holdMs : CARD_HOLD_MS)
export const CARD_LOAD_MS = 13_000 // a loading card with no answer by then says so. Hub gives a card 12 s (CARD_BUDGET_MS), the phone waits 13 (CARD_WAIT_MS)
export const CARD_FADE_MS = 200 // a closing card, and loading dots being replaced, stay this long while they fade (desk-card-out in desk.css)
// speakingEndedAt: when her voice last stopped (the caller passes "now" while she is still speaking); null = nothing was spoken.
export function cardVisible(o: { shownAt: number; speakingEndedAt: number | null; dismissed: boolean; now: number; holdMs?: number }): boolean {
  return !o.dismissed && o.now - Math.max(o.shownAt, o.speakingEndedAt ?? 0) < (o.holdMs ?? CARD_HOLD_MS)
}

export const SEEN_MS = 60_000 // the camera saw him this recently: the night face stays awake and the eyes follow him
export const GAZE_STEP = 0.15 // the eyes move only when he has moved more than this (of -1..1)
export const GAZE_SEEN_U = 10 // vmin of gaze for the full width (3 was too small to see)
