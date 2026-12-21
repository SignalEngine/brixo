import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { OPENERS } from '../src/clips.js'
import { openDb } from '../src/db.js'
import { createPhraseTable, createPrepare, lampsChanged } from '../src/instant.js'
import type { Card, QuickHit } from '../src/deskCards.js'
import type { InstantAction, TurnJev } from '../src/talk-jev.js'

const OFF: InstantAction = { type: 'lights', on: false, name: null, brightness: null, colour: null }
const setup = (jev: (w: string) => TurnJev | null, over: Partial<Parameters<typeof createPrepare>[0]> = {}) => {
  const db = openDb(':memory:')
  const phrases = createPhraseTable(db)
  const run = vi.fn(async () => ({ ok: true, reply: 'All lights off.' }))
  const logs: Record<string, unknown>[] = []
  const turns: [string, string | null][] = []
  const turn = vi.fn(async (w: string) => jev(w))
  const prepare = createPrepare({
    jev: { turn }, jevOn: true, lamps: () => ['Desk', 'Bedroom'], rooms: () => ['Kitchen', 'Hall'], phrases, run,
    log: (r) => logs.push(r), onTurn: (w, route) => turns.push([w, route]), ...over,
  })
  return { prepare, run, logs, turns, turn, phrases }
}
const jevSays = (route: 'command' | 'other', action: InstantAction | null, p = 0.97, group: 'command' | 'search' | 'thinking' = 'command', aside = 0) => (): TurnJev => ({ route, group, action, p, aside, close: 0, feel: null })

