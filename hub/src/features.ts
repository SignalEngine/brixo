// The one list of optional parts of Brixo. HUB_FEATURES is a comma list of the ids that are ON.
// Not set at all = everything on (the live Hub keeps working); set but empty, or the word `none` = everything off.
export const FEATURES = ['lights', 'hoover', 'heaters', 'mail', 'health', 'gym', 'language', 'reading', 'takeaway', 'work', 'music', 'spa', 'cinema', 'laptop', 'pclog', 'engineer'] as const
export type Feature = (typeof FEATURES)[number]

// What a person reads when an extra is off.
export const FEATURE_NAME: Record<Feature, string> = {
  lights: 'Lights', hoover: 'The hoover', heaters: 'The heaters', mail: 'Email and calendar', health: 'Food and health tracking', gym: 'The gym',
  language: 'Learn languages', reading: 'Books', takeaway: 'Takeaway ordering', work: 'Work sessions', music: 'Music', spa: 'The spa', cinema: 'The cinema', laptop: 'Computer control', pclog: 'PC time', engineer: 'The engineer',
}

const isFeature = (id: string): id is Feature => (FEATURES as readonly string[]).includes(id)
const listed = (env: NodeJS.ProcessEnv): Set<string> | null => (env.HUB_FEATURES === undefined ? null : new Set(env.HUB_FEATURES.trim().toLowerCase() === 'none' ? [] : env.HUB_FEATURES.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)))

// Extras that are not in this copy at all (the public copy lists its left-out extras here; the owner's Hub: none).
// Never on, whatever HUB_FEATURES says, and unknown to `hub features` and the start-up check.
export const NOT_SHIPPED: readonly Feature[] = ['spa', 'cinema', 'pclog']
export const shippedFeatures = (notShipped: readonly Feature[] = NOT_SHIPPED): Feature[] => FEATURES.filter((f) => !notShipped.includes(f))

export function featureOn(id: Feature, env: NodeJS.ProcessEnv = process.env, notShipped: readonly Feature[] = NOT_SHIPPED): boolean {
  if (notShipped.includes(id)) return false
  const on = listed(env)
  return on === null || on.has(id) || (id === 'pclog' && on.has('laptop'))
}
export const featuresOn = (env: NodeJS.ProcessEnv = process.env, notShipped: readonly Feature[] = NOT_SHIPPED): Feature[] => FEATURES.filter((f) => featureOn(f, env, notShipped))

// Start-up only: a typo must not quietly switch something off.
export function checkFeatures(env: NodeJS.ProcessEnv = process.env, notShipped: readonly Feature[] = NOT_SHIPPED): void {
  for (const id of listed(env) ?? []) if (!isFeature(id) || notShipped.includes(id)) throw new Error(`HUB_FEATURES has an unknown id "${id}". Valid ids: ${shippedFeatures(notShipped).join(', ')}`)
}

// Action type -> the feature it belongs to. A type in neither this map nor CORE_ACTIONS fails the test, so a new type must be classified.
export const ACTION_FEATURE: Record<string, Feature> = {
  metric: 'health', meal: 'health', consider: 'health', save_food: 'health',
  reading: 'reading', book: 'reading', book_place: 'reading', book_art: 'reading', panel_feedback: 'reading',
  mail_draft: 'mail', calendar_move: 'mail', calendar_remove: 'mail', calendar_add: 'mail',
  hoover_clean: 'hoover', hoover_start: 'hoover', hoover_dock: 'hoover', hoover_pause: 'hoover',
  heater: 'heaters', music: 'music', lights: 'lights', basket: 'takeaway',
  stack_status: 'work', stack_start: 'work', stack_tell: 'work',
  laptop: 'laptop', laptop_routine: 'laptop', part_design: 'engineer', part_answer: 'engineer',
}
export const CORE_ACTIONS = [
  'task', 'habit', 'water', 'note', 'remove', 'correct', 'unclear', 'reminder', 'idea', 'link', 'question', 'done', 'start', 'stop', 'breakdown', 'setting', 'tick', 'worked',
  'people', 'rest', 'character', 'treat_add', 'treat_claim', 'quest_pick', 'web_question', 'remember', 'offer_memory', 'kitchen_add', 'kitchen_remove', 'shopping_add', 'shopping_bought',
] as const

// Card / menu-tile app -> the feature it belongs to. An app not listed is core (tasks, shopping, water, sleep, habits, reminders, history, weather).
export const APP_FEATURE: Record<string, Feature> = { spa: 'spa', kcal: 'health', health: 'health', hoover: 'hoover', heaters: 'heaters', music: 'music', mail: 'mail', work: 'work', reading: 'reading', engineer: 'engineer' }
/** False when the app's extra is off or not shipped: its phrase, card and menu tile then fall to the normal answer. */
export const appOn = (app: string, env: NodeJS.ProcessEnv = process.env, notShipped: readonly Feature[] = NOT_SHIPPED): boolean => { const f = APP_FEATURE[app]; return !f || featureOn(f, env, notShipped) }

