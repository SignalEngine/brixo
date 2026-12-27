import { TIME, normalise } from './instant.js'
import { appOn } from './features.js'

// Quick cards: a short whole-line ask shows a Hub app card with no model call. Plain code only: any other content word = no match.

export const CARD_APPS = ['spa', 'kcal', 'tasks', 'hoover', 'sleep', 'shopping', 'water', 'habits', 'health', 'music', 'heaters', 'history', 'reminders', 'reading', 'mail', 'work', 'engineer'] as const
export type CardApp = typeof CARD_APPS[number]
export const QUICK_APPS = ['spa', 'kcal', 'tasks', 'sleep', 'shopping', 'water', 'habits'] as const // the list and Jev kinds; hoover comes only from a hoover action
export type QuickApp = typeof QUICK_APPS[number]

const words = (s: string) => new Set(s.split(' '))
const ASK_FILLER = words('jarvis brixo hey ok okay so um uh no can could you please the my a an me whats what is are show tell give check right now today todays currently') // no/can/you: "No. Show me my tasks.", "can you show me my tasks" (Robin 11-25)
const CMD_FILLER = words('jarvis brixo hey ok okay so please now the') // smaller on purpose: "show me the hoover" must not start a clean
const TICK_FILLER = words('jarvis brixo hey ok okay so please the my a')

const CORES: Record<QuickApp, string[]> = {
  spa: ['spa', 'spa count', 'spa headcount', 'spa numbers', 'spa busy', 'how busy spa', 'how many in spa', 'how many people in spa', 'how many are in spa', 'how many people are in spa'],
  kcal: ['kcals', 'calories', 'kcals left', 'kcal left', 'cals left', 'k cals left', 'calories left', 'kcals remaining', 'calories remaining', 'how many kcals left', 'how many calories left', 'how many kcals do i have left', 'how many calories do i have left', 'how many kcals have i got left', 'how many calories have i got left'],
  tasks: ['tasks', 'task list', 'todos', 'todo list', 'to do list', 'to-do list', 'tasks i have left', 'task', 'tasks do i have', 'tasks have i got', 'tasks ive got', 'tasks do i have left', 'tasks have i got left'], // task…got: Robin 11-25, "What tasks do I have today?" / "Show me my task!" went to Claude // last one: labelled set, "Can you show me what tasks I have left today?"
  sleep: ['sleep', 'recovery', 'how did i sleep', 'how was sleep', 'sleep last night', 'how did i sleep last night'],
  shopping: ['shopping', 'shopping list', 'on shopping list'],
  water: ['water', 'water intake', 'how much water', 'how much water have i had', 'how much water have i drunk'],
  habits: ['habits', 'dailies', 'checklist', 'daily checklist', 'daily list', 'daily habits'],
}
const BY_CORE = new Map(QUICK_APPS.flatMap((app) => CORES[app].map((core) => [core, app] as const)))
const WHOLE_CLEAN = new Set(['hoover', 'hoove', 'release dusty', 'release dusty', 'release dusty', 'release dusty'])
const TICK_FORMS = [/^done (.+)$/, /^(.+) done$/, /^i did (.+)$/, /^ive done (.+)$/, /^i have done (.+)$/, /^tick off (.+)$/, /^tick (.+)$/, /^finished (.+)$/, /^ive finished (.+)$/]

