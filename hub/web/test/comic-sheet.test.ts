import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Same harness as book-sheet.test.ts: hooks stubbed (state kept across renders), vnode tree walked. Effects run by hand, with cleanups.
const hk = vi.hoisted(() => ({ slots: [] as unknown[], idx: 0, effects: [] as (() => unknown)[], el: null as unknown }))
vi.mock('preact/hooks', () => ({
  useState: (init: unknown) => {
    const i = hk.idx++
    if (!(i in hk.slots)) hk.slots[i] = typeof init === 'function' ? (init as () => unknown)() : init
    return [hk.slots[i], (v: unknown) => { hk.slots[i] = typeof v === 'function' ? (v as (o: unknown) => unknown)(hk.slots[i]) : v }]
  },
  useRef: () => ({ current: hk.el }),
  useEffect: (f: () => unknown) => { hk.effects.push(f) },
}))
vi.mock('../src/api', () => ({
  api: { redoPanel: vi.fn(), panelFeedback: vi.fn() },
  ApiError: class extends Error { constructor(public path: string, public status: number, public detail: string | null) { super(path) } },
}))

import type { VNode } from 'preact'
import { api, ApiError } from '../src/api'
import { ComicBody, ComicSheet } from '../src/cards/ComicSheet'
import type { Art, ArtPanel } from '../src/types'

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
function findAll(v: unknown, pred: (n: V) => boolean, out: V[] = []): V[] {
  if (v == null || typeof v !== 'object') return out
  if (Array.isArray(v)) { for (const c of v) findAll(c, pred, out); return out }
  const n = v as V
  if (pred(n)) out.push(n)
  return findAll(typeof n.type === 'function' ? (n.type as (p: unknown) => unknown)(n.props) : n.props?.children, pred, out)
}
const flat = (s: string) => s.replace(/\s+/g, ' ').trim()

const panel = (n: number, over: Partial<ArtPanel> = {}): ArtPanel => ({ n, caption: `Caption ${n}`, bubbles: [{ who: 'Mia', text: `Line ${n}` }], status: 'ready', url: `/img/${n}.png`, ...over })
const art = (panels: ArtPanel[], over: Partial<Art> = {}): Art => ({ id: 9, kind: 'comic', chapter: 3, uptoPage: 40, status: 'ready', createdAt: '2026-11-06T00:00:00Z', panels, ...over })

// A mounted ComicBody: render() re-runs the stubbed hooks, then the effects (after the previous effects' cleanups, like preact).
function mount(a: Art, reload: () => Promise<Art> = async () => a, onFixed?: () => void) {
  hk.slots = []
  let cleanups: (() => void)[] = []
  const m = {
    tree: null as unknown,
    render() {
      cleanups.forEach((c) => c()); cleanups = []
      hk.idx = 0; hk.effects = []
      m.tree = (ComicBody as any)({ art: a, title: 'The Book', reload, onFixed })
      for (const e of hk.effects) { const c = e(); if (typeof c === 'function') cleanups.push(c as () => void) }
      return m.tree
    },
    unmount() { cleanups.forEach((c) => c()); cleanups = [] },
    text: () => flat(text(m.tree)),
  }
  m.render()
  return m
}
const mocked = <T,>(f: unknown) => f as ReturnType<typeof vi.fn> & T
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }

