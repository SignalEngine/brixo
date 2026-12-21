import type { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { draw, type Engine } from '../artDraw.js'
import type { Store } from '../store.js'
import { equipped, SLOTS } from './gear.js'
import { classOf } from './klass.js'

export const PORTRAIT_STYLE = 'Painterly game character portrait like a modern indie RPG: confident brush strokes, strong warm rim light, a single flat burnt-orange (#d8601a) colour field behind the figure, character-select screen quality. Shoulders-up bust, three-quarter view, looking at the viewer. No text, letters or numbers anywhere. Square 1:1.'

const DEFAULT_DIR = join(fileURLToPath(new URL('../..', import.meta.url)), 'data/portraits')
export const portraitDir = (): string => process.env.HUB_PORTRAIT_DIR ?? DEFAULT_DIR // env: tests draw into a temp folder
export const fileOf = (hash: string): string => join(portraitDir(), `${hash}.jpg`)

type Engines = { codex: Engine; api: Engine }
export type PortraitResult = 'ok' | 'same' | 'cap' | 'failed' | 'nolook'

// The look is data going into a prompt: one line, at most 400 characters.
export const cleanLook = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, 400)
export function setLook(store: Store, text: string): string { const t = cleanLook(text); store.setSetting('game_look', t); return t }
export const getLook = (store: Store): string | null => store.getSetting('game_look', '') || null

export const portraitPrompt = (look: string, className: string, gear: string[]): string =>
  `${PORTRAIT_STYLE} The character: ${look}. Class: "${className}", dressed to suit it. Wearing: ${gear.join(', ') || 'plain everyday clothes'}.`

const hashOf = (prompt: string) => createHash('sha1').update(prompt).digest('hex').slice(0, 12)
const variation = (store: Store) => Number(store.getSetting('game_portrait_n', '0')) || 0

// The prompt the portrait should currently be drawn from, or null with no look. `again` is the next variation.
export function wanted(db: DatabaseSync, store: Store, again = false): { prompt: string; hash: string } | null {
  const look = getLook(store)
  if (!look) return null
  const gear = SLOTS.flatMap((s) => equipped(store)[s] ?? [])
  const n = variation(store) + (again ? 1 : 0)
  const prompt = portraitPrompt(look, classOf(db).name, gear) + (n > 0 ? ` Variation ${n}.` : '')
  return { prompt, hash: hashOf(prompt) }
}

// One draw per prompt hash at a time.
const flights = new Map<string, Promise<PortraitResult>>()
export const drawing = (): boolean => flights.size > 0

export function ensurePortrait(db: DatabaseSync, store: Store, engines: Engines, at: string, opts: { again?: boolean } = {}): Promise<PortraitResult> {
  const w = wanted(db, store, opts.again)
  if (!w) return Promise.resolve('nolook')
  const have = flights.get(w.hash)
  if (have) return have
  if (existsSync(fileOf(w.hash))) {
    store.setSetting('game_portrait', w.hash); store.setSetting('game_portrait_state', '')
    if (opts.again) store.setSetting('game_portrait_n', String(variation(store) + 1))
    return Promise.resolve('same')
  }
  const p = (async (): Promise<PortraitResult> => {
    const r = await draw(db, engines, w.prompt, [], fileOf(w.hash), at)
    if (r === 'ok') {
      store.setSetting('game_portrait', w.hash); store.setSetting('game_portrait_state', '')
      if (opts.again) store.setSetting('game_portrait_n', String(variation(store) + 1))
    } else store.setSetting('game_portrait_state', r === 'cap' ? 'waiting' : `failed:${w.hash}`)
    return r
  })().finally(() => flights.delete(w.hash))
  flights.set(w.hash, p)
  return p
}

export type PortraitView = { url: string | null; state: 'none' | 'ready' | 'drawing' | 'waiting' }

// The sheet's portrait block. A changed class or gear (wanted hash differs from the one on show) starts a draw here, not awaited.
// A cap result is retried on the next call; a failed one is not, until the wanted prompt changes or he asks for a redraw.
export function portraitView(db: DatabaseSync, store: Store, engines: Engines | undefined, at: string): PortraitView {
  const w = wanted(db, store)
  if (w && engines && w.hash !== store.getSetting('game_portrait', '') && !flights.has(w.hash) && store.getSetting('game_portrait_state', '') !== `failed:${w.hash}`) void ensurePortrait(db, store, engines, at).catch(() => {})
  const cur = store.getSetting('game_portrait', '') // read after: an already-drawn prompt is pointed at synchronously
  const url = cur && existsSync(fileOf(cur)) ? `/api/game/portrait/${cur}.jpg` : null
  if (!w) return { url, state: 'none' }
  if (flights.size > 0) return { url, state: 'drawing' }
  if (w.hash !== cur && store.getSetting('game_portrait_state', '') === 'waiting') return { url, state: 'waiting' }
  return { url, state: url ? 'ready' : 'none' }
}
