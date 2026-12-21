import { afterEach, describe, expect, it, vi } from 'vitest'
import { explained, normalise, runInstant, veto } from '../src/instant.js'
import { runDeviceAction } from '../src/ingest.js'
import type { InstantAction } from '../src/talk-jev.js'

afterEach(() => vi.useRealTimers())

const lights = (over: Partial<Extract<InstantAction, { type: 'lights' }>> = {}): InstantAction => ({ type: 'lights', on: null, name: null, brightness: null, colour: null, ...over })

describe('normalise', () => {
  it('drops the wake word and fillers, joins bed room, turns number words into digits', () => {
    expect(normalise('Jarvis, can you turn the bed room light blue please')).toBe('turn the bedroom light blue')
    expect(normalise('Hey Jarvis heater to twenty one')).toBe('heater to 21')
    expect(normalise('Lights off in ten minutes.')).toBe('lights off in 10 minutes')
    expect(normalise("Don't turn the lights off!")).toBe("don't turn the lights off")
    expect(normalise("Light's out.")).toBe('lights out')
    expect(normalise('Lamp’s on')).toBe('lamps on')
    expect(normalise('Light out.')).toBe('lights out')
    expect(normalise('turn the light on')).toBe('turn the lights on')
    expect(normalise('turn the desk light on')).toBe('turn the desk light on') // a named lamp stays singular
    expect(normalise('constructor lights off in a second')).toBe('constructor lights off in a second') // object keys are not number words
  })
})

describe('veto', () => {
  it.each(["don't turn the lights off", 'are the lights off?', 'lights off in ten minutes', 'turn the heater on at seven', 'lights off tonight', 'turn it off when I leave', 'what is on', 'lights off in a second', 'heater on in a few minutes', 'hoover in a bit'])('vetoes %s', (w) => {
    expect(veto(normalise(w), w)).toBe(true)
  })
  it.each(['lights out', 'turn all lights off', 'hoover the kitchen', 'pause the music', 'heater to 21', 'turn the bedroom light blue'])('lets %s through', (w) => {
    expect(veto(normalise(w), w)).toBe(false)
  })
  it('a question mark on the raw words vetoes even when the words look like a command', () => {
    expect(veto(normalise('lights off?'), 'lights off?')).toBe(true)
    expect(veto(normalise('Can you turn on the floor lamp?'), 'Can you turn on the floor lamp?')).toBe(false)
    expect(veto(normalise('Jarvis, could you turn the lights off?'), 'Jarvis, could you turn the lights off?')).toBe(false)
    expect(veto(normalise('can I turn the lights off?'), 'can I turn the lights off?')).toBe(true)
    expect(veto(normalise("can you not turn the lights off?"), "can you not turn the lights off?")).toBe(true)
  })
})

