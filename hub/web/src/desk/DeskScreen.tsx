import { syncDeskLook } from '../look'
import { pageLang, setPageLang } from '../learnView'
import { useEffect, useRef, useState } from 'preact/hooks'
import { isoDay, londonMinutes } from '../time'
import { typingSwipe } from '../swipeUp'
import { ChatScreen } from '../chat/ChatScreen'
import { AppCard } from './AppCard'
import type { Status } from '../engineerView'
import { Card as CardView, clock } from './Card'
import { previewCard } from './cardPreview'
import { runDemo, runTalk, VISEMES_MS } from './demo'
import { GamePanel, StartDots } from './GamePanel'
import { isRps, previewGame, runGameDemo, withLine } from './game'
import { createLinePicker, createLinePlayer } from './gameLines'
import { TttPanel } from './TttPanel'
import { isTtt, previewTtt, runTttDemo } from './ttt'
import { C4Panel } from './C4Panel'
import { c4Ticks, isC4, previewC4, runC4Demo, sceneAlive, sceneDots, sceneHold, sceneMood, sceneOf, type Scene } from './c4'
import { MenuPanel } from './MenuPanel'
import { closeButton, menuButton } from './MenuButton'
import { CopyPanel } from './CopyPanel'
import { isCopy, previewCopy } from './copy'
import { EdgePanel } from './EdgePanel'
import { isEdge, previewEdge, runEdgeDemo, EDGE_HOLD_MS, type EdgeRow, type EdgeResult } from './edge'
import { DotsPanel } from './DotsPanel'
import { isDots, previewDots, runDotsDemo, DOTS_HOLD_MS, type DotsRow, type DotsResult } from './dots'
import { CountdownPanel } from './CountdownPanel'
import { cdPoints, isCountdown, previewCd, runCdDemo, CD_HOLD_MS, type CdRow, type CdResult } from './countdown'
import { isMenu, isMenuApp, menuCols, menuHint, menuText, menuTiles, previewMenu, runMenuDemo, MENU_TILES, type MenuApp } from './menu'
import { cardHold, cardVisible, faceFor, isCardApp, isMenuCard, MENU_CARD_MS, MENU_OPEN_MS, isMood, moodNow, previewFace, previewMood, CARD_FADE_MS, CARD_HOLD_MS, CARD_KINDS, CARD_LOAD_MS, GAZE_SEEN_U, GAZE_STEP, MOOD_HOLD_MS, REACTION_MS, SEEN_MS, type Card, type DeskState, type Face, type Look, type Mood } from './faceState'
import { MOOD_MOVES, MOVE_MS, SIP_GAP_MS, nextIdle, type IdleMove } from './idle'
import { MEMORY_BADGE, MEMORY_BADGE_MS, asBubble, beepDue, memoryNew, playBeep, postShown, previewBubble, BUBBLE_FADE_MS, BUBBLE_HINT, BUBBLE_NO_LABEL, BUBBLE_RESULT_MS, BUBBLE_YES, type BubbleView } from './bubble'
import { AFTER_REPLY, Director, EMOTIONS, idleGapMs, idlePick, toVars, type EmoId, type Frame } from './emotion'
import { emotionLoop } from './emotionLoop'
const AFTER_REPLY_MS = 10_000
const greetText = (owner: string) => (owner ? `Hi, ${owner}` : 'Hi') // nobody enrolled for face ID (or an older app): every face gets this, as before
const GREET_TEXT_MS = 2500 // the hop is 1.2 s; the words stay long enough to read
const SEEN_LOG_MS = 30_000 // Hub's presence log: at most one seen this often
import { autoGain, holdMouth, isViseme, MOUTH_DELAY_MS, VISEME_QUIET_MS, type Mouth } from './mouth'
import { ringing, alarmJson, alarmSig, cookSig, demoOp, previewCook, toLocal, type AnyCook, type Op, type OpArg } from './cook'
import { CookPanel } from './CookPanel'
import './desk.css'

// The Stop key shows while he listens, thinks or talks; the phone cuts his voice and ends the talk (DeskSession.onStopTap).
const STOPPABLE: readonly DeskState['app'][] = ['listening', 'thinking', 'speaking']
const STOP_BACK_MS = 3000 // a tap that did nothing: the key comes back

declare global { interface Window { HubDesk?: { ready(): void; toggleMute(): void; talk?(): void; holdMs?(): number; holdSlop?(): number; retryCamera?(): void; stopGame?(): void; toMenu?(): void; canMenu?(): boolean; gameTap?(cell: number): void; edgeRound?(ok: boolean): void; edgeOver?(g: number, ms: number, frameMs: number, rounds: number): void; dotsRound?(ok: boolean): void; dotsOver?(g: number, ms: number, errors: number, n: number): void; countdownRound?(ok: boolean): void; countdownOver?(g: number, off: number, steps: number, ms: number): void; countdownOverLate?(g: number, off: number, steps: number, ms: number): void; timer?(seconds: number): void; alarms?(json: string): void; stopTalk?(): void; faceStyle?(): string; docked?(): boolean; dock?(on: boolean): void; openTool?(name: string): void; hasAlerts?(): boolean; canSave?(): boolean; engineerCall?(): boolean } } }

// The desk robot's face (/?desk=1), shown in the Hub Desk app's WebView. The app owns the microphone and the talk session;
// this page only draws what the app tells it: 'desk' carries the state, 'desk-level' the sound level (0-1),
// 'desk-mood' the mood Hub picked for the reply, 'desk-mouth' her voice as [low, mid, high] for the mouth shape,
// 'desk-viseme' the mouth shape of the letter she is saying now (timed by the app; while these come, the bands only move the jaw).
// 'desk-card' a card Hub built for the reply (or the app's own "Time's up").
// 'desk-style' the phone's "Face style" setting, 'full' or 'eyes' (no mouth); read on load from HubDesk.faceStyle().
// 'desk-seen' / 'desk-away' what the phone's camera noticed (he is there, and on which side; nobody for 2 minutes), 'desk-camera' how many of the last frames had a face (logged by Hub), 'desk-hands' a clip of his hand's points (logged by Hub, to tune the wave and salute), 'desk-flash' a photo being taken,
// 'desk-who' face ID decided who came back ({name, score, tries}, name null = a stranger; logged by Hub): only a known face is greeted, by name.
// 'desk-gesture' he waved or saluted at the camera ({kind:'wave'|'salute'}): the face does the same move back.
// 'desk-game' rock paper scissors: the phone runs the game and sends a whole picture of it with every change (game.ts); the face draws it and Hub logs it. Jarvis's lines for a round, a match and a missed throw are picked here (gameLines.ts), shown as the result line and played from Hub (/api/desk/game-line), on the phone only, never muted, in quiet mode or during a talk. Noughts and crosses comes on the same event (game 'ttt', ttt.ts): a board in the panel; a tap on a square goes to the phone (HubDesk.gameTap). Connect 4 (the 5-minute focus break) comes on the same event (game 'c4', c4.ts): a 7 x 6 board with the break's clock; a tap on a column goes to the phone (HubDesk.gameTap). Edge Spot (game 'edge', edge.ts) is the one game the page runs itself; the phone starts and stops it, and the page tells the phone each tap (gameTap), each round (edgeRound) and the result (edgeOver). Join the Dots (game 'dots', dots.ts) is run by the page too: it makes the layout, reads the pen and keeps the clock; it tells the phone each touch (gameTap), each join or error (dotsRound) and the result (dotsOver). Countdown (game 'countdown', countdown.ts) is run by the page too: it deals and solves the board, keeps the clock and takes his steps; it tells the phone each touch (gameTap), each step or refused step (countdownRound) and the result (countdownOver).
// When he comes back after being away the face greets him: a happy squint and one hop.
// A running timer: the face steps back, the timer is big at the top and she looks up at it; the last 10 s count down, and at 0 she is excited.
// Water: she sips from a cup when he logs a drink, and (with "drink?") when he is behind for the day and there to see it.
// The page itself asks Hub once a minute what happened in his day (GET /api/desk/status) and reacts for 3 s; nothing is spoken.
const NAME: Record<Face, string> = {
  idle: 'Waiting', listening: 'Listening', thinking: 'Thinking', talking: 'Talking', nothing: 'Heard nothing',
  error: 'Something went wrong', offline: 'Hub offline', muted: 'Microphone off', sleepy: 'Sleeping',
}
// Can the menu be opened now? The one question every offer of it asks, each time. The app: only when its canMenu says so (the camera runs). An app
// from before canMenu cannot, even with toMenu: its toMenu neither ends a talk nor works with the camera off. A plain browser (the previews): yes.
const styleOf = (v: unknown): 'full' | 'eyes' => (v === 'eyes' ? 'eyes' : 'full')
const canOpenMenu = (): boolean => { const d = window.HubDesk; return d ? !!d.canMenu?.() : true }
const SHIFT = [[1, 1], [-1, 1], [-1, -1], [1, -1]] // burn-in: the whole face moves 1vmin once a minute
const between = (a: number, b: number) => a + Math.random() * (b - a)
const CALL_MS = 5000 // the ask for Engineer's call, while a design is being made
const POLL_MS = 60_000
const UPDATE_MS = 5 * 60_000 // the app loads the face once and runs for days: look for a newer Hub build this often
const mainScript = (html: string) => /src="(\/assets\/index-[^"]+\.js)"/.exec(html)?.[1]
const WAKE_MS = 600 // the head fades in once when the night face wakes
const SIP_KEEP_MS = 90_000 // a sip queued by a water log is dropped when no calm idle slot comes in this time
const HOLD_MS = 500, HOLD_SLOP_PX = 24 // press and hold to talk: used when the app gives no long-press time or touch slop
const HOLD_HINT = 'Hold my face until the chime, then talk', HOLD_USED = 'hubDeskHoldUsed' // the first-use line, until the first hold
const COUNTDOWN_MS = 10_000 // the last seconds of a timer: amber digits, a tick and a hop each second
const SNAP_MS = 320 // a new mood: the snap class is on this long (120 ms morph with overshoot, 260 ms squash)
const JOY_MS = 1200 // excited opens with ^ ^ eyes
const KO_MS = 1500 // dead opens with X X eyes
const PARTY_MS = 2500 // "Time's up" waits this long from the timer's end, while the face celebrates
const SWIPE_VMIN = 12, SWIPE_MS = 600 // a swipe: down to up, at least this far, within this time
const SWIPE_RUN_MS = 5000, SWIPE_RUN = 3 // this many swipes inside this time and he has had enough
const COOL_MS = 10_000 // after the angry chain: swipes do nothing
export const TAP_GAP_MS = 350 // taps closer than this are one group: 1 = he reacts, 2 = sleep (mute), 3 = the menu, or undock when the phone has no menu
const POKES: EmoId[] = ['giggle', 'surprised', 'eyeroll', 'tickled'] // a single tap: one of these, never the same twice running
const POKE_RUN_MS = 10_000, POKE_RUN = 4 // this many single taps inside this time and he has had enough
const SNAP_AT = 4100 // the wake-up story: the eyes snap back to him
const ACT_CLASSES = ['wakeup', 'wk-open', 'wk-left', 'wk-right', 'yawn', 'blink2', 'perk', 'blink'] // all an act can leave on the root
type Reaction = { mood: Mood; at: number; text: string }
// sticky: stays until it is tapped (the app's "Time's up", and a ?card= preview)
type Shown = { card: Card; at: number; dismissed: boolean; sticky: boolean; dotsOut?: boolean; touchedAt?: number } // dotsOut: the loading dots are fading out; touchedAt: he last tapped a row on it (an app card): the hold starts again
const isCard = (c: unknown): c is Card => !!c && typeof c === 'object' && CARD_KINDS.includes((c as Card).kind) && typeof (c as Card).heading === 'string' && Array.isArray((c as Card).lines) && ((c as Card).kind !== 'app' || isCardApp((c as Card).app)) // an app card the face has no component for is dropped

const Eye = ({ side }: { side: 'l' | 'r' }) => (
  <span class={`desk-eye ${side}`}>
    <span class="desk-eye-in">
      <span class="desk-ball"><span class="desk-spec" /><span class="desk-spec2" /></span>
      <span class="desk-lid t" /><span class="desk-lid b" /><span class="desk-bloom" />
      <span class="desk-ring" /><span class="desk-ping" />
      <svg class="desk-glyph" viewBox="0 0 14 18" aria-hidden="true">
        <path class="g-err" d={side === 'l' ? 'M3 4 L11 9 L3 14' : 'M11 4 L3 9 L11 14'} />
        <path class="g-off" d="M2 4 L12 14 M12 4 L2 14" />
        <path class="g-joy" d="M2 12 L7 4 L12 12" />
        <path class="g-hum" d="M2 10 L12 10" />
        <path class="g-dead" d="M2 4 L12 14 M12 4 L2 14" />
      </svg>
    </span>
    <svg class="desk-brow" viewBox="0 0 24 12" aria-hidden="true"><path /></svg>
  </span>
)

