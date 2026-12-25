import { describe, it, expect } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { addBook } from '../src/books.js'
import { fakeAi } from './fakes.js'
import type { createArt } from '../src/bookArt.js'

const AT = '2026-11-06T10:00:00.000Z'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
function setup(withArt = true) {
  const db = openDb(':memory:')
  const calls: string[] = []
  const art = {
    comic: (id: number, ch: number) => { calls.push(`comic ${id} ${ch}`); return 'Making a comic.' },
    redoPanel: (a: number, n: number) => { calls.push(`redo ${a} ${n}`); return 'Redrawing panel.' },
    panelFeedback: (a: number, n: number, t: string) => { calls.push(`feedback ${a} ${n} ${t}`); return 'Fixing panel.' },
    setStyle: (id: number, s: string) => { calls.push(`style ${id} ${s}`); return 'Style set.' },
    redraw: (id: number, n: string) => { calls.push(`redraw ${id} ${n}`); return 'Redrawing.' },
  } as unknown as ReturnType<typeof createArt>
  const app = createApi(db, { ai: fakeAi(), rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] }, ...(withArt ? { art } : {}) })
  const book = addBook(db, { title: 'Brigands and Breadknives', author: 'Travis Baldree' }, AT)!
  const OWNER = { 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' }
  const req = (method: string, path: string, body?: unknown, who: Record<string, string> = OWNER) => app.request(path, { method, headers: { 'content-type': 'application/json', ...who }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) })
  const dir = mkdtempSync(join(tmpdir(), 'artapi-'))
  const mkArt = (kind: 'comic' | 'scene', chapter: number, created: string) => {
    const id = Number(db.prepare("INSERT INTO book_art (book_id, kind, chapter, upto_page, style, status, created_at) VALUES (?, ?, ?, 79, 's', 'ready', ?)").run(book.id, kind, chapter, created).lastInsertRowid)
    const p = join(dir, `${id}.png`); writeFileSync(p, PNG)
    db.prepare("INSERT INTO book_panels (art_id, n, prompt, caption, bubbles, path, status) VALUES (?, 1, 'p', 'cap', ?, ?, 'ready')").run(id, JSON.stringify([{ who: 'Fern', text: 'hi' }]), p)
    db.prepare("INSERT INTO book_panels (art_id, n, prompt, caption, bubbles, path, status) VALUES (?, 2, 'p', 'cap2', '[]', NULL, 'failed')").run(id)
    return id
  }
  return { db, id: book.id, req, calls, mkArt, dir }
}

