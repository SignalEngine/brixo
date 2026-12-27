import { atDesk } from './deskFirst.js'
// What an Engineer talk (tile or call-back) gets from the conversation. why: what ended the last question that got no answer.
export type EngineerIo = {
  call: boolean
  ask: (q: string) => Promise<string | null>
  confirm: (q: string) => Promise<boolean>
  show: (job: number) => void
  say: (line: string) => void
  why: () => 'silence' | 'stop' | null
  accept: () => void // a call: his first words are kept in the record only from here
}
// A line with `played` ends the talk; it is told whether the line was heard to its end.
export type EngineerEnd = string | { line: string; played?: (ok: boolean) => void }

import type { Store } from './store.js'
import { londonHm } from './turns.js'

// May the docked phone call him back about a design? server.ts wires it: it opens the Hub's port on import, so the rules live here.
const PAGE_MS = 90_000
const JUST_ANSWERED_MS = 15 * 60_000

export function createCallGate(d: { store: Store; now: () => string; cooking: () => boolean }) {
  let askedAt = -Infinity // the last time the desk page asked for a call: kept in memory on purpose
  const callable = (): boolean => {
    const now = d.now()
    return atDesk(d.store, now) && d.store.getSetting('desk_quiet', '') !== 'on' && !d.cooking() && Date.parse(now) - askedAt <= PAGE_MS
  }
  const canCall = (job: { answeredAt: string | null }): boolean => {
    if (!callable()) return false
    const now = d.now(), hm = londonHm(now)
    return (hm >= '07:00' && hm < '22:00') || (!!job.answeredAt && Date.parse(now) - Date.parse(job.answeredAt) <= JUST_ANSWERED_MS)
  }
  return { asked: (): void => void (askedAt = Date.parse(d.now())), callable, canCall }
}
