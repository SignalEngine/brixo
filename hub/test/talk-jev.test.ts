import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTalkJev, LAPTOP_APPS } from '../src/talk-jev.js'
import { createPrepare, createPhraseTable } from '../src/instant.js'
import { openDb } from '../src/db.js'

type Q = { type: string; criteria: Record<string, string> }
const LAMPS = ['Desk', 'Bedroom']
const ROOMS = ['Kitchen', 'Hall']

// A fake Jev: picks the options `pick` names (by question key prefix), 0.97 on the pick, the rest shared.
function jevFetch(pick: Record<string, string>, calls: { body: any }[] = []) {
  return vi.fn(async (_url: unknown, init: any) => {
    const body = JSON.parse(init.body)
    calls.push({ body })
    const answers: Record<string, unknown> = {}
    for (const [k, q] of Object.entries(body.questions as Record<string, Q>)) {
      const want = pick[k] ?? pick[k.replace(/[AB]$/, '')]
      const keys = Object.keys(q.criteria)
      const hit = keys.includes(want) ? want : keys[0]
      answers[k] = { probabilities: Object.fromEntries(keys.map((o) => [o, o === hit ? 0.97 : 0.03 / (keys.length - 1)])) }
    }
    return new Response(JSON.stringify({ answers }), { status: 200 })
  }) as unknown as typeof fetch
}
afterEach(() => vi.useRealTimers())

