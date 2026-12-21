import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { ingestPhotos } from '../src/ingest.js'
import { MEAL, fakeAi } from './fakes.js'

const AT = '2026-11-09T18:00:00.000Z'
const store = () => createStore(openDb(':memory:'))
const rows = (s: ReturnType<typeof store>, sql: string) => s.db.prepare(sql).all() as any[]
const P = (n: number) => ({ jpeg: Buffer.from([n]), photoPath: `data/photos/${n}.jpg` })
const per100 = { kcal: 250, proteinG: 10, carbsG: 30, fatG: 8, fibreG: 2 }
const item = (name: string, over: object = {}) => ({ name, count: 1, pack: '200g', unit: 'pot', unitGrams: 200, per100, ...over })
const order = (...items: ReturnType<typeof item>[]) => async () => ({ isFood: false, meal: null, groceryOrder: items, description: null })

describe('grocery order screenshot', () => {
  it('opens an order, asks Ordered already? with two keys, saves nothing else', async () => {
    const s = store()
    const r = await ingestPhotos(s, fakeAi({ understandPhoto: order(item('Arla Protein Yogurt - Passionfruit & Papaya 200g'), item('Eggs')) }), [P(1)], undefined, AT)
    const o = rows(s, 'SELECT * FROM grocery_orders')
    expect(o).toHaveLength(1)
    expect(o[0].status).toBe('asked')
    expect(JSON.parse(o[0].items)).toHaveLength(2)
    expect(r.reply).toBe('Order with 2 items. Ordered already?')
    expect(r.keys).toEqual([{ text: 'Ordered', data: `go:y:${o[0].id}` }, { text: 'Not yet', data: `go:n:${o[0].id}` }])
    expect(r.untrusted).toBe(true)
    expect(rows(s, "SELECT * FROM logs WHERE kind = 'note' AND photo_path IS NOT NULL")).toHaveLength(1)
    expect(rows(s, "SELECT summary FROM items WHERE kind = 'note'")).toEqual([{ summary: 'Grocery order screenshot' }])
    expect(rows(s, 'SELECT * FROM kitchen')).toHaveLength(0)
    expect(rows(s, 'SELECT * FROM foods')).toHaveLength(0)
  })

  it('a second screenshot within 15 min merges (names deduped, case-insensitive), with no second question', async () => {
    const s = store()
    await ingestPhotos(s, fakeAi({ understandPhoto: order(item('Eggs'), item('Milk')) }), [P(1)], undefined, AT)
    const r = await ingestPhotos(s, fakeAi({ understandPhoto: order(item('MILK'), item('Wraps')) }), [P(2)], undefined, '2026-11-09T18:10:00.000Z')
    const o = rows(s, 'SELECT * FROM grocery_orders')
    expect(o).toHaveLength(1)
    expect(JSON.parse(o[0].items).map((i: any) => i.name)).toEqual(['Eggs', 'Milk', 'Wraps'])
    expect(r.reply).toBe('Added 1 more to this order.')
    expect(r.keys).toBeUndefined()
  })

  it('two screenshots sent together make one order and one question', async () => {
    const s = store()
    const ai = fakeAi({ understandPhoto: async (j) => (await order(j[0] === 1 ? item('Eggs') : item('Milk'))()) })
    const r = await ingestPhotos(s, ai, [P(1), P(2)], undefined, AT)
    expect(rows(s, 'SELECT * FROM grocery_orders')).toHaveLength(1)
    expect(r.reply).toBe('Order with 1 item. Ordered already?\nAdded 1 more to this order.')
    expect(r.keys).toHaveLength(2)
  })

  it('after 15 min, or once answered, a new screenshot opens a new order', async () => {
    const s = store()
    await ingestPhotos(s, fakeAi({ understandPhoto: order(item('Eggs')) }), [P(1)], undefined, AT)
    await ingestPhotos(s, fakeAi({ understandPhoto: order(item('Milk')) }), [P(2)], undefined, '2026-11-09T18:16:00.000Z')
    expect(rows(s, 'SELECT * FROM grocery_orders')).toHaveLength(2)
    s.db.prepare("UPDATE grocery_orders SET status = 'added'").run()
    await ingestPhotos(s, fakeAi({ understandPhoto: order(item('Jam')) }), [P(3)], undefined, '2026-11-09T18:17:00.000Z')
    expect(rows(s, 'SELECT * FROM grocery_orders')).toHaveLength(3)
  })

  it('forwarded, or no stack rights: nothing saved', async () => {
    for (const deps of [{ forwarded: true }, { allowStack: false }]) {
      const s = store()
      const r = await ingestPhotos(s, fakeAi({ understandPhoto: order(item('Eggs')) }), [P(1)], undefined, AT, deps)
      expect(rows(s, 'SELECT * FROM grocery_orders')).toHaveLength(0)
      expect(r.reply).toBe('Only from your own words: nothing saved.')
      expect(r.keys).toBeUndefined()
    }
  })

  it('a meal photo and a fridge photo still go down their old paths', async () => {
    const s = store()
    await ingestPhotos(s, fakeAi({ understandPhoto: async () => ({ isFood: true, meal: MEAL, groceryOrder: null }) }), [P(1)], undefined, AT)
    expect(rows(s, "SELECT * FROM logs WHERE kind = 'meal'")).toHaveLength(1)
    const r = await ingestPhotos(s, fakeAi({ understandPhoto: async () => ({ isFood: false, meal: null, kitchen: ['eggs'], groceryOrder: null, description: null }) }), [P(2)], undefined, AT)
    expect(r.reply).toBe('Kitchen: added eggs.')
    expect(rows(s, 'SELECT * FROM grocery_orders')).toHaveLength(0)
  })
})
