import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { DatabaseSync } from 'node:sqlite'
import { setPlace } from './bookMemory.js'
import { createStore } from './store.js'

// Live listening position, polled from his own Audible login through the same CLI as the daily export. Never prints or keeps auth.
export type AudibleApi = (endpoint: string, params: Record<string, string>) => Promise<unknown>
const AUTH_DIR = fileURLToPath(new URL('../data/audible', import.meta.url))
const POLL_EVERY_MS = 10 * 60_000
const MAX_ASINS = 20

// One audible CLI call at a time: the live poll and the release pass share one login, and two at once can fail (inferred from a failed first live release pass, 2026-11-07).
let queue: Promise<unknown> = Promise.resolve()
export const audibleApi: AudibleApi = (endpoint, params) => { const run = queue.then(() => callAudible(endpoint, params)); queue = run.catch(() => {}); return run }
const callAudible: AudibleApi = (endpoint, params) => new Promise((resolve, reject) => {
  const args = ['api', endpoint, ...Object.entries(params).flatMap(([k, v]) => ['-p', `${k}=${v}`])]
  execFile('audible', args, { env: { ...process.env, AUDIBLE_CONFIG_DIR: AUTH_DIR }, timeout: 60_000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
    if (err) return reject(new Error('audible api failed')) // stderr can hold account details: none of it is kept
    try { resolve(JSON.parse(stdout)) } catch { reject(new Error('audible api: not json')) }
  })
})

type Ch = { title: string; start: number; length: number }
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

// Leaves of the chapter tree, in time order (some books nest parts and sections).
function leaves(list: unknown, out: Ch[] = []): Ch[] {
  if (!Array.isArray(list)) return out
  for (const c of list) {
    if (!isObj(c)) continue
    if (Array.isArray(c.chapters) && c.chapters.length) leaves(c.chapters, out)
    else if (typeof c.title === 'string' && Number.isFinite(c.start_offset_ms) && Number.isFinite(c.length_ms)) out.push({ title: c.title.slice(0, 200), start: Number(c.start_offset_ms), length: Number(c.length_ms) })
  }
  return out.sort((a, b) => a.start - b.start)
}

const ONES = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const ONE = `(?:${ONES.slice(0, 9).join('|')})`, BELOW_100 = `(?:(?:${TENS.join('|')})(?:[ -]${ONE})?|${ONES.join('|')})`
const SPELLED = new RegExp(`^\\s*chapter\\s+(${ONE} hundred(?: (?:and )?${BELOW_100})?|${BELOW_100})\\b`, 'i')
const spelled = (words: string): number => words.toLowerCase().split(/[ -]/).reduce((n, w) => (w === 'hundred' ? n * 100 : n + (TENS.includes(w) ? (TENS.indexOf(w) + 2) * 10 : ONES.indexOf(w) + 1)), 0)

// "Chapter 12 - Name" = 12, "Chapter Twelve: Name" = 12, "Prologue" = 0; credits, thanks and anything else = null.
export function chapterNumber(title: string): number | null {
  if (/^\s*prologue\b/i.test(title)) return 0
  const m = /^\s*chapter\s+(\d{1,4})\b/i.exec(title)
  if (m) return Number(m[1])
  const w = SPELLED.exec(title.replace(/\s+/g, ' ').replace(/[\u2010\u2011]/g, '-')) // non-breaking spaces and hyphens too
  return w ? spelled(w[1]) : null
}

// Rows saved before spelled-out numbers were read have n = null. Numbers them and corrects the chapter of a place that came from Audible; status and pos_at stay, as he has not listened.
function renumberSaved(db: DatabaseSync): void {
  const rows = db.prepare('SELECT book_id, idx, title FROM book_chapters WHERE n IS NULL').all() as { book_id: number; idx: number; title: string }[]
  const fixed = new Set<number>()
  for (const r of rows) {
    const n = chapterNumber(r.title)
    if (n === null) continue
    db.prepare('UPDATE book_chapters SET n = ? WHERE book_id = ? AND idx = ?').run(n, r.book_id, r.idx)
    fixed.add(r.book_id)
  }
  for (const id of fixed) {
    const last = db.prepare('SELECT position_ms FROM book_listens WHERE book_id = ? ORDER BY id DESC LIMIT 1').get(id) as { position_ms: number } | undefined
    if (last) db.prepare("UPDATE books SET pos_chapter = ? WHERE id = ? AND pos_source = 'audible' AND pos_chapter IS NOT NULL").run(chapterAt(db, id, last.position_ms), id)
  }
}

// Fetched once per book: a book that already has rows is never asked again.
async function ensureChapters(db: DatabaseSync, api: AudibleApi, bookId: number, asin: string): Promise<void> {
  if ((db.prepare('SELECT count(*) AS n FROM book_chapters WHERE book_id = ?').get(bookId) as { n: number }).n) return
  const r = await api(`1.0/content/${asin}/metadata`, { response_groups: 'chapter_info' })
  const list = leaves(isObj(r) && isObj(r.content_metadata) && isObj(r.content_metadata.chapter_info) ? r.content_metadata.chapter_info.chapters : null)
  const ins = db.prepare('INSERT OR REPLACE INTO book_chapters (book_id, idx, n, title, start_ms, length_ms) VALUES (?, ?, ?, ?, ?, ?)')
  list.forEach((c, i) => ins.run(bookId, i, chapterNumber(c.title), c.title, c.start, c.length))
}

