import type { Store } from './store.js'

export type Energy = 'low' | 'ok' | 'high'
const LEVELS: Energy[] = ['low', 'ok', 'high']

export const isEnergy = (v: unknown): v is Energy => LEVELS.includes(v as Energy)

// Stored as a metric log (name energy, unit level, value 1-3) so the chat path and the app write the same thing.
export const energyValue = (e: Energy): number => LEVELS.indexOf(e) + 1

// The latest energy log on a London day wins; null until one is set.
export function energyOn(store: Store, day: string): Energy | null {
  const logs = store.logsOn(day).filter((l) => l.kind === 'metric' && l.name.toLowerCase() === 'energy' && l.value !== null)
  const last = logs.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id - b.id).at(-1)
  return last ? LEVELS[Math.round(last.value!) - 1] ?? null : null
}
