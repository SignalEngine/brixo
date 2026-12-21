import { describe, it, expect } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openDb } from '../src/db.js'
import { fuelWeek } from '../src/kcal.js'

const TODAY = '2026-11-10'
const at = (d: string, hm: string) => `${d}T${hm}:00Z` // London is GMT in November
const meal = (db: DatabaseSync, kcal: number, protein: number | null, when: string) =>
  db.prepare("INSERT INTO logs (kind, side, name, kcal, protein_g, raw, at) VALUES ('meal','life','m',?,?,'m',?)").run(kcal, protein, when)
const weigh = (db: DatabaseSync, kg: number, when: string) =>
  db.prepare("INSERT INTO logs (kind, side, name, value, unit, raw, at) VALUES ('metric','life','weight',?,'kg','w',?)").run(kg, when)

describe('fuelWeek', () => {
  it('averages the 7 days before today, skips today and days under 1000 kcal', () => {
    const db = openDb(':memory:')
    meal(db, 2000, 100, at('2026-11-09', '12:00'))
    meal(db, 2400, 200, at('2026-11-08', '12:00'))
    meal(db, 500, 50, at('2026-11-07', '12:00')) // half-logged: left out
    meal(db, 3000, 300, at('2026-11-10', '12:00')) // today: left out
    meal(db, 1800, 9, at('2026-11-02', '12:00')) // 8 days back: outside
    const f = fuelWeek(db, TODAY)
    expect(f).toMatchObject({ avgKcal: 2200, avgProtein: 150, days: 2 })
  })

  it('no logged days -> nulls, never 0', () => {
    const f = fuelWeek(openDb(':memory:'), TODAY)
    expect(f).toEqual({ avgKcal: null, avgProtein: null, days: 0, weights: [], trend: [] })
  })

  it('weights: morning only, last of the day, last 28 days up to today', () => {
    const db = openDb(':memory:')
    weigh(db, 71, at('2026-11-09', '07:00'))
    weigh(db, 70, at('2026-11-09', '08:00')) // later morning wins
    weigh(db, 73, at('2026-11-09', '15:40')) // afternoon: not drawn
    weigh(db, 69.7, at('2026-11-10', '06:50')) // today counts
    weigh(db, 105, at('2026-10-01', '07:00')) // older than 28 days
    expect(fuelWeek(db, TODAY).weights).toEqual([{ day: '2026-11-09', kg: 70 }, { day: '2026-11-10', kg: 69.7 }])
  })

  it('trend is the mean of weigh-ins within ±3 days', () => {
    const db = openDb(':memory:')
    weigh(db, 70, at('2026-11-07', '07:00'))
    weigh(db, 71, at('2026-11-08', '07:00'))
    weigh(db, 70, at('2026-11-09', '07:00'))
    const t = fuelWeek(db, TODAY).trend
    expect(t[1].kg).toBeCloseTo(70.33, 2)
    expect(t.map((p) => p.day)).toEqual(['2026-11-07', '2026-11-08', '2026-11-09'])
  })

  it('a gap beyond 3 days does not smooth across', () => {
    const db = openDb(':memory:')
    weigh(db, 72, at('2026-11-01', '07:00'))
    weigh(db, 70, at('2026-11-09', '07:00'))
    expect(fuelWeek(db, TODAY).trend.map((p) => p.kg)).toEqual([72, 70])
  })
})
