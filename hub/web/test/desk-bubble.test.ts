import { describe, expect, it, vi } from 'vitest'
import { asBubble, beepDue, playBeep, BUBBLE_RESULT_MS, BUBBLE_HINT, BUBBLE_YES, BUBBLE_NO_LABEL } from '../src/desk/bubble'
import { nextIdle } from '../src/desk/idle'

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } }

describe('beepDue: one beep per new bubble id', () => {
  it('a new id beeps once and is remembered; the same id never beeps again (a reload keeps the memory)', () => {
    const s = mem()
    expect(beepDue(7, s, true)).toBe(true)
    expect(beepDue(7, s, true)).toBe(false)
    expect(beepDue(8, s, true)).toBe(true)
    expect(beepDue(8, s, true)).toBe(false)
  })
  it('beep off: no beep, and the id is still remembered', () => {
    const s = mem()
    expect(beepDue(3, s, false)).toBe(false)
    expect(beepDue(3, s, true)).toBe(false)
  })
  it('no storage (private mode) still beeps once per call site, never throws', () => {
    const bad = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') } }
    expect(() => beepDue(1, bad, true)).not.toThrow()
  })
})

describe('playBeep: two notes, no click', () => {
  it('880 Hz then 1320 Hz, 120 ms each, peak gain 0.25 with 10 ms attack and release', () => {
    const osc: { frequency: { setValueAtTime: ReturnType<typeof vi.fn> }; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; connect: () => void; type: string }[] = []
    const gain = { gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() }, connect: vi.fn() }
    class Ctx { currentTime = 10; destination = {}; state = 'running'; resume = vi.fn()
      createOscillator() { const o = { frequency: { setValueAtTime: vi.fn() }, start: vi.fn(), stop: vi.fn(), connect: () => {}, type: '' }; osc.push(o); return o }
      createGain() { return gain } }
    playBeep(Ctx as never)
    expect(osc.map((o) => o.frequency.setValueAtTime.mock.calls[0][0])).toEqual([880, 1320])
    expect(osc.map((o) => o.start.mock.calls[0][0])).toEqual([10, 10.12])
    expect(osc.map((o) => o.stop.mock.calls[0][0] - o.start.mock.calls[0][0]).map((d) => Math.round(d * 1000))).toEqual([120, 120])
    const peaks = gain.gain.linearRampToValueAtTime.mock.calls.map((c) => c[0])
    expect(Math.max(...peaks)).toBe(0.25)
    expect(peaks[peaks.length - 1]).toBe(0) // released to silence
  })
  it('a missing AudioContext does nothing', () => { expect(() => playBeep(undefined)).not.toThrow() })
})

describe('the desk no longer nudges to drink on a random tick', () => {
  it('nextIdle never returns a sip, whatever the dice say', () => {
    for (let i = 0; i < 1000; i++) expect(nextIdle(() => i / 1000).move).not.toBe('sip')
  })
})

describe('bubble copy', () => {
  it('has the plan wording and never the old robot names', () => {
    expect(BUBBLE_HINT).toBe('or say: Brixo, yeah')
    expect(BUBBLE_YES).toBe('Yes')
    expect(BUBBLE_NO_LABEL).toBe('Not now')
    expect(BUBBLE_RESULT_MS).toBe(8000)
    for (const t of [BUBBLE_HINT, BUBBLE_YES, BUBBLE_NO_LABEL]) expect(t).not.toMatch(/jarvis|lily/i)
  })
})

describe('asBubble carries the expiry (review round 1, item 5)', () => {
  it('expiresAt becomes ms; a missing or bad one is left out', () => {
    const b = { id: 1, kind: 'water', text: 'x', action: true }
    expect(asBubble({ ...b, expiresAt: '2026-12-01T12:10:00.000Z' })?.expiresAt).toBe(Date.parse('2026-12-01T12:10:00.000Z'))
    expect(asBubble(b)).not.toHaveProperty('expiresAt')
    expect(asBubble({ ...b, expiresAt: 'nope' })).not.toHaveProperty('expiresAt')
  })
})