describe('createPrepare', () => {
  it('passes close and feel through on slow, instant and follow-up turns', async () => {
    const feel = { pick: 'happy', p: 0.9 }
    const slow = setup(() => ({ ...jevSays('other', null)(), close: 0.9, feel }))
    expect(await slow.prepare('cheers')).toMatchObject({ instant: null, close: 0.9, feel })
    const fast = setup(() => ({ ...jevSays('command', OFF)(), close: 0.1, feel }))
    const p = await fast.prepare('Lights out.')
    expect(p.instant).not.toBeNull(); expect(p).toMatchObject({ close: 0.1, feel })
    expect(await slow.prepare('thanks a lot', undefined, undefined, true)).toMatchObject({ close: 0.9, feel })
  })
  it('a weather question with a fresh local forecast → said at once: no opener, no Jev, no device', async () => {
    const weather = vi.fn((n: string) => (n.includes('weather') ? 'Tomorrow: light rain, 9 to 12 degrees.' : null))
    const t = setup(jevSays('other', null), { weather })
    const p = await t.prepare("Hey Jarvis, what's the weather tomorrow?")
    expect(p.opener).toBe('')
    expect(await p.instant!.done).toEqual({ ok: true, line: 'Tomorrow: light rain, 9 to 12 degrees.' })
    expect(t.turn).not.toHaveBeenCalled()
    expect(t.run).not.toHaveBeenCalled()
    expect(t.logs).toEqual([{ lane: 'weather', route: null, jev: 'skipped', veto: false }])
    expect(t.turns).toEqual([["Hey Jarvis, what's the weather tomorrow?", null]])
    const q = await t.prepare('Lights out.') // no weather line: the normal path
    expect(q.opener).not.toBe('')
    expect(t.turn).toHaveBeenCalledTimes(1)
  })
  it('"lights out" → instant lights off, the device runs, nothing else is asked', async () => {
    const t = setup(jevSays('command', OFF))
    const p = await t.prepare('Lights out.')
    expect(p.instant?.action).toEqual(OFF)
    expect(await p.instant!.done).toEqual({ ok: true, line: 'All lights off.' })
    expect(t.run).toHaveBeenCalledTimes(1)
    expect(t.logs).toEqual([{ lane: 'instant', route: 'command', jev: 'ok', veto: false }])
  })
  it('mayRun false (turn dead or voice cap spent): the device never runs, logged as stopped', async () => {
    const t = setup(jevSays('command', OFF))
    const p = await t.prepare('Lights out.', undefined, () => false)
    expect(p.instant).toBeNull()
    expect(t.run).not.toHaveBeenCalled()
    expect(t.logs[0]).toMatchObject({ lane: 'slow', stopped: true })
  })
  it('"don\'t turn the lights off" → vetoed: Jev still routes, but no device call', async () => {
    const t = setup(jevSays('command', OFF))
    const p = await t.prepare("Don't turn the lights off")
    expect(p.instant).toBeNull()
    expect(t.run).not.toHaveBeenCalled()
    expect(t.logs[0]).toMatchObject({ lane: 'slow', veto: true, route: 'command' })
  })
  it('a bare question mark alone vetoes the action ("lights off?")', async () => {
    const t = setup(jevSays('command', OFF))
    expect((await t.prepare('Lights off?')).instant).toBeNull()
    expect(t.run).not.toHaveBeenCalled()
  })
  it('a phrase the veto catches is never read from the table', async () => {
    const t = setup(jevSays('other', null))
    for (let i = 0; i < 2; i++) t.phrases.learn("don't turn the lights off", OFF, true)
    expect((await t.prepare("don't turn the lights off")).instant).toBeNull()
    expect(t.run).not.toHaveBeenCalled()
  })
  it('"log two eggs" → slow, route command (Sonnet), opener from the group', async () => {
    const t = setup(jevSays('command', null))
    const p = await t.prepare('log two eggs')
    expect(p.instant).toBeNull()
    expect(OPENERS.command).toContain(p.opener)
    expect(t.turns).toEqual([['log two eggs', 'command']])
  })
  it('"what\'s on tomorrow" → slow, route other, thinking opener', async () => {
    const t = setup(jevSays('other', null, 0.97, 'thinking'))
    const p = await t.prepare("what's on tomorrow")
    expect(p.instant).toBeNull()
    expect(OPENERS.thinking).toContain(p.opener)
    expect(t.turns).toEqual([["what's on tomorrow", 'other']])
  })
  it('"turn the lights off in the kitchen please" → Jev says all lamps, but "kitchen" is unexplained: slow, never all lamps', async () => {
    const t = setup(jevSays('command', OFF))
    expect((await t.prepare('turn the lights off in the kitchen please')).instant).toBeNull()
    expect(t.run).not.toHaveBeenCalled()
  })
  it('Jev unsure (p below the line) → slow', async () => {
    const t = setup(jevSays('command', OFF, 0.6))
    expect((await t.prepare('lights out')).instant).toBeNull()
  })
  it('Jev down → slow, command opener, logged as a failure (Review Focus 4)', async () => {
    const t = setup(() => null)
    const p = await t.prepare('lights out')
    expect(p.instant).toBeNull()
    expect(OPENERS.command).toContain(p.opener)
    expect(t.logs[0]).toMatchObject({ lane: 'slow', route: null, jev: 'error' })
    expect(t.turns).toEqual([['lights out', null]])
  })
  it('no Jev key → jev skipped in the log, slow path', async () => {
    const t = setup(() => null, { jevOn: false })
    await t.prepare('lights out')
    expect(t.turn).not.toHaveBeenCalled()
    expect(t.logs[0]).toMatchObject({ jev: 'skipped', lane: 'slow' })
  })
  it('a Jev that ran out of time is logged as a timeout', async () => {
    let clock = 0
    const t = setup(() => { clock += 400; return null }, { now: () => clock })
    await t.prepare('lights out')
    expect(t.logs[0]).toMatchObject({ jev: 'timeout' })
  })
  it('a learned phrase runs from the table with no Jev call', async () => {
    const t = setup(jevSays('other', null))
    for (let i = 0; i < 2; i++) t.phrases.learn('goodnight', OFF, true)
    const p = await t.prepare('Goodnight.')
    expect(p.instant?.action).toEqual(OFF)
    expect(t.turn).not.toHaveBeenCalled()
    expect(t.logs[0]).toMatchObject({ lane: 'table', jev: 'skipped' })
  })
  it('a table phrase whose device fails goes back to unlearned', async () => {
    const t = setup(jevSays('other', null), { run: async () => ({ ok: false, reply: "Couldn't reach the lights." }) })
    for (let i = 0; i < 2; i++) t.phrases.learn('goodnight', OFF, true)
    const p = await t.prepare('goodnight')
    await p.instant!.done
    expect(t.phrases.get('goodnight')).toBeNull()
  })
  it('the opener is never the same twice in a row', async () => {
    const t = setup(jevSays('command', null), { rand: () => 0 })
    let prev = ''
    for (let i = 0; i < 10; i++) { const o = (await t.prepare('log two eggs')).opener; expect(o).not.toBe(prev); prev = o }
  })
})

