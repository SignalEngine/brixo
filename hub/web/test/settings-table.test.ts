import { describe, expect, it } from 'vitest'
import { find, groups, items, show, summary, visible, type View } from '../src/settings/table'
import type { Extra, Settings } from '../src/types'

// Written out by hand on purpose: a row dropped from the table must turn this red.
const KEYS = [
  'assistant_name', 'body', 'accent', 'bubbles', 'bubble_comments', 'bubble_water', 'bubble_race', 'bubble_wind_down', 'bubble_gym', 'bubble_meals', 'bubble_beep',
  'voice', 'voice_id',
  'water_goal_ml', 'water_adapt', 'water_limit_ml', 'water_glass_ml', 'goal_kg_week', 'protein_g_per_kg', 'bedtime',
  'focus_min', 'break_min', 'client_min', 'own_min', 'fun_min_day',
  'morning_on', 'pick_time', 'nudge', 'nudge_time', 'water_nudge', 'evening_time', 'build_ask_time', 'winddown_on',
]
const EXTRAS: Extra[] = [{ id: 'lights', name: 'Lights', on: true }, { id: 'mail', name: 'Email and calendar', on: true }, { id: 'hoover', name: 'The hoover', on: false }]
const SETTINGS = {
  assistant_name: 'Brixo', bubbles: 'on', voice: 'on', voice_id: '', water_goal_ml: '2000', water_limit_ml: '', bedtime: '23:00', focus_min: '20', break_min: '5',
  nudge: 'on', nudge_time: '10:30', water_nudge: 'on', evening_time: '18:00', extras: EXTRAS,
} as unknown as Settings
const view = (o: Partial<View> = {}, s: Partial<Settings> = {}): View => ({ settings: { ...SETTINGS, ...s }, accent: 'teal', body: 'black', phone: true, alerts: true, voiceName: 'Charlie', ...o })
const ids = (q: string, v = view()) => find(q, v).map((i) => i.id)

describe('one list of settings', () => {
  it('has every old key exactly once and no unknown key', () => {
    const got = items(EXTRAS).flatMap((i) => (i.key ? [i.key as string] : []))
    expect([...got].sort()).toEqual([...KEYS].sort())
  })
  it('groups come in the planned order, and every item sits in one', () => {
    expect(groups().map((g) => g.id)).toEqual(['brixo', 'voice', 'phone', 'health', 'work', 'remind', 'extras'])
    const known = new Set(groups().map((g) => g.id))
    expect(items(EXTRAS).filter((i) => !known.has(i.group))).toEqual([])
    expect(new Set(items(EXTRAS).map((i) => i.id)).size).toBe(items(EXTRAS).length)
  })
  it('Sender rules sits right after Mail, or last when Mail is not shipped', () => {
    const extras = (e: Extra[]) => items(e).filter((i) => i.group === 'extras').map((i) => i.id)
    expect(extras(EXTRAS)).toEqual(['extra:lights', 'extra:mail', 'senders', 'extra:hoover'])
    expect(extras(EXTRAS.filter((e) => e.id !== 'mail'))).toEqual(['extra:lights', 'extra:hoover', 'senders'])
  })
  it('an extra row drops the leading "The" and carries the hint only when off', () => {
    const hoover = items(EXTRAS).find((i) => i.id === 'extra:hoover')!
    expect(hoover.label).toBe('Hoover'); expect(hoover.hint).toBe('Ask your setup AI to turn it on.')
    expect(items(EXTRAS).find((i) => i.id === 'extra:lights')!.hint).toBe('')
  })
})

describe('values as the row writes them', () => {
  const of = (id: string) => items().find((i) => i.id === id)!
  it('units, choices and empty', () => {
    expect(show(of('water_goal_ml'), '2000')).toBe('2000 ml')
    expect(show(of('water_limit_ml'), '')).toBe('Not set')
    expect(show(of('water_adapt'), 'on')).toBe('On')
    expect(show(of('winddown_on'), '0')).toBe('Off')
    expect(show(of('goal_kg_week'), '0.5')).toBe('−0.5 kg')
    expect(show(of('goal_kg_week'), '0')).toBe('Stay')
    expect(show(of('bedtime'), '23:00')).toBe('23:00')
    expect(show(of('protein_g_per_kg'), '2')).toBe('2.0 g')
    expect(show(of('protein_g_per_kg'), '1.65')).toBe('1.65 g')
    expect(show(of('focus_min'), '20')).toBe('20 min')
    expect(show(of('assistant_name'), 'Max')).toBe('Max')
  })
})

