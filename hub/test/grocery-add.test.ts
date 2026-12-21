import { describe, it, expect } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/db.js'
import { addOrder, groceryOrderAdd, offLookup, shortName } from '../src/grocery.js'
import type { GroceryItem } from '../src/ai.js'

const AT = '2026-11-09T18:00:00.000Z'
const fast = { gapMs: 0, sleep: async () => {} }
const est = { kcal: 111, proteinG: 5, carbsG: 11, fatG: 1, fibreG: 1 }
const it1 = (name: string, over: Partial<GroceryItem> = {}): GroceryItem => ({ name, count: 1, pack: '200g', unit: 'pot', unitGrams: 200, per100: est, ...over })
const hit = (brands: string | undefined, kcal = 293) => ({ product_name: 'x', ...(brands === undefined ? {} : { brands }), nutriments: { 'energy-kcal_100g': kcal, proteins_100g: 8.123, carbohydrates_100g: 50, fat_100g: 4.04, fiber_100g: 2.5 } })
const json = (products: unknown[]) => new Response(JSON.stringify({ products }), { status: 200 })
const fetchOf = (f: (url: string) => Response | Promise<Response>) => { const calls: string[] = []; const fn = (async (u: string) => { calls.push(String(u)); return f(String(u)) }) as unknown as typeof fetch; return Object.assign(fn, { calls }) }
const db = () => openDb(':memory:')
const rows = (d: ReturnType<typeof db>, sql: string) => d.prepare(sql).all() as any[]
const open = (d: ReturnType<typeof db>, ...items: GroceryItem[]) => groceryOrderAdd(d, items, AT).id

describe('offLookup', () => {
  it('returns per-100 g numbers from the first product with a kcal value and a matching brand', async () => {
    const f = fetchOf(() => json([{ product_name: 'no kcal', brands: 'Tesco', nutriments: {} }, hit('Tesco'), hit('Tesco', 999)]))
    expect(await offLookup('Tesco Wraps 8 Pack', f, fast)).toEqual({ kcal: 293, proteinG: 8.123, carbsG: 50, fatG: 4.04, fibreG: 2.5 })
    expect(f.calls[0]).toContain('search_terms=Tesco%20Wraps%208%20Pack')
    expect(f.calls[0]).toMatch(/json=1&page_size=3&fields=product_name,brands,nutriments,serving_size/)
  })
  it('skips a product whose brand is not the name\'s first word; a product with no brand listed is accepted', async () => {
    expect(await offLookup('Arla Protein Yogurt', fetchOf(() => json([hit('Müller')])), fast)).toBeNull()
    expect((await offLookup('Arla Protein Yogurt', fetchOf(() => json([hit('Müller'), hit(undefined, 70)])), fast))?.kcal).toBe(70)
    expect((await offLookup('Arla Protein Yogurt', fetchOf(() => json([hit('Arla Foods, Arla')])), fast))?.kcal).toBe(293)
  })
  it('retries a 503 and then succeeds; gives up after 2 retries', async () => {
    let n = 0
    const f = fetchOf(() => (++n < 3 ? new Response('', { status: 503 }) : json([hit('Tesco')])))
    expect((await offLookup('Tesco Wraps', f, fast))?.kcal).toBe(293)
    expect(f.calls).toHaveLength(3)
    const down = fetchOf(() => new Response('', { status: 503 }))
    expect(await offLookup('Tesco Wraps', down, fast)).toBeNull()
    expect(down.calls).toHaveLength(3)
  })
  it('a thrown fetch (timeout) is retried; a 404 is not', async () => {
    let n = 0
    const f = fetchOf(() => { if (++n < 2) throw new Error('timeout'); return json([hit('Tesco')]) })
    expect((await offLookup('Tesco Wraps', f, fast))?.kcal).toBe(293)
    const nf = fetchOf(() => new Response('', { status: 404 }))
    expect(await offLookup('Tesco Wraps', nf, fast)).toBeNull()
    expect(nf.calls).toHaveLength(1)
  })
  it('waits so requests start at least gapMs apart, and sends the User-Agent', async () => {
    const waits: number[] = []
    let t = 1_000_000
    const o = { gapMs: 6500, sleep: async (ms: number) => { waits.push(ms); t += ms }, now: () => t }
    const seen: unknown[] = []
    const f = (async (_u: string, init: any) => { seen.push(init.headers['User-Agent']); return json([hit('Tesco')]) }) as unknown as typeof fetch
    await offLookup('Tesco A', f, o)
    await offLookup('Tesco B', f, o)
    expect(waits.filter((w) => w > 0).at(-1)).toBe(6500)
    expect(seen).toEqual(['LifeHub/1.0 (personal)', 'LifeHub/1.0 (personal)'])
  })
})

