export type Energy = 'low' | 'ok' | 'high'

export const ENERGY_LABEL = 'Energy right now?'
export const ENERGY_KEYS: { level: Energy; text: string }[] = [{ level: 'low', text: 'Low' }, { level: 'ok', text: 'OK' }, { level: 'high', text: 'High' }]
export const ENERGY_FAILED = "Couldn't save — try again"

// The card shows only until today's energy is set; once set there is no UI for it.
export const energyCard = (energy: Energy | null): { label: string; keys: typeof ENERGY_KEYS } | null =>
  energy === null ? { label: ENERGY_LABEL, keys: ENERGY_KEYS } : null
