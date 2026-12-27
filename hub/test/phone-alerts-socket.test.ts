// The alert socket on one real server beside the voice relay and the laptop link, then the routes, the 503 and the doctor row.
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket, type ClientOptions } from 'ws'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { createDeskApi } from '../src/deskApi.js'
import { doctor, phoneAlertsRow } from '../src/doctor.js'
import { createLaptop, LINK_PATH } from '../src/laptop.js'
import { createPhoneAlerts } from '../src/phoneAlerts.js'
import { createStore } from '../src/store.js'
import { ALERTS_PATH, attachVoiceRelay } from '../src/voiceRelay.js'

const A = 'a'.repeat(32), B = 'b'.repeat(32)
const cleanup: (() => unknown)[] = []
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f() })
const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); expect(ok()).toBe(true) }

async function hub(o: { allowed?: () => boolean; beatMs?: number } = {}) {
  const db = openDb(':memory:'), store = createStore(db)
  const alerts = createPhoneAlerts({ db, store, ntfy: { push: async () => {} }, hasNtfy: false, appUrl: 'https://hub.test/', beatMs: o.beatMs })
  const server: Server = createServer()
  const laptop = createLaptop({ key: () => 'k', peerLocal: () => true, port: 8790, run: async () => '', settleMs: 0 })
  attachVoiceRelay(server, {}, { allowed: () => true })
  laptop.attach(server)
  alerts.attach(server, { allowed: o.allowed ?? (() => true) })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`
  cleanup.push(() => { laptop.close(); server.closeAllConnections(); server.close() })
  // Resolves with the refusing status, or 101 and the open socket.
  const dial = (device = A, opts: ClientOptions = { headers: { origin: `http://${host}` } }) => new Promise<{ status: number; ws: WebSocket; got: string[] }>((res, rej) => {
    const ws = new WebSocket(`ws://${host}${ALERTS_PATH}?device=${device}`, opts)
    const got: string[] = []
    cleanup.push(() => ws.terminate())
    ws.on('message', (raw) => got.push(String(raw)))
    ws.once('open', () => res({ status: 101, ws, got }))
    ws.once('unexpected-response', (_req, r) => { res({ status: r.statusCode!, ws, got }); ws.terminate() })
    ws.on('error', rej)
  })
  return { db, store, alerts, laptop, host, dial }
}
const claimed = async (o: Parameters<typeof hub>[0] = {}) => { const h = await hub(o); h.alerts.claim(A, 'Test phone'); return h }

describe('the alert socket', () => {
  it('refuses before the upgrade: 403, 401, 400, 409', async () => {
    const h = await claimed()
    expect((await h.dial(A, {})).status).toBe(403) // no Origin
    expect((await (await claimed({ allowed: () => false })).dial()).status).toBe(401)
    expect((await h.dial('nope')).status).toBe(400)
    expect((await h.dial(B)).status).toBe(409)
  })
  it('opens beside the other two sockets and leaves the laptop link working', async () => {
    const h = await claimed()
    const p = await h.dial()
    expect(p.status).toBe(101)
    await until(() => h.alerts.status().phone === 'online')
    const l = new WebSocket(`ws://${h.host}${LINK_PATH}`, { headers: { Authorization: 'Bearer k' } })
    cleanup.push(() => l.terminate())
    await until(() => h.laptop.online())
    await h.alerts.push({ message: 'Made-up.' })
    await until(() => p.got.length === 1)
  })
  it('a second socket closes the first', async () => {
    const h = await claimed()
    const first = await h.dial()
    const second = await h.dial()
    await until(() => first.ws.readyState === WebSocket.CLOSED)
    expect(second.ws.readyState).toBe(WebSocket.OPEN)
    expect(h.alerts.status().phone).toBe('online')
  })
  it('a claim by another device, and a release, close the socket at once', async () => {
    const h = await claimed()
    const a = await h.dial()
    h.alerts.claim(B, 'Other phone')
    await until(() => a.ws.readyState === WebSocket.CLOSED)
    const b = await h.dial(B)
    h.alerts.release(B)
    await until(() => b.ws.readyState === WebSocket.CLOSED)
  })
  it('beats with a ping and a text, and drops a silent client after two beats', async () => {
    const h = await claimed({ beatMs: 30 })
    const live = await h.dial()
    await until(() => live.got.filter((m) => m === '{"t":"beat"}').length >= 4)
    expect(live.ws.readyState).toBe(WebSocket.OPEN)
    const silent = await h.dial(A, { headers: { origin: `http://${h.host}` }, autoPong: false })
    await until(() => silent.ws.readyState === WebSocket.CLOSED)
    expect(silent.got).toEqual(['{"t":"beat"}'])
    expect(h.alerts.status().phone).toBe('offline')
  })
  it('hello records the battery exemption', async () => {
    const h = await claimed()
    const p = await h.dial()
    p.ws.send(JSON.stringify({ t: 'hello', exempt: false, build: 'x' }))
    await until(() => h.store.getSetting('alert_phone_exempt', '') === 'false')
  })
})

