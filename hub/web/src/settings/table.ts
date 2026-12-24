// The one list of settings: the group pages, the search and the tests all read it. Pure: no Preact, no DOM.
// Imported by hub tests too, so relative imports carry .js and nothing here may pull in ../api or ../look.
import { botName } from '../botName.js'
import type { Extra, Settings } from '../types.js'

export type GroupId = 'brixo' | 'voice' | 'phone' | 'health' | 'work' | 'remind' | 'extras'
export type PageId = 'mood' | 'memory' | 'voicepick' | 'senders'
export type Key = Exclude<keyof Settings, 'owner_name' | 'brixo_mood' | 'features' | 'extras'>
export type Kind = 'switch' | 'stepper' | 'time' | 'choice' | 'swatches' | 'text' | 'open' | 'extra'
export interface Item {
  id: string; group: GroupId; label: string; hint: string; words: string; kind: Kind
  key?: Key
  page?: PageId
  tool?: string
  on?: string; off?: string // switch
  min?: number; max?: number; step?: number; unit?: 'ml' | 'min' | 'g'; decimal?: boolean; none?: boolean // stepper; none = may be empty
  options?: readonly (readonly [value: string, label: string])[] // choice
}
// What the pages show. settings is null until the first GET answers, so nothing is ever made up.
export interface View { settings: Settings | null; accent: string; body: string; phone: boolean; alerts: boolean; voiceName?: string }
export interface Group { id: GroupId; name: string; icon: string }

