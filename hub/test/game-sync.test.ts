import { describe, it, expect } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openDb } from '../src/db.js'
import { gameSync } from '../src/game/sync.js'
import { kcalTarget } from '../src/kcal.js'
import { statXp, gold } from '../src/game/ledger.js'

const NOW = '2026-11-08T09:00:00Z' // a Sunday morning, London = UTC
// Empty days bank rested XP, which would double these awards; zero-bank markers keep that out of the way (game-rest.test covers banking).
const mk = () => {
  const db = openDb(':memory:')
  db.prepare("UPDATE settings SET value = '2026-11-01T00:00:00Z' WHERE key = 'game_start'").run()
  for (let d = 1; d <= 7; d++) db.prepare("INSERT INTO xp_events (reason, points, at, meta) VALUES (?, 0, ?, '{\"bank\":0}')").run(`restbank:2026-11-0${d}`, `2026-11-0${d}T12:00:00Z`)
  return db
}
const count = (db: DatabaseSync) => (db.prepare('SELECT COUNT(*) AS n FROM xp_events').get() as { n: number }).n
const setSteps = (db: DatabaseSync, day: string, n: number) => db.prepare('INSERT INTO steps (day, count, at) VALUES (?, ?, ?) ON CONFLICT(day) DO UPDATE SET count = excluded.count').run(day, n, NOW)
const sleep = (db: DatabaseSync, start: string, end: string, hours: number) => db.prepare("INSERT INTO sleep_sessions (start, end, duration_s, stages) VALUES (?, ?, ?, '[]')").run(start, end, Math.round(hours * 3600))
const metric = (db: DatabaseSync, name: string, value: number, unit: string) => db.prepare("INSERT INTO logs (kind, side, name, value, unit, raw, at) VALUES ('metric', 'life', ?, ?, ?, ?, '2026-10-01T08:00:00Z')").run(name, value, unit, name)
const profile = (db: DatabaseSync) => { metric(db, 'height', 171, 'cm'); metric(db, 'age', 36, 'years'); metric(db, 'weight', 98.95, 'kg') }
const meal = (db: DatabaseSync, at: string, kcal: number, protein = 0) => db.prepare("INSERT INTO logs (kind, side, name, kcal, protein_g, raw, at) VALUES ('meal', 'life', 'm', ?, ?, 'm', ?)").run(kcal, protein, at)

