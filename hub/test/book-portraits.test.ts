import { describe, it, expect } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { addBook } from '../src/books.js'
import { addFact, setPlace } from '../src/bookMemory.js'
import { createArt } from '../src/bookArt.js'
import type { Engine } from '../src/artDraw.js'
import type { Ai } from '../src/ai.js'
import { fakeAi } from './fakes.js'

const T0 = '2026-11-06T10:00:00.000Z'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
const OWNER = { 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' }
const STRANGER = { 'tailscale-user-login': 'else@github', 'x-forwarded-for': '100.9.9.9' }

function setup(opts: { fail?: () => boolean; onDraw?: (n: number) => void; extra?: string[]; canDraw?: () => boolean; aiOver?: Partial<Ai> } = {}) {
  const db = openDb(':memory:')
  const book = addBook(db, { title: 'The Tin Orchard', author: 'A. Writer' }, T0)!
  const other = addBook(db, { title: 'Other', author: 'B. Writer' }, T0)!
  setPlace(db, book.id, { chapter: 11, page: 79, pct: null, source: 'photo' }, T0)
  const add = (bookId: number, name: string, chapter: number) => addFact(db, bookId, { name, chapter, page: 1, fact: `${name} fact`, look: `look of ${name}` }, T0)
  add(book.id, 'Wren', 2); add(book.id, 'Bartle', 3)
  for (const n of opts.extra ?? []) add(book.id, n, 4)
  add(book.id, 'Zed', 20) // past his place
  add(other.id, 'Odo', 1)
  const dir = mkdtempSync(join(tmpdir(), 'portraits-'))
  const prompts: string[] = [], notes: string[] = []
  let paid = 0
  const codex: Engine = async (prompt, _refs, out) => {
    prompts.push(prompt); opts.onDraw?.(prompts.length)
    await new Promise((r) => setTimeout(r, 2))
    if (opts.fail?.()) return 'failed'
    mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, PNG)
    return 'ok'
  }
  const api: Engine = async () => { paid++; return 'failed' }
  const ai = fakeAi({ artStyle: async () => 'warm watercolour', characterLook: async (i) => `look of ${i.name}`, ...opts.aiOver })
  const art = createArt({ db, ai, engines: { codex, api }, artDir: join(dir, 'art'), notify: async (t) => { notes.push(t) }, now: () => T0, ...(opts.canDraw ? { canDraw: opts.canDraw } : {}) })
  const app = createApi(db, { ai, art, rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } })
  const req = (method: string, path: string, body?: unknown, who: Record<string, string> = OWNER) => app.request(path, { method, headers: { 'content-type': 'application/json', ...who }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) })
  const list = async () => (await (await req('GET', `/api/books/${book.id}/portraits`)).json()) as { left: number; failed: boolean; canDraw: boolean; people: { name: string; status: string; url?: string }[] }
  const cid = (name: string) => (db.prepare('SELECT id FROM book_characters WHERE name = ?').get(name) as { id: number }).id
  const cap = (n: number) => db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('art_cap', ?)").run(String(n))
  return { db, id: book.id, other: other.id, art, ai, app, req, list, cid, cap, prompts, notes, paid: () => paid }
}

