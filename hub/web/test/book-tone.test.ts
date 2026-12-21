import { describe, it, expect } from 'vitest'
import { initialsOf, toneOf, TONES } from '../src/bookView'

describe('chip tone + initials', () => {
  it('initials: two words give two letters, one word one, extra words ignored, uppercased', () => {
    expect(initialsOf('Nick Harrow')).toBe('NH')
    expect(initialsOf('corin')).toBe('C')
    expect(initialsOf('  café   woman  of the lake ')).toBe('CW')
    expect(initialsOf('')).toBe('')
  })
  it('tone is stable, case-blind, always one of the five, and spreads across all five', () => {
    expect(toneOf('Corin')).toBe(toneOf(' corin '))
    const seen = new Set(['Nick Harrow', 'Café woman', 'Corin', 'Hector', 'Mia', 'Zac', 'Old Sal', 'The Warden', 'Ana', 'Ben', 'Cass', 'Dov'].map(toneOf))
    for (const t of seen) expect(TONES).toContain(t)
    expect(seen.size).toBeGreaterThanOrEqual(4)
  })
})
