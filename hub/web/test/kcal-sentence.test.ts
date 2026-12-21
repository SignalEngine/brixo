import { describe, it, expect } from 'vitest'
import { burnSentences, kcalSentence, fittedLabel, rangeLabel, foodHero, proteinLine } from '../src/cards/LifeRings'

describe('kcal ring copy', () => {
  it('left of target', () => expect(kcalSentence(1200.4, 2040)).toBe('1,200 kcal so far — 840 left of 2,040.'))
  it('over target', () => expect(kcalSentence(2300, 2040)).toBe("260 over today's 2,040."))
  it('no target', () => expect(kcalSentence(500, null)).toBe('Add height, age and weight to get a calorie target.'))
  it('estimate vs self-corrected', () => {
    const t = { target: 2040, tdee: 2589, bmr: 1883, weighIns: 0, loggedDays: 0, range: null, dayShift: 0, stepsBonus: 0, steps: null, burn: { soFar: 0, byMidnight: 0, stepsToday: null, activeMin: 0, gymMin: 0, gymKcal: 0, gymWhat: null, hrUpTo: null, watchKcal: null } }
    expect(fittedLabel({ ...t, source: 'estimate', goalKgWeek: 0.5, fittedDay: null })).toBe('estimate')
    expect(fittedLabel({ ...t, source: 'fitted', goalKgWeek: 0.5, fittedDay: '2026-10-29' })).toBe('self-corrected on 29 Oct')
    expect(fittedLabel({ ...t, source: 'fitted', goalKgWeek: 0.5, fittedDay: '2026-12-09', held: true })).toBe('kept from 9 Dec')
  })

  it('range shows only while wider than ±200', () => {
    const t = { target: 2040, tdee: 2400, bmr: 1883, weighIns: 12, loggedDays: 14, dayShift: 0, stepsBonus: 0, steps: null, burn: { soFar: 0, byMidnight: 0, stepsToday: null, activeMin: 0, gymMin: 0, gymKcal: 0, gymWhat: null, hrUpTo: null, watchKcal: null }, source: 'fitted' as const, goalKgWeek: 0.5, fittedDay: '2026-10-29' }
    expect(rangeLabel({ ...t, range: [2150, 2650] })).toBe('about 2150–2650')
    expect(rangeLabel({ ...t, range: [2250, 2550] })).toBeNull()
    expect(rangeLabel({ ...t, range: null })).toBeNull()
  })
})

describe('kcalSentence steps bonus', () => {
  it('appends the bonus when > 0', () => {
    expect(kcalSentence(1200, 2198, { bonus: 158, today: 10100 })).toBe('1,200 kcal so far — 998 left of 2,198 (includes +158 for 10100 steps).')
    expect(kcalSentence(2300, 2198, { bonus: 158, today: 10100 })).toBe("102 over today's 2,198 (includes +158 for 10100 steps).")
  })
  it('a bonus too small to matter is left out', () => expect(kcalSentence(1200, 2040, { bonus: 1, today: 2275 })).toBe('1,200 kcal so far — 840 left of 2,040.'))
  it('omits it at 0 or when absent', () => {
    expect(kcalSentence(1200, 2040, { bonus: 0, today: 3000 })).toBe('1,200 kcal so far — 840 left of 2,040.')
    expect(kcalSentence(1200, 2040)).toBe('1,200 kcal so far — 840 left of 2,040.')
  })
})

describe('burnSentences', () => {
  it('a told workout says so', () => {
    expect(burnSentences(1200, { soFar: 1200, byMidnight: 2800, stepsToday: null, activeMin: 0, gymMin: 60, gymKcal: 400, gymWhat: 'told, not in Larkspur Lifts yet', hrUpTo: null, watchKcal: null })[2]).toBe('Counted: gym 60 min, about 400 kcal (told, not in Larkspur Lifts yet).')
  })
  it('steps, burn, and eaten against both', () => {
    expect(burnSentences(2205.4, { soFar: 2100, byMidnight: 2590, stepsToday: 2275, activeMin: 41, gymMin: 65, gymKcal: 280, gymWhat: 'blitz: 5 exercises, 10 sets', hrUpTo: '2026-10-31T15:32:00Z', watchKcal: null })).toEqual([
      '2,275 steps · about 2,100 kcal burnt so far, 2,590 by midnight.',
      "You've eaten 105 more than you've burnt so far, and 385 less than you'll burn by midnight.",
      'Counted: 41 active min from heart rate, read up to 15:32 · gym 65 min, about 280 kcal (blitz: 5 exercises, 10 sets).',
      'Rough: regular weigh-ins are what correct this.',
    ])
  })
  it("the watch's calories replace the heart-rate line", () => {
    expect(burnSentences(2000, { soFar: 2100, byMidnight: 2590, stepsToday: 2275, activeMin: 41, gymMin: 0, gymKcal: 0, gymWhat: null, hrUpTo: '2026-10-31T15:32:00Z', watchKcal: 1306 })[2]).toBe('Counted: 1,306 kcal from moving, by the watch.')
  })
  it('level says the same', () => {
    expect(burnSentences(1200, { soFar: 1200, byMidnight: 2400, stepsToday: 0, activeMin: 0, gymMin: 0, gymKcal: 0, gymWhat: null, hrUpTo: null, watchKcal: null })[1]).toBe("You've eaten the same as you've burnt so far, and 1,200 less than you'll burn by midnight.")
  })
  it('no steps yet leaves them out, and over the whole day says more', () => {
    expect(burnSentences(3000, { soFar: 500, byMidnight: 2590, stepsToday: null, activeMin: 0, gymMin: 0, gymKcal: 0, gymWhat: null, hrUpTo: null, watchKcal: null })).toEqual([
      'about 500 kcal burnt so far, 2,590 by midnight.',
      "You've eaten 2,500 more than you've burnt so far, and 410 more than you'll burn by midnight.",
      'Rough: regular weigh-ins are what correct this.',
    ])
  })
})

describe('foodHero', () => {
  it('left: number, word, target minus eaten', () => expect(foodHero(1876.4, 1976)).toEqual({ num: '100', word: 'left', sub: '1,976 target − 1,876 eaten' }))
  it('nothing eaten yet', () => expect(foodHero(0, 1976)).toEqual({ num: '1,976', word: 'left', sub: 'nothing eaten yet' }))
  it('over', () => expect(foodHero(2126, 1976)).toEqual({ num: '150', word: 'over', sub: 'eaten 2,126 of 1,976' }))
  it('exactly on target is 0 left', () => expect(foodHero(1976, 1976)).toEqual({ num: '0', word: 'left', sub: '1,976 target − 1,976 eaten' }))
  it('no target', () => expect(foodHero(500, null)).toBeNull())
  it('steps bonus shown at 10+, left out below', () => {
    expect(foodHero(1000, 2198, { bonus: 158, today: 10100 })?.sub).toBe('2,198 target − 1,000 eaten · includes +158 for steps')
    expect(foodHero(1000, 2198, { bonus: 9, today: 10100 })?.sub).toBe('2,198 target − 1,000 eaten')
  })
})

describe('proteinLine', () => {
  it('to go', () => expect(proteinLine({ eaten: 132, target: 156 })).toEqual({ frac: 132 / 156, text: 'Protein 132 of 156 g · 24 g to go' }))
  it('hit', () => expect(proteinLine({ eaten: 160, target: 156 })).toEqual({ frac: 1, text: 'Protein hit · 160 g' }))
  it('exactly target is hit', () => expect(proteinLine({ eaten: 156, target: 156 }).text).toBe('Protein hit · 156 g'))
})
