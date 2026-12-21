import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import { bodyToday, sleepRegularity } from '../src/body.js'
import { openDb } from '../src/db.js'
import { saveGym, type GymState } from '../src/gym.js'
import { createStore } from '../src/store.js'

const MON = '2026-11-09T09:00:00.000Z' // Monday, London = UTC in November
const TUE = '2026-11-10T09:00:00.000Z'
const day = (iso: string, back: number) => new Date(Date.parse(iso) - back * 86_400_000).toISOString().slice(0, 10)
const setup = () => { const db = openDb(':memory:'); return { db, store: createStore(db) } }
const steps = (db: ReturnType<typeof openDb>, d: string, n: number) => db.prepare('INSERT OR REPLACE INTO steps (day, count, at) VALUES (?, ?, ?)').run(d, n, `${d}T20:00:00.000Z`)
const fill = (db: ReturnType<typeof openDb>, iso: string, counts: number[]) => counts.forEach((n, i) => steps(db, day(iso, i + 1), n))
const floorOf = (db: ReturnType<typeof openDb>, iso: string) => bodyToday(db, iso).steps?.floor ?? null
const blank = { kcal: null, alcoholUnits: null, value: null, unit: null, proteinG: null, carbsG: null, fatG: null, photoPath: null }

describe('step floor', () => {
  it('is null with fewer than 7 days of counts', () => {
    const { db } = setup(); fill(db, TUE, [5000, 5000, 5000, 5000, 5000, 5000])
    expect(bodyToday(db, TUE).steps).toBeNull()
  })
  it('starts at the 14-day median rounded UP to 500', () => {
    const { db } = setup(); fill(db, TUE, [3100, 3100, 3100, 3100, 3100, 3100, 3100]) // median 3100 -> 3500
    expect(bodyToday(db, TUE).steps).toEqual({ today: 0, floor: 3500 })
    const e = setup(); fill(e.db, TUE, [3000, 3000, 3000, 3000, 3000, 3000, 3000]) // exact multiple stays
    expect(floorOf(e.db, TUE)).toBe(3000)
  })
  it('reports today from the steps table', () => {
    const { db } = setup(); fill(db, TUE, [3000, 3000, 3000, 3000, 3000, 3000, 3000]); steps(db, '2026-11-10', 3412)
    expect(bodyToday(db, TUE).steps).toEqual({ today: 3412, floor: 3000 })
  })
  it('rises 1000 on Monday after 5 of the previous 7 days met it, once', () => {
    const { db } = setup(); fill(db, TUE, [3000, 3000, 3000, 3000, 3000, 3000, 3000])
    expect(floorOf(db, TUE)).toBe(3000) // set on Tuesday 10 Nov
    // previous 7 days of Monday 16 Nov = 9..15 Nov: 5 meet 3000
    const MON2 = '2026-11-16T09:00:00.000Z'
    ;[9, 10, 11, 12, 13].forEach((d) => steps(db, `2026-11-${d}`, 3200)); steps(db, '2026-11-14', 100); steps(db, '2026-11-15', 100)
    expect(floorOf(db, MON2)).toBe(4000)
    expect(floorOf(db, MON2)).toBe(4000) // second call same Monday: no second raise
    expect(floorOf(db, '2026-11-17T09:00:00.000Z')).toBe(4000)
  })
  it('does not rise with only 4 of 7 days, and never drops', () => {
    const { db } = setup(); fill(db, TUE, [3000, 3000, 3000, 3000, 3000, 3000, 3000]); floorOf(db, TUE)
    ;[9, 10, 11, 12].forEach((d) => steps(db, `2026-11-${d}`, 3200)); ;[13, 14, 15].forEach((d) => steps(db, `2026-11-${d}`, 100))
    expect(floorOf(db, '2026-11-16T09:00:00.000Z')).toBe(3000)
    for (let d = 1; d <= 30; d++) steps(db, day('2026-12-01T09:00:00.000Z', d), 50) // median collapses; floor stays
    expect(floorOf(db, '2026-12-01T09:00:00.000Z')).toBe(3000)
  })
  it('stops at 8000, including a start above it', () => {
    const { db } = setup(); fill(db, TUE, Array(7).fill(9000)); expect(floorOf(db, TUE)).toBe(8000)
    const e = setup(); fill(e.db, TUE, Array(7).fill(7500)); floorOf(e.db, TUE)
    for (let d = 9; d <= 15; d++) steps(e.db, `2026-11-${d}`, 9000)
    expect(floorOf(e.db, '2026-11-16T09:00:00.000Z')).toBe(8000) // 7500 + 1000 capped
    for (let d = 16; d <= 22; d++) steps(e.db, `2026-11-${d}`, 9000)
    expect(floorOf(e.db, '2026-11-23T09:00:00.000Z')).toBe(8000)
  })
  it('does not raise on the Monday it was set', () => {
    const { db } = setup(); fill(db, MON, Array(7).fill(5000))
    expect(floorOf(db, MON)).toBe(5000)
    expect(floorOf(db, MON)).toBe(5000)
  })
})

