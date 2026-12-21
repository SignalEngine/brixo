import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Hooks stubbed: each Sheet render gets its own ref element; effects run by hand.
const hk = vi.hoisted(() => ({ effects: [] as (() => unknown)[], els: [] as object[], i: 0 }))
vi.mock('preact/hooks', () => ({
  useRef: (init: unknown) => (init === null ? { current: hk.els[hk.i++] } : { current: init }),
  useEffect: (f: () => unknown) => { hk.effects.push(f) },
}))

import { Sheet } from '../src/ui/Sheet'

describe('Sheet Escape with nested sheets', () => {
  let keys: ((e: { key: string }) => void)[]
  beforeEach(() => {
    hk.effects = []; hk.i = 0
    hk.els = [{ focus() {} }, { focus() {} }]
    keys = []
    vi.stubGlobal('document', {
      activeElement: null,
      addEventListener: (_t: string, f: (e: { key: string }) => void) => keys.push(f),
      removeEventListener: () => {},
      querySelectorAll: () => hk.els,
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('Escape closes only the top sheet', () => {
    const outer = vi.fn(), inner = vi.fn()
    Sheet({ title: 'Book', onClose: outer, children: null })
    Sheet({ title: 'Chapter 1', onClose: inner, children: null })
    hk.effects.forEach((f) => f())
    keys.forEach((k) => k({ key: 'Escape' }))
    expect(inner).toHaveBeenCalledTimes(1)
    expect(outer).not.toHaveBeenCalled()
  })

  it('a lone sheet still closes on Escape', () => {
    hk.els = [{ focus() {} }]
    const only = vi.fn()
    Sheet({ title: 'Book', onClose: only, children: null })
    hk.effects.forEach((f) => f())
    keys.forEach((k) => k({ key: 'Escape' }))
    expect(only).toHaveBeenCalledTimes(1)
  })
})
