import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'
import { attachVoiceRelay, type RelayOpts } from '../src/voiceRelay.js'

const KEY = 'test-voice-key'
const open: { close(): void }[] = []
afterEach(() => { for (const x of open.splice(0)) x.close() })

const until = async (f: () => boolean) => { for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 10)); expect(f()).toBe(true) }

// A fake Deepgram that records what reaches it, plus the Hub HTTP server with the relay attached.
async function rig(env: Record<string, string | undefined> = { DEEPGRAM_API_KEY: KEY }, o: Partial<RelayOpts> = {}) {
  const got: { auth?: string; frames: { text: string; binary: boolean }[]; sock?: WebSocket } = { frames: [] }
  const fake = new WebSocketServer({ port: 0 })
  fake.on('connection', (s, req) => {
    got.auth = req.headers.authorization; got.sock = s
    s.on('message', (d, binary) => got.frames.push({ text: d.toString(), binary }))
  })
  await new Promise((r) => fake.once('listening', r))
  const hub: Server = createServer((_q, r) => r.end('ok'))
  attachVoiceRelay(hub, env, { deepgramUrl: `ws://127.0.0.1:${(fake.address() as AddressInfo).port}/`, allowed: () => true, ...o })
  await new Promise<void>((r) => hub.listen(0, '127.0.0.1', r))
  open.push(fake, hub)
  const host = `127.0.0.1:${(hub.address() as AddressInfo).port}`
  const connect = (origin: string | null = `http://${host}`, path = '/api/voice/stream') => {
    const ws = new WebSocket(`ws://${host}${path}`, { headers: origin ? { Origin: origin } : {} })
    const seen: { msgs: string[]; code?: number } = { msgs: [] }
    ws.on('message', (d) => seen.msgs.push(d.toString()))
    ws.on('close', (c) => { seen.code = c })
    ws.on('error', () => { seen.code ??= -1 })
    open.push(ws)
    return { ws, seen }
  }
  return { got, connect }
}

describe('voice relay', () => {
  it('an unparsable path does not throw', async () => {
    const { pathOf } = await import('../src/voiceRelay.js')
    expect(pathOf({ url: '//' } as any)).toBeNull()
    expect(pathOf({ url: '/api/voice/stream?x=1' } as any)).toBe('/api/voice/stream')
  })
  it('forwards audio and CloseStream to Deepgram (key in its header only) and relays results back', async () => {
    const { got, connect } = await rig()
    const { ws, seen } = connect()
    await new Promise((r) => ws.once('open', r))
    ws.send(Buffer.from([1, 2, 3])) // sent before Deepgram is necessarily open: buffered
    ws.send(JSON.stringify({ type: 'CloseStream' }))
    await until(() => got.frames.length === 2)
    expect(got.auth).toBe(`Token ${KEY}`)
    expect(got.frames[0]).toEqual({ text: '\x01\x02\x03', binary: true })
    expect(got.frames[1]).toEqual({ text: '{"type":"CloseStream"}', binary: false })
    got.sock!.send(JSON.stringify({ type: 'Results', is_final: true }))
    await until(() => seen.msgs.length === 1)
    expect(seen.msgs[0]).not.toContain(KEY)
  })

  it('rejects with 1008 when the key is missing', async () => {
    const { connect } = await rig({})
    const { seen } = connect()
    await until(() => seen.code !== undefined)
    expect(seen.code).toBe(1008)
  })

  it('rejects cross-origin and origin-less connections with 1008', async () => {
    const { got, connect } = await rig()
    for (const origin of ['http://evil.example', null]) {
      const { seen } = connect(origin)
      await until(() => seen.code !== undefined)
      expect(seen.code).toBe(1008)
    }
    expect(got.sock).toBeUndefined() // never reached Deepgram
  })

  it('refuses a caller who is not the owner with 1008, before Deepgram opens', async () => {
    const { got, connect } = await rig(undefined, { allowed: () => false })
    const { seen } = connect()
    await until(() => seen.code !== undefined)
    expect(seen.code).toBe(1008)
    expect(got.sock).toBeUndefined()
  })

  it('a bad frame right after a refusal is not an uncaught error', async () => {
    const { connect } = await rig(undefined, { allowed: () => false })
    const { ws, seen } = connect()
    ws.once('open', () => (ws as unknown as { _socket: { write(b: Buffer): void } })._socket.write(Buffer.from([0xff, 0x80, 1, 2, 3, 4])))
    await until(() => seen.code !== undefined)
    await new Promise((r) => setTimeout(r, 30))
  })

  it('closes the browser side when Deepgram closes', async () => {
    const { got, connect } = await rig()
    const { ws, seen } = connect()
    await new Promise((r) => ws.once('open', r))
    await until(() => !!got.sock)
    got.sock!.close()
    await until(() => seen.code !== undefined)
  })

  it('closes both sides when the browser closes, and after the max session time', async () => {
    const a = await rig()
    const c1 = a.connect()
    await new Promise((r) => c1.ws.once('open', r))
    await until(() => !!a.got.sock)
    c1.ws.close()
    await until(() => a.got.sock!.readyState === WebSocket.CLOSED)
    const b = await rig(undefined, { maxSessionMs: 50 })
    const c2 = b.connect()
    await until(() => c2.seen.code !== undefined)
  })

  it('leaves other upgrade paths alone (socket destroyed)', async () => {
    const { connect } = await rig()
    const { seen } = connect(undefined, '/other')
    await until(() => seen.code !== undefined)
    expect(seen.code).toBe(1006) // abnormal: never upgraded
  })
})

describe('talk path', () => {
  it('is left alone by the relay (socket not destroyed, not upgraded); other paths are still refused', async () => {
    const { connect } = await rig()
    const a = connect(undefined, '/api/voice/talk')
    await new Promise((r) => setTimeout(r, 150))
    expect(a.ws.readyState).toBe(WebSocket.CONNECTING)
    const b = connect(undefined, '/api/other')
    await until(() => b.ws.readyState === WebSocket.CLOSED)
  })
})
