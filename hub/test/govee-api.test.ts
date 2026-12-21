import { describe, it, expect, vi } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import type { Govee, Lamp, LightsResult } from '../src/govee.js'

const LAMPS: Lamp[] = [{ device: 'AA:02', name: 'bedroom lamp', online: true, on: true, brightness: 60, rgb: 255, kelvin: null, can: { brightness: true, colour: true, white: true } }]
const OWNER = { 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' }
const setup = (o: { configured?: boolean; result?: LightsResult } = {}) => {
  const g = { configured: o.configured ?? true, lamps: vi.fn(async () => LAMPS), set: vi.fn(async () => o.result ?? { ok: true, reply: 'bedroom lamp off.' }) } satisfies Govee
  const app = createApi(openDb(':memory:'), { govee: g, rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } })
  const post = (b: unknown, who: Record<string, string> = OWNER) => app.request('http://127.0.0.1/api/lights', { method: 'POST', headers: { 'content-type': 'application/json', ...who }, body: JSON.stringify(b) })
  return { g, post, get: () => app.request('http://127.0.0.1/api/lights') }
}

describe('/api/lights', () => {
  it('GET returns the lamps', async () => expect(await (await setup().get()).json()).toEqual({ configured: true, lamps: LAMPS }))
  it('GET without a key says not configured and calls nothing', async () => {
    const { g, get } = setup({ configured: false })
    expect(await (await get()).json()).toEqual({ configured: false, lamps: [] })
    expect(g.lamps).not.toHaveBeenCalled()
  })
  it('GET 503 when Govee is unreachable', async () => {
    const { g, get } = setup()
    g.lamps.mockRejectedValueOnce(new Error('govee 401'))
    expect((await get()).status).toBe(503)
  })
  it('POST by device sets and returns the result', async () => {
    const { g, post } = setup()
    const r = await post({ device: 'AA:02', name: 'ignored', colour: 'blue' })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true, reply: 'bedroom lamp off.' })
    expect(g.set).toHaveBeenCalledWith({ device: 'AA:02', name: undefined, on: undefined, brightness: undefined, colour: 'blue' })
  })
  it('POST colour is case-blind, like govee.set', async () => {
    const { g, post } = setup()
    expect((await post({ device: 'AA:02', colour: 'Blue' })).status).toBe(200)
    expect((await post({ device: 'AA:02', colour: 'Warm' })).status).toBe(200)
    expect(g.set).toHaveBeenCalledTimes(2)
  })
  it('POST all off (no lamp)', async () => {
    const { g, post } = setup()
    expect((await post({ on: false })).status).toBe(200)
    expect(g.set).toHaveBeenCalledWith({ device: undefined, name: undefined, on: false, brightness: undefined, colour: undefined })
  })
  it('POST from anyone but the owner is 403 and switches nothing', async () => {
    const { g, post } = setup()
    expect((await post({ on: false }, {})).status).toBe(403)
    expect((await post({ on: false }, { ...OWNER, 'x-forwarded-for': '100.9.9.9' })).status).toBe(403)
    expect(g.set).not.toHaveBeenCalled()
  })
  it('POST bad input is 400 and switches nothing', async () => {
    const { g, post } = setup()
    for (const b of [{}, { name: 'a' }, { on: 'yes' }, { brightness: 0 }, { brightness: 101 }, { brightness: 50.5 }, { colour: 'beige' }, { colour: 'constructor' }, { colour: 3 }, { device: 3, on: true }, { name: '', on: true }, { on: false, brightness: 50 }, { on: false, colour: 'red' }]) {
      expect((await post(b)).status, JSON.stringify(b)).toBe(400)
    }
    expect(g.set).not.toHaveBeenCalled()
  })
  it('a lamp that did not answer is 502 and carries the line', async () => {
    const r = await setup({ result: { ok: false, reply: "4 of 5 off. Rope Light didn't answer.", failed: ['Rope Light'] } }).post({ on: false })
    expect(r.status).toBe(502)
    expect(await r.json()).toMatchObject({ ok: false, error: "4 of 5 off. Rope Light didn't answer.", failed: ['Rope Light'] })
  })
})
