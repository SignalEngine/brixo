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
  api: { catchUp: vi.fn(), readingDay: vi.fn(), logReading: vi.fn(), bookMemory: vi.fn(), setBookPlace: vi.fn(), webFill: vi.fn(), capturePhoto: vi.fn(), speak: vi.fn(), setBookFormat: vi.fn(), researchBook: vi.fn() },
  ApiError: class extends Error { constructor(public path: string, public status: number, public detail: string | null) { super(path) } },
}))

import { h } from 'preact'
import type { VNode } from 'preact'
import { api, ApiError } from '../src/api'
import { BookBody, BookSheet, TodayReading, progressOf } from '../src/cards/BookSheet'
import { CatchUp, catchUpParas } from '../src/cards/CatchUp'
import { HearIt } from '../src/cards/AddSheet'
import type { BookMemory } from '../src/types'

function text(v: unknown): string {
  if (v == null || typeof v === 'boolean') return ''
  if (Array.isArray(v)) return v.map(text).join(' ')
  if (typeof v !== 'object') return String(v)
  const n = v as VNode<any>
  if (typeof n.type === 'function') return text((n.type as (p: unknown) => unknown)(n.props))
  return text(n.props?.children)
}

const mem = (over: Partial<BookMemory> = {}): BookMemory => ({
  book: { id: 7, title: 'T', author: 'A', mailId: null, status: 'reading', at: '2026-11-01T00:00:00.000Z', format: null, place: { chapter: null, page: null, pct: null, at: null }, cover: false, sortOrder: null },
  place: { chapter: null, page: null, pct: null, at: null, source: null },
  notes: [], characters: [], nextScene: [], storySoFar: null, ...over,
})
const render = (m: BookMemory) => { hk.idx = 0; return h(BookBody as any, { mem: m, reload: async () => {} }) }
const show = (m: BookMemory) => text(render(m)).replace(/\s+/g, ' ')
const tree = (m: BookMemory) => { hk.idx = 0; return JSON.stringify((BookBody as any)({ mem: m, reload: async () => {} })) }
beforeEach(() => { hk.slots = []; hk.effects = [] })

describe('Book page states', () => {
  it('no place (Audible, % only): chapter question + Save, rest of the page still shown', () => {
    const m = mem({ place: { chapter: null, page: null, pct: 42, at: null, source: 'audible' } }); m.book.format = 'audio'
    const t = show(m)
    expect(t).toContain('Which chapter are you on?')
    expect(t).toContain('Save')
    expect(t).toContain('42% listened')
    expect(t).toContain('Story so far')
    expect(t).not.toContain('Snap a page') // an audiobook has no pages to photograph
    expect(t).toContain('Chapters')
  })
  it('a place set: no chapter question', () => {
    expect(show(mem({ place: { chapter: 3, page: null, pct: null, at: null, source: 'photo' } }))).not.toContain('Which chapter are you on?')
  })
  it('no notes: empty state and Snap a page', () => {
    const t = show(mem())
    expect(t).toContain("Snap the page you're on and Brixo starts remembering.")
    expect(t).toContain('Snap a page')
  })
  it('notes present but no recap: No recap yet and no Hear it', () => {
    const t = show(mem({ place: { chapter: 2, page: null, pct: null, at: null, source: 'photo' }, notes: [{ id: 1, chapter: 1, note: 'n', source: 'photo' }], storySoFar: null }))
    expect(t).toContain('No recap yet.')
    expect(t).not.toContain('Hear it')
  })
  it('recap present: text, Hear it, spoiler line with the place', () => {
    const t = show(mem({ place: { chapter: 11, page: 79, pct: null, at: null, source: 'photo' }, notes: [{ id: 1, chapter: 1, note: 'n', source: 'photo' }], storySoFar: 'They fled.' }))
    expect(t).toContain('They fled.')
    expect(t).toContain('Hear it')
    expect(t).toContain('No spoilers past p 79')
  })
  it('progress bar only with a pct', () => {
    expect(tree(mem({ place: { chapter: 2, page: null, pct: null, at: null, source: 'photo' } }))).not.toContain('progressbar')
    expect(tree(mem({ place: { chapter: 2, page: null, pct: 30, at: null, source: 'photo' } }))).toContain('progressbar')
  })
  it('web notes carry the web label', () => {
    const t = show(mem({ place: { chapter: 4, page: null, pct: null, at: null, source: 'photo' }, notes: [{ id: 1, chapter: 2, note: 'x', source: 'web' }] }))
    expect(t).toContain('web guess')
  })
})

