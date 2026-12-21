import type { BasketAddReply, BasketChoice, BasketFound, BasketResult } from './types'

// What the Uber basket card shows. `added` rides on the result so "Add another" keeps the item and its sizes on screen.
export type BasketState =
  | { kind: 'empty' }
  | { kind: 'searching' }
  | { kind: 'result'; r: BasketResult; added?: { item: string; option?: string; qty: number; price: number; store: string } }
  | { kind: 'choices'; choices: BasketChoice[]; loading: string | null } // loading: the picked row's item id
  | { kind: 'none'; q: string }
  | { kind: 'closed'; store: string; storeUrl: string }
  | { kind: 'soldOut'; item: string; store: string; storeUrl: string }
  | { kind: 'rejected'; storeUrl: string }
  | { kind: 'extras'; storeUrl: string } // a group that takes more than one pick: he adds it in Uber
  | { kind: 'unsure'; storeUrl: string } // the add may or may not have landed: no retry, he checks the basket
  | { kind: 'off' } // no Uber login on the server
  | { kind: 'error'; error: 'expired' | 'captcha' | 'place' | 'network' | 'owner'; storeUrl?: string; noRetry?: true } // noRetry: it came from an add, which is never run again
export type BasketUi = { state: BasketState; picks: Record<string, string>; qty: number; adding: boolean } // picks: group id → option id
export type BasketIo = {
  find(q: string, shop: string): Promise<BasketFound>
  pick(storeUuid: string, itemUuid: string, q: string): Promise<BasketFound>
  add(b: { storeUuid: string; itemUuid: string; qty: number; options: string[] }): Promise<BasketAddReply>
}

export const gbp = (pence: number) => `£${(pence / 100).toFixed(2)}`
const picked = (r: BasketResult, picks: Record<string, string>) => (r.groups ?? []).map((g) => g.options.find((o) => o.uuid === picks[g.uuid]))
// A required group that takes more than one pick cannot be added from Hub.
export const hasExtras = (r: BasketResult) => (r.groups ?? []).some((g) => g.max > 1 || g.min > 1)
// Add is allowed only when every required group has one of its own options picked.
export const canAdd = (r: BasketResult, picks: Record<string, string>) => !hasExtras(r) && picked(r, picks).every(Boolean)
export const shownPrice = (r: BasketResult, picks: Record<string, string>) => picked(r, picks).reduce((n, o) => n + (o?.price ?? 0), r.item.price)

// The card's logic without hooks, so it can be tested: each job reports through set(). A newer job makes every older reply stale.
export function basketFlow(io: BasketIo, set: (p: Partial<BasketUi>) => void) {
  let run = 0, adding = false, last: (() => Promise<void>) | null = null
  const failed = (e: unknown, storeUrl?: string): BasketState => {
    const { status, detail } = (e ?? {}) as { status?: number; detail?: string | null }
    const error = status === 403 ? 'owner' : status === 502 && (detail === 'expired' || detail === 'captcha' || detail === 'place') ? detail : 'network' // 403: the API is owner-only, retrying cannot help
    return { kind: 'error', error, ...(storeUrl ? { storeUrl } : {}) }
  }
  const found = (f: BasketFound, q: string): Partial<BasketUi> => {
    if ('connected' in f) return { state: { kind: 'off' } }
    if ('none' in f) return { state: { kind: 'none', q } }
    if ('closed' in f) return { state: { kind: 'closed', store: f.store, storeUrl: f.storeUrl } }
    if ('choices' in f) return { state: { kind: 'choices', choices: f.choices, loading: null } }
    return { state: { kind: 'result', r: f }, qty: 1, picks: Object.fromEntries((f.groups ?? []).flatMap((g) => (g.selected ? [[g.uuid, g.selected]] : []))) }
  }
  const look = async (job: () => Promise<BasketFound>, q: string) => {
    const mine = ++run
    try { const f = await job(); if (mine === run) set(found(f, q)) } catch (e) { if (mine === run) set({ state: failed(e) }) }
  }
  const flow = {
    find(q: string, shop: string): Promise<void> {
      last = () => flow.find(q, shop)
      set({ state: { kind: 'searching' } })
      return look(() => io.find(q, shop), q)
    },
    pick(c: BasketChoice, choices: BasketChoice[], q: string): Promise<void> {
      last = () => flow.pick(c, choices, q)
      set({ state: { kind: 'choices', choices, loading: c.itemUuid } })
      return look(() => io.pick(c.storeUuid, c.itemUuid, q), q)
    },
    async add(r: BasketResult, picks: Record<string, string>, qty: number): Promise<void> {
      if (adding || !canAdd(r, picks)) return // a double tap is one POST
      adding = true
      last = null // an add is never run again by Try again: a second copy could land
      const mine = ++run, options = (r.groups ?? []).map((g) => picks[g.uuid]) // one pick per required group
      set({ adding: true })
      let state: BasketState
      try {
        const a = await io.add({ storeUuid: r.storeUuid, itemUuid: r.item.uuid, qty, options })
        state = 'added' in a ? { kind: 'result', r, added: { item: a.item, ...(a.option ? { option: a.option } : {}), qty: a.qty, price: a.price, store: a.store } }
          : 'soldOut' in a ? { kind: 'soldOut', item: a.item, store: a.store, storeUrl: a.storeUrl }
          : 'closed' in a ? { kind: 'closed', store: a.store, storeUrl: a.storeUrl }
          : 'connected' in a ? { kind: 'off' }
          : 'extras' in a ? { kind: 'extras', storeUrl: a.storeUrl }
          : { kind: 'rejected', storeUrl: r.storeUrl }
      } catch (e) {
        // Uber said no (400, expired login, robot check): nothing was added. Anything else is an unknown outcome.
        const f = failed(e, r.storeUrl)
        state = (e as { status?: number } | null)?.status === 400 ? { kind: 'rejected', storeUrl: r.storeUrl }
          : f.kind === 'error' && f.error !== 'network' ? { ...f, noRetry: true }
          : { kind: 'unsure', storeUrl: r.storeUrl }
      }
      adding = false
      if (mine !== run) return set({ adding: false })
      set({ adding: false, state, ...(state.kind === 'result' ? { qty: 1 } : {}) })
    },
    retry: (): Promise<void> => last?.() ?? Promise.resolve(),
  }
  return flow
}