describe('gameSync', () => {
  it('steps: 5,305 → 5 rows, 12,000 → 10 total; sync twice adds nothing', () => {
    const db = mk()
    setSteps(db, '2026-11-08', 5305)
    gameSync(db, NOW)
    expect((db.prepare("SELECT COUNT(*) AS n FROM xp_events WHERE reason LIKE 'steps:%'").get() as any).n).toBe(5)
    expect(db.prepare("SELECT 1 FROM xp_events WHERE reason = 'judged:2026-11-08'").get()).toBeUndefined() // today is never judged
    const n = count(db)
    gameSync(db, NOW)
    expect(count(db)).toBe(n)
    setSteps(db, '2026-11-08', 12000)
    gameSync(db, NOW)
    expect((db.prepare("SELECT COUNT(*) AS n FROM xp_events WHERE reason LIKE 'steps:%'").get() as any).n).toBe(10)
    gameSync(db, NOW)
    expect((db.prepare("SELECT COUNT(*) AS n FROM xp_events WHERE reason LIKE 'steps:%'").get() as any).n).toBe(10)
    expect(statXp(db).STR).toBe(10)
  })
  it('steps before game_start are not paid', () => {
    const db = mk()
    setSteps(db, '2026-10-30', 9000)
    gameSync(db, NOW)
    expect(statXp(db).STR).toBe(0)
  })
  it('a 25-min nap + a 7.2 h night → 8 VIT', () => {
    const db = mk()
    sleep(db, '2026-11-07T14:00:00Z', '2026-11-07T14:25:00Z', 25 / 60) // yesterday nap
    sleep(db, '2026-11-08T00:00:00Z', '2026-11-08T07:12:00Z', 7.2)
    sleep(db, '2026-11-08T08:00:00Z', '2026-11-08T08:25:00Z', 25 / 60) // today's nap, ignored
    gameSync(db, NOW)
    expect(statXp(db).VIT).toBe(8)
    gameSync(db, NOW)
    expect(statXp(db).VIT).toBe(8)
  })
  it('a 6.5 h night pays 4, a later longer total tops up to 8', () => {
    const db = mk()
    sleep(db, '2026-11-08T00:30:00Z', '2026-11-08T07:00:00Z', 6.5)
    gameSync(db, NOW)
    expect(statXp(db).VIT).toBe(4)
    sleep(db, '2026-11-07T22:00:00Z', '2026-11-07T23:30:00Z', 1.5) // late-synced earlier sleep, ends the day before → does not count
    gameSync(db, NOW)
    expect(statXp(db).VIT).toBe(4)
    sleep(db, '2026-11-08T07:30:00Z', '2026-11-08T08:30:00Z', 1.0) // second sleep ending the same day: total 7.5 h
    gameSync(db, NOW)
    expect(statXp(db).VIT).toBe(8)
  })
  it('kcal is judged for yesterday only, never today; −20% pays 0, −5% pays 5', () => {
    const db = mk()
    profile(db)
    const target = kcalTarget(db, '2026-11-07T12:00:00Z')!.target
    meal(db, '2026-11-07T12:00:00Z', Math.round(target * 0.8))
    meal(db, '2026-11-08T08:00:00Z', target) // today: must not be judged
    gameSync(db, NOW)
    expect(db.prepare("SELECT 1 FROM xp_events WHERE reason LIKE 'kcal:%'").get()).toBeUndefined()
    expect(db.prepare("SELECT 1 FROM xp_events WHERE reason = 'judged:2026-11-07'").get()).toBeTruthy()
    expect(db.prepare("SELECT 1 FROM xp_events WHERE reason = 'judged:2026-11-08'").get()).toBeUndefined()
    const db2 = mk(); profile(db2)
    const t2 = kcalTarget(db2, '2026-11-07T12:00:00Z')!.target
    meal(db2, '2026-11-07T12:00:00Z', Math.round(t2 * 0.95))
    gameSync(db2, NOW)
    expect(statXp(db2).VIT).toBe(5)
    gameSync(db2, '2026-11-08T10:00:00Z')
    expect(statXp(db2).VIT).toBe(5)
  })
  it('a pos_chapter 3 → 9 jump pays 15 (the cap) and the rest continue the next day', () => {
    const db = mk()
    db.prepare("INSERT INTO books (title, status, pos_chapter, at) VALUES ('B', 'reading', 3, '2026-11-01T00:00:00Z')").run()
    gameSync(db, NOW)
    expect(statXp(db).INT).toBe(0)
    db.prepare('UPDATE books SET pos_chapter = 12').run()
    gameSync(db, NOW)
    expect(statXp(db).INT).toBe(15)
    gameSync(db, '2026-11-08T20:00:00Z')
    expect(statXp(db).INT).toBe(15)
    gameSync(db, '2026-11-09T09:00:00Z')
    expect(statXp(db).INT).toBe(30)
    db.prepare('UPDATE books SET pos_chapter = 5').run() // moving back pays nothing
    gameSync(db, '2026-11-10T09:00:00Z')
    expect(statXp(db).INT).toBe(30)
    expect(gold(db)).toBe(0)
  })
  it('an exercise session → 10 STR + 5 gold, once a day, whatever its length', () => {
    const db = mk()
    db.prepare("INSERT INTO exercise_sessions (start, end, type) VALUES ('2026-11-08T07:00:00Z', '2026-11-08T07:30:00Z', 'run'), ('2026-11-08T08:00:00Z', '2026-11-08T08:05:00Z', 'walk')").run()
    gameSync(db, NOW); gameSync(db, NOW)
    expect(statXp(db).STR).toBe(10)
    expect(gold(db)).toBe(5)
  })
  it('a completed fun block pays 3 SPIRIT once a day, no gold', () => {
    const db = mk()
    db.prepare("INSERT INTO blocks (side, lane, planned_min, started_at, ended_at, completed, notified) VALUES ('life', 'fun', 20, '2026-11-08T06:00:00Z', '2026-11-08T06:20:00Z', 1, 1), ('life', 'fun', 20, '2026-11-08T07:00:00Z', '2026-11-08T07:20:00Z', 1, 1)").run()
    gameSync(db, NOW)
    expect(statXp(db).SPIRIT).toBe(3)
    expect(gold(db)).toBe(0)
  })
})
