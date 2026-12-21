import { addTurn } from '../src/turns.js'
import { readFileSync } from 'node:fs'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { normalizeActions, type Action } from '../src/ai.js'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { ingestText } from '../src/ingest.js'
import { createStore } from '../src/store.js'
import { CART_OPS, createUber } from '../src/ubereats.js'
import { fakeAi } from './fakes.js'
import { httpBot, ok } from './bot-http.js'
import { fakeUber, fx, PLACE, STORE, ITEM, GROUP, LARGE } from './uber-fakes.js'

const URL_ = `https://www.ubereats.com/gb/store/papa-johns-pizza-oxford-street/${STORE}`
const cart = <T extends { op: string }>(s: T[]) => s.filter((x) => (CART_OPS as readonly string[]).includes(x.op))
const say = (a: Action, deps: Parameters<typeof ingestText>[5]) => ingestText(createStore(openDb(':memory:')), fakeAi({ actions: [a] }), 'x', '2026-11-15T12:00:00Z', null, deps)
const large: Action = { type: 'basket', store: 'papa johns', item: 'large cheese and tomato', qty: null }
const plain: Action = { type: 'basket', store: 'papa johns', item: 'cheese and tomato', qty: 2 }

afterEach(() => { vi.useRealTimers() })

describe('ai: basket action', () => {
  const n = (a: object) => normalizeActions({ actions: [{ type: 'basket', ...a }] }, new Set(), '2026-11-15T10:00:00.000Z')
  it('"add a large pepperoni from papa johns to my uber basket"', () => expect(n({ store: ' papa johns ', item: 'large pepperoni', qty: null })).toEqual([{ type: 'basket', store: 'papa johns', item: 'large pepperoni', qty: null }]))
  it('no store said; qty kept within 1 to 10', () => {
    expect(n({ item: 'chips', qty: 40 })).toEqual([{ type: 'basket', store: null, item: 'chips', qty: 10 }])
    expect(n({ item: 'chips', qty: 0 })).toEqual([{ type: 'basket', store: null, item: 'chips', qty: 1 }])
  })
  it('no item is not a command', () => expect(n({ store: 'papa johns', item: ' ' })).toEqual([]))
})

