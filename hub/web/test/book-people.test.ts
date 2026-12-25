import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Same harness as book-pictures.test.ts: hooks are stubbed, the vnode tree is walked, effects are run by hand.
const hk = vi.hoisted(() => ({ slots: [] as unknown[], idx: 0, effects: [] as (() => unknown)[] }))
vi.mock('preact/hooks', () => ({
  useState: (init: unknown) => {
    const i = hk.idx++
    if (!(i in hk.slots)) hk.slots[i] = init
    return [hk.slots[i], (v: unknown) => { hk.slots[i] = v }]
  },
  useRef: () => ({ current: null }),
  useEffect: (f: () => unknown) => { hk.effects.push(f) },
}))
vi.mock('../src/photo', () => ({ shrink: async () => '', toBase64: async () => '' }))
vi.mock('../src/api', () => ({
  api: { bookPortraits: vi.fn(), drawPortraits: vi.fn() },
  ApiError: class extends Error { constructor(public path: string, public status: number, public detail: string | null) { super(path) } },
}))

import type { VNode } from 'preact'
import { api } from '../src/api'
import { PeopleTab } from '../src/cards/BookSheet'
import { Sheet } from '../src/ui/Sheet'
import type { BookMemory, Portraits } from '../src/types'

type V = VNode<any>
const kids = (n: V) => (typeof n.type === 'function' && n.type !== Sheet ? (n.type as (p: unknown) => unknown)(n.props) : n.props?.children)
function text(v: unknown): string {
  if (v == null || typeof v === 'boolean') return ''
  if (Array.isArray(v)) return v.map(text).join('')
  if (typeof v !== 'object') return String(v)
  return text(kids(v as V))
}
function all(v: unknown, pred: (n: V) => boolean, out: V[] = []): V[] {
  if (v == null || typeof v !== 'object') return out
  if (Array.isArray(v)) { for (const c of v) all(c, pred, out); return out }
  if (pred(v as V)) out.push(v as V)
  all(kids(v as V), pred, out)
  return out
}

const mem = {
  book: { id: 7 },
  characters: [
    { name: 'Wren', facts: ['Keeps bees'], look: null, firstChapter: 1 },
    { name: 'Bartle', facts: ['A carter'], look: null, firstChapter: 2 },
  ],
} as unknown as BookMemory
const data = (over: Partial<Portraits> = {}): Portraits => ({ left: 5, failed: false, canDraw: true, people: [{ name: 'Wren', status: 'ready', url: '/api/books/7/portraits/1?v=9' }, { name: 'Bartle', status: 'none' }], ...over })
const draw = () => { hk.idx = 0; hk.effects = []; return (PeopleTab as any)({ mem }) as V }
const show = () => text(draw()).replace(/\s+/g, ' ')
const load = async (d: Portraits | Error) => {
  vi.mocked(api.bookPortraits).mockImplementation(async () => { if (d instanceof Error) throw d; return d })
  draw(); hk.effects[0]!(); await new Promise((r) => setTimeout(r, 0))
}
const buttons = (label: string) => all(draw(), (n) => n.type === 'button' && (n.props['aria-label'] === label || text(n) === label))
const images = () => all(draw(), (n) => n.type === 'img')

beforeEach(() => { hk.slots = []; hk.effects = []; vi.mocked(api.drawPortraits).mockReset().mockResolvedValue({ reply: 'Drawing Bartle, about 2 minutes.' }) })
afterEach(() => { vi.useRealTimers() })

