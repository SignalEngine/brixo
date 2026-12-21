import { mkdtempSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { describe, it, expect } from 'vitest'
import { createSpotify, NOT_CONNECTED, NO_DEVICE, REDIRECT_URI } from '../src/spotify.js'

type Call = { url: string; method: string; body: string }
type Reply = { status?: number; json?: unknown }
// A fake fetch: each route is "METHOD path" -> reply, or a list of replies used in order (the last one repeats).
const fake = (routes: Record<string, Reply | Reply[]>) => {
  const calls: Call[] = []
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input), method = init?.method ?? 'GET'
    calls.push({ url, method, body: String(init?.body ?? '') })
    const u = new URL(url)
    const hit = routes[`${method} ${u.pathname}`]
    if (!hit) throw new Error(`unexpected ${method} ${u.pathname}`)
    const r = Array.isArray(hit) ? (hit.length > 1 ? hit.shift()! : hit[0]) : hit
    const status = r.status ?? 200
    return new Response(status === 204 ? null : JSON.stringify(r.json ?? {}), { status })
  }) as typeof fetch
  return { f, calls }
}
const tokenPath = () => join(mkdtempSync(join(tmpdir(), 'spotify-')), 'spotify-token.json')
const saved = (path: string, over: object = {}) => { writeFileSync(path, JSON.stringify({ access: 'A1', refresh: 'R1', expiresAt: 10_000_000, ...over })); return path }
const DEVICE = { id: 'd1', name: 'Fold', is_active: false, is_restricted: false, volume_percent: 40, supports_volume: true }
const paths = (calls: Call[]) => calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)

describe('spotify connect (PKCE)', () => {
  it('login URL carries the client id, redirect, scopes, state and an S256 challenge, and no secret', () => {
    const s = createSpotify({ clientId: 'cid', tokenPath: tokenPath(), fetch: fake({}).f })
    const u = new URL(s.loginUrl()!)
    expect(u.origin + u.pathname).toBe('https://accounts.spotify.com/authorize')
    expect(u.searchParams.get('client_id')).toBe('cid')
    expect(u.searchParams.get('response_type')).toBe('code')
    expect(u.searchParams.get('redirect_uri')).toBe(REDIRECT_URI)
    expect(u.searchParams.get('scope')).toBe('user-modify-playback-state user-read-playback-state')
    expect(u.searchParams.get('code_challenge_method')).toBe('S256')
    expect(u.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(u.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{20,}$/)
    expect(u.search).not.toMatch(/secret/i)
  })
  it('no client id: no login URL', () => expect(createSpotify({ clientId: undefined, tokenPath: tokenPath(), fetch: fake({}).f }).loginUrl()).toBeNull())
  it('callback with the right state exchanges the code with the verifier and saves the token, mode 600', async () => {
    const path = tokenPath()
    const { f, calls } = fake({ 'POST /api/token': { json: { access_token: 'A', refresh_token: 'R', expires_in: 3600 } } })
    const s = createSpotify({ clientId: 'cid', tokenPath: path, fetch: f, now: () => 1_000_000 })
    const u = new URL(s.loginUrl()!)
    expect(await s.callback({ code: 'the-code', state: u.searchParams.get('state')! })).toBe('ok')
    const body = new URLSearchParams(calls[0].body)
    expect(calls[0].url).toBe('https://accounts.spotify.com/api/token')
    expect(Object.fromEntries(body)).toMatchObject({ grant_type: 'authorization_code', code: 'the-code', redirect_uri: REDIRECT_URI, client_id: 'cid' })
    expect(createHash('sha256').update(body.get('code_verifier')!).digest('base64url')).toBe(u.searchParams.get('code_challenge'))
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ access: 'A', refresh: 'R', expiresAt: 1_000_000 + 3600_000 })
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })
  it('a wrong, reused or older-than-10-minutes state is expired and nothing is exchanged or saved', async () => {
    const path = tokenPath()
    let t = 0
    const { f, calls } = fake({ 'POST /api/token': { json: { access_token: 'A', refresh_token: 'R', expires_in: 3600 } } })
    const s = createSpotify({ clientId: 'cid', tokenPath: path, fetch: f, now: () => t })
    expect(await s.callback({ code: 'c', state: 'made-up' })).toBe('expired')
    const state = new URL(s.loginUrl()!).searchParams.get('state')!
    t = 10 * 60_000 + 1
    expect(await s.callback({ code: 'c', state })).toBe('expired')
    expect(calls).toHaveLength(0)
    expect(existsSync(path)).toBe(false)
    t = 0
    const again = new URL(s.loginUrl()!).searchParams.get('state')!
    expect(await s.callback({ code: 'c', state: again })).toBe('ok')
    expect(await s.callback({ code: 'c', state: again })).toBe('expired') // one use
  })
  it('he pressed Cancel on Spotify: denied, nothing exchanged', async () => {
    const { f, calls } = fake({})
    const s = createSpotify({ clientId: 'cid', tokenPath: tokenPath(), fetch: f })
    const state = new URL(s.loginUrl()!).searchParams.get('state')!
    expect(await s.callback({ error: 'access_denied', state })).toBe('denied')
    expect(calls).toHaveLength(0)
  })
})

