import { mkdtempSync } from 'node:fs'
import http from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { openDb } from '../src/db.js'
import { createApi, ownerOnlyWrite } from '../src/api.js'
import { createDeskApi } from '../src/deskApi.js'
import { createAccess, createPairing, dataDirFor, HUB_ROOT, startSetup } from '../src/pairing.js'
import { createStore } from '../src/store.js'

const token = 'a'.repeat(64)
const other = 'b'.repeat(64)
type H = Record<string, string>
const get = (h: H) => (n: string) => h[n.toLowerCase()]
// The owner check, as the Hub builds it: a forged-looking pair of headers stands in for the Tailscale login + source IP.
const ownerCheck = (g: (n: string) => string | undefined, rootPeer: boolean) => rootPeer && g('tailscale-user-login') === 'james' && g('x-forwarded-for') === '100.1.1.1'
const access = createAccess(token, ownerCheck)
const OWNER: H = { 'tailscale-user-login': 'james', 'x-forwarded-for': '100.1.1.1' }

describe('code OR network (deskOwner, socketAllowed)', () => {
  it('(a) the owner passes with no token', () => {
    expect(access.owner(get(OWNER), true)).toBe(true)
    expect(access.owner(get(OWNER), false)).toBe(false) // a non-root local process still fails the owner check
  })
  it('(b) a Bearer token or the cookie passes, with no tailnet headers', () => {
    expect(access.owner(get({ authorization: `Bearer ${token}` }), false)).toBe(true)
    expect(access.owner(get({ cookie: `hub_token=${token}` }), false)).toBe(true)
  })
  it('(c) neither passes: refused', () => {
    expect(access.owner(get({}), false)).toBe(false)
    expect(access.owner(get({ 'tailscale-user-login': 'tv' }), true)).toBe(false)
  })
  it('(d) a wrong token is refused', () => {
    expect(access.owner(get({ authorization: `Bearer ${other}` }), false)).toBe(false)
    expect(access.owner(get({ cookie: `hub_token=${other}` }), false)).toBe(false)
  })
  it('socketAllowed: the same rule on raw upgrade headers (cookie only, as the page sets it)', () => {
    expect(access.socket({ ...OWNER }, true)).toBe(true)
    expect(access.socket({ cookie: `hub_token=${token}` }, false)).toBe(true)
    expect(access.socket({ cookie: `hub_token=${other}` }, false)).toBe(false)
    expect(access.socket({}, false)).toBe(false)
    expect(access.socket({ 'tailscale-user-login': ['james'], 'x-forwarded-for': ['100.1.1.1'] }, true)).toBe(true)
  })
  it('deskAllowed: the owner keeps the same-origin rule; a valid code bypasses it', () => {
    expect(access.desk(get(OWNER), true)).toBe(false)
    expect(access.desk(get({ ...OWNER, 'sec-fetch-site': 'same-origin' }), true)).toBe(true)
    expect(access.desk(get({ ...OWNER, 'sec-fetch-site': 'cross-site' }), true)).toBe(false)
    expect(access.desk(get({ authorization: `Bearer ${token}` }), false)).toBe(true)
    expect(access.desk(get({ authorization: `Bearer ${other}`, 'sec-fetch-site': 'same-origin' }), false)).toBe(false)
  })
})

// The Hub's order: pairing first, then the REAL createApi (host/CSRF gate + owner gate) with the desk routes on it.
function hub() {
  const db = openDb(':memory:')
  const rootPeer = (c: any) => c.req.header('x-test-root') === '1'
  const main = createApi(db, { rootPeer, paired: (c: any) => access.paired((n) => c.req.header(n)), stackCallers: { login: 'james', ips: ['100.1.1.1'] } })
  main.route('/', createDeskApi(createStore(db), { allowed: (c: any) => access.desk((n) => c.req.header(n), rootPeer(c)) }))
  main.get('/', (c) => c.text('web page'))
  const root = new Hono()
  root.route('/', createPairing({ db, token }))
  root.route('/', main)
  const req = (path: string, init: RequestInit & { headers?: H } = {}) => root.request(path, init)
  return { db, req }
}
const body = (extra: object = {}) => JSON.stringify({ connected: true, day: '2026-12-09', steps: 4321, sleep: { start: '2026-12-08T22:00:00Z', end: '2026-12-09T05:30:00Z', minutes: 450 }, ...extra })
const json = (h: H = {}, b: string = body()) => ({ method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: b })
const bearer = { authorization: `Bearer ${token}` }
const cookie = { cookie: `hub_token=${token}` }

