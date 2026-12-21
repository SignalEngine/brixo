import { ownerName, type Action } from './ai.js'
import { COLOURS } from './govee.js'
import { ENDPOINT, JEV_MODEL } from './mail/questions.js'
import { appOn, featureOn, type Feature } from './features.js'
import { QUICK_APPS, type QuickApp } from './quickCards.js'

export type Route = 'command' | 'other'
export type OpenerGroup = 'command' | 'search' | 'thinking'
// The same shapes `understand` returns (ai.ts), so the device runners take them unchanged. Music volume is left out: it needs a number the instant lane does not parse.
export type InstantAction = Extract<Action, { type: 'lights' | 'hoover_clean' | 'hoover_start' | 'hoover_dock' | 'hoover_pause' | 'heater' | 'music' }>
  | { type: 'laptop_quick'; cmd: 'launch' | 'window'; args: { name?: string; action?: string } } // one laptop command, no claude
// The apps the instant lane opens by name. The laptop matches the same names to program files (win.py APP_EXE).
export const LAPTOP_APPS = ['Chrome', 'Edge', 'Word', 'Excel', 'PowerPoint', 'Outlook', 'Teams', 'File Explorer', 'Notepad', 'Calculator', 'Settings', 'Spotify', 'Photos']
export type TurnJev = { route: Route; group: OpenerGroup; action: InstantAction | null; p: number; aside: number; close: number; feel: Pick; card?: { app: QuickApp; p: number } | null } // aside: p(said to another person, not Jarvis). close: p(only a closing remark that asks for nothing). feel: how he sounds. p: the lowest probability among the answers the action rests on. card: the Hub card the line asks to see (both orders agree), with the weaker p

const KIND_FEATURE: Record<string, Feature> = { lights: 'lights', hoover: 'hoover', heater: 'heaters', music: 'music', laptop: 'laptop' }
// The kinds and cards Jev may pick: an off or left-out extra is not offered, so its phrase falls to the normal answer.
export const kinds = (): Record<string, string> => Object.fromEntries(Object.entries(allKinds()).filter(([k]) => { const f = KIND_FEATURE[k.split('_')[0]]; return !f || featureOn(f) }))
const allKinds = (): Record<string, string> => { const n = ownerName(); return {
  lights_on: 'Switch lamps on, nothing else', lights_off: 'Switch lamps off', lights_set: 'Change the colour or brightness of lamps',
  hoover_clean: 'Hoover one named room', hoover_dock: 'Send the hoover home', hoover_pause: 'Pause the hoover', hoover_start: 'Start the hoover on the whole house',
  heater_on: 'Switch a heater on', heater_off: 'Switch a heater off', heater_set: 'Set a heater to a temperature',
  music_play: 'Resume the music', music_pause: 'Pause the music', music_next: 'Next song', music_previous: 'Previous song',
  laptop_open: `Open or switch to an app on ${n}'s laptop`,
  laptop_snap_left: `Put the window on ${n}'s laptop on the left half of the screen`, laptop_snap_right: `Put the window on ${n}'s laptop on the right half of the screen`,
  laptop_maximise: `Make the window on ${n}'s laptop full screen`, laptop_minimise: `Minimise the window on ${n}'s laptop`,
  none: 'Anything else: a question, a log entry, a task, a plan, or unclear',
} }
const ALL = 'all', OTHER = 'other'
const aimInstr = (): string => `${ownerName()} just heard a reply from Brixo (also called Jarvis), his voice assistant. Is \`command\` said to Brixo, or to another person in the room?`
const list = (xs: (string | false)[], conj = 'and'): string => { const a = xs.filter(Boolean) as string[]; return a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} ${conj} ${a.at(-1)}` }
// Only the extras that are on are named, so the request never describes one that is off or not shipped.
const aimOpts = () => ({
  jarvis: `Said to Brixo (also called Jarvis), a smart-home voice assistant that runs ${list([featureOn('lights') && 'lights', featureOn('heaters') && 'heaters', 'timers', featureOn('music') && 'music', 'lists', featureOn('mail') && 'calendar', featureOn('health') && 'food logging'])} and answers questions. Includes short follow-ups, corrections and answers to what Brixo just said.`,
  person: 'Said to another person in the room: asks them to fetch or do something physical, asks about their own plans, actions or feelings (have you, did you, are you, do you want), uses a pet name, or is chat that no assistant could act on.',
})
const CARD_INSTR = 'Which one Hub card does `command` ask Brixo (also called Jarvis) to show? Pick a card only when the whole of `command` is a plain request to see that card.'
const CARD_OPTS = {
  spa: 'How many people are in the spa right now (the headcount), and nothing else',
  kcal: 'How many calories he has left to eat today',
  tasks: 'His task list for today',
  sleep: 'How he slept last night',
  shopping: 'What is on his shopping list',
  water: 'How much water he has drunk today',
  habits: 'His daily checklist (dailies, habits)',
  none: 'Anything else: it adds, logs or changes something, asks about opening times, prices, plans or advice, names another thing, or is unclear',
}
const CLOSE_INSTR = 'Is `command` only a closing remark to Brixo (also called Jarvis) (thanks, OK, cheers, great, nice one) that asks for nothing?'
const CLOSE_OPTS = { yes: 'Only a closing remark: it asks for nothing', no: 'Anything else: it asks, tells, logs or answers something' }
const feelInstr = (): string => `How does ${ownerName()} sound in \`command\`?`
const FEEL_OPTS = { neutral: 'Matter-of-fact, or no feeling shows', happy: 'Happy or pleased', excited: 'Excited', stressed: 'Stressed, worried or frustrated', tired: 'Tired or sleepy', sad: 'Sad or low' }
const clampN = (n: number, lo: number, hi: number) => (n >= lo && n <= hi ? n : null)

