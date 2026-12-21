import { describe, it, expect } from 'vitest'
import { weekLine, weightChart, WEIGH_HINT } from '../src/cards/LifeRings'

const w = (day: string, kg: number) => ({ day, kg })

describe('week line', () => {
  it('states the average and how many days it covers', () =>
    expect(weekLine({ avgKcal: 2156, avgProtein: 151, days: 6, weights: [], trend: [] })).toBe('Last 7 days: avg 2,156 kcal · 151 g protein (6 days)'))
  it('left out with no logged days, never avg 0', () =>
    expect(weekLine({ avgKcal: null, avgProtein: null, days: 0, weights: [], trend: [] })).toBeNull())
  it('one day is singular', () =>
    expect(weekLine({ avgKcal: 2000, avgProtein: 70, days: 1, weights: [], trend: [] })).toBe('Last 7 days: avg 2,000 kcal · 70 g protein (1 day)'))
})

describe('weight chart', () => {
  it('fewer than 2 weigh-ins -> null (the card shows the hint)', () => {
    expect(weightChart([], [])).toBeNull()
    expect(weightChart([w('2026-11-10', 68)], [w('2026-11-10', 68)])).toBeNull()
    expect(WEIGH_HINT).toBe('Weigh in on 2 mornings to see a chart')
  })
  it('one dot per weigh-in; x is by date, not index', () => {
    const ws = [w('2026-11-01', 70), w('2026-11-02', 69.5), w('2026-11-10', 68)]
    const c = weightChart(ws, ws)!
    expect(c.dots).toHaveLength(3)
    const gap1 = c.dots[1].x - c.dots[0].x
    const gap2 = c.dots[2].x - c.dots[1].x
    expect(gap2 / gap1).toBeCloseTo(8, 5)
  })
  it('y range is min..max ± 0.5 kg; heavier is higher on screen', () => {
    const ws = [w('2026-11-01', 70), w('2026-11-02', 68)]
    const c = weightChart(ws, ws)!
    expect(c.dots[0].y).toBeLessThan(c.dots[1].y)
    expect(c.dots[0].y).toBeGreaterThan(0)
    expect(c.dots[1].y).toBeLessThan(c.height)
  })
  it('labels, caption and aria state first, last and the trend change', () => {
    const ws = [w('2026-11-01', 69.5), w('2026-11-09', 68.5), w('2026-11-10', 67.7)]
    const tr = [w('2026-11-01', 69.5), w('2026-11-09', 68.4), w('2026-11-10', 67.7)]
    const c = weightChart(ws, tr)!
    expect(c.first).toBe('69.5')
    expect(c.last).toBe('67.7 kg')
    expect(c.caption).toBe('Morning weight, last 4 weeks · −1.8 kg')
    expect(c.aria).toBe('Morning weight from 69.5 kg to 67.7 kg, down 1.8 kg')
  })
  it('a rise uses a plus sign', () => {
    const ws = [w('2026-11-01', 68), w('2026-11-10', 68.6)]
    expect(weightChart(ws, ws)!.caption).toBe('Morning weight, last 4 weeks · +0.6 kg')
  })
})