describe('lifts', () => {
  const g = (days: string[], ticks: GymState['rampTicks'] = []): GymState => ({ days, restDays: [], weekTarget: 3, rampSteps: [], rampTicks: ticks, at: TUE, sessions: [] })
  it('is null with no gym state', () => { expect(bodyToday(setup().db, TUE).lifts).toBeNull() })
  it('counts days since Monday and the ramp tick today', () => {
    const { db } = setup()
    saveGym(db, g(['2026-11-07', '2026-11-09', '2026-11-10'], [{ iso: '2026-11-10', label: 'Press-ups' }]))
    expect(bodyToday(db, TUE).lifts).toEqual({ done: 2, target: 3, rampToday: true })
    saveGym(db, g(['2026-11-09'], [{ iso: '2026-11-09', label: 'Press-ups' }]))
    expect(bodyToday(db, TUE).lifts).toEqual({ done: 1, target: 3, rampToday: false })
  })
})

describe('fibre', () => {
  it('sums today and counts meals without an estimate; 30 g target', () => {
    const { db, store } = setup()
    const m = (at: string, fibreG: number | null, kcal = 300) => store.addLog({ ...blank, kind: 'meal', side: 'life', name: 'x', kcal, fibreG, raw: 'x', at } as never)
    m('2026-11-10T07:00:00.000Z', 6.5); m('2026-11-10T12:00:00.000Z', 10.5); m('2026-11-10T13:00:00.000Z', null); m('2026-11-09T12:00:00.000Z', 20)
    expect(bodyToday(db, TUE).fibre).toEqual({ eaten: 17, target: 30, unknown: 1 })
    expect(db.prepare("SELECT SUM(fibre_g) AS s FROM logs WHERE kind='meal' AND at >= '2026-11-10'").get()).toEqual({ s: 17 })
  })
  it('is zero/zero with no meals', () => { expect(bodyToday(setup().db, TUE).fibre).toEqual({ eaten: 0, target: 30, unknown: 0 }) })
})

describe('waist and photo', () => {
  it('keeps the last waist reading per day within 12 weeks', () => {
    const { db, store } = setup()
    const w = (at: string, value: number, name = 'waist') => store.addLog({ ...blank, kind: 'metric', side: 'life', name, value, unit: 'cm', raw: name, at } as never)
    w('2026-11-03T08:00:00.000Z', 86); w('2026-11-03T20:00:00.000Z', 85); w('2026-11-10T08:00:00.000Z', 84); w('2026-11-10T09:30:00.000Z', 80, 'chest'); w('2026-08-01T08:00:00.000Z', 120)
    expect(bodyToday(db, TUE).waist).toEqual([{ day: '2026-11-03', cm: 85 }, { day: '2026-11-10', cm: 84 }])
  })
  it('photo is due with none, and from 28 days after the last', () => {
    const dir = mkdtempSync(join(tmpdir(), 'prog-')), { db } = setup()
    expect(bodyToday(db, TUE, dir).photo).toEqual({ last: null, due: true, count: 0 })
    writeFileSync(join(dir, '2026-10-14-abcdef01.jpg'), 'x'); writeFileSync(join(dir, 'notes.txt'), 'x')
    expect(bodyToday(db, '2026-11-10T09:00:00.000Z', dir).photo).toEqual({ last: '2026-10-14', due: false, count: 1 }) // 27 days
    expect(bodyToday(db, '2026-11-11T09:00:00.000Z', dir).photo).toEqual({ last: '2026-10-14', due: true, count: 1 }) // 28 days
  })
})

