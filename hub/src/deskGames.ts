// Desk games started by voice (desk robot, hands-free only). The ask must be the whole utterance, so "who invented rock paper scissors"
// stays a question for the model. The game itself runs on the phone (desk-app RpsGame.kt, FocusGame.kt, EdgeGame.kt, DotsGame.kt, CountdownGame.kt); Hub only names it and ends the talk.
// 'focus' is the 5-minute focus break; the game inside it is connect 4. 'menu' is the game menu (desk-app GameMenu.kt): he picks there.
import { NAME } from './wakeName.js'
export type DeskGame = 'rps' | 'focus' | 'edge' | 'dots' | 'countdown' | 'menu'
// A filler word or a misheard "play" before the ask is dropped: "No. Rock, paper, scissors.", "OK, noughts and crosses", "Laid rock paper scissors" (all heard live 2026-11-17)
export const FILL = '(?:(?:no|ok|okay|um|uh|erm|yes|yeah|right|so|and|now|oh|laid|lay|played|playing|plate|plays|just) )*' // "Playing rock, paper, scissors.", "Just connect four." (heard 2026-11-17)
const LEAD = FILL + '(?:(?:let s|lets|let us|can we|could we|shall we|i want to|do you want to|you want to|want to|wanna) )?(?:(?:play|start|have) )?(?:(?:a|another) (?:quick )?(?:game|round) of )?'
const RPS = new RegExp(`^${LEAD}rock paper scissors?(?: (?:with me|again|now|please|game|shoot))*$`)
// RETIRED 2026-11-24 (off the menu): "noughts and crosses" as speech-to-text hears it (naughts, knots, nots, notes, "Northern courses" heard live 2026-11-17; "&" is dropped), and "tic tac toe" (tick tack toe)
const TTT_ASK = new RegExp(`^${LEAD}(?:(?:noughts?|naughts?|knots|nots|notes) (?:and |n )?crosses|northern (?:crosses|courses)|ti(?:c|ck) ta(?:c|ck) toe)(?: (?:with me|again|now|please|game))*$`)
// "focus game", "focus break", "connect four" (speech-to-text also writes "connect 4" and "connect for"; a 4 is read as "four")
const FOCUS = new RegExp(`^${LEAD}(?:(?:a |the |my )?focus (?:game|break)|connect (?:four|for))(?: (?:with me|again|now|please|game))*$`)
// RETIRED 2026-11-24: "copy me", "copy game", "memory game" (the hand-shape memory game)
const COPY_ASK = new RegExp(`^${LEAD}(?:(?:a |the |my )?(?:copy|memory) (?:me|game))(?: (?:with me|again|now|please|game))*$`)
// "edge spot", "spot game", "edge game": the fast-look touch game (desk-app EdgeGame.kt)
const EDGE = new RegExp(`^${LEAD}(?:(?:a |the |my )?(?:edge spots?|edge game|spot game))(?: (?:with me|again|now|please|game))*$`)
// "join the dots", "dots", "dot game", "connect the dots": the pen trail game (desk-app DotsGame.kt)
const DOTS = new RegExp(`^${LEAD}(?:(?:a |the |my )?(?:join(?:ed)? (?:up )?(?:the )?dots?|connect the dots|dot to dot|dots?(?: game)|dots))(?: (?:with me|again|now|please|game))*$`)
  // "countdown", "play countdown", "countdown numbers", "numbers game": the numbers round (desk-app CountdownGame.kt). Never "start a countdown",
  // "start the countdown" or "countdown timer": "countdown" is also a timer word (deskCards.ts TIMER_WORD, cooking.ts), so the bare word takes no start / have / article.
  const CD_LEAD = FILL + '(?:(?:let s|lets|let us|can we|could we|shall we|i want to|do you want to|you want to|want to|wanna) )?(?:play )?(?:(?:a|another) (?:quick )?(?:game|round) of )?'
  const COUNTDOWN = new RegExp(`^(?:${LEAD}(?:a |the |my )?(?:count ?down numbers?(?: game| round)?|count ?down (?:game|round)|numbers? (?:game|round))|${CD_LEAD}count ?down)(?: (?:with me|again|now|please))*$`)
// "menu", "games", "game menu", "play a game", "show me the games": the menu of all games
const MENU = new RegExp(`^${FILL}(?:(?:let s|lets|let us|can we|could we|shall we|i want to|want to|wanna) )?(?:(?:show|open|play|start|have)(?: me)? )?(?:(?:a|the|some|your|my) )?(?:games?(?: menu)?|menu(?: of games)?)(?: (?:with me|now|please))*$`)
const norm = (words: string) => words.toLowerCase().replace(/4/g, ' four ').replace(/[^a-z]+/g, ' ').trim().replace(new RegExp(`^(?:hey )?${NAME} `), '')
export function gameAsk(words: string): DeskGame | null {
  const w = norm(words)
  return RPS.test(w) ? 'rps' : FOCUS.test(w) ? 'focus' : EDGE.test(w) ? 'edge' : DOTS.test(w) ? 'dots' : COUNTDOWN.test(w) ? 'countdown' : MENU.test(w) ? 'menu' : null
}
// The two games that came off the menu: the old start phrases still get one fixed spoken line (no model, no desk event).
export const retiredAsk = (words: string): boolean => { const w = norm(words); return TTT_ASK.test(w) || COPY_ASK.test(w) }
export const GAME_GONE_LINE = 'That game is gone. Cross your arms for the menu.'
