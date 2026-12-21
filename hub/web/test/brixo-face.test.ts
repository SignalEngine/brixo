import { beforeEach, describe, expect, it, vi } from 'vitest'

// Hooks mocked as in desk-app-card.test.ts: state lives in slots, effects are kept and run by hand.
const hk = vi.hoisted(() => ({ slots: [] as unknown[], idx: 0, effects: [] as (() => unknown)[] }))
vi.mock('preact/hooks', () => ({
  useState: (init: unknown) => {
    const i = hk.idx++
    if (!(i in hk.slots)) hk.slots[i] = typeof init === 'function' ? (init as () => unknown)() : init
    return [hk.slots[i], (v: unknown) => { hk.slots[i] = typeof v === 'function' ? (v as (o: unknown) => unknown)(hk.slots[i]) : v }]
  },
  useEffect: (f: () => unknown) => { hk.effects.push(f) },
}))
vi.mock('../src/botName', () => ({ botName: () => 'Brixo' }))

import type { VNode } from 'preact'
import { BrixoFace, DOZE_MS, GRIN_MS, reactToTask } from '../src/ui/BrixoFace'

type V = VNode<{ class: string; 'aria-label': string; onClick: () => void; children?: unknown }>
const draw = (p: Parameters<typeof BrixoFace>[0]) => { hk.idx = 0; hk.effects = []; return BrixoFace(p) as V }
const motion = (reduced: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: reduced, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
const bus = new EventTarget()

beforeEach(() => {
  hk.slots = []; vi.useFakeTimers()
  vi.stubGlobal('window', Object.assign(bus, { setTimeout: globalThis.setTimeout.bind(globalThis) }))
  vi.stubGlobal('CustomEvent', class extends Event { detail: unknown; constructor(t: string, o?: { detail?: unknown }) { super(t); this.detail = o?.detail } })
})

describe('BrixoFace', () => {
  it('a tap calls onTalk', () => {
    motion(false)
    const onTalk = vi.fn()
    draw({ size: 'home', onTalk }).props.onClick()
    expect(onTalk).toHaveBeenCalledOnce()
  })

  it('the label has the bot name, and says so when there is news', () => {
    motion(false)
    expect(draw({ size: 'home' }).props['aria-label']).toBe('Talk to Brixo')
    expect(draw({ size: 'page', isNew: true }).props['aria-label']).toBe('Talk to Brixo, new messages')
  })

  it('does not print the name on the button (negative: the old round key did)', () => {
    motion(false)
    const kids = JSON.stringify(draw({ size: 'home' }).props.children, (k, v) => (k.startsWith('__') ? undefined : v))
    expect(kids).not.toContain('Brixo')
  })

  it('reduced motion sets the still class; otherwise it is absent', () => {
    motion(true)
    expect(draw({ size: 'home' }).props.class.split(' ')).toContain('still')
    motion(false); hk.slots = []
    expect(draw({ size: 'home' }).props.class.split(' ')).not.toContain('still')
  })

  it('a finished task makes him grin for 1.2 s, then idle', () => {
    motion(false)
    draw({ size: 'home' }); hk.effects.forEach((f) => f())
    reactToTask()
    expect(draw({ size: 'home' }).props.class).toContain('is-grin')
    vi.advanceTimersByTime(GRIN_MS + 10)
    expect(draw({ size: 'home' }).props.class).toContain('is-idle')
  })

  it('dozes after 90 s of quiet and wakes on input', () => {
    motion(false)
    draw({ size: 'home' }); hk.effects.forEach((f) => f())
    vi.advanceTimersByTime(DOZE_MS + 10)
    expect(draw({ size: 'home' }).props.class).toContain('is-doze')
    bus.dispatchEvent(new Event('pointerdown'))
    expect(draw({ size: 'home' }).props.class).toContain('is-idle')
  })

  it('listening shows the listen look (no blink class); grin wins over it; not listening goes back to idle', () => {
    motion(false)
    expect(draw({ size: 'talk', listening: true }).props.class).toContain('is-listen')
    expect(draw({ size: 'talk', listening: true }).props.class).not.toContain('is-idle')
    expect(draw({ size: 'talk', listening: false }).props.class).toContain('is-idle')
    draw({ size: 'talk', listening: true }); hk.effects.forEach((f) => f())
    reactToTask()
    expect(draw({ size: 'talk', listening: true }).props.class).toContain('is-grin')
  })

  it('a changed cheer counter grins for 1.2 s; cheer 0 does nothing', () => {
    motion(false)
    draw({ size: 'talk', cheer: 0 }); hk.effects.forEach((f) => f())
    expect(draw({ size: 'talk', cheer: 0 }).props.class).toContain('is-idle')
    draw({ size: 'talk', cheer: 1 }); hk.effects.forEach((f) => f())
    expect(draw({ size: 'talk', cheer: 1 }).props.class).toContain('is-grin')
    vi.advanceTimersByTime(GRIN_MS + 10)
    expect(draw({ size: 'talk', cheer: 1 }).props.class).toContain('is-idle')
  })
})