describe('spotify token refresh', () => {
  it('an expired token is refreshed first; a response without refresh_token keeps the old one', async () => {
    const path = saved(tokenPath(), { expiresAt: 500 })
    const { f, calls } = fake({ 'POST /api/token': { json: { access_token: 'A2', expires_in: 3600 } }, 'PUT /v1/me/player/pause': { status: 204 } })
    const s = createSpotify({ clientId: 'cid', tokenPath: path, fetch: f, now: () => 1000 })
    expect((await s.command({ cmd: 'pause' })).ok).toBe(true)
    expect(Object.fromEntries(new URLSearchParams(calls[0].body))).toEqual({ grant_type: 'refresh_token', refresh_token: 'R1', client_id: 'cid' })
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ access: 'A2', refresh: 'R1', expiresAt: 1000 + 3600_000 })
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })
  it('a new refresh_token replaces the old one', async () => {
    const path = saved(tokenPath(), { expiresAt: 500 })
    const { f } = fake({ 'POST /api/token': { json: { access_token: 'A2', refresh_token: 'R2', expires_in: 3600 } }, 'PUT /v1/me/player/pause': { status: 204 } })
    await createSpotify({ clientId: 'cid', tokenPath: path, fetch: f, now: () => 1000 }).command({ cmd: 'pause' })
    expect(JSON.parse(readFileSync(path, 'utf8')).refresh).toBe('R2')
  })
  it('a revoked refresh token signs him out: token removed, status says so', async () => {
    const path = saved(tokenPath(), { expiresAt: 500 })
    const { f } = fake({ 'POST /api/token': { status: 400, json: { error: 'invalid_grant' } } })
    const s = createSpotify({ clientId: 'cid', tokenPath: path, fetch: f, now: () => 1000 })
    expect(await s.status()).toMatchObject({ connected: false, signedOut: true })
    expect(existsSync(path)).toBe(false)
  })
  it('two calls at once with an expired token: one refresh, both connected, the new token kept', async () => {
    const path = saved(tokenPath(), { expiresAt: 500 })
    let refreshes = 0
    // Spotify rotating the refresh token: R1 works once, a second use is invalid_grant.
    const f = (async (input: string | URL, init?: RequestInit) => {
      const u = new URL(String(input))
      await new Promise((r) => setTimeout(r, 2))
      if (u.pathname === '/api/token') {
        refreshes++
        const used = new URLSearchParams(String(init?.body)).get('refresh_token')
        return used === 'R1' && refreshes === 1 ? new Response(JSON.stringify({ access_token: 'A2', refresh_token: 'R2', expires_in: 3600 })) : new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })
      }
      if (u.pathname === '/v1/me/player') return new Response(JSON.stringify({ is_playing: true, device: DEVICE, item: { id: 't1', name: 'So What', artists: [{ name: 'Miles Davis' }] } }))
      throw new Error(`unexpected ${u.pathname}`)
    }) as typeof fetch
    const s = createSpotify({ clientId: 'cid', tokenPath: path, fetch: f, now: () => 1000 })
    const [a, b] = await Promise.all([s.status(), s.status()])
    expect([a.connected, b.connected]).toEqual([true, true])
    expect(refreshes).toBe(1)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ access: 'A2', refresh: 'R2', expiresAt: 1000 + 3600_000 })
    expect((await s.status()).connected).toBe(true) // the shared promise is cleared: later calls use the saved token
    expect(refreshes).toBe(1)
  })
})

