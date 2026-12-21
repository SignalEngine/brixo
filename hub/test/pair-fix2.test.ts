import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { createApi } from '../src/api.js'
import { createDeskApi } from '../src/deskApi.js'
import { doctor } from '../src/doctor.js'
import { openDb } from '../src/db.js'
import { createAccess, createPairing, startSetup } from '../src/pairing.js'
import { parseHealth, saveHealth } from '../src/pairHealth.js'
import { createStore } from '../src/store.js'
import { tailscale, type Run } from '../src/tailscaleState.js'

const token = 'a'.repeat(64)
const access = createAccess(token, () => false)
const TAILNET_SUFFIX = '.ts.net'
const FRESH = 'http://fresh-box.example' + TAILNET_SUFFIX

// G1: the real createApi with the production owner gate, reached by a host name that is not APP_URL.
function hub() {
  const db = openDb(':memory:')
  const rootPeer = () => false
  const main = createApi(db, { rootPeer, paired: (c: any) => access.paired((n) => c.req.header(n)) })
  main.route('/', createDeskApi(createStore(db), { allowed: (c: any) => access.desk((n) => c.req.header(n), rootPeer()) }))
  const root = new Hono()
  root.route('/', createPairing({ db, token }))
  root.route('/', main)
  return (path: string, headers: Record<string, string> = {}) => root.request(`${FRESH}${path}`, { headers })
}
describe('G1: a paired request passes the host check', () => {
  it('Bearer and a same-origin cookie are 200 on a host that is not APP_URL; a cookie alone and no code are 403', async () => {
    const req = hub()
    expect((await req('/api/desk/status', { authorization: `Bearer ${token}` })).status).toBe(200)
    expect((await req('/api/desk/status', { cookie: `hub_token=${token}`, 'sec-fetch-site': 'same-origin' })).status).toBe(200)
    expect((await req('/api/desk/status', { cookie: `hub_token=${token}` })).status).toBe(403)
    expect((await req('/api/desk/status')).status).toBe(403)
  })
  it('a foreign host with a wrong code stays 403', async () => {
    expect((await hub()('/api/desk/status', { authorization: `Bearer ${'b'.repeat(64)}` })).status).toBe(403)
  })
})

// G2
const staged = JSON.stringify([{ stage: 'deep', start: '2026-12-08T23:00:00.000Z', end: '2026-12-09T00:00:00.000Z' }])
const phone = (start: string) => ({ connected: true, day: '2026-12-09', steps: null, sleep: { start, end: '2026-12-09T05:30:00.000Z', minutes: Math.round((Date.parse('2026-12-09T05:30:00Z') - Date.parse(start)) / 60_000) } })
describe('G2: the phone summary never replaces a staged night', () => {
  for (const start of ['2026-12-08T22:00:00.000Z', '2026-12-08T22:05:00.000Z']) {
    it(`phone start ${start.slice(11, 16)} leaves the staged row and adds none`, () => {
      const db = openDb(':memory:')
      db.prepare('INSERT INTO sleep_sessions (start, end, duration_s, stages) VALUES (?, ?, ?, ?)').run('2026-12-08T22:00:00.000Z', '2026-12-09T05:30:00.000Z', 27000, staged)
      saveHealth(db, phone(start), '2026-12-09T06:00:00.000Z')
      expect(db.prepare('SELECT start, end, stages FROM sleep_sessions').all()).toEqual([{ start: '2026-12-08T22:00:00.000Z', end: '2026-12-09T05:30:00.000Z', stages: staged }])
    })
  }
  it('with no staged night the phone night is still saved', () => {
    const db = openDb(':memory:')
    saveHealth(db, phone('2026-12-08T22:00:00.000Z'), '2026-12-09T06:00:00.000Z')
    expect(db.prepare('SELECT count(*) n FROM sleep_sessions').get()).toEqual({ n: 1 })
  })
})

// G4
describe('G4: impossible sleep timestamps', () => {
  const sleep = (start: string, end: string, minutes: number) => ({ connected: true, day: '2026-12-09', sleep: { start, end, minutes } })
  it('refuses a day that does not exist and out-of-range clock parts', () => {
    expect(parseHealth(sleep('2026-02-30T22:00:00Z', '2026-03-03T05:30:00Z', 450))).toBeNull()
    expect(parseHealth(sleep('2026-12-08T25:00:00Z', '2026-12-09T05:00:00Z', 420))).toBeNull()
    expect(parseHealth(sleep('2026-12-08T22:60:00Z', '2026-12-09T05:00:00Z', 420))).toBeNull()
    expect(parseHealth(sleep('2026-12-08T22:00:00+15:00', '2026-12-09T05:00:00+15:00', 420))).toBeNull()
    expect(parseHealth(sleep('2026-12-08T22:00:00+05:60', '2026-12-09T05:00:00+05:60', 420))).toBeNull()
    expect(parseHealth(sleep('2026-12-08T22:00:00+14:00', '2026-12-09T05:00:00+14:00', 420))).not.toBeNull()
  })
  it('accepts a fraction of any length', () => {
    expect(parseHealth(sleep('2026-12-08T22:00:00.1234Z', '2026-12-09T05:00:00Z', 420))).not.toBeNull()
  })
})