describe('createTalkJev', () => {
  it('an answer that is not an own member of the options sent gives no action ("constructor" is not a kind)', async () => {
    const base = jevFetch({ route: 'command', group: 'command', kind: 'lights_set', lamp: 'Desk', colour: 'blue' })
    const swap = (field: string, label: string) => (async (u: unknown, init: any) => {
      const j = await (await (base as any)(u, init)).json()
      for (const ab of ['A', 'B']) j.answers[field + ab] = { probabilities: { [label]: 0.97, none: 0.03 } }
      return new Response(JSON.stringify(j), { status: 200 })
    }) as unknown as typeof fetch
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect((await createTalkJev('k', base).turn('Turn the desk lamp blue.', LAMPS, ROOMS))!.action).toMatchObject({ type: 'lights', name: 'Desk', colour: 'blue' })
      for (const [field, label] of [['kind', 'constructor'], ['lamp', 'toString'], ['colour', 'hasOwnProperty'], ['feel', '__proto__']]) {
        const r = await createTalkJev('k', swap(field, label)).turn('Turn the desk lamp blue.', LAMPS, ROOMS)
        if (field === 'feel') expect(r!.feel).toBeNull(); else expect(r!.action, field).toBeNull()
      }
      const routed = (b: Record<string, number>) => createTalkJev('k', (async (u: unknown, init: any) => { const j = await (await (base as any)(u, init)).json(); j.answers.route = { probabilities: b }; return new Response(JSON.stringify(j), { status: 200 }) }) as unknown as typeof fetch).turn('x', LAMPS, ROOMS)
      expect(await routed({ constructor: 0.9, other: 0.1 })).toBeNull()
      expect(log).toHaveBeenCalled()
    } finally { log.mockRestore() }
  })
  it('sends one POST with route, group and the action question twice, options reversed', async () => {
    const calls: { body: any }[] = []
    const jev = createTalkJev('k', jevFetch({ route: 'command', group: 'command', kind: 'lights_off', lamp: 'all', colour: 'none' }, calls))
    const r = await jev.turn('lights out', LAMPS, ROOMS)
    expect(calls).toHaveLength(1)
    const q = calls[0].body.questions as Record<string, Q>
    expect(Object.keys(q)).toEqual(expect.arrayContaining(['route', 'group', 'kindA', 'kindB']))
    expect(Object.keys(q.kindB.criteria)).toEqual(Object.keys(q.kindA.criteria).reverse())
    expect(r).toMatchObject({ route: 'command', group: 'command', action: { type: 'lights', on: false, name: null, brightness: null, colour: null } })
    expect(r!.p).toBeGreaterThan(0.9)
  })
  it('names a real lamp only from the list it was given', async () => {
    const calls: { body: any }[] = []
    const jev = createTalkJev('k', jevFetch({ route: 'command', group: 'command', kind: 'lights_set', lamp: 'Bedroom', colour: 'blue' }, calls))
    const r = await jev.turn('turn the bedroom light blue', LAMPS, ROOMS)
    expect(Object.keys(calls[0].body.questions.lampA.criteria)).toEqual(expect.arrayContaining(['Desk', 'Bedroom']))
    expect(r!.action).toEqual({ type: 'lights', on: null, name: 'Bedroom', colour: 'blue', brightness: null })
  })
  it('hoover room, heater temp from the words, music pause', async () => {
    const h = await createTalkJev('k', jevFetch({ route: 'command', group: 'command', kind: 'hoover_clean', room: 'Kitchen' })).turn('hoover the kitchen', LAMPS, ROOMS)
    expect(h!.action).toEqual({ type: 'hoover_clean', rooms: ['Kitchen'] })
    const t = await createTalkJev('k', jevFetch({ route: 'command', group: 'command', kind: 'heater_set' })).turn('heater to 21', LAMPS, ROOMS)
    expect(t!.action).toEqual({ type: 'heater', name: null, on: null, temp: 21, mode: null })
    const m = await createTalkJev('k', jevFetch({ route: 'command', group: 'command', kind: 'music_pause' })).turn('pause the music', LAMPS, ROOMS)
    expect(m!.action).toEqual({ type: 'music', cmd: 'pause', query: null, volume: null })
  })
  it('a field Jev cannot fill (hoover with no room, heater with no number) → no action', async () => {
    const a = await createTalkJev('k', jevFetch({ route: 'command', group: 'command', kind: 'hoover_clean', room: 'other' })).turn('hoover the porch', LAMPS, ROOMS)
    expect(a!.action).toBeNull()
    const b = await createTalkJev('k', jevFetch({ route: 'command', group: 'command', kind: 'heater_set' })).turn('heater up', LAMPS, ROOMS)
    expect(b!.action).toBeNull()
    const c = await createTalkJev('k', jevFetch({ route: 'command', group: 'command', kind: 'lights_off', lamp: 'other' })).turn('the porch light off', LAMPS, ROOMS)
    expect(c!.action).toBeNull()
  })
  it('orders disagree → action null', async () => {
    const f = vi.fn(async (_u: unknown, init: any) => {
      const body = JSON.parse(init.body)
      const answers: Record<string, unknown> = {}
      for (const [k, q] of Object.entries(body.questions as Record<string, Q>)) {
        const keys = Object.keys(q.criteria)
        const hit = k === 'kindA' ? 'lights_off' : k === 'kindB' ? 'lights_on' : keys.includes('command') ? 'command' : keys[0]
        answers[k] = { probabilities: Object.fromEntries(keys.map((o) => [o, o === hit ? 0.97 : 0.01])) }
      }
      return new Response(JSON.stringify({ answers }), { status: 200 })
    }) as unknown as typeof fetch
    const r = await createTalkJev('k', f).turn('lights out', LAMPS, ROOMS)
    expect(r).toMatchObject({ route: 'command', action: null })
  })
  it('no key → null, no fetch', async () => {
    const f = vi.fn() as unknown as typeof fetch
    expect(await createTalkJev(null, f).turn('lights out', LAMPS, ROOMS)).toBeNull()
    expect(f).not.toHaveBeenCalled()
  })
  it('slow fetch (> 400 ms) → null', async () => {
    vi.useFakeTimers()
    const f = vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch
    const p = createTalkJev('k', f).turn('lights out', LAMPS, ROOMS)
    await vi.advanceTimersByTimeAsync(401)
    expect(await p).toBeNull()
  })
  it('HTTP 500 and garbage answers → null', async () => {
    expect(await createTalkJev('k', (async () => new Response('no', { status: 500 })) as unknown as typeof fetch).turn('x', LAMPS, ROOMS)).toBeNull()
    expect(await createTalkJev('k', (async () => new Response(JSON.stringify({ answers: { route: {} } }), { status: 200 })) as unknown as typeof fetch).turn('x', LAMPS, ROOMS)).toBeNull()
  })
  it('asks the aim question both ways; aside = p(person) when both orders say person', async () => {
    const calls: { body: any }[] = []
    const r = await createTalkJev('k', jevFetch({ route: 'other', group: 'thinking', aim: 'person' }, calls)).turn('do you want a cup of tea', LAMPS, ROOMS)
    const q = calls[0].body.questions as Record<string, Q>
    expect(Object.keys(q.aimA.criteria)).toEqual(['jarvis', 'person'])
    expect(Object.keys(q.aimB.criteria)).toEqual(['person', 'jarvis'])
    expect(r!.aside).toBeCloseTo(0.97)
    const j = await createTalkJev('k', jevFetch({ route: 'command', group: 'command', aim: 'jarvis', kind: 'lights_off', lamp: 'all' })).turn('lights off', LAMPS, ROOMS)
    expect(j!.aside).toBeCloseTo(0.03)
    expect(j!.action).not.toBeNull()
  })
  it('aim answer missing or bad → aside 0', async () => {
    const f = (async () => new Response(JSON.stringify({ answers: { route: { probabilities: { command: 0.9, other: 0.1 } }, group: { probabilities: { command: 0.9, search: 0.05, thinking: 0.05 } }, aimA: { probabilities: { jarvis: 0.1, person: 2 } } } }), { status: 200 })) as unknown as typeof fetch
    const r = await createTalkJev('k', f).turn('x', LAMPS, ROOMS)
    expect(r!.aside).toBe(0)
  })
  it('card: an action and a card can both be answered; the caller chooses', async () => {
    const r = await createTalkJev('k', jevFetch({ route: 'command', group: 'command', kind: 'lights_off', lamp: 'all', card: 'tasks' })).turn('lights off', LAMPS, ROOMS)
    expect(r!.action).not.toBeNull(); expect(r!.card).toMatchObject({ app: 'tasks' })
  })
  it('card: the two orders disagree → null; "none" → null', async () => {
    const f = vi.fn(async (_u: unknown, init: any) => {
      const body = JSON.parse(init.body)
      const answers: Record<string, unknown> = {}
      for (const [k, q] of Object.entries(body.questions as Record<string, Q>)) {
        const keys = Object.keys(q.criteria)
        const hit = k === 'cardA' ? 'spa' : k === 'cardB' ? 'sleep' : keys.includes('other') ? 'other' : keys.includes('none') ? 'none' : keys[0]
        answers[k] = { probabilities: Object.fromEntries(keys.map((o) => [o, o === hit ? 0.97 : 0.01])) }
      }
      return new Response(JSON.stringify({ answers }), { status: 200 })
    }) as unknown as typeof fetch
    expect((await createTalkJev('k', f).turn('spa or sleep', LAMPS, ROOMS))!.card).toBeNull()
    const none = await createTalkJev('k', jevFetch({ route: 'other', group: 'thinking', kind: 'none', card: 'none' })).turn('is the spa open on sunday', LAMPS, ROOMS)
    expect(none!.card).toBeNull()
  })
  it('asks the closing question both ways; close = the weaker p(yes)', async () => {
    const calls: { body: any }[] = []
    const r = await createTalkJev('k', jevFetch({ route: 'other', group: 'thinking', close: 'yes' }, calls)).turn('cheers', LAMPS, ROOMS)
    const q = calls[0].body.questions as Record<string, Q>
    expect(calls).toHaveLength(1)
    expect(Object.keys(q.closeA.criteria)).toEqual(['yes', 'no'])
    expect(Object.keys(q.closeB.criteria)).toEqual(['no', 'yes'])
    expect(r!.close).toBeCloseTo(0.97)
    const no = await createTalkJev('k', jevFetch({ route: 'other', group: 'thinking', close: 'no' })).turn('what time is it', LAMPS, ROOMS)
    expect(no!.close).toBeCloseTo(0.03)
  })
  it('asks how he sounds both ways; feel = the agreed pick with the weaker p', async () => {
    const calls: { body: any }[] = []
    const r = await createTalkJev('k', jevFetch({ route: 'other', group: 'thinking', feel: 'stressed' }, calls)).turn('i am so behind', LAMPS, ROOMS)
    const q = calls[0].body.questions as Record<string, Q>
    expect(Object.keys(q.feelA.criteria)).toEqual(['neutral', 'happy', 'excited', 'stressed', 'tired', 'sad'])
    expect(Object.keys(q.feelB.criteria)).toEqual(Object.keys(q.feelA.criteria).reverse())
    expect(r!.feel).toEqual({ pick: 'stressed', p: 0.97 })
  })
  it('missing or bad close and feel answers → close 0, feel null, the rest unchanged', async () => {
    const pick = { route: 'command', group: 'command', kind: 'lights_off', lamp: 'all', close: 'yes', feel: 'sad' }
    const good = jevFetch(pick)
    const want = await createTalkJev('k', good).turn('lights off', LAMPS, ROOMS)
    expect(want!.feel).not.toBeNull()
    for (const edit of [(a: any) => { delete a.closeA; delete a.feelB }, (a: any) => { a.closeB = { probabilities: { yes: 7 } }; a.feelA = { probabilities: { sad: 'x' } } }]) {
      const bad = (async (u: unknown, init: any) => {
        const j = await (await (good as any)(u, init)).json()
        edit(j.answers)
        return new Response(JSON.stringify(j), { status: 200 })
      }) as unknown as typeof fetch
      expect(await createTalkJev('k', bad).turn('lights off', LAMPS, ROOMS)).toEqual({ ...want, close: 0, feel: null })
    }
  })
})

