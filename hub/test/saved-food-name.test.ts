// A meal named exactly like one saved food takes its numbers even when the model left foodId out.
import { describe, expect, it } from 'vitest'
import type { Action } from '../src/ai.js'
import { openDb } from '../src/db.js'
import { saveFood, useSavedFood } from '../src/foods.js'
import { ingestText } from '../src/ingest.js'
import { createStore } from '../src/store.js'
import { fakeAi } from './fakes.js'

const at = '2026-12-16T12:00:00.000Z'
const meal = (description: string, kcal: number) => ({ description, kcal, proteinG: 1, carbsG: 1, fatG: 1 })
function db() {
  const d = openDb(':memory:')
  saveFood(d, { name: 'Protein Shake', unit: 'shake', kcal: 180, proteinG: 30, carbsG: 5, fatG: 3, fibreG: 0, aliases: ['my shake'] }, at)
  saveFood(d, { name: 'toast', unit: 'slice', kcal: 90, proteinG: 3, carbsG: 15, fatG: 1, fibreG: 0, aliases: [] }, at)
  saveFood(d, { name: 'toast', unit: 'buttered slice', kcal: 130, proteinG: 3, carbsG: 15, fatG: 5, fibreG: 0, aliases: [] }, at)
  return d
}

describe('saved food by name, no foodId', () => {
  it('name or alias, any case, near one unit: saved numbers win', () => {
    const d = db()
    expect(useSavedFood(d, meal(' PROTEIN SHAKE ', 220))).toMatchObject({ kcal: 180, proteinG: 30 })
    expect(useSavedFood(d, meal('My Shake', 150))).toMatchObject({ kcal: 180 })
  })
  it('a guess far from one unit keeps the guess (two of them, or a different size)', () => {
    expect(useSavedFood(db(), meal('protein shake', 360)).kcal).toBe(360)
    expect(useSavedFood(db(), meal('protein shake', 60)).kcal).toBe(60)
  })
  it('two saved foods with that name, or only a similar name: the guess stands', () => {
    expect(useSavedFood(db(), meal('toast', 100)).kcal).toBe(100)
    expect(useSavedFood(db(), meal('chocolate protein shake', 200)).kcal).toBe(200)
  })
})

describe('review round 1 (savedmatch)', () => {
  it('a per-weight saved food never takes one unit: 60 g of granola keeps the guess', () => {
    const d = db()
    saveFood(d, { name: 'granola', unit: '100 g', kcal: 450, proteinG: 10, carbsG: 60, fatG: 15, fibreG: 0, aliases: [] }, at)
    expect(useSavedFood(d, { ...meal('Granola', 270), grams: 60 }).kcal).toBe(270)
  })
  it('logging by an alias twice offers no second "save as a regular food"', async () => {
    const d = openDb(':memory:')
    saveFood(d, { name: 'Protein Shake', unit: 'shake', kcal: 180, proteinG: 30, carbsG: 5, fatG: 3, fibreG: 0, aliases: ['my shake'] }, at)
    const act: Action = { type: 'meal', ...meal('my shake', 220) }
    const run = (t: string) => ingestText(createStore(d), fakeAi({ actions: [act] }), 'w', t)
    await run('2026-12-16T09:00:00.000Z')
    await run(at)
    expect(d.prepare('SELECT * FROM proposals WHERE done_at IS NULL').all()).toHaveLength(0)
    expect((d.prepare("SELECT name, kcal FROM logs WHERE kind = 'meal'").all() as { name: string; kcal: number }[]).map((r) => [r.name, r.kcal])).toEqual([['my shake', 180], ['my shake', 180]]) // his words stay; saved numbers win
  })
})

describe('review round 2 (savedmatch)', () => {
  it('a unit written as "100 grams" is measured too; a plural is another food', () => {
    const d = db()
    saveFood(d, { name: 'muesli', unit: '100 grams', kcal: 360, proteinG: 10, carbsG: 60, fatG: 6, fibreG: 0, aliases: [] }, at)
    saveFood(d, { name: 'apple crisp', unit: 'portion', kcal: 210, proteinG: 2, carbsG: 35, fatG: 8, fibreG: 0, aliases: [] }, at)
    expect(useSavedFood(d, meal('muesli', 216)).kcal).toBe(216)
    expect(useSavedFood(d, meal('apple crisps', 130)).kcal).toBe(130)
  })
})

describe('review round 3 (savedmatch)', () => {
  it('half a saved dish, or an owner-given kcal, stays as said', () => {
    const d = db()
    saveFood(d, { name: 'cottage pie', unit: 'whole dish', kcal: 1200, proteinG: 60, carbsG: 120, fatG: 50, fibreG: 0, aliases: [] }, at)
    saveFood(d, { name: 'Protein Shake', unit: 'shake', kcal: 180, proteinG: 30, carbsG: 5, fatG: 3, fibreG: 0, aliases: ['my shake'] }, at)
    expect(useSavedFood(d, meal('cottage pie', 600)).kcal).toBe(600)
    expect(useSavedFood(d, meal('my shake', 120)).kcal).toBe(120)
  })
})

describe('measured units (brain, 17 Dec)', () => {
  it('a unit starting with a number never matches by name, even near one unit', () => {
    const d = db()
    saveFood(d, { name: 'oats', unit: '40 g', kcal: 150, proteinG: 5, carbsG: 27, fatG: 3, fibreG: 4, aliases: [] }, at)
    expect(useSavedFood(d, meal('oats', 140)).kcal).toBe(140)
  })
})

describe('review round 1 (Hub port)', () => {
  it('"per 100 g" is a measured unit too', () => {
    const d = db()
    saveFood(d, { name: 'rolled oats', unit: 'per 100 g', kcal: 380, proteinG: 13, carbsG: 60, fatG: 7, fibreG: 10, aliases: [] }, at)
    expect(useSavedFood(d, meal('rolled oats', 304)).kcal).toBe(304)
  })
})

describe('review round 2 (Hub port): quantity and grams', () => {
  it('the guess is checked against qty saved units, and a weighed meal never matches by name', () => {
    const d = db()
    saveFood(d, { name: 'Protein Shake', unit: 'shake', kcal: 180, proteinG: 30, carbsG: 5, fatG: 3, fibreG: 0, aliases: ['my shake'] }, at)
    saveFood(d, { name: 'almonds', unit: 'ounce', kcal: 164, proteinG: 6, carbsG: 6, fatG: 14, fibreG: 3, aliases: [] }, at)
    expect(useSavedFood(d, { ...meal('my shake', 180), qty: 2 }).kcal).toBe(180)
    expect(useSavedFood(d, { ...meal('my shake', 350), qty: 2 }).kcal).toBe(360)
    expect(useSavedFood(d, { ...meal('almonds', 203), grams: 35 }).kcal).toBe(203)
  })
})
