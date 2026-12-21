import { describe, it, expect, vi } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import type { Heater } from '../src/heater.js'

const ROWS = [{ name: 'main bedroom', on: true, set: 21, room: 19, mode: 'High', fault: 0 }]
const OWNER = { 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' }
const setup = (down = false) => {
  const fail = async () => { throw new Error('heater unavailable') }
  const h = { status: vi.fn(down ? fail : async () => ROWS), set: vi.fn(down ? fail : async (a: { name?: string }) => ({ ok: true, name: a.name, on: true, set: 21, room: 19 })) } satisfies Heater
  const app = createApi(openDb(':memory:'), { heater: h, rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } })
  const post = (b: unknown, who: Record<string, string> = OWNER) => app.request('http://127.0.0.1/api/heater', { method: 'POST', headers: { 'content-type': 'application/json', ...who }, body: JSON.stringify(b) })
  return { h, post, get: () => app.request('http://127.0.0.1/api/heater') }
}

describe('/api/heater', () => {
  it('GET returns the rows', async () => {
    const r = await setup().get()
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual(ROWS)
  })
  it('GET 503 when the cloud is unreachable', async () => expect((await setup(true).get()).status).toBe(503))
  it('POST sets and returns the result with fresh rows', async () => {
    const { h, post } = setup()
    const r = await post({ name: 'main bedroom', temp: 22 })
    expect(r.status).toBe(200)
    expect(await r.json()).toMatchObject({ ok: true, heaters: ROWS })
    expect(h.set).toHaveBeenCalledWith({ name: 'main bedroom', on: undefined, temp: 22, mode: undefined })
  })
  it('POST from anyone but the owner is 403 and moves nothing', async () => {
    const { h, post } = setup()
    expect((await post({ name: 'main bedroom', on: false }, {})).status).toBe(403)
    expect((await post({ name: 'main bedroom', on: false }, { ...OWNER, 'tailscale-user-login': 'other@github' })).status).toBe(403)
    expect(h.set).not.toHaveBeenCalled()
  })
  it('POST bad input is 400 and moves nothing', async () => {
    const { h, post } = setup()
    for (const b of [{ name: 'a', temp: 4 }, { name: 'a', temp: 41 }, { name: 'a', temp: 20.5 }, { name: 'a', temp: '20' }, { name: 'a', mode: 'Mid' }, { name: 'a', on: 'yes' }, { name: 'a' }, { name: 3, on: true }, { on: true }, { temp: 21 }, {}]) {
      expect((await post(b)).status, JSON.stringify(b)).toBe(400)
    }
    expect(h.set).not.toHaveBeenCalled()
  })
  it('POST all off (no name)', async () => {
    const { h, post } = setup()
    expect((await post({ on: false })).status).toBe(200)
    expect(h.set).toHaveBeenCalledWith({ name: undefined, on: false, temp: undefined, mode: undefined })
  })
  it('POST ok=false is 502 so the app can say it did not stick', async () => {
    const { h, post } = setup()
    h.set.mockResolvedValueOnce({ ok: false, reason: 'did not stick' } as never)
    const r = await post({ name: 'main bedroom', temp: 22 })
    expect(r.status).toBe(502)
    expect(await r.json()).toMatchObject({ ok: false, reason: 'did not stick' })
  })
  it('POST 503 when the cloud is unreachable', async () => expect((await setup(true).post({ name: 'a', on: false })).status).toBe(503))
})

describe('/api/heater: off never turns on (fix 2)', () => {
  it('on:false with temp or mode is 400 and moves nothing', async () => {
    const { h, post } = setup()
    for (const b of [{ name: 'main bedroom', on: false, temp: 21 }, { name: 'main bedroom', on: false, mode: 'High' }, { on: false, temp: 21 }, { on: false, mode: 'Low' }]) {
      expect((await post(b)).status, JSON.stringify(b)).toBe(400)
    }
    expect(h.set).not.toHaveBeenCalled()
  })
})
