import { describe, expect, it } from 'vitest'
import { MOUTH_HOLD_MS, autoGain, holdMouth, mouthFor } from '../src/desk/mouth'

describe('mouthFor', () => {
  it('quiet is closed', () => { expect(mouthFor([0.01, 0.02, 0.01])).toBe('closed') })
  it('mostly low is round (an "o")', () => { expect(mouthFor([0.6, 0.2, 0.1])).toBe('round') })
  it('mostly mid is open', () => { expect(mouthFor([0.2, 0.5, 0.2])).toBe('open') })
  it('mostly high is wide (an "s")', () => { expect(mouthFor([0.1, 0.3, 0.6])).toBe('wide') })
  it('low that is not well above mid is open', () => { expect(mouthFor([0.5, 0.45, 0.1])).toBe('open') })
})

describe('holdMouth', () => {
  it('a shape stays at least 70 ms: a change at 40 ms is ignored, the next 80 ms piece is taken', () => {
    expect(MOUTH_HOLD_MS).toBe(70)
    const hold = holdMouth()
    expect(hold('open', 0)).toBe('open')
    expect(hold('wide', 40)).toBe('open')
    expect(hold('round', 80)).toBe('round')
  })
  it('the same shape again does not restart the hold', () => {
    const hold = holdMouth()
    hold('open', 0); hold('open', 60)
    expect(hold('wide', 70)).toBe('wide')
  })
})

describe('autoGain', () => {
  it('a quiet sentence still opens the jaw fully: jaw is relative to the recent peak', () => {
    const g = autoGain()
    expect(g([0.1, 0.2, 0.1]).jaw).toBe(1)
    expect(g([0.1, 0.2, 0.1]).mouth).toBe('open')
  })
  it('a dip under a quarter of the peak closes the mouth between syllables, even above the silence floor', () => {
    const g = autoGain()
    g([0.2, 0.9, 0.3])
    const dip = g([0.1, 0.15, 0.05])
    expect(mouthFor([0.1, 0.15, 0.05])).toBe('open') // without the gain this piece would be an open mouth
    expect(dip.mouth).toBe('closed')
    expect(dip.jaw).toBeLessThan(0.25)
  })
  it('the peak decays, so a loud word does not keep the next quiet sentence shut for long', () => {
    const g = autoGain()
    g([0.2, 0.9, 0.3])
    for (let i = 0; i < 40; i++) g([0, 0, 0]) // 3.2 s of quiet
    expect(g([0.1, 0.2, 0.1]).mouth).toBe('open')
  })
  it('hiss is not gained up into talking', () => {
    const g = autoGain()
    expect(g([0.02, 0.03, 0.01]).mouth).toBe('closed')
  })
})
