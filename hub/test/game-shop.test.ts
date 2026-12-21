import { describe, it, expect } from 'vitest'
import { createApi } from '../src/api.js'
import { normalizeActions } from '../src/ai.js'
import { openDb } from '../src/db.js'
import { ingestText } from '../src/ingest.js'
import { createStore } from '../src/store.js'
import { gold, insertRow } from '../src/game/ledger.js'
import { addTreat, claimTreat, listTreats } from '../src/game/shop.js'
import { fakeAi } from './fakes.js'

const AT = '2026-11-08T10:00:00.000Z'
const fund = (db: ReturnType<typeof openDb>, n: number) => insertRow(db, { reason: `test:${Math.random()}`, points: 0, gold: n, at: AT, stat: null })

describe('treat shop', () => {
  it('299 gold of a 300 treat → short 1, gold unchanged, no claim row', () => {
    const db = openDb(':memory:'); fund(db, 299)
    const t = addTreat(db, 'takeaway', 300, AT)!
    expect(claimTreat(db, t.id, AT)).toEqual({ ok: false, short: 1 })
    expect(gold(db)).toBe(299)
    expect(db.prepare('SELECT COUNT(*) AS n FROM treat_claims').get()).toEqual({ n: 0 })
  })
  it('enough gold → gold drops by the price, a claim row exists, the next claim is short', () => {
    const db = openDb(':memory:'); fund(db, 350)
    const t = addTreat(db, 'takeaway', 300, AT)!
    expect(claimTreat(db, t.id, AT)).toEqual({ ok: true, gold: 50 })
    expect(gold(db)).toBe(50)
    expect(db.prepare('SELECT treat_id, price FROM treat_claims').all()).toEqual([{ treat_id: t.id, price: 300 }])
    expect(claimTreat(db, t.id, AT)).toEqual({ ok: false, short: 250 })
  })
  it('validation: title 1-60, price 1..100000 integer', () => {
    const db = openDb(':memory:')
    expect([addTreat(db, '', 5, AT), addTreat(db, 'x'.repeat(61), 5, AT), addTreat(db, 'a', 0, AT), addTreat(db, 'a', 100001, AT), addTreat(db, 'a', 1.5, AT)]).toEqual([null, null, null, null, null])
    expect(listTreats(db)).toEqual([])
  })
  it('chat: treat_add creates a row; treat_claim spends or says how far', async () => {
    const store = createStore(openDb(':memory:'))
    let r = await ingestText(store, fakeAi({ actions: [{ type: 'treat_add', title: 'takeaway', price: 300 }] }), 'add takeaway for 300 gold', AT)
    expect(listTreats(store.db)).toEqual([{ id: 1, title: 'takeaway', price: 300 }])
    expect(r.reply).toBe('Added takeaway to your shop for 300 gold.')
    r = await ingestText(store, fakeAi({ actions: [{ type: 'treat_claim', title: 'claim takeaway' }] }), 'claim takeaway', AT)
    expect(r.reply).toBe('300 gold to go for takeaway.')
    fund(store.db, 320)
    r = await ingestText(store, fakeAi({ actions: [{ type: 'treat_claim', title: 'claim takeaway' }] }), 'claim takeaway', AT)
    expect(r.reply).toBe('Enjoy it! 20 gold left.')
  })
  it('normalisation drops a bad price or empty title', () => {
    const a = normalizeActions({ actions: [{ type: 'treat_add', title: 'a', price: 5 }, { type: 'treat_add', title: 'a', price: 0 }, { type: 'treat_add', title: ' ', price: 5 }, { type: 'treat_claim', title: 'a' }] }, new Set())
    expect(a).toEqual([{ type: 'treat_add', title: 'a', price: 5 }, { type: 'treat_claim', title: 'a' }])
  })
  it('API: add, list in /api/game, claim 409 short / 200, delete', async () => {
    const db = openDb(':memory:'); const app = createApi(db)
    const call = (m: string, p: string, b?: unknown) => app.request(p, { method: m, headers: { 'content-type': 'application/json' }, body: m === 'GET' ? undefined : JSON.stringify(b ?? {}) })
    expect((await call('POST', '/api/game/treats', { title: 'film', price: 0 })).status).toBe(400)
    const t = await (await call('POST', '/api/game/treats', { title: 'film', price: 40 })).json()
    expect((await (await call('GET', '/api/game')).json()).treats).toEqual([t])
    const short = await call('POST', `/api/game/treats/${t.id}/claim`)
    expect(short.status).toBe(409); expect(await short.json()).toEqual({ short: 40 })
    fund(db, 100)
    const ok = await call('POST', `/api/game/treats/${t.id}/claim`)
    expect(ok.status).toBe(200); expect(await ok.json()).toEqual({ ok: true, gold: 60 })
    expect((await call('DELETE', `/api/game/treats/${t.id}`)).status).toBe(200)
    expect((await call('POST', `/api/game/treats/${t.id}/claim`)).status).toBe(404)
    expect((await (await call('GET', '/api/game')).json()).treats).toEqual([])
  })
})
