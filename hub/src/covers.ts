import type { DatabaseSync } from 'node:sqlite'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

// Book covers from public catalogs, no login: Audible's catalog (by asin, then by title search), then Open Library.
// Never Amazon or Kindle web pages. Pictures come only from the two hosts below.
export type Get = (url: string) => Promise<Response>
export interface CoverBook { title: string; author: string | null; asin: string | null }

const IMAGE_HOSTS = new Set(['m.media-amazon.com', 'covers.openlibrary.org'])
const AUDIBLE = 'https://api.audible.co.uk/1.0/catalog/products'
const MAX_BYTES = 5_000_000
const DAY_MS = 86_400_000

export const imageUrlOk = (u: unknown): u is string => {
  if (typeof u !== 'string') return false
  try { const x = new URL(u); return x.protocol === 'https:' && IMAGE_HOSTS.has(x.hostname) } catch { return false }
}

// Lowercase, subtitle after ":" dropped, no punctuation, no leading The/A/An.
export const normTitle = (t: string) =>
  t.split(':')[0].toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim().replace(/^(the|a|an) /, '')

const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean)
// When we know the author, one of our surnames (last word of each name) must be a word of one of theirs.
export function authorOk(ours: string | null, theirs: string[]): boolean {
  if (!ours) return true
  const surnames = ours.split(/,|&|\band\b/i).map((n) => words(n).pop()).filter((x): x is string => !!x)
  const theirWords = new Set(theirs.flatMap(words))
  return surnames.some((s) => theirWords.has(s))
}

const json = async (get: Get, url: string): Promise<any | null> => {
  try { const r = await get(url); return r.ok ? await r.json() : null } catch { return null }
}

export async function findCoverUrl(book: CoverBook, get: Get): Promise<string | null> {
  if (book.asin) {
    const d = await json(get, `${AUDIBLE}/${encodeURIComponent(book.asin)}?${new URLSearchParams({ response_groups: 'media', image_sizes: '500' })}`)
    const u = d?.product?.product_images?.['500']
    if (imageUrlOk(u)) return u
  } else {
    const q = new URLSearchParams({ title: book.title, ...(book.author ? { author: book.author } : {}), num_results: '5', response_groups: 'media,contributors', image_sizes: '500' })
    const d = await json(get, `${AUDIBLE}?${q}`)
    for (const p of Array.isArray(d?.products) ? d.products : []) {
      const names = (Array.isArray(p?.authors) ? p.authors : []).map((a: any) => String(a?.name ?? ''))
      const u = p?.product_images?.['500']
      if (typeof p?.title === 'string' && normTitle(p.title) === normTitle(book.title) && authorOk(book.author, names) && imageUrlOk(u)) return u
    }
  }
  const q = new URLSearchParams({ title: book.title, ...(book.author ? { author: book.author } : {}), limit: '5', fields: 'title,author_name,cover_i' })
  const d = await json(get, `https://openlibrary.org/search.json?${q}`)
  for (const p of Array.isArray(d?.docs) ? d.docs : []) {
    if (typeof p?.title === 'string' && normTitle(p.title) === normTitle(book.title) && authorOk(book.author, Array.isArray(p.author_name) ? p.author_name.map(String) : []) && Number.isInteger(p.cover_i) && p.cover_i > 0) {
      const u = `https://covers.openlibrary.org/b/id/${p.cover_i}-M.jpg`
      if (imageUrlOk(u)) return u
    }
  }
  return null
}

// Open Library covers redirect to archive.org, so the host that counts is the one the bytes finally came from.
export const finalHostOk = (u: string) => {
  try { const h = new URL(u).hostname; return IMAGE_HOSTS.has(h) || h === 'archive.org' || h.endsWith('.archive.org') } catch { return false }
}
const isJpeg = (b: Uint8Array) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff

async function download(get: Get, url: string): Promise<Buffer | null> {
  if (!imageUrlOk(url)) return null
  try {
    const r = await get(url)
    if (!r.ok || (r.url && !finalHostOk(r.url))) return null
    const b = Buffer.from(await r.arrayBuffer())
    return b.length <= MAX_BYTES && isJpeg(b) ? b : null
  } catch { return null }
}

export interface CoverOpts { root?: string; sleep?: (ms: number) => Promise<void>; timeoutMs?: number }

// One pass: books without a cover, reading first, then want, then read, each tried at most once a day. Requests are 1 s apart, 15 s timeout each.
export async function fetchCovers(db: DatabaseSync, fetchFn: typeof fetch, now: string, limit = 20, o: CoverOpts = {}): Promise<number> {
  const root = o.root ?? process.cwd(), sleep = o.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)))
  let last = 0
    const get: Get = async (url) => {
    const wait = last + 1000 - Date.now()
    if (last && wait > 0) await sleep(wait)
    last = Date.now()
    return fetchFn(url, { signal: AbortSignal.timeout(o.timeoutMs ?? 15_000), redirect: 'follow' })
  }
  const since = new Date(Date.parse(now) - DAY_MS).toISOString()
  const rows = db.prepare(`SELECT id, title, author, asin FROM books WHERE cover IS NULL AND status != 'dropped' AND (cover_tried IS NULL OR cover_tried < ?)
    ORDER BY CASE status WHEN 'reading' THEN 0 WHEN 'want' THEN 1 ELSE 2 END, id DESC LIMIT ?`).all(since, limit) as { id: number; title: string; author: string | null; asin: string | null }[]
  let saved = 0
  for (const b of rows) {
    let ok = false
    try {
      const url = await findCoverUrl(b, get)
      const bytes = url ? await download(get, url) : null
      if (bytes) {
        const rel = `data/covers/${b.id}.jpg`, file = resolve(root, rel)
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(`${file}.tmp`, bytes); renameSync(`${file}.tmp`, file)
        db.prepare('UPDATE books SET cover = ?, cover_tried = ? WHERE id = ?').run(rel, now, b.id)
        ok = true; saved++
      }
    } catch { /* a failed book is only marked tried */ }
    if (!ok) db.prepare('UPDATE books SET cover_tried = ? WHERE id = ?').run(now, b.id)
  }
  return saved
}

// The server's runner: one pass at a time; kick() asks for a pass soon, many kicks make one.
export function createCoverRunner(run: () => Promise<unknown>, debounceMs = 20_000) {
  let running = false, timer: ReturnType<typeof setTimeout> | null = null
  const go = async () => { if (running) return; running = true; try { await run() } catch { /* tried again next pass */ } finally { running = false } }
  return { run: go, kick: () => { if (timer) return; timer = setTimeout(() => { timer = null; void go() }, debounceMs); timer.unref?.() } }
}
