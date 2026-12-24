import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { PassThrough } from 'node:stream'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { openDb } from '../src/db.js'
import { createAnnounce } from '../src/announce.js'
import { createDeskFirst, deskFirstTick } from '../src/deskFirst.js'
import type { NtfyPush } from '../src/ntfy.js'
import { createPhoneAlerts, SPOKEN_TEST } from '../src/phoneAlerts.js'
import { createStore } from '../src/store.js'
import { ALERTS_PATH } from '../src/voiceRelay.js'

const T0 = Date.parse('2026-12-01T12:00:00.000Z')
const A = 'a'.repeat(32)
const PUSH: NtfyPush = { message: 'Made-up alert one.', click: 'https://hub.test/?lily=1' }
const cleanup: (() => unknown)[] = []
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f() })
const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); expect(ok()).toBe(true) }
const quiet = () => new Promise((r) => setTimeout(r, 30))

type Msg = { t: string; id?: number; at?: number; message?: string; title?: string; path?: string | null; clip?: boolean }
function mk(o: { hasNtfy?: boolean; db?: ReturnType<typeof openDb>; clock?: { ms: number } } = {}) {
  const db = o.db ?? openDb(':memory:'), store = createStore(db), clock = o.clock ?? { ms: T0 }
  const sent: NtfyPush[] = []
  const fail: string[] = []
  const ntfy = { push: vi.fn(async (p: NtfyPush) => { const e = fail.shift(); if (e) throw new Error(e); sent.push(p) }) }
  const now = () => new Date(clock.ms).toISOString()
  const alerts = createPhoneAlerts({ db, store, ntfy, hasNtfy: o.hasNtfy ?? true, appUrl: 'https://hub.test/', now })
  const later = (s: number) => { clock.ms += s * 1000 }
  const tick = () => alerts.tick(now())
  const rows = () => db.prepare('SELECT * FROM phone_alerts ORDER BY id').all() as Record<string, any>[]
  return { db, store, clock, alerts, ntfy, sent, fail, now, later, tick, rows }
}
type Hub = ReturnType<typeof mk>
async function connect(h: Hub, device = A) {
  const server: Server = createServer()
  h.alerts.attach(server, { allowed: () => true })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`
  const ws = new WebSocket(`ws://${host}${ALERTS_PATH}?device=${device}`, { headers: { origin: `http://${host}` } })
  const got: Msg[] = []
  ws.on('message', (raw) => { const m = JSON.parse(String(raw)) as Msg; if (m.t !== 'beat') got.push(m) })
  ws.on('error', () => {})
  await new Promise<void>((res, rej) => { ws.once('open', () => res()); ws.once('error', rej) })
  await until(() => h.alerts.status().phone === 'online')
  const stop = async () => { ws.terminate(); server.closeAllConnections(); server.close(); await until(() => h.alerts.status().phone !== 'online') }
  cleanup.push(stop)
  const say = (m: object) => ws.send(JSON.stringify(m))
  return { ws, got, say, stop, alerts: () => got.filter((m) => m.t === 'alert') }
}
const claimed = (o: Parameters<typeof mk>[0] = {}) => { const h = mk(o); h.alerts.claim(A, 'Test phone'); return h }

describe('who gets the alert', () => {
  it('no app phone: ntfy as today, and its refusal passes through', async () => {
    const h = mk()
    await h.alerts.push(PUSH)
    expect(h.sent).toEqual([PUSH])
    h.fail.push('ntfy 500')
    await expect(h.alerts.push(PUSH)).rejects.toThrow('ntfy 500')
    expect(h.rows()).toEqual([])
  })
  it('a spoken clip with ntfy set up goes to ntfy, never the outbox', async () => {
    const h = claimed()
    const clip = { message: 'x', audio: Buffer.from('a') }
    await h.alerts.push(clip)
    expect(h.sent).toEqual([clip])
    expect(h.rows()).toEqual([])
  })
  it('ready: an app phone or ntfy, read on every call', () => {
    const h = mk({ hasNtfy: false })
    expect(h.alerts.ready()).toBe(false)
    h.alerts.claim(A, 'Test phone')
    expect(h.alerts.ready()).toBe(true)
    expect(mk().alerts.ready()).toBe(true)
  })
})