// Laptop L1: "open Chrome" and "snap left" with no claude
describe('laptop quick', () => {
  const prep = async (words: string, pick: Record<string, string>, laptop: 'free' | 'busy' | 'offline' | 'none' = 'free') => {
    const run = vi.fn(async () => ({ ok: true, reply: 'Opened Chrome.' }))
    const logs: Record<string, unknown>[] = []
    const prepare = createPrepare({ jev: createTalkJev('k', jevFetch({ route: 'command', group: 'command', ...pick })), jevOn: true, lamps: () => LAMPS, rooms: () => ROOMS,
      phrases: createPhraseTable(openDb(':memory:')), run, log: (r) => logs.push(r), laptopReady: laptop === 'none' ? undefined : () => laptop === 'free', laptopOnline: laptop === 'none' ? undefined : () => laptop !== 'offline' })
    const r = await prepare(words)
    return { action: r.instant?.action ?? null, run, logs }
  }
  const open = (app: string) => ({ kind: 'laptop_open', app })
  const chrome = { type: 'laptop_quick', cmd: 'launch', args: { name: 'Chrome' } }

  it.each([
    ['an app outside the list', 'open my bank', open('other'), 'free'],
    ['Jev picks the wrong direction', 'snap right', { kind: 'laptop_snap_left' }, 'free'],
    ['a bare "open"', 'open', open('Chrome'), 'free'],
    ['a window verb with an app name', 'minimise chrome', open('Chrome'), 'free'],
    ['a word the action does not use', 'open chrome and check my mail', open('Chrome'), 'free'],
    ['the laptop is busy', 'open chrome', open('Chrome'), 'busy'],
    ['maximise on the left, Jev picks a snap (F4)', 'maximise the window on the left', { kind: 'laptop_snap_left' }, 'free'],
    ['no laptop at all', 'open chrome', open('Chrome'), 'none'],
    ['a negation (veto)', "don't open chrome", open('Chrome'), 'free'],
  ])('%s takes the slow path', async (_n, words, pick, laptop) => {
    const r = await prep(words, pick, laptop as 'free' | 'busy' | 'none')
    expect([r.action, r.run.mock.calls.length]).toEqual([null, 0])
  })
})