// ---- actions ----
type V = VNode<any>
function find(v: unknown, pred: (n: V) => boolean): V | null {
  if (v == null || typeof v !== 'object') return null
  if (Array.isArray(v)) { for (const c of v) { const r = find(c, pred); if (r) return r } return null }
  const n = v as V
  if (pred(n)) return n
  const kids = typeof n.type === 'function' ? (n.type as (p: unknown) => unknown)(n.props) : n.props?.children
  return find(kids, pred)
}
const byText = (label: string) => (n: V) => typeof n.type === 'string' && text(n.props?.children).replace(/\s+/g, ' ').trim() === label
const reload = vi.fn(async () => {})
const gapMem = () => mem({ place: { chapter: 4, page: null, pct: null, at: null, source: 'photo' } })
const draw = (m: BookMemory) => { hk.idx = 0; return h(BookBody as any, { mem: m, reload }) }
const mocked = <T,>(f: unknown) => f as ReturnType<typeof vi.fn> & T

// The Book tab holds the type picker, timer, research and style; today's keys sit under the place line.
const bookTab = (m: BookMemory) => { find(draw(m), byText('Book'))!.props.onClick() }
const bookTabDraw = (m: BookMemory) => { bookTab(m); return draw(m) }

describe('Fill gaps from the web', () => {
  beforeEach(() => { reload.mockClear(); mocked(api.webFill).mockReset() })
  it('502: shows the server text inline and the button is enabled again', async () => {
    mocked(api.webFill).mockRejectedValue(new (ApiError as any)('/x', 502, 'Could not reach the web recaps'))
    const m = gapMem()
    const btn = find(draw(m), byText('Fill in'))!
    expect(btn).toBeTruthy()
    await btn.props.onClick()
    expect(show(m)).toContain('Could not reach the web recaps')
    expect(find(draw(m), byText('Fill in'))!.props.disabled).toBeFalsy()
  })
  it('disabled while the request is running', async () => {
    let done!: (v: { added: number }) => void
    mocked(api.webFill).mockReturnValue(new Promise((r) => { done = r }))
    const m = gapMem()
    const p = find(draw(m), byText('Fill in'))!.props.onClick()
    expect(find(draw(m), byText('Filling…'))!.props.disabled).toBe(true)
    done({ added: 1 }); await p
  })
  it('added 0: says nothing found', async () => {
    mocked(api.webFill).mockResolvedValue({ added: 0 })
    const m = gapMem()
    await find(draw(m), byText('Fill in'))!.props.onClick()
    expect(show(m)).toContain('Nothing found on the web')
  })
  it('added 3: says Added 3 and reloads the memory', async () => {
    mocked(api.webFill).mockResolvedValue({ added: 3 })
    const m = gapMem()
    await find(draw(m), byText('Fill in'))!.props.onClick()
    expect(show(m)).toContain('Added 3')
    expect(reload).toHaveBeenCalled()
  })
})

describe('Snap a page', () => {
  beforeEach(() => { reload.mockClear(); mocked(api.capturePhoto).mockReset() })
  const input = (m: BookMemory) => find(draw(m), (n) => n.type === 'input' && n.props.type === 'file')!
  const file = { files: [{}], value: 'x' }
  it('reply shows under the button and the memory reloads', async () => {
    mocked(api.capturePhoto).mockResolvedValue({ reply: 'Which chapter is this page from?', entryKeys: [] })
    const m = gapMem()
    await input(m).props.onChange({ currentTarget: { ...file } })
    expect(api.capturePhoto).toHaveBeenCalledWith('JPEG64', undefined, 7)
    expect(show(m)).toContain('Which chapter is this page from?')
    expect(reload).toHaveBeenCalled()
  })
  it('busy label while reading the page', async () => {
    let done!: (v: unknown) => void
    mocked(api.capturePhoto).mockReturnValue(new Promise((r) => { done = r }))
    const m = gapMem()
    const p = input(m).props.onChange({ currentTarget: { ...file } })
    await Promise.resolve(); await Promise.resolve()
    expect(show(m)).toContain('Reading the page…')
    done({ reply: 'ok', entryKeys: [] }); await p
    expect(show(m)).not.toContain('Reading the page…')
  })
  it('failure shows the server text', async () => {
    mocked(api.capturePhoto).mockRejectedValue(new (ApiError as any)('/x', 400, 'Could not read that page'))
    const m = gapMem()
    await input(m).props.onChange({ currentTarget: { ...file } })
    expect(show(m)).toContain('Could not read that page')
  })
})

describe('Set chapter', () => {
  it('Save posts the chapter and reloads', async () => {
    reload.mockClear(); mocked(api.setBookPlace).mockReset().mockResolvedValue({})
    const m = mem({ place: { chapter: null, page: null, pct: 42, at: null, source: 'audible' } })
    find(draw(m), (n) => n.type === 'input' && n.props.type === 'number')!.props.onInput({ currentTarget: { value: '9' } })
    await find(draw(m), (n) => n.type === 'form')!.props.onSubmit({ preventDefault() {} })
    expect(api.setBookPlace).toHaveBeenCalledWith(7, 9, null)
    expect(reload).toHaveBeenCalled()
  })
})