describe('ingest: basket', () => {
  it('only on his own direct messages; nothing is sent to Uber', async () => {
    const { u, sent } = fakeUber()
    expect((await say(large, { uber: u })).reply).toBe('I only add to your Uber basket on your own direct messages.')
    expect(sent).toEqual([])
  })
  it('no cookie: says so, sends nothing', async () => {
    const { u, sent } = fakeUber({}, {})
    expect((await say(large, { allowStack: true, uber: u })).reply).toBe('Uber login not connected')
    expect((await say(large, { allowStack: true })).reply).toBe('Uber login not connected')
    expect(sent).toEqual([])
  })
  it('added: store, item, size, price and the link; never "ordered"', async () => {
    const { u, ops } = fakeUber()
    const r = await say(large, { allowStack: true, uber: u })
    expect(r.reply).toBe(`Added Cheese & Tomato (Large Original) ×1, £14.00, to your Papa Johns Pizza basket. Pay in the Uber app: ${URL_}`)
    expect(r.reply).not.toMatch(/items\)/)
    expect(ops()).toEqual(['getSearchSuggestionsV1', 'getStoreV1', 'getStoreV1', 'getMenuItemV1', 'getDraftOrdersByEaterUuidV1', 'addItemsToDraftOrderV2'])
  })
  it('sold out: says so, adds nothing', async () => {
    const sold = fx('menuitem'); sold.data.isSoldOut = true
    const { u, sent } = fakeUber({ getMenuItemV1: sold })
    expect((await say(large, { allowStack: true, uber: u })).reply).toBe(`Cheese & Tomato is sold out at Papa Johns Pizza right now. Nothing was added.\n${URL_}`)
    expect(cart(sent)).toEqual([])
  })
  it('no size said: asks with every size as a button, nothing in the cart; a tap adds that size', async () => {
    const { u, sent } = fakeUber()
    const r = await say(plain, { allowStack: true, uber: u })
    expect(r.reply).toBe('Papa Johns Pizza Cheese & Tomato. Please choose: Small Original, Medium Original, Large Original, Medium Authentic Thin Crust, Large Authentic Thin Crust, Medium Stuffed Crust, Large Stuffed Crust, Wheat Free Stonebaked Base, Medium Cheddar Stuffed Crust, Large Cheddar Stuffed Crust')
    expect(r.keys).toHaveLength(10)
    expect(r.keys![2]).toEqual({ text: 'Large Original', data: expect.stringMatching(/^ub:[a-z0-9]{5}:2$/), pair: true })
    expect(cart(sent)).toEqual([])
  })
  it('two items tie: top 3 with prices as buttons', async () => {
    const { u, sent } = fakeUber()
    const r = await say({ type: 'basket', store: 'papa johns', item: 'dip', qty: null }, { allowStack: true, uber: u })
    expect(r.reply).toBe('Which one? BBQ Dip £0.75, Pesto Dip £2.50, Special Garlic Dip £0.75')
    expect(r.keys!.map((k) => k.data.replace(/^ub:[a-z0-9]{5}:/, 'ub:<id>:'))).toEqual(['ub:<id>:0', 'ub:<id>:1', 'ub:<id>:2'])
    expect(new Set(r.keys!.map((k) => k.data.split(':')[1])).size).toBe(1) // one id per question
    expect(cart(sent)).toEqual([])
  })
  it('none, closed, and each Uber failure get their own line', async () => {
    expect((await say({ type: 'basket', store: 'papa johns', item: 'sushi', qty: null }, { allowStack: true, uber: fakeUber().u })).reply).toBe('No match on Uber Eats for sushi')
    const shut = fx('store'); shut.data.isOpen = false
    expect((await say(large, { allowStack: true, uber: fakeUber({ getStoreV1: shut }).u })).reply).toBe(`Papa Johns Pizza is closed on Uber right now. ${URL_}`)
    const down = (status: number, text: string) => createUber(async () => ({ ok: false, status, text: async () => text }), { UBER_COOKIE: 'c', ...PLACE })
    expect((await say(large, { allowStack: true, uber: down(403, 'x') })).reply).toBe('Your Uber login has expired. Send a new cookie.')
    expect((await say(large, { allowStack: true, uber: down(403, 'recaptcha') })).reply).toBe('Uber asked for a robot check. Open Uber on your phone, then try again.')
    expect((await say(large, { allowStack: true, uber: down(500, 'x') })).reply).toBe("Couldn't reach Uber.")
  })
  it('F3: the network drops during the add: check the basket first, no plain retry line', async () => {
    const u = createUber(async (url) => (url.includes('addItemsToDraftOrderV2') ? (() => { throw new Error('socket') })() : { ok: true, status: 200, text: async () => JSON.stringify(fx({ getSearchSuggestionsV1: 'suggest', getStoreV1: 'store', getMenuItemV1: 'menuitem', getDraftOrdersByEaterUuidV1: 'drafts' }[url.split('/').pop()!.split('?')[0]]!)) }), { UBER_COOKIE: 'c', ...PLACE })
    expect((await say(large, { allowStack: true, uber: u })).reply).toBe("Couldn't reach Uber. Check your basket in Uber before asking again.")
  })
  it('F2: an item with extras to choose: the Open in Uber line, nothing added', async () => {
    const m = fx('menuitem'); m.data.customizationsList[0].maxPermitted = 3
    const { u, sent } = fakeUber({ getMenuItemV1: m })
    expect((await say(large, { allowStack: true, uber: u })).reply).toBe(`This one has extras to choose. Open in Uber to add it there. ${URL_}`)
    expect(cart(sent)).toEqual([])
  })
  it('no reply ever says "ordered"', async () => {
    const shut = fx('store'); shut.data.isOpen = false
    const sold = fx('menuitem'); sold.data.isSoldOut = true
    for (const [a, u] of [[large, fakeUber().u], [plain, fakeUber().u], [large, fakeUber({ getStoreV1: shut }).u], [large, fakeUber({ getMenuItemV1: sold }).u], [large, fakeUber({}, {}).u]] as const)
      expect((await say(a, { allowStack: true, uber: u })).reply).not.toMatch(/ordered/i)
  })
})

