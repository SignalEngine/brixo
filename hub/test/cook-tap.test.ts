import { afterEach, describe, expect, it, vi } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { createDeskApi } from '../src/deskApi.js'
import { carryOn, loadCook, missingTapLine, saveCook, type Cook } from '../src/cooking.js'
import { buildRecipe, newCook, parseCook } from '../src/cookSlides.js'
import type { Adapted } from '../src/cookResearch.js'

const NOW = '2026-11-26T12:00:00.000Z'
const ing = (id: string, item: string) => ({ id, item, qty: '1', kcal: 300, proteinG: 20 })
const RECIPE = buildRecipe({ title: 'Curry', ingredients: [ing('chicken', 'Chicken breast'), ing('rice', 'Basmati rice'), ing('salt', 'salt')], slides: [{ text: 'Fry' }, { text: 'Boil' }, { text: 'Serve' }] }, 2)
const cook = (o: Partial<Cook> = {}): Cook => ({ ...newCook(RECIPE, NOW, 'c1'), ...o })
const asked = { ids: ['chicken', 'rice'], line: 'q', tries: 0 }
type Deps = Partial<Parameters<typeof createDeskApi>[1]>
const mk = (c: Cook, o: Deps = {}) => {
  const db = openDb(':memory:'), app = createDeskApi(createStore(db), { allowed: () => true, now: () => NOW, ...o })
  saveCook(db, c)
  const post = async (op: string, extra: object = {}) => ((await (await app.request('/api/desk/cooking', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op, ...extra }) })).json()) as { cook: any }).cook
  return { db, app, post, saved: () => loadCook(db, NOW) }
}
const kitchen = (rows: string[]) => { const removed: string[] = [], added: string[] = []; return { removed, added, dep: { list: () => rows, remove: (i: string) => void removed.push(i), add: (i: string) => void added.push(i) } } }
const without = (c: Cook): Adapted => { const { missing: _m, ...rest } = c; return { cook: { ...rest, step: 1, reached: 1, recipe: { ...c.recipe, ingredients: c.recipe.ingredients.filter((i) => i.id !== 'chicken') } }, line: 'Left out the chicken.', have: [], cannot: null } }
const settle = () => new Promise((r) => setTimeout(r, 0))
afterEach(() => { vi.useRealTimers() })

describe('missingTapLine', () => {
  it('one, two and three names', () => {
    expect(missingTapLine(['Chicken breast'])).toBe("No chicken breast? Leave it out, or tick what you've got.")
    expect(missingTapLine(['Chicken', 'Rice'])).toBe("No chicken and rice? Leave them out, or tick what you've got.")
    expect(missingTapLine(['Chicken', 'Rice', 'Peas'])).toBe("No chicken, rice, peas? Leave them out, or tick what you've got.")
  })
})

