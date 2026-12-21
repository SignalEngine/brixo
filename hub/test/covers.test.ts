import { describe, it, expect } from 'vitest'
import { mkdtempSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/db.js'
import { addBook } from '../src/books.js'
import { createApi } from '../src/api.js'
import { authorOk, fetchCovers, findCoverUrl, imageUrlOk, normTitle } from '../src/covers.js'
import { fakeAi } from './fakes.js'

const AT = '2026-11-06T10:00:00.000Z'
const NOW = '2026-11-06T12:00:00.000Z'
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
const AMZ = 'https://m.media-amazon.com/images/I/abc._SL500_.jpg'
const j = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
const prod = (title: string, authors: string[], img = AMZ) => ({ title, authors: authors.map((name) => ({ name })), product_images: { '500': img } })

// A fake network: routes by URL substring, in order; records every URL asked for.
function net(routes: [string, () => Response | Promise<Response>][]) {
  const calls: string[] = []
  const fn = (async (url: string) => {
    calls.push(String(url))
    const hit = routes.find(([k]) => String(url).includes(k))
    if (!hit) return new Response('', { status: 404 })
    return hit[1]()
  }) as unknown as typeof fetch
  return { fn, calls }
}
const get = (n: ReturnType<typeof net>) => (u: string) => n.fn(u)

describe('title and author checks', () => {
  it('normTitle: case, punctuation, leading article, subtitle', () => {
    expect(normTitle('The Case of the Baited Hook')).toBe('case of the baited hook')
    expect(normTitle('Brigands & Breadknives: A Legends & Lattes Novel')).toBe('brigands and breadknives')
    expect(normTitle('Baited')).toBe('baited')
    expect(normTitle('A  Dune!')).toBe('dune')
  })
  it('authorOk: surname must match when we know the author', () => {
    expect(authorOk('RR Haywood', ['Erle Stanley Gardner'])).toBe(false)
    expect(authorOk('RR Haywood', ['R. R. Haywood'])).toBe(true)
    expect(authorOk(null, ['Anyone'])).toBe(true)
    expect(authorOk('A One & B Two', ['B. Two'])).toBe(true)
  })
  it('only the two image hosts, over https', () => {
    expect(imageUrlOk(AMZ)).toBe(true)
    expect(imageUrlOk('https://covers.openlibrary.org/b/id/1-M.jpg')).toBe(true)
    expect(imageUrlOk('https://evil.example/x.jpg')).toBe(false)
    expect(imageUrlOk('http://m.media-amazon.com/x.jpg')).toBe(false)
    expect(imageUrlOk('https://m.media-amazon.com.evil.example/x.jpg')).toBe(false)
  })
})

describe('findCoverUrl', () => {
  it('an asin book uses the asin URL and never searches', async () => {
    const n = net([['/products/B0ASIN', () => j({ product: { product_images: { '500': AMZ } } })]])
    expect(await findCoverUrl({ title: 'T', author: null, asin: 'B0ASIN' }, get(n))).toBe(AMZ)
    expect(n.calls).toHaveLength(1)
    expect(n.calls[0]).toContain('response_groups=media')
    expect(n.calls[0]).toContain('image_sizes=500')
  })
  it('a search accepts an exact title + author surname', async () => {
    const n = net([['api.audible.co.uk', () => j({ products: [prod('Baited', ['RR Haywood'])] })]])
    expect(await findCoverUrl({ title: 'Baited', author: 'RR Haywood', asin: null }, get(n))).toBe(AMZ)
    expect(n.calls[0]).toContain('title=Baited')
    expect(n.calls[0]).toContain('num_results=5')
  })
  it('rejects "The Case of the Baited Hook" for "Baited", then falls to Open Library', async () => {
    const n = net([
      ['api.audible.co.uk', () => j({ products: [prod('The Case of the Baited Hook', ['Erle Stanley Gardner'])] })],
      ['openlibrary.org/search.json', () => j({ docs: [{ title: 'Baited', author_name: ['RR Haywood'], cover_i: 777 }] })],
    ])
    expect(await findCoverUrl({ title: 'Baited', author: 'RR Haywood', asin: null }, get(n))).toBe('https://covers.openlibrary.org/b/id/777-M.jpg')
  })
  it('right title but the wrong author is refused', async () => {
    const n = net([['api.audible.co.uk', () => j({ products: [prod('Baited', ['Victoria Montes'])] })], ['openlibrary.org', () => j({ docs: [] })]])
    expect(await findCoverUrl({ title: 'Baited', author: 'RR Haywood', asin: null }, get(n))).toBeNull()
  })
  it('an image URL on another host is refused', async () => {
    const n = net([['api.audible.co.uk', () => j({ products: [prod('Baited', ['RR Haywood'], 'https://evil.example/c.jpg')] })], ['openlibrary.org', () => j({ docs: [] })]])
    expect(await findCoverUrl({ title: 'Baited', author: 'RR Haywood', asin: null }, get(n))).toBeNull()
  })
  it('Open Library hit with no cover_i gives nothing', async () => {
    const n = net([['api.audible.co.uk', () => j({ products: [] })], ['openlibrary.org', () => j({ docs: [{ title: 'Baited', author_name: ['RR Haywood'] }] })]])
    expect(await findCoverUrl({ title: 'Baited', author: 'RR Haywood', asin: null }, get(n))).toBeNull()
  })
})

function setup() {
  const db = openDb(':memory:')
  const root = mkdtempSync(join(tmpdir(), 'cov-'))
  const add = (title: string, author: string | null, status: string, o: { asin?: string } = {}) => {
    const b = addBook(db, { title, author }, AT)!
    db.prepare('UPDATE books SET status = ?, asin = ? WHERE id = ?').run(status, o.asin ?? null, b.id)
    return b.id
  }
  const row = (id: number) => db.prepare('SELECT cover, cover_tried FROM books WHERE id = ?').get(id) as { cover: string | null; cover_tried: string | null }
  const run = (n: ReturnType<typeof net>, now = NOW, limit = 20) => fetchCovers(db, n.fn, now, limit, { root, sleep: async () => {} })
  return { db, root, add, row, run }
}
const good = () => net([
  ['api.audible.co.uk', () => j({ products: [prod('Baited', ['RR Haywood'])] })],
  ['m.media-amazon.com', () => new Response(JPEG, { status: 200 })],
])

describe('fetchCovers', () => {
  it('saves a JPEG to data/covers/<id>.jpg and records the path', async () => {
    const t = setup(); const id = t.add('Baited', 'RR Haywood', 'reading')
    expect(await t.run(good())).toBe(1)
    expect(t.row(id).cover).toBe(`data/covers/${id}.jpg`)
    expect(readFileSync(join(t.root, `data/covers/${id}.jpg`))).toEqual(JPEG)
  })
  it('a 404, a timeout or no cover_i leaves no file and is not retried the same day', async () => {
    const t = setup()
    const a = t.add('Nope One', null, 'reading'), b = t.add('Nope Two', null, 'reading'), c = t.add('Nope Three', null, 'reading')
    const bad = net([['api.audible.co.uk', () => new Response('', { status: 404 })], ['openlibrary.org', () => j({ docs: [{ title: 'Nope One' }] })]])
    const boom = net([['api.audible.co.uk', () => { throw new Error('timeout') }], ['openlibrary.org', () => { throw new Error('timeout') }]])
    expect(await t.run(bad)).toBe(0)
    expect(await t.run(boom, '2026-11-06T12:30:00.000Z')).toBe(0)
    for (const id of [a, b, c]) { expect(t.row(id).cover).toBeNull(); expect(existsSync(join(t.root, `data/covers/${id}.jpg`))).toBe(false); expect(t.row(id).cover_tried).toBe(NOW) }
    const again = good()
    await t.run(again, '2026-11-06T20:00:00.000Z')
    expect(again.calls).toHaveLength(0) // same day: not asked again
    await t.run(good(), '2026-11-07T13:00:00.000Z')
    expect(t.row(a).cover_tried).toBe('2026-11-07T13:00:00.000Z') // a day later: tried again
  })
  it('a body that is not a JPEG is rejected', async () => {
    const t = setup(); const id = t.add('Baited', 'RR Haywood', 'reading')
    const n = net([['api.audible.co.uk', () => j({ products: [prod('Baited', ['RR Haywood'])] })], ['m.media-amazon.com', () => new Response('<html>nope</html>')]])
    expect(await t.run(n)).toBe(0)
    expect(t.row(id)).toEqual({ cover: null, cover_tried: NOW })
  })
  it('a redirect is followed only if the final host is allowed (archive.org yes, others no)', async () => {
    const via = (finalUrl: string) => () => { const r = new Response(JPEG, { status: 200 }); Object.defineProperty(r, 'url', { value: finalUrl }); return r }
    const t = setup(); const id = t.add('Baited', 'RR Haywood', 'reading'), id2 = t.add('Other', null, 'reading')
    const ok = net([['api.audible.co.uk', () => j({ products: [prod('Baited', ['RR Haywood'])] })], ['m.media-amazon.com', via('https://ia800703.us.archive.org/view_archive.php?x=1')]])
    expect(await t.run(ok)).toBe(1)
    expect(t.row(id).cover).toBe(`data/covers/${id}.jpg`)
    const bad = net([['api.audible.co.uk', () => j({ products: [prod('Other', [])] })], ['m.media-amazon.com', via('https://evil.example/x.jpg')]])
    expect(await t.run(bad, '2026-11-08T00:00:00.000Z')).toBe(0)
    expect(t.row(id2).cover).toBeNull()
  })
  it('reading first, then want, then read; limit applies', async () => {
    const t = setup()
    const r = t.add('Read One', null, 'read'), w = t.add('Want One', null, 'want'), g = t.add('Reading One', null, 'reading')
    const asked: string[] = []
    const n = net([['api.audible.co.uk', () => j({ products: [] })], ['openlibrary.org', () => j({ docs: [] })]])
    const spy = (async (u: string, i?: RequestInit) => { asked.push(u); return n.fn(u as any, i as any) }) as unknown as typeof fetch
    await fetchCovers(t.db, spy, NOW, 2, { root: t.root, sleep: async () => {} })
    expect(asked[0]).toContain('Reading+One')
    expect(asked.some((u) => u.includes('Want+One'))).toBe(true)
    expect(asked.some((u) => u.includes('Read+One'))).toBe(false)
    expect(t.row(g).cover_tried).toBe(NOW); expect(t.row(w).cover_tried).toBe(NOW); expect(t.row(r).cover_tried).toBeNull()
  })
  it('requests are 1 s apart', async () => {
    const t = setup(); t.add('Baited', 'RR Haywood', 'reading')
    const sleeps: number[] = []
    await fetchCovers(t.db, good().fn, NOW, 20, { root: t.root, sleep: async (ms) => { sleeps.push(ms) } })
    expect(sleeps.length).toBeGreaterThan(0)
    expect(sleeps.every((ms) => ms > 0 && ms <= 1000)).toBe(true)
  })
})

describe('GET /api/books/:id/cover', () => {
  it('serves the JPEG, 404 without one', async () => {
    const t = setup(); const id = t.add('Baited', 'RR Haywood', 'reading'); const other = t.add('No Cover', null, 'want')
    await t.run(good())
    const app = createApi(t.db, { ai: fakeAi({}), docsRoot: t.root })
    const r = await app.request(`/api/books/${id}/cover`)
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('image/jpeg')
    expect(r.headers.get('x-content-type-options')).toBe('nosniff')
    expect(r.headers.get('cache-control')).toBe('private, max-age=86400')
    expect(Buffer.from(await r.arrayBuffer())).toEqual(JPEG)
    expect((await app.request(`/api/books/${other}/cover`)).status).toBe(404)
    expect((await app.request('/api/books/999/cover')).status).toBe(404)
    const list = (await (await app.request('/api/books')).json()) as any[]
    expect(list.find((b) => b.id === id).cover).toBe(true)
    expect(list.find((b) => b.id === other).cover).toBe(false)
  })
})

describe('kick after a book is added', () => {
  it('POST /api/books calls bookAdded; a duplicate does not', async () => {
    const db = openDb(':memory:'); let n = 0
    const app = createApi(db, { ai: fakeAi({}), bookAdded: () => { n++ } })
    const post = () => app.request('/api/books', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Baited' }) })
    expect((await post()).status).toBe(201); expect((await post()).status).toBe(409)
    expect(n).toBe(1)
  })
  it('many kicks make one pass; a pass never overlaps another', async () => {
    const { createCoverRunner } = await import('../src/covers.js')
    let runs = 0, release = () => {}
    const r = createCoverRunner(() => { runs++; return new Promise<void>((res) => { release = res }) }, 10)
    r.kick(); r.kick(); r.kick()
    await new Promise((res) => setTimeout(res, 40))
    expect(runs).toBe(1)
    void r.run(); expect(runs).toBe(1) // still running
    release()
  })
})
