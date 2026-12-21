import { describe, it, expect } from 'vitest'
import { chatTurns } from '../src/turns.js'
import { groceryOrderAdd } from '../src/grocery.js'
import { httpBot, ok } from './bot-http.js'
import { fakeAi } from './fakes.js'

const AT = new Date().toISOString()
const hit = { product_name: 'x', brands: 'Tesco', nutriments: { 'energy-kcal_100g': 293, proteins_100g: 8, carbohydrates_100g: 50, fat_100g: 4, fibre_100g: 2 } }
const item = (name: string) => ({ name, count: 1, pack: '8 Pack', unit: 'wrap', unitGrams: 61, per100: { kcal: 100, proteinG: 1, carbsG: 1, fatG: 1, fibreG: 1 } })
const setup = (fetchFn: typeof fetch) => {
  const bg: Promise<unknown>[] = []
  const t = httpBot(() => ok(), { extra: { off: { fetch: fetchFn, gapMs: 0, sleep: async () => {} }, onBackground: (p) => void bg.push(p) } })
  const id = groceryOrderAdd(t.store.db, [item('Tesco Wraps 8 Pack'), item('Mystery Bar 4 Pack')], AT).id
  return { ...t, id, bg }
}
const labelled = (async () => new Response(JSON.stringify({ products: [hit] }))) as unknown as typeof fetch
const texts = (t: ReturnType<typeof setup>) => chatTurns(t.store.db).map((x) => x.text)

describe('go:y key', () => {
  it('answers at once, then adds in the background and says what it saved', async () => {
    const t = setup(labelled)
    await t.bot.chatKey(`go:y:${t.id}`)
    await Promise.all(t.bg)
    // the lines can land in either order here (the fake fetch is instant); with real pacing "Adding" comes first
    expect(texts(t).sort()).toEqual(['Added 2 items to your kitchen and saved their numbers. Estimates (no label found): Mystery Bar.', 'Adding 2 items, about 1 min.'])
    expect(t.store.db.prepare("SELECT source, untrusted FROM lily_turns WHERE text LIKE 'Added%'").get()).toEqual({ source: 'push', untrusted: 1 })
    expect(t.store.db.prepare('SELECT count(*) n FROM kitchen').get()).toEqual({ n: 2 })
    expect(t.http.map((h) => h.method)).toEqual(['sendMessage']) // only the background result; the tap's own reply stays in the app
  })
  it('names the estimates when OFF is down for every item, and never throws', async () => {
    const t = setup((async () => new Response('', { status: 503 })) as unknown as typeof fetch)
    await t.bot.chatKey(`go:y:${t.id}`)
    await Promise.all(t.bg)
    expect(texts(t)).toContain('Added 2 items to your kitchen and saved their numbers. Estimates (no label found): Tesco Wraps, Mystery Bar.')
  })
  it('a double tap runs once: the second says Already added and saves nothing', async () => {
    let calls = 0
    const t = setup((async () => { calls++; return new Response(JSON.stringify({ products: [hit] })) }) as unknown as typeof fetch)
    await t.bot.chatKey(`go:y:${t.id}`)
    await t.bot.chatKey(`go:y:${t.id}`)
    await Promise.all(t.bg)
    expect(texts(t).filter((x) => x === 'Already added.')).toHaveLength(1)
    expect(texts(t).filter((x) => x.startsWith('Adding'))).toHaveLength(1)
    expect(calls).toBe(2) // one lookup per item, once
    expect(t.store.db.prepare('SELECT count(*) n FROM foods').get()).toEqual({ n: 2 })
  })
  it('an unknown order id is refused', async () => {
    const t = setup(labelled)
    await t.bot.chatKey('go:y:999')
    expect(texts(t)).toEqual(["I don't know that order any more."])
  })
})

