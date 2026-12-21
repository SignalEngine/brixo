import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Same harness as book-sheet.test.ts. Effects of the component under test are captured right after its own call (before the walk
// reaches child components) and run by hand, with cleanups, like comic-sheet.test.ts.
const hk = vi.hoisted(() => ({ slots: [] as unknown[], idx: 0, effects: [] as (() => unknown)[] }))
vi.mock('preact/hooks', () => ({
  useState: (init: unknown) => {
    const i = hk.idx++
    if (!(i in hk.slots)) hk.slots[i] = typeof init === 'function' ? (init as () => unknown)() : init
    return [hk.slots[i], (v: unknown) => { hk.slots[i] = typeof v === 'function' ? (v as (o: unknown) => unknown)(hk.slots[i]) : v }]
  },
  useRef: () => ({ current: null }),
  useEffect: (f: () => unknown, deps?: unknown[]) => { hk.effects.push(Object.assign(f, { deps })) },
}))
vi.mock('../src/photo', () => ({ shrink: async () => 'JPEG64', toBase64: async () => '' }))
vi.mock('../src/api', () => ({
  api: { bookMemory: vi.fn(), setBookPlace: vi.fn(), webFill: vi.fn(), capturePhoto: vi.fn(), speak: vi.fn(), bookArt: vi.fn(), makeComic: vi.fn(), redoPanel: vi.fn(), setBookStyle: vi.fn(), artNotes: vi.fn(), removeArtNote: vi.fn() },
  ApiError: class extends Error { constructor(public path: string, public status: number, public detail: string | null) { super(path) } },
}))

import type { VNode } from 'preact'
import { api, ApiError } from '../src/api'
import { ArtNotes, BookBody, PicturesTab, StylePicker, StyleCard, dedupeComics } from '../src/cards/BookSheet'
import { ComicSheet } from '../src/cards/ComicSheet'
import type { Art, ArtPanel, BookMemory } from '../src/types'

type V = VNode<any>
function text(v: unknown): string {
  if (v == null || typeof v === 'boolean') return ''
  if (Array.isArray(v)) return v.map(text).join(' ')
  if (typeof v !== 'object') return String(v)
  const n = v as V
  if (typeof n.type === 'function') return text((n.type as (p: unknown) => unknown)(n.props))
  return text(n.props?.children)
}
const kids = (n: V) => (typeof n.type === 'function' ? (n.type as (p: unknown) => unknown)(n.props) : n.props?.children)
function findAll(v: unknown, pred: (n: V) => boolean, out: V[] = []): V[] {
  if (v == null || typeof v !== 'object') return out
  if (Array.isArray(v)) { for (const c of v) findAll(c, pred, out); return out }
  const n = v as V
  if (pred(n)) out.push(n)
  return findAll(kids(n), pred, out)
}
const find = (v: unknown, pred: (n: V) => boolean) => findAll(v, pred)[0] ?? null
const flat = (s: string) => s.replace(/\s+/g, ' ').trim()
const btn = (label: string) => (n: V) => n.type === 'button' && flat(text(n)) === label

const panel = (n: number, over: Partial<ArtPanel> = {}): ArtPanel => ({ n, caption: `C${n}`, bubbles: [], status: 'ready', url: `/img/${n}.png`, ...over })
const art = (id: number, over: Partial<Art> = {}): Art => ({ id, kind: 'comic', chapter: 3, uptoPage: 40, status: 'ready', createdAt: '2026-11-06T00:00:00Z', panels: [panel(1), panel(2), panel(3), panel(4)], ...over })

const mocked = <T,>(f: unknown) => f as ReturnType<typeof vi.fn> & T
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }

