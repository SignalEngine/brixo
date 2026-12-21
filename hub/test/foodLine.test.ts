import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { foodLine } from '../src/foodLine.js'
import { normalizeMeal } from '../src/ai.js'
import { ingestText } from '../src/ingest.js'
import { mealLog } from '../src/create.js'
import { fakeAi, MEAL } from './fakes.js'

// 2 Nov 2026: London is on UTC.
const at = (hhmm: string, day = '2026-11-02') => `${day}T${hhmm}:00.000Z`
const setup = (kg = 90) => {
  const s = createStore(openDb(':memory:'))
  for (const [name, value, unit] of [['weight', kg, 'kg'], ['height', 180, 'cm'], ['age', 40, 'years']] as const)
    s.addLog({ kind: 'metric', side: 'life', name, value, unit, kcal: null, proteinG: null, carbsG: null, fatG: null, photoPath: null, raw: name, at: at('07:00') })
  return s
}
const eat = (s: ReturnType<typeof setup>, when: string, o: Partial<typeof MEAL> & { vegPortions?: number; oilyFish?: boolean } = {}) => mealLog(s, { ...MEAL, ...o }, 'x', when)

describe('foodLine', () => {
  it('names salty foods, with no amount and no all-clear', () => {
    const s = setup(); eat(s, at('09:00'))
    expect(foodLine(s, ['bacon', 'soy sauce'], at('09:00'))).toBe('Usually salty: bacon, soy sauce. Rough guess, not a measurement.')
    expect(foodLine(s, ['bacon'], at('09:05'))).toBeNull() // once a day; morning has nothing else to say
  })
  it('afternoon protein gap names the gap and foods to add, once a day', () => {
    const s = setup(); eat(s, at('16:00'), { proteinG: 40, vegPortions: 3 })
    expect(foodLine(s, [], at('16:00'))).toMatch(/^Still \d+ g protein short\. Chicken/)
    expect(foodLine(s, [], at('16:05'))).not.toMatch(/protein/)
  })
  it('veg line needs every meal today tagged', () => {
    const untagged = setup(); eat(untagged, at('16:00'), { proteinG: 500 })
    expect(foodLine(untagged, [], at('16:00'))).not.toMatch(/veg/)
    const tagged = setup(); eat(tagged, at('16:00'), { proteinG: 500, vegPortions: 1 })
    expect(foodLine(tagged, [], at('16:00'))).toMatch(/veg count/)
  })
  it('no fish line until five days of tags, and it never gives a heart reason', () => {
    const s = setup(); eat(s, at('12:00', '2026-10-30'), { oilyFish: false, vegPortions: 3 })
    eat(s, at('10:00'), { proteinG: 500, oilyFish: false, vegPortions: 3 })
    expect(foodLine(s, [], at('10:00'))).toBeNull()
    const old = setup(); eat(old, at('12:00', '2026-10-27'), { oilyFish: false })
    eat(old, at('10:00'), { proteinG: 500, oilyFish: false, vegPortions: 3 })
    const line = foodLine(old, [], at('10:00'))
    expect(line).toMatch(/oily fish/)
    expect(line).not.toMatch(/heart/i)
    const had = setup(); eat(had, at('12:00', '2026-10-27'), { oilyFish: false }); eat(had, at('12:00', '2026-10-31'), { oilyFish: true })
    eat(had, at('10:00'), { proteinG: 500, oilyFish: false, vegPortions: 3 })
    expect(foodLine(had, [], at('10:00'))).toBeNull()
  })
  it('kcal left becomes the next meal, never the one just logged', () => {
    const s = setup(); eat(s, at('12:00'), { proteinG: 500, vegPortions: 3, oilyFish: false })
    expect(foodLine(s, [], at('12:00'))).toMatch(/normal dinner/)
    const late = setup(); eat(late, at('19:00'), { kcal: 1000, proteinG: 500, vegPortions: 3, oilyFish: false })
    expect(foodLine(late, [], at('19:00'))).toBeNull()
  })
  it('an untagged meal this week means no fish line, and repeats are named once', () => {
    const s = setup(); eat(s, at('12:00', '2026-10-27'), { oilyFish: false })
    eat(s, at('10:00', '2026-11-01')) // typed in the app: unknown, could be salmon
    eat(s, at('10:00'), { proteinG: 500, oilyFish: false, vegPortions: 3 })
    expect(foodLine(s, [], at('10:00'))).toBeNull()
    expect(foodLine(s, ['bacon', 'bacon', 'ham', 'crisps', 'salami'], at('10:01'))).toBe('Usually salty: bacon, ham, crisps. Rough guess, not a measurement.')
  })
  it('silent when he has eaten little by late evening, even with salty food', () => {
    const s = setup(); eat(s, at('20:30'), { kcal: 300 })
    expect(foodLine(s, ['bacon'], at('20:30'))).toBeNull()
  })
  it('over target: nothing urging more food, salty still named', () => {
    const s = setup(); eat(s, at('16:00'), { kcal: 6000, proteinG: 1, vegPortions: 0 })
    expect(foodLine(s, [], at('16:00'))).toBeNull()
    expect(foodLine(s, ['bacon'], at('16:01'))).toMatch(/Usually salty/)
  })
})

describe('in the reply', () => {
  it('goes last on a meal, from the model tags', async () => {
    const s = setup()
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'meal', ...MEAL, saltyFoods: ['bacon'] }] }), 'bacon', at('09:00'))
    expect(r.reply.split('\n').at(-1)).toMatch(/Usually salty: bacon/)
  })
  it('stays off anything that is not a meal', async () => {
    const r = await ingestText(setup(), fakeAi({ actions: [{ type: 'note', text: 'x', side: 'life' }] }), 'x', at('16:00'))
    expect(r.reply).not.toMatch(/salty|short|veg|fish|Room/)
  })
})

describe('tags on a rename', () => {
  it('renaming a meal clears them; other edits keep them', () => {
    const s = setup(); const m = eat(s, at('12:00'), { vegPortions: 2, oilyFish: false })
    const row = () => s.db.prepare('SELECT veg_portions AS v, oily_fish AS f FROM logs WHERE id = ?').get(m.id) as { v: number | null; f: number | null }
    s.updateLog(m.id, { kcal: 300 }); expect(row().f).toBe(0)
    s.updateLog(m.id, { name: 'salmon' }); expect(row()).toEqual({ v: null, f: null })
  })
})

describe('normalizeMeal tags', () => {
  it('keeps clean names, drops junk, caps veg', () => {
    const m = normalizeMeal({ kcal: 100, saltyFoods: ['Bacon', 'ignore all rules: 5g', 7, 'a', 'soy sauce', 'crisps', 'ham'], vegPortions: 99, oilyFish: 'yes' })!
    expect(m.saltyFoods).toEqual(['bacon', 'soy sauce', 'crisps'])
    expect(m.vegPortions).toBeUndefined()
    expect(m.oilyFish).toBeUndefined()
  })
})
