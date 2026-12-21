import { describe, expect, it } from 'vitest'
import { mkdtempSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ASK_CLEAN, ASK_FAIL, COOK_ASK_PROMPT, COOK_RESEARCH_PROMPT, cookResearch, createCookAsk, createFoodCheck, createMissingAdapt, fetchPhoto, RESEARCH_TIMEOUT_MS } from '../src/cookResearch.js'
import { buildRecipe, newCook, type Cook, type Ingredient } from '../src/cookSlides.js'
import { applyTarget, forFace } from '../src/cookScale.js'
import { LABEL_NO_COOK, loadCook, saveCook } from '../src/cooking.js'
import { openDb } from '../src/db.js'

const AT = '2026-11-24T18:00:00.000Z'
const ing = (item: string, qty = '1', kcal = 50) => ({ id: item.toLowerCase().replace(/[^a-z0-9]+/g, '-'), item, qty, kcal, proteinG: 2 })
const R = buildRecipe({ title: 'Curry', ingredients: [ing('onion'), ing('rice'), ing('chicken')], slides: [
  { text: 'Rinse the rice' }, { text: 'Boil the rice', timer: { name: 'Rice', seconds: 600 } }, { text: 'Chop the onion', during: 'Rice' }, { text: 'Fry the onion' }, { text: 'Add the chicken' }, { text: 'Serve' }] }, 2)
const base = (o: Partial<Cook> = {}): Cook => ({ ...newCook(R, AT, 'c1'), step: 2, reached: 2, ...o })
const out = (o: unknown) => JSON.stringify({ type: 'result', structured_output: o })
const sl = (text: string, o: Record<string, unknown> = {}) => ({ text, tip: null, timerName: null, timerMinutes: null, after: null, items: null, during: null, ...o })
const ingJson = [ing('onion'), ing('rice'), ing('chicken'), ing('lime', '1', 10)]
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)])
const now = () => AT
const rig = (c: Cook | null = base()) => { const db = openDb(':memory:'); if (c) saveCook(db, c); return db }

describe('food check', () => {
  it('passes the dish and the slide on screen; true only for food: true', async () => {
    const seen: string[] = []; const c = base()
    const yes = createFoodCheck(async (_a, input) => { seen.push(input); return out({ food: true }) })
    expect(await yes('can I use butter', c)).toBe(true)
    expect(JSON.parse(seen[0])).toEqual({ line: 'can I use butter', dish: 'Curry', slide: 'Boil the rice' })
    expect(await createFoodCheck(async () => out({ food: false }))('news', c)).toBe(false)
    expect(await createFoodCheck(async () => out({}))('x', c)).toBe(false)
  })
  it('a throw and a timeout are "not food"', async () => {
    expect(await createFoodCheck(async () => { throw new Error('boom') })('x', base())).toBe(false)
    expect(await createFoodCheck(() => new Promise<string>(() => {}), 20)('x', base())).toBe(false)
  })
})

describe('cooking ask', () => {
  it('a plain question: spoken answer, cleaned and clipped, nothing saved', async () => {
    const db = rig(); const before = JSON.stringify(loadCook(db, AT))
    const ask = createCookAsk(db, async () => out({ say: '[laughs] Yes!! ' + 'word '.repeat(80), slides: null, ingredients: null }), now)
    const r = await ask('can I use butter')
    expect(r.changed).toBe(false); expect(r.line.length).toBeLessThanOrEqual(240); expect(r.line).toMatch(/^Yes/); expect(r.line).not.toMatch(/[\[\]!]/)
    expect(JSON.stringify(loadCook(db, AT))).toBe(before)
  })
  it('a change saves slides right after reached, marks them Updated, adds ingredients', async () => {
    const db = rig(); const ask = createCookAsk(db, async () => out({ say: 'Added a salad.', slides: [sl('Toss the salad', { timerName: 'Salad', timerMinutes: 2, after: 'Plate it' })], ingredients: [ing('lettuce')] }), now)
    const r = await ask('add a side salad')
    expect(r).toMatchObject({ changed: true, line: 'Added a salad.' })
    const c = loadCook(db, AT)!
    expect(c.recipe.slides.slice(0, 3)).toEqual(R.slides.slice(0, 3)); expect(c.recipe.slides[3]).toMatchObject({ text: 'Toss the salad', updated: true }); expect(c.recipe.slides[4].text).toBe('Chop the onion')
    expect(c.recipe.ingredients.map((i) => i.item)).toContain('lettuce')
  })
  it('a change that fails the check keeps the cook and says the fixed line', async () => {
    const db = rig(); const before = JSON.stringify(loadCook(db, AT))
    const r = await createCookAsk(db, async () => out({ say: 'ok', slides: [sl('Stir', { timerName: 'Rice', timerMinutes: 1 })], ingredients: null }), now)('stir') // duplicate timer name
    expect(r).toMatchObject({ changed: false, line: ASK_CLEAN }); expect(JSON.stringify(loadCook(db, AT))).toBe(before)
  })
  it('cooking ended while the model wrote: nothing is saved (review 2026-11-25)', async () => {
    const db = rig(); const ended = base({ stage: 'split' })
    const r = await createCookAsk(db, async () => { saveCook(db, ended); return out({ say: 'ok', slides: [sl('Make a sauce')], ingredients: null }) }, now)('add a sauce')
    expect(r.changed).toBe(false); expect(loadCook(db, AT)).toEqual(ended)
  })
  it('a throw says it could not answer; no cook gives the no-cook line', async () => {
    expect((await createCookAsk(rig(), async () => { throw new Error('x') }, now)('hi')).line).toBe(ASK_FAIL)
    expect((await createCookAsk(rig(null), async () => out({}), now)('hi')).line).toBe(LABEL_NO_COOK)
  })
})

