import type { DatabaseSync } from 'node:sqlite'
import type { Store } from '../store.js'

// Cosmetic only: gear and titles change the portrait prompt and a label, nothing else.
export const SLOTS = ['head', 'body', 'hand', 'back'] as const
export type Slot = (typeof SLOTS)[number]
export const isSlot = (s: unknown): s is Slot => typeof s === 'string' && (SLOTS as readonly string[]).includes(s)

export const GEAR_SLOT: Record<string, Slot> = { "Traveller's Cloak": 'back', 'Water Flask': 'body', 'Ink-stained Gloves': 'hand', 'Iron Bracers': 'hand' }

const NONE = 'none' // chosen "None": stays empty, so auto-equip does not put the item back
const key = (slot: Slot) => `game_gear_${slot}`

const metas = (db: DatabaseSync): { gear?: string; title?: string }[] =>
  (db.prepare("SELECT meta FROM xp_events WHERE (reason LIKE 'ach:%' OR reason LIKE 'seasontitle:%') AND meta IS NOT NULL ORDER BY id").all() as { meta: string }[]).map((r) => JSON.parse(r.meta))

export const ownedGear = (db: DatabaseSync): string[] => [...new Set(metas(db).flatMap((m) => (m.gear ? [m.gear] : [])))]

export function equipped(store: Store): Partial<Record<Slot, string>> {
  const out: Partial<Record<Slot, string>> = {}
  for (const s of SLOTS) { const v = store.getSetting(key(s), ''); if (v && v !== NONE) out[s] = v }
  return out
}

// item null = "None". An item he doesn't own, or that belongs to another slot, changes nothing.
export function equip(db: DatabaseSync, store: Store, slot: Slot, item: string | null): boolean {
  if (item !== null && (!ownedGear(db).includes(item) || GEAR_SLOT[item] !== slot)) return false
  store.setSetting(key(slot), item ?? NONE)
  return true
}

// A slot never set (no setting at all) takes the first owned item for it.
export function autoEquip(db: DatabaseSync, store: Store): void {
  for (const g of ownedGear(db)) { const s = GEAR_SLOT[g]; if (s && store.getSetting(key(s), '') === '') store.setSetting(key(s), g) }
}

// Class name, then titles from achievements and season awards (the "<season> Veteran" row at 600 season XP).
export const ownedTitles = (db: DatabaseSync, className: string): string[] =>
  [...new Set([className, ...metas(db).flatMap((m) => (m.title ? [m.title] : []))])]

export function chosenTitle(store: Store, owned: string[]): string {
  const t = store.getSetting('game_title', '')
  return owned.includes(t) ? t : owned[0]
}
