import { describe, it, expect } from 'vitest'
import { normalizeActions, type Action } from '../src/ai.js'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { buildContext, ingestText, removeEntry } from '../src/ingest.js'
import { kitchenList, sameFood, shoppingAdd, shoppingBought, shoppingList } from '../src/foods.js'
import { createStore } from '../src/store.js'
import { fakeAi } from './fakes.js'

const AT = '2026-11-06T10:00:00.000Z'
const setup = () => { const db = openDb(':memory:'); return { db, store: createStore(db) } }
const OWN = { allowStack: true }
const run = (store: ReturnType<typeof createStore>, actions: Action[], deps: object = OWN) => ingestText(store, fakeAi({ actions }), 'x', AT, null, deps)

describe('shopping actions', () => {
  it('normalizes shopping_add (with forDish) and shopping_bought, drops the rest', () => {
    const out = normalizeActions({ actions: [
      { type: 'shopping_add', items: [{ item: 'rice', qty: '1 bag' }, 'coconut milk', { item: ' ' }], forDish: ' chicken curry ' },
      { type: 'shopping_add', items: [] },
      { type: 'shopping_bought', items: ['milk', 4, ''] },
    ] }, new Set())
    expect(out).toEqual([
      { type: 'shopping_add', items: [{ item: 'rice', qty: '1 bag' }, { item: 'coconut milk', qty: null }], forDish: 'chicken curry' },
      { type: 'shopping_bought', items: ['milk'] },
    ])
  })
  it('adds with the reply line, keeps a known qty on re-add, and the undo key removes the row', async () => {
    const { db, store } = setup()
    const r = await run(store, [{ type: 'shopping_add', items: [{ item: 'milk', qty: '2' }, { item: 'bin bags', qty: null }] }])
    expect(r.reply).toBe('Shopping: added milk, bin bags.')
    expect(r.entryKeys.map((k) => k.split(':')[0])).toEqual(['shopping', 'shopping'])
    const again = await run(store, [{ type: 'shopping_add', items: [{ item: 'Milk', qty: null }] }])
    expect(again.entryKeys).toEqual([])
    expect(shoppingList(db)).toMatchObject([{ item: 'bin bags', qty: null }, { item: 'milk', qty: '2' }])
    expect(removeEntry(store, r.entryKeys[0], AT)).toBe(true)
    expect(shoppingList(db)).toHaveLength(1)
  })
  it('a dish: drops what the kitchen has and names it; a plain add filters nothing', async () => {
    const { db, store } = setup()
    await run(store, [{ type: 'kitchen_add', items: [{ item: 'chicken', qty: null }, { item: 'onions', qty: null }] }])
    const r = await run(store, [{ type: 'shopping_add', forDish: 'chicken curry', items: ['chicken thighs', 'onion', 'rice', 'garlic'].map((item) => ({ item, qty: null })) }])
    expect(r.reply).toBe('Shopping for chicken curry: added rice, garlic. You have chicken, onions.')
    expect(shoppingList(db).map((s) => s.item)).toEqual(['garlic', 'rice'])
    const plain = await run(store, [{ type: 'shopping_add', items: [{ item: 'chicken', qty: null }] }])
    expect(plain.reply).toBe('Shopping: added chicken.')
    expect(shoppingList(db).map((s) => s.item)).toContain('chicken')
    const all = await run(store, [{ type: 'shopping_add', forDish: 'roast chicken', items: [{ item: 'chicken', qty: null }] }])
    expect(all.reply).toBe('Shopping for roast chicken: nothing to add. You have chicken.')
  })
  it.each([['chicken', 'chicken thighs', true], ['onion', 'onions', true], ['coriander', 'fresh coriander', true], ['tomatoes', 'chopped tomatoes', true], ['rice', 'rice noodles', false], ['milk', 'oat milk', false], ['eggs', 'eggplant', false], ['Chicken Thighs', 'chicken', true], ['chicken thighs', 'chicken breast', true], ['spring onions', 'onions', false]] as const)('sameFood(%s, %s) = %s', (a, b, want) => {
    expect(sameFood(a, b)).toBe(want); expect(sameFood(b, a)).toBe(want)
  })
  it('bought by a same-food name takes the listed row off and the kitchen gets the item', () => {
    const { db } = setup()
    shoppingAdd(db, 'onion', '2', AT)
    expect(shoppingAdd(db, 'Onions', null, AT)).toBe(0) // same food: one row, qty kept
    expect(shoppingList(db)).toMatchObject([{ item: 'onion', qty: '2' }])
    shoppingBought(db, 'onions', AT)
    expect(shoppingList(db)).toEqual([])
    expect(kitchenList(db)).toMatchObject([{ item: 'onions', qty: '2' }])
  })
  it('bought moves the row to the kitchen with its qty; an unlisted item still lands in the kitchen', async () => {
    const { db, store } = setup()
    shoppingAdd(db, 'milk', '2 pints', AT)
    const r = await run(store, [{ type: 'shopping_bought', items: ['Milk', 'eggs'] }])
    expect(r.reply).toBe('Bought: Milk, eggs. In the kitchen now.')
    expect(shoppingList(db)).toEqual([])
    expect(kitchenList(db)).toMatchObject([{ item: 'eggs', qty: null }, { item: 'Milk', qty: '2 pints' }])
  })
  it.each([['forwarded', { allowStack: false, forwarded: true }], ['no allowStack', {}]])('%s writes nothing', async (_n, deps) => {
    const { db, store } = setup()
    const r = await run(store, [{ type: 'shopping_add', items: [{ item: 'milk', qty: null }] }, { type: 'shopping_bought', items: ['eggs'] }], deps)
    expect(shoppingList(db)).toEqual([]); expect(kitchenList(db)).toEqual([])
    expect(r.reply).toContain('Only from your own words: nothing saved.')
  })
  it('answers see the list', () => {
    const { db, store } = setup()
    expect(buildContext(store, 'what is on my shopping list', AT)).not.toHaveProperty('shopping')
    shoppingAdd(db, 'milk', null, AT)
    expect(buildContext(store, 'what is on my shopping list', AT)).toMatchObject({ shopping: [{ item: 'milk', qty: null }] })
  })
})

