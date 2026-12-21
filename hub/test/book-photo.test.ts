import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { ingestPhotos, removeEntry } from '../src/ingest.js'
import { normalizeBookPage, type BookPage } from '../src/ai.js'
import { bookMemory, findBook } from '../src/bookMemory.js'
import { addBook } from '../src/books.js'
import { fakeAi } from './fakes.js'

const AT = '2026-11-06T10:00:00.000Z'
const store = () => createStore(openDb(':memory:'))
const rows = (s: ReturnType<typeof store>, sql: string) => s.db.prepare(sql).all() as any[]
const P = (n: number) => ({ jpeg: Buffer.from([n]), photoPath: `data/photos/${n}.jpg` })
const page = (o: Partial<BookPage> = {}): BookPage => ({
  title: 'Brigands and Breadknives', author: 'Travis Baldree', chapter: 11, page: 79, note: 'Fern meets Pell at the shop.',
  characters: [{ name: 'Fern', fact: 'Is hungry' }, { name: 'Pell', fact: 'Owns the shop' }, { name: 'Astryx', fact: 'Is a dragon' }].map((c) => ({ ...c, look: null })), ...o,
})
const ai = (...pages: BookPage[]) => { let i = 0; return fakeAi({ understandPhoto: async () => ({ isFood: false, meal: null, description: null, bookPage: pages[Math.min(i++, pages.length - 1)] }) }) }
const snap = (s: ReturnType<typeof store>) => ({ books: rows(s, 'SELECT count(*) AS n FROM books')[0].n, facts: rows(s, 'SELECT count(*) AS n FROM book_character_facts')[0].n })

describe('page photo fills book memory', () => {
  it('first page photo creates the book as reading at ch 11 p 79', async () => {
    const s = store()
    const r = await ingestPhotos(s, ai(page()), [P(1)], undefined, AT)
    expect(r.reply).toContain('ch 11 p 79')
    expect(r.reply).toContain('Fern, Pell, Astryx')
    const b = findBook(s.db, 'Brigands and Breadknives')!
    expect(b.status).toBe('reading')
    expect(bookMemory(s.db, b.id)!.characters).toHaveLength(3)
    expect(rows(s, 'SELECT summary FROM items')).toEqual([{ summary: 'Book page: Brigands and Breadknives ch 11 p 79' }])
  })

  it('header spelling variant reuses the book', async () => {
    const s = store()
    await ingestPhotos(s, ai(page()), [P(1)], undefined, AT)
    await ingestPhotos(s, ai(page({ title: 'BRIGANDS & BREADKNIVES', page: 80 })), [P(2)], undefined, AT)
    expect(snap(s).books).toBe(1)
  })

  it('no chapter inherits the last chapter', async () => {
    const s = store()
    await ingestPhotos(s, ai(page()), [P(1)], undefined, AT)
    await ingestPhotos(s, ai(page({ chapter: null, page: 80 })), [P(2)], undefined, '2026-11-06T10:05:00.000Z')
    expect(bookMemory(s.db, findBook(s.db, 'Brigands')!.id)!.place).toMatchObject({ chapter: 11, page: 80 })
  })

  it('lower page with no chapter asks', async () => {
    const s = store()
    await ingestPhotos(s, ai(page()), [P(1)], undefined, AT)
    const r = await ingestPhotos(s, ai(page({ chapter: null, page: 3, note: 'early page' })), [P(2)], undefined, '2026-11-06T10:05:00.000Z')
    expect(r.reply).toContain('Which chapter is this page from?')
    expect(rows(s, "SELECT * FROM book_notes WHERE note LIKE '%early page%'")).toHaveLength(0)
    expect(bookMemory(s.db, findBook(s.db, 'Brigands')!.id)!.place).toMatchObject({ chapter: 11, page: 79 })
    expect(rows(s, 'SELECT count(*) AS n FROM book_undo')[0].n).toBe(1)
  })

  it.each([['forwarded', { forwarded: true }], ['allowStack false', { allowStack: false }]])('%s book photo stores nothing', async (_n, deps) => {
    const s = store()
    await ingestPhotos(s, ai(page()), [P(1)], undefined, AT, deps)
    expect(snap(s)).toEqual({ books: 0, facts: 0 })
    expect(rows(s, 'SELECT * FROM book_notes')).toHaveLength(0)
  })

  it('no title and no reading book asks which book', async () => {
    const s = store()
    const r = await ingestPhotos(s, ai(page({ title: null })), [P(1)], undefined, AT)
    expect(r.reply).toContain('Which book is this page from?')
    expect(snap(s)).toEqual({ books: 0, facts: 0 })
  })

  it('no title uses the newest reading book', async () => {
    const s = store()
    await ingestPhotos(s, ai(page()), [P(1)], undefined, AT)
    const r = await ingestPhotos(s, ai(page({ title: null, chapter: 12, page: 5 })), [P(2)], undefined, '2026-11-06T10:05:00.000Z')
    expect(r.reply).toContain('Brigands and Breadknives, ch 12 p 5')
    expect(snap(s).books).toBe(1)
  })
})

