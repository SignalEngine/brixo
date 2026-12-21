import { describe, it, expect } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openDb } from '../src/db.js'
import { burnChangeTick } from '../src/kcal.js'

const NOW = '2026-10-29T12:00:00Z'
const day = (n: number) => new Date(Date.parse(NOW) + n * 86_400_000).toISOString()
const metric = (db: DatabaseSync, name: string, value: number, unit: string, at = day(-40)) =>
  db.prepare("INSERT INTO logs (kind, side, name, value, unit, raw, at) VALUES ('metric','life',?,?,?,?,?)").run(name, value, unit, name, at)
const set = (db: DatabaseSync, key: string, v: unknown) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(v))
const get = (db: DatabaseSync, key: string) => JSON.parse((db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string }).value)

// Flat 98 kg on 2,150 kcal for 21 days: the fit lands near 2,150.
const base = () => {
  const db = openDb(':memory:')
  metric(db, 'height', 171, 'cm'); metric(db, 'age', 36, 'years')
  for (let d = -21; d <= -1; d++) {
    metric(db, 'weight', 98, 'kg', day(d).replace('T12:00:00', 'T07:00:00'))
    db.prepare("INSERT INTO logs (kind, side, name, kcal, raw, at) VALUES ('meal','life','m',2150,'m',?)").run(day(d))
  }
  return db
}
const run = async (db: DatabaseSync, at = NOW) => { const sent: string[] = []; await burnChangeTick(db, at, async (t) => sent.push(t)); return sent }

describe('burnChangeTick', () => {
  it('first run saves a baseline and sends nothing; a second run the same day sends nothing', async () => {
    const db = base()
    expect(await run(db)).toEqual([])
    expect(get(db, 'burn_told').day).toBe(get(db, 'tdee_fit').day)
    expect(await run(db)).toEqual([])
  })

  it('a weekly refit moving the target 50+ sends one message, once', async () => {
    const db = base(); await run(db)
    set(db, 'tdee_fit', { tdee: 2500, day: day(-8).slice(0, 10), kg: 98 }); set(db, 'burn_told', { tdee: 2500, day: day(-8).slice(0, 10) })
    const sent = await run(db)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatch(/was 2,500/)
    expect(sent[0]).toMatch(/dropped less than the food you logged/)
    expect(await run(db)).toEqual([])
  })

  it('a refit moving the target under 50 sends nothing but records it', async () => {
    const db = base(); await run(db)
    const fit = get(db, 'tdee_fit').tdee
    set(db, 'tdee_fit', { tdee: fit + 30, day: day(-8).slice(0, 10), kg: 98 }); set(db, 'burn_told', { tdee: fit + 30, day: day(-8).slice(0, 10) })
    expect(await run(db)).toEqual([])
    expect(get(db, 'burn_told').day).toBe(NOW.slice(0, 10))
  })

  it('at night it waits, then sends in the morning', async () => {
    const db = base(); await run(db)
    set(db, 'tdee_fit', { tdee: 2500, day: day(-8).slice(0, 10), kg: 98 }); set(db, 'burn_told', { tdee: 2500, day: day(-8).slice(0, 10) })
    expect(await run(db, '2026-10-29T22:30:00Z')).toEqual([])
    expect(await run(db, '2026-10-30T09:30:00Z')).toHaveLength(1)
  })

  it('a forced refit the same day that moves 50+ is still reported', async () => {
    const db = base(); await run(db)
    set(db, 'burn_told', { tdee: 2500, day: NOW.slice(0, 10) })
    expect(await run(db)).toEqual([]) // fit not due: early return
    set(db, 'tdee_fit', { tdee: 2600, day: day(-8).slice(0, 10), kg: 98 }) // stale fit → refit today
    expect(await run(db)).toHaveLength(1)
  })

  it('when no refit can run, the full check runs at most hourly', async () => {
    const db = openDb(':memory:')
    metric(db, 'height', 171, 'cm'); metric(db, 'age', 36, 'years'); metric(db, 'weight', 98, 'kg')
    set(db, 'tdee_fit', { tdee: 2500, day: day(-20).slice(0, 10), kg: 98 }); set(db, 'burn_told', { tdee: 2500, day: day(-20).slice(0, 10) })
    const spy = db.prepare.bind(db); let calls = 0
    ;(db as unknown as { prepare: typeof db.prepare }).prepare = (sql: string) => { if (sql.includes("kind = 'meal'")) calls++; return spy(sql) }
    await run(db); const first = calls
    expect(first).toBeGreaterThan(0)
    await run(db, '2026-10-29T12:00:30Z')
    expect(calls).toBe(first)
    await run(db, '2026-10-29T13:01:00Z')
    expect(calls).toBeGreaterThan(first)
  })
})
