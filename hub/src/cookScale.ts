import type { Cook, Ingredient, Recipe, Slide } from './cookSlides.js'

// Cooking v3: the calorie target scales the recipe in code. Pure: no db, no clock, no model.
// Slides write amounts as {id} tokens; the Hub fills them at the two face exits (fillTokens).

export type Qty = { n: number; unit: 'g' | 'ml' | 'tbsp' | 'tsp' | 'count' | string }

const FRAC: Record<string, number> = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3 }
const NUM = /^(\d+(?:\.\d+)?)?\s*([½¼¾⅓⅔])?\s*([a-z]*)$/i

/** "300 g", "1 kg" (1000 g), "1 l" (1000 ml), "½ tsp", "2 cloves", "2". null: to taste, a handful, "1 x 400 g tin". */
export function parseQty(qty: string): Qty | null {
  const m = NUM.exec(qty.trim())
  if (!m || (m[1] === undefined && !m[2])) return null
  const n = (m[1] ? Number(m[1]) : 0) + (m[2] ? FRAC[m[2]] : 0)
  const unit = m[3].toLowerCase()
  if (!(n > 0)) return null
  if (unit === 'kg') return { n: n * 1000, unit: 'g' }
  if (unit === 'l') return { n: n * 1000, unit: 'ml' }
  return { n, unit: unit || 'count' }
}

const half = (n: number) => { const w = Math.floor(n); return n - w === 0.5 ? `${w || ''}½` : String(w) }
const roundTo = (n: number, step: number) => Math.round(n / step) * step

/** Kitchen amounts: g to 5 (10 above 100), ml to 10, tbsp/tsp to a half, counts whole; never below the unit's smallest step. */
export function renderQty(q: Qty): string {
  if (q.unit === 'g') return `${Math.max(5, roundTo(q.n, q.n > 100 ? 10 : 5))} g`
  if (q.unit === 'ml') return `${Math.max(10, roundTo(q.n, 10))} ml`
  if (q.unit === 'tbsp' || q.unit === 'tsp') return `${half(Math.max(0.5, roundTo(q.n, 0.5)))} ${q.unit}`
  const n = Math.max(1, Math.round(q.n))
  return q.unit === 'count' ? String(n) : `${n} ${q.unit}`
}

