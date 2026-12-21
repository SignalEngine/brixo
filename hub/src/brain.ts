import type { DatabaseSync } from 'node:sqlite'
import type { Side } from './types.js'

export type ItemKind = 'note' | 'link' | 'idea'

export interface Item {
  id: number
  kind: ItemKind
  side: Side
  text: string
  url: string | null
  title: string | null
  summary: string | null
  logId: number | null
  at: string
}

type Row = Record<string, any>

const toItem = (r: Row): Item => ({
  id: r.id, kind: r.kind, side: r.side, text: r.text, url: r.url, title: r.title, summary: r.summary, logId: r.log_id, at: r.at,
})

export function addItem(
  db: DatabaseSync,
  i: { kind: ItemKind; side: Side; text: string; url?: string | null; title?: string | null; summary?: string | null; logId?: number | null },
  at: string,
): Item {
  const r = db.prepare('INSERT INTO items (kind, side, text, url, title, summary, log_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(i.kind, i.side, i.text, i.url ?? null, i.title ?? null, i.summary ?? null, i.logId ?? null, at)
  return getItem(db, Number(r.lastInsertRowid))!
}

export const getItem = (db: DatabaseSync, id: number): Item | undefined => {
  const r = db.prepare('SELECT * FROM items WHERE id = ?').get(id) as Row | undefined
  return r ? toItem(r) : undefined
}

export const itemByLog = (db: DatabaseSync, logId: number): Item | undefined => {
  const r = db.prepare('SELECT * FROM items WHERE log_id = ?').get(logId) as Row | undefined
  return r ? toItem(r) : undefined
}

export const updateItemText = (db: DatabaseSync, id: number, text: string): void => {
  db.prepare('UPDATE items SET text = ? WHERE id = ?').run(text, id)
}

export const setItemSummary = (db: DatabaseSync, id: number, title: string | null, summary: string | null): void => {
  db.prepare('UPDATE items SET title = ?, summary = ? WHERE id = ?').run(title, summary, id)
}

export const deleteItem = (db: DatabaseSync, id: number): void => {
  db.prepare('DELETE FROM items WHERE id = ?').run(id)
}

export const deleteItemsByLog = (db: DatabaseSync, logId: number): void => {
  db.prepare('DELETE FROM items WHERE log_id = ?').run(logId)
}

export const latest = (db: DatabaseSync, limit = 20): Item[] =>
  (db.prepare('SELECT * FROM items ORDER BY at DESC, id DESC LIMIT ?').all(limit) as Row[]).map(toItem)

// FTS5 MATCH on the query's words, best first: bm25 (lower is better) minus a recency bonus that halves a month out.
export function search(db: DatabaseSync, query: string, nowIso: string, limit = 8): Item[] {
  const words = query.replace(/["*:()^-]/g, ' ').split(/\s+/).filter(Boolean)
  if (!words.length) return []
  // Each word is quoted so AND / OR / NOT / NEAR in a message are plain words, not FTS operators.
  const match = words.map((w) => `"${w}"`).join(' OR ')
  let rows: (Row & { score: number })[]
  try {
    rows = db.prepare('SELECT items.*, bm25(items_fts) AS score FROM items_fts JOIN items ON items.id = items_fts.rowid WHERE items_fts MATCH ?').all(match) as (Row & { score: number })[]
  } catch {
    return []
  }
  const now = Date.parse(nowIso)
  const rank = (r: Row & { score: number }) => r.score - 0.5 * Math.exp(-Math.max(0, now - Date.parse(r.at)) / 86_400_000 / 30)
  return rows.sort((a, b) => rank(a) - rank(b)).slice(0, limit).map(toItem)
}

// Every note log with no item yet becomes one. Safe to run on every start.
export function backfillNotes(db: DatabaseSync): number {
  const r = db.prepare(
    `INSERT INTO items (kind, side, text, log_id, at)
     SELECT 'note', side, COALESCE(NULLIF(raw, ''), NULLIF(name, ''), 'photo'), id, at FROM logs WHERE kind = 'note' AND id NOT IN (SELECT log_id FROM items WHERE log_id IS NOT NULL)`,
  ).run()
  return Number(r.changes)
}
