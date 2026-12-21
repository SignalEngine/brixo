import { londonMinuteOfDay, localDay } from './day.js'
import type { Store } from './store.js'

// One shared limit for every unprompted reading push (previously-on briefs, new-release alerts). The morning card is not a push and is not counted.
export const READING_PUSH_CAP = 3 // per London day
const QUIET_FROM = 22 * 60 + 30, QUIET_TO = 7 * 60 + 30

export const isQuiet = (nowIso: string): boolean => { const m = londonMinuteOfDay(nowIso); return m >= QUIET_FROM || m < QUIET_TO }

const sentToday = (store: Store, day: string): number => { const [d, n] = store.getSetting('reading_push', '').split(' '); return d === day ? Number(n) || 0 : 0 }

export const pushAllowed = (store: Store, nowIso: string): boolean => !isQuiet(nowIso) && sentToday(store, localDay(nowIso)) < READING_PUSH_CAP

export function notePushed(store: Store, nowIso: string): void {
  const day = localDay(nowIso)
  store.setSetting('reading_push', `${day} ${sentToday(store, day) + 1}`)
}

// Check AND take a slot in one synchronous step, so two passes awaiting a send cannot both pass the cap. Give it back with releasePush if nothing went out.
export function reservePush(store: Store, nowIso: string): boolean {
  if (!pushAllowed(store, nowIso)) return false
  notePushed(store, nowIso)
  return true
}

export function releasePush(store: Store, nowIso: string): void {
  const day = localDay(nowIso), n = sentToday(store, day)
  if (n > 0) store.setSetting('reading_push', `${day} ${n - 1}`)
}