function mount(chapter: number | null = 3, picker = false) {
  hk.slots = []
  // Like preact: an effect re-runs only when its deps changed (no deps = every render); its cleanup runs first.
  const prev: { deps?: unknown[]; cleanup?: () => void }[] = []
  const m = {
    tree: null as unknown,
    onStyle: undefined as undefined | ((s: string) => void),
    style: undefined as undefined | string,
    onStyleRow: undefined as undefined | (() => void),
    render() {
      hk.idx = 0; hk.effects = []
      m.tree = picker ? (StylePicker as any)({ bookId: 7, onStyle: m.onStyle }) : (PicturesTab as any)({ bookId: 7, bookTitle: 'The Book', chapter, style: m.style, onStyleRow: m.onStyleRow })
      const mine = hk.effects.slice() as (((() => unknown)) & { deps?: unknown[] })[]
      mine.forEach((e, i) => {
        const was = prev[i]
        if (was && e.deps && was.deps && e.deps.every((d, j) => Object.is(d, was.deps![j]))) return
        was?.cleanup?.()
        const c = e()
        prev[i] = { deps: e.deps, cleanup: typeof c === 'function' ? (c as () => void) : undefined }
      })
      return m.tree
    },
    unmount() { prev.forEach((e) => e?.cleanup?.()); prev.length = 0 },
    text: () => flat(text(m.tree)),
  }
  m.render()
  return m
}
// First render fires the load; wait for it, then render again with the answer.
const mountPicker = () => mount(3, true)
const mountLoaded = async (arts: Art[], chapter: number | null = 3) => {
  mocked(api.bookArt).mockResolvedValue(arts)
  const m = mount(chapter)
  await flush(); m.render()
  return m
}

beforeEach(() => { hk.slots = []; hk.effects = []; for (const f of Object.values(api)) mocked(f).mockReset() })
afterEach(() => { vi.useRealTimers() })