/** The feature an action type needs, or null for a core action. */
export const actionFeature = (type: unknown): Feature | null => (typeof type === 'string' ? ACTION_FEATURE[type] ?? null : null)
// "Lights are switched off", "The hoover is switched off": the one place that picks the verb (reply, route 404 and the model's off notice all use it).
const PLURAL_NAME: readonly Feature[] = ['lights', 'heaters']
export const offVerb = (f: Feature): 'is' | 'are' => (PLURAL_NAME.includes(f) ? 'are' : 'is')
export const offReply = (f: Feature, notShipped: readonly Feature[] = NOT_SHIPPED): string =>
  notShipped.includes(f) ? `${FEATURE_NAME[f]} ${offVerb(f)} not part of this copy.` : `${FEATURE_NAME[f]} ${offVerb(f)} switched off. Your setup AI can turn it on.`

// Tagged spans in model text: {?id}...{/id} is kept (markers removed) when the feature is on, dropped when off.
// Pairs only, no nesting. A lone marker, or an id that is not a feature, stays exactly as typed.
const SPAN = new RegExp(`\\{\\?(${FEATURES.join('|')})\\}([\\s\\S]*?)\\{/\\1\\}`, 'g')
export const filterSpans = (s: string, env: NodeJS.ProcessEnv = process.env): string => s.replace(SPAN, (_m, id: Feature, inner: string) => (featureOn(id, env) ? inner : ''))

// Appended to the UNDERSTAND prompt (not part of the constant): the model cannot name an off action it is not told about.
// Spa, cinema and the laptop are left out: they have their own questions and replies.
export function offNotice(env: NodeJS.ProcessEnv = process.env, notShipped: readonly Feature[] = NOT_SHIPPED): string {
  const off = FEATURES.filter((f) => !notShipped.includes(f) && !featureOn(f, env, notShipped) && f !== 'spa' && f !== 'cinema' && f !== 'laptop' && f !== 'pclog')
  if (!off.length) return ''
  return `\n\nSwitched off here: ${off.map((f) => FEATURE_NAME[f]).join(', ')}. When {owner} asks for one of these, return unclear with question "<name> is switched off. Your setup AI can turn it on." (<name> is that feature's name as listed; write "are" instead of "is" for ${off.filter((f) => offVerb(f) === 'are').map((f) => FEATURE_NAME[f]).join(' and ') || 'none'}). Return any other actions in the message as normal.`
}

// The feature a saved proposal belongs to (null = core). Both runners refuse an off one.
export const proposalFeature = (type: string): Feature | null =>
  type === 'meal' || type === 'meal_swap' || type === 'save_food' ? 'health' : type === 'book_read' ? 'reading' : type === 'mail_draft' || type.startsWith('cal_') ? 'mail' : null

// One table for the API: a request whose path starts with one of these is refused while its feature is off.
// Not listed on purpose (a core page shares them): /api/art, /api/kitchen, /api/items, /api/shopping, /api/blocks, /api/energy, /api/nap, /api/watch, /api/progress-photo, /api/game, /api/today.
export const ROUTE_FEATURE: readonly (readonly [string, Feature])[] = [
  ['/api/hoover', 'hoover'], ['/api/heater', 'heaters'], ['/api/spotify', 'music'], ['/api/lights', 'lights'], ['/api/basket', 'takeaway'],
  ['/api/spa', 'spa'], ['/api/cinema', 'cinema'], ['/api/laptop', 'laptop'], ['/laptop', 'laptop'], ['/api/pc', 'pclog'], ['/api/stack', 'work'], ['/api/part-jobs', 'engineer'], ['/api/buildtime', 'work'],
  ['/api/books', 'reading'], ['/api/book-research', 'reading'], ['/api/reading', 'reading'], ['/api/russian', 'language'], ['/api/learn', 'language'], ['/api/mail', 'mail'],
  // The doors that are not under /api: the PC logger, the phone's health push, and the laptop's MCP.
  ['/ingest/pc', 'pclog'], ['/ingest/health', 'health'], ['/mcp/laptop', 'laptop'],
  // The phone's health push (pairing.ts, outside the /api gate) and the watch's Russian page (under /api/watch, which is otherwise core).
  ['/oauth/google', 'mail'], ['/api/health', 'health'], ['/api/watch/russian', 'language'],
]
// Telegram: one table too. A command (/heaters) or a button's data prefix (ht:on:...) that belongs to an extra answers offReply when it is off.
export const BOT_COMMAND_FEATURE: Readonly<Record<string, Feature>> = { heaters: 'heaters', music: 'music', lights: 'lights', mail: 'mail', russian: 'language', learn: 'language', books: 'reading' }
export const BOT_BUTTON_FEATURE: Readonly<Record<string, Feature>> = {
  ht: 'heaters', tk: 'work', tf: 'work', tp: 'pclog', mu: 'music', lt: 'lights', hv: 'hoover', ub: 'takeaway', md: 'mail', mt: 'mail', mr: 'mail', mi: 'mail',
  ru: 'language', sc: 'work', bn: 'reading', ra: 'reading', fm: 'reading', allow: 'laptop',
}
export function botFeature(text: string | undefined, data: string | undefined): Feature | null {
  if (data !== undefined) return BOT_BUTTON_FEATURE[data.split(':')[0]!] ?? null
  const cmd = /^\/([A-Za-z_]+)(?:@\w+)?(?:\s|$)/.exec(text ?? '')?.[1]?.toLowerCase()
  return cmd ? BOT_COMMAND_FEATURE[cmd] ?? null : null
}
export const routeFeature = (path: string): Feature | null => ROUTE_FEATURE.find(([p]) => path === p || path.startsWith(`${p}/`))?.[1] ?? null
