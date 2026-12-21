// Brixo 2b A3: sex comes from the setting, then BODY_SEX, then DEFAULT_SEX; null = no calorie target, protein target stays.
import { describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openDb } from '../src/db.js'
import { DEFAULT_SEX, kcalTarget, profileSex, readProfile } from '../src/kcal.js'
import { proteinTarget } from '../src/evening.js'
import { noTargetLine } from '../src/deskCards.js'

const NOW = '2026-10-29T12:00:00Z'
const metric = (db: DatabaseSync, name: string, value: number, unit: string) =>
  db.prepare("INSERT INTO logs (kind, side, name, value, unit, raw, at) VALUES ('metric','life',?,?,?,?,?)").run(name, value, unit, name, '2026-09-01T07:00:00Z')
const body = (db: DatabaseSync) => { metric(db, 'weight', 80, 'kg'); metric(db, 'height', 175, 'cm'); metric(db, 'age', 40, 'years') }
const setSex = (db: DatabaseSync, v: string) => db.prepare("INSERT INTO settings (key, value) VALUES ('sex', ?)").run(v)

describe('profile sex', () => {
  it('copy: no setting, no env = no sex, no calorie target', () => {
    const db = openDb(':memory:'); body(db)
    expect(DEFAULT_SEX).toBeNull()
    expect(profileSex(db, {})).toBeNull()
    expect(readProfile(db, {})).toBeNull()
  })
  it('setting beats BODY_SEX beats the default', () => {
    const db = openDb(':memory:'); body(db)
    expect(readProfile(db, { BODY_SEX: 'female' })?.male).toBe(false)
    expect(readProfile(db, { BODY_SEX: 'other' })).toBeNull()
    setSex(db, 'male'); expect(readProfile(db, { BODY_SEX: 'female' })?.male).toBe(true)
    db.prepare("UPDATE settings SET value = 'female' WHERE key = 'sex'").run(); expect(readProfile(db, {})?.male).toBe(false)
  })
  it('no sex known (default null): no profile, no calorie target, protein target stays', () => {
    const db = openDb(':memory:'); body(db)
    expect(profileSex(db, {}, null)).toBeNull()
    expect(readProfile(db, {}, null)).toBeNull()
    expect(profileSex(db, { BODY_SEX: 'female' }, null)).toBe('female')
    expect(proteinTarget(db, '2026-10-29')).toBeGreaterThan(0)
    delete process.env.BODY_SEX
    expect(noTargetLine(db, null)).toBe('Add your sex in setup to get a calorie target.')
    expect(noTargetLine(db)).toBe('Add your sex in setup to get a calorie target.')
    process.env.BODY_SEX = 'male'
  })
})
