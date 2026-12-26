import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocket, WebSocketServer } from 'ws'

const DEEPGRAM_URL = 'wss://api.deepgram.com/v1/listen?model=nova-3&language=en-GB&smart_format=true&interim_results=true&endpointing=300'
const PATH = '/api/voice/stream'
// The talk loop (conversation.ts) listens on this path itself: the relay must leave its socket alone.
export const TALK_PATH = '/api/voice/talk'
// Brixo's laptop link (laptop.ts) listens on this one: left alone too.
export const LAPTOP_LINK_PATH = '/laptop/link'
// The app's alert socket (phoneAlerts.ts) listens on this one: left alone too.
export const ALERTS_PATH = '/api/desk/alerts/socket'
const MAX_SESSION_MS = 5 * 60_000

// allowed: who may open a session (server.ts passes the owner rule, as the talk socket does).
export interface RelayOpts { deepgramUrl?: string; maxSessionMs?: number; allowed: (req: IncomingMessage) => boolean }

// Same-origin only: the browser's Origin host must equal the Host it connected to.
export type Header = (name: string) => string | undefined
// The real address of the caller: tailscale serve adds it last.
export const forwardedIp = (header: Header) => (header('x-forwarded-for') ?? '').split(',').pop()!.trim()

export function sameOrigin(req: IncomingMessage): boolean {
  try { return !!req.headers.origin && new URL(req.headers.origin).host === req.headers.host } catch { return false }
}

// An unparsable path ('//') must not throw inside an upgrade listener: that would stop the Hub.
export const pathOf = (req: IncomingMessage) => { try { return new URL(req.url ?? '/', 'http://x').pathname } catch { return null } }

// Relays the browser's live-voice socket to Deepgram so the account key never leaves the server.
export function attachVoiceRelay(server: { on(ev: 'upgrade', fn: (req: IncomingMessage, sock: Duplex, head: Buffer) => void): unknown }, env: Record<string, string | undefined>, o: RelayOpts) {
  const wss = new WebSocketServer({ noServer: true })
  server.on('upgrade', (req, sock, head) => {
    const path = pathOf(req)
    if (path === TALK_PATH || path === LAPTOP_LINK_PATH || path === ALERTS_PATH) return
    if (path !== PATH) return void sock.destroy()
    wss.handleUpgrade(req, sock, head, (browser) => {
      browser.on('error', () => {}) // a refusal below returns early: a bad frame after it would stop the Hub
      const key = env.DEEPGRAM_API_KEY
      if (!key) return browser.close(1008, 'voice not configured')
      if (!sameOrigin(req)) return browser.close(1008, 'bad origin')
      if (!o.allowed(req)) return browser.close(1008, 'not allowed') // before Deepgram opens or anything is spent
      const dg = new WebSocket(o.deepgramUrl ?? DEEPGRAM_URL, { headers: { Authorization: `Token ${key}` } })
      const pending: { data: Buffer; binary: boolean }[] = []
      const end = () => { clearTimeout(timer); browser.close(); dg.close() }
      const timer = setTimeout(end, o.maxSessionMs ?? MAX_SESSION_MS)
      const fail = (e: Error) => { console.error(`voice relay error ${e.message.split(key).join('[key]')}`); end() }
      browser.on('message', (data, binary) => {
        const buf = Buffer.isBuffer(data) ? data : Buffer.concat(Array.isArray(data) ? data : [Buffer.from(data)])
        if (dg.readyState === WebSocket.OPEN) dg.send(buf, { binary }); else pending.push({ data: buf, binary })
      })
      dg.on('open', () => { for (const m of pending.splice(0)) dg.send(m.data, { binary: m.binary }) })
      dg.on('message', (data, binary) => { if (browser.readyState === WebSocket.OPEN) browser.send(data, { binary }) })
      dg.on('close', end); dg.on('error', fail)
      browser.on('close', end); browser.on('error', fail)
    })
  })
}