describe('the desk routes', () => {
  function app(allowed = true) {
    const db = openDb(':memory:'), store = createStore(db)
    const alerts = createPhoneAlerts({ db, store, ntfy: { push: async () => {} }, hasNtfy: false, appUrl: 'https://hub.test/' })
    const said: string[] = []
    const api = createApi(db, { rootPeer: () => true, telegramOut: () => false, appAlert: (t) => alerts.push({ message: t }).then(() => void said.push(t)), appAlertReady: () => alerts.ready() })
    api.route('/', createDeskApi(store, { allowed: () => allowed, alerts }))
    const post = async (path: string, body: unknown, type = 'application/json') => { const r = await api.request(path, { method: 'POST', headers: { 'content-type': type }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() } }
    const status = async (q = '') => (await api.request(`/api/desk/alerts/status${q}`)).json()
    const rows = () => (db.prepare('SELECT COUNT(*) AS n FROM phone_alerts').get() as { n: number }).n
    return { api, alerts, post, status, rows, said }
  }
  it('claim, status, test, release', async () => {
    const h = app()
    expect(await h.status()).toMatchObject({ phone: 'none', mine: false })
    expect(await h.post('/api/desk/alerts/claim', { device: A, name: 'Test phone' })).toEqual({ status: 200, body: { ok: true } })
    expect(await h.status(`?device=${A}`)).toMatchObject({ phone: 'offline', name: 'Test phone', mine: true })
    expect(await h.status(`?device=${B}`)).toMatchObject({ mine: false })
    expect((await h.post('/api/desk/alerts/test', { device: B, inS: 0 })).status).toBe(409)
    expect(await h.post('/api/desk/alerts/test', { device: A, inS: 0 })).toEqual({ status: 200, body: { ok: true } })
    expect(h.rows()).toBe(1)
    expect(await h.post('/api/desk/alerts/release', { device: B })).toEqual({ status: 200, body: { ok: true } })
    expect(await h.status(`?device=${A}`)).toMatchObject({ mine: true })
    await h.post('/api/desk/alerts/release', { device: A })
    expect(await h.status(`?device=${A}`)).toMatchObject({ phone: 'none', mine: false })
  })
  it('400 for a bad or missing device, name or inS', async () => {
    const h = app()
    for (const [path, body] of [
      ['claim', { device: 'x', name: 'n' }], ['claim', { device: A }], ['claim', { device: A, name: '' }], ['claim', { device: A, name: 'n'.repeat(41) }], ['claim', null],
      ['release', {}], ['test', { device: A }], ['test', { device: A, inS: 60 }], ['test', { inS: 0 }],
    ] as const) {
      const r = await h.post(`/api/desk/alerts/${path}`, body)
      expect([path, body, r.status, typeof r.body.error]).toEqual([path, body, 400, 'string'])
    }
    expect((await h.api.request('/api/desk/alerts/status?device=zz')).status).toBe(400)
  })
  it('the desk gate and the JSON content type rule cover them', async () => {
    expect((await app(false).post('/api/desk/alerts/claim', { device: A, name: 'n' })).status).toBe(403)
    const h = app()
    const r = await h.api.request('/api/desk/alerts/claim', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ device: A, name: 'n' }) })
    expect(r.ok).toBe(false)
    expect(h.alerts.ready()).toBe(false)
  })
  it('say answers 503 with no phone, and sends after a claim with no restart', async () => {
    const h = app()
    const say = () => h.post('/api/say', { text: 'Made-up news.', appOnly: true })
    expect((await say()).status).toBe(503)
    h.alerts.claim(A, 'Test phone')
    expect((await say()).status).toBe(200)
    expect(h.said).toEqual(['Made-up news.'])
  })
})