describe('shortName', () => {
  it('drops the pack size but keeps brand, flavour and the word papaya', () => {
    expect(shortName('Arla Protein Yogurt - Passionfruit & Papaya 200g')).toBe('Arla Protein Yogurt - Passionfruit & Papaya')
    expect(shortName('Tesco Mini Eggs 6x13g')).toBe('Tesco Mini Eggs')
    expect(shortName('Free Range Eggs 12 Pack')).toBe('Free Range Eggs')
    expect(shortName('Chicken Breast Fillets 1kg')).toBe('Chicken Breast Fillets')
  })
})

describe('addOrder', () => {
  it('a label beats the model\'s estimate; wrap 61 g at 293 kcal/100 g saves 179 kcal; kitchen gets the pack', async () => {
    const d = db()
    const id = open(d, it1('Tesco Wraps 8 Pack', { pack: '8 Pack', unit: 'wrap', unitGrams: 61 }))
    const r = await addOrder(d, id, fetchOf(() => json([hit('Tesco')])), AT, fast)
    expect(r).toEqual({ n: 1, estimates: [] })
    expect(rows(d, 'SELECT name, unit, kcal, protein_g, carbs_g, fat_g, fibre_g, source, aliases FROM foods')).toEqual([
      { name: 'Tesco Wraps', unit: 'wrap', kcal: 179, protein_g: 5, carbs_g: 30.5, fat_g: 2.5, fibre_g: 1.5, source: 'label', aliases: JSON.stringify(['tesco wraps 8 pack']) },
    ])
    expect(rows(d, 'SELECT item, qty FROM kitchen')).toEqual([{ item: 'Tesco Wraps', qty: '8 Pack' }])
    expect(rows(d, 'SELECT status FROM grocery_orders')).toEqual([{ status: 'added' }])
  })
  it('a 100 g item is not scaled; no label means the model\'s numbers, source estimate', async () => {
    const d = db()
    const id = open(d, it1('Own Brand Mince 500g', { pack: '500g', unit: '100 g', unitGrams: null }))
    const r = await addOrder(d, id, fetchOf(() => json([])), AT, fast)
    expect(r.estimates).toEqual(['Own Brand Mince'])
    expect(rows(d, 'SELECT kcal, protein_g, source, unit FROM foods')).toEqual([{ kcal: 111, protein_g: 5, source: 'estimate', unit: '100 g' }])
  })
  it('count above 1 is written "2 x 200g"; an existing kitchen item gets its qty updated, not duplicated', async () => {
    const d = db()
    d.prepare("INSERT INTO kitchen (item, qty, at) VALUES ('arla protein yogurt', '1', ?)").run(AT)
    const id = open(d, it1('Arla Protein Yogurt 200g', { count: 2 }))
    await addOrder(d, id, fetchOf(() => json([])), AT, fast)
    expect(rows(d, 'SELECT item, qty FROM kitchen')).toEqual([{ item: 'arla protein yogurt', qty: '2 x 200g' }])
  })
  it('an item already in foods (same name + unit) is replaced', async () => {
    const d = db()
    const id = open(d, it1('Arla Protein Yogurt 200g'))
    d.prepare("INSERT INTO foods (name, unit, kcal, at) VALUES ('Arla Protein Yogurt', 'pot', 999, ?)").run(AT)
    await addOrder(d, id, fetchOf(() => json([])), AT, fast)
    expect(rows(d, 'SELECT kcal FROM foods')).toEqual([{ kcal: 222 }])
  })
  it('OFF down for every item: all saved as estimates, none lost', async () => {
    const d = db()
    const id = open(d, it1('A One 100g'), it1('B Two 100g'), it1('C Three 100g'))
    const r = await addOrder(d, id, fetchOf(() => new Response('', { status: 503 })), AT, fast)
    expect(r.n).toBe(3)
    expect(r.estimates).toHaveLength(3)
    expect(rows(d, "SELECT source FROM foods WHERE source = 'estimate'")).toHaveLength(3)
  })
})

