// The Health words the app and the desk's Health card (hub/src/deskCards.ts) both say, so they cannot drift apart. No imports: the server loads this file too.
const n = new Intl.NumberFormat('en-GB').format // same grouping as the evening note

export const NO_TARGET = 'Add height, age and weight to get a calorie target.'

// The one answer the food card gives: how much can still be eaten today.
export function foodHero(kcal: number, target: number | null, steps?: { bonus: number; today: number }): { num: string; word: 'left' | 'over'; sub: string } | null {
  if (target === null) return null
  const eaten = Math.round(kcal)
  if (eaten > target) return { num: n(eaten - target), word: 'over', sub: `eaten ${n(eaten)} of ${n(target)}` }
  const extra = steps && steps.bonus >= 10 ? ` · includes +${n(steps.bonus)} for steps` : ''
  return { num: n(target - eaten), word: 'left', sub: eaten === 0 ? 'nothing eaten yet' : `${n(target)} target − ${n(eaten)} eaten${extra}` }
}

export function proteinLine(p: { eaten: number; target: number }): { frac: number; text: string } {
  if (p.eaten >= p.target) return { frac: 1, text: `Protein hit · ${p.eaten} g` }
  return { frac: p.eaten / p.target, text: `Protein ${p.eaten} of ${p.target} g · ${p.target - p.eaten} g to go` }
}

export const burntWords = (soFar: number): string => `about ${n(soFar)} kcal`
export const stepsWords = (steps: number): string => n(steps)

export const burnLine = (b: { stepsToday: number | null; soFar: number }): string =>
  `${b.stepsToday === null ? '' : `${n(b.stepsToday)} steps · `}about ${n(b.soFar)} kcal burnt so far`

export function hm(min: number): string {
  const t = Math.max(0, Math.round(min))
  const h = Math.floor(t / 60)
  return h > 0 ? `${h}h ${t % 60}m` : `${t}m`
}

// How long a night was, in two forms. The screen: "7 h 10 min". The voice: words, as TTS reads "h" as a letter.
const sleepParts = (min: number, hours: (h: number) => string, minutes: (m: number) => string): string => {
  const t = Math.round(min), h = Math.floor(t / 60), m = t % 60
  return h === 0 ? minutes(m) : m === 0 ? hours(h) : `${hours(h)} ${minutes(m)}`
}
export const sleepLength = (min: number): string => sleepParts(min, (h) => `${h} h`, (m) => `${m} min`)
export const sleepSpoken = (min: number): string => sleepParts(min, (h) => `${h} ${h === 1 ? 'hour' : 'hours'}`, (m) => `${m} ${m === 1 ? 'minute' : 'minutes'}`)

// One row of the desk's Health card under the calories: a short label, the value, a smaller second line, and the protein bar's share.
export type HealthRow = { label: string; value: string; sub?: string; frac?: number }

export const napLine = (asleepMin: number, napMin: number): string => `Plus a ${hm(napMin)} nap: ${hm(asleepMin + napMin)} in total.`