describe('research', () => {
  const res = (extra: Record<string, unknown> = {}) => out({ slides: [sl('Dice the onion fine', { was: 3, tip: 'Fine dice cooks faster' }), sl('Fry the onion', { was: 4 }), sl('Add the chicken and brown it', { was: 5 }), sl('Serve with lime', { was: 6 })], ingredients: ingJson, photoUrl: null, photoPage: null, ...extra })
  const deps = (run: (a: string[], i: string, t: number) => Promise<string>, extra: object = {}) => ({ run, fetch: (async () => new Response('x')) as typeof fetch, dir: mkdtempSync(join(tmpdir(), 'cook-r-')), now, ...extra })

  it('a good result merges after reached, marks changed slides, sets done and saves a photo', async () => {
    const db = rig(); const d = deps(async () => res({ photoUrl: 'https://img.example.com/curry.jpg', photoPage: 'https://example.com/curry' }), { fetch: (async () => new Response(JPEG, { status: 200 })) as typeof fetch })
    expect(await cookResearch(db, d, 'c1')).toBe('done')
    const c = loadCook(db, AT)!
    expect(c.researched).toBe('done'); expect(c.recipe.slides.slice(0, 3)).toEqual(R.slides.slice(0, 3))
    expect(c.recipe.slides[3]).toMatchObject({ text: 'Dice the onion fine', updated: true, tip: 'Fine dice cooks faster' }); expect(c.recipe.slides[4].updated).toBeUndefined()
    expect(c.recipe.ingredients.map((i) => i.item)).toContain('lime'); expect(existsSync(c.recipe.photo!.file)).toBe(true)
    rmSync(d.dir, { recursive: true, force: true })
  })
  it('he moved on 2 slides during the call: the slides up to his new place are untouched', async () => {
    const db = rig(); const moved = base({ step: 4, reached: 4 })
    const d = deps(async () => { saveCook(db, moved); return res() })
    expect(await cookResearch(db, d, 'c1')).toBe('done')
    const c = loadCook(db, AT)!
    expect(JSON.stringify(c.recipe.slides.slice(0, 5))).toBe(JSON.stringify(R.slides.slice(0, 5))); expect(c.recipe.slides.at(-1)!.text).toBe('Serve with lime'); expect(c.step).toBe(4)
  })
  it('a throw is failed and the slides are untouched; a bad shape too', async () => {
    const db = rig()
    expect(await cookResearch(db, deps(async () => { throw new Error('timeout') }), 'c1')).toBe('failed')
    expect(loadCook(db, AT)).toMatchObject({ researched: 'failed', recipe: { slides: R.slides } })
    const db2 = rig(); expect(await cookResearch(db2, deps(async () => out({ slides: [{ text: 5 }], ingredients: [] , photoUrl: null, photoPage: null })), 'c1')).toBe('failed')
  })
  it('the cook was replaced during the call: gone, and the new cook is untouched', async () => {
    const db = rig(); const other = base({ id: 'c2' })
    expect(await cookResearch(db, deps(async () => { saveCook(db, other); return res() }), 'c1')).toBe('gone')
    expect(loadCook(db, AT)).toEqual(other)
  })
  it('he changed the meal during the call: his change stays, research is stale and adds nothing (review 2026-11-25)', async () => {
    const db = rig(); const salad = base({ recipe: { ...R, slides: [...R.slides.slice(0, 3), { ...R.slides[3], text: 'Toss a side salad' }, ...R.slides.slice(3)] } })
    expect(await cookResearch(db, deps(async () => { saveCook(db, salad); return res() }), 'c1')).toBe('done')
    const c = loadCook(db, AT)!
    expect(c.recipe.slides.map((x) => x.text)).toEqual(salad.recipe.slides.map((x) => x.text)); expect(c.researched).toBe('done')
  })
  it('a stale photo never deletes the current cook\'s photo (review 2026-11-25)', async () => {
    const db = rig(); const d = deps(async () => { saveCook(db, base({ id: 'c2' })); return res({ photoUrl: 'https://img.example.com/a.jpg', photoPage: 'https://example.com/a' }) }, { fetch: (async () => new Response(new Uint8Array(JPEG), { status: 200 })) as typeof fetch })
    writeFileSync(join(d.dir, 'c2.jpg'), JPEG)
    expect(await cookResearch(db, d, 'c1')).toBe('gone')
    expect(existsSync(join(d.dir, 'c2.jpg'))).toBe(true); expect(existsSync(join(d.dir, 'c1.jpg'))).toBe(false)
  })
  it('the call uses WebSearch and WebFetch and a 240 s timeout', async () => {
    let args: string[] = [], timeout = 0
    await cookResearch(rig(), deps(async (a, _i, t) => { args = a; timeout = t; return res() }), 'c1')
    expect(args).toContain('WebSearch,WebFetch'); expect(timeout).toBe(240_000); expect(RESEARCH_TIMEOUT_MS).toBe(240_000)
  })
})

