import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { addBook } from '../src/books.js'
import { addFact, addNote, bookMemory, chapterNum, findBook, pageNum, setPlace } from '../src/bookMemory.js'

const T0 = '2026-11-06T10:00:00.000Z'
function setup() {
  const db = openDb(':memory:')
  const book = addBook(db, { title: 'Brigands and Breadknives', author: 'Travis Baldree' }, T0)!
  return { db, id: book.id }
}
const place = (chapter: number | null, page: number | null = null) => ({ chapter, page, pct: null, source: 'photo' as const })

describe('book memory', () => {
  it('photo facts at the current page are visible', () => {
    const { db, id } = setup()
    setPlace(db, id, place(11, 79), T0)
    addFact(db, id, { name: 'Pell', chapter: 11, page: 79, fact: 'Owns the shop', look: null }, T0)
    expect(bookMemory(db, id)!.characters[0].name).toBe('Pell')
  })

  it('a later page in the same chapter is hidden', () => {
    const { db, id } = setup()
    setPlace(db, id, place(11, 79), T0)
    addFact(db, id, { name: 'Pell', chapter: 11, page: 85, fact: 'Leaves', look: null }, T0)
    expect(bookMemory(db, id)!.characters).toEqual([])
  })

  it('place moving back hides later facts without deleting them', () => {
    const { db, id } = setup()
    setPlace(db, id, place(11, 79), T0)
    addFact(db, id, { name: 'Pell', chapter: 3, page: 10, fact: 'Early fact', look: null }, T0)
    addFact(db, id, { name: 'Pell', chapter: 11, page: 70, fact: 'Late fact', look: null }, T0)
    setPlace(db, id, place(5, null), '2026-11-06T11:00:00.000Z')
    expect(bookMemory(db, id)!.characters[0].facts).toEqual(['Early fact'])
    expect((db.prepare('SELECT count(*) AS n FROM book_character_facts').get() as { n: number }).n).toBe(2)
  })

  it('web notes need a chapter below the place', () => {
    const { db, id } = setup()
    setPlace(db, id, place(11, 79), T0)
    addNote(db, id, { chapter: 11, page: null, note: 'web 11', source: 'web' }, T0)
    addNote(db, id, { chapter: 10, page: null, note: 'web 10', source: 'web' }, T0)
    expect(bookMemory(db, id)!.notes.map((n) => n.note)).toEqual(['web 10'])
  })

  it('no chapter in place shows nothing at all (fail closed)', () => {
    const { db, id } = setup()
    setPlace(db, id, place(null, 40), T0)
    addNote(db, id, { chapter: 2, page: 5, note: 'photo 2', source: 'photo' }, T0)
    addNote(db, id, { chapter: 1, page: null, note: 'web 1', source: 'web' }, T0)
    addFact(db, id, { name: 'Fern', chapter: 1, page: 1, fact: 'a', look: null }, T0)
    const m = bookMemory(db, id)!
    expect(m.notes).toEqual([])
    expect(m.characters).toEqual([])
  })

  it('a note past his page in the same chapter is hidden: photo notes keep their own page', () => {
    const { db, id } = setup()
    setPlace(db, id, place(5, 90), T0)
    addNote(db, id, { chapter: 5, page: 90, note: 'at 90', source: 'photo' }, T0)
    addNote(db, id, { chapter: 5, page: 140, note: 'at 140', source: 'photo' }, T0)
    expect(bookMemory(db, id)!.notes.map((n) => n.note)).toEqual(['at 90'])
  })

  it('look comes from the newest VISIBLE fact, so a later look stays hidden', () => {
    const { db, id } = setup()
    addFact(db, id, { name: 'Fern', chapter: 3, page: 1, fact: 'a', look: 'short' }, T0)
    addFact(db, id, { name: 'Fern', chapter: 9, page: 1, fact: 'b', look: 'scarred' }, T0)
    setPlace(db, id, place(5, 1), T0)
    expect(bookMemory(db, id)!.characters[0].look).toBe('short')
    setPlace(db, id, place(9, 5), '2026-11-06T11:00:00.000Z')
    expect(bookMemory(db, id)!.characters[0].look).toBe('scarred')
  })

  it('chapterNum and pageNum bound what becomes a place', () => {
    expect([chapterNum(1), chapterNum(500), chapterNum(501), chapterNum(0), chapterNum(2.5), chapterNum('3'), chapterNum(100000000)]).toEqual([1, 500, null, null, null, null, null])
    expect([pageNum(5000), pageNum(5001), pageNum(-1), pageNum(null)]).toEqual([5000, null, null, null])
  })

  it('findBook: a stored title inside the query never matches; a query inside one title does; exact beats containment', () => {
    const { db, id } = setup()
    const dune = addBook(db, { title: 'Dune', author: null }, T0)!
    expect(findBook(db, 'Dune Messiah')).toBeNull()
    expect(findBook(db, 'Brigands')?.id).toBe(id)
    expect(findBook(db, 'Dune')?.id).toBe(dune.id)
    addBook(db, { title: 'Dune Messiah', author: null }, T0)
    addBook(db, { title: 'Children of Dune', author: null }, T0)
    expect(findBook(db, 'Dune')?.id).toBe(dune.id)
    expect(findBook(db, 'Messiah Dune')).toBeNull()
    expect(findBook(db, 'Brigands', { exact: true })).toBeNull()
  })

  it('findBook matches header spelling', () => {
    const { db, id } = setup()
    expect(findBook(db, 'BRIGANDS & BREADKNIVES')?.id).toBe(id)
    expect(findBook(db, 'Something Else')).toBeNull()
  })

  it('nextScene', () => {
    const { db, id } = setup()
    setPlace(db, id, place(11, 79), T0)
    for (const [name, chapter] of [['A', 9], ['B', 10], ['C', 11]] as const) addFact(db, id, { name, chapter, page: 1, fact: `${name} fact`, look: null }, T0)
    expect(bookMemory(db, id)!.nextScene).toEqual(['B', 'C'])
  })

  it('photo notes keep their own rows and web notes replace; look is replaced only by a non-null look', () => {
    const { db, id } = setup()
    setPlace(db, id, place(11, 79), T0)
    addNote(db, id, { chapter: 4, page: 30, note: 'one', source: 'photo' }, T0)
    addNote(db, id, { chapter: 4, page: 20, note: 'two', source: 'photo' }, T0)
    addNote(db, id, { chapter: 5, page: null, note: 'w1', source: 'web' }, T0)
    addNote(db, id, { chapter: 5, page: null, note: 'w2', source: 'web' }, T0)
    const notes = bookMemory(db, id)!.notes
    expect(notes.map((n) => n.note)).toEqual(['one', 'two', 'w2'])
    expect((db.prepare('SELECT page FROM book_notes WHERE note = ?').get('two') as { page: number }).page).toBe(20)
    addFact(db, id, { name: 'Fern', chapter: 4, page: 1, fact: 'a', look: 'tall' }, T0)
    addFact(db, id, { name: 'fern', chapter: 4, page: 2, fact: 'b', look: null }, T0)
    const c = bookMemory(db, id)!.characters
    expect(c).toHaveLength(1)
    expect(c[0]).toMatchObject({ look: 'tall', facts: ['a', 'b'], firstChapter: 4 })
  })

  it('setPlace sets reading unless read; newest wins', () => {
    const { db, id } = setup()
    setPlace(db, id, place(3, 1), '2026-11-06T12:00:00.000Z')
    expect(findBook(db, 'Brigands and Breadknives')!.status).toBe('reading')
    setPlace(db, id, place(2, 1), '2026-11-06T09:00:00.000Z')
    expect(bookMemory(db, id)!.place.chapter).toBe(3)
    db.prepare("UPDATE books SET status = 'read'").run()
    setPlace(db, id, place(4, 1), '2026-11-06T13:00:00.000Z')
    expect(findBook(db, 'Brigands and Breadknives')!.status).toBe('read')
  })
})

