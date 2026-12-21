import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { typingSwipe, dockSwipeStart } from '../src/swipeUp'

const W = 400, H = 800
const base = { x0: 200, y0: 700, x1: 200, y1: 500, ms: 200, w: W, h: H }
describe('typingSwipe', () => {
  it('bottom quarter, up, fast: true', () => expect(typingSwipe(base, 'quarter')).toBe(true))
  it('starts at half height: false (quarter)', () => expect(typingSwipe({ ...base, y0: 0.5 * H, y1: 0.5 * H - 200 }, 'quarter')).toBe(false))
  it('starts within 24 px of the bottom: false', () => {
    expect(typingSwipe({ ...base, y0: H - 10 }, 'quarter')).toBe(false)
    expect(typingSwipe({ ...base, y0: H - 10 }, 'bar', 600)).toBe(false)
    expect(typingSwipe({ ...base, y0: H - 24 }, 'quarter')).toBe(true)
  })
  it('700 ms: false', () => expect(typingSwipe({ ...base, ms: 700 }, 'quarter')).toBe(false))
  it('too short: false', () => expect(typingSwipe({ ...base, y1: base.y0 - 20 }, 'quarter')).toBe(false))
  it('mostly sideways: false', () => expect(typingSwipe({ ...base, x1: 200 + 250 }, 'quarter')).toBe(false))
  it('down: false', () => expect(typingSwipe({ ...base, y1: 780 }, 'quarter')).toBe(false))
  it('bar zone: at or below barTop true, above false, no barTop false', () => {
    expect(typingSwipe({ ...base, y0: 720 }, 'bar', 700)).toBe(true)
    expect(typingSwipe({ ...base, y0: 680 }, 'bar', 700)).toBe(false)
    expect(typingSwipe(base, 'bar')).toBe(false)
  })
})

describe('dockSwipeStart', () => {
  class El { constructor(public hit: Record<string, El | null>) {} closest(s: string) { return this.hit[s] ?? null } }
  const dock = new El({})
  beforeAll(() => { vi.stubGlobal('Element', El) })
  afterAll(() => { vi.unstubAllGlobals() })
  it('inside .dock: the dock element', () => expect(dockSwipeStart(new El({ '.dock': dock }) as unknown as EventTarget)).toBe(dock))
  it('inside a .scrim sheet (even one in the dock): null', () => expect(dockSwipeStart(new El({ '.scrim': dock, '.dock': dock }) as unknown as EventTarget)).toBeNull())
  it('outside the dock: null', () => expect(dockSwipeStart(new El({}) as unknown as EventTarget)).toBeNull())
  it('null target: null', () => expect(dockSwipeStart(null)).toBeNull())
})
