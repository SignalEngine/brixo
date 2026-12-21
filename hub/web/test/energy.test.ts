import { describe, expect, it } from 'vitest'
import { ENERGY_KEYS, ENERGY_LABEL, energyCard } from '../src/energy'

describe('energyCard', () => {
  it('shows the label and Low / OK / High until energy is set', () => {
    expect(energyCard(null)).toEqual({ label: ENERGY_LABEL, keys: ENERGY_KEYS })
    expect(ENERGY_LABEL).toBe('Energy right now?')
    expect(ENERGY_KEYS.map((k) => [k.level, k.text])).toEqual([['low', 'Low'], ['ok', 'OK'], ['high', 'High']])
  })
  it('shows nothing once set, whatever the level', () => {
    for (const e of ['low', 'ok', 'high'] as const) expect(energyCard(e)).toBeNull()
  })
})
