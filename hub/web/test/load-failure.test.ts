import { describe, expect, it } from 'vitest'
import { loadFailure, LOAD_NOTICE, tiles, type Extras } from '../src/homeView'

describe('a failed load and the History tile', () => {
  it('a device that is not paired is told so; no network stays "cannot reach"', () => {
    expect(loadFailure({ status: 401 })).toBe('unpaired')
    expect(loadFailure({ status: 403 })).toBe('unpaired')
    expect(loadFailure(new TypeError('fetch failed'))).toBe('down')
    expect(loadFailure({ status: 500 })).toBe('down')
    expect(LOAD_NOTICE.down).toContain("Can't reach")
  })
  it('the History tile lists only what is on', () => {
    const small = (features?: string[]) => tiles({ side: 'life', logs: [], kcalToday: 0, lanes: { client: 0, own: 0, life: 0, fun: 0 }, targets: { client: 1, own: 1 }, tasks: [], reminders: [] } as never, 'life', { now: 0, features } as Extras).find((t) => t.id === 'history')?.small
    expect(small()).toBe('food, sleep, books, work')
    expect(small(['reading'])).toBe('books, work')
    expect(small(['health'])).toBe('food, sleep, work')
    expect(small([])).toBe('work')
  })
})