describe('follow-up aside (talking to someone else)', () => {
  it('a follow-up Jev is sure was said to a person → aside: no opener, no device, Jev asked once, words never logged', async () => {
    const t = setup(jevSays('command', OFF, 0.97, 'command', 0.9))
    t.phrases.learn('lights out', OFF, true); t.phrases.learn('lights out', OFF, true); t.phrases.learn('lights out', OFF, true)
    const p = await t.prepare('Lights out.', undefined, () => true, true)
    expect(p).toEqual({ opener: '', instant: null, aside: true })
    expect(t.run).not.toHaveBeenCalled()
    expect(t.turn).toHaveBeenCalledTimes(1)
    expect(t.logs).toEqual([{ lane: 'aside', p: 0.9 }])
    expect(t.turns).toEqual([['Lights out.', null]])
  })
  it('aside 0.79 on a follow-up → the normal path, with no second Jev call', async () => {
    const t = setup(jevSays('command', OFF, 0.97, 'command', 0.79))
    const p = await t.prepare('Lights out.', undefined, () => true, true)
    expect(p.aside).toBeUndefined()
    expect(p.instant?.action).toEqual(OFF)
    expect(t.turn).toHaveBeenCalledTimes(1)
    expect(t.logs).toEqual([{ lane: 'instant', route: 'command', jev: 'ok', veto: false }])
  })
  it('not a follow-up → never an aside, even at 0.99', async () => {
    const t = setup(jevSays('command', OFF, 0.97, 'command', 0.99))
    const p = await t.prepare('Lights out.')
    expect(p.aside).toBeUndefined()
    expect(p.instant?.action).toEqual(OFF)
  })
  it('Jev down on a follow-up → the turn runs as today (slow path, one call)', async () => {
    const t = setup(() => null)
    const p = await t.prepare('Log two eggs', undefined, () => true, true)
    expect(p.aside).toBeUndefined()
    expect(p.opener).not.toBe('')
    expect(t.turn).toHaveBeenCalledTimes(1)
  })
  it('aimOnly (a held timer/look line) → only the aside question: no table, no weather, no run', async () => {
    const weather = vi.fn(() => 'Dry, 10 degrees.')
    const t = setup(jevSays('command', OFF, 0.97, 'command', 0.1), { weather })
    t.phrases.learn('lights out', OFF, true); t.phrases.learn('lights out', OFF, true); t.phrases.learn('lights out', OFF, true)
    const p = await t.prepare('Lights out.', undefined, () => true, true, true)
    expect(p).toEqual({ opener: '', instant: null })
    expect(t.run).not.toHaveBeenCalled()
    expect(weather).not.toHaveBeenCalled()
    expect(t.turn).toHaveBeenCalledTimes(1)
  })
  it('a follow-up weather question that is not an aside is still said from the forecast', async () => {
    const weather = vi.fn((n: string) => (n.includes('weather') ? 'Dry, 10 degrees.' : null))
    const t = setup(jevSays('other', null, 0.97, 'thinking', 0.1), { weather })
    const p = await t.prepare("what's the weather", undefined, () => true, true)
    expect(await p.instant!.done).toEqual({ ok: true, line: 'Dry, 10 degrees.' })
    expect(t.turn).toHaveBeenCalledTimes(1)
  })
})

describe('table rows for gone lamps (review-gate)', () => {
  it('a saved lamp that no longer exists is not run from the table', async () => {
    const t = setup(jevSays('other', null))
    for (let i = 0; i < 2; i++) t.phrases.learn('study off', { ...OFF, name: 'Study' }, true)
    const p = await t.prepare('study off')
    expect(p.instant).toBeNull()
  })
})

