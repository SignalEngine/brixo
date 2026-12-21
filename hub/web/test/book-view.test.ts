import { describe, it, expect } from 'vitest'
import { placeLine, chapterRows, chapterName, WEB_LABEL } from '../src/bookView'
import type { BookMemory, BookPlace } from '../src/types'

const place = (over: Partial<BookPlace> = {}): BookPlace => ({ chapter: null, page: null, pct: null, at: null, source: null, ...over })
const mem = (p: BookPlace, notes: BookMemory['notes']): BookMemory => ({
  book: { id: 1, title: 'T', author: null, mailId: null, status: 'reading', at: '2026-11-01T00:00:00.000Z', format: null, place: { chapter: null, page: null, pct: null, at: null }, cover: false, sortOrder: null },
  place: p, notes, characters: [], nextScene: [], storySoFar: null,
})

describe('placeLine', () => {
  it('chapter and page', () => expect(placeLine(place({ chapter: 11, page: 79 }))).toBe('Ch 11 · p 79'))
  it('chapter only', () => expect(placeLine(place({ chapter: 11 }))).toBe('Ch 11'))
  it('percent only', () => expect(placeLine(place({ pct: 42 }))).toBe('42% listened'))
  it('percent on a Kindle or paper book is read, not listened', () => {
    expect(placeLine(place({ pct: 23 }), 'kindle')).toBe('23% read')
    expect(placeLine(place({ pct: 23 }), null)).toBe('23% read')
  })
  it('nothing', () => expect(placeLine(place())).toBe('No place yet'))
})

describe('chapterRows', () => {
  const nt = (chapter: number, text: string, label: string, heading = chapterName(chapter)) => ({ kind: 'note', chapter, heading, text, label })
  it('notes at ch 2 and 5 (one web), place ch 8: gaps merged into ranges, newest chapter first', () => {
    const rows = chapterRows(mem(place({ chapter: 8 }), [
      { id: 1, chapter: 2, note: 'a', source: 'photo' },
      { id: 2, chapter: 5, note: 'b', source: 'web' },
    ]))
    expect(rows).toEqual([
      { kind: 'gap', from: 6, to: 7 },
      nt(5, 'b', WEB_LABEL),
      { kind: 'gap', from: 3, to: 4 },
      nt(2, 'a', 'your photo'),
      { kind: 'gap', from: 1, to: 1 },
    ])
  })
  it('chat notes are tagged you', () => {
    expect(chapterRows(mem(place({ chapter: 2 }), [{ id: 1, chapter: 1, note: 'x', source: 'chat' }]))).toEqual([nt(1, 'x', 'you')])
  })
  it('a prologue (chapter 0) comes last and is named Prologue', () => {
    expect(chapterRows(mem(place({ chapter: 2 }), [{ id: 1, chapter: 0, note: 'p', source: 'chat' }, { id: 2, chapter: 1, note: 'x', source: 'chat' }])).map((r) => r.kind === 'note' && r.chapter)).toEqual([1, 0])
    expect(chapterName(0)).toBe('Prologue'); expect(chapterName(3)).toBe('Ch 3')
  })
  it('no place chapter: notes only, no gaps, no crash', () => {
    expect(chapterRows(mem(place({ pct: 40 }), [{ id: 1, chapter: 3, note: 'a', source: 'photo' }]))).toEqual([nt(3, 'a', 'your photo')])
    expect(chapterRows(mem(place(), []))).toEqual([])
  })
  it('two notes for one chapter (web + research): one row, the research text', () => {
    const rows = chapterRows(mem(place({ chapter: 3 }), [
      { id: 1, chapter: 2, note: 'from web', source: 'web' },
      { id: 2, chapter: 2, note: 'from research', source: 'research' },
      { id: 3, chapter: 1, note: 'one', source: 'chat' },
    ]))
    expect(rows).toEqual([nt(2, 'from research', 'research'), nt(1, 'one', 'you')])
  })
  it('priority photo > chat > research > web; a tie keeps the later note', () => {
    const pick = (sources: ('photo' | 'chat' | 'research' | 'web')[]) =>
      (chapterRows(mem(place({ chapter: 2 }), sources.map((source, i) => ({ id: i + 1, chapter: 1, note: `${source}${i}`, source })))) as { text: string }[])[0].text
    expect(pick(['web', 'research', 'chat', 'photo', 'web'])).toBe('photo3')
    expect(pick(['photo', 'chat'])).toBe('photo0')
    expect(pick(['chat', 'research', 'web'])).toBe('chat0')
    expect(pick(['web', 'web'])).toBe('web1')
    expect(pick(['photo', 'photo'])).toBe('photo1')
  })
  it('heading adds the title only when it differs from the chapter name', () => {
    const rows = chapterRows(mem(place({ chapter: 3 }), [
      { id: 1, chapter: 0, note: 'p', source: 'chat', title: 'Prologue' },
      { id: 2, chapter: 1, note: 'x', source: 'research', title: 'The Gate' },
      { id: 3, chapter: 2, note: 'y', source: 'research', title: 'Ch 2' },
    ])) as { heading: string }[]
    expect(rows.map((r) => r.heading)).toEqual(['Ch 2', 'Ch 1 · The Gate', 'Prologue'])
  })
})

describe('sheetRows', () => {
  it('latest entry per kind per character, with history in chapter order', async () => {
    const { sheetRows } = await import('../src/bookView')
    const rows = sheetRows([
      { character: 'Zac', chapter: 31, kind: 'rank', text: 'Mid D-grade' },
      { character: 'Zac', chapter: 12, kind: 'rank', text: 'Early D-grade' },
      { character: 'Zac', chapter: 20, kind: 'skill', text: 'Cleave' },
      { character: 'Cain', chapter: 5, kind: 'class', text: 'Warlock' },
    ])
    expect(rows.map((r) => r.character)).toEqual(['Cain', 'Zac']) // in the order they first appear
    expect(rows[1].kinds.find((k) => k.kind === 'rank')).toEqual({ kind: 'rank', text: 'Mid D-grade', chapter: 31, history: [{ chapter: 12, text: 'Early D-grade' }, { chapter: 31, text: 'Mid D-grade' }] })
    expect(sheetRows(undefined)).toEqual([])
  })
})