// The chapter he is in at position_ms: the last row that has started. A credits or other un-numbered row takes the number of the last numbered chapter before it; before any, null.
export function chapterAt(db: DatabaseSync, bookId: number, positionMs: number): number | null {
  const rows = db.prepare('SELECT n, start_ms FROM book_chapters WHERE book_id = ? AND start_ms <= ? ORDER BY start_ms').all(bookId, positionMs) as { n: number | null; start_ms: number }[]
  return rows.findLast((r) => r.n !== null)?.n ?? null
}

const runtimeMs = (db: DatabaseSync, bookId: number): number | null =>
  (db.prepare('SELECT max(start_ms + length_ms) AS t FROM book_chapters WHERE book_id = ?').get(bookId) as { t: number | null }).t

const isoOf = (heard: string): string | null => { const t = Date.parse(heard.replace(' ', 'T') + 'Z'); return Number.isFinite(t) ? new Date(t).toISOString() : null }

export type Listen = { bookId: number; positionMs: number; heardAt: string; prevAt: string | null; prevHeardAt: string | null; forward: boolean }

// One poll. Returns the samples that changed (new position or new heard time), oldest state first, so callers can react to a session starting.
export async function pollListening(db: DatabaseSync, api: AudibleApi, nowIso: string): Promise<Listen[]> {
  renumberSaved(db)
  const books = db.prepare("SELECT id, asin FROM books WHERE asin IS NOT NULL AND status IN ('reading', 'paused') ORDER BY coalesce(pos_at, '') DESC, id DESC LIMIT ?").all(MAX_ASINS) as { id: number; asin: string }[]
  if (!books.length) return []
  const r = await api('1.0/annotations/lastpositions', { asins: books.map((b) => b.asin).join(',') })
  const annots = isObj(r) && Array.isArray(r.asin_last_position_heard_annots) ? r.asin_last_position_heard_annots : []
  const changed: Listen[] = []
  for (const a of annots) {
    const book = isObj(a) ? books.find((b) => b.asin === a.asin) : undefined
    const lp = isObj(a) && isObj(a.last_position_heard) ? a.last_position_heard : null
    if (!book || !lp || typeof lp.position_ms !== 'number' || !Number.isFinite(lp.position_ms) || lp.position_ms < 0 || typeof lp.last_updated !== 'string') continue
    const heardAt = isoOf(lp.last_updated)
    if (!heardAt) continue
    const prev = db.prepare('SELECT at, position_ms, heard_at FROM book_listens WHERE book_id = ? ORDER BY id DESC LIMIT 1').get(book.id) as { at: string; position_ms: number; heard_at: string } | undefined
    const same = !!prev && prev.position_ms === lp.position_ms && prev.heard_at === heardAt
    // An unchanged sample is only done once its chapters exist; until then the next poll retries the list and the place.
    if (same && (db.prepare('SELECT 1 FROM book_chapters WHERE book_id = ? LIMIT 1').get(book.id))) continue
    try { await ensureChapters(db, api, book.id, book.asin) } catch { /* no chapter list yet: the place waits for the next poll */ }
    if (!same) db.prepare('INSERT INTO book_listens (book_id, at, position_ms, heard_at) VALUES (?, ?, ?, ?)').run(book.id, nowIso, lp.position_ms, heardAt)
    const chapter = chapterAt(db, book.id, lp.position_ms), total = runtimeMs(db, book.id)
    if (chapter !== null || total) {
      const pct = total ? Math.min(100, (lp.position_ms / total) * 100) : null
      // The daily export stamps pos_at with its sync time, not a listen time: a live sample beats it. A newer photo/chat place still wins.
      const cur = db.prepare('SELECT pos_source FROM books WHERE id = ?').get(book.id) as { pos_source: string | null }
      setPlace(db, book.id, { chapter, page: null, pct, source: 'audible' }, cur.pos_source === 'audible' ? nowIso : heardAt)
    }
    if (same) continue
    changed.push({ bookId: book.id, positionMs: lp.position_ms, heardAt, prevAt: prev?.at ?? null, prevHeardAt: prev?.heard_at ?? null, forward: !prev || lp.position_ms > prev.position_ms })
  }
  return changed
}

let running = false
// At most every 10 min; no login = a silent no-op, a failed call is tried again at the next window.
export async function audibleLiveTick(db: DatabaseSync, nowIso: string, api: AudibleApi = audibleApi, hasAuth: () => boolean = () => existsSync(join(AUTH_DIR, 'config.toml'))): Promise<Listen[]> {
  if (running || !hasAuth()) return []
  const store = createStore(db), last = store.getSetting('audible_live_at', '')
  if (last && Date.parse(nowIso) - Date.parse(last) < POLL_EVERY_MS) return []
  running = true
  try {
    store.setSetting('audible_live_at', nowIso)
    return await pollListening(db, api, nowIso)
  } catch { return [] } finally { running = false }
}
