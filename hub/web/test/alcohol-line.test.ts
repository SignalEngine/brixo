import { describe, it, expect } from 'vitest'
import { alcoholSentence } from '../src/cards/LifeRings'

describe('alcohol line', () => {
  it('shown when units this week', () => expect(alcoholSentence({ week: 4.8, days: 2, limit: 14 })).toBe('Alcohol: 4.8 of 14 units this week'))
  it('hidden when none or missing', () => {
    expect(alcoholSentence({ week: 0, days: 0, limit: 14 })).toBeNull()
    expect(alcoholSentence(undefined)).toBeNull()
  })
})
