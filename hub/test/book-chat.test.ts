import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { ingestText, removeEntry } from '../src/ingest.js'
import { ANSWER_PROMPT, normalizeActions, type Action } from '../src/ai.js'
import { addBook, setBookStatus } from '../src/books.js'
import { addFact, addNote, bookMemory, setPlace } from '../src/bookMemory.js'
import { fakeAi } from './fakes.js'

const AT = '2026-11-06T10:00:00.000Z'
const mk = () => { const s = createStore(openDb(':memory:')); return { s, db: s.db } }
const place = (db: ReturnType<typeof mk>['db'], id: number, chapter: number, at = AT) => setPlace(db, id, { chapter, page: null, pct: null, source: 'photo' }, at)
const say = (s: ReturnType<typeof mk>['s'], a: Action, over = {}) => ingestText(s, fakeAi({ actions: [a] , ...over }), 'x', AT, null, { allowStack: true })

describe('book_place undo and bounds', () => {
  it('Undo of a chat place restores the previous place exactly', async () => {
    const { s, db } = mk()
    const b = addBook(db, { title: 'Dune' }, AT)!
    place(db, b.id, 3, '2026-11-01T10:00:00.000Z')
    const before = db.prepare('SELECT pos_chapter, pos_page, pos_pct, pos_at, pos_source FROM books WHERE id = ?').get(b.id)
    const r = await say(s, { type: 'book_place', title: 'Dune', chapter: 9, page: 40 })
    const key = r.entryKeys.find((k) => k.startsWith('book:'))!
    expect(key).toBeTruthy()
    expect(bookMemory(db, b.id)!.place).toMatchObject({ chapter: 9, page: 40 })
    expect(removeEntry(s, key, AT)).toBe(true)
    expect(db.prepare('SELECT pos_chapter, pos_page, pos_pct, pos_at, pos_source FROM books WHERE id = ?').get(b.id)).toEqual(before)
  })

  it('an out-of-range chapter never reaches the place', async () => {
    const { s, db } = mk()
    const b = addBook(db, { title: 'Dune' }, AT)!
    place(db, b.id, 3, '2026-11-01T10:00:00.000Z')
    const r = await say(s, { type: 'book_place', title: 'Dune', chapter: 100000000, page: 5 })
    expect(r.reply).toContain('Which chapter?')
    expect(bookMemory(db, b.id)!.place).toMatchObject({ chapter: 3, page: null })
    expect(normalizeActions([{ type: 'book_place', title: null, chapter: 9999, page: null }], new Set())).toEqual([])
  })
})

describe('round 2: partial place and undo', () => {
  it('a chapter-only place in the same chapter keeps the known page, so later pages stay hidden', async () => {
    const { s, db } = mk()
    const b = addBook(db, { title: 'Dune' }, AT)!
    setPlace(db, b.id, { chapter: 5, page: 80, pct: null, source: 'photo' }, '2026-11-01T10:00:00.000Z')
    addNote(db, b.id, { chapter: 5, page: 140, note: 'later page', source: 'photo' }, AT)
    await say(s, { type: 'book_place', title: 'Dune', chapter: 5, page: null })
    const m = bookMemory(db, b.id)!
    expect(m.place.page).toBe(80)
    expect(m.notes).toEqual([])
  })

  it('a chat place with no chapter asks and changes nothing', async () => {
    const { s, db } = mk()
    const b = addBook(db, { title: 'Dune' }, AT)!
    place(db, b.id, 3, '2026-11-01T10:00:00.000Z')
    const r = await say(s, { type: 'book_place', title: 'Dune', chapter: null, page: 140 })
    expect(r.reply).toContain('Which chapter?')
    expect(r.entryKeys).toEqual([])
    expect(bookMemory(db, b.id)!.place).toMatchObject({ chapter: 3, page: null })
  })

  it('undoing an older place action leaves a newer place and its hidden ch18 note alone', async () => {
    const { s, db } = mk()
    const b = addBook(db, { title: 'Dune' }, AT)!
    addNote(db, b.id, { chapter: 20, page: null, note: 'twenty', source: 'photo' }, AT)
    addNote(db, b.id, { chapter: 18, page: null, note: 'eighteen', source: 'photo' }, AT)
    const say2 = (chapter: number, at: string) => ingestText(s, fakeAi({ actions: [{ type: 'book_place', title: 'Dune', chapter, page: null }] }), 'x', at, null, { allowStack: true })
    const r5 = await say2(5, '2026-11-06T10:01:00.000Z')
    await say2(6, '2026-11-06T10:02:00.000Z')
    expect(removeEntry(s, r5.entryKeys.find((k) => k.startsWith('book:'))!, AT)).toBe(true)
    const m = bookMemory(db, b.id)!
    expect(m.place.chapter).toBe(6)
    expect(m.notes.map((n) => n.note)).not.toContain('eighteen')
  })

  it('undo of a chat place on a want book puts the status and place back', async () => {
    const { s, db } = mk()
    const b = addBook(db, { title: 'Dune' }, AT)!
    setBookStatus(db, b.id, 'want')
    expect(db.prepare('SELECT status FROM books WHERE id = ?').get(b.id)).toEqual({ status: 'want' })
    const r = await say(s, { type: 'book_place', title: 'Dune', chapter: 5, page: null })
    expect(db.prepare('SELECT status FROM books WHERE id = ?').get(b.id)).toEqual({ status: 'reading' })
    removeEntry(s, r.entryKeys.find((k) => k.startsWith('book:'))!, AT)
    expect(db.prepare('SELECT status, pos_chapter FROM books WHERE id = ?').get(b.id)).toEqual({ status: 'want', pos_chapter: null })
  })
})

