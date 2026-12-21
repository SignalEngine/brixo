import { describe, expect, it } from 'vitest'
import { applyTarget, eachKcal, forFace, parseQty, scaleRecipe } from '../src/cookScale.js'
import { CURRY } from './cook-fixture.js'
import { buildRecipe, checkSlides, pinLiterals, newCook, parseCook, parseIngredients, type Cook, type Ingredient } from '../src/cookSlides.js'
import { carryOn, cookStep, haveAnswer, kcalAnswer, missingOpenForm, readyLine, stepLine, unticked, untickedAll, usedAnswer, usedLine } from '../src/cooking.js'
import { mergeChange, mergeMissing, mergeResearch } from '../src/cookMerge.js'
import { createMissingAdapt, createMissingAsk } from '../src/cookResearch.js'

const AT = '2026-11-25T12:00:00.000Z'
const SLIDES = [{ text: 'Fry {chicken} with {onion} in {oil}' }, { text: 'Add {rice} and 300 ml water', timer: { name: 'Rice', seconds: 600 } }, { text: 'Stir in {potato}' }, { text: 'Add {yoghurt:half} at the end' }]
const base = (): Cook => newCook(buildRecipe({ title: 'Chicken curry', ingredients: CURRY.ingredients, slides: SLIDES }, 2), AT, 'c1')
const qty = (c: Cook, id: string) => c.recipe.ingredients.find((i) => i.id === id)!.qty
const rest = (c: Cook) => c.recipe.slides.slice(1).map((s, k) => ({ ...s, was: k + 1 }))

describe('v3 parsing and the slide check', () => {
  it('parseIngredients keeps id and scale, fixes a duplicate or bad id', () => {
    const l = parseIngredients([{ id: 'rice', item: 'Rice', qty: '150 g', kcal: 500, proteinG: 10, scale: true }, { id: 'rice', item: 'More rice', qty: '1', kcal: 1, proteinG: 0 }, { id: 'Bad Id!', item: 'Salt', qty: '', kcal: 0, proteinG: 0 }], 1, 5)!
    expect(l[0]).toMatchObject({ id: 'rice', scale: true }); expect(l[1].id).not.toBe('rice'); expect(l[2].id).toMatch(/^i2/); expect(new Set(l.map((i) => i.id)).size).toBe(3)
  })
  it('checkSlides flags a literal scalable amount and an unknown token, accepts a token', () => {
    const s = (text: string) => [{ text: 'Get out', getout: true as const }, { text }]
    expect(checkSlides(s('Fry in 400 g chicken'), CURRY.ingredients)).toEqual(['slide 1 writes the amount of Chicken breast; use {chicken}'])
    expect(checkSlides(s('Fry {chicken} chicken'), CURRY.ingredients)).toEqual([])
    expect(checkSlides(s('Fry {nope}'), CURRY.ingredients)).toEqual(['slide 1 uses unknown {nope}'])
    expect(checkSlides(s('Add 3 cloves garlic and 20 g ginger'), CURRY.ingredients)).toEqual([]) // spices never scale: numbers are fine
    expect(checkSlides(s('Fry 2 onions'), CURRY.ingredients)).toEqual(['slide 1 writes the amount of Onions; use {onion}'])
  })
  it('a v2 cook saved before the deploy loads, renders, no tokens, no crash', () => {
    const v2 = JSON.parse(JSON.stringify(base())); delete v2.target
    for (const i of v2.recipe.ingredients) { delete i.id; delete i.scale }
    for (const s of v2.recipe.slides) s.text = s.text.replace(/\{[^}]*\}/g, '5 g') // a v2 slide has its amounts written out
    const c = parseCook(v2)!
    expect(c.recipe.ingredients.map((i) => i.id)).toEqual(c.recipe.ingredients.map((_, n) => `i${n}`)); expect(c.target).toBeUndefined()
    expect(forFace(c).recipe.slides.map((s) => s.text)).toEqual(c.recipe.slides.map((s) => s.text))
    expect(stepLine({ ...c, step: 1 })).not.toMatch(/[{}]/)
  })
  it('target, held questions survive a save and load', () => {
    const c = { ...applyTarget(base(), 500), missing: { ids: ['chicken', 'gone'], line: 'q', tries: 1 } }
    const back = parseCook(JSON.parse(JSON.stringify(c)))!
    expect(back.target).toBe(500); expect(back.missing).toEqual({ ids: ['chicken'], line: 'q', tries: 1 }); expect(qty(back, 'rice')).toBe(qty(c, 'rice'))
  })
})

