import { describe, it, expect } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openDb } from '../src/db.js'
import { createApi } from '../src/api.js'
import { bmr, seedTdee, kcalTarget, readProfile } from '../src/kcal.js'

const NOW = '2026-10-29T12:00:00Z'
const day = (n: number) => new Date(Date.parse(NOW) + n * 86_400_000).toISOString() // n days from NOW

const am = (n: number) => day(n).replace('T12:00:00', 'T07:00:00') // a morning weigh-in (London is GMT in these tests)
const pm = (n: number) => day(n).replace('T12:00:00', 'T15:40:00')

const metric = (db: DatabaseSync, name: string, value: number, unit: string | null, at = day(-40)) =>
  db.prepare("INSERT INTO logs (kind, side, name, value, unit, raw, at) VALUES ('metric','life',?,?,?,?,?)").run(name, value, unit, name, at)
const meal = (db: DatabaseSync, kcal: number, at: string) =>
  db.prepare("INSERT INTO logs (kind, side, name, kcal, raw, at) VALUES ('meal','life','m',?,'m',?)").run(kcal, at)
const profile = (db: DatabaseSync) => { metric(db, 'height', 171, 'cm'); metric(db, 'age', 52, 'years') }

// Weigh-ins every day from `from` to `to` (days relative to NOW), falling kgPerWeek.
const weighDaily = (db: DatabaseSync, from: number, to: number, start: number, kgPerWeek: number) => {
  for (let d = from; d <= to; d++) metric(db, 'weight', start - (kgPerWeek / 7) * (d - from), 'kg', am(d))
}
const eatDaily = (db: DatabaseSync, from: number, to: number, kcal: number) => { for (let d = from; d <= to; d++) meal(db, kcal, day(d)) }

