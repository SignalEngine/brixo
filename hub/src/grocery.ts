import type { DatabaseSync } from 'node:sqlite'
import type { GroceryItem } from './ai.js'
import { kitchenAdd, saveFood } from './foods.js'

// A grocery-order screenshot becomes one open order; later screenshots within 15 minutes join it.
const MERGE_MS = 15 * 60_000
export type GroceryStatus = 'asked' | 'adding' | 'added' | 'advised'
type OrderRow = { id: number; at: string; items: string; status: GroceryStatus }

export function groceryOrderAdd(db: DatabaseSync, items: GroceryItem[], at: string): { id: number; merged: boolean; added: number; total: number } {
  const open = db.prepare("SELECT * FROM grocery_orders WHERE status = 'asked' AND at >= ? AND at <= ? ORDER BY id DESC LIMIT 1")
    .get(new Date(Date.parse(at) - MERGE_MS).toISOString(), at) as OrderRow | undefined
  const have = open ? (JSON.parse(open.items) as GroceryItem[]) : []
  const key = (i: GroceryItem) => (shortName(i.name) || i.name).toLowerCase() // same key addOrder saves under
  const seen = new Set(have.map(key))
  const fresh = items.filter((i) => !seen.has(key(i)) && seen.add(key(i)))
  const all = [...have, ...fresh]
  if (!open) {
    const id = Number(db.prepare('INSERT INTO grocery_orders (at, items) VALUES (?, ?)').run(at, JSON.stringify(all)).lastInsertRowid)
    return { id, merged: false, added: all.length, total: all.length }
  }
  db.prepare('UPDATE grocery_orders SET items = ? WHERE id = ?').run(JSON.stringify(all), open.id)
  return { id: open.id, merged: true, added: fresh.length, total: all.length }
}

// ---- Open Food Facts: label numbers per 100 g ----
export type Per100 = GroceryItem['per100']
export type OffOpts = { gapMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number; timeoutMs?: number }
const GAP_MS = 6500 // OFF allows about 10 searches a minute
const RETRIES = 2
let lastStart = 0
let queue: Promise<void> = Promise.resolve() // one shared line: jobs and retries take their turn, so starts are always gapMs apart
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

type OffProduct = { brands?: unknown; nutriments?: Record<string, unknown> }
const n100 = (p: OffProduct, k: string) => (typeof p.nutriments?.[k] === 'number' ? (p.nutriments[k] as number) : 0)

export async function offLookup(name: string, fetchFn: typeof fetch, o: OffOpts = {}): Promise<Per100 | null> {
  const gap = o.gapMs ?? GAP_MS, sleep = o.sleep ?? wait, now = o.now ?? Date.now
  const first = name.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
  const url = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(name)}&json=1&page_size=3&fields=product_name,brands,nutriments,serving_size`
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    const turn = queue.then(async () => {
      const due = lastStart + gap - now()
      if (due > 0) await sleep(due)
      lastStart = now()
    })
    queue = turn.catch(() => {})
    await turn
    try {
      const res = await fetchFn(url, { headers: { 'User-Agent': 'LifeHub/1.0 (personal)' }, signal: AbortSignal.timeout(o.timeoutMs ?? 15_000) })
      if (res.status >= 500 || res.status === 429) continue
      if (!res.ok) return null
      const products = ((await res.json()) as { products?: OffProduct[] }).products ?? []
      const p = products.find((x) => typeof x.nutriments?.['energy-kcal_100g'] === 'number' && (typeof x.brands !== 'string' || !x.brands.trim() || x.brands.toLowerCase().includes(first)))
      return p ? { kcal: n100(p, 'energy-kcal_100g'), proteinG: n100(p, 'proteins_100g'), carbsG: n100(p, 'carbohydrates_100g'), fatG: n100(p, 'fat_100g'), fibreG: n100(p, 'fiber_100g') } : null
    } catch { /* timeout or network error: retry */ }
  }
  return null
}

// The printed name without its pack size: "Arla Protein Yogurt - Passionfruit & Papaya 200g" -> "... Papaya".
export const shortName = (name: string): string =>
  name.replace(/\b\d+(?:\.\d+)?\s*(?:x\s*\d+(?:\.\d+)?\s*)?(?:g|kg|ml|litres?|liters?|l|cl|pints?|pt|oz|pack|pk)\b/gi, ' ').replace(/\s+/g, ' ').replace(/\s+,/g, ',').replace(/[\s,\-–]+$/, '').trim()

// ---- Ordered: label foods + kitchen ----
const r1 = (n: number) => Math.round(n * 10) / 10
export async function addOrder(db: DatabaseSync, id: number, fetchFn: typeof fetch, at: string, o: OffOpts = {}): Promise<{ n: number; estimates: string[] }> {
  const row = db.prepare('SELECT items FROM grocery_orders WHERE id = ?').get(id) as { items: string } | undefined
  const items = row ? (JSON.parse(row.items) as GroceryItem[]) : []
  const estimates: string[] = []
  for (const it of items) {
    const short = shortName(it.name) || it.name
    const label = await offLookup(it.name, fetchFn, o)
    const p = label ?? it.per100
    if (!label) estimates.push(short)
    const f = it.unitGrams ? it.unitGrams / 100 : 1
    saveFood(db, { name: short, unit: it.unit, kcal: Math.round(p.kcal * f), proteinG: r1(p.proteinG * f), carbsG: r1(p.carbsG * f), fatG: r1(p.fatG * f), fibreG: r1(p.fibreG * f), aliases: [it.name.toLowerCase()], source: label ? 'label' : 'estimate' }, at)
    kitchenAdd(db, short, it.pack ? (it.count > 1 ? `${it.count} x ${it.pack}` : it.pack) : it.count > 1 ? String(it.count) : null, at)
  }
  db.prepare("UPDATE grocery_orders SET status = 'added' WHERE id = ?").run(id)
  return { n: items.length, estimates }
}

// A tap claims the order before anything runs, so a double tap runs once. Ordered works from asked or advised; Not yet only from asked.
export function claimOrder(db: DatabaseSync, id: number, from: GroceryStatus[], to: GroceryStatus): { items: GroceryItem[] } | { reply: string } {
  const row = db.prepare('SELECT items, status FROM grocery_orders WHERE id = ?').get(id) as { items: string; status: GroceryStatus } | undefined
  if (!row) return { reply: "I don't know that order any more." }
  const ph = from.map(() => '?').join(',')
  if (db.prepare(`UPDATE grocery_orders SET status = ? WHERE id = ? AND status IN (${ph})`).run(to, id, ...from).changes !== 1) return { reply: row.status === 'added' ? 'Already added.' : row.status === 'adding' ? 'Still adding.' : 'Already answered.' }
  return { items: JSON.parse(row.items) as GroceryItem[] }
}
export const reopenOrder = (db: DatabaseSync, id: number, status: GroceryStatus = 'asked') => void db.prepare('UPDATE grocery_orders SET status = ? WHERE id = ?').run(status, id)

export const itemsWord = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`
export const addingLine = (n: number) => `Adding ${itemsWord(n)}, about ${Math.ceil((n * GAP_MS) / 60_000)} min.`
export const addedLine = (r: { n: number; estimates: string[] }) => `Added ${itemsWord(r.n)} to your kitchen and saved their numbers.${r.estimates.length ? ` Estimates (no label found): ${r.estimates.join(', ')}.` : ''}`
