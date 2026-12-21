import type { DatabaseSync } from 'node:sqlite'
import type { Meal } from './ai.js'

// Robin's saved foods and recipes (one row is one unit) and his kitchen list.
export type SavedFood = { name: string; unit: string; kcal: number; proteinG: number; carbsG: number; fatG: number; fibreG: number; aliases: string[]; source?: 'label' | 'estimate' }
type FoodRow = { id: number; name: string; aliases: string; unit: string; kcal: number; protein_g: number; carbs_g: number; fat_g: number; fibre_g: number }

// Saving a name+unit he already has replaces it ("turkey slice is 35 kcal now").
// shortcut: Undo of a replacement deletes the new row and the old one stays gone; keep history if he ever needs it.
export function saveFood(db: DatabaseSync, f: SavedFood, at: string): number {
  db.prepare('DELETE FROM foods WHERE lower(name) = lower(?) AND lower(unit) = lower(?)').run(f.name, f.unit)
  return Number(db.prepare('INSERT INTO foods (name, aliases, unit, kcal, protein_g, carbs_g, fat_g, fibre_g, at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(f.name, JSON.stringify(f.aliases), f.unit, f.kcal, f.proteinG, f.carbsG, f.fatG, f.fibreG, at, f.source ?? null).lastInsertRowid)
}

export const savedLine = (f: Pick<SavedFood, 'name' | 'kcal' | 'unit'>) => `Saved ${f.name}: ${f.kcal} kcal per ${f.unit}.`

// What the model sees: names only, never the numbers. Newest 60.
export function foodsForModel(db: DatabaseSync): { id: number; name: string; aliases: string[]; unit: string }[] {
  return (db.prepare('SELECT id, name, aliases, unit FROM foods ORDER BY id DESC LIMIT 60').all() as Pick<FoodRow, 'id' | 'name' | 'aliases' | 'unit'>[])
    .map((r) => ({ id: r.id, name: r.name, aliases: JSON.parse(r.aliases) as string[], unit: r.unit }))
}

// What answers see: names with numbers.
export const foodsForAnswer = (db: DatabaseSync) =>
  (db.prepare('SELECT name, unit, kcal, protein_g, carbs_g, fat_g, fibre_g FROM foods ORDER BY id DESC LIMIT 60').all() as FoodRow[])
    .map((r) => ({ name: r.name, unit: r.unit, kcal: r.kcal, proteinG: r.protein_g, carbsG: r.carbs_g, fatG: r.fat_g, fibreG: r.fibre_g }))

// A valid foodId means the saved numbers × qty replace whatever the model guessed (and its name fills an empty description). An unknown id is dropped and the guess stands.
export function useSavedFood<M extends Meal>(db: DatabaseSync, m: M): M {
  const { foodId, qty, ...rest } = m
  const named = foodId ? undefined : namedSavedFood(db, m)
  const r = foodId ? db.prepare('SELECT * FROM foods WHERE id = ?').get(foodId) as FoodRow | undefined : named
  if (!r) return rest as M
  const q = qty && qty > 0 ? qty : 1
  const x = (n: number) => Math.round(n * q * 10) / 10
  return { ...rest, description: rest.description || r.name, kcal: Math.round(r.kcal * q), proteinG: x(r.protein_g), carbsG: x(r.carbs_g), fatG: x(r.fat_g), fibreG: x(r.fibre_g) } as M
}

// The model sometimes names a saved food but leaves foodId out (calorie-DB probe, 16 Dec: 1 of 11 saved rows on the FD4 sample).
// Never when the model weighed it (grams). Only one saved food with exactly that name or alias (case and outer spaces aside), and only when the guess is one unit
// (within 0.75 to 1.33 times the saved kcal; half a portion or an owner-given number stays as said): "two turkey slices" with a 2-slice guess keeps the guess.
// Never a measured unit (any unit with a number in it: "100 g", "per 100 g", "250 ml"): the portion is the model's grams there, and one unit would be a guess.
// shortcut: a saved name alone can't tell "a different protein shake, 200 kcal" from the saved one; the saved numbers win there.
const plain = (s: string) => s.trim().toLowerCase() // no plural stripping: "apple crisp" (pudding) is not "apple crisps"
// Saved foods whose name or an alias is exactly this (case and outer spaces aside).
const savedNamed = (db: DatabaseSync, name: string): FoodRow[] => {
  const want = plain(name)
  return want ? (db.prepare('SELECT * FROM foods').all() as FoodRow[]).filter((r) => [r.name, ...JSON.parse(r.aliases) as string[]].some((n) => plain(n) === want)) : []
}
// A saved name or alias: "Save as a regular food?" never asks about it (the meal keeps the words he used).
export const isSavedName = (db: DatabaseSync, name: string): boolean => savedNamed(db, name).length > 0
function namedSavedFood(db: DatabaseSync, m: Meal): FoodRow | undefined {
  const hits = savedNamed(db, m.description ?? '')
  const r = hits.length === 1 ? hits[0] : undefined
  const n = m.qty && m.qty > 0 ? m.qty : 1 // the guess covers all of them: "2 shakes" at 180 kcal is not two saved shakes
  return r && r.kcal > 0 && !/\d/.test(r.unit) && !m.grams && m.kcal >= r.kcal * n * 0.75 && m.kcal <= r.kcal * n * 1.33 ? r : undefined
}

// Gemini can leave a food out of a mixed meal (P9). The parts of his message (split on commas, "and", "with", "+") whose last
// food word (the head noun: "seeded batch BREAD", "chicken SOUP") is in no logged meal's name.
// shortcut: word match only, so "chips" logged as "fries" or "chicken breast" logged as "chicken" is asked about; fine for a fallback-only check.
const NOT_FOOD = new Set('a an the some of and with i i\'ve ive had have just got ate also plus piece pieces slice slices bit bowl plate cup glass mug tbsp tsp spoon spoons gram grams g kg ml small large big medium half one two three four five six seven eight nine ten few couple handful portion'.split(' '))
const foodWords = (s: string) => s.toLowerCase().replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).map((w) => w.replace(/(es|s)$/, '')).filter((w) => w.length >= 3 && !NOT_FOOD.has(w))
export function missingFoods(message: string, logged: string[]): string[] {
  const have = new Set(logged.flatMap(foodWords))
  const stem = (w: string) => [w, w.replace(/(es|s)$/, '')]
  return message.split(/,|\+|\band\b|\bwith\b|\n/i).map((p) => p.trim().replace(/[.!?]+$/, ''))
    .filter((p) => { const head = foodWords(p).at(-1); return !!head && !stem(head).some((x) => have.has(x)) })
}

// A saved-food meal that came with no numbers (kcal 0 placeholder, see normalizeMeal) and points at no saved food: nothing real to log.
export const unknownSavedFood = (db: DatabaseSync, m: Meal) => !!m.foodId && !m.kcal && !db.prepare('SELECT 1 FROM foods WHERE id = ?').get(m.foodId)

// The same description (case-insensitive) already logged in the last 14 days.
export function loggedBefore(db: DatabaseSync, description: string, nowIso: string): boolean {
  const from = new Date(Date.parse(nowIso) - 14 * 86_400_000).toISOString()
  return !!db.prepare("SELECT 1 FROM logs WHERE kind = 'meal' AND lower(name) = lower(?) AND at >= ? AND at <= ? LIMIT 1").get(description, from, nowIso)
}

// shortcut: no auto-decrement, logging a meal never changes the kitchen; upgrade only if he asks for it.
export type KitchenItem = { id: number; item: string; qty: string | null }
export const kitchenList = (db: DatabaseSync): KitchenItem[] => db.prepare('SELECT id, item, qty FROM kitchen ORDER BY item').all() as KitchenItem[]

// Returns the new row's id, or 0 when the item was already on the list (nothing to undo).
export function kitchenAdd(db: DatabaseSync, item: string, qty: string | null, at: string): number {
  if (db.prepare('SELECT 1 FROM kitchen WHERE item = ?').get(item)) {
    db.prepare('UPDATE kitchen SET qty = COALESCE(?, qty), at = ? WHERE item = ?').run(qty, at, item)
    return 0
  }
  return Number(db.prepare('INSERT INTO kitchen (item, qty, at) VALUES (?, ?, ?)').run(item, qty, at).lastInsertRowid)
}

export function kitchenRemoveByName(db: DatabaseSync, item: string): boolean {
  return db.prepare('DELETE FROM kitchen WHERE item = ?').run(item).changes > 0
}

export type ShoppingItem = { id: number; item: string; qty: string | null }
// Same food in another cut or form (see sameFood): "chicken"/"chicken thighs"/"chicken breast", "onion"/"onions"; not "rice"/"rice noodles", "milk"/"oat milk", "eggs"/"eggplant".
const FORM_WORDS = new Set(['thigh', 'breast', 'fillet', 'leg', 'wing', 'mince', 'minced', 'diced', 'sliced', 'chopped', 'fresh', 'frozen', 'tinned', 'canned', 'dried', 'red', 'white', 'brown', 'large', 'small', 'free-range'])
const singular = (w: string) => (/(s|x|ch|sh|o)es$/.test(w) ? w.slice(0, -2) : w.replace(/s$/, ''))
const words = (n: string) => n.toLowerCase().split(/\s+/).filter(Boolean).map(singular)
// Same food once cut/form words are dropped from both: chicken thighs = chicken breast = chicken; rice ≠ rice noodles.
// shortcut: red pepper and white pepper count as the same; add a word list per food if that ever bites.
export function sameFood(a: string, b: string): boolean {
  const base = (n: string) => words(n).filter((w) => !FORM_WORDS.has(w)).sort().join(' ')
  const x = base(a)
  return !!x && x === base(b)
}

export const shoppingList = (db: DatabaseSync): ShoppingItem[] => db.prepare('SELECT id, item, qty FROM shopping ORDER BY item').all() as ShoppingItem[]

// The row on the list for this name: the exact one, else a same-food match.
const onList = (db: DatabaseSync, item: string) => {
  const rows = shoppingList(db)
  return rows.find((r) => r.item.toLowerCase() === item.toLowerCase()) ?? rows.find((r) => sameFood(r.item, item))
}

// Returns the new row's id, or 0 when the item (or the same food) was already on the list (nothing to undo). A known qty is kept.
export function shoppingAdd(db: DatabaseSync, item: string, qty: string | null, at: string): number {
  const have = onList(db, item)
  if (have) {
    db.prepare('UPDATE shopping SET qty = COALESCE(?, qty), at = ? WHERE id = ?').run(qty, at, have.id)
    return 0
  }
  return Number(db.prepare('INSERT INTO shopping (item, qty, at) VALUES (?, ?, ?)').run(item, qty, at).lastInsertRowid)
}

// Takes the shopping row (same food counts) off the list and puts the item in the kitchen (qty kept). An item that was never on the list still goes in the kitchen.
export function shoppingBought(db: DatabaseSync, item: string, at: string): void {
  const row = onList(db, item)
  if (row) db.prepare('DELETE FROM shopping WHERE id = ?').run(row.id)
  kitchenAdd(db, item, row?.qty ?? null, at)
}

// Runs a shopping_add (action or proposal). For a dish, code (not the model) drops what the kitchen already has.
export function shoppingAddFor(db: DatabaseSync, a: { items: { item: string; qty: string | null }[]; forDish?: string }, at: string): { keys: string[]; line: string } {
  const kitchen = a.forDish ? kitchenList(db).map((k) => k.item) : []
  const have = new Set<string>(), add = a.items.filter((i) => { const k = kitchen.find((n) => sameFood(i.item, n)); if (k) have.add(k); return !k })
  const keys: string[] = []
  for (const i of add) { const id = shoppingAdd(db, i.item, i.qty, at); if (id) keys.push(`shopping:${id}`) }
  const added = add.length ? `added ${add.map((i) => i.item).join(', ')}.` : 'nothing to add.'
  return { keys, line: `Shopping${a.forDish ? ` for ${a.forDish}` : ''}: ${added}${have.size ? ` You have ${[...have].join(', ')}.` : ''}` }
}

// Distinct meal names from the last 14 days, most often logged first, at most 15.
export function recentMeals(db: DatabaseSync, nowIso: string): { name: string; times: number }[] {
  const from = new Date(Date.parse(nowIso) - 14 * 86_400_000).toISOString()
  return db.prepare("SELECT MIN(name) AS name, COUNT(*) AS times FROM logs WHERE kind = 'meal' AND name IS NOT NULL AND name != '' AND at >= ? AND at <= ? GROUP BY lower(name) ORDER BY times DESC, MAX(at) DESC LIMIT 15").all(from, nowIso) as { name: string; times: number }[]
}
