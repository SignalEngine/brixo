import { describe, it, expect } from 'vitest'
import { reviewLines, reviewView, NO_REVIEW } from '../src/reviewView'
import { spentLine } from '../src/cards/EditSheet'

describe('Weekly review section states', () => {
  it('loading shows nothing, none shows the Sunday line, a review shows when it was written (London time) and its text', () => {
    expect(reviewView(undefined)).toEqual({ label: null, text: '' })
    expect(reviewView(null)).toEqual({ label: null, text: NO_REVIEW })
    expect(NO_REVIEW).toBe('No review yet — it arrives Sunday 19:00.')
    expect(reviewView({ week: '2026-10-26', text: 'Done\n- x', createdAt: '2026-11-01T19:00:00.000Z' })).toEqual({ label: 'Written Sun 19:00', text: 'Done\n- x' })
  })
})

describe('Spent so far line', () => {
  it('with and without a guess', () => {
    expect(spentLine(12, 15)).toBe('Spent so far: 12 min — guessed 15')
    expect(spentLine(12, null)).toBe('Spent so far: 12 min')
  })
})

describe('reviewLines', () => {
  it('moves the Week of line out, marks section headings, drops blank lines', () => {
    expect(reviewLines('Week of 26 Oct\n\nDone\n0 tasks completed.\n\nBody\nAverage 892 kcal')).toEqual({
      week: 'Week of 26 Oct',
      lines: [{ heading: true, text: 'Done' }, { heading: false, text: '0 tasks completed.' }, { heading: true, text: 'Body' }, { heading: false, text: 'Average 892 kcal' }],
    })
    expect(reviewLines('Done\nx').week).toBeNull()
  })
})
