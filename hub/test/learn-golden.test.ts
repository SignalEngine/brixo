// External check (b): a used Russian database gives the same /api/russian* JSON as the code before "Learn languages".
// The golden file was written by that older code: LEARN_GOLDEN=write npx vitest run test/learn-golden.test.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApi } from '../src/api.js'
import { USED_NOW, usedRussianDb } from './learn-used-db.js'

const FILE = join(import.meta.dirname, 'fixtures/ru-golden.json')
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(USED_NOW)) })
afterEach(() => vi.useRealTimers())

async function snapshot(db = usedRussianDb()) {
  const app = createApi(db, { russian: { has: (s) => s.length % 2 === 0, wav: () => null, topUp: () => {}, stories: { picFile: (n) => n, busy: () => null, renew: () => 'none', repicture: () => 'none', capped: () => false } } })
  const out: Record<string, unknown> = {}
  for (const p of ['/api/russian', '/api/russian/cards', '/api/russian/chat', '/api/watch/russian', '/api/russian/audio/1']) {
    const r = await app.request(p)
    out[p] = { status: r.status, body: await r.json() }
  }
  return out
}

describe('a used Russian database is unchanged', () => {
  it('serves the same JSON and writes no setting', async () => {
    const db = usedRussianDb()
    const settings = () => db.prepare('SELECT key, value FROM settings ORDER BY key').all()
    const before = settings()
    const now = await snapshot(db)
    expect(settings()).toEqual(before)
    if (process.env.LEARN_GOLDEN === 'write') writeFileSync(FILE, JSON.stringify(now, null, 1) + '\n')
    expect(existsSync(FILE)).toBe(true)
    const state = (now['/api/russian'] as { body: Record<string, unknown> }).body
    delete state.language // the one new field
    expect(now).toEqual(JSON.parse(readFileSync(FILE, 'utf8')))
  })
})
