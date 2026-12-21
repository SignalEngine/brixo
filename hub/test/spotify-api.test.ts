import { describe, it, expect, vi } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import type { Spotify, SpotifyResult, SpotifyStatus } from '../src/spotify.js'

const STATUS: SpotifyStatus = { connected: true, playing: true, device: { name: 'Fold', volume: 40, supportsVolume: true }, track: { id: 't1', title: 'So What', artist: 'Miles Davis' } }
const OWNER = { 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' }
const setup = (result: SpotifyResult = { ok: true, reply: 'Paused.' }) => {
  const s = {
    loginUrl: vi.fn((): string | null => 'https://accounts.spotify.com/authorize?state=abc'),
    callback: vi.fn(async (q: { code?: string; state?: string; error?: string }) => (q.error ? 'denied' as const : q.state === 'abc' ? 'ok' as const : 'expired' as const)),
    status: vi.fn(async () => STATUS),
    command: vi.fn(async () => result),
  } satisfies Spotify
  const app = createApi(openDb(':memory:'), { spotify: s, rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } })
  const post = (b: unknown, who: Record<string, string> = OWNER) => app.request('http://127.0.0.1/api/spotify', { method: 'POST', headers: { 'content-type': 'application/json', ...who }, body: JSON.stringify(b) })
  const get = (path: string, who: Record<string, string> = OWNER) => app.request(`http://127.0.0.1${path}`, { headers: who, redirect: 'manual' })
  return { s, post, get }
}

describe('/api/spotify', () => {
  it('GET returns the status', async () => expect(await (await setup().get('/api/spotify', {})).json()).toEqual(STATUS))
  it('GET 503 when Spotify is unreachable', async () => {
    const { s, get } = setup()
    s.status.mockRejectedValueOnce(new Error('spotify unavailable'))
    expect((await get('/api/spotify')).status).toBe(503)
  })
  it('POST runs the command and returns the fresh status', async () => {
    const { s, post } = setup()
    const r = await post({ cmd: 'play', query: 'jazz' })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true, reply: 'Paused.', status: STATUS })
    expect(s.command).toHaveBeenCalledWith({ cmd: 'play', query: 'jazz', volume: undefined })
  })
  it('POST from anyone but the owner is 403 and plays nothing', async () => {
    const { s, post } = setup()
    expect((await post({ cmd: 'pause' }, {})).status).toBe(403)
    expect((await post({ cmd: 'pause' }, { ...OWNER, 'tailscale-user-login': 'other@github' })).status).toBe(403)
    expect(s.command).not.toHaveBeenCalled()
  })
  it('POST bad input is 400 and plays nothing', async () => {
    const { s, post } = setup()
    for (const b of [{}, { cmd: 'stop' }, { cmd: 'volume' }, { cmd: 'volume', volume: 101 }, { cmd: 'volume', volume: 40.5 }, { cmd: 'pause', volume: 40 }, { cmd: 'pause', query: 'x' }, { cmd: 'play', query: '' }, { cmd: 'play', query: 3 }, { cmd: 'play', query: 'x'.repeat(81) }]) {
      expect((await post(b)).status, JSON.stringify(b)).toBe(400)
    }
    expect(s.command).not.toHaveBeenCalled()
  })
  it.each([['forbidden', 403], ['busy', 429], ['not_found', 404], ['no_device', 409], ['not_connected', 409], ['error', 502]] as const)('a %s failure is %i and carries the line', async (code, http) => {
    const r = await setup({ ok: false, code, reply: 'the line' }).post({ cmd: 'pause' })
    expect(r.status).toBe(http)
    expect(await r.json()).toEqual({ error: 'the line', code })
  })
  it('login: owner only; redirects to Spotify', async () => {
    const { s, get } = setup()
    expect((await get('/api/spotify/login', {})).status).toBe(403)
    expect(s.loginUrl).not.toHaveBeenCalled()
    const r = await get('/api/spotify/login')
    expect(r.status).toBe(302)
    expect(r.headers.get('location')).toBe('https://accounts.spotify.com/authorize?state=abc')
  })
  it('login without a client id is 503, not a redirect', async () => {
    const { s, get } = setup()
    s.loginUrl.mockReturnValueOnce(null)
    expect((await get('/api/spotify/login')).status).toBe(503)
  })
  it.each([['?code=c&state=abc', 'ok'], ['?error=access_denied&state=abc', 'denied'], ['?code=c&state=zzz', 'expired']])('callback %s lands on the Music page with %s', async (q, word) => {
    const r = await setup().get(`/api/spotify/callback${q}`, {})
    expect(r.status).toBe(302)
    expect(r.headers.get('location')).toBe(`/?tile=music&spotify=${word}`)
  })
})
