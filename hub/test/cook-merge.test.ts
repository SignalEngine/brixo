import { describe, expect, it } from 'vitest'
import { mergeChange, mergeIngredients, mergeResearch, type Rest } from '../src/cookMerge.js'
import { scaleRecipe } from '../src/cookScale.js'
import { CURRY } from './cook-fixture.js'
import { checkSlides, GETOUT, newCook, totals, type Cook, type Ingredient, type Slide } from '../src/cookSlides.js'

function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const NAMES = ['onion', 'garlic', 'rice', 'chicken', 'tomato', 'oil', 'salt', 'pepper', 'lime', 'yoghurt']
const ingr = (item: string, qty = '1', kcal = 10): Ingredient => ({ id: item.toLowerCase().replace(/[^a-z0-9]+/g, '-'), item, qty, kcal, proteinG: 1 })
const AT = '2026-11-24T10:00:00.000Z'

function randomCook(rnd: () => number): Cook {
  const n = 3 + Math.floor(rnd() * 10)
  const slides: Slide[] = [GETOUT]
  for (let i = 1; i <= n; i++) slides.push({ text: 'Do thing ' + i + ' with ' + NAMES[Math.floor(rnd() * NAMES.length)], ...(rnd() < 0.3 ? { timer: { name: 'T' + i, seconds: 60 } } : {}) })
  const ings = NAMES.slice(0, 4 + Math.floor(rnd() * 6)).map((x) => ingr(x))
  const c = newCook({ title: 'x', people: 2, ingredients: ings, slides, totals: totals(ings) }, AT, 'id')
  const reached = Math.floor(rnd() * (n + 1))
  const step = Math.floor(rnd() * (reached + 1))
  return { ...c, step, reached, got: ings.map((_, i) => i).filter(() => rnd() < 0.4), done: slides.map((_, i) => i).filter((i) => i <= reached && rnd() < 0.3), timers: slides.flatMap((s, i) => (s.timer && i <= reached ? [{ name: s.timer.name, endsAt: 1000 + i, seconds: 60, slide: i }] : [])) }
}
function randomRest(c: Cook, rnd: () => number): Rest {
  const k = 1 + Math.floor(rnd() * 6), slides: Rest['slides'] = []
  for (let i = 0; i < k; i++) slides.push({ text: 'New thing ' + i, was: rnd() < 0.25 ? null : Math.floor(rnd() * (c.recipe.slides.length + 2)), ...(rnd() < 0.3 ? { timer: { name: 'N' + i, seconds: 60 } } : {}) })
  const ing = [...c.recipe.ingredients.filter(() => rnd() < 0.6), ...(rnd() < 0.5 ? [ingr('basil', '5 g')] : [])].map((i) => ({ ...i, qty: rnd() < 0.5 ? i.qty : '2' }))
  return { slides, ingredients: ing.length ? ing : [ingr('basil')] }
}

describe('merges never touch a reached slide (seeded property)', () => {
  it('300 random cooks', () => {
    const rnd = mulberry32(20261124)
    let research = 0, change = 0
    for (let n = 0; n < 300; n++) {
      const c = randomCook(rnd)
      const want = JSON.stringify(c.recipe.slides.slice(0, c.reached + 1))
      const tickedNames = c.got.map((i) => c.recipe.ingredients[i].item)
      const outs = [mergeResearch(c, randomRest(c, rnd), AT), mergeChange(c, { slides: [{ text: 'Added a side' }, { text: 'Plate the side' }], ingredients: [ingr('basil')] }, AT)]
      outs.forEach((out, which) => {
        if (!out) return
        which === 0 ? research++ : change++
        expect(JSON.stringify(out.recipe.slides.slice(0, c.reached + 1))).toBe(want)
        expect(out.step).toBe(c.step); expect(out.reached).toBe(c.reached); expect(out.timers).toEqual(c.timers)
        for (const name of tickedNames) expect(out.got.map((i) => out.recipe.ingredients[i].item)).toContain(name)
        expect(checkSlides(out.recipe.slides)).toEqual([])
        expect(out.recipe.totals).toEqual(totals(out.recipe.ingredients))
      })
    }
    expect(research).toBeGreaterThan(30); expect(change).toBeGreaterThan(100) // the property ran on real merges, not only on nulls
  })
})

const fixed = (o: Partial<Cook> = {}): Cook => {
  const slides: Slide[] = [GETOUT, ...[1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ text: 'Slide ' + i, tip: 'tip ' + i }))]
  const ings = [ingr('onion'), ingr('garlic'), ingr('rice')]
  return { ...newCook({ title: 'x', people: 2, ingredients: ings, slides, totals: totals(ings) }, AT, 'id'), step: 3, reached: 3, ...o }
}
const rs = (was: (number | null)[], over: Partial<Slide> = {}): Rest['slides'] => was.map((w, i) => ({ text: w === null ? 'Brand new ' + i : 'Slide ' + w, tip: w === null ? undefined : 'tip ' + w, was: w, ...over }))