describe('a tap off Get out', () => {
  it('2 unticked: stays on Get out and asks, naming both (salt is assumed)', async () => {
    const r = mk(cook()), c = await r.post('step', { i: 1 })
    expect(c.step).toBe(0); expect(c.missing).toEqual({ ids: ['chicken', 'rice'], line: "No chicken breast and basmati rice? Leave them out, or tick what you've got.", tries: 0 })
    expect(r.saved()!.missing).toBeDefined()
  })
  it('more than three unticked: the line says how many more', async () => {
    const recipe = buildRecipe({ title: 'C', ingredients: ['a', 'b', 'c', 'd', 'e'].map((x) => ing(x, 'item ' + x)), slides: [{ text: 'Fry' }, { text: 'Boil' }, { text: 'Serve' }] }, 2)
    const r = mk(newCook(recipe, NOW, 'c1'))
    expect((await r.post('step', { i: 1 })).missing.line).toMatch(/tick what you've got\. …and 2 more\.$/)
  })
  it('all ticked: step 1, no question', async () => {
    const c = await mk(cook({ got: [0, 1] })).post('step', { i: 1 })
    expect(c.step).toBe(1); expect(c.missing).toBeUndefined()
  })
  it('back on Get out mid-cook: no second question (it would let Leave out reset his progress)', async () => {
    const c = await mk(cook({ step: 0, reached: 2 })).post('step', { i: 1 })
    expect(c.step).toBe(1); expect(c.missing).toBeUndefined()
  })
  it('with the question open, step 1 carries on as written', async () => {
    const c = await mk(cook({ missing: asked })).post('step', { i: 1 })
    expect(c.step).toBe(1); expect(c.missing).toBeUndefined()
  })
  it('missingGot: step 1, all got, no model call', async () => {
    const adapt = vi.fn(), r = mk(cook({ missing: asked }), { cookAdapt: adapt }), c = await r.post('missingGot')
    expect(c.step).toBe(1); expect(c.got).toEqual([0, 1]); expect(c.missing).toBeUndefined(); expect(adapt).not.toHaveBeenCalled()
  })
})

describe('missingLeave', () => {
  it('answers at once as adapting, then saves the adapted cook at step 1; a second tap does not call again', async () => {
    let done!: (a: Adapted) => void
    const adapt = vi.fn((_c: Cook, _i: string[], _s: string) => new Promise<Adapted>((res) => { done = res }))
    const k = kitchen(['chicken thighs']), r = mk(cook({ missing: asked }), { cookAdapt: adapt, cookKitchen: k.dep })
    const first = await r.post('missingLeave')
    expect(first.missing.tries).toBe(1); expect(first.step).toBe(0)
    await r.post('missingLeave'); expect(adapt).toHaveBeenCalledTimes(1); expect(adapt.mock.calls[0][2]).toBe('leave it out')
    done(without(adapt.mock.calls[0][0])); await settle()
    expect(r.saved()!.step).toBe(1); expect(r.saved()!.recipe.ingredients.map((i) => i.id)).not.toContain('chicken'); expect(r.saved()!.note).toBeUndefined()
    expect(k.removed).toEqual(['chicken thighs'])
  })
  it('null: carries on as written with the note, which the next op clears', async () => {
    const r = mk(cook({ missing: asked }), { cookAdapt: async () => null })
    await r.post('missingLeave'); await settle()
    const { note, ...saved } = r.saved()!
    expect(saved).toEqual(parseCook(carryOn(cook({ missing: asked }), NOW))); expect(note).toBe("Couldn't change the recipe. Carrying on as written.")
    expect(parseCook(JSON.parse(JSON.stringify(r.saved())))!.note).toBe(note)
    expect(((await (await r.app.request('/api/desk/cooking')).json()) as { cook: Cook }).cook.note).toBe(note) // what the face polls
    const c = await r.post('got', { i: 0 }); expect(c.note).toBeUndefined(); expect(r.saved()!.note).toBeUndefined()
  })
  it('an op that changes nothing still clears the note', async () => {
    const r = mk(cook({ step: 1, reached: 1, note: 'x' }))
    await r.post('tick', { i: 2, j: 0 }); expect(r.saved()!.note).toBeUndefined()
  })
  it('slower than 10 s: carries on as written', async () => {
    vi.useFakeTimers()
    const r = mk(cook({ missing: asked }), { cookAdapt: () => new Promise(() => {}) })
    await r.post('missingLeave'); await vi.advanceTimersByTimeAsync(10_001)
    expect(r.saved()).toMatchObject({ step: 1 }); expect(r.saved()!.note).toBeDefined()
  })
  it('stopped while the model writes: the result is dropped', async () => {
    let done!: (a: Adapted) => void
    let busy!: Cook
    const r = mk(cook({ missing: asked }), { cookAdapt: (c) => { busy = c; return new Promise<Adapted>((res) => { done = res }) } })
    await r.post('missingLeave'); await r.post('stop'); done(without(busy)); await settle()
    expect(r.saved()).toBeNull()
  })
  it('he carries on by tap while the model writes: the result is dropped', async () => {
    let done!: (a: Adapted) => void
    let busy!: Cook
    const k = kitchen(['chicken thighs'])
    const r = mk(cook({ missing: asked }), { cookKitchen: k.dep, cookAdapt: (c) => { busy = c; return new Promise<Adapted>((res) => { done = res }) } })
    await r.post('missingLeave'); await r.post('step', { i: 1 }); done(without(busy)); await settle()
    expect(r.saved()!.recipe.ingredients.map((i) => i.id)).toContain('chicken'); expect(k.removed).toEqual([])
  })
  it('cannot: the question stays with "Tap carry on"', async () => {
    const r = mk(cook({ missing: asked }), { cookAdapt: async (c) => ({ cook: c, line: 'It needs the chicken.', have: [], cannot: 'It needs the chicken.' }) })
    await r.post('missingLeave'); await settle()
    expect(r.saved()).toMatchObject({ step: 0, missing: { line: 'It needs the chicken. Tap carry on, or stop cooking.', tries: 0 } })
  })
  it('no model wired: carries on', async () => {
    const c = await mk(cook({ missing: asked })).post('missingLeave')
    expect(c.step).toBe(1); expect(c.missing).toBeUndefined()
  })
})

describe('finish and the used-up question', () => {
  const end = () => cook({ step: 3, reached: 3, got: [0, 1] })
  const ask = async () => { const k = kitchen(['chicken thighs', 'paprika']), r = mk(end(), { cookKitchen: k.dep }); return { k, r, c: await r.post('finish') } }
  it('a ticked item on the kitchen list: asks, stage cook', async () => {
    const { c } = await ask()
    expect(c.stage).toBe('cook'); expect(c.usedAsk).toEqual({ ids: ['chicken'], line: 'Used up the chicken breast?', tries: 0 })
  })
  it('usedYes removes the row, then the split', async () => {
    const { k, r } = await ask(), c = await r.post('usedYes')
    expect(k.removed).toEqual(['chicken thighs']); expect(c.stage).toBe('split'); expect(c.usedAsk).toBeUndefined()
  })
  it('usedNo keeps the row, then the split', async () => {
    const { k, r } = await ask(), c = await r.post('usedNo')
    expect(k.removed).toEqual([]); expect(c.stage).toBe('split'); expect(c.usedAsk).toBeUndefined()
  })
  it('usedYes with no open question changes nothing', async () => {
    const k = kitchen(['chicken thighs']), r = mk(end(), { cookKitchen: k.dep })
    expect((await r.post('usedYes')).stage).toBe('cook'); expect(k.removed).toEqual([])
  })
  it('a kitchen that throws never fails the op', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const boom = () => { throw new Error('db') }
    expect((await mk(end(), { cookKitchen: { list: boom, remove: boom } }).post('finish')).stage).toBe('split')
    const r = mk({ ...end(), usedAsk: { ids: ['chicken'], line: 'q', tries: 0 } }, { cookKitchen: { list: () => ['chicken thighs'], remove: boom } })
    expect((await r.post('usedYes')).stage).toBe('split')
    log.mockRestore()
  })
})

describe('timer buttons', () => {
  const T = Date.parse(NOW)
  const timed = () => cook({ step: 1, reached: 1, timers: [{ name: 'Rice', endsAt: T + 240_000, seconds: 600, slide: 1 }] })
  it('timerPause and timerResume change the saved cook, by the whole name only', async () => {
    const r = mk(timed())
    expect((await r.post('timerPause', { name: 'ric' })).timers[0].pausedLeft).toBeUndefined()
    expect((await r.post('timerPause', { name: 'Rice' })).timers[0].pausedLeft).toBe(240_000)
    expect(r.saved()!.timers[0].pausedLeft).toBe(240_000)
    const back = await r.post('timerResume', { name: 'Rice' })
    expect(back.timers[0]).toEqual({ name: 'Rice', endsAt: T + 240_000, seconds: 600, slide: 1 })
    expect(r.saved()!.timers).toEqual(back.timers)
  })
  it('timerStop cancels a paused timer; a pause with no name changes nothing', async () => {
    const r = mk(timed())
    expect((await r.post('timerPause')).timers[0].pausedLeft).toBeUndefined()
    await r.post('timerPause', { name: 'Rice' })
    expect((await r.post('timerStop', { name: 'Rice' })).timers).toEqual([])
  })
})
