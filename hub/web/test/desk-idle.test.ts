import { describe, expect, it } from 'vitest'
import * as idle from '../src/desk/idle'
import { MOOD_MOVES, MOVE_MS, nextIdle } from '../src/desk/idle'
import { EMOTIONS, TRIGGER_ONLY, idlePick } from '../src/desk/emotion'

const NOON = 12 * 60, NINE_PM = 21 * 60
const seeded = (seed = 7) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }

describe('nextIdle: the small clock', () => {
  it('never comes sooner than 3 s, nor later than 6 s', () => {
    for (let i = 0; i < 1000; i++) {
      const { inMs } = nextIdle(Math.random)
      expect(inMs).toBeGreaterThanOrEqual(3000)
      expect(inMs).toBeLessThanOrEqual(6000)
    }
  })
  it('the moves by weight: a blink, with a double blink in a small band', () => {
    expect([0, 0.31, 0.32, 0.37, 0.38, 0.61, 0.99].map((r) => nextIdle(() => r).move)).toEqual(['blink', 'blink', 'blink2', 'blink2', 'blink', 'blink', 'blink'])
  })
  it('10 000 draws: only blinks when he is not thirsty (the retired pool is gone)', () => {
    const rand = seeded(), got = new Set<string>()
    for (let i = 0; i < 10_000; i++) got.add(nextIdle(rand).move)
    expect([...got].sort()).toEqual(['blink', 'blink2'])
  })
  it('every move has a length', () => { expect(MOVE_MS).toEqual({ wakeup: 4500, blink: 220, blink2: 400, look: 240, centre: 240, perk: 900, yawn: 1500, wink: 500, hum: 2400, daydream: 2600, sigh: 1400, doze: 2800, sip: 2200, excited: 1600, wave: 1800, salute: 1600, giggle: 3000, wonder: 3000, gasp: 3000, ponder: 3000, proud: 3000 }) })
})

describe('retired: sassy quirks and the old pool', () => {
  it('the sass picker, its timing and the pool tables are deleted', () => {
    for (const name of ['pickSass', 'sassDue', 'SASS_GAP_MS', 'EMOTIONS', 'MOOD_GAP_MS']) expect(Object.keys(idle), name).not.toContain(name)
    for (const name of ['SASS_MS', 'EYEROLL_MS']) expect(Object.keys(idle), name).not.toContain(name) // ?emo= replaced ?move=sass-<look> (brain decision 12)
  })
})

describe('the director took over the emotion moves', () => {
  const ids = (min: number) => {
    const rand = seeded(), got = new Set<string>()
    let prev: ReturnType<typeof idlePick> | undefined
    for (let i = 0; i < 10_000; i++) { prev = idlePick(rand, min, prev); got.add(prev) }
    return got
  }
  it('the yawn only from 20:00 to 22:30', () => {
    expect([NOON, 20 * 60, NINE_PM, 22 * 60 + 29, 22 * 60 + 30].map((m) => ids(m).has('yawn'))).toEqual([false, true, true, true, false])
  })
  it('every id it can pick is a real emotion, and none is trigger-only', () => {
    for (const id of ids(NINE_PM)) {
      expect(Object.keys(EMOTIONS)).toContain(id)
      expect(TRIGGER_ONLY).not.toContain(id)
    }
  })
  it('every ?move= mood move still shows a mood', () => {
    expect(MOOD_MOVES).toEqual({ giggle: 'happy', wonder: 'curious', gasp: 'surprised', ponder: 'thinking', proud: 'proud' })
  })
})
