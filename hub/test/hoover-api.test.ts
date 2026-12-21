import { describe, it, expect, vi } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { HooverTrial, type Hoover } from '../src/hoover.js'

const ROOMS = [{ id: 1, name: 'Spare bedroom' }, { id: 2, name: 'Guest bathroom' }, { id: 3, name: 'Lounge' }, { id: 4, name: 'Bedroom 3' }]
const STATE = { status: 'charging', battery: 96, active: [] as number[], rooms: ROOMS }
const OWNER = { 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' }
const setup = (down: boolean | 'trial' = false) => {
  const fail = async () => { throw down === 'trial' ? new HooverTrial() : new Error('hoover unavailable') }
  const h = { state: vi.fn(down ? fail : async () => STATE), clean: vi.fn(async () => {}), start: vi.fn(async () => {}), dock: vi.fn(async () => {}), pause: vi.fn(async () => {}) } satisfies Hoover
  const app = createApi(openDb(':memory:'), { hoover: h, rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } })
  const post = (b: unknown, who: Record<string, string> = OWNER) => app.request('http://127.0.0.1/api/hoover', { method: 'POST', headers: { 'content-type': 'application/json', ...who }, body: JSON.stringify(b) })
  return { h, post, get: () => app.request('http://127.0.0.1/api/hoover') }
}

describe('/api/hoover', () => {
  it('GET returns the state', async () => {
    const r = await setup().get()
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual(STATE)
  })
  it('GET 503 when the robot is unreachable', async () => {
    const r = await setup(true).get()
    expect(r.status).toBe(503)
    expect(await r.json()).toEqual({ error: 'unavailable' })
  })
  it('GET 503 trial when the Tuya trial has ended', async () => {
    const r = await setup('trial').get()
    expect(r.status).toBe(503)
    expect(await r.json()).toEqual({ error: 'trial' })
  })
  it('POST 503 trial when the Tuya trial has ended', async () => {
    const { h, post } = setup()
    h.dock.mockRejectedValue(new HooverTrial())
    const r = await post({ action: 'dock' })
    expect(r.status).toBe(503)
    expect(await r.json()).toEqual({ error: 'trial' })
  })
  it('POST clean with known ids cleans and returns the state', async () => {
    const { h, post } = setup()
    const r = await post({ action: 'clean', ids: [4, 1] })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual(STATE)
    expect(h.clean).toHaveBeenCalledWith([4, 1])
  })
  it('POST clean with an unknown id, no ids, or a non-integer is 400 and moves nothing', async () => {
    const { h, post } = setup()
    for (const ids of [[9], [], [1, 9], ['1'], [1.5], 'x', undefined]) expect((await post({ action: 'clean', ids })).status, JSON.stringify(ids)).toBe(400)
    expect(h.clean).not.toHaveBeenCalled()
  })
  it('POST start, dock, pause', async () => {
    const { h, post } = setup()
    for (const action of ['start', 'dock', 'pause']) expect((await post({ action })).status).toBe(200)
    expect([h.start, h.dock, h.pause].map((f) => f.mock.calls.length)).toEqual([1, 1, 1])
  })
  it('POST with a bad action is 400', async () => {
    const { h, post } = setup()
    for (const b of [{ action: 'explode' }, {}, { action: 'CLEAN', ids: [1] }]) expect((await post(b)).status).toBe(400)
    expect(h.clean).not.toHaveBeenCalled()
  })
  it('POST 503 when the robot is unreachable', async () => {
    const { h, post } = setup(true)
    h.dock.mockRejectedValue(new Error('hoover unavailable'))
    expect((await post({ action: 'dock' })).status).toBe(503)
    expect((await post({ action: 'clean', ids: [1] })).status).toBe(503)
  })
  it('POST from anyone but him is 403 and moves nothing', async () => {
    const { h, post } = setup()
    for (const who of [{}, { 'tailscale-user-login': 'tv@github', 'x-forwarded-for': '100.9.9.9' }] as Record<string, string>[]) expect((await post({ action: 'start' }, who)).status).toBe(403)
    expect(h.start).not.toHaveBeenCalled()
  })
  it('POST that worked but could not refresh still says ok', async () => {
    const { h, post } = setup()
    h.state.mockRejectedValue(new Error('hoover unavailable'))
    const r = await post({ action: 'dock' })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true })
    expect(h.dock).toHaveBeenCalled()
  })
})