describe('doctor: Phone alerts', () => {
  const NOW = Date.parse('2026-12-01T12:00:00.000Z')
  const row = (set: Record<string, string>, env: Record<string, string> = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'alerts-doctor-'))
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
    const db = openDb(join(dir, 'hub.db')), store = createStore(db)
    for (const [k, v] of Object.entries(set)) store.setSetting(k, v)
    db.close()
    return { dir, row: phoneAlertsRow({ dataDir: dir, now: NOW, env }) }
  }
  const seen = (ago: number) => new Date(NOW - ago * 1000).toISOString()
  it('the four answers, in order', () => {
    expect(row({}).row).toMatchObject({ name: 'Phone alerts', status: 'pending', detail: 'Turn on Phone alerts in the app: Settings, This phone' })
    expect(row({ alert_phone: A, alert_phone_seen: seen(121), alert_phone_exempt: 'false' }).row).toMatchObject({ status: 'warn', detail: "Brixo's app is out of reach" })
    expect(row({ alert_phone: A }, { NTFY_TOPIC: 't' }).row).toMatchObject({ status: 'warn', detail: "Brixo's app is out of reach; ntfy is used" })
    expect(row({ alert_phone: A, alert_phone_seen: seen(10), alert_phone_exempt: 'false' }).row).toMatchObject({ status: 'warn', detail: 'Allow Brixo to run in the background' })
    expect(row({ alert_phone: A, alert_phone_seen: seen(10), alert_phone_exempt: 'true' }).row).toMatchObject({ status: 'ok', detail: 'The Brixo app gets them' })
  })
  it('is one of the doctor rows', async () => {
    const { dir } = row({})
    const rows = await doctor({ dataDir: dir, port: 1, env: {}, fetch: async () => { throw new Error('off') }, node: '24.0.0', exec: async () => ({ ok: true, stdout: '' }), tailscale: async () => ({ state: 'ok', url: 'https://hub.example.ts.net' }) })
    expect(rows.map((r) => r.name)).toContain('Phone alerts')
  })
})

