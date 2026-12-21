import { timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { localDay } from './day.js'
import { sumDays, upsertSteps } from './steps.js'
import { ingestHealth } from './night.js'
import { bodyLimit } from 'hono/body-limit'

// Receiver for the phone's Health Connect Webhook app. Outside /api on purpose: the app is not a
// browser, so the CSRF rule there doesn't fit; the shared key in x-hub-key is the gate instead.
// Raw bodies are kept as-is until real payloads show which fields to parse.
export function createHealthIngest(db: DatabaseSync, key: string | undefined) {
  db.exec('CREATE TABLE IF NOT EXISTS health_raw (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL, at TEXT NOT NULL)')
  const want = key ? Buffer.from(key) : null
  const app = new Hono()
  app.post('/ingest/health', bodyLimit({ maxSize: 8 * 1024 * 1024 }), async (c) => {
    if (!want) return c.json({ error: 'not configured' }, 503)
    const got = Buffer.from(c.req.header('x-hub-key') ?? '')
    if (got.length !== want.length || !timingSafeEqual(got, want)) return c.json({ error: 'unauthorized' }, 401)
    const body = await c.req.text()
    try { JSON.parse(body) } catch { return c.json({ error: 'not json' }, 400) }
    db.prepare('INSERT INTO health_raw (body, at) VALUES (?, ?)').run(body, new Date().toISOString())
    const now = new Date().toISOString()
    const parsed = JSON.parse(body) as { steps?: unknown } | null
    const today = localDay(now)
    const n = sumDays(parsed?.steps).get(today)
    if (n !== undefined) upsertSteps(db, today, n, now)
    try { ingestHealth(db, parsed) } catch (e) { console.error('health ingest error', e instanceof Error ? e.message : 'failed') } // the raw body is kept; never fail the phone's POST
    return c.json({ ok: true })
  })
  return app
}