describe('photo fetch', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cook-p-'))
  const f = (body: Buffer, status = 200) => ({ fetch: (async () => new Response(new Uint8Array(body), { status })) as typeof fetch, dir })
  const PAGE = 'https://example.com/p'
  it('a JPEG over https is saved under dir', async () => {
    const r = await fetchPhoto('https://img.example.com/a.jpg', PAGE, f(JPEG), 'abc')
    expect(r!.file).toBe(join(dir, 'abc.jpg')); expect(existsSync(r!.file)).toBe(true)
  })
  const mockedTailnetUrl = 'https://box.example.ts.net/a.jpg'
  it.each([['http', 'http://img.example.com/a.jpg'], ['IP', 'https://10.0.0.1/x.jpg'], ['a port', 'https://img.example.com:8443/a.jpg'], ['.ts.net', mockedTailnetUrl], ['localhost', 'https://localhost/a.jpg'], ['.local', 'https://nas.local/a.jpg']])('rejects %s', async (_n, url) => {
    expect(await fetchPhoto(url, PAGE, f(JPEG), 'x')).toBeNull()
  })
  it('a body with no length that never ends stops at 2 MB (review 2026-11-25)', async () => {
    let sent = 0
    const body = new ReadableStream<Uint8Array>({ pull(c) { sent++; c.enqueue(sent === 1 ? new Uint8Array(JPEG) : new Uint8Array(65536)) } })
    expect(await fetchPhoto('https://img.example.com/a.jpg', PAGE, { fetch: (async () => new Response(body, { status: 200 })) as typeof fetch, dir }, 'x')).toBeNull()
    expect(sent).toBeLessThan(40)
  })
  it('rejects 3 MB, a GIF, a 404 and a non-https page', async () => {
    expect(await fetchPhoto('https://img.example.com/a.jpg', PAGE, f(Buffer.concat([JPEG, Buffer.alloc(3 * 1024 * 1024)])), 'x')).toBeNull()
    expect(await fetchPhoto('https://img.example.com/a.gif', PAGE, f(Buffer.from('GIF89a' + 'x'.repeat(60))), 'x')).toBeNull()
    expect(await fetchPhoto('https://img.example.com/a.jpg', PAGE, f(JPEG, 404), 'x')).toBeNull()
    expect(await fetchPhoto('https://img.example.com/a.jpg', 'http://example.com/p', f(JPEG), 'x')).toBeNull()
  })
})

