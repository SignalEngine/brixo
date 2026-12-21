import { describe, expect, it } from 'vitest'
import { buildRecipe, checkSlides, migrateV1, newCook, parseCook, parseDraft, parseIngredients, parseSlides, plainOrder, totals, GETOUT, type Slide } from '../src/cookSlides.js'

const ing = { id: 'basil', item: 'basil', qty: '50 g', kcal: 100, proteinG: 4 }
const sl = (text: string, o: Record<string, unknown> = {}) => ({ text, tip: null, timerName: null, timerMinutes: null, items: null, during: null, ...o })
const draft = { title: 'Pesto pasta', ingredients: [ing, { ...ing, item: 'pasta', kcal: 700, proteinG: 24 }], slides: [sl('Boil the pasta', { timerName: 'Pasta', timerMinutes: 10 }), sl('Blend the pesto', { during: 'Pasta', tip: 'Go slow' }), sl('Toss it')] }

describe('slide parsing', () => {
  it('a good draft parses; minutes become seconds', () => {
    const d = parseDraft(draft)!
    expect(d.slides[0].timer).toEqual({ name: 'Pasta', seconds: 600 })
    expect(d.slides[1]).toEqual({ text: 'Blend the pesto', tip: 'Go slow', during: 'Pasta' })
  })
  it('keeps the timer "after" text, clipped to 60', () => {
    const s = parseSlides([sl('Boil', { timerName: 'Pasta', timerMinutes: 10, after: 'x'.repeat(80) })], 1, 5)!
    expect(s[0].timer!.after).toHaveLength(60)
  })
  it.each([
    ['no title', { ...draft, title: '' }], ['title too long', { ...draft, title: 'x'.repeat(61) }],
    ['no ingredients', { ...draft, ingredients: [] }], ['26 ingredients', { ...draft, ingredients: Array(26).fill(ing) }],
    ['kcal not whole', { ...draft, ingredients: [{ ...ing, kcal: 1.5 }] }], ['kcal too big', { ...draft, ingredients: [{ ...ing, kcal: 7000 }] }],
    ['protein negative', { ...draft, ingredients: [{ ...ing, proteinG: -1 }] }], ['qty too long', { ...draft, ingredients: [{ ...ing, qty: 'x'.repeat(31) }] }],
    ['2 slides', { ...draft, slides: draft.slides.slice(0, 2) }], ['21 slides', { ...draft, slides: Array(21).fill(sl('a')) }],
    ['text 141', { ...draft, slides: [sl('x'.repeat(141)), sl('b'), sl('c')] }], ['tip 121', { ...draft, slides: [sl('a', { tip: 'x'.repeat(121) }), sl('b'), sl('c')] }],
    ['name without minutes', { ...draft, slides: [sl('a', { timerName: 'Rice' }), sl('b'), sl('c')] }], ['minutes without name', { ...draft, slides: [sl('a', { timerMinutes: 5 }), sl('b'), sl('c')] }],
    ['name 15 chars', { ...draft, slides: [sl('a', { timerName: 'x'.repeat(15), timerMinutes: 5 }), sl('b'), sl('c')] }], ['minutes 0', { ...draft, slides: [sl('a', { timerName: 'R', timerMinutes: 0 }), sl('b'), sl('c')] }],
    ['minutes past 4 h', { ...draft, slides: [sl('a', { timerName: 'R', timerMinutes: 300 }), sl('b'), sl('c')] }],
    ['1 item', { ...draft, slides: [sl('a', { items: [{ item: 'x', how: '' }] }), sl('b'), sl('c')] }], ['7 items', { ...draft, slides: [sl('a', { items: Array(7).fill({ item: 'x', how: '' }) }), sl('b'), sl('c')] }],
    ['item without name', { ...draft, slides: [sl('a', { items: [{ item: '', how: '' }, { item: 'y', how: '' }] }), sl('b'), sl('c')] }], ['during 15 chars', { ...draft, slides: [sl('a', { during: 'x'.repeat(15) }), sl('b'), sl('c')] }],
    ['not an object', 'x'],
  ])('rejects %s', (_w, v) => expect(parseDraft(v)).toBeNull())
  it('parseIngredients bounds', () => { expect(parseIngredients([ing], 2, 5)).toBeNull(); expect(parseIngredients([ing], 1, 5)).toHaveLength(1) })
})