describe('spotify commands', () => {
  const mk = (routes: Record<string, Reply | Reply[]>, connected = true) => {
    const path = tokenPath()
    if (connected) saved(path)
    const { f, calls } = fake(routes)
    return { s: createSpotify({ clientId: 'cid', tokenPath: path, fetch: f, now: () => 1000 }), calls }
  }
  it('not connected: the one-line reply, no call', async () => {
    const { s, calls } = mk({}, false)
    expect(await s.command({ cmd: 'pause' })).toMatchObject({ ok: false, code: 'not_connected', reply: NOT_CONNECTED })
    expect(NOT_CONNECTED).toBe("Spotify isn't connected yet — open Hub → Life → Music & lights → Connect.")
    expect(calls).toHaveLength(0)
  })
  it('pause, play, next, previous and volume hit the documented routes with the bearer token', async () => {
    const { s, calls } = mk({ 'PUT /v1/me/player/pause': { status: 204 }, 'PUT /v1/me/player/play': { status: 204 }, 'POST /v1/me/player/next': { status: 204 }, 'POST /v1/me/player/previous': { status: 204 }, 'PUT /v1/me/player/volume': { status: 204 } })
    for (const cmd of ['pause', 'play', 'next', 'previous'] as const) expect((await s.command({ cmd })).ok).toBe(true)
    expect(await s.command({ cmd: 'volume', volume: 140 })).toMatchObject({ ok: true, reply: 'Volume 100%.' })
    expect(paths(calls)).toEqual(['PUT /v1/me/player/pause', 'PUT /v1/me/player/play', 'POST /v1/me/player/next', 'POST /v1/me/player/previous', 'PUT /v1/me/player/volume'])
    expect(new URL(calls[4].url).searchParams.get('volume_percent')).toBe('100')
  })
  it('404 with one device: transfer to it, then retry once', async () => {
    const { s, calls } = mk({ 'PUT /v1/me/player/play': [{ status: 404, json: { error: { reason: 'NO_ACTIVE_DEVICE' } } }, { status: 204 }], 'GET /v1/me/player/devices': { json: { devices: [DEVICE] } }, 'PUT /v1/me/player': { status: 204 } })
    expect((await s.command({ cmd: 'play' })).ok).toBe(true)
    expect(paths(calls)).toEqual(['PUT /v1/me/player/play', 'GET /v1/me/player/devices', 'PUT /v1/me/player', 'PUT /v1/me/player/play'])
    expect(JSON.parse(calls[2].body)).toEqual({ device_ids: ['d1'] })
  })
  it('404 again after the transfer: stops after one retry', async () => {
    const { s, calls } = mk({ 'PUT /v1/me/player/play': { status: 404 }, 'GET /v1/me/player/devices': { json: { devices: [DEVICE] } }, 'PUT /v1/me/player': { status: 204 } })
    expect(await s.command({ cmd: 'play' })).toMatchObject({ ok: false, code: 'no_device', reply: NO_DEVICE })
    expect(calls.filter((c) => c.url.endsWith('/me/player/play'))).toHaveLength(2)
  })
  it('404 with no device: says to open Spotify, no transfer', async () => {
    const { s, calls } = mk({ 'PUT /v1/me/player/pause': { status: 404 }, 'GET /v1/me/player/devices': { json: { devices: [] } } })
    expect(await s.command({ cmd: 'pause' })).toMatchObject({ ok: false, code: 'no_device', reply: 'Open Spotify on a device first.' })
    expect(paths(calls)).toEqual(['PUT /v1/me/player/pause', 'GET /v1/me/player/devices'])
  })
  it('play "<query>": searches tracks and playlists (limit 5) and plays the first track', async () => {
    const { s, calls } = mk({ 'GET /v1/search': { json: { tracks: { items: [{ uri: 'spotify:track:1', name: 'So What' }] }, playlists: { items: [{ uri: 'spotify:playlist:9', name: 'Jazz' }] } } }, 'PUT /v1/me/player/play': { status: 204 } })
    expect(await s.command({ cmd: 'play', query: 'some jazz' })).toMatchObject({ ok: true, reply: 'Playing So What.' })
    const q = new URL(calls[0].url).searchParams
    expect([q.get('q'), q.get('type'), q.get('limit')]).toEqual(['some jazz', 'track,playlist', '5'])
    expect(JSON.parse(calls[1].body)).toEqual({ uris: ['spotify:track:1'] })
  })
  it('"playlist" in the query: plays the first playlist, searched without the word; without it the track still wins', async () => {
    const both = { 'GET /v1/search': { json: { tracks: { items: [{ uri: 'spotify:track:1', name: 'Road Trip' }] }, playlists: { items: [null, { uri: 'spotify:playlist:9', name: 'Road Trip Mix' }] } } }, 'PUT /v1/me/player/play': { status: 204 } }
    const a = mk(both)
    expect(await a.s.command({ cmd: 'play', query: 'Road Trip Playlist' })).toMatchObject({ ok: true, reply: 'Playing Road Trip Mix.' })
    expect(new URL(a.calls[0].url).searchParams.get('q')).toBe('Road Trip')
    expect(JSON.parse(a.calls[1].body)).toEqual({ context_uri: 'spotify:playlist:9' })
    const b = mk(both)
    expect(await b.s.command({ cmd: 'play', query: 'my playlist road trip' })).toMatchObject({ reply: 'Playing Road Trip Mix.' })
    expect(new URL(b.calls[0].url).searchParams.get('q')).toBe('my road trip')
    const c = mk(both)
    expect(await c.s.command({ cmd: 'play', query: 'road trip playlists' })).toMatchObject({ reply: 'Playing Road Trip.' }) // not the word "playlist"
    expect(JSON.parse(c.calls[1].body)).toEqual({ uris: ['spotify:track:1'] })
  })
  it('play "<query>" with no track: plays the first playlist as the context (null entries skipped)', async () => {
    const { s, calls } = mk({ 'GET /v1/search': { json: { tracks: { items: [] }, playlists: { items: [null, { uri: 'spotify:playlist:9', name: 'Jazz' }] } } }, 'PUT /v1/me/player/play': { status: 204 } })
    expect((await s.command({ cmd: 'play', query: 'jazz' })).ok).toBe(true)
    expect(JSON.parse(calls[1].body)).toEqual({ context_uri: 'spotify:playlist:9' })
  })
  it('play "<query>" with nothing found', async () => {
    const { s, calls } = mk({ 'GET /v1/search': { json: { tracks: { items: [] }, playlists: { items: [] } } } })
    expect(await s.command({ cmd: 'play', query: 'zzzz' })).toMatchObject({ ok: false, code: 'not_found', reply: "Nothing found for 'zzzz'." })
    expect(calls).toHaveLength(1)
  })
  it('403 and 429 get their own lines', async () => {
    expect(await mk({ 'PUT /v1/me/player/pause': { status: 403 } }).s.command({ cmd: 'pause' })).toMatchObject({ ok: false, code: 'forbidden', reply: 'Spotify said no — Premium needed.' })
    expect(await mk({ 'PUT /v1/me/player/pause': { status: 429 } }).s.command({ cmd: 'pause' })).toMatchObject({ ok: false, code: 'busy', reply: 'Spotify is busy — try in a minute.' })
  })
  it('a volume 403 on a device that cannot set volume says so, not Premium', async () => {
    const { s } = mk({ 'PUT /v1/me/player/volume': { status: 403 }, 'GET /v1/me/player': { json: { is_playing: true, device: { ...DEVICE, is_active: true, supports_volume: false }, item: null } } })
    expect(await s.command({ cmd: 'volume', volume: 50 })).toMatchObject({ ok: false, reply: 'Volume is set on the device.' })
  })
  it('a network failure is one plain line', async () => {
    const path = saved(tokenPath())
    const s = createSpotify({ clientId: 'cid', tokenPath: path, fetch: (async () => { throw new Error('down') }) as never, now: () => 1000 })
    expect(await s.command({ cmd: 'pause' })).toMatchObject({ ok: false, code: 'error', reply: "Couldn't reach Spotify. Try again." })
  })
})