describe('lampsChanged', () => {
  const fill = (t: ReturnType<typeof setup>) => { for (let i = 0; i < 2; i++) { t.phrases.learn('desk off', { ...OFF, name: 'Desk' }, true); t.phrases.learn('lights out', OFF, true) } }
  it('a renamed lamp clears the rows that named the old name; all-lamps rows stay', () => {
    const t = setup(jevSays('other', null)); fill(t)
    lampsChanged(['Desk', 'Bedroom'], ['Study', 'Bedroom'], t.phrases)
    expect(t.phrases.get('desk off')).toBeNull()
    expect(t.phrases.get('lights out')).toEqual(OFF)
  })
  it('a rename keeps the rows of lamps that did not change', () => {
    const t = setup(jevSays('other', null)); fill(t)
    for (let i = 0; i < 2; i++) t.phrases.learn('bedroom off', { ...OFF, name: 'Bedroom' }, true)
    lampsChanged(['Desk', 'Bedroom'], ['Study', 'Bedroom'], t.phrases)
    expect(t.phrases.get('desk off')).toBeNull()
    expect(t.phrases.get('bedroom off')).toMatchObject({ name: 'Bedroom' })
  })
  it('the same lamps, or the first look, change nothing', () => {
    const t = setup(jevSays('other', null)); fill(t)
    lampsChanged(['Desk', 'Bedroom'], ['bedroom', 'desk'], t.phrases)
    lampsChanged([], ['Desk'], t.phrases)
    expect(t.phrases.get('desk off')).toMatchObject({ name: 'Desk' })
  })
})

