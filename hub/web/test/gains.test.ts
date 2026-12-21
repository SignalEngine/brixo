import { describe, it, expect, vi } from 'vitest'
import { forgetGains, onGains, pushGains, takeGains, type Gain } from '../src/game/gains'
import { api } from '../src/api'

const g = (id: number): Gain => ({ id, stat: 'FOCUS', xp: 5, gold: 0, reason: 'x', combo: 1 })

describe('gains bus', () => {
  it('takeGains with no gains, or an empty list, calls no listener', () => {
    const fn = vi.fn(); const off = onGains(fn)
    takeGains({}); takeGains({ gains: [] }); takeGains(null); takeGains({ gains: 'x' })
    expect(fn).not.toHaveBeenCalled(); off()
  })
  it('delivers a gain once, however often its id is pushed', () => {
    const fn = vi.fn(); const off = onGains(fn)
    takeGains({ gains: [g(101)] }); pushGains([g(101)]); pushGains([g(101), g(102)])
    expect(fn).toHaveBeenCalledTimes(2)
    expect(fn.mock.calls[1][0].map((x: Gain) => x.id)).toEqual([102]); off()
  })
  it('stops delivering after unsubscribe', () => {
    const fn = vi.fn(); const off = onGains(fn); off()
    pushGains([g(201)])
    expect(fn).not.toHaveBeenCalled()
  })
  it('a forgotten (failed-ack) gain is delivered again on the next push', () => {
    const fn = vi.fn(); const off = onGains(fn)
    pushGains([g(301)]); forgetGains([301]); pushGains([g(301)])
    expect(fn).toHaveBeenCalledTimes(2); off()
  })
})

describe('game api', () => {
  it('claimTreat sends JSON so the API guard lets it through', async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => new Response('{}', { status: 200 })); vi.stubGlobal('fetch', f)
    expect(await api.claimTreat(7)).toEqual({ ok: true })
    expect(f.mock.calls[0][1]?.headers).toEqual({ 'content-type': 'application/json' })
    vi.unstubAllGlobals()
  })
  it('gameSeen rejects on an HTTP error so the ack can be retried', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })))
    await expect(api.gameSeen([1])).rejects.toThrow()
    vi.unstubAllGlobals()
  })
})