describe('book-scoped page photo', () => {
  it('bookId saves to that book even with no title and a newer reading book', async () => {
    const s = store()
    const older = addBook(s.db, { title: 'Older', author: null }, AT)!
    const newer = addBook(s.db, { title: 'Newer', author: null }, '2026-11-06T09:00:00.000Z')!
    s.db.prepare("UPDATE books SET status = 'reading' WHERE id IN (?, ?)").run(older.id, newer.id)
    await ingestPhotos(s, ai(page({ title: null, chapter: 4, page: 20 })), [P(1)], undefined, '2026-11-06T10:05:00.000Z', { bookId: older.id })
    expect(bookMemory(s.db, older.id)!.place).toMatchObject({ chapter: 4, page: 20 })
    expect(bookMemory(s.db, newer.id)!.place.chapter).toBeNull()
  })
  it('placeChapter/placePage override the model and come as data', async () => {
    const s = store()
    const older = addBook(s.db, { title: 'Older', author: null }, AT)!
    const newer = addBook(s.db, { title: 'Newer', author: null }, '2026-11-06T09:00:00.000Z')!
    s.db.prepare("UPDATE books SET status = 'reading' WHERE id IN (?, ?)").run(older.id, newer.id)
    await ingestPhotos(s, ai(page({ title: null, chapter: null, page: 3 })), [P(1)], undefined, '2026-11-06T10:05:00.000Z', { bookId: older.id, placeChapter: 12, placePage: 79 })
    expect(bookMemory(s.db, older.id)!.place).toMatchObject({ chapter: 12, page: 79 })
    expect(bookMemory(s.db, older.id)!.notes).toHaveLength(1)
    expect(bookMemory(s.db, newer.id)!.place.chapter).toBeNull()
  })
  it('a chapter with no page keeps the page read off the photo', async () => {
    const s = store()
    const b = addBook(s.db, { title: 'Alpha', author: null }, AT)!
    await ingestPhotos(s, ai(page({ title: null, chapter: null, page: 79 })), [P(1)], undefined, '2026-11-06T10:05:00.000Z', { bookId: b.id, placeChapter: 12 })
    expect(bookMemory(s.db, b.id)!.place).toMatchObject({ chapter: 12, page: 79 })
  })
  it('a bookId that does not exist never falls back', async () => {
    const s = store()
    const a = addBook(s.db, { title: 'Alpha', author: null }, AT)!
    s.db.prepare("UPDATE books SET status = 'reading' WHERE id = ?").run(a.id)
    const r = await ingestPhotos(s, ai(page({ title: null, chapter: 4, page: 20 })), [P(1)], undefined, AT, { bookId: 999 })
    expect(r.reply).toContain("That book isn't in your list any more.")
    expect(bookMemory(s.db, a.id)!.place.chapter).toBeNull()
    expect(bookMemory(s.db, a.id)!.notes).toHaveLength(0)
    expect(snap(s).books).toBe(1)
  })
  it('bookId wins over a title that names another book', async () => {
    const s = store()
    const a = addBook(s.db, { title: 'Alpha', author: null }, AT)!
    await ingestPhotos(s, ai(page({ chapter: 2, page: 5 })), [P(1)], undefined, AT, { bookId: a.id })
    expect(snap(s).books).toBe(1)
    expect(bookMemory(s.db, a.id)!.place.chapter).toBe(2)
  })
})

