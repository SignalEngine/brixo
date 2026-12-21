import { describe, it, expect, vi } from 'vitest'
import type { Action } from '../src/ai.js'
import { openDb } from '../src/db.js'
import type { Govee, LightsResult } from '../src/govee.js'
import { ingestText, LIGHTS_KEYS } from '../src/ingest.js'
import { createStore } from '../src/store.js'
import { fakeAi } from './fakes.js'

const fakeGovee = (r: LightsResult = { ok: true, reply: 'bedroom lamp set.' }) => ({ configured: true, lamps: vi.fn(async () => []), set: vi.fn(async () => r) }) satisfies Govee
const run = (a: Action, deps: Parameters<typeof ingestText>[5]) => ingestText(createStore(openDb(':memory:')), fakeAi({ actions: [a] }), 'bedroom lamp blue', '2026-11-15T10:00:00Z', null, deps)
const blue: Action = { type: 'lights', name: 'bedroom lamp', on: null, brightness: null, colour: 'blue' }

describe('lights ingest', () => {
  it('only on his own direct messages', async () => {
    const govee = fakeGovee()
    expect((await run(blue, { govee })).reply).toBe('I only run the lights on your own direct messages.')
    expect(govee.set).not.toHaveBeenCalled()
  })
  it('no Govee wired: the not-connected line', async () => expect((await run(blue, { allowStack: true })).reply).toBe("Govee isn't connected yet."))
  it('sets the lamp, replies in one line, offers all on / all off', async () => {
    const govee = fakeGovee()
    const r = await run(blue, { allowStack: true, govee })
    expect(r.reply).toBe('bedroom lamp set.')
    expect(r.keys).toEqual(LIGHTS_KEYS)
    expect(govee.set).toHaveBeenCalledWith({ name: 'bedroom lamp', on: undefined, brightness: undefined, colour: 'blue' })
  })
  it('lights off = all lamps', async () => {
    const govee = fakeGovee({ ok: true, reply: 'All lights off.' })
    expect((await run({ type: 'lights', name: null, on: false, brightness: null, colour: null }, { allowStack: true, govee })).reply).toBe('All lights off.')
    expect(govee.set).toHaveBeenCalledWith({ name: undefined, on: false, brightness: undefined, colour: undefined })
  })
  it('a failure is its one line, with no buttons', async () => {
    const r = await run(blue, { allowStack: true, govee: fakeGovee({ ok: false, reply: "bedroom lamp didn't answer." }) })
    expect(r.reply).toBe("bedroom lamp didn't answer.")
    expect(r.keys ?? []).toEqual([])
    expect(r.deviceFailed).toBe(true)
  })
  it('a partial failure is flagged failed, a success is not', async () => {
    expect((await run(blue, { allowStack: true, govee: fakeGovee({ ok: false, reply: "2 of 3 off. Kitchen didn't answer." }) })).deviceFailed).toBe(true)
    expect((await run(blue, { allowStack: true, govee: fakeGovee() })).deviceFailed).toBeUndefined()
  })
  it('an ambiguous lamp name asks which, and is not flagged failed', async () => {
    const r = await run(blue, { allowStack: true, govee: fakeGovee({ ok: false, reply: 'Which one: Floor Lamp or bedroom lamp?' }) })
    expect(r.deviceFailed).toBeUndefined()
    expect(r.deviceRan).toBeUndefined()
  })
})