describe('Journey gaps', () => {
  const placed = () => mem({ place: { chapter: 11, page: 79, pct: null, at: null, source: 'photo' } })
  const numbers = (m: BookMemory) => { const out: V[] = []; find(draw(m), (n) => { if (n.type === 'input' && n.props.type === 'number') out.push(n); return false }); return out }
  it('place row is a button with Change; form closed until tapped', () => {
    const m = placed()
    const b = find(draw(m), (n) => n.type === 'button' && text(n.props.children).includes('Ch 11 · p 79'))!
    expect(text(b)).toContain('Change')
    expect(numbers(m)).toHaveLength(0)
    b.props.onClick()
    expect(numbers(m)).toHaveLength(2)
    expect(show(m)).toContain('Page (optional)')
  })
  it('save sends chapter and page (null when blank)', async () => {
    reload.mockClear(); mocked(api.setBookPlace).mockReset().mockResolvedValue({})
    const m = placed()
    find(draw(m), (n) => n.type === 'button' && text(n.props.children).includes('Change'))!.props.onClick()
    const [ch, pg] = numbers(m)
    ch.props.onInput({ currentTarget: { value: '12' } })
    pg.props.onInput({ currentTarget: { value: '' } })
    await find(draw(m), (n) => n.type === 'form')!.props.onSubmit({ preventDefault() {} })
    expect(api.setBookPlace).toHaveBeenCalledWith(7, 12, null)
  })
  it('snap reply asking which chapter opens the form', async () => {
    mocked(api.capturePhoto).mockReset().mockResolvedValue({ reply: 'Saved. Which chapter is this page from?', entryKeys: [] })
    const m = placed()
    expect(numbers(m)).toHaveLength(0)
    await find(draw(m), (n) => n.type === 'input' && n.props.type === 'file')!.props.onChange({ currentTarget: { files: [{}], value: 'x' } })
    expect(numbers(m).length).toBeGreaterThan(0)
  })
  it('no recap copy', () => {
    expect(show(mem())).toContain("No recap yet. Snap the page you're on and Brixo writes one.")
  })
  it('each gap is its own dashed card with a Fill in key; no Fill gaps key at the top of the list', () => {
    const m = mem({ place: { chapter: 8, page: null, pct: null, at: null, source: 'photo' }, notes: [{ id: 1, chapter: 4, note: 'x', source: 'photo' }] })
    const btns: V[] = []
    find(draw(m), (n) => { if (n.type === 'button' && text(n.props.children).trim() === 'Fill in') btns.push(n); return false })
    expect(btns).toHaveLength(2)
    const t = show(m)
    expect(t).toContain('Ch 1–3 · no notes yet'); expect(t).toContain('Ch 5–7 · no notes yet')
    expect(t).not.toContain('Fill gaps from the web')
  })
  it('no gaps: no Fill in key', () => {
    expect(show(placed())).toContain('Fill in')
    expect(show(mem({ place: { chapter: 1, page: null, pct: null, at: null, source: 'photo' } }))).not.toContain('Fill in')
  })
  it('snap footer is sticky', async () => {
    const mod = 'node:fs' // variable specifier: the web tsconfig has no node types
    const css: string = (await import(/* @vite-ignore */ mod)).readFileSync(new URL('../src/app.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.book-foot\s*\{[^}]*position:\s*sticky;[^}]*bottom:\s*calc\(-1 \* \(var\(--space\)/) // reaches through the sheet's bottom padding so no text shows under the bar
    expect(tree(mem())).toContain('book-foot')
  })
})

describe('Review fixes', () => {
  const placed = (story: string | null = 'They fled.') => mem({ place: { chapter: 11, page: 79, pct: null, at: null, source: 'photo' }, notes: [{ id: 1, chapter: 1, note: 'n', source: 'photo' }], storySoFar: story })
  const editForm = (m: BookMemory) => {
    find(draw(m), (n) => n.type === 'button' && text(n.props.children).includes('Change'))!.props.onClick()
    find(draw(m), (n) => n.type === 'input' && n.props.type === 'number')!.props.onInput({ currentTarget: { value: '12' } })
  }
  it('reload fails after Save: old recap is gone, error and Try again shown, form stays open', async () => {
    mocked(api.setBookPlace).mockReset().mockResolvedValue({})
    const failing = vi.fn(async () => { throw new Error('down') })
    const m = placed()
    hk.idx = 0; h(BookBody as any, { mem: m, reload: failing })
    editForm(m)
    hk.idx = 0
    await find(h(BookBody as any, { mem: m, reload: failing }), (n) => n.type === 'form')!.props.onSubmit({ preventDefault() {} })
    hk.idx = 0
    const t = text(h(BookBody as any, { mem: m, reload: failing })).replace(/\s+/g, ' ')
    expect(t).not.toContain('They fled.')
    expect(t).toContain("Couldn't load this book. Try again.")
    expect(t).toContain('Try again')
    expect(t).toContain('Page (optional)')
  })
  it('Try again reloads and brings the page back', async () => {
    mocked(api.setBookPlace).mockReset().mockResolvedValue({})
    const failing = vi.fn(async () => { throw new Error('down') })
    const m = placed()
    hk.idx = 0; h(BookBody as any, { mem: m, reload: failing })
    editForm(m)
    hk.idx = 0
    await find(h(BookBody as any, { mem: m, reload: failing }), (n) => n.type === 'form')!.props.onSubmit({ preventDefault() {} })
    const ok = vi.fn(async () => {})
    hk.idx = 0
    await find(h(BookBody as any, { mem: m, reload: ok }), byText('Try again'))!.props.onClick()
    expect(ok).toHaveBeenCalled()
    expect(show(m)).toContain('They fled.')
  })
  it('HearIt is keyed by the recap so a new recap drops the cached clip', () => {
    const a = find(draw(placed('One.')), (n) => n.type === HearIt)!
    const b = find(draw(placed('Two.')), (n) => n.type === HearIt)!
    expect(a.key).toBe('One.')
    expect(b.key).toBe('Two.')
  })
  it('Which chapter reply keeps the image; Save re-sends it with the chapter as data, no caption', async () => {
    mocked(api.capturePhoto).mockReset().mockResolvedValueOnce({ reply: 'Book: T. Which chapter is this page from?', entryKeys: [] }).mockResolvedValueOnce({ reply: 'Book: T, ch 12.', entryKeys: [] })
    mocked(api.setBookPlace).mockReset()
    const m = placed()
    await find(draw(m), (n) => n.type === 'input' && n.props.type === 'file')!.props.onChange({ currentTarget: { files: [{}], value: 'x' } })
    find(draw(m), (n) => n.type === 'input' && n.props.type === 'number')!.props.onInput({ currentTarget: { value: '12' } })
    await find(draw(m), (n) => n.type === 'form')!.props.onSubmit({ preventDefault() {} })
    expect(api.capturePhoto).toHaveBeenLastCalledWith('JPEG64', undefined, 7, { chapter: 12, page: null })
    expect(api.setBookPlace).not.toHaveBeenCalled()
    expect(show(m)).not.toContain('Which chapter is this page from?')
  })
})

describe('first load', () => {
  it('failure shows the error and a Try again that loads the page', async () => {
    mocked(api.bookMemory).mockReset().mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(mem({ place: { chapter: 11, page: 79, pct: null, at: null, source: 'photo' }, storySoFar: 'They fled.' }))
    const draw1 = () => { hk.idx = 0; hk.effects = []; return (BookSheet as any)({ id: 7, title: 'T', onClose: () => {} }) }
    draw1()
    await hk.effects[0]()
    expect(text(draw1())).toContain("Couldn't load this book.")
    await find(draw1(), byText('Try again'))!.props.onClick()
    expect(api.bookMemory).toHaveBeenCalledTimes(2)
    expect(text(draw1())).toContain('They fled.')
  })
})

describe('type picker', () => {
  const radio = (m: BookMemory, label: string) => find(bookTabDraw(m), (n) => n.type === 'button' && (n.props as any).role === 'radio' && text(n.props.children).replace(/\s+/g, ' ').trim() === label)!
  const withFormat = (format: 'audio' | 'paper' | 'kindle' | null) => { const m = mem(); m.book.format = format; return m }
  beforeEach(() => { mocked(api.setBookFormat).mockReset() })

  it('shows the label and the three types, the current one checked', () => {
    const m = withFormat('paper')
    bookTab(m)
    const t = show(m)
    expect(t).toContain("How you're reading it")
    expect(radio(m, 'Audiobook').props['aria-checked']).toBe(false)
    expect(radio(m, 'Physical').props['aria-checked']).toBe(true)
    expect(radio(m, 'Kindle').props['aria-checked']).toBe(false)
    expect(find(draw(m), (n) => (n.props as any)?.role === 'radiogroup')).toBeTruthy()
  })

  it('tap selects at once and calls the API with the book id and type', async () => {
    mocked(api.setBookFormat).mockResolvedValue({} as any)
    const m = withFormat(null)
    await radio(m, 'Kindle').props.onClick()
    expect(api.setBookFormat).toHaveBeenCalledWith(7, 'kindle')
    expect(radio(m, 'Kindle').props['aria-checked']).toBe(true)
    expect(radio(m, 'Kindle').props.class).toContain('on')
  })

  it('failure rolls back to the old type and shows an error', async () => {
    mocked(api.setBookFormat).mockRejectedValue(new (ApiError as any)('/x', 500, 'Could not save the type'))
    const m = withFormat('audio')
    await radio(m, 'Kindle').props.onClick()
    expect(radio(m, 'Audiobook').props['aria-checked']).toBe(true)
    expect(radio(m, 'Kindle').props['aria-checked']).toBe(false)
    expect(show(m)).toContain('Could not save the type')
    expect(find(draw(m), (n) => (n.props as any)?.role === 'status' && text(n.props.children).includes('Could not save'))).toBeTruthy()
  })

  it('buttons are disabled while the request is in flight, and a second tap does nothing', async () => {
    let done!: (v: unknown) => void
    mocked(api.setBookFormat).mockReturnValue(new Promise((r) => { done = r }))
    const m = withFormat('audio')
    const p = radio(m, 'Kindle').props.onClick()
    expect(radio(m, 'Physical').props.disabled).toBe(true)
    await radio(m, 'Physical').props.onClick() // a fast second tap
    expect(api.setBookFormat).toHaveBeenCalledTimes(1)
    done({}); await p
    expect(radio(m, 'Physical').props.disabled).toBe(false)
    expect(radio(m, 'Kindle').props['aria-checked']).toBe(true)
  })

  it('two fast taps where the first fails: the rollback goes to the type before the first tap', async () => {
    mocked(api.setBookFormat).mockRejectedValue(new Error('x'))
    const m = withFormat('paper')
    await radio(m, 'Audiobook').props.onClick()
    expect(radio(m, 'Physical').props['aria-checked']).toBe(true)
  })
})

describe('Fill gaps: research session started', () => {
  it('shows the digging message when the server started a session', async () => {
    mocked(api.webFill).mockResolvedValue({ added: 0, session: 'lily-7' })
    const m = gapMem()
    await find(draw(m), byText('Fill in'))!.props.onClick()
    expect(show(m)).toContain("Nothing quick on the web. A research session is digging for the rest (5-15 min); you'll get a chat message when the notes are in.")
  })
})

describe('Whole-book research on the book page', () => {
  beforeEach(() => { mocked(api.researchBook).mockReset() })
  const placed4 = () => mem({ place: { chapter: 4, page: null, pct: null, at: null, source: 'photo' } })
  it('Research whole book starts one session and says when to expect it', async () => {
    mocked(api.researchBook).mockResolvedValue({ session: 'lily-3' })
    const m = placed4()
    const btn = find(bookTabDraw(m), byText('Research whole book'))!
    expect(btn).toBeTruthy()
    await btn.props.onClick()
    expect(api.researchBook).toHaveBeenCalledWith(7)
    expect(show(m)).toContain('A research session is reading the whole book')
  })
  it('shows the server text when it refuses, and no button for an emailed book', async () => {
    mocked(api.researchBook).mockRejectedValue(new (ApiError as any)('/x', 403, 'only you can start research'))
    const m = placed4()
    await find(bookTabDraw(m), byText('Research whole book'))!.props.onClick()
    expect(show(m)).toContain('only you can start research')
    const mailed = placed4(); mailed.book.mailId = 5
    bookTab(mailed)
    expect(show(mailed)).not.toContain('Research whole book')
  })
  it('one card per chapter: the photo note beats research; a research-only chapter carries its title and tag', () => {
    const t = show(mem({ place: { chapter: 4, page: null, pct: null, at: null, source: 'photo' }, notes: [
      { id: 1, chapter: 2, title: null, note: 'my photo', source: 'photo' },
      { id: 2, chapter: 2, title: 'The Tower', note: 'researched', source: 'research' },
      { id: 3, chapter: 3, title: 'The Gate', note: 'gate text', source: 'research' }] }))
    expect(t).toContain('my photo'); expect(t).not.toContain('researched'); expect(t).toContain('your photo')
    expect(t).toContain('Ch 3 · The Gate'); expect(t).toContain('research')
    expect(t.indexOf('gate text')).toBeLessThan(t.indexOf('my photo')) // newest chapter first
  })
  it('characters show description, aliases and facts; places are listed', () => {
    const m = mem({ place: { chapter: 9, page: null, pct: null, at: null, source: 'photo' },
      characters: [{ name: 'Zac', facts: ['Joined the guild'], look: null, firstChapter: 1, description: 'A human fighter', aliases: ['Zachary'] }],
      places: [{ name: 'The Tower', firstChapter: 2, description: 'A huge tower' }] })
    const c = find(draw(m), byText('People 1'))!
    c.props.onClick()
    const t = show(m)
    expect(t).toContain('A human fighter'); expect(t).toContain('Also: Zachary'); expect(t).toContain('Joined the guild')
    expect(t).toContain('Places'); expect(t).toContain('A huge tower')
  })
})

// ---- Read section fix (R3-R6) ----
// Buttons only: byText would call text() on every container, running nested components' hooks again and shifting the positional hook stub.
const btnText = (label: string) => (n: V) => n.type === 'button' && text(n.props.children).replace(/\s+/g, ' ').trim() === label
const placed = (over: Partial<BookMemory> = {}) => mem({ place: { chapter: 11, page: 79, pct: null, at: null, source: 'photo' }, notes: [{ id: 1, chapter: 1, note: 'n', source: 'photo' }], storySoFar: 'They fled.', ...over })
const all = (v: unknown, pred: (n: V) => boolean): V[] => { const out: V[] = []; find(v, (n) => { if (pred(n)) out.push(n); return false }); return out }
const tabBtn = (m: BookMemory, label: string) => find(draw(m), btnText(label))!
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)) }