describe('explained', () => {
  it('a bare "Clean." never starts the whole-house clean (misheard 2026-11-22); "start the hoover" still does', () => {
    expect(explained(normalise('Clean.'), { type: 'hoover_start' })).toBe(false)
    expect(explained(normalise('start the hoover'), { type: 'hoover_start' })).toBe(true)
  })
  it('review-gate: a generic word never picks one lamp; the direction must match; the whole room is said', () => {
    expect(explained(normalise('turn the lamp off'), lights({ on: false, name: 'Floor Lamp' }))).toBe(false)
    expect(explained(normalise('turn the floor lamp off'), lights({ on: false, name: 'Floor Lamp' }))).toBe(true)
    expect(explained(normalise('turn all lights off'), lights({ on: true }))).toBe(false)
    expect(explained(normalise("Light's out."), lights({ on: false }))).toBe(true)
    expect(explained(normalise('turn all lights on'), lights({ on: false }))).toBe(false)
    expect(explained(normalise('hoover the room'), { type: 'hoover_clean', rooms: ['Living Room'] })).toBe(false)
    expect(explained(normalise('hoover the living room'), { type: 'hoover_clean', rooms: ['Living Room'] })).toBe(true)
  })
  it('a word the action does not use means slow: kitchen is never turned into all lamps', () => {
    expect(explained(normalise('turn the lights off in the kitchen'), lights({ on: false }))).toBe(false)
  })
  it('bare lights out, all lights off, a named lamp with its colour', () => {
    expect(explained('lights out', lights({ on: false }))).toBe(true)
    expect(explained('turn all lights off', lights({ on: false }))).toBe(true)
    expect(explained('turn the bedroom light blue', lights({ name: 'Bedroom', colour: 'blue' }))).toBe(true)
  })
  it('no lamp named and no "all" or bare lights → false', () => {
    expect(explained('turn off', lights({ on: false }))).toBe(false)
    expect(explained('lights blue', lights({ colour: 'blue' }))).toBe(false)
    expect(explained('do the thing', lights({ on: false }))).toBe(false)
  })
  it('a named lamp must be said', () => {
    expect(explained('lights off', lights({ on: false, name: 'Bedroom' }))).toBe(false)
  })
  it('laptop rows: the app name and the window words are used, anything else is slow', () => {
    const open: InstantAction = { type: 'laptop_quick', cmd: 'launch', args: { name: 'File Explorer' } }
    const left: InstantAction = { type: 'laptop_quick', cmd: 'window', args: { action: 'snap_left' } }
    for (const w of ['open file explorer', 'launch file explorer on the laptop', 'switch to file explorer']) expect(explained(w, open)).toBe(true)
    for (const w of ['snap left', 'put the window on the left', 'snap it to the left of my screen']) expect(explained(w, left)).toBe(true)
    expect(explained('open file explorer and delete it', open)).toBe(false)
  })
  it('laptop direction check: the words must say which way, and the app must be named', () => {
    const win = (action: string): InstantAction => ({ type: 'laptop_quick', cmd: 'window', args: { action } })
    const open: InstantAction = { type: 'laptop_quick', cmd: 'launch', args: { name: 'File Explorer' } }
    const yes = [['snap this left', 'snap_left'], ['maximize the window', 'maximise'], ['full screen', 'maximise'], ['minimize this', 'minimise'], ['hide the window', 'minimise']]
    for (const [w, a] of yes) expect([w, explained(w, win(a))]).toEqual([w, true])
    const no = [['snap right', 'snap_left'], ['snap left', 'snap_right'], ['left and right', 'snap_left'], ['left right', 'snap_right'], ['minimise it', 'maximise'], ['maximise it', 'minimise'], ['screen', 'maximise'], ['full window', 'maximise'], ['snap this', 'snap_left'], ['open', 'maximise']]
    for (const [w, a] of no) expect([w, explained(w, win(a))]).toEqual([w, false])
    // F4: a size word refuses a snap, a side or snap word refuses a size
    const mixed = [['maximise the window on the left', 'snap_left'], ['maximize left', 'snap_left'], ['minimise right', 'snap_right'], ['minimize right', 'snap_right'], ['hide left', 'snap_left'], ['full screen right', 'snap_right'],
      ['maximise the window on the left', 'maximise'], ['maximise right', 'maximise'], ['snap maximise', 'maximise'], ['minimise left', 'minimise'], ['hide the right window', 'minimise'], ['snap minimise', 'minimise']]
    for (const [w, a] of mixed) expect([w, a, explained(w, win(a))]).toEqual([w, a, false])
    expect(explained('open explorer', open)).toBe(true)
    const chrome: InstantAction = { type: 'laptop_quick', cmd: 'launch', args: { name: 'Chrome' } }
    expect(explained('open chrome', chrome)).toBe(true)
    for (const w of ['minimise chrome', 'minimize chrome', 'maximise chrome', 'maximize chrome', 'hide chrome', 'snap chrome', 'chrome left', 'chrome right', 'chrome full screen']) expect([w, explained(w, chrome)]).toEqual([w, false])
    for (const w of ['open', 'open this', 'switch the screen']) expect([w, explained(w, open)]).toEqual([w, false])
  })
  it('hoover, music, heater rows', () => {
    expect(explained('hoover the kitchen', { type: 'hoover_clean', rooms: ['Kitchen'] })).toBe(true)
    expect(explained('hoover the kitchen and the hall', { type: 'hoover_clean', rooms: ['Kitchen'] })).toBe(false)
    expect(explained('hoover the porch', { type: 'hoover_clean', rooms: ['Kitchen'] })).toBe(false)
    expect(explained('pause the music', { type: 'music', cmd: 'pause', query: null, volume: null })).toBe(true)
    expect(explained('pause the music and tell me a joke', { type: 'music', cmd: 'pause', query: null, volume: null })).toBe(false)
    expect(explained('heater to 21', { type: 'heater', name: null, on: null, temp: 21, mode: null })).toBe(true)
    expect(explained('bedroom heater to 21', { type: 'heater', name: null, on: null, temp: 21, mode: null })).toBe(false)
  })
})

describe('runDeviceAction', () => {
  it('a Govee "Which one" is a failure, never a confirm (Review Focus 2)', async () => {
    const govee = { configured: true, lamps: async () => [], set: async () => ({ ok: false, reply: 'Which one: Desk or Desk 2?' }) }
    const r = await runDeviceAction(lights({ on: false, name: 'desk' }), { allowStack: true, govee })
    expect(r).toEqual({ ok: false, reply: 'Which one: Desk or Desk 2?' })
  })
  it('a lamp Govee does not know → failure line', async () => {
    const govee = { configured: true, lamps: async () => [], set: async () => ({ ok: false, reply: "I don't know a lamp called porch." }) }
    expect((await runDeviceAction(lights({ on: false, name: 'porch' }), { allowStack: true, govee })).ok).toBe(false)
  })
  it('lights ok → ok with the device line', async () => {
    const govee = { configured: true, lamps: async () => [], set: async () => ({ ok: true, reply: 'All lights off.' }) }
    expect(await runDeviceAction(lights({ on: false }), { allowStack: true, govee })).toEqual({ ok: true, reply: 'All lights off.' })
  })
  it('refused without allowStack; heater success and refusal; music with no Spotify', async () => {
    const govee = { configured: true, lamps: async () => [], set: async () => ({ ok: true, reply: 'All lights off.' }) }
    expect((await runDeviceAction(lights({ on: false }), { govee })).ok).toBe(false)
    const heater = { set: async () => ({ ok: true, name: 'bedroom', on: true, set: 21, room: 19, mode: 'High' }) } as never
    expect(await runDeviceAction({ type: 'heater', name: null, on: null, temp: 21, mode: null }, { allowStack: true, heater })).toMatchObject({ ok: true })
    const bad = { set: async () => ({ ok: false, name: 'bedroom', reason: 'unreachable' }) } as never
    expect(await runDeviceAction({ type: 'heater', name: null, on: true, temp: null, mode: null }, { allowStack: true, heater: bad })).toMatchObject({ ok: false })
    expect((await runDeviceAction({ type: 'music', cmd: 'pause', query: null, volume: null }, { allowStack: true })).ok).toBe(false)
  })
})