const core = (norm: string, filler: Set<string>) => norm.replace(/['’]/g, '').split(/\s+/).filter((t) => t && !filler.has(t))

/** The card a whole line asks for, or null. `norm` is `normalise(words)`. */
export function matchCard(norm: string): QuickApp | null {
  const app = BY_CORE.get(core(norm, ASK_FILLER).join(' ').replace(ASK_VERB, '').replace(/ for (the )?day$/, '')) ?? null
  return app && appOn(app) ? app : null // an off extra's phrase ("spa", "calories") is the normal answer's
}
// "Bring up my tasks for the day" (Robin 12-01): only as a leading verb and a closing "for the day", so "is the spa open" stays the model's.
const ASK_VERB = /^(?:(?:bring|pull) (?:up|out)|open)(?: (?:the )?rest of)? /

/** The whole line is "hoover" / "release dusty": a whole-apartment clean. Not bare "clean": a misheard "Clean." started the hoover (Robin, 2026-11-22). */
export function isWholeClean(norm: string): boolean {
  return appOn('hoover') && WHOLE_CLEAN.has(core(norm, CMD_FILLER).join(' '))
}

/** The title words of a tick line ("done stretching" → "stretching"), or null when it is not a tick form. */
export function tickTitle(norm: string): string | null {
  const rest = core(norm, TICK_FILLER).join(' ')
  for (const form of TICK_FORMS) {
    const m = form.exec(rest)
    if (m) return m[1]
  }
  return null
}

const stem = (t: string) => t.replace(/ing$/, '').replace(/e$/, '')

/** `said` (from tickTitle) is this daily's title, token for token after stemming: "stretching" = "Stretch", "making bed" = "Make bed". */
export function sameTitle(said: string, title: string): boolean {
  const a = said.split(/\s+/).filter(Boolean).map(stem)
  const b = core(normalise(title), TICK_FILLER).map(stem)
  return a.length > 0 && a.length === b.length && a.every((t, i) => t === b[i])
}

const NEGATION = /\b(not|don't|dont|never|except|unless|if|when|until|after|before)\b/

/** Negation or time words: Jev may not pick a card. */
export function cardVeto(norm: string): boolean {
  return NEGATION.test(norm) || TIME.test(norm)
}

// ---- Fast lanes by words (2026-11-17): a shopping add, and the calendar card for today or tomorrow. Whole line only: any doubt = null = the slow path. ----
export type CalDay = 'today' | 'tomorrow'
export const CAL_HEADING: Record<CalDay, string> = { today: 'Today', tomorrow: 'Tomorrow' }
export const CAL_FAIL_LINE = "I couldn't get your calendar."
const CAL_FILLER = words('jarvis brixo hey ok okay so um uh please the my a an me')
const DAY_WORD: Record<string, CalDay> = { today: 'today', todays: 'today', tomorrow: 'tomorrow', tomorrows: 'tomorrow' }
// With or without a day word; no day word = today.
export const CAL_ANY = ['calendar', 'show calendar', 'check calendar', 'whats on calendar', 'whats in calendar', 'what have i got on calendar', 'what do i have on calendar',
  'diary', 'show diary', 'whats in diary', 'whats on diary', 'what have i got in diary',
  'schedule', 'show schedule', 'whats schedule', 'whats on schedule',
  'tell about day', 'show day', 'hows day looking', 'what does day look like', 'whats day look like', 'whats day looking like',
  'what have i got on', 'what do i have on']
// Only with "today" or "tomorrow" in the line.
export const CAL_DAY = ['whats on', 'whats happening', 'whats plan', 'whats planned', 'what have i got', 'what do i have', 'what am i doing', 'tell about', 'what does look like', 'hows looking',
  'anything on', 'have i got anything on', 'do i have anything on', 'is there anything on']
const CAL_ANY_SET = new Set(CAL_ANY), CAL_DAY_SET = new Set(CAL_DAY)

/** The London day a whole line asks to see the calendar for, or null. `norm` is `normalise(words)`. Other days, other people and changes are null. */
export function matchCalendar(norm: string): CalDay | null {
  const toks = core(norm.replace(/\bwhat is\b/g, 'whats').replace(/\bhow is\b/g, 'hows'), CAL_FILLER)
  const at = toks.flatMap((t, i) => (Object.hasOwn(DAY_WORD, t) ? [i] : []))
  if (at.length > 1) return null
  const day = at.length ? DAY_WORD[toks[at[0]]] : null
  const rest = toks.filter((t, i) => !at.length || (i !== at[0] && !(i === at[0] - 1 && t === 'for'))).join(' ') // "for tomorrow" = "tomorrow"
  if (CAL_ANY_SET.has(rest)) return day ?? 'today'
  return day && CAL_DAY_SET.has(rest) ? day : null
}

const SHOP_LEAD = words('and so um uh oh ok okay yeah yes right hey jarvis brixo')
const SHOP_LINE = /^(?:(?:add|put) )?(.+) (?:to|on|onto) (?:(?:the|my|our) )?shopping(?: list)?$/
const SHOP_ITEM_LEAD = words('some a an the')
const SHOP_WORD = /^[a-z][a-z-]*$/ // no digit (a quantity is the model's job) and no apostrophe ("milk's on the list" is a statement)
// A word that is never part of a plain item name: questions, pronouns, quantities, conditions, other verbs, time.
const SHOP_BAD = words('what which who why how when where is are was were am be been do does did have has had got get can could should would will shall may might must i we you he she they me us him her them it its this that these those there here my our your his their any some every each both another other more less most much many few lot lots couple dozen half same usual rest else no nope not never if unless until after before because but or so then than of for with from in at by into off about to on onto add put remove delete take cross clear tick move change make write send open close start stop play cancel undo look check show see read tell know think say said wait need want buy bought go going find list shopping thing things stuff item items ingredients everything anything something nothing ones today tomorrow tonight later now um uh er erm')
export const SHOP_MAX_ITEMS = 6, SHOP_MAX_WORDS = 4

/** The items a whole line asks to add to the shopping list, or null. `raw` is his words before normalise: commas and full stops split items.
 * A line with no "add"/"put" ("onion powder on the shopping list", a clipped start) is fast only when every item is `known`
 * (already in his shopping, kitchen or foods): an unknown first word may be a verb ("scrap the milk on the list"), so it goes slow. */
export function matchShoppingAdd(raw: string, known: (item: string) => boolean = () => false): string[] | null {
  const toks = normalise(raw.replace(/[,.]/g, ' and ')).split(' ').filter(Boolean)
  while (toks.length && SHOP_LEAD.has(toks[0])) toks.shift()
  while (toks.at(-1) === 'and') toks.pop() // "…the shopping list, please."
  const m = SHOP_LINE.exec(toks.join(' '))
  if (!m) return null
  const verb = /^(add|put) /.test(toks.join(' '))
  const groups: string[][] = [[]]
  for (const t of m[1].split(' ')) { if (t === 'and') groups.push([]); else groups.at(-1)!.push(t) }
  const items: string[] = []
  for (const g of groups) {
    while (g.length && SHOP_ITEM_LEAD.has(g[0])) g.shift()
    if (!g.length) continue // "milk, and bread" leaves an empty group
    if (g.length > SHOP_MAX_WORDS || !g.every((t) => SHOP_WORD.test(t) && !SHOP_BAD.has(t))) return null // one bad item = the whole line is slow, never a part add
    const item = g.join(' ')
    if (!items.includes(item)) items.push(item)
  }
  if (!verb && !items.every(known)) return null
  return items.length >= 1 && items.length <= SHOP_MAX_ITEMS ? items : null
}