beforeEach(() => { hk.slots = []; hk.effects = []; mocked(api.redoPanel).mockReset(); mocked(api.panelFeedback).mockReset(); vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} }) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('ComicSheet', () => {
  it('titles the sheet Chapter N for a comic and This page for a scene', () => {
    const noop = () => {}
    expect((ComicSheet({ art: art([panel(1)]), title: 'T', reload: async () => art([]), onClose: noop }) as V).props.title).toBe('Chapter 3')
    expect((ComicSheet({ art: art([panel(1)], { kind: 'scene' }), title: 'T', reload: async () => art([]), onClose: noop }) as V).props.title).toBe('This page')
  })

  it('ready panels render image with caption as alt, caption and "Who: “text”" lines below', () => {
    const m = mount(art([panel(1, { bubbles: [{ who: 'Mia', text: 'Hi' }, { who: 'Tom', text: 'Yo' }] })]))
    const img = find(m.tree, (n) => n.type === 'img')!
    expect(img.props.src).toBe('/img/1.png')
    expect(img.props.alt).toBe('Caption 1')
    expect(img.props.loading).toBe('lazy')
    expect(img.props.decoding).toBe('async')
    const says = findAll(m.tree, (n) => n.props?.class === 'comic-say').map((n) => flat(text(n)))
    expect(says).toEqual(['Mia: “Hi”', 'Tom: “Yo”'])
    expect(m.text()).toContain('Caption 1')
  })

  it('a Meanwhile block lists the notes the comic could not draw, without their [Loc] label; none when there are none', () => {
    const a = art([panel(1)], { meanwhile: [{ ids: [5158], text: '[Loc 1068-1087 · 26-27%] Orders: go now, detain him.', reason: 'no room' }] })
    const m = mount(a)
    const block = find(m.tree, (n) => n.props?.class === 'comic-meanwhile muted')!
    expect(flat(text(block))).toBe('Meanwhile… Orders: go now, detain him.')
    expect(find(mount(art([panel(1)])).tree, (n) => n.props?.class === 'comic-meanwhile muted')).toBeNull()
  })

  it("failed panel shows Couldn't draw this one + Redo; Redo calls api.redoPanel(id, n) and the panel reads Drawing… with no button", async () => {
    mocked(api.redoPanel).mockResolvedValue({ reply: 'ok' })
    const m = mount(art([panel(1, { status: 'failed', url: null })]))
    expect(m.text()).toContain("Couldn't draw this one")
    const btn = find(m.tree, (n) => n.type === 'button' && flat(text(n)) === 'Redo')!
    await btn.props.onClick()
    expect(api.redoPanel).toHaveBeenCalledWith(9, 1)
    m.render()
    expect(m.text()).toContain('Drawing…')
    expect(find(m.tree, (n) => n.type === 'button' && flat(text(n)) === 'Redo')).toBeNull()
    m.unmount()
  })

  it('a failed redo request shows its error under the panel and Redo is back', async () => {
    mocked(api.redoPanel).mockRejectedValue(new (ApiError as any)('/x', 409, 'Already drawing'))
    const m = mount(art([panel(1, { status: 'failed', url: null })]))
    await find(m.tree, (n) => n.type === 'button' && flat(text(n)) === 'Redo')!.props.onClick()
    m.render()
    expect(m.text()).toContain('Already drawing')
    expect(find(m.tree, (n) => n.type === 'button' && flat(text(n)) === 'Redo')).toBeTruthy()
    m.unmount()
  })

  it('a redo that comes back failed enables Redo again', async () => {
    vi.useFakeTimers()
    mocked(api.redoPanel).mockResolvedValue({ reply: 'ok' })
    const failed = art([panel(1, { status: 'failed', url: null })])
    const m = mount(failed, async () => failed)
    await find(m.tree, (n) => n.type === 'button' && flat(text(n)) === 'Redo')!.props.onClick()
    m.render()
    expect(m.text()).toContain('Drawing…')
    await vi.advanceTimersByTimeAsync(5000)
    m.render()
    expect(m.text()).toContain("Couldn't draw this one")
    expect(find(m.tree, (n) => n.type === 'button' && flat(text(n)) === 'Redo')).toBeTruthy()
    m.unmount()
  })

  it('all panels failed still renders every placeholder with Redo', () => {
    const m = mount(art([1, 2, 3].map((n) => panel(n, { status: 'failed', url: null })), { status: 'failed' }))
    expect(findAll(m.tree, (n) => n.type === 'button' && flat(text(n)) === 'Redo')).toHaveLength(3)
    expect(m.text().match(/Couldn't draw this one/g)).toHaveLength(3)
    expect(find(m.tree, (n) => n.type === 'img')).toBeNull()
  })

  it('making panel shows Drawing… with no button, and polls reload every 5s until none making', async () => {
    vi.useFakeTimers()
    const making = art([panel(1), panel(2, { status: 'making', url: null })], { status: 'making' })
    const done = art([panel(1), panel(2)])
    const reload = vi.fn().mockResolvedValueOnce(making).mockResolvedValue(done)
    const m = mount(making, reload)
    expect(m.text()).toContain('Drawing…')
    expect(find(m.tree, (n) => n.type === 'button' && flat(text(n)) === 'Redo')).toBeNull() // the ready panel 1 has Not right?; only a making panel has no key
    await vi.advanceTimersByTimeAsync(4999)
    expect(reload).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(reload).toHaveBeenCalledTimes(1)
    m.render() // still making
    await vi.advanceTimersByTimeAsync(5000)
    expect(reload).toHaveBeenCalledTimes(2)
    m.render() // now none making
    expect(m.text()).not.toContain('Drawing…')
    await vi.advanceTimersByTimeAsync(20000)
    expect(reload).toHaveBeenCalledTimes(2)
    m.unmount()
  })

  it('unmount stops polling', async () => {
    vi.useFakeTimers()
    const making = art([panel(1, { status: 'making', url: null })], { status: 'making' })
    const reload = vi.fn(async () => making)
    const m = mount(making, reload)
    await vi.advanceTimersByTimeAsync(5000)
    expect(reload).toHaveBeenCalledTimes(1)
    m.unmount()
    await vi.advanceTimersByTimeAsync(30000)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('a reload that fails keeps the cards and keeps polling', async () => {
    vi.useFakeTimers()
    const making = art([panel(1, { status: 'making', url: null })], { status: 'making' })
    const reload = vi.fn().mockRejectedValue(new Error('offline'))
    const m = mount(making, reload)
    await vi.advanceTimersByTimeAsync(5000)
    m.render()
    expect(m.text()).toContain('Drawing…')
    await vi.advanceTimersByTimeAsync(5000)
    expect(reload).toHaveBeenCalledTimes(2)
    m.unmount()
  })

  it('uptoPage null → no "up to p" text anywhere; set → book title and page', () => {
    expect(mount(art([panel(1)], { uptoPage: null })).text()).not.toContain('up to p')
    expect(mount(art([panel(1)], { uptoPage: 40 })).text()).toContain('The Book · up to p 40')
  })

  it('counter shows "1 / 4" at start', () => {
    expect(mount(art([1, 2, 3, 4].map((n) => panel(n)))).text()).toContain('1 / 4')
  })

  it('counter follows the card in view', () => {
    let cb: (es: unknown[]) => void = () => {}
    const observed: unknown[] = []
    let disconnected = false
    vi.stubGlobal('IntersectionObserver', class { constructor(f: (es: unknown[]) => void) { cb = f } observe(c: unknown) { observed.push(c) } disconnect() { disconnected = true } })
    const cards = [1, 2, 3, 4].map((i) => ({ dataset: { i: String(i) } }))
    hk.el = { querySelectorAll: () => cards }
    const m = mount(art([1, 2, 3, 4].map((n) => panel(n))))
    expect(observed).toHaveLength(4)
    cb([{ isIntersecting: false, target: cards[1] }, { isIntersecting: true, target: cards[2] }])
    m.render()
    expect(m.text()).toContain('3 / 4')
    m.unmount()
    expect(disconnected).toBe(true)
    hk.el = null
  })

  it('no IntersectionObserver → the total only', () => {
    vi.unstubAllGlobals()
    const t = mount(art([1, 2, 3, 4].map((n) => panel(n)))).text()
    expect(t).not.toContain('1 / 4')
    expect(t).toContain('4')
  })

  it('no panels yet: Loading… while making, otherwise a plain line, never blank', () => {
    expect(mount(art([], { status: 'making' })).text()).toBe('Loading…')
    expect(mount(art([], { status: 'failed' })).text()).toBe('Nothing drawn yet.')
  })

  describe('Not right?', () => {
    const notRight = (n: number) => (x: V) => x.type === 'button' && x.props['aria-label'] === `Tell Brixo what's wrong with panel ${n}`
    const type = (m: ReturnType<typeof mount>, v: string) => { find(m.tree, (n) => n.type === 'textarea')!.props.onInput({ currentTarget: { value: v } }); m.render() }
    it('each ready panel has a labelled Not right? key; it opens a labelled field with Fix it and Cancel; Cancel closes', () => {
      const m = mount(art([panel(1), panel(2), panel(3, { status: 'failed', url: null })]))
      expect(findAll(m.tree, (n) => n.type === 'button' && n.props['aria-label']?.startsWith("Tell Brixo what's wrong")).map((n) => n.props['aria-label'])).toEqual(["Tell Brixo what's wrong with panel 1", "Tell Brixo what's wrong with panel 2"])
      expect(find(m.tree, notRight(2))!.props.children).toBe('Not right?')
      expect(find(m.tree, (n) => n.type === 'textarea')).toBeNull()
      find(m.tree, notRight(2))!.props.onClick(); m.render()
      const ta = find(m.tree, (n) => n.type === 'textarea')!
      expect(ta.props.placeholder).toBe('e.g. Pell is a goblin: green skin, long ears, child-sized')
      expect(findAll(m.tree, (n) => n.type === 'label' || n.props?.class === 'field').map((n) => flat(text(n))).join()).toContain("What's wrong?")
      expect(findAll(m.tree, (n) => n.type === 'textarea')).toHaveLength(1) // only under panel 2
      expect(find(m.tree, (n) => n.type === 'button' && flat(text(n)) === 'Fix it')!.props.disabled).toBe(true) // nothing typed
      find(m.tree, (n) => n.type === 'button' && flat(text(n)) === 'Cancel')!.props.onClick(); m.render()
      expect(find(m.tree, (n) => n.type === 'textarea')).toBeNull()
      expect(find(m.tree, notRight(2))).toBeTruthy()
      expect(api.panelFeedback).not.toHaveBeenCalled()
    })
    it('Fix it posts the trimmed text to the right panel, is disabled while sending, then the panel reads Drawing… with the reply shown', async () => {
      let done!: (v: { reply: string }) => void
      mocked(api.panelFeedback).mockReturnValue(new Promise((r) => { done = r }))
      const m = mount(art([panel(1), panel(2)]))
      find(m.tree, notRight(2))!.props.onClick(); m.render()
      type(m, '  Pell is a goblin ')
      const form = find(m.tree, (n) => n.type === 'form')!
      form.props.onSubmit({ preventDefault() {} }); m.render()
      expect(api.panelFeedback).toHaveBeenCalledWith(9, 2, 'Pell is a goblin')
      expect(find(m.tree, (n) => n.type === 'button' && flat(text(n)) === 'Fix it')!.props.disabled).toBe(true)
      find(m.tree, (n) => n.type === 'form')!.props.onSubmit({ preventDefault() {} }) // a second tap while sending does nothing
      expect(api.panelFeedback).toHaveBeenCalledTimes(1)
      done({ reply: 'Fixing panel 2.' }); await flush(); m.render()
      expect(find(m.tree, (n) => n.type === 'textarea')).toBeNull()
      expect(m.text()).toContain('Fixing panel 2.')
      expect(m.text()).toContain('Drawing…')
      m.unmount()
    })
    it('C4: a successful fix calls onFixed (People reload), a failed one does not, and the redraw finishing calls it again', async () => {
      vi.useFakeTimers()
      const onFixed = vi.fn()
      mocked(api.panelFeedback).mockRejectedValueOnce(new (ApiError as any)('/x', 500, 'no')).mockResolvedValueOnce({ reply: 'Fixing panel 1.' })
      const m = mount(art([panel(1)]), async () => art([panel(1)]), onFixed)
      find(m.tree, notRight(1))!.props.onClick(); m.render(); type(m, 'bad')
      await find(m.tree, (n) => n.type === 'form')!.props.onSubmit({ preventDefault() {} }); m.render()
      expect(onFixed).not.toHaveBeenCalled()
      await find(m.tree, (n) => n.type === 'form')!.props.onSubmit({ preventDefault() {} }); m.render()
      expect(onFixed).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(5000)
      expect(onFixed).toHaveBeenCalledTimes(2) // the poll saw the panel ready again
      m.unmount()
    })
    it('an error shows inline and the field stays open with the typed text', async () => {
      mocked(api.panelFeedback).mockRejectedValue(new (ApiError as any)('/x', 403, 'Owner only'))
      const m = mount(art([panel(1)]))
      find(m.tree, notRight(1))!.props.onClick(); m.render()
      type(m, 'bad')
      await find(m.tree, (n) => n.type === 'form')!.props.onSubmit({ preventDefault() {} }); m.render()
      expect(m.text()).toContain('Owner only')
      expect(find(m.tree, (n) => n.type === 'textarea')!.props.value).toBe('bad')
      expect(find(m.tree, (n) => n.type === 'button' && flat(text(n)) === 'Fix it')!.props.disabled).toBe(false)
      m.unmount()
    })
  })
})
