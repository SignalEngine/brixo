import { describe, it, expect, vi } from 'vitest'
import type { VNode } from 'preact'
import { HeaterView } from '../src/cards/HeaterCard'
import { clampTemp, heatersText } from '../src/heaterView'
import { LIFE_PAGES, TILE_IDS, tiles } from '../src/homeView'

const ROWS = [{ name: 'main bedroom', on: true, set: 21, room: 19, mode: 'High', fault: 0 }, { name: 'bedroom 2', on: false, set: 20, room: 18, mode: 'Low', fault: 0 }]
type Node = VNode<any> | string | null | false | undefined | Node[]
function buttons(v: Node, out: VNode<any>[] = []): VNode<any>[] {
  if (Array.isArray(v)) v.forEach((c) => buttons(c, out))
  else if (v && typeof v === 'object') { if (v.type === 'button') out.push(v); buttons(v.props?.children, out) }
  return out
}
const text = (v: Node): string => (Array.isArray(v) ? v.map(text).join('') : typeof v === 'string' ? v : v && typeof v === 'object' ? text(v.props?.children) : '')
const view = (o: Partial<Parameters<typeof HeaterView>[0]> = {}) => {
  const press = vi.fn()
  return { press, bs: buttons(HeaterView({ rows: ROWS, busy: false, failed: '', press, ...o }) as VNode<any>) }
}
const byLabel = (bs: VNode<any>[], l: string) => bs.find((b) => b.props['aria-label'] === l)!

describe('HeaterView', () => {
  it('every control has an aria-label, except All off and Try again which have text', () => {
    for (const b of view().bs) expect(b.props['aria-label'] || text(b.props.children)).toBeTruthy()
  })
  it('power toggles flip the current state', () => {
    const { bs, press } = view()
    byLabel(bs, 'main bedroom power').props.onClick(); byLabel(bs, 'bedroom 2 power').props.onClick()
    expect(press.mock.calls).toEqual([[{ name: 'main bedroom', on: false }], [{ name: 'bedroom 2', on: true }]])
  })
  it('− and + move the setpoint by 1 and are disabled while off', () => {
    const { bs, press } = view()
    byLabel(bs, 'Lower main bedroom setpoint').props.onClick(); byLabel(bs, 'Raise main bedroom setpoint').props.onClick()
    expect(press.mock.calls).toEqual([[{ name: 'main bedroom', temp: 20 }], [{ name: 'main bedroom', temp: 22 }]])
    expect(byLabel(bs, 'Lower bedroom 2 setpoint').props.disabled).toBe(true)
    expect(byLabel(bs, 'Raise bedroom 2 setpoint').props.disabled).toBe(true)
  })
  it('stops at the spec range 5..40', () => {
    const lo = view({ rows: [{ ...ROWS[0], set: 5 }] }).bs, hi = view({ rows: [{ ...ROWS[0], set: 40 }] }).bs
    expect(byLabel(lo, 'Lower main bedroom setpoint').props.disabled).toBe(true)
    expect(byLabel(hi, 'Raise main bedroom setpoint').props.disabled).toBe(true)
    expect([clampTemp(2), clampTemp(99), clampTemp(21.4)]).toEqual([5, 40, 21])
  })
  it('All off sends a nameless off', () => {
    const { bs, press } = view()
    bs.find((b) => text(b.props.children) === 'All off')!.props.onClick()
    expect(press).toHaveBeenCalledWith({ on: false })
  })
  it('busy disables everything', () => expect(view({ busy: true }).bs.every((b) => b.props.disabled)).toBe(true))
  it('shows the failure and offers retry when there are no rows', () => {
    const retry = vi.fn()
    const { bs } = view({ rows: null, failed: 'down', retry })
    expect(bs.map((b) => text(b.props.children))).toEqual(['Try again'])
  })
})

describe('heaters tile', () => {
  it('sits right after hoover, opens its own card', () => {
    expect(TILE_IDS.life.slice(6, 8)).toEqual(['hoover', 'heaters'])
    expect(LIFE_PAGES.heaters).toEqual(['heaters'])
  })
  it('text and subline', () => {
    expect(heatersText(ROWS)).toBe('main bedroom')
    expect(heatersText([ROWS[1]])).toBe('all off')
    const t = (heaters?: typeof ROWS | null) => tiles({ logs: [], tasks: [], reminders: [], kcalToday: 0 } as never, 'life', { now: 0, heaters }).find((x) => x.id === 'heaters')!
    expect(t(ROWS)).toMatchObject({ big: '1', small: 'main bedroom' })
    expect(t().small).toBe('checking'); expect(t(null)).toMatchObject({ big: '–', small: "can't check" })
  })
})

import { applyResult } from '../src/heaterView'
describe('applyResult (fix 5: real state after a command when the refresh failed)', () => {
  it('a single result updates only that heater, and only the fields it carries', () => {
    const out = applyResult(ROWS, { ok: true, name: 'bedroom 2', on: true, set: 23, room: 18, mode: 'High' })
    expect(out[1]).toMatchObject({ name: 'bedroom 2', on: true, set: 23, room: 18, mode: 'High' })
    expect(out[0]).toEqual(ROWS[0])
    expect(applyResult(ROWS, { ok: true, name: 'bedroom 2', on: true })[1]).toMatchObject({ on: true, set: 20, room: 18 })
  })
  it('All off applies every all[] row', () => {
    const out = applyResult(ROWS, { ok: false, all: [{ ok: true, name: 'main bedroom', on: false, set: 21, room: 19, mode: 'High' }, { ok: false, name: 'bedroom 2', on: true, reason: 'still on' }] })
    expect(out.map((r) => r.on)).toEqual([false, true])
  })
  it('an unknown name or an empty result leaves the rows alone', () => {
    expect(applyResult(ROWS, { ok: true, name: 'garage', on: true })).toEqual(ROWS)
    expect(applyResult(ROWS, { ok: true })).toEqual(ROWS)
  })
})
