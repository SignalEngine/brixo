import { describe, it, expect, vi } from 'vitest'
import type { Action } from '../src/ai.js'
import { openDb } from '../src/db.js'
import type { Heater } from '../src/heater.js'
import { ingestText, runDeviceAction } from '../src/ingest.js'
import { createStore } from '../src/store.js'
import { fakeAi } from './fakes.js'

const fakeHeater = (set: Heater['set'] = async (a) => ({ ok: true, name: a.name, on: a.on ?? true, set: a.temp ?? 21, room: 19 })) => ({ status: vi.fn(async () => []), set: vi.fn(set) })
const run = (a: Action, deps: Parameters<typeof ingestText>[5]) => ingestText(createStore(openDb(':memory:')), fakeAi({ actions: [a] }), 'warm it', '2026-11-14T10:00:00Z', null, deps)
const warm: Action = { type: 'heater', name: 'main bedroom', on: null, temp: 21, mode: null }

describe('heater ingest', () => {
  it('only on his own direct messages', async () => {
    const heater = fakeHeater()
    expect((await run(warm, { heater })).reply).toBe('I only run the heaters on your own direct messages.')
    expect(heater.set).not.toHaveBeenCalled()
  })
  it('not connected', async () => expect((await run(warm, { allowStack: true })).reply).toBe("Heaters aren't connected."))
  it('sets a temperature and reports the readback, no confirmation asked', async () => {
    const heater = fakeHeater(), confirmStack = vi.fn(async () => true)
    const r = await run(warm, { allowStack: true, heater, confirmStack })
    expect(r.reply).toBe('Main bedroom on, set 21°, room 19°.')
    expect(heater.set).toHaveBeenCalledWith({ name: 'main bedroom', on: undefined, temp: 21, mode: undefined })
    expect(confirmStack).not.toHaveBeenCalled()
  })
  it('all off', async () => {
    const heater = fakeHeater(async () => ({ ok: true, all: [] }))
    expect((await run({ type: 'heater', name: null, on: false, temp: null, mode: null }, { allowStack: true, heater })).reply).toBe('All heaters off.')
    expect(heater.set).toHaveBeenCalledWith({ name: undefined, on: false, temp: undefined, mode: undefined })
  })
  it('ok=false says what did not stick, never success', async () => {
    const heater = fakeHeater(async (a) => ({ ok: false, name: a.name, reason: 'did not stick: Temp_set wanted 21 got 40' }))
    expect((await run(warm, { allowStack: true, heater })).reply).toBe('Main bedroom: did not stick: Temp_set wanted 21 got 40.')
  })
  it('a failure reason ending in "off" is still a failure (ingest and instant)', async () => {
    const off: Action = { type: 'heater', name: 'bedroom', on: false, temp: null, mode: null }
    const heater = fakeHeater(async (a) => ({ ok: false, name: a.name, reason: 'failed to switch off' }))
    const r = await run(off, { allowStack: true, heater })
    expect(r.reply).toBe('Bedroom: failed to switch off.')
    expect(r.deviceFailed).toBe(true)
    expect(r.deviceRan).toBeUndefined()
    expect(await runDeviceAction(off as Extract<Action, { type: 'heater' }>, { allowStack: true, heater })).toEqual({ ok: false, reply: 'Bedroom: failed to switch off.' })
  })
  it('a good set counts as ran', async () => {
    const r = await run(warm, { allowStack: true, heater: fakeHeater() })
    expect(r.deviceFailed).toBeUndefined()
    expect(r.deviceRan).toEqual(warm)
  })
  it('an unreachable cloud gets one plain line', async () => {
    const heater = fakeHeater(async () => { throw new Error('heater unavailable') })
    expect((await run(warm, { allowStack: true, heater })).reply).toBe("Couldn't reach the heaters. Try again in a minute.")
  })
})

describe('heater ingest: off never turns on (fix 2)', () => {
  it('off with a temperature or mode is refused and the bridge is not called', async () => {
    for (const a of [{ ...warm, on: false }, { ...warm, on: false, temp: null, mode: 'High' as const }, { type: 'heater' as const, name: null, on: false, temp: 21, mode: null }]) {
      const heater = fakeHeater()
      expect((await run(a, { allowStack: true, heater })).reply).toBe("Can't set temperature or mode while switching off.")
      expect(heater.set).not.toHaveBeenCalled()
    }
  })
})
