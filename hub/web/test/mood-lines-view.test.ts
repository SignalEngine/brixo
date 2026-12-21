import { describe, expect, it } from 'vitest'
import { moodRatingLabel, toggleMoodRating } from '../src/moodLinesView'

describe('mood line controls', () => {
  it('switches ratings and clears the selected rating when tapped again', () => {
    expect(toggleMoodRating(null, 'up')).toBe('up')
    expect(toggleMoodRating('up', 'down')).toBe('down')
    expect(toggleMoodRating('down', 'down')).toBeNull()
  })

  it('labels each action with the first forty characters', () => {
    const text = '1234567890123456789012345678901234567890 extra'
    expect(moodRatingLabel('up', text)).toBe('Like: 1234567890123456789012345678901234567890')
    expect(moodRatingLabel('down', text)).toBe('Dislike: 1234567890123456789012345678901234567890')
  })
})