// G5
const NAME = `pc.tailnet-example${TAILNET_SUFFIX}`
const status = JSON.stringify({ BackendState: 'Running', Self: { DNSName: `${NAME}.` }, CertDomains: [NAME] })
const fake = (serve: object): Run => async (_b, args) => ({ ok: true, stdout: args[0] === 'status' ? status : args[1] === 'status' ? JSON.stringify(serve) : '' })
const proxy = (port: number) => ({ Handlers: { '/': { Proxy: 'http://127.0.0.1:8790' } }, port })
describe('G5: tailscale scans every listener', () => {
  it('HTTP 80 then HTTPS 8443 is ok with the 8443 URL', async () => {
    const serve = { TCP: { 80: { HTTP: true }, 8443: { HTTPS: true } }, Web: { [`${NAME}:80`]: proxy(80), [`${NAME}:8443`]: proxy(8443) } }
    expect(await tailscale(8790, fake(serve), 'linux')).toEqual({ state: 'ok', url: `https://${NAME}:8443` })
  })
  it('prefers 443, else the lowest HTTPS port', async () => {
    const two = { TCP: { 10000: { HTTPS: true }, 8443: { HTTPS: true }, 443: { HTTPS: true } }, Web: { [`${NAME}:10000`]: proxy(1), [`${NAME}:8443`]: proxy(1), [`${NAME}:443`]: proxy(1) } }
    expect(await tailscale(8790, fake(two), 'linux')).toEqual({ state: 'ok', url: `https://${NAME}` })
    const low = { TCP: { 10000: { HTTPS: true }, 8443: { HTTPS: true } }, Web: { [`${NAME}:10000`]: proxy(1), [`${NAME}:8443`]: proxy(1) } }
    expect(await tailscale(8790, fake(low), 'linux')).toEqual({ state: 'ok', url: `https://${NAME}:8443` })
  })
  it('only HTTP listeners: still serveOff', async () => {
    const serve = { TCP: { 80: { HTTP: true } }, Web: { [`${NAME}:80`]: proxy(80) } }
    expect(await tailscale(8790, fake(serve), 'linux')).toMatchObject({ state: 'serveOff' })
  })
})

// G8
describe('G8: the Hub row checks the page is the Hub', () => {
  const run = async (html: string, type = 'text/html') => {
    const dir = mkdtempSync(join(tmpdir(), 'hub-g8-'))
    writeFileSync(join(dir, 'token'), token)
    const f = (async (u: string | URL | Request) => (String(u) === 'http://127.0.0.1:1/' ? new Response(html, { headers: { 'content-type': type } }) : new Response('{}'))) as typeof fetch
    const rows = await doctor({ dataDir: dir, port: 1, env: {}, fetch: f, tailscale: async () => ({ state: 'missing', problem: 'p', fix: 'f' }), node: '24.1.0', exec: async () => ({ ok: true, stdout: '' }) })
    return rows.find((r) => r.name === 'Hub')!
  }
  it('Life Hub title is ok; any other HTML page fails with the identity message', async () => {
    expect((await run('<html><head><title>Life Hub</title></head></html>')).status).toBe('ok')
    expect(await run('<html><title>Other</title></html>')).toMatchObject({ status: 'fail', detail: 'port 1 answered, but not with the Hub page' })
  })
})

// G6
describe('G6: the setup peer check fails closed on Linux', () => {
  it.skipIf(process.platform !== 'linux')('a peer lookup that throws is 403 and never shows the code', async () => {
    const server = startSetup({ env: { HUB_SETUP: '1', HUB_SETUP_PORT: String(29900 + Math.floor(Math.random() * 90)) }, token, rows: async () => [], peer: () => { throw new Error('no /proc') }, tailscale: async () => ({ state: 'ok', url: 'https://x' + TAILNET_SUFFIX }) })!
    try {
      await new Promise((r) => server.once('listening', r))
      const res = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/setup`)
      expect([res.status, (await res.text()).includes(token)]).toEqual([403, false])
    } finally { server.close() }
  })
})
