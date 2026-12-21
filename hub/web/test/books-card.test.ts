import { describe, it, expect, vi, beforeEach } from 'vitest'

// Same harness as book-pictures.test.ts: hooks mocked, own effects captured right after the component's call, run by hand.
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
vi.mock('../src/api', () => ({ api: { books: vi.fn(), readingDay: vi.fn(), setBookOrder: vi.fn(), setBookStatus: vi.fn(), bookMemory: vi.fn() }, ApiError: class extends Error {} }))

import type { VNode } from 'preact'
import { api } from '../src/api'
import { BooksCard } from '../src/cards/BooksCard'
import { placeText, sortBooks } from '../src/booksView'
import type { Book } from '../src/types'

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
const mocked = <T,>(f: unknown) => f as ReturnType<typeof vi.fn> & T
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }

const book = (id: number, o: Partial<Book> = {}): Book => ({
  id, title: `Title ${id}`, author: null, mailId: null, status: 'want', at: '2026-10-01T00:00:00.000Z',
  format: null, place: { chapter: null, page: null, pct: null, at: null }, cover: false, sortOrder: null, ...o,
})
const at = (min: number) => `2026-11-06T10:${String(min).padStart(2, '0')}:00.000Z`
const reading = (id: number, min: number | null, o: Partial<Book> = {}) => book(id, { status: 'reading', place: { chapter: null, page: null, pct: null, at: min === null ? null : at(min) }, ...o })

const store: Record<string, string> = {}
function mount(props: object = {}) {
  hk.slots = []
  const m = {
    tree: null as unknown,
    render() {
      hk.idx = 0; hk.effects = []
      m.tree = (BooksCard as any)(props)
      const mine = hk.effects.slice()
      mine.forEach((e) => { if (!(e as any).ran) { (e as any).ran = true } })
      return mine
    },
    text: () => text(m.tree).replace(/\s+/g, ' ').trim(),
    titles: () => findAll(m.tree, (n) => n.props?.class === 'brow-title').map((n) => text(n)),
    chip: (label: string) => findAll(m.tree, (n) => n.type === 'button' && n.props?.role === 'radio' && text(n).trim() === label)[0],
  }
  return m
}
// First render fires the load (effects run once); wait for the answer; render again.
async function loaded(books: Book[], day: { bookId: number; minutes: number | null }[] = [], props: object = {}) {
  mocked(api.books).mockResolvedValue(books)
  mocked(api.readingDay).mockResolvedValue(day)
  const m = mount(props)
  const effects = m.render()
  effects.forEach((e) => e())
  await flush(); m.render()
  return m
}

beforeEach(() => {
  hk.slots = []; hk.effects = []
  for (const f of Object.values(api)) mocked(f).mockReset()
  for (const k of Object.keys(store)) delete store[k]
  vi.stubGlobal('localStorage', { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v } })
})

describe('sortBooks', () => {
  it('Not interested sorts last in Reading now', () => {
    expect(sortBooks([book(1, { status: 'dropped' }), book(2, { status: 'read' }), reading(3, 1)], 'now').map((b) => b.id)).toEqual([3, 2, 1])
  })
  const list = [
    book(1, { title: 'The Zebra', author: 'Zed' }), book(2, { title: 'apple', author: 'Amy' }), book(3, { title: 'A Banana' }),
    reading(4, 5, { title: 'Old read' }), reading(5, 30, { title: 'Newest place' }), reading(6, null, { title: 'No place' }),
    book(7, { status: 'read', title: 'Done' }),
  ]
  const ids = (k: Parameters<typeof sortBooks>[1]) => sortBooks(list, k).map((b) => b.id)
  it('Reading now: reading by place time (newest first, none last), then want by id desc, then read', () => {
    expect(ids('now')).toEqual([5, 4, 6, 3, 2, 1, 7])
  })
  it('group order is Reading, Paused, Not started, Read; sort_order first inside a group, then the old rule', () => {
    const l = [book(1), book(2, { sortOrder: 1 }), book(3, { sortOrder: 0 }), book(4, { status: 'paused' }), reading(5, 5), reading(6, 9, { sortOrder: 2 }), book(7, { status: 'read' })]
    expect(sortBooks(l, 'now').map((b) => b.id)).toEqual([6, 5, 4, 3, 2, 1, 7])
  })
  it('Recent: id desc', () => expect(ids('recent')).toEqual([7, 6, 5, 4, 3, 2, 1]))
  it('Title: A–Z ignoring a leading The/A/An, case-insensitive', () => {
    // apple, Banana (A Banana), Done, Newest place, No place, Old read, Zebra (The Zebra)
    expect(ids('title')).toEqual([2, 3, 7, 5, 6, 4, 1])
  })
  it('Author: A–Z, no author last, then by title', () => {
    // Amy (apple), Zed, then no author by title: Banana, Done, Newest place, No place, Old read
    expect(ids('author')).toEqual([2, 1, 3, 7, 5, 6, 4])
  })
  it('does not mutate its input and is stable on ties', () => {
    const copy = [...list]
    sortBooks(list, 'now'); expect(list).toEqual(copy)
    const same = [reading(10, 1), reading(11, 1)]
    expect(sortBooks(same, 'now').map((b) => b.id)).toEqual([11, 10])
  })
  it('268 books: the one he is on (latest place) is first under Reading now', () => {
    const many = Array.from({ length: 268 }, (_, i) => book(i + 1))
    many[40] = reading(41, 7); many[99] = reading(100, 59); many[3] = reading(4, 12)
    expect(sortBooks(many, 'now')[0].id).toBe(100)
  })
})