describe('People tab pictures', () => {
  it('a failed request leaves the text and shows no picture or Draw button', async () => {
    await load(new Error('down'))
    expect(show()).toContain('Keeps bees')
    expect(show()).toContain('A carter')
    expect(images()).toHaveLength(0)
    expect(show()).not.toContain('Draw')
  })
  it('a picture, a letter box with Draw, and the everyone button with its time', async () => {
    await load(data())
    expect(images()[0]!.props).toMatchObject({ src: '/api/books/7/portraits/1?v=9', alt: '', loading: 'lazy' })
    expect(buttons('Draw Bartle')).toHaveLength(1)
    const t = show()
    expect(t).toContain('Draw everyone (1)')
    expect(t).toContain('About 2 minutes each. You can leave this page.')
    expect(t).toContain('Pictures left today: 5')
    expect(t).toContain('Keeps bees')
    expect(t).not.toContain('Drawing.')
  })
  it('Draw and Draw everyone post, and the reply is shown', async () => {
    await load(data())
    await buttons('Draw Bartle')[0]!.props.onClick()
    expect(api.drawPortraits).toHaveBeenLastCalledWith(7, { name: 'Bartle' })
    expect(show()).toContain('Drawing Bartle, about 2 minutes.')
    await buttons('Draw everyone (1)')[0]!.props.onClick()
    expect(api.drawPortraits).toHaveBeenLastCalledWith(7, {})
  })
  it('no pictures left: the everyone button is disabled', async () => {
    await load(data({ left: 0 }))
    expect(buttons('Draw everyone (1)')[0]!.props.disabled).toBe(true)
  })
  it('while drawing: x of N done, and it polls until unmounted', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    await load(data({ people: [{ name: 'Wren', status: 'ready', url: '/u?v=1' }, { name: 'Bartle', status: 'making' }] }))
    expect(show()).toContain('Drawing. 1 of 2 done.')
    expect(show()).toContain('Drawing…')
    expect(buttons('Draw Bartle')).toHaveLength(0)
    draw()
    const stop = hk.effects[1]!() as () => void
    vi.mocked(api.bookPortraits).mockClear()
    vi.advanceTimersByTime(5000)
    expect(api.bookPortraits).toHaveBeenCalledTimes(1)
    stop()
    vi.advanceTimersByTime(20000)
    expect(api.bookPortraits).toHaveBeenCalledTimes(1)
  })
  it('drawing ended: the "Drawing X" reply goes', async () => {
    await load(data())
    const drawing = data({ people: [{ name: 'Wren', status: 'ready', url: '/u?v=1' }, { name: 'Bartle', status: 'making' }] })
    vi.mocked(api.bookPortraits).mockResolvedValue(drawing)
    await buttons('Draw Bartle')[0]!.props.onClick()
    expect(show()).toContain('Drawing Bartle, about 2 minutes.')
    await load(data())
    expect(show()).not.toContain('Drawing Bartle')
  })
  it('the open picture keeps one status line, so the sheet does not jump', async () => {
    const lines = () => all(draw(), (n) => n.type === 'p' && String(n.props.class).includes('person-line'))
    await load(data())
    buttons('Open the picture of Wren')[0]!.props.onClick()
    expect(lines().map(text)).toEqual([''])
    vi.mocked(api.bookPortraits).mockResolvedValue(data({ people: [{ name: 'Wren', status: 'making', url: '/u?v=1' }, { name: 'Bartle', status: 'none' }] }))
    await buttons('Draw again')[0]!.props.onClick()
    expect(lines().map(text)).toEqual(['Drawing. About 2 minutes.'])
    expect(show()).not.toContain('Drawing Bartle')
  })
  it('nothing making: no poll', async () => {
    await load(data())
    draw()
    expect(hk.effects[1]!()).toBeUndefined()
  })
  it('cannot draw: pictures show, no buttons to draw', async () => {
    await load(data({ canDraw: false }))
    expect(images()).toHaveLength(1)
    expect(show()).not.toContain('Draw')
  })
  it('failed: says so', async () => {
    await load(data({ failed: true }))
    expect(all(draw(), (n) => n.props?.role === 'alert').map(text)).toEqual(["I couldn't draw the characters now. Try again later."])
  })
  it('tap a picture: the full one opens, with Draw again', async () => {
    await load(data())
    all(draw(), (n) => n.type === 'button' && n.props.class === 'person-thumb')[0]!.props.onClick()
    expect(images().map((i) => i.props.src)).toContain('/api/books/7/portraits/1?v=9&full=1')
    await buttons('Draw again')[0]!.props.onClick()
    expect(api.drawPortraits).toHaveBeenLastCalledWith(7, { name: 'Wren', again: true })
  })
})
