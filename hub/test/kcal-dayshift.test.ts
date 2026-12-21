import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { kcalTarget } from '../src/kcal.js'
import { saveGym } from '../src/gym.js'

// 2026-10-28 is a Wednesday, 2026-10-29 a Thursday.
// days = the days Larkspur Lifts logged a session; weekTarget 3 sessions a week (0 = no Larkspur Lifts state).
const setup = (days: string[], weekTarget = 3) => {
  const db = openDb(':memory:')
  for (const [n, v, u] of [['height', 171, 'cm'], ['age', 36, 'years'], ['weight', 98.95, 'kg']] as const)
    db.prepare("INSERT INTO logs (kind, side, name, value, unit, raw, at) VALUES ('metric','life',?,?,?,?,'2026-09-01T07:00:00Z')").run(n, v, u, n)
  if (weekTarget) saveGym(db, { days, restDays: [], weekTarget, rampSteps: [], rampTicks: [], at: '', sessions: [] })
  return db
}

describe('gym/rest day calorie shift', () => {
  it('no Larkspur Lifts -> flat target', () => {
    expect(kcalTarget(setup([], 0), '2026-10-28T12:00:00Z')).toMatchObject({ target: 2160, dayShift: 0 })
  })
  it('3 a week, trained Wednesday: Wednesday +150, Thursday −113, week total unchanged', () => {
    const db = setup(['2026-10-28'])
    expect(kcalTarget(db, '2026-10-28T12:00:00Z')).toMatchObject({ target: 2310, dayShift: 150 })
    expect(kcalTarget(db, '2026-10-29T12:00:00Z')).toMatchObject({ target: 2047, dayShift: -113 })
    expect(Math.abs(3 * 150 + 4 * -113)).toBeLessThanOrEqual(4) // rounding only
  })
  // A watch-only strength workout is rated flat 5 METs, 4 above sitting: 30 min at 98.95 kg = 4 × 98.95 × 30 / 60 ≈ 198 kcal.
  const lift = (db: ReturnType<typeof setup>, start: string, min: number) =>
    db.prepare("INSERT INTO exercise_sessions (start, end, type, title) VALUES (?, ?, '70', NULL)").run(start, new Date(Date.parse(start) + min * 60_000).toISOString())
  it('the gym extra is the measured workout; the next rest day gives back that average', () => {
    const db = setup(['2026-10-28']); lift(db, '2026-10-28T18:00:00.000Z', 30)
    expect(kcalTarget(db, '2026-10-28T20:00:00Z')).toMatchObject({ dayShift: 198, shiftWhy: "today's 30 min workout" })
    expect(kcalTarget(db, '2026-10-29T12:00:00Z')).toMatchObject({ dayShift: -149, shiftWhy: 'rest day, gives back your usual +198 gym extra' }) // 198 × 3 / 4
  })
  it('a gym day before the workout uses the usual; a long one is capped at 300', () => {
    const db = setup(['2026-10-26', '2026-10-28']); lift(db, '2026-10-26T18:00:00.000Z', 30)
    expect(kcalTarget(db, '2026-10-28T08:00:00Z')).toMatchObject({ dayShift: 198, shiftWhy: "your usual workout, until today's is in" })
    lift(db, '2026-10-28T18:00:00.000Z', 90)
    expect(kcalTarget(db, '2026-10-28T20:00:00Z')).toMatchObject({ dayShift: 300 })
  })
  it('the day after a workout is a rest day, even on an old Wednesday gym-day setting (Robin, 2026-11-11)', () => {
    const db = setup(['2026-11-10'])
    db.prepare("INSERT INTO settings (key, value) VALUES ('training_days', 'mon,wed,fri')").run()
    expect(kcalTarget(db, '2026-11-11T09:00:00Z')).toMatchObject({ dayShift: -113, shiftWhy: 'rest day, gives back your usual +150 gym extra' })
  })
})
