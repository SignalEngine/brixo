import { afterEach, describe, expect, it, vi } from 'vitest'
import { kitchenChanged, onKitchenChanged } from '../src/kitchenEvent'

describe('kitchen refresh event', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('fires the listener, and stops after unsubscribe', () => {
    vi.stubGlobal('window', new EventTarget())
    const fn = vi.fn()
    const off = onKitchenChanged(fn)
    kitchenChanged(); expect(fn).toHaveBeenCalledTimes(1)
    off(); kitchenChanged(); expect(fn).toHaveBeenCalledTimes(1)
  })
})
