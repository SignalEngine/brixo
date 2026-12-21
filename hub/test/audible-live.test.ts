import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { addBook } from '../src/books.js'
import { bookMemory } from '../src/bookMemory.js'
import { audibleLiveTick, chapterNumber, pollListening, type AudibleApi } from '../src/audibleLive.js'

const AT = '2026-11-07T10:00:00.000Z'
const CHAPTERS = [
  { title: 'Opening Credits', start_offset_ms: 0, length_ms: 10_000 },
  { title: 'Prologue', start_offset_ms: 10_000, length_ms: 90_000 },
  { title: 'Chapter 1 - Hegemony', start_offset_ms: 100_000, length_ms: 100_000 },
  { chapters: [{ title: 'Chapter 2 - Nested', start_offset_ms: 200_000, length_ms: 100_000 }], title: 'Part', start_offset_ms: 200_000, length_ms: 100_000 },
  { title: 'Thank You', start_offset_ms: 300_000, length_ms: 5_000 },
  { title: 'End Credits', start_offset_ms: 305_000, length_ms: 5_000 },
]
const fake = (pos: Record<string, [number, string]>) => {
  const calls: string[] = []
  const api: AudibleApi = async (endpoint, params) => {
    calls.push(endpoint)
    if (endpoint.includes('lastpositions')) return { asin_last_position_heard_annots: params.asins.split(',').filter((a) => pos[a]).map((a) => ({ asin: a, last_position_heard: { position_ms: pos[a][0], last_updated: pos[a][1], status: 'Exists' } })) }
    if (endpoint.includes('/metadata')) return { content_metadata: { chapter_info: { runtime_length_ms: 310_000, chapters: CHAPTERS } } }
    throw new Error('unexpected ' + endpoint)
  }
  return { api, calls }
}
const mk = (status = 'want') => {
  const db = openDb(':memory:')
  const b = addBook(db, { title: 'Defiance 13', author: 'A' }, AT)!
  db.prepare("UPDATE books SET asin = 'A1', status = ?, format = 'audio' WHERE id = ?").run(status, b.id)
  return { db, id: b.id }
}

