import type { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { draw, type Engine } from '../artDraw.js'
import type { Store } from '../store.js'
import { classOf } from './klass.js'
import { getLook } from './portrait.js'
import { THEMES } from './seasons.js'

export const MEMORY_STYLE = 'Painterly game illustration like a modern indie RPG: confident brush strokes, strong warm rim light, burnt-orange (#d8601a) accents. A single scene, the character small-to-mid in frame doing the activity. No text, letters or numbers anywhere. Tall 2:3 portrait-format scene.'

// "Season of the Long Night" already starts with Season; "Iron Spring" does not.
const seasonName = (s: number): string => THEMES[s % THEMES.length].name.replace(/^(?!Season )/, 'Season ')
const QUIET = 'a quiet day at home with a cup of tea'
// One line, no quotes (the title goes inside quotes in a prompt), 60 chars.
const tidy = (t: string): string => t.replace(/\s+/g, ' ').replace(/"/g, "'").trim().slice(0, 60).trim()

// What he did most between two level-ups, from the ledger. The ledger carries no labels, so the detail comes from logs / tasks.
// The window is (from, to]: the level:N row shares its timestamp with the award that caused it, and that award belongs to level N, not N+1.
// Undone awards count against their kind, so the winner is the kind with the most NET points.
export function memoryScene(db: DatabaseSync, fromIso: string, toIso: string): string {
  const rows = db.prepare("SELECT reason, points FROM xp_events WHERE stat IS NOT NULL AND points != 0 AND reason NOT LIKE 'rested:%' AND reason NOT LIKE 'undo:rested:%' AND at > ? AND at <= ? ORDER BY id").all(fromIso, toIso) as { reason: string; points: number }[]
  const kinds = new Map<string, { points: number; rows: number; last: number }>()
  const undone = new Set<string>()
  rows.forEach((r, i) => {
    const undo = r.reason.startsWith('undo:')
    if (undo) undone.add(r.reason.slice(5))
    const k = (undo ? r.reason.slice(5) : r.reason).split(':')[0], g = kinds.get(k) ?? { points: 0, rows: 0, last: 0 }
    kinds.set(k, { points: g.points + r.points, rows: g.rows + (undo ? -1 : 1), last: undo ? g.last : i })
  })
  const top = [...kinds.entries()].filter(([, g]) => g.points > 0).sort(([, a], [, b]) => b.points - a.points || b.rows - a.rows || b.last - a.last)[0]?.[0]
  if (!top) return QUIET
  if (top === 'meal') {
    const m = db.prepare("SELECT lower(name) AS n FROM logs WHERE kind = 'meal' AND at > ? AND at <= ? GROUP BY lower(name) ORDER BY COUNT(*) DESC, MAX(at) DESC LIMIT 1").get(fromIso, toIso) as { n: string } | undefined
    return `cooking and eating ${m ? tidy(m.n) : 'a good meal'}`
  }
  if (top === 'task') {
    const last = [...rows].reverse().find((r) => /^task:\d+$/.test(r.reason) && r.points > 0 && !undone.has(r.reason))
    const t = last && db.prepare('SELECT title FROM tasks WHERE id = ?').get(Number(last.reason.slice(5))) as { title: string } | undefined
    return `ticking off ${t ? `"${tidy(t.title)}"` : 'a task'} at a desk`
  }
  if (top === 'steps') return 'out walking through the streets of town'
  return `${top} practice`
}

const STAT_SCENE: Record<string, string> = { STR: 'out walking through the streets of town', VIT: 'cooking and eating a good meal', FOCUS: 'ticking off a task at a desk' }
const clip = (t: string): string => t.replace(/\s+/g, ' ').replace(/"/g, "'").trim().slice(0, 120).trim()

// Called from gameSync after achievements/seasons, so the level:N / seasonend:N rows already exist. Idempotent.
export function syncMemories(db: DatabaseSync, nowIso: string): void {
  const add = db.prepare('INSERT OR IGNORE INTO game_memories (kind, n, scene, status, at) VALUES (?, ?, ?, ?, ?)')
  const levels = db.prepare("SELECT reason, at FROM xp_events WHERE reason LIKE 'level:%' ORDER BY CAST(substr(reason, 7) AS INTEGER)").all() as { reason: string; at: string }[]
  const atOf = new Map(levels.map((l) => [Number(l.reason.slice(6)), l.at]))
  for (const [n, at] of atOf) {
    if (db.prepare("SELECT 1 FROM game_memories WHERE kind = 'level' AND n = ?").get(n)) continue
    add.run('level', n, memoryScene(db, atOf.get(n - 1) ?? '1970-01-01T00:00:00.000Z', at), 'queued', nowIso)
    db.prepare("UPDATE game_memories SET status = 'skipped' WHERE kind = 'level' AND n < ? AND status IN ('waiting', 'nolook')").run(n) // spec cap rule: a memory that HIT the cap (waiting) or had no look is dropped when the next level arrives; a queued one was never tried
  }
  for (const r of db.prepare("SELECT reason, meta FROM xp_events WHERE reason LIKE 'seasonend:%' ORDER BY id").all() as { reason: string; meta: string | null }[]) {
    const s = Number(r.reason.slice(10))
    if (db.prepare("SELECT 1 FROM game_memories WHERE kind = 'season' AND n BETWEEN ? AND ?").get(s * 10 + 1, s * 10 + 4)) continue
    const rec = (r.meta ? JSON.parse(r.meta) : {}).recap as { xpByStat?: Record<string, number>; records?: string[]; achievements?: string[] } | undefined
    const top = Object.entries(rec?.xpByStat ?? {}).sort(([, a], [, b]) => b - a)[0]
    const scenes = [
      top && top[1] > 0 ? STAT_SCENE[top[0]] ?? `training ${top[0]}` : QUIET,
      rec?.records?.[0] ? clip(rec.records[0]) : 'setting a personal best',
      rec?.achievements?.[0] ? `earning the "${clip(rec.achievements[0])}" achievement` : 'celebrating a season of small wins',
      `standing proudly at the end of the season, ${THEMES[s % THEMES.length].name}`,
    ]
    scenes.forEach((sc, i) => add.run('season', s * 10 + i + 1, sc, 'queued', nowIso))
  }
}

const DEFAULT_DIR = join(fileURLToPath(new URL('../..', import.meta.url)), 'data/memories')
export const memoryDir = (): string => process.env.HUB_MEMORY_DIR ?? DEFAULT_DIR // env: tests draw into a temp folder
export const memoryFile = (id: number): string => join(memoryDir(), `${id}.jpg`)

export type MemoryResult = 'ok' | 'cap' | 'failed' | 'nolook' | 'none'
type Row = { id: number; kind: 'level' | 'season'; n: number; scene: string; status: string; path: string | null }

// One draw in flight overall, keyed by memory id.
const flights = new Map<number, Promise<MemoryResult>>()
export const memoryDrawing = (): boolean => flights.size > 0

// Draws the oldest queued or waiting memory (a `drawing` row with no flight is a restart leftover and counts as waiting). One per call.
export function drawNextMemory(db: DatabaseSync, store: Store, engines: { codex: Engine; api: Engine }, notify: (text: string, file?: string) => unknown, at: string): Promise<MemoryResult> {
  if (flights.size > 0) return Promise.resolve('none')
  const look = getLook(store)
  if (!look) { db.prepare("UPDATE game_memories SET status = 'nolook' WHERE status IN ('queued', 'waiting', 'drawing')").run(); return Promise.resolve(db.prepare("SELECT 1 FROM game_memories WHERE status = 'nolook'").get() ? 'nolook' : 'none') }
  const row = db.prepare("SELECT id, kind, n, scene, status, path FROM game_memories WHERE status IN ('queued', 'waiting', 'nolook', 'drawing') ORDER BY id LIMIT 1").get() as Row | undefined
  if (!row) return Promise.resolve('none')
  db.prepare("UPDATE game_memories SET status = 'drawing' WHERE id = ?").run(row.id)
  const p = (async (): Promise<MemoryResult> => {
    const file = memoryFile(row.id)
    mkdirSync(memoryDir(), { recursive: true })
    const r = await draw(db, engines, `${MEMORY_STYLE} The character: ${look.replace(/\.+$/, '')}. Class: "${classOf(db).name}". Scene: ${clip(row.scene)}.`, [], file, at)
    if (r === 'cap') { db.prepare("UPDATE game_memories SET status = 'waiting' WHERE id = ?").run(row.id); return 'cap' }
    if (r === 'failed') { db.prepare("UPDATE game_memories SET status = 'failed' WHERE id = ?").run(row.id); return 'failed' }
    db.prepare("UPDATE game_memories SET status = 'ready', path = ? WHERE id = ?").run(file, row.id)
    try {
      if (row.kind === 'level') await notify(`Level ${row.n} memory: ${row.scene}. It's on your sheet under Memories.`, file)
      else {
        const s = Math.floor(row.n / 10), done = (db.prepare("SELECT COUNT(*) AS c FROM game_memories WHERE kind = 'season' AND n BETWEEN ? AND ? AND status = 'ready'").get(s * 10 + 1, s * 10 + 4) as { c: number }).c
        if (done === 4) await notify(`${seasonName(s)} in four pictures. They're on your sheet.`, memoryFile((db.prepare('SELECT id FROM game_memories WHERE kind = ? AND n = ?').get('season', s * 10 + 4) as { id: number }).id))
      }
    } catch { /* the picture is saved; a failed notice must not undo it */ }
    return 'ok'
  })().catch((): MemoryResult => { db.prepare("UPDATE game_memories SET status = 'failed' WHERE id = ?").run(row.id); return 'failed' }).finally(() => flights.delete(row.id))
  flights.set(row.id, p)
  return p
}

export interface MemoryView { id: number; kind: 'level' | 'season'; label: string; scene: string; url: string | null; status: string }

// The sheet's Memories row: newest first, at most 12; skipped ones are never shown.
export function memoryList(db: DatabaseSync): MemoryView[] {
  return (db.prepare("SELECT id, kind, n, scene, status, path FROM game_memories WHERE status != 'skipped' ORDER BY at DESC, id DESC LIMIT 12").all() as Row[]).map((r) => ({
    id: r.id, kind: r.kind, scene: r.scene, status: r.status,
    label: r.kind === 'level' ? `Level ${r.n}` : `${seasonName(Math.floor(r.n / 10))} ${r.n % 10}/4`,
    url: r.status === 'ready' && r.path && existsSync(r.path) ? `/api/game/memory/${r.id}.jpg` : null,
  }))
}