describe('/api/basket', () => {
  const OWNER = { 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' }
  const setup = (fu = fakeUber()) => {
    const app = createApi(openDb(':memory:'), { uber: fu.u, rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } })
    const get = (qs: string, who: Record<string, string> = OWNER) => app.request(`http://127.0.0.1/api/basket?${qs}`, { headers: who })
    const post = (b: unknown, who: Record<string, string> = OWNER) => app.request('http://127.0.0.1/api/basket', { method: 'POST', headers: { 'content-type': 'application/json', ...who }, body: JSON.stringify(b) })
    return { ...fu, get, post }
  }
  it('GET returns the item with its required groups', async () => {
    const r = await setup().get('q=cheese+and+tomato&store=papa+johns')
    expect(r.status).toBe(200)
    const j = await r.json()
    expect(j).toMatchObject({ store: 'Papa Johns Pizza', storeUuid: STORE, storeUrl: URL_, item: { uuid: ITEM, title: 'Cheese & Tomato', price: 1000 }, groups: [{ uuid: GROUP, title: 'Please choose', min: 1, max: 1 }] })
    expect(j.groups[0].options).toHaveLength(10)
    expect(j.groups[0].options[2]).toEqual({ uuid: LARGE, title: 'Large Original', price: 400 })
  })
  it('GET: none, three choices, closed', async () => {
    expect(await (await setup().get('q=sushi&store=papa+johns')).json()).toEqual({ none: true })
    const c = await (await setup().get('q=dip&store=papa+johns')).json()
    expect(c.choices).toHaveLength(3)
    expect(c.choices[0]).toEqual({ storeUuid: STORE, itemUuid: expect.any(String), title: 'BBQ Dip', price: 75 })
    const shut = fx('store'); shut.data.isOpen = false
    expect(await (await setup(fakeUber({ getStoreV1: shut })).get('q=cheese&store=papa+johns')).json()).toEqual({ closed: true, store: 'Papa Johns Pizza', storeUrl: URL_ })
  })
  it('pick path: one item by its ids, groups with selected from q; no q, no selected', async () => {
    const t = setup()
    const r = await t.get(`storeUuid=${STORE}&itemUuid=${ITEM}&q=large+cheese+and+tomato`)
    expect(r.status).toBe(200)
    const j = await r.json()
    expect(j).toMatchObject({ store: 'Papa Johns Pizza', storeUuid: STORE, storeUrl: URL_, item: { uuid: ITEM, title: 'Cheese & Tomato', price: 1000 } })
    expect(j.groups[0]).toMatchObject({ uuid: GROUP, selected: LARGE })
    expect(j.groups[0].options).toHaveLength(10)
    const bare = await (await t.get(`storeUuid=${STORE}&itemUuid=${ITEM}`)).json()
    expect(bare.groups[0]).not.toHaveProperty('selected')
    expect(t.ops()).toEqual(['getStoreV1', 'getMenuItemV1', 'getStoreV1', 'getMenuItemV1'])
  })
  it('pick path: unknown item is 400, non-owner 403, closed store says closed', async () => {
    const t = setup()
    const bad = await t.get(`storeUuid=${STORE}&itemUuid=not-an-item`)
    expect(bad.status).toBe(400)
    expect(await bad.json()).toEqual({ error: 'that item is not on this menu' })
    expect((await t.get(`storeUuid=${STORE}&itemUuid=${ITEM}`, {})).status).toBe(403)
    expect((await t.get(`storeUuid=${STORE}`)).status).toBe(400) // one id alone is not a pick: q is still required
    const shut = fx('store'); shut.data.isOpen = false
    expect(await (await setup(fakeUber({ getStoreV1: shut })).get(`storeUuid=${STORE}&itemUuid=${ITEM}`)).json()).toEqual({ closed: true, store: 'Papa Johns Pizza', storeUrl: URL_ })
  })
  it('GET pre-selects the size his words match', async () => {
    const j = await (await setup().get('q=large+cheese+and+tomato&store=papa+johns')).json()
    expect(j.groups[0].selected).toBe(LARGE)
  })
  it('no cookie: connected false, nothing sent', async () => {
    const t = setup(fakeUber({}, {}))
    expect(await (await t.get('q=cheese')).json()).toEqual({ connected: false })
    expect(await (await t.post({ storeUuid: STORE, itemUuid: ITEM, qty: 1, options: [LARGE] })).json()).toEqual({ connected: false })
    expect(t.sent).toEqual([])
  })
  it('anyone but the owner is 403 and nothing is sent', async () => {
    const t = setup()
    expect((await t.get('q=cheese', {})).status).toBe(403)
    expect((await t.post({ storeUuid: STORE, itemUuid: ITEM, qty: 1, option: LARGE }, {})).status).toBe(403)
    expect((await t.post({ storeUuid: STORE, itemUuid: ITEM, qty: 1, option: LARGE }, { ...OWNER, 'tailscale-user-login': 'other@github' })).status).toBe(403)
    expect(t.sent).toEqual([])
  })
  it('caps: q, store and option 80 chars, qty 1 to 10', async () => {
    const t = setup(), long = 'x'.repeat(81)
    for (const qs of ['', 'q=', `q=${long}`, `q=cheese&store=${long}`]) expect((await t.get(qs)).status, qs).toBe(400)
    for (const b of [{ storeUuid: STORE, itemUuid: ITEM, qty: 0 }, { storeUuid: STORE, itemUuid: ITEM, qty: 11 }, { storeUuid: STORE, itemUuid: ITEM, qty: 1.5 }, { storeUuid: STORE, itemUuid: ITEM, qty: '1' }, { storeUuid: STORE, itemUuid: ITEM }, { storeUuid: STORE, itemUuid: ITEM, qty: 1, option: long }, { storeUuid: STORE, itemUuid: ITEM, qty: 1, option: 3 }, { storeUuid: STORE, itemUuid: ITEM, qty: 1, options: LARGE }, { storeUuid: STORE, itemUuid: ITEM, qty: 1, options: [long] }, { storeUuid: STORE, itemUuid: ITEM, qty: 1, options: Array(11).fill(LARGE) }, { itemUuid: ITEM, qty: 1 }, { storeUuid: STORE, qty: 1 }, {}])
      expect((await t.post(b)).status, JSON.stringify(b)).toBe(400)
    expect(t.sent).toEqual([])
  })
  it('POST with the size option adds', async () => {
    const t = setup()
    const r = await t.post({ storeUuid: STORE, itemUuid: ITEM, qty: 2, option: LARGE })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ added: true, store: 'Papa Johns Pizza', item: 'Cheese & Tomato', option: 'Large Original', price: 1400, qty: 2, storeUrl: URL_ })
    expect(t.ops()).toEqual(['getStoreV1', 'getMenuItemV1', 'getDraftOrdersByEaterUuidV1', 'addItemsToDraftOrderV2'])
  })
  it('F2: POST takes options, one per required group; both reach the cart; one missing asks; a multi-pick group is extras', async () => {
    const two = fx('menuitem')
    two.data.customizationsList.push({ uuid: 'g-dip', title: 'Choose a dip', minPermitted: 1, maxPermitted: 1, options: [{ uuid: 'dip-garlic', title: 'Garlic Dip', price: 0, defaultQuantity: 0 }, { uuid: 'dip-bbq', title: 'BBQ Dip', price: 50, defaultQuantity: 0 }] })
    const t = setup(fakeUber({ getMenuItemV1: two }))
    expect(await (await t.post({ storeUuid: STORE, itemUuid: ITEM, qty: 1, options: [LARGE] })).json()).toMatchObject({ needsChoice: { group: 'Choose a dip' } })
    expect(cart(t.sent)).toEqual([])
    expect(await (await t.post({ storeUuid: STORE, itemUuid: ITEM, qty: 1, options: [LARGE, 'dip-bbq'] })).json()).toMatchObject({ added: true, option: 'Large Original, BBQ Dip', price: 1450 })
    expect(Object.keys(cart(t.sent)[0].body.items[0].customizations)).toEqual([`${GROUP}+0`, 'g-dip+0'])
    const multi = fx('menuitem'); multi.data.customizationsList[0].maxPermitted = 2
    const m = setup(fakeUber({ getMenuItemV1: multi }))
    expect(await (await m.post({ storeUuid: STORE, itemUuid: ITEM, qty: 1, options: [LARGE] })).json()).toEqual({ extras: true, store: 'Papa Johns Pizza', item: 'Cheese & Tomato', storeUrl: URL_ })
    expect(cart(m.sent)).toEqual([])
  })
  it('POST with an option that is not in the item, or an item not in the store, is 400 with zero cart ops', async () => {
    const t = setup()
    expect((await t.post({ storeUuid: STORE, itemUuid: ITEM, qty: 1, option: 'not-an-option' })).status).toBe(400)
    expect((await t.post({ storeUuid: STORE, itemUuid: 'not-an-item', qty: 1 })).status).toBe(400)
    expect(cart(t.sent)).toEqual([])
  })
  it('POST without an option on a sized item asks, zero cart ops', async () => {
    const t = setup()
    expect(await (await t.post({ storeUuid: STORE, itemUuid: ITEM, qty: 1 })).json()).toMatchObject({ needsChoice: { group: 'Please choose' } })
    expect(cart(t.sent)).toEqual([])
  })
  it('upstream failures are 502 with the kind', async () => {
    const down = (status: number, text: string) => ({ ...fakeUber(), u: createUber(async () => ({ ok: false, status, text: async () => text }), { UBER_COOKIE: 'sid=secret', ...PLACE }) })
    const cap = await setup(down(403, 'blocked by reCAPTCHA')).get('q=cheese')
    expect(cap.status).toBe(502)
    expect(await cap.json()).toEqual({ error: 'captcha', detail: 'ubereats: getSearchSuggestionsV1 403' })
    expect(await (await setup(down(401, '')).get('q=cheese')).json()).toMatchObject({ error: 'expired' })
    const net = await setup(down(500, '')).post({ storeUuid: STORE, itemUuid: ITEM, qty: 1, option: LARGE })
    expect(net.status).toBe(502)
    expect(await net.json()).toMatchObject({ error: 'network' })
  })
  it('a ub: chat key is owner only', async () => {
    const db = openDb(':memory:')
    const chatKey = vi.fn(async () => {})
    const turnId = addTurn(db, { at: new Date().toISOString(), source: 'push', who: 'lily', text: 'Order?', keys: [{ text: 'Go', data: 'ub:abc12:0' }] })! // the button is on its turn: the owner rule is what refuses it
    const app = createApi(db, { uber: fakeUber().u, chatKey, rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } })
    const r = await app.request('http://127.0.0.1/api/chat/key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ turnId, data: 'ub:abc12:0' }) })
    expect(r.status).toBe(403)
    expect(chatKey).not.toHaveBeenCalled()
  })
})

