import { describe, expect, it } from 'vitest'
import { MOVE_MS, isThirsty, nextIdle, type IdleMove } from '../src/desk/idle'

// The water sip and the excited move (2026-11-14). The older idle moves are in desk-idle.test.ts.
const NOON = 12 * 60, GAP = 20 * 60_000
const seeded = (seed = 7) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }

describe('isThirsty: behind the day\'s even pace, 08:00 to 22:00 London', () => {
  it('never before 08:00, and not at 08:00 itself (nothing is due yet)', () => {
    expect(isThirsty(0, 2000, 7 * 60 + 59)).toBe(false)
    expect(isThirsty(0, 2000, 3 * 60)).toBe(false)
    expect(isThirsty(0, 2000, 8 * 60)).toBe(false)
    expect(isThirsty(0, 2000, 8 * 60 + 1)).toBe(true)
  })
  it('half the goal is due at 15:00', () => {
    expect(isThirsty(999, 2000, 15 * 60)).toBe(true)
    expect(isThirsty(1000, 2000, 15 * 60)).toBe(false)
  })
  it('the whole goal is due at 22:00, and the share stops there', () => {
    expect(isThirsty(1999, 2000, 22 * 60)).toBe(true)
    expect(isThirsty(2000, 2000, 22 * 60)).toBe(false)
    expect(isThirsty(1999, 2000, 23 * 60 + 30)).toBe(true)
    expect(isThirsty(2000, 2000, 23 * 60 + 30)).toBe(false)
  })
  it('never with a goal of 0', () => {
    for (const min of [8 * 60 + 1, NOON, 22 * 60]) expect(isThirsty(0, 0, min)).toBe(false)
  })
})

describe('nextIdle: no random sip', () => {
  it('never a sip: the water reminder is Hub\'s speech bubble now', () => {
    for (let i = 0; i < 1000; i++) expect(nextIdle(() => i / 1000).move).not.toBe('sip')
  })
  it('sip and excited are not random: no draw gives them by itself', () => {
    const got = new Set<IdleMove>()
    for (let i = 0; i < 1000; i++) got.add(nextIdle(() => i / 1000).move)
    expect(got.has('sip')).toBe(false)
    expect(got.has('excited')).toBe(false)
  })
  it('both moves have a length', () => { expect(MOVE_MS).toMatchObject({ sip: 2200, excited: 1600 }) })
})