const choice = (instructions: string, criteria: Record<string, string>) => ({ type: 'choice', instructions, criteria })
const reversed = <T>(o: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(o).reverse())

// Best option and its probability, or null when the answer is not a full probability map or the pick is not an own member of the options sent.
function best(raw: any, key: string, offered: Record<string, unknown> | undefined): { pick: string; p: number } | null {
  const o = raw?.[key]?.probabilities
  if (!o || typeof o !== 'object') return null
  let top: { pick: string; p: number } | null = null
  for (const [k, v] of Object.entries(o)) {
    if (typeof v !== 'number' || !(v >= 0 && v <= 1)) return null
    if (!top || v > top.p) top = { pick: k, p: v }
  }
  if (top && !(offered && Object.hasOwn(offered, top.pick))) { console.log(`talk-jev: the answer to ${key} was not one of the options sent; ignored`); return null }
  return top
}

// Both option orders must pick the same thing; the weaker probability is the one that counts.
function agree(raw: any, key: string, offered: Record<string, unknown> | undefined): { pick: string; p: number } | null {
  const a = best(raw, `${key}A`, offered), b = best(raw, `${key}B`, offered)
  return a && b && a.pick === b.pick ? { pick: a.pick, p: Math.min(a.p, b.p) } : null
}

/** One Jev call per talk turn. `words` should be normalised (digits for number words). Any fault returns null: the turn takes the slow path. */
export function createTalkJev(key: string | null, doFetch: typeof fetch, timeoutMs = 400) {
  return {
    async turn(words: string, lamps: string[], rooms: string[]): Promise<TurnJev | null> {
      if (!key) return null
      const lampOpts = Object.fromEntries([...lamps.filter((l) => l !== ALL && l !== OTHER).map((l) => [l, `The lamp called ${l}`]), [ALL, 'Every lamp: he said "all" or just "lights"'], [OTHER, 'A lamp that is not in this list, or unclear']])
      const roomOpts = Object.fromEntries([...rooms.filter((r) => r !== OTHER).map((r) => [r, `The room called ${r}`]), [OTHER, 'A room that is not in this list, or no room, or more than one']])
      const colourOpts = Object.fromEntries([...Object.keys(COLOURS).map((c) => [c, `The colour ${c}`]), ['warm', 'Warm white'], ['cool', 'Cool white'], ['none', 'No colour named']])
      const appOpts = Object.fromEntries([...LAPTOP_APPS.map((a) => [a, `The app ${a}`]), [OTHER, 'Any other app, website, file or thing, or no app']])
      const pair = (name: string, instr: string, opts: Record<string, string>) => ({ [`${name}A`]: choice(instr, opts), [`${name}B`]: choice(instr, reversed(opts)) })
      const questions = {
        route: choice('What does `command` ask for?', { command: `${featureOn('health') ? 'Log food, drink or exercise, set or change' : 'Set or change'} ${list(['task', 'reminder', featureOn('mail') && 'calendar', 'device'], 'or')}, or another plain action`, other: 'A question, a chat, advice, a lookup or anything that needs thinking' }),
        group: choice('Which opener fits `command`?', { command: 'An action to do', search: 'Something to look up or search for', thinking: 'Something to think over' }),
        ...pair('aim', aimInstr(), aimOpts()),
        ...pair('card', CARD_INSTR, Object.fromEntries(Object.entries(CARD_OPTS).filter(([a]) => appOn(a)))),
        ...pair('close', CLOSE_INSTR, CLOSE_OPTS),
        ...pair('feel', feelInstr(), FEEL_OPTS),
        ...pair('kind', 'What does `command` ask Brixo (also called Jarvis) to do?', kinds()),
        ...(featureOn('lights') ? { ...pair('lamp', 'Which lamp does `command` name?', lampOpts), ...pair('colour', 'Which colour does `command` ask for?', colourOpts) } : {}),
        ...(featureOn('hoover') ? pair('room', 'Which room does `command` ask the hoover to clean?', roomOpts) : {}),
        ...(featureOn('laptop') ? pair('app', 'Which laptop app does `command` ask to open or switch to?', appOpts) : {}),
      }
      const ctl = new AbortController()
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        const res = await Promise.race([
          doFetch(ENDPOINT, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ state: { command: words }, model: JEV_MODEL, questions }), signal: ctl.signal }),
          new Promise<never>((_, no) => { timer = setTimeout(() => { ctl.abort(); no(new Error('timeout')) }, timeoutMs) }),
        ])
        if (!res.ok) return null
        const raw = ((await res.json()) as { answers?: unknown }).answers
        const sent = (k: string): Record<string, unknown> | undefined => (questions as Record<string, { criteria: Record<string, unknown> }>)[k]?.criteria // the options sent for that question (the A order has the same keys as B)
        const route = best(raw, 'route', sent('route')), group = best(raw, 'group', sent('group'))
        if (!route || !group) return null
        const cardPick = agree(raw, 'card', sent('cardA'))
        const card = cardPick && cardPick.pick !== 'none' && (QUICK_APPS as readonly string[]).includes(cardPick.pick) && appOn(cardPick.pick) ? { app: cardPick.pick as QuickApp, p: cardPick.p } : null
        const out: TurnJev = { route: route.pick as Route, group: group.pick as OpenerGroup, action: null, p: 0, aside: weaker(raw, 'aim', 'person'), close: weaker(raw, 'close', 'yes'), feel: agree(raw, 'feel', sent('feelA')), card }
        const kind = agree(raw, 'kind', sent('kindA'))
        if (!kind || kind.pick === 'none') return out // a kind that was not offered is not acted on (agree drops it)
        const built = buildAction(kind.pick, words, agree(raw, 'lamp', sent('lampA')), agree(raw, 'colour', sent('colourA')), agree(raw, 'room', sent('roomA')), agree(raw, 'app', sent('appA')))
        return built ? { ...out, action: built.action, p: Math.min(kind.p, built.p) } : out
      } catch {
        return null // timeout, network, bad JSON: never logged with the key
      } finally {
        clearTimeout(timer)
      }
    },
  }
}

