import { describe, it, expect, vi } from 'vitest'
import { h } from 'preact'
import type { VNode } from 'preact'
import { HooverView } from '../src/cards/HooverCard'
import { LIFE_PAGES, TILE_IDS, tiles } from '../src/homeView'
import { hooverLine, hooverMode, hooverText, hooverWord, roomIcon } from '../src/hooverView'
import { readFileSync } from 'node:fs'

const STATE = { status: 'charging', battery: 96, active: [] as number[], rooms: [{ id: 1, name: 'Spare bedroom' }, { id: 2, name: 'Guest bathroom' }, { id: 3, name: 'Lounge' }, { id: 4, name: 'Bedroom 3' }] }

type Node = VNode<any> | string | null | false | undefined | Node[]
function buttons(v: Node, out: VNode<any>[] = []): VNode<any>[] {
  if (Array.isArray(v)) v.forEach((c) => buttons(c, out))
  else if (v && typeof v === 'object') { if (v.type === 'button') out.push(v); buttons(v.props?.children, out) }
  return out
}
const text = (v: Node): string => (Array.isArray(v) ? v.map(text).join('') : typeof v === 'string' ? v : v && typeof v === 'object' ? text(v.props?.children) : '')
const label = (b: VNode<any>) => text(b.props.children)
const view = (o: Partial<Parameters<typeof HooverView>[0]> = {}) => {
  const press = vi.fn()
  return { press, tree: HooverView({ state: STATE, busy: false, failed: false, press, ...o }) as VNode<any> }
}

describe('HooverView', () => {
  it('a button per room, then Clean all and Send home', () => {
    expect(buttons(view().tree).map(label)).toEqual(['Spare bedroom', 'Guest bathroom', 'Lounge', 'Bedroom 3', 'Clean all', 'Send home'])
  })
  it('pressing sends the right action', () => {
    const { tree, press } = view()
    const bs = buttons(tree)
    bs[3].props.onClick(); bs[4].props.onClick(); bs[5].props.onClick()
    expect(press.mock.calls.map((c) => c[0])).toEqual([{ action: 'clean', ids: [4] }, { action: 'start' }, { action: 'dock' }])
  })
  it('busy disables every button', () => expect(buttons(view({ busy: true }).tree).every((b) => b.props.disabled)).toBe(true))
  it('failure shows the notice', () => expect(JSON.stringify(view({ failed: true }).tree)).toContain("Couldn't reach the hoover. Try again."))
  it('an ended Tuya trial shows the trial text, and a failed first load still offers Try again', () => {
    const retry = vi.fn()
    const t = view({ state: null, failed: 'trial', retry }).tree
    expect(JSON.stringify(t)).toContain('Your free Tuya cloud trial has ended.')
    expect(JSON.stringify(t)).not.toContain("Couldn't reach")
    expect(buttons(t).map(label)).toEqual(['Try again'])
  })
  it('before the first load there are no buttons', () => expect(buttons(view({ state: null }).tree)).toEqual([]))
  it('a failed first load offers Try again, which reloads', () => {
    const retry = vi.fn()
    const b = buttons(view({ state: null, failed: true, retry }).tree)
    expect(b.map(label)).toEqual(['Try again'])
    b[0].props.onClick()
    expect(retry).toHaveBeenCalled()
  })
})

describe('hoover tile', () => {
  it('status words', () => {
    expect(hooverText({ status: 'charging', battery: 96 })).toBe('Charging · 96%')
    expect(hooverText({ status: 'charge_done', battery: 100 })).toBe('Charged · 100%')
    for (const [s, w] of [['select_room', 'Cleaning'], ['smart', 'Cleaning'], ['cleaning', 'Cleaning'], ['goto_charge', 'Going home'], ['standby', 'Idle'], ['sleep', 'Idle'], ['paused', 'Paused'], ['weird', 'weird']]) expect(hooverText({ status: s, battery: 5 })).toBe(`${w} · 5%`)
  })
  it('sits after spa, opens its own card', () => {
    expect(TILE_IDS.life.slice(5, 7)).toEqual(['spa', 'hoover'])
    expect(LIFE_PAGES.hoover).toEqual(['hoover'])
  })
  it('subline is the state, or "Hoover" before it loads', () => {
    const t = (hoover?: { status: string; battery: number } | null) => tiles({ logs: [], tasks: [], reminders: [], kcalToday: 0 } as never, 'life', { now: 0, hoover }).find((x) => x.id === 'hoover')!
    expect(t({ status: 'charging', battery: 96 }).small).toBe('Charging · 96%')
    expect(t().small).toBe('checking')
    expect(t(null).small).toBe("can't check")
  })
})