describe('delivery to the app', () => {
  it('online: got, show, ack, and ntfy is never called', async () => {
    const h = claimed()
    const p = await connect(h)
    await h.alerts.push({ ...PUSH, title: 'Life Hub' })
    await until(() => p.alerts().length === 1)
    expect(p.alerts()[0]).toEqual({ t: 'alert', id: 1, at: T0, message: PUSH.message, title: 'Life Hub', path: '/?lily=1' })
    h.later(2)
    p.say({ t: 'got', id: 1 })
    await until(() => p.got.some((m) => m.t === 'show' && m.id === 1))
    p.say({ t: 'ack', id: 1, state: { screenOn: false, doze: true, exempt: true, delayMs: 2000, notify: true, extra: 'no', } })
    await until(() => h.rows()[0]!.acked_at !== null)
    expect(h.rows()[0]).toMatchObject({ via: 'app', sent_at: T0, granted_at: T0 + 2000, acked_at: T0 + 2000 })
    expect(JSON.parse(h.rows()[0]!.phone_state)).toEqual({ screenOn: false, doze: true, exempt: true, delayMs: 2000, notify: true })
    expect(h.store.getSetting('alert_phone_exempt', '')).toBe('true')
    h.later(600); await h.tick()
    expect(h.ntfy.push).not.toHaveBeenCalled()
  })
  it('a repeat got keeps the first time and gets show again', async () => {
    const h = claimed()
    const p = await connect(h)
    await h.alerts.push(PUSH)
    p.say({ t: 'got', id: 1 })
    await until(() => h.rows()[0]!.granted_at === T0)
    h.later(10); p.say({ t: 'got', id: 1 })
    await until(() => p.got.filter((m) => m.t === 'show').length === 2)
    expect(h.rows()[0]!.granted_at).toBe(T0)
  })
  it('a path only for a link on the Hub itself', async () => {
    const h = claimed()
    const p = await connect(h)
    await h.alerts.push({ message: 'a', click: 'https://evil.test/x' })
    await h.alerts.push({ message: 'b' })
    await h.alerts.push({ message: 'c', click: 'https://hub.test/?tile=russian&round=1' })
    await until(() => p.alerts().length === 3)
    expect(p.alerts().map((m) => m.path)).toEqual([null, null, '/?tile=russian&round=1'])
  })
  it('bad JSON and a wrong id are ignored', async () => {
    const h = claimed()
    const p = await connect(h)
    p.ws.send('not json'); p.ws.send('null'); p.say({ t: 'got', id: 'x' }); p.say({ t: 'got', id: 99 })
    await until(() => p.got.some((m) => m.t === 'drop' && m.id === 99))
    expect(p.got).toEqual([{ t: 'drop', id: 99 }])
  })
})