describe('Pictures tab', () => {
  it('shows Loading… until the first load answers', () => {
    mocked(api.bookArt).mockReturnValue(new Promise(() => {}))
    const m = mount()
    expect(m.text()).toBe('Loading…')
    expect(find(m.tree, (n) => n.props?.role === 'status' && n.props?.class === 'hint')).toBeTruthy()
    expect(find(m.tree, btn('Make a comic of chapter 3'))).toBeNull()
  })

  it('lists rows with title, subline and status word', async () => {
    const m = await mountLoaded([
      art(1),
      art(2, { uptoPage: null, chapter: 2 }),
      art(3, { kind: 'scene', chapter: 5, uptoPage: 61, panels: [panel(1)] }),
      art(4, { status: 'failed', chapter: 1, uptoPage: 9, panels: [panel(1, { status: 'failed', url: null })] }),
    ])
    const t = m.text()
    expect(t).toContain('Chapter 3 comic'); expect(t).toContain('up to p 40 · 4 panels'); expect(t).toContain('Ready')
    expect(t).toContain('Chapter 2 comic'); expect(t).toMatch(/Chapter 2 comic 4 panels/)
    expect(t).toContain('This page'); expect(t).toContain('ch 5 p 61')
    expect(t).toContain('Failed')
    m.unmount()
  })

  it('status words carry their own class (Ready green token, Making accent, Failed muted)', async () => {
    const m = await mountLoaded([art(1), art(2, { status: 'making', chapter: 2 }), art(3, { status: 'failed', chapter: 1 })])
    const cls = findAll(m.tree, (n) => typeof n.props?.class === 'string' && n.props.class.includes('art-status')).map((n) => n.props.class)
    expect(cls).toEqual(['art-status ready', 'art-status making', 'art-status failed'])
    m.unmount()
  })

  it('thumbnail is the first ready panel, else a blank tile', async () => {
    const m = await mountLoaded([
      art(1, { panels: [panel(1, { status: 'failed', url: null }), panel(2, { url: '/img/second.png' })] }),
      art(2, { status: 'making', panels: [panel(1, { status: 'making', url: null })] }),
    ])
    const imgs = findAll(m.tree, (n) => n.type === 'img')
    expect(imgs).toHaveLength(1)
    expect(imgs[0].props.src).toBe('/img/second.png')
    expect(findAll(m.tree, (n) => n.type === 'span' && n.props?.class === 'art-thumb')).toHaveLength(1)
    m.unmount()
  })

  it('making row subline reads "D of P drawn…"', async () => {
    const m = await mountLoaded([art(1, { status: 'making', panels: [panel(1), panel(2), panel(3, { status: 'making', url: null }), panel(4, { status: 'making', url: null })] })])
    expect(m.text()).toContain('2 of 4 drawn…')
    expect(m.text()).toContain('Making')
    m.unmount()
  })

  it('empty list shows the empty copy (place set)', async () => {
    const m = await mountLoaded([])
    expect(m.text()).toContain('No pictures yet. Snap a page with "visualise this", or make a comic of a chapter.')
    m.unmount()
  })

  it('empty list with no place: different copy and no make button', async () => {
    const m = await mountLoaded([], null)
    expect(m.text()).toContain("No pictures yet. Snap the page you're on, then you can make a comic of that chapter.")
    expect(findAll(m.tree, (n) => n.type === 'button' && /comic of/i.test(flat(text(n))))).toHaveLength(0) // the style presets are buttons too
    m.unmount()
  })

  it("load error shows Couldn't load pictures. + Try again, and Try again loads again", async () => {
    mocked(api.bookArt).mockRejectedValue(new Error('down'))
    const m = mount()
    await flush(); m.render()
    expect(m.text()).toContain("Couldn't load pictures.")
    expect(find(m.tree, (n) => n.props?.role === 'alert')).toBeTruthy()
    mocked(api.bookArt).mockResolvedValue([art(1)])
    find(m.tree, btn('Try again'))!.props.onClick()
    await flush(); m.render()
    expect(m.text()).toContain('Chapter 3 comic')
    expect(m.text()).not.toContain("Couldn't load pictures.")
    m.unmount()
  })

  it('Make a comic button calls api.makeComic(id, place.chapter), shows the reply, reloads the list', async () => {
    const m = await mountLoaded([])
    mocked(api.makeComic).mockResolvedValue({ reply: 'On it, chapter 3.' })
    mocked(api.bookArt).mockResolvedValue([art(5, { status: 'making' })])
    const b = find(m.tree, btn('Make a comic of chapter 3'))!
    expect(b).toBeTruthy()
    await b.props.onClick(); await flush(); m.render()
    expect(api.makeComic).toHaveBeenCalledWith(7, 3)
    const status = find(m.tree, (n) => n.props?.role === 'status')!
    expect(flat(text(status))).toBe('On it, chapter 3.')
    expect(api.bookArt).toHaveBeenCalledTimes(2)
    expect(m.text()).toContain('Chapter 3 comic')
    m.unmount()
  })

  it('no place → no make button', async () => {
    const m = await mountLoaded([art(1)], null)
    expect(find(m.tree, (n) => n.type === 'button' && /comic/i.test(flat(text(n))) && /Make|Remake/.test(flat(text(n))))).toBeNull()
    m.unmount()
  })

  it('a comic of this chapter is making: the button is disabled and reads "Making chapter N…"', async () => {
    const m = await mountLoaded([art(1, { status: 'making' })])
    const b = find(m.tree, btn('Making chapter 3…'))!
    expect(b.props.disabled).toBe(true)
    m.unmount()
  })

  it('a making comic shows a card: chapter, panels done of all, a bar at that share; empty list drops the count and bar', async () => {
    const ps = [panel(1), panel(2, { status: 'making', url: null }), panel(3, { status: 'making', url: null }), panel(4, { status: 'making', url: null })]
    const m = await mountLoaded([art(1, { status: 'making', panels: ps })])
    const card = find(m.tree, (n) => n.props?.class === 'making-card')!
    expect(flat(text(card))).toBe('Drawing chapter 3 1 of 4 panels')
    expect(find(card, (n) => n.type === 'i')!.props.style.width).toBe('25%')
    m.unmount()
    const e = await mountLoaded([art(1, { status: 'making', panels: [] })])
    const ec = find(e.tree, (n) => n.props?.class === 'making-card')!
    expect(flat(text(ec))).toBe('Drawing chapter 3')
    expect(find(ec, (n) => n.type === 'i')).toBeNull()
    e.unmount()
  })

  it('a comic of this chapter already exists: "Remake chapter N comic"; other chapters do not count', async () => {
    const m = await mountLoaded([art(1)])
    expect(find(m.tree, btn('Remake chapter 3 comic'))).toBeTruthy()
    m.unmount()
    const m2 = await mountLoaded([art(1, { chapter: 2 })])
    expect(find(m2.tree, btn('Make a comic of chapter 3'))).toBeTruthy()
    m2.unmount()
  })

  it('a scene in the same chapter does not turn Make into Remake', async () => {
    const m = await mountLoaded([art(1, { kind: 'scene', chapter: 3 })])
    expect(find(m.tree, btn('Make a comic of chapter 3'))).toBeTruthy()
    m.unmount()
  })

  it('a making comic with nothing drawn says what it is doing, and the hint gives a time for its panel count', async () => {
    const waiting = (n: number) => Array.from({ length: n }, (_, i) => panel(i + 1, { status: 'making', url: null }))
    const m = await mountLoaded([art(1, { status: 'making', panels: waiting(11) })])
    expect(m.text()).toContain('Drawing the characters first, then 11 panels…')
    expect(m.text()).toContain("About 22 minutes for 11 panels. It shows up in the chat when it's ready.")
    m.unmount()
    const r = await mountLoaded([art(1, { status: 'making', panels: [] })])
    expect(r.text()).toContain('Reading the chapter…')
    r.unmount()
  })

  it('"Takes about 10 minutes." sits under the button', async () => {
    const m = await mountLoaded([art(1)])
    expect(m.text()).toContain('Takes about 10 minutes.')
    m.unmount()
  })

  it('the button is disabled while its request is in flight (no double tap), and enabled again after', async () => {
    const m = await mountLoaded([])
    let done!: (v: { reply: string }) => void
    mocked(api.makeComic).mockReturnValue(new Promise((r) => { done = r }))
    const b = find(m.tree, btn('Make a comic of chapter 3'))!
    const first = b.props.onClick()
    m.render()
    expect(find(m.tree, (n) => n.type === 'button' && /chapter 3/.test(flat(text(n))))!.props.disabled).toBe(true)
    done({ reply: 'ok' }); await first; await flush(); m.render()
    expect(api.makeComic).toHaveBeenCalledTimes(1)
    expect(find(m.tree, (n) => n.type === 'button' && /chapter 3/.test(flat(text(n))))!.props.disabled).toBeFalsy()
    m.unmount()
  })

  it('a failed make request shows its error text in the status hint', async () => {
    const m = await mountLoaded([])
    mocked(api.makeComic).mockRejectedValue(new (ApiError as any)('/x', 422, 'Snap a few more pages first'))
    await find(m.tree, btn('Make a comic of chapter 3'))!.props.onClick(); await flush(); m.render()
    expect(flat(text(find(m.tree, (n) => n.props?.role === 'status' && n.props?.class === 'hint')))).toBe('Snap a few more pages first')
    m.unmount()
  })

  it('short art: "Too short", "Snap a few more pages", not a button, tapping does nothing', async () => {
    const m = await mountLoaded([art(1, { status: 'short', panels: [] })])
    expect(m.text()).toContain('Too short')
    expect(m.text()).toContain('Snap a few more pages')
    const row = find(m.tree, (n) => n.props?.class?.includes?.('art-row'))!
    expect(row.type).not.toBe('button')
    expect(row.props.onClick).toBeUndefined()
    expect(find(m.tree, (n) => n.type === ComicSheet)).toBeNull()
    m.unmount()
  })

  it('tapping a row opens ComicSheet for that art, and closing it closes', async () => {
    const m = await mountLoaded([art(1), art(2, { chapter: 4 })])
    const rows = findAll(m.tree, (n) => n.type === 'button' && n.props?.class?.includes?.('art-row'))
    expect(rows).toHaveLength(2)
    rows[1].props.onClick(); m.render()
    const sheet = find(m.tree, (n) => n.type === ComicSheet)!
    expect(sheet.props.art.id).toBe(2)
    expect(sheet.props.title).toBe('The Book')
    sheet.props.onClose(); m.render()
    expect(find(m.tree, (n) => n.type === ComicSheet)).toBeNull()
    m.unmount()
  })

  it('the open comic reloads through the list: reload returns that art', async () => {
    const m = await mountLoaded([art(1), art(2, { chapter: 2 })])
    findAll(m.tree, (n) => n.type === 'button' && n.props?.class?.includes?.('art-row'))[0].props.onClick(); m.render()
    mocked(api.bookArt).mockResolvedValue([art(1, { uptoPage: 99 }), art(2, { chapter: 2 })])
    const got = await find(m.tree, (n) => n.type === ComicSheet)!.props.reload()
    expect(got.uptoPage).toBe(99)
    m.unmount()
  })

  it('polls the list every 5s while any row is Making, and stops when none are', async () => {
    vi.useFakeTimers()
    mocked(api.bookArt).mockResolvedValue([art(1, { status: 'making' })])
    const m = mount()
    await vi.advanceTimersByTimeAsync(0); m.render()
    expect(api.bookArt).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5000)
    expect(api.bookArt).toHaveBeenCalledTimes(2)
    mocked(api.bookArt).mockResolvedValue([art(1)])
    m.render()
    await vi.advanceTimersByTimeAsync(5000)
    expect(api.bookArt).toHaveBeenCalledTimes(3)
    m.render() // now none making
    await vi.advanceTimersByTimeAsync(30000)
    expect(api.bookArt).toHaveBeenCalledTimes(3)
    m.unmount()
  })

  it('a queued comic with no row yet keeps the list polling until it appears', async () => {
    vi.useFakeTimers()
    mocked(api.bookArt).mockResolvedValue([])
    const m = mount()
    await vi.advanceTimersByTimeAsync(0); m.render()
    mocked(api.makeComic).mockResolvedValue({ reply: "Making a comic of chapter 3. I'll tell you when it's ready." })
    await find(m.tree, btn('Make a comic of chapter 3'))!.props.onClick()
    await vi.advanceTimersByTimeAsync(0); m.render()
    expect(api.bookArt).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(5000); m.render()
    expect(api.bookArt).toHaveBeenCalledTimes(3)
    mocked(api.bookArt).mockResolvedValue([art(5)])
    await vi.advanceTimersByTimeAsync(5000); m.render()
    expect(api.bookArt).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(30000)
    expect(api.bookArt).toHaveBeenCalledTimes(4)
    m.unmount()
  })

  it('leaving the tab (unmount) stops the list poll', async () => {
    vi.useFakeTimers()
    mocked(api.bookArt).mockResolvedValue([art(1, { status: 'making' })])
    const m = mount()
    await vi.advanceTimersByTimeAsync(0); m.render()
    m.unmount()
    await vi.advanceTimersByTimeAsync(30000)
    expect(api.bookArt).toHaveBeenCalledTimes(1)
  })

  it('a failed poll keeps the list showing', async () => {
    vi.useFakeTimers()
    mocked(api.bookArt).mockResolvedValueOnce([art(1, { status: 'making' })]).mockRejectedValue(new Error('offline'))
    const m = mount()
    await vi.advanceTimersByTimeAsync(0); m.render()
    await vi.advanceTimersByTimeAsync(5000); m.render()
    expect(m.text()).toContain('Chapter 3 comic')
    expect(m.text()).not.toContain("Couldn't load pictures.")
    m.unmount()
  })
})

