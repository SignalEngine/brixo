import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { createMailAuth } from '../src/mail/oauth.js'
import { fakeGoogle } from './mail-fakes.js'

const APP = 'https://app.test/'
const setup = (g = fakeGoogle(), clock = { t: Date.parse('2026-10-29T09:00:00Z') }) => {
  const store = createStore(openDb(':memory:'))
  const auth = createMailAuth(store, { clientId: 'cid', clientSecret: 'csecret', address: 'Owner@example.com', fetch: g.fetch, now: () => clock.t }, APP)
  return { store, auth, g, clock }
}
const start = async (auth: ReturnType<typeof setup>['auth']) => {
  const res = await auth.app.request('/oauth/google/start')
  return { res, loc: new URL(res.headers.get('location')!) }
}
const cb = (auth: ReturnType<typeof setup>['auth'], state: string, code = 'the-code') => auth.app.request(`/oauth/google/callback?code=${code}&state=${state}`)

describe('google sign-in', () => {
  it('start redirects with the required params and saves a 32-byte state', async () => {
    const { auth, store } = setup()
    const { res, loc } = await start(auth)
    expect(res.status).toBe(302)
    expect(loc.origin + loc.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    const q = loc.searchParams
    expect(Object.fromEntries(q)).toMatchObject({
      client_id: 'cid', redirect_uri: `${APP}oauth/google/callback`, response_type: 'code', scope: 'https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events',
      access_type: 'offline', prompt: 'consent', login_hint: 'Owner@example.com',
    })
    expect(q.get('state')).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.parse(store.getSetting('google_oauth_state', 'null'))).toMatchObject({ state: q.get('state') })
  })

  it('a reconnect keeps mail_since, so mail since the last sync still gets sorted', async () => {
    const { auth, store } = setup()
    store.setSetting('mail_since', '2026-01-01T00:00:00.000Z')
    const state = (await start(auth)).loc.searchParams.get('state')!
    expect((await cb(auth, state)).status).toBe(200)
    expect(store.getSetting('mail_since', '')).toBe('2026-01-01T00:00:00.000Z')
  })
  it('callback with a good state stores the refresh token, marks ok and sets mail_since', async () => {
    const { auth, store, g } = setup()
    const state = (await start(auth)).loc.searchParams.get('state')!
    const res = await cb(auth, state)
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('Gmail connected')
    expect(store.getSetting('gmail_refresh_token', '')).toBe('rt-secret')
    expect(store.getSetting('gmail_status', '')).toBe('ok')
    expect(store.getSetting('mail_since', '')).toBe('2026-10-29T09:00:00.000Z')
    const exch = g.calls.find((c) => c.body?.grant_type === 'authorization_code')!
    expect(exch.body).toMatchObject({ code: 'the-code', redirect_uri: `${APP}oauth/google/callback`, client_id: 'cid' })
  })

  it('callback stores the scopes Google granted; none reported means none stored', async () => {
    const { auth, store } = setup()
    expect((await cb(auth, (await start(auth)).loc.searchParams.get('state')!)).status).toBe(200)
    expect(auth.scopes()).toBe('') // the fake token reply names no scope
    const g = fakeGoogle()
    const wrapped = async (u: any, i: any) => { const r = await g.fetch(u, i); return String(u).includes('/token') && String(i?.body).includes('authorization_code') ? new Response(JSON.stringify({ ...(await r.json()), scope: 'a b calendar.readonly' }), { status: 200 }) : r }
    const s2 = setup({ ...g, fetch: wrapped as any })
    expect((await cb(s2.auth, (await start(s2.auth)).loc.searchParams.get('state')!)).status).toBe(200)
    expect(s2.auth.scopes()).toBe('a b calendar.readonly')
    expect(store.getSetting('gmail_status', '')).toBe('ok')
  })

  it('rejects a wrong, expired or reused state and stores nothing', async () => {
    const { auth, store, clock } = setup()
    await start(auth)
    expect((await cb(auth, 'f'.repeat(64))).status).toBe(400) // wrong
    const s2 = (await start(auth)).loc.searchParams.get('state')!
    clock.t += 11 * 60_000
    expect((await cb(auth, s2)).status).toBe(400) // expired
    clock.t -= 11 * 60_000
    const s3 = (await start(auth)).loc.searchParams.get('state')!
    expect((await cb(auth, s3)).status).toBe(200)
    expect((await cb(auth, s3)).status).toBe(400) // reused
    expect(store.getSetting('gmail_status', '')).toBe('ok') // only the one good run stored anything
    const { auth: a2, store: s } = setup()
    expect((await cb(a2, 'x')).status).toBe(400) // never started
    expect(s.getSetting('gmail_refresh_token', '')).toBe('')
  })

  it('wrong Google account: 403 and nothing stored', async () => {
    const { auth, store } = setup(fakeGoogle({ email: 'someone@else.com' }))
    const state = (await start(auth)).loc.searchParams.get('state')!
    const res = await cb(auth, state)
    expect(res.status).toBe(403)
    expect(await res.text()).toContain('Wrong Google account — sign in as Owner@example.com')
    expect(store.getSetting('gmail_refresh_token', '')).toBe('')
    expect(store.getSetting('gmail_status', '')).toBe('')
  })

  it('refreshes the access token when missing or inside 60 s of expiry, caches otherwise', async () => {
    const { auth, g, clock } = setup()
    const state = (await start(auth)).loc.searchParams.get('state')!
    await cb(auth, state)
    const refreshes = () => g.calls.filter((c) => c.body?.grant_type === 'refresh_token').length
    expect(await auth.gmailToken()).toBe('at-first') // from the sign-in
    expect(refreshes()).toBe(0)
    clock.t += 3600_000 - 30_000 // 30 s left
    expect(await auth.gmailToken()).toBe('at1')
    expect(refreshes()).toBe(1)
    expect(await auth.gmailToken()).toBe('at1')
    expect(refreshes()).toBe(1)
  })

  it('invalid_grant flips status to reauth and mail stops', async () => {
    const { auth, store, clock } = setup(fakeGoogle({ refreshError: 'invalid_grant' }))
    await cb(auth, (await start(auth)).loc.searchParams.get('state')!)
    clock.t += 7200_000
    await expect(auth.gmailToken()).rejects.toThrow()
    expect(store.getSetting('gmail_status', '')).toBe('reauth')
    await expect(auth.gmailToken()).rejects.toThrow('not connected')
  })

  it('is closed without Google credentials', async () => {
    const store = createStore(openDb(':memory:'))
    const auth = createMailAuth(store, { address: 'a@b.c' })
    expect(auth.configured).toBe(false)
    expect((await auth.app.request('/oauth/google/start')).status).toBe(503)
  })

  it('a missing or mismatched state does not consume the saved one', async () => {
    const { auth, store } = setup()
    const { loc } = await start(auth)
    const state = loc.searchParams.get('state')!
    expect((await cb(auth, 'f'.repeat(64))).status).toBe(400)
    expect((await auth.app.request('/oauth/google/callback?code=x')).status).toBe(400)
    expect(JSON.parse(store.getSetting('google_oauth_state', 'null')).state).toBe(state)
    expect((await cb(auth, state)).status).toBe(200) // the real redirect still completes
  })
})
