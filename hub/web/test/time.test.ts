import { describe, it, expect } from 'vitest'
import { mmss, remaining, spaStale, withLondonTime } from '../src/time'

const start = '2026-10-29T10:00:00.000Z'
const at = (s: number) => Date.parse(start) + s * 1000

describe('remaining', () => {
  it('mid-block: 20 min block, 6m40s in, leaves 13:20', () => {
    expect(remaining(start, 20, at(400))).toBe(800)
    expect(mmss(remaining(start, 20, at(400)))).toBe('13:20')
  })
  it('full length at the start', () => {
    expect(mmss(remaining(start, 20, at(0)))).toBe('20:00')
  })
  it('overdue is 0, never negative', () => {
    expect(remaining(start, 20, at(1200))).toBe(0)
    expect(remaining(start, 20, at(99999))).toBe(0)
  })
  it('reload-safe: depends only on its arguments', () => {
    const a = remaining(start, 20, at(300))
    expect(remaining(start, 20, at(300))).toBe(a)
    expect(remaining(start, 20, at(301))).toBe(a - 1)
  })
})

describe('spaStale', () => {
  it('stale only past 30 minutes', () => {
    const checked = '2026-10-29T13:00:00.000Z'
    expect(spaStale(checked, Date.parse(checked) + 30 * 60_000)).toBe(false)
    expect(spaStale(checked, Date.parse(checked) + 30 * 60_000 + 1)).toBe(true)
  })
})

describe('withLondonTime', () => {
  it('keeps the London day and swaps the clock time (BST and GMT)', () => {
    expect(withLondonTime('2026-10-20T11:30:00.000Z', '08:15')).toBe('2026-10-20T07:15:00.000Z')
    expect(withLondonTime('2026-12-10T11:30:00.000Z', '08:15')).toBe('2026-12-10T08:15:00.000Z')
  })
  it('uses the London date, not the UTC one', () => {
    expect(withLondonTime('2026-10-20T23:30:00.000Z', '00:10')).toBe('2026-10-20T23:10:00.000Z')
  })
})
