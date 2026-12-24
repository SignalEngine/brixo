import { describe, it, expect, vi } from 'vitest'
import type { VNode } from 'preact'
import { BasketView } from '../src/cards/BasketCard'
import { basketFlow, canAdd, hasExtras, shownPrice, type BasketIo, type BasketUi } from '../src/basketView'
import { LIFE_PAGES, TILE_IDS } from '../src/homeView'
import type { BasketResult } from '../src/types'

type Node = VNode<any> | string | number | null | false | undefined | Node[]
function find(v: Node, hit: (n: VNode<any>) => boolean, out: VNode<any>[] = []): VNode<any>[] {
  if (Array.isArray(v)) v.forEach((c) => find(c, hit, out))
  else if (v && typeof v === 'object') { if (hit(v)) out.push(v); find(v.props?.children, hit, out) }
  return out
}
const text = (v: Node): string => (Array.isArray(v) ? v.map(text).join('') : typeof v === 'string' || typeof v === 'number' ? String(v) : v && typeof v === 'object' ? text(v.props?.children) : '')
const has = (n: VNode<any>, c: string) => String(n.props?.class ?? '').split(' ').includes(c)

const URL_ = 'https://www.ubereats.com/gb/store/papa-johns-pizza-oxford-street/s1'
const SIZES = ['Small Original', 'Medium Original', 'Large Original', 'Medium Authentic Thin Crust', 'Large Authentic Thin Crust', 'Medium Stuffed Crust', 'Large Stuffed Crust', 'Wheat Free Stonebaked Base', 'Medium Cheddar Stuffed Crust', 'Large Cheddar Stuffed Crust']
const R: BasketResult = { store: 'Papa Johns Pizza', storeUuid: 's1', storeUrl: URL_, item: { uuid: 'i1', title: 'Cheese & Tomato', price: 1000 }, groups: [{ uuid: 'g1', title: 'Please choose', min: 1, max: 1, options: SIZES.map((title, i) => ({ uuid: `o${i}`, title, price: [0, 200, 400, 200, 400, 499, 699, 200, 499, 699][i] })) }] }
const PLAIN: BasketResult = { ...R, item: { uuid: 'i2', title: 'Garlic Bread with Cheese, Donner Meat and Onions', price: 759 }, groups: [] }
const TWO: BasketResult = { ...R, groups: [...R.groups!, { uuid: 'g2', title: 'Choose a dip', min: 1, max: 1, options: [{ uuid: 'dip-garlic', title: 'Garlic Dip', price: 0 }, { uuid: 'dip-bbq', title: 'BBQ Dip', price: 50 }] }] }
const MULTI: BasketResult = { ...R, groups: [{ ...R.groups![0], max: 3 }] }
const CHOICES = [{ storeUuid: 's1', itemUuid: 'd1', title: 'BBQ Dip', price: 75 }, { storeUuid: 's1', itemUuid: 'd2', title: 'Pesto Dip', price: 250 }, { storeUuid: 's1', itemUuid: 'd3', title: 'Special Garlic Dip', price: 75 }]

const view = (ui: Partial<BasketUi> = {}, o: Partial<Parameters<typeof BasketView>[0]> = {}) => {
  const h = { onQ: vi.fn(), onShop: vi.fn(), onFind: vi.fn(), onPick: vi.fn(), onOption: vi.fn(), onQty: vi.fn(), onAdd: vi.fn(), onRetry: vi.fn() }
  const v = BasketView({ q: 'cheese and tomato', shop: 'papa johns', state: { kind: 'empty' }, picks: {}, qty: 1, adding: false, ...ui, ...h, ...o }) as VNode<any>
  const buttons = find(v, (n) => n.type === 'button')
  const btn = (label: string) => buttons.find((b) => text(b) === label || b.props['aria-label'] === label)
  const links = find(v, (n) => n.type === 'a')
  return { v, h, all: text(v), buttons, btn, links, radios: find(v, (n) => n.type === 'input' && n.props.type === 'radio'), inputs: find(v, (n) => n.type === 'input' && n.props.type !== 'radio'), alerts: find(v, (n) => n.props?.role === 'alert').map(text) }
}
const openUber = (t: ReturnType<typeof view>) => t.links.filter((a) => text(a) === 'Open in Uber').map((a) => a.props.href)

