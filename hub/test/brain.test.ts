import { describe, it, expect } from 'vitest'
import { addItem, backfillNotes, deleteItem, getItem, latest, search, updateItemText } from '../src/brain.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'

const NOW = '2026-10-29T12:00:00.000Z'
const mk = () => openDb(':memory:')
const add = (db: ReturnType<typeof mk>, text: string, at = NOW, extra: object = {}) => addItem(db, { kind: 'idea', side: 'work', text, ...extra }, at)

describe('brain items', () => {
  it('addItem returns the stored item and search finds it', () => {
    const db = mk()
    const it1 = add(db, 'gym app for lifters')
    expect(it1).toMatchObject({ kind: 'idea', side: 'work', text: 'gym app for lifters', url: null, title: null, summary: null, logId: null, at: NOW })
    expect(search(db, 'gym', NOW).map((i) => i.id)).toEqual([it1.id])
  })

  it('FTS stays in sync on insert, update and delete', () => {
    const db = mk()
    const a = add(db, 'quote for acme')
    expect(search(db, 'acme', NOW)).toHaveLength(1)
    updateItemText(db, a.id, 'quote for globex')
    expect(search(db, 'acme', NOW)).toHaveLength(0)
    expect(search(db, 'globex', NOW)).toHaveLength(1)
    deleteItem(db, a.id)
    expect(search(db, 'globex', NOW)).toHaveLength(0)
    expect(getItem(db, a.id)).toBeUndefined()
  })

  it('a link summary written later is searchable', () => {
    const db = mk()
    const l = addItem(db, { kind: 'link', side: 'life', text: 'https://x.test/a', url: 'https://x.test/a' }, NOW)
    expect(search(db, 'sourdough', NOW)).toHaveLength(0)
    db.prepare('UPDATE items SET title = ?, summary = ? WHERE id = ?').run('Bread', 'How to bake sourdough', l.id)
    expect(search(db, 'sourdough', NOW).map((i) => i.id)).toEqual([l.id])
  })

  it('strips FTS syntax and never throws on garbage', () => {
    const db = mk()
    add(db, 'foo bar baz')
    expect(() => search(db, '"foo* (bar', NOW)).not.toThrow()
    expect(search(db, '"foo* (bar', NOW)).toHaveLength(1)
    for (const q of ['', '   ', '"*:()^-', 'AND', 'NOT', 'OR NEAR', "it's", 'a-b']) expect(() => search(db, q, NOW)).not.toThrow()
    expect(search(db, '', NOW)).toEqual([])
    expect(search(db, '"*:()^-', NOW)).toEqual([])
  })

  it('ranks a recent item above an older equal match', () => {
    const db = mk()
    const old = add(db, 'pricing page idea', '2026-08-01T12:00:00.000Z')
    const fresh = add(db, 'pricing page idea', '2026-10-28T12:00:00.000Z')
    expect(search(db, 'pricing', NOW).map((i) => i.id)).toEqual([fresh.id, old.id])
  })

  it('limit caps results', () => {
    const db = mk()
    for (let i = 0; i < 12; i++) add(db, `lift note ${i}`)
    expect(search(db, 'lift', NOW)).toHaveLength(8)
    expect(search(db, 'lift', NOW, 3)).toHaveLength(3)
  })

  it('latest returns newest first, capped', () => {
    const db = mk()
    const a = add(db, 'one', '2026-10-01T00:00:00.000Z')
    const b = add(db, 'two', '2026-10-02T00:00:00.000Z')
    expect(latest(db, 20).map((i) => i.id)).toEqual([b.id, a.id])
    expect(latest(db, 1)).toHaveLength(1)
  })

  it('backfill turns existing note logs into items once', () => {
    const db = mk()
    const store = createStore(db)
    const blank = { value: null, unit: null, kcal: null, proteinG: null, carbsG: null, fatG: null, photoPath: null }
    const note = store.addLog({ ...blank, kind: 'note', side: 'work', name: 'old note', raw: 'old note about invoices', at: NOW })
    store.addLog({ ...blank, kind: 'habit', side: 'life', name: 'legs', raw: 'legs', at: NOW })
    expect(backfillNotes(db)).toBe(1)
    expect(backfillNotes(db)).toBe(0)
    const items = search(db, 'invoices', NOW)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ kind: 'note', side: 'work', logId: note.id, at: NOW })
    expect(db.prepare('SELECT COUNT(*) AS n FROM items').get()).toEqual({ n: 1 })
  })

  it('backfill indexes an empty-text photo note by its name', () => {
    const db = mk()
    const store = createStore(db)
    const blank = { value: null, unit: null, kcal: null, proteinG: null, carbsG: null, fatG: null, photoPath: 'p.jpg' }
    store.addLog({ ...blank, kind: 'note', side: 'life', name: '', raw: '', at: NOW })
    expect(backfillNotes(db)).toBe(1)
    expect((db.prepare('SELECT text FROM items').get() as any).text).toBe('photo')
  })
})
