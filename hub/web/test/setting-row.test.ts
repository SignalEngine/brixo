import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const hk = vi.hoisted(() => ({ slots: [] as unknown[], idx: 0 }))
vi.mock('preact/hooks', () => ({
  useState: (init: unknown) => {
    const i = hk.idx++
    if (!(i in hk.slots)) hk.slots[i] = init
    return [hk.slots[i], (v: unknown) => { hk.slots[i] = v }]
  },
  useRef: (v: unknown) => { const i = hk.idx++; return (hk.slots[i] ??= { current: v }) },
  useEffect: () => {},
  useContext: () => new Set(),
}))

import type { VNode } from 'preact'
import { SettingRow } from '../src/settings/SettingRow'
import { items, type View } from '../src/settings/table'

type N = VNode<{ children?: unknown; [k: string]: unknown }>
const walk = (v: unknown, out: N[] = []): N[] => {
  if (Array.isArray(v)) v.forEach((c) => walk(c, out))
  else if (v && typeof v === 'object') { const n = v as N; out.push(n); walk(n.props?.children, out) }
  return out
}
const onChange = vi.fn()
beforeEach(() => { hk.slots = []; onChange.mockClear() })
afterEach(() => vi.unstubAllGlobals())

const item = (key: string) => items().find((i) => i.key === key)!
const render = (id: string, settings: Record<string, string>) => {
  hk.idx = 0
  const view = { settings, accent: 'teal', body: 'black', phone: true } as unknown as View
  return walk(SettingRow({ item: items().find((i) => i.id === id)!, view, onChange, onRetry() {}, onOpen() {}, onRefused() {} }))
}
const by = (tree: N[], label: string) => tree.find((n) => n.props['aria-label'] === label)!
const run = (n: N, on: string, ev?: unknown) => (n.props[on] as (e?: unknown) => void)(ev)
const type = (id: string, label: string, settings: Record<string, string>, text: string) => {
  run(by(render(id, settings), label), 'onInput', { currentTarget: { value: text } })
  run(by(render(id, settings), label), 'onBlur')
}

describe('a stepper', () => {
  const g = item('water_goal_ml')
  it('adds one step, saved 600ms after the last tap, and does not snap to a grid', () => {
    run(by(render(g.id, { water_goal_ml: '2350' }), `More: ${g.label}`), 'onClick')
    expect(onChange).toHaveBeenCalledWith('2450', 600)
  })
  it('clamps at the limit, says it is there, and sends nothing past it', () => {
    const tree = render(g.id, { water_goal_ml: String(g.max) })
    const more = by(tree, `More: ${g.label}`)
    expect(more.props['aria-disabled']).toBe(true)
    expect(JSON.stringify(tree.map((n) => n.props.children))).toContain('is the highest.')
    run(more, 'onClick')
    expect(onChange).not.toHaveBeenCalled()
  })
  it('a typed number out of range or not a number is never sent; a legal one is', () => {
    for (const bad of [String(g.max! + 1), 'abc', '', '2000.5']) type(g.id, g.label, { water_goal_ml: '2000' }, bad)
    expect(onChange).not.toHaveBeenCalled()
    type(g.id, g.label, { water_goal_ml: '2000' }, '2500')
    expect(onChange).toHaveBeenCalledWith('2500', undefined)
  })
  it('a box tapped and left without typing sends nothing, even when the value changed elsewhere meanwhile', () => {
    vi.stubGlobal('setTimeout', () => 0)
    run(by(render(g.id, { water_goal_ml: '2000' }), g.label), 'onFocus', { currentTarget: {} })
    expect(by(render(g.id, { water_goal_ml: '2000' }), g.label).props.value).toBe('2000')
    run(by(render(g.id, { water_goal_ml: '3000' }), g.label), 'onBlur')
    expect(onChange).not.toHaveBeenCalled()
  })
  it('a decimal typed with a comma counts', () => {
    type('protein_g_per_kg', 'Protein', { protein_g_per_kg: '1.8' }, '1,5')
    expect(onChange.mock.calls[0][0]).toBe('1.5')
  })
  it('a number edited again after Enter still has its unit, and counts', () => {
    type(g.id, g.label, { water_goal_ml: '2500' }, '2600 ml')
    type('protein_g_per_kg', 'Protein', { protein_g_per_kg: '1.8' }, '1,5 g')
    expect(onChange.mock.calls.map((c) => c[0])).toEqual(['2600', '1.5'])
  })
  it('an unset fluid limit shows Set and no number', () => {
    const l = item('water_limit_ml')
    const unset = render(l.id, { water_limit_ml: '' })
    expect(by(unset, `Set ${l.label}`)).toBeTruthy()
    expect(by(unset, l.label)).toBeUndefined()
  })
  it('Set, then Enter on the empty box, leaves it empty to type in; words get a note', () => {
    const l = item('water_limit_ml'), s = { water_limit_ml: '' }
    run(by(render(l.id, s), `Set ${l.label}`), 'onClick')
    expect(by(render(l.id, s), l.label).props.value).toBe('')
    type(g.id, g.label, { water_goal_ml: '2000' }, 'lots')
    expect(JSON.stringify(render(g.id, { water_goal_ml: '2000' }).map((n) => n.props.children))).toContain('type a whole number')
  })
  it('Remove sends an empty value', () => {
    const l = item('water_limit_ml')
    run(by(render(l.id, { water_limit_ml: '1500' }), `Remove ${l.label}`), 'onClick')
    expect(onChange).toHaveBeenCalledWith('', undefined)
  })
})

describe('other controls', () => {
  it('a switch sends the other value', () => {
    const b = item('bubbles')
    run(by(render(b.id, { bubbles: b.on! }), b.label), 'onClick')
    expect(onChange).toHaveBeenCalledWith(b.off, undefined)
  })
  it('a time waits, so a half-typed one is not sent', () => {
    run(by(render('bedtime', { bedtime: '23:00' }), item('bedtime').label), 'onChange', { currentTarget: { value: '13:00' } })
    expect(onChange).toHaveBeenCalledWith('13:00', 1500)
  })
  it('a name goes up trimmed', () => {
    const n = item('assistant_name')
    type(n.id, n.label, { assistant_name: 'Brixo' }, '  Sam ')
    expect(onChange).toHaveBeenCalledWith('Sam', undefined)
  })
  it('each phone tool opens its screen by name', () => {
    const openTool = vi.fn()
    vi.stubGlobal('window', { HubDesk: { openTool } })
    for (const t of items().filter((i) => i.tool)) {
      hk.slots = []
      const key = by(render(t.id, {}), `Open ${t.label}`)
      expect(key.props.type).toBe('button')
      run(key, 'onClick')
    }
    expect(openTool.mock.calls.map((c) => c[0])).toEqual(['alerts', 'learn-face', 'teach', 'mic-test', 'face-style'])
  })
})