// Particles: [class, symbol, x, y, w, extra style], all in the face unit --u0. x = from the screen centre, y = from 38 above the eyes' middle. CSS shows each with its mood.
// Every particle stays within 44 vmin of the centre (a portrait screen's edge is at 50). A single one is clamped on its own;
// a group (thinking dots, Z's, the "...") is shifted in as one piece so its shape holds. desk-css.test.ts checks both.
const TEAL = '--pc:var(--teal);--pg:rgba(var(--tealc),.8)' // thinking dots match the teal face (Robin 2026-11-15)
export const PARTICLES: [string, string, number, number, number, string?][] = [
  ['dot', 'dot', -31, 17, 2.6, TEAL], ['dot', 'dot', -37, 10.5, 3.8, `--d:300ms;${TEAL}`], ['dot', 'dot', -44, 2.5, 5.4, `--d:600ms;${TEAL}`],
  ['q', 'q', 33, 1, 11],
  ['tick', 'bang', 33, 1, 11],
  ['drop', 'drop', 37, 12, 7, '--pc:var(--blue);--pg:color-mix(in srgb, var(--blue) 80%, transparent)'],
  ['z', 'z', 20, 20, 5], ['z', 'z', 23, 12, 6.5, '--d:1400ms'], ['z', 'z', 26, 4, 8, '--d:2800ms'],
  ['hand', 'hand', 32, 22, 11],
  ['pointl', 'hand', -34, 78, 16], ['pointr', 'hand', 18, 78, 16], // present: two hands under the small face point down at an app card
  ['salute', 'salute', 31, -6, 12],
  ['puff', 'puff', 36, 20, 2.5], ['puff', 'puff', 38, 14, 4], ['puff', 'puff', 30, 1, 11],
]
const Symbols = () => (
  <svg class="desk-symbols" width="0" height="0" aria-hidden="true">
    <symbol id="desk-s-star" viewBox="-6 -6 12 12"><path fill="currentColor" d="M0 -6 Q.9 -.9 6 0 Q.9 .9 0 6 Q-.9 .9 -6 0 Q-.9 -.9 0 -6Z" /></symbol>
    <symbol id="desk-s-dot" viewBox="-6 -6 12 12"><circle r="5" fill="currentColor" /></symbol>
    <symbol id="desk-s-q" viewBox="0 0 12 16"><path fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" d="M2.5 4.8 C2.5 .6 9.5 .6 9.5 4.8 C9.5 7.6 6 7.4 6 10.6" /><circle cx="6" cy="14.2" r="1.5" fill="currentColor" /></symbol>
    <symbol id="desk-s-bang" viewBox="0 0 12 16"><path fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" d="M6 2 V9.6" /><circle cx="6" cy="14.2" r="1.6" fill="currentColor" /></symbol>
    <symbol id="desk-s-drop" viewBox="0 0 8 12"><path fill="currentColor" d="M4 0 C4 3.5 8 6 8 8.3 A4 3.7 0 0 1 0 8.3 C0 6 4 3.5 4 0Z" /><ellipse cx="2.6" cy="8.2" rx="1" ry="1.7" style="fill:var(--white)" opacity=".85" /></symbol>
    <symbol id="desk-s-z" viewBox="0 0 12 12"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M2.5 2.5 H9.5 L2.5 9.5 H9.5" /></symbol>
    <symbol id="desk-s-hand" viewBox="0 0 12 14"><path fill="currentColor" d="M2.6 13.4 C1 11.8 .4 9.6 .8 7.6 L1.6 5.2 C1.9 4.4 3 4.6 3 5.4 V3.2 C3 2.2 4.4 2.2 4.4 3.2 V1.4 C4.4 .4 5.8 .4 5.8 1.4 V2.2 C5.8 1.2 7.2 1.2 7.2 2.2 V3.4 C7.2 2.4 8.6 2.4 8.6 3.4 V9 C8.6 11.2 7.4 13 5.4 13.6Z" /></symbol>
    {/* a flat hand side-on: four fingers (the gaps between them read as fingers), the palm and the wrist dropping away */}
    <symbol id="desk-s-salute" viewBox="0 0 14 9"><g fill="currentColor"><rect x=".4" y=".6" width="9.4" height="1.6" rx=".8" /><rect x=".2" y="2.5" width="10" height="1.6" rx=".8" /><rect x=".6" y="4.4" width="9.6" height="1.6" rx=".8" /><rect x="1.4" y="6.3" width="8.6" height="1.6" rx=".8" /><path d="M7.6 .6 H10.4 C12.4 .6 13.6 2.4 13.6 4.4 C13.6 6.6 12.2 8.4 10 8.4 H7.6 Z" /></g></symbol>
    <symbol id="desk-s-puff" viewBox="-6 -6 12 12"><circle r="5" fill="currentColor" /></symbol>
    {/* rock paper scissors: three drawn hands, fingers up, in one style. The thumb is outlined in black so a fist reads as a fist. */}
    <symbol id="desk-s-rock" viewBox="0 0 24 24"><g fill="currentColor"><rect x="4.4" y="6.4" width="3.6" height="6" rx="1.8" /><rect x="8.3" y="5.6" width="3.6" height="6.8" rx="1.8" /><rect x="12.2" y="5.6" width="3.6" height="6.8" rx="1.8" /><rect x="16.1" y="6.4" width="3.6" height="6" rx="1.8" /><rect x="4" y="9" width="16" height="12" rx="4.5" /><rect x="2.6" y="13" width="9" height="4.4" rx="2.2" style="stroke:var(--black)" stroke-width="1" /></g></symbol>
    <symbol id="desk-s-paper" viewBox="0 0 24 24"><g fill="currentColor"><rect x="5.2" y="3.6" width="3" height="10" rx="1.5" /><rect x="8.7" y="2" width="3" height="11.5" rx="1.5" /><rect x="12.2" y="2.8" width="3" height="11" rx="1.5" /><rect x="15.8" y="5.4" width="3" height="8.5" rx="1.5" /><rect x="5.2" y="11" width="13.6" height="11" rx="4" /><rect x="3.2" y="12" width="3" height="7.5" rx="1.5" transform="rotate(-22 4.7 19.5)" /></g></symbol>
    <symbol id="desk-s-scissors" viewBox="0 0 24 24"><g fill="currentColor"><rect x="8.2" y="1.5" width="3.4" height="13" rx="1.7" transform="rotate(-14 9.9 14)" /><rect x="12.4" y="1.5" width="3.4" height="13" rx="1.7" transform="rotate(14 14.1 14)" /><rect x="6" y="12.5" width="12" height="9.5" rx="4" /><rect x="6.6" y="15" width="8" height="4" rx="2" style="stroke:var(--black)" stroke-width="1" /></g></symbol>
    {/* noughts and crosses: his X and Jarvis's O, drawn as strokes in the mark's own colour */}
    <symbol id="desk-s-x" viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" d="M4.5 4.5 L19.5 19.5 M19.5 4.5 L4.5 19.5" /></symbol>
    <symbol id="desk-s-o" viewBox="0 0 24 24"><circle cx="12" cy="12" r="7.8" fill="none" stroke="currentColor" stroke-width="3.6" /></symbol>
    {/* the game menu: a noughts and crosses grid and four connect 4 discs (rock paper scissors uses the fist above) */}
    <symbol id="desk-s-grid" viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" d="M9 3 V21 M15 3 V21 M3 9 H21 M3 15 H21" /></symbol>
    {/* Copy Me: an open hand with a fainter copy of it behind, in the rock paper scissors style */}
    <symbol id="desk-s-copy" viewBox="0 0 24 24"><g opacity=".4" transform="translate(5.5 3) scale(.78)"><use href="#desk-s-paper" /></g><g transform="scale(.8)"><use href="#desk-s-paper" /></g></symbol>
    <symbol id="desk-s-discs" viewBox="0 0 24 24"><g fill="currentColor"><circle cx="6.5" cy="6.5" r="4.4" /><circle cx="17.5" cy="6.5" r="4.4" /><circle cx="6.5" cy="17.5" r="4.4" /><circle cx="17.5" cy="17.5" r="4.4" /></g></symbol>
    {/* Edge Spot: a car and a truck that differ only in the top box, the mask that follows the flash, and the tile's icon (a middle dot and a star at the edge) */}
    <symbol id="desk-s-car" viewBox="0 0 24 24"><g fill="currentColor"><rect x="6.5" y="6" width="11" height="8" rx="2.5" /><rect x="2" y="11.5" width="20" height="6.5" rx="2.5" /><circle cx="7" cy="18.5" r="2.8" style="stroke:var(--black)" stroke-width="1" /><circle cx="17" cy="18.5" r="2.8" style="stroke:var(--black)" stroke-width="1" /></g></symbol>
    <symbol id="desk-s-truck" viewBox="0 0 24 24"><g fill="currentColor"><rect x="2" y="4" width="12.5" height="10" rx="1.5" /><rect x="2" y="11.5" width="20" height="6.5" rx="2.5" /><circle cx="7" cy="18.5" r="2.8" style="stroke:var(--black)" stroke-width="1" /><circle cx="17" cy="18.5" r="2.8" style="stroke:var(--black)" stroke-width="1" /></g></symbol>
    <symbol id="desk-s-mask" viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" d="M3 3 L21 21 M21 3 L3 21 M12 2 V22 M2 12 H22 M5 8 H19 M5 16 H19 M8 5 V19 M16 5 V19" /></symbol>
    <symbol id="desk-s-edge" viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20" rx="4" fill="none" stroke="currentColor" stroke-width="1.6" opacity=".4" /><circle cx="12" cy="12" r="2.4" fill="currentColor" /><path fill="currentColor" transform="translate(18 6) scale(.75)" d="M0 -6 Q.9 -.9 6 0 Q.9 .9 0 6 Q-.9 .9 -6 0 Q-.9 -.9 0 -6Z" /></symbol>
    {/* Join the Dots: three circles on one line */}
    <symbol id="desk-s-dots" viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M5 18 L12 6.5 L19 15.5" /><g fill="currentColor"><circle cx="5" cy="18" r="3.2" /><circle cx="12" cy="6.5" r="3.2" /><circle cx="19" cy="15.5" r="3.2" /></g></symbol>
    {/* Countdown: two number tiles with a plus between them, and the target bar under them */}
    {/* The language lessons: the letter Ya for Russian, a speech bubble for any other language */}
    <symbol id="desk-s-russian" viewBox="0 0 24 24">{pageLang().code === 'ru'
      ? <text x="12" y="20" text-anchor="middle" font-size="23" font-weight="700" font-family="'Figtree', system-ui, sans-serif" fill="currentColor">Я</text>
      : <path d="M4 5h16v11H10l-5 4v-4H4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />}</symbol>
    <symbol id="desk-s-countdown" viewBox="0 0 24 24"><g fill="currentColor"><rect x="2" y="3" width="7" height="7" rx="1.6" /><rect x="15" y="3" width="7" height="7" rx="1.6" /><rect x="4" y="14.5" width="16" height="7" rx="1.6" /></g><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M12 4.2 V8.8 M9.7 6.5 H14.3" /></symbol>
  </svg>
)

// Menu cards whose touch (a control or a scroll) restarts the 5-minute hold; tasks keeps its own rule (a tick is not a read)
const TOUCH_HOLD = ['water', 'music', 'heaters', 'reminders', 'history', 'reading', 'mail', 'work', 'sleep']
export function DeskScreen() {
  const hasApp = !!window.HubDesk
  const stopTapped = useRef<ReturnType<typeof setTimeout> | undefined>(undefined) // set from a tap on Stop until the state changes (or STOP_BACK_MS): the key is hidden
  const search = window.location?.search ?? ''
  // A preview face (or mood) from the address, only in a plain browser; the first state from an app (or a test) replaces it.
  const [preview, setPreview] = useState<Face | null>(() => previewFace(search, hasApp))
  const [previewed, setPreviewed] = useState<Mood | null>(() => previewMood(search, hasApp))
  // a ?card=timer preview counts down from its fixture's length, as the phone's timer would; ?quiet=1 previews the quiet badge
  const [state, setState] = useState<DeskState>(() => { const c = previewCard(search, hasApp); return { app: 'waiting', muted: preview === 'muted', ...(c?.kind === 'timer' && c.seconds ? { timerEndsAt: Date.now() + c.seconds * 1000 } : {}), ...(!hasApp && new URLSearchParams(search).get('quiet') === '1' ? { quiet: true } : {}) } })
  const [faceStyle, setFaceStyle] = useState(() => styleOf(window.HubDesk?.faceStyle?.()))
  const [now, setNow] = useState(() => Date.now()) // one tick a minute: the sleepy window, the clock and the burn-in shift
  const [mood, setMood] = useState<Mood | null>(null) // the mood Hub picked for the reply being spoken
  const [thinkMood, setThinkMood] = useState<Mood | null>(null) // a mood that arrived during this thinking (his own, from his words): drawn at once
  const [endedAt, setEndedAt] = useState<number | null>(null) // when she last stopped talking: the mood is held from here
  const [reaction, setReaction] = useState<Reaction | null>(null) // a day event playing now (a goal hit, a meeting soon)
  const [greeting, setGreeting] = useState<string | null>(null) // he just came back: the caption says hi (by name when face ID knows him)
  // Cooking mode: the recipe Hub saved. Read from Hub on load (a reload keeps it), then replaced by every 'recipe' card; ?cook=1 previews it in a plain browser.
  const [cook, setCook] = useState<AnyCook | null>(() => (!hasApp ? previewCook(new URLSearchParams(search).get('cook')) : null))
  const bootCook = useRef(!!cook) // true while the cook the page opened with has stayed on screen
  const [cookBusy, setCookBusy] = useState<'log' | null>(null)
  const [design, setDesign] = useState<'making' | 'waiting' | null>(null) // Engineer's work, for the line under the face
  const engStatus = useRef<Status | null>(null) // the Engineer card's job, as the card last read it
  const [cookErr, setCookErr] = useState<string | null>(null)
  const [nudge, setNudge] = useState<number | null>(null) // the slide whose Start button pulses once
  const [picked, setPicked] = useState<{ name: string } | null>(null) // the timer chip he tapped: a new object for each tap, so the 8 s start again
  const cookRef = useRef<AnyCook | null>(null)
  const alarmLast = useRef('|0') // the last alarm signature sent to the phone app
  const [shownCard, setShownCard] = useState<Shown | null>(() => { const c = previewCard(search, hasApp); return c ? { card: c, at: Date.now(), dismissed: false, sticky: true } : null })
  const [game, setGame] = useState<Scene | null>(() => previewMenu(search, hasApp) ?? previewCd(search, hasApp) ?? previewDots(search, hasApp) ?? previewEdge(search, hasApp) ?? previewCopy(search, hasApp) ?? previewC4(search, hasApp) ?? previewTtt(search, hasApp) ?? previewGame(search, hasApp)) // rock paper scissors, noughts and crosses, connect 4 or the game menu: the picture now showing (kept through a talk; drawn on the waiting face)
  // The language being learnt names its menu tile: read it when the menu comes up.
  const [, relang] = useState(''), menuUp = isMenu(game)
  useEffect(() => {
    if (!menuUp) return
    fetch('/api/desk/features').then((r) => (r.ok ? r.json() : null)).then((j: { language?: { code: string; spoken: string } | null } | null) => {
      const l = j?.language
      if (l === undefined) return
      setPageLang(l && { ...l, name: l.spoken })
      relang(l?.spoken ?? '')
    }).catch(() => {})
  }, [menuUp])
  const gameStop = useRef<() => void>(() => {}) // set by the effect: stop the game on the phone and take its picture off
  const cardClosed = useRef<() => void>(() => {}) // he closed the card by hand (set by the effect)
  const wakeStory = useRef<() => void>(() => {}) // the night face woke (set by the effect)
  const swipe = useRef<() => void>(() => {}) // he swiped across the face (set by the effect)
  const poke = useRef<() => void>(() => {}) // one tap on the face (set by the effect)
  const taps = useRef<{ n: number; t?: ReturnType<typeof setTimeout> }>({ n: 0 }) // the tap group being counted
  const press = useRef<{ x: number; y: number; at: number } | null>(null) // a finger down on the face
  const swiped = useRef(false) // the press just ended was a swipe or a hold: its click is not a tap
  const hold = useRef<ReturnType<typeof setTimeout> | undefined>(undefined) // the long press being timed
  const held = useRef(false) // the hold timer fired for this press: its release does nothing
  const canTalk = useRef(false) // the bare waiting face, in an app that can talk
  const goBack = useRef<() => void>(() => {}) // the back action, set on each draw
  const cookHidden = useRef<string | null>(null) // the recipe as it was when he hid it (cookSig); null: not hidden
  const gameMenu = useRef<() => void>(() => {}) // the Menu button: the phone stops the game and opens the menu (its pictures replace this one)
  const edgeTouch = useRef<() => void>(() => {}) // Edge Spot: any touch (set by the effect)
  const edgeRound = useRef<(row: EdgeRow) => void>(() => {}) // Edge Spot: a judged round (set by the effect)
  const edgeDone = useRef<(res: EdgeResult) => void>(() => {}) // Edge Spot: the finished game (set by the effect)
  const dotsTouch = useRef<() => void>(() => {}) // Join the Dots: any touch (set by the effect)
  const dotsRound = useRef<(row: DotsRow) => void>(() => {}) // Join the Dots: a start, join or error row (set by the effect)
  const dotsDone = useRef<(res: DotsResult) => void>(() => {}) // Join the Dots: the finished trail (set by the effect)
  const cdTouch = useRef<() => void>(() => {}) // Countdown: any touch (set by the effect)
  const cdRound = useRef<(row: CdRow) => void>(() => {}) // Countdown: a start, step, refused step or undo row (set by the effect)
  const cdDone = useRef<(res: CdResult) => void>(() => {}) // Countdown: the finished board (set by the effect)
  const [seenAt, setSeenAt] = useState<number | null>(null) // the camera last saw him
  const [away, setAway] = useState(false) // nobody for 2 minutes, until he is seen again
  const [dim, setDim] = useState(false) // nobody for 10 minutes: the phone dimmed the screen, the face sleeps until a movement wakes it
  // The speech bubble Hub made (the status poll brings it). The line is the answer's words, shown 8 s in the bubble's place.
  const [bubble, setBubble] = useState<BubbleView | null>(() => previewBubble(search, hasApp))
  const [bubbleLine, setBubbleLine] = useState<{ id: number; text: string; until: number } | null>(null)
  const ownerRef = useRef('') // the owner's name from the last status reply
  const memoryUntil = useRef(0)
  const bubbleDrawn = useRef(0) // the last bubble id drawn (its shown post, beep and sip went out)
  const bubbleDone = useRef(0) // the last bubble id he answered here: a late poll must not bring it back
  const strangerGen = useRef(0) // bumped when a stranger is seen: a status reply asked for before that never shows a bubble (review r5)
  const strangerUntil = useRef(0) // and none for 2 min after: a poll that beat the presence POST to Hub may carry the old bubble (review r6 F2)
  const bubbleExit = useRef<{ b: Pick<BubbleView, 'id' | 'text' | 'action'>; until: number } | null>(null)
  const sipIn = useRef<() => void>(() => {}) // the water bubble opens with the cup (set by the effect)
  const [chatOpen, setChatOpen] = useState(false) // the typing box (Hub's chat) laid over the face: a swipe up from the bottom quarter
  const closeChat = useRef(() => {})
  const [, redraw] = useState(0) // a hold ran out: draw again
  const root = useRef<HTMLButtonElement>(null)
  const tapTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const live = useRef({ face: 'idle' as Face, calm: true, cardOpen: false, chatOpen: false, seen: false, away: false, dim: false, timer: false, game: false, cook: false, eng: false, mooded: false, mood: null as Mood | null }) // what is on screen now, for the idle clock and the director
  const timerDrawn = useRef({ timer: false, countdown: false }) // the timer classes now on the root
  const timerGaze = useRef<(on: boolean) => void>(() => {}) // set by the effect: the eyes go up to the timer, or back to him
  const flip = useRef({ shown: undefined as string | undefined, n: 0 })
  const bursts = useRef<Record<string, ReturnType<typeof setTimeout> | undefined>>({}) // the snap, joy and ko classes: one timer each
  const wake = useRef({ face: undefined as Face | undefined, until: 0 }) // the night face just woke: fade the head in
  const exit = useRef<{ shown: Shown; until: number } | null>(null) // the last open card: drawn CARD_FADE_MS more after it closes, while it fades

  // A new Hub build: reload when the face is resting (no turn, no card, no timer), so a face change shows without restarting the app.
  useEffect(() => {
    const mine = /\/assets\/index-[^/]+\.js$/.exec(new URL(import.meta.url).pathname)?.[0] // this bundle's own address (one bundle, no chunks)
    if (!mine) return // dev server or tests: no hashed bundle to compare
    const t = setInterval(() => {
      fetch('/?desk=1', { cache: 'no-store' }).then((r) => r.ok ? r.text() : '').then((html) => {
        const now = mainScript(html), l = live.current
        if (now && now !== mine && ['idle', 'muted', 'sleepy'].includes(l.face) && !l.cardOpen && !l.chatOpen && !l.timer && !l.game) location.reload()
      }).catch(() => {}) // Hub down: the app's offline page handles that
    }, UPDATE_MS)
    return () => clearInterval(t)
  }, [])

  // Cooking mode: Hub owns the cook. The ops go to Hub; a plain browser (?cook=<key>) runs a local copy of them for the state sheet.
  cookRef.current = cook
  const cookOp = (op: Op, arg: OpArg = {}) => {
    const c = cookRef.current
    if (!c || c.stage === 'waiting') return
    setCookErr(null)
    setPicked((p) => (p ? { ...p } : p)) // any cook tap keeps the picked timer's buttons for another 8 s
    if (op === 'timerStop') setCook((x) => (x && x.stage !== 'waiting' ? { ...x, timers: x.timers.map((t) => (t.name === arg.name && !t.stoppedAt && t.pausedLeft === undefined && t.endsAt <= Date.now() ? { ...t, stoppedAt: Date.now() } : t)) } : x)) // clears at once; Hub's answer replaces it
    if (!window.HubDesk) { setCook(demoOp(c, op, arg, Date.now(), new URLSearchParams(search).get('fast') === '1')); return }
    if (op === 'log') setCookBusy('log')
    const fail = () => { setCookErr(op === 'log' ? "Couldn't log. Try again." : "Hub didn't answer"); if (op !== 'log') setTimeout(() => setCookErr(null), 3000) }
    fetch('/api/desk/cooking', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op, ...arg }) })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('not ok'))))
      .then((j: { cook?: unknown }) => setCook(toLocal(j.cook)))
      .catch(fail).finally(() => { if (op === 'log') setCookBusy(null) })
  }
  const cookStepNow = cook && cook.stage !== 'waiting' ? cook.step : null
  useEffect(() => { setPicked(null) }, [cookStepNow])
  useEffect(() => {
    if (!picked) return
    const t = setTimeout(() => setPicked(null), 8000)
    return () => clearTimeout(t)
  }, [picked])
  // One redraw a second while a cook timer runs or rings (the chips count down, the done screen appears on time).
  useEffect(() => {
    if (!cook || cook.stage === 'waiting' || !cook.timers.some((t) => !t.stoppedAt)) return
    const t = setInterval(() => redraw((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [cook])
  // The phone app beeps for the timers: tell it when the list changes. An old app (no alarms) is never armed: its bridge cannot cancel, so the rail asks him to update (review 2026-11-25).
  useEffect(() => {
    const hd = window.HubDesk
    if (!hd?.alarms) return
    const c = cook && cook.stage !== 'waiting' ? cook : null, t = Date.now(), sig = alarmSig(c, t)
    if (sig === alarmLast.current) return
    alarmLast.current = sig
    hd.alarms(alarmJson(c, t))
  })
  // The face reads the cook again every 10 s (a timer stopped by voice, a recipe that landed after a missed card).
  useEffect(() => {
    if (!window.HubDesk || !cook) return
    const t = setInterval(() => { fetch('/api/desk/cooking').then((r) => (r.ok ? r.json() : null)).then((j: { cook?: unknown } | null) => { if (j && 'cook' in j) setCook(toLocal(j.cook)) }).catch(() => {}) }, 10_000)
    return () => clearInterval(t)
  }, [!!cook])

  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>()
    const later = (fn: () => void, ms: number) => { const t = setTimeout(() => { timers.delete(t); fn() }, ms); timers.add(t); return t }
    const gaze = (x: number, y: number) => { root.current?.style.setProperty('--gx', x.toFixed(1)); root.current?.style.setProperty('--gy', y.toFixed(1)) }
    const pulse = (cls: string, ms: number) => { root.current?.classList.add(cls); later(() => root.current?.classList.remove(cls), ms) }

    let seenX: number | null = null // where he last was (-1..1), the gaze the eyes hold
    // An act: the wake-up story, a run of timed beats. data-move keeps the face busy for the whole of it.
    let actTimers: ReturnType<typeof setTimeout>[] = []
    const act = (ms: number, fn: () => void) => actTimers.push(later(fn, ms))
    let storyUntil = 0 // the wake-up story runs until then: no gesture or swipe starts inside it, and a greet waits
    const cancelAct = () => {
      if (!actTimers.length) return
      actTimers.forEach((t) => { clearTimeout(t); timers.delete(t) }); actTimers = []; storyUntil = 0
      for (const c of ACT_CLASSES) root.current?.classList.remove(c)
      root.current?.removeAttribute('data-move'); root.current?.removeAttribute('data-motion')
      gaze(atHim(), 0)
    }
    const begin = (move: IdleMove) => {
      cancelAct()
      root.current?.setAttribute('data-move', move); root.current?.setAttribute('data-motion', 'scene')
      act(MOVE_MS[move], () => { actTimers = []; root.current?.classList.remove('wakeup'); root.current?.removeAttribute('data-move'); root.current?.removeAttribute('data-motion') })
    }
    const actPulse = (cls: string, ms: number) => { root.current?.classList.add(cls); act(ms, () => root.current?.classList.remove(cls)) } // a pulse a cancelled act takes with it
    // The wake-up story: eyes open, a yawn, a double blink, a look left and right (the eyes first, the head 150 ms after), then back to him.
    const story = () => {
      begin('wakeup')
      storyUntil = heldUntil = Date.now() + MOVE_MS.wakeup
      root.current?.classList.add('wakeup')
      actPulse('wk-open', WAKE_MS)
      act(600, () => actPulse('yawn', MOVE_MS.yawn))
      act(2100, () => actPulse('blink2', MOVE_MS.blink2))
      if (!reduced) {
        act(2500, () => gaze(-GAZE_SEEN_U, 0)); act(2650, () => root.current?.classList.add('wk-left'))
        act(3300, () => gaze(GAZE_SEEN_U, 0)); act(3450, () => { root.current?.classList.remove('wk-left'); root.current?.classList.add('wk-right') })
      }
      act(SNAP_AT, () => gaze(atHim(), 0))
      act(SNAP_AT + 150, () => { root.current?.classList.remove('wk-right'); actPulse('perk', 250) }) // the signature: he spots him
    }
    const awake = () => app === 'waiting' && !muted && !live.current.cardOpen && !live.current.chatOpen && !inGame()
    wakeStory.current = () => { if (awake() && Date.now() >= storyUntil) story() } // one story, whichever wake came first
    const afterStory = (fn: () => void) => { const ms = storyUntil - Date.now(); if (ms > 0) later(fn, ms); else fn() }
    // A swipe: one tickles him. Three in 5 s and he has had enough: the angry chain, glitch first.
    // A tap (poke): one of POKES. Four in 10 s and he has had enough too. Both share the guard and the cool-down.
    let swipes: number[] = [], pokes: number[] = [], coolUntil = 0, lastPoke: EmoId | undefined
    const canReact = (at: number) => {
      if (live.current.face !== 'idle' || muted || app === 'thinking' || app === 'speaking' || live.current.cardOpen || live.current.chatOpen || inGame() || at < storyUntil || at < coolUntil) return false
      const r = root.current
      return !(live.current.timer || (!actTimers.length && !!r && (r.hasAttribute('data-move') || r.hasAttribute('data-motion')))) // another move, scene, greet or a timer owns the face: its own clean-up would cut the act short
    }
    const fedUp = (at: number) => {
      swipes = []; pokes = []; coolUntil = at + Director.chainMs('angry') + COOL_MS; cancelAct()
      setMood(null); setEndedAt(null); setReaction(null) // as timeUp: a held mood would cover the face
      director.play('angry', at)
    }
    swipe.current = () => {
      const at = Date.now()
      if (!canReact(at)) return
      swipes = [...swipes.filter((t) => at - t < SWIPE_RUN_MS), at]
      if (swipes.length >= SWIPE_RUN) fedUp(at)
      else if (!actTimers.length && director.current().id !== 'tickled') { director.play('tickled', at) } // a swipe while a tickle plays only counts; once it ends, the next one tickles again
    }
    poke.current = () => {
      const at = Date.now()
      if (!canReact(at)) return
      pokes = [...pokes.filter((t) => at - t < POKE_RUN_MS), at]
      if (pokes.length >= POKE_RUN) return fedUp(at)
      const pool = POKES.filter((id) => id !== lastPoke)
      lastPoke = pool[Math.floor(Math.random() * pool.length)]
      director.play(lastPoke, at)
    }

    let cardGen = 0 // bumped by each new card and each close: a "Time's up" waiting for the celebration shows only if nothing came after it
    // keepReply: the quiet-mode reply card stays (see onDesk). keepApp: an app card stays through the follow-up listen after his spoken line
    const closeCard = (keepReply = false, keepAny = false, keepApp = false, keepMenu = false, keepEng = false) => { cardGen++; setShownCard((c) => (c && !keepAny && !(keepReply && c.card.kind === 'reply') && !(keepApp && (c.card.kind === 'app' || c.card.keep)) && !(keepMenu && isMenuCard(c.card)) && !(keepEng && c.card.app === 'engineer') ? { ...c, dismissed: true } : c)) }
    // He picked an app tile: the phone asks Hub, and the face says so at once. Hub's card takes its place; none in 10 s, it says so.
    // refused: that pick is over on this face (it said it couldn't, he closed it, a new menu or a game took the face), so a menu card landing now is dropped.
    let waitingFor: Card | null = null, refused = false // waitingFor: the "Opening…" card still waiting for Hub's
    cardClosed.current = () => {
      if (!waitingFor) return
      waitingFor = null; refused = true
      if (window.HubDesk) report('/api/desk/game')(new CustomEvent('x', { detail: { game: 'menu', state: 'closed', cur: -1, fill: 0, at: Date.now() } })) // Hub drops the card too, and does not count it as on screen
    }
    const menuLine = (line: string): Card => ({ kind: 'menu', state: 'error', heading: '', lines: [line] })
    const menuOpening = (id: MenuApp) => {
      const name = MENU_TILES.find((t) => t.game === id)!.name
      if (muted) { cancelAct(); cardGen++; showCard(menuLine('Brixo is muted')); refused = true; waitingFor = null; return } // the phone sends nothing while muted
      const card: Card = { kind: 'menu', state: 'loading', heading: app === 'thinking' || app === 'speaking' ? `${name} opens when I finish.` : `Opening ${name}…`, lines: [] }
      cancelAct(); cardGen++
      refused = false
      showCard(card)
      waitingFor = card
      later(() => {
        if (waitingFor !== card) return
        waitingFor = null; refused = true
        setShownCard((c) => (c && c.card === card ? { ...c, at: Date.now(), card: menuLine(`Couldn't open ${name}. Cross your arms to try again.`) } : c))
        later(() => redraw((n) => n + 1), CARD_HOLD_MS) // it comes off after the usual hold
      }, MENU_OPEN_MS)
    }
    let heldMs = CARD_HOLD_MS // the hold of the card now shown (the checklist stays 20 s)
    // The games and the game menu. gameNow mirrors the game picture for the handlers in this effect (state is only read while drawing).
    // The picture is kept while a talk has the face (a game event can come before the waiting state); it is drawn, and counts as a game, on the waiting face only.
    let gameNow: Scene | null = previewMenu(search, hasApp) ?? previewCd(search, hasApp) ?? previewDots(search, hasApp) ?? previewEdge(search, hasApp) ?? previewCopy(search, hasApp) ?? previewC4(search, hasApp) ?? previewTtt(search, hasApp) ?? previewGame(search, hasApp)
    const liveGame = () => sceneAlive(gameNow, Date.now()) && !sceneDots(gameNow) && !menuHint(gameNow) // a game picture, not the start dots or the "Lower your fists" line
    const inGame = () => app === 'waiting' && !muted && liveGame()
    const showGame = (g: Scene | null) => { gameNow = g; setGame(g) }
    edgeTouch.current = () => { window.HubDesk?.gameTap?.(0); if (isEdge(gameNow) && gameNow.state === 'play' && !gameNow.sticky) { showGame({ ...gameNow, at: Date.now() }); later(() => redraw((n) => n + 1), EDGE_HOLD_MS.play + 1) } }
    edgeRound.current = (row: EdgeRow) => { window.HubDesk?.edgeRound?.(row.ok); if (window.HubDesk && isEdge(gameNow)) report('/api/desk/game')(new CustomEvent('x', { detail: { game: 'edge', state: 'round', g: gameNow.g, ...row, at: Date.now() } })) }
    edgeDone.current = (res: EdgeResult) => { if (isEdge(gameNow)) window.HubDesk?.edgeOver?.(gameNow.g, res.ms, res.frameMs, res.rounds) }
    dotsTouch.current = () => { window.HubDesk?.gameTap?.(0); if (isDots(gameNow) && gameNow.state === 'play' && !gameNow.sticky) { showGame({ ...gameNow, at: Date.now() }); later(() => redraw((n) => n + 1), DOTS_HOLD_MS.play + 1) } }
    dotsRound.current = (row: DotsRow) => { if (row.k !== 'start') window.HubDesk?.dotsRound?.(row.k === 'join'); if (window.HubDesk && isDots(gameNow)) report('/api/desk/game')(new CustomEvent('x', { detail: { game: 'dots', state: 'round', g: gameNow.g, ...row, at: Date.now() } })) }
    // the result goes to the phone, which answers with the over picture; a plain browser (the demo) has no phone, so the page stands in for it
    dotsDone.current = (res: DotsResult) => { if (!isDots(gameNow)) return; const g = gameNow.g; if (window.HubDesk) window.HubDesk.dotsOver?.(g, res.ms, res.errors, res.n); else later(() => window.dispatchEvent(new CustomEvent('desk-game', { detail: { game: 'dots', state: 'over', g, ms: res.ms, errors: res.errors, n: res.n, best: res.n === 25 ? res.ms : 0, new: res.n === 25, at: Date.now() } })), 0) }
    cdTouch.current = () => { window.HubDesk?.gameTap?.(0); if (isCountdown(gameNow) && gameNow.state !== 'cancelled' && !gameNow.sticky) { showGame({ ...gameNow, at: Date.now() }); later(() => redraw((n) => n + 1), CD_HOLD_MS[gameNow.state] + 1) } }
    cdRound.current = (row: CdRow) => { if (row.k === 'step' || row.k === 'bad') window.HubDesk?.countdownRound?.(row.k === 'step'); if (window.HubDesk && isCountdown(gameNow)) report('/api/desk/game')(new CustomEvent('x', { detail: { game: 'countdown', state: 'round', g: gameNow.g, ...row, at: Date.now() } })) }
    // the result goes to the phone, which answers with the over picture; a plain browser (the demo) has no phone, so the page stands in for it
    cdDone.current = (res: CdResult) => {
      if (!isCountdown(gameNow)) return
      const v = gameNow
      if (window.HubDesk) { if (res.late) window.HubDesk.countdownOverLate?.(v.g, res.off, res.n, res.ms); else window.HubDesk.countdownOver?.(v.g, res.off, res.n, res.ms); return } // an app from before overtime has no countdownOverLate: a late result never reaches its streak
      const score = res.n ? cdPoints(res.off) : 0, run = v.run + score
      later(() => window.dispatchEvent(new CustomEvent('desk-game', { detail: { game: 'countdown', state: 'over', g: v.g, daily: v.daily, day: v.day, seed: v.seed, score, off: res.off, steps: res.n, ms: res.ms, streak: v.daily ? (score === 10 && !res.late ? v.streak + 1 : 0) : v.streak, run, best: Math.max(v.best, run), new: run > v.best, late: res.late, at: Date.now() } })), 0)
    }
    const takeFace = () => { waitingFor = null; refused = true; closeCard(); cancelAct(); root.current?.removeAttribute('data-move'); gaze(0, 0) } // a game takes the face: a card, an acok or a wave ends
    const gazeBack = () => gaze(atHim(), 0) // a game gave the eyes back: they go to him again
    const pickLine = createLinePicker(), voice = createLinePlayer() // Jarvis's game lines
    let quietMode = false // desk quiet mode is on: the lines are shown, never spoken
    gameStop.current = () => { const was = inGame(); window.HubDesk?.stopGame?.(); voice.stop(); showGame(null); if (was) gazeBack() }
    gameMenu.current = () => { const d = window.HubDesk; if (!d?.toMenu || !canOpenMenu()) return gameStop.current(); voice.stop(); d.toMenu() } // the phone cannot open it (an old app, or no camera): as Stop
    const c4Tick = setInterval(() => { if (c4Ticks(gameNow, Date.now()) && inGame()) redraw((n) => n + 1) }, 1000) // connect 4: the corner clock counts down once a second
    const onGame = (e: Event) => {
      if (window.HubDesk) report('/api/desk/game')(e) // Hub's log: every change of any game. Not from a plain browser: a preview or the demo is no game (report is made further down: looked up when this runs)
      const at = Date.now(), was = liveGame()
      const next = withLine(sceneOf(sceneAlive(gameNow, at) ? gameNow : null, (e as CustomEvent<unknown>).detail, at), pickLine)
      showGame(next)
      if (isMenu(next) && next.state === 'picked' && isMenuApp(next.tiles[next.pick])) { showGame(null); voice.stop(); if (was) gazeBack(); return menuOpening(next.tiles[next.pick] as MenuApp) }
      const line = isRps(next) ? next.line : null
      if (!next || !inGame()) voice.stop() // the game is off, or a talk or a mute has the face
      else if (line && window.HubDesk && !quietMode) voice.play(line) // a new line cuts the one before it; a plain browser stays silent
      if (!was && inGame()) takeFace()
      // connect 4: on his go the eyes follow his cursor's column; while Jarvis thinks they go to his column, down at the board; then back
      if (isC4(next) && inGame()) {
        if (next.state === 'think' && next.move >= 0) gaze((next.move - 3) * 2, 6)
        else if (next.state === 'turn' && next.cur >= 0) gaze((next.cur - 3) * 2, 0)
        else gaze(0, 0)
      }
      // the menu: the eyes go to the tile his cursor is on (down the stack when the tiles are stacked, across when they are side by side)
      else if (isMenu(next) && inGame()) {
        if (next.cur < 0) gaze(0, 0)
        else { const cols = menuCols(next), rows = Math.ceil(menuTiles(next.tiles).length / cols); gaze(((next.cur % cols) - (cols - 1) / 2) * 6, (Math.floor(next.cur / cols) - (rows - 1) / 2) * 4) } // the grid: across and down
      }
      // noughts and crosses: on his go the eyes follow the column his cursor is in; while Jarvis thinks they go down to the square he will take; then back
      else if (!isC4(next) && !isMenu(next) && !isCopy(next) && !isEdge(next) && !isDots(next) && !isCountdown(next) && isTtt(next) && inGame()) {
        if (next.state === 'think' && next.move >= 0) gaze(((next.move % 3) - 1) * 6, 4 + Math.floor(next.move / 3) * 2)
        else if (next.state === 'turn' && next.cur >= 0) gaze(((next.cur % 3) - 1) * 6, 0)
        else gaze(0, 0)
      }
      else if ((isCopy(next) || isEdge(next) || isDots(next) || isCountdown(next)) && inGame()) gaze(0, 0)
      else if (was && !inGame()) gazeBack()
      const hold = sceneHold(next)
      if (next && Number.isFinite(hold)) later(() => redraw((n) => n + 1), hold + 1) // a phone that went quiet: the picture comes off by itself
    }
    let partyAt = -Infinity // when the last timer's end was celebrated
    let heldCard: Card | null = null, heldMem: number | null = null // what arrived while the chat was open
    const onCard = (e: Event) => {
      const card = (e as CustomEvent<unknown>).detail
      if ((card as { kind?: unknown } | null)?.kind === 'recipe') { const d = (card as { data?: unknown }).data; setShownCard((c) => (c && isMenuCard(c.card) ? { ...c, dismissed: true } : c)); cookHidden.current = null; return setCook(toLocal(d)) } // the recipe is its own panel, not a card that times out
      if (!isCard(card)) return
      if (card.holdMs === MENU_CARD_MS && refused) return // late: he no longer waits for it (checked before the hold, so a dropped card cancels nothing)
      if (live.current.chatOpen) { cardGen++; heldCard = card; return } // newer than any pending card callback; the chat owns the screen: the card waits, and shows when it closes (onChatClosed)
      cancelAct() // a card ends the wake-up story
      const gen = ++cardGen
      if (card.sticky && card.kind === 'timer') { // "Time's up": the celebration has the screen first
        stopTick(); timeUp()
        const wait = partyAt + PARTY_MS - Date.now()
        if (wait > 0) return void later(() => { if (gen !== cardGen) return; if (live.current.chatOpen) heldCard = card; else showCard(card) }, wait) // the chat may have opened during the party
      }
      showCard(card)
    }
    const showCard = (from: Card) => {
      if (waitingFor && from.kind !== 'menu' && from.holdMs !== MENU_CARD_MS) cardClosed.current() // another card (a phone timer's "Time's up") took the "Opening…" card's place: that pick is over here and at Hub (review r2)
      waitingFor = null // whatever is shown now takes the "Opening…" card's place (menuOpening sets it again after showing its own)
      const at = Date.now()
      const card: Card = from.holdMs === MENU_CARD_MS ? { ...from, sticky: false } : from // Hub marks a menu card sticky; it stays its 5 minutes, not for ever (and not in the "Time's up" look)
      heldMs = cardHold(card)
      if (card.kind === 'app') { if (window.innerWidth > window.innerHeight) gaze(3, 0); else gaze(0, 3) } // the eyes look at the card: down upright, right sideways
      // the Settings path stays until he has dealt with it; an answer that replaces showing dots lets them fade out
      setShownCard((c) => ({ card, at, dismissed: false, sticky: card.sticky === true || card.kind === 'camera', dotsOut: !!c && !c.dismissed && c.card.state === 'loading' && card.state !== 'loading' }))
      if (card.state !== 'loading') later(() => setShownCard((c) => (c && c.card === card && c.dotsOut ? { ...c, dotsOut: false } : c)), CARD_FADE_MS)
      later(() => redraw((n) => n + 1), cardHold(card)) // it comes off after its hold (8 s; a quiet-mode reply sets its own), if nothing is spoken
      // a slow card (weather, a picture) that never got its answer says so, in place of dots that just vanish
      if (card.state === 'loading' && card.kind !== 'menu') later(() => {
        // an app card keeps its app and data, so AppCard draws that app's own error (hoover: "Couldn't reach the hoover")
        const slow: Card = card.kind === 'app' ? { ...card, state: 'error' } : { kind: card.kind, state: 'error', heading: card.heading, lines: ['Took too long'] }
        setShownCard((c) => (c && c.card === card ? { ...c, at: Date.now(), card: slow, dotsOut: true } : c))
        later(() => setShownCard((c) => (c && c.card === slow ? { ...c, dotsOut: false } : c)), CARD_FADE_MS)
      }, CARD_LOAD_MS)
      if (isMood(card.mood)) { setReaction({ mood: card.mood, at, text: '' }); later(() => redraw((n) => n + 1), REACTION_MS) }
    }
    // The phone's camera saw him: the night face wakes for a minute and the eyes follow him. "Time's up" closes only when he comes back
    // after being away: a Seen while he sat there the whole time would take it off before he read it.
    let wasAway = false
    let woke = false // a movement woke him: the wake-up story and wave are this return's greeting
    let lastSeen = -Infinity
    let heldUntil = 0 // a greet or wake wave is queued or playing until then: a gesture waits
    const onSeen = (e: Event) => {
      const x = Number((e as CustomEvent<{ x?: unknown }>).detail?.x)
      const returned = wasAway || (!woke && lastSeen !== -Infinity && Date.now() - lastSeen > SEEN_MS) // nobody for SEEN_MS: the director's away
      woke = false
      const face = (e as CustomEvent<{ who?: unknown }>).detail?.who
      checking = face === null; if (face === false) notHimUntil = Date.now() + 120_000
      setSeenAt(Date.now()); lastSeen = Date.now(); setAway(false)
      if (live.current.face === 'sleepy') wakeStory.current() // here, not only on the draw: a greet below must wait for the story
      later(() => redraw((n) => n + 1), SEEN_MS + 1)
      if (wasAway) { cardGen++; setShownCard((c) => (c && c.sticky && c.card.kind === 'timer' ? { ...c, dismissed: true } : c)) } // a "Time's up" still waiting for the celebration is dropped too
      // he is back: a greet. With face ID on (the app sends who), only a known face is greeted, by name; a stranger (who false) is not.
      // who null: not known yet, so the greet waits for desk-who.
      const who = (e as CustomEvent<{ who?: unknown }>).detail?.who
      // Hub's presence log, so "he didn't greet me" can be checked: a seen at most every 30 s (a return after away is always > 2 min after the last)
      if (Date.now() - seenLoggedAt >= SEEN_LOG_MS) { seenLoggedAt = Date.now(); logPresence({ kind: 'seen', who: who ?? null, id: who !== undefined, score: (e as CustomEvent<{ score?: unknown }>).detail?.score ?? null }) }
      if (who === false || who === null) { // null = face ID on and still deciding (off sends no who)
        strangerGen.current++; strangerUntil.current = Date.now() + 120_000; setBubble(null) } // a stranger: a bubble already on screen goes now, not at the next status poll (review r4)
      if (returned) { if (who === undefined) afterStory(() => greet(greetText(ownerRef.current))); else if (typeof who === 'string') afterStory(() => greet(`Hi, ${who}`)); else if (who === false) logPresence({ kind: 'greet', said: null, why: 'stranger' }); else greetWaits = who === null }
      wasAway = false
      if (!Number.isFinite(x) || app !== 'waiting') return
      if (seenX === null || Math.abs(x - seenX) > GAZE_STEP) { seenX = x; if (!live.current.timer && !inGame() && Date.now() >= storyUntil - (MOVE_MS.wakeup - SNAP_AT)) gaze(atHim(), 0) } // the story's looks keep the eyes up to its snap // small moves are ignored: no twitching. A running timer keeps the eyes
    }
    // the greet, once the rest look (300 ms) or the night face's wake fade has cleared
    let greetWaits = false // he came back and face ID has not said who yet
    let seenLoggedAt = -Infinity
    // Hub's log only: from the app, never from a preview or the demo (report is made further down: looked up when this runs)
    const logPresence = (b: object) => { if (window.HubDesk) report('/api/desk/presence')(new CustomEvent('x', { detail: b })) }
    // The director's greet, the one greet there is. With a card up, him listening or the face covered it is dropped, never queued.
    const greet = (text: string) => {
      const blocked = () => (app !== 'waiting' ? app : muted ? 'muted' : live.current.cardOpen ? 'card' : live.current.chatOpen ? 'chat' : inGame() ? 'game' : null)
      const drop = (why: string) => logPresence({ kind: 'greet', said: null, why })
      const early = blocked()
      if (early) return drop(early)
      const wait = live.current.face === 'sleepy' ? WAKE_MS : 300; heldUntil = Date.now() + wait + Director.chainMs('greet')
      later(() => {
        const why = blocked() ?? (drawing() ? null : 'busy')
        if (why) return drop(why)
        logPresence({ kind: 'greet', said: text, why: null })
        director.play('greet', Date.now()); setGreeting(text); later(() => setGreeting(null), GREET_TEXT_MS)
      }, wait)
    }
    // Face ID decided ({name, score, tries}; name null = a stranger, ignored) or could not start ({off:true}: greet as before). Hub logs it.
    const onWho = (e: Event) => {
      const d = (e as CustomEvent<{ name?: unknown; off?: unknown }>).detail
      if (greetWaits) { if (typeof d?.name === 'string') afterStory(() => greet(`Hi, ${d.name}`)); else if (d?.off) afterStory(() => greet(greetText(ownerRef.current))); else logPresence({ kind: 'greet', said: null, why: 'stranger' }) }
      if (d && d.name === null && !d.off) { strangerGen.current++; strangerUntil.current = Date.now() + 120_000; setBubble(null) } // face ID decided: a stranger (review r4)
      greetWaits = false; checking = false
      if (d && d.name === null && !d.off) notHimUntil = Date.now() + 120_000
      report('/api/desk/who')(e) // report is made further down: looked up when this runs
    }
    const atHim = () => (seenX === null ? 0 : Math.max(-1, Math.min(1, seenX)) * GAZE_SEEN_U)
    // A running timer: the eyes stay up on it, and go back to him for 900 ms every 18-22 s.
    timerGaze.current = (on) => (on ? gaze(0, -6) : gaze(atHim(), 0))
    let lookBack: ReturnType<typeof setTimeout> | undefined
    const lookBackLater = () => {
      lookBack = setTimeout(() => {
        if (live.current.timer && app === 'waiting') { gaze(atHim(), 0); later(() => { if (live.current.timer) gaze(0, -6) }, 900) }
        lookBackLater()
      }, between(18_000, 22_000))
    }
    lookBackLater()
    const onAway = () => { wasAway = true; greetWaits = false; checking = false; setAway(true); logPresence({ kind: 'away' }) }
    const onDim = (e: Event) => setDim(!!(e as CustomEvent<{ on?: unknown }>).detail?.on)
    // A movement woke the dimmed phone: the wake-up story, then, if the camera saw him, he waves and is excited. This replaces the greet, so the next Seen does not greet again.
    const onWake = () => {
      wasAway = false; woke = true; setDim(false); setAway(false)
      if (!awake()) return
      wakeStory.current()
      afterStory(() => { if (awake() && !busy() && Date.now() - lastSeen <= SEEN_MS) doMove('wave') })
    }
    // He waved or saluted at the camera: the same move back, only on the calm waiting face with nothing else on it and no move playing.
    const busy = () => { const r = root.current; return !!r && (r.hasAttribute('data-move') || r.hasAttribute('data-motion') || (driving && director.current().id !== null)) } // any move, scene or director emotion on the face (review-gate P2)
    const onGesture = (e: Event) => {
      const kind = (e as CustomEvent<{ kind?: unknown }>).detail?.kind
      if (kind !== 'wave' && kind !== 'salute') return
      const L = live.current
      if (app === 'waiting' && !muted && !L.cardOpen && !L.chatOpen && L.face === 'idle' && L.calm && !L.timer && !L.dim && Date.now() >= heldUntil && !inGame() && !busy()) doMove(kind)
    }
    const onFlash = () => pulse('flash', 150)
    const report = (url: string) => (e: Event) => { fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify((e as CustomEvent).detail ?? {}) }).catch(() => {}) }
    const onCamera = report('/api/desk/camera'), onHands = report('/api/desk/hands'), onWakeNear = report('/api/desk/wakenear')
    // Escape with the chat open: a sheet inside the chat (a photo) closes itself first
    const sheetOpen = () => !!globalThis.document?.querySelector('.sheet[role="dialog"]')
    const onKey = (e: Event) => { if ((e as KeyboardEvent).key === 'Escape') { if (live.current.chatOpen) { if (!sheetOpen()) closeChat.current(); return } cardClosed.current(); closeCard(); if (inGame()) gameStop.current() } }
    let app: DeskState['app'] = 'waiting', muted = false, spoke = false
    let ticking: ReturnType<typeof setTimeout> | undefined, tickEnds = 0 // one redraw a second while a timer runs, until tickEnds
    // The timer ran out: she is excited, if the face is a plain awake one with no card and no turn is running.
    // The excited look wins over a reply mood still held from her last words.
    const timeUp = () => {
      const L = live.current
      if (L.face !== 'idle' || L.cardOpen || L.chatOpen || app !== 'waiting') return
      partyAt = Date.now(); setMood(null); setEndedAt(null)
      doMove('excited', true)
    }
    // The timer is gone from the state: it ended or he cancelled it. Only the "Time's up" card (in the app) says which.
    const stopTick = () => { clearTimeout(ticking); ticking = undefined; tickEnds = 0 }
    const tickUntil = (ends: number | undefined) => {
      if (!ends || ends <= Date.now()) return stopTick()
      if (ticking && ends === tickEnds) return
      clearTimeout(ticking); tickEnds = ends // a timer that replaced another ticks to its own end, not the old one's
      // each redraw lands on a whole second left, so the digits change (and the countdown ticks) on the redraw
      const step = () => { ticking = setTimeout(() => { ticking = undefined; redraw((n) => n + 1); if (Date.now() >= ends) { tickEnds = 0; if (!hasApp) timeUp() } else step()  /* the app celebrates on its card */ }, (ends - Date.now()) % 1000 || 1000) }
      step()
    }
    let talkEnded = () => {} // set below, in the app only
    let notHimUntil = 0, checking = false // for a call: a stranger in the last 2 minutes, or a face not yet known
    const onDesk = (e: Event) => {
      const d = (e as CustomEvent<DeskState>).detail
      setPreview(null); setPreviewed(null)
      if (d.app !== app) { clearTimeout(stopTapped.current); stopTapped.current = undefined }
      if (d.app !== 'speaking') endVisemes()
      if (d.app === 'thinking' && app !== 'thinking') setThinkMood(null) // a new thinking starts plain
      if (d.app !== app || (d.muted && !muted)) cancelAct() // any turn, wake or mute cuts an act short
      if ((d.app !== app && d.app !== 'waiting') || (d.muted && !muted)) root.current?.removeAttribute('data-move') // a turn or mute cuts a wave or salute short
      if (d.app !== app) spoke = app === 'speaking' && (d.app === 'waiting' || d.app === 'listening') // her reply just ended (the phone listens for a follow-up first, or goes straight to waiting): the director plays its mood (review-gate P1)
      if (d.app === 'speaking') setEndedAt(null)
      else if (app === 'speaking') { setEndedAt(Date.now()); later(() => redraw((n) => n + 1), MOOD_HOLD_MS); later(() => redraw((n) => n + 1), CARD_HOLD_MS); later(() => redraw((n) => n + 1), heldMs) } // the mood comes off 4 s later, a card 8 s later
      // a wake, mute, offline and an error each take the screen back. Quiet mode: thinking goes straight to listening (nothing was spoken, he listens for a follow-up), and the reply card stays to be read
      // a repeat "listening" (the phone's own drain, then Hub's) is no new event: it must not close the quiet-mode card
      if ((d.app === 'listening' && app !== 'listening') || d.app === 'offline' || d.app === 'error' || d.muted) { const quietDone = d.app === 'listening' && app === 'thinking' && !d.muted; closeCard(quietDone, quietDone && !!d.quiet, d.app === 'listening' && app === 'speaking' && !d.muted, d.app === 'listening' && !d.muted, d.app === 'listening' && app !== 'waiting' && !d.muted) } // quiet mode keeps ANY result card (timer, picture, camera error) to be read (review r1 P1)
      tickUntil(d.timerEndsAt)
      if (d.app !== 'waiting' && app === 'waiting') { gaze(0, 0); seenX = null } // she looks straight at him for a turn
      const idleBefore = app === 'waiting' && !muted
      const ended = d.app === 'waiting' && app !== 'waiting'
      app = d.app; muted = d.muted
      if (ended) talkEnded()
      quietMode = !!d.quiet; if (app !== 'waiting' || muted || quietMode) voice.stop() // a talk, a mute or quiet mode cuts a line
      if (d.muted && isDots(gameNow)) showGame(null) // as Edge Spot: the phone's last event is dropped on mute
      if (d.muted && isCountdown(gameNow)) showGame(null) // as Join the Dots: the phone's last event is dropped on mute
      if (d.muted && isEdge(gameNow)) showGame(null) // mute stops the phone's camera and its last game event is dropped: the page takes an Edge Spot picture off itself
      if (!idleBefore && inGame()) takeFace() // a game picture came before the waiting state: it has the face now
      setState(d)
    }
    // outside render: a level 12 times a second must not re-render the face
    const onLevel = (e: Event) => root.current?.style.setProperty('--level', String((e as CustomEvent<number>).detail))
    const onMood = (e: Event) => { const m = (e as CustomEvent<{ mood?: unknown }>).detail?.mood; if (isMood(m)) { setMood(m); if (app === 'thinking') setThinkMood(m); cancelAct() } }
    const hold = holdMouth(), gain = autoGain()
    let mouth: Mouth | null = null
    const onMouth = (e: Event) => {
      const b = (e as CustomEvent<[number, number, number]>).detail
      if (!Array.isArray(b) || b.length !== 3) return
      later(() => { // the app sends bands as it writes audio; the sound comes out a buffer later
        const { mouth: shape, jaw } = gain(b)
        const next = hold(shape, Date.now())
        root.current?.style.setProperty('--jaw', jaw.toFixed(2))
        if (visemes) return // the letters own the shape; the bands only move the jaw
        if (next !== mouth) { mouth = next; root.current?.setAttribute('data-mouth', next) } // by ref, like --level
      }, MOUTH_DELAY_MS)
    }
    // Viseme mode: from the first desk-viseme of a reply until she stops talking. The app timed the shape, so it shows at once.
    let visemes = false, quiet: ReturnType<typeof setTimeout> | undefined
    const endVisemes = () => { visemes = false; clearTimeout(quiet); if (quiet) timers.delete(quiet); quiet = undefined }
    const onViseme = (e: Event) => {
      const v = (e as CustomEvent<unknown>).detail
      if (app !== 'speaking' || !isViseme(v)) return
      endVisemes(); visemes = true
      quiet = later(endVisemes, VISEME_QUIET_MS) // safety: the shapes stopped coming, so the band mouth takes over again
      const next: Mouth = v === 'rest' ? 'closed' : v
      if (next !== mouth) { mouth = next; root.current?.setAttribute('data-mouth', next) }
    }
    window.addEventListener('desk', onDesk)
    tickUntil(state.timerEndsAt) // the ?card=timer preview counts down too
    window.addEventListener('desk-level', onLevel)
    window.addEventListener('desk-mood', onMood)
    window.addEventListener('desk-mouth', onMouth)
    window.addEventListener('desk-viseme', onViseme)
    window.addEventListener('desk-card', onCard)
    // turning the phone is instant: the stage's card transition is off while the new layout lands
    let turning: ReturnType<typeof setTimeout> | undefined
    const onResize = () => { root.current?.classList.add('rotating'); clearTimeout(turning); turning = setTimeout(() => root.current?.classList.remove('rotating'), 100) }
    window.addEventListener('resize', onResize)
    const onStyle = (e: Event) => { onResize(); setFaceStyle(styleOf((e as CustomEvent).detail)) } // instant, like a turn of the phone
    window.addEventListener('desk-style', onStyle)
    window.addEventListener('keydown', onKey)
    const onBack = () => { if (live.current.chatOpen) { if (sheetOpen()) globalThis.document.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' })); else closeChat.current(); return } goBack.current() } // a sheet in the chat (a photo) closes first, then the chat
    window.addEventListener('desk-back', onBack)
    window.addEventListener('desk-seen', onSeen); window.addEventListener('desk-away', onAway); window.addEventListener('desk-flash', onFlash); window.addEventListener('desk-camera', onCamera); window.addEventListener('desk-wakenear', onWakeNear); window.addEventListener('desk-dim', onDim); window.addEventListener('desk-wake', onWake); window.addEventListener('desk-gesture', onGesture); window.addEventListener('desk-hands', onHands); window.addEventListener('desk-who', onWho); window.addEventListener('desk-game', onGame)
    const minute = setInterval(() => setNow(Date.now()), 60_000)

    // Idle life: ONE clock. Each tick is one move; the next tick comes 3-6 s after that move ENDS.
    let idle: ReturnType<typeof setTimeout> | undefined, demo: ReturnType<typeof setInterval> | undefined
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let lastSip = -Infinity // when she last sipped
    let water: { ml: number; goal: number; day: string } | null = null // today's water at the last status poll
    let sipQueuedAt = 0 // he logged a drink: a sip waits here for the next calm idle slot
    const calmIdle = () => { const L = live.current; return L.face === 'idle' && L.calm && !L.cardOpen && !L.chatOpen }
    const sipQueued = () => { if (sipQueuedAt && Date.now() - sipQueuedAt > SIP_KEEP_MS) sipQueuedAt = 0; return sipQueuedAt > 0 }
    // the logged-drink sip plays when he is there to see it, and not hard on the heels of another sip
    const sipNow = () => { const L = live.current; return sipQueued() && calmIdle() && L.seen && !L.away && Date.now() - lastSip >= SIP_GAP_MS }
    sipIn.current = () => { if (calmIdle() && !inGame() && !busy()) doMove('sip') } // the water bubble opens with the cup
    // extra: an excited that is a timer's end (the celebration)
    const doMove = (move: IdleMove, extra = false): number => {
      const scene = (ms: number, then?: () => void) => { root.current?.setAttribute('data-motion', 'scene'); later(() => { root.current?.removeAttribute('data-motion'); then?.() }, ms) }
      if (move === 'wakeup') story()
      else if (move === 'look') gaze(between(-5, 5), between(-2.5, 2.5))
      else if (move === 'sip') { // the cup comes up (keyframes on .sip); she drinks (eyes half closed) from 600 to 1500 ms
        scene(MOVE_MS.sip); pulse('sip', MOVE_MS.sip); later(() => pulse('sip-drink', 900), 600)
        lastSip = Date.now(); sipQueuedAt = 0
      }
      else if (move === 'excited') { // the excited look as a 3 s reaction, and the wiggle on the head
        setReaction({ mood: 'excited', at: Date.now(), text: '' }); later(() => redraw((n) => n + 1), REACTION_MS)
        root.current?.setAttribute('data-move', 'excited'); later(() => root.current?.removeAttribute('data-move'), MOVE_MS.excited)
        if (extra) pulse('party', PARTY_MS)
        scene(extra ? PARTY_MS : MOVE_MS.excited) } // the celebration holds this long
      else if (move === 'wave') { // woken by a movement: excited, and a hand waves beside the head
        setReaction({ mood: 'excited', at: Date.now(), text: '' }); later(() => redraw((n) => n + 1), REACTION_MS)
        root.current?.setAttribute('data-move', 'wave'); later(() => root.current?.removeAttribute('data-move'), MOVE_MS.wave)
        scene(MOVE_MS.wave) }
      else if (move === 'salute') { // he saluted at the camera: proud, a flat hand at the brow and one nod
        setReaction({ mood: 'proud', at: Date.now(), text: '' }); later(() => redraw((n) => n + 1), REACTION_MS)
        root.current?.setAttribute('data-move', 'salute'); later(() => root.current?.removeAttribute('data-move'), MOVE_MS.salute)
        scene(MOVE_MS.salute) }
      else if (MOOD_MOVES[move]) { // a mood all by itself: its look and particles for 3 s
        setReaction({ mood: MOOD_MOVES[move]!, at: Date.now(), text: '' }); later(() => redraw((n) => n + 1), REACTION_MS)
        scene(MOVE_MS[move]) }
      else if (move === 'centre') gaze(0, 0)
      else if (move === 'doze') { // close + hold, then the snap awake; the slow close is a declared scene for the motion check
        root.current?.setAttribute('data-motion', 'scene'); pulse('doze', 2560)
        later(() => { pulse('doze-snap', 240); later(() => root.current?.removeAttribute('data-motion'), 240) }, 2560) }
      else if (MOVE_MS[move] > 400) { // a long move (hum notes, daydream puff, sigh) is a declared scene for the motion check too
        root.current?.setAttribute('data-motion', 'scene'); pulse(move, MOVE_MS[move])
        later(() => root.current?.removeAttribute('data-motion'), MOVE_MS[move]) }
      else pulse(move, MOVE_MS[move])
      return MOVE_MS[move]
    }
    // The emotion director (emotion.ts) draws the idle and listening faces: one loop writes the face's vars every frame.
    // Anything else on the face stops it: its vars come off, and next time it starts again from rest.
    const query = new URLSearchParams(search)
    const emo = hasApp ? null : query.get('emo'), forcedAway = !hasApp && query.get('away') === '1' // ?emo=<id> and ?away=1: recording aids
    let queued: EmoId | null = emo !== null && Object.hasOwn(EMOTIONS, emo) ? (emo as EmoId) : null
    let director = new Director()
    let afterReply: { id: EmoId; until: number } | null = null
    let driving = false, listens = false, wasHere = true, awayAt = 0, idleAt: number | null = null, lastPick: EmoId | undefined
    const drawing = () => {
      const r = root.current, L = live.current
      return !!r && (L.face === 'idle' || L.face === 'listening') && !L.cardOpen && !L.chatOpen && !L.timer && !L.game && !L.cook && !L.mooded && !r.hasAttribute('data-move') && !r.hasAttribute('data-motion')
    }
    // a toVars key: where it goes
    const spot = (key: string): [HTMLElement | null | undefined, string] => {
      const eye = () => root.current?.querySelector<HTMLElement>('.desk-eye.r')
      return key.startsWith('r:') ? [eye(), key.slice(2)] : key.startsWith('rbrow:') ? [eye()?.querySelector<HTMLElement>('.desk-brow'), key.slice(6)] : [root.current, key]
    }
    let written: string[] = []
    const marks = new Set<string>() // the symbol-eye and glitch classes the director put on
    const mark = (cls: string, on: boolean) => {
      if (on === marks.has(cls)) return
      marks[on ? 'add' : 'delete'](cls)
      root.current?.classList[on ? 'add' : 'remove'](cls)
      if (cls === 'glitch') root.current?.[on ? 'setAttribute' : 'removeAttribute']('data-glitch', '')
    }
    const paint = (f: Frame) => {
      const vars = toVars(f)
      written = Object.keys(vars)
      for (const key of written) { const [el, name] = spot(key); el?.style.setProperty(name, vars[key]) }
      mark('glitch', f.glitch > .5); mark('chev', f.alt === 'chev'); mark('joy', f.alt === 'caret')
    }
    // data-emo is on the root exactly while the director writes the face: desk.css turns its own easing off under it
    const drive = (on: boolean) => { if (on !== driving) root.current?.[on ? 'setAttribute' : 'removeAttribute']('data-emo', ''); driving = on }
    const clearVars = () => {
      for (const key of written) { const [el, name] = spot(key); el?.style.removeProperty(name) }
      written = []
      for (const cls of [...marks]) mark(cls, false)
    }
    const step = () => {
      const at = Date.now(), L = live.current
      // here: the camera saw him within SEEN_MS. A camera that has never reported leaves him here.
      const here = !forcedAway && (lastSeen === -Infinity || at - lastSeen <= SEEN_MS)
      if (!here && wasHere) awayAt = at
      wasHere = here
      const draws = drawing()
      // her reply's mood, once the talking face has gone: under a cover it waits up to 10 s for the face
      if (spoke && L.face !== 'talking') {
        spoke = false
        const id = L.mood && AFTER_REPLY[L.mood]
        afterReply = id ? { id, until: at + AFTER_REPLY_MS } : null
      }
      if (afterReply && L.face === 'listening') afterReply.until = at + AFTER_REPLY_MS // the follow-up listen is a cover: the 10 s start when it ends
      if (afterReply && (at > afterReply.until || L.face === 'talking' || L.face === 'thinking')) afterReply = null // too late, or a new turn
      if (afterReply && draws && L.face === 'idle') { queued = afterReply.id; afterReply = null }
      if (!draws) {
        if (driving) { clearVars(); director = new Director(); drive(false); listens = false; idleAt = null }
        return false
      }
      drive(true)
      const listening = L.face === 'listening'
      if (listening && !listens) director.play('listening', at, true) // held for as long as the face listens
      else if (!listening && listens) director.release()
      listens = listening
      if (queued) { director.play(queued, at); queued = null }
      if (!here || listening || director.current().id) idleAt = null
      else if (idleAt === null) idleAt = at + idleGapMs(Math.random)
      else if (at >= idleAt) { lastPick = idlePick(Math.random, londonMinutes(new Date(at).toISOString()), lastPick); director.play(lastPick, at); idleAt = null }
      paint(director.frame(at, { here, awayMs: here ? 0 : at - awayAt, rand: Math.random }))
      return true
    }
    const stopLoop = emotionLoop(step)
    // ?move=<name>: a recording aid. The random clock is off and that one move plays every 4 s. The emotions have ?emo= (above).
    // ?move=sip is the thirst nudge (with its caption). ?move=timer is a 12 s timer, started again every 16 s. ?move=dead is the dead mood for 2 s.
    const only = new URLSearchParams(search).get('move')
    let sipCheck: ReturnType<typeof setInterval> | undefined
    if (only === 'talk') { // she says the demo sentence with the real mouth shapes; the whole reply is a declared scene for the motion check
      demo = setInterval(() => {
        root.current?.setAttribute('data-motion', 'scene'); later(() => root.current?.removeAttribute('data-motion'), VISEMES_MS)
        runTalk(later)
      }, 4000)
    } else if (only === 'timer') {
      const run = () => { root.current?.setAttribute('data-motion', 'scene'); window.dispatchEvent(new CustomEvent('desk', { detail: { app: 'waiting', muted: false, timerEndsAt: Date.now() + 12_000 } satisfies DeskState })) }
      later(run, 0); demo = setInterval(run, 16_000)
    } else if (only === 'dead') {
      demo = setInterval(() => {
        root.current?.setAttribute('data-motion', 'scene'); setReaction({ mood: 'dead', at: Date.now(), text: '' })
        later(() => { root.current?.removeAttribute('data-motion'); setReaction(null) }, 2000)
      }, 4000)
    } else if (only !== null && Object.hasOwn(MOVE_MS, only)) {
      demo = setInterval(() => void doMove(only as IdleMove), MOVE_MS[only as IdleMove] > 4000 ? MOVE_MS[only as IdleMove] + 1500 : 4000) // a move longer than the beat ends before it starts again
    } else if (!reduced) {
      const tick = () => {
        const L = live.current
        const next = nextIdle(Math.random)
        let took = 0
        if (inGame() && isDots(gameNow)) took = 0 // Join the Dots: no blink under the board
        else if (inGame() && isCountdown(gameNow)) took = 0 // Countdown: no blink under the board
        else if (inGame()) took = isEdge(gameNow) ? 0 : doMove('blink') // a game: he only blinks (Edge Spot: not even that, nothing may cost a frame during the flash); the game's own looks have the face
        else if (L.dim || busy()) took = 0 // the dimmed face sleeps; a wave or salute is on the face
        else if (L.face === 'idle' && calmIdle() && sipNow()) took = doMove('sip')
        else if (L.face === 'idle') { if (!drawing()) took = doMove(next.move === 'blink2' ? 'blink2' : 'blink') } // the director blinks while it drives; off (a timer, a card, cooking), the clock does
        else if (L.face === 'talking' || (L.face === 'listening' && !drawing())) took = doMove(next.move === 'blink2' ? 'blink2' : 'blink') // her eyes stay on him
        idle = setTimeout(tick, next.inMs + took)
      }
      idle = setTimeout(tick, 1500)
    } else {
      // Reduced motion: the idle clock is off, so the logged-drink sip (a held pose there) has its own check once a minute.
      sipCheck = setInterval(() => {
        if (inGame() || busy()) return
        if (sipNow()) doMove('sip')
      }, 60_000)
    }
    // Day reactions: only in the app (a plain browser is refused by Hub). The first poll takes a cursor only, so old events never replay.
    let poll: ReturnType<typeof setInterval> | undefined, callPoll: ReturnType<typeof setInterval> | undefined, playing = false
    const queue: Reaction[] = []
    const play = () => {
      if (playing) return
      if (live.current.chatOpen) return // the chat is open: the reaction stays queued until it closes (onChatClosed)
      const next = queue.shift()
      if (!next) return
      // Only on the plain waiting face. In a turn, muted, offline or at night the event is dropped: a late cheer would make no sense.
      if (inGame() || faceFor({ app, muted }, londonMinutes(new Date().toISOString())) !== 'idle') return play()
      playing = true
      setReaction({ ...next, at: Date.now() })
      later(() => { playing = false; setReaction(null); play() }, REACTION_MS) // one at a time
    }
    const onReact = (e: Event) => { const d = (e as CustomEvent<{ mood?: unknown; text?: unknown }>).detail; if (isMood(d?.mood)) { queue.push({ mood: d.mood, at: 0, text: typeof d.text === 'string' ? d.text : '' }); play() } } // the demo's stand-in for a poll
    window.addEventListener('desk-react', onReact)
    const badge = (mem: number) => { if (memoryNew(mem, localStorage)) { memoryUntil.current = Date.now() + MEMORY_BADGE_MS; setTimeout(() => redraw((n) => n + 1), MEMORY_BADGE_MS + 1) } }
    const onChatClosed = () => { // replay what waited: the card first, then the reaction, then the memory badge check (once)
      if (heldCard) { const c = heldCard; heldCard = null; onCard(new CustomEvent('desk-card', { detail: c })) }
      play()
      if (heldMem !== null) { const m = heldMem; heldMem = null; badge(m) }
    }
    window.addEventListener('desk-chat-closed', onChatClosed)
    if (window.HubDesk) {
      let cursor: number | null = null
      const done = new Set<string>()
      // Engineer's call back: Hub says when one is due; the app opens the talk when the face is free.
      let making = false, asking = false, noCalls = false, notBefore = 0
      let last: { busy?: boolean; call?: { id: number; at: string } | null } = {}
      const used = new Set<string>()
      const ring = (c: { id: number; at: string }) => {
        const L = live.current, key = `${c.id}:${c.at}`, doneCard = L.eng && engStatus.current === 'done'
        if (used.has(key) || app !== 'waiting' || muted || checking || Date.now() < notHimUntil || (L.cardOpen && !doneCard) || L.chatOpen || L.game || L.cook || L.timer) return
        if (doneCard) setShownCard((s) => (s ? { ...s, dismissed: true } : s))
        if (window.HubDesk?.engineerCall?.()) used.add(key) // false: the app is not ready, so the next ask tries again
      }
      const askCall = async () => {
        if (!window.HubDesk?.engineerCall || noCalls || asking) return
        asking = true
        try {
          const r = await fetch('/api/part-jobs/call?desk=1')
          if (r.status === 403 || r.status === 404) noCalls = true // until the page loads again
          else if (!r.ok) notBefore = Date.now() + 30_000
          else { last = (await r.json()) as typeof last; if (last.call) ring(last.call) }
        } catch { notBefore = Date.now() + 30_000 }
        asking = false
      }
      talkEnded = () => void askCall()
      callPoll = setInterval(() => { if ((making || last.busy || last.call) && Date.now() >= notBefore) void askCall() }, CALL_MS)
      let lookAt = Date.now() // main.tsx synced the look at start; the poll re-reads it at most once a minute
      const ask = async () => {
        const gen = strangerGen.current
        try {
          const r = await fetch(cursor === null ? '/api/desk/status' : `/api/desk/status?since=${cursor}`)
          if (Date.now() - lookAt >= 60_000) { lookAt = Date.now(); void syncDeskLook() }
          if (!r.ok) return
          const j = (await r.json()) as { owner?: unknown; cursor?: unknown; events?: { key?: unknown; mood?: unknown; text?: unknown }[]; water?: { ml?: unknown; goal?: unknown } | null; cook?: unknown; bubble?: unknown; memory?: { id?: unknown } | null; design?: unknown; card?: unknown }
          if (typeof j.cursor === 'number') cursor = j.cursor
          if (typeof j.owner === 'string') ownerRef.current = j.owner
          if ('design' in j) { making = j.design === 'making'; setDesign(j.design === 'making' || j.design === 'waiting' ? j.design : null) }
          if ('cook' in j) setCook(toLocal(j.cook)) // cooking mode: the saved recipe, so a reload (or a missed card) still shows it
          const mem = j.memory?.id // a fact Hub just saved: a small badge for 8 s the first time this id is seen (kept in storage, like the beep), no beep
          if (typeof mem === 'number') { if (live.current.chatOpen) heldMem = mem; else badge(mem) }
          if (j.card) window.dispatchEvent(new CustomEvent('desk-card', { detail: j.card })) // a card an app tap queued (Hub sends it once); onCard checks it
          if ('bubble' in j) { const b = asBubble(j.bubble); setBubble(b && b.id !== bubbleDone.current && gen === strangerGen.current && Date.now() >= strangerUntil.current ? b : null) } // Hub's speech bubble, or none; one he just answered stays gone
          // Water: the first poll only stores the value. More ml on the same London day is a drink he logged: a sip is queued,
          // unless this poll also brings "Water goal hit" (the proud reaction has that moment). A drop or a new day only stores.
          if (j.water && typeof j.water.ml === 'number' && typeof j.water.goal === 'number') {
            const day = isoDay(new Date().toISOString())
            const goalHit = Array.isArray(j.events) && j.events.some((e) => typeof e.key === 'string' && e.key.startsWith('water:'))
            if (water && water.day === day && j.water.ml > water.ml && !goalHit) sipQueuedAt = Date.now()
            water = { ml: j.water.ml, goal: j.water.goal, day }
          }
          for (const e of Array.isArray(j.events) ? j.events : []) {
            if (typeof e.key !== 'string' || !isMood(e.mood) || done.has(e.key)) continue
            done.add(e.key)
            queue.push({ mood: e.mood, at: 0, text: typeof e.text === 'string' ? e.text : '' })
          }
          play()
        } catch { /* Hub is away or refused: no reaction, no error face */ }
      }
      void ask()
      poll = setInterval(() => void ask(), POLL_MS)
    }
    window.HubDesk?.ready() // the app sends the current state again
    const q = new URLSearchParams(search)
    if (!window.HubDesk && q.get('demo') === '1') (q.get('game') === 'countdown' ? runCdDemo : q.get('game') === 'dots' ? runDotsDemo : q.get('game') === 'edge' ? runEdgeDemo : q.get('game') === 'menu' ? runMenuDemo : q.get('game') === 'rps' ? runGameDemo : q.get('game') === 'ttt' ? runTttDemo : q.get('game') === 'c4' ? runC4Demo : runDemo)(later) // ?game=menu&demo=1 / ?game=rps&demo=1 / ?game=ttt&demo=1 / ?game=c4&demo=1: one scripted game
    return () => {
      voice.stop();
      window.removeEventListener('desk', onDesk); window.removeEventListener('desk-level', onLevel)
      window.removeEventListener('desk-mood', onMood); window.removeEventListener('desk-mouth', onMouth); window.removeEventListener('desk-viseme', onViseme)
      window.removeEventListener('desk-seen', onSeen); window.removeEventListener('desk-away', onAway); window.removeEventListener('desk-flash', onFlash); window.removeEventListener('desk-camera', onCamera); window.removeEventListener('desk-wakenear', onWakeNear); window.removeEventListener('desk-dim', onDim); window.removeEventListener('desk-wake', onWake); window.removeEventListener('desk-gesture', onGesture); window.removeEventListener('desk-hands', onHands); window.removeEventListener('desk-who', onWho); window.removeEventListener('desk-game', onGame)
      window.removeEventListener('desk-card', onCard); window.removeEventListener('keydown', onKey); window.removeEventListener('desk-back', onBack); window.removeEventListener('desk-react', onReact); window.removeEventListener('desk-chat-closed', onChatClosed)
      window.removeEventListener('desk-style', onStyle); window.removeEventListener('resize', onResize); clearTimeout(turning)
      stopLoop(); drive(false)
      clearInterval(minute); clearInterval(c4Tick); clearInterval(poll); clearInterval(callPoll); clearTimeout(ticking); clearInterval(demo); clearInterval(sipCheck); clearTimeout(idle); clearTimeout(lookBack); timers.forEach(clearTimeout); Object.values(bursts.current).forEach(clearTimeout)
    }
  }, [])

  // A tap shows on the face at once (CSS: a 120 ms squint, or an opacity dip under reduced motion), before the app answers.
  // Taps are counted in groups (TAP_GAP_MS apart at most): 1 = he reacts, 2 = sleep (the app's mute: dim screen, camera off), 3 or more = the menu (undock when the phone cannot open it).
  // Asleep (muted), any tap wakes him at once. The keyboard (detail 0) toggles mute at once, as the button's label says.
  const toggleMute = () => {
    if (window.HubDesk) return window.HubDesk.toggleMute() // the app owns mute and sends the new state back
    // A plain browser: show what the app would show.
    if (preview === 'muted') setPreview(null)
    setState((s) => ({ ...s, muted: !s.muted }))
  }
  const tap = (e?: { detail?: number }) => {
    if (swiped.current && e?.detail !== 0) { swiped.current = false; return } // swipe-click-suppress: a swipe is not a tap (detail 0: the keyboard)
    root.current?.classList.add('tap')
    clearTimeout(tapTimer.current) // a second tap gets its own full squint
    tapTimer.current = setTimeout(() => root.current?.classList.remove('tap'), 120)
    const g = taps.current
    clearTimeout(g.t)
    if (e?.detail === 0 || state.muted) { g.n = 0; return toggleMute() }
    g.n++
    g.t = setTimeout(() => {
      const n = g.n; g.n = 0
      if (n === 1) poke.current()
      else if (n === 2) toggleMute()
      else if (window.HubDesk?.toMenu && canOpenMenu()) window.HubDesk.toMenu()
      else window.HubDesk?.dock?.(false) // no menu (the app without camera models, or the camera is off): undock, which asks for the phone's PIN
    }, TAP_GAP_MS)
  }

  const stopTalk = () => {
    window.HubDesk?.stopTalk?.()
    stopTapped.current = setTimeout(() => { stopTapped.current = undefined; redraw((n) => n + 1) }, STOP_BACK_MS)
    redraw((n) => n + 1)
  }

  // The one talk start, for the hold and the unseen button. The first one retires the hint.
  const talk = () => {
    try { localStorage.setItem(HOLD_USED, '1') } catch { /* no storage: the hint stays */ }
    window.HubDesk?.talk?.()
    redraw((n) => n + 1)
  }

  // A swipe is read from the pointer: down, then up far enough away soon enough, any direction.
  // Press and hold starts a talk (HubDesk.talk): held for the long-press time without moving past the slop.
  const down = (e: PointerEvent) => {
    if (e.isPrimary === false) return
    swiped.current = false; held.current = false; press.current = { x: e.clientX, y: e.clientY, at: Date.now() }
    clearTimeout(hold.current)
    if (!canTalk.current) return
    hold.current = setTimeout(() => {
      if (!canTalk.current) return // the face changed under the finger (the wake word was heard)
      swiped.current = true; held.current = true; clearTimeout(taps.current.t); taps.current.n = 0 // the release is not a tap
      talk()
    }, window.HubDesk?.holdMs?.() ?? HOLD_MS)
  }
  const move = (e: PointerEvent) => {
    const p = press.current
    if (p && e.isPrimary !== false && Math.hypot(e.clientX - p.x, e.clientY - p.y) > (window.HubDesk?.holdSlop?.() ?? HOLD_SLOP_PX)) clearTimeout(hold.current)
  }
  const cancel = () => { clearTimeout(hold.current); press.current = null }
  const up = (e: PointerEvent) => {
    const p = press.current
    if (!p || e.isPrimary === false) return
    press.current = null; clearTimeout(hold.current)
    if (held.current) return // the hold already started a talk: the release is no swipe, no chat, no tickle
    if (typingSwipe({ x0: p.x, y0: p.y, x1: e.clientX, y1: e.clientY, ms: Date.now() - p.at, w: window.innerWidth, h: window.innerHeight }, 'quarter')) {
      swiped.current = true; clearTimeout(taps.current.t); taps.current.n = 0 // as a swipe: no tap, no tickle, no angry count
      live.current.chatOpen = true; setChatOpen(true)
      return
    }
    if (Date.now() - p.at > SWIPE_MS || Math.hypot(e.clientX - p.x, e.clientY - p.y) < (SWIPE_VMIN / 100) * Math.min(window.innerWidth, window.innerHeight)) return
    swiped.current = true
    clearTimeout(taps.current.t); taps.current.n = 0 // a swipe ends a tap group still being counted (review P2)
    swipe.current()
  }

  const iso = new Date(now).toISOString()
  const nowMs = Date.now()
  const seen = seenAt !== null && nowMs - seenAt <= SEEN_MS
  const byState = faceFor(state, londonMinutes(iso))
  const demo = new URLSearchParams(search).has('move') // a ?move= recording shows the move on the awake face, even at night
  const dots = sceneAlive(game, nowMs) ? sceneDots(game) : 0 // start pumps 1 and 2: a dot row, not a game picture
  const fistsHint = sceneAlive(game, nowMs) && isMenu(game) && menuHint(game) ? menuText(game).lines[0] : null // his fists are too high: one line where the dots go, not a game picture
  const playingNow = sceneAlive(game, nowMs) && !dots && !fistsHint
  const face = preview && !state.muted ? preview : byState === 'sleepy' && (seen || demo || playingNow) ? 'idle' : byState // he is there, or a game is on: the night face wakes
  // What the eyes, brows and mouth draw. Moods show on the idle and talking faces, and on the thinking face once one arrives during it; "heard nothing" and the night face have a look of their own.
  const replyMood = moodNow({ mood, app: state.app, speakingEndedAt: endedAt, reaction, now: Date.now() })
  // loading dots skip the 8 s hold: the answer or "Took too long" (CARD_LOAD_MS) always replaces them
  const cardOpen = !!shownCard && (shownCard.sticky || shownCard.card.state === 'loading' ?!shownCard.dismissed : cardVisible(isMenuCard(shownCard.card) && shownCard.card.holdMs ? { shownAt: TOUCH_HOLD.includes(shownCard.card.app!) ? Math.max(shownCard.at, shownCard.touchedAt ?? 0) : shownCard.at, speakingEndedAt: null, dismissed: shownCard.dismissed, now: nowMs, holdMs: MENU_CARD_MS } // a menu card: 5 minutes from when it came up, the same window Jarvis knows it is there
    : { shownAt: Math.max(shownCard.at, shownCard.touchedAt ?? 0), speakingEndedAt: state.app === 'speaking' ? nowMs : endedAt, dismissed: shownCard.dismissed, now: nowMs, holdMs: cardHold(shownCard.card) }))
  // A card that just closed is drawn for its fade, then dropped. The timer is set here, not in an effect: closing is worked out while drawing.
  if (cardOpen) exit.current = { shown: shownCard!, until: 0 }
  else if (exit.current && !exit.current.until) { exit.current.until = nowMs + CARD_FADE_MS; setTimeout(() => redraw((n) => n + 1), CARD_FADE_MS) }
  const drawnCard = cardOpen ? shownCard : exit.current && nowMs < exit.current.until ? exit.current.shown : null
  // The game shows on the plain awake face with no card: every game picture is the panel (the match result too).
  const gamePanel = playingNow && face === 'idle' && !cardOpen ? game : null
  const timerLeft = state.timerEndsAt && state.timerEndsAt > nowMs ? state.timerEndsAt - nowMs : 0
  // The one way back, for every Menu button and the phone's back gesture ('desk-back'). Menu open: it closes. A card, a game or the recipe: on to the menu. The bare face: nothing.
  // When the phone cannot open the menu: a card that is up closes; else the recipe is hidden, to the face and its mute button; else nothing.
  const closeShown = () => { cardClosed.current(); setShownCard((c) => (c ? { ...c, dismissed: true } : c)) }
  // Hidden on this page only: Hub's cook and the phone's timers run on. The next change to the recipe (cookSig) or a recipe card brings it back.
  if (cookHidden.current !== null && (!cook || cookSig(cook, nowMs) !== cookHidden.current)) cookHidden.current = null
  const cookShown = !!cook && cookHidden.current === null
  const hideCook = () => { if (cook) { cookHidden.current = cookSig(cook, Date.now()); redraw((n) => n + 1) } }
  goBack.current = () => {
    if (!canOpenMenu()) { if (cardOpen) closeShown(); else if (cookShown && !gamePanel) hideCook(); return }
    if (gamePanel && isMenu(gamePanel)) return gameStop.current()
    if (!cardOpen && !gamePanel && !cook) return
    if (cardOpen) closeShown()
    gameMenu.current()
  }
  closeChat.current = () => { live.current.chatOpen = false; setChatOpen(false); window.dispatchEvent(new Event('desk-chat-closed')) }
  const canMenu = canOpenMenu() // asked on every draw: the phone's camera goes off with mute
  const menuAnswered = shownCard?.card.holdMs === MENU_CARD_MS // Hub's card is up: he can ask about it
  const menuBar = cardOpen && isMenuCard(shownCard!.card) // every card from a menu tile, "Opening…", "Couldn't open" and "muted" too
  // The timer show: only on the plain awake face. With a card open, a turn running, muted or at night the small corner timer stays.
  const timerShow = timerLeft > 0 && !cardOpen && face === 'idle' && !gamePanel
  const countdown = timerShow && timerLeft <= COUNTDOWN_MS
  const secsLeft = Math.ceil(timerLeft / 1000)
  // The idle face holds no CSS mood after her reply: the director plays it. Only a day reaction has one here.
  const idleMood = moodNow({ mood: null, app: state.app, speakingEndedAt: null, reaction, now: Date.now() })
  const shown: Mood | Look | undefined = face === 'nothing' ? 'really' : face === 'sleepy' ? 'sleepy'
    : face === 'talking' ? (previewed ?? replyMood ?? undefined)
    : face === 'thinking' ? (thinkMood ?? undefined) // never a mood held over from before
    : face === 'idle' ? (playingNow ? sceneMood(game!) : (previewed ?? idleMood ?? (away || dim ? 'sleepy' : undefined))) : undefined // away or dimmed: the face rests
  // a caption under the idle face: a day reaction's words for its 3 s
  const said = face !== 'idle' || playingNow ? null : greeting ? greeting : reaction && idleMood === reaction.mood && reaction.text ? reaction.text : null
  // a day reaction or a preview has the idle face: the director stops for it (not for the away or dimmed 'sleepy', which is its own to play)
  const mooded = face === 'idle' && (previewed ?? idleMood) !== null
  live.current = { face, calm: shown === undefined, cardOpen, chatOpen, seen, away, dim, timer: timerShow, game: !!gamePanel, cook: cookShown, eng: cardOpen && shownCard?.card.app === 'engineer', mooded, mood }
  // By classList, not the class prop: a changed prop rewrites className and would wipe a move's class (a blink, a sip) mid-play.
  const drawn = timerDrawn.current
  if (root.current && (drawn.timer !== timerShow || drawn.countdown !== countdown)) {
    root.current.classList[timerShow ? 'add' : 'remove']('desk--timer')
    root.current.classList[countdown ? 'add' : 'remove']('desk--countdown')
    if (drawn.timer !== timerShow) timerGaze.current(timerShow)
    timerDrawn.current = { timer: timerShow, countdown }
  }
  if (flip.current.shown !== shown) {
    const was = flip.current.shown, el = root.current
    flip.current = { shown, n: flip.current.n ^ 1 } // restarts the reduced-motion fade
    // In the render body, not an effect: the class must be on before the new look paints, or the 220 ms morph has already started.
    if (el) { // no root on the first render: the face opens without a snap
      const burst = (cls: string, ms: number) => { if (bursts.current[cls]) { el.classList.remove(cls); void el.offsetWidth } /* still running: off and a reflow, or the browser does not restart it */ el.classList.add(cls); clearTimeout(bursts.current[cls]); bursts.current[cls] = setTimeout(() => { bursts.current[cls] = undefined; root.current?.classList.remove(cls) }, ms) }
      for (const cls of ['joy', 'ko']) if (bursts.current[cls]) { clearTimeout(bursts.current[cls]); bursts.current[cls] = undefined; el.classList.remove(cls) } // the look changed again: the symbol eyes go
      // snap: only into a look. Back to calm keeps the 300 ms calm morph and falling asleep stays slow.
      // angry arrives in 0 ms (CSS) and leaves with the normal morph: no snap either way
      if (shown && shown !== 'sleepy' && shown !== 'calm') burst('snap', SNAP_MS)
      if (shown === 'excited') burst('joy', JOY_MS)
      if (shown === 'dead') burst('ko', KO_MS)
    }
  }
  if (wake.current.face === 'sleepy' && face !== 'sleepy' && face !== 'muted') { wake.current.until = nowMs + WAKE_MS; setTimeout(() => redraw((n) => n + 1), WAKE_MS); if (face === 'idle' && !cardOpen && !gamePanel) wakeStory.current() } // mute is not a wake: the eyes fade straight to the muted level
  wake.current.face = face
  const waking = nowMs < wake.current.until
  const [sx, sy] = SHIFT[Math.floor(now / 60_000) % SHIFT.length]
  const words = state.ask ?? (state.app === 'thinking' ? state.heard : undefined)
  // The speech bubble: hidden under a card, a game or the recipe (and then not "shown"). Its first draw posts shown, beeps once and opens with the sip.
  const bubbleBlocked = cardOpen || !!gamePanel || cookShown || chatOpen
  const bubbleLive = bubble && !(bubble.expiresAt !== undefined && nowMs >= bubble.expiresAt) ? bubble : null // gone at its expiry, without waiting for a poll
  useEffect(() => { if (bubble?.expiresAt === undefined) return; const t = setTimeout(() => redraw((n) => n + 1), Math.max(0, bubble.expiresAt - Date.now()) + 50); return () => clearTimeout(t) }, [bubble?.id, bubble?.expiresAt])
  const lineNow = bubbleLine && nowMs < bubbleLine.until ? bubbleLine : null
  const bubbleNow: Pick<BubbleView, 'id' | 'text' | 'action'> | null = bubbleBlocked ? null : lineNow ? { id: lineNow.id, text: lineNow.text, action: false } : bubbleLive
  if (bubbleNow && !lineNow && bubbleDrawn.current !== bubbleNow.id) {
    bubbleDrawn.current = bubbleNow.id
    if (hasApp) {
      const shownId = bubbleNow.id
      void postShown(shownId, () => bubbleExit.current?.b.id === shownId && !bubbleExit.current.until)
      // A note is silent, and leaves the storage alone so the question it covered does not beep again when it returns.
      try { if (bubble?.kind !== 'note' && beepDue(bubbleNow.id, localStorage, bubble?.beep !== false)) playBeep((window as unknown as { AudioContext?: never }).AudioContext) } catch { /* no storage or audio */ }
    }
    if (bubble?.kind === 'water') setTimeout(() => sipIn.current(), 0)
  }
  // A bubble that just went is drawn for its 300 ms fade, then dropped (the same way a card leaves).
  if (bubbleNow) bubbleExit.current = { b: bubbleNow, until: 0 }
  else if (bubbleExit.current && !bubbleExit.current.until) { bubbleExit.current.until = nowMs + BUBBLE_FADE_MS; setTimeout(() => redraw((n) => n + 1), BUBBLE_FADE_MS) }
  const bubbleDraw = bubbleNow ?? (bubbleExit.current && nowMs < bubbleExit.current.until ? bubbleExit.current.b : null)
  const answerBubble = (id: number, answer: 'yes' | 'no') => (e: Event) => {
    e.stopPropagation() // the face under it is a mute tap
    const gone = (text?: string, card?: unknown) => { bubbleDone.current = id; setBubble(null); if (text) { const until = Date.now() + BUBBLE_RESULT_MS; setBubbleLine({ id, text, until }); setTimeout(() => { redraw((n) => n + 1); if (card) window.dispatchEvent(new CustomEvent('desk-card', { detail: card })) }, BUBBLE_RESULT_MS) } }
    if (!hasApp) return gone()
    fetch(`/api/desk/bubble/${id}/answer`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ answer }) })
      .then(async (r) => { if (!r.ok) return gone(); const j = (await r.json()) as { line?: unknown; card?: unknown }; gone(j.line as string | undefined, j.card) }) // the card of its kind opens after the line // 409 / 410: it was answered or expired already
      .catch(() => {}) // Hub away: the buttons stay
  }
  if (!cookShown || cardOpen || gamePanel) bootCook.current = false // once off screen, its return is a live switch and fades
  // the small face in the corner of the recipe; the ringing screen stays without it
  const cookFace = !!cook && cookShown && !(cook.stage !== 'waiting' && ringing(cook, nowMs).length)
  const bare = !!window.HubDesk?.talk && state.app === 'waiting' && !state.muted && face !== 'sleepy' && !cardOpen && !gamePanel && !cookShown // cookShown: the recipe, its ringing screen too
  canTalk.current = bare
  const cookRings = !!cook && cookShown && !cardOpen && cook.stage !== 'waiting' && ringing(cook, nowMs).length > 0 // its screen has its own Stop, which silences the ring
  const stopOn = STOPPABLE.includes(state.app) && !gamePanel && !cookRings && !stopTapped.current // gamePanel: the games and the game menu
  let holdHint = bare && !state.hint // any other caption wins too (below)
  try { holdHint = holdHint && !localStorage.getItem(HOLD_USED) } catch { /* no storage: shown */ }

  return (
    <>
    <button ref={root} type="button" class="desk breathing plate" data-body="black" data-build={__BUILD__} data-face={face} data-mood={shown} data-style={faceStyle} data-flip={flip.current.n} data-wake={waking ? '' : undefined} data-says={said ? '' : undefined} data-card={cardOpen ? (shownCard!.card.kind === 'app' ? 'app' : '') : gamePanel ? '' : cookFace ? 'cook' : undefined} data-game={gamePanel ? gamePanel.state : undefined} data-tick={countdown ? secsLeft % 2 : undefined} aria-label="Mute the microphone" aria-pressed={state.muted} onClick={tap} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}>
      <span class="sr" aria-live="polite">{NAME[face]}</span>
      <Symbols />
      <span class="desk-stage" style={{ transform: `translate(${sx}vmin, ${sy}vmin)` }}>
        <span class="desk-breath"><span class="desk-head">
          <span class="desk-eyes"><Eye side="l" /><Eye side="r" /></span>
          <span class="desk-blush l" /><span class="desk-blush r" />
          <span class="desk-mouth">
            <span class="desk-mglow" />
            {/* quiet: one curve that morphs between looks. talking: one rect that takes the mouth shapes */}
            <svg class="desk-smile" viewBox="0 0 32 12" aria-hidden="true"><path /><path class="desk-sgloss" pathLength={100} /></svg>
            <svg class="desk-talk" viewBox="-16 -7 32 14" aria-hidden="true"><rect /><circle class="desk-tspec" /></svg>
          </span>
        </span></span>
        <span class="desk-fx" aria-hidden="true">
          {PARTICLES.map(([cls, sym, x, y, w, extra]) => <svg class={`desk-p ${cls}`} style={`--x:${x};--y:${y};--w:${w};${extra ?? ''}`}><use href={`#desk-s-${sym}`} /></svg>)}
        </span>
        <span class="desk-cup" aria-hidden="true" />
        <span class="desk-glass" />
        <span class="desk-caption">
          {/* muted and night are idle: the face only, no clock or note (the flat eyes are the mute mark) */}
          {face === 'muted' || face === 'sleepy' ? null
            : face === 'offline' ? <span class="desk-words">Hub offline</span>
            : words ?? said ? <span class="desk-words">{words ?? said}</span>
            : holdHint ? <span class="desk-words">{HOLD_HINT}</span> : null}
        </span>
      </span>
      {/* a running timer, while no card is open (the timer card shows it big). In the timer show it is big at the top, with the burn-in shift;
          in the last 10 s the digits are keyed on the second, so their tick restarts with each one */}
      {timerLeft && !cardOpen ? <span class="desk-timer" style={timerShow ? { transform: `translate(calc(-50% + ${sx}vmin), ${sy}vmin)` } : undefined}><span class="desk-digits" key={countdown ? secsLeft : undefined}>{clock(timerLeft)}</span></span> : null}
      {/* a clap that was not loud enough to stop him: the app sends one short line for 3 s; it takes the quiet badge's place */}
      {state.hint ? <span class="desk-hint" style={{ transform: `translate(${sx}vmin, ${sy}vmin)` }}>{state.hint}</span> : null}
      {/* quiet mode is on: the mode and the way out, small in the corner, moved with the burn-in shift. Not on the muted, night or offline face (those stay bare) */}
      {state.quiet && !state.hint && face !== 'muted' && face !== 'sleepy' && face !== 'offline' ? <span class="desk-quiet" style={{ transform: `translate(${sx}vmin, ${sy}vmin)` }}>quiet · say "talk mode"</span> : null}
      {/* Engineer's work, in the quiet badge's place and style, on the normal waiting face only */}
      {design && face === 'idle' && !state.quiet && !state.hint && !cardOpen && !gamePanel ? <span class="desk-quiet desk-eng-line" style={{ transform: `translate(${sx}vmin, ${sy}vmin)` }}>{design === 'making' ? 'making your design' : 'design waiting · Engineer'}</span> : null}
      {/* a yes/no question stays readable above a card; the face and its other captions are small then */}
      {cardOpen && state.ask ? <span class="desk-askline">{state.ask}</span> : null}
      <span class="desk-flashlayer" aria-hidden="true" />
    </button>
    {/* a screen reader or a keyboard cannot press and hold: the same talk start, unseen */}
    {bare ? <button type="button" class="sr" onClick={talk}>Talk to Brixo</button> : null}
    {nowMs < memoryUntil.current ? <span class="desk-memory" role="status">{MEMORY_BADGE}</span> : null}
    {bubbleDraw ? (
      <div class="desk-bubble" data-leaving={bubbleNow ? undefined : ''} role="status">
        <span class="desk-bubble-text">{bubbleDraw.text}</span>
        {bubbleDraw.action ? <>
          <span class="desk-bubble-btns">
            <button type="button" class="desk-bubble-yes" onClick={answerBubble(bubbleDraw.id, 'yes')}>{BUBBLE_YES}</button>
            <button type="button" class="desk-bubble-no" onClick={answerBubble(bubbleDraw.id, 'no')}>{BUBBLE_NO_LABEL}</button>
          </span>
          <span class="desk-bubble-hint">{BUBBLE_HINT}</span>
        </> : null}
      </div>
    ) : null}
    {drawnCard?.card.kind === 'app' ? (
      <AppCard key={drawnCard.card.app === 'engineer' ? `engineer ${drawnCard.card.data?.job}` : drawnCard.at} at={drawnCard.at} card={drawnCard.card} leaving={!cardOpen}
        talking={state.app !== 'waiting' && state.app !== 'offline' && state.app !== 'error'} onStatus={(s) => { engStatus.current = s }}
        onClose={closeShown}
        onTouch={() => { setShownCard((c) => (c ? { ...c, touchedAt: Date.now() } : c)); setTimeout(() => redraw((n) => n + 1), cardHold(drawnCard.card)) }} />
    ) : drawnCard ? (
      <CardView card={drawnCard.card} endsAt={state.timerEndsAt} now={nowMs} leaving={!cardOpen} dotsLeaving={!!drawnCard.dotsOut}
        onClose={closeShown}
        onImageError={() => setShownCard((c) => (c ? { ...c, card: { kind: c.card.kind, state: 'error', heading: c.card.heading, lines: ["Picture didn't load"] } } : c))} />
    ) : null}
    {/* a card from a menu tile: how to ask about it (once it is answered) and how to leave, under it */}
    {menuBar ? <span class="desk-menuline"><span>{!menuAnswered ? '' : state.app === 'listening' ? 'Ask me about this.' : 'Say Brixo to ask.'}</span>{canMenu ? menuButton(() => goBack.current()) : closeButton(closeShown)}</span> : null}
    {/* "Camera is off": ask the app to ask Android again (or open its settings page). Beside the card, never inside it. */}
    {cardOpen && shownCard?.card.kind === 'camera' ? (
      <button type="button" class="desk-retry" onClick={() => { window.HubDesk?.retryCamera?.(); setShownCard((c) => (c ? { ...c, dismissed: true } : c)) }}>Retry</button>
    ) : null}
    {gamePanel ? (isCountdown(gamePanel) ? <CountdownPanel key={gamePanel.g} view={gamePanel} onStop={() => gameStop.current()} onMenu={() => gameMenu.current()} onTap={() => cdTouch.current()} onAgain={() => window.HubDesk?.gameTap?.(1)} onRound={(row) => cdRound.current(row)} onOver={(res) => cdDone.current(res)} /> : isDots(gamePanel) ? <DotsPanel key={gamePanel.g} view={gamePanel} seed={hasApp ? 0 : Number(new URLSearchParams(search).get('seed')) || 0} onStop={() => gameStop.current()} onMenu={() => gameMenu.current()} onTap={() => dotsTouch.current()} onAgain={() => window.HubDesk?.gameTap?.(1)} onRound={(row) => dotsRound.current(row)} onOver={(res) => dotsDone.current(res)} /> : isEdge(gamePanel) ? <EdgePanel key={gamePanel.g} view={gamePanel} fixed={hasApp ? 0 : Number(new URLSearchParams(search).get('level')) || 0} onStop={() => gameStop.current()} onMenu={() => gameMenu.current()} onTap={() => edgeTouch.current()} onRound={(row) => edgeRound.current(row)} onOver={(res) => edgeDone.current(res)} /> : isCopy(gamePanel) ? <CopyPanel view={gamePanel} onStop={() => gameStop.current()} onMenu={() => gameMenu.current()} /> : isMenu(gamePanel) ? <MenuPanel view={gamePanel} onPick={(i) => window.HubDesk?.gameTap?.(i)} onStop={() => gameStop.current()} /> : isC4(gamePanel) ? <C4Panel view={gamePanel} now={nowMs} onCol={(i) => window.HubDesk?.gameTap?.(i)} onMenu={() => gameMenu.current()} /> : isTtt(gamePanel) ? <TttPanel view={gamePanel} onCell={(i) => window.HubDesk?.gameTap?.(i)} onMenu={() => gameMenu.current()} /> : <GamePanel view={gamePanel} onStop={() => gameStop.current()} onMenu={() => gameMenu.current()} />) : null}
    {/* cooking: the recipe takes the screen while no card or game is up (a timer card or a reply shows over it, then the recipe is back) */}
    {cook && cookShown && !cardOpen && !gamePanel ? <CookPanel cook={cook} now={nowMs} listening={state.app === 'listening'} busy={cookBusy} error={cookErr} nudge={nudge}
      oldApp={hasApp && !window.HubDesk?.alarms} plainLeft={timerLeft} solid={bootCook.current}
      photoSrc={cook.stage !== 'waiting' && cook.recipe.photo ? `/api/desk/cooking/photo?id=${cook.id}` : undefined} onNudge={(i) => { setNudge(i); setTimeout(() => setNudge(null), 1000) }} onOp={cookOp} picked={picked?.name} onPick={(name) => setPicked({ name })} onMenu={canMenu ? () => goBack.current() : undefined} onHide={canMenu ? undefined : hideCook} /> : null}
    {/* start pumps 1 and 2: on the waiting face, awake or asleep (the night face does not wake for them) */}
    {dots !== 0 && (face === 'idle' || face === 'sleepy') && !cardOpen ? <StartDots n={dots} /> : null}
    {fistsHint && (face === 'idle' || face === 'sleepy') && !cardOpen ? <span class="desk-game-start desk-menu-hint" role="status">{fistsHint}</span> : null}
    {chatOpen ? <ChatScreen onClose={() => closeChat.current()} onUndock={window.HubDesk?.dock ? () => window.HubDesk!.dock!(false) : undefined} onTalk={() => { if (!bare) return; closeChat.current(); window.HubDesk?.talk?.() }} talking={state.app === 'listening' || state.app === 'speaking'} /> : null}
    {/* Always there with an app that can stop, so it fades both ways. After CookPanel: desk.css places it by what comes before it. */}
    {window.HubDesk?.stopTalk ? <button type="button" class="desk-stoplisten" aria-label="Stop talking" data-on={stopOn ? '' : undefined} inert={!stopOn} onClick={stopTalk}>Stop</button> : null}
    </>
  )
}
