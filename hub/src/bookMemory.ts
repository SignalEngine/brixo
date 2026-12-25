import type { DatabaseSync } from 'node:sqlite'
import type { Book } from './books.js'
import { toBook } from './books.js'
import { addDays, localDay, londonMinuteOfDay } from './day.js'

export type PlaceSource = 'photo' | 'chat' | 'audible' | 'kindle'
export type NoteSource = 'photo' | 'chat' | 'web' | 'research'
export interface Place { chapter: number | null; page: number | null; pct: number | null; at: string | null; source: PlaceSource | null }
export interface BookMemory {
  book: Book; place: Place
  notes: { id: number; chapter: number; title: string | null; note: string; source: NoteSource }[]
  characters: { name: string; facts: string[]; look: string | null; yours: boolean; firstChapter: number; description: string | null; personality: string | null; personalityYours: boolean; aliases: string[] }[]
  places: { name: string; firstChapter: number | null; description: string | null }[]
  tone: string | null; totalChapters: number | null; artStyle: string | null
  nextScene: string[]
  progress: { character: string; chapter: number; kind: string; text: string }[]
}

const parseList = (j: string | null): string[] => { try { const v = JSON.parse(j ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [] } catch { return [] } }
const norm = (t: string) => t.toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim()
const NUMS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty']
// Series numbering written differently by each store: "X Book Thirteen", "X, Book 13", "X 13" and "X 13: A LitRPG Adventure" are the same book.
const seriesNorm = (t: string) => norm(t.replace(/^(.*\d)\s*:.*$/, '$1')).replace(new RegExp(`\\bbook (\\d+|${NUMS.join('|')})$`), (_, n: string) => String(/\d/.test(n) ? n : NUMS.indexOf(n) + 1))

// Bounds for anything that becomes a chapter or page number: whole numbers only, a sane range, else null.
export const chapterNum = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 500 ? v : null)
export const pageNum = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5000 ? v : null)

// Equal after normalising first. Else the query inside exactly one stored title ("Brigands" -> "Brigands & Breadknives"; page headers drop subtitles).
// Never the stored title inside the query (Dune must not match "Dune Messiah"). exact: no containment at all.
// author: when both it and the stored author are set and neither contains the other, it is a different book with the same title.
export function findBook(db: DatabaseSync, title: string, opts: { exact?: boolean; author?: string | null } = {}): Book | null {
  const want = norm(title)
  if (!want) return null
  const wantAuthor = opts.author ? norm(opts.author) : ''
  const rows = (db.prepare('SELECT * FROM books ORDER BY id').all() as (Parameters<typeof toBook>[0] & { pos_at: string | null })[]).filter((r) => {
    const a = r.author ? norm(r.author) : ''
    return !wantAuthor || !a || a.includes(wantAuthor) || wantAuthor.includes(a)
  })
  // Several books can share a title: his author first, then one with no author, then the one being read, newest place, highest id.
  const rank = (r: (typeof rows)[number]) => (wantAuthor && r.author && norm(r.author) === wantAuthor ? 0 : !r.author ? 1 : 2)
  const best = (c: typeof rows) => [...c].sort((x, y) => rank(x) - rank(y) || Number(y.status === 'reading') - Number(x.status === 'reading') || (y.pos_at ?? '').localeCompare(x.pos_at ?? '') || y.id - x.id)[0]
  let hit = best(rows.filter((r) => norm(r.title) === want))
  if (!hit) { const sw = seriesNorm(title); hit = best(rows.filter((r) => seriesNorm(r.title) === sw)) }
  if (!hit && !opts.exact) {
    const part = rows.filter((r) => norm(r.title).includes(want))
    if (part.length === 1) hit = part[0]
  }
  return hit ? toBook(hit) : null
}

// The book he is reading whose place was set last.
export function newestReading(db: DatabaseSync): Book | null {
  const r = db.prepare("SELECT * FROM books WHERE status = 'reading' ORDER BY coalesce(pos_at, '') DESC, id DESC LIMIT 1").get() as Parameters<typeof toBook>[0] | undefined
  return r ? toBook(r) : null
}

