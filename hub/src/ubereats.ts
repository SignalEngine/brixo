// Uber Eats client. "Never pay" is structural: every request goes through call(), which only sends
// an allowlisted op and refuses anything that looks like checkout. There is no checkout code path.
import { randomUUID } from 'node:crypto'
import { NO_PLACE_ORDER, orderPlace } from './home.js'

const BASE = 'https://www.ubereats.com/_p/api/'
export const ALLOWED = ['getSearchSuggestionsV1', 'getSearchFeedV1', 'getStoreV1', 'getMenuItemV1', 'getDraftOrdersByEaterUuidV1'] as const
// The only two writes: put an item in a basket. Both op names come from his own browser session.
export const CART_OPS = ['createDraftOrderV2', 'addItemsToDraftOrderV2'] as const
const FORBIDDEN = /checkout|place|submit|pay/i
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

export type UberFetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>
export type UberErrorKind = 'expired' | 'captcha' | 'network' | 'place'
// The message never holds the cookie: only the op and Uber's own code or status.
export class UberError extends Error {
  kind: UberErrorKind
  constructor(kind: UberErrorKind, message: string) { super(message); this.kind = kind }
}

export type UberItem = { uuid: string; title: string; price: number; sectionUuid: string; subsectionUuid: string; hasCustomizations: boolean; isSoldOut: boolean }
export type UberGroup = { uuid: string; title: string; min: number; max: number; selected?: string; options: { uuid: string; title: string; price: number }[] } // selected: the option his words matched
export type UberFound =
  | { none: true }
  | { closed: true; store: string; storeUrl: string }
  | { choices: { storeUuid: string; itemUuid: string; title: string; price: number }[] }
  | UberResult
export type UberResult = { store: string; storeUuid: string; storeUrl: string; item: { uuid: string; title: string; price: number }; groups?: UberGroup[] }
export type UberAdd =
  | { none: true }
  | { badOption: true }
  | { closed: true; store: string; storeUrl: string }
  | { soldOut: true; store: string; item: string; storeUrl: string }
  | { extras: true; store: string; item: string; storeUrl: string } // a group that takes more than one pick: he adds it in Uber
  | { needsChoice: { group: string; options: string[]; ids: string[] }; store: string; item: string; storeUrl: string }
  | { added: true; store: string; item: string; option?: string; price: number; qty: number; storeUrl: string }
export type Uber = ReturnType<typeof createUber>

export function guardOp(op: string): void {
  if (FORBIDDEN.test(op)) throw new Error(`ubereats: op ${op} refused`)
  if (!([...ALLOWED, ...CART_OPS] as string[]).includes(op)) throw new Error(`ubereats: op ${op} not allowed`)
}

const SIZES = new Set(['small', 'medium', 'large', 'regular'])
const FILLER = new Set(['the', 'a', 'with', 'and'])
const words = (s: string, sizes: boolean) => [...new Set(s.toLowerCase().replace(/&/g, ' and ').match(/[a-z0-9]+/g) ?? [])].filter((w) => !FILLER.has(w) && (sizes || !SIZES.has(w)))
// Most shared words first; between equals the shorter title, so "Cheese & Tomato" beats "Vegan Cheese & Tomato".
const rank = <T extends { title: string }>(q: string[], xs: T[], sizes: boolean) =>
  xs.map((x) => { const t = words(x.title, sizes); return { x, s: q.filter((w) => t.includes(w)).length, n: t.length } }).filter((r) => r.s > 0).sort((a, b) => b.s - a.s || a.n - b.n)
// The option his words pick when the item has ONE required group: words from the item's own name never count ("cheese" in Cheese & Tomato is not Cheese Dip), and a tie picks nothing.
// With two or more required groups words pick nothing: one request can't say which group a word was for ("large" = size, not Large Garlic Dip), so he is asked per group.
const optionPick = <T extends { title: string }>(q: string, itemTitle: string, options: T[], groupCount: number): T | undefined => {
  if (groupCount !== 1) return undefined
  const own = words(itemTitle, true), r = rank(words(q, true).filter((w) => !own.includes(w)), options, true)
  return r[0] && !(r[1] && r[1].s === r[0].s && r[1].n === r[0].n) ? r[0].x : undefined
}
const storeUrl = (slug: string, uuid: string) => `https://www.ubereats.com/gb/store/${slug}/${uuid}`
const required = (it: any): any[] => (it.customizationsList ?? []).filter((g: any) => g.minPermitted >= 1)