// Both orders' p(one option); the weaker counts. Any bad answer → 0, so a fault never hides or ends a turn.
function weaker(raw: any, key: string, option: string): number {
  const a = raw?.[`${key}A`]?.probabilities?.[option], b = raw?.[`${key}B`]?.probabilities?.[option]
  return typeof a === 'number' && typeof b === 'number' && a >= 0 && a <= 1 && b >= 0 && b <= 1 ? Math.min(a, b) : 0
}

type Pick = { pick: string; p: number } | null

function buildAction(kind: string, words: string, lamp: Pick, colour: Pick, room: Pick, app: Pick): { action: InstantAction; p: number } | null {
  const num = (re: RegExp, lo: number, hi: number) => { const m = words.match(re); return m ? clampN(Number(m[1]), lo, hi) : null }
  if (kind === 'hoover_dock' || kind === 'hoover_pause' || kind === 'hoover_start') return { action: { type: kind }, p: 1 }
  if (kind === 'hoover_clean') return room && room.pick !== OTHER ? { action: { type: 'hoover_clean', rooms: [room.pick] }, p: room.p } : null
  if (kind.startsWith('music_')) return { action: { type: 'music', cmd: kind.slice(6) as 'play' | 'pause' | 'next' | 'previous', query: null, volume: null }, p: 1 }
  if (kind.startsWith('heater_')) {
    if (kind === 'heater_set') { const temp = num(/\b(\d{2})\b/, 10, 30); return temp === null ? null : { action: { type: 'heater', name: null, on: null, temp, mode: null }, p: 1 } }
    return { action: { type: 'heater', name: null, on: kind === 'heater_on', temp: null, mode: null }, p: 1 }
  }
  if (kind === 'laptop_open') return app && app.pick !== OTHER && LAPTOP_APPS.includes(app.pick) ? { action: { type: 'laptop_quick', cmd: 'launch', args: { name: app.pick } }, p: app.p } : null
  if (kind.startsWith('laptop_')) return { action: { type: 'laptop_quick', cmd: 'window', args: { action: kind.slice(7) } }, p: 1 }
  // lights: a lamp Jev could not match is never "all lamps"
  if (!lamp || lamp.pick === OTHER) return null
  const name = lamp.pick === ALL ? null : lamp.pick
  if (kind === 'lights_on' || kind === 'lights_off') return { action: { type: 'lights', name, on: kind === 'lights_on', brightness: null, colour: null }, p: lamp.p }
  const col = colour && colour.pick !== 'none' ? colour.pick : null
  const brightness = num(/\b(\d{1,3})\s*(?:%|percent)/, 1, 100)
  if (col === null && brightness === null) return null
  return { action: { type: 'lights', name, on: null, brightness: col === null ? brightness : null, colour: col }, p: Math.min(lamp.p, col && colour ? colour.p : 1) }
}
