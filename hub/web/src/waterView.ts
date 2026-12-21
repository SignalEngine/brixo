import type { Water } from './types'

// Same rule as the server's waterLine: litres to 2 places, trailing zero dropped.
export const litres = (ml: number): string => String(Number((ml / 1000).toFixed(2)))
export const DEFAULT_WATER: Water = { ml: 0, goal: 2000, glass: 300, byNow: 0, lastId: null }
// Why today's goal is its number. Nothing before the server says (no base yet).
export const extrasText = (w: Water): string =>
  w.base === undefined ? '' : !w.extras?.length ? (w.goal < w.base ? `Your limit, ${litres(w.goal)} L` : `Base ${litres(w.base)} L, no gym or heat extra today`) :
  [...(w.extras ?? []).map((e) => `${e.why === 'gym' ? 'Gym' : (w.heatC ?? 0) >= 30 ? 'Hot day' : 'Warm day'} +${e.ml}`),
    ...(w.extras?.length && w.base !== undefined && w.goal < w.base + w.extras.reduce((n, e) => n + e.ml, 0) ? [`capped at ${litres(w.goal)} L`] : [])].join(' · ')
export const paceText = (w: Water): string => (w.ml >= w.byNow ? 'On track' : `${w.byNow - w.ml} ml behind`)
export const pct = (ml: number, goal: number): number => (goal > 0 ? Math.min(100, Math.max(0, (ml / goal) * 100)) : 0)
export const waterKeys = (glass: number): { label: string; ml: number }[] => [
  { label: '+½ glass', ml: Math.round(glass / 2) },
  { label: '+Glass', ml: glass },
  { label: '+500 ml', ml: 500 },
]
// True once per crossing: the add that takes the total from below the goal to the goal or past it.
export const crossedGoal = (before: number, after: number, goal: number): boolean => before < goal && goal <= after