describe('review fixes', () => {
  it('P2-2: opening the db again resets an adding order to asked', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'gro-')), 'hub.db')
    const a = openDb(path)
    const id = groceryOrderAdd(a, [it1('Eggs')], AT).id
    a.prepare("UPDATE grocery_orders SET status = 'adding' WHERE id = ?").run(id)
    a.prepare("INSERT INTO grocery_orders (at, items, status) VALUES (?, '[]', 'added')").run(AT)
    a.close()
    expect(rows(openDb(path), 'SELECT status FROM grocery_orders ORDER BY id')).toEqual([{ status: 'asked' }, { status: 'added' }])
  })
  it('P3-3: two jobs at once still start requests gapMs apart', async () => {
    let t = 5_000_000
    const starts: number[] = []
    const o = { gapMs: 6500, now: () => t, sleep: async (ms: number) => { t += ms } }
    const f = (async () => { starts.push(t); return json([hit('Tesco')]) }) as unknown as typeof fetch
    await Promise.all([offLookup('Tesco A', f, o), offLookup('Tesco B', f, o), offLookup('Tesco C', f, o)])
    expect(starts).toHaveLength(3)
    expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(6500)
    expect(starts[2] - starts[1]).toBeGreaterThanOrEqual(6500)
  })
  it('P3-4: a 429 is retried', async () => {
    let n = 0
    const f = fetchOf(() => (++n < 2 ? new Response('', { status: 429 }) : json([hit('Tesco')])))
    expect((await offLookup('Tesco Wraps', f, fast))?.kcal).toBe(293)
  })
  it('P3-7: duplicate names inside one new order are dropped (case-insensitive)', () => {
    const d = db()
    const r = groceryOrderAdd(d, [it1('Eggs'), it1('EGGS'), it1('Milk')], AT)
    expect(r.total).toBe(2)
    expect(JSON.parse(rows(d, 'SELECT items FROM grocery_orders')[0].items).map((i: any) => i.name)).toEqual(['Eggs', 'Milk'])
  })
})

describe('real-screenshot fixes', () => {
  it('1: the same item read with and without its size is one item across screenshots and inside one order', () => {
    const d = db()
    groceryOrderAdd(d, [it1('Tesco Carrots'), it1('Tesco Plain White Tortilla Wraps'), it1('Tesco Milk')], AT)
    const r = groceryOrderAdd(d, [it1('Tesco Carrots 1Kg'), it1('Tesco Plain White Tortilla Wraps 8 Pack'), it1('TESCO MILK 2L'), it1('Tesco Rice 500g')], AT)
    expect(r).toMatchObject({ merged: true, added: 1, total: 4 })
    const e = groceryOrderAdd(db(), [it1('Tesco Carrots'), it1('Tesco Carrots 1Kg')], AT)
    expect(e.total).toBe(1)
  })
  it('2: shortName strips pints, litres and the punctuation they leave', () => {
    expect(shortName('Tesco British Semi Skimmed Milk 2.272L, 4 Pints')).toBe('Tesco British Semi Skimmed Milk')
    expect(shortName('Tesco Whole Milk 2 Litres')).toBe('Tesco Whole Milk')
    expect(shortName('Tesco Fresh Cut Flat Leaf Parsley 30G')).toBe('Tesco Fresh Cut Flat Leaf Parsley')
  })
})