describe('POST /api/health', () => {
  it('(e) a Brixo body makes a steps row and a sleep_sessions row, with a bearer code', async () => {
    const { db, req } = hub()
    const res = await req('/api/health', json(bearer))
    expect(res.status).toBe(200)
    expect(db.prepare('SELECT day, count FROM steps').all()).toEqual([{ day: '2026-12-09', count: 4321 }])
    expect(db.prepare('SELECT start, end, duration_s FROM sleep_sessions').all()).toEqual([{ start: '2026-12-08T22:00:00.000Z', end: '2026-12-09T05:30:00.000Z', duration_s: 27000 }])
  })
  it('F3: the cookie and the owner network path do NOT open it (401), saving nothing', async () => {
    const { db, req } = hub()
    expect((await req('/api/health', json({ ...cookie, 'sec-fetch-site': 'same-origin' }))).status).toBe(401)
    expect((await req('/api/health', json({ ...OWNER, 'x-test-root': '1' }))).status).toBe(401)
    expect(db.prepare('SELECT count(*) n FROM steps').get()).toEqual({ n: 0 })
  })
  it('F3: a Bearer post that is not application/json is 403 and saves nothing', async () => {
    const { db, req } = hub()
    const res = await req('/api/health', { method: 'POST', headers: { ...bearer, 'content-type': 'text/plain' }, body: body() })
    expect([res.status, await res.json()]).toEqual([403, { error: 'forbidden' }])
    expect((await req('/api/health', { method: 'POST', headers: bearer, body: body() })).status).toBe(403)
    expect(db.prepare('SELECT count(*) n FROM steps').get()).toEqual({ n: 0 })
  })
  it('a bad body is 400 and saves nothing', async () => {
    const { db, req } = hub()
    for (const b of ['not json', '[]', '{}', body({ steps: -5 }), body({ day: 'today' }), body({ sleep: { start: 'x', end: 'y', minutes: 1 } })]) {
      expect((await req('/api/health', json(bearer, b))).status).toBe(400)
    }
    expect(db.prepare('SELECT count(*) n FROM steps').get()).toEqual({ n: 0 })
    expect(db.prepare('SELECT count(*) n FROM sleep_sessions').get()).toEqual({ n: 0 })
  })
  it('a stranger, or a wrong code, gets 401 and saves nothing', async () => {
    const { db, req } = hub()
    expect((await req('/api/health', json())).status).toBe(401)
    expect((await req('/api/health', json({ authorization: `Bearer ${other}` }))).status).toBe(401)
    expect(db.prepare('SELECT count(*) n FROM steps').get()).toEqual({ n: 0 })
  })
  it('a body over 8 KB is 413', async () => {
    const { req } = hub()
    expect((await req('/api/health', json(bearer, body({ pad: 'x'.repeat(9000) })))).status).toBe(413)
  })
})

describe('?token= on the web root', () => {
  it('a valid token sets the cookie and redirects to /?desk=1', async () => {
    const { req } = hub()
    const res = await req(`/?token=${token}`)
    expect([res.status, res.headers.get('location')]).toEqual([302, '/?desk=1'])
    const cookie = res.headers.get('set-cookie')!
    for (const part of [`hub_token=${token}`, 'HttpOnly', 'Secure', 'SameSite=Strict', 'Max-Age=31536000', 'Path=/']) expect(cookie).toContain(part)
  })
  it('hand=1 (Hub Desk held in the hand) sets the same cookie and redirects to Life Hub', async () => {
    const { req } = hub()
    const res = await req(`/?hand=1&token=${token}`)
    expect([res.status, res.headers.get('location')]).toEqual([302, '/'])
    expect(res.headers.get('set-cookie')).toContain(`hub_token=${token}`)
  })
  it('a wrong token is 401; no token falls through to the web page; no other path reads ?token=', async () => {
    const { req } = hub()
    const bad = await req('/?token=nope')
    expect([bad.status, await bad.text()]).toEqual([401, 'unauthorized'])
    expect(await (await req('/')).text()).toBe('web page')
    const api = await req(`/api/desk/status?token=${token}`)
    expect(api.status).toBe(403)
    expect(api.headers.get('set-cookie')).toBeNull()
  })
})