describe('v3 the target on a cook', () => {
  it('applyTarget scales, forFace has no braces, the ready line says kcal each', () => {
    const c = applyTarget(base(), 500)
    expect(c.target).toBe(500); expect(eachKcal(c)).toBeGreaterThanOrEqual(475); expect(eachKcal(c)).toBeLessThanOrEqual(525)
    const f = forFace(c).recipe.slides.map((s) => s.text).join(' | ')
    expect(f).not.toMatch(/[{}]/); expect(f).toContain(qty(c, 'rice')); expect(f).toContain('and 300 ml water')
    expect(readyLine(c.recipe, c.clamped)).toBe(`Chicken curry for 2, about ${eachKcal(c)} kcal each. 14 ingredients, 4 steps. Get everything out, then say next.`)
    expect(readyLine({ ...c.recipe, totals: { kcal: 0, proteinG: 0 } })).toBe('Chicken curry for 2. 14 ingredients, 4 steps. Get everything out, then say next.')
  })
  it('the clamp says as low as it goes (target 150 x 2)', () => {
    const c = applyTarget(base(), 150)
    expect(c.clamped).toBe('low'); expect(readyLine(c.recipe, c.clamped)).toContain('kcal each (as low as it goes). ')
    const hi = applyTarget(base(), 2000)
    expect(hi.clamped).toBe('high'); expect(readyLine(hi.recipe, hi.clamped)).toContain('kcal each (as high as it goes). ')
    expect(applyTarget(c, null).clamped).toBeUndefined(); expect(applyTarget(c, null).target).toBeUndefined()
  })
  it('stepLine reads filled amounts', () => {
    const c = applyTarget({ ...base(), step: 2, reached: 2 }, 500)
    expect(stepLine(c)).toBe(`Step 2 of 4. Add ${qty(c, 'rice')} and 300 ml water Say start the timer.`)
  })
  it('research merge keeps the target', () => {
    const c = applyTarget(base(), 500)
    const m = mergeResearch(c, { slides: rest(c), ingredients: CURRY.ingredients.map((i) => ({ ...i })) }, AT)!
    expect(m.target).toBe(500); expect(m.recipe.totals.kcal).toBeGreaterThanOrEqual(950); expect(m.recipe.totals.kcal).toBeLessThanOrEqual(1050)
    expect(m.recipe.ingredients.find((i) => i.id === 'rice')!.base!.qty).toBe('150 g')
  })
  it('research lands after the rice slide was reached: the rice amount he saw is unchanged', () => {
    const c = applyTarget({ ...base(), step: 2, reached: 2 }, 500)
    const seen = qty(c, 'rice')
    const bigRice = CURRY.ingredients.map((i) => (i.id === 'rice' ? { ...i, qty: '300 g', kcal: 1040 } : { ...i }))
    const m = mergeResearch(c, { slides: rest(c).filter((s) => s.was! > 2), ingredients: bigRice }, AT)!
    expect(qty(m, 'rice')).toBe(seen)
  })
  it('a change merge keeps the target and gives a new ingredient a free id', () => {
    const c = applyTarget(base(), 500)
    const add: Ingredient = { id: 'rice', item: 'Naan', qty: '1', kcal: 200, proteinG: 6, scale: true }
    const m = mergeChange(c, { slides: [{ text: 'Warm the naan' }], ingredients: [add] }, AT)!
    expect(m.target).toBe(500); const ids = m.recipe.ingredients.map((i) => i.id); expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('v3 answers', () => {
  it.each([['500', 500], ['five hundred', 500], ['500 each', 500], ['about 500 calories', 500], ['four hundred and fifty', 450], ['fifteen hundred', 1500], ['skip', 'skip'], ['no', 'skip'], ['none', 'skip'], ['100', null], ['2500', null], ['two', null], ['banana', null], ['five hundred people watched', null]])('kcalAnswer %s', (s, v) => expect(kcalAnswer(s)).toBe(v))
  it('haveAnswer', () => { for (const s of ["I've got it", 'I have it', 'got it', "I've got them", 'all here']) expect(haveAnswer(s)).toBe(true); expect(haveAnswer('got the onion')).toBe(false) })
  it('usedAnswer', () => {
    const names = ['Chicken breast', 'Basmati rice']
    expect(usedAnswer('yes', names)).toBe('all'); expect(usedAnswer('no', names)).toBe('none'); expect(usedAnswer('just the chicken', names)).toEqual(['Chicken breast'])
    expect(usedAnswer('the chicken and the rice', names)).toEqual(['Chicken breast', 'Basmati rice']); expect(usedAnswer('banana', names)).toBeNull()
    expect(usedLine(['Chicken breast', 'Basmati rice'])).toBe('Used up the chicken breast and the basmati rice?')
  })
})

describe('v3 missing items', () => {
  const ticked = (c: Cook, idsNotGot: string[]): Cook => ({ ...c, got: c.recipe.ingredients.flatMap((i, n) => (idsNotGot.includes(i.id) ? [] : [n])) })
  it('next on Get out asks about unticked non-staples only, then the second next carries on', () => {
    const c = ticked(base(), ['chicken', 'potato', 'salt'])
    expect(unticked(c)).toEqual(['chicken', 'potato'])
    const a = cookStep(c, { kind: 'next' }, AT)
    expect(a.missing).toEqual(['chicken', 'potato']); expect(a.line).toBe(''); expect(a.cook).toMatchObject({ step: 0, missing: { ids: ['chicken', 'potato'], line: '', tries: 0 } })
    const b = cookStep(a.cook!, { kind: 'next' }, AT)
    expect(b.cook!.step).toBe(1); expect(b.cook!.missing).toBeUndefined(); expect(b.missing).toBeUndefined()
    expect(cookStep(base(), { kind: 'all' }, AT).cook!.got.length).toBe(14)
    expect(cookStep(ticked(base(), []), { kind: 'next' }, AT).cook!.step).toBe(1) // all ticked: no question
  })
  it('more than three unticked: three named, the rest counted', () => { const c = ticked(base(), []); expect(untickedAll({ ...c, got: [] }).length).toBe(6); expect(unticked({ ...c, got: [] })).toHaveLength(3) })
  it('carryOn moves to step 1 and drops the question', () => { const c = { ...ticked(base(), ['chicken']), missing: { ids: ['chicken'], line: 'q', tries: 0 } }; expect(carryOn(c, AT)).toMatchObject({ step: 1, reached: 1, started: true }); expect(carryOn(c, AT).missing).toBeUndefined() })

  const env = (o: unknown) => JSON.stringify({ type: 'result', is_error: false, structured_output: o })
  const slide = (text: string, extra = {}) => ({ text, tip: null, timerName: null, timerMinutes: null, after: null, during: null, items: null, ...extra })
  const ings = (drop: string) => CURRY.ingredients.filter((i) => i.id !== drop).map((i) => ({ id: i.id, item: i.item, qty: i.qty, kcal: i.kcal, proteinG: i.proteinG, scale: i.scale === true }))
  it('missingAdapt drops potato, replaces the slides, keeps the target total', async () => {
    const c = { ...applyTarget(ticked(base(), ['potato']), 500), missing: { ids: ['potato'], line: 'q', tries: 1 } }
    const run = async () => env({ say: 'Left out the potatoes.', have: [], cannot: null, slides: [slide('Fry {chicken} with {onion}'), slide('Add {rice} and {water} water'), slide('Stir at the end'), slide('Serve')], ingredients: ings('potato') })
    const named = async () => env({ say: 'x', have: [], cannot: null, slides: [slide('Fry {chicken} with {onion}'), slide('Add {rice} and {water} water'), slide('Stir in {potato} at the end'), slide('Serve')], ingredients: ings('potato') })
    expect(await createMissingAdapt(named, () => AT)(c, ['potato'], 'leave it out')).toBeNull() // a slide still naming the dropped potato is refused
    const r = (await createMissingAdapt(run, () => AT)(c, ['potato'], 'leave it out'))!
    expect(r.cook.recipe.ingredients.some((i) => i.id === 'potato')).toBe(false)
    expect(r.cook).toMatchObject({ step: 1, reached: 1, target: 500 }); expect(r.cook.missing).toBeUndefined()
    expect(r.cook.recipe.slides.slice(1).every((s) => s.updated)).toBe(true)
    expect(forFace(r.cook).recipe.slides.map((s) => s.text).join('|')).not.toMatch(/[{}]/)
    expect(r.line).toBe('Left out the potatoes.')
    expect(eachKcal(r.cook)).toBeGreaterThanOrEqual(400)
  })
  it('missingAdapt: swaps are listed, garbage and a thrown run are null, cannot leaves the recipe alone', async () => {
    const c = { ...ticked(base(), ['chicken']), missing: { ids: ['chicken'], line: 'q', tries: 1 } }
    const good = (extra: object) => async () => env({ say: 'Swapped.', have: ['tofu'], cannot: null, slides: [slide('Fry {onion}'), slide('Add {rice}'), slide('Serve')], ingredients: [...ings('chicken'), { id: 'tofu', item: 'Tofu', qty: '300 g', kcal: 400, proteinG: 30, scale: true }], ...extra })
    const r = (await createMissingAdapt(good({}), () => AT)(c, ['chicken'], 'I have tofu'))!
    expect(r.have).toEqual(['tofu']); expect(r.cook.recipe.ingredients.find((i) => i.id === 'tofu')).toMatchObject({ added: true })
    expect(await createMissingAdapt(async () => 'not json', () => AT)(c, ['chicken'], 'x')).toBeNull()
    expect(await createMissingAdapt(async () => { throw new Error('timeout') }, () => AT)(c, ['chicken'], 'x')).toBeNull()
    expect(await createMissingAdapt(good({ slides: [slide('Only one')] }), () => AT)(c, ['chicken'], 'x')).toBeNull()
    const no = (await createMissingAdapt(good({ cannot: "Can't make it without the chicken." }), () => AT)(c, ['chicken'], 'x'))!
    expect(no.cannot).toBe("Can't make it without the chicken."); expect(no.cook).toBe(c)
  })
  it('missingAsk returns the model question, null on failure', async () => {
    const c = ticked(base(), ['chicken'])
    expect(await createMissingAsk(async () => env({ question: 'No chicken? Tofu or chickpeas, or leave it out?' }))(c, ['chicken'])).toBe('No chicken? Tofu or chickpeas, or leave it out?')
    expect(await createMissingAsk(async () => { throw new Error('x') })(c, ['chicken'])).toBeNull()
  })
})

// fix round 1 (review-gate P2-2): the target must not compound across merges
describe('scaling does not compound across merges', () => {
  const PASTA: Ingredient[] = [{ id: 'pasta', item: 'pasta', qty: '500 g', kcal: 1800, proteinG: 60, scale: true }, { id: 'cheese', item: 'cheese', qty: '200 g', kcal: 800, proteinG: 50, scale: true }]
  const slides = [{ text: 'Boil {pasta}' }, { text: 'Stir in {cheese}' }, { text: 'Serve' }]
  const scaled = (): Cook => applyTarget(newCook(buildRecipe({ title: 'Mac', ingredients: PASTA, slides }, 2), AT, 'm1'), 300)
  const amounts = (c: Cook) => c.recipe.ingredients.map((i) => [i.id, i.qty, i.kcal])
  it('mergeResearch echoing the scaled rows leaves every amount and kcal as it was', () => {
    const c = scaled(); expect(amounts(c)).not.toEqual(PASTA.map((i) => [i.id, i.qty, i.kcal])) // the target really scaled it
    const m = mergeResearch(c, { slides: rest(c), ingredients: c.recipe.ingredients.map((i) => ({ ...i })) }, AT)!
    expect(amounts(m)).toEqual(amounts(c))
    expect(applyTarget(m, null).recipe.ingredients.map((i) => i.qty)).toEqual(['500 g', '200 g'])
  })
  it('mergeResearch echoing the BASE rows (what the models are now shown) also leaves them as they were', () => {
    const c = scaled()
    const m = mergeResearch(c, { slides: rest(c), ingredients: PASTA.map((i) => ({ ...i })) }, AT)!
    expect(amounts(m)).toEqual(amounts(c))
  })
  it('mergeMissing echoing the scaled rows leaves them as they were', () => {
    const c = scaled()
    const m = mergeMissing(c, { slides: [{ text: 'Boil {pasta}' }, { text: 'Stir in {cheese}' }, { text: 'Serve' }], ingredients: c.recipe.ingredients.map((i) => ({ ...i })) }, [], AT)!
    expect(amounts(m)).toEqual(amounts(c))
    expect(m.recipe.ingredients.map((i) => i.base?.qty)).toEqual(['500 g', '200 g']) // reached slides keep the amount he saw, so check the base itself
  })
  it('a real new base amount from the model still replaces the base', () => {
    const c = scaled()
    const m = mergeResearch(c, { slides: rest(c), ingredients: [{ ...PASTA[0], qty: '400 g', kcal: 1440 }, { ...PASTA[1] }] }, AT)!
    expect(applyTarget(m, null).recipe.ingredients.map((i) => i.qty)).toEqual(['400 g', '200 g'])
  })
})

describe('review round 4', () => {
  it('P2-2: a literal amount in a timer\'s after text is flagged and pins the ingredient', () => {
    const slides = [{ text: 'Get out', getout: true as const }, { text: 'Simmer', timer: { name: 'Sauce', seconds: 600, after: 'Stir in 100 g yoghurt' } }]
    expect(checkSlides(slides, CURRY.ingredients).some((p) => p.includes('{yoghurt}'))).toBe(true)
    expect(pinLiterals(slides, CURRY.ingredients).find((i) => i.id === 'yoghurt')!.scale).toBeUndefined()
  })
})

describe('fix round 3 (review-gate round 3)', () => {
  it('P3-1: a literal that matches the BASE amount of a scaled ingredient is flagged and pins it', () => {
    const ings = CURRY.ingredients.map((i) => (i.id === 'chicken' ? { ...i, qty: '500 g', base: { qty: '400 g', kcal: 440, proteinG: 92 } } : i))
    const slides = [{ text: 'Get out', getout: true as const }, { text: 'Fry 400 g chicken' }]
    expect(checkSlides(slides, ings)).toEqual(['slide 1 writes the amount of Chicken breast; use {chicken}'])
    expect(pinLiterals(slides, ings).find((i) => i.id === 'chicken')!.scale).toBeUndefined()
  })
  it('P3-2: {ricewater} on a seen slide does not freeze rice', () => {
    const ings = [...CURRY.ingredients, { id: 'ricewater', item: 'Water for the rice', qty: '300 ml', kcal: 0, proteinG: 0, scale: true as const }]
    const c0 = newCook(buildRecipe({ title: 'x', ingredients: ings, slides: [{ text: 'Fry {chicken}' }, { text: 'Add {ricewater}' }] }, 2), AT, 'c3')
    const c = applyTarget({ ...c0, step: 2, reached: 2 }, 300)
    expect(qty(c, 'rice')).not.toBe('150 g'); expect(qty(c, 'ricewater')).toBe('300 ml')
  })
  it('P3-3: a model that ups a base amount shows the new amount on the first new slide', () => {
    const c = { ...base(), got: base().recipe.ingredients.flatMap((_, n) => (n <= 1 ? [] : [n])) }
    const ing = c.recipe.ingredients.filter((i) => i.id !== 'chicken').map((i) => (i.id === 'onion' ? { ...i, qty: '4', kcal: 160 } : { ...i }))
    const m = mergeMissing(c, { slides: [{ text: 'Fry {onion}' }, { text: 'Add {rice}' }, { text: 'Serve' }], ingredients: ing }, ['chicken'], AT)!
    expect(m.step).toBe(1); expect(m.reached).toBe(1); expect(qty(m, 'onion')).toBe('4')
  })
  it('peer review: a dropped item still named by a slide token is refused', () => {
    const c = { ...base(), got: base().recipe.ingredients.flatMap((_, n) => (n <= 1 ? [] : [n])) }
    const ing = c.recipe.ingredients.filter((i) => i.id !== 'chicken').map((i) => ({ ...i }))
    expect(mergeMissing(c, { slides: [{ text: 'Fry {onion}' }, { text: 'Add {chicken} chicken' }, { text: 'Serve' }], ingredients: ing }, ['chicken'], AT)).toBeNull()
    expect(mergeMissing(c, { slides: [{ text: 'Fry {onion}', tip: 'Then {chicken:half}' }, { text: 'Add {rice}' }, { text: 'Serve' }], ingredients: ing }, ['chicken'], AT)).toBeNull()
  })
  it('P3-5: "I have to go now" and "I have no idea" are not answers; "I have tofu" is', () => {
    for (const s of ['I have to go now', 'I have no idea', "I've got to go", 'I have a question', 'I have time']) expect(missingOpenForm(s), s).toBe(false)
    expect(missingOpenForm('I have tofu')).toBe(true); expect(missingOpenForm("I've got tofu")).toBe(true)
  })
})