describe('BasketView: every state', () => {
  it('empty: two labelled fields and Find', () => {
    const t = view({}, { q: '', shop: '' })
    expect(text(find(t.v, (n) => n.type === 'h3'))).toBe('Uber basket')
    const labels = find(t.v, (n) => n.type === 'label' && has(n, 'field')).map((l) => text(l))
    expect(labels).toEqual(['What do you want?', 'Shop (optional)'])
    expect(t.inputs.map((i) => i.props.placeholder)).toEqual(['large cheese and tomato', 'papa johns'])
    expect(t.inputs[0].props).toMatchObject({ type: 'search', enterkeyhint: 'search' })
    expect(t.btn('Find')!.props.disabled).toBe(true) // nothing typed yet
    expect(view().btn('Find')!.props.disabled).toBe(false)
  })
  it('Enter submits: the form runs Find', () => {
    const t = view()
    const form = find(t.v, (n) => n.type === 'form')[0], ev = { preventDefault: vi.fn() }
    form.props.onSubmit(ev)
    expect(ev.preventDefault).toHaveBeenCalled()
    expect(t.h.onFind).toHaveBeenCalled()
  })
  it('searching: the line, Find disabled', () => {
    const t = view({ state: { kind: 'searching' } })
    expect(t.all).toContain('Searching Uber…')
    expect(t.btn('Find')!.props.disabled).toBe(true)
  })
  it('result: item, price, store, ten labelled size radios, qty and Add', () => {
    const t = view({ state: { kind: 'result', r: R } })
    expect(t.all).toContain('Cheese & Tomato — £10.00')
    expect(t.all).toContain('Papa Johns Pizza')
    expect(text(find(t.v, (n) => n.type === 'legend'))).toBe('Size')
    expect(t.radios).toHaveLength(10)
    expect(find(t.v, (n) => n.type === 'label' && has(n, 'bk-opt')).map((l) => text(l))).toEqual(SIZES) // every radio sits in a label with its title
    expect(t.btn('Add to basket')).toBeTruthy()
    expect(find(t.v, (n) => n.props?.['aria-live'] === 'polite').length).toBeGreaterThan(0)
  })
  it('Add is disabled until a size is picked, with the helper line', () => {
    const none = view({ state: { kind: 'result', r: R } })
    expect(none.btn('Add to basket')!.props.disabled).toBe(true)
    expect(none.all).toContain('Pick a size to add it.')
    const picked = view({ state: { kind: 'result', r: R }, picks: { g1: 'o2' } })
    expect(picked.btn('Add to basket')!.props.disabled).toBe(false)
    expect(picked.all).not.toContain('Pick a size to add it.')
    expect(picked.radios.map((r) => r.props.checked)).toEqual(SIZES.map((_, i) => i === 2))
    expect(picked.all).toContain('Cheese & Tomato — £14.00') // item + option, live
    picked.btn('Add to basket')!.props.onClick()
    expect(picked.h.onAdd).toHaveBeenCalled()
    none.radios[5].props.onChange()
    expect(none.h.onOption).toHaveBeenCalledWith('g1', 'o5')
  })
  it('an item with no size: Add is ready at once, no fieldset', () => {
    const t = view({ state: { kind: 'result', r: PLAIN } })
    expect(t.all).toContain('Garlic Bread with Cheese, Donner Meat and Onions — £7.59')
    expect(t.radios).toHaveLength(0)
    expect(t.btn('Add to basket')!.props.disabled).toBe(false)
  })
  it('qty: − and + with a live count, kept within 1 to 10', () => {
    const t = view({ state: { kind: 'result', r: PLAIN }, qty: 1 })
    expect(t.btn('One fewer')!.props.disabled).toBe(true)
    t.btn('One more')!.props.onClick()
    expect(t.h.onQty).toHaveBeenCalledWith(2)
    expect(text(find(t.v, (n) => has(n, 'ht-set')))).toBe('1')
    expect(find(t.v, (n) => has(n, 'ht-set'))[0].props['aria-live']).toBe('polite')
    expect(view({ state: { kind: 'result', r: PLAIN }, qty: 10 }).btn('One more')!.props.disabled).toBe(true)
  })
  it('3 choices: Which one?, title, price and Pick per row; the picked row says Loading…', () => {
    const t = view({ state: { kind: 'choices', choices: CHOICES, loading: null } })
    expect(t.all).toContain('Which one?')
    expect(t.all).toContain('BBQ Dip')
    expect(t.all).toContain('£2.50')
    const picks = t.buttons.filter((b) => text(b) === 'Pick')
    expect(picks).toHaveLength(3)
    picks[1].props.onClick()
    expect(t.h.onPick).toHaveBeenCalledWith(CHOICES[1])
    const busy = view({ state: { kind: 'choices', choices: CHOICES, loading: 'd2' } })
    expect(busy.buttons.filter((b) => text(b) === 'Loading…')).toHaveLength(1)
    expect(busy.buttons.filter((b) => text(b) === 'Pick' || text(b) === 'Loading…').every((b) => b.props.disabled)).toBe(true)
  })
  it('none', () => expect(view({ state: { kind: 'none', q: 'sushi' } }).all).toContain('No match on Uber Eats for sushi. Try a shorter name or add the shop.'))
  it('closed', () => {
    const t = view({ state: { kind: 'closed', store: 'Papa Johns Pizza', storeUrl: URL_ } })
    expect(t.all).toContain('Papa Johns Pizza is closed on Uber right now. Try another shop.')
    expect(openUber(t)).toEqual([URL_])
  })
  it('sold out', () => {
    const t = view({ state: { kind: 'soldOut', item: 'Cheese & Tomato', store: 'Papa Johns Pizza', storeUrl: URL_ } })
    expect(t.alerts).toEqual(['Cheese & Tomato is sold out at Papa Johns Pizza right now. Nothing was added.'])
    expect(openUber(t)).toEqual([URL_])
  })
  it('rejected add', () => {
    const t = view({ state: { kind: 'rejected', storeUrl: URL_ } })
    expect(t.alerts).toEqual(["Uber didn't take that. Open in Uber to add it there."])
    expect(openUber(t)).toEqual([URL_])
  })
  it('not connected: the notice, no link, Find disabled', () => {
    const t = view({ state: { kind: 'off' } })
    expect(t.all).toContain("Uber isn't connected. Ask Claude for a new Uber login link.")
    expect(t.links).toHaveLength(0)
    expect(t.btn('Find')!.props.disabled).toBe(true)
    expect(t.btn('Try again')).toBeUndefined()
  })
  it('expired: the same notice with Try again, no link', () => {
    const t = view({ state: { kind: 'error', error: 'expired' } })
    expect(t.alerts).toEqual(["Uber isn't connected. Ask Claude for a new Uber login link."])
    expect(t.links).toHaveLength(0)
    t.btn('Try again')!.props.onClick()
    expect(t.h.onRetry).toHaveBeenCalled()
  })
  it('captcha: Try again and Open in Uber (the store, or ubereats.com/gb when none is known)', () => {
    const t = view({ state: { kind: 'error', error: 'captcha' } })
    expect(t.alerts).toEqual(['Uber asked for a robot check. Open Uber on your phone, then try again.'])
    expect(t.btn('Try again')).toBeTruthy()
    expect(openUber(t)).toEqual(['https://www.ubereats.com/gb'])
    expect(openUber(view({ state: { kind: 'error', error: 'captcha', storeUrl: URL_ } }))).toEqual([URL_])
  })
  it('owner: a device that is not his says so, no retry', () => {
    const t = view({ state: { kind: 'error', error: 'owner' } })
    expect(t.alerts).toEqual(['Uber only works from your own phone or PC.'])
    expect(t.btn('Try again')).toBeUndefined()
  })
  it('network: Try again, no link', () => {
    const t = view({ state: { kind: 'error', error: 'network' } })
    expect(t.alerts).toEqual(["Couldn't reach Uber."])
    expect(t.btn('Try again')).toBeTruthy()
    expect(t.links).toHaveLength(0)
  })
  it('adding: the button says Adding… and is disabled', () => {
    const t = view({ state: { kind: 'result', r: R }, picks: { g1: 'o2' }, adding: true })
    expect(t.btn('Adding…')!.props.disabled).toBe(true)
    expect(t.btn('Add to basket')).toBeUndefined()
  })
  it('added: names what went in, then how to pay; the button becomes Add another; no item count', () => {
    const t = view({ state: { kind: 'result', r: R, added: { item: 'Cheese & Tomato', option: 'Large Original', qty: 2, price: 1400, store: 'Papa Johns Pizza' } }, picks: { g1: 'o2' } })
    const line = find(t.v, (n) => has(n, 'bk-added'))[0]
    expect(text(line)).toBe('Added Cheese & Tomato (Large Original) ×2, £14.00, to your Papa Johns Pizza basket.')
    expect(line.props.tabIndex).toBe(-1)
    expect(t.all).toContain('Pay in the Uber app.')
    expect(t.all).not.toMatch(/items\)/)
    expect(openUber(t)).toEqual([URL_])
    expect(t.btn('Add another')!.props.disabled).toBe(false)
    expect(t.btn('Add to basket')).toBeUndefined()
    const plain = view({ state: { kind: 'result', r: PLAIN, added: { item: 'Garlic Bread', qty: 1, price: 759, store: 'Papa Johns Pizza' } } })
    expect(text(find(plain.v, (n) => has(n, 'bk-added')))).toBe('Added Garlic Bread ×1, £7.59, to your Papa Johns Pizza basket.')
  })
  it('F2: one fieldset per required group; Add waits for every pick', () => {
    const none = view({ state: { kind: 'result', r: TWO } })
    expect(find(none.v, (n) => n.type === 'legend').map(text)).toEqual(['Please choose', 'Choose a dip'])
    expect(none.radios).toHaveLength(12)
    const half = view({ state: { kind: 'result', r: TWO }, picks: { g1: 'o2' } })
    expect(half.btn('Add to basket')!.props.disabled).toBe(true)
    const both = view({ state: { kind: 'result', r: TWO }, picks: { g1: 'o2', g2: 'dip-bbq' } })
    expect(both.btn('Add to basket')!.props.disabled).toBe(false)
    expect(both.all).toContain('Cheese & Tomato — £14.50')
  })
  it('F2: a group that takes more than one pick: the Open in Uber line, no Add, no radios', () => {
    for (const r of [MULTI, { ...R, groups: [{ ...R.groups![0], min: 2 }] }]) {
      const t = view({ state: { kind: 'result', r }, picks: { g1: 'o2' } })
      expect(t.all).toContain('This one has extras to choose. Open in Uber to add it there.')
      expect(openUber(t)).toEqual([URL_])
      expect(t.radios).toHaveLength(0)
      expect(t.buttons.map((b) => text(b))).toEqual(['Find'])
    }
    const posted = view({ state: { kind: 'extras', storeUrl: URL_ } })
    expect(posted.all).toContain('This one has extras to choose. Open in Uber to add it there.')
    expect(openUber(posted)).toEqual([URL_])
  })
  it('F3: an add with an unknown outcome: check the basket, Open in Uber, no Try again and no Add', () => {
    const t = view({ state: { kind: 'unsure', storeUrl: URL_ } })
    expect(t.alerts).toEqual(["Couldn't reach Uber. Check your basket in Uber before adding again."])
    expect(openUber(t)).toEqual([URL_])
    expect(t.buttons.map((b) => text(b))).toEqual(['Find'])
  })
  it('F3: a refused add (expired, robot check) shows its line without Try again', () => {
    const cap = view({ state: { kind: 'error', error: 'captcha', storeUrl: URL_, noRetry: true } })
    expect(cap.alerts).toEqual(['Uber asked for a robot check. Open Uber on your phone, then try again.'])
    expect(cap.btn('Try again')).toBeUndefined()
    expect(openUber(cap)).toEqual([URL_])
    expect(view({ state: { kind: 'error', error: 'expired', noRetry: true } }).btn('Try again')).toBeUndefined()
  })
  it('every control has a name', () => {
    for (const s of [{ kind: 'result', r: R } as const, { kind: 'choices', choices: CHOICES, loading: null } as const, { kind: 'error', error: 'captcha' } as const])
      for (const b of view({ state: s }).buttons) expect(b.props['aria-label'] || text(b)).toBeTruthy()
  })
})