describe('sleepRegularity', () => {
  const sess = (db: ReturnType<typeof openDb>, start: string, end: string) =>
    db.prepare('INSERT INTO sleep_sessions (start, end, duration_s, stages) VALUES (?, ?, ?, ?)').run(start, end, (Date.parse(end) - Date.parse(start)) / 1000, '[]')
  const NOW = '2026-11-10T12:00:00.000Z'
  it('is null with fewer than 5 nights', () => {
    const { db } = setup(); for (let i = 0; i < 4; i++) sess(db, `2026-11-0${i + 1}T23:00:00.000Z`, `2026-11-0${i + 2}T07:00:00.000Z`)
    expect(sleepRegularity(db, NOW)).toBeNull()
  })
  it('computes spread and wake time by hand', () => {
    const { db } = setup()
    // bedtimes 23:00, 23:30, 00:00(+1), 00:30(+1), 23:00; wakes 07:00 x5
    const beds = ['2026-11-04T23:00', '2026-11-05T23:30', '2026-11-07T00:00', '2026-11-08T00:30', '2026-11-08T23:00']
    const ends = ['2026-11-05T07:00', '2026-11-06T07:00', '2026-11-07T07:00', '2026-11-08T07:00', '2026-11-09T07:00']
    beds.forEach((b, i) => sess(db, `${b}:00.000Z`, `${ends[i]}:00.000Z`))
    const m = [300, 330, 360, 390, 300], mean = 336, sd = Math.sqrt(m.reduce((a, x) => a + (x - mean) ** 2, 0) / 5)
    const r = sleepRegularity(db, NOW)!
    expect(r.nights).toBe(5); expect(r.bedSpreadMin).toBe(Math.round(sd)); expect(r.wakeSpreadMin).toBe(0); expect(r.wakeAt).toBe('07:00')
  })
  it('23:50 and 00:10 are 20 minutes apart', () => {
    const { db } = setup()
    const beds = ['2026-11-04T23:50', '2026-11-06T00:10', '2026-11-06T23:50', '2026-11-08T00:10', '2026-11-08T23:50']
    const ends = ['2026-11-05T07:00', '2026-11-06T07:00', '2026-11-07T07:00', '2026-11-08T07:00', '2026-11-09T07:00']
    beds.forEach((b, i) => sess(db, `${b}:00.000Z`, `${ends[i]}:00.000Z`))
    expect(sleepRegularity(db, NOW)!.bedSpreadMin).toBeLessThan(15) // sd of 10/30/10/30/10 min offsets ≈ 9.8
  })
  it('a nap ending the same day does not replace the longer night', () => {
    const { db } = setup()
    for (let i = 5; i <= 9; i++) { sess(db, `2026-11-0${i - 1}T23:00:00.000Z`, `2026-11-0${i}T07:00:00.000Z`); sess(db, `2026-11-0${i}T14:00:00.000Z`, `2026-11-0${i}T14:40:00.000Z`) }
    const r = sleepRegularity(db, NOW)!
    expect(r.nights).toBe(5); expect(r.bedSpreadMin).toBe(0); expect(r.wakeAt).toBe('07:00')
  })
  it('a long day nap with no night recorded is not a night (real 2 Nov: 14:45-17:48)', () => {
    const { db } = setup()
    for (let i = 5; i <= 9; i++) sess(db, `2026-11-0${i - 1}T23:00:00.000Z`, `2026-11-0${i}T07:00:00.000Z`)
    sess(db, '2026-11-03T14:45:00.000Z', '2026-11-03T17:48:00.000Z')
    const r = sleepRegularity(db, NOW)!
    expect(r.nights).toBe(5); expect(r.bedSpreadMin).toBe(0); expect(r.wakeSpreadMin).toBe(0)
  })
  it('rounds the wake time to 15 minutes', () => {
    const { db } = setup()
    for (let i = 5; i <= 9; i++) sess(db, `2026-11-0${i - 1}T23:00:00.000Z`, `2026-11-0${i}T07:08:00.000Z`)
    expect(sleepRegularity(db, NOW)!.wakeAt).toBe('07:15')
  })
})
