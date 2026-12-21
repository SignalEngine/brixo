import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createHealthIngest } from '../src/health.js'

const KEY = 'k'.repeat(32)
const mk = (key: string | undefined = KEY) => { const db = openDb(':memory:'); return { db, app: createHealthIngest(db, key) } }
const send = (app: ReturnType<typeof mk>['app'], body: string, headers: Record<string, string> = {}) =>
  app.request('/ingest/health', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body })

describe('health ingest', () => {
  it('stores the raw body with the right key', async () => {
    const { db, app } = mk()
    const res = await send(app, '{"steps":[{"count":8421}]}', { 'x-hub-key': KEY })
    expect(res.status).toBe(200)
    expect(db.prepare('SELECT body FROM health_raw').all()).toEqual([{ body: '{"steps":[{"count":8421}]}' }])
  })

  it('refuses a wrong or missing key and stores nothing', async () => {
    const { db, app } = mk()
    expect((await send(app, '{}', { 'x-hub-key': 'nope' })).status).toBe(401)
    expect((await send(app, '{}', { 'x-hub-key': 'j'.repeat(32) })).status).toBe(401)
    expect((await send(app, '{}')).status).toBe(401)
    expect(db.prepare('SELECT count(*) n FROM health_raw').get()).toEqual({ n: 0 })
  })

  it('is closed when no key is configured', async () => {
    const { app } = mk('')
    expect((await send(app, '{}', { 'x-hub-key': '' })).status).toBe(503)
  })

  it('rejects a body that is not JSON', async () => {
    const { db, app } = mk()
    expect((await send(app, 'not json', { 'x-hub-key': KEY })).status).toBe(400)
    expect(db.prepare('SELECT count(*) n FROM health_raw').get()).toEqual({ n: 0 })
  })
})
