import { describe, it, expect } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openDb } from '../src/db.js'
import { awardXp, revokeLogXp, revokeTaskXp, blockOnDay, laneMinutes, levelFor, localDay, streak, totalXp, weekStrip } from '../src/day.js'

// Seed helpers: a "task done" at midday UTC on the given London date.
const done = (db: DatabaseSync, day: string) =>
  db.prepare("INSERT INTO tasks (title, side, status, created_at, done_at) VALUES ('t', 'work', 'done', ?, ?)")
    .run(`${day}T08:00:00Z`, `${day}T12:00:00Z`)

const block = (db: DatabaseSync, day: string, lane: string | null, side: string, planned: number, completed: number) =>
  db.prepare(
    'INSERT INTO blocks (side, lane, planned_min, started_at, ended_at, completed, notified) VALUES (?, ?, ?, ?, ?, ?, 1)',
  ).run(side, lane, planned, `${day}T11:00:00Z`, `${day}T11:20:00Z`, completed)

describe('day logic', () => {
  it('localDay handles midnight and DST', () => {
    expect(localDay('2026-10-24T23:30:00Z')).toBe('2026-10-25') // BST, 00:30 local
    expect(localDay('2026-10-25T23:30:00Z')).toBe('2026-10-25') // GMT after the change
  })

  it('levelFor(0)=1, levelFor(50)=2, levelFor(200)=3', () => {
    expect(levelFor(0)).toBe(1)
    expect(levelFor(50)).toBe(2)
    expect(levelFor(200)).toBe(3)
  })

  it("awardXp('task') adds 10", () => {
    const db = openDb(':memory:')
    expect(awardXp(db, 'task', '2026-10-29T10:00:00Z')).toBe(10)
    expect(totalXp(db)).toBe(10)
    awardXp(db, 'block', '2026-10-29T10:00:00Z')
    awardXp(db, 'meal', '2026-10-29T10:00:00Z')
    awardXp(db, 'habit', '2026-10-29T10:00:00Z')
    awardXp(db, 'metric', '2026-10-29T10:00:00Z')
    expect(totalXp(db)).toBe(10 + 5 + 1 + 3 + 1) // a meal pays 1 since the game (2026-11-08)
  })

  it('game awards: important task 15 FOCUS + 3 gold; 50-min block 10', () => {
    const db = openDb(':memory:')
    db.prepare("INSERT INTO tasks (title, side, status, created_at, important) VALUES ('t', 'work', 'open', '2026-10-29T08:00:00Z', 1)").run()
    expect(awardXp(db, 'task', '2026-10-29T10:00:00Z', '1')).toBe(15)
    const r = db.prepare("SELECT stat, gold, points FROM xp_events WHERE reason = 'task:1'").get() as any
    expect(r).toMatchObject({ stat: 'FOCUS', gold: 3, points: 15 })
    expect(awardXp(db, 'block', '2026-10-29T11:00:00Z', undefined, 50)).toBe(10)
    expect(awardXp(db, 'block', '2026-10-29T12:00:00Z', undefined, 20)).toBe(5)
  })

  it('the 6th meal of a day pays 0 and leaves no row; removing it takes back nothing, removing an earlier one takes its own', () => {
    const db = openDb(':memory:')
    const t = (i: number) => `2026-10-29T1${i}:00:00Z`
    for (let i = 0; i < 5; i++) expect(awardXp(db, 'meal', t(i), `log:${i}`)).toBe(1)
    expect(awardXp(db, 'meal', t(5), 'log:5')).toBe(0)
    expect(totalXp(db)).toBe(5)
    revokeLogXp(db, { id: 5, kind: 'meal', at: t(5) }, '2026-10-29T18:00:00Z')
    expect(db.prepare("SELECT COUNT(*) AS n FROM xp_events WHERE reason LIKE 'undo:%' OR reason LIKE 'zero:%'").get()).toEqual({ n: 0 })
    expect(totalXp(db)).toBe(5)
    revokeLogXp(db, { id: 0, kind: 'meal', at: t(0) }, '2026-10-29T18:01:00Z') // the first, which did pay
    expect(totalXp(db)).toBe(4)
  })

  it('revoking a task takes back the paid xp and gold, once', () => {
    const db = openDb(':memory:')
    awardXp(db, 'task', '2026-10-29T10:00:00Z', '7')
    revokeTaskXp(db, 7, '2026-10-29T11:00:00Z'); revokeTaskXp(db, 7, '2026-10-29T11:01:00Z')
    expect(totalXp(db)).toBe(0)
    expect(db.prepare('SELECT SUM(gold) AS g FROM xp_events').get()).toEqual({ g: 0 })
  })

  it('streak forgives 2 misses in a week, resets on 3rd', () => {
    const db = openDb(':memory:')
    // week of Mon 2026-10-12: active Mon, Thu, Fri, Sat, Sun; Tue + Wed missed
    for (const d of ['12', '15', '16', '17', '18']) done(db, `2026-10-${d}`)
    expect(streak(db, '2026-10-18')).toMatchObject({ days: 5, skipsLeftThisWeek: 0 })

    // next week: Mon 19 missed (1 miss, forgiven), Tue 20 active -> run continues
    done(db, '2026-10-20')
    expect(streak(db, '2026-10-20')).toMatchObject({ days: 6, skipsLeftThisWeek: 1 })

    // 3 misses in one week (Tue, Wed, Thu) reset the run; Fri starts again
    const db2 = openDb(':memory:')
    done(db2, '2026-10-12')
    done(db2, '2026-10-16')
    expect(streak(db2, '2026-10-16').days).toBe(1)
  })

  it('freshStart true on Monday', () => {
    const db = openDb(':memory:')
    expect(streak(db, '2026-10-26').freshStart).toBe(true)
    expect(streak(db, '2026-10-27').freshStart).toBe(false)
  })

  it('laneMinutes sums only completed blocks', () => {
    const db = openDb(':memory:')
    block(db, '2026-10-29', 'client', 'work', 20, 1)
    block(db, '2026-10-29', 'client', 'work', 20, 1)
    block(db, '2026-10-29', 'own', 'work', 20, 1)
    block(db, '2026-10-29', 'client', 'work', 20, 0) // not completed
    block(db, '2026-10-29', null, 'life', 5, 1)
    block(db, '2026-10-28', 'own', 'work', 20, 1) // other day
    expect(laneMinutes(db, '2026-10-29')).toEqual({ client: 40, own: 20, life: 5, fun: 0 })
  })

  describe('weekStrip', () => {
    // 2026-10-26 is a Monday; today = Thursday 2026-10-29
    const days = ['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01']
    const states = (db: DatabaseSync) => weekStrip(db, '2026-10-29').map((w) => w.state)

    it('is Monday to Sunday of the current week', () => {
      expect(weekStrip(openDb(':memory:'), '2026-10-29').map((w) => w.day)).toEqual(days)
      expect(weekStrip(openDb(':memory:'), '2026-11-01').map((w) => w.day)).toEqual(days) // Sunday
      expect(weekStrip(openDb(':memory:'), '2026-10-26').map((w) => w.day)).toEqual(days) // Monday
    })

    it('marks done, forgiven skip, future', () => {
      const db = openDb(':memory:')
      done(db, '2026-10-26'); done(db, '2026-10-28'); done(db, '2026-10-29')
      expect(states(db)).toEqual(['done', 'skip', 'done', 'done', 'future', 'future', 'future'])
    })

    it('a block counts as active; only completed ones', () => {
      const db = openDb(':memory:')
      block(db, '2026-10-26', 'client', 'work', 20, 1); block(db, '2026-10-27', 'client', 'work', 20, 0)
      expect(states(db).slice(0, 3)).toEqual(['done', 'skip', 'skip'])
    })

    it('a third miss in the week is none, not skip; today not yet done is none', () => {
      const db = openDb(':memory:')
      done(db, '2026-10-25') // Sunday before: starts the streak
      expect(states(db)).toEqual(['skip', 'skip', 'none', 'none', 'future', 'future', 'future'])
    })

    it('days before the first ever active day are none', () => {
      const db = openDb(':memory:')
      done(db, '2026-10-28')
      expect(states(db)).toEqual(['none', 'none', 'done', 'none', 'future', 'future', 'future'])
    })
  })
})

describe('blockOnDay', () => {
  it('a block crossing midnight belongs to the day it ended too', () => {
    const b = { startedAt: '2026-10-29T23:50:00.000Z', endedAt: '2026-10-30T00:10:00.000Z' }
    expect(blockOnDay(b, localDay(b.startedAt))).toBe(true)
    expect(blockOnDay(b, localDay(b.endedAt))).toBe(true)
    expect(blockOnDay({ startedAt: b.startedAt, endedAt: null }, localDay(b.endedAt))).toBe(false)
  })
})
