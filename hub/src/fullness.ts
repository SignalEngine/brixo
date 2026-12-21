// How filling a meal is, from protein share, energy density and fibre (Holt 1995 satiety index, Diet Doctor's scoring).
export type FullnessInput = { kcal: number; proteinG: number; fibreG?: number | null; grams?: number | null; isDrink?: boolean | null }
export type Fullness = 'high' | 'medium' | 'low'

export function fullness(m: FullnessInput): Fullness {
  if (!(m.kcal > 0) || !(m.grams && m.grams > 0) || m.fibreG == null) return 'medium' // no weight or fibre, no verdict
  let pts = 0
  if (m.grams && m.grams > 0) { // no weight, no density points
    const density = m.kcal / m.grams
    pts += density <= 1.0 ? 2 : density <= 1.8 ? 1 : density >= 3.5 ? -1 : 0
  }
  const share = (m.proteinG * 4) / m.kcal
  pts += share >= 0.3 ? 2 : share >= 0.2 ? 1 : 0
  const fibre = ((m.fibreG ?? 0) / m.kcal) * 100
  pts += fibre >= 2.5 ? 2 : fibre >= 1.2 ? 1 : 0
  if (m.isDrink) pts -= 1
  return pts >= 4 ? 'high' : pts <= 1 ? 'low' : 'medium'
}

// The one extra line under a meal, only when it matters; null for medium and for small meals.
export function fullnessLine(m: FullnessInput): string | null {
  const f = fullness(m)
  if (f === 'high' && m.kcal >= 150) return 'Should keep you full for a while.'
  if (f === 'low' && m.kcal >= 300) return "Won't keep you full long: not much protein or fibre."
  return null
}
