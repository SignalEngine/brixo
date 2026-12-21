import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createApi, signInCallback, stackAllowedBy } from '../src/api.js'
import { loadToken } from '../src/auth.js'
import { isOwnHub, ownerHeadersAsync as ownerHeaders, run } from '../src/cli.js'
import { openDb } from '../src/db.js'
import { createSpotify } from '../src/spotify.js'
import { fakeAi } from './fakes.js'

// Round 2, E: an install with no HUB_OWNER_LOGIN. The pairing code is the owner; with HUB_OWNER_LOGIN set nothing changes.
const TOKEN = 'a'.repeat(64)
const BEARER = { authorization: `Bearer ${TOKEN}` }
const JSON_H = { 'content-type': 'application/json' }
const paired = (c: any) => c.req.header('authorization') === `Bearer ${TOKEN}`
const CALLERS = { login: 'me@github', ips: ['100.1.1.1'] }

function setup(o: { callers?: typeof CALLERS; root?: boolean; spotify?: ReturnType<typeof createSpotify> } = {}) {
  let started = 0
  const hoover: any = { start: async () => { started++ }, state: async () => ({ rooms: [] }) }
  const db = openDb(':memory:')
  const dir = mkdtempSync(join(tmpdir(), 'hub-own-'))
  const app = createApi(db, {
    ai: fakeAi({ actions: [{ type: 'shopping_add', items: [{ item: 'milk', qty: null }] }] }), hoover, paired,
    rootPeer: () => o.root ?? false, stackCallers: o.callers, spotify: o.spotify, photosDir: join(dir, 'p'), voicesDir: join(dir, 'v'),
  })
  const call = (method: string, path: string, headers: Record<string, string>, body: unknown = {}) =>
    app.request(`http://localhost${path}`, { method, headers: { ...JSON_H, ...headers }, body: method === 'GET' ? undefined : JSON.stringify(body) })
  return { db, call, started: () => started, dir }
}
const shop = (t: ReturnType<typeof setup>, h: Record<string, string>) => t.call('POST', '/api/capture', h, { text: 'Add milk to the shopping list' })

describe('E1 no HUB_OWNER_LOGIN: the paired phone is the owner', () => {
  it('a typed shopping item saves and returns an entry key', async () => {
    const t = setup()
    const r = await shop(t, BEARER)
    const j = await r.json() as any
    expect(r.status).toBe(201)
    expect(j.entryKeys.length).toBeGreaterThan(0)
    expect(t.db.prepare('SELECT count(*) AS n FROM shopping').get()).toEqual({ n: 1 })
  })
  it('the hoover route reaches its handler', async () => {
    const t = setup()
    expect((await t.call('POST', '/api/hoover', BEARER, { action: 'start' })).status).toBe(200)
    expect(t.started()).toBe(1)
  })
  it('a mail write passes the gate', async () => {
    const t = setup()
    const r = await t.call('POST', '/api/mail/anything', BEARER)
    expect(r.status).not.toBe(403)
  })
  it('the box-only routes open to the paired phone', async () => {
    const t = setup()
    expect((await t.call('POST', '/api/book-research', BEARER, {})).status).not.toBe(403)
  })
})

