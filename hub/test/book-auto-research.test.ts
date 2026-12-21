import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { addBook } from '../src/books.js'
import { autoResearchTick, importResearch, markResearch, nextAutoResearch, wholeBookTask } from '../src/bookResearch.js'
import { createStore } from '../src/store.js'
import { openDb } from '../src/db.js'

const AT = '2026-11-24T10:00:00.000Z'
const status = (db: ReturnType<typeof openDb>, id: number, s: string) => db.prepare('UPDATE books SET status = ? WHERE id = ?').run(s, id)

describe('auto whole-book research on Reading', () => {
  it('picks a book once it is Reading, once, never an emailed one', () => {
    const db = openDb(':memory:')
    const b = addBook(db, { title: 'Flybot', author: 'Dennis E. Wells' }, AT)!
    expect(nextAutoResearch(db)).toBeNull() // still Not started
    status(db, b.id, 'reading')
    expect(nextAutoResearch(db)).toMatchObject({ id: b.id, title: 'Flybot' })
    markResearch(db, b.id, AT)
    expect(nextAutoResearch(db)).toBeNull()
    const mail = addBook(db, { title: 'Sent to me', author: null }, AT)!
    db.exec('PRAGMA foreign_keys = OFF')
    db.prepare('UPDATE books SET mail_id = 1 WHERE id = ?').run(mail.id)
    status(db, mail.id, 'reading')
    expect(nextAutoResearch(db)).toBeNull()
  })

  it('marks books he already started, or that have research, when the column arrives', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'autores-')), 'hub.db')
    const db = openDb(path)
    const started = addBook(db, { title: 'Old read', author: null }, AT)!, want = addBook(db, { title: 'Want', author: null }, AT)!, researched = addBook(db, { title: 'Pilot', author: null }, AT)!
    status(db, started.id, 'reading')
    db.prepare("INSERT INTO book_notes (book_id, chapter, title, note, source, at) VALUES (?, 1, NULL, 'x', 'research', ?)").run(researched.id, AT)
    db.exec('ALTER TABLE books DROP COLUMN research_at')
    db.close()
    const db2 = openDb(path)
    const r = (id: number) => (db2.prepare('SELECT research_at FROM books WHERE id = ?').get(id) as { research_at: string | null }).research_at
    expect(r(started.id)).not.toBeNull()
    expect(r(researched.id)).not.toBeNull()
    expect(r(want.id)).toBeNull()
    status(db2, want.id, 'reading')
    expect(nextAutoResearch(db2)?.id).toBe(want.id)
  })

  it('tells the session to use the Kindle step when the web is thin', () => {
    expect(wholeBookTask(1, 'Flybot', null)).toMatch(/fewer than half the chapters.*Kindle step in the lily-whole-book-research skill/)
  })

  it('filed research marks the book, so starting it later does not research again', () => {
    const db = openDb(':memory:')
    const b = addBook(db, { title: 'The Pilot', author: null }, AT)!
    importResearch(db, { bookId: b.id, title: 'The Pilot', chapters: [{ chapter: 1, summary: 's' }] }, AT)
    status(db, b.id, 'reading')
    expect(nextAutoResearch(db)).toBeNull()
  })

  it('tick: one start a day, a failed launch is retried the next day, a refused start retries', async () => {
    const store = createStore(openDb(':memory:'))
    const a = addBook(store.db, { title: 'A', author: null }, AT)!, b = addBook(store.db, { title: 'B', author: null }, AT)!
    status(store.db, a.id, 'reading'); status(store.db, b.id, 'reading')
    const texts: string[] = []
    let fail = false, refuse = true
    const start = (text: string) => {
      texts.push(text)
      if (refuse) return { reply: 'cap', entryKeys: [], launch: Promise.resolve() }
      const id = Number(store.db.prepare("INSERT INTO lily_sessions (name, pane, cwd, text, status, started_at) VALUES ('x', '', '/r', ?, 'starting', ?)").run(text, AT).lastInsertRowid)
      const launch = Promise.resolve().then(() => { store.db.prepare('UPDATE lily_sessions SET status = ? WHERE id = ?').run(fail ? 'failed' : 'running', id) })
      return { reply: '', entryKeys: [`session:${id}`], launch }
    }
    autoResearchTick(store, AT, start) // session cap refuses: nothing marked
    expect(nextAutoResearch(store.db)?.id).toBe(a.id)
    refuse = false; fail = true
    const r = autoResearchTick(store, AT, start)
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
    expect(nextAutoResearch(store.db)?.id).toBe(a.id) // launch failed: A is open again
    autoResearchTick(store, '2026-11-24T15:00:00.000Z', start) // same day: no second start
    expect(texts.length).toBe(2)
    fail = false
    autoResearchTick(store, '2026-11-25T10:00:00.000Z', start)
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
    expect(texts.length).toBe(3)
    expect(nextAutoResearch(store.db)?.id).toBe(b.id) // A started, B waits for tomorrow
    void r
  })
})