describe('placeText', () => {
  it('variants', () => {
    expect(placeText(reading(1, 1, { place: { chapter: 12, page: 88, pct: 40, at: at(1) } }))).toBe('Ch 12 · p 88')
    expect(placeText(reading(1, 1, { place: { chapter: 12, page: null, pct: null, at: at(1) } }))).toBe('Ch 12')
    expect(placeText(reading(1, 1, { place: { chapter: null, page: null, pct: 43.2, at: at(1) } }))).toBe('43%')
    expect(placeText(reading(1, null))).toBe('')
    expect(placeText(book(1, { status: 'read' }))).toBe('Read')
    expect(placeText(book(1))).toBe('')
  })
})

describe('BooksCard', () => {
  const data = [reading(1, 10, { title: 'Brigands' }), reading(2, 40, { title: 'Baited', author: 'RR Haywood', format: 'kindle', place: { chapter: 3, page: 41, pct: null, at: at(40) } }), book(3, { title: 'Zed' }), book(4, { title: 'Alpha' }), book(5, { title: 'Mid' }), book(6, { title: 'Extra' }), book(7, { title: 'Done', status: 'read' })]

  it('header shows the total, default chip Reading now, first book on top', async () => {
    const m = await loaded(data)
    expect(m.text()).toContain('Books 7')
    expect(m.chip('Reading now').props['aria-checked']).toBe(true)
    expect(m.titles()[0]).toBe('Baited')
    expect(m.titles()).toHaveLength(5)
    expect(m.text()).toContain('Show all 7')
  })

  it('switching chips re-sorts without calling api.books again, and remembers the choice', async () => {
    const m = await loaded(data)
    expect(mocked(api.books)).toHaveBeenCalledTimes(1)
    m.chip('Title').props.onClick(); m.render()
    expect(m.titles()).toEqual(['Alpha', 'Baited', 'Brigands', 'Done', 'Extra'])
    expect(m.chip('Title').props['aria-checked']).toBe(true)
    m.chip('Recent').props.onClick(); m.render()
    expect(m.titles()[0]).toBe('Done')
    expect(mocked(api.books)).toHaveBeenCalledTimes(1)
    expect(store['hub.books.sort']).toBe('recent')
  })

  it('starts on the remembered sort; a broken value falls back to Reading now', async () => {
    store['hub.books.sort'] = 'author'
    expect((await loaded(data)).chip('Author').props['aria-checked']).toBe(true)
    store['hub.books.sort'] = 'nonsense'
    expect((await loaded(data)).chip('Reading now').props['aria-checked']).toBe(true)
  })

  it('chips are a radiogroup', async () => {
    const m = await loaded(data)
    expect(findAll(m.tree, (n) => n.props?.role === 'radiogroup').length).toBeGreaterThan(0)
    expect(findAll(m.tree, (n) => n.props?.role === 'radio')).toHaveLength(4)
  })

  it('tile: cover when cover is true, else the type tile; labels name the type; unknown is "Set type"', async () => {
    const m = await loaded([
      book(1, { title: 'A', format: 'audio' }), book(2, { title: 'B', format: 'paper', cover: true }), book(3, { title: 'C', format: 'kindle' }), book(4, { title: 'D' }),
    ])
    m.chip('Recent').props.onClick(); m.render() // id 4,3,2,1
    const tiles = findAll(m.tree, (n) => n.type === 'span' && n.props?.role === 'img')
    expect(tiles.map((t) => t.props['aria-label'])).toEqual(['Set type', 'Kindle', 'Physical', 'Audiobook'])
    const imgs = findAll(m.tree, (n) => n.type === 'img')
    expect(imgs).toHaveLength(1)
    expect(imgs[0].props.src).toBe('/api/books/2/cover')
    expect(tiles[2].props.class).toContain('has-cover')
    expect(tiles[0].props.class).toContain('fmt-none')
  })

  it('the whole row is one button with the place text; ⋯ is separate', async () => {
    const m = await loaded(data)
    const main = findAll(m.tree, (n) => n.type === 'button' && n.props?.class === 'brow-main')
    expect(main).toHaveLength(5)
    expect(text(main[0])).toContain('Baited')
    expect(text(main[0])).toContain('Ch 3 · p 41')
  })

  it('Show all opens a sheet with the same chips and every book', async () => {
    const m = await loaded(data)
    const show = findAll(m.tree, (n) => n.type === 'button' && /^Show all\s+7$/.test(text(n).trim()))[0]
    show.props.onClick(); m.render()
    expect(m.titles()).toHaveLength(5 + 7)
    expect(findAll(m.tree, (n) => n.props?.role === 'radio')).toHaveLength(8)
  })

  it('an empty list renders nothing', async () => {
    const m = await loaded([])
    expect(m.tree).toBeNull()
  })
})

