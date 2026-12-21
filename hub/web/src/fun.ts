import type { Block, FunStatus, WeekMinutes } from './types'
import { mmss, remaining } from './time'

export type FunKey = { min: number; label: string }
export type FunState =
  | { kind: 'idle'; text: string; keys: FunKey[]; disabled: string | null }
  | { kind: 'used'; text: string; keys: [] }
  | { kind: 'running'; digits: string; blockId: number; over: boolean }

// What the Fun card shows. A key is hidden when its minutes reach what is left ("All n" covers it).
export function funView(f: FunStatus, focusRunning: boolean, now: number): FunState {
  if (f.running) {
    const secs = remaining(f.running.startedAt, f.running.plannedMin, now)
    return { kind: 'running', digits: mmss(secs), blockId: f.running.id, over: secs === 0 }
  }
  if (f.left < 1) return { kind: 'used', text: 'All used today', keys: [] }
  const keys: FunKey[] = [15, 30].filter((m) => m < f.left).map((m) => ({ min: m, label: `${m} min` }))
  keys.push({ min: f.left, label: `All ${f.left}` })
  return { kind: 'idle', text: `${f.left} of ${f.allowance} min left today`, keys, disabled: focusRunning ? 'A focus block is running' : null }
}

export const hm = (min: number): string => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`

export const weekLine = (w: WeekMinutes): string => `This week: client ${hm(w.client)} · own ${hm(w.own)} · fun ${hm(w.fun)}`

// Fun sessions have their own card; the focus clock, pop and break flow must not see them.
export const focusBlock = (b: Block | null | undefined): Block | null => (b && b.lane !== 'fun' ? b : null)
