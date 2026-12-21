import { describe, it, expect } from 'vitest'
import { normalizeActions, type Action } from '../src/ai.js'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { buildContext, ingestText, removeEntry } from '../src/ingest.js'
import { saveFood, useSavedFood, kitchenList, missingFoods } from '../src/foods.js'
import { runProposal, saveProposals } from '../src/proposals.js'
import { createStore } from '../src/store.js'
import { MEAL, fakeAi } from './fakes.js'
import { createClaudeCliAi } from '../src/ai.js'

const AT = '2026-10-29T10:00:00.000Z'
const setup = () => { const db = openDb(':memory:'); return { db, store: createStore(db) } }
const OWN = { allowStack: true }
const gem = (actions: unknown[], via?: 'gemini') => createClaudeCliAi(async () => JSON.stringify({ type: 'result', is_error: false, result: '', structured_output: { actions }, ...(via ? { via } : {}) }))
const turkey = { name: 'turkey slice', unit: 'slice', kcal: 30, proteinG: 6, carbsG: 0, fatG: 0.5, fibreG: 0, aliases: ['turkey'] }
const logs = (db: ReturnType<typeof openDb>) => db.prepare("SELECT * FROM logs WHERE kind = 'meal' ORDER BY id").all() as any[]

describe('normalize food memory actions', () => {
  it('keeps well-formed save_food and kitchen actions, drops the rest', () => {
    const out = normalizeActions({ actions: [
      { type: 'save_food', name: ' turkey slice ', unit: 'slice', kcal: 30, proteinG: 6, aliases: ['turkey', ''] },
      { type: 'save_food', name: 'no kcal', kcal: null },
      { type: 'kitchen_add', items: [{ item: 'chicken', qty: '2' }, 'wraps', { item: '  ' }] },
      { type: 'kitchen_add', items: [] },
      { type: 'kitchen_remove', items: ['cream', 3, ''] },
    ] }, new Set())
    expect(out).toEqual([
      { type: 'save_food', name: 'turkey slice', unit: 'slice', kcal: 30, proteinG: 6, carbsG: 0, fatG: 0, fibreG: 0, aliases: ['turkey'] },
      { type: 'kitchen_add', items: [{ item: 'chicken', qty: '2' }, { item: 'wraps', qty: null }] },
      { type: 'kitchen_remove', items: ['cream'] },
    ])
  })
  it('meal keeps fibre, grams, isDrink, foodId and qty only when sane', () => {
    const [m] = normalizeActions({ actions: [{ type: 'meal', description: 'x', kcal: 10, fibreG: 3, grams: 100, isDrink: true, foodId: 4, qty: 2 }] }, new Set()) as any[]
    expect(m).toMatchObject({ fibreG: 3, grams: 100, isDrink: true, foodId: 4, qty: 2 })
    const [b] = normalizeActions({ actions: [{ type: 'meal', description: 'x', kcal: 10, fibreG: -1, grams: 0, foodId: 1.5, qty: -2 }] }, new Set()) as any[]
    expect(b.fibreG).toBeUndefined(); expect(b.grams).toBeUndefined(); expect(b.foodId).toBeUndefined(); expect(b.qty).toBeUndefined()
  })
})

