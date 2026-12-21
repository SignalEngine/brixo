import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { awardXp } from '../src/day.js'
import { buffMult, buffsToday } from '../src/game/buffs.js'
import { ensureSeasonIntro, seasonAt, seasonView, THEMES } from '../src/game/seasons.js'
import { gameSync } from '../src/game/sync.js'
import { award, gold, insertRow } from '../src/game/ledger.js'

const START = '2026-11-01T00:00:00Z'
const mk = () => { const db = openDb(':memory:'); db.prepare("UPDATE settings SET value = ? WHERE key = 'game_start'").run(START); return db }
const count = (db: ReturnType<typeof openDb>, like: string) => (db.prepare('SELECT COUNT(*) AS n FROM xp_events WHERE reason LIKE ?').get(like) as { n: number }).n

describe('seasons', () => {
  it('day 41 is season 0, day 42 is season 1 with the next theme', () => {
    const db = mk()
    expect(seasonAt(db, '2026-12-12T12:00:00Z')).toMatchObject({ n: 0, name: THEMES[0].name, daysLeft: 0 }) // Nov 1 + 41 days
    expect(seasonAt(db, '2026-12-13T12:00:00Z')).toMatchObject({ n: 1, name: THEMES[1].name, stats: ['STR', 'FOCUS'], daysLeft: 41 })
    expect(seasonAt(db, '2026-10-31T12:00:00Z')).toBeNull()
  })
  it('the season buff applies only to the season stats (+25%)', () => {
    const db = mk()
    const at = '2026-12-14T12:00:00Z' // Iron Spring: STR and FOCUS
    expect(buffMult(db, 'STR', at)).toBe(1.25)
    expect(buffMult(db, 'FOCUS', at)).toBe(1.25)
    expect(buffMult(db, 'VIT', at)).toBe(1)
    expect(buffsToday(db, at).map((b) => b.id)).toEqual(['season'])
    expect(awardXp(db, 'task', at, '1')).toBe(13) // FOCUS 10 × 1.25
  })
  it('600 season XP pays the title once (50 gold) and the title names the theme', () => {
    const db = mk()
    for (let i = 0; i < 6; i++) insertRow(db, { reason: `t${i}`, points: 100, at: `2026-11-1${i}T12:00:00Z`, stat: 'FOCUS' })
    gameSync(db, '2026-11-20T09:00:00Z'); gameSync(db, '2026-11-20T09:01:00Z')
    expect(count(db, 'seasontitle:%')).toBe(1)
    expect(db.prepare("SELECT meta FROM xp_events WHERE reason = 'seasontitle:0'").get()).toEqual({ meta: '{"title":"Season of the Long Night Veteran"}' })
    expect(gold(db)).toBe(50)
  })
  it('599 season XP pays no title; earlier-season XP does not count toward a later one', () => {
    const db = mk()
    insertRow(db, { reason: 'a', points: 599, at: '2026-11-10T12:00:00Z', stat: 'FOCUS' })
    gameSync(db, '2026-11-20T09:00:00Z')
    expect(count(db, 'seasontitle:%')).toBe(0)
    insertRow(db, { reason: 'b', points: 500, at: '2026-12-13T12:00:00Z', stat: 'FOCUS' })
    gameSync(db, '2026-12-14T09:00:00Z')
    expect(count(db, 'seasontitle:%')).toBe(0)
  })
  it('intro: the ai line once per season; a throwing ai stores the fixed line', async () => {
    const db = mk()
    let calls = 0
    await ensureSeasonIntro(db, { seasonIntro: async () => { calls++; return 'The nights grow long.' } }, '2026-11-05T09:00:00Z')
    await ensureSeasonIntro(db, { seasonIntro: async () => { calls++; return 'again' } }, '2026-11-06T09:00:00Z')
    expect(calls).toBe(1)
    expect(seasonView(db, '2026-11-06T09:00:00Z')).toMatchObject({ n: 0, intro: 'The nights grow long.', daysLeft: 36, seasonXp: 0, titleAt: 600 })
    const db2 = mk()
    await ensureSeasonIntro(db2, { seasonIntro: async () => { throw new Error('down') } }, '2026-11-05T09:00:00Z')
    expect(seasonView(db2, '2026-11-05T09:00:00Z')?.intro).toBe('Season of the Long Night begins: Vitality and Intelligence grow faster for six weeks.')
    expect(count(db2, 'seasonintro:%')).toBe(1)
  })
  it('a finished season stores its recap once', () => {
    const db = mk()
    award(db, { key: 'x', stat: 'STR', xp: 10, at: '2026-11-05T12:00:00Z' })
    insertRow(db, { reason: 'record:steps_day:2026-11-06', points: 20, at: '2026-11-06T12:00:00Z', stat: 'STR', meta: { record: 'Best steps day: 9,000' } })
    gameSync(db, '2026-12-14T09:00:00Z'); gameSync(db, '2026-12-14T09:05:00Z')
    expect(count(db, 'seasonend:%')).toBe(1)
    const recap = JSON.parse((db.prepare("SELECT meta FROM xp_events WHERE reason = 'seasonend:0'").get() as { meta: string }).meta).recap
    expect(recap.xpByStat.STR).toBe(30)
    expect(recap.records).toEqual(['Best steps day: 9,000'])
  })
})