describe('the ntfy fallback', () => {
  it('offline: nothing at 59 s, ntfy once after 60 s', async () => {
    const h = claimed()
    await h.alerts.push(PUSH)
    h.later(59); await h.tick()
    expect(h.sent).toEqual([])
    h.later(1); await h.tick()
    expect(h.sent).toEqual([PUSH])
    h.later(3600); await h.tick()
    expect(h.sent).toHaveLength(1)
    expect(h.rows()[0]).toMatchObject({ via: 'ntfy', fallback_tried_at: T0 + 60_000 })
  })
  it('a test that falls back says it came through ntfy', async () => {
    const h = claimed()
    h.alerts.test(0)
    h.later(60); await h.tick()
    expect(h.sent).toEqual([{ message: 'The Brixo app did not answer. This test came through ntfy.' }])
  })
  it('a got after the fallback is dropped', async () => {
    const h = claimed()
    await h.alerts.push(PUSH)
    h.later(61); await h.tick()
    const p = await connect(h)
    p.say({ t: 'got', id: 1 })
    await until(() => p.got.some((m) => m.t === 'drop' && m.id === 1))
    expect(p.alerts()).toEqual([])
  })
  it('show but no ack: the fallback comes 60 s after the show', async () => {
    const h = claimed()
    const p = await connect(h)
    await h.alerts.push(PUSH)
    h.later(30); p.say({ t: 'got', id: 1 })
    await until(() => h.rows()[0]!.granted_at !== null)
    h.later(59); await h.tick()
    expect(h.sent).toEqual([])
    h.later(1); await h.tick()
    expect(h.sent).toHaveLength(1)
  })
  it('ntfy refuses: the next try is 5 min later', async () => {
    const h = claimed()
    await h.alerts.push(PUSH)
    h.fail.push('ntfy 500')
    h.later(60); await h.tick()
    expect(h.rows()[0]!.via).toBeNull()
    h.later(299); await h.tick()
    expect(h.ntfy.push).toHaveBeenCalledTimes(1)
    h.later(1); await h.tick()
    expect(h.sent).toEqual([PUSH])
  })
  it('a phone that connects while ntfy is sending: a shown alert is not sent again, and a failed one goes to the phone', async () => {
    const h = claimed(), gate: (() => void)[] = []
    h.ntfy.push.mockImplementation((n) => new Promise((ok, no) => gate.push(() => { if (n.message === 'one') no(new Error('ntfy 500')); else { h.sent.push(n); ok() } })))
    await h.alerts.push({ message: 'one' }); await h.alerts.push({ message: 'two' })
    h.later(60)
    const ticking = h.tick()
    await until(() => gate.length === 1)
    const p = await connect(h)
    await until(() => p.alerts().length === 1)
    p.say({ t: 'got', id: 2 })
    await until(() => p.got.some((m) => m.t === 'show' && m.id === 2))
    gate[0]!()
    await ticking
    expect(h.sent).toEqual([])
    await until(() => p.alerts().length === 2)
    expect(p.alerts()[1]!.message).toBe('one')
  }, 2000)
  it('ntfy 429 counts as sent', async () => {
    const h = claimed()
    await h.alerts.push(PUSH)
    h.fail.push('ntfy 429')
    h.later(60); await h.tick()
    expect(h.rows()[0]!.via).toBe('ntfy')
  })
  it('an ack after the fallback is kept, and nothing is replayed', async () => {
    const h = claimed()
    await h.alerts.push(PUSH)
    h.later(61); await h.tick()
    const p = await connect(h)
    p.say({ t: 'ack', id: 1, state: { delayMs: 61000, screenOn: 'yes' } })
    await until(() => h.rows()[0]!.acked_at !== null)
    expect(h.rows()[0]!.via).toBe('ntfy')
    expect(JSON.parse(h.rows()[0]!.phone_state)).toEqual({ delayMs: 61000 })
    expect(p.alerts()).toEqual([])
  })
  it('notify false is not an ack: ntfy sends it', async () => {
    const h = claimed()
    const p = await connect(h)
    await h.alerts.push(PUSH)
    p.say({ t: 'got', id: 1 }); p.say({ t: 'ack', id: 1, state: { notify: false, exempt: false } })
    await until(() => h.store.getSetting('alert_phone_exempt', '') === 'false')
    expect(h.rows()[0]).toMatchObject({ via: null, acked_at: null })
    h.later(60); await h.tick()
    expect(h.sent).toHaveLength(1)
  })
  it('two ticks at once send one fallback', async () => {
    const h = claimed()
    await h.alerts.push(PUSH)
    h.later(60)
    await Promise.all([h.tick(), h.tick()])
    expect(h.ntfy.push).toHaveBeenCalledTimes(1)
  })
  it('without ntfy a row stays open and is sent again on each connect until it expires', async () => {
    const h = claimed({ hasNtfy: false })
    await h.alerts.push(PUSH)
    h.later(3600); await h.tick()
    for (let i = 0; i < 2; i++) { const p = await connect(h); await until(() => p.alerts().length === 1); await p.stop() }
    expect(h.ntfy.push).not.toHaveBeenCalled()
    h.later(12 * 3600); await h.tick()
    expect(h.rows()[0]!.via).toBe('expired')
  })
})

describe('a refused upgrade', () => {
  it('a reset of the refused connection does not throw', () => {
    const h = claimed(), server = new EventEmitter(), sock = new PassThrough()
    h.alerts.attach(server, { allowed: () => true })
    server.emit('upgrade', { url: `${ALERTS_PATH}?device=${A}`, headers: { host: 'hub.test' } }, sock, Buffer.alloc(0))
    expect(String(sock.read())).toContain('403 Forbidden')
    expect(() => sock.emit('error', new Error('read ECONNRESET'))).not.toThrow()
  })
})