describe('Book page tabs', () => {
  const mem: BookMemory = {
    book: { id: 7, title: 'T', author: null, mailId: null, status: 'reading', at: '2026-11-01T00:00:00.000Z', format: null, place: { chapter: null, page: null, pct: null, at: null }, cover: false, sortOrder: null },
    place: { chapter: 3, page: null, pct: null, at: null, source: 'photo' },
    notes: [], characters: [{ name: 'Mia', facts: [], look: null, firstChapter: 1 }], nextScene: [], storySoFar: null,
  }
  it('the People tab tags a look he corrected with "your fix"', () => {
    hk.slots = []
    const m2 = { ...mem, characters: [{ name: 'Mia', facts: [], look: 'green', yours: true, firstChapter: 1 }, { name: 'Tom', facts: [], look: 'tall', firstChapter: 1 }] }
    tabs(draw(m2))[1].props.onClick()
    const cards = findAll(draw(m2), (n) => n.type === 'section' && n.props['data-person'] !== undefined)
    expect(cards.map((c) => flat(text(c)))).toEqual(['Mia your fix green', 'Tom tall'])
  })
  const tabs = (tree: unknown) => findAll(tree, (n) => n.type === 'button' && n.props?.['aria-pressed'] !== undefined && flat(text(n)).match(/^(Chapters|People \d+|Pictures|Book)$/) !== null)
  const draw = (m: BookMemory) => { hk.idx = 0; return (BookBody as any)({ mem: m, reload: async () => {} }) }
  it('has Chapters / People n / Pictures / Book, and Pictures shows the tab', () => {
    mocked(api.bookArt).mockReturnValue(new Promise(() => {}))
    hk.slots = []
    expect(tabs(draw(mem)).map((n) => flat(text(n)))).toEqual(['Chapters', 'People 1', 'Pictures', 'Book'])
    tabs(draw(mem))[2].props.onClick()
    const again = draw(mem)
    expect(find(again, (n) => n.type === PicturesTab)).toBeTruthy()
    expect(find(again, (n) => n.type === PicturesTab)!.props).toMatchObject({ bookId: 7, bookTitle: 'T', chapter: 3 })
    expect(tabs(again).filter((n) => n.props['aria-pressed'] === true).map((n) => flat(text(n)))).toEqual(['Pictures'])
  })
  it('the Book tab keeps the style he just saved', () => {
    mocked(api.bookArt).mockReturnValue(new Promise(() => {}))
    hk.slots = []
    const mem2 = { ...mem, artStyle: 'Old style' }
    tabs(draw(mem2))[3].props.onClick()
    let card = find(draw(mem2), (n) => n.type === StyleCard)!
    expect(card.props.style).toBe('Old style')
    card.props.onStyle('New style')
    card = find(draw(mem2), (n) => n.type === StyleCard)!
    expect(card.props.style).toBe('New style')
  })
  it('the Pictures tab gets the loaded style for its style row', () => {
    mocked(api.bookArt).mockReturnValue(new Promise(() => {}))
    hk.slots = []
    const mem2 = { ...mem, artStyle: 'Old style' }
    tabs(draw(mem2))[2].props.onClick()
    expect(find(draw(mem2), (n) => n.type === PicturesTab)!.props.style).toBe('Old style')
  })
  it('the Pictures style row jumps to the Book tab', () => {
    mocked(api.bookArt).mockReturnValue(new Promise(() => {}))
    hk.slots = []
    tabs(draw(mem))[2].props.onClick()
    find(draw(mem), (n) => n.type === PicturesTab)!.props.onStyleRow()
    expect(tabs(draw(mem)).filter((n) => n.props['aria-pressed'] === true).map((n) => flat(text(n)))).toEqual(['Book'])
  })
})

