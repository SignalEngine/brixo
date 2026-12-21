import { applyTarget, slideTexts } from './cookScale.js'
import { checkSlides, nameKey, pinLiterals, totals, words, type Cook, type Ingredient, type Slide } from './cookSlides.js'

// Merges that touch only what he has not reached yet. Pure.
export type Rest = { slides: (Slide & { was: number | null })[]; ingredients: Ingredient[] }

const mentions = (s: Slide, ing: Ingredient): boolean => {
  const w = words(ing.item)
  if (!w.length) return false
  const tw = words(s.text)
  return w.every((x) => tw.includes(x)) || !!s.items?.some((i) => { const iw = words(i.item); return w.every((x) => iw.includes(x)) })
}

/** The new ingredient list and the remapped ticks. replace: the model's list wins, except what is ticked or already used. append: the old list plus new names. */
export function mergeIngredients(c: Cook, next: Ingredient[], mode: 'replace' | 'append', drop?: Set<string>): { ingredients: Ingredient[]; got: number[] } {
  const old = c.recipe.ingredients
  const pool = new Map<string, Ingredient[]>()
  for (const n of next) { const k = nameKey(n.item); pool.set(k, [...(pool.get(k) ?? []), n]) }
  const out: Ingredient[] = [], remap = new Map<number, number>()
  if (mode === 'append') {
    old.forEach((o, i) => { remap.set(i, out.length); out.push(o); const l = pool.get(nameKey(o.item)); if (l?.length) l.shift() })
  } else {
    old.forEach((o, i) => {
      const ticked = c.got.includes(i), l = pool.get(nameKey(o.item))
      const n = l?.shift()
      if (n) {
        remap.set(i, out.length)
        // a returned amount equal to the CURRENT (scaled) one is an echo, not a new base: the old base stays, so the target never compounds
        const echo = !!o.base && (n.qty === o.qty || n.qty === o.base.qty)
        out.push(ticked || (echo && n.qty !== o.qty) ? o : { ...o, qty: n.qty, kcal: n.kcal, proteinG: n.proteinG, base: echo ? o.base : { qty: n.qty, kcal: n.kcal, proteinG: n.proteinG }, ...(n.qty !== (o.base?.qty ?? o.qty) ? { updated: true as const } : {}) })
      } else if (ticked || (c.step === 0 && !drop?.has(o.id)) || c.recipe.slides.slice(0, c.reached + 1).some((s) => mentions(s, o))) { // on the Get out slide no row goes, bar one he said he cannot get (drop)
        remap.set(i, out.length); out.push(o)
      }
    })
  }
  const ids = new Set(out.map((o) => o.id))
  for (const l of pool.values()) for (const n of l) { let id = n.id; for (let k = 2; ids.has(id); k++) id = `${n.id.slice(0, 20)}-${k}`; ids.add(id); out.push({ ...n, id, added: true }) }
  return { ingredients: out, got: c.got.flatMap((i) => (remap.has(i) ? [remap.get(i)!] : [])).sort((a, b) => a - b) }
}

const same = (a: Slide | undefined, b: Slide): boolean =>
  !!a && a.text === b.text && a.tip === b.tip && JSON.stringify(a.timer) === JSON.stringify(b.timer) && JSON.stringify(a.items) === JSON.stringify(b.items) && a.during === b.during

/** Research lands: slides up to `reached` never change. null: nothing to merge, or the merged order fails the check. */
export function mergeResearch(c: Cook, rest: Rest, at: string): Cook | null {
  const from = rest.slides.findIndex((s) => s.was !== null && s.was > c.reached)
  if (from < 0) return null
  const tail: Slide[] = rest.slides.slice(from).map(({ was, ...s }) => {
    const { updated: _u, ...clean } = s
    return was === null || !same(c.recipe.slides[was], clean) ? { ...clean, updated: true as const } : clean
  })
  const slides = [...c.recipe.slides.slice(0, c.reached + 1), ...tail]
  if (checkSlides(slides).length) return null
  const m = mergeIngredients(c, rest.ingredients, 'replace'), ingredients = pinLiterals(slides, m.ingredients)
  const ticks: Record<string, number[]> = {}
  for (const [k, v] of Object.entries(c.ticks)) if (Number(k) <= c.reached) ticks[k] = v
  return applyTarget({
    ...c, recipe: { ...c.recipe, slides, ingredients, totals: totals(ingredients) },
    got: m.got, done: c.done.filter((i) => i <= c.reached), ticks, at,
  }, c.target ?? null, c)
}

/** A change ask: the new slides go in right after `reached`. null: the order fails the check or the recipe gets too long. */
export function mergeChange(c: Cook, add: { slides: Slide[]; ingredients: Ingredient[] }, at: string): Cook | null {
  const slides = [...c.recipe.slides.slice(0, c.reached + 1), ...add.slides.map((s) => ({ ...s, updated: true as const })), ...c.recipe.slides.slice(c.reached + 1)]
  if (slides.length - 1 > 20 || checkSlides(slides).length) return null
  const m = mergeIngredients(c, add.ingredients, 'append'), ingredients = pinLiterals(slides, m.ingredients)
  const k = add.slides.length
  return applyTarget({
    ...c, recipe: { ...c.recipe, slides, ingredients, totals: totals(ingredients) },
    got: m.got, done: c.done.map((i) => (i > c.reached ? i + k : i)), at,
  }, c.target ?? null, c)
}

/** Missing items at the end of Get out: every slide after Get out is replaced; a row the model leaves out of an id in `ids` goes. Moves on to step 1. null: the order fails the check or the recipe is the wrong size. */
export function mergeMissing(c: Cook, add: { slides: Slide[]; ingredients: Ingredient[] }, ids: string[], at: string): Cook | null {
  const slides = [c.recipe.slides[0], ...add.slides.map((s) => ({ ...s, updated: true as const }))]
  if (slides.length < 4 || slides.length - 1 > 20 || checkSlides(slides).length) return null
  const m = mergeIngredients(c, add.ingredients, 'replace', new Set(ids)), ingredients = pinLiterals(slides, m.ingredients)
  // a slide that still names a dropped item ("Add {potato} potatoes") would tell him to add food he has not got
  const gone = ids.filter((id) => !ingredients.some((i) => i.id === id))
  if (slides.some((s) => slideTexts(s).some((t) => gone.some((id) => t.includes(`{${id}}`) || t.includes(`{${id}:`))))) return null
  const { missing: _m, ...rest } = c
  const scaled = applyTarget({ // nothing is seen yet (reached 0): the new slides take the new amounts; then he moves on to step 1
    ...rest, recipe: { ...c.recipe, slides, ingredients, totals: totals(ingredients) },
    got: m.got, done: [], ticks: {}, step: 0, reached: 0, started: true, at,
  }, c.target ?? null, c)
  return { ...scaled, step: 1, reached: 1 }
}