describe('book photo undo and captions', () => {
  it('Undo of a page photo removes its notes, facts and new characters and restores the place', async () => {
    const s = store()
    const b = (await ingestPhotos(s, ai(page({ chapter: 3, page: 10, characters: [{ name: 'Old', fact: 'x', look: null }] })), [P(1)], undefined, AT)).entryKeys
    const book = findBook(s.db, 'Brigands')!
    const before = bookMemory(s.db, book.id)!.place
    const r = await ingestPhotos(s, ai(page()), [P(2)], undefined, '2026-11-06T10:05:00.000Z')
    const key = r.entryKeys.find((k) => k.startsWith('book:'))!
    expect(key).toBeTruthy()
    expect(b.some((k) => k.startsWith('book:'))).toBe(true)
    expect(removeEntry(s, key, AT)).toBe(true)
    expect(rows(s, 'SELECT note FROM book_notes').map((x) => x.note)).toEqual([page({ chapter: 3 }).note])
    expect(rows(s, 'SELECT name FROM book_characters')).toEqual([{ name: 'Old' }])
    expect(bookMemory(s.db, book.id)!.place).toEqual(before)
    expect(removeEntry(s, key, AT)).toBe(false)
  })

  it('unknown chapter on a first photo stores no place and no undo', async () => {
    const s = store()
    const r = await ingestPhotos(s, ai(page({ chapter: null })), [P(1)], undefined, AT)
    expect(r.reply).toContain('Which chapter is this page from?')
    expect(rows(s, 'SELECT pos_chapter, pos_at FROM books')).toEqual([{ pos_chapter: null, pos_at: null }])
    expect(r.entryKeys.some((k) => k.startsWith('book:'))).toBe(false)
  })

  it('a chapter out of range on the page is dropped like a missing one', async () => {
    const s = store()
    await ingestPhotos(s, ai(page({ chapter: 11, page: 79 })), [P(1)], undefined, AT)
    const r = await ingestPhotos(s, ai(page({ chapter: 100000000, page: 80 })), [P(2)], undefined, '2026-11-06T10:05:00.000Z')
    expect(r.reply).toContain('ch 11 p 80')
  })

  it('book-page photo with a request caption saves the page AND creates the reminder', async () => {
    const s = store()
    const a = fakeAi({
      understandPhoto: async () => ({ isFood: false, meal: null, description: null, bookPage: page() }),
      actions: [{ type: 'reminder', text: 'call Alex', side: 'life', lane: null, kind: 'ping', at: '2026-11-07 09:00', repeat: null }],
    })
    const r = await ingestPhotos(s, a, [P(1)], 'remind me to call Alex tomorrow', AT, { allowStack: true })
    expect(r.reply).toContain('ch 11 p 79')
    expect(rows(s, 'SELECT count(*) AS n FROM book_notes')[0].n).toBe(1)
    expect(rows(s, "SELECT text FROM reminders WHERE text LIKE '%Alex%'")).toHaveLength(1)
  })

  it('kitchen photo with a request caption adds the items AND creates the reminder', async () => {
    const s = store()
    const a = fakeAi({
      understandPhoto: async () => ({ isFood: false, meal: null, description: null, kitchen: ['eggs', 'milk'] }),
      actions: [{ type: 'reminder', text: 'call Alex', side: 'life', lane: null, kind: 'ping', at: '2026-11-07 09:00', repeat: null }],
    })
    await ingestPhotos(s, a, [P(1)], 'remind me to call Alex tomorrow', AT, { allowStack: true })
    expect(rows(s, 'SELECT item FROM kitchen').map((x) => x.item).sort()).toEqual(['eggs', 'milk'])
    expect(rows(s, "SELECT text FROM reminders WHERE text LIKE '%Alex%'")).toHaveLength(1)
  })
})

