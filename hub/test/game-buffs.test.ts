import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { awardXp } from '../src/day.js'
import '../src/game/sync.js' // registers the water goal that Hydrated reads
import { buffsToday, buffMult, multOf, type Buff } from '../src/game/buffs.js'

const NOW = '2026-11-08T12:00:00Z'
const openQuiet = () => { const db = openDb(':memory:'); db.prepare("UPDATE settings SET value = '2027-01-01T00:00:00Z' WHERE key = 'game_start'").run(); return db } // no season buff before the game starts
const sleep7 = (db: ReturnType<typeof openDb>) => db.prepare("INSERT INTO sleep_sessions (start, end, duration_s, stages) VALUES ('2026-11-08T00:00:00Z', '2026-11-08T07:30:00Z', 27000, '[]')").run()
const block = (db: ReturnType<typeof openDb>, end: string, lane: string | null = null) => db.prepare("INSERT INTO blocks (side, lane, planned_min, started_at, ended_at, completed, notified) VALUES ('work', ?, 25, '2026-11-08T08:00:00Z', ?, 1, 1)").run(lane, end)

describe('buffs', () => {
  it('well rested + in the zone on FOCUS → 1.5; VIT only gets well rested', () => {
    const db = openQuiet()
    sleep7(db); block(db, '2026-11-08T09:00:00Z'); block(db, '2026-11-08T10:00:00Z')
    expect(buffsToday(db, NOW).map((b) => b.id)).toEqual(['well_rested', 'in_the_zone'])
    expect(buffMult(db, 'FOCUS', NOW)).toBe(1.5)
    expect(buffMult(db, 'VIT', NOW)).toBe(1.25)
  })
  it('fun blocks do not make the zone; one block does not either', () => {
    const db = openQuiet()
    block(db, '2026-11-08T09:00:00Z'); block(db, '2026-11-08T10:00:00Z', 'fun')
    expect(buffsToday(db, NOW)).toEqual([])
  })
  it('five stacked buffs are capped at 2', () => {
    const b = (pct: number): Buff => ({ id: 'x', label: 'x', line: 'x', stats: 'all', pct })
    expect(multOf([b(25), b(25), b(25), b(25), b(25)], 'STR')).toBe(2)
  })
  it('the 7 h sleep buff boosts a task award to 13 (10 × 1.25 rounded); buffs fade the next day', () => {
    const db = openQuiet()
    sleep7(db)
    expect(awardXp(db, 'task', NOW, '1')).toBe(13)
    expect(awardXp(db, 'task', '2026-11-09T12:00:00Z', '2')).toBe(10)
  })
  it('hydrated at the water goal; bookworm after an int: award', () => {
    const db = openQuiet()
    db.prepare("INSERT INTO logs (kind, side, name, value, unit, raw, at) VALUES ('water', 'life', 'Water', 5000, 'ml', 'w', '2026-11-08T09:00:00Z')").run()
    db.prepare("INSERT INTO xp_events (reason, points, at, stat) VALUES ('int:1:4', 5, '2026-11-08T09:00:00Z', 'INT')").run()
    expect(buffsToday(db, NOW).map((x) => x.id)).toEqual(['hydrated', 'bookworm'])
  })
})