describe('order check', () => {
  it('reports a duplicate timer name and a forward during', () => {
    const s: Slide[] = [GETOUT, { text: 'a', timer: { name: 'Rice', seconds: 60 } }, { text: 'b', timer: { name: 'rice', seconds: 60 } }, { text: 'c', during: 'Sauce' }, { text: 'd', timer: { name: 'Sauce', seconds: 60 } }]
    const p = checkSlides(s)
    expect(p).toContain('duplicate timer name: rice')
    expect(p.some((x) => x.includes('during "Sauce"'))).toBe(true)
  })
  it('a clean list has no problems', () => expect(checkSlides(buildRecipe(parseDraft(draft)!, 2).slides)).toEqual([]))
  it('plainOrder output always passes checkSlides', () => {
    const s: Slide[] = [GETOUT, { text: 'a', timer: { name: 'Rice', seconds: 60 } }, { text: 'b', during: 'Rice', timer: { name: 'Rice', seconds: 60 } }, { text: 'c', during: 'Nope' }, { text: 'd', timer: { name: 'Rice', seconds: 60 } }]
    const out = plainOrder(s)
    expect(checkSlides(out)).toEqual([])
    expect(out.map((x) => x.timer?.name)).toEqual([undefined, 'Rice', 'Rice 2', undefined, 'Rice 3'])
    expect(out.some((x) => x.during)).toBe(false)
  })
  it('numbering keeps a long name inside 14 characters', () => {
    const n = 'Potatoes boiled'.slice(0, 14)
    const out = plainOrder([{ text: 'a', timer: { name: n, seconds: 60 } }, { text: 'b', timer: { name: n, seconds: 60 } }])
    expect(out[1].timer!.name.length).toBeLessThanOrEqual(14)
    expect(out[1].timer!.name.endsWith(' 2')).toBe(true)
  })
})

describe('totals, newCook', () => {
  it('totals sum per ingredient', () => expect(totals(parseDraft(draft)!.ingredients)).toEqual({ kcal: 800, proteinG: 28 }))
  it('slide 0 is Get out and the totals are on the recipe', () => {
    const r = buildRecipe(parseDraft(draft)!, 2)
    expect(r.slides[0]).toEqual(GETOUT)
    expect(r.totals).toEqual({ kcal: 800, proteinG: 28 })
  })
  it('the split is 1, 0.5, 0.25 for 1, 2, 4 people', () => {
    const r = buildRecipe(parseDraft(draft)!, 2)
    expect([1, 2, 4].map((people) => newCook({ ...r, people }, 'x', 'id').split)).toEqual([1, 0.5, 0.25])
  })
  it('a new cook round-trips through parseCook', () => {
    const c = newCook(buildRecipe(parseDraft(draft)!, 2), '2026-11-24T10:00:00.000Z', 'abc')
    expect(parseCook(JSON.parse(JSON.stringify(c)))).toEqual(c)
  })
})

describe('v1 migration', () => {
  const v1 = {
    recipe: { title: 'Pesto pasta', serves: 2, ingredients: [{ item: 'basil leaves', qty: '50 g' }, { item: 'garlic', qty: '1 clove' }], steps: [{ text: 'Toast the pine nuts', seconds: 180 }, { text: 'Blend the pesto', seconds: null }, { text: 'Boil the spaghetti', seconds: 600 }] },
    step: 1, got: [1], done: [0], at: '2026-11-22T18:00:00.000Z', started: true,
  }
  it('shifts step and done by one and names the step timer', () => {
    const c = migrateV1(v1)!
    expect(c.step).toBe(2); expect(c.done).toEqual([1]); expect(c.reached).toBe(2); expect(c.got).toEqual([1])
    expect(c.recipe.slides[0]).toEqual(GETOUT)
    expect(c.recipe.slides[1].timer).toEqual({ name: 'Step 1', seconds: 180 })
    expect(c.v1).toBe(true); expect(c.split).toBe(1); expect(c.researched).toBe('off'); expect(c.recipe.ingredients[0].kcal).toBe(0)
    expect(parseCook(JSON.parse(JSON.stringify(c)))).toEqual(c)
  })
  it('a v2 row is not migrated, junk is null', () => { expect(migrateV1({ ...v1, v: 2 })).toBeNull(); expect(migrateV1({})).toBeNull() })
  it('parseCook drops indexes out of range and a bad step', () => {
    const c = migrateV1(v1)!
    const back = parseCook({ ...c, step: 99, got: [0, 50], done: [1, 77] })!
    expect(back.step).toBe(0); expect(back.got).toEqual([0]); expect(back.done).toEqual([1])
  })
})