describe('summaries', () => {
  it('the planned wording', () => {
    expect(groups().map((g) => summary(g.id, view()))).toEqual([
      'Teal on black, bubbles, memory', 'Charlie, replies on', 'Faces, wake word, mic test', 'Water 2.0 L, protein, bed 23:00',
      '20 min focus, 5 min break', 'Water nudges, update 18:00', '2 on, 1 to set up',
    ])
  })
  it('an item that is off drops out; voice still says which', () => {
    expect(summary('brixo', view({}, { bubbles: 'off' }))).toBe('Teal on black, memory')
    expect(summary('remind', view({}, { water_nudge: 'off' }))).toBe('Update 18:00')
    expect(summary('voice', view({ voiceName: undefined }, { voice: 'off' }))).toBe('Replies off')
    expect(summary('health', view({}, { water_goal_ml: '2250' }))).toBe('Water 2.25 L, protein, bed 23:00')
    expect(summary('extras', view({}, { extras: EXTRAS.map((e) => ({ ...e, on: true })) }))).toBe('All 3 on')
  })
  it('nothing is made up before the values arrive', () => {
    expect(groups().map((g) => summary(g.id, view({ settings: null })))).toEqual(['', '', '', '', '', '', ''])
  })
})

describe('search', () => {
  it('"drink" finds the water settings through its everyday word', () => {
    expect(ids('drink')).toEqual(expect.arrayContaining(['water_goal_ml', 'water_glass_ml', 'water_nudge']))
  })
  it('"colour" and "color" find the colour swatches', () => {
    expect(ids('colour')).toContain('accent'); expect(ids('COLOR')).toContain('accent')
  })
  it('"water" keeps table order, and every word must match', () => {
    expect(ids('water')).toEqual(['bubble_water', 'water_goal_ml', 'water_adapt', 'water_limit_ml', 'water_glass_ml', 'water_nudge'])
    expect(ids('water glass')).toEqual(['water_glass_ml'])
  })
  it('the other everyday words each find something', () => {
    for (const w of ['sound', 'volume', 'quiet', 'notification', 'message', 'sleep', 'food', 'weight', 'timer', 'remember', 'microphone', 'email']) expect(ids(w), w).not.toEqual([])
  })
  it('an empty box and a word nobody has give no result', () => {
    expect(ids('')).toEqual([]); expect(ids('   ')).toEqual([]); expect(ids('zebra')).toEqual([])
  })
  it('hidden rows are not found: no phone tools outside the app, no nudge time with nudge off', () => {
    expect(ids('microphone')).toContain('mic-test')
    expect(ids('microphone', view({ phone: false }))).toEqual([])
    expect(ids('nudge time')).toContain('nudge_time')
    expect(ids('nudge time', view({}, { nudge: 'off' }))).not.toContain('nudge_time')
    expect(items().filter((i) => i.group === 'phone' && visible(i, view({ phone: false })))).toEqual([])
    expect(items().filter((i) => i.group === 'phone').map((i) => i.tool)).toEqual(['alerts', 'learn-face', 'teach', 'mic-test', 'face-style'])
  })
  it('the phone alerts row shows only in an app that has the screen: not in an old app, not in a browser', () => {
    expect(ids('rings')).toEqual(['alerts'])
    expect(ids('rings', view({ alerts: false }))).toEqual([])
    expect(ids('rings', view({ phone: false, alerts: false }))).toEqual([])
    expect(items().find((i) => i.group === 'phone')!.label).toBe('Phone alerts')
  })
})

describe('desk bubble switches', () => {
  const rows = items().filter((i) => String(i.key).startsWith('bubble'))
  it('one switch per server key, after the remarks row', () => { expect(rows.map((i) => i.key)).toEqual(['bubbles', 'bubble_comments', 'bubble_water', 'bubble_race', 'bubble_wind_down', 'bubble_gym', 'bubble_meals', 'bubble_beep']); expect(rows.every((i) => i.kind === 'switch')).toBe(true) })
  it('no Jarvis or Lily in the labels or hints', () => { expect(rows.flatMap((i) => [i.label, i.hint]).join(' ')).not.toMatch(/jarvis|lily/i) })
})