describe('go:n key', () => {
  const advice = 'Wraps → high-protein wraps: +4 g protein\n\n3 high-protein recipes\n1. Chicken wrap, 450 kcal, 40 g protein. Missing: nothing.'
  const withAi = (over: (i: unknown) => Promise<string> = async () => advice) => {
    const seen: unknown[] = []
    const ai = fakeAi({ groceryAdvice: async (i) => { seen.push(i); return over(i) } })
    const bg: Promise<unknown>[] = []
    const t = httpBot(() => ok(), { ai, extra: { off: { fetch: labelled, gapMs: 0, sleep: async () => {} }, onBackground: (p) => void bg.push(p) } })
    t.store.db.prepare("INSERT INTO kitchen (item, qty, at) VALUES ('rice', '1kg', ?)").run(AT)
    const id = groceryOrderAdd(t.store.db, [item('Tesco Wraps 8 Pack')], AT).id
    return { ...t, id, seen, bg }
  }
  it('replies with the advice, marks the order advised, and gives the model the items, the kitchen and the targets', async () => {
    const t = withAi()
    await t.bot.chatKey(`go:n:${t.id}`)
    expect(chatTurns(t.store.db).map((x) => x.text)).toEqual([advice])
    expect(t.store.db.prepare('SELECT status FROM grocery_orders').get()).toEqual({ status: 'advised' })
    expect(t.seen).toEqual([{ items: [{ name: 'Tesco Wraps 8 Pack', count: 1, pack: '8 Pack' }], kitchen: [{ item: 'rice', qty: '1kg' }], proteinTarget: null, kcalTarget: null }])
    expect(t.store.db.prepare("SELECT untrusted FROM lily_turns").get()).toEqual({ untrusted: 1 })
  })
  it('Ordered can still be tapped afterwards; Not yet twice is answered once', async () => {
    const t = withAi()
    await t.bot.chatKey(`go:n:${t.id}`)
    await t.bot.chatKey(`go:n:${t.id}`)
    expect(chatTurns(t.store.db).map((x) => x.text)).toEqual([advice, 'Already answered.'])
    expect(t.seen).toHaveLength(1)
    await t.bot.chatKey(`go:y:${t.id}`)
    await Promise.all(t.bg)
    expect(t.store.db.prepare('SELECT status FROM grocery_orders').get()).toEqual({ status: 'added' })
    expect(t.store.db.prepare('SELECT count(*) n FROM foods').get()).toEqual({ n: 1 })
  })
  it('when the model fails, the app gets an error (button comes back) and the order is open again', async () => {
    const t = withAi(async () => { throw new Error('down') })
    await expect(t.bot.chatKey(`go:n:${t.id}`)).rejects.toThrow()
    expect(t.store.db.prepare('SELECT status FROM grocery_orders').get()).toEqual({ status: 'asked' })
  })
})

describe('review fixes', () => {
  it('P2-1: the background result reaches Telegram and the chat; so does a failure', async () => {
    const t = setup(labelled)
    await t.bot.chatKey(`go:y:${t.id}`)
    await Promise.all(t.bg)
    const sent = t.http.filter((h) => h.method === 'sendMessage').map((h) => h.payload.text as string)
    expect(sent).toEqual([expect.stringMatching(/^Added 2 items/)])
    expect(chatTurns(t.store.db).filter((x) => x.text.startsWith('Added'))).toHaveLength(1)
    const f = setup(labelled)
    f.store.db.prepare('DROP TABLE kitchen').run() // makes addOrder throw
    await f.bot.chatKey(`go:y:${f.id}`)
    await Promise.all(f.bg)
    expect(f.http.filter((h) => h.method === 'sendMessage').map((h) => h.payload.text)).toEqual(["Couldn't finish adding the order. Tap Ordered to try again."])
    expect(f.http[0].payload.reply_markup.inline_keyboard[0][0].callback_data).toBe(`go:y:${f.id}`)
    expect(f.store.db.prepare('SELECT status FROM grocery_orders').get()).toEqual({ status: 'asked' })
  })
  it('P2-2: the order is adding while the job runs; a tap then says Still adding', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const t = setup((async () => { await gate; return new Response(JSON.stringify({ products: [hit] })) }) as unknown as typeof fetch)
    await t.bot.chatKey(`go:y:${t.id}`)
    expect(t.store.db.prepare('SELECT status FROM grocery_orders').get()).toEqual({ status: 'adding' })
    await t.bot.chatKey(`go:y:${t.id}`)
    await t.bot.chatKey(`go:n:${t.id}`)
    expect(texts(t).filter((x) => x === 'Still adding.')).toHaveLength(2)
    release()
    await Promise.all(t.bg)
    expect(t.store.db.prepare('SELECT status FROM grocery_orders').get()).toEqual({ status: 'added' })
  })
})

it('3: the advice prompt asks for 5 to 8 swap lines, most protein gained first', async () => {
  const { GROCERY_ADVICE_PROMPT } = await import('../src/ai.js')
  expect(GROCERY_ADVICE_PROMPT).toContain('5 to 8')
  expect(GROCERY_ADVICE_PROMPT).toMatch(/most protein gained first/)
  expect(GROCERY_ADVICE_PROMPT).not.toContain('at most 8 lines')
})
