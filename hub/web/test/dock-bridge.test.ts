import { describe, it, expect, vi, afterEach } from 'vitest'
import type { VNode } from 'preact'
import { MenuPanel } from '../src/desk/MenuPanel'
import { DockButton } from '../src/DockButton'

// No DOM here: both components are hook-free, so they are called directly and the vnode tree is walked.
const walk = (n: unknown, out: VNode[] = []): VNode[] => {
  if (Array.isArray(n)) n.forEach((c) => walk(c, out))
  else if (n && typeof n === 'object') { const v = n as VNode<any>; out.push(v); walk(v.props?.children, out) }
  return out
}
const buttons = (n: unknown) => walk(n).filter((v) => v.type === 'button')
const text = (v: VNode<any>) => String(v.props.children)
const view = { game: 'menu', state: 'open', cur: -1, fill: 0, pick: -1, tall: true, tiles: ['games', 'weather'], top: 0, strip: null, why: null, at: 0 } as any

afterEach(() => { delete (globalThis as any).window })

describe('Dock Brixo (Life Hub top row)', () => {
  it('is absent without the bridge', () => { (globalThis as any).window = {}; expect(DockButton()).toBeNull() })
  it('is present with the bridge and docks on tap', () => {
    const dock = vi.fn(); (globalThis as any).window = { HubDesk: { dock } }
    const b = DockButton() as VNode<any>
    expect(text(b)).toBe('Dock Brixo'); expect(b.props.class).toBe('level dock-chip')
    b.props.onClick(); expect(dock).toHaveBeenCalledWith(true)
  })
})

describe('Undock (face menu)', () => {
  const undock = () => buttons(MenuPanel({ view, onPick: () => {}, onStop: () => {} })).find((b) => text(b) === 'Undock')
  it('is absent without the bridge, and in the hand', () => {
    (globalThis as any).window = {}; expect(undock()).toBeUndefined()
    ;(globalThis as any).window = { HubDesk: { dock: vi.fn(), docked: () => false } }; expect(undock()).toBeUndefined()
  })
  it('is present when docked, calls dock(false), and Close stays', () => {
    const dock = vi.fn(); (globalThis as any).window = { HubDesk: { dock, docked: () => true } }
    const b = undock() as any; expect(b).toBeTruthy()
    b.props.onClick({ stopPropagation() {} }); expect(dock).toHaveBeenCalledWith(false)
    expect(buttons(MenuPanel({ view, onPick: () => {}, onStop: () => {} })).some((x) => text(x) === 'Close')).toBe(true)
  })
})