describe('E1 no HUB_OWNER_LOGIN: a stranger is refused', () => {
  it('403 everywhere without the code, root peer false', async () => {
    const t = setup()
    for (const [m, p] of [['POST', '/api/capture'], ['POST', '/api/hoover'], ['GET', '/api/today'], ['POST', '/api/book-research'], ['POST', '/api/mail/x']] as const) {
      expect((await t.call(m, p, {}, { text: 'x' })).status, `${m} ${p}`).toBe(403)
    }
  })
  it('a callback with a wrong state stores nothing', async () => {
    const tokenPath = join(mkdtempSync(join(tmpdir(), 'hub-sp-')), 'tok.json')
    const spotify = createSpotify({ clientId: 'cid', tokenPath, fetch: (async () => { throw new Error('no network in this test') }) as any })
    const t = setup({ spotify })
    const r = await t.call('GET', '/api/spotify/callback?code=c&state=wrong', {})
    expect(r.status).toBe(302)
    expect(r.headers.get('location')).toContain('spotify=expired')
    expect(existsSync(tokenPath)).toBe(false)
  })
  it('the Spotify callback still obeys the host-name check', async () => {
    const t = setup()
    const r = await t.call('GET', '/api/spotify/callback?state=x', {})
    expect(r.status).toBe(302)
    const evil = await (async () => { const app = createApi(openDb(':memory:'), { rootPeer: () => false, paired }); return app.request('http://evil.example/api/spotify/callback?state=x') })()
    expect(evil.status).toBe(403)
  })
  it('only the two callback paths, only GET, only without HUB_OWNER_LOGIN', () => {
    expect(signInCallback('GET', '/oauth/google/callback', undefined)).toBe(true)
    expect(signInCallback('GET', '/api/spotify/callback', undefined)).toBe(true)
    expect(signInCallback('POST', '/api/spotify/callback', undefined)).toBe(false)
    expect(signInCallback('GET', '/oauth/google/start', undefined)).toBe(false)
    expect(signInCallback('GET', '/api/spotify/login', undefined)).toBe(false)
    expect(signInCallback('GET', '/oauth/google/callback', CALLERS)).toBe(false)
    expect(signInCallback('GET', '/api/spotify/callback', CALLERS)).toBe(false)
  })
})

