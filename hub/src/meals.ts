import { londonMinuteOfDay } from './day.js'
import type { Store } from './store.js'

export type MealGroup = { label: string; from: string; to: string; kcal: number; proteinG: number; items: string[]; ids: number[] }

const JOIN_MS = 45 * 60_000
const hm = (iso: string) => { const m = londonMinuteOfDay(iso); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` }
// Label comes from the group's LAST item: tonight's dinner started at 16:59.
const labelAt = (iso: string) => { const m = londonMinuteOfDay(iso); return m < 660 ? 'Breakfast' : m < 900 ? 'Lunch' : m < 1020 ? 'Snack' : 'Dinner' }

// Today's meal logs in time order; a log joins the previous group when it is within 45 min of that group's last item.
export function mealGroups(store: Store, day: string): MealGroup[] {
  const logs = store.logsOn(day).filter((l) => l.kind === 'meal').sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id)
  const groups: (MealGroup & { last: string })[] = []
  for (const l of logs) {
    const g = groups.at(-1)
    if (g && Date.parse(l.at) - Date.parse(g.last) <= JOIN_MS) {
      g.kcal += l.kcal ?? 0; g.proteinG += l.proteinG ?? 0; g.items.push(l.name); g.ids.push(l.id); g.last = l.at; g.to = hm(l.at)
    } else groups.push({ label: '', from: hm(l.at), to: hm(l.at), kcal: l.kcal ?? 0, proteinG: l.proteinG ?? 0, items: [l.name], ids: [l.id], last: l.at })
  }
  const seen: Record<string, number> = {}
  return groups.map(({ last, ...g }) => {
    const base = labelAt(last)
    seen[base] = (seen[base] ?? 0) + 1
    return { ...g, kcal: Math.round(g.kcal), proteinG: Math.round(g.proteinG * 10) / 10, label: seen[base] > 1 ? `${base} ${seen[base]}` : base }
  })
}

// The group a just-logged meal belongs to, when it joined an earlier one; null for the first item of a group.
export const joinedGroup = (store: Store, day: string, logId: number): MealGroup | null => {
  const g = mealGroups(store, day).find((x) => x.ids.includes(logId))
  return g && g.ids.length > 1 ? g : null
}
