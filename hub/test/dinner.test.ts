import { describe, it, expect } from 'vitest'
import { normalizeAnswer } from '../src/ai.js'
import { openDb } from '../src/db.js'
import { buildContext, removeEntry } from '../src/ingest.js'
import { kitchenAdd, shoppingList } from '../src/foods.js'
import { runProposal, saveProposals } from '../src/proposals.js'
import { createStore } from '../src/store.js'

const AT = '2026-11-06T17:00:00.000Z'
const setup = () => { const db = openDb(':memory:'); return { db, store: createStore(db) } }
const meal = (db: ReturnType<typeof openDb>, name: string, at: string) =>
  db.prepare("INSERT INTO logs (kind, side, raw, name, at) VALUES ('meal', 'life', '', ?, ?)").run(name, at)

describe('recentMeals in context', () => {
  it('is absent when nothing was logged, counts case-insensitively, most frequent first, capped at 15, 14 days only', () => {
    const { db, store } = setup()
    expect(buildContext(store, 'dinner', AT)).not.toHaveProperty('recentMeals')
    meal(db, 'Omelette', '2026-11-05T08:00:00.000Z'); meal(db, 'omelette', '2026-11-04T08:00:00.000Z')
    meal(db, 'Curry', '2026-11-03T19:00:00.000Z')
    meal(db, 'Old stew', '2026-10-01T19:00:00.000Z')
    const ctx = buildContext(store, 'dinner', AT) as unknown as { recentMeals: { name: string; times: number }[] }
    expect(ctx.recentMeals.map((m) => m.times)).toEqual([2, 1])
    expect(ctx.recentMeals[0].name.toLowerCase()).toBe('omelette')
    expect(ctx.recentMeals[1].name).toBe('Curry')
    for (let i = 0; i < 20; i++) meal(db, `dish ${i}`, '2026-11-02T19:00:00.000Z')
    expect((buildContext(store, 'dinner', AT) as unknown as { recentMeals: unknown[] }).recentMeals).toHaveLength(15)
  })
})

describe('answer proposals can add shopping', () => {
  const sh = (item: string) => ({ type: 'shopping_add', items: [{ item, qty: null }], forDish: 'chicken curry' })
  it('keeps shopping_add and drops a 4th proposal', () => {
    const a = normalizeAnswer({ answer: 'x', proposals: [sh('rice'), sh('garlic'), { type: 'task', title: 't', side: 'life' }, sh('lime')] }, AT)!
    expect(a.proposals.map((p) => p.type)).toEqual(['shopping_add', 'shopping_add', 'task'])
  })
  it('a tap adds only what the kitchen lacks, says what he has, and undo keys remove the rows', () => {
    const { db, store } = setup()
    kitchenAdd(db, 'chicken thighs', null, AT); kitchenAdd(db, 'onions', null, AT)
    const [ref] = saveProposals(store, [{ type: 'shopping_add', items: ['chicken', 'onion', 'garlic', 'coconut milk'].map((item) => ({ item, qty: null })), forDish: 'chicken curry' }], AT)
    expect(ref.label).toBe('Add to shopping: chicken, onion, garlic, coconut milk')
    const r = runProposal(store, ref.id, AT)
    expect(r).toMatchObject({ status: 'ok', reply: 'Shopping for chicken curry: added garlic, coconut milk. You have chicken thighs, onions.' })
    expect(shoppingList(db).map((s) => s.item)).toEqual(['coconut milk', 'garlic'])
    const keys = (r as { entryKeys: string[] }).entryKeys
    expect(keys.map((k) => k.split(':')[0])).toEqual(['shopping', 'shopping'])
    for (const k of keys) expect(removeEntry(store, k, AT)).toBe(true)
    expect(shoppingList(db)).toEqual([])
    expect(runProposal(store, ref.id, AT)).toMatchObject({ status: 'done' })
  })
  it('clips a long label to 50 chars of items', () => {
    const { store } = setup()
    const [ref] = saveProposals(store, [{ type: 'shopping_add', items: [{ item: 'x'.repeat(60), qty: null }] }], AT)
    expect(ref.label.length).toBeLessThanOrEqual('Add to shopping: '.length + 50)
  })
})
