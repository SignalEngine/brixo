import { describe, expect, it } from 'vitest'
import { cookFinish, cookShares } from '../src/cookEnd.js'
import { buildRecipe, newCook, type Cook } from '../src/cookSlides.js'
import { loadCook, saveCook } from '../src/cooking.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'

const AT = '2026-11-24T20:00:00.000Z'
const ings = [{ id: 'chicken', item: 'chicken', qty: '400 g', kcal: 984, proteinG: 52 }, { id: 'rice', item: 'rice', qty: '150 g', kcal: 984, proteinG: 52 }] // totals 1968 / 104
const splitCook = (people: number, split: number): Cook => ({ ...newCook(buildRecipe({ title: 'Curry', ingredients: ings, slides: [{ text: 'Cook' }, { text: 'Eat' }, { text: 'Rest' }] }, people), AT, 'c1'), stage: 'split', split })
const rig = () => { const db = openDb(':memory:'); const store = createStore(db); return { db, store, meals: () => db.prepare("SELECT name, kcal, protein_g, carbs_g, fat_g FROM logs WHERE kind = 'meal'").all() as Record<string, unknown>[], turns: () => db.prepare('SELECT text, keys FROM lily_turns').all() as { text: string; keys: string }[], xp: () => (db.prepare("SELECT count(*) AS n FROM xp_events WHERE reason LIKE 'meal%'").get() as { n: number }).n } }

describe('done cooking: split, log, one chat message', () => {
  it('50/50: one meal row with his half, one turn with her half and a Copy key', () => {
    const r = rig(); saveCook(r.db, splitCook(2, 0.5))
    const out = cookFinish(r.store, AT)
    expect(r.meals()).toEqual([{ name: 'Curry (my share)', kcal: 984, protein_g: 52, carbs_g: null, fat_g: null }])
    expect(r.turns()).toHaveLength(1); expect(r.turns()[0].text).toContain('984 kcal and 52 g'); expect(JSON.parse(r.turns()[0].keys)).toEqual([{ text: 'Copy', data: 'copy' }])
    expect(out.cook).toMatchObject({ stage: 'logged', logged: { kcal: 984, proteinG: 52 } }); expect(out.line).toContain('Her numbers are in the Hub app'); expect(r.xp()).toBe(1)
  })
  it('60/40: his row is 1181 / 62 and her turn 787 kcal and 42 g, and her figure is in no meal row', () => {
    const r = rig(); saveCook(r.db, splitCook(2, 0.6)); cookFinish(r.store, AT)
    expect(r.meals()[0]).toMatchObject({ kcal: 1181, protein_g: 62 }); expect(r.turns()[0].text).toContain('787 kcal and 42 g')
    expect(r.meals().some((m) => m.kcal === 787)).toBe(false)
  })
  it('a second cookFinish adds 0 rows and says Already logged.', () => {
    const r = rig(); saveCook(r.db, splitCook(2, 0.5)); cookFinish(r.store, AT)
    const again = cookFinish(r.store, AT)
    expect(r.meals()).toHaveLength(1); expect(r.turns()).toHaveLength(1); expect(r.xp()).toBe(1); expect(again).toMatchObject({ line: 'Already logged.', her: null })
  })
  it('1 person: one row named for the dish, no turn, no "her" sentence', () => {
    const r = rig(); saveCook(r.db, splitCook(1, 1)); const out = cookFinish(r.store, AT)
    expect(r.meals()).toMatchObject([{ name: 'Curry', kcal: 1968, protein_g: 104 }]); expect(r.turns()).toHaveLength(0); expect(out.her).toBeNull(); expect(out.line).not.toContain('Her numbers')
  })
  it('4 people at 1.5/4: the row is 738 / 39 and the turn 410 kcal and 22 g', () => {
    const r = rig(); saveCook(r.db, splitCook(4, 1.5 / 4)); cookFinish(r.store, AT)
    expect(r.meals()[0]).toMatchObject({ kcal: 738, protein_g: 39 }); expect(r.turns()[0].text).toContain('410 kcal and 22 g')
    expect(cookShares(splitCook(4, 1.5 / 4)).her).toEqual({ kcal: 410, proteinG: 22 })
  })
  it('not at the split stage: nothing is written; no cook: the no-cook line', () => {
    const r = rig(); saveCook(r.db, { ...splitCook(2, 0.5), stage: 'cook' })
    expect(cookFinish(r.store, AT).line).toBe('Say done cooking first.'); expect(r.meals()).toHaveLength(0); expect(r.turns()).toHaveLength(0); expect(loadCook(r.db, AT)!.stage).toBe('cook')
    saveCook(r.db, null); expect(cookFinish(r.store, AT).cook).toBeNull()
  })
})