describe('saved foods', () => {
  it('saving the same name and unit again replaces the old numbers', () => {
    const { db } = setup()
    saveFood(db, turkey, AT)
    saveFood(db, { ...turkey, name: 'Turkey Slice', kcal: 35 }, AT)
    expect(db.prepare('SELECT kcal FROM foods').all()).toEqual([{ kcal: 35 }])
  })
  it('a valid foodId overrides the model numbers with saved × qty; an unknown id keeps the guess', () => {
    const { db } = setup()
    const id = saveFood(db, turkey, AT)
    const guess = { ...MEAL, description: 'turkey slices', kcal: 999, proteinG: 99, foodId: id, qty: 2 }
    expect(useSavedFood(db, guess)).toMatchObject({ kcal: 60, proteinG: 12, carbsG: 0, fatG: 1, fibreG: 0 })
    expect(useSavedFood(db, { ...guess, foodId: id + 1 })).toMatchObject({ kcal: 999, proteinG: 99 })
    expect(useSavedFood(db, { ...guess, qty: undefined })).toMatchObject({ kcal: 30 }) // no qty = one unit
  })

  it('P9: a saved-food meal with no numbers (Gemini shape) is logged beside a free meal, not dropped', async () => {
    const { db, store } = setup()
    const id = saveFood(db, turkey, AT)
    // The raw answer Gemini gave on 25 Nov for "200g potato, 150g chicken, 1 corn cob": the saved food has only foodId + qty.
    const out = { actions: [{ type: 'meal', foodId: id, qty: 2, isNew: null }, { type: 'meal', description: 'potato and corn cob', kcal: 260, proteinG: 7, carbsG: 54, fatG: 2 }] }
    const ai = createClaudeCliAi(async () => JSON.stringify({ type: 'result', is_error: false, result: '', structured_output: out }))
    await ingestText(store, ai, 'two turkey slices, potato and corn cob', AT, null, OWN)
    expect(db.prepare("SELECT name, kcal FROM logs WHERE kind = 'meal' ORDER BY id").all()).toEqual([{ name: 'turkey slice', kcal: 60 }, { name: 'potato and corn cob', kcal: 260 }])
  })
  it('an unknown foodId with a description but no numbers logs nothing and asks (not a 0 kcal meal)', async () => {
    const { db, store } = setup()
    const r = await ingestText(store, gem([{ type: 'meal', description: 'turkey slice', foodId: 99, qty: 1 }]), 'turkey slice', AT, null, OWN)
    expect(db.prepare("SELECT count(*) n FROM logs WHERE kind = 'meal'").get()).toEqual({ n: 0 })
    expect(r.reply).toContain("couldn't find that saved food")
  })
  it('a Gemini reply with a non-meal action is not food-checked', async () => {
    const { store } = setup()
    const r = await ingestText(store, gem([{ type: 'meal', description: 'rice', kcal: 200, proteinG: 4, carbsG: 44, fatG: 0 }, { type: 'note', text: 'remove the chicken' }], 'gemini'), 'remove the chicken and log rice', AT, null, OWN)
    expect(r.reply).not.toContain('Did you also have')
  })
  it('a foodId with no numbers and no such saved food logs nothing and asks', async () => {
    const { db, store } = setup()
    const ai = createClaudeCliAi(async () => JSON.stringify({ type: 'result', is_error: false, result: '', structured_output: { actions: [{ type: 'meal', foodId: 99, qty: 1 }] } }))
    const r = await ingestText(store, ai, 'my usual', AT, null, OWN)
    expect(db.prepare("SELECT count(*) n FROM logs WHERE kind = 'meal'").get()).toEqual({ n: 0 })
    expect(r.reply).toContain("couldn't find that saved food")
  })

  it('missingFoods: the parts of his message no logged meal names (real 24/25 Nov messages)', () => {
    expect(missingFoods('200g potato , 150g chicken, 1 corn cob', ['chicken breast'])).toEqual(['200g potato', '1 corn cob'])
    expect(missingFoods('200g potato , 150g chicken, 1 corn cob', ['chicken breast', 'potato and corn cob'])).toEqual([])
    expect(missingFoods('One piece of the Warburton seeded batch bread and two eggs and six grams of butter.', ['seeded bread with butter', 'large free range egg'])).toEqual([])
    expect(missingFoods('bread, two eggs, butter', ['bread and butter'])).toEqual(['two eggs'])
    expect(missingFoods('chicken sandwich and chicken soup', ['chicken sandwich'])).toEqual(['chicken soup']) // a shared word is not the same food
  })
  it('P9: after a Gemini reply, a named food with no row is asked about; a Claude reply is not checked', async () => {
    const a = setup(), b = setup()
    const only = [{ type: 'meal', description: 'chicken breast', kcal: 160, proteinG: 35, carbsG: 0, fatG: 2 }]
    const r = await ingestText(a.store, gem(only, 'gemini'), '200g potato , 150g chicken, 1 corn cob', AT, null, OWN)
    expect(r.reply).toContain("Did you also have 200g potato and 1 corn cob? Tell me and I'll log it.")
    const c = await ingestText(b.store, gem(only), '200g potato , 150g chicken, 1 corn cob', AT, null, OWN)
    expect(c.reply).not.toContain('Did you also have')
  })

  it('"save that" stores the row and replies; the next meal uses it, and the model never saw the numbers', async () => {
    const { db, store } = setup()
    const first = await ingestText(store, fakeAi({ actions: [{ type: 'save_food', ...turkey }] }), 'save the turkey slice as a regular food, 30 kcal 6 g protein per slice', AT, null, OWN)
    expect(first.reply).toBe('Saved turkey slice: 30 kcal per slice.')
    const id = (db.prepare('SELECT id FROM foods').get() as { id: number }).id
    const ai = fakeAi({ actions: [{ type: 'meal', ...MEAL, description: 'turkey slices', kcal: 80, foodId: id, qty: 2 }] })
    const r = await ingestText(store, ai, 'two turkey slices', AT)
    expect(r.reply).toContain('Logged turkey slices: 60 kcal, 12 g protein.')
    expect(logs(db)[0]).toMatchObject({ kcal: 60, protein_g: 12 })
    expect(ai.inputs[0].foods).toEqual([{ id, name: 'turkey slice', aliases: ['turkey'], unit: 'slice' }])
    expect(JSON.stringify(ai.inputs[0])).not.toContain('"kcal":30')
  })

  it('offers to save a repeated meal once per reply, runs as a "portion" row, and never for older, saved or first-time meals', async () => {
    const { db, store } = setup()
    const eat = (a: Action[], at = AT) => ingestText(store, fakeAi({ actions: a }), 'x', at)
    const toast = { type: 'meal', ...MEAL, description: 'Toast' } as const
    expect((await eat([toast])).proposals).toBeUndefined() // first time
    const r = await eat([{ ...toast, description: 'toast' }, { ...toast, description: 'toast' }], '2026-10-29T12:00:00.000Z')
    expect(r.proposals).toHaveLength(1) // one per reply
    expect(r.proposals![0].label).toBe('Save as a regular food: toast (200 kcal)')
    const run = runProposal(store, r.proposals![0].id, '2026-10-29T12:01:00.000Z')
    expect(run).toMatchObject({ status: 'ok', reply: 'Saved toast: 200 kcal per portion.' })
    expect(db.prepare('SELECT unit FROM foods').all()).toEqual([{ unit: 'portion' }])
    // 15+ days later the old logs no longer count
    expect((await eat([{ ...toast, description: 'porridge' }], '2026-10-01T10:00:00.000Z')).proposals).toBeUndefined()
    expect((await eat([{ ...toast, description: 'porridge' }], '2026-10-20T10:00:00.000Z')).proposals).toBeUndefined()
    // a meal that used a saved food is not offered again
    const id = (db.prepare('SELECT id FROM foods').get() as { id: number }).id
    expect((await eat([{ ...toast, foodId: id }], '2026-10-29T13:00:00.000Z')).proposals).toBeUndefined()
  })

  it('answers can see them', async () => {
    const { db, store } = setup()
    saveFood(db, turkey, AT)
    expect(buildContext(store, 'what is saved', AT)).toMatchObject({ savedFoods: [{ name: 'turkey slice', unit: 'slice', kcal: 30, proteinG: 6 }] })
  })
})

