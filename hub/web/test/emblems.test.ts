import { describe, it, expect } from 'vitest'
import { EMBLEM } from '../src/game/emblems'

describe('emblems', () => {
  it('has a stroked shape and a dark-surface colour for each of the 6 stats', () => {
    expect(Object.keys(EMBLEM).sort()).toEqual(['CHARISMA', 'FOCUS', 'INT', 'SPIRIT', 'STR', 'VIT'])
    for (const e of Object.values(EMBLEM)) { expect(e.s.length).toBeGreaterThan(10); expect(e.dark).toMatch(/^var\(--stat-[a-z]+\)$/) }
  })
})
