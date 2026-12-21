import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serve } from '@hono/node-server'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { addBook } from '../src/books.js'
import { addNote, setPlace } from '../src/bookMemory.js'
import { publicUrl, scrapePages } from '../src/bookFill.js'
import { run } from '../src/cli.js'
import { fakeAi } from './fakes.js'

const AT = '2026-11-07T10:00:00.000Z'
const ENV = { FIRECRAWL_URL: 'http://fc.test', FIRECRAWL_KEY: 'k' }
const long = 'x'.repeat(2500)
const page = (markdown: string, statusCode = 200) => new Response(JSON.stringify({ data: { markdown, metadata: { statusCode } } }))

describe('scrapePages', () => {
  it('skips >=400 and short pages, stops at 3 good ones', async () => {
    const seen: string[] = []
    const replies: Record<string, Response> = { 'https://a.example.com/': page(long, 403), 'https://b.example.com/': page('short'), 'https://c.example.com/': page(long), 'https://d.example.com/': page(long), 'https://e.example.com/': page(long), 'https://f.example.com/': page(long), 'https://g.example.com/': page(long) }
    const f = (async (u: string, init: RequestInit) => { const url = JSON.parse(String(init.body)).url as string; seen.push(url); return replies[url] }) as unknown as typeof fetch
    const pages = await scrapePages(['https://a.example.com/', 'https://b.example.com/', 'https://c.example.com/', 'https://d.example.com/', 'https://e.example.com/', 'https://f.example.com/', 'https://g.example.com/'], ENV, f)
    expect(pages.map((p) => p.url)).toEqual(['https://c.example.com/', 'https://d.example.com/', 'https://e.example.com/'])
    expect(seen).toEqual(['https://a.example.com/', 'https://b.example.com/', 'https://c.example.com/', 'https://d.example.com/', 'https://e.example.com/'])
  })
  it('caps a page at 60,000 chars and sends the bearer key', async () => {
    let auth = ''
    const f = (async (_u: string, init: RequestInit) => { auth = (init.headers as Record<string, string>).authorization; return page('y'.repeat(90_000)) }) as unknown as typeof fetch
    const [p] = await scrapePages(['https://a.example.com/'], ENV, f)
    expect(p.text).toHaveLength(60_000)
    expect(auth).toBe('Bearer k')
  })
  it('missing env: no fetch at all', async () => {
    let n = 0
    const f = (async () => { n++; return page(long) }) as unknown as typeof fetch
    expect(await scrapePages(['https://a.example.com/'], {}, f)).toEqual([])
    expect(await scrapePages(['https://a.example.com/'], { FIRECRAWL_URL: 'http://x' }, f)).toEqual([])
    expect(n).toBe(0)
  })
  it('a throwing fetch skips that page only', async () => {
    let n = 0
    const f = (async () => { if (n++ === 0) throw new Error('down'); return page(long) }) as unknown as typeof fetch
    expect((await scrapePages(['https://a.example.com/', 'https://b.example.com/'], ENV, f)).map((p) => p.url)).toEqual(['https://b.example.com/'])
  })
})

