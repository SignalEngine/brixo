import { describe, expect, it } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'

// The desk face's +Glass uses the app's own POST /api/water. Its headers pass the owner gate on /api, so no desk route is needed.
describe('POST /api/water from the desk page', () => {
  const app = createApi(openDb(':memory:'), { rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } })
  const add = (ip: string) => app.request('/api/water', { method: 'POST', body: JSON.stringify({ ml: 300 }), headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', 'tailscale-user-login': 'me@github', 'x-forwarded-for': ip } })
  it('his desk phone (the same gate as deskAllowed) adds the glass; any other caller is refused', async () => {
    expect((await add('100.9.9.9')).status).toBe(403)
    const res = await add('100.1.1.1')
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ml: 300 })
  })
})