describe('bot: ub: buttons', () => {
  const setup = (fu = fakeUber(), actions: Action[] = [plain]) => {
    const t = httpBot(() => ok(), { ai: fakeAi({ actions }), extra: { uber: fu.u } })
    let n = 1
    const from = (id: number) => ({ id, is_bot: false, first_name: 'J' })
    const text = (s: string) => t.bot.handleUpdate({ update_id: n++, message: { message_id: n, date: 0, chat: { id: 4242, type: 'private' }, from: from(4242), text: s } } as any)
    const tap = (data: string, id = 4242) => t.bot.handleUpdate({ update_id: n++, callback_query: { id: 'q', from: from(id), chat_instance: 'c', data, message: { message_id: 5, date: 0, chat: { id: 4242, type: 'private' } } } } as any)
    const sends = () => t.http.filter((h) => h.method === 'sendMessage').map((h) => h.payload)
    const kb = () => sends().at(-1).reply_markup.inline_keyboard as { text: string; callback_data: string }[][]
    return { ...t, ...fu, text, tap, sends, kb }
  }
  const GONE = 'That choice has timed out. Ask me again.'
  const ADDED2 = `Added Cheese & Tomato (Large Original) ×2, £14.00, to your Papa Johns Pizza basket. Pay in the Uber app: ${URL_}`
  it('sizes come as buttons, 2 per row, all ten; a tap adds that size; the same key twice is timed out', async () => {
    const t = setup()
    await t.text('add 2 cheese and tomato from papa johns to my uber basket')
    const kb = t.kb()
    expect(kb.map((row) => row.length)).toEqual([2, 2, 2, 2, 2])
    expect(kb[1][0]).toMatchObject({ text: 'Large Original', callback_data: expect.stringMatching(/^ub:[a-z0-9]{5}:2$/) })
    expect(cart(t.sent)).toEqual([])
    await t.tap(kb[1][0].callback_data)
    expect(t.sends().at(-1).text).toBe(ADDED2)
    expect(cart(t.sent).map((s) => s.op)).toEqual(['addItemsToDraftOrderV2'])
    expect(cart(t.sent)[0].body.items[0]).toMatchObject({ quantity: 2, customizations: { [`${GROUP}+0`]: [{ uuid: LARGE }] } })
    await t.tap(kb[1][0].callback_data) // single use
    expect(t.sends().at(-1).text).toBe(GONE)
    expect(cart(t.sent)).toHaveLength(1)
  })
  it('F1: a key from an older question never runs a newer one', async () => {
    const tie = fx('store')
    const secs = Object.values(tie.data.catalogSectionsMap)[0] as any[]
    secs[0].payload.standardItemsPayload.catalogItems.unshift({ ...secs[0].payload.standardItemsPayload.catalogItems.find((i: any) => i.title === 'Double Pepperoni'), uuid: 'twin', title: 'Pepperoni Double' })
    const a = setup() // question A: sizes for Cheese & Tomato
    await a.text('cheese and tomato')
    const keysA = a.kb().flat().map((k) => k.callback_data)
    const b = setup(fakeUber({ getStoreV1: tie }), [{ type: 'basket', store: 'papa johns', item: 'double pepperoni', qty: 1 }]) // question B: which pepperoni
    await b.text('double pepperoni')
    const keysB = b.kb().flat().map((k) => k.callback_data)
    expect(keysA[0].split(':')[1]).not.toBe(keysB[0].split(':')[1])
    // the old shape of key (a bare index) and a made-up id both find nothing
    for (const stale of ['ub:0', 'ub:zzzzz:0', `${keysA[0].slice(0, -1)}99`]) { await b.tap(stale); expect(cart(b.sent)).toEqual([]) }
    expect(b.sends().at(-1).text).toBe(GONE)
    // A's key still means A's question: Small Original of Cheese & Tomato, never B's item at that index
    await a.tap(keysA[0])
    expect(a.sends().at(-1).text).toMatch(/^Added Cheese & Tomato \(Small Original\) ×2/)
    expect(cart(a.sent)[0].body.items[0].title).toBe('Cheese & Tomato')
    // B's key works, and asks B's next question
    await b.tap(keysB[1])
    expect(b.sends().at(-1).text).toMatch(/\. Please choose: /)
    expect(b.sent.findLast((x) => x.op === 'getMenuItemV1')!.body.menuItemUuid).toMatch(/^1c393d7c/) // Double Pepperoni: B's own item (the fake answers every item read with one fixture)
    expect(cart(b.sent)).toEqual([])
  })
  it('F1: only the newest 5 questions are kept', async () => {
    const t = setup()
    await t.text('cheese and tomato')
    const first = t.kb()[0][0].callback_data
    for (let i = 0; i < 5; i++) await t.text('cheese and tomato')
    const last = t.kb()[0][0].callback_data
    await t.tap(first)
    expect(t.sends().at(-1).text).toBe(GONE)
    expect(cart(t.sent)).toEqual([])
    await t.tap(last)
    expect(t.sends().at(-1).text).toMatch(/^Added Cheese & Tomato \(Small Original\)/)
  })
  it('a tied item: one button per row; a tap that still needs a size asks for it', async () => {
    const tie = fx('store')
    const secs = Object.values(tie.data.catalogSectionsMap)[0] as any[]
    secs[0].payload.standardItemsPayload.catalogItems.unshift({ ...secs[0].payload.standardItemsPayload.catalogItems[0], uuid: 'twin', title: 'Tomato & Cheese' })
    const t = setup(fakeUber({ getStoreV1: tie }))
    await t.text('cheese and tomato')
    const kb = t.kb()
    expect(kb.map((row) => row.length)).toEqual([1, 1, 1])
    expect(kb[1][0]).toMatchObject({ text: 'Cheese & Tomato £10.00', callback_data: expect.stringMatching(/^ub:[a-z0-9]{5}:1$/) })
    await t.tap(kb[1][0].callback_data)
    expect(t.sends().at(-1).text).toMatch(/^Papa Johns Pizza Cheese & Tomato\. Please choose: /)
    expect(cart(t.sent)).toEqual([])
  })
  it('F2: two required groups by buttons: the first pick is kept while the second is asked', async () => {
    const two = fx('menuitem')
    two.data.customizationsList.push({ uuid: 'g-dip', title: 'Choose a dip', minPermitted: 1, maxPermitted: 1, options: [{ uuid: 'dip-garlic', title: 'Garlic Dip', price: 0, defaultQuantity: 0 }, { uuid: 'dip-mayo', title: 'Mayo Dip', price: 50, defaultQuantity: 0 }] })
    const t = setup(fakeUber({ getMenuItemV1: two }))
    await t.text('cheese and tomato')
    await t.tap(t.kb()[1][0].callback_data) // Large Original
    expect(t.kb().flat().map((k) => k.text)).toEqual(['Garlic Dip', 'Mayo Dip'])
    expect(t.sends().at(-1).text).toMatch(/\. Choose a dip: Garlic Dip, Mayo Dip$/) // jury P2: the group's own title, not "which size?"
    expect(cart(t.sent)).toEqual([])
    await t.tap(t.kb()[0][1].callback_data) // Mayo Dip
    expect(t.sends().at(-1).text).toMatch(/^Added Cheese & Tomato \(Large Original, Mayo Dip\) ×2, £14\.50,/)
    expect(Object.keys(cart(t.sent)[0].body.items[0].customizations)).toEqual([`${GROUP}+0`, 'g-dip+0'])
  })
  it('a tap from anyone else does nothing', async () => {
    const t = setup()
    await t.text('cheese and tomato')
    const before = t.sends().length
    await t.tap(t.kb()[1][0].callback_data, 999)
    expect(t.sends()).toHaveLength(before)
    expect(cart(t.sent)).toEqual([])
  })
  it('the choice is kept 10 minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-15T12:00:00Z'))
    const t = setup()
    await t.text('cheese and tomato')
    const key = t.kb()[1][0].callback_data
    vi.setSystemTime(new Date('2026-11-15T12:10:01Z'))
    await t.tap(key)
    expect(t.sends().at(-1).text).toBe(GONE)
    expect(cart(t.sent)).toEqual([])
  })
  it('a tap on an item that has sold out adds nothing', async () => {
    const t = setup()
    await t.text('cheese and tomato')
    const key = t.kb()[1][0].callback_data
    const sold = fx('menuitem'); sold.data.isSoldOut = true
    const u2 = fakeUber({ getMenuItemV1: sold })
    const t2 = setup(u2) // the same waiting question, a bot whose Uber now says sold out
    await t2.tap(key)
    expect(t2.sends().at(-1).text).toBe(`Cheese & Tomato is sold out at Papa Johns Pizza right now. Nothing was added.\n${URL_}`)
    expect(cart(u2.sent)).toEqual([])
  })
})

