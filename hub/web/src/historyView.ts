
export type HistoryHow = 'timed' | 'pages' | 'audible'
export interface HistoryDay {
  day: string
  food: { kcal: number; proteinG: number; kcalTarget: number | null; meals: { name: string; kcal: number | null; proteinG: number | null; at: string }[] }
  weight: { kg: number | null; weekChangeKg: number | null }
  health: { sleepMin: number | null; steps: number | null; restingHr: number | null }
  books: { bookId: number; title: string; pages: number | null; minutes: number | null; how: HistoryHow | null }[]
  work: { blocks: number; focusMin: number; done: { title: string; lane: string | null }[] }
}

export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

export const NOTHING = 'Nothing logged'
const MINUS = '−'
const num = (n: number) => Math.round(n).toLocaleString('en-GB')

// 7 day keys ending on `end`, oldest first.
export const weekDays = (end: string): string[] => Array.from({ length: 7 }, (_, i) => addDays(end, i - 6))

// The strip first ends on today, so yesterday is in it. ‹ and › move it, and the picked day with it, by 7 days; › stops once the strip holds today.
export const canGoForward = (end: string, today: string): boolean => end < today
export function shiftWeek(end: string, picked: string, dir: -1 | 1, today: string): { end: string; picked: string } {
  if (dir === 1 && !canGoForward(end, today)) return { end, picked }
  // › never passes today (a page left open over midnight has an end that is no longer today)
  const min = (a: string, b: string) => (a < b ? a : b)
  const nEnd = dir === 1 ? min(addDays(end, 7), today) : addDays(end, -7)
  return { end: nEnd, picked: min(addDays(picked, dir * 7), nEnd) }
}

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const dayKey = (day: string): { weekday: string; date: string } => {
  const d = new Date(`${day}T12:00:00Z`)
  return { weekday: WD[d.getUTCDay()], date: String(d.getUTCDate()) }
}
export const dayLabel = (day: string): string => {
  const d = new Date(`${day}T12:00:00Z`)
  return `${WD[d.getUTCDay()]} ${d.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]}`
}

export const hm = (min: number): string => {
  const m = Math.max(0, Math.round(min))
  return m < 60 ? `${m}m` : m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 60)}h`
}

export const foodLine = (f: HistoryDay['food']): string => `${num(f.kcal)} kcal · ${num(f.proteinG)} g protein`
// 0-100 of the target; null when there is no target.
export const foodPct = (f: HistoryDay['food']): number | null => (f.kcalTarget && f.kcalTarget > 0 ? Math.min(100, Math.round((f.kcal / f.kcalTarget) * 100)) : null)
export const foodTargetText = (f: HistoryDay['food']): string | null => (f.kcalTarget ? `of ${num(f.kcalTarget)} kcal` : null)
export const mealKcal = (m: { kcal: number | null }): string => (m.kcal === null ? '—' : `${num(m.kcal)} kcal`)
export const foodEmpty = (f: HistoryDay['food']): boolean => f.meals.length === 0 && f.kcal === 0

export const kgText = (kg: number): string => `${kg.toFixed(1)} kg`
export const changeText = (c: number | null): string | null => (c === null ? null : c === 0 ? 'no change on the week' : `${c < 0 ? MINUS : '+'}${Math.abs(c).toFixed(1)} on the week`)

export const healthRows = (h: HistoryDay['health']): { label: string; value: string }[] => [
  { label: 'Sleep', value: h.sleepMin === null ? '—' : hm(h.sleepMin) },
  { label: 'Steps', value: h.steps === null ? '—' : `${num(h.steps)} steps` },
  { label: 'Resting HR', value: h.restingHr === null ? '—' : `${Math.round(h.restingHr)} bpm` },
]
export const healthEmpty = (h: HistoryDay['health']): boolean => h.sleepMin === null && h.steps === null && h.restingHr === null

export const HOW_CHIP: Record<HistoryHow, string> = { pages: 'from pages', audible: 'Audible', timed: 'timed' }
export const bookRow = (b: HistoryDay['books'][number]): { title: string; detail: string; chip: string | null } => ({
  title: b.title,
  detail: [b.pages !== null ? `${b.pages} ${b.pages === 1 ? 'page' : 'pages'}` : null, b.minutes !== null ? hm(b.minutes) : null].filter(Boolean).join(' · '),
  chip: b.how ? HOW_CHIP[b.how] : null,
})
// Card head: the day's reading time when any book has it, else its pages.
export const booksHead = (books: HistoryDay['books']): string | null => {
  const min = books.reduce((n, b) => n + (b.minutes ?? 0), 0), pages = books.reduce((n, b) => n + (b.pages ?? 0), 0)
  return min > 0 ? hm(min) : pages > 0 ? `${pages} ${pages === 1 ? 'page' : 'pages'}` : null
}

export const workHead = (w: HistoryDay['work']): string | null => (w.done.length ? `${w.done.length} done` : null)
export const focusRow = (w: HistoryDay['work']): string => `${w.blocks} · ${hm(w.focusMin)}`
export const workEmpty = (w: HistoryDay['work']): boolean => w.blocks === 0 && w.done.length === 0
