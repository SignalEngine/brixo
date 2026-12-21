import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { gameSync } from '../src/game/sync.js'
import { recordList } from '../src/game/records.js'

const mk = () => {
  const db = openDb(':memory:')
  db.prepare("UPDATE settings SET value = '2026-11-01T00:00:00Z' WHERE key = 'game_start'").run()
  for (let d = 1; d <= 9; d++) db.prepare("INSERT INTO xp_events (reason, points, at, meta) VALUES (?, 0, ?, '{\"bank\":0}')").run(`restbank:2026-11-0${d}`, `2026-11-0${d}T12:00:00Z`) // keep rested XP out of the way
  return db
}
const steps = (db: ReturnType<typeof openDb>, day: string, n: number) => db.prepare('INSERT OR REPLACE INTO steps (day, count, at) VALUES (?, ?, ?)').run(day, n, `${day}T20:00:00Z`)
const recs = (db: ReturnType<typeof openDb>) => db.prepare("SELECT reason, points, gold, stat, meta FROM xp_events WHERE reason LIKE 'record:%'").all() as any[]

describe('records', () => {
  it('the first finished day is a baseline and pays 0; a tie pays 0; beating it pays once', () => {
    const db = mk()
    steps(db, '2026-11-02', 5000)
    gameSync(db, '2026-11-03T08:00:00Z')
    expect(recs(db)).toEqual([])
    expect(recordList(db)).toEqual([{ id: 'steps_day', label: 'Best steps day: 5,000', value: 5000 }])
    steps(db, '2026-11-03', 5000) // tie
    gameSync(db, '2026-11-04T08:00:00Z')
    expect(recs(db)).toEqual([])
    steps(db, '2026-11-04', 6500) // beats by 1,500
    gameSync(db, '2026-11-05T08:00:00Z'); gameSync(db, '2026-11-05T09:00:00Z')
    expect(recs(db)).toEqual([{ reason: 'record:steps_day:2026-11-04', points: 20, gold: 10, stat: 'STR', meta: '{"record":"Best steps day: 6,500"}' }])
    steps(db, '2026-11-05', 6000) // lower: nothing
    gameSync(db, '2026-11-06T08:00:00Z')
    expect(recs(db)).toHaveLength(1)
  })
  it('today is never a record: a day only counts once it has finished', () => {
    const db = mk()
    steps(db, '2026-11-02', 4000); steps(db, '2026-11-03', 9000)
    gameSync(db, '2026-11-03T22:00:00Z')
    expect(recs(db)).toEqual([])
    expect(recordList(db)[0].value).toBe(4000)
  })
  it('best focus week needs an earlier week; the new week pays once', () => {
    const db = mk()
    const blk = (end: string, min: number) => db.prepare("INSERT INTO blocks (side, lane, planned_min, started_at, ended_at, completed, notified) VALUES ('work', NULL, ?, ?, ?, 1, 1)").run(min, new Date(Date.parse(end) - min * 60_000).toISOString(), end)
    blk('2026-10-27T10:00:00Z', 60) // week of Mon 26 Oct: baseline 60 min
    blk('2026-11-03T10:00:00Z', 90) // week of Mon 2 Nov: 90 min
    gameSync(db, '2026-11-09T08:00:00Z'); gameSync(db, '2026-11-09T09:00:00Z')
    expect(recs(db).map((r) => [r.reason, r.stat, JSON.parse(r.meta).record])).toEqual([['record:focus_week:2026-11-02', 'FOCUS', 'Best focus week: 1h 30m']])
  })
})