describe('F4: every production entry point hands ingest the same devices', () => {
  const src = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')
  const DEVICES = ['hoover', 'heater', 'spotify', 'govee', 'uber']
  it('server.ts (Talk), api.ts (app) and bot.ts (Telegram) each build IngestDeps with hoover, heater, spotify, govee and uber', () => {
    for (const f of ['server.ts', 'api.ts', 'bot.ts']) {
      const s = src(f), a = s.indexOf('const ingestDeps: IngestDeps = {')
      expect(a, f).toBeGreaterThan(-1)
      const decl = f === 'server.ts' ? s.slice(a, s.indexOf('\n', a)) : s.slice(a, s.indexOf('const direct', a))
      for (const d of DEVICES) expect(decl, `${f} ingestDeps lacks ${d}`).toMatch(new RegExp(`[{,\\s]${d}\\b`))
    }
  })
  it('server.ts makes one Uber client and gives it to the bot, the app and Talk', () => {
    const s = src('server.ts')
    expect(s.match(/createUber\(\)/g)).toHaveLength(1)
    expect(s).toMatch(/createBot\([^\n]*\buber\b/)
    expect(s).toMatch(/createApi\(db, \{[^\n]*\buber\b/)
  })
  it('no other production file builds IngestDeps from scratch', () => {
    // grep: a new entry point with its own IngestDeps literal must be added to the list above
    const files = ['server.ts', 'api.ts', 'bot.ts', 'conversation.ts', 'ingest.ts', 'stack.ts', 'say.ts']
    const makers = files.filter((f) => { try { return /:\s*IngestDeps\s*=\s*\{(?!\s*(\.\.\.|\}))/.test(src(f)) } catch { return false } })
    expect(makers.sort()).toEqual(['api.ts', 'bot.ts', 'server.ts'])
  })
})