describe('live Audible position', () => {
  it('chapter numbers: Chapter N, Prologue = 0, credits null', () => {
    expect([chapterNumber('Chapter 12 - X'), chapterNumber('Prologue'), chapterNumber('End Credits'), chapterNumber('Thank You'), chapterNumber('Opening Credits')]).toEqual([12, 0, null, null, null])
  })
  it('reads spelled-out chapter numbers', () => {
    const n = (t: string) => chapterNumber(t)
    expect(['Chapter Two: Decision', 'Chapter Fourteen: Coffee', 'Chapter Twenty: Fish On', 'Chapter Twenty-One: Evolution', 'CHAPTER NINETY SIX', 'Chapter One Hundred', 'Chapter One Hundred and Four - X', 'Chapter Two Hundred Thirty-Five', 'Chapter Twenty\u2011One: X', 'Chapter One\u00a0Hundred and\u00a0Four'].map(n)).toEqual([2, 14, 20, 21, 96, 100, 104, 235, 21, 104])
    expect(['Chapter Twenty Eleven Years Later', 'Chapter One - Two Brothers', 'Chapter Onerous', 'Chapter Tense', 'Chapter: One', 'One', 'Chapter House'].map(n)).toEqual([20, 1, null, null, null, null, null])
  })
  it('rows saved without a number get one, and the place is corrected without un-pausing or re-dating the book', async () => {
    const { db, id } = mk('paused')
    const ins = db.prepare('INSERT INTO book_chapters (book_id, idx, n, title, start_ms, length_ms) VALUES (?, ?, ?, ?, ?, ?)')
    ;([['Opening Credits', null], ['Prologue', 0], ['Chapter One: Arrival', null], ['Chapter Two: Decision', null], ['End Credits', null]] as const).forEach(([t, n], i) => ins.run(id, i, n, t, i * 100_000, 100_000))
    db.prepare("INSERT INTO book_listens (book_id, at, position_ms, heard_at) VALUES (?, ?, 350000, '2026-11-07T09:00:00.000Z')").run(id, AT)
    db.prepare("UPDATE books SET pos_chapter = 0, pos_pct = 70, pos_at = '2026-11-01T00:00:00.000Z', pos_source = 'audible' WHERE id = ?").run(id)
    const { api, calls } = fake({ A1: [350_000, '2026-11-07 09:00:00.0'] })
    expect(await pollListening(db, api, AT)).toEqual([]) // an unchanged sample is not a new listen
    expect(db.prepare('SELECT status, pos_chapter, pos_at FROM books WHERE id = ?').get(id)).toEqual({ status: 'paused', pos_chapter: 2, pos_at: '2026-11-01T00:00:00.000Z' })
    expect(db.prepare('SELECT n FROM book_chapters ORDER BY idx').all().map((r) => r.n)).toEqual([null, 0, 1, 2, null])
    expect(calls.some((c) => c.includes('/metadata'))).toBe(false)
  })
  it('renumbering leaves a place from a photo or chat alone', async () => {
    const { db, id } = mk('read')
    db.prepare("INSERT INTO book_chapters (book_id, idx, n, title, start_ms, length_ms) VALUES (?, 0, NULL, 'Chapter Two: Decision', 0, 100000)").run(id)
    db.prepare("INSERT INTO book_listens (book_id, at, position_ms, heard_at) VALUES (?, ?, 5000, ?)").run(id, AT, AT)
    db.prepare("UPDATE books SET pos_chapter = 9, pos_at = ?, pos_source = 'photo' WHERE id = ?").run(AT, id)
    await pollListening(db, fake({}).api, AT)
    expect(db.prepare('SELECT n FROM book_chapters').get()).toEqual({ n: 2 })
    expect(bookMemory(db, id)!.place.chapter).toBe(9)
  })
  it('sets the exact chapter and percent, caches chapters once, stores the sample', async () => {
    const { db, id } = mk('reading')
    const { api, calls } = fake({ A1: [250_000, '2026-11-07 09:00:00.5'] })
    await pollListening(db, api, AT)
    expect(bookMemory(db, id)!.place).toMatchObject({ chapter: 2, source: 'audible' })
    expect(bookMemory(db, id)!.place.pct).toBeCloseTo((250_000 / 310_000) * 100, 3)
    expect(db.prepare('SELECT position_ms, heard_at FROM book_listens').all()).toEqual([{ position_ms: 250_000, heard_at: '2026-11-07T09:00:00.500Z' }])
    expect((db.prepare('SELECT count(*) AS n FROM book_chapters').get() as { n: number }).n).toBe(6)
    await pollListening(db, api, '2026-11-07T10:10:00.000Z') // same sample: no new row, no second chapter fetch
    expect(db.prepare('SELECT count(*) AS n FROM book_listens').get()).toEqual({ n: 1 })
    expect(calls.filter((c) => c.includes('/metadata')).length).toBe(1)
  })
  it('credits and prologue rows', async () => {
    const { db, id } = mk('reading')
    await pollListening(db, fake({ A1: [320_000, '2026-11-07 09:00:00.0'] }).api, AT) // End Credits -> last numbered chapter
    expect(bookMemory(db, id)!.place.chapter).toBe(2)
    await pollListening(db, fake({ A1: [50_000, '2026-11-07 09:30:00.0'] }).api, AT) // Prologue
    expect(bookMemory(db, id)!.place.chapter).toBe(0)
    await pollListening(db, fake({ A1: [5_000, '2026-11-07 09:40:00.0'] }).api, AT) // Opening Credits: before any chapter
    expect(bookMemory(db, id)!.place.chapter).toBeNull()
  })
  it('only a forward move flips a paused book to reading', async () => {
    const { db, id } = mk('paused')
    db.prepare("UPDATE books SET pos_chapter = 2, pos_pct = 80, pos_at = '2026-11-01T00:00:00.000Z', pos_source = 'audible' WHERE id = ?").run(id)
    await pollListening(db, fake({ A1: [150_000, '2026-11-07 09:00:00.0'] }).api, AT) // chapter 1: behind
    expect(db.prepare('SELECT status FROM books WHERE id = ?').get(id)).toEqual({ status: 'paused' })
    await pollListening(db, fake({ A1: [320_000, '2026-11-07 09:30:00.0'] }).api, AT) // chapter 2, 103% of the old 80: forward in pct
    expect(db.prepare('SELECT status FROM books WHERE id = ?').get(id)).toEqual({ status: 'reading' })
  })
  it('a sample is only processed once its chapters exist: a failed metadata call is retried at the same position', async () => {
    const { db, id } = mk('reading')
    const ok = fake({ A1: [250_000, '2026-11-07 09:00:00.5'] })
    let fail = true
    const api: AudibleApi = async (ep, params) => { if (ep.includes('/metadata') && fail) throw new Error('boom'); return ok.api(ep, params) }
    await pollListening(db, api, AT)
    expect(bookMemory(db, id)!.place.chapter).toBeNull()
    fail = false
    await pollListening(db, api, '2026-11-07T10:10:00.000Z')
    expect(bookMemory(db, id)!.place.chapter).toBe(2)
    expect(db.prepare('SELECT count(*) AS n FROM book_listens').get()).toEqual({ n: 1 })
  })
  it('a live sample beats an export-stamped place (export 49% at sync time, heard earlier in chapter 39)', async () => {
    const { db, id } = mk('reading')
    db.prepare("UPDATE books SET pos_pct = 49, pos_at = '2026-11-06T04:00:00.000Z', pos_source = 'audible' WHERE id = ?").run(id)
    const ch = Array.from({ length: 81 }, (_, i) => ({ title: `Chapter ${i + 1} - X`, start_offset_ms: i * 1_000_000, length_ms: 1_000_000 }))
    const api: AudibleApi = async (ep) => ep.includes('lastpositions')
      ? { asin_last_position_heard_annots: [{ asin: 'A1', last_position_heard: { position_ms: 38_500_000, last_updated: '2025-04-04 10:00:00.0' } }] }
      : { content_metadata: { chapter_info: { chapters: ch } } }
    await pollListening(db, api, '2026-11-07T10:00:00.000Z')
    expect(bookMemory(db, id)!.place.chapter).toBe(39)
  })
  it('a newer photo place still beats a live sample', async () => {
    const { db, id } = mk('reading')
    db.prepare("UPDATE books SET pos_chapter = 50, pos_at = '2026-11-07T08:00:00.000Z', pos_source = 'photo' WHERE id = ?").run(id)
    await pollListening(db, fake({ A1: [250_000, '2026-11-07 07:00:00.0'] }).api, AT)
    expect(bookMemory(db, id)!.place.chapter).toBe(50)
  })
  it('skips read books, and the tick waits 10 minutes and needs a login', async () => {
    const { db } = mk('read')
    const { api, calls } = fake({ A1: [1, '2026-11-07 09:00:00.0'] })
    expect(await audibleLiveTick(db, AT, api, () => true)).toEqual([])
    expect(calls).toEqual([])
    const m = mk('reading')
    const f = fake({ A1: [1, '2026-11-07 09:00:00.0'] })
    expect(await audibleLiveTick(m.db, AT, f.api, () => false)).toEqual([])
    expect(f.calls).toEqual([])
    expect((await audibleLiveTick(m.db, AT, f.api, () => true)).length).toBe(1)
    const n = f.calls.length
    await audibleLiveTick(m.db, '2026-11-07T10:05:00.000Z', f.api, () => true)
    expect(f.calls.length).toBe(n)
  })
})
