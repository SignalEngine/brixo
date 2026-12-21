import { describe, it, expect, vi, beforeEach } from 'vitest'

// No DOM in this repo: hooks are stubbed (state kept across renders) and the vnode tree is walked, calling function components.
const hk = vi.hoisted(() => ({ slots: [] as unknown[], idx: 0, effects: [] as (() => unknown)[] }))
vi.mock('preact/hooks', () => ({
  useState: (init: unknown) => {
    const i = hk.idx++
    if (!(i in hk.slots)) hk.slots[i] = typeof init === 'function' ? (init as () => unknown)() : init
    return [hk.slots[i], (v: unknown) => { hk.slots[i] = typeof v === 'function' ? (v as (o: unknown) => unknown)(hk.slots[i]) : v }]
  },
  useRef: () => ({ current: null }),
  useEffect: (f: () => unknown) => { hk.effects.push(f) },
}))
vi.mock('../src/photo', () => ({ shrink: async () => 'JPEG64', toBase64: async () => '' }))
vi.mock('../src/api', () => ({
  api: { bookMemory: vi.fn(), startRead: vi.fn(), stopRead: vi.fn(), setBookPlace: vi.fn(), setBookFormat: vi.fn() },
  ApiError: class extends Error { constructor(public path: string, public status: number, public detail: string | null) { super(path) } },
}))

import { h } from 'preact'
import type { VNode } from 'preact'
import { api, ApiError } from '../src/api'
import { BookBody } from '../src/cards/BookSheet'
import type { BookMemory } from '../src/types'

type V = VNode<any>
function text(v: unknown): string {
  if (v == null || typeof v === 'boolean') return ''
  if (Array.isArray(v)) return v.map(text).join(' ')
  if (typeof v !== 'object') return String(v)
  const n = v as V
  if (typeof n.type === 'function') return text((n.type as (p: unknown) => unknown)(n.props))
  return text(n.props?.children)
}
function find(v: unknown, pred: (n: V) => boolean): V | null {
  if (v == null || typeof v !== 'object') return null
  if (Array.isArray(v)) { for (const c of v) { const r = find(c, pred); if (r) return r } return null }
  const n = v as V
  if (pred(n)) return n
  return find(typeof n.type === 'function' ? (n.type as (p: unknown) => unknown)(n.props) : n.props?.children, pred)
}
const mocked = <T,>(f: unknown) => f as ReturnType<typeof vi.fn> & T
const mem = (format: 'paper' | 'audio' = 'paper', over: Partial<BookMemory> = {}): BookMemory => ({
  book: { id: 7, title: 'T', author: 'A', mailId: null, status: 'reading', at: '2026-11-01T00:00:00.000Z', format, place: { chapter: 3, page: 100, pct: null, at: null }, cover: false, sortOrder: null },
  place: { chapter: 3, page: 100, pct: null, at: null, source: 'chat' },
  notes: [], characters: [], nextScene: [], storySoFar: null, ...over,
})
const reload = vi.fn(async () => {})
// The timer lives on the Book tab: open it, then draw again.
const draw = (m: BookMemory) => {
  hk.idx = 0
  find(h(BookBody as any, { mem: m, reload }), (n) => n.type === 'button' && text(n.props.children).trim() === 'Book')?.props.onClick()
  hk.idx = 0
  return h(BookBody as any, { mem: m, reload })
}
const btn = (m: BookMemory, label: string) => find(draw(m), (n) => n.type === 'button' && text(n.props.children).trim() === label)
const shown = (m: BookMemory) => text(draw(m)).replace(/\s+/g, ' ')
const typePage = (m: BookMemory, v: string) => find(draw(m), (n) => n.type === 'input' && n.props.type === 'number')!.props.onInput({ currentTarget: { value: v } })
const submit = (m: BookMemory) => find(draw(m), (n) => n.type === 'form')!.props.onSubmit({ preventDefault() {} })
beforeEach(() => { hk.slots = []; hk.effects = []; reload.mockClear(); mocked(api.startRead).mockReset(); mocked(api.stopRead).mockReset() })

describe('timed read on the book page (T7)', () => {
  it('Start reading asks the page prefilled from the place, then becomes Stop; Stop asks the page and shows pages an hour', async () => {
    mocked(api.startRead).mockResolvedValue({ session: { page: 100, at: 'x' } })
    mocked(api.stopRead).mockResolvedValue({ minutes: 60, pages: 30, pagesPerHour: 30 })
    const m = mem()
    expect(shown(m)).not.toContain('pages an hour')
    await btn(m, 'Start timer')!.props.onClick()
    expect(find(draw(m), (n) => n.type === 'input' && n.props.type === 'number')!.props.value).toBe('100')
    await submit(m)
    expect(api.startRead).toHaveBeenCalledWith(7, 100)
    expect(btn(m, 'Start timer')).toBeNull()
    await btn(m, 'Stop')!.props.onClick()
    expect(find(draw(m), (n) => n.type === 'input' && n.props.type === 'number')!.props.value).toBe('')
    typePage(m, '130')
    await submit(m)
    expect(api.stopRead).toHaveBeenCalledWith(7, 130)
    expect(shown(m)).toContain('About 30 pages an hour in this book')
    expect(shown(m)).toContain('30 pages in 60 min')
    expect(btn(m, 'Start timer')).toBeTruthy()
  })
  it('a session already running on load shows Stop; a known speed shows at once', () => {
    const m = mem('paper', { session: { page: 100, at: 'x' }, pagesPerHour: 31.7 })
    expect(btn(m, 'Stop')).toBeTruthy()
    expect(shown(m)).toContain('About 32 pages an hour in this book')
  })
  it('the card says how to use it', () => {
    expect(shown(mem())).toContain('Tap Start when you open the book and Stop when you close it.')
  })
  it('only a paper book has the control', () => {
    expect(btn(mem('audio'), 'Start timer')).toBeNull()
    expect(btn(mem('audio'), 'Stop')).toBeNull()
  })
  it('a bad page is refused without calling the server', async () => {
    const m = mem()
    await btn(m, 'Start timer')!.props.onClick()
    typePage(m, '0')
    await submit(m)
    expect(api.startRead).not.toHaveBeenCalled()
    expect(shown(m)).toContain('Enter a page number')
  })
  it('a refused stop (server dropped the session) shows its words and goes back to Start reading', async () => {
    mocked(api.startRead).mockResolvedValue({ session: { page: 100, at: 'x' } })
    mocked(api.stopRead).mockRejectedValue(new (ApiError as any)('/x', 400, 'A session is 5-600 minutes'))
    const m = mem()
    await btn(m, 'Start timer')!.props.onClick(); await submit(m)
    await btn(m, 'Stop')!.props.onClick(); typePage(m, '130'); await submit(m)
    expect(shown(m)).toContain('A session is 5-600 minutes')
    expect(btn(m, 'Start timer')).toBeTruthy()
  })
})
