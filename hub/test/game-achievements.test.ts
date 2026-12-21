import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { openDb } from '../src/db.js'
import { award, insertRow, unseenGains, statXp } from '../src/game/ledger.js'
import { ACHIEVEMENTS, achievementList, setAchievementsLive } from '../src/game/achievements.js'

const AT = '2026-11-08T10:00:00Z'
const mk = () => { const db = openDb(':memory:'); db.prepare("UPDATE settings SET value = '2026-11-01T00:00:00Z' WHERE key = 'game_start'").run(); return db }
type Row = { id: string; title: string; earned: boolean }
const ach = (db: ReturnType<typeof openDb>) => (db.prepare("SELECT reason, points, gold, stat, meta FROM xp_events WHERE reason LIKE 'ach:%'").all() as any[])
beforeEach(() => setAchievementsLive(true))
afterEach(() => setAchievementsLive(false))

describe('achievements', () => {
  it('production default is live (a fresh module, without the test setup file)', async () => {
    vi.resetModules()
    const fresh = await import('../src/game/achievements.js')
    expect(fresh.isAchievementsLive()).toBe(true)
  })
  it('catalogue: 30 entries, 10 hidden, unique ids', () => {
    expect(ACHIEVEMENTS).toHaveLength(30)
    expect(ACHIEVEMENTS.filter((a) => a.hidden)).toHaveLength(10)
    expect(new Set(ACHIEVEMENTS.map((a) => a.id)).size).toBe(30)
  })
  it('every achievement carries a valid stat; the *_d ones use their own; list rows (hidden too) carry it', () => {
    const STATS = ['STR', 'VIT', 'INT', 'FOCUS', 'SPIRIT', 'CHARISMA']
    for (const a of ACHIEVEMENTS) expect(STATS, a.id).toContain(a.stat)
    expect(ACHIEVEMENTS.find((a) => a.id === 'str_d')!.stat).toBe('STR')
    for (const [id, st] of [['vit_d', 'VIT'], ['int_d', 'INT'], ['focus_d', 'FOCUS'], ['spirit_d', 'SPIRIT'], ['charisma_d', 'CHARISMA']]) expect(ACHIEVEMENTS.find((a) => a.id === id)!.stat).toBe(st)
    for (const r of achievementList(mk()) as { stat?: string }[]) expect(STATS).toContain(r.stat)
  })
  it('First Blood fires on the first award and only once; the row pays 25 xp + 15 gold with no stat', () => {
    const db = mk()
    const g = award(db, { key: 'a', stat: 'FOCUS', xp: 10, at: AT })
    expect(g.map((x) => x.achievement).filter(Boolean)).toEqual(['First Blood'])
    award(db, { key: 'b', stat: 'FOCUS', xp: 10, at: AT })
    expect(ach(db)).toEqual([{ reason: 'ach:first_blood', points: 25, gold: 15, stat: null, meta: '{"achievement":"First Blood"}' }])
    expect(unseenGains(db).find((x) => x.achievement)?.achievement).toBe('First Blood')
  })
  it('an achievement row does not start another check loop (rows written once per id)', () => {
    const db = mk()
    for (let i = 0; i < 6; i++) award(db, { key: `k${i}`, stat: 'FOCUS', xp: 10, at: AT })
    const ids = ach(db).map((r) => r.reason)
    expect(new Set(ids).size).toBe(ids.length)
  })
  it('awards stamped before game_start earn no achievement', () => {
    const db = mk()
    award(db, { key: 'old', stat: 'FOCUS', xp: 10, at: '2026-10-01T10:00:00Z' })
    expect(ach(db)).toEqual([])
  })
  it('Hydra stays hidden (as ???) until 7 days of water awards run, then shows with its gear', () => {
    const db = mk()
    expect(achievementList(db).filter((a: Row) => a.id === 'hydra')).toEqual([])
    expect(achievementList(db).filter((a: Row) => a.id === 'hidden')).toHaveLength(10)
    for (let d = 1; d <= 7; d++) insertRow(db, { reason: `water:2026-11-0${d}`, points: 5, at: `2026-11-0${d}T12:00:00Z`, stat: 'VIT' })
    award(db, { key: 'x', stat: 'STR', xp: 1, at: AT })
    const h = ach(db).find((r) => r.reason === 'ach:hydra')!
    expect(JSON.parse(h.meta)).toEqual({ achievement: 'Hydra', gear: 'Water Flask' })
    const list = achievementList(db)
    expect(list.find((a: Row) => a.id === 'hydra')).toMatchObject({ earned: true, title: 'Hydra' })
    expect(list.filter((a: Row) => a.id === 'hidden')).toHaveLength(9)
  })
  it('Bookworm I at 10 chapters with its gloves; Level 5 gives the cloak; base rows do not count', () => {
    const db = mk()
    insertRow(db, { reason: 'int:1:base:3', points: 0, at: AT, stat: null })
    for (let c = 4; c <= 12; c++) insertRow(db, { reason: `int:1:${c}`, points: 5, at: AT, stat: 'INT' })
    award(db, { key: 'x', stat: 'STR', xp: 1, at: AT })
    expect(ach(db).some((r) => r.reason === 'ach:bookworm_1')).toBe(false) // 9 chapters
    insertRow(db, { reason: 'int:1:13', points: 5, at: AT, stat: 'INT' })
    award(db, { key: 'y', stat: 'STR', xp: 1, at: AT })
    expect(JSON.parse(ach(db).find((r) => r.reason === 'ach:bookworm_1')!.meta).gear).toBe('Ink-stained Gloves')
    award(db, { key: 'big', stat: 'FOCUS', xp: 800, at: AT }) // level 5 needs 800 xp
    expect(JSON.parse(ach(db).find((r) => r.reason === 'ach:level_5')!.meta).gear).toBe("Traveller's Cloak")
  })
  it('Night Owl: a reading log after 23:00 London', () => {
    const db = mk()
    db.prepare("INSERT INTO logs (kind, side, name, value, unit, raw, at) VALUES ('reading', 'life', 'b', 30, 'min', 'r', '2026-11-08T23:30:00Z')").run()
    award(db, { key: 'x', stat: 'STR', xp: 1, at: AT })
    expect(ach(db).some((r) => r.reason === 'ach:night_owl')).toBe(true)
    expect(statXp(db).STR).toBe(1)
  })
})
