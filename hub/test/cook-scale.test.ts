import { describe, expect, it } from 'vitest'
import { fillTokens, isAssumed, isStaple, parseQty, renderQty, scaleRecipe, type Qty } from '../src/cookScale.js'
import type { Recipe } from '../src/cookSlides.js'
import { CURRY, INGS } from './cook-fixture.js'

const qtyOf = (r: Recipe, id: string) => r.ingredients.find((i) => i.id === id)!.qty
const WITH_WATER: Recipe = { ...CURRY, ingredients: [...INGS, { id: 'ricewater', item: 'Water for the rice', qty: '300 ml', kcal: 0, proteinG: 0, scale: true }] }

describe('scaleRecipe', () => {
  it('curry at 500 each sums to 950-1050 and leaves spices alone', () => {
    const { recipe, clamped } = scaleRecipe(CURRY, 500)
    expect(clamped).toBe(false)
    expect(recipe.totals.kcal).toBeGreaterThanOrEqual(950)
    expect(recipe.totals.kcal).toBeLessThanOrEqual(1050)
    for (const id of ['garlic', 'ginger', 'curry', 'cumin', 'salt', 'parsley', 'water']) expect(qtyOf(recipe, id)).toBe(qtyOf(CURRY, id))
    expect(parseQty(qtyOf(recipe, 'chicken'))!.n % 5).toBe(0)
    const w = scaleRecipe(WITH_WATER, 500).recipe
    expect(parseQty(qtyOf(w, 'ricewater'))!.n / parseQty(qtyOf(w, 'rice'))!.n).toBeCloseTo(2, 0)
  })
  it('target null gives the base amounts back after a scale', () => {
    expect(scaleRecipe(scaleRecipe(CURRY, 500).recipe, null).recipe.ingredients.map((i) => i.qty)).toEqual(CURRY.ingredients.map((i) => i.qty))
  })
  it('clamp bites at 150 each', () => {
    const s = scaleRecipe(CURRY, 150)
    expect(s.clamped).toBe('low')
    expect(parseQty(qtyOf(s.recipe, 'rice'))!.n).toBe(60)
    expect(scaleRecipe(CURRY, 2000).clamped).toBe('high')
  })
  it('rescaling from a scaled recipe reads base, not the scaled amount', () => {
    expect(scaleRecipe(scaleRecipe(CURRY, 300).recipe, 500).recipe.totals.kcal).toBe(scaleRecipe(CURRY, 500).recipe.totals.kcal)
  })
})

describe('qty', () => {
  it.each([['300 g', { n: 300, unit: 'g' }], ['1 kg', { n: 1000, unit: 'g' }], ['1 l', { n: 1000, unit: 'ml' }], ['½ tsp', { n: 0.5, unit: 'tsp' }], ['1½ tbsp', { n: 1.5, unit: 'tbsp' }], ['2 cloves', { n: 2, unit: 'cloves' }], ['2', { n: 2, unit: 'count' }], ['to taste', null], ['a handful', null], ['1 x 400 g tin', null]])('parseQty %s', (s, q) => expect(parseQty(s)).toEqual(q))
  it.each([[{ n: 287, unit: 'g' }, '290 g'], [{ n: 137, unit: 'g' }, '140 g'], [{ n: 87, unit: 'g' }, '85 g'], [{ n: 0.6, unit: 'tbsp' }, '½ tbsp'], [{ n: 1.4, unit: 'tbsp' }, '1½ tbsp'], [{ n: 0.3, unit: 'count' }, '1'], [{ n: 2.4, unit: 'cloves' }, '2 cloves'], [{ n: 4, unit: 'ml' }, '10 ml']])('renderQty %j', (q, s) => expect(renderQty(q as Qty)).toBe(s))
  it('staples', () => {
    expect(isStaple('Curry powder')).toBe(true); expect(isStaple('Limes')).toBe(true); expect(isStaple('Chicken breast')).toBe(false)
    expect(isAssumed('Olive oil')).toBe(true); expect(isAssumed('Potatoes')).toBe(false)
    // fix2 F: a keyword inside a compound food name is not the staple
    for (const n of ['Red peppers', 'Flour tortillas', 'Sugar snap peas', 'Peanut butter', 'Fennel bulb', 'Basil pesto']) { expect(isStaple(n), n).toBe(false); expect(isAssumed(n), n).toBe(false) }
    expect(isStaple('Black pepper')).toBe(true); expect(isStaple('Fennel seeds')).toBe(true); expect(isAssumed('Butter')).toBe(true); expect(isAssumed('Plain flour')).toBe(true)
  })
  it('decides staple by the head noun, not any word in the name (fix3 P3-4)', () => {
    for (const n of ['Lemon chicken', 'Mint yoghurt', 'Lime pickle', 'Chilli con carne mince', 'Curry paste', 'Butter beans', 'Almond flour', 'Garlic bread', 'Ginger beer']) { expect(isStaple(n), n).toBe(false); expect(isAssumed(n), n).toBe(false) }
    for (const n of ['Black pepper', 'Sea salt', 'Fresh parsley', 'Garlic cloves', 'Lemon juice', 'Lime zest', 'Chilli flakes', 'Bay leaves', 'Ginger root', 'Salt and pepper to taste', 'Garlic, crushed', 'Coriander (fresh)', 'Lemon wedges to serve', 'Fresh coriander to serve', 'Parsley to garnish']) expect(isStaple(n), n).toBe(true)
    for (const n of ['Plain flour', 'Olive oil', 'Chicken stock', 'Stock cube', 'Unsalted butter', 'Caster sugar', 'Chicken stock pot', 'Oil spray']) expect(isAssumed(n), n).toBe(true)
  })
})

describe('fillTokens', () => {
  it('fills tokens, halves, and an unknown id renders nothing', () => {
    expect(fillTokens('Fry in {oil} oil', CURRY.ingredients)).toBe('Fry in 1 tbsp oil')
    expect(fillTokens('Add {yoghurt:half}', CURRY.ingredients)).toBe('Add 50 g')
    expect(fillTokens('Add {gone} now', CURRY.ingredients)).toBe('Add now')
    expect(fillTokens('Season with {salt} salt', CURRY.ingredients)).toBe('Season with salt') // review round 4: no amount, slide names it
    expect(fillTokens('Add {salt}', CURRY.ingredients)).toBe('Add Salt'.replace('Salt', CURRY.ingredients.find((i) => i.id === 'salt')!.item))
    expect(fillTokens('Add {salt:half} of the salt', CURRY.ingredients)).toBe('Add half the Salt of the salt')
  })
  it('dropped id never shows braces', () => {
    expect(fillTokens('Stir in {potato}', CURRY.ingredients.filter((i) => i.id !== 'potato'))).not.toMatch(/[{}]/)
    expect(fillTokens('Stir in {pot{ato}', CURRY.ingredients)).not.toMatch(/[{}]/)
  })
  it('every rendered slide amount equals the scaled qty (external check)', () => {
    const s = scaleRecipe(CURRY, 500).recipe
    expect(fillTokens('Fry the chicken, {chicken}', s.ingredients)).toBe(`Fry the chicken, ${qtyOf(s, 'chicken')}`)
    expect(fillTokens('Rice: {rice} in 300 ml water', s.ingredients)).toBe(`Rice: ${qtyOf(s, 'rice')} in 300 ml water`)
    expect(qtyOf(s, 'rice')).not.toBe('150 g')
  })
})