describe('shopping API', () => {
  const call = (app: ReturnType<typeof createApi>, path: string, method = 'GET', body?: unknown) =>
    app.request(path, { method, headers: { 'content-type': 'application/json' }, ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}) })
  it('lists, adds, rejects blanks, marks bought into the kitchen, removes', async () => {
    const db = openDb(':memory:')
    const app = createApi(db)
    expect(await (await call(app, '/api/shopping')).json()).toEqual([])
    const add = await call(app, '/api/shopping', 'POST', { item: ' Milk ', qty: '2 pints' })
    expect(add.status).toBe(201)
    const row = await add.json() as { id: number }
    expect(row).toMatchObject({ item: 'Milk', qty: '2 pints' })
    expect((await call(app, '/api/shopping', 'POST', { item: '  ' })).status).toBe(400)
    const bin = await (await call(app, '/api/shopping', 'POST', { item: 'bin bags' })).json() as { id: number }
    expect((await call(app, `/api/shopping/${row.id}/bought`, 'POST')).status).toBe(200)
    expect((await call(app, `/api/shopping/${row.id}/bought`, 'POST')).status).toBe(404)
    expect(kitchenList(db)).toMatchObject([{ item: 'Milk', qty: '2 pints' }])
    expect((await call(app, `/api/shopping/${bin.id}`, 'DELETE')).status).toBe(200)
    expect((await call(app, `/api/shopping/${bin.id}`, 'DELETE')).status).toBe(404)
    expect(await (await call(app, '/api/shopping')).json()).toEqual([])
  })
})