const find = (v: Node, pred: (n: VNode<any>) => boolean, out: VNode<any>[] = []): VNode<any>[] => {
  if (Array.isArray(v)) v.forEach((c) => find(c, pred, out))
  else if (v && typeof v === 'object') { if (pred(v)) out.push(v); find(v.props?.children, pred, out) }
  return out
}
const cls = (n: VNode<any>, c: string) => String(n.props.class ?? '').split(' ').includes(c)
// HooverView renders <Display/> as a component vnode; expand it so the tree is walkable.
const expand = (v: Node): Node => (Array.isArray(v) ? v.map(expand) : v && typeof v === 'object' ? (typeof v.type === 'function' ? expand((v.type as any)(v.props)) : { ...v, props: { ...v.props, children: expand(v.props?.children) } } as VNode<any>) : v)
const deck = (o: Partial<typeof STATE> = {}) => expand(view({ state: { ...STATE, ...o } }).tree)

describe('hoover control deck helpers', () => {
  it('word, mode, icon, line', () => {
    expect(hooverWord('charging')).toBe('Charging'); expect(hooverWord('weird')).toBe('weird')
    for (const [s, m] of [['select_room', 'clean'], ['smart', 'clean'], ['cleaning', 'clean'], ['goto_charge', 'home'], ['charging', 'charge'], ['charge_done', 'idle'], ['standby', 'idle'], ['sleep', 'idle'], ['paused', 'pause'], ['weird', 'idle']]) expect(hooverMode(s)).toBe(m)
    expect([['Spare bedroom', 'bed'], ['Guest bathroom', 'bath'], ['Lounge', 'sofa'], ['Lounge', 'sofa'], ['Kitchen', 'kitchen'], ['Hall', 'room']].map(([n]) => roomIcon(n))).toEqual(['bed', 'bath', 'sofa', 'sofa', 'kitchen', 'room'])
    const l = (status: string, active: number[]) => hooverLine({ ...STATE, status, active })
    expect(l('select_room', [4])).toBe('Bedroom 3'); expect(l('select_room', [4, 3])).toBe('Lounge and Bedroom 3')
    expect(l('smart', [])).toBe('Cleaning the house'); expect(l('goto_charge', [])).toBe('Heading back to the dock')
    expect(l('charging', [])).toBe('On the dock'); expect(l('charge_done', [])).toBe('On the dock'); expect(l('standby', [])).toBe('Ready')
    expect(l('select_room', [])).toBe('Cleaning chosen rooms'); expect(l('paused', [])).toBe('Stopped where it is'); expect(l('weird', [])).toBe('')
  })
})

describe('control deck view', () => {
  it('LED on only for an active room', () => {
    const leds = find(deck({ status: 'select_room', active: [4] }), (n) => cls(n, 'hv-led'))
    expect(leds.map((n) => cls(n, 'hv-on'))).toEqual([false, false, false, true])
  })
  it('10 segments, 72% lights 7', () => {
    const segs = find(deck({ battery: 72 }), (n) => cls(n, 'hv-seg'))
    expect(segs).toHaveLength(10); expect(segs.filter((n) => cls(n, 'hv-lit'))).toHaveLength(7)
  })
  it('next only in charge mode', () => {
    expect(find(deck({ status: 'charging', battery: 72 }), (n) => cls(n, 'hv-next'))).toHaveLength(1)
    expect(find(deck({ status: 'standby', battery: 72 }), (n) => cls(n, 'hv-next'))).toHaveLength(0)
  })
  it('bot mode class per status', () => {
    for (const [s, m] of [['select_room', 'clean'], ['goto_charge', 'home'], ['charging', 'charge'], ['standby', 'idle']]) expect(find(deck({ status: s }), (n) => cls(n, 'hv-bot'))[0].props.class).toBe(`hv-bot hv-${m}`)
  })
  it('reduced-motion rule stops the animations', () => {
    const css = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8')
    const block = css.slice(css.indexOf('hoover control deck'))
    expect(block).toMatch(/prefers-reduced-motion: reduce\)[\s\S]*\.hv-bot[\s\S]*\.hv-seg\.hv-next[\s\S]*\.hv-led\.hv-on[\s\S]*animation: none/)
  })
})
