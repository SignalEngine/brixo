// Quiet mode (desk robot): Jarvis answers on the screen and does not speak. Turned on and off by voice only (Robin, 2026-11-16).
// The ask must be the whole utterance, so "what is quiet mode" stays a question for the model. Flux hears "quiet" as "quite" at times.
import { NAME } from './wakeName.js'
const MODE = '(?:(?:go|switch|turn|change) (?:back )?(?:in)?to |turn on |enter )?'
const ON = new RegExp(`^${MODE}(?:quiet|quite|silent) mode(?: on)?(?: please)?$`)
const OFF = new RegExp(`^(?:${MODE}(?:talk|talking|speak|speaking|voice) mode(?: on)?|(?:quiet|quite|silent) mode off|turn off (?:quiet|quite|silent) mode|speak|speak again|talk again|you can (?:speak|talk)(?: again)?)(?: please)?$`)
export function quietAsk(words: string): 'on' | 'off' | null {
  const w = words.toLowerCase().replace(/[^a-z]+/g, ' ').trim().replace(new RegExp(`^(?:hey )?${NAME} `), '')
  return ON.test(w) ? 'on' : OFF.test(w) ? 'off' : null
}
export const QUIET_ON_LINE = "Quiet mode on. Say 'Brixo, talk mode' to hear me again."
export const QUIET_OFF_LINE = 'Talk mode on.'
export const QUIET_LOOK_MS = 3000 // "what's this?" in quiet mode: the silent count before the photo
