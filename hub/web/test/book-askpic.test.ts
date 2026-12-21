import { describe, it, expect } from 'vitest'
import { savedPage } from '../src/cards/BookSheet'

describe('savedPage', () => {
  it('true only when the capture saved a book page', () => {
    expect(savedPage({ entryKeys: ['note:5', 'book:12'] })).toBe(true)
    expect(savedPage({ entryKeys: ['note:5'] })).toBe(false)
    expect(savedPage({})).toBe(false)
  })
})
