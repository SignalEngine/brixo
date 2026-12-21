import { describe, expect, it } from 'vitest'
import { nudge, tiles, type Extras } from '../src/homeView'
import { crossedGoal } from '../src/waterView'
import { overText, tickPct } from '../src/cards/LaneBars'
import { stackRows, stackStatus } from '../src/cards/StackCard'
import type { Today } from '../src/types'

const x: Extras = { now: Date.parse('2026-10-31T10:00:00Z'), mail: 3, sessions: 2 }
const base = (o: Partial<Today> = {}): Today => ({
  side: 'work', logs: [], kcalToday: 0, lanes: { client: 0, own: 0, life: 0, fun: 0 }, targets: { client: 120, own: 240 }, tasks: [], running: null,
  xp: 0, xpToday: 0, level: 1, nextLevelXp: 100, streak: { days: 0, skipsLeftThisWeek: 1, freshStart: false }, breakItem: null, recentHabits: [],
  energy: 'ok', blocksToday: [], week: [], reminders: [], ...o,
}) as Today
const by = (ts: ReturnType<typeof tiles>, id: string) => ts.find((t) => t.id === id)!

describe('quiet tiles', () => {
  it('empty values are quiet, live ones are not', () => {
    const life = tiles(base({ side: 'life' }), 'life', x)
    expect(by(life, 'food').quiet).toBe(true) // '0'
    expect(by(life, 'sleep').quiet).toBe(true) // '–'
    expect(by(life, 'water').quiet).toBe(true) // '0 L'
    expect(by(tiles(base(), 'work', x), 'hours').quiet).toBe(true) // '0m'
    expect(by(tiles(base({ side: 'life', kcalToday: 900 }), 'life', x), 'food').quiet).toBe(false)
    expect(by(tiles(base({ lanes: { client: 30, own: 0, life: 0, fun: 0 } }), 'work', x), 'hours').quiet).toBe(false)
  })
})

describe('nudge', () => {
  it('names the first evening line instead of "This evening"', () => {
    const t = base({ side: 'life', evening: { lines: ['Wind down: lights low by 22:30'] } as Today['evening'] })
    expect(nudge(t, 'life').text).toBe('Wind down: lights low by 22:30')
  })
  it('drops the bracketed detail so the line never cuts mid-bracket', () => {
    const t = base({ side: 'life', evening: { lines: ['Well done: 10h 20m of work today (client 3h 10m, own 7h 10m)'] } as Today['evening'] })
    expect(nudge(t, 'life').text).toBe('Well done: 10h 20m of work today')
  })
  it('clips a long evening line to 60', () => {
    const t = base({ side: 'life', evening: { lines: ['x'.repeat(80)] } as Today['evening'] })
    expect(nudge(t, 'life').text).toHaveLength(60)
  })
})

describe('over target', () => {
  it('LaneBars text and tick', () => {
    expect(overText(150, 120)).toBe('30m over')
    expect(overText(120, 120)).toBeNull()
    expect(tickPct(150, 120)).toBeCloseTo(80)
    expect(tickPct(100, 120)).toBeNull()
  })
  it('Hours tile says how far over', () => {
    const over = tiles(base({ lanes: { client: 200, own: 200, life: 0, fun: 0 } }), 'work', x)
    expect(by(over, 'hours').small).toBe('40m over 6h')
    const under = tiles(base({ lanes: { client: 20, own: 0, life: 0, fun: 0 } }), 'work', x)
    expect(by(under, 'hours').small).toBe('of 6h')
  })
})

describe('water goal crossing', () => {
  it('fires on the add that reaches the goal, once', () => {
    expect(crossedGoal(2400, 2700, 2500)).toBe(true)
    expect(crossedGoal(2000, 2500, 2500)).toBe(true)
    expect(crossedGoal(2500, 2800, 2500)).toBe(false)
    expect(crossedGoal(1000, 1300, 2500)).toBe(false)
  })
})

describe('sessions list', () => {
  it('failed first load offers retry, a failed refresh keeps the view', () => {
    expect(stackStatus(null, true)).toBe('failed')
    expect(stackStatus(null, false)).toBe('loading')
    expect(stackStatus({ lily: [], starting: [], agents: [] } as never, true)).toBe('ready')
  })
  it('no agents gives no spaces (card says No sessions running)', () => {
    expect(stackRows({ lily: [], starting: [], agents: [] } as never).spaces).toEqual([])
  })
})