describe('character portraits: engine', () => {
  it('draws everyone he has met, never past his place, and says how long it takes', async () => {
    const t = setup()
    expect(t.art.portraits(t.id)).toBe('Drawing 2 people, about 2 minutes each.')
    expect(t.art.portraitState(t.id).making).toEqual([t.cid('Wren'), t.cid('Bartle')])
    await t.art.idle()
    expect(t.prompts).toHaveLength(2)
    expect(t.prompts.join()).not.toContain('Zed')
    expect(t.art.portraitState(t.id)).toEqual({ making: [], failed: false, canDraw: true })
    expect(t.notes).toEqual([])
    expect(t.paid()).toBe(0)
    expect(t.art.portraits(t.id)).toBe('Everyone here has a picture already.')
    expect(t.art.portraits(t.id, 'zed')).toBe("I don't know zed in this book yet.")
  })

  it('a second ask while drawing queues nothing twice', async () => {
    const t = setup()
    t.art.portraits(t.id, 'wren')
    expect(t.art.portraits(t.id, 'Wren')).toBe('Already drawing.')
    expect(t.art.portraits(t.id)).toBe('Drawing Bartle, about 2 minutes.')
    await t.art.idle()
    expect(t.prompts).toHaveLength(2)
  })

  it('one that has a picture in an older style is skipped', async () => {
    const t = setup()
    t.art.portraits(t.id, 'Wren'); await t.art.idle()
    t.art.setStyle(t.id, 'ink')
    expect(t.art.portraits(t.id)).toBe('Drawing Bartle, about 2 minutes.')
    await t.art.idle()
    expect(t.prompts).toHaveLength(2)
    expect((await t.list()).people.map((p) => p.status)).toEqual(['ready', 'ready'])
  })

  it('codex failing never reaches the paid engine; two in a row stop the batch and notify once', async () => {
    let fail = true
    const t = setup({ extra: ['Cass', 'Dunn'], fail: () => fail })
    t.art.portraits(t.id); await t.art.idle()
    expect(t.prompts).toHaveLength(2)
    expect(t.paid()).toBe(0)
    expect(t.notes).toEqual(["I couldn't draw the characters now. Try again later."])
    expect(t.art.portraitState(t.id)).toEqual({ making: [], failed: true, canDraw: true })
    fail = false
    t.art.portraits(t.id)
    expect(t.art.portraitState(t.id).failed).toBe(false)
    await t.art.idle()
  })

  it('one failure in a batch: the rest are drawn, one notify', async () => {
    let n = 0
    const t = setup({ extra: ['Cass'], fail: () => ++n === 1 })
    t.art.portraits(t.id); await t.art.idle()
    expect(t.prompts).toHaveLength(3)
    expect(t.notes).toHaveLength(1)
    expect(t.art.portraitState(t.id).failed).toBe(true)
  })

  it('a style that cannot be worked out: nothing stays "making"', async () => {
    const t = setup({ aiOver: { artStyle: async () => { throw new Error('down') } } })
    t.art.portraits(t.id); await t.art.idle()
    expect(t.art.portraitState(t.id)).toEqual({ making: [], failed: true, canDraw: true })
    expect(t.notes).toHaveLength(1)
  })

  it('a failed "Draw again" keeps the old picture, even when the look is researched again', async () => {
    let fail = false
    const t = setup({ fail: () => fail })
    addFact(t.db, t.id, { name: 'Pim', chapter: 5, page: 1, fact: 'no look on the page', look: null }, T0)
    t.art.portraits(t.id, 'Pim'); await t.art.idle()
    const before = (await t.list()).people.find((p) => p.name === 'Pim')!.url
    expect(before).toBeTruthy()
    t.db.prepare('UPDATE book_characters SET look_src = NULL WHERE id = ?').run(t.cid('Pim')) // charFor researches again and drops the rows
    fail = true
    expect(t.art.portraits(t.id, 'Pim', true)).toBe('Drawing Pim, about 2 minutes.')
    expect((await t.list()).people.find((p) => p.name === 'Pim')).toMatchObject({ status: 'making', url: before })
    await t.art.idle()
    expect((await t.list()).people.find((p) => p.name === 'Pim')).toMatchObject({ status: 'ready', url: before })
  })

  it('the daily limit cuts the batch, and at 0 it says so', async () => {
    const t = setup()
    t.cap(1)
    expect(t.art.portraits(t.id)).toBe("Drawing Wren, about 2 minutes. 1 more tomorrow: today's picture limit is used.")
    await t.art.idle()
    expect(t.prompts).toHaveLength(1)
    expect(t.art.portraits(t.id)).toBe("Today's picture limit is used (0 left, this needs 1).")
  })

  it('the limit running out mid-batch drops the rest without a failure', async () => {
    const t = setup({ onDraw: () => t.cap(1) })
    t.art.portraits(t.id); await t.art.idle()
    expect(t.prompts).toHaveLength(1)
    expect(t.art.portraitState(t.id)).toEqual({ making: [], failed: false, canDraw: true })
    expect(t.notes).toEqual([])
  })

  it('a comic asked for mid-batch runs before the batch ends', async () => {
    const order: string[] = []
    const t = setup({ extra: ['Cass'], onDraw: (n) => { order.push(`draw ${n}`); if (n === 1) t.art.comic(t.id, 10) }, aiOver: { webRecaps: async () => { order.push('comic'); return [] } } })
    t.art.portraits(t.id); await t.art.idle()
    expect(order.slice(0, 3)).toEqual(['draw 1', 'comic', 'draw 2'])
  })

  it('"Draw again" asked mid-batch stays "making" when the first batch ends', async () => {
    let during: number[] = []
    const t: ReturnType<typeof setup> = setup({ onDraw: (n) => {
      if (n === 2) t.art.portraits(t.id, 'Wren', true)
      if (n === 3) during = t.art.portraitState(t.id).making
    } })
    t.art.portraits(t.id)
    await t.art.idle()
    expect(during).toEqual([t.cid('Wren')])
    expect(t.art.portraitState(t.id).making).toEqual([])
  })

  it('his place moves back: a picture drawn further on is hidden, and shown again when he is back there', async () => {
    const t = setup()
    t.art.portraits(t.id, 'Wren'); await t.art.idle()
    const url = (await t.list()).people[0].url!
    setPlace(t.db, t.id, { chapter: 5, page: null, pct: null, source: 'chat' }, T0)
    expect((await t.list()).people[0]).toEqual({ name: 'Wren', status: 'none' })
    expect((await t.req('GET', url)).status).toBe(404)
    setPlace(t.db, t.id, { chapter: 11, page: null, pct: null, source: 'chat' }, T0)
    expect((await t.list()).people[0]).toMatchObject({ status: 'ready', url })
  })

  it('a look found further on is never drawn as an early one', async () => {
    let n = 0
    const t = setup({ aiOver: { characterLook: async () => `look ${++n}` } })
    addFact(t.db, t.id, { name: 'Pim', chapter: 2, page: 1, fact: 'no look on the page', look: null }, T0)
    t.art.portraits(t.id, 'Pim'); await t.art.idle()
    setPlace(t.db, t.id, { chapter: 3, page: 9, pct: null, source: 'chat' }, T0)
    const pim = async () => (await t.list()).people.find((p) => p.name === 'Pim')!
    expect((await pim()).status).toBe('none')
    t.art.portraits(t.id, 'Pim'); await t.art.idle()
    expect(t.prompts.at(-1)).toContain('look 2')
    expect((await pim()).status).toBe('ready')
  })
  it('moved back and the web lookup fails: nothing is drawn, so no picture is used up', async () => {
    let down = false
    const t = setup({ aiOver: { characterLook: async () => { if (down) throw new Error('web down'); return 'late look' } } })
    addFact(t.db, t.id, { name: 'Pim', chapter: 2, page: 1, fact: 'no look on the page', look: null }, T0)
    t.art.portraits(t.id, 'Pim'); await t.art.idle()
    setPlace(t.db, t.id, { chapter: 3, page: 9, pct: null, source: 'chat' }, T0); down = true
    t.art.portraits(t.id, 'Pim'); await t.art.idle()
    expect(t.prompts).toHaveLength(1)
    setPlace(t.db, t.id, { chapter: 11, page: 79, pct: null, source: 'chat' }, T0)
    expect((await t.list()).people.find((p) => p.name === 'Pim')!.status).toBe('ready')
  })
  it('a failed redraw from the chat keeps the old picture in view', async () => {
    let fail = false
    const t = setup({ fail: () => fail })
    t.art.portraits(t.id, 'Wren'); await t.art.idle()
    fail = true
    t.art.redraw(t.id, 'Wren'); await t.art.idle()
    expect(t.notes.at(-1)).toBe("Couldn't redraw Wren.")
    expect((await t.list()).people[0]).toMatchObject({ name: 'Wren', status: 'ready' })
  })
  it('removing a picture note keeps the pictures on the People tab', async () => {
    const t = setup()
    t.art.portraits(t.id); await t.art.idle()
    const note = Number(t.db.prepare("INSERT INTO book_art_notes (book_id, at, note) VALUES (?, ?, 'softer light')").run(t.id, T0).lastInsertRowid)
    expect((await t.req('DELETE', `/api/books/${t.id}/art-notes/${note}`)).status).toBe(200)
    expect((await t.list()).people.map((p) => p.status)).toEqual(['ready', 'ready'])
    expect(t.db.prepare('SELECT DISTINCT v FROM book_character_refs').all()).toEqual([{ v: 3 }]) // a comic draws its own again
  })

  it('someone drawn by a comic while they waited is not drawn twice', async () => {
    const t: ReturnType<typeof setup> = setup({ onDraw: (n) => {
      if (n === 1) t.db.prepare("INSERT INTO book_character_refs (character_id, style, path, made_at, v, chapter) VALUES (?, 'warm watercolour', ?, ?, 2, 11)").run(t.cid('Bartle'), process.execPath, T0)
    } })
    t.art.portraits(t.id); await t.art.idle()
    expect(t.prompts).toHaveLength(1)
    expect(t.art.portraitState(t.id).making).toEqual([])
  })

  it('no codex on this computer: no Draw button, and a clear reply', async () => {
    const t = setup({ canDraw: () => false })
    expect((await t.list()).canDraw).toBe(false)
    expect(t.art.portraits(t.id)).toBe('Drawing needs Codex on this computer. Install it, then try again.')
  })

  it('a second ask counts the pictures already waiting', async () => {
    const t = setup()
    t.cap(1)
    expect(t.art.portraits(t.id, 'Wren')).toBe('Drawing Wren, about 2 minutes.')
    expect(t.art.portraits(t.id, 'Bartle')).toMatch(/^Today's picture limit is used/)
    await t.art.idle()
  })

  it('a database fault mid-batch never leaves anyone "making"', async () => {
    const t: ReturnType<typeof setup> = setup({ onDraw: () => t.db.exec('ALTER TABLE settings RENAME TO settings_gone') })
    t.art.portraits(t.id); await t.art.idle()
    expect(t.art.portraitState(t.id).making).toEqual([])
  })

  it('no place: refused with an empty list, drawn when the book is finished', async () => {
    const t = setup()
    t.db.prepare('UPDATE books SET pos_chapter = NULL, pos_page = NULL WHERE id = ?').run(t.id)
    expect(t.art.portraits(t.id)).toBe("Snap the page you're on first.")
    t.db.prepare("UPDATE books SET status = 'read' WHERE id = ?").run(t.id)
    expect(t.art.portraits(t.id)).toBe('Drawing 3 people, about 2 minutes each.')
    await t.art.idle()
    expect(t.art.portraits(999)).toBe("I can't find that book.")
  })
})

describe('character portraits: routes', () => {
  it('lists only people he has met, and serves a small copy or the full picture', async () => {
    const t = setup()
    expect(await t.list()).toMatchObject({ failed: false, canDraw: true, left: 40, people: [{ name: 'Wren', status: 'none' }, { name: 'Bartle', status: 'none' }] })
    const r = await t.req('POST', `/api/books/${t.id}/portraits`, {})
    expect(r.status).toBe(202)
    expect(await r.json()).toEqual({ reply: 'Drawing 2 people, about 2 minutes each.' })
    await t.art.idle()
    const wren = (await t.list()).people[0]
    expect(wren.url).toBe(`/api/books/${t.id}/portraits/${t.cid('Wren')}?v=${Date.parse(T0)}`)
    const small = await t.req('GET', wren.url!)
    expect(small.status).toBe(200)
    expect(small.headers.get('content-type')).toMatch(/^image\/(jpeg|png)$/)
    expect(small.headers.get('x-content-type-options')).toBe('nosniff')
    const full = await t.req('GET', `${wren.url}&full=1`)
    expect(Buffer.from(await full.arrayBuffer()).equals(PNG)).toBe(true)
  })

  it('a person past his place or from another book is 404 even with a picture on disk', async () => {
    const t = setup()
    t.art.portraits(t.id, 'Wren'); await t.art.idle()
    const row = t.db.prepare('SELECT path FROM book_character_refs').get() as { path: string }
    expect(existsSync(row.path) && readFileSync(row.path).length > 0).toBe(true)
    for (const n of ['Zed', 'Odo']) t.db.prepare("INSERT INTO book_character_refs (character_id, style, path, made_at, v, chapter) VALUES (?, 'warm watercolour', ?, ?, 2, 0)").run(t.cid(n), row.path, T0)
    expect((await t.req('GET', `/api/books/${t.id}/portraits/${t.cid('Wren')}`)).status).toBe(200)
    expect((await t.req('GET', `/api/books/${t.id}/portraits/${t.cid('Zed')}`)).status).toBe(404)
    expect((await t.req('GET', `/api/books/${t.id}/portraits/${t.cid('Odo')}`)).status).toBe(404)
    expect((await t.req('GET', `/api/books/${t.id}/portraits/abc`)).status).toBe(404)
    expect((await t.list()).people.map((p) => p.name)).toEqual(['Wren', 'Bartle'])
  })

  it('only the owner draws; a paired phone that is not him sees pictures and no Draw', async () => {
    const t = setup()
    const app = createApi(t.db, { ai: t.ai, art: t.art, rootPeer: () => false, paired: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } })
    const headers = { 'content-type': 'application/json', ...STRANGER }
    expect(((await (await app.request(`/api/books/${t.id}/portraits`, { headers })).json()) as { canDraw: boolean }).canDraw).toBe(false)
    const post = await app.request(`/api/books/${t.id}/portraits`, { method: 'POST', headers, body: '{}' })
    expect(post.status).toBe(403)
    await t.art.idle()
    expect(t.prompts).toHaveLength(0)
  })

  it('bad bodies are 400, unknown book 404; without art: list works, POST 503', async () => {
    const t = setup()
    for (const body of [{ name: '' }, { name: 5 }, { name: 'x'.repeat(121) }, { again: true }, { name: 'Wren', again: 'yes' }]) {
      expect((await t.req('POST', `/api/books/${t.id}/portraits`, body)).status, JSON.stringify(body)).toBe(400)
    }
    expect((await t.req('POST', '/api/books/999/portraits', {})).status).toBe(404)
    expect((await t.req('GET', '/api/books/999/portraits')).status).toBe(404)
    const app = createApi(t.db, { ai: t.ai, rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } })
    const got = await app.request(`/api/books/${t.id}/portraits`, { headers: OWNER })
    expect(got.status).toBe(200)
    expect(((await got.json()) as { canDraw: boolean }).canDraw).toBe(false)
    expect((await app.request(`/api/books/${t.id}/portraits`, { method: 'POST', headers: { 'content-type': 'application/json', ...OWNER }, body: '{}' })).status).toBe(503)
  })
})