describe('fix2 item H: an extra that is off is not in the request, and a kind that was not offered is not acted on', () => {
  const sent = async (features: string, pick: Record<string, string> = { route: 'other', group: 'search', kind: 'none' }) => {
    vi.stubEnv('HUB_FEATURES', features)
    const calls: { body: any }[] = []
    const r = await createTalkJev('k', jevFetch(pick, calls)).turn('what is the time', LAMPS, ROOMS)
    vi.unstubAllEnvs()
    return { q: calls[0].body.questions as Record<string, Q>, r }
  }
  it('all extras off: no lamp, colour, room or app question; aim and route text name no extra', async () => {
    const { q } = await sent('')
    expect(Object.keys(q).filter((k) => /^(lamp|colour|room|app)/.test(k))).toEqual([])
    const text = JSON.stringify([q.aimA, q.route])
    expect(text).not.toMatch(/lights|heaters|music|calendar|food logging|laptop|hoover/i)
  })
  it('only the extras that are on get their questions and words', async () => {
    const { q } = await sent('lights,laptop')
    // the laptop extra is not in the copy, so its app pairs are left out of this check
    expect(Object.keys(q).filter((k) => /^(lamp|colour|room)/.test(k)).sort()).toEqual(['colourA', 'colourB', 'lampA', 'lampB'])
    expect(q.aimA.criteria.jarvis).toContain('runs lights, timers and lists')
  })
  it('a kind the request did not offer is dropped even when the answer names it', async () => {
    vi.stubEnv('HUB_FEATURES', '')
    const forced = (async (_u: unknown, init: any) => {
      const qs = JSON.parse(init.body).questions as Record<string, Q>
      const answers = Object.fromEntries(Object.keys(qs).map((k) => {
        const pick = k.startsWith('kind') ? 'lights_off' : k.startsWith('lamp') ? 'all' : k.startsWith('route') ? 'command' : k.startsWith('group') ? 'command' : Object.keys(qs[k].criteria)[0]
        return [k, { probabilities: { [pick]: 0.97, zzz: 0.03 } }]
      }))
      return new Response(JSON.stringify({ answers }), { status: 200 })
    }) as unknown as typeof fetch
    const r = await createTalkJev('k', forced).turn('lamps off', LAMPS, ROOMS)
    vi.unstubAllEnvs()
    expect(r).toMatchObject({ route: 'command', action: null })
  })
})