describe('runInstant', () => {
  it('a slow device: early resolves slow at 600 ms, done gives the device line', async () => {
    vi.useFakeTimers()
    const { early, done } = runInstant(lights({ on: false }), () => new Promise((r) => setTimeout(() => r({ ok: true, reply: 'All lights off.' }), 900)))
    let slow = false
    void early.then(() => { slow = true })
    await vi.advanceTimersByTimeAsync(599)
    expect(slow).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(slow).toBe(true)
    await vi.advanceTimersByTimeAsync(400)
    expect(await done).toEqual({ ok: true, line: 'All lights off.' })
  })
  it('a fast device never resolves early', async () => {
    vi.useFakeTimers()
    const { early, done } = runInstant(lights({ on: false }), async () => ({ ok: true, reply: 'All lights off.' }))
    let slow = false
    void early.then(() => { slow = true })
    expect(await done).toEqual({ ok: true, line: 'All lights off.' })
    await vi.advanceTimersByTimeAsync(2000)
    expect(slow).toBe(false)
  })
  it('a failure keeps the failure line; a throw is a failure, never a confirm', async () => {
    expect(await runInstant(lights({ on: false }), async () => ({ ok: false, reply: "Couldn't reach the lights." })).done).toEqual({ ok: false, line: "Couldn't reach the lights." })
    const t = await runInstant(lights({ on: false }), async () => { throw new Error('boom') }).done
    expect(t.ok).toBe(false)
    expect(t.line).not.toMatch(/off|done/i)
  })
})

import { createPhraseTable } from '../src/instant.js'
import { openDb } from '../src/db.js'

describe('phrase table', () => {
  const OFF = lights({ on: false })
  const DESK = lights({ on: false, name: 'Desk' })
  it('a phrase that ran ok twice is returned; once is not', () => {
    const t = createPhraseTable(openDb(':memory:'))
    t.learn('lights out', OFF, true)
    expect(t.get('lights out')).toBeNull()
    t.learn('lights out', OFF, true)
    expect(t.get('lights out')).toEqual(OFF)
  })
  it('a failed run resets the count', () => {
    const t = createPhraseTable(openDb(':memory:'))
    t.learn('lights out', OFF, true); t.learn('lights out', OFF, true); t.learn('lights out', OFF, false)
    expect(t.get('lights out')).toBeNull()
    t.learn('lights out', OFF, true)
    expect(t.get('lights out')).toBeNull()
  })
  it('a different action for the same phrase starts again at one', () => {
    const t = createPhraseTable(openDb(':memory:'))
    t.learn('lights out', OFF, true); t.learn('lights out', OFF, true)
    t.learn('lights out', lights({ on: true }), true)
    expect(t.get('lights out')).toBeNull()
  })
  it('"turn it off" and other pronoun phrases are never learned', () => {
    const t = createPhraseTable(openDb(':memory:'))
    for (const p of ['turn it off', 'switch that off', 'turn them off', 'do this']) { t.learn(p, OFF, true); t.learn(p, OFF, true); expect(t.get(p)).toBeNull() }
  })
  it('forgetLamp removes rows that name the lamp and keeps the all-lamps and other rows (Review Focus 1)', () => {
    const t = createPhraseTable(openDb(':memory:'))
    for (let i = 0; i < 2; i++) { t.learn('desk light off', DESK, true); t.learn('lights out', OFF, true); t.learn('bedroom off', lights({ on: false, name: 'Bedroom' }), true) }
    t.forgetLamp('desk')
    expect(t.get('desk light off')).toBeNull()
    expect(t.get('lights out')).toEqual(OFF)
    expect(t.get('bedroom off')).toMatchObject({ name: 'Bedroom' })
  })
  it('a corrupt stored action is ignored, not thrown', () => {
    const db = openDb(':memory:')
    const t = createPhraseTable(db)
    db.prepare("INSERT INTO instant_phrases (phrase, action, ok, updated) VALUES ('x', '{bad', 5, '')").run()
    expect(t.get('x')).toBeNull()
  })
})
