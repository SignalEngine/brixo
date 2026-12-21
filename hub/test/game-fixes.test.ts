import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { openDb } from '../src/db.js'
import { awardXp, revokeKey, revokeLogXp, revokeTaskXp, totalXp } from '../src/day.js'
import { setAchievementsLive } from '../src/game/achievements.js'
import { award, gold, insertRow, statXp } from '../src/game/ledger.js'
import { restedLeft, restToday } from '../src/game/rest.js'
import { gameSync } from '../src/game/sync.js'
import { kcalTarget } from '../src/kcal.js'
import { offerQuests, pickQuest, checkQuests } from '../src/game/quests.js'
import { addTreat, claimTreat } from '../src/game/shop.js'
import { fakeAi } from './fakes.js'

const mk = (start = '2026-11-01T00:00:00Z') => {
  const db = openDb(':memory:')
  db.prepare("UPDATE settings SET value = ? WHERE key = 'game_start'").run(start)
  for (let d = 1; d <= 9; d++) db.prepare("INSERT INTO xp_events (reason, points, at, meta) VALUES (?, 0, ?, '{\"bank\":0}')").run(`restbank:2026-11-0${d}`, `2026-11-0${d}T12:00:00Z`) // keep empty-day banking out of the way
  return db
}
const NOW = '2026-11-08T12:00:00Z'
const count = (db: ReturnType<typeof openDb>, like: string) => (db.prepare('SELECT COUNT(*) AS n FROM xp_events WHERE reason LIKE ?').get(like) as { n: number }).n

describe('1. undo also takes back the rested bonus and returns the bank', () => {
  it('task, meal and keyed (people) undo all return the rested bank', () => {
    const db = mk()
    restToday(db, NOW)
    awardXp(db, 'task', NOW, '1')
    expect(restedLeft(db)).toBe(40)
    revokeTaskXp(db, 1, '2026-11-08T13:00:00Z')
    expect(restedLeft(db)).toBe(50)
    expect(statXp(db).FOCUS).toBe(0)
    awardXp(db, 'meal', NOW, 'log:1')
    expect(restedLeft(db)).toBe(49)
    revokeLogXp(db, { id: 1, kind: 'meal', at: NOW }, '2026-11-08T13:00:00Z')
    expect(restedLeft(db)).toBe(50)
    award(db, { key: 'people:7', stat: 'CHARISMA', xp: 5, gold: 2, at: NOW })
    expect(restedLeft(db)).toBe(45)
    revokeKey(db, 'people:7', '2026-11-08T13:00:00Z'); revokeKey(db, 'people:7', '2026-11-08T13:01:00Z')
    expect(restedLeft(db)).toBe(50)
    expect(statXp(db).CHARISMA).toBe(0)
    expect(gold(db)).toBe(0)
  })
  it('level rows earned stay after an undo', () => {
    const db = mk()
    award(db, { key: 'big', stat: 'FOCUS', xp: 50, gold: 3, at: NOW })
    revokeKey(db, 'big', '2026-11-08T13:00:00Z')
    expect(count(db, 'level:2')).toBe(1)
    expect(gold(db)).toBe(50) // the level-up gold stays; only the award's own 3 goes
  })
})

describe('2. caps count net of undos', () => {
  it('an undone meal frees cap space; an undo today of a past day does not free today', () => {
    const db = mk()
    for (let i = 0; i < 5; i++) awardXp(db, 'meal', `2026-11-08T0${i}:00:00Z`, `log:${i}`)
    expect(awardXp(db, 'meal', '2026-11-08T08:00:00Z', 'log:5')).toBe(0)
    revokeLogXp(db, { id: 5, kind: 'meal', at: '2026-11-08T08:00:00Z' }, '2026-11-08T09:00:00Z') // paid nothing, frees nothing
    revokeLogXp(db, { id: 4, kind: 'meal', at: '2026-11-08T04:00:00Z' }, '2026-11-08T09:01:00Z') // paid: frees 1
    expect(awardXp(db, 'meal', '2026-11-08T10:00:00Z', 'log:6')).toBe(1)
    expect(awardXp(db, 'meal', '2026-11-08T10:01:00Z', 'log:7')).toBe(0)
  })
  it('people cap: 3 paid, undo one, a new one pays 5', () => {
    const db = mk()
    for (let i = 1; i <= 3; i++) award(db, { key: `people:${i}`, stat: 'CHARISMA', xp: 5, at: NOW, capKey: 'people', cap: 15 })
    expect(award(db, { key: 'people:4', stat: 'CHARISMA', xp: 5, at: NOW, capKey: 'people', cap: 15 })).toEqual([])
    revokeKey(db, 'people:2', NOW)
    expect(award(db, { key: 'people:5', stat: 'CHARISMA', xp: 5, at: NOW, capKey: 'people', cap: 15 })[0].xp).toBe(5)
  })
  it("undoing yesterday's award today does not free today's cap", () => {
    const db = mk()
    for (let i = 1; i <= 3; i++) award(db, { key: `people:${i}`, stat: 'CHARISMA', xp: 5, at: NOW, capKey: 'people', cap: 15 })
    award(db, { key: 'people:old', stat: 'CHARISMA', xp: 5, at: '2026-11-07T12:00:00Z', capKey: 'people', cap: 15 })
    revokeKey(db, 'people:old', NOW)
    expect(award(db, { key: 'people:9', stat: 'CHARISMA', xp: 5, at: NOW, capKey: 'people', cap: 15 })).toEqual([]) // today is still full
  })
})

