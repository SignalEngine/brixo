import { describe, it, expect } from 'vitest'
import { FOOTER, HOW_TO_FIX, WAITING, baselineNote, isWaiting, napKeyVisible, stressLine, sleepHours, workoutLine } from '../src/recoveryView'
import type { NightSummary } from '../src/types'

const night = (o: Partial<NightSummary> = {}): NightSummary => ({
  day: '2026-10-29', asleep_min: 432, bed: '23:40', wake: '07:05',
  deep_min: 65, rem_min: 90, light_min: 260, awake_min: 25,
  hr_low: 55, hrv_avg: 42, spo2_min: 88, spo2_below90_min: 6, resp_avg: 15, skin_temp_delta: 0.2, rhr: 58,
  usual: { rhr: 56, hrv_avg: 45, skin_temp_delta: null }, flags: [], building: null, ...o,
})
const at = (iso: string) => Date.parse(iso)

describe('baseline note', () => {
  it('baseline note while building, none once there are 4 nights', () => {
    expect(baselineNote(night({ building: 2 }))).toBe('Learning your usual: 2 of 4 nights so far.')
    expect(baselineNote(night())).toBeNull()
  })
})

describe('waiting state', () => {
  it('waiting without a sleep type in the last 3 days; not waiting with one', () => {
    expect(isWaiting(undefined)).toBe(true)
    expect(isWaiting({ lastData: null, types: [] })).toBe(true)
    expect(isWaiting({ lastData: 'x', types: ['hr'] })).toBe(true)
    expect(isWaiting({ lastData: 'x', types: ['hr', 'sleep'] })).toBe(false)
  })
  it('copy is verbatim', () => {
    expect(WAITING).toBe("Waiting for your watch. Zepp isn't sending sleep or heart data to Health Connect yet.")
    expect(HOW_TO_FIX.join(' ')).toBe('1. Open Zepp → Profile → Add accounts → Health Connect, and turn on every switch. 2. Wear the watch overnight and open Zepp in the morning so it syncs. 3. Hub picks it up within 30 minutes.')
    expect(FOOTER).toBe('A personal guide from your watch, not medical advice. Health worries: your doctor.')
  })
})

describe('nap key', () => {
  const short = night({ asleep_min: 300 })
  it('shown on a short or flagged night before 13:30 London, hidden from 13:30', () => {
    expect(napKeyVisible(short, at('2026-10-29T13:29:00Z'))).toBe(true)
    expect(napKeyVisible(short, at('2026-10-29T13:30:00Z'))).toBe(false)
    expect(napKeyVisible(night({ flags: ['HRV lower than usual'] }), at('2026-10-29T09:00:00Z'))).toBe(true)
  })
  it('uses London time in BST (12:29Z is 13:29 BST; 12:30Z is 13:30)', () => {
    expect(napKeyVisible(short, at('2026-07-15T12:29:00Z'))).toBe(true)
    expect(napKeyVisible(short, at('2026-07-15T12:30:00Z'))).toBe(false)
  })
  it('hidden on a good night or with no night', () => {
    expect(napKeyVisible(night(), at('2026-10-29T09:00:00Z'))).toBe(false)
    expect(napKeyVisible(null, at('2026-10-29T09:00:00Z'))).toBe(false)
  })
})

describe('sleep ring and workouts', () => {
  it('ring uses the watch night (one decimal), else the logged metric, else nothing', () => {
    expect(sleepHours(night(), 5)).toBe(7.2)
    expect(sleepHours(null, 5)).toBe(5)
    expect(sleepHours(undefined, null)).toBeNull()
  })
  it('workout line', () => expect(workoutLine({ title: 'Morning run', min: 32 })).toBe('Workout: Morning run 32 min'))
})

describe('stressLine', () => {
  it('shows avg and now, drops now when null, nothing without an avg', () => {
    expect(stressLine({ avg: 28, now: 34 })).toBe('Stress today 28 avg · 34 now')
    expect(stressLine({ avg: 28, now: null })).toBe('Stress today 28 avg')
    expect(stressLine({ avg: null, now: 34 })).toBeNull()
    expect(stressLine(null)).toBeNull()
    expect(stressLine(undefined)).toBeNull()
  })
})