function setup(o: { ai?: Parameters<typeof fakeAi>[0]; env?: Record<string, string>; owner?: boolean; stack?: boolean; place?: number } = {}) {
  const db = openDb(':memory:')
  const calls = { quick: 0, sources: 0, pages: [] as number[], from: 0, started: 0, sessionText: '' }
  const ai = fakeAi({
    webRecaps: async () => { calls.quick++; return [] },
    recapSources: async () => { calls.sources++; return ['https://s.example.com/a', 'https://s.example.com/b'] },
    recapsFromPages: async (i) => { calls.from++; calls.pages.push(i.pages.length); return i.chapters.map((chapter) => ({ chapter, note: `scraped ${chapter}` })) },
    ...o.ai,
  })
  const exec = async (_c: string, args: string[]) => { calls.started++; calls.sessionText += args.join(' '); throw new Error('no herdr in tests') }
  const fetched: string[] = []
  const scrapeFetch = (async (_u: string, init: RequestInit) => { fetched.push(JSON.parse(String(init.body)).url); return page(long) }) as unknown as typeof fetch
  const app = createApi(db, { ai, scrapeEnv: o.env ?? ENV, scrapeFetch, rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] }, ...(o.stack === false ? {} : { stack: { exec } }) })
  const book = addBook(db, { title: 'Brigands and Breadknives', author: 'Travis Baldree' }, AT)!
  setPlace(db, book.id, { chapter: o.place ?? 4, page: null, pct: null, source: 'photo' }, AT)
  const own = o.owner !== false
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(own ? { 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' } : {}) }
  const fill = () => app.request(`/api/books/${book.id}/web-fill`, { method: 'POST', headers, body: '{}' })
  return { db, id: book.id, calls, fetched, fill, app }
}
const sources = (t: ReturnType<typeof setup>) => (t.db.prepare('SELECT chapter, source FROM book_notes ORDER BY chapter').all() as { chapter: number; source: string }[])

describe('web-fill order', () => {
  it('quick search that fills every gap stops there', async () => {
    const t = setup({ ai: { webRecaps: async () => [1, 2, 3].map((chapter) => ({ chapter, note: `q${chapter}` })) } })
    expect(await (await t.fill()).json()).toEqual({ added: 3 })
    expect(t.calls.sources).toBe(0)
    expect(t.fetched).toEqual([])
  })
  it('quick search that fills some gaps hands only the rest to the scraper', async () => {
    let asked: number[] = []
    const t = setup({ ai: { webRecaps: async () => [{ chapter: 1, note: 'one' }], recapsFromPages: async (i: { chapters: number[] }) => { asked = i.chapters; return i.chapters.map((chapter) => ({ chapter, note: `p${chapter}` })) } } })
    expect(await (await t.fill()).json()).toEqual({ added: 3 })
    expect(asked).toEqual([2, 3])
    expect(t.calls.started).toBe(0)
  })
  it('a quick-search error still runs the scraper', async () => {
    const t = setup({ ai: { webRecaps: async () => { throw new Error('timeout') } } })
    expect(await (await t.fill()).json()).toEqual({ added: 3 })
  })
  it('a second tap while research runs reuses that session; an emailed book never starts one', async () => {
    const t = setup({ ai: { recapsFromPages: async () => [] } })
    const a = (await (await t.fill()).json()) as { session?: string }
    t.db.prepare("UPDATE lily_sessions SET status = 'running'").run() // the test exec can't launch a pane; pretend it did
    const b = (await (await t.fill()).json()) as { session?: string }
    expect(b.session).toBe(a.session)
    expect(t.db.prepare('SELECT count(*) AS n FROM lily_sessions').get()).toEqual({ n: 1 })
    const mailId = t.db.prepare("INSERT INTO mail (gmail_id, thread_id, from_addr, subject, received_at, side, action, at) VALUES ('m1','t1','a@b.c','s',?,'life','book',?)").run(AT, AT).lastInsertRowid
    t.db.prepare('UPDATE books SET mail_id = ? WHERE id = ?').run(mailId, t.id)
    t.db.prepare("UPDATE lily_sessions SET status = 'stopped'").run()
    expect(((await (await t.fill()).json()) as { session?: string }).session).toBeUndefined()
  })
  it('quick adds 0 → scraper fills, no session', async () => {
    const t = setup()
    expect(await (await t.fill()).json()).toEqual({ added: 3 })
    expect(t.fetched).toEqual(['https://s.example.com/a', 'https://s.example.com/b'])
    expect(t.calls.pages).toEqual([2])
    expect(t.calls.started).toBe(0)
    expect(sources(t)).toEqual([1, 2, 3].map((chapter) => ({ chapter, source: 'web' })))
  })
  it('scraper chapters at or past his place are dropped', async () => {
    const t = setup({ ai: { recapsFromPages: async () => [{ chapter: 2, note: 'two' }, { chapter: 4, note: 'four' }, { chapter: 9, note: 'nine' }] } })
    expect(await (await t.fill()).json()).toMatchObject({ added: 1 })
    expect(sources(t).map((r) => r.chapter)).toEqual([2])
  })
  it('scraper finds nothing + owner → research session, response names it', async () => {
    const t = setup({ ai: { recapsFromPages: async () => [] } })
    const j = (await (await t.fill()).json()) as { added: number; session?: string }
    expect(j.added).toBe(0)
    expect(j.session).toMatch(/^brixo-\d+$/)
    expect(t.db.prepare('SELECT text FROM lily_sessions').get()).toMatchObject({ text: expect.stringContaining(`hub book-recaps ${t.id}`) })
    expect((t.db.prepare('SELECT text FROM lily_sessions').get() as { text: string }).text).toContain('chapters 1, 2, 3')
  })
  it('no Firecrawl env → scraper skipped quietly, falls to the session', async () => {
    const t = setup({ env: {} })
    const j = (await (await t.fill()).json()) as { session?: string }
    expect(t.calls.sources).toBe(0)
    expect(j.session).toBeTruthy()
  })
  it('scraper errors are swallowed, then the session starts', async () => {
    const t = setup({ ai: { recapSources: async () => { throw new Error('boom') } } })
    expect(((await (await t.fill()).json()) as { session?: string }).session).toBeTruthy()
  })
  it('not the owner → no session, plain added 0', async () => {
    const t = setup({ owner: false, ai: { recapsFromPages: async () => [] } })
    expect(await (await t.fill()).json()).toEqual({ added: 0 })
    expect(t.db.prepare('SELECT COUNT(*) n FROM lily_sessions').get()).toEqual({ n: 0 })
  })
  it('stack control off → no session', async () => {
    const t = setup({ stack: false, ai: { recapsFromPages: async () => [] } })
    expect(await (await t.fill()).json()).toEqual({ added: 0 })
  })
})

describe('hub book-recaps', () => {
  let server: ReturnType<typeof serve>, base: string, t: ReturnType<typeof setup>
  const dir = mkdtempSync(join(tmpdir(), 'recaps-'))
  beforeAll(async () => {
    t = setup({ place: 5 })
    addNote(t.db, t.id, { chapter: 2, page: null, note: 'have it', source: 'photo' }, AT)
    server = serve({ fetch: t.app.fetch, port: 0, hostname: '127.0.0.1' })
    await new Promise((r) => server.on('listening', r))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(() => { server.close() })
  const hub = async (...argv: string[]) => {
    const out: string[] = [], err: string[] = []
    const code = await run(argv, base, (s) => out.push(s), (s) => err.push(s))
    return { code, out: out.join('\n'), err: err.join('\n') }
  }
  const file = (name: string, body: string) => { const f = join(dir, name); writeFileSync(f, body); return f }

  it('rejects bad JSON and a wrong shape without touching the book', async () => {
    expect((await hub('book-recaps', String(t.id), file('a.json', '{nope'))).code).toBe(1)
    expect((await hub('book-recaps', String(t.id), file('b.json', '[{"chapter":"1","note":"x"}]'))).err).toContain('JSON list')
    expect((await hub('book-recaps', String(t.id), join(dir, 'missing.json'))).code).toBe(1)
    expect((await hub('book-recaps', 'x', 'f')).code).toBe(2)
    expect(sources(t)).toEqual([{ chapter: 2, source: 'photo' }])
  })
  it('drops chapters >= his place and ones already noted, clips to 300, posts a chat line', async () => {
    const f = file('c.json', JSON.stringify([{ chapter: 1, note: 'z'.repeat(400) }, { chapter: 2, note: 'dup' }, { chapter: 5, note: 'now' }, { chapter: 8, note: 'later' }, { chapter: 3, note: 'three' }]))
    const r = await hub('book-recaps', String(t.id), f)
    expect(r).toMatchObject({ code: 0, out: 'Added 2' })
    expect(sources(t)).toEqual([{ chapter: 1, source: 'web' }, { chapter: 2, source: 'photo' }, { chapter: 3, source: 'web' }])
    expect((t.db.prepare("SELECT note FROM book_notes WHERE chapter = 1").get() as { note: string }).note).toHaveLength(300)
    expect(t.db.prepare("SELECT text FROM lily_turns WHERE source = 'say'").get()).toEqual({ text: 'Brigands and Breadknives: added 2 chapter notes from research.' })
  })
  it('adds nothing → no chat line', async () => {
    const before = (t.db.prepare("SELECT COUNT(*) n FROM lily_turns").get() as { n: number }).n
    expect(await hub('book-recaps', String(t.id), file('d.json', '[{"chapter":9,"note":"x"}]'))).toMatchObject({ code: 0, out: 'Added 0' })
    expect((t.db.prepare("SELECT COUNT(*) n FROM lily_turns").get() as { n: number }).n).toBe(before)
  })
  it('unknown book → not found', async () => {
    expect(await hub('book-recaps', '999', file('e.json', '[]'))).toMatchObject({ code: 1, err: 'not found' })
  })
})

describe('publicUrl', () => {
  it('lets public https sites through, never IPs, localhost, the tailnet or internal names', () => {
    expect(['https://ursummary.com/x', 'https://www.supersummary.com/a/b'].every(publicUrl)).toBe(true)
    const tailnetHost = 'box.example.ts.net'
    expect(['http://ursummary.com/', 'https://127.0.0.1:8443/', 'https://[::1]/', 'https://localhost/', `https://${tailnetHost}:8443/`, 'https://intranet/', 'https://box.internal/', 'https://a.test/', 'nonsense'].some(publicUrl)).toBe(false)
  })
})