describe('basket helpers', () => {
  it('canAdd: every required group needs a pick', () => {
    expect(canAdd(R, {})).toBe(false)
    expect(canAdd(R, { g1: 'o0' })).toBe(true)
    expect(canAdd(R, { g1: 'not-an-option' })).toBe(false)
    expect(canAdd(PLAIN, {})).toBe(true)
    expect(canAdd(TWO, { g1: 'o0' })).toBe(false)
    expect(canAdd(TWO, { g1: 'o0', g2: 'dip-garlic' })).toBe(true)
    expect(canAdd(MULTI, { g1: 'o0' })).toBe(false) // extras: never from Hub
    expect([hasExtras(R), hasExtras(MULTI), hasExtras(PLAIN)]).toEqual([false, true, false])
  })
  it('shownPrice: item plus the picked option', () => { expect(shownPrice(R, {})).toBe(1000); expect(shownPrice(R, { g1: 'o6' })).toBe(1699) })
})

describe('basketFlow', () => {
  const defer = <T,>() => { let ok!: (v: T) => void, no!: (e: unknown) => void; const p = new Promise<T>((a, b) => { ok = a; no = b }); return { p, ok, no } }
  const setup = (io: Partial<BasketIo>) => {
    const ui: BasketUi = { state: { kind: 'empty' }, picks: {}, qty: 3, adding: false }
    const flow = basketFlow({ find: async () => ({ none: true }), pick: async () => R, add: async () => ({ added: true, store: 'Papa Johns Pizza', item: 'Cheese & Tomato', option: 'Large Original', price: 1400, qty: 1, storeUrl: URL_ }), ...io }, (p) => Object.assign(ui, p))
    return { ui, flow }
  }
  const apiErr = (status: number, detail: string | null) => Object.assign(new Error('x'), { status, detail })

  it('find: searching, then the result with the pre-selected size and qty 1', async () => {
    const d = defer<BasketResult>()
    const { ui, flow } = setup({ find: () => d.p })
    const done = flow.find('large cheese and tomato', 'papa johns')
    expect(ui.state).toEqual({ kind: 'searching' })
    d.ok({ ...R, groups: [{ ...R.groups![0], selected: 'o2' }] })
    await done
    expect(ui.state.kind).toBe('result')
    expect(ui.picks).toEqual({ g1: 'o2' })
    expect(ui.qty).toBe(1)
  })
  it('find: none, closed, choices, not connected', async () => {
    const run = async (r: unknown) => { const t = setup({ find: async () => r as never }); await t.flow.find('sushi', ''); return t.ui.state }
    expect(await run({ none: true })).toEqual({ kind: 'none', q: 'sushi' })
    expect(await run({ closed: true, store: 'P', storeUrl: URL_ })).toEqual({ kind: 'closed', store: 'P', storeUrl: URL_ })
    expect(await run({ choices: CHOICES })).toEqual({ kind: 'choices', choices: CHOICES, loading: null })
    expect(await run({ connected: false })).toEqual({ kind: 'off' })
  })
  it('a stale search response is ignored: the newer Find wins', async () => {
    const a = defer<BasketResult>(), b = defer<{ none: true }>()
    const find = vi.fn().mockReturnValueOnce(a.p).mockReturnValueOnce(b.p)
    const { ui, flow } = setup({ find })
    const first = flow.find('cheese', ''), second = flow.find('sushi', '')
    b.ok({ none: true }); await second
    a.ok(R); await first // the older search lands last
    expect(ui.state).toEqual({ kind: 'none', q: 'sushi' })
    const c = defer<BasketResult>(), d = defer<{ none: true }>()
    find.mockReturnValueOnce(c.p).mockReturnValueOnce(d.p)
    const third = flow.find('cheese', ''), fourth = flow.find('sushi', '')
    c.no(apiErr(502, 'network')); await third // a stale failure is dropped too
    d.ok({ none: true }); await fourth
    expect(ui.state).toEqual({ kind: 'none', q: 'sushi' })
  })
  it('upstream failures: expired, captcha, network; anything else reads as network', async () => {
    const run = async (e: unknown) => { const t = setup({ find: async () => { throw e } }); await t.flow.find('x', ''); return t.ui.state }
    expect(await run(apiErr(502, 'expired'))).toEqual({ kind: 'error', error: 'expired' })
    expect(await run(apiErr(502, 'captcha'))).toEqual({ kind: 'error', error: 'captcha' })
    expect(await run(apiErr(502, 'network'))).toEqual({ kind: 'error', error: 'network' })
    expect(await run(new TypeError('fetch failed'))).toEqual({ kind: 'error', error: 'network' })
    expect(await run(apiErr(403, null))).toEqual({ kind: 'error', error: 'owner' })
  })
  it('a missing place is its own state with the fix, for search, pick and add (not a network error, no retry on add)', async () => {
    const t = setup({ find: async () => { throw apiErr(502, 'place') }, pick: async () => { throw apiErr(502, 'place') } })
    await t.flow.find('milk', ''); expect(t.ui.state).toEqual({ kind: 'error', error: 'place' })
    await t.flow.pick(CHOICES[0], CHOICES, 'milk'); expect(t.ui.state).toEqual({ kind: 'error', error: 'place' })
    const a = setup({ find: async () => R, add: async () => { throw apiErr(502, 'place') } })
    await a.flow.find('cheese', ''); await a.flow.add(R, { g1: 'o2' }, 1)
    expect(a.ui.state).toEqual({ kind: 'error', error: 'place', storeUrl: URL_, noRetry: true })
    const v = view({ state: { kind: 'error', error: 'place' } })
    expect(v.alerts.join(' ')).toContain('Ask your setup AI to add your place')
    expect(v.alerts.join(' ')).not.toContain("Couldn't reach Uber")
  })
  it('pick: that row loads, then the normal result view; the current q goes with it', async () => {
    const d = defer<BasketResult>(), pick = vi.fn(() => d.p)
    const { ui, flow } = setup({ pick })
    const done = flow.pick(CHOICES[1], CHOICES, 'dip')
    expect(ui.state).toEqual({ kind: 'choices', choices: CHOICES, loading: 'd2' })
    expect(pick).toHaveBeenCalledWith('s1', 'd2', 'dip')
    d.ok(PLAIN); await done
    expect(ui.state).toEqual({ kind: 'result', r: PLAIN })
  })
  it('F2: every group\'s pick is sent', async () => {
    const add = vi.fn(async () => ({ added: true as const, store: 'P', item: 'C', price: 1, qty: 1, storeUrl: URL_ }))
    const { flow } = setup({ add })
    await flow.add(TWO, { g1: 'o2', g2: 'dip-bbq' }, 1)
    expect(add).toHaveBeenCalledWith({ storeUuid: 's1', itemUuid: 'i1', qty: 1, options: ['o2', 'dip-bbq'] })
    await flow.add(PLAIN, {}, 1)
    expect(add).toHaveBeenLastCalledWith({ storeUuid: 's1', itemUuid: 'i2', qty: 1, options: [] })
    await flow.add(TWO, { g1: 'o2' }, 1); await flow.add(MULTI, { g1: 'o2' }, 1)
    expect(add).toHaveBeenCalledTimes(2)
  })
  it('F3: a double tap is one POST', async () => {
    const d = defer<any>(), add = vi.fn(() => d.p)
    const { ui, flow } = setup({ add })
    const a = flow.add(R, { g1: 'o2' }, 1), b = flow.add(R, { g1: 'o2' }, 1)
    expect(add).toHaveBeenCalledTimes(1)
    d.ok({ added: true, store: 'P', item: 'C', price: 1, qty: 1, storeUrl: URL_ }); await a; await b
    expect(ui.adding).toBe(false)
    await flow.add(R, { g1: 'o2' }, 1) // "Add another" after it finished is a new add
    expect(add).toHaveBeenCalledTimes(2)
  })
  it('F3: an add with an unknown outcome (502 network, Hub unreachable, a 500) is unsure, and Try again cannot run it again', async () => {
    for (const e of [apiErr(502, 'network'), new TypeError('fetch failed'), apiErr(500, null)]) {
      const add = vi.fn(async () => { throw e })
      const { ui, flow } = setup({ add })
      await flow.add(R, { g1: 'o2' }, 1)
      expect(ui.state).toEqual({ kind: 'unsure', storeUrl: URL_ })
      expect(ui.adding).toBe(false)
      await flow.retry()
      expect(add).toHaveBeenCalledTimes(1)
    }
  })
  it('F3: Try again after a failed find, then a failed add, does not re-run the find or the add', async () => {
    const find = vi.fn(async () => R), add = vi.fn(async () => { throw apiErr(502, 'captcha') })
    const { ui, flow } = setup({ find, add })
    await flow.find('cheese', '')
    await flow.add(R, { g1: 'o2' }, 1)
    expect(ui.state).toEqual({ kind: 'error', error: 'captcha', storeUrl: URL_, noRetry: true })
    await flow.retry()
    expect(find).toHaveBeenCalledTimes(1); expect(add).toHaveBeenCalledTimes(1)
  })
  it('add: adding, then added with qty back to 1; the picked option uuid is sent', async () => {
    const d = defer<any>(), add = vi.fn(() => d.p)
    const { ui, flow } = setup({ add })
    const done = flow.add(R, { g1: 'o2' }, 2)
    expect(ui.adding).toBe(true)
    expect(add).toHaveBeenCalledWith({ storeUuid: 's1', itemUuid: 'i1', qty: 2, options: ['o2'] })
    d.ok({ added: true, store: 'Papa Johns Pizza', item: 'Cheese & Tomato', option: 'Large Original', price: 1400, qty: 2, storeUrl: URL_ }); await done
    expect(ui.adding).toBe(false)
    expect(ui.qty).toBe(1)
    expect(ui.state).toEqual({ kind: 'result', r: R, added: { item: 'Cheese & Tomato', option: 'Large Original', qty: 2, price: 1400, store: 'Papa Johns Pizza' } })
  })
  it('add: without every size picked nothing is sent', async () => {
    const add = vi.fn()
    const { flow } = setup({ add })
    await flow.add(R, {}, 1)
    expect(add).not.toHaveBeenCalled()
  })
  it('add: sold out, closed, a 400 and any other reply', async () => {
    const run = async (io: Partial<BasketIo>) => { const t = setup(io); await t.flow.add(R, { g1: 'o2' }, 1); expect(t.ui.adding).toBe(false); return t.ui.state }
    expect(await run({ add: async () => ({ soldOut: true, store: 'Papa Johns Pizza', item: 'Cheese & Tomato', storeUrl: URL_ }) })).toEqual({ kind: 'soldOut', item: 'Cheese & Tomato', store: 'Papa Johns Pizza', storeUrl: URL_ })
    expect(await run({ add: async () => ({ closed: true, store: 'Papa Johns Pizza', storeUrl: URL_ }) })).toEqual({ kind: 'closed', store: 'Papa Johns Pizza', storeUrl: URL_ })
    expect(await run({ add: async () => { throw apiErr(400, 'that option is not on this item') } })).toEqual({ kind: 'rejected', storeUrl: URL_ })
    expect(await run({ add: async () => ({ needsChoice: { group: 'x', options: [], ids: [] } }) as never })).toEqual({ kind: 'rejected', storeUrl: URL_ })
    expect(await run({ add: async () => { throw apiErr(502, 'captcha') } })).toEqual({ kind: 'error', error: 'captcha', storeUrl: URL_, noRetry: true })
    expect(await run({ add: async () => ({ extras: true, store: 'Papa Johns Pizza', item: 'Cheese & Tomato', storeUrl: URL_ }) })).toEqual({ kind: 'extras', storeUrl: URL_ })
    expect(await run({ add: async () => ({ connected: false }) })).toEqual({ kind: 'off' })
  })
  it('retry runs the last job again', async () => {
    const find = vi.fn().mockRejectedValueOnce(apiErr(502, 'network')).mockResolvedValueOnce({ none: true })
    const { ui, flow } = setup({ find })
    await flow.find('sushi', 'papa johns')
    expect(ui.state).toEqual({ kind: 'error', error: 'network' })
    await flow.retry()
    expect(find).toHaveBeenLastCalledWith('sushi', 'papa johns')
    expect(ui.state).toEqual({ kind: 'none', q: 'sushi' })
  })
})

describe('Uber basket on the Food page', () => {
  it('is a card after Shopping, not a tile', () => {
    expect(LIFE_PAGES.food).toEqual(['rings', 'meals', 'kitchen', 'shopping', 'basket'])
    expect(TILE_IDS.life).toHaveLength(14)
    expect(TILE_IDS.life).not.toContain('basket')
  })
})