describe('research merge', () => {
  it('reached moved on: keeps only the slides from the first was above reached', () => {
    const c = fixed({ step: 5, reached: 5 })
    const out = mergeResearch(c, { slides: rs([3, 4, 5, null, 6, 7]), ingredients: c.recipe.ingredients }, AT)!
    expect(out.recipe.slides.map((s) => s.text)).toEqual([...c.recipe.slides.slice(0, 6).map((s) => s.text), 'Slide 6', 'Slide 7'])
  })
  it('nothing after reached gives null', () => {
    const c = fixed({ step: 5, reached: 5 })
    expect(mergeResearch(c, { slides: rs([1, 2, 5]), ingredients: c.recipe.ingredients }, AT)).toBeNull()
  })
  it('an unchanged slide has no updated flag; a changed tip has it; a new slide has it', () => {
    const c = fixed()
    const slides = rs([4, 5, null]); slides[1] = { ...slides[1], tip: 'a better tip' }
    const out = mergeResearch(c, { slides, ingredients: c.recipe.ingredients }, AT)!
    const tail = out.recipe.slides.slice(4)
    expect(tail[0].updated).toBeUndefined(); expect(tail[1].updated).toBe(true); expect(tail[2].updated).toBe(true)
  })
  it('a ticked ingredient that research drops stays', () => {
    const c = fixed({ got: [1] })
    const out = mergeResearch(c, { slides: rs([4]), ingredients: [ingr('onion'), ingr('rice')] }, AT)!
    expect(out.recipe.ingredients.map((i) => i.item)).toEqual(['onion', 'garlic', 'rice'])
    expect(out.got).toEqual([1])
  })
  it('an unticked ingredient named by a reached slide stays', () => {
    const c = fixed(); c.recipe.slides[2] = { text: 'Chop the onion' }
    const out = mergeResearch(c, { slides: rs([4]), ingredients: [ingr('rice')] }, AT)!
    expect(out.recipe.ingredients.map((i) => i.item)).toEqual(['onion', 'rice'])
  })
  it('a dropped unticked ingredient shifts got correctly', () => {
    const c = fixed({ got: [2] })
    const out = mergeResearch(c, { slides: rs([4]), ingredients: [ingr('onion'), ingr('rice')] }, AT)!
    expect(out.recipe.ingredients.map((i) => i.item)).toEqual(['onion', 'rice'])
    expect(out.got).toEqual([1])
  })
  it('new ingredients are marked added, a changed amount is marked updated', () => {
    const c = fixed()
    const out = mergeResearch(c, { slides: rs([4]), ingredients: [...c.recipe.ingredients.map((i) => ({ ...i, qty: i.item === 'rice' ? '300 g' : i.qty })), ingr('basil')] }, AT)!
    expect(out.recipe.ingredients.find((i) => i.item === 'basil')!.added).toBe(true)
    expect(out.recipe.ingredients.find((i) => i.item === 'rice')!.updated).toBe(true)
    expect(out.recipe.ingredients.find((i) => i.item === 'onion')!.updated).toBeUndefined()
  })
  it('landing at step 0 keeps the index of every existing ingredient', () => {
    const c = fixed({ step: 0, reached: 0, got: [1] })
    const out = mergeResearch(c, { slides: rs([1, 2]), ingredients: [ingr('rice', '9 g'), ingr('basil')] }, AT)!
    expect(out.recipe.ingredients.slice(0, 3).map((i) => i.item)).toEqual(['onion', 'garlic', 'rice'])
    expect(out.recipe.ingredients[3].item).toBe('basil')
    expect(out.got).toEqual([1])
  })
  it('a failing order check gives null', () => {
    const c = fixed()
    expect(mergeResearch(c, { slides: rs([4, 5], { during: 'Nope' }), ingredients: c.recipe.ingredients }, AT)).toBeNull()
  })
})

describe('change merge', () => {
  it('inserts after reached, not after step, when he has gone Back', () => {
    const c = fixed({ step: 1, reached: 3 })
    const out = mergeChange(c, { slides: [{ text: 'Make a sauce' }], ingredients: [ingr('cream')] }, AT)!
    expect(out.recipe.slides[4].text).toBe('Make a sauce'); expect(out.recipe.slides[4].updated).toBe(true)
    expect(out.recipe.slides[5].text).toBe('Slide 4')
    expect(out.recipe.ingredients.at(-1)).toMatchObject({ item: 'cream', added: true })
  })
  it('a bad order or too many slides gives null', () => {
    const c = fixed()
    expect(mergeChange(c, { slides: [{ text: 'a', during: 'Nope' }], ingredients: [] }, AT)).toBeNull()
    expect(mergeChange(c, { slides: Array.from({ length: 13 }, (_, i) => ({ text: 'x' + i })), ingredients: [] }, AT)).toBeNull()
  })
  it('research returning every base amount unchanged marks nothing updated on a scaled cook', () => {
    const scaled = scaleRecipe(CURRY, 500).recipe
    const c = { ...newCook(scaled, AT, 'id'), step: 0, reached: 0 }
    const out = mergeIngredients(c, CURRY.ingredients.map((i) => ({ ...i })), 'replace')
    expect(out.ingredients.filter((i) => i.updated)).toEqual([])
    expect(out.ingredients.map((i) => i.qty)).toEqual(scaled.ingredients.map((i) => i.qty))
  })
  it('append keeps old ingredients and ticks', () => {
    const c = fixed({ got: [0, 2] })
    expect(mergeIngredients(c, [ingr('onion'), ingr('cream')], 'append').got).toEqual([0, 2])
  })
})