describe('quick cards', () => {
  const STUB: Card = { kind: 'app', app: 'spa', state: 'ok', heading: 'Spa', lines: ['6 in the spa.'], data: { spa: null } }
  const quick = (apps: Record<string, QuickHit> = { 'how many in the spa': { app: 'spa' }, spa: { app: 'spa' }, weather: { app: 'water' } }) => ({
    match: vi.fn((norm: string): QuickHit | null => apps[norm] ?? null),
    build: vi.fn((hit: QuickHit) => ({ card: { ...STUB, app: hit.app }, line: '6 in the spa.' })),
  })
  const withCard = (app: 'tasks' | 'spa', p: number, route: 'command' | 'other' = 'other', action: InstantAction | null = null) => (): TurnJev => ({ route, group: 'thinking', action, p: 0.97, aside: 0, close: 0, feel: null, card: { app, p } })

  it('"how many in the spa?" → a card turn from the list: no Jev, no device, only lane/kind/via logged', async () => {
    const q = quick(), t = setup(jevSays('other', null), { quick: q })
    const p = await t.prepare('How many in the spa?')
    expect(p.opener).toBe('')
    expect(p.instant?.kind).toBe('card')
    expect(p.instant?.card).toMatchObject({ kind: 'app', app: 'spa' })
    expect(await p.instant!.done).toEqual({ ok: true, line: '6 in the spa.' })
    expect(t.turn).not.toHaveBeenCalled()
    expect(t.run).not.toHaveBeenCalled()
    expect(t.logs).toEqual([{ lane: 'card', kind: 'spa', via: 'list' }])
    expect(t.turns).toEqual([['How many in the spa?', null]])
  })
  it('weather still wins over the list when both would match', async () => {
    const q = quick(), t = setup(jevSays('other', null), { quick: q, weather: () => 'Dry, 10 degrees.' })
    const p = await t.prepare('weather')
    expect(p.instant?.kind).toBe('weather')
    expect(q.match).not.toHaveBeenCalled()
  })
  it('a follow-up: Jev is asked first; said to a person → dropped, the list is not read', async () => {
    const q = quick(), t = setup(jevSays('other', null, 0.97, 'thinking', 0.9), { quick: q })
    const p = await t.prepare('spa?', undefined, () => true, true)
    expect(p).toEqual({ opener: '', instant: null, aside: true })
    expect(t.turn).toHaveBeenCalledTimes(1)
    expect(q.match).not.toHaveBeenCalled()
  })
  it('a follow-up said to Jarvis → the card, with no second Jev call', async () => {
    const q = quick(), t = setup(jevSays('other', null, 0.97, 'thinking', 0.1), { quick: q })
    const p = await t.prepare('spa?', undefined, () => true, true)
    expect(p.instant?.kind).toBe('card')
    expect(t.turn).toHaveBeenCalledTimes(1)
    expect(t.logs).toEqual([{ lane: 'card', kind: 'spa', via: 'list' }])
  })
  it('mayRun false (voice cap spent) → no card turn, nothing built (so no daily is ticked), logged as stopped', async () => {
    const q = quick(), t = setup(jevSays('other', null), { quick: q })
    const p = await t.prepare('spa', undefined, () => false)
    expect(p).toEqual({ opener: '', instant: null })
    expect(q.build).not.toHaveBeenCalled()
    expect(t.logs).toEqual([{ lane: 'card', kind: 'spa', via: 'list', stopped: true }])
  })
  it('a card builder that throws → the normal slow path: Jev asked, an opener', async () => {
    const q = quick(); q.build.mockImplementation(() => { throw new Error('db') })
    const t = setup(jevSays('other', null, 0.97, 'thinking'), { quick: q })
    const p = await t.prepare('spa')
    expect(p.instant).toBeNull()
    expect(p.opener).not.toBe('')
    expect(t.turn).toHaveBeenCalledTimes(1)
    expect(t.logs).toEqual([{ lane: 'slow', route: 'other', jev: 'ok', veto: false }])
  })

  it('"Hey Jarvis, clean." alone never starts the hoover, even when Jev says so (misheard 2026-11-22)', async () => {
    const t = setup(jevSays('command', { type: 'hoover_start' }), { quick: quick() })
    const p = await t.prepare('Hey Jarvis, clean.')
    expect(p.instant ?? null).toBeNull()
    expect(t.run).not.toHaveBeenCalled()
  })
  it.each(['hoover', 'Hey Jarvis, hoover.', 'release dusty'])('"%s" alone → a whole clean from the words: no Jev', async (words) => {
    const t = setup(jevSays('other', null), { quick: quick() })
    const p = await t.prepare(words)
    expect(p.instant?.action).toEqual({ type: 'hoover_start' })
    expect(t.run).toHaveBeenCalledWith({ type: 'hoover_start' })
    expect(t.turn).not.toHaveBeenCalled()
    expect(t.logs).toEqual([{ lane: 'words', route: null, jev: 'skipped', veto: false }])
  })
  it('the whole-clean words work with no quick dep too', async () => {
    const t = setup(jevSays('other', null))
    expect((await t.prepare('hoover')).instant?.action).toEqual({ type: 'hoover_start' })
  })
  it('"Hoover?" is vetoed: no clean', async () => {
    const t = setup(jevSays('other', null), { quick: quick() })
    const p = await t.prepare('Hoover?')
    expect(p.instant).toBeNull()
    expect(t.run).not.toHaveBeenCalled()
  })
  it('"clean the kitchen" is not a whole clean: it goes to Jev as before', async () => {
    const KITCHEN: InstantAction = { type: 'hoover_clean', rooms: ['Kitchen'] }
    const t = setup(jevSays('command', KITCHEN), { quick: quick() })
    const p = await t.prepare('clean the kitchen')
    expect(t.turn).toHaveBeenCalledTimes(1)
    expect(p.instant?.action).toEqual(KITCHEN)
    expect(t.logs[0]).toMatchObject({ lane: 'instant' })
  })
  it('a learned table row for "hoover" is not used, and a failed whole clean does not touch it', async () => {
    const DOCK: InstantAction = { type: 'hoover_dock' }
    const t = setup(jevSays('other', null), { quick: quick() })
    t.phrases.learn('hoover', DOCK, true); t.phrases.learn('hoover', DOCK, true)
    expect(t.phrases.get('hoover')).toEqual(DOCK)
    await t.prepare('hoover')
    expect(t.run).toHaveBeenCalledTimes(1)
    expect(t.run).toHaveBeenCalledWith({ type: 'hoover_start' })
    expect(t.phrases.get('hoover')).toEqual(DOCK)
  })
  it('mayRun false on a whole clean: no device, logged as stopped', async () => {
    const t = setup(jevSays('other', null))
    const p = await t.prepare('hoover', undefined, () => false)
    expect(p.instant).toBeNull(); expect(t.run).not.toHaveBeenCalled()
    expect(t.logs[0]).toMatchObject({ lane: 'slow', stopped: true })
  })

  it('Jev card: route other, no action, sure in both orders → a card turn, via jev', async () => {
    const q = quick(), t = setup(withCard('tasks', 0.95), { quick: q })
    const p = await t.prepare('what have I got on my plate')
    expect(p.instant?.kind).toBe('card')
    expect(q.build).toHaveBeenCalledWith({ app: 'tasks' })
    expect(t.logs).toEqual([{ lane: 'card', kind: 'tasks', via: 'jev' }])
    expect(t.turns).toEqual([['what have I got on my plate', null]])
  })
  it('Jev card below the line (0.85) → slow', async () => {
    const q = quick(), t = setup(withCard('tasks', 0.85), { quick: q })
    const p = await t.prepare('what have I got on my plate')
    expect(p.instant).toBeNull(); expect(q.build).not.toHaveBeenCalled()
    expect(t.logs[0]).toMatchObject({ lane: 'slow' })
  })
  it('cardMinP moves the line', async () => {
    const q = quick(), t = setup(withCard('tasks', 0.95), { quick: q, cardMinP: 0.97 })
    expect((await t.prepare('what have I got on my plate')).instant).toBeNull()
  })
  it('Jev card on a command route → slow', async () => {
    const q = quick(), t = setup(withCard('tasks', 0.95, 'command'), { quick: q })
    expect((await t.prepare('add towels to my tasks')).instant).toBeNull()
    expect(q.build).not.toHaveBeenCalled()
  })
  it('Jev gives an action too → the action runs, no card', async () => {
    const q = quick(), t = setup(withCard('tasks', 0.95, 'other', OFF), { quick: q })
    const p = await t.prepare('Lights out.')
    expect(p.instant?.action).toEqual(OFF); expect(p.instant?.kind).toBeUndefined()
    expect(q.build).not.toHaveBeenCalled()
  })
  it('"don\'t show me my tasks" with a Jev card pick → slow (cardVeto)', async () => {
    const q = quick(), t = setup(withCard('tasks', 0.99), { quick: q })
    const p = await t.prepare("don't show me my tasks")
    expect(p.instant).toBeNull(); expect(q.build).not.toHaveBeenCalled()
  })
  it('no quick dep: a Jev card pick changes nothing', async () => {
    const t = setup(withCard('tasks', 0.99))
    expect((await t.prepare('what have I got on my plate')).instant).toBeNull()
  })
})

