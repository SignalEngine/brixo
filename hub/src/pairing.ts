// Pairing: a phone proves itself with the token (Bearer or cookie) as an alternative to Robin's own tailnet login.
// A paired phone is the owner's phone for /api/*. With HUB_OWNER_LOGIN set, the routes with their own stackAllowed(c) check still need the owner's own tailnet login; without it the code IS the owner (api.ts stackAllowedBy). The desk routes, the sockets and POST /api/health check the code themselves.
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { IncomingHttpHeaders, Server } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import { serve } from '@hono/node-server'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { setCookie } from 'hono/cookie'
import { authed, bearerOnly, COOKIE, same } from './auth.js'
import type { Row } from './doctor.js'
import { parseHealth, saveHealth } from './pairHealth.js'
import { createSetupApp } from './setupPage.js'
import { featureOn, offReply } from './features.js'
import { peerUid } from './stack.js'
import { tailscale, type Tailscale } from './tailscaleState.js'

type Get = (name: string) => string | undefined

/** The Hub folder (hub/): a relative HUB_DATA or HUB_DB means relative to this, never to the caller's working folder. */
export const HUB_ROOT = fileURLToPath(new URL('..', import.meta.url))
export const dbFileFor = (env: NodeJS.ProcessEnv): string => resolve(HUB_ROOT, env.HUB_DB || 'data/hub.db')
/** Where the token lives: HUB_DATA, else next to the database. */
export const dataDirFor = (env: NodeJS.ProcessEnv): string => (env.HUB_DATA ? resolve(HUB_ROOT, env.HUB_DATA) : dirname(dbFileFor(env)))

const fromHeaders = (h: IncomingHttpHeaders): Get => (n) => { const v = h[n]; return Array.isArray(v) ? v.join(',') : v }

/** `owner` is the existing check (tailscale login + source IP + root peer). The code is the other way in. */
export function createAccess(token: string, owner: (get: Get, rootPeer: boolean) => boolean) {
  const code = (get: Get) => authed(get('authorization'), get('cookie'), token)
  return {
    code,
    owner: (get: Get, rootPeer: boolean) => owner(get, rootPeer) || code(get), // deskOwner, socketAllowed
    socket: (headers: IncomingHttpHeaders, rootPeer: boolean) => owner(fromHeaders(headers), rootPeer) || code(fromHeaders(headers)), // both WebSocket upgrades
    // The code for a request in the desk's own page: Bearer anywhere, the cookie only from the Hub's own origin.
    paired: (get: Get) => bearerOnly(get('authorization'), token) || (authed(undefined, get('cookie'), token) && get('sec-fetch-site') === 'same-origin'),
    desk: (get: Get, rootPeer: boolean) => (owner(get, rootPeer) && get('sec-fetch-site') === 'same-origin') || bearerOnly(get('authorization'), token) || (authed(undefined, get('cookie'), token) && get('sec-fetch-site') === 'same-origin'), // deskAllowed
  }
}

export type PairingDeps = { db: DatabaseSync; token: string; now?: () => string }

/** Mount BEFORE the main app: its routes must run ahead of the /api/* owner gates. */
export function createPairing(d: PairingDeps) {
  const now = d.now ?? (() => new Date().toISOString())
  const app = new Hono()
  // The app names itself; a request the code let through (Bearer, and it worked) counts. Doctor and /setup read this.
  app.use('*', async (c, next) => {
    await next()
    if (c.req.header('x-brixo-client') === 'face' && bearerOnly(c.req.header('authorization'), d.token) && c.res.status < 400) {
      d.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('phone_last_seen', now())
    }
  })
  // ?token= works only on a page load of the Hub's root: it becomes a cookie and leaves the address bar.
  app.get('/', async (c, next) => {
    const query = c.req.query('token')
    if (query === undefined) return next()
    if (!same(query, d.token)) return c.text('unauthorized', 401)
    setCookie(c, COOKIE, d.token, { httpOnly: true, secure: true, sameSite: 'Strict', maxAge: 365 * 86_400, path: '/' })
    return c.redirect(c.req.query('hand') === '1' ? '/' : '/?desk=1') // Hub Desk in the hand opens Life Hub
  })
  // Bearer only: a cookie is ambient and a page on another site could ride it. Not under the owner gate (it has its own check).
  app.post('/api/health', async (c, next) => (bearerOnly(c.req.header('authorization'), d.token) ? next() : c.json({ error: 'unauthorized' }, 401)),
    async (c, next) => ((c.req.header('content-type') ?? '').startsWith('application/json') ? next() : c.json({ error: 'forbidden' }, 403)),
    async (c, next) => (featureOn('health') ? next() : c.json({ error: offReply('health') }, 404)), // health off: nothing is saved
    bodyLimit({ maxSize: 8 * 1024 }), async (c) => {
    const body = await c.req.json().catch(() => null)
    const p = body && typeof body === 'object' && !Array.isArray(body) ? parseHealth(body as Record<string, unknown>) : null
    if (!p) return c.json({ error: 'bad health post' }, 400)
    saveHealth(d.db, p, now())
    return c.json({ ok: true })
  })
  return app
}

export type SetupDeps = { env: NodeJS.ProcessEnv; token: string; rows: () => Promise<Row[]>; phone?: () => Row; tailscale?: () => Promise<Tailscale>; log?: (line: string) => void; peer?: typeof peerUid; platform?: NodeJS.Platform }

/** The setup page's own listener on this computer only. Off unless HUB_SETUP=1; a busy port never stops the Hub. */
export function startSetup(d: SetupDeps): Server | null {
  if (d.env.HUB_SETUP !== '1') return null
  const port = Number(d.env.HUB_SETUP_PORT ?? 8791)
  const log = d.log ?? console.log
  if ((d.platform ?? process.platform) !== 'linux') { log('setup page off: it needs Linux to check who is asking; run "hub pair" instead'); return null }
  // The page shows the code: only a process of the Hub's own user may read it (loopback alone says nothing about who is asking). No answer = 403.
  const peer = d.peer ?? peerUid
  const allowed = (c: Context) => {
    try { const uid = peer(c.env?.incoming?.socket?.remotePort, port); return uid !== null && uid !== undefined && uid === process.getuid!() } catch { return false } // fail closed
  }
  const app = createSetupApp({ env: d.env, token: d.token, rows: d.rows, phone: d.phone, tailscale: d.tailscale ?? (() => tailscale(Number(d.env.HUB_PORT ?? 8790))) })
  const guarded = new Hono()
  guarded.use('*', async (c, next) => (allowed(c) ? next() : c.text('forbidden', 403)))
  guarded.route('/', app)
  const server = serve({ fetch: guarded.fetch, port, hostname: '127.0.0.1' }) as Server
  server.on('error', (e: NodeJS.ErrnoException) => log(e.code === 'EADDRINUSE' ? `setup page off: port ${port} in use` : `setup page off: ${e.code ?? 'error'}`))
  return server
}
