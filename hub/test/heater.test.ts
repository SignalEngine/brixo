import { describe, expect, it } from 'vitest'
import { createHeater, createSweep, heaterReply, type Heater, type HeaterRow } from '../src/heater.js'

const ROWS = [{ name: 'main bedroom', on: true, set: 21, room: 19, mode: 'High', fault: 0 }]
const fake = (out: string) => {
  const calls: string[][] = []
  return { calls, exec: async (_c: string, args: string[]) => { calls.push(args.slice(1)); return out } }
}

describe('createHeater', () => {
  it('parses status', async () => {
    const f = fake(JSON.stringify(ROWS))
    expect(await createHeater(f.exec).status()).toEqual(ROWS)
    expect(f.calls).toEqual([['status']])
  })
  it('builds set arguments', async () => {
    const f = fake(JSON.stringify({ ok: true }))
    const h = createHeater(f.exec)
    await h.set({ name: 'bedroom 2', temp: 21 }); await h.set({ name: 'living room', on: true, mode: 'Low' }); await h.set({ on: false })
    expect(f.calls).toEqual([['set', 'bedroom 2', '--temp', '21'], ['set', 'living room', '--on', '--mode', 'Low'], ['set', 'all', '--off']])
  })
  it('keeps a refusal the script printed', async () => expect(await createHeater(fake(JSON.stringify({ ok: false, reason: 'x' })).exec).set({ name: 'a', on: true })).toEqual({ ok: false, reason: 'x' }))
  it('hides failures behind one plain error', async () => {
    const h = createHeater(async () => { throw Object.assign(new Error('tuya secret in args'), { code: 1 }) })
    await expect(h.status()).rejects.toThrow('heater unavailable')
    await expect(createHeater(fake('nope').exec).status()).rejects.toThrow('heater unavailable')
    await expect(createHeater(fake('{}').exec).set({ on: false })).rejects.toThrow('heater unavailable')
  })
})

describe('heaterReply', () => {
  it('a bare temperature with no room asks which heater, never the script text', () => expect(heaterReply({ ok: false, reason: 'all only works with --off' })).toBe('Which heater? Say the room.'))
  it('on', () => expect(heaterReply({ ok: true, name: 'main bedroom', on: true, set: 21, room: 19 })).toBe('Main bedroom on, set 21°, room 19°.'))
  it('off', () => expect(heaterReply({ ok: true, name: 'bedroom 2', on: false })).toBe('Bedroom 2 off.'))
  it('says what did not stick', () => expect(heaterReply({ ok: false, name: 'bedroom 2', reason: 'did not stick: Temp_set wanted 21 got 40' })).toBe('Bedroom 2: did not stick: Temp_set wanted 21 got 40.'))
  it('all off, and a partial failure names the heater', () => {
    expect(heaterReply({ ok: true, all: [] })).toBe('All heaters off.')
    expect(heaterReply({ ok: false, all: [{ ok: true, name: 'a' }, { ok: false, name: 'b', reason: 'fault 2' }] })).toBe('Not all heaters switched off: b (fault 2).')
  })
})

describe('safety sweep', () => {
  const H = 3_600_000
  const setup = (rows: () => HeaterRow[], offOk = true) => {
    let t = 0
    const sets: unknown[] = [], pushed: string[] = []
    const heater: Heater = { status: async () => rows(), set: async (a) => { sets.push(a); return { ok: offOk, name: a.name, reason: 'stuck' } } }
    const tick = createSweep(heater, (m) => pushed.push(m), () => t)
    return { tick, sets, pushed, at: (h: number) => { t = h * H } }
  }
  const on = (name = 'main bedroom'): HeaterRow => ({ name, on: true, set: 21, room: 19, mode: 'High', fault: 0 })

  it('switches a heater off once it has been on for more than 3 h, and tells him', async () => {
    const s = setup(() => [on()])
    await s.tick(); s.at(3); await s.tick()
    expect(s.sets).toEqual([]) // exactly 3 h is not over
    s.at(3.2); await s.tick()
    expect(s.sets).toEqual([{ name: 'main bedroom', on: false }])
    expect(s.pushed).toEqual(['main bedroom had been on for over 3 hours, so I switched it off.'])
  })
  it('a heater that goes off resets its clock', async () => {
    let rows = [on()]
    const s = setup(() => rows)
    await s.tick(); s.at(2); rows = [{ ...on(), on: false }]; await s.tick()
    s.at(3.5); rows = [on()]; await s.tick(); s.at(6); await s.tick()
    expect(s.sets).toEqual([]) // on again at 3.5, only 2.5 h
  })
  it('a heater that would not switch off is reported, not hidden, and retried', async () => {
    const s = setup(() => [on()], false)
    await s.tick(); s.at(4); await s.tick(); await s.tick()
    expect(s.sets).toHaveLength(2)
    expect(s.pushed[0]).toBe('main bedroom has been on for over 3 hours and would not switch off (stuck).')
  })
  it('an unreachable cloud does nothing', async () => {
    const pushed: string[] = []
    await createSweep({ status: async () => { throw new Error('x') }, set: async () => ({ ok: true }) }, (m) => pushed.push(m))()
    expect(pushed).toEqual([])
  })
})

describe('timeouts (fix 3)', () => {
  it('set all gets 60 s, one heater and status keep 30 s', async () => {
    const seen: [string, number][] = []
    const h = createHeater(async (_c, args, ms) => { seen.push([args[1] === 'status' ? 'status' : args[2], ms]); return args[1] === 'status' ? '[]' : JSON.stringify({ ok: true }) })
    await h.status(); await h.set({ name: 'bedroom 2', on: false }); await h.set({ on: false })
    expect(seen).toEqual([['status', 30_000], ['bedroom 2', 30_000], ['all', 60_000]])
  })
})
