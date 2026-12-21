import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { ingestPhotos, ingestText, type IngestDeps } from '../src/ingest.js'
import type { BookPage } from '../src/ai.js'
import { normalizeActions } from '../src/ai.js'
import { addBook } from '../src/books.js'
import { addNote, setPlace } from '../src/bookMemory.js'
import { fakeAi } from './fakes.js'

const AT = '2026-11-06T10:00:00.000Z'
const mk = () => {
  const s = createStore(openDb(':memory:'))
  const b = addBook(s.db, { title: 'Brigands and Breadknives', author: 'Travis Baldree' }, AT)!
  setPlace(s.db, b.id, { chapter: 11, page: 79, pct: null, source: 'photo' }, AT)
  addNote(s.db, b.id, { chapter: 11, page: 70, note: 'Fern meets Pell.', source: 'photo' }, AT)
  const calls: string[] = []
  const art = {
    comic: (id: number, ch: number) => { calls.push(`comic ${id} ${ch}`); return `COMIC ${ch}` },
    scene: (id: number, note: string, ch: number, page: number | null) => { calls.push(`scene ${id} ${note} ${ch} ${page}`); return 'SCENE' },
    redraw: (id: number, name: string) => { calls.push(`redraw ${id} ${name}`); return 'REDRAW' },
    setStyle: (id: number, style: string) => { calls.push(`style ${id} ${style}`); return 'STYLE' },
  } as unknown as NonNullable<IngestDeps['art']>
  return { s, b, art, calls }
}
const act = (o: object) => ({ type: 'book_art', title: null, what: 'comic', chapter: null, name: null, style: null, ...o }) as never
const page = (o: Partial<BookPage> = {}): BookPage => ({ title: 'Brigands and Breadknives', author: 'Travis Baldree', chapter: 11, page: 79, note: 'Fern bakes a loaf.', characters: [], ...o })
const photoAi = (bp: BookPage, onText: () => void) => fakeAi({ understandPhoto: async () => ({ isFood: false, meal: null, description: null, bookPage: bp }), actions: () => { onText(); return [] } })