describe('reorder', () => {
  const btn = (m: ReturnType<typeof mount>, label: string) => findAll(m.tree, (n) => n.type === 'button' && n.props?.['aria-label'] === label)[0]
  it('Reorder shows up/down on the rows; a tap sends the group ids in the new order', async () => {
    mocked(api.setBookOrder).mockResolvedValue({ ok: true })
    const m = await loaded([reading(1, 9), reading(2, 5), book(3)])
    expect(btn(m, 'Move Title 1 up')).toBeUndefined()
    const toggle = findAll(m.tree, (n) => n.type === 'button' && text(n).trim() === 'Reorder')[0]
    toggle.props.onClick(); m.render()
    expect(btn(m, 'Move Title 1 up').props.onClick).toBeTypeOf('function')
    btn(m, 'Move Title 1 down').props.onClick(); await flush()
    expect(api.setBookOrder).toHaveBeenCalledWith([2, 1])
    m.render()
    expect(m.titles()).toEqual(['Title 2', 'Title 1', 'Title 3'])
    btn(m, 'Move Title 2 up').props.onClick() // already first: nothing sent
    expect(api.setBookOrder).toHaveBeenCalledTimes(1)
  })
  it('a failed save reloads the saved order', async () => {
    mocked(api.setBookOrder).mockRejectedValue(new Error('x'))
    const m = await loaded([reading(1, 9), reading(2, 5)])
    findAll(m.tree, (n) => n.type === 'button' && text(n).trim() === 'Reorder')[0].props.onClick(); m.render()
    btn(m, 'Move Title 1 down').props.onClick(); await flush()
    expect(api.books).toHaveBeenCalledTimes(2)
    m.render()
    expect(m.text()).toContain("Couldn't save the order")
    findAll(m.tree, (n) => n.type === 'button' && text(n).trim() === 'Done')[0].props.onClick(); m.render()
    expect(m.text()).not.toContain("Couldn't save")
  })
  it('a failed status change says so', async () => {
    mocked(api.setBookStatus).mockRejectedValue(new Error('x'))
    const m = await loaded([reading(1, 9)])
    const menu = findAll(m.tree, (n) => typeof n.type === 'function' && Array.isArray(n.props?.actions))[0]
    await menu.props.actions[0].run(); await flush(); m.render()
    expect(m.text()).toContain("Couldn't change Title 1")
  })
})

describe('R8: minutes today on the Read list', () => {
  it('each book line shows "N min today" when above 0, and the header shows the total', async () => {
    const m = await loaded([reading(1, 5), reading(2, 9), reading(3, 12)], [{ bookId: 1, minutes: 30 }, { bookId: 2, minutes: 15 }, { bookId: 3, minutes: null }])
    const t = m.text()
    expect(t).toContain('30 min today'); expect(t).toContain('15 min today'); expect(t).toContain('45 min today')
    expect(t.match(/min today/g)).toHaveLength(3) // two book lines + the header
    expect(mocked(api.readingDay).mock.calls[0][0]).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
  it('nothing logged: no "min today" anywhere', async () => {
    const m = await loaded([reading(1, 5)], [])
    expect(m.text()).not.toContain('min today')
  })
  it('a failed minutes fetch still shows the books', async () => {
    mocked(api.books).mockResolvedValue([reading(1, 5)])
    mocked(api.readingDay).mockRejectedValue(new Error('down'))
    const m = mount(); m.render().forEach((e) => e()); await flush(); m.render()
    expect(m.titles()).toEqual(['Title 1'])
    expect(m.text()).not.toContain('min today')
  })
})

describe('BooksCard reading log', () => {
  const log = { id: 9, kind: 'reading', side: 'life', name: 'Dune', value: 25, unit: 'min', at: '2026-11-06T10:00:00.000Z' } as never
  it("today's reading logs show under the list with Edit and Remove", async () => {
    const onEdit = vi.fn(), onRemove = vi.fn()
    const m = await loaded([reading(1, 1)], [], { log: { rows: [log], onEdit, onRemove } })
    expect(m.text()).toContain('Reading log today')
    const menu = findAll(m.tree, (n) => Array.isArray(n.props?.actions))
      .find((n) => n.props.actions.some((a: { label: string }) => a.label === 'Remove'))!
    menu.props.actions.find((a: { label: string }) => a.label === 'Edit').run()
    menu.props.actions.find((a: { label: string }) => a.label === 'Remove').run()
    expect(onEdit).toHaveBeenCalledWith(log); expect(onRemove).toHaveBeenCalledWith(log)
  })
  it('no books but a log today: the card still shows the log', async () => {
    const m = await loaded([], [], { log: { rows: [log], onEdit: vi.fn(), onRemove: vi.fn() } })
    expect(m.tree).not.toBeNull()
    expect(m.text()).toContain('Reading log today')
  })
})
