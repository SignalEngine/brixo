import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { fakeAi } from './fakes.js'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
const OWNER = { 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' }
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'prog-'))
  const app = createApi(openDb(':memory:'), { ai: fakeAi(), rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] }, progressDir: dir })
  const req = (method: string, path: string, body?: unknown, who: Record<string, string> = OWNER) => app.request(path, { method, headers: { 'content-type': 'application/json', ...who }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) })
  return { dir, req }
}

describe('progress photos', () => {
  it('owner saves, lists and fetches a photo', async () => {
    const { dir, req } = setup()
    const r = await req('POST', '/api/progress-photo', { jpegBase64: JPEG.toString('base64') })
    expect(r.status).toBe(201)
    const files = readdirSync(dir); expect(files).toHaveLength(1); expect(files[0]).toMatch(/^\d{4}-\d{2}-\d{2}-[a-f0-9]{8}\.jpg$/)
    const list = await (await req('GET', '/api/progress-photos')).json() as { day: string; url: string }[]
    expect(list).toEqual([{ day: (await r.json() as { day: string }).day, url: `/api/progress-photo/${files[0]}` }])
    const img = await req('GET', list[0].url); expect(img.status).toBe(200); expect(Buffer.from(await img.arrayBuffer())).toEqual(JPEG)
  })
  it('refuses a non-owner on all three routes (403)', async () => {
    const { dir, req } = setup(); writeFileSync(join(dir, '2026-11-01-abcdef01.jpg'), JPEG)
    const other = { 'tailscale-user-login': 'tv@github', 'x-forwarded-for': '100.9.9.9' }
    expect((await req('POST', '/api/progress-photo', { jpegBase64: JPEG.toString('base64') }, other)).status).toBe(403)
    expect((await req('GET', '/api/progress-photos', undefined, other)).status).toBe(403)
    expect((await req('GET', '/api/progress-photo/2026-11-01-abcdef01.jpg', undefined, other)).status).toBe(403)
    expect(readdirSync(dir)).toHaveLength(1)
  })
  it('rejects non-JPEG data (400) and path tricks / wrong names (404)', async () => {
    const { req } = setup()
    expect((await req('POST', '/api/progress-photo', { jpegBase64: Buffer.from('hello').toString('base64') })).status).toBe(400)
    for (const n of ['..%2Fphotos%2Fx.jpg', '%2e%2e%2f%2e%2e%2fpackage.json', 'x.jpg', '2026-11-01-ABCDEF01.jpg', '2026-11-01-abcdef01.jpg']) expect((await req('GET', `/api/progress-photo/${n}`)).status).toBe(404)
  })
  it('owner deletes a photo; non-owner and bad names cannot', async () => {
    const { dir, req } = setup(); writeFileSync(join(dir, '2026-11-01-abcdef01.jpg'), JPEG)
    const other = { 'tailscale-user-login': 'tv@github', 'x-forwarded-for': '100.9.9.9' }
    expect((await req('POST', '/api/progress-photo/2026-11-01-abcdef01.jpg/remove', {}, other)).status).toBe(403)
    expect((await req('POST', '/api/progress-photo/..%2Fx.jpg/remove')).status).toBe(404)
    expect(readdirSync(dir)).toHaveLength(1)
    expect((await req('POST', '/api/progress-photo/2026-11-01-abcdef01.jpg/remove')).status).toBe(200)
    expect(readdirSync(dir)).toHaveLength(0)
    expect((await req('POST', '/api/progress-photo/2026-11-01-abcdef01.jpg/remove')).status).toBe(404)
  })
})
