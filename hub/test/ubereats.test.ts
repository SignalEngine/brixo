import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { ALLOWED, CART_OPS, createUber, UberError } from '../src/ubereats.js'
import { fakeUber, fx, PLACE, STORE, ITEM, GROUP, LARGE } from './uber-fakes.js'

const mk = () => { const f = vi.fn(async () => ({ ok: true, status: 200, text: async () => '{"status":"success","data":{}}' })); return { f, u: createUber(f, { ...PLACE }) } }

describe('ubereats never-pay guard', () => {
  for (const op of ['getCheckoutPresentationV1', 'checkoutOrdersByDraftOrdersV1', 'placeOrderV1', 'submitOrder', 'submitOrderV1', 'payV1', 'getSearchSuggestionsV1/../x', 'updateDraftOrderV2'])
    it(`blocks ${op} before fetch`, async () => { const { f, u } = mk(); await expect(u.call(op, {})).rejects.toThrow(); expect(f).not.toHaveBeenCalled() })
  it('sends the read ops and the two cart ops', async () => {
    const { f, u } = mk()
    for (const op of [...ALLOWED, ...CART_OPS]) await u.call(op, {})
    expect(CART_OPS).toEqual(['createDraftOrderV2', 'addItemsToDraftOrderV2'])
    expect(f).toHaveBeenCalledTimes(ALLOWED.length + 2)
  })
  it('url, location headers and user-agent; cookie only when set', async () => {
    const { sent, u } = fakeUber()
    await u.call('getStoreV1', {})
    expect(sent[0].url).toBe('https://www.ubereats.com/_p/api/getStoreV1?localeCode=gb')
    expect(sent[0].headers).toMatchObject({ cookie: 'sid=secret', 'x-uber-target-location-latitude': '51.5', 'x-uber-target-location-longitude': '-0.12' })
    expect(sent[0].headers['user-agent']).toMatch(/Chrome\/131/)
    const bare = fakeUber({}, { UBER_LAT: '1', UBER_LNG: '2' })
    expect(bare.u.loggedIn()).toBe(false)
    await bare.u.call('getStoreV1', {})
    expect(bare.sent[0].headers).toMatchObject({ 'x-uber-target-location-latitude': '1', 'x-uber-target-location-longitude': '2' })
    expect(bare.sent[0].headers.cookie).toBeUndefined()
  })
  it('a reply that is not success throws with the code, never the cookie', async () => {
    const { u } = fakeUber({ getStoreV1: { status: 'failure', data: { code: 'store.gone', message: 'x' } } })
    const e = await u.call('getStoreV1', {}).catch((x) => x)
    expect(e.message).toBe('ubereats: getStoreV1 store.gone')
    expect(e.message).not.toContain('secret')
  })
  it('sorts upstream failures: captcha, expired, network', async () => {
    const bad = (status: number, text: string) => createUber(async () => ({ ok: false, status, text: async () => text }), { UBER_COOKIE: 'sid=secret', ...PLACE })
    const kind = async (u: ReturnType<typeof createUber>) => { const e = await u.call('getStoreV1', {}).catch((x) => x); expect(e).toBeInstanceOf(UberError); expect(e.message).not.toContain('secret'); return e.kind }
    expect(await kind(bad(403, '<html>please solve the reCAPTCHA</html>'))).toBe('captcha')
    expect(await kind(bad(403, 'botdefense says no'))).toBe('captcha')
    expect(await kind(bad(403, 'forbidden'))).toBe('expired')
    expect(await kind(bad(401, '{}'))).toBe('expired')
    expect(await kind(bad(500, 'oops'))).toBe('network')
    expect(await kind(createUber(async () => { throw new Error('socket') }, { ...PLACE }))).toBe('network')
  })
  it('source has no checkout op name and no payment profile', () => {
    const src = readFileSync(new URL('../src/ubereats.ts', import.meta.url), 'utf8').replace(/^const FORBIDDEN.*$/m, '')
    expect(src).not.toMatch(/checkoutOrders|placeOrder|submitOrder/i)
    expect(src).not.toMatch(/paymentProfile/) // case-sensitive: the captured create body has an empty "extraPaymentProfiles" list
  })
})

