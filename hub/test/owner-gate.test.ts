import { describe, it, expect } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'

// Every /api route is owner only: a root process on the box itself, or Robin's own devices through tailscale serve.
const callers = { login: 'me@github', ips: ['100.1.1.1'] }
const app = (rootPeer = true) => createApi(openDb(':memory:'), { rootPeer: () => rootPeer, stackCallers: callers })
const owner = { 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' }
const routes: [string, string][] = [['GET', '/api/mail'], ['GET', '/api/chat'], ['GET', '/api/today'], ['GET', '/api/memory'], ['DELETE', '/api/shopping/1'], ['POST', '/api/chat'], ['GET', '/api/russian'], ['POST', '/api/russian/review'], ['GET', '/api/watch/russian'], ['POST', '/api/russian/story'], ['GET', '/api/russian/pic/1-1.jpg']]
const call = (a: ReturnType<typeof app>, m: string, p: string, h: Record<string, string>) =>
  a.request(p, { method: m, headers: { ...h, ...(m === 'GET' ? {} : { 'content-type': 'application/json' }) }, body: m === 'GET' ? undefined : '{}' })

describe('owner gate on every /api route', () => {
  it.each(routes)('%s %s: another tailnet device gets 403', async (m, p) => {
    expect((await call(app(), m, p, { 'tailscale-user-login': 'friend@github', 'x-forwarded-for': '100.9.9.9' })).status).toBe(403)
    expect((await call(app(), m, p, { 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.9.9.9' })).status).toBe(403)
  })
  it.each(routes)('%s %s: a non-root process on the box gets 403', async (m, p) => {
    expect((await call(app(false), m, p, {})).status).toBe(403)
  })
  it.each(routes)('%s %s: his own device passes the gate', async (m, p) => {
    expect((await call(app(), m, p, owner)).status).not.toBe(403)
  })
  it('root on the box itself (hub CLI) passes', async () => {
    expect((await call(app(), 'GET', '/api/today', {})).status).toBe(200)
  })
})