describe('E: the shared rule', () => {
  const h = (m: Record<string, string>) => (n: string) => m[n]
  it('no callers: the pairing code decides; callers set: the login and ip decide', () => {
    expect(stackAllowedBy(h({}), false, undefined, true)).toBe(true)
    expect(stackAllowedBy(h({}), true, undefined, false)).toBe(false)
    expect(stackAllowedBy(h({}), false, CALLERS, true)).toBe(false)
    expect(stackAllowedBy(h({ 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' }), true, CALLERS, false)).toBe(true)
  })
})

describe('E: the live shape (HUB_OWNER_LOGIN set) is unchanged', () => {
  it('a Bearer alone is still refused for shopping and owner-only writes', async () => {
    const t = setup({ callers: CALLERS })
    const j = await (await shop(t, BEARER)).json() as any
    expect(j.entryKeys ?? []).toEqual([])
    expect(t.db.prepare('SELECT count(*) AS n FROM shopping').get()).toEqual({ n: 0 })
    expect((await t.call('POST', '/api/mail/x', BEARER)).status).toBe(403)
    expect((await t.call('POST', '/api/hoover', BEARER, { action: 'start' })).status).toBe(403)
    expect((await t.call('POST', '/api/book-research', BEARER, {})).status).toBe(403)
  })
  it('the callbacks stay gated', async () => {
    const t = setup({ callers: CALLERS, root: true })
    expect((await t.call('GET', '/api/spotify/callback?state=x', { 'x-forwarded-for': '100.9.9.9' })).status).toBe(403)
  })
  it('a bare root loopback call still works', async () => {
    const t = setup({ callers: CALLERS, root: true })
    expect((await t.call('POST', '/api/book-research', {}, {})).status).not.toBe(403)
    expect((await t.call('POST', '/api/hoover', { 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' }, { action: 'start' })).status).toBe(200)
  })
})

// Build 2a, B: the code is never sent over loopback http; the hub command uses the private socket (test/build2a-b.test.ts).
describe('E5 the hub command sends the pairing code', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-cli-'))
  const token = loadToken(dir)
  it('over https to the APP_URL origin: a Bearer from the data folder', async () => {
    expect(await ownerHeaders({ HUB_DATA: dir, APP_URL: 'https://box.example.ts.net/' }, 'https://box.example.ts.net/x')).toEqual({ authorization: `Bearer ${token}` })
  })
  it('over loopback http: never a code', async () => {
    expect(await ownerHeaders({ HUB_DATA: dir, HUB_PORT: '8790' }, 'http://127.0.0.1:8790')).toEqual({})
  })
  it('with HUB_OWNER_LOGIN: nothing new, whatever the base', async () => {
    expect(await ownerHeaders({ HUB_DATA: dir, HUB_OWNER_LOGIN: 'me@github', APP_URL: 'https://box.example.ts.net/' }, 'https://box.example.ts.net/x')).toEqual({})
  })
  it('no readable token: none', async () => {
    expect(await ownerHeaders({ HUB_DATA: join(dir, 'nope'), APP_URL: 'https://box.example.ts.net/' }, 'https://box.example.ts.net/x')).toEqual({})
  })
})

describe('L the pairing code only goes to this Hub', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-cli-'))
  const token = loadToken(dir)
  const send = async (base: string, extra: Record<string, string> = {}) => ownerHeaders({ HUB_DATA: dir, ...extra }, base)
  it('sent to the https APP_URL origin only', async () => {
    const yes = { authorization: `Bearer ${token}` }
    expect(await send('http://127.0.0.1:8790/x', { HUB_PORT: '8790' })).toEqual({}) // loopback http: the socket carries it, no code
    expect(await send('https://box.example.ts.net:8443/a', { APP_URL: 'https://box.example.ts.net:8443/' })).toEqual(yes)
  })
  it('every other target gets none, localhost and [::1] included', async () => {
    for (const b of ['https://evil.example', 'http://127.0.0.1:9999', 'http://127.0.0.1', 'http://box.example.ts.net', 'http://10.0.0.5:8790', 'not a url', 'http://127.0.0.1.evil.example:8790', 'http://localhost:8790', 'http://[::1]:8790'])
      expect(await send(b), b).toEqual({})
    expect(await send('http://127.0.0.1:9000')).toEqual({}) // HUB_PORT unset: 8790 only
    expect(await send('http://box.example.ts.net', { APP_URL: 'http://box.example.ts.net/' })).toEqual({}) // an http APP_URL is not trusted
    expect(await send('https://other.example.ts.net', { APP_URL: 'https://box.example.ts.net/' })).toEqual({})
    expect(isOwnHub('http://127.0.0.1:8790', {})).toBe(true); expect(isOwnHub('http://localhost:8790', {})).toBe(false); expect(isOwnHub('http://[::1]:8790', {})).toBe(false)
  })
  it('a foreign target: the token file is not even read', async () => {
    expect(await ownerHeaders({ HUB_DATA: '/nonexistent/never-read' }, 'https://evil.example')).toEqual({})
  })
  it('the command does not follow a redirect (the code cannot cross origins)', async () => {
    const seen: Array<unknown> = []
    const real = globalThis.fetch
    globalThis.fetch = (async (_u: any, init: any) => { seen.push(init.redirect); return new Response('', { status: 302, headers: { location: 'https://evil.example/' } }) }) as any
    try { await run(['today'], 'http://127.0.0.1:8790', () => {}, () => {}, { HUB_DATA: dir, HUB_OWNER_LOGIN: 'me@github' }) } finally { globalThis.fetch = real }
    expect(seen.every((r) => r === 'manual')).toBe(true); expect(seen.length).toBeGreaterThan(0)
  })
  it('the base comes from HUB_PORT in the local env, one helper for both entry points', async () => {
    const { hubBase } = await import('../src/cli.js')
    expect(hubBase({})).toBe('http://127.0.0.1:8790'); expect(hubBase({ HUB_PORT: '9000' })).toBe('http://127.0.0.1:9000'); expect(hubBase({ HUB_PORT: '9000', HUB_URL: 'https://x.example' })).toBe('https://x.example')
  })
})