describe('ubereats reads', () => {
  it('searchStores keeps only store entries', async () => {
    const { u } = fakeUber()
    expect(await u.searchStores('papa johns')).toEqual([{ uuid: STORE, title: 'Papa Johns Pizza', slug: 'papa-johns-pizza-oxford-street', isOrderable: true }])
  })
  it('getMenu lists each item once, prices in whole pence', async () => {
    const { u } = fakeUber()
    const m = await u.getMenu(STORE)
    expect(m).toMatchObject({ title: 'Papa Johns Pizza', slug: 'papa-johns-pizza-oxford-street', isOpen: true, isOrderable: true })
    expect(m.items).toHaveLength(96)
    expect(m.items.find((i) => i.uuid === ITEM)).toMatchObject({ title: 'Cheese & Tomato', price: 1000, sectionUuid: '912f1cf9-df11-5ed0-be04-a88180819eeb', hasCustomizations: true, isSoldOut: false })
  })
  it('findItem: the plain item beats the longer title that shares the same words', async () => {
    const { u, ops } = fakeUber()
    expect(await u.findItem('large cheese and tomato', 'papa johns')).toEqual({ store: 'Papa Johns Pizza', storeUuid: STORE, storeUrl: `https://www.ubereats.com/gb/store/papa-johns-pizza-oxford-street/${STORE}`, item: { uuid: ITEM, title: 'Cheese & Tomato', price: 1000 } })
    expect(ops()).toEqual(['getSearchSuggestionsV1', 'getStoreV1'])
  })
  it('findItem: a tie gives the top 3; nothing gives none', async () => {
    const { u } = fakeUber()
    const r = await u.findItem('dip', 'papa johns')
    expect('choices' in r && r.choices).toHaveLength(3)
    expect('choices' in r && r.choices[0]).toEqual({ storeUuid: STORE, itemUuid: expect.any(String), title: 'BBQ Dip', price: 75 })
    expect(await u.findItem('sushi', 'papa johns')).toEqual({ none: true })
    expect(await fakeUber({ getSearchSuggestionsV1: { status: 'success', data: [] } }).u.findItem('pizza')).toEqual({ none: true })
  })
  it('findItem: a closed store says closed, not no match', async () => {
    const shut = fx('store'); shut.data.isOpen = false
    expect(await fakeUber({ getStoreV1: shut }).u.findItem('cheese and tomato', 'papa johns')).toEqual({ closed: true, store: 'Papa Johns Pizza', storeUrl: `https://www.ubereats.com/gb/store/papa-johns-pizza-oxford-street/${STORE}` })
    const sug = fx('suggest'); sug.data[0].store.isOrderable = false
    expect(await fakeUber({ getSearchSuggestionsV1: sug }).u.findItem('cheese and tomato', 'papa johns')).toMatchObject({ closed: true, store: 'Papa Johns Pizza' })
  })
  it('findItem with groups: the required groups and their options', async () => {
    const { u } = fakeUber()
    const r = await u.findItem('cheese and tomato', 'papa johns', true)
    expect(r).toMatchObject({ item: { uuid: ITEM }, groups: [{ uuid: GROUP, title: 'Please choose', min: 1, max: 1 }] })
    expect('groups' in r && r.groups![0].options).toHaveLength(10)
    expect('groups' in r && r.groups![0].options[2]).toEqual({ uuid: LARGE, title: 'Large Original', price: 400 })
    expect('groups' in r && r.groups![0]).not.toHaveProperty('selected') // no size word said
    const big = await u.findItem('large cheese and tomato', 'papa johns', true)
    expect('groups' in big && big.groups![0].selected).toBe(LARGE)
  })
  it('itemResult: one item by its ids, with groups; q pre-selects; unknown item is none; a closed store says closed', async () => {
    const { u, ops } = fakeUber()
    const r = await u.itemResult(STORE, ITEM, 'large cheese and tomato')
    expect(r).toMatchObject({ store: 'Papa Johns Pizza', storeUuid: STORE, item: { uuid: ITEM, title: 'Cheese & Tomato', price: 1000 }, groups: [{ uuid: GROUP, selected: LARGE }] })
    expect(ops()).toEqual(['getStoreV1', 'getMenuItemV1'])
    const bare = await u.itemResult(STORE, ITEM)
    expect('groups' in bare && bare.groups![0]).not.toHaveProperty('selected')
    expect(await u.itemResult(STORE, 'nope')).toEqual({ none: true })
    const shut = fx('store'); shut.data.isOpen = false
    expect(await fakeUber({ getStoreV1: shut }).u.itemResult(STORE, ITEM)).toMatchObject({ closed: true, store: 'Papa Johns Pizza' })
  })
})

