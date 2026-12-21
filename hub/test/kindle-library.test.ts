import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { ingestPhotos } from '../src/ingest.js'
import { normalizeKindleLibrary, type KindleItem } from '../src/ai.js'
import { addBook } from '../src/books.js'
import { fakeAi } from './fakes.js'

const AT = '2026-11-06T10:00:00.000Z'
const store = () => createStore(openDb(':memory:'))
const P = (n: number) => ({ jpeg: Buffer.from([n]), photoPath: `data/photos/${n}.jpg` })
const item = (title: string, o: Partial<KindleItem> = {}): KindleItem => ({ title, author: null, pct: null, flag: null, ...o })
const ai = (...shots: KindleItem[][]) => { let i = 0; return fakeAi({ understandPhoto: async () => ({ isFood: false, meal: null, description: null, kindleLibrary: shots[Math.min(i++, shots.length - 1)] }) }) }
const book = (s: ReturnType<typeof store>, t: string) => s.db.prepare('SELECT * FROM books WHERE title = ?').get(t) as any

describe('Kindle Library screenshot', () => {
  it('read flag -> read, percent -> reading with the percent, sample/new/none -> want; all kindle', async () => {
    const s = store()
    const r = await ingestPhotos(s, ai([
      item('Done Book', { author: 'A One', flag: 'read' }), item('Half Book', { pct: 42 }), item('Sample Book', { flag: 'sample' }),
      item('New Book', { flag: 'new' }), item('Plain Book'),
    ]), [P(1)], undefined, AT)
    expect(r.reply).toContain('Kindle: added 5, updated 0 (1 reading, 1 read).')
    expect(book(s, 'Done Book')).toMatchObject({ status: 'read', format: 'kindle', source: 'kindle', author: 'A One' })
    expect(book(s, 'Half Book')).toMatchObject({ status: 'reading', format: 'kindle', pos_pct: 42, pos_source: 'kindle' })
    for (const t of ['Sample Book', 'New Book', 'Plain Book']) expect(book(s, t)).toMatchObject({ status: 'want', format: 'kindle' })
  })

  it('an existing Audible copy is matched, not duplicated; its audio format and status are kept', async () => {
    const s = store()
    const a = addBook(s.db, { title: 'Baited', author: 'RR Haywood' }, AT)!
    s.db.prepare("UPDATE books SET source = 'audible', format = 'audio', status = 'reading' WHERE id = ?").run(a.id)
    const r = await ingestPhotos(s, ai([item('baited', { author: 'rr haywood', flag: 'sample' })]), [P(1)], undefined, AT)
    expect(s.db.prepare('SELECT count(*) AS n FROM books').get()).toEqual({ n: 1 })
    expect(book(s, 'Baited')).toMatchObject({ format: 'audio', status: 'reading' })
    expect(r.reply).toContain('Kindle: added 0, updated 1')
  })

  it('a matched book with no format gets kindle; a read flag upgrades it', async () => {
    const s = store()
    addBook(s.db, { title: 'Old One' }, AT)
    await ingestPhotos(s, ai([item('Old One', { flag: 'read' })]), [P(1)], undefined, AT)
    expect(book(s, 'Old One')).toMatchObject({ format: 'kindle', status: 'read' })
  })

  it('an unreadable cover is skipped and counted; the rest are added', async () => {
    const s = store()
    const r = await ingestPhotos(s, ai([item('Good One'), item(''), item('  '), item('Good Two')]), [P(1)], undefined, AT)
    expect(s.db.prepare('SELECT count(*) AS n FROM books').get()).toEqual({ n: 2 })
    expect(r.reply).toContain('Kindle: added 2, updated 0')
    expect(r.reply).toContain("Couldn't read 2 covers.")
  })

  it('an album dedupes by title across its photos', async () => {
    const s = store()
    const r = await ingestPhotos(s, ai([item('Shared'), item('Only One')], [item('SHARED'), item('Only Two')]), [P(1), P(2)], undefined, AT)
    expect(s.db.prepare('SELECT count(*) AS n FROM books').get()).toEqual({ n: 3 })
    expect(r.reply).toContain('added 3')
  })

  it('a book page and a library never both: library wins and nothing is stored as a page', async () => {
    const s = store()
    await ingestPhotos(s, ai([item('X')]), [P(1)], undefined, AT)
    expect(s.db.prepare('SELECT count(*) AS n FROM book_notes').get()).toEqual({ n: 0 })
  })

  it('does not move the place of a photo-placed book', async () => {
    const s = store()
    const a = addBook(s.db, { title: 'Paged' }, AT)!
    s.db.prepare("UPDATE books SET status='reading', pos_chapter=4, pos_page=60, pos_at=?, pos_source='photo' WHERE id=?").run(AT, a.id)
    await ingestPhotos(s, ai([item('Paged', { pct: 50 })]), [P(1)], undefined, '2026-11-06T11:00:00.000Z')
    expect(book(s, 'Paged')).toMatchObject({ pos_chapter: 4, pos_page: 60, pos_source: 'photo' })
  })

  it('normalizeKindleLibrary: caps at 30, bad pct/flag become null, non-array is null', () => {
    expect(normalizeKindleLibrary('x')).toBeNull()
    expect(normalizeKindleLibrary([])).toBeNull()
    const many = normalizeKindleLibrary(Array.from({ length: 40 }, (_, i) => ({ title: `T${i}` })))!
    expect(many).toHaveLength(30)
    expect(normalizeKindleLibrary([{ title: 'A', pct: 140, flag: 'bogus' }, { title: 'B', pct: 0, flag: 'READ' }])).toEqual([
      { title: 'A', author: null, pct: null, flag: null }, { title: 'B', author: null, pct: null, flag: 'read' },
    ])
  })
})
