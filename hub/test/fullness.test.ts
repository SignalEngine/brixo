import { describe, it, expect } from 'vitest'
import { fullness, fullnessLine } from '../src/fullness.js'

describe('fullness', () => {
  it('known answers', () => {
    expect(fullness({ kcal: 231, proteinG: 6, fibreG: 6, grams: 300 })).toBe('high') // boiled potatoes
    expect(fullness({ kcal: 250, proteinG: 5, fibreG: 1.5, grams: 60 })).toBe('low') // croissant
    expect(fullness({ kcal: 41, proteinG: 1, fibreG: 2.8, grams: 100 })).toBe('high') // carrots
    expect(fullness({ kcal: 130, proteinG: 25, fibreG: 0, grams: 300, isDrink: true })).toBe('medium') // protein shake
  })
  it('skips density points with no grams', () => {
    expect(fullness({ kcal: 231, proteinG: 6, fibreG: 6 })).toBe('medium') // 0 + 0 + 2
  })
  it('gives no verdict on missing grams or fibre', () => {
    expect(fullnessLine({ kcal: 450, proteinG: 30 })).toBeNull()
    expect(fullness({ kcal: 450, proteinG: 30 })).toBe('medium')
  })
  it('says something only when it matters', () => {
    expect(fullnessLine({ kcal: 231, proteinG: 6, fibreG: 6, grams: 300 })).toBe('Should keep you full for a while.')
    expect(fullnessLine({ kcal: 41, proteinG: 1, fibreG: 2.8, grams: 100 })).toBeNull() // high but under 150 kcal
    expect(fullnessLine({ kcal: 250, proteinG: 5, fibreG: 1.5, grams: 60 })).toBeNull() // low but under 300 kcal
    expect(fullnessLine({ kcal: 450, proteinG: 8, fibreG: 1, grams: 100 })).toMatch(/Won't keep you full/)
    expect(fullnessLine({ kcal: 130, proteinG: 25, grams: 300, isDrink: true })).toBeNull()
  })
})