describe('Pictures tab: style row and duplicate comics', () => {
  it('shows "Style: <name> ›" under the Make key; there is no picker on this tab', async () => {
    mocked(api.bookArt).mockResolvedValue([])
    const m = mount(3); m.render()
    const t = m.text()
    expect(t).not.toContain('Grimdark painted')
  })
  it('a row under the Make key names the style and calls onStyleRow', async () => {
    const calls: number[] = []
    mocked(api.bookArt).mockResolvedValue([])
    const m = mount(3); m.style = 'Dystopian noir ink'; m.onStyleRow = () => calls.push(1)
    await flush(); m.render()
    const rowBtn = find(m.tree, btn('Style: Dystopian noir ink Change ›'))!
    expect(rowBtn).toBeTruthy()
    expect(m.text().indexOf('Make a comic of chapter 3')).toBeLessThan(m.text().indexOf('Style: Dystopian noir ink'))
    rowBtn.props.onClick()
    expect(calls).toEqual([1])
    m.unmount()
  })
  it('identical comics (same chapter, page, panel count) show once: the newest', () => {
    const out = dedupeComics([art(1), art(5), art(3), art(2, { chapter: 2 }), art(4, { kind: 'scene', uptoPage: 40, panels: [panel(1)] })])
    expect(out.map((a) => a.id)).toEqual([5, 2, 4])
    expect(dedupeComics([art(1), art(2, { uptoPage: 41 }), art(3, { panels: [panel(1)] })]).map((a) => a.id)).toEqual([1, 2, 3])
  })
  it('the list draws the duplicate once', async () => {
    const m = await mountLoaded([art(1), art(2)])
    expect(findAll(m.tree, (n) => n.type === 'button' && n.props?.class?.includes?.('art-row'))).toHaveLength(1)
    m.unmount()
  })
})