describe('findBook author', () => {
  it('same title by a different author is a different book; the same author matches', () => {
    const db = openDb(':memory:')
    const a = addBook(db, { title: 'Home', author: 'Toni Morrison' }, '2026-11-06T10:00:00.000Z')!
    expect(findBook(db, 'Home', { exact: true, author: 'Marilynne Robinson' })).toBeNull()
    expect(findBook(db, 'Home', { exact: true, author: 'Toni Morrison' })?.id).toBe(a.id)
  })
  it('series numbers written differently match, other books do not', () => {
    const db = openDb(':memory:')
    const at = '2026-11-06T10:00:00.000Z'
    const d13 = addBook(db, { title: 'Defiance of the Fall 13', author: 'TheFirstDefier, JF Brink' }, at)!
    const h11 = addBook(db, { title: 'He Who Fights with Monsters 11: A LitRPG Adventure', author: 'Shirtaloon, Travis Deverell' }, at)!
    const d10 = addBook(db, { title: 'Defiance of the Fall, Book 10', author: null }, at)!
    addBook(db, { title: 'Dune', author: null }, at)
    expect(findBook(db, 'Defiance of the Fall Book Thirteen', { exact: true, author: 'JF Brink' })?.id).toBe(d13.id)
    expect(findBook(db, 'He Who Fights With Monsters Book Eleven', { exact: true, author: 'Shirtaloon' })?.id).toBe(h11.id)
    expect(findBook(db, 'Defiance of the Fall 10', { exact: true })?.id).toBe(d10.id)
    expect(findBook(db, 'Defiance of the Fall Book Twelve', { exact: true })).toBeNull()
    expect(findBook(db, 'Dune: Part Two', { exact: true })).toBeNull()
  })
})