describe('3. each sleep row is stamped at its own wake day', () => {
  it('two nights synced together stamp at their own wake times', () => {
    const db = mk()
    const s = (a: string, b: string) => db.prepare("INSERT INTO sleep_sessions (start, end, duration_s, stages) VALUES (?, ?, 27000, '[]')").run(a, b)
    s('2026-11-06T23:00:00Z', '2026-11-07T06:30:00Z'); s('2026-11-07T23:00:00Z', '2026-11-08T06:45:00Z')
    gameSync(db, NOW)
    const at = (k: string) => (db.prepare('SELECT at FROM xp_events WHERE reason = ?').get(k) as { at: string }).at
    expect(at('sleep:2026-11-07')).toBe('2026-11-07T06:30:00Z')
    expect(at('sleep:2026-11-07:top')).toBe('2026-11-07T06:30:00Z')
    expect(at('sleep:2026-11-08')).toBe('2026-11-08T06:45:00Z')
  })
})

describe('4. mutable sources are re-evaluated for recent days', () => {
  const profile = (db: ReturnType<typeof openDb>) => { for (const [n, v, u] of [['height', 171, 'cm'], ['age', 36, 'years'], ['weight', 98.95, 'kg']] as const) db.prepare("INSERT INTO logs (kind, side, name, value, unit, raw, at) VALUES ('metric', 'life', ?, ?, ?, ?, '2026-10-01T08:00:00Z')").run(n, v, u, n) }
  it('a day judged empty then edited into range pays on the next sync, once; a later fail keeps the pay', () => {
    const db = mk(); profile(db)
    gameSync(db, NOW)
    expect(count(db, 'kcal:2026-11-07')).toBe(0)
    const target = kcalTarget(db, '2026-11-07T12:00:00Z')!.target
    db.prepare("INSERT INTO logs (kind, side, name, kcal, raw, at) VALUES ('meal', 'life', 'm', ?, 'm', '2026-11-07T12:00:00Z')").run(target)
    gameSync(db, NOW); gameSync(db, NOW)
    expect(count(db, 'kcal:2026-11-07')).toBe(1)
    db.prepare("UPDATE logs SET kcal = 100 WHERE kind = 'meal'").run()
    gameSync(db, NOW)
    expect(count(db, 'kcal:2026-11-07')).toBe(1)
    expect(statXp(db).VIT).toBeGreaterThanOrEqual(5)
  })
  it('a day older than 3 days is final', () => {
    const db = mk(); profile(db)
    gameSync(db, NOW)
    const target = kcalTarget(db, '2026-11-02T12:00:00Z')!.target
    db.prepare("INSERT INTO logs (kind, side, name, kcal, raw, at) VALUES ('meal', 'life', 'm', ?, 'm', '2026-11-02T12:00:00Z')").run(target)
    gameSync(db, NOW)
    expect(count(db, 'kcal:2026-11-02')).toBe(0)
  })
  it('a step total that grows after the day ended revises the record', () => {
    const db = mk()
    const steps = (d: string, n: number) => db.prepare('INSERT OR REPLACE INTO steps (day, count, at) VALUES (?, ?, ?)').run(d, n, `${d}T20:00:00Z`)
    steps('2026-11-02', 5000); steps('2026-11-03', 5000)
    gameSync(db, '2026-11-04T08:00:00Z')
    expect(count(db, 'record:%')).toBe(0)
    steps('2026-11-03', 7000) // the watch syncs the rest of yesterday late
    gameSync(db, '2026-11-04T09:00:00Z'); gameSync(db, '2026-11-04T09:01:00Z')
    expect(count(db, 'record:steps_day:2026-11-03')).toBe(1)
  })
})

describe('5. bed_by ignores naps', () => {
  it('a 30-minute sleep inside the window does not pass the quest', async () => {
    const db = openDb(':memory:')
    await offerQuests(db, fakeAi({ gameQuests: async () => [{ title: 'Bed by 23:30', kind: 'bed_by', target: '23:30' }] }), '2026-11-04T07:30:00Z')
    pickQuest(db, '2026-11-04', 1)
    db.prepare("INSERT INTO sleep_sessions (start, end, duration_s, stages) VALUES ('2026-11-04T19:00:00Z', '2026-11-04T19:30:00Z', 1800, '[]')").run()
    checkQuests(db, '2026-11-05T07:00:00Z')
    expect((db.prepare('SELECT status FROM quests WHERE slot = 1').get() as { status: string }).status).toBe('picked')
  })
})

describe('6. achievements are also checked at the end of gameSync', () => {
  beforeEach(() => setAchievementsLive(true))
  afterEach(() => setAchievementsLive(false))
  it('a treat claim earns Treat Yourself, and level gold earns Gold Hoard, on the next sync', () => {
    const db = mk()
    award(db, { key: 'first', stat: 'FOCUS', xp: 1, at: NOW })
    insertRow(db, { reason: 'gift', points: 0, gold: 600, at: NOW, stat: null })
    const t = addTreat(db, 'film', 10, NOW)!
    claimTreat(db, t.id, NOW)
    expect(count(db, 'ach:treat_yourself')).toBe(0)
    gameSync(db, NOW)
    expect(count(db, 'ach:treat_yourself')).toBe(1)
    expect(count(db, 'ach:gold_hoard')).toBe(1)
    gameSync(db, NOW)
    expect(count(db, 'ach:%')).toBe(count(db, 'ach:%'))
    expect(totalXp(db)).toBeGreaterThan(0)
  })
})
