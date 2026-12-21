import type { DatabaseSync } from 'node:sqlite'
import { gold, insertRow } from './ledger.js'

export interface Treat { id: number; title: string; price: number }

export function addTreat(db: DatabaseSync, title: string, price: number, at: string): Treat | null {
  const t = title.trim()
  if (!t || t.length > 60 || !Number.isInteger(price) || price < 1 || price > 100000) return null
  const id = Number(db.prepare('INSERT INTO treats (title, price, at) VALUES (?, ?, ?)').run(t, price, at).lastInsertRowid)
  return { id, title: t, price }
}

export const removeTreat = (db: DatabaseSync, id: number): boolean => db.prepare('UPDATE treats SET active = 0 WHERE id = ? AND active = 1').run(id).changes > 0

export const listTreats = (db: DatabaseSync): Treat[] => db.prepare('SELECT id, title, price FROM treats WHERE active = 1 ORDER BY id').all() as unknown as Treat[]

// The best match for words Robin said: exact title first, else the first title (3+ chars) contained in the words.
export function matchTreat(list: Treat[], words: string): Treat | null {
  const w = words.trim().toLowerCase()
  if (!w) return null
  return list.find((t) => t.title.toLowerCase() === w) ?? list.find((t) => t.title.length >= 3 && w.includes(t.title.toLowerCase())) ?? null
}

// Spending is his choice, so it is the one thing that takes gold away. Too little gold: nothing changes, and he is told how far off he is.
export function claimTreat(db: DatabaseSync, id: number, at: string): { ok: true; gold: number } | { ok: false; short: number } | null {
  const t = db.prepare('SELECT id, price FROM treats WHERE id = ? AND active = 1').get(id) as { id: number; price: number } | undefined
  if (!t) return null
  const have = gold(db)
  if (have < t.price) return { ok: false, short: t.price - have }
  const claim = Number(db.prepare('INSERT INTO treat_claims (treat_id, price, at) VALUES (?, ?, ?)').run(t.id, t.price, at).lastInsertRowid)
  insertRow(db, { reason: `claim:${claim}`, points: 0, gold: -t.price, at, stat: null, seen: 1 })
  return { ok: true, gold: have - t.price }
}