describe('ubereats addToBasket', () => {
  const cart = (s: { op: string }[]) => s.filter((x) => (CART_OPS as readonly string[]).includes(x.op))
  it('a. store already has a basket: adds to it', async () => {
    const { u, sent, ops } = fakeUber()
    const r = await u.addToBasket({ storeUuid: STORE, itemUuid: ITEM, qty: 1, words: 'large cheese and tomato' })
    expect(ops()).toEqual(['getStoreV1', 'getMenuItemV1', 'getDraftOrdersByEaterUuidV1', 'addItemsToDraftOrderV2'])
    const b = sent[3].body
    expect(b.draftOrderUUID).toMatch(/^dc51fe6d/)
    expect(b.cartUUID).toMatch(/^d56fa845/)
    expect(b).toMatchObject({ shouldUpdateDraftOrderMetadata: false, storeUUID: STORE, actionMeta: { isQuickAdd: false, numClicks: 1 } })
    expect(b.items).toHaveLength(1)
    const it0 = b.items[0]
    expect(it0).toMatchObject({ uuid: ITEM, storeUuid: STORE, price: 1000, title: 'Cheese & Tomato', quantity: 1, specialInstructions: '', itemId: null })
    expect(it0.shoppingCartItemUuid).toMatch(/^[0-9a-f-]{36}$/)
    expect(it0.sectionUuid).toMatch(/^912f1cf9/)
    expect(it0.subsectionUuid).toMatch(/^215cc69d/)
    expect(it0.customizations).toEqual({ [`${GROUP}+0`]: [{ uuid: LARGE, price: 400, quantity: 1, title: 'Large Original', defaultQuantity: 0, customizationMeta: { title: 'Please choose', isPickOne: true } }] })
    expect(JSON.stringify(sent)).not.toContain('paymentProfileUUID')
    expect(r).toEqual({ added: true, store: 'Papa Johns Pizza', item: 'Cheese & Tomato', option: 'Large Original', price: 1400, qty: 1, storeUrl: `https://www.ubereats.com/gb/store/papa-johns-pizza-oxford-street/${STORE}` })
  })
  it('b. no basket for the store: makes one', async () => {
    const { u, sent, ops } = fakeUber({ getDraftOrdersByEaterUuidV1: { status: 'success', data: { draftOrders: [] } } })
    const r = await u.addToBasket({ storeUuid: STORE, itemUuid: ITEM, qty: 2, words: 'large cheese and tomato' })
    expect(ops()).toEqual(['getStoreV1', 'getMenuItemV1', 'getDraftOrdersByEaterUuidV1', 'createDraftOrderV2'])
    const b = sent[3].body
    expect(b.shoppingCartItems).toHaveLength(1)
    expect(b.shoppingCartItems[0]).toMatchObject({ uuid: ITEM, quantity: 2 })
    expect(b).toMatchObject({ isMulticart: true, useCredits: true, deliveryTime: { asap: true }, deliveryType: 'ASAP', currencyCode: 'GBP', interactionType: 'door_to_door', checkMultipleDraftOrdersCap: true, actionMeta: { isQuickAdd: false, numClicks: 0 }, businessDetails: {} })
    expect(JSON.stringify(sent)).not.toContain('paymentProfileUUID')
    expect(r).toMatchObject({ added: true, qty: 2 })
    expect(r).not.toHaveProperty('count')
  })
  it('b2. another store\'s basket, or an ordered one, is never reused', async () => {
    const d = fx('drafts'); d.data.draftOrders[1].state = 'ORDERED'
    const { u, ops } = fakeUber({ getDraftOrdersByEaterUuidV1: d })
    await u.addToBasket({ storeUuid: STORE, itemUuid: ITEM, qty: 1, words: 'large' })
    expect(ops().at(-1)).toBe('createDraftOrderV2')
  })
  it('c. no size said: asks, sends nothing to the cart', async () => {
    const { u, sent, ops } = fakeUber()
    const r = await u.addToBasket({ storeUuid: STORE, itemUuid: ITEM, qty: 1, words: 'cheese and tomato' })
    expect(r).toMatchObject({ store: 'Papa Johns Pizza', item: 'Cheese & Tomato', needsChoice: { group: 'Please choose' } })
    expect('needsChoice' in r && r.needsChoice.options).toEqual(['Small Original', 'Medium Original', 'Large Original', 'Medium Authentic Thin Crust', 'Large Authentic Thin Crust', 'Medium Stuffed Crust', 'Large Stuffed Crust', 'Wheat Free Stonebaked Base', 'Medium Cheddar Stuffed Crust', 'Large Cheddar Stuffed Crust'])
    expect('needsChoice' in r && r.needsChoice.ids[2]).toBe(LARGE)
    expect(ops()).toEqual(['getStoreV1', 'getMenuItemV1'])
    expect(cart(sent)).toEqual([])
  })
  it('d. sold out or closed: nothing to the cart', async () => {
    const sold = fx('menuitem'); sold.data.isSoldOut = true
    const a = fakeUber({ getMenuItemV1: sold })
    expect(await a.u.addToBasket({ storeUuid: STORE, itemUuid: ITEM, qty: 1, words: 'large' })).toMatchObject({ soldOut: true, item: 'Cheese & Tomato' })
    expect(cart(a.sent)).toEqual([])
    for (const k of ['isOpen', 'isOrderable']) {
      const shut = fx('store'); shut.data[k] = false
      const b = fakeUber({ getStoreV1: shut })
      expect(await b.u.addToBasket({ storeUuid: STORE, itemUuid: ITEM, qty: 1, words: 'large' })).toMatchObject({ closed: true, store: 'Papa Johns Pizza' })
      expect(cart(b.sent)).toEqual([])
    }
  })
  it('an option uuid picks the size; one that is not in the item is refused with no cart op', async () => {
    const a = fakeUber()
    expect(await a.u.addToBasket({ storeUuid: STORE, itemUuid: ITEM, qty: 1, words: '', options: ['0291f0d1-8e88-5234-b21b-d661e29ddcba'] })).toMatchObject({ added: true, option: 'Medium Stuffed Crust', price: 1499 })
    const b = fakeUber()
    expect(await b.u.addToBasket({ storeUuid: STORE, itemUuid: ITEM, qty: 1, words: 'large', options: ['nope'] })).toEqual({ badOption: true })
    expect(await b.u.addToBasket({ storeUuid: STORE, itemUuid: ITEM, qty: 1, words: '', options: [LARGE, '0291f0d1-8e88-5234-b21b-d661e29ddcba'] })).toEqual({ badOption: true }) // two picks for a one-pick group
    expect(await b.u.addToBasket({ storeUuid: STORE, itemUuid: 'nope', qty: 1, words: 'large' })).toEqual({ none: true })
    expect(cart(b.sent)).toEqual([])
  })
  // F2: an item with two required groups (size + a made-up "Crust dip" group in the same shape as the real one).
  const twoGroups = () => {
    const m = fx('menuitem')
    m.data.customizationsList.push({ uuid: 'g-dip', title: 'Choose a dip', minPermitted: 1, maxPermitted: 1, options: [{ uuid: 'dip-garlic', title: 'Garlic Dip', price: 0, defaultQuantity: 0 }, { uuid: 'dip-bbq', title: 'BBQ Dip', price: 50, defaultQuantity: 0 }] })
    return m
  }
  it('two required groups: both picks are sent and both customizations are built', async () => {
    const { u, sent } = fakeUber({ getMenuItemV1: twoGroups() })
    const r = await u.addToBasket({ storeUuid: STORE, itemUuid: ITEM, qty: 1, words: '', options: [LARGE, 'dip-bbq'] })
    expect(r).toMatchObject({ added: true, option: 'Large Original, BBQ Dip', price: 1450 })
    expect(sent[3].body.items[0].customizations).toEqual({
      [`${GROUP}+0`]: [{ uuid: LARGE, price: 400, quantity: 1, title: 'Large Original', defaultQuantity: 0, customizationMeta: { title: 'Please choose', isPickOne: true } }],
      'g-dip+0': [{ uuid: 'dip-bbq', price: 50, quantity: 1, title: 'BBQ Dip', defaultQuantity: 0, customizationMeta: { title: 'Choose a dip', isPickOne: true } }],
    })
  })
  it('two required groups, one pick missing: asks for the first unpicked group, nothing to the cart', async () => {
    const a = fakeUber({ getMenuItemV1: twoGroups() })
    expect(await a.u.addToBasket({ storeUuid: STORE, itemUuid: ITEM, qty: 1, words: '', options: [LARGE] })).toMatchObject({ needsChoice: { group: 'Choose a dip', options: ['Garlic Dip', 'BBQ Dip'], ids: ['dip-garlic', 'dip-bbq'] } })
    expect(await a.u.addToBasket({ storeUuid: STORE, itemUuid: ITEM, qty: 1, words: '', options: ['dip-bbq'] })).toMatchObject({ needsChoice: { group: 'Please choose' } })
    expect(cart(a.sent)).toEqual([])
    const b = fakeUber({ getMenuItemV1: twoGroups() }) // two groups: words fill nothing, he is asked
    expect(await b.u.addToBasket({ storeUuid: STORE, itemUuid: ITEM, qty: 1, words: 'large cheese and tomato', options: ['dip-garlic'] })).toMatchObject({ needsChoice: { group: 'Please choose' } })
    expect(cart(b.sent)).toEqual([])
  })
  it('F2 r2/r3: two required groups: words pick nothing; one group: item-name words never count, a tie asks', async () => {
    const bigDips = () => { const m = twoGroups(); m.data.customizationsList[1].options = [{ uuid: 'lg', title: 'Large Garlic Dip', price: 0, defaultQuantity: 0 }, { uuid: 'sg', title: 'Small Garlic Dip', price: 0, defaultQuantity: 0 }]; return m }
    const a = fakeUber({ getMenuItemV1: bigDips() }) // review r3 repro: "large" must not pick Large Garlic Dip
    expect(await a.u.addToBasket({ storeUuid: STORE, itemUuid: ITEM, qty: 1, words: 'large cheese and tomato' })).toMatchObject({ needsChoice: { group: 'Please choose' } })
    expect(await a.u.addToBasket({ storeUuid: STORE, itemUuid: ITEM, qty: 1, words: 'large cheese and tomato', options: [LARGE] })).toMatchObject({ needsChoice: { group: 'Choose a dip' } })
    expect(cart(a.sent)).toEqual([])
    const r = await fakeUber({ getMenuItemV1: bigDips() }).u.itemResult(STORE, ITEM, 'large cheese and tomato')
    expect('groups' in r && r.groups!.map((g) => 'selected' in g)).toEqual([false, false])
    const dipsOnly = () => { const m = twoGroups(); m.data.customizationsList[0].minPermitted = 0; m.data.customizationsList[1].options.push({ uuid: 'dip-cheese', title: 'Cheese Dip', price: 50, defaultQuantity: 0 }); return m }
    for (const words of ['cheese and tomato', 'cheese and tomato dip', 'cheese and tomato with cheese dip']) { // own-name word, then a tie: ask
      const c = fakeUber({ getMenuItemV1: dipsOnly() })
      expect(await c.u.addToBasket({ storeUuid: STORE, itemUuid: ITEM, qty: 1, words })).toMatchObject({ needsChoice: { group: 'Choose a dip' } })
      expect(cart(c.sent)).toEqual([])
    }
    const ok = fakeUber({ getMenuItemV1: dipsOnly() }) // a word not in the item name still picks in a one-group item
    expect(await ok.u.addToBasket({ storeUuid: STORE, itemUuid: ITEM, qty: 1, words: 'cheese and tomato with bbq dip' })).toMatchObject({ added: true, option: 'BBQ Dip' })
    expect((await fakeUber({ getMenuItemV1: dipsOnly() }).u.itemResult(STORE, ITEM, 'bbq dip') as any).groups[0].selected).toBe('dip-bbq')
  })
  it('a required group that takes more than one pick: extras, nothing to the cart', async () => {
    for (const [k, v] of [['maxPermitted', 2], ['minPermitted', 2]] as const) {
      const m = fx('menuitem'); m.data.customizationsList[0][k] = v
      const { u, sent } = fakeUber({ getMenuItemV1: m })
      expect(await u.addToBasket({ storeUuid: STORE, itemUuid: ITEM, qty: 1, words: 'large', options: [LARGE] })).toEqual({ extras: true, store: 'Papa Johns Pizza', item: 'Cheese & Tomato', storeUrl: `https://www.ubereats.com/gb/store/papa-johns-pizza-oxford-street/${STORE}` })
      expect(cart(sent)).toEqual([])
    }
  })
  it('an item with no required group sends empty customizations', async () => {
    const plain = fx('menuitem'); plain.data.customizationsList[0].minPermitted = 0
    const { u, sent } = fakeUber({ getMenuItemV1: plain })
    expect(await u.addToBasket({ storeUuid: STORE, itemUuid: ITEM, qty: 1, words: 'large' })).toMatchObject({ added: true, price: 1000 })
    expect(sent[3].body.items[0].customizations).toEqual({})
  })
})