describe('book art API', () => {
  it('C1: the panel url carries the redraw time from the file name, so a redraw is a new url', async () => {
    const t = setup()
    const a = t.mkArt('comic', 10, '2026-11-06T09:00:00.000Z')
    const url = async () => ((await (await t.req('GET', `/api/books/${t.id}/art`)).json()) as any[])[0].panels[0].url
    t.db.prepare('UPDATE book_panels SET path = ? WHERE art_id = ? AND n = 1').run(join(t.dir, `${a}-1-1762500000000.jpg`), a)
    expect(await url()).toBe(`/api/art/${a}/panel/1?v=1762500000000`)
    t.db.prepare('UPDATE book_panels SET path = ? WHERE art_id = ? AND n = 1').run(join(t.dir, `${a}-1-1762500000001.jpg`), a)
    expect(await url()).toBe(`/api/art/${a}/panel/1?v=1762500000001`)
  })

  it('returns the Meanwhile notes of a comic, and [] for an older one', async () => {
    const t = setup()
    const a = t.mkArt('comic', 6, '2026-11-07T00:00:00Z'), b = t.mkArt('comic', 5, '2026-11-06T00:00:00Z')
    t.db.prepare('UPDATE book_art SET meanwhile = ? WHERE id = ?').run(JSON.stringify([{ ids: [5158], text: 'Orders.', reason: 'no room' }]), a)
    const list = await (await t.req('GET', `/api/books/${t.id}/art`)).json() as { id: number; meanwhile: unknown[] }[]
    expect(list.find((x) => x.id === a)!.meanwhile).toEqual([{ ids: [5158], text: 'Orders.', reason: 'no room' }])
    expect(list.find((x) => x.id === b)!.meanwhile).toEqual([])
  })

  it('lists art newest first with panel urls only when ready', async () => {
    const t = setup()
    const a = t.mkArt('comic', 10, '2026-11-06T09:00:00.000Z'), b = t.mkArt('scene', 11, '2026-11-06T10:00:00.000Z')
    const r = await t.req('GET', `/api/books/${t.id}/art`)
    expect(r.status).toBe(200)
    const list = await r.json() as any[]
    expect(list.map((x) => x.id)).toEqual([b, a])
    expect(list[0]).toMatchObject({ kind: 'scene', chapter: 11, uptoPage: 79, status: 'ready', createdAt: '2026-11-06T10:00:00.000Z' })
    expect(list[0].panels).toEqual([
      { n: 1, caption: 'cap', bubbles: [{ who: 'Fern', text: 'hi' }], status: 'ready', url: `/api/art/${b}/panel/1?v=0` },
      { n: 2, caption: 'cap2', bubbles: [], status: 'failed' },
    ])
  })

  it('serves .jpg panels as image/jpeg and .png as image/png', async () => {
    const t = setup()
    const a = t.mkArt('comic', 10, AT)
    const jpg = join(t.dir, 'x.jpg'); writeFileSync(jpg, PNG)
    t.db.prepare('UPDATE book_panels SET path = ? WHERE art_id = ? AND n = 1').run(jpg, a)
    expect((await t.req('GET', `/api/art/${a}/panel/1`)).headers.get('content-type')).toBe('image/png') // bytes win over the extension
    const real = join(t.dir, 'y.jpg'); writeFileSync(real, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))
    t.db.prepare('UPDATE book_panels SET path = ? WHERE art_id = ? AND n = 1').run(real, a)
    expect((await t.req('GET', `/api/art/${a}/panel/1`)).headers.get('content-type')).toBe('image/jpeg')
    const png = join(t.dir, 'x.png'); writeFileSync(png, PNG)
    t.db.prepare('UPDATE book_panels SET path = ? WHERE art_id = ? AND n = 1').run(png, a)
    expect((await t.req('GET', `/api/art/${a}/panel/1`)).headers.get('content-type')).toBe('image/png')
  })

  it('serves the png; bad, missing or foreign ids are 404 and never a path', async () => {
    const t = setup()
    const a = t.mkArt('comic', 10, AT)
    const ok = await t.req('GET', `/api/art/${a}/panel/1`)
    expect(ok.status).toBe(200)
    expect(ok.headers.get('content-type')).toBe('image/png')
    expect(Buffer.from(await ok.arrayBuffer()).equals(PNG)).toBe(true)
    for (const p of ['/api/art/999/panel/1', `/api/art/${a}/panel/2`, `/api/art/${a}/panel/9`, '/api/art/abc/panel/1', `/api/art/${a}/panel/..%2F..%2Fetc%2Fpasswd`, '/api/art/..%2F..%2Fetc/panel/1', `/api/art/${a}/panel/1.5`]) {
      expect((await t.req('GET', p)).status, p).toBe(404)
    }
  })

  it('a ready row whose file is gone is 404', async () => {
    const t = setup()
    const a = t.mkArt('comic', 10, AT)
    t.db.prepare('UPDATE book_panels SET path = ? WHERE art_id = ? AND n = 1').run(join(t.dir, 'missing.png'), a)
    expect((await t.req('GET', `/api/art/${a}/panel/1`)).status).toBe(404)
  })

  it('comic: 202 with the reply; bad chapter 400; no art 503; unknown book 404', async () => {
    const t = setup()
    const r = await t.req('POST', `/api/books/${t.id}/comic`, { chapter: 11 })
    expect(r.status).toBe(202)
    expect(await r.json()).toEqual({ reply: 'Making a comic.' })
    expect(t.calls).toEqual([`comic ${t.id} 11`])
    expect((await t.req('POST', `/api/books/${t.id}/comic`, { chapter: 0 })).status).toBe(400)
    expect((await t.req('POST', `/api/books/${t.id}/comic`, { chapter: 'abc' })).status).toBe(400)
    expect((await t.req('POST', '/api/books/999/comic', { chapter: 2 })).status).toBe(404)
    expect((await setup(false).req('POST', '/api/books/1/comic', { chapter: 2 })).status).toBe(503)
  })

  it('redo returns 202; a missing panel is 404', async () => {
    const t = setup()
    const a = t.mkArt('comic', 10, AT)
    const r = await t.req('POST', `/api/art/${a}/panel/1/redo`)
    expect(r.status).toBe(202)
    expect(await r.json()).toEqual({ reply: 'Redrawing panel.' })
    expect(t.calls).toEqual([`redo ${a} 1`])
    expect((await t.req('POST', `/api/art/${a}/panel/7/redo`)).status).toBe(404)
  })

  it('style needs 1-80 chars; redraw needs a name and returns 202', async () => {
    const t = setup()
    const s = await t.req('POST', `/api/books/${t.id}/style`, { style: 'manga' })
    expect(s.status).toBe(200)
    expect(await s.json()).toEqual({ reply: 'Style set.' })
    expect((await t.req('POST', `/api/books/${t.id}/style`, { style: '' })).status).toBe(400)
    expect((await t.req('POST', `/api/books/${t.id}/style`, { style: 'x'.repeat(81) })).status).toBe(400)
    const d = await t.req('POST', `/api/books/${t.id}/redraw`, { name: 'Fern' })
    expect(d.status).toBe(202)
    expect((await t.req('POST', `/api/books/${t.id}/redraw`, {})).status).toBe(400)
    expect(t.calls).toEqual([`style ${t.id} manga`, `redraw ${t.id} Fern`])
  })

  it('every art POST is owner-only: a non-owner gets 403 and nothing is queued', async () => {
    const t = setup()
    const a = t.mkArt('comic', 10, AT)
    const tv = { 'tailscale-user-login': 'tv@github', 'x-forwarded-for': '100.9.9.9' }
    for (const [p, b] of [[`/api/books/${t.id}/comic`, { chapter: 11 }], [`/api/art/${a}/panel/1/redo`, {}], [`/api/books/${t.id}/style`, { style: 'manga' }], [`/api/books/${t.id}/redraw`, { name: 'Fern' }]] as const) {
      const r = await t.req('POST', p, b, tv)
      expect(r.status, p).toBe(403)
      expect(await r.json()).toEqual({ error: 'Hub only works from your own phone or PC.' })
      expect((await t.req('POST', p, b, {})).status, p).toBe(403)
    }
    expect(t.calls).toEqual([])
    expect((await t.req('GET', `/api/books/${t.id}/art`, undefined, tv)).status).toBe(403) // reads are owner-only too since the global gate
  })

  describe('panel feedback and art notes', () => {
    const STRANGER = { 'tailscale-user-login': 'x@y', 'x-forwarded-for': '100.9.9.9' }
    it('feedback: 202 with the reply for the owner, text trimmed', async () => {
      const t = setup(); const a = t.mkArt('comic', 11, '2026-11-06T10:00:00.000Z')
      const r = await t.req('POST', `/api/art/${a}/panel/1/feedback`, { text: '  Pell is a goblin ' })
      expect([r.status, await r.json()]).toEqual([202, { reply: 'Fixing panel.' }])
      expect(t.calls).toEqual([`feedback ${a} 1 Pell is a goblin`])
    })
    it('feedback: 400 on empty, blank or over 500; 403 for a non-owner; 404 unknown panel; 503 without art', async () => {
      const t = setup(); const a = t.mkArt('comic', 11, '2026-11-06T10:00:00.000Z')
      for (const text of ['', '   ', 'x'.repeat(501), 5, undefined]) expect((await t.req('POST', `/api/art/${a}/panel/1/feedback`, { text })).status).toBe(400)
      expect((await t.req('POST', `/api/art/${a}/panel/1/feedback`, { text: 'x'.repeat(500) })).status).toBe(202)
      expect((await t.req('POST', `/api/art/${a}/panel/1/feedback`, { text: 'x' }, STRANGER)).status).toBe(403)
      expect((await t.req('POST', `/api/art/${a}/panel/9/feedback`, { text: 'x' })).status).toBe(404)
      expect((await t.req('POST', `/api/art/999/panel/1/feedback`, { text: 'x' })).status).toBe(404)
      const n = setup(false); const b = n.mkArt('comic', 11, '2026-11-06T10:00:00.000Z')
      expect((await n.req('POST', `/api/art/${b}/panel/1/feedback`, { text: 'x' })).status).toBe(503)
    })
    it('art-notes: list newest first, 404 for an unknown book; delete only removes that book\'s note, owner only', async () => {
      const t = setup()
      const other = addBook(t.db, { title: 'Other', author: null }, AT)!
      const ins = (book: number, note: string) => Number(t.db.prepare('INSERT INTO book_art_notes (book_id, at, note) VALUES (?, ?, ?)').run(book, AT, note).lastInsertRowid)
      const a = ins(t.id, 'less gloomy'), b = ins(t.id, 'cartoony'), o = ins(other.id, 'other')
      expect(await (await t.req('GET', `/api/books/${t.id}/art-notes`)).json()).toEqual([{ id: b, note: 'cartoony', at: AT }, { id: a, note: 'less gloomy', at: AT }])
      expect((await t.req('GET', '/api/books/9999/art-notes')).status).toBe(404)
      expect((await t.req('DELETE', `/api/books/${t.id}/art-notes/${o}`)).status).toBe(404) // another book's note
      expect((await t.req('DELETE', `/api/books/${t.id}/art-notes/${a}`, undefined, STRANGER)).status).toBe(403)
      expect((await t.req('DELETE', `/api/books/${t.id}/art-notes/${a}`)).status).toBe(200)
      expect(t.db.prepare('SELECT id FROM book_art_notes ORDER BY id').all()).toEqual([{ id: b }, { id: o }])
    })
    it('deleting a note marks this book\'s portraits for a new drawing by the next comic, never another book\'s', async () => {
      const t = setup()
      const other = addBook(t.db, { title: 'Other', author: null }, AT)!
      const ch = (book: number, name: string) => Number(t.db.prepare('INSERT INTO book_characters (book_id, name, at) VALUES (?, ?, ?)').run(book, name, AT).lastInsertRowid)
      const mine = ch(t.id, 'Pell'), theirs = ch(other.id, 'Bob')
      for (const c of [mine, theirs]) t.db.prepare("INSERT INTO book_character_refs (character_id, style, path, made_at, v) VALUES (?, 's', '/x.png', ?, 2)").run(c, AT)
      const note = Number(t.db.prepare('INSERT INTO book_art_notes (book_id, at, note) VALUES (?, ?, ?)').run(t.id, AT, 'make everyone blue').lastInsertRowid)
      expect((await t.req('DELETE', `/api/books/${t.id}/art-notes/${note}`)).status).toBe(200)
      expect(t.db.prepare('SELECT character_id, v FROM book_character_refs ORDER BY character_id').all()).toEqual([{ character_id: mine, v: 3 }, { character_id: theirs, v: 2 }])
    })
  })
})