describe('R3 book page, top to bottom', () => {
  it('the first control is a 44px back key on the left, aria "Back to Read", wired to onBack; eyebrow names the type', () => {
    const back = vi.fn()
    hk.idx = 0
    const t = h(BookBody as any, { mem: (() => { const m = placed(); m.book.format = 'paper'; return m })(), reload, onBack: back })
    const first = find(t, (n) => n.type === 'button')!
    expect(first.props['aria-label']).toBe('Back to Read')
    first.props.onClick(); expect(back).toHaveBeenCalled()
    expect(text(t).replace(/\s+/g, ' ')).toContain('READING · PAPER')
  })
  it('eyebrow for audio and Kindle, and just READING with no type', () => {
    const e = (f: any) => { const m = placed(); m.book.format = f; return show(m) }
    expect(e('audio')).toContain('READING · AUDIO'); expect(e('kindle')).toContain('READING · KINDLE'); expect(e(null)).toMatch(/READING (?!·)/)
  })
  it('type picker, Start reading and a standalone Catch me up are gone from the top', () => {
    const t = show(placed())
    expect(t).not.toContain("How you're reading it"); expect(t).not.toContain('Start timer'); expect(t).not.toContain('Catch me up')
    expect(t.indexOf('Story so far')).toBeLessThan(t.indexOf('Chapters'))
  })
  it('Hear it is the orange primary key in the card header; heading is Story so far', () => {
    const m = placed()
    const hear = find(draw(m), (n) => n.type === HearIt)!
    expect(hear.props.btn).toContain('key-lead')
    const head = find(draw(m), (n) => n.props?.class === 'story-head')!
    expect(text(head)).toContain('Story so far'); expect(find(head, (n) => n.type === HearIt)).toBeTruthy()
  })
  it('footer: "No spoilers past p N", or "Ch N" without a page, and nothing without a place', () => {
    expect(show(placed())).toContain('No spoilers past p 79')
    expect(show(placed({ place: { chapter: 11, page: null, pct: null, at: null, source: 'photo' } }))).toContain('No spoilers past Ch 11')
    expect(show(mem())).not.toContain('No spoilers')
  })
  it('Longer catch-up expands the brief inside the card with bold labels, each its own paragraph, and collapses again', async () => {
    mocked(api.catchUp).mockReset().mockResolvedValue({ text: 'Previously on T\nLast time: Fern fled.\nOn stage: Pell.\nStakes: the vault.\nThread to watch: the key.' })
    const m = placed()
    find(draw(m), btnText('Longer catch-up'))!.props.onClick(); await settle()
    const box = find(draw(m), (n) => n.props?.class === 'catch-up-text')!
    const paras = all(box, (n) => n.type === 'p')
    expect(paras).toHaveLength(5)
    expect(all(box, (n) => n.type === 'b').map((n) => text(n))).toEqual(['Previously on T', 'Last time:', 'On stage:', 'Stakes:', 'Thread to watch:'])
    find(draw(m), btnText('Hide catch-up'))!.props.onClick(); await settle()
    expect(find(draw(m), (n) => n.props?.class === 'catch-up-text')).toBeNull()
    find(draw(m), btnText('Longer catch-up'))!.props.onClick(); await settle()
    expect(api.catchUp).toHaveBeenCalledTimes(1) // reopening does not ask again
  })
  it('catchUpParas splits labels from text', () => {
    expect(catchUpParas('Last time: a\nplain')).toEqual([{ label: 'Last time:', body: 'a' }, { label: null, body: 'plain' }])
  })
  it('no catch-up key for a finished book', () => {
    const m = placed(); m.book.status = 'read'
    expect(show(m)).not.toContain('Longer catch-up')
  })
  it('"Partly from a web summary" shows only when the server says so', () => {
    expect(show(placed({ partlyWeb: true }))).toContain('Partly from a web summary')
    expect(show(placed())).not.toContain('Partly from a web summary')
    expect(show(placed())).not.toContain('(from the web)')
  })
  it('audio with no recap: Fill in on Chapters, no snap wording', () => {
    const m = mem(); m.book.format = 'audio'
    const t = show(m)
    expect(t).toContain('No recap yet. Tap Fill in on Chapters.'); expect(t).not.toContain("No recap yet. Snap")
  })
  it('progress bar: pct, else chapter out of the total, else none; a book with no place does not crash', () => {
    expect(progressOf(placed({ place: { chapter: 5, page: null, pct: 30, at: null, source: 'photo' } }))).toBe(30)
    expect(progressOf(placed({ place: { chapter: 5, page: null, pct: null, at: null, source: 'photo' }, totalChapters: 20 }))).toBe(25)
    expect(progressOf(placed({ place: { chapter: 5, page: null, pct: null, at: null, source: 'photo' } }))).toBeNull()
    expect(progressOf(mem({ totalChapters: 20 }))).toBeNull()
    expect(tree(placed({ place: { chapter: 5, page: null, pct: null, at: null, source: 'photo' }, totalChapters: 20 }))).toContain('progressbar')
    expect(() => show(mem())).not.toThrow()
  })
  it('the place row opens the Change form', () => {
    const m = placed()
    find(draw(m), (n) => n.type === 'button' && text(n.props.children).includes('Ch 11 · p 79'))!.props.onClick()
    expect(show(m)).toContain('Page (optional)')
  })
})