export const groups = (): Group[] => [
  { id: 'brixo', name: botName(), icon: '<rect x="3" y="5" width="18" height="14" rx="4"/><path d="M9 10v2M15 10v2M9.5 15.5h5"/>' },
  { id: 'voice', name: 'Voice', icon: '<path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"/>' },
  { id: 'phone', name: 'This phone', icon: '<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 18h2"/>' },
  { id: 'health', name: 'Health', icon: '<path d="M12 20s-7-4.6-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.4-7 10-7 10z"/>' },
  { id: 'work', name: 'Work', icon: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9 2h6"/>' },
  { id: 'remind', name: 'Reminders', icon: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4"/>' },
  { id: 'extras', name: 'Extras', icon: '<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4"/>' },
]

type More = Partial<Item>
const row = (group: GroupId, kind: Kind, key: Key, label: string, hint: string, words = '', more: More = {}): Item => ({ id: key, group, kind, key, label, hint, words, ...more })
const sw = (group: GroupId, key: Key, label: string, hint: string, words = '', on = 'on', off = 'off') => row(group, 'switch', key, label, hint, words, { on, off })
const num = (group: GroupId, key: Key, label: string, hint: string, words: string, min: number, max: number, step: number, unit: 'ml' | 'min' | 'g', more: More = {}) => row(group, 'stepper', key, label, hint, words, { min, max, step, unit, ...more })
const open = (group: GroupId, id: string, label: string, hint: string, words: string, more: More): Item => ({ id, group, kind: 'open', label, hint, words, ...more })

const extraRow = (e: Extra): Item => {
  const name = e.name.replace(/^The /, '')
  return { id: `extra:${e.id}`, group: 'extras', kind: 'extra', label: name.charAt(0).toUpperCase() + name.slice(1), hint: e.on ? '' : 'Ask your setup AI to turn it on.', words: e.id === 'mail' ? 'email' : '' }
}
const senders = (): Item => open('extras', 'senders', 'Sender rules', 'Who can ping you straight away.', 'email mail message notification', { page: 'senders' })

export function items(extras: readonly Extra[] = []): Item[] {
  const x = extras.map(extraRow)
  const mail = x.findIndex((i) => i.id === 'extra:mail')
  x.splice(mail < 0 ? x.length : mail + 1, 0, senders())
  const bot = botName()
  const BODIES: [string, string][] = [['black', 'Black'], ['white', 'White']] // the stored values of `body`
  return [
    row('brixo', 'text', 'assistant_name', 'Name', `What you call him. Say bye and his name to end a call.`, bot),
    row('brixo', 'choice', 'body', 'Body', 'Matches the plastic you printed.', 'colour color', { options: BODIES }),
    row('brixo', 'swatches', 'accent', 'Colour', 'His face, the buttons and the glow follow.', 'color'),
    sw('brixo', 'bubbles', 'Speech bubbles', 'At most 4 a day. Say no to one, or ignore it, 5 times in a row and it stops for a week.'),
    sw('brixo', 'bubble_comments', 'Bubble remarks', 'Short remarks with no question.'),
    sw('brixo', 'bubble_water', 'Water pop-ups', 'Asks at the desk when you are behind. The phone ping has its own switch.'),
    sw('brixo', 'bubble_race', 'Quick task pop-ups', 'Offers a task of 5 minutes or less.'),
    sw('brixo', 'bubble_wind_down', 'Wind down pop-ups', 'Asks before your bedtime.'),
    sw('brixo', 'bubble_gym', 'Gym pop-ups', 'Asks on a gym day.'),
    sw('brixo', 'bubble_meals', 'Meal pop-ups', 'Asks about lunch and dinner.'),
    sw('brixo', 'bubble_beep', 'Bubble beep', 'Two notes when a bubble appears.', 'sound volume quiet notification'),
    open('brixo', 'mood', 'Mood lines', 'Teach him which lines you like.', '', { page: 'mood' }),
    open('brixo', 'memory', 'What he remembers', 'See it or delete it.', 'memory remember', { page: 'memory' }),
    sw('voice', 'voice', 'Voice replies', 'Voice notes you send get a spoken reply.', 'sound volume quiet'),
    row('voice', 'open', 'voice_id', 'His voice', 'Hear each one before you pick.', 'sound volume quiet', { page: 'voicepick' }),
    open('phone', 'alerts', 'Phone alerts', 'Brixo rings this phone by himself.', 'notification message headphones voice', { tool: 'alerts' }),
    open('phone', 'learn-face', 'Learn a face', 'He greets that person by name.', '', { tool: 'learn-face' }),
    open('phone', 'teach', 'Teach the wake word', 'Record yourself saying it.', 'microphone', { tool: 'teach' }),
    open('phone', 'mic-test', 'Test my mic', 'Finds the mic that hears you best.', 'microphone sound', { tool: 'mic-test' }),
    open('phone', 'face-style', 'Face style', 'Full face, or eyes only.', '', { tool: 'face-style' }),
    num('health', 'water_goal_ml', 'Water goal', 'Drinks only.', 'drink water', 500, 6000, 100, 'ml'),
    sw('health', 'water_adapt', 'More on hot and gym days', "The Water card shows the extra. A doctor's limit still caps it. Check any fluid target with your doctor.", 'drink water'),
    num('health', 'water_limit_ml', 'Fluid limit from your doctor', 'Caps the goal every day.', 'drink water', 500, 6000, 100, 'ml', { none: true }),
    num('health', 'water_glass_ml', 'Glass size', 'One tap adds this much.', 'drink water', 50, 1500, 50, 'ml'),
    row('health', 'choice', 'goal_kg_week', 'Weight goal', 'Each week. Sets your daily calories.', 'food', { options: [['0', 'Stay'], ['0.25', '−0.25 kg'], ['0.5', '−0.5 kg'], ['0.7', '−0.7 kg']] }),
    num('health', 'protein_g_per_kg', 'Protein', 'For each kg you weigh.', 'food weight', 0.5, 3.5, 0.1, 'g', { decimal: true }),
    row('health', 'time', 'bedtime', 'Bedtime', 'Used until he knows your sleep.', 'sleep'),
    num('work', 'focus_min', 'Focus block', '', 'timer', 1, 180, 5, 'min'),
    num('work', 'break_min', 'Break', '', 'timer', 1, 180, 1, 'min'),
    num('work', 'client_min', 'Client work', 'Each day.', '', 0, 600, 15, 'min'),
    num('work', 'own_min', 'Own projects', 'Each day. 0 hides it.', '', 0, 600, 15, 'min'),
    num('work', 'fun_min_day', 'Fun time', 'Each day. Reels, YouTube, whatever.', '', 5, 480, 15, 'min'),
    sw('remind', 'morning_on', 'Morning briefing', 'When your sleep arrives, or 10:30.', 'notification message'),
    row('remind', 'time', 'pick_time', 'Pick 3 for today', 'Weekdays. Used only when the morning message is off.', 'notification message'),
    sw('remind', 'nudge', 'Nudge if nothing started', 'Weekdays, once a day.', 'notification message'),
    row('remind', 'time', 'nudge_time', 'Nudge time', '', 'notification message'),
    sw('remind', 'water_nudge', 'Water nudges', 'Only when you are behind. Up to 2 a day, at 13:00 and 17:00.', 'drink notification message'),
    row('remind', 'time', 'evening_time', 'Evening update', 'From 17:00.', 'notification message'),
    row('remind', 'time', 'build_ask_time', 'Build-time check', 'If you built without a timer.', 'notification message'),
    sw('remind', 'winddown_on', 'Wind-down', '45 minutes before bed.', 'sleep notification message', '1', '0'),
    ...x,
  ]
}

// Only three things ever hide: the phone group outside the app, Phone alerts in an app without that screen, and Nudge time while the nudge is off.
export const visible = (i: Item, v: View): boolean => (i.group !== 'phone' || v.phone) && (i.tool !== 'alerts' || v.alerts) && (i.key !== 'nudge_time' || v.settings?.nudge === 'on')

// The raw value of a row, as the server holds it. Body and colour belong to look.ts.
export const valueOf = (key: Key, v: View): string => (key === 'accent' ? v.accent : key === 'body' ? v.body : String(v.settings?.[key] ?? ''))

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
// A value as its row writes it: the stepper, the summaries and the failure lines all use this.
export function show(i: Item, value: string): string {
  if (i.kind === 'switch') return value === i.on ? 'On' : 'Off'
  if (i.kind === 'choice') return i.options!.find(([v]) => v === value)?.[1] ?? value
  if (i.kind === 'swatches') return cap(value)
  if (i.kind !== 'stepper') return value
  if (value === '') return 'Not set'
  const n = Number(value)
  return `${i.unit === 'g' ? n.toFixed(Number.isInteger(Math.round(n * 100) / 10) ? 1 : 2) : value} ${i.unit}`
}

const litres = (ml: string) => (Number(ml) / 1000).toFixed(2).replace(/0$/, '')
export function summary(group: GroupId, v: View): string {
  const s = v.settings
  if (!s) return ''
  const list = (...parts: (string | false)[]) => cap(parts.filter(Boolean).join(', '))
  if (group === 'brixo') return list(`${v.accent} on ${v.body}`, s.bubbles !== 'off' && 'bubbles', 'memory')
  if (group === 'voice') return list(v.voiceName ?? false, `replies ${s.voice === 'on' ? 'on' : 'off'}`)
  if (group === 'phone') return 'Faces, wake word, mic test'
  if (group === 'health') return `Water ${litres(s.water_goal_ml)} L, protein, bed ${s.bedtime}`
  if (group === 'work') return `${s.focus_min} min focus, ${s.break_min} min break`
  if (group === 'remind') return list(s.water_nudge === 'on' && 'water nudges', `update ${s.evening_time}`)
  const extras = s.extras ?? []
  const on = extras.filter((e) => e.on).length
  if (!extras.length) return ''
  return on === extras.length ? `All ${on} on` : `${on} on, ${extras.length - on} to set up`
}

// Every word typed must appear in the label, the hint, the search words or the group name. Table order, no cap.
export function find(query: string, v: View): Item[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const names = new Map(groups().map((g) => [g.id, g.name]))
  return items(v.settings?.extras).filter((i) => {
    const text = `${i.label} ${i.hint} ${i.words} ${names.get(i.group)}`.toLowerCase()
    return visible(i, v) && words.every((w) => text.includes(w))
  })
}

// Android Back and the browser's popstate while Settings is open: the page to show now, null to close it, undefined when Settings was not open.
export const settingsPop = (open: string | null, state: unknown): string | null | undefined =>
  open === null ? undefined : ((state as { settings?: string } | null)?.settings ?? null)
// A Settings history entry that shows nothing: Settings is closed, or the entry is from before a reload.
export const deadSettings = (open: string | null, state: unknown, load: number): boolean => {
  const s = state as { settings?: string; load?: number } | null
  return !!s?.settings && (open === null || s.load !== load)
}