describe('F1: the code unlocks the desk routes through the real createApi gates', () => {
  it('Bearer 200 on a desk route; nothing, a wrong code, 403', async () => {
    const { req } = hub()
    expect((await req('/api/desk/status', { headers: bearer })).status).toBe(200)
    expect((await req('/api/desk/status')).status).toBe(403)
    expect((await req('/api/desk/status', { headers: { authorization: `Bearer ${other}` } })).status).toBe(403)
  })
  it('paired Bearer: the desk chat loads and sends (not refused at the owner gate)', async () => {
    const { req } = hub()
    expect((await req('/api/chat?limit=50', { headers: bearer })).status).not.toBe(403)
    expect((await req('/api/chat/send', { method: 'POST', headers: { ...bearer, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'x' }) })).status).not.toBe(403)
  })
  it('Bearer on a Life Hub route that is not a desk route is 200 (3c: a paired phone is the owner\'s phone)', async () => {
    const { req } = hub()
    expect((await req('/api/game', { headers: bearer })).status).toBe(200)
    expect((await req('/api/today', { headers: bearer })).status).toBe(200)
    expect((await req('/api/tasks', { headers: { authorization: `Bearer ${other}` } })).status).toBe(403) // a wrong code is not paired
    expect((await req('/api/tasks', { headers: { 'x-forwarded-for': '100.1.1.1' } })).status).toBe(403) // forwarded, not the owner, no code
    expect((await req('/api/tasks', { headers: { ...OWNER, 'x-test-root': '1' } })).status).not.toBe(403) // the owner path still passes the gate
  })
  it('F3: the cookie opens the desk only from the Hub\'s own origin', async () => {
    const { req } = hub()
    expect((await req('/api/desk/status', { headers: cookie })).status).toBe(403)
    expect((await req('/api/desk/status', { headers: { ...cookie, 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
    expect((await req('/api/desk/status', { headers: { ...cookie, 'sec-fetch-site': 'same-origin' } })).status).toBe(200)
  })
})

describe('phone_last_seen', () => {
  const face = { 'x-brixo-client': 'face' }
  it('is written for a Bearer request that worked and names itself as the app', async () => {
    const { db, req } = hub()
    const seen = () => db.prepare("SELECT value FROM settings WHERE key = 'phone_last_seen'").get()
    await req('/', { headers: face })
    await req('/', { headers: bearer })
    expect(seen()).toBeUndefined()
    await req('/api/desk/status', { headers: { ...bearer, ...face } })
    expect(seen()).toBeDefined()
  })
  it('F1: not written when the answer is an error, nor for a cookie or the network', async () => {
    const { db, req } = hub()
    const seen = () => db.prepare("SELECT value FROM settings WHERE key = 'phone_last_seen'").get()
    await req('/api/pc', { headers: { ...bearer, ...face } }) // 403: its own stackAllowed check
    await req('/api/desk/status', { headers: { ...cookie, 'sec-fetch-site': 'same-origin', ...face } }) // 200, but by cookie
    await req('/api/desk/status', { headers: { ...OWNER, 'x-test-root': '1', 'sec-fetch-site': 'same-origin', ...face } })
    expect(seen()).toBeUndefined()
  })
})

describe('the setup listener (g)', () => {
  const rows = async () => []
  it('HUB_SETUP unset or not 1: no second listener', () => {
    expect(startSetup({ env: {}, token, rows })).toBeNull()
    expect(startSetup({ env: { HUB_SETUP: '0' }, token, rows })).toBeNull()
  })
  it('HUB_SETUP=1: serves on 127.0.0.1 and refuses a foreign Host', async () => {
    const log: string[] = []
    const server = startSetup({ env: { HUB_SETUP: '1', HUB_SETUP_PORT: String(29000 + Math.floor(Math.random() * 900)) }, token, rows, log: (l) => log.push(l), tailscale: async () => ({ state: 'missing', problem: 'p', fix: 'f' }) })!
    try {
      await new Promise((r) => server.once('listening', r))
      const { port, address } = server.address() as { port: number; address: string }
      expect(address).toBe('127.0.0.1')
      expect((await fetch(`http://127.0.0.1:${port}/setup`)).status).toBe(200)
      const foreign = await new Promise<number>((done) => http.get({ host: '127.0.0.1', port, path: '/setup', headers: { host: 'evil.example' } }, (r) => { r.resume(); done(r.statusCode ?? 0) })) // fetch cannot forge Host
      expect(foreign).toBe(403)
    } finally { server.close() }
  })
  it('F2: a process of another user, or an unknown peer, gets 403 and never sees the code', async () => {
    const run = async (peer: () => number | null) => {
      const server = startSetup({ env: { HUB_SETUP: '1', HUB_SETUP_PORT: String(29000 + Math.floor(Math.random() * 900)), APP_URL: 'https://x.example/' }, token, rows, peer, tailscale: async () => ({ state: 'ok', url: 'https://box.example.ts.net' }) })!
      try {
        await new Promise((r) => server.once('listening', r))
        const res = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/setup`)
        return [res.status, await res.text()] as const
      } finally { server.close() }
    }
    const own = await run(() => process.getuid!())
    expect(own[0]).toBe(200); expect(own[1]).toContain(token)
    for (const bad of [process.getuid! () + 1, null]) {
      const [status, text] = await run(() => bad)
      expect(status).toBe(403); expect(text).not.toContain(token)
    }
  })
  it('a busy port logs one line and does not throw', async () => {
    const blocker = createServer().listen(0, '127.0.0.1')
    await new Promise((r) => blocker.once('listening', r))
    const port = (blocker.address() as { port: number }).port
    const log: string[] = []
    const server = startSetup({ env: { HUB_SETUP: '1', HUB_SETUP_PORT: String(port) }, token, rows, log: (l) => log.push(l) })!
    await new Promise((r) => setTimeout(r, 200))
    expect(log).toEqual([`setup page off: port ${port} in use`])
    server.close(); blocker.close()
  })
})

describe('dataDirFor', () => {
  it('HUB_DATA wins, else the folder of HUB_DB', () => {
    expect(dataDirFor({ HUB_DATA: '/x/d' })).toBe('/x/d')
    expect(dataDirFor({ HUB_DB: '/x/y/hub.db' })).toBe('/x/y')
  })
  it('F5: a relative HUB_DATA or HUB_DB means relative to the hub folder, from any working folder', () => {
    const here = dataDirFor({ HUB_DATA: 'data' }), db = dataDirFor({ HUB_DB: 'data/hub.db' })
    const cwd = process.cwd()
    try {
      process.chdir(tmpdir())
      expect(dataDirFor({ HUB_DATA: 'data' })).toBe(here)
      expect(dataDirFor({ HUB_DB: 'data/hub.db' })).toBe(db)
      expect(dataDirFor({})).toBe(db)
    } finally { process.chdir(cwd) }
    expect(here).toBe(resolve(HUB_ROOT, 'data'))
    const d = mkdtempSync(join(tmpdir(), 'hub-dd-'))
    expect(dataDirFor({ HUB_DB: join(d, 'hub.db') })).toBe(d)
  })
})

describe('owner-only external writes: a paired phone cannot write calendar or Gmail', () => {
  const post = (h: H, b: object = {}) => ({ method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(b) })
  it('a paired Bearer gets 403 on /api/events, /api/cinema/booked and /api/mail/:id/draft', async () => {
    const { req } = hub()
    for (const path of ['/api/events', '/api/cinema/booked', '/api/mail/1/draft']) {
      const res = await req(path, post(bearer))
      expect([path, res.status, await res.json()]).toEqual([path, 403, { error: 'Hub only works from your own phone or PC.' }])
    }
  })
  it('a paired Bearer gets 403 running a stored mail_draft proposal; the same for cal_pick', async () => {
    const { db, req } = hub()
    for (const type of ['mail_draft', 'cal_pick']) {
      const id = Number(db.prepare('INSERT INTO proposals (action, label, created_at) VALUES (?, ?, ?)').run(JSON.stringify({ type }), 'x', '2026-12-18T00:00:00Z').lastInsertRowid)
      const res = await req(`/api/proposals/${id}/run`, post(bearer))
      expect([type, res.status, await res.json()]).toEqual([type, 403, { error: 'Hub only works from your own phone or PC.' }])
    }
  })
  it('a paired Bearer may run a harmless stored proposal (not 403)', async () => {
    const { db, req } = hub()
    const id = Number(db.prepare('INSERT INTO proposals (action, label, created_at) VALUES (?, ?, ?)').run(JSON.stringify({ type: 'task' }), 'x', '2026-12-18T00:00:00Z').lastInsertRowid)
    expect((await req(`/api/proposals/${id}/run`, post(bearer))).status).not.toBe(403)
  })
  it('ownerOnlyWrite: every external-write route true, reads and other writes false', () => {
    for (const [m, p] of [['POST', '/api/mail/sync'], ['POST', '/api/mail/1/draft'], ['POST', '/api/mail/1/relabel'], ['DELETE', '/api/mail/rules/2'], ['POST', '/api/events'], ['POST', '/api/events/'], ['POST', '/api/cinema/booked'], ['POST', '/api/russian/story'], ['PUT', '/api/russian/picture']]) {
      expect([m, p, ownerOnlyWrite(m, p)]).toEqual([m, p, true])
    }
    for (const [m, p] of [['GET', '/api/mail'], ['GET', '/api/events'], ['POST', '/api/chat/send'], ['POST', '/api/tasks'], ['POST', '/api/russian/review'], ['POST', '/api/proposals/7/skip'], ['POST', '/api/proposals/7/run']]) {
      expect([m, p, ownerOnlyWrite(m, p)]).toEqual([m, p, false])
    }
  })
  it('a paired Bearer gets 403 on mail relabel/sync and russian picture, 200 on whoami', async () => {
    const { req } = hub()
    for (const path of ['/api/mail/1/relabel', '/api/mail/sync', '/api/russian/picture']) {
      const res = await req(path, post(bearer))
      expect([path, res.status]).toEqual([path, 403])
    }
    expect((await req('/api/whoami', { headers: bearer })).status).toBe(200)
  })
  it('the local owner path (no x-forwarded-for, not paired) is not refused by the guard', async () => {
    const { req } = hub()
    expect((await req('/api/events', post({ 'x-test-root': '1' }))).status).not.toBe(403) // 400: no title, so the guard let it through
  })
})