export function createUber(f: UberFetch = fetch as unknown as UberFetch, env: Record<string, string | undefined> = process.env) {
  async function call(op: string, body: unknown): Promise<any> {
    guardOp(op) // before any network
    const place = orderPlace(env)
    if (!place) throw new UberError('place', NO_PLACE_ORDER) // before any request
    const headers: Record<string, string> = {
      'content-type': 'application/json', 'x-csrf-token': 'x', 'user-agent': UA,
      'x-uber-target-location-latitude': place.lat, 'x-uber-target-location-longitude': place.lng,
    }
    if (env.UBER_COOKIE) headers.cookie = env.UBER_COOKIE
    let r: Awaited<ReturnType<UberFetch>>, text: string
    try {
      r = await f(`${BASE}${op}?localeCode=gb`, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) })
      text = await r.text()
    } catch {
      throw new UberError('network', `ubereats: ${op} unreachable`)
    }
    let j: any = null
    try { j = JSON.parse(text) } catch { /* a block page is HTML */ }
    if (r.ok && j?.status === 'success') return j.data
    const why = `ubereats: ${op} ${r.ok ? (j?.data?.code ?? j?.data?.message ?? 'failed') : r.status}`
    throw new UberError(/recaptcha|botdefense/i.test(text) ? 'captcha' : r.status === 401 || r.status === 403 ? 'expired' : 'network', why)
  }

  async function searchStores(q: string): Promise<{ uuid: string; title: string; slug: string; isOrderable: boolean }[]> {
    const d = await call('getSearchSuggestionsV1', { userQuery: q, date: '', startTime: 0, endTime: 0, vertical: 'ALL' })
    return (Array.isArray(d) ? d : []).filter((e: any) => e?.store).slice(0, 5).map((e: any) => ({ uuid: e.store.uuid, title: e.store.title, slug: e.store.slug, isOrderable: !!e.store.isOrderable }))
  }

  async function getMenu(storeUuid: string): Promise<{ title: string; slug: string; isOpen: boolean; isOrderable: boolean; items: UberItem[] }> {
    const d = await call('getStoreV1', { storeUuid, diningMode: 'DELIVERY', time: { asap: true }, cbType: 'EATER_ENDORSED' })
    const items = new Map<string, UberItem>()
    for (const sections of Object.values(d.catalogSectionsMap ?? {})) for (const s of sections as any[]) {
      const p = s?.payload?.standardItemsPayload
      if (!p) continue
      for (const it of p.catalogItems ?? []) if (!items.has(it.uuid)) items.set(it.uuid, { uuid: it.uuid, title: it.title, price: Math.round(it.price), sectionUuid: p.sectionUUID, subsectionUuid: it.subsectionUuid, hasCustomizations: !!it.hasCustomizations, isSoldOut: !!it.isSoldOut })
    }
    return { title: d.title, slug: d.slug, isOpen: !!d.isOpen, isOrderable: !!d.isOrderable, items: [...items.values()] }
  }

  const getItem = (storeUuid: string, item: Pick<UberItem, 'uuid' | 'sectionUuid' | 'subsectionUuid'>): Promise<any> =>
    call('getMenuItemV1', { itemRequestType: 'ITEM', storeUuid, sectionUuid: item.sectionUuid, subsectionUuid: item.subsectionUuid, menuItemUuid: item.uuid, cbType: 'EATER_ENDORSED', contextReferences: [{ type: 'GROUP_ITEMS', payload: { type: 'groupItemsContextReferencePayload', groupItemsContextReferencePayload: {} }, pageContext: 'UNKNOWN' }] })

  // Finds the item on the first orderable store's menu. withGroups also reads the item's required groups (one more read), for the app's size radios.
  async function findItem(item: string, store?: string, withGroups = false): Promise<UberFound> {
    const stores = await searchStores(store ?? item)
    const s = stores.find((x) => x.isOrderable) ?? stores[0]
    if (!s) return { none: true }
    if (!s.isOrderable) return { closed: true, store: s.title, storeUrl: storeUrl(s.slug, s.uuid) }
    const menu = await getMenu(s.uuid)
    const url = storeUrl(menu.slug, s.uuid)
    if (!menu.isOpen || !menu.isOrderable) return { closed: true, store: menu.title, storeUrl: url }
    const r = rank(words(item, false), menu.items, false)
    if (!r.length) return { none: true }
    if (r[1] && r[1].s === r[0].s && r[1].n === r[0].n) return { choices: r.slice(0, 3).map(({ x }) => ({ storeUuid: s.uuid, itemUuid: x.uuid, title: x.title, price: x.price })) }
    return withGroups ? result(s.uuid, menu, r[0].x, item) : { store: menu.title, storeUuid: s.uuid, storeUrl: url, item: { uuid: r[0].x.uuid, title: r[0].x.title, price: r[0].x.price } }
  }

  // One item with its required groups, for the app's size radios. q pre-selects the option his words match, as the voice path does.
  type Menu = Awaited<ReturnType<typeof getMenu>>
  async function result(storeUuid: string, menu: Menu, m: UberItem, q?: string): Promise<UberResult> {
    const req = required(await getItem(storeUuid, m))
    const groups: UberGroup[] = req.map((g) => {
      const hit = q ? optionPick(q, m.title, g.options as { title: string; uuid: string }[], req.length) : undefined
      return { uuid: g.uuid, title: g.title, min: g.minPermitted, max: g.maxPermitted, ...(hit ? { selected: hit.uuid } : {}), options: g.options.map((o: any) => ({ uuid: o.uuid, title: o.title, price: o.price })) }
    })
    return { store: menu.title, storeUuid, storeUrl: storeUrl(menu.slug, storeUuid), item: { uuid: m.uuid, title: m.title, price: m.price }, groups }
  }

  // The same full result for an item he picked from a list (the app's "Pick").
  async function itemResult(storeUuid: string, itemUuid: string, q?: string): Promise<UberResult | { none: true } | { closed: true; store: string; storeUrl: string }> {
    const menu = await getMenu(storeUuid)
    if (!menu.isOpen || !menu.isOrderable) return { closed: true, store: menu.title, storeUrl: storeUrl(menu.slug, storeUuid) }
    const m = menu.items.find((i) => i.uuid === itemUuid)
    return m ? result(storeUuid, menu, m, q) : { none: true }
  }

  // Puts one item in his basket for that store. A required group nobody picked is asked about: nothing reaches the cart on a guess.
  // options = picked option uuids, one per required group (the app's radios, a tapped key); words = what he said, matched against
  // option titles for any group with no pick (voice and bot).
  async function addToBasket(a: { storeUuid: string; itemUuid: string; qty: number; words: string; options?: string[] }): Promise<UberAdd> {
    const menu = await getMenu(a.storeUuid)
    const m = menu.items.find((i) => i.uuid === a.itemUuid)
    if (!m) return { none: true }
    const base = { store: menu.title, storeUrl: storeUrl(menu.slug, a.storeUuid) }
    if (!menu.isOpen || !menu.isOrderable) return { closed: true, ...base }
    const it = await getItem(a.storeUuid, m)
    if (m.isSoldOut || it.isSoldOut) return { soldOut: true, item: it.title, ...base }
    const groups = required(it)
    if (groups.some((g) => g.maxPermitted > 1 || g.minPermitted > 1)) return { extras: true, item: it.title, ...base }
    const given = a.options ?? [], inGroup = (g: any) => g.options.filter((o: any) => given.includes(o.uuid))
    // Every id must belong to a required group of this item, and a group takes one.
    if (given.some((id) => !groups.some((g) => g.options.some((o: any) => o.uuid === id))) || groups.some((g) => inGroup(g).length > 1)) return { badOption: true }
    const customizations: Record<string, unknown[]> = {}
    let picked: { title: string; price: number } | undefined
    for (const g of groups) {
      const o = inGroup(g)[0] ?? optionPick(a.words, it.title, g.options as { title: string }[], groups.length) as any
      if (!o) return { needsChoice: { group: g.title, options: g.options.map((x: any) => x.title), ids: g.options.map((x: any) => x.uuid) }, item: it.title, ...base }
      customizations[`${g.uuid}+0`] = [{ uuid: o.uuid, price: o.price, quantity: 1, title: o.title, defaultQuantity: o.defaultQuantity, customizationMeta: { title: g.title, isPickOne: g.maxPermitted === 1 } }]
      picked = picked ? { title: `${picked.title}, ${o.title}`, price: picked.price + o.price } : { title: o.title, price: o.price }
    }
    const price = Math.round(it.price)
    // The cart item uses the section ids from the item read: they differ from the catalog's, and his browser sent these.
    const item = { uuid: it.uuid, shoppingCartItemUuid: randomUUID(), storeUuid: a.storeUuid, sectionUuid: it.sectionUuid ?? m.sectionUuid, subsectionUuid: it.subsectionUuid ?? m.subsectionUuid, price, title: it.title, quantity: a.qty, customizations, specialInstructions: '', itemId: null }
    const drafts = await call('getDraftOrdersByEaterUuidV1', { removeAdapters: true })
    const draft = (drafts.draftOrders ?? []).find((d: any) => d.restaurantUUID === a.storeUuid && d.state === 'UNORDERED')
    if (draft) await call('addItemsToDraftOrderV2', { draftOrderUUID: draft.uuid, cartUUID: draft.shoppingCart.cartUUID, items: [item], shouldUpdateDraftOrderMetadata: false, storeUUID: a.storeUuid, actionMeta: { isQuickAdd: false, numClicks: 1 } })
    else await call('createDraftOrderV2', { isMulticart: true, shoppingCartItems: [item], useCredits: true, extraPaymentProfiles: [], promotionOptions: { autoApplyPromotionUUIDs: [], selectedPromotionInstanceUUIDs: [], skipApplyingPromotion: false }, deliveryTime: { asap: true }, deliveryType: 'ASAP', currencyCode: 'GBP', interactionType: 'door_to_door', checkMultipleDraftOrdersCap: true, actionMeta: { isQuickAdd: false, numClicks: 0 }, businessDetails: {} })
    return { added: true, item: it.title, ...(picked ? { option: picked.title } : {}), price: price + (picked?.price ?? 0), qty: a.qty, ...base }
  }

  return { loggedIn: () => !!env.UBER_COOKIE, call, searchStores, getMenu, getItem, findItem, itemResult, addToBasket }
}
