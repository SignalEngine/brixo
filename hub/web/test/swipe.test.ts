import { describe, it, expect } from 'vitest'
import { swipeLane } from '../src/swipe'

describe('swipeLane', () => {
  it('left past 40 px -> own, right -> client', () => {
    expect(swipeLane({ dx: -40, dy: 0 })).toBe('own')
    expect(swipeLane({ dx: 40, dy: 5 })).toBe('client')
  })
  it('under the threshold does nothing', () => {
    expect(swipeLane({ dx: -39, dy: 0 })).toBeNull()
    expect(swipeLane({ dx: 39, dy: 0 })).toBeNull()
  })
  it('vertical wins ties and bigger vertical moves', () => {
    expect(swipeLane({ dx: 50, dy: 50 })).toBeNull()
    expect(swipeLane({ dx: -50, dy: -50 })).toBeNull()
    expect(swipeLane({ dx: 60, dy: 90 })).toBeNull()
    expect(swipeLane({ dx: 60, dy: 59 })).toBe('client')
  })
})