describe('fullness line', () => {
  const potatoes = { type: 'meal', description: 'boiled potatoes', kcal: 231, proteinG: 6, carbsG: 50, fatG: 1, fibreG: 6, grams: 300 } as const
  it('is added for a filling meal, once a day', async () => {
    const { store } = setup()
    const a = await ingestText(store, fakeAi({ actions: [potatoes] }), 'potatoes', AT)
    expect(a.reply).toContain('Should keep you full for a while.')
    const b = await ingestText(store, fakeAi({ actions: [{ ...potatoes, description: 'more potatoes' }] }), 'potatoes', '2026-10-29T12:00:00.000Z')
    expect(b.reply).not.toContain('keep you full')
  })
  it('stays quiet for a medium meal', async () => {
    const { store } = setup()
    const r = await ingestText(store, fakeAi({ actions: [{ type: 'meal', ...MEAL }] }), 'toast', AT)
    expect(r.reply).not.toMatch(/full/)
  })
})

describe('kitchen', () => {
  it('adds, removes case-insensitively, and logging a meal does not touch it', async () => {
    const { db, store } = setup()
    const add = await ingestText(store, fakeAi({ actions: [{ type: 'kitchen_add', items: [{ item: 'chicken', qty: null }, { item: 'wraps', qty: '4' }, { item: 'Eggs', qty: null }] }] }), 'in', AT, null, OWN)
    expect(add.reply).toBe('Kitchen: added chicken, wraps, Eggs.')
    await ingestText(store, fakeAi({ actions: [{ type: 'meal', ...MEAL, description: 'eggs on toast' }] }), 'eggs on toast', AT)
    expect(kitchenList(db).map((k) => k.item)).toEqual(['chicken', 'Eggs', 'wraps'])
    const rm = await ingestText(store, fakeAi({ actions: [{ type: 'kitchen_remove', items: ['eggs', 'cream'] }] }), 'out of eggs', AT, null, OWN)
    expect(rm.reply).toBe('Kitchen: removed eggs. Not on the kitchen list: cream.')
    expect(kitchenList(db).map((k) => k.item)).toEqual(['chicken', 'wraps'])
    expect(buildContext(store, 'what can I cook', AT)).toMatchObject({ kitchen: [{ item: 'chicken', qty: null }, { item: 'wraps', qty: '4' }] })
  })
  it('re-adding an item updates it instead of duplicating', async () => {
    const { db, store } = setup()
    for (const qty of ['2', '6']) await ingestText(store, fakeAi({ actions: [{ type: 'kitchen_add', items: [{ item: 'eggs', qty }] }] }), 'eggs', AT, null, OWN)
    expect(kitchenList(db)).toMatchObject([{ item: 'eggs', qty: '6' }])
  })
  it('re-adding with no qty keeps the known one', async () => {
    const { db, store } = setup()
    for (const qty of ['6', null]) await ingestText(store, fakeAi({ actions: [{ type: 'kitchen_add', items: [{ item: 'eggs', qty }] }] }), 'eggs', AT, null, OWN)
    expect(kitchenList(db)).toMatchObject([{ item: 'eggs', qty: '6' }])
  })
})