// lastNight: his morning answer about last night's reading (a page reply before noon); every other place is credited to its own day.
export function setPlace(db: DatabaseSync, bookId: number, p: Omit<Place, 'at'>, at: string, lastNight = false): void {
  const cur = db.prepare('SELECT pos_at, pos_chapter, pos_page, pos_pct, status_set_at, status_set_chapter, status_set_pct FROM books WHERE id = ?').get(bookId) as { pos_at: string | null; pos_chapter: number | null; pos_page: number | null; pos_pct: number | null; status_set_at: string | null; status_set_chapter: number | null; status_set_pct: number | null } | undefined
  if (!cur || (cur.pos_at && cur.pos_at > at)) return
  // A chapter-only place in the chapter he is already in keeps the page we know, so it cannot reopen later pages.
  const page = p.page === null && p.chapter !== null && p.chapter === cur.pos_chapter ? cur.pos_page : p.page
  // His own word (photo, chat) always starts the book. A sync (Kindle, Audible) only does when the place moved forward, so it cannot undo "Not started" or "Paused". read and dropped never change.
  const own = p.source === 'photo' || p.source === 'chat'
  const flip = movedForward(db, bookId, cur, p) || own ? "CASE WHEN status IN ('want', 'paused', 'reading') THEN 'reading' ELSE status END" : 'status'
  db.prepare(`UPDATE books SET pos_chapter = ?, pos_page = ?, pos_pct = ?, pos_at = ?, pos_source = ?, status = ${flip} WHERE id = ?`)
    .run(p.chapter, page, p.pct, at, p.source, bookId)
  // A page he gave is a mark. His morning page answer (before noon London) is about last night, so it belongs to the day before.
  if (p.page !== null) {
    const day = lastNight && londonMinuteOfDay(at) < 12 * 60 ? addDays(localDay(at), -1) : localDay(at)
    db.prepare('INSERT INTO page_marks (book_id, page, at, day) VALUES (?, ?, ?, ?)').run(bookId, p.page, at, day)
  }
}

type Baseline = { pos_chapter: number | null; pos_pct: number | null; status_set_at: string | null; status_set_chapter: number | null; status_set_pct: number | null }

// Forward = past the place he had when he set the status by hand; with no hand-set status, past the current place. A backward sync never moves that baseline.
// He set the status while no % was known: the first % seen afterwards becomes the baseline, not a move.
function movedForward(db: DatabaseSync, bookId: number, cur: Baseline, p: { chapter: number | null; pct: number | null }): boolean {
  const adopt = cur.status_set_at !== null && cur.status_set_pct === null && p.pct !== null
  if (adopt) db.prepare('UPDATE books SET status_set_pct = ? WHERE id = ?').run(p.pct, bookId)
  const baseCh = cur.status_set_at ? cur.status_set_chapter : cur.pos_chapter, basePct = cur.status_set_at ? cur.status_set_pct : cur.pos_pct
  return (p.chapter !== null && (baseCh === null || p.chapter > baseCh)) || (!adopt && p.pct !== null && (basePct === null || p.pct > basePct))
}

// A sync % for a book whose place came from a photo or chat: the place he gave stays, but the % is kept and a forward move still resumes a want/paused book.
export function syncPct(db: DatabaseSync, bookId: number, pct: number): void {
  const cur = db.prepare('SELECT pos_chapter, pos_pct, status_set_at, status_set_chapter, status_set_pct FROM books WHERE id = ?').get(bookId) as Baseline | undefined
  if (!cur) return
  const flip = movedForward(db, bookId, cur, { chapter: null, pct }) ? ", status = CASE WHEN status IN ('want', 'paused') THEN 'reading' ELSE status END" : ''
  db.prepare(`UPDATE books SET pos_pct = ?${flip} WHERE id = ?`).run(pct, bookId)
}

// A finished flag from a sync (Kindle read mark, Audible is_finished). A hand-set want/paused book becomes Read only when the flag is new
// (not already finished at the last sync); otherwise a stale flag would undo his status. Returns true when the book became Read.
// finished null = the sync could not tell (no ribbon read, empty field): nothing is remembered and nothing changes.
export function syncFinished(db: DatabaseSync, bookId: number, source: 'audible' | 'kindle', finished: boolean | null): boolean {
  if (finished === null) return false
  const col = source === 'audible' ? 'sync_finished_audible' : 'sync_finished_kindle' // one flag per source, so one source's stale flag is never "new" for the other
  const b = db.prepare(`SELECT status, status_set_at, ${col} AS seen FROM books WHERE id = ?`).get(bookId) as { status: string; status_set_at: string | null; seen: number | null }
  db.prepare(`UPDATE books SET ${col} = ? WHERE id = ?`).run(finished ? 1 : 0, bookId)
  if (!finished) return false
  if (b.status === 'read') return true
  // New = this source said not finished last time, or never saw the book (NULL).
  if ((b.status === 'want' || b.status === 'paused' || b.status === 'reading') && b.status_set_at && b.seen === 1) return false // a re-read he set by hand counts too
  db.prepare("UPDATE books SET status = 'read' WHERE id = ?").run(bookId)
  return true
}