describe('normalizeBookPage', () => {
  it('drops an out-of-range chapter and page', () => {
    const b = normalizeBookPage({ title: 'T', chapter: 9999, page: 99999, note: 'n', characters: [] })!
    expect(b.chapter).toBeNull()
    expect(b.page).toBeNull()
  })
  it('clips the note and facts, caps characters at 8, drops junk', () => {
    const b = normalizeBookPage({ title: ' T ', author: null, chapter: 2.7, page: -1, note: 'x'.repeat(400), characters: Array.from({ length: 10 }, (_, i) => ({ name: `N${i}`, fact: 'y'.repeat(200), look: null })).concat([{ name: '', fact: 'z', look: null }]) })!
    expect(b.note).toHaveLength(300)
    expect(b.characters).toHaveLength(8)
    expect(b.characters[0].fact).toHaveLength(120)
    expect(b.title).toBe('T')
    expect(b.chapter).toBeNull()
    expect(b.page).toBeNull()
  })
  it('null in, null out', () => { expect(normalizeBookPage(null)).toBeNull() })
})

describe('round 3: undo order, status freshness, duplicate titles', () => {
  it('undoing one turn that placed twice goes newest first and lands back at the old place', async () => {
    const { createApi } = await import('../src/api.js')
    const { addBook } = await import('../src/books.js')
    const { addNote, setPlace } = await import('../src/bookMemory.js')
    const db = openDb(':memory:')
    const s = createStore(db)
    const b = addBook(db, { title: 'Dune' }, AT)!
    setPlace(db, b.id, { chapter: 5, page: null, pct: null, source: 'chat' }, '2026-11-01T10:00:00.000Z')
    addNote(db, b.id, { chapter: 18, page: null, note: 'eighteen', source: 'chat' }, AT)
    const a = fakeAi({
      understandPhoto: async () => ({ isFood: false, meal: null, description: null, bookPage: page({ title: 'Dune', author: null, chapter: 20, page: 3, characters: [] }) }),
      actions: [{ type: 'book_place', title: 'Dune', chapter: 20, page: null }],
    })
    const r = await ingestPhotos(s, a, [P(1)], 'chapter 20 of Dune', '2026-11-06T10:05:00.000Z', { allowStack: true })
    const keys = r.entryKeys.filter((k) => k.startsWith('book:'))
    expect(keys).toHaveLength(2)
    expect(bookMemory(db, b.id)!.place.chapter).toBe(20)
    const res = await createApi(db, {}).request('/api/capture/undo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entryKeys: keys }) })
    expect((await res.json()).removed).toBe(2)
    const m = bookMemory(db, b.id)!
    expect(m.place.chapter).toBe(5)
    expect(m.notes).toEqual([])
  })

  it('Undo leaves a status he changed afterwards', async () => {
    const { addBook, setBookStatus } = await import('../src/books.js')
    const { ingestText } = await import('../src/ingest.js')
    const s = store()
    const b = addBook(s.db, { title: 'Dune' }, AT)!
    setBookStatus(s.db, b.id, 'want')
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'book_place', title: 'Dune', chapter: 5, page: null }] }), 'x', AT, null, { allowStack: true })
    setBookStatus(s.db, b.id, 'read')
    removeEntry(s, r.entryKeys.find((k) => k.startsWith('book:'))!, AT)
    expect(rows(s, 'SELECT status FROM books')).toEqual([{ status: 'read' }])
  })

  it('findBook picks the right one among same-title books', async () => {
    const { addBook } = await import('../src/books.js')
    const s = store()
    const none = addBook(s.db, { title: 'Home' }, AT)!
    const b = addBook(s.db, { title: 'Home', author: 'B' }, AT)!
    expect(findBook(s.db, 'Home', { author: 'B' })?.id).toBe(b.id)
    expect(none.id).not.toBe(b.id)
    const t = store()
    const x = addBook(t.db, { title: 'Dune', author: 'X' }, AT)!
    const y = addBook(t.db, { title: 'Dune', author: 'Y' }, AT)!
    t.db.prepare("UPDATE books SET status = 'reading' WHERE id = ?").run(y.id)
    expect(findBook(t.db, 'Dune')?.id).toBe(y.id)
    expect(x.id).not.toBe(y.id)
  })
})

