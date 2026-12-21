import { describe, it, expect } from 'vitest'
import { focusBlock, funView, hm, weekLine } from '../src/fun'

const idle = (left: number, allowance = 60) => ({ allowance, used: allowance - left, left, running: null })
const block = (startedAt: string, plannedMin: number) => ({ id: 1, taskId: null, side: 'life' as const, lane: 'fun' as const, plannedMin, startedAt, endedAt: null, completed: false })
const T0 = '2026-10-29T20:00:00.000Z'

describe('funView', () => {
  it('idle: text and the three keys', () => {
    expect(funView(idle(60), false, 0)).toEqual({
      kind: 'idle', text: '60 of 60 min left today', disabled: null,
      keys: [{ min: 15, label: '15 min' }, { min: 30, label: '30 min' }, { min: 60, label: 'All 60' }],
    })
  })
  it('hides a 15/30 key whose minutes reach what is left (no duplicate of All n)', () => {
    const e = funView(idle(30), false, 0)
    expect(e.kind === 'idle' && e.keys).toEqual([{ min: 15, label: '15 min' }, { min: 30, label: 'All 30' }])
    const d = funView(idle(15), false, 0)
    expect(d.kind === 'idle' && d.keys).toEqual([{ min: 15, label: 'All 15' }])
    const v = funView(idle(20), false, 0)
    expect(v.kind === 'idle' && v.keys).toEqual([{ min: 15, label: '15 min' }, { min: 20, label: 'All 20' }])
    const w = funView(idle(10), false, 0)
    expect(w.kind === 'idle' && w.keys).toEqual([{ min: 10, label: 'All 10' }])
  })
  it('nothing left: text only, no keys', () => {
    expect(funView(idle(0), false, 0)).toEqual({ kind: 'used', text: 'All used today', keys: [] })
  })
  it('running: mm:ss from startedAt, never negative', () => {
    const f = { ...idle(40), running: block(T0, 20) }
    expect(funView(f, false, Date.parse(T0) + 400_000)).toEqual({ kind: 'running', digits: '13:20', blockId: 1, over: false })
    expect(funView(f, false, Date.parse(T0) + 99 * 60_000)).toEqual({ kind: 'running', digits: '00:00', blockId: 1, over: true })
  })
  it('a focus block running disables the keys with a reason', () => {
    const v = funView(idle(60), true, 0)
    expect(v.kind === 'idle' && v.disabled).toBe('A focus block is running')
  })
})

describe('weekLine', () => {
  it('h:mm per bucket', () => {
    expect(weekLine({ client: 125, own: 30, life: 10, fun: 60 })).toBe('This week: client 2:05 · own 0:30 · fun 1:00')
    expect(weekLine({ client: 0, own: 0, life: 0, fun: 0 })).toBe('This week: client 0:00 · own 0:00 · fun 0:00')
  })
  it('hm pads minutes', () => { expect(hm(61)).toBe('1:01'); expect(hm(600)).toBe('10:00') })
})

describe('focusBlock', () => {
  it('hides fun blocks from the focus clock, keeps the rest', () => {
    const fun = block(T0, 10)
    expect(focusBlock(fun)).toBeNull()
    expect(focusBlock({ ...fun, lane: 'client', side: 'work' })).toMatchObject({ lane: 'client' })
    expect(focusBlock({ ...fun, lane: null })).not.toBeNull()
    expect(focusBlock(null)).toBeNull()
    expect(focusBlock(undefined)).toBeNull()
  })
})