// An Audible % with no chapter of his own becomes one: floor(pct/100 x total). visible() shows only chapters below the place, so he sees up to one chapter short of the last finished one. Below chapter 1 = unknown.
export function placeFromPct(pct: number | null, total: number | null): number | null {
  if (pct === null || total === null || total < 1) return null
  const ch = Math.floor((pct / 100) * total)
  return ch >= 1 ? Math.min(ch, total) : null
}

// Photo and chat notes each keep their own row and page (the spoiler rule reads the page). A web note replaces the chapter's web row. Returns the row id.
export function addNote(db: DatabaseSync, bookId: number, n: { chapter: number; page: number | null; note: string; source: NoteSource }, at: string): number {
  if (n.source === 'web') {
    const row = db.prepare("SELECT id FROM book_notes WHERE book_id = ? AND chapter = ? AND source = 'web'").get(bookId, n.chapter) as { id: number } | undefined
    if (row) { db.prepare('UPDATE book_notes SET note = ?, page = ?, at = ? WHERE id = ?').run(n.note, n.page, at, row.id); return row.id }
  }
  return Number(db.prepare('INSERT INTO book_notes (book_id, chapter, page, note, source, at) VALUES (?, ?, ?, ?, ?, ?)').run(bookId, n.chapter, n.page, n.note, n.source, at).lastInsertRowid)
}

// Upserts the character; the look rides on the fact so it is hidden with it. Returns the fact id.
export function addFact(db: DatabaseSync, bookId: number, f: { name: string; chapter: number; page: number | null; fact: string; look: string | null }, at: string): number {
  db.prepare('INSERT INTO book_characters (book_id, name, look, at, look_chapter) VALUES (?, ?, ?, ?, ?) ON CONFLICT (book_id, lower(name)) DO UPDATE SET look = CASE WHEN look_src = \'james\' THEN look ELSE coalesce(excluded.look, look) END, look_chapter = CASE WHEN excluded.look IS NULL THEN look_chapter ELSE max(coalesce(look_chapter, 0), excluded.look_chapter) END').run(bookId, f.name, f.look, at, f.chapter)
  const c = db.prepare('SELECT id FROM book_characters WHERE book_id = ? AND lower(name) = lower(?)').get(bookId, f.name) as { id: number }
  return Number(db.prepare('INSERT INTO book_character_facts (character_id, chapter, page, fact, look, at) VALUES (?, ?, ?, ?, ?, ?)').run(c.id, f.chapter, f.page, f.fact, f.look, at).lastInsertRowid)
}

// The spoiler rule, written once. Photo and chat data show up to his page; web notes only for finished chapters.
export function visible(place: Pick<Place, 'chapter' | 'page'>, chapter: number, page: number | null, source: NoteSource | 'fact' = 'fact'): boolean {
  if (place.chapter === null) return false // fail closed: with no chapter nothing is known to be behind him
  if (chapter < place.chapter) return true
  if (source === 'web' || source === 'research') return false
  // Unknown page: only items with no page of their own show. When unsure, hide.
  if (chapter !== place.chapter) return false
  return place.page === null ? page === null : page === null || page <= place.page
}