describe('replay, expiry and restarts', () => {
  it('a connect replays the open rows once, oldest first', async () => {
    const h = claimed()
    for (const message of ['one', 'two', 'three']) await h.alerts.push({ message })
    const p = await connect(h)
    await until(() => p.alerts().length === 3)
    await quiet()
    expect(p.alerts().map((m) => m.message)).toEqual(['one', 'two', 'three'])
  })
  it('25 open rows: the newest 20, then "And 5 more in the chat"', async () => {
    const h = claimed()
    for (let i = 1; i <= 25; i++) await h.alerts.push({ message: `n${i}` })
    const p = await connect(h)
    await until(() => p.alerts().length === 21)
    expect(p.alerts()[0]!.message).toBe('n6')
    expect(p.alerts()[19]!.message).toBe('n25')
    expect(p.alerts()[20]).toMatchObject({ title: 'Brixo', message: 'And 5 more in the chat', path: '/?lily=1' })
    expect(h.rows().filter((r) => r.via === 'expired')).toHaveLength(5)
  })
  it('a reconnect with a full list keeps the 20 newest and one summary with the whole count', async () => {
    const h = claimed({ hasNtfy: false })
    for (let i = 1; i <= 25; i++) await h.alerts.push({ message: `n${i}` })
    for (let i = 0; i < 3; i++) { const p = await connect(h); await until(() => p.alerts().length === 21); await p.stop() }
    await h.alerts.push({ message: 'n26' })
    const p = await connect(h)
    await until(() => p.alerts().length === 21)
    await quiet()
    expect(p.alerts().map((m) => m.message)).toEqual([...Array.from({ length: 20 }, (_, i) => `n${i + 7}`), 'And 6 more in the chat'])
  })
  it('12 h old is expired, not sent; 14 days old is deleted', async () => {
    const h = claimed({ hasNtfy: false })
    await h.alerts.push(PUSH)
    h.later(12 * 3600)
    const p = await connect(h)
    await quiet()
    expect(p.alerts()).toEqual([])
    expect(h.rows()[0]!.via).toBe('expired')
    h.later(14 * 86400); await h.tick()
    expect(h.rows()).toEqual([])
  })
  it('a new instance on the same database keeps the open rows', async () => {
    const h = claimed()
    await h.alerts.push(PUSH)
    const again = mk({ db: h.db, clock: h.clock })
    again.later(60); await again.tick()
    expect(again.sent).toEqual([PUSH])
  })
})

describe('the phone that gets them', () => {
  it('release: only the claimed phone, then ntfy again', async () => {
    const h = claimed()
    h.alerts.release('b'.repeat(32))
    expect(h.alerts.status().name).toBe('Test phone')
    h.alerts.release(A)
    expect(h.alerts.status()).toMatchObject({ phone: 'none', name: '' })
    await h.alerts.push(PUSH)
    expect(h.sent).toEqual([PUSH])
  })
  it('status counts the last 24 hours', async () => {
    const h = claimed()
    const p = await connect(h)
    await h.alerts.push(PUSH)
    h.later(7); p.say({ t: 'ack', id: 1, state: {} })
    await until(() => h.rows()[0]!.acked_at !== null)
    await p.stop()
    await h.alerts.push(PUSH)
    expect(h.alerts.status()).toEqual({ phone: 'offline', name: 'Test phone', lastAckAt: new Date(T0 + 7000).toISOString(), last24h: { app: 1, ntfy: 0, expired: 0, open: 1, slowestAckS: 7 } })
  })
  it('a test: now, or in 5 minutes with one timer at a time', async () => {
    const h = claimed()
    vi.useFakeTimers()
    try {
      h.alerts.test(0); h.alerts.test(300); h.alerts.test(300)
      expect(h.rows().map((r) => r.message)).toEqual(['Test alert from Brixo. It works.'])
      await vi.advanceTimersByTimeAsync(300_000)
      expect(h.rows()).toHaveLength(2)
    } finally { vi.useRealTimers() }
  })
  it('log lines never carry the text', async () => {
    const log = vi.spyOn(console, 'log'), err = vi.spyOn(console, 'error')
    const h = claimed()
    await h.alerts.push(PUSH)
    h.fail.push('ntfy 500'); h.later(60); await h.tick(); h.later(300); await h.tick()
    const lines = JSON.stringify([...log.mock.calls, ...err.mock.calls])
    expect(lines).toContain('phone alert 1')
    expect(lines).not.toContain('Made-up')
    log.mockRestore(); err.mockRestore()
  })
})