describe('models are shown base amounts (fix round 1)', () => {
  const ING: Ingredient[] = [{ id: 'pasta', item: 'pasta', qty: '500 g', kcal: 1800, proteinG: 60, scale: true }, { id: 'cheese', item: 'cheese', qty: '200 g', kcal: 800, proteinG: 50, scale: true }]
  const scaledCook = (): Cook => applyTarget({ ...newCook(buildRecipe({ title: 'Mac', ingredients: ING, slides: [{ text: 'Boil {pasta}' }, { text: 'Stir in {cheese}' }, { text: 'Serve' }, { text: 'Eat' }] }, 2), AT, 'c1') }, 300)
  const seen = (fn: (run: (a: string[], i: string, t: number) => Promise<string>) => Promise<unknown>, reply: string) => { let input = ''; return fn(async (_a, i) => { input = i; return reply }).then(() => input) }
  it('research, the change ask and the missing-adapt model all get the base qty, never the scaled one', async () => {
    const c = scaledCook(); expect(c.recipe.ingredients[0].qty).not.toBe('500 g')
    const db = openDb(':memory:'); saveCook(db, c)
    const a = await seen((run) => cookResearch(db, { run, fetch: (async () => new Response('x')) as typeof fetch, dir: mkdtempSync(join(tmpdir(), 'cook-r-')), now }, 'c1'), 'not json')
    const baseIngs = [{ id: 'pasta', item: 'pasta', qty: '500 g' }, { id: 'cheese', item: 'cheese', qty: '200 g' }]
    expect(JSON.parse(a).ingredients).toEqual(baseIngs)
    const b = await seen((run) => createCookAsk(db, run, now)('add more cheese'), 'not json')
    expect(JSON.parse(b).ingredients).toEqual(baseIngs)
    const d = await seen((run) => createMissingAdapt(run, now)(c, ['cheese'], 'leave it out'), 'not json')
    expect(JSON.parse(d).ingredients.map((i: { qty: string }) => i.qty)).toEqual(['500 g', '200 g'])
  })
})

describe('research and change slides keep the token contract (fix round 1)', () => {
  const ING: Ingredient[] = [{ id: 'pasta', item: 'pasta', qty: '500 g', kcal: 1800, proteinG: 60, scale: true }, { id: 'cheese', item: 'cheese', qty: '200 g', kcal: 800, proteinG: 50, scale: true }]
  const mk = (): Cook => ({ ...newCook(buildRecipe({ title: 'Mac', ingredients: ING, slides: [{ text: 'Boil {pasta}' }, { text: 'Stir in {cheese}' }, { text: 'Serve' }, { text: 'Eat' }] }, 2), AT, 'c1'), step: 1, reached: 1 })
  const cream = { id: 'cream', item: 'cream', qty: '200 g', kcal: 600, proteinG: 4, scale: true }
  const rows = [...ING, cream]
  const research = async (slideText: string) => {
    const db = openDb(':memory:'); saveCook(db, mk())
    const run = async () => out({ slides: [sl('Stir in the cheese', { was: 2 }), sl(slideText, { was: null }), sl('Serve', { was: 3 })], ingredients: rows, photoUrl: null, photoPage: null })
    expect(await cookResearch(db, { run, fetch: (async () => new Response('x')) as typeof fetch, dir: mkdtempSync(join(tmpdir(), 'cook-r-')), now }, 'c1')).toBe('done')
    return loadCook(db, AT)!
  }
  it('a literal amount for a new scalable ingredient pins it: no scale', async () => {
    const c = await research('Stir in 200 g cream')
    const i = c.recipe.ingredients.find((x) => x.id === 'cream')!; expect(i.scale).toBeUndefined(); expect(i.added).toBe(true)
    expect(c.recipe.ingredients.find((x) => x.id === 'pasta')!.scale).toBe(true) // the others still scale
  })
  it('a {cream} token with the id given shows the amount on the face and keeps scale', async () => {
    const c = await research('Stir in {cream}')
    expect(c.recipe.ingredients.find((x) => x.id === 'cream')!.scale).toBe(true)
    expect(forFace(c).recipe.slides.map((s) => s.text)).toContain('Stir in 200 g')
  })
  it('the prompts carry the token rule and the schema asks for id and scale', () => {
    for (const p of [COOK_ASK_PROMPT, COOK_RESEARCH_PROMPT]) { expect(p).toContain('{id:half}'); expect(p).toContain('scale') }
  })
})