// maxChapter: art of chapter N must not learn facts from later chapters, so facts past N are left out (notes are the caller's to filter).
// maxPage: within maxChapter, facts on later pages are left out too (a scene sticks to the page it was asked for).
export function bookMemory(db: DatabaseSync, bookId: number, opts: { maxChapter?: number; maxPage?: number } = {}): BookMemory | null {
  const r = db.prepare('SELECT * FROM books WHERE id = ?').get(bookId) as (Parameters<typeof toBook>[0] & { pos_chapter: number | null; pos_page: number | null; pos_pct: number | null; pos_at: string | null; pos_source: PlaceSource | null; total_chapters: number | null; tone: string | null; art_style: string | null }) | undefined
  if (!r) return null
  const place: Place = { chapter: r.pos_chapter ?? placeFromPct(r.pos_pct, r.total_chapters), page: r.pos_page, pct: r.pos_pct, at: r.pos_at, source: r.pos_source }
  // A finished book shows everything; otherwise the rule above.
  const all = r.status === 'read'
  const show = (chapter: number, page: number | null, source: NoteSource | 'fact' = 'fact') => all || visible(place, chapter, page, source)
  const notes = (db.prepare("SELECT id, chapter, title, page, note, source FROM book_notes WHERE book_id = ? ORDER BY chapter, (source = 'research'), id").all(bookId) as { id: number; chapter: number; title: string | null; page: number | null; note: string; source: NoteSource }[])
    .filter((n) => show(n.chapter, n.page, n.source))
    .map(({ id, chapter, title, note, source }) => ({ id, chapter, title, note, source }))
  const chars = db.prepare('SELECT id, name, aliases, first_chapter, description, personality, look, look_src FROM book_characters WHERE book_id = ? ORDER BY id').all(bookId) as { id: number; look: string | null; look_src: string | null; name: string; aliases: string | null; first_chapter: number | null; description: string | null; personality: string | null }[]
  const facts = db.prepare('SELECT chapter, page, fact, look, source FROM book_character_facts WHERE character_id = ? ORDER BY chapter, coalesce(page, 0), id')
  const seen: { name: string; chapter: number; page: number }[] = []
  const characters: BookMemory['characters'] = []
  for (const c of chars) {
    const vis = (facts.all(c.id) as { chapter: number; page: number | null; fact: string; look: string | null; source: string | null }[]).filter((f) => show(f.chapter, f.page, f.source === 'research' ? 'research' : 'fact') && f.chapter <= (opts.maxChapter ?? Infinity) && !(f.chapter === opts.maxChapter && opts.maxPage !== undefined && f.page !== null && f.page > opts.maxPage))
    const known = c.first_chapter !== null && c.first_chapter <= (opts.maxChapter ?? Infinity) && show(c.first_chapter, null, 'research') // description is "as first met"
    const yours = c.look_src === 'james' && !!c.look
    if (!vis.length && !known) continue // his fix does not lift the chapter gate: a comic-only character with no chapter stays out of People
    if (vis.length) { const last = vis[vis.length - 1]; seen.push({ name: c.name, chapter: last.chapter, page: last.page ?? 0 }) }
    characters.push({
      name: c.name, facts: vis.map((f) => f.fact), yours, look: yours && c.look ? c.look : [...vis].reverse().find((f) => f.look)?.look ?? null, // his own correction shows whatever page he is on
      firstChapter: Math.min(vis[0]?.chapter ?? 1e9, known ? c.first_chapter! : 1e9), // 1e9 sorts last, like a place with no chapter
      description: known ? c.description : null, personality: c.personality || (known ? c.description : null), personalityYours: !!c.personality, aliases: known ? parseList(c.aliases) : [],
    })
  }
  const places = (db.prepare('SELECT name, first_chapter, description FROM book_places WHERE book_id = ? ORDER BY coalesce(first_chapter, 1e9), id').all(bookId) as { name: string; first_chapter: number | null; description: string | null }[])
    .filter((x) => x.first_chapter !== null && x.first_chapter <= (opts.maxChapter ?? Infinity) && show(x.first_chapter, null, 'research'))
    .map((x) => ({ name: x.name, firstChapter: x.first_chapter, description: x.description }))
  // Progression is research-owned, so it shows exactly when a research fact does: chapters behind his place.
  const progress = (db.prepare('SELECT character, chapter, kind, text FROM book_progress WHERE book_id = ? ORDER BY chapter, id').all(bookId) as BookMemory['progress'])
    .filter((p) => p.chapter <= (opts.maxChapter ?? Infinity) && show(p.chapter, null, 'research'))
  characters.sort((a, b) => a.firstChapter - b.firstChapter)
  const pc = place.chapter
  const nextScene = pc === null ? [] : seen.filter((s) => s.chapter >= pc - 1 && s.chapter <= pc).sort((a, b) => a.chapter - b.chapter || a.page - b.page).map((s) => s.name)
  return { book: toBook(r), place, notes, characters, places, tone: r.tone, totalChapters: r.total_chapters, artStyle: r.art_style, nextScene, progress }
}

