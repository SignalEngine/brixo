import { describe, it, expect } from 'vitest'
import { optionLabel, playLabel } from '../src/voiceView'

describe('voiceView', () => {
  it('option label joins name and about; bare name when no about', () => {
    expect(optionLabel({ id: 'a', name: 'Lily', about: 'Velvety Actress', preview: null })).toBe('Lily, Velvety Actress')
    expect(optionLabel({ id: 'a', name: 'Zed', about: '', preview: null })).toBe('Zed')
  })
  it('play label names the voice', () => {
    const v = { id: 'a', name: 'Lily', about: '', preview: 'x' }
    expect(playLabel(v, false)).toBe('Play sample of Lily')
    expect(playLabel(v, true)).toBe('Stop sample of Lily')
  })
})