describe('spotify status', () => {
  const mk = (routes: Record<string, Reply | Reply[]>) => createSpotify({ clientId: 'cid', tokenPath: saved(tokenPath()), fetch: fake(routes).f, now: () => 1000 })
  it('not connected', async () => expect(await createSpotify({ clientId: 'cid', tokenPath: tokenPath(), fetch: fake({}).f }).status()).toEqual({ connected: false }))
  it('playing: track, artists, device and volume', async () => {
    const s = mk({ 'GET /v1/me/player': { json: { is_playing: true, device: { ...DEVICE, is_active: true }, item: { id: 't1', name: 'So What', artists: [{ name: 'Miles Davis' }, { name: 'John Coltrane' }] } } } })
    expect(await s.status()).toEqual({ connected: true, playing: true, device: { name: 'Fold', volume: 40, supportsVolume: true }, track: { id: 't1', title: 'So What', artist: 'Miles Davis, John Coltrane' } })
  })
  it('204 with an idle device: connected, device, nothing playing', async () => {
    const s = mk({ 'GET /v1/me/player': { status: 204 }, 'GET /v1/me/player/devices': { json: { devices: [DEVICE] } } })
    expect(await s.status()).toEqual({ connected: true, playing: false, device: { name: 'Fold', volume: 40, supportsVolume: true }, track: null })
  })
  it('204 and no device', async () => {
    const s = mk({ 'GET /v1/me/player': { status: 204 }, 'GET /v1/me/player/devices': { json: { devices: [] } } })
    expect(await s.status()).toEqual({ connected: true, playing: false, device: null, track: null })
  })
  it('an API failure throws so the route can answer 503', async () => {
    await expect(mk({ 'GET /v1/me/player': { status: 500 } }).status()).rejects.toThrow('spotify unavailable')
  })
})