// ---- Undo: one row per book-page photo or chat place, so the app's Undo can put it all back ----
const POS = 'pos_chapter, pos_page, pos_pct, pos_at, pos_source'
export function startUndo(db: DatabaseSync, bookId: number, at: string): number {
  const r = db.prepare(`SELECT ${POS}, status FROM books WHERE id = ?`).get(bookId) as (Record<string, unknown> & { status: string }) | undefined
  const { status, ...place } = r ?? { status: null }
  return Number(db.prepare("INSERT INTO book_undo (book_id, prev_place, prev_status, note_ids, fact_ids, at) VALUES (?, ?, ?, '[]', '[]', ?)").run(bookId, r ? JSON.stringify(place) : null, status ?? null, at).lastInsertRowid)
}
// Call after the action has set the place: Undo only puts the old place back while this is still current.
export function undoPlaced(db: DatabaseSync, undoId: number): void {
  const u = db.prepare('SELECT book_id FROM book_undo WHERE id = ?').get(undoId) as { book_id: number } | undefined
  const r = u && db.prepare(`SELECT ${POS}, status FROM books WHERE id = ?`).get(u.book_id) as (Record<string, unknown> & { status: string }) | undefined
  if (r) { const { status, ...place } = r; db.prepare('UPDATE book_undo SET new_place = ?, new_status = ? WHERE id = ?').run(JSON.stringify(place), status, undoId) }
}
export function undoAdd(db: DatabaseSync, undoId: number, col: 'note_ids' | 'fact_ids', id: number): void {
  const row = db.prepare(`SELECT ${col} AS ids FROM book_undo WHERE id = ?`).get(undoId) as { ids: string } | undefined
  if (row) db.prepare(`UPDATE book_undo SET ${col} = ? WHERE id = ?`).run(JSON.stringify([...JSON.parse(row.ids), id]), undoId)
}
// Book undos run newest first, so a later place is undone before the earlier one it was built on. Other keys keep their slots.
export function undoOrder(keys: string[]): string[] {
  const books = keys.filter((k) => k.startsWith('book:')).sort((a, b) => Number(b.slice(5)) - Number(a.slice(5)))
  return keys.map((k) => (k.startsWith('book:') ? books.shift()! : k))
}
export function undoBook(db: DatabaseSync, undoId: number): boolean {
  const u = db.prepare('SELECT * FROM book_undo WHERE id = ?').get(undoId) as { book_id: number; prev_place: string | null; prev_status: string | null; new_place: string | null; new_status: string | null; note_ids: string; fact_ids: string } | undefined
  if (!u) return false
  for (const id of JSON.parse(u.note_ids) as number[]) db.prepare('DELETE FROM book_notes WHERE id = ?').run(id)
  for (const id of JSON.parse(u.fact_ids) as number[]) db.prepare('DELETE FROM book_character_facts WHERE id = ?').run(id)
  db.prepare('DELETE FROM book_characters WHERE book_id = ? AND research = 0 AND look_src IS NOT \'james\' AND NOT EXISTS (SELECT 1 FROM book_character_facts f WHERE f.character_id = book_characters.id)').run(u.book_id)
  // Anything newer (another photo, a later place) wins: then the place and status stay as they are.
  const now = db.prepare(`SELECT ${POS}, status FROM books WHERE id = ?`).get(u.book_id) as (Record<string, unknown> & { status: string }) | undefined
  if (now) {
    const { status, ...place } = now
    if (u.prev_place && u.new_place && JSON.stringify(place) === u.new_place) {
      const p = JSON.parse(u.prev_place) as Record<string, unknown>
      { const np = JSON.parse(u.new_place) as { pos_at: string; pos_page: number | null }; db.prepare('DELETE FROM page_marks WHERE id = (SELECT max(id) FROM page_marks WHERE book_id = ? AND at = ? AND page IS ?)').run(u.book_id, np.pos_at, np.pos_page) } // the page he took back is no reading
      db.prepare('UPDATE books SET pos_chapter = ?, pos_page = ?, pos_pct = ?, pos_at = ?, pos_source = ?, status = CASE WHEN status = ? THEN coalesce(?, status) ELSE status END WHERE id = ?').run(p.pos_chapter as number | null, p.pos_page as number | null, p.pos_pct as number | null, p.pos_at as string | null, p.pos_source as string | null, u.new_status, u.prev_status, u.book_id)
    }
  }
  db.prepare('DELETE FROM book_undo WHERE id = ?').run(undoId)
  return true
}
