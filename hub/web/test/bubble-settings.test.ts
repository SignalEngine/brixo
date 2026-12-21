import { describe, expect, it } from 'vitest'
import { BUBBLE_HEADING, BUBBLE_SETTINGS } from '../src/cards/bubbleSettings'

describe('desk bubble settings labels', () => {
  it('three switches with the server keys', () => { expect(BUBBLE_SETTINGS.map((s) => s.key)).toEqual(['bubbles', 'bubble_beep', 'bubble_comments']) })
  it('no Jarvis or Lily in the heading, labels or hints', () => {
    expect([BUBBLE_HEADING, ...BUBBLE_SETTINGS.flatMap((s) => [s.label, s.hint])].join(' ')).not.toMatch(/jarvis|lily/i)
  })
})
