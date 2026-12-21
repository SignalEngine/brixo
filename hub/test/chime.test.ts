import { describe, expect, it } from 'vitest'
import { CHIME } from '../src/chime.js'

describe('CHIME', () => {
  const s = Array.from({ length: CHIME.length / 2 }, (_, i) => CHIME.readInt16LE(i * 2))
  it('300 ms of 24 kHz 16-bit mono', () => { expect(CHIME.length).toBe(7200 * 2) })
  it('quiet: peak at most 0.26 of full scale, and not silent', () => {
    const peak = Math.max(...s.map(Math.abs))
    expect(peak).toBeLessThanOrEqual(0.26 * 32767)
    expect(peak).toBeGreaterThan(0.15 * 32767)
  })
  it('no click: starts and ends at about zero', () => {
    expect(Math.abs(s[0])).toBeLessThan(50)
    expect(Math.abs(s.at(-1)!)).toBeLessThan(50)
  })
  it('rises: 660 Hz first, then 880 Hz from 130 ms', () => {
    // zero crossings per second / 2 = pitch
    const hz = (from: number, to: number) => { const w = s.slice(from * 24, to * 24); return w.filter((v, i) => i && v >= 0 !== w[i - 1] >= 0).length / 2 / ((to - from) / 1000) }
    expect(Math.abs(hz(10, 90) - 660)).toBeLessThan(20)
    expect(Math.abs(hz(140, 240) - 880)).toBeLessThan(20)
  })
})
