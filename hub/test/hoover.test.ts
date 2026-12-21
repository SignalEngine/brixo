import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createHoover, HOOVER_TRIAL, HooverTrial, matchRooms } from '../src/hoover.js'

const ROOMS = [{ id: 1, name: 'Spare bedroom' }, { id: 2, name: 'Guest bathroom' }, { id: 3, name: 'Lounge' }, { id: 4, name: 'Bedroom 3' }]

describe('matchRooms', () => {
  it('exact name wins', () => expect(matchRooms(ROOMS, ['bedroom 3'])).toEqual({ ids: [4] }))
  it('a word inside one name matches it', () => {
    expect(matchRooms(ROOMS, ['bathroom'])).toEqual({ ids: [2] })
    expect(matchRooms(ROOMS, ['lounge'])).toEqual({ ids: [3] })
    expect(matchRooms(ROOMS, ['Spare bedroom', 'lounge'])).toEqual({ ids: [1, 3] })
  })
  it('a word in two names is ambiguous', () => expect(matchRooms(ROOMS, ['bedroom'])).toEqual({ ambiguous: [ROOMS[0], ROOMS[3]], ids: [] }))
  it('keeps the clear rooms when one word is vague', () => expect(matchRooms(ROOMS, ['bathroom', 'bedroom'])).toEqual({ ambiguous: [ROOMS[0], ROOMS[3]], ids: [2] }))
  it('two vague words ask him to name them', () => expect(matchRooms(ROOMS, ['bedroom', 'room'])).toEqual({ unknown: 'room' }))
  it('no match is unknown', () => expect(matchRooms(ROOMS, ['kitchen'])).toEqual({ unknown: 'kitchen' }))
  it('an empty word is unknown', () => expect(matchRooms(ROOMS, ['  '])).toEqual({ unknown: '  ' }))
})

describe('createHoover', () => {
  const state = JSON.stringify({ status: 'charging', battery: 96, suction: 'normal', rooms: ROOMS })
  const fake = (out = state) => {
    const calls: string[][] = []
    return { calls, exec: async (_c: string, args: string[]) => { calls.push(args.slice(1)); return out } }
  }
  it('parses json and drops suction', async () => {
    const f = fake()
    expect(await createHoover(f.exec).state()).toEqual({ status: 'charging', battery: 96, active: [], rooms: ROOMS })
    expect(f.calls).toEqual([['json']])
  })
  it('parses active rooms', async () => {
    const f = fake(JSON.stringify({ status: 'select_room', battery: 80, active: [4], rooms: ROOMS }))
    expect((await createHoover(f.exec).state()).active).toEqual([4])
  })
  it('passes ids as decimal strings', async () => {
    const f = fake('')
    const h = createHoover(f.exec)
    await h.clean([4, 1]); await h.start(); await h.dock(); await h.pause()
    expect(f.calls).toEqual([['clean', '4', '1'], ['start'], ['dock'], ['pause']])
  })
  it('hides failures behind one plain error', async () => {
    const h = createHoover(async () => { throw Object.assign(new Error('tuya secret in args'), { code: 1 }) })
    await expect(h.state()).rejects.toThrow('hoover unavailable')
    await expect(createHoover(fake('nope').exec).state()).rejects.toThrow('hoover unavailable')
  })
  it('a failure whose stderr says the trial ended is a HooverTrial', async () => {
    const h = createHoover(async () => { throw Object.assign(new Error('exit 1'), { stderr: 'tuya trial expired\n' }) })
    await expect(h.state()).rejects.toBeInstanceOf(HooverTrial)
    await expect(h.dock()).rejects.toBeInstanceOf(HooverTrial)
  })
  it('the web card holds the trial text verbatim', () => {
    expect(readFileSync(new URL('../web/src/cards/HooverCard.tsx', import.meta.url), 'utf8')).toContain(`'${HOOVER_TRIAL}'`)
  })
  it('any other stderr stays the plain error', async () => {
    const h = createHoover(async () => { throw Object.assign(new Error('exit 1'), { stderr: 'tuya error: nope\n' }) })
    const e = await h.state().catch((x) => x)
    expect(e).not.toBeInstanceOf(HooverTrial)
    expect(e.message).toBe('hoover unavailable')
  })
})
