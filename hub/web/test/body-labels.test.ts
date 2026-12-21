import { describe, it, expect } from 'vitest'
import { fibreLine, liftChips, photoSub, savedOn, stepChip, waistChart, WAIST_HINT } from '../src/cards/LifeRings'
import { regularityLines } from '../src/sleepView'

describe('step chip', () => {
  it('shows progress to the floor', () => expect(stepChip({ today: 3412, floor: 4000 })).toBe('Steps 3,412 of 4,000'))
  it('says goal met once reached', () => expect(stepChip({ today: 4120, floor: 4000 })).toBe('Steps 4,120 · goal met'))
  it('says the goal, never "0 of", with no steps yet', () => expect(stepChip({ today: 0, floor: 4000 })).toBe('Step goal 4,000'))
  it('is left out with no floor yet', () => expect(stepChip(null)).toBeNull())
})
describe('lift chips', () => {
  it('shows the week and the morning ramp', () => {
    expect(liftChips({ done: 2, target: 3, rampToday: true })).toEqual(['Lifts 2 of 3 this week', 'Morning 20+20 done'])
    expect(liftChips({ done: 0, target: 3, rampToday: false })).toEqual(['Lifts 0 of 3 this week', 'Morning 20+20 to do'])
  })
  it('is empty with no gym state', () => expect(liftChips(null)).toEqual([]))
})
describe('fibre line', () => {
  it('states grams against the target', () => expect(fibreLine({ eaten: 17, target: 30, unknown: 0 })).toBe('Fibre 17 of 30 g'))
  it('names meals without an estimate', () => {
    expect(fibreLine({ eaten: 17, target: 30, unknown: 2 })).toBe('Fibre 17 of 30 g · 2 meals unknown')
    expect(fibreLine({ eaten: 17, target: 30, unknown: 1 })).toBe('Fibre 17 of 30 g · 1 meal unknown')
    expect(fibreLine({ eaten: 0, target: 30, unknown: 2 })).toBe('Fibre: 2 meals unknown')
  })
  it('is left out with no meals', () => expect(fibreLine({ eaten: 0, target: 30, unknown: 0 })).toBeNull())
})
describe('photo sub-line', () => {
  it('is due with no photo or after 28 days', () => {
    expect(photoSub({ last: null, due: true, count: 0 })).toBe('Due now')
    expect(photoSub({ last: '2026-10-01', due: true, count: 1 })).toBe('Due now')
  })
  it('names the next date, 28 days on', () => expect(photoSub({ last: '2026-11-10', due: false, count: 1 })).toBe('Next on 8 Dec'))
})
describe('waist chart', () => {
  it('needs two readings; caption has the change in cm', () => {
    expect(waistChart([{ day: '2026-11-03', cm: 92 }])).toBeNull()
    expect(waistChart([{ day: '2026-11-03', cm: 92 }, { day: '2026-11-10', cm: 90 }])?.caption).toBe('Waist, last 12 weeks · −2.0 cm')
    expect(WAIST_HINT).toMatch(/waist 80 cm/)
    expect(savedOn('2026-11-10')).toBe('Saved 10 Nov.')
  })
})
describe('sleep regularity sentences', () => {
  it('states both spreads and the wake advice', () =>
    expect(regularityLines({ nights: 12, bedSpreadMin: 52, wakeSpreadMin: 35, wakeAt: '07:30' })).toEqual([
      'Last 12 nights: bedtime varies ±52 min, wake-up ±35 min.',
      'Steady times help you fall asleep. Try waking at 07:30 every day, weekends too.',
    ]))
  it('praises steady times when both are 30 or less', () =>
    expect(regularityLines({ nights: 12, bedSpreadMin: 30, wakeSpreadMin: 20, wakeAt: '07:30' })).toEqual([
      'Last 12 nights: bedtime varies ±30 min, wake-up ±20 min.',
      'Your times are steady. Keep waking at 07:30.',
    ]))
  it('is empty with no data', () => expect(regularityLines(null)).toEqual([]))
})
