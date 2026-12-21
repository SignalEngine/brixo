import { isoDay, withLondonTime } from './time'
import type { ReminderItem } from './types'

export type CalItem = ReminderItem & { side: 'life' | 'work' }
export interface Cell { day: string; inMonth: boolean; items: CalItem[] }

const DAY_MS = 86_400_000
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const utcDay = (day: string) => Date.parse(`${day}T00:00:00Z`)
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)

// Monday-first weeks (5 or 6) covering `month`. A one-off sits on its London day; a repeating item on every
// matching weekday from `todayIso` on, with that day's own time. Items are ordered by time within a cell.
export function monthCells(month: string, items: CalItem[], todayIso: string): Cell[] {
  const first = utcDay(`${month}-01`)
  const last = new Date(first); last.setUTCMonth(last.getUTCMonth() + 1, 0)
  const start = first - ((new Date(first).getUTCDay() + 6) % 7) * DAY_MS
  const weeks = Math.ceil((last.getTime() - start + DAY_MS) / (7 * DAY_MS))
  const cells: Cell[] = Array.from({ length: weeks * 7 }, (_, i) => {
    const day = iso(start + i * DAY_MS)
    return { day, inMonth: day.startsWith(month), items: [] }
  })
  const at = new Map(cells.map((c) => [c.day, c]))
  for (const r of items) {
    if (!r.repeatSpec) { at.get(isoDay(r.dueAt))?.items.push(r); continue }
    for (const c of cells) {
      if (c.day < todayIso || !r.repeatSpec.days.includes(WEEKDAYS[new Date(utcDay(c.day)).getUTCDay()])) continue
      c.items.push({ ...r, dueAt: withLondonTime(`${c.day}T12:00:00Z`, r.repeatSpec.time) })
    }
  }
  for (const c of cells) c.items.sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.id - b.id)
  return cells
}