describe('desk first over the new phone', () => {
  it('a note not seen at the desk reaches the app once', async () => {
    const h = claimed()
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(T0)
    try {
      h.store.setSetting('desk_last_seen', new Date().toISOString())
      const ntfy = createDeskFirst({ store: h.store, ntfy: h.alerts, bubblesOn: () => true })
      await ntfy.push(PUSH)
      expect(h.rows()).toEqual([])
      vi.setSystemTime(T0 + 2 * 60_000); h.clock.ms = T0 + 2 * 60_000
      await deskFirstTick(h.store, new Date().toISOString(), h.alerts)
      await deskFirstTick(h.store, new Date().toISOString(), h.alerts)
    } finally { vi.useRealTimers() }
    const p = await connect(h)
    await until(() => p.alerts().length === 1)
    await quiet()
    expect(p.alerts()).toHaveLength(1)
  })
})

const CLIP = Buffer.from('made-up ogg bytes')
const SPOKEN: NtfyPush = { message: 'Made-up spoken alert.', audio: CLIP }
// A claimed phone that said it has headphones ticked.
async function ticked(o: Parameters<typeof mk>[0] = {}) {
  const h = claimed(o), p = await connect(h)
  p.say({ t: 'hello', exempt: true, clips: true })
  await until(() => h.alerts.clips())
  return { h, p }
}
const clipRow = (h: Hub, i = 0) => h.rows()[i]!