describe('kcal target', () => {
  it('BMR and seed target for Robin', () => {
    const p = { kg: 70.95, cm: 171, age: 52, male: true }
    expect(Math.round(bmr(p))).toBe(1523)
    expect(seedTdee(p)).toBe(2094)
    const db = openDb(':memory:'); profile(db); metric(db, 'weight', 70.95, 'kg')
    expect(kcalTarget(db, NOW)).toMatchObject({ target: 1670, tdee: 2094, bmr: 1523, source: 'estimate', fittedDay: null })
  })

  it('female uses the -161 constant', () => {
    expect(bmr({ kg: 70, cm: 170, age: 30, male: false })).toBe(700 + 1062.5 - 150 - 161)
  })

  it('missing profile piece -> null', () => {
    const db = openDb(':memory:')
    expect(kcalTarget(db, NOW)).toBeNull()
    profile(db)
    expect(kcalTarget(db, NOW)).toBeNull() // no weight
    metric(db, 'weight', 90, 'kg')
    expect(kcalTarget(db, NOW)).not.toBeNull()
  })

  it('latest weigh-in drives BMR; name is case-insensitive', () => {
    const db = openDb(':memory:'); profile(db)
    metric(db, 'Weight', 72, 'kg', day(-5)); metric(db, 'WEIGHT', 90, null, day(-1))
    expect(readProfile(db)!.kg).toBe(90)
  })

  it('target floor is 1500', () => {
    const db = openDb(':memory:')
    metric(db, 'height', 150, 'cm'); metric(db, 'age', 80, 'years'); metric(db, 'weight', 40, 'kg')
    expect(kcalTarget(db, NOW)!.target).toBe(1500)
  })

  const base = () => { const db = openDb(':memory:'); profile(db); return db }

  it('fits TDEE from a 2300 kcal/day, 0.5 kg/week loss', () => {
    const db = base()
    weighDaily(db, -40, -1, 72, 0.5); eatDaily(db, -21, -1, 2300)
    const r = kcalTarget(db, NOW)!
    expect(r.source).toBe('fitted')
    expect(Math.abs(r.tdee - 2729)).toBeLessThanOrEqual(60)
    expect(r.fittedDay).toBe('2026-10-29')
    expect(r).toMatchObject({ weighIns: 28, loggedDays: 21 })
  })

  it('a half-logged day (under 1000 kcal) is not a logged day', () => {
    const db = base()
    weighDaily(db, -40, -1, 72, 0.5); eatDaily(db, -21, -1, 2300)
    meal(db, 300, day(-22 + 21)) // tops up nothing: day -1 already counted
    const full = kcalTarget(db, NOW)!
    const db2 = base()
    weighDaily(db2, -40, -1, 72, 0.5); eatDaily(db2, -21, -2, 2300); meal(db2, 400, day(-1))
    expect(full.loggedDays).toBe(21)
    const r = kcalTarget(db2, NOW)!
    expect(r.loggedDays).toBe(20)
    expect(Math.abs(r.tdee - 2729)).toBeLessThanOrEqual(60) // the 400 kcal day did not drag it down
  })

  it('the weight goal sets the gap: 0.5 kg/week = 429, 0.25 = 214, stay = 0; bad value falls back to 0.5', () => {
    const db = base(); metric(db, 'weight', 71, 'kg')
    const t = () => kcalTarget(db, NOW)!
    const tdee = t().tdee
    expect(t()).toMatchObject({ goalKgWeek: 0.5, target: Math.round((tdee - 3000 / 7) / 10) * 10 })
    db.prepare("INSERT INTO settings (key, value) VALUES ('goal_kg_week', '0.25')").run()
    expect(t()).toMatchObject({ goalKgWeek: 0.25, target: Math.round((tdee - 1500 / 7) / 10) * 10 })
    db.prepare("UPDATE settings SET value = '0' WHERE key = 'goal_kg_week'").run()
    expect(t().target).toBe(Math.round(tdee / 10) * 10)
    db.prepare("UPDATE settings SET value = 'lots' WHERE key = 'goal_kg_week'").run()
    expect(t().goalKgWeek).toBe(0.5)
  })

  it('afternoon first weigh-in then flat mornings: no fit, no jump (the 2,789 case)', () => {
    const db = base(); metric(db, 'weight', 71.5, 'kg', pm(-9))
    for (let d = -8; d <= -3; d++) metric(db, 'weight', 69.7, 'kg', am(d))
    eatDaily(db, -7, -1, 2156)
    const r = kcalTarget(db, NOW)!
    expect(r).toMatchObject({ source: 'estimate', range: null, weighIns: 6 })
  })

  it('21 noisy days, true burn 2,400 at 1,900 intake: within 150 and the range holds 2,400', () => {
    const db = base()
    const noise = [0.3, -0.5, 0.1, 0.45, -0.2, -0.4, 0.5, 0.0, -0.3, 0.25, 0.4, -0.45, 0.15, -0.1, 0.35, -0.5, 0.2, -0.25, 0.05, 0.5, -0.35]
    noise.forEach((e, i) => metric(db, 'weight', 72 - (500 / 6000) * i + e, 'kg', am(-21 + i)))
    eatDaily(db, -21, -1, 1900)
    const r = kcalTarget(db, NOW)!
    expect(r.source).toBe('fitted')
    expect(Math.abs(r.tdee - 2400)).toBeLessThanOrEqual(150)
    expect(r.range![0]).toBeLessThanOrEqual(2400); expect(r.range![1]).toBeGreaterThanOrEqual(2400)
  })

  it('15 daily weigh-ins (14-day span) of flat weight at 2,150 intake: burn 2,150 ± 150', () => {
    const db = base(); weighDaily(db, -15, -1, 70, 0); eatDaily(db, -15, -1, 2150)
    const r = kcalTarget(db, NOW)!
    expect(r.source).toBe('fitted')
    expect(Math.abs(r.tdee - 2150)).toBeLessThanOrEqual(150)
  })

  it('one morning weigh-in 2 kg off its neighbours (hangover) is skipped by the fit', () => {
    const mk = (odd: boolean) => {
      const db = base(); weighDaily(db, -21, -1, 70, 0); eatDaily(db, -21, -1, 2150)
      if (odd) metric(db, 'weight', 68, 'kg', am(-3).replace('T07:00', 'T07:30'))
      return kcalTarget(db, NOW)!
    }
    const clean = mk(false), odd = mk(true)
    expect(odd.tdee).toBe(clean.tdee)
    expect(odd.weighIns).toBe(clean.weighIns - 1)
  })

  it('an afternoon weigh-in 1.5 kg high does not move the fit', () => {
    const mk = (extra: boolean) => {
      const db = base(); weighDaily(db, -21, -1, 70, 0); eatDaily(db, -21, -1, 2150)
      if (extra) metric(db, 'weight', 71.5, 'kg', pm(-10))
      return kcalTarget(db, NOW)!.tdee
    }
    expect(Math.abs(mk(true) - mk(false))).toBeLessThan(50)
  })

  it('too few morning weigh-ins or too short a span: no fit', () => {
    const db = base(); for (const d of [-20, -15, -10, -5, -1]) metric(db, 'weight', 72, 'kg', am(d))
    eatDaily(db, -21, -1, 2300)
    expect(kcalTarget(db, NOW)!.source).toBe('estimate')
    const db2 = base(); weighDaily(db2, -9, -1, 72, 0); eatDaily(db2, -21, -1, 2300) // 9 weigh-ins over 8 days
    expect(kcalTarget(db2, NOW)!.source).toBe('estimate')
  })

  it('a mistyped weigh-in moves the fitted burn by 300 at most', () => {
    const db = base(); weighDaily(db, -40, -1, 72, 0.5); eatDaily(db, -21, -1, 2300)
    const first = kcalTarget(db, NOW)!.tdee
    metric(db, 'weight', 198, 'kg', day(1))
    expect(kcalTarget(db, day(2))!.tdee).toBe(first + 300)
    metric(db, 'weight', 9.9, 'kg', day(2))
    expect(kcalTarget(db, day(3))!.tdee).toBe(first - 300)
  })

  it('a lighter body burns less between refits: 30 kcal/day per kg', () => {
    const db = base(); weighDaily(db, -40, -1, 72, 0.5); eatDaily(db, -21, -1, 2300)
    const first = kcalTarget(db, NOW)!.tdee
    const kg = readProfile(db)!.kg
    metric(db, 'weight', kg - 3, 'kg', day(1))
    expect(kcalTarget(db, day(2))!.tdee).toBe(first - 90)
  })

  it('freezes with 13 logged days', () => {
    const db = base(); weighDaily(db, -40, -1, 72, 0.5); eatDaily(db, -13, -1, 2300)
    expect(kcalTarget(db, NOW)!.source).toBe('estimate')
    eatDaily(db, -14, -14, 2300)
    expect(kcalTarget(db, NOW)!.source).toBe('fitted')
  })

  it('window excludes today', () => {
    const db = base(); weighDaily(db, -40, -1, 72, 0.5); eatDaily(db, -21, -1, 2300)
    meal(db, 9000, day(0)); metric(db, 'weight', 60, 'kg', day(0))
    const r = kcalTarget(db, NOW)!
    expect(Math.abs(r.tdee - 2729)).toBeLessThanOrEqual(60)
  })

  it('clamps to bmr x1.1 and x2.2', () => {
    const lo = base(); weighDaily(lo, -40, -1, 72, 0); eatDaily(lo, -21, -1, 1100)
    const b = bmr({ kg: 72 - 0, cm: 171, age: 52, male: true })
    expect(kcalTarget(lo, NOW)!.tdee).toBe(Math.round(b * 1.1))
    const hi = base(); weighDaily(hi, -40, -1, 72, 0); eatDaily(hi, -21, -1, 6000)
    expect(kcalTarget(hi, NOW)!.tdee).toBe(Math.round(b * 2.2))
  })

  it('refits no sooner than 7 days; frozen refit keeps the old value', () => {
    const db = base(); weighDaily(db, -40, -1, 72, 0.5); eatDaily(db, -21, -1, 2300)
    const first = kcalTarget(db, NOW)!.tdee
    eatDaily(db, -21, -1, 3500) // more food logged afterwards, same days
    expect(kcalTarget(db, day(5))!.tdee).toBe(first) // 5 days later: not due
    expect(kcalTarget(db, day(5))!.fittedDay).toBe('2026-10-29')
    // 40 days later the window is empty -> frozen -> old value kept, day unchanged
    const later = kcalTarget(db, day(40))!
    expect(later).toMatchObject({ tdee: first, fittedDay: '2026-10-29', source: 'fitted' })
  })

  it('held: no refit when one is due; the burn still follows his weight; released, it refits', () => {
    const db = base(); weighDaily(db, -40, -1, 72, 0.5); eatDaily(db, -21, -1, 2300)
    const kg = kcalTarget(db, NOW)!
    expect(kg.held).toBe(false)
    db.prepare("INSERT INTO settings (key, value) VALUES ('tdee_hold', '1')").run()
    weighDaily(db, 0, 20, 72 - (0.5 / 7) * 40, 0.5); eatDaily(db, 0, 20, 3000)
    const held = kcalTarget(db, day(21))!
    expect(held).toMatchObject({ held: true, fittedDay: '2026-10-29' })
    expect(Math.abs(held.tdee - kg.tdee)).toBeLessThan(100)
    db.prepare("DELETE FROM settings WHERE key = 'tdee_hold'").run()
    expect(kcalTarget(db, day(21))!).toMatchObject({ held: false, fittedDay: '2026-11-19' })
  })

  it('refits once 7 days have passed and the data qualifies', () => {
    const db = base(); weighDaily(db, -40, -1, 72, 0.5); eatDaily(db, -21, -1, 2300)
    const first = kcalTarget(db, NOW)!.tdee
    weighDaily(db, 0, 20, 72 - (0.5 / 7) * 40, 0.5); eatDaily(db, 0, 20, 3000)
    const r = kcalTarget(db, day(21))!
    expect(r.fittedDay).toBe('2026-11-19')
    expect(r.tdee).toBeGreaterThan(first + 300)
  })
})

describe('api wiring', () => {
  it('/api/today?side=life carries kcalTarget', async () => {
    const db = openDb(':memory:'); const app = createApi(db)
    expect((await (await app.request('/api/today?side=life')).json()).kcalTarget).toBeNull()
    profile(db); metric(db, 'weight', 70.95, 'kg')
    const j = await (await app.request('/api/today?side=life')).json()
    expect(j.kcalTarget).toMatchObject({ target: 1670, source: 'estimate' })
    expect((await (await app.request('/api/today?side=work')).json()).kcalTarget).toBeUndefined()
  })
})
