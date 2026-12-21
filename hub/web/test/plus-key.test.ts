import { describe, it, expect, vi, beforeEach } from 'vitest'

// Hooks stubbed (state in slots, useRef persistent per slot); the vnode tree is walked by hand, as in comic-sheet.test.ts.
const hk = vi.hoisted(() => ({ slots: [] as unknown[], idx: 0 }))
vi.mock('preact/hooks', () => ({
  useState: (init: unknown) => {
    const i = hk.idx++
    if (!(i in hk.slots)) hk.slots[i] = init
    return [hk.slots[i], (v: unknown) => { hk.slots[i] = v }]
  },
  useRef: (init: unknown) => { const i = hk.idx++; if (!(i in hk.slots)) hk.slots[i] = { current: init }; return hk.slots[i] },
  useEffect: () => {},
}))
vi.mock('../src/api', () => ({
  api: { waterAdd: vi.fn(async () => ({})) },
  ApiError: class extends Error {},
}))

import type { VNode } from 'preact'
import { api } from '../src/api'
import { plusFor } from '../src/plusKey'
import { AddControl } from '../src/cards/AddControl'
import { AddSheet } from '../src/cards/AddSheet'
import { AddKey, HOLD_MS } from '../src/ui/AddKey'

type V = VNode<any>
const expand = (n: V): unknown => (typeof n.type === 'function' ? (n.type as (p: unknown) => unknown)(n.props) : n)
function findAll(v: unknown, pred: (n: V) => boolean, out: V[] = []): V[] {
  if (v == null || typeof v !== 'object') return out
  if (Array.isArray(v)) { v.forEach((c) => findAll(c, pred, out)); return out }
  const n = v as V
  if (pred(n)) out.push(n)
  findAll(typeof n.type === 'function' ? expand(n) : n.props?.children, pred, out)
  return out
}
const today = { side: 'life', recentHabits: [], water: { glass: 300 } } as any
const control = (page: any) => { hk.idx = 0; return AddControl({ today, lane: 'client', reload: async () => {}, page }) as V }
const sheetOf = (tree: V) => findAll(tree, (n) => n.type === AddSheet)[0]
const keyOf = (tree: V) => findAll(tree, (n) => n.type === AddKey)[0]
const button = (tree: V) => findAll(tree, (n) => n.type === 'button' && n.props.class?.startsWith('addkey'))[0]

beforeEach(() => { hk.slots = []; hk.idx = 0; vi.clearAllMocks(); vi.useFakeTimers() })

describe('plusFor', () => {
  it.each([
    ['food', { label: 'Meal', form: 'meal' }],
    ['reminders', { label: 'Reminder', form: 'reminder' }],
    ['today', { label: 'Task', form: 'task' }],
    ['tasks', { label: 'Task', form: 'task' }],
    ['focus', { label: 'Task', form: 'task' }],
    ['hours', { label: 'Time', form: 'time' }],
    ['sessions', { label: 'Time', form: 'time' }],
    ['water', { label: 'Glass', water: true }],
  ] as const)('%s', (page, want) => expect(plusFor(page)).toEqual(want))
  it('plain + elsewhere', () => { expect(plusFor('sleep')).toBeNull(); expect(plusFor('mail')).toBeNull(); expect(plusFor(null)).toBeNull() })
})

describe('AddSheet start', () => {
  it('start=meal opens the meal form', () => {
    hk.idx = 0
    const tree = AddSheet({ side: 'life', lane: 'client', recentHabits: [], start: 'meal', onClose() {}, onChanged() {} }) as V
    const chips = findAll(tree, (n) => n.type === 'button' && n.props.class === 'chipbtn')
    const pressed = chips.filter((c) => c.props['aria-pressed']).map((c) => c.props.children)
    expect(pressed).toEqual(['Meal'])
  })
})

describe('AddControl', () => {
  it('tap on Fuel opens the sheet with Meal chosen', () => {
    keyOf(control('food')).props.onClick()
    const s = sheetOf(control('food'))
    expect(s.props.start).toBe('meal')
  })
  it('long-press opens the sheet with no start, and the tap does not also fire', () => {
    const onClick = vi.fn()
    const hold = vi.fn()
    hk.idx = 0
    const b2 = button(AddKey({ label: 'Meal', onClick, onHold: hold }) as unknown as V)
    b2.props.onPointerDown({ clientX: 0, clientY: 0 })
    vi.advanceTimersByTime(HOLD_MS)
    b2.props.onPointerUp()
    b2.props.onClick()
    expect(hold).toHaveBeenCalledTimes(1)
    expect(onClick).not.toHaveBeenCalled()
  })
  it('long-press on Fuel through AddControl: sheet has no start', () => {
    keyOf(control('food')).props.onHold()
    const s = sheetOf(control('food'))
    expect(s).toBeTruthy()
    expect(s.props.start).toBeUndefined()
  })
  it('moving more than 10 px cancels the hold', () => {
    const hold = vi.fn()
    hk.idx = 0
    const b = button(AddKey({ label: 'Meal', onClick() {}, onHold: hold }) as unknown as V)
    b.props.onPointerDown({ clientX: 0, clientY: 0 })
    b.props.onPointerMove({ clientX: 20, clientY: 0 })
    vi.advanceTimersByTime(HOLD_MS)
    expect(hold).not.toHaveBeenCalled()
  })
  it('tap on Water calls waterAdd once with the glass size and no sheet', async () => {
    const t = control('water')
    keyOf(t).props.onClick()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.waterAdd).toHaveBeenCalledTimes(1)
    expect(api.waterAdd).toHaveBeenCalledWith(300)
    expect(sheetOf(control('water'))).toBeUndefined()
  })
  it('tap on Water shows the server fast-drink warning, like the Water card', async () => {
    vi.mocked(api.waterAdd).mockResolvedValueOnce({ warn: 'Slow down' } as any)
    keyOf(control('water')).props.onClick()
    await vi.advanceTimersByTimeAsync(0)
    expect(JSON.stringify(control('water'))).toContain('Slow down')
  })
  it('plain + (Home) opens the full sheet with no start', () => {
    keyOf(control(null)).props.onClick()
    expect(sheetOf(control(null)).props.start).toBeUndefined()
  })
})