describe('only his own words change saved foods or the kitchen', () => {
  const rows = (db: ReturnType<typeof openDb>, t: string) => db.prepare(`SELECT * FROM ${t}`).all()
  const acts: Action[] = [{ type: 'save_food', ...turkey }, { type: 'kitchen_add', items: [{ item: 'eggs', qty: null }] }, { type: 'kitchen_remove', items: ['eggs'] }]
  it.each([['forwarded', { allowStack: false, forwarded: true }], ['no allowStack', {}]])('%s writes nothing', async (_n, deps) => {
    const { db, store } = setup()
    const r = await ingestText(store, fakeAi({ actions: acts }), 'x', AT, null, deps)
    expect(rows(db, 'foods')).toHaveLength(0); expect(rows(db, 'kitchen')).toHaveLength(0)
    expect(r.reply).toContain('Only from your own words: nothing saved.')
    expect(r.entryKeys).toEqual([])
  })
  it('his direct text saves, and returns undo keys', async () => {
    const { db, store } = setup()
    const r = await ingestText(store, fakeAi({ actions: acts.slice(0, 2) }), 'x', AT, null, OWN)
    expect(rows(db, 'foods')).toHaveLength(1); expect(rows(db, 'kitchen')).toHaveLength(1)
    expect(r.entryKeys).toHaveLength(2)
  })
})