const STAPLE = new Set(['salt', 'pepper', 'peppercorn', 'paprika', 'cumin', 'turmeric', 'cinnamon', 'nutmeg', 'cayenne', 'oregano', 'thyme', 'rosemary', 'sage', 'parsley', 'basil', 'coriander', 'mint', 'dill', 'chive', 'bay', 'masala', 'spice', 'herb', 'garlic', 'ginger', 'chilli', 'chili', 'lemon', 'lime', 'vinegar', 'water', 'cardamom', 'clove', 'fennel', 'mustard', 'saffron', 'curry', 'seasoning'])
const ASSUMED_EXTRA = new Set(['oil', 'stock', 'sugar', 'flour', 'butter'])
const root = (w: string) => w.replace(/(?:es|s)$/, '')
// Words that name a part or form of the food before them: "garlic cloves", "lemon juice", "chilli flakes", "stock cube".
const PART = new Set(['clove', 'leave', 'leaf', 'powder', 'flake', 'seed', 'sprig', 'root', 'juice', 'zest', 'wedge', 'stick', 'pod', 'granule', 'thread', 'cube', 'stalk', 'pot', 'spray'])
/** The head noun: the last word before a comma, bracket or "to taste", skipping part words. "lemon chicken" -> chicken, "garlic cloves" -> garlic. */
const headWord = (s: string): string => {
  const w = s.toLowerCase().split(/[,(]|\bto (?:taste|serve|garnish|finish)\b|\bfor\b|\boptional\b|\bplus\b/)[0].match(/[a-z]+/g)?.map(root) ?? []
  while (w.length > 1 && (PART.has(w[w.length - 1]) || PART.has(`${w[w.length - 1]}e`))) w.pop()
  return w[w.length - 1] ?? ''
}

// Compound foods whose head noun is a staple or assumed word but are real ingredients: scaled, and asked about when missing.
const COMPOUND = /\b(?:(?:red|green|yellow|orange|bell|sweet|chil+i)\s+peppers?|peanut\s+butter|(?:almond|coconut|rice|gram|chickpea|buckwheat|spelt)\s+flour)\b/i
/** Spices, salt, pepper, herbs, aromatics, acids and water: never scaled. Decided by the head noun only. */
export const isStaple = (item: string): boolean => { const h = headWord(item); return !COMPOUND.test(item) && (STAPLE.has(h) || STAPLE.has(`${h}e`)) }
/** What a kitchen always has: staples plus oil, stock, sugar, flour, butter. Never asked about as missing. */
export const isAssumed = (item: string): boolean => !COMPOUND.test(item) && (isStaple(item) || ASSUMED_EXTRA.has(headWord(item)))

const sumKcal = (ings: Ingredient[]) => Math.round(ings.reduce((a, i) => a + i.kcal, 0))
const sumProtein = (ings: Ingredient[]) => Math.round(ings.reduce((a, i) => a + i.proteinG, 0))
const baseOf = (i: Ingredient) => i.base ?? { qty: i.qty, kcal: i.kcal, proteinG: i.proteinG }
const CLAMP = [0.4, 1.5] as const

/** Scale to `target` kcal each. Only scale:true, non-staple ingredients with a parseable amount move (grain water is staple by name but scale:true, so it follows). target null: base amounts. */
export function scaleRecipe(r: Recipe, target: number | null): { recipe: Recipe; clamped: false | 'low' | 'high' } {
  const movable = (i: Ingredient) => i.scale === true && (!isStaple(i.item) || /\bwater\b/i.test(i.item)) && parseQty(baseOf(i).qty) !== null
  let f = 1, clamped: false | 'low' | 'high' = false
  if (target !== null) {
    const fixed = r.ingredients.filter((i) => !movable(i)).reduce((a, i) => a + baseOf(i).kcal, 0)
    const scalable = r.ingredients.filter(movable).reduce((a, i) => a + baseOf(i).kcal, 0)
    if (scalable > 0) {
      const raw = (target * r.people - fixed) / scalable
      f = Math.min(CLAMP[1], Math.max(CLAMP[0], raw))
      if (f !== raw) clamped = raw < CLAMP[0] ? 'low' : 'high'
    }
  }
  const ingredients = r.ingredients.map((i): Ingredient => {
    const b = baseOf(i)
    if (!movable(i)) return { ...i, qty: b.qty, kcal: b.kcal, proteinG: b.proteinG, }
    const q = parseQty(b.qty)!
    const qty = target === null ? b.qty : renderQty({ n: q.n * f, unit: q.unit })
    const ratio = target === null ? 1 : parseQty(qty)!.n / q.n
    return { ...i, base: b, qty, kcal: Math.round(b.kcal * ratio), proteinG: Math.round(b.proteinG * ratio) }
  })
  return { recipe: { ...r, ingredients, totals: { kcal: sumKcal(ingredients), proteinG: sumProtein(ingredients) } }, clamped }
}

const FRACTION = { half: 0.5, third: 1 / 3, quarter: 0.25 } as const
const TOKEN = /\{([a-z0-9-]{1,24})(?::(half|third|quarter))?\}/g

/** {id} -> its amount; {id:half|third|quarter} -> that part, rendered. An unknown id is removed. The result never holds a brace. */
export function fillTokens(text: string, ings: Ingredient[]): string {
  const out = text.replace(TOKEN, (m: string, id: string, part: keyof typeof FRACTION | undefined, at: number) => {
    const ing = ings.find((i) => i.id === id)
    if (!ing) return ''
    // no measurable amount ("to taste", ""): the item name, or nothing when the slide already names it ("{salt} salt")
    const named = () => text.slice(at + m.length).trimStart().toLowerCase().startsWith((ing.item.toLowerCase().match(/[a-z]+/) ?? [''])[0].replace(/s$/, ''))
    if (!part) return parseQty(ing.qty) ? ing.qty : named() ? '' : ing.item
    const q = parseQty(ing.qty)
    return q ? renderQty({ n: q.n * FRACTION[part], unit: q.unit }) : `${part} the ${ing.item}`
  })
  return out.replace(/[{}]/g, '').replace(/\s+([,.;:!?])/g, '$1').replace(/\s{2,}/g, ' ').trim()
}

/** Every text on a slide that may hold an amount; the one list both the fill and the literal check use. */
export const slideTexts = (s: Slide): string[] => [s.text, ...(s.tip ? [s.tip] : []), ...(s.items?.map((i) => i.how) ?? []), ...(s.timer?.after ? [s.timer.after] : [])]
const usesToken = (s: Slide, id: string) => slideTexts(s).some((t) => t.includes(`{${id}}`) || t.includes(`{${id}:`))

/** Set (or drop, null) the calorie target and scale the recipe. An ingredient he has ticked, or a slide he has reached names, keeps the amount he saw. */
export function applyTarget(c: Cook, target: number | null, before: Cook = c): Cook {
  const s = scaleRecipe(c.recipe, target)
  const seen = c.recipe.slides.slice(1, c.reached + 1)
  const ingredients = s.recipe.ingredients.map((n, i) => {
    const o = before.recipe.ingredients.find((x) => x.id === n.id)
    return o && (c.got.includes(i) || seen.some((sl) => usesToken(sl, o.id))) ? { ...n, qty: o.qty, kcal: o.kcal, proteinG: o.proteinG } : n
  })
  const { target: _t, clamped: _c, ...rest } = c
  return { ...rest, recipe: { ...s.recipe, ingredients, totals: { kcal: sumKcal(ingredients), proteinG: sumProtein(ingredients) } }, ...(target !== null ? { target } : {}), ...(target !== null && s.clamped ? { clamped: s.clamped } : {}) }
}

/** The cook as the face and the voice see it: amount tokens filled. */
export function forFace<T extends Cook>(c: T): T {
  const f = (t: string) => fillTokens(t, c.recipe.ingredients)
  const slides = c.recipe.slides.map((s): Slide => ({
    ...s, text: f(s.text), ...(s.tip ? { tip: f(s.tip) } : {}),
    ...(s.items ? { items: s.items.map((i) => ({ ...i, how: f(i.how) })) } : {}),
    ...(s.timer?.after ? { timer: { ...s.timer, after: f(s.timer.after) } } : {}),
  }))
  return { ...c, recipe: { ...c.recipe, slides } }
}

export const eachKcal = (c: Cook): number => Math.round(c.recipe.totals.kcal / c.recipe.people)