describe('book art triggers', () => {
  it('"make a comic of chapter 11" starts a comic for the newest reading book', async () => {
    const { s, b, art, calls } = mk()
    const r = await ingestText(s, fakeAi({ actions: [act({ chapter: 11 })] }), 'make a comic of chapter 11', AT, null, { allowStack: true, art })
    expect(calls).toEqual([`comic ${b.id} 11`])
    expect(r.reply).toContain('COMIC 11')
  })

  it('a comic with no chapter uses his current chapter; scene uses the newest visible note; redraw and style pass through', async () => {
    const { s, b, art, calls } = mk()
    const say = (a: object) => ingestText(s, fakeAi({ actions: [act(a)] }), 'x', AT, null, { allowStack: true, art })
    await say({})
    await say({ what: 'scene' })
    await say({ what: 'redraw', name: 'Fern' })
    await say({ what: 'style', style: 'manga' })
    expect(calls).toEqual([`comic ${b.id} 11`, `scene ${b.id} Fern meets Pell. 11 79`, `redraw ${b.id} Fern`, `style ${b.id} manga`])
  })

  it('scene with no note says to snap the page; no art deps says not set up', async () => {
    const { s, art, b } = mk()
    s.db.prepare('DELETE FROM book_notes').run()
    const a = fakeAi({ actions: [act({ what: 'scene' })] })
    expect((await ingestText(s, a, 'x', AT, null, { allowStack: true, art })).reply).toContain('Snap the page first.')
    expect((await ingestText(s, a, 'x', AT, null, { allowStack: true })).reply).toContain("Pictures aren't set up.")
    expect(b.id).toBeGreaterThan(0)
  })

  it("forwarded text can't start art", async () => {
    const { s, art, calls } = mk()
    const r = await ingestText(s, fakeAi({ actions: [act({ chapter: 11 })] }), 'x', AT, null, { allowStack: true, forwarded: true, art })
    expect(calls).toEqual([])
    expect(r.reply).toContain('Only from your own words')
  })

  it('normalizeActions keeps a well-formed book_art and drops a bad what', () => {
    expect(normalizeActions({ actions: [{ type: 'book_art', title: 'Dune', what: 'comic', chapter: 12, name: null, style: null }] }, new Set())).toEqual([{ type: 'book_art', title: 'Dune', what: 'comic', chapter: 12, name: null, style: null }])
    expect(normalizeActions({ actions: [{ type: 'book_art', what: 'bogus' }] }, new Set())).toEqual([])
    expect(normalizeActions({ actions: [{ type: 'book_art', what: 'redraw', name: null }] }, new Set())).toEqual([])
  })

  it('photo with caption "visualise this" starts a scene and doesn\'t route the caption again', async () => {
    const { s, b, art, calls } = mk()
    let routed = 0
    const r = await ingestPhotos(s, photoAi(page(), () => routed++), [{ jpeg: Buffer.from([1]), photoPath: 'p/1.jpg' }], 'Visualise this', AT, { allowStack: true, art })
    expect(calls).toEqual([`scene ${b.id} Fern bakes a loaf. 11 79`])
    expect(r.reply).toContain('SCENE')
    expect(routed).toBe(0)
  })

  it.each(["Don't draw this", 'dont visualise it', 'do not draw this', 'no need to picture this'])('negated caption %s does not draw', async (cap) => {
    const { s, art, calls } = mk()
    const r = await ingestPhotos(s, photoAi(page(), () => {}), [{ jpeg: Buffer.from([1]), photoPath: 'p/1.jpg' }], cap, AT, { allowStack: true, art })
    expect(calls).toEqual([])
    expect(r.saved.length).toBeGreaterThan(0)
  })

  it('photo with no chapter and caption visualise → asks which chapter, no scene', async () => {
    const { s, art, calls } = mk()
    s.db.prepare('UPDATE books SET pos_chapter = NULL, pos_page = NULL').run()
    let routed = 0
    const r = await ingestPhotos(s, photoAi(page({ chapter: null, page: null }), () => routed++), [{ jpeg: Buffer.from([1]), photoPath: 'p/1.jpg' }], 'draw this', AT, { allowStack: true, art })
    expect(calls).toEqual([])
    expect(r.reply).toContain('Which chapter is this page from?')
    expect(routed).toBe(0)
  })

  it('"Visualise this and add milk to shopping" queues the scene AND routes the rest', async () => {
    const { s, b, art, calls } = mk()
    const texts: string[] = []
    const ai = fakeAi({ understandPhoto: async () => ({ isFood: false, meal: null, description: null, bookPage: page() }), actions: (i: { message: string }) => { texts.push(i.message); return [{ type: 'shopping_add', items: [{ item: 'milk', qty: null }] }] as never } })
    const r = await ingestPhotos(s, ai, [{ jpeg: Buffer.from([1]), photoPath: 'p/1.jpg' }], 'Visualise this and add milk to shopping', AT, { allowStack: true, art })
    expect(calls).toEqual([`scene ${b.id} Fern bakes a loaf. 11 79`])
    expect(texts).toHaveLength(1)
    expect(texts[0]).toBe('add milk to shopping')
    expect(r.reply).toContain('SCENE')
    expect(r.reply).toContain('milk')
  })

  it('scene with a chapter picks the newest note of that chapter; none → says so', async () => {
    const { s, b, art, calls } = mk()
    addNote(s.db, b.id, { chapter: 10, page: 5, note: 'Ten note.', source: 'photo' }, AT)
    addNote(s.db, b.id, { chapter: 11, page: 75, note: 'Newest eleven.', source: 'photo' }, AT)
    const say = (a: object) => ingestText(s, fakeAi({ actions: [act(a)] }), 'x', AT, null, { allowStack: true, art })
    await say({ what: 'scene', chapter: 10 })
    expect(calls).toEqual([`scene ${b.id} Ten note. 10 null`])
    const r = await say({ what: 'scene', chapter: 9 })
    expect(r.reply).toContain('I have no notes from chapter 9 yet. Snap a page first.')
    expect(calls).toHaveLength(1)
  })

  it('scene with no chapter uses his current chapter, not a newer web note of an older one', async () => {
    const { s, b, art, calls } = mk()
    addNote(s.db, b.id, { chapter: 10, page: null, note: 'Web recap of ten.', source: 'web' }, AT)
    await ingestText(s, fakeAi({ actions: [act({ what: 'scene' })] }), 'x', AT, null, { allowStack: true, art })
    expect(calls).toEqual([`scene ${b.id} Fern meets Pell. 11 79`])
  })

  it('a book photo with an ordinary caption still routes the caption', async () => {
    const { s, art, calls } = mk()
    let routed = 0
    await ingestPhotos(s, photoAi(page(), () => routed++), [{ jpeg: Buffer.from([1]), photoPath: 'p/1.jpg' }], 'good chapter', AT, { allowStack: true, art })
    expect(calls).toEqual([])
    expect(routed).toBe(1)
  })
})
