import { beforeEach, describe, expect, it, vi } from 'vitest'

const hk = vi.hoisted(() => ({ slots: [] as unknown[], idx: 0 }))
vi.mock('preact/hooks', () => ({
  useState: (init: unknown) => {
    const i = hk.idx++
    if (!(i in hk.slots)) hk.slots[i] = typeof init === 'function' ? (init as () => unknown)() : init
    return [hk.slots[i], (v: unknown) => { hk.slots[i] = typeof v === 'function' ? (v as (o: unknown) => unknown)(hk.slots[i]) : v }]
  },
  useRef: () => ({ current: null }),
  useEffect: () => {},
}))
vi.mock('../src/api', () => ({
  api: { settings: vi.fn(() => new Promise(() => {})), moodLines: vi.fn(() => new Promise(() => {})), saveSettings: vi.fn(async () => ({})) },
  ApiError: class extends Error { constructor(public path: string, public status: number, public detail: string | null) { super(path) } },
}))

import type { VNode } from 'preact'
import { api } from '../src/api'
import { SettingsSheet } from '../src/cards/SettingsSheet'
import { ACCENTS, readAccent } from '../src/look'

const store = new Map<string, string>()
const root = { dataset: {} as Record<string, string>, style: {} as Record<string, string> }
beforeEach(() => {
  hk.slots = []; store.clear(); root.dataset = {}; vi.clearAllMocks()
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } })
  vi.stubGlobal('document', { documentElement: root, querySelector: () => null })
})

type N = VNode<{ children?: unknown; [k: string]: unknown }>
const walk = (v: unknown, out: N[] = []): N[] => {
  if (Array.isArray(v)) v.forEach((c) => walk(c, out))
  else if (v && typeof v === 'object') { const n = v as N; out.push(n); walk(n.props?.children, out) }
  return out
}
const sheet = () => { hk.idx = 0; hk.slots[0] = { focus_min: '20' }; return walk((SettingsSheet as any)({ onClose() {}, onSaved() {} })) }

describe('Brixo\'s colour row', () => {
  it('has one pressable swatch per preset, named, none with a hex in its style', () => {
    const sw = sheet().filter((n) => n.props['aria-pressed'] !== undefined)
    expect(sw.map((n) => n.props['aria-label'])).toEqual(['Teal', 'Blue', 'Purple', 'Pink', 'Lime', 'Red', 'Yellow', 'White'])
    expect(sw.map((n) => n.props['aria-pressed'])).toEqual([true, false, false, false, false, false, false, false])
    expect(JSON.stringify(sw)).not.toMatch(/#[0-9a-f]{3,6}\b/i)
    expect(JSON.stringify(sw)).toContain('var(--seed-purple)')
  })
  it('tapping a swatch sets data-accent, caches it and saves it', () => {
    const blue = sheet().find((n) => n.props['aria-label'] === 'Blue')!
    ;(blue.props.onClick as () => void)()
    expect(root.dataset.accent).toBe('blue')
    expect(store.get('hub.accent')).toBe('blue')
    expect(api.saveSettings).toHaveBeenCalledWith({ accent: 'blue', body: 'black' })
    expect(sheet().find((n) => n.props['aria-label'] === 'Blue')!.props['aria-pressed']).toBe(true)
  })
  it('tapping the body switch saves the body too', () => {
    const white = sheet().find((n) => n.props.role === 'radio' && JSON.stringify(n.props.children) === '"White"')!
    ;(white.props.onClick as () => void)()
    expect(api.saveSettings).toHaveBeenCalledWith({ accent: 'teal', body: 'white' })
  })
})

describe('look reads', () => {
  it('readAccent falls back to teal for junk; every preset reads back', () => {
    store.set('hub.accent', 'orange'); expect(readAccent()).toBe('teal')
    for (const a of ACCENTS) { store.set('hub.accent', a); expect(readAccent()).toBe(a) }
  })
})

import { readFileSync } from 'node:fs'
describe('F1 / F3 pins', () => {
  const css = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8')
  it('the black-pinned clock card sets its own ink (the white page ink was inherited)', () => {
    expect(css).toMatch(/^\.card\.clock \{[^}]*color: var\(--ink\)/m)
  })
  it('the service worker shell cache is v3', () => {
    expect(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')).toContain("'hub-shell-v3'")
  })
})