describe('spoken alerts in the app', () => {
  it('clips off and ntfy set up: ntfy with the audio, no row', async () => {
    const h = claimed(), p = await connect(h)
    p.say({ t: 'hello', exempt: true, clips: false })
    await until(() => h.store.getSetting('alert_phone_clips', '') === 'false')
    await h.alerts.push(SPOKEN)
    expect(h.sent).toEqual([SPOKEN])
    expect(h.rows()).toEqual([])
  })
  it('clips off and no ntfy: the outbox as text', async () => {
    const h = claimed({ hasNtfy: false }), p = await connect(h)
    await h.alerts.push(SPOKEN)
    await until(() => p.alerts().length === 1)
    expect(p.alerts()[0]).not.toHaveProperty('clip')
    expect(clipRow(h)).toMatchObject({ audio: null, clip_result: null })
  })
  it('clips on: a row with the clip, clip: true on the wire, ntfy not called; a text alert carries no clip', async () => {
    const { h, p } = await ticked()
    await h.alerts.push(SPOKEN)
    await h.alerts.push(PUSH)
    await until(() => p.alerts().length === 2)
    expect(p.alerts()[0]!.clip).toBe(true)
    expect(p.alerts()[1]).not.toHaveProperty('clip')
    expect(h.ntfy.push).not.toHaveBeenCalled()
    expect(Buffer.from(clipRow(h).audio)).toEqual(CLIP)
    expect(clipRow(h).clip_result).toBe('')
    expect(clipRow(h, 1).clip_result).toBeNull()
    expect(h.alerts.clip(1)).toEqual(CLIP)
    expect(h.alerts.clip(2)).toBeNull()
  })
  it("an old app's hello sets false; a claim by another phone and a release clear it", async () => {
    const { h, p } = await ticked()
    h.alerts.claim(A, 'Test phone')
    expect(h.alerts.clips()).toBe(true)
    p.say({ t: 'hello', exempt: true })
    await until(() => !h.alerts.clips())
    expect(h.store.getSetting('alert_phone_clips', '')).toBe('false')
    for (const change of [() => h.alerts.claim('b'.repeat(32), 'Other phone'), () => h.alerts.release('b'.repeat(32))]) {
      h.store.setSetting('alert_phone_clips', 'true')
      change()
      expect(h.store.getSetting('alert_phone_clips', '')).toBe('')
    }
    h.store.setSetting('alert_phone_clips', 'true')
    expect(h.alerts.clips()).toBe(false) // no phone claimed
  })
  it('the clip outcome: first one wins, an unknown result and a text row are ignored', async () => {
    const { h, p } = await ticked()
    const log = vi.spyOn(console, 'log')
    for (let i = 0; i < 4; i++) await h.alerts.push(SPOKEN)
    await h.alerts.push(PUSH)
    p.say({ t: 'clip', id: 1, result: 'bogus' })
    p.say({ t: 'clip', id: 1, result: 'played' })
    p.say({ t: 'clip', id: 1, result: 'stopped' })
    p.say({ t: 'clip', id: 2, result: 'failed', why: 'route' })
    p.say({ t: 'clip', id: 3, result: 'failed', why: 'gremlins' })
    p.say({ t: 'clip', id: 4, result: 'failed' })
    p.say({ t: 'clip', id: 5, result: 'played' })
    p.say({ t: 'got', id: 99 })
    await until(() => p.got.some((m) => m.t === 'drop' && m.id === 99))
    expect(h.rows().map((r) => r.clip_result)).toEqual(['played', 'failed:route', 'failed', 'failed', null])
    expect(log.mock.calls.flat()).toContain('phone alert 1: clip played')
    log.mockRestore()
  })
  it('the fallback: the first try carries the audio, later tries send text only', async () => {
    const { h, p } = await ticked()
    await p.stop()
    await h.alerts.push(SPOKEN)
    h.fail.push('ntfy 500')
    h.later(60); await h.tick()
    expect(h.ntfy.push.mock.calls[0]![0]).toEqual(SPOKEN)
    h.later(300); await h.tick()
    expect(h.sent).toEqual([{ message: SPOKEN.message }])
  })
  it('a spoken test that falls back is the text line, with no audio', async () => {
    const { h, p } = await ticked()
    await p.stop()
    await h.alerts.push({ message: SPOKEN_TEST, audio: CLIP })
    h.later(60); await h.tick()
    expect(h.sent).toEqual([{ message: 'The Brixo app did not answer. This test came through ntfy.' }])
  })
  it('the audio is dropped after an hour, with or without ntfy, and the outcome is still taken', async () => {
    for (const hasNtfy of [false, true]) {
      const { h, p } = await ticked({ hasNtfy })
      await h.alerts.push(SPOKEN)
      p.say({ t: 'ack', id: 1, state: {} })
      await until(() => clipRow(h).acked_at !== null)
      h.later(3600); await h.tick()
      expect(h.alerts.clip(1)).toEqual(CLIP)
      h.later(1); await h.tick()
      expect(h.alerts.clip(1)).toBeNull()
      p.say({ t: 'clip', id: 1, result: 'late' })
      await until(() => clipRow(h).clip_result === 'late')
    }
  })
  it('only clip(id) reads the audio', async () => {
    const { h } = await ticked()
    await h.alerts.push(SPOKEN)
    const seen: string[] = [], prepare = h.db.prepare.bind(h.db)
    h.db.prepare = (sql: string) => { seen.push(sql); return prepare(sql) }
    const p = await connect(h) // replay
    await until(() => p.alerts().length === 1)
    h.later(60); await p.stop(); await h.tick() // fallback: the one caller of clip(id)
    const reads = seen.filter((q) => /^SELECT/.test(q) && /FROM phone_alerts/.test(q) && (/SELECT \*/.test(q) || /\baudio\b(?! IS)/.test(q)))
    expect(reads).toEqual(['SELECT audio FROM phone_alerts WHERE id = ?'])
  })
})

describe('voice credit', () => {
  const speech = async (voiceOn: () => boolean) => {
    const say = vi.fn(async () => CLIP)
    const announce = createAnnounce({ ai: { speak: async () => 'Made-up line.' } as never, tts: { say }, ntfy: { push: async () => {} }, voiceOn })
    await announce({ heard: 'h', reply: 'r', nowIso: new Date(T0).toISOString() })
    return say
  }
  it('no topic: speech is made only when the app can play it', async () => {
    const { h } = await ticked({ hasNtfy: false })
    expect(await speech(() => h.alerts.clips())).toHaveBeenCalledTimes(1)
    h.store.setSetting('alert_phone_clips', 'false')
    expect(await speech(() => h.alerts.clips())).not.toHaveBeenCalled()
  })
  // server.ts has no seam to call, so its two uses are held as source (as talk-act.test.ts does).
  it('server.ts asks the topic or the phone in both places', () => {
    const src = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8')
    expect(src).toContain("voiceOn: () => (!!process.env.NTFY_TOPIC || phone.clips()) && store.getSetting('voice', 'on') === 'on'")
    expect(src).toContain("const voiced = (!!process.env.NTFY_TOPIC || phone.clips()) && store.getSetting('voice', 'on') === 'on' && await announce(")
  })
})