describe('the clip and the spoken test', () => {
  const CLIP = Buffer.from('made-up ogg bytes')
  const LINE = 'This is Brixo. You can hear me in your headphones.'
  function app(o: { allowed?: boolean; say?: ((t: string) => Promise<Buffer | null>) | null } = {}) {
    const db = openDb(':memory:'), store = createStore(db), clock = { ms: Date.parse('2026-12-01T12:00:00.000Z') }
    const now = () => new Date(clock.ms).toISOString()
    const alerts = createPhoneAlerts({ db, store, ntfy: { push: async () => {} }, hasNtfy: false, appUrl: 'https://hub.test/', now })
    const said: string[] = []
    const say = o.say === undefined ? async (t: string) => { said.push(t); return CLIP } : o.say
    const api = createDeskApi(store, { allowed: () => o.allowed ?? true, alerts, ...(say ? { testSay: say } : {}) })
    const test = async (body: object) => { const r = await api.request('/api/desk/alerts/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() } }
    const rows = () => db.prepare('SELECT message, audio FROM phone_alerts').all() as { message: string; audio: Uint8Array | null }[]
    const tickClips = () => { alerts.claim(A, 'Test phone'); store.setSetting('alert_phone_clips', 'true') }
    return { api, alerts, store, clock, now, test, rows, said, tickClips }
  }
  const get = (h: ReturnType<typeof app>, q: string) => h.api.request(`/api/desk/alerts/clip${q}`)

  it('serves the same bytes once claimed; 400, 409, 404', async () => {
    const h = app()
    h.tickClips()
    await h.alerts.push({ message: 'Made-up.', audio: CLIP })
    await h.alerts.push({ message: 'Made-up text.' })
    const r = await get(h, `?id=1&device=${A}`)
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('audio/ogg')
    expect(r.headers.get('cache-control')).toBe('no-store')
    expect(Buffer.from(await r.arrayBuffer())).toEqual(CLIP)
    for (const q of ['', `?device=${A}`, `?id=x&device=${A}`, `?id=0&device=${A}`, `?id=-1&device=${A}`, '?id=1', '?id=1&device=zz']) expect([q, (await get(h, q)).status]).toEqual([q, 400])
    expect((await get(h, `?id=1&device=${B}`)).status).toBe(409)
    expect((await get(h, `?id=2&device=${A}`)).status).toBe(404) // a text row
    expect((await get(h, `?id=9&device=${A}`)).status).toBe(404)
    h.clock.ms += 3_601_000
    await h.alerts.tick(h.now())
    expect((await get(h, `?id=1&device=${A}`)).status).toBe(404)
  })
  it('the clip is behind the desk gate', async () => {
    const h = app({ allowed: false })
    h.tickClips()
    await h.alerts.push({ message: 'Made-up.', audio: CLIP })
    expect((await get(h, `?id=1&device=${A}`)).ok).toBe(false)
  })
  it('spoken test: speaks the fixed line and sends it with the clip', async () => {
    const h = app()
    h.tickClips()
    expect(await h.test({ device: A, inS: 0, spoken: true })).toEqual({ status: 200, body: { ok: true } })
    expect(h.said).toEqual([LINE])
    expect(h.rows().map((r) => [r.message, Buffer.from(r.audio!)])).toEqual([[LINE, CLIP]])
  })
  it('spoken test: no headphones ticked = 409 and no speech', async () => {
    const h = app()
    h.alerts.claim(A, 'Test phone')
    expect(await h.test({ device: A, inS: 0, spoken: true })).toEqual({ status: 409, body: { error: 'no headphones ticked' } })
    expect(h.said).toEqual([])
    expect(h.rows()).toEqual([])
  })
  it('spoken test: unticked while the speech is made = 409, nothing sent', async () => {
    const h = app({ say: async () => { h.store.setSetting('alert_phone_clips', 'false'); return CLIP } })
    h.tickClips()
    expect(await h.test({ device: A, inS: 0, spoken: true })).toEqual({ status: 409, body: { error: 'no headphones ticked' } })
    expect(h.rows()).toEqual([])
  })
  it('spoken test: no voice = 503, and only now', async () => {
    for (const say of [null, async () => null, async () => { throw new Error('tts 500') }]) {
      const h = app({ say })
      h.tickClips()
      expect(await h.test({ device: A, inS: 0, spoken: true })).toEqual({ status: 503, body: { error: 'no voice' } })
      expect(h.rows()).toEqual([])
    }
    const h = app()
    h.tickClips()
    expect((await h.test({ device: A, inS: 300, spoken: true })).status).toBe(400)
    expect((await h.test({ device: B, inS: 0, spoken: true })).status).toBe(409)
    expect(h.said).toEqual([])
  })
})
