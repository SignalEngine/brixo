// The gains bus: api.ts hands every parsed JSON body here; Juice listens.
export type Stat = 'STR' | 'VIT' | 'INT' | 'FOCUS' | 'SPIRIT' | 'CHARISMA'
// What Robin reads: never the short code (Robin, 2026-11-10).
export const STAT_NAME: Record<Stat, string> = { STR: 'Strength', VIT: 'Vitality', INT: 'Intelligence', FOCUS: 'Focus', SPIRIT: 'Spirit', CHARISMA: 'Charisma' }
export interface Gain {
  id: number; stat: Stat | null; xp: number; gold: number; reason: string; combo: number
  levelUp?: number; rankUp?: { stat: Stat; rank: string }; achievement?: string; record?: string; title?: string
}

type Fn = (g: Gain[]) => void
const listeners = new Set<Fn>()
const pushed = new Set<number>()

export function onGains(fn: Fn): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export function pushGains(g: Gain[]): void {
  const fresh = g.filter((x) => !pushed.has(x.id))
  if (!fresh.length) return
  for (const x of fresh) pushed.add(x.id)
  for (const fn of [...listeners]) fn(fresh)
}

// A failed ack: let the next poll deliver these again so the ack is retried.
export function forgetGains(ids: number[]): void { for (const id of ids) pushed.delete(id) }

export function takeGains(json: unknown): void {
  const g = (json as { gains?: unknown } | null)?.gains
  if (Array.isArray(g) && g.length) pushGains(g as Gain[])
}