describe('Comic style picker', () => {
  it('lists the five presets plus a free box, marks the current one, and a tap saves it', async () => {
    const m = mountPicker()
    const presets = ['Grimdark painted', 'Gritty sci-fi graphic novel', 'Dystopian noir ink', 'Epic fantasy oil painting', 'Cozy storybook watercolour']
    for (const p of presets) expect(find(m.tree, btn(p))).toBeTruthy()
    expect(m.text()).toContain('Your own…')
    mocked(api.setBookStyle).mockResolvedValue({ reply: 'New pictures of The Book will be Grimdark painted.' })
    await find(m.tree, btn('Grimdark painted'))!.props.onClick()
    expect(api.setBookStyle).toHaveBeenCalledWith(7, 'Grimdark painted')
    m.render()
    expect(m.text()).toContain('Comic style: Grimdark painted'); expect(m.text()).toContain('New pictures of The Book will be Grimdark painted.')
    expect(find(m.tree, btn('Grimdark painted'))!.props['aria-pressed']).toBe(true)
  })
  it('a saved style is reported to the parent so a remount shows it', async () => {
    const m = mountPicker(); const saved: string[] = []; m.onStyle = (s) => saved.push(s); m.render()
    mocked(api.setBookStyle).mockResolvedValue({ reply: 'ok' })
    await find(m.tree, btn('Dystopian noir ink'))!.props.onClick()
    expect(saved).toEqual(['Dystopian noir ink'])
  })
  it('your own style: limited to 80 characters in the box, trimmed on save; a rejection shows its text', async () => {
    const m = mountPicker()
    const input = find(m.tree, (n) => n.type === 'input' && n.props.type === 'text')!
    expect(input.props.maxLength).toBe(80)
    input.props.onInput({ currentTarget: { value: '  stark ink and ash  ' } }); m.render()
    mocked(api.setBookStyle).mockRejectedValue(new (ApiError as any)('/x', 400, 'Style must be 1-80 characters'))
    await find(m.tree, (n) => n.type === 'form')!.props.onSubmit({ preventDefault() {} })
    expect(api.setBookStyle).toHaveBeenCalledWith(7, 'stark ink and ash')
    await flush(); m.render()
    expect(m.text()).toContain('Style must be 1-80 characters')
    expect(find(m.tree, (n) => n.type === 'input' && n.props.type === 'text')!.props.value).toBe('  stark ink and ash  ')
  })

  describe('picture notes', () => {
    const card = () => {
      hk.idx = 0; hk.effects = []
      const tree = (ArtNotes as any)({ bookId: 7 })
      const fx = hk.effects.slice()
      return { tree, fx }
    }
    it('lists his notes with a labelled remove key, hidden when there are none; remove calls the API and drops the row', async () => {
      hk.slots = []
      mocked(api.artNotes).mockResolvedValue([{ id: 1, note: 'less gloomy', at: 'x' }, { id: 2, note: 'keep it cartoony', at: 'x' }])
      mocked(api.removeArtNote).mockResolvedValue({})
      let c = card(); c.fx.forEach((e) => e()); await flush()
      c = card()
      expect(flat(text(c.tree))).toContain('Your picture notes')
      expect(findAll(c.tree, (n) => n.type === 'button' && !!n.props['aria-label']?.startsWith('Remove note:')).map((n) => n.props['aria-label'])).toEqual(['Remove note: less gloomy', 'Remove note: keep it cartoony'])
      await find(c.tree, (n) => n.props?.['aria-label'] === 'Remove note: less gloomy')!.props.onClick(); await flush()
      expect(api.removeArtNote).toHaveBeenCalledWith(7, 1)
      c = card()
      expect(findAll(c.tree, (n) => n.type === 'li').map((n) => flat(text(n)))).toEqual(['keep it cartoony Remove'])
      hk.slots = []; mocked(api.artNotes).mockResolvedValue([])
      c = card(); c.fx.forEach((e) => e()); await flush(); c = card()
      expect(c.tree).toBeNull()
    })
    it('the Comic style card carries the notes list for its own book', () => {
      hk.idx = 0
      expect(find((StyleCard as any)({ bookId: 7, style: 'inky', onStyle: () => {} }), (n) => n.type === ArtNotes)!.props.bookId).toBe(7)
    })
    it('a failed remove keeps the note and says so', async () => {
      hk.slots = []
      mocked(api.artNotes).mockResolvedValue([{ id: 1, note: 'less gloomy', at: 'x' }])
      mocked(api.removeArtNote).mockRejectedValue(new Error('no'))
      let c = card(); c.fx.forEach((e) => e()); await flush(); c = card()
      await find(c.tree, (n) => n.props?.['aria-label'] === 'Remove note: less gloomy')!.props.onClick(); await flush()
      c = card()
      expect(flat(text(c.tree))).toContain('less gloomy')
      expect(flat(text(c.tree))).toContain('Could not remove that note')
    })
  })
})
