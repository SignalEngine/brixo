import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { awardXp } from '../src/day.js'
import { restToday, restedLeft } from '../src/game/rest.js'
import { kindStreak, streaks } from '../src/game/streaks.js'
import { gameSync } from '../src/game/sync.js'
import { statXp } from '../src/game/ledger.js'

const NOW = '2026-11-08T12:00:00Z'
const mk = () => { const db = openDb(':memory:'); db.prepare("UPDATE settings SET value = '2026-11-01T00:00:00Z' WHERE key = 'game_start'").run(); return db }
const days = (...ns: number[]) => new Set(ns.map((n) => new Date(Date.parse('2026-11-08T12:00:00Z') - n * 86400_000).toISOString().slice(0, 10)))

describe('rest', () => {
  it('resting twice in a day → one rest row, one bank', () => {
    const db = mk()
    expect(restToday(db, NOW)).toHaveLength(1)
    expect(restToday(db, '2026-11-08T15:00:00Z')).toEqual([])
    expect(db.prepare("SELECT COUNT(*) AS n FROM xp_events WHERE reason LIKE 'rest%'").get()).toEqual({ n: 2 })
    expect(restedLeft(db)).toBe(50)
    expect(statXp(db).SPIRIT).toBe(5)
  })
  it('after resting a 10 XP task also pays rested +10, and the 50 runs out after 5 tasks', () => {
    const db = mk()
    restToday(db, NOW)
    for (let i = 1; i <= 5; i++) awardXp(db, 'task', `2026-11-08T1${i}:00:00Z`, String(i))
    expect(db.prepare("SELECT COUNT(*) AS n, SUM(points) AS p FROM xp_events WHERE reason LIKE 'rested:%'").get()).toEqual({ n: 5, p: 50 })
    expect(restedLeft(db)).toBe(0)
    awardXp(db, 'task', '2026-11-08T17:00:00Z', '6')
    expect(db.prepare("SELECT COUNT(*) AS n FROM xp_events WHERE reason LIKE 'rested:%'").get()).toEqual({ n: 5 })
    expect(statXp(db).FOCUS).toBe(110)
  })
  it('an empty finished day banks 25; a day with activity does not; syncing again does not double it', () => {
    const db = mk()
    awardXp(db, 'task', '2026-11-05T12:00:00Z', '1')
    gameSync(db, NOW); gameSync(db, NOW)
    expect(db.prepare("SELECT reason FROM xp_events WHERE reason = 'restbank:2026-11-05'").get()).toBeUndefined()
    expect(db.prepare("SELECT meta FROM xp_events WHERE reason = 'restbank:2026-11-04'").get()).toEqual({ meta: '{"bank":25}' })
    expect(restedLeft(db)).toBe(25 * 6) // Nov 1,2,3,4,6,7
  })
})

describe('kindStreak', () => {
  it('misses on days −2 and −5 → the run continues; of7 = 5', () => {
    const hit = days(0, 1, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13)
    const r = kindStreak(hit, new Set(), '2026-11-08')
    expect(r.of7).toBe(5)
    expect(r.run).toBeGreaterThanOrEqual(10)
  })
  it('a third miss inside the same 7 days stops the run there', () => {
    const hit = days(0, 1, 3, 4, 7, 8, 9, 10) // misses at −2, −5, −6
    const r = kindStreak(hit, new Set(), '2026-11-08')
    expect(r.run).toBe(4) // 0, 1, 3, 4 — nothing from before the third miss
  })
  it('rest days count as hits in of7', () => {
    expect(kindStreak(days(0), days(1, 2), '2026-11-08').of7).toBe(3)
  })
  it('today not hit yet does not break a run that ended yesterday', () => {
    expect(kindStreak(days(1, 2, 3), new Set(), '2026-11-08').run).toBe(3)
  })
  it('streaks(): steps ≥ 7000 counted, others empty', () => {
    const db = mk()
    db.prepare("INSERT INTO steps (day, count, at) VALUES ('2026-11-08', 7500, ?), ('2026-11-07', 6999, ?)").run(NOW, NOW)
    const s = streaks(db, NOW)
    expect(s.map((x) => x.id)).toEqual(['sleep', 'steps', 'focus', 'dailies'])
    expect(s.find((x) => x.id === 'steps')!.of7).toBe(1)
    expect(s.find((x) => x.id === 'dailies')!.of7).toBe(0)
  })
})
