import { describe, it, expect } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { addBook } from '../src/books.js'
import { addNote, bookMemory, setPlace } from '../src/bookMemory.js'
import { fakeAi } from './fakes.js'

const AT = '2026-11-06T10:00:00.000Z'
function setup(over: Parameters<typeof fakeAi>[0] = {}) {
  const db = openDb(':memory:')
  const calls = { story: 0, web: 0 }
  const ai = fakeAi({
    storySoFar: async () => { calls.story++; return 'Fern met Pell.' },
    webRecaps: async () => { calls.web++; return [] },
    ...over,
  })
  const app = createApi(db, { ai })
  const book = addBook(db, { title: 'Brigands and Breadknives', author: 'Travis Baldree' }, AT)!
  const req = (method: string, path: string, body?: unknown) => app.request(path, { method, headers: { 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) })
  const at = (chapter: number | null) => setPlace(db, book.id, { chapter, page: null, pct: null, source: 'photo' }, AT)
  return { db, id: book.id, calls, req, at }
}

describe('book memory API round 2', () => {
  it('place with no chapter is 400', async () => {
    const t = setup()
    const r = await t.req('POST', `/api/books/${t.id}/place`, { page: 12 })
    expect(r.status).toBe(400)
    expect(await r.json()).toEqual({ error: 'Chapter must be 1-500' })
  })
})

describe('book memory API', () => {
  it('web fill drops chapters at or past his place', async () => {
    const t = setup({ webRecaps: async () => [{ chapter: 2, note: 'two' }, { chapter: 5, note: 'five' }, { chapter: 9, note: 'nine' }] })
    t.at(5)
    const r = await t.req('POST', `/api/books/${t.id}/web-fill`)
    expect(await r.json()).toEqual({ added: 1 })
    expect(t.db.prepare('SELECT chapter, source FROM book_notes').all()).toEqual([{ chapter: 2, source: 'web' }])
  })

  it('web fill only asks for chapters he has no note for, and clips to 300', async () => {
    let asked: number[] = []
    const t = setup({ webRecaps: async (i) => { asked = i.chapters; return [{ chapter: 3, note: 'x'.repeat(400) }] } })
    t.at(4)
    addNote(t.db, t.id, { chapter: 1, page: 1, note: 'have it', source: 'photo' }, AT)
    await t.req('POST', `/api/books/${t.id}/web-fill`)
    expect(asked).toEqual([2, 3])
    expect((t.db.prepare("SELECT note FROM book_notes WHERE source = 'web'").get() as { note: string }).note).toHaveLength(300)
  })

  it('web fill with nothing missing is added 0 and never calls the web', async () => {
    const t = setup()
    t.at(1)
    expect(await (await t.req('POST', `/api/books/${t.id}/web-fill`)).json()).toEqual({ added: 0 })
    expect(t.calls.web).toBe(0)
  })

  it('web fill with no chapter is 400', async () => {
    const t = setup()
    t.at(null)
    const r = await t.req('POST', `/api/books/${t.id}/web-fill`)
    expect(r.status).toBe(400)
    expect(await r.json()).toEqual({ error: 'Set which chapter you are on first' })
    expect(t.calls.web).toBe(0)
  })

  it('web fill failure with nothing else to try stores nothing and is 502, not "nothing found"', async () => {
    const t = setup({ webRecaps: async () => { throw new Error('boom') } })
    t.at(5)
    const r = await t.req('POST', `/api/books/${t.id}/web-fill`)
    expect(r.status).toBe(502)
    expect(await r.json()).toEqual({ error: 'Could not reach the web recaps' })
    expect(t.db.prepare('SELECT count(*) AS n FROM book_notes').get()).toEqual({ n: 0 })
  })

  it('memory caches storySoFar until the place moves', async () => {
    const t = setup()
    t.at(5)
    addNote(t.db, t.id, { chapter: 3, page: 1, note: 'a note', source: 'photo' }, AT)
    const a = await (await t.req('GET', `/api/books/${t.id}/memory`)).json()
    await t.req('GET', `/api/books/${t.id}/memory`)
    expect(a.storySoFar).toBe('Fern met Pell.')
    expect(a.place.chapter).toBe(5)
    expect(t.calls.story).toBe(1)
    const p = await t.req('POST', `/api/books/${t.id}/place`, { chapter: 6, page: 10 })
    expect((await p.json()).place).toMatchObject({ chapter: 6, page: 10, source: 'chat' })
    await t.req('GET', `/api/books/${t.id}/memory`)
    expect(t.calls.story).toBe(2)
  })

  it('storySoFar is null with no visible notes and never calls the model', async () => {
    const t = setup()
    t.at(5)
    expect((await (await t.req('GET', `/api/books/${t.id}/memory`)).json()).storySoFar).toBeNull()
    expect(t.calls.story).toBe(0)
  })

  it('story failure still returns the memory', async () => {
    const t = setup({ storySoFar: async () => { throw new Error('x') } })
    t.at(5)
    addNote(t.db, t.id, { chapter: 3, page: 1, note: 'a note', source: 'photo' }, AT)
    const r = await t.req('GET', `/api/books/${t.id}/memory`)
    expect(r.status).toBe(200)
    expect((await r.json()).storySoFar).toBeNull()
  })

  it('memory 404 for unknown book; place rejects junk', async () => {
    const t = setup()
    expect((await t.req('GET', '/api/books/999/memory')).status).toBe(404)
    expect((await t.req('POST', '/api/books/999/place', { chapter: 1 })).status).toBe(404)
    expect((await t.req('POST', `/api/books/${t.id}/place`, { chapter: 'x' })).status).toBe(400)
    expect((await t.req('POST', '/api/books/999/web-fill')).status).toBe(404)
    expect(bookMemory(t.db, t.id)!.place.chapter).toBeNull()
  })

  it('place with an out-of-range chapter is 400 and moves nothing', async () => {
    const t = setup()
    t.at(5)
    const r = await t.req('POST', `/api/books/${t.id}/place`, { chapter: 100000000, page: 1 })
    expect(r.status).toBe(400)
    expect(await r.json()).toEqual({ error: 'Chapter must be 1-500' })
    expect(bookMemory(t.db, t.id)!.place.chapter).toBe(5)
  })

  it('web fill never asks for more than 499 chapters', async () => {
    let asked: number[] = []
    const t = setup({ webRecaps: async (i) => { asked = i.chapters; return [] } })
    t.db.prepare('UPDATE books SET pos_chapter = 100000000, pos_at = ? WHERE id = ?').run(AT, t.id)
    await t.req('POST', `/api/books/${t.id}/web-fill`)
    expect(asked).toHaveLength(499)
  })

  it('a new photo note in an already-noted chapter at the same place regenerates storySoFar', async () => {
    const t = setup()
    t.at(5)
    addNote(t.db, t.id, { chapter: 3, page: 1, note: 'a note', source: 'photo' }, AT)
    await t.req('GET', `/api/books/${t.id}/memory`)
    expect(t.calls.story).toBe(1)
    addNote(t.db, t.id, { chapter: 3, page: 2, note: 'another', source: 'photo' }, AT)
    await t.req('GET', `/api/books/${t.id}/memory`)
    expect(t.calls.story).toBe(2)
  })

  it('storySoFar regenerates when a note is swapped for another of the same count, and when a note text changes length', async () => {
    const t = setup()
    t.at(5)
    addNote(t.db, t.id, { chapter: 3, page: 1, note: 'abcd', source: 'photo' }, AT)
    await t.req('GET', `/api/books/${t.id}/memory`)
    t.db.prepare('DELETE FROM book_notes').run()
    addNote(t.db, t.id, { chapter: 3, page: 1, note: 'wxyz', source: 'photo' }, AT) // same count, same length, new id
    await t.req('GET', `/api/books/${t.id}/memory`)
    expect(t.calls.story).toBe(2)
    addNote(t.db, t.id, { chapter: 2, page: null, note: 'web one', source: 'web' }, AT)
    await t.req('GET', `/api/books/${t.id}/memory`)
    addNote(t.db, t.id, { chapter: 2, page: null, note: 'web one, longer', source: 'web' }, AT) // same count, same ids, new text
    await t.req('GET', `/api/books/${t.id}/memory`)
    expect(t.calls.story).toBe(4)
  })
})

