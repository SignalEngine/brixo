import type { DatabaseSync } from 'node:sqlite'

export const BOOK_STATUSES = ['want', 'reading', 'paused', 'read', 'dropped'] as const
export type BookStatus = (typeof BOOK_STATUSES)[number]
export const isBookStatus = (v: unknown): v is BookStatus => BOOK_STATUSES.includes(v as BookStatus)

export const BOOK_FORMATS = ['audio', 'paper', 'kindle'] as const
export type BookFormat = (typeof BOOK_FORMATS)[number]
export const isBookFormat = (v: unknown): v is BookFormat => BOOK_FORMATS.includes(v as BookFormat)

export interface BookListPlace { chapter: number | null; page: number | null; pct: number | null; at: string | null }
export interface Book {
  id: number; title: string; author: string | null; mailId: number | null; status: BookStatus; at: string
  format: BookFormat | null; place: BookListPlace; cover: boolean; sortOrder: number | null
}

type Row = {
  id: number; title: string; author: string | null; mail_id: number | null; status: BookStatus; at: string
  format?: BookFormat | null; pos_chapter?: number | null; pos_page?: number | null; pos_pct?: number | null; pos_at?: string | null; cover?: string | null; sort_order?: number | null
}
export const toBook = (r: Row): Book => ({
  id: r.id, title: r.title, author: r.author, mailId: r.mail_id, status: r.status, at: r.at,
  format: r.format ?? null,
  place: { chapter: r.pos_chapter ?? null, page: r.pos_page ?? null, pct: r.pos_pct ?? null, at: r.pos_at ?? null },
  cover: Boolean(r.cover), sortOrder: r.sort_order ?? null,
})

// A second add of the same title + author adds nothing: returns null.
export function addBook(db: DatabaseSync, b: { title: string; author?: string | null; mailId?: number | null }, at: string): Book | null {
  const r = db.prepare('INSERT OR IGNORE INTO books (title, author, mail_id, at) VALUES (?, ?, ?, ?)').run(b.title, b.author ?? null, b.mailId ?? null, at)
  return r.changes ? toBook(db.prepare('SELECT * FROM books WHERE id = ?').get(Number(r.lastInsertRowid)) as Row) : null
}

// Want and reading first, then read; dropped hidden. Newest first inside each group.
export function listBooks(db: DatabaseSync): Book[] {
  return (db.prepare("SELECT * FROM books WHERE status != 'dropped' ORDER BY (status = 'read'), id DESC").all() as Row[]).map(toBook)
}

export function setBookStatus(db: DatabaseSync, id: number, status: BookStatus): Book | null {
  // Remember the place at this moment: a sync may move a hand-set want/paused book only past it (see syncPastBaseline).
  db.prepare('UPDATE books SET status = ?, status_set_pct = pos_pct, status_set_chapter = pos_chapter, status_set_at = ? WHERE id = ?').run(status, new Date().toISOString(), id)
  const r = db.prepare('SELECT * FROM books WHERE id = ?').get(id) as Row | undefined
  return r ? toBook(r) : null
}

export function setBookFormat(db: DatabaseSync, id: number, format: BookFormat): Book | null {
  db.prepare('UPDATE books SET format = ? WHERE id = ?').run(format, id)
  const r = db.prepare('SELECT * FROM books WHERE id = ?').get(id) as Row | undefined
  return r ? toBook(r) : null
}