describe('round 4: unknown page is strict', () => {
  it('a chapter-only place hides pages in the current chapter that have a page number', () => {
    const db = openDb(':memory:')
    const id = addBook(db, { title: 'Dune' }, T0)!.id
    setPlace(db, id, { chapter: 20, page: null, pct: null, source: 'photo' }, T0)
    addNote(db, id, { chapter: 5, page: 140, note: 'p140', source: 'photo' }, T0)
    setPlace(db, id, { chapter: 5, page: null, pct: null, source: 'chat' }, '2026-11-06T11:00:00.000Z')
    expect(bookMemory(db, id)!.notes).toEqual([])
    addNote(db, id, { chapter: 5, page: null, note: 'no page', source: 'chat' }, T0)
    expect(bookMemory(db, id)!.notes.map((n) => n.note)).toEqual(['no page'])
  })

  it('his own correction (look_src james) shows as yours with his look, even when a page look is later', () => {
    const { db, id } = setup()
    setPlace(db, id, place(11, 79), T0)
    addFact(db, id, { name: 'Pell', chapter: 11, page: 70, fact: 'Owns the shop', look: 'a tall orc' }, T0)
    addFact(db, id, { name: 'Fern', chapter: 11, page: 70, fact: 'A rat', look: 'a rat' }, T0)
    expect(bookMemory(db, id)!.characters.map((c) => [c.name, c.yours, c.look])).toEqual([['Pell', false, 'a tall orc'], ['Fern', false, 'a rat']])
    db.prepare("UPDATE book_characters SET look = 'green goblin', look_src = 'james' WHERE name = 'Pell'").run()
    expect(bookMemory(db, id)!.characters.map((c) => [c.name, c.yours, c.look])).toEqual([['Pell', true, 'green goblin'], ['Fern', false, 'a rat']])
  })

  it('a corrected character first met in chapter 11 stays behind the chapter gate', () => {
    const { db, id } = setup()
    setPlace(db, id, place(11, 79), T0)
    addFact(db, id, { name: 'Pell', chapter: 11, page: 70, fact: 'Owns the shop', look: 'a tall orc' }, T0)
    db.prepare("UPDATE book_characters SET look = 'green goblin', look_src = 'james' WHERE name = 'Pell'").run()
    expect(bookMemory(db, id, { maxChapter: 1 })!.characters.map((c) => c.name)).not.toContain('Pell')
  })

  it('a comic-only character he corrected, with no chapter, stays out (his fix does not lift the chapter gate)', () => {
    const { db, id } = setup()
    setPlace(db, id, place(11, 79), T0)
    db.prepare("INSERT INTO book_characters (book_id, name, look, look_src, at) VALUES (?, 'Gub', 'a small goblin', 'james', ?)").run(id, T0)
    db.prepare("INSERT INTO book_characters (book_id, name, look, at) VALUES (?, 'Guess', 'a guess', ?)").run(id, T0)
    const gub = bookMemory(db, id)!.characters.filter((c) => c.name === 'Gub' || c.name === 'Guess')
    expect(gub).toEqual([])
  })
})

describe('personality', () => {
  const withFern = () => {
    const { db, id } = setup()
    setPlace(db, id, place(11, 79), T0)
    addFact(db, id, { name: 'Fern', chapter: 10, page: null, fact: 'a rat', look: null }, T0)
    return { db, id }
  }
  it('falls back to the description; the column wins and is marked as his', () => {
    const { db, id } = withFern()
    db.prepare("UPDATE book_characters SET description = 'shy', first_chapter = 10").run()
    expect(bookMemory(db, id)!.characters[0]).toMatchObject({ personality: 'shy', personalityYours: false })
    db.prepare("UPDATE book_characters SET personality = 'cocky'").run()
    expect(bookMemory(db, id)!.characters[0]).toMatchObject({ personality: 'cocky', personalityYours: true })
  })
  it('a description from a chapter he has not reached gives no personality', () => {
    const { db, id } = withFern()
    db.prepare("UPDATE book_characters SET description = 'a traitor', first_chapter = 20").run()
    expect(bookMemory(db, id)!.characters[0]).toMatchObject({ personality: null, personalityYours: false })
  })
})
