import { londonMinuteOfDay, localDay } from './day.js'
import { actualMinutes } from './guess.js'
import type { Store } from './store.js'
import type { Side } from './types.js'

// The pieces of /today that the desk cards also show. One function each, so a desk number cannot drift from the app.

export const kcalToday = (store: Store, day: string): number => store.logsOn(day).reduce((sum, l) => sum + (l.kcal ?? 0), 0)

export function todayTasks(store: Store, side: Side, day: string) {
  const spent = actualMinutes(store.db)
  return store.listActive(side).map((t) => ({ ...t, actualMin: spent.get(t.id) ?? 0, pinned: t.pinnedDay === day, parentTitle: t.parentId === null ? null : store.listTasks().find((p) => p.id === t.parentId)?.title ?? null }))
}