describe('book_place', () => {
  it('sets the place', async () => {
    const { s, db } = mk()
    const b = addBook(db, { title: 'Brigands and Breadknives' }, AT)!
    const r = await say(s, { type: 'book_place', title: 'brigands', chapter: 12, page: null })
    expect(r.reply).toContain("Brigands and Breadknives: you're on ch 12.")
    expect(bookMemory(db, b.id)!.place).toMatchObject({ chapter: 12, source: 'chat' })
  })

  it('with no title uses the newest reading book', async () => {
    const { s, db } = mk()
    const a = addBook(db, { title: 'Dune' }, AT)!, b = addBook(db, { title: 'Emma' }, AT)!
    place(db, a.id, 3, '2026-11-01T10:00:00.000Z'); place(db, b.id, 4, '2026-11-05T10:00:00.000Z')
    const r = await say(s, { type: 'book_place', title: null, chapter: 7, page: 140 })
    expect(r.reply).toContain("Emma: you're on ch 7 p 140.")
    expect(bookMemory(db, a.id)!.place.chapter).toBe(3)
  })

  it('asks which book when none matches', async () => {
    const { s } = mk()
    expect((await say(s, { type: 'book_place', title: null, chapter: 7, page: null })).reply).toContain('Which book?')
  })

  it('a forwarded message does not move his place', async () => {
    const { s, db } = mk()
    const b = addBook(db, { title: 'Dune' }, AT)!
    await ingestText(s, fakeAi({ actions: [{ type: 'book_place', title: 'Dune', chapter: 9, page: null }] }), 'x', AT, null, { allowStack: true, forwarded: true })
    expect(bookMemory(db, b.id)!.place.chapter).toBeNull()
  })

  it('normalizeActions keeps a usable place and drops one with nothing to set', () => {
    const out = normalizeActions({ actions: [{ type: 'book_place', title: ' Dune ', chapter: 12, page: null }, { type: 'book_place', title: 'Dune', chapter: null, page: null }, { type: 'book_place', title: 'Dune', chapter: 2.5, page: 'x' }] }, new Set())
    expect(out).toEqual([{ type: 'book_place', title: 'Dune', chapter: 12, page: null }])
  })
})

describe('questions are answered from what he has read', () => {
  it('context.books leaves out facts past his place', async () => {
    const { s, db } = mk()
    const b = addBook(db, { title: 'Brigands and Breadknives' }, AT)!
    place(db, b.id, 11)
    addFact(db, b.id, { name: 'Pell', chapter: 9, page: 1, fact: 'Owns the shop', look: null }, AT)
    addFact(db, b.id, { name: 'Pell', chapter: 20, page: 1, fact: 'Betrays everyone', look: null }, AT)
    addNote(db, b.id, { chapter: 9, page: null, note: 'Fern reaches the shop', source: 'photo' }, AT)
    addNote(db, b.id, { chapter: 20, page: null, note: 'The vault explodes', source: 'photo' }, AT)
    let seen = ''
    const ai = fakeAi({ actions: [{ type: 'question', text: 'who is Pell?' }], answer: async (i) => { seen = i.context; return { answer: 'ok', proposals: [] } as never } })
    await ingestText(s, ai, 'who is Pell?', AT, null, { allowStack: true })
    expect(seen).toContain('Owns the shop')
    expect(seen).not.toContain('Betrays everyone')
    expect(seen).not.toContain('The vault explodes')
    expect(JSON.parse(seen).books[0]).toMatchObject({ title: 'Brigands and Breadknives', place: 'ch 11' })
  })

  it('context.books is left out when nothing is being read', async () => {
    const { s } = mk()
    let seen = ''
    const ai = fakeAi({ actions: [{ type: 'question', text: 'hi' }], answer: async (i) => { seen = i.context; return { answer: 'ok', proposals: [] } as never } })
    await ingestText(s, ai, 'hi', AT, null, { allowStack: true })
    expect(JSON.parse(seen)).not.toHaveProperty('books')
  })

  it('prompt carries the not-read-yet rule', () => {
    expect(ANSWER_PROMPT).toContain("That's not in what you've read yet.")
  })
})

describe('round 4: finished books answerable', () => {
  it('a read book with a note is in context.books; one without a note is not', async () => {
    const { s, db } = mk()
    const d = addBook(db, { title: 'Dune' }, AT)!
    place(db, d.id, 12)
    addNote(db, d.id, { chapter: 3, page: null, note: 'Paul leaves Caladan', source: 'photo' }, AT)
    setBookStatus(db, d.id, 'read')
    addBook(db, { title: 'Empty' }, AT)
    let seen = ''
    const ai = fakeAi({ actions: [{ type: 'question', text: 'q' }], answer: async (i) => { seen = i.context; return { answer: 'ok', proposals: [] } as never } })
    await ingestText(s, ai, 'q', AT, null, { allowStack: true })
    expect(JSON.parse(seen).books.map((b: { title: string }) => b.title)).toEqual(['Dune'])
  })
})

import { TALK_PROMPT } from '../src/ai.js'
it('Talk prompt carries the not-read-yet rule', () => {
  expect(TALK_PROMPT).toContain("That's not in what you've read yet.")
})
