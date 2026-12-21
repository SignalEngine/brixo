import { describe, it, expect } from 'vitest'
import { ringFrac } from '../src/game/ring'

describe('ringFrac', () => {
  it('level 3 starts at 200 xp and ends at 450', () => {
    expect(ringFrac(200, 3, 450)).toBe(0)
    expect(ringFrac(325, 3, 450)).toBe(0.5)
    expect(ringFrac(449, 3, 450)).toBeCloseTo(0.996, 3)
  })
  it('level 1 starts at 0; stale numbers clamp to 0-1', () => {
    expect(ringFrac(25, 1, 50)).toBe(0.5)
    expect(ringFrac(10, 3, 450)).toBe(0)
    expect(ringFrac(900, 3, 450)).toBe(1)
  })
})

import { statFrac } from '../src/game/ring'
describe('statFrac', () => {
  it('stat level 2 spans 20..80 xp', () => {
    expect(statFrac(20, 2)).toBe(0)
    expect(statFrac(50, 2)).toBe(0.5)
    expect(statFrac(0, 1)).toBe(0)
    expect(statFrac(10, 1)).toBe(0.5)
  })
})