describe('round 4: story so far keeps web provenance', () => {
  it('passes fromWeb true for a web note and false for a photo note', async () => {
    let got: { fromWeb: boolean; note: string }[] = []
    const t = setup({ storySoFar: async (i) => { got = i.notes; return 'x' } })
    t.at(6)
    addNote(t.db, t.id, { chapter: 2, page: null, note: 'photo one', source: 'photo' }, AT)
    addNote(t.db, t.id, { chapter: 3, page: null, note: 'web one', source: 'web' }, AT)
    await t.req('GET', `/api/books/${t.id}/memory`)
    expect(got.map((n) => [n.note, n.fromWeb])).toEqual([['photo one', false], ['web one', true]])
  })
})

describe('R2: no "(from the web)" in the story so far', () => {
  it('research-only notes: fromWeb is false for all, partlyWeb false', async () => {
    let got: { fromWeb: boolean; note: string }[] = []
    const t = setup({ storySoFar: async (i) => { got = i.notes; return 'x' } })
    t.at(6)
    addNote(t.db, t.id, { chapter: 2, page: null, note: 'research one', source: 'research' }, AT)
    addNote(t.db, t.id, { chapter: 3, page: null, note: 'research two', source: 'research' }, AT)
    const m = await (await t.req('GET', `/api/books/${t.id}/memory`)).json()
    expect(got.map((n) => n.fromWeb)).toEqual([false, false])
    expect(m.partlyWeb).toBe(false)
  })
  it('a web note among the notes: partlyWeb true (also on the cached read)', async () => {
    const t = setup()
    t.at(6)
    addNote(t.db, t.id, { chapter: 2, page: null, note: 'photo one', source: 'photo' }, AT)
    addNote(t.db, t.id, { chapter: 3, page: null, note: 'web one', source: 'web' }, AT)
    expect((await (await t.req('GET', `/api/books/${t.id}/memory`)).json()).partlyWeb).toBe(true)
    expect((await (await t.req('GET', `/api/books/${t.id}/memory`)).json()).partlyWeb).toBe(true)
    expect(t.calls.story).toBe(1)
  })
  it('a cached story containing the old marker is regenerated on the next open', async () => {
    const t = setup()
    t.at(5)
    addNote(t.db, t.id, { chapter: 3, page: 1, note: 'a note', source: 'photo' }, AT)
    await t.req('GET', `/api/books/${t.id}/memory`)
    t.db.prepare('UPDATE books SET recap = ? WHERE id = ?').run('Fern met Pell (from the web).', t.id)
    const m = await (await t.req('GET', `/api/books/${t.id}/memory`)).json()
    expect(m.storySoFar).toBe('Fern met Pell.')
    expect(t.calls.story).toBe(2)
  })
  it('the story prompt no longer asks for a source marker', async () => {
    const { STORY_PROMPT } = await import('../src/ai.js')
    expect(STORY_PROMPT).not.toContain('(from the web)')
    expect(STORY_PROMPT).toMatch(/never .*source marker/i)
  })
})