type LaneFixture = { shop: { text: string; items: string[] }[]; cal: { text: string; day: 'today' | 'tomorrow' }[]; near: { text: string; expect: string }[] }
const laneFixture = JSON.parse(readFileSync(new URL('./fixtures/fast-lane-labelled.json', import.meta.url), 'utf8')) as LaneFixture

describe('fast lanes: shopping add and the calendar card', () => {
  const SHOP: Card = { kind: 'app', app: 'shopping', state: 'ok', heading: 'Shopping', lines: ['Shopping: added milk.'], data: { items: [] } }
  const CAL: Card = { kind: 'calendar', state: 'ok', heading: 'Tomorrow', lines: ['09:30 Dentist'] }
  const shop = () => vi.fn((_items: string[]) => ({ card: SHOP, line: 'Shopping: added milk.' }))
  const calendar = () => vi.fn(async (_day: 'today' | 'tomorrow') => ({ card: CAL, line: '1 thing tomorrow.' }))
  const other = jevSays('other', null, 0.97, 'thinking')

  it('shopping add: by code, the shopping card, no Jev', async () => {
    const s = shop(), t = setup(other, { shop: s, shopKnown: (i: string) => ['onion powder', 'milk'].includes(i) })
    const words = 'add milk and bread to my shopping list'
    const p = await t.prepare(words)
    expect(s).toHaveBeenCalledWith(['milk', 'bread'])
    expect(p.opener).toBe(''); expect(p.instant!.kind).toBe('card'); expect(p.instant!.card).toBe(SHOP); expect(p.instant!.later).toBeUndefined()
    expect(await p.instant!.done).toEqual({ ok: true, line: 'Shopping: added milk.' })
    expect(t.turn).not.toHaveBeenCalled(); expect(t.run).not.toHaveBeenCalled()
    expect(t.logs).toEqual([{ lane: 'shop', n: 2 }]); expect(t.turns).toEqual([[words, null]])
  })
  it('a vetoed add is slow', async () => {
    const s = shop(), t = setup(other, { shop: s, shopKnown: (i: string) => ['onion powder', 'milk'].includes(i) })
    const p = await t.prepare("add milk to the shopping list if we're out")
    expect(s).not.toHaveBeenCalled(); expect(p.instant).toBeNull(); expect(t.logs[0]).toMatchObject({ lane: 'slow', veto: true })
  })
  it('shopping add with the voice cap spent: nothing is added', async () => {
    const s = shop(), t = setup(other, { shop: s, shopKnown: (i: string) => ['onion powder', 'milk'].includes(i) })
    const p = await t.prepare('add milk to the shopping list', undefined, () => false)
    expect(s).not.toHaveBeenCalled(); expect(p).toEqual({ opener: '', instant: null }); expect(t.logs).toEqual([{ lane: 'shop', n: 1, stopped: true }])
  })
  it('an add is marked as added; a card he asked to see is not', async () => {
    const add = await setup(other, { shop: shop() }).prepare('Add milk to the shopping list')
    expect(add.instant).toMatchObject({ kind: 'card', added: true })
    const see = await setup(other, { shop: shop(), quick: { match: () => ({ app: 'shopping' }), build: () => ({ card: SHOP, line: 'Your list.' }) } }).prepare('shopping list')
    expect(see.instant).toMatchObject({ kind: 'card' })
    expect(see.instant).not.toHaveProperty('added')
  })
  it('shop throws: the normal slow path', async () => {
    const t = setup(other, { shop: () => { throw new Error('db') } })
    const p = await t.prepare('add milk to the shopping list')
    expect(p.instant).toBeNull(); expect(p.opener).not.toBe(''); expect(t.turn).toHaveBeenCalledTimes(1); expect(t.logs[0]).toMatchObject({ lane: 'slow' })
  })
  it('no shop dep: slow', async () => {
    expect((await setup(other).prepare('add milk to the shopping list')).instant).toBeNull()
  })
  it('a follow-up said to a person is dropped, never added', async () => {
    const s = shop(), t = setup(jevSays('other', null, 0.97, 'thinking', 0.9), { shop: s })
    expect(await t.prepare('milk to the shopping list.', undefined, () => true, true)).toEqual({ opener: '', instant: null, aside: true })
    expect(s).not.toHaveBeenCalled()
  })
  it('the existing shopping card ask is not an add', async () => {
    const s = shop()
    const quick = { match: (n: string) => (n === "what's on the shopping list" ? { app: 'shopping' as const } : null), build: () => ({ card: SHOP, line: 'x' }) }
    const t = setup(other, { shop: s, quick })
    await t.prepare("what's on the shopping list")
    expect(t.logs).toEqual([{ lane: 'card', kind: 'shopping', via: 'list' }]); expect(s).not.toHaveBeenCalled()
  })

  it('calendar: the loading card at once, then the final card and the line', async () => {
    const c = calendar(), t = setup(other, { calendar: c })
    const words = "what's on my calendar tomorrow"
    const p = await t.prepare(words)
    expect(c).toHaveBeenCalledWith('tomorrow')
    expect(p.instant!.kind).toBe('card')
    expect(p.instant!.card).toEqual({ kind: 'calendar', state: 'loading', heading: 'Tomorrow', lines: [] })
    expect(await p.instant!.later).toBe(CAL)
    expect(await p.instant!.done).toEqual({ ok: true, line: '1 thing tomorrow.' })
    expect(t.turn).not.toHaveBeenCalled()
    expect(t.logs).toEqual([{ lane: 'card', kind: 'calendar', day: 'tomorrow', via: 'list' }]); expect(t.turns).toEqual([[words, null]])
  })
  it('"Tell me about my day." asks for today', async () => {
    const c = calendar(), t = setup(other, { calendar: c })
    const p = await t.prepare('Tell me about my day.')
    expect(c).toHaveBeenCalledWith('today'); expect(p.instant!.card).toMatchObject({ state: 'loading', heading: 'Today' })
  })
  it('calendar throws: the error card and the fail line', async () => {
    const t = setup(other, { calendar: async () => { throw new Error('boom') } })
    const p = await t.prepare('tell me about my day')
    expect(await p.instant!.later).toEqual({ kind: 'calendar', state: 'error', heading: 'Today', lines: ['Calendar not connected'] })
    expect(await p.instant!.done).toEqual({ ok: false, line: "I couldn't get your calendar." })
  })
  it('a slow calendar: early settles after calWaitMs', async () => {
    const t = setup(other, { calendar: () => new Promise(() => {}), calWaitMs: 5 })
    const p = await t.prepare('tell me about my day')
    expect(await p.instant!.early).toBe('slow')
  })
  it('push to talk (desk false): the calendar stays on the model', async () => {
    const c = calendar(), t = setup(other, { calendar: c })
    const p = await t.prepare("what's on my calendar tomorrow", undefined, () => true, false, false, false)
    expect(c).not.toHaveBeenCalled(); expect(p.instant).toBeNull(); expect(t.turn).toHaveBeenCalledTimes(1)
  })
  it('calendar with the voice cap spent: nothing fetched', async () => {
    const c = calendar(), t = setup(other, { calendar: c })
    await t.prepare("what's on my calendar tomorrow", undefined, () => false)
    expect(c).not.toHaveBeenCalled(); expect(t.logs).toEqual([{ lane: 'card', kind: 'calendar', day: 'tomorrow', via: 'list', stopped: true }])
  })
  it('weather wins over the calendar', async () => {
    const c = calendar(), t = setup(other, { calendar: c, weather: () => 'Dry, 10 degrees.' })
    const p = await t.prepare("what's on tomorrow")
    expect(p.instant!.kind).toBe('weather'); expect(c).not.toHaveBeenCalled()
  })

  it.each(laneFixture.near.filter((r) => r.expect === 'slow'))('near-miss stays slow: $text', async (row) => {
    const s = shop(), c = calendar(), t = setup(other, { shop: s, calendar: c })
    const p = await t.prepare(row.text)
    expect(p.instant).toBeNull(); expect(s).not.toHaveBeenCalled(); expect(c).not.toHaveBeenCalled()
  })
  it.each(laneFixture.shop)('shop row: $text', async (row) => {
    const s = shop(), t = setup(other, { shop: s, shopKnown: (i: string) => ['onion powder', 'milk'].includes(i) })
    await t.prepare(row.text)
    expect(s).toHaveBeenCalledWith(row.items)
  })
  it.each(laneFixture.cal)('cal row: $text', async (row) => {
    const c = calendar(), t = setup(other, { calendar: c })
    await t.prepare(row.text)
    expect(c).toHaveBeenCalledWith(row.day)
  })
})

describe('fast shopping add: a verb-less line with a new item goes slow (review P2)', () => {
  it('"Scrap the milk on the shopping list" never adds a row', async () => {
    const s = vi.fn((_items: string[]) => ({ card: { kind: 'reply', state: 'ok', heading: '', lines: [] } as Card, line: 'x' }))
    const t = setup(jevSays('other', null, 0.97, 'thinking'), { shop: s, shopKnown: (i: string) => i === 'milk' })
    const p = await t.prepare('Scrap the milk on the shopping list.')
    expect(s).not.toHaveBeenCalled()
    expect(p.instant).toBeNull()
  })
})