describe('page picture after a snap', () => {
  const setup2 = () => {
    const db = openDb(':memory:')
    const calls: string[] = []
    const art = { scene: (id: number, note: string, ch: number, pg: number | null) => { calls.push(`scene ${id} ${note} ${ch} ${pg}`); return 'Drawing that page…' } } as unknown as ReturnType<typeof createArt>
    const app = createApi(db, { ai: fakeAi(), rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] }, art })
    const book = addBook(db, { title: 'Brigands and Breadknives', author: 'Travis Baldree' }, AT)!
    const req = (who: Record<string, string> = { 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' }) => app.request(`/api/books/${book.id}/page-picture`, { method: 'POST', headers: { 'content-type': 'application/json', ...who }, body: '{}' })
    return { db, id: book.id, calls, req }
  }
  it('draws the newest photographed page, not a newer web note', async () => {
    const t = setup2()
    t.db.prepare("INSERT INTO book_notes (book_id, chapter, page, note, source, at) VALUES (?, 3, 40, 'old page', 'photo', ?), (?, 4, 52, 'Fern at the inn', 'photo', ?), (?, 1, NULL, 'web summary', 'web', ?)").run(t.id, AT, t.id, AT, t.id, AT)
    const r = await t.req()
    expect(r.status).toBe(202)
    expect(t.calls).toEqual([expect.stringMatching(/^scene \d+ Fern at the inn 4 /)])
  })
  it('no photographed page yet -> asks for a snap, draws nothing', async () => {
    const t = setup2()
    expect(await (await t.req()).json()).toEqual({ reply: 'Snap a page first.' })
    expect(t.calls).toEqual([])
  })
  it('not the owner -> 403', async () => {
    const t = setup2()
    expect((await t.req({})).status).toBe(403)
  })
})
