import { describe, it, expect, vi } from 'vitest'
import type { Action } from '../src/ai.js'
import { openDb } from '../src/db.js'
import { HOOVER_TRIAL, HooverTrial, type Hoover } from '../src/hoover.js'
import { ingestText } from '../src/ingest.js'
import { createStore } from '../src/store.js'
import { fakeAi } from './fakes.js'

const AT = '2026-11-07T10:00:00Z'
const ROOMS = [{ id: 1, name: 'Spare bedroom' }, { id: 2, name: 'Guest bathroom' }, { id: 3, name: 'Lounge' }, { id: 4, name: 'Bedroom 3' }]
const fakeHoover = (over: Partial<Hoover> = {}) => {
  const base = {
    state: vi.fn(async () => ({ status: 'charging', battery: 96, active: [] as number[], rooms: ROOMS })),
    clean: vi.fn(async (_ids: number[]) => {}), start: vi.fn(async () => {}), dock: vi.fn(async () => {}), pause: vi.fn(async () => {}),
  } satisfies Hoover
  return { ...base, ...over } as typeof base
}
const run = (a: Action, deps: Parameters<typeof ingestText>[5]) => {
  const store = createStore(openDb(':memory:'))
  return ingestText(store, fakeAi({ actions: [a] }), 'hoover please', AT, null, deps)
}
const clean = (...rooms: string[]): Action => ({ type: 'hoover_clean', rooms })

describe('hoover ingest', () => {
  it('only on his own direct messages', async () => {
    const hoover = fakeHoover()
    expect((await run(clean('bedroom 3'), { hoover })).reply).toBe('I only run the hoover on your own direct messages.')
    expect(hoover.state).not.toHaveBeenCalled()
  })
  it('not connected', async () => expect((await run({ type: 'hoover_start' }, { allowStack: true })).reply).toBe("Hoover isn't connected."))
  it('clean an exact room, no confirmation asked', async () => {
    const hoover = fakeHoover(), confirmStack = vi.fn(async () => true)
    const r = await run(clean('Bedroom 3'), { allowStack: true, hoover, confirmStack })
    expect(r.reply).toBe('Cleaning Bedroom 3.')
    expect(hoover.clean).toHaveBeenCalledWith([4])
    expect(confirmStack).not.toHaveBeenCalled()
  })
  it('two rooms are joined', async () => {
    const hoover = fakeHoover()
    expect((await run(clean('spare bedroom', 'lounge'), { allowStack: true, hoover })).reply).toBe('Cleaning Spare bedroom and Lounge.')
    expect(hoover.clean).toHaveBeenCalledWith([1, 3])
  })
  it('ambiguous word asks which, with a key per candidate, and cleans nothing', async () => {
    const hoover = fakeHoover()
    const r = await run(clean('bedroom'), { allowStack: true, hoover })
    expect(r.reply).toBe('Which one?')
    expect(r.deviceFailed).toBeUndefined() // a question is not a failure: no miss bridge before it
    expect(r.keys).toEqual([{ text: 'Spare bedroom', data: 'hv:c:1' }, { text: 'Bedroom 3', data: 'hv:c:4' }])
    expect(hoover.clean).not.toHaveBeenCalled()
  })
  it('a vague word next to a clear one keeps the clear room on every key', async () => {
    const hoover = fakeHoover()
    const r = await run(clean('bathroom', 'bedroom'), { allowStack: true, hoover })
    expect(r.reply).toBe("Which one? I'll do Guest bathroom too.")
    expect(r.deviceFailed).toBeUndefined()
    expect(r.keys).toEqual([{ text: 'Spare bedroom', data: 'hv:c:2,1' }, { text: 'Bedroom 3', data: 'hv:c:2,4' }])
    expect(hoover.clean).not.toHaveBeenCalled()
  })
  it('a room name with a failure word in it is still a clean that ran', async () => {
    const hoover = fakeHoover({ state: vi.fn(async () => ({ status: 'charging', battery: 96, active: [] as number[], rooms: [{ id: 9, name: 'Guest Offline' }] })) })
    const r = await run(clean('guest offline'), { allowStack: true, hoover })
    expect(r.reply).toBe('Cleaning Guest Offline.')
    expect(r.deviceFailed).toBeUndefined()
    expect(r.deviceRan).toEqual(clean('guest offline'))
  })
  it('a hoover that throws is a failure', async () => {
    const hoover = fakeHoover({ clean: vi.fn(async () => { throw new Error('x') }) })
    const r = await run(clean('bedroom 3'), { allowStack: true, hoover })
    expect(r.deviceFailed).toBe(true)
    expect(r.deviceRan).toBeUndefined()
  })
  it('no room named asks which, and never cleans the whole house', async () => {
    const hoover = fakeHoover()
    const r = await run({ type: 'hoover_clean', rooms: [] }, { allowStack: true, hoover })
    expect(r.reply).toBe('Which room?')
    expect(r.deviceFailed).toBeUndefined()
    expect(r.deviceRan).toBeUndefined() // still not a success
    expect(r.keys?.map((k) => k.data)).toEqual(['hv:c:1', 'hv:c:2', 'hv:c:3', 'hv:c:4'])
    expect(hoover.start).not.toHaveBeenCalled()
    expect(hoover.clean).not.toHaveBeenCalled()
  })
  it('unknown room offers every room', async () => {
    const hoover = fakeHoover()
    const r = await run(clean('kitchen'), { allowStack: true, hoover })
    expect(r.reply).toBe("I don't know a room called kitchen.")
    expect(r.keys?.map((k) => k.data)).toEqual(['hv:c:1', 'hv:c:2', 'hv:c:3', 'hv:c:4'])
    expect(hoover.clean).not.toHaveBeenCalled()
  })
  it('start, dock, pause', async () => {
    const hoover = fakeHoover()
    const d = { allowStack: true, hoover }
    expect((await run({ type: 'hoover_start' }, d)).reply).toBe('Cleaning the whole house.')
    expect((await run({ type: 'hoover_dock' }, d)).reply).toBe('Sending it home.')
    expect((await run({ type: 'hoover_pause' }, d)).reply).toBe('Paused.')
    expect([hoover.start, hoover.dock, hoover.pause].map((f) => f.mock.calls.length)).toEqual([1, 1, 1])
  })
  it('a thrown error is one plain line', async () => {
    const hoover = fakeHoover({ state: async () => { throw new Error('hoover unavailable') }, dock: async () => { throw new Error('x') } })
    expect((await run(clean('bedroom 3'), { allowStack: true, hoover })).reply).toBe("Couldn't reach the hoover. Try again in a minute.")
    expect((await run({ type: 'hoover_dock' }, { allowStack: true, hoover })).reply).toBe("Couldn't reach the hoover. Try again in a minute.")
  })
  it('an ended Tuya trial says so; any other failure keeps the generic line', async () => {
    const trial = fakeHoover({ state: vi.fn(async () => { throw new HooverTrial() }) })
    expect((await run(clean('bedroom 3'), { allowStack: true, hoover: trial })).reply).toBe(HOOVER_TRIAL)
    const down = fakeHoover({ state: vi.fn(async () => { throw new Error('hoover unavailable') }) })
    expect((await run(clean('bedroom 3'), { allowStack: true, hoover: down })).reply).toBe("Couldn't reach the hoover. Try again in a minute.")
  })
})
