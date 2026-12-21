import { randomBytes, timingSafeEqual } from 'node:crypto'
import { Hono } from 'hono'
import { APP_URL } from '../focus.js'
import type { Store } from '../store.js'

export interface MailConfig {
  clientId?: string
  clientSecret?: string
  address: string
  fetch?: typeof fetch
  now?: () => number
}

const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN = 'https://oauth2.googleapis.com/token'
const PROFILE = 'https://gmail.googleapis.com/gmail/v1/users/me/profile'
const SCOPES = 'https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events'
const STATE_TTL_MS = 10 * 60_000
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const page = (body: string) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body style="font:16px system-ui;padding:24px">${body}</body>`

// Google sign-in for the one Gmail inbox. Mounted outside /api (a browser redirect can't carry the app's CSRF header).
// Tokens live in settings (refresh) and memory (access); nothing here is ever logged.
export function createMailAuth(store: Store, cfg: MailConfig, appUrl: string = APP_URL) {
  const doFetch = cfg.fetch ?? fetch
  const now = cfg.now ?? Date.now
  const configured = !!(cfg.clientId && cfg.clientSecret && cfg.address)
  const redirectUri = `${appUrl}oauth/google/callback`
  let cached: { token: string; exp: number } | null = null

  const status = () => store.getSetting('gmail_status', '')

  const tokenCall = (params: Record<string, string>) =>
    doFetch(TOKEN, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: cfg.clientId!, client_secret: cfg.clientSecret!, ...params }) , signal: AbortSignal.timeout(15_000) })

  // force: drop the cached token (a 401 means it was revoked early).
  async function gmailToken(force = false): Promise<string> {
    if (!configured || status() !== 'ok') throw new Error('gmail not connected')
    if (!force && cached && cached.exp - now() > 60_000) return cached.token
    const refresh = store.getSetting('gmail_refresh_token', '')
    if (!refresh) throw new Error('gmail not connected')
    const res = await tokenCall({ grant_type: 'refresh_token', refresh_token: refresh })
    const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string }
    if (!res.ok || !j.access_token) {
      cached = null
      if (j.error === 'invalid_grant') store.setSetting('gmail_status', 'reauth')
      throw new Error(`gmail token refresh failed (${j.error ?? res.status})`)
    }
    cached = { token: j.access_token, exp: now() + (j.expires_in ?? 3600) * 1000 }
    return cached.token
  }

  const app = new Hono()
  app.get('/oauth/google/start', (c) => {
    if (!configured) return c.html(page('Gmail is not configured.'), 503)
    const state = randomBytes(32).toString('hex')
    store.setSetting('google_oauth_state', JSON.stringify({ state, at: now() }))
    const q = new URLSearchParams({
      client_id: cfg.clientId!, redirect_uri: redirectUri, response_type: 'code', scope: SCOPES,
      access_type: 'offline', prompt: 'consent', login_hint: cfg.address, state,
    })
    return c.redirect(`${AUTH}?${q}`, 302)
  })

  app.get('/oauth/google/callback', async (c) => {
    if (!configured) return c.html(page('Gmail is not configured.'), 503)
    const fail = (msg: string, code: 400 | 502 = 400) => c.html(page(esc(msg)), code)
    const saved = (() => { try { return JSON.parse(store.getSetting('google_oauth_state', 'null')) as { state: string; at: number } | null } catch { return null } })()
    const got = Buffer.from(c.req.query('state') ?? '')
    const want = Buffer.from(saved?.state ?? '')
    // Only a matching state is consumed (one use); a stray or forged hit must not wipe the sign-in in progress.
    if (!saved || got.length !== want.length || !timingSafeEqual(got, want)) return fail('Sign-in link expired or invalid. Start again.')
    store.setSetting('google_oauth_state', 'null')
    if (now() - saved.at > STATE_TTL_MS) return fail('Sign-in link expired or invalid. Start again.')
    const code = c.req.query('code')
    if (!code) return fail('Google sent no code.')
    let tok: { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string }
    try {
      const res = await tokenCall({ grant_type: 'authorization_code', code, redirect_uri: redirectUri })
      tok = (await res.json()) as typeof tok
      if (!res.ok || !tok.access_token || !tok.refresh_token) return fail('Google would not hand over a token. Start again.', 502)
    } catch { return fail('Could not reach Google.', 502) }
    let email: string
    try {
      const res = await doFetch(PROFILE, { headers: { authorization: `Bearer ${tok.access_token}` } })
      email = String(((await res.json()) as { emailAddress?: string }).emailAddress ?? '')
      if (!res.ok || !email) return fail('Could not read the Gmail profile.', 502)
    } catch { return fail('Could not reach Gmail.', 502) }
    if (email.toLowerCase() !== cfg.address.toLowerCase()) return c.html(page(`Wrong Google account — sign in as ${esc(cfg.address)}`), 403)
    store.setSetting('gmail_refresh_token', tok.refresh_token)
    store.setSetting('gmail_status', 'ok')
    store.setSetting('google_scopes', tok.scope ?? '') // which scopes Google really granted: the morning calendar line needs calendar.readonly
    if (!store.getSetting('mail_since', '')) store.setSetting('mail_since', new Date(now()).toISOString()) // a reconnect keeps its place: mail since the last sync still gets sorted
    cached = { token: tok.access_token!, exp: now() + (tok.expires_in ?? 3600) * 1000 }
    return c.html(page(`Gmail connected. Hub sorts new mail from now on (checks every 10 minutes) and sends a summary at 08:00. <a href="${esc(appUrl)}">Back to Hub</a>`))
  })

  return { app, gmailToken, configured, status, scopes: () => store.getSetting('google_scopes', '') }
}
export type MailAuth = ReturnType<typeof createMailAuth>