describe('round 4: infer a chapter only forward; exact photo titles', () => {
  it('no chapter: page before his known page asks and stores nothing; page after is saved', async () => {
    const s = store()
    await ingestPhotos(s, ai(page({ chapter: 5, page: 100 })), [P(1)], undefined, AT)
    const before = snap(s)
    const r = await ingestPhotos(s, ai(page({ chapter: null, page: 1, note: 'too early' })), [P(2)], undefined, '2026-11-06T10:05:00.000Z')
    expect(r.reply).toContain('Which chapter is this page from?')
    expect(snap(s)).toEqual(before)
    expect(rows(s, "SELECT * FROM book_notes WHERE note = 'too early'")).toHaveLength(0)
    await ingestPhotos(s, ai(page({ chapter: null, page: 104, note: 'forward' })), [P(3)], undefined, '2026-11-06T10:10:00.000Z')
    expect(rows(s, "SELECT chapter, page FROM book_notes WHERE note = 'forward'")).toEqual([{ chapter: 5, page: 104 }])
  })

  it('no chapter and no known page asks', async () => {
    const s = store()
    await ingestPhotos(s, ai(page({ chapter: 5, page: null })), [P(1)], undefined, AT)
    const r = await ingestPhotos(s, ai(page({ chapter: null, page: 50 })), [P(2)], undefined, '2026-11-06T10:05:00.000Z')
    expect(r.reply).toContain('Which chapter is this page from?')
  })

  it('a photo titled Dune makes a new book and leaves Dune Messiah alone', async () => {
    const s = store()
    addBook(s.db, { title: 'Dune Messiah' }, AT)
    await ingestPhotos(s, ai(page({ title: 'Dune', author: null })), [P(1)], undefined, AT)
    expect(rows(s, 'SELECT title FROM books ORDER BY id').map((b) => b.title)).toEqual(['Dune Messiah', 'Dune'])
    expect(rows(s, "SELECT pos_chapter FROM books WHERE title = 'Dune Messiah'")).toEqual([{ pos_chapter: null }])
  })
})

describe('format from how a page arrives', () => {
  const fmt = (s: ReturnType<typeof store>, t: string) => s.db.prepare('SELECT format, source FROM books WHERE title = ?').get(t) as { format: string | null; source: string } | undefined
  it('a screenshot page makes a new kindle book', async () => {
    const s = store()
    await ingestPhotos(s, ai(page({ screenshot: true })), [P(1)], undefined, AT)
    expect(fmt(s, 'Brigands and Breadknives')).toEqual({ format: 'kindle', source: 'kindle' })
  })
  it('a paper photo makes a new paper book', async () => {
    const s = store()
    await ingestPhotos(s, ai(page({ screenshot: false })), [P(1)], undefined, AT)
    expect(fmt(s, 'Brigands and Breadknives')).toEqual({ format: 'paper', source: 'manual' })
  })
  it('a set format stays; an unset one is filled', async () => {
    const s = store()
    const a = addBook(s.db, { title: 'Brigands and Breadknives' }, AT)!
    s.db.prepare("UPDATE books SET format = 'audio' WHERE id = ?").run(a.id)
    await ingestPhotos(s, ai(page({ screenshot: true })), [P(1)], undefined, AT)
    expect(fmt(s, 'Brigands and Breadknives')).toMatchObject({ format: 'audio' })
    const b = addBook(s.db, { title: 'Baited' }, AT)!
    await ingestPhotos(s, ai(page({ title: 'Baited', author: null, screenshot: true })), [P(2)], undefined, AT)
    expect(fmt(s, 'Baited')).toMatchObject({ format: 'kindle', source: 'manual' })
    expect(b.id).toBeGreaterThan(0)
  })
  it('normalizeBookPage keeps screenshot only when true', () => {
    expect(normalizeBookPage({ note: 'x', screenshot: true })!.screenshot).toBe(true)
    expect(normalizeBookPage({ note: 'x' })!.screenshot).toBe(false)
  })
})