describe('R4 tabs and the Book tab', () => {
  it('four tabs: Chapters, People N, Pictures, Book', () => {
    const labels = all(draw(placed({ characters: [{ name: 'A', facts: [], look: null, firstChapter: 1 }] })), (n) => n.props?.class === 'book-tabs').flatMap((g) => all(g, (n) => n.type === 'button').map((b) => text(b).trim()))
    expect(labels).toEqual(['Chapters', 'People 1', 'Pictures', 'Book'])
  })
  it('the progression sheet is a section at the bottom of People, only with data', () => {
    const progress = [{ character: 'Zac', chapter: 3, kind: 'rank', text: 'Early D-grade' }]
    const m = placed({ characters: [{ name: 'Zac', facts: [], look: null, firstChapter: 1 }], progress })
    tabBtn(m, 'People 1').props.onClick()
    const t = show(m)
    expect(t).toContain("How they've changed"); expect(t).toMatch(/Rank\s*:\s*Early D-grade/)
    expect(t.indexOf('Zac')).toBeLessThan(t.indexOf("How they've changed"))
    const none = placed({ characters: [{ name: 'Zac', facts: [], look: null, firstChapter: 1 }] }); tabBtn(none, 'People 1').props.onClick()
    expect(show(none)).not.toContain("How they've changed")
  })
  it('People shows a personality with the your-fix chip only when it is his', () => {
    const one = (personalityYours: boolean) => { const m = placed({ characters: [{ name: 'Zac', facts: [], look: null, firstChapter: 1, personality: 'cocky in a fight', personalityYours }] }); tabBtn(m, 'People 1').props.onClick(); return show(m) }
    expect(one(true)).toContain('cocky in a fight'); expect(one(true)).toContain('your fix')
    expect(one(false)).not.toContain('cocky in a fight'); expect(one(false)).not.toContain('your fix')
  })
  it('no standalone Sheet tab', () => {
    expect(show(placed({ progress: [{ character: 'Zac', chapter: 3, kind: 'rank', text: 'x' }] }))).not.toMatch(/\bSheet\b/)
  })
  it('the minute keys sit under the place, above the story, with no tab tap (Robin 2026-12-09)', () => {
    const m = placed(); m.book.format = 'paper'
    const t = show(m)
    expect(t.indexOf("Today's reading")).toBeGreaterThan(-1)
    expect(t.indexOf("Today's reading")).toBeLessThan(t.indexOf('Story so far'))
    expect(find(draw(m), (n) => n.type === 'button' && n.props['aria-label'] === 'Add 15 minutes of reading')).toBeTruthy()
  })
  it('Book tab cards in order, paper book: type, timer, research, style', () => {
    const m = placed(); m.book.format = 'paper'
    tabBtn(m, 'Book').props.onClick()
    const t = show(m)
    const order = ["How you're reading it", 'Reading timer', 'Research the whole book', 'Comic style'].map((x) => t.indexOf(x))
    expect(order.every((i) => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(t).toContain('Notes for every chapter · 10 to 30 min'); expect(t).toContain('Use this when Fill in leaves gaps.')
    expect(t).toContain('Tap Start when you open the book and Stop when you close it.')
  })
  it('Book tab for an audio book has no timer', () => {
    const m = placed(); m.book.format = 'audio'
    tabBtn(m, 'Book').props.onClick()
    const t = show(m)
    expect(t).not.toContain('Reading timer'); expect(t).toContain("Today's reading")
    expect(find(draw(m), (n) => n.type === 'button' && n.props['aria-label'] === 'Add 15 minutes of listening')).toBeTruthy()
  })
  it('the comic style row names the style and opens the picker', () => {
    const m = placed({ artStyle: 'Dystopian noir ink' })
    tabBtn(m, 'Book').props.onClick()
    const row = find(draw(m), (n) => n.type === 'button' && (n.props as any)['aria-expanded'] === false && text(n.props.children).includes('Dystopian noir ink'))!
    expect(row).toBeTruthy()
    row.props.onClick()
    const t = show(m) // one full render after the tap: the stubbed hooks are positional
    expect(t).toContain('Grimdark painted'); expect(t).toContain('Comic style: Dystopian noir ink')
  })
})

describe('Today\'s reading keys', () => {
  const draws = (p: { bookId: number; format: 'book' | 'audio' }) => { hk.idx = 0; hk.effects = []; return TodayReading(p as any) }
  it('shows this book\'s minutes today and a +15/+30/+60 key logs against the book with its format, then refreshes', async () => {
    mocked(api.readingDay).mockReset().mockResolvedValueOnce([{ bookId: 7, minutes: 20 }, { bookId: 8, minutes: 99 }]).mockResolvedValueOnce([{ bookId: 7, minutes: 35 }])
    mocked(api.logReading).mockReset().mockResolvedValue({ id: 1, reply: 'ok' })
    draws({ bookId: 7, format: 'book' }); await (hk.effects[0] as any)(); await Promise.resolve()
    let t = text(draws({ bookId: 7, format: 'book' })).replace(/\s+/g, ' ')
    expect(t).toContain('20m on this book today')
    find(draws({ bookId: 7, format: 'book' }), (n) => n.type === 'button' && n.props['aria-label'] === 'Add 15 minutes of reading')!.props.onClick(); await settle()
    expect(api.logReading).toHaveBeenCalledWith({ minutes: 15, format: 'book', bookId: 7 })
    t = text(draws({ bookId: 7, format: 'book' })).replace(/\s+/g, ' ')
    expect(t).toContain('35m on this book today')
  })
  it('nothing logged says so, and a failed save shows an error', async () => {
    mocked(api.readingDay).mockReset().mockResolvedValue([])
    mocked(api.logReading).mockReset().mockRejectedValue(new Error('x'))
    expect(text(draws({ bookId: 7, format: 'audio' })).replace(/\s+/g, ' ')).toContain('Nothing logged on this book today')
    find(draws({ bookId: 7, format: 'audio' }), (n) => n.type === 'button' && n.props['aria-label'] === 'Add 30 minutes of listening')!.props.onClick(); await settle()
    expect(text(draws({ bookId: 7, format: 'audio' }))).toContain('Could not save that')
  })
})

describe('R6 Snap a page', () => {
  const withFormat = (f: any) => { const m = placed(); m.book.format = f; return m }
  it('orange primary key with a camera icon, sentence case, for paper and Kindle (and a book with no type yet)', () => {
    for (const f of ['paper', 'kindle', null]) {
      const t = draw(withFormat(f))
      const lab = find(t, (n) => n.type === 'label' && text(n).includes('Snap a page'))!
      expect(lab).toBeTruthy()
      expect(lab.props.class).toContain('key-lead')
      expect(find(lab, (n) => n.type === 'svg')).toBeTruthy()
    }
  })
  it('never for an audiobook', () => {
    expect(find(draw(withFormat('audio')), (n) => n.type === 'input' && n.props.type === 'file')).toBeNull()
    expect(find(draw(withFormat('paper')), (n) => n.type === 'input' && n.props.type === 'file')).toBeTruthy()
  })
  it('the bar reaches through the sheet padding and has an opaque background, so no text shows under it', async () => {
    const mod = 'node:fs'
    const css: string = (await import(/* @vite-ignore */ mod)).readFileSync(new URL('../src/app.css', import.meta.url), 'utf8')
    const rule = /\.book-foot\s*\{([^}]*)\}/.exec(css)![1]
    expect(rule).toMatch(/bottom:\s*calc\(-1 \* \(var\(--space\) \+ env\(safe-area-inset-bottom\)\)\)/)
    expect(rule).toMatch(/padding:[^;]*calc\(var\(--space\) \+ env\(safe-area-inset-bottom\)\)/)
    expect(rule).toMatch(/background:\s*var\(--card\)/)
    expect(css).toMatch(/\.book\s*\{\s*padding-bottom:/)
  })
})

describe('Longer catch-up after the place moves', () => {
  it('the catch-up is keyed by the place, so a new chapter remounts it and fetches a fresh brief', () => {
    const at = (chapter: number) => mem({ place: { chapter, page: 40, pct: null, at: null, source: 'chat' } })
    const key = (m: BookMemory) => find(draw(m), (n) => n.type === CatchUp)?.key
    expect(key(at(5))).toBeTruthy()
    expect(key(at(10))).not.toBe(key(at(5)))
  })
})

describe('audiobook copy', () => {
  it('the empty Chapters hint never asks an audiobook listener to snap a page', () => {
    const m = mem({ book: { ...mem().book, format: 'audio' }, place: { chapter: 24, page: null, pct: null, at: null, source: 'audible' as never } })
    const t = show(m)
    expect(t).not.toContain('Snap the page')
    expect(t).toContain('Tap Fill in and Brixo gets notes')
  })
})