describe('undo of the new writes', () => {
  it('food: and kitchen: keys delete the row; an item already on the list gets no key', async () => {
    const { db, store } = setup()
    const add = (qty: string | null, name = turkey.name) => ingestText(store, fakeAi({ actions: [{ type: 'save_food', ...turkey, name }, { type: 'kitchen_add', items: [{ item: 'eggs', qty }] }] }), 'x', AT, null, OWN)
    const r = await add(null)
    expect(r.entryKeys.map((k) => k.split(':')[0])).toEqual(['food', 'kitchen'])
    expect((await add('6', 'ham slice')).entryKeys.map((k) => k.split(':')[0])).toEqual(['food']) // eggs existed
    for (const k of r.entryKeys) expect(removeEntry(store, k, AT)).toBe(true)
    expect(db.prepare('SELECT COUNT(*) n FROM foods').get()).toEqual({ n: 1 })
    expect(kitchenList(db)).toEqual([])
  })
  it('a saved-food proposal returns food:<id> and undo removes it', () => {
    const { db, store } = setup()
    const [ref] = saveProposals(store, [{ type: 'save_food', ...turkey }], AT)
    const run = runProposal(store, ref.id, AT) as { entryKeys: string[] }
    expect(run.entryKeys[0]).toMatch(/^food:\d+$/)
    expect(removeEntry(store, run.entryKeys[0], AT)).toBe(true)
    expect(db.prepare('SELECT COUNT(*) n FROM foods').get()).toEqual({ n: 0 })
  })
})

describe('consider uses saved numbers', () => {
  it('reply and proposal both say 60, not the model guess of 80', async () => {
    const { db, store } = setup()
    const fid = saveFood(db, turkey, AT)
    const r = await ingestText(store, fakeAi({ actions: [{ type: 'consider', ...MEAL, description: 'two turkey slices', kcal: 80, foodId: fid, qty: 2, tip: null } as any] }), 'should I eat two turkey slices', AT)
    expect(r.reply).toContain('≈ 60 kcal')
    expect(r.proposals![0].label).toContain('(60 kcal)')
  })
})

describe('kitchen API', () => {
  const call = (app: ReturnType<typeof createApi>, path: string, method = 'GET', body?: unknown) =>
    app.request(path, { method, headers: { 'content-type': 'application/json' }, ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}) })
  it('lists, adds, rejects blanks, removes', async () => {
    const app = createApi(openDb(':memory:'))
    expect(await (await call(app, '/api/kitchen')).json()).toEqual([])
    const add = await call(app, '/api/kitchen', 'POST', { item: ' Milk ', qty: '2 pints' })
    expect(add.status).toBe(201)
    const row = await add.json() as { id: number }
    expect(row).toMatchObject({ item: 'Milk', qty: '2 pints' })
    expect((await call(app, '/api/kitchen', 'POST', { item: '  ' })).status).toBe(400)
    expect(await (await call(app, '/api/kitchen')).json()).toHaveLength(1)
    expect((await call(app, `/api/kitchen/${row.id}`, 'DELETE')).status).toBe(200)
    expect((await call(app, `/api/kitchen/${row.id}`, 'DELETE')).status).toBe(404)
    expect(await (await call(app, '/api/kitchen')).json()).toEqual([])
  })
})
