import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { startTimer, timingSummary } from '../src/timing.js'

const T0 = Date.parse('2026-11-12T10:00:00Z')
const rows = (db: ReturnType<typeof openDb>, turn: string) =>
  Object.fromEntries((db.prepare('SELECT stage, ms FROM turn_timing WHERE turn = ?').all(turn) as { stage: string; ms: number }[]).map((r) => [r.stage, r.ms]))

describe('turn timing', () => {
  it('mark records ms since the previous mark, end writes a total', () => {
    const db = openDb(':memory:')
    let t = T0
    const timer = startTimer(db, 't1', 'app', () => t)
    t = T0 + 120; timer.mark('a')
    t = T0 + 3120; timer.mark('b')
    timer.extra('b_api', 2500)
    timer.end()
    expect(rows(db, 't1')).toEqual({ a: 120, b: 3000, b_api: 2500, total: 3120 })
    timer.end() // a second end writes nothing
    expect((db.prepare('SELECT COUNT(*) c FROM turn_timing').get() as { c: number }).c).toBe(4)
  })

  it('summary gives p50 and p95 per path and stage', () => {
    const db = openDb(':memory:')
    for (const [i, ms] of [100, 300, 200].entries()) {
      let t = T0
      const timer = startTimer(db, `t${i}`, 'app', () => t)
      t = T0 + ms; timer.mark('understand')
      timer.end()
    }
    const s = timingSummary(db, new Date(T0 - 1000).toISOString())
    expect(s.find((r) => r.path === 'app' && r.stage === 'understand')).toEqual({ path: 'app', stage: 'understand', n: 3, p50: 200, p95: 300 })
    expect(s.find((r) => r.stage === 'total')).toMatchObject({ n: 3, p50: 200 })
    expect(timingSummary(db, new Date(T0 + 60_000).toISOString())).toEqual([])
  })

  it('end prunes rows older than 14 days', () => {
    const db = openDb(':memory:')
    const ins = db.prepare('INSERT INTO turn_timing (at, turn, path, stage, ms) VALUES (?, ?, ?, ?, ?)')
    ins.run(new Date(T0 - 15 * 86_400_000).toISOString(), 'old', 'app', 'total', 5)
    ins.run(new Date(T0 - 13 * 86_400_000).toISOString(), 'recent', 'app', 'total', 5)
    startTimer(db, 'now', 'talk', () => T0).end()
    const turns = (db.prepare('SELECT DISTINCT turn FROM turn_timing ORDER BY turn').all() as { turn: string }[]).map((r) => r.turn)
    expect(turns).toEqual(['now', 'recent'])
  })
})
