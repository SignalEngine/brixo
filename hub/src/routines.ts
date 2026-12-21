// Brixo's laptop routines: steps recorded by meaning (app + element name + role), never by element number or screen text beyond names.
import type { DatabaseSync } from 'node:sqlite'
import { nextDue, isDay, isTime, type Repeat } from './reminders.js'
import { stripSpoken } from './ai.js'

export const MAX_STEPS = 20
export const MAX_PLAN = 10
export const NAME_MAX = 40
export type ElRef = { name: string; type: string; nth: number; count?: number } // nth: index among elements with the same name and type, 0-based; count: how many twins there were (missing in old recordings)
export type Step = { tool: 'launch' | 'focus_app' | 'window' | 'click' | 'type' | 'key' | 'scroll'; flips?: boolean; state?: string; app?: string; action?: string; keys?: string; dir?: string; el?: ElRef; text?: string | null; front?: string; window?: string } // front: the program (lowercase exe) in front when a click, type, key or scroll was recorded (missing in old recordings)
export type Routine = { id: number; name: string; steps: Step[] | null; plan: string[] | null; sourceWords: string | null; repeat: Repeat | null; nextDue: string | null; pausedStep: number | null; pausedAt: string | null; createdAt: string; lastRunAt: string | null; lastResult: string | null }

type Row = Record<string, any>
const toRoutine = (r: Row): Routine => ({
  id: r.id, name: r.name, steps: r.steps ? JSON.parse(r.steps) : null, plan: r.plan ? JSON.parse(r.plan) : null, sourceWords: r.source_words,
  repeat: r.repeat ? JSON.parse(r.repeat) : null, nextDue: r.next_due, pausedStep: r.paused_step, pausedAt: r.paused_at, createdAt: r.created_at, lastRunAt: r.last_run_at, lastResult: r.last_result,
})

export function saveRoutine(db: DatabaseSync, r: { name: string; steps: Step[] | null; plan: string[] | null; sourceWords: string | null }, now: string): Routine {
  const keep = db.prepare('SELECT repeat, next_due FROM laptop_routines WHERE name = ?').get(r.name) as { repeat: string | null; next_due: string | null } | undefined // a replace keeps its schedule
  db.prepare('DELETE FROM laptop_routines WHERE name = ?').run(r.name)
  db.prepare('INSERT INTO laptop_routines (name, steps, plan, source_words, repeat, next_due, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(r.name, r.steps ? JSON.stringify(r.steps) : null, r.plan ? JSON.stringify(r.plan) : null, r.sourceWords, keep?.repeat ?? null, keep?.next_due ?? null, now)
  return getRoutine(db, r.name)!
}
export const getRoutine = (db: DatabaseSync, name: string): Routine | null => { const r = db.prepare('SELECT * FROM laptop_routines WHERE name = ?').get(name); return r ? toRoutine(r) : null }
export const listRoutines = (db: DatabaseSync): Routine[] => db.prepare('SELECT * FROM laptop_routines ORDER BY id').all().map(toRoutine)
export const deleteRoutine = (db: DatabaseSync, name: string): boolean => {
  const row = db.prepare('SELECT id FROM laptop_routines WHERE name = ?').get(name) as { id: number } | undefined
  if (row) { db.prepare('DELETE FROM laptop_allow WHERE routine_id = ?').run(row.id); db.prepare('DELETE FROM laptop_asks WHERE routine_id = ?').run(row.id) } // its allow rules go with it
  return Number(db.prepare('DELETE FROM laptop_routines WHERE name = ?').run(name).changes) > 0
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** The saved routine his words name: the whole line, or a saved name inside it. Longest name first. */
export function findRoutine(db: DatabaseSync, said: string): Routine | null {
  const words = said.trim()
  const all = listRoutines(db).sort((a, b) => b.name.length - a.name.length)
  return all.find((r) => r.name.toLowerCase() === words.toLowerCase()) ?? all.find((r) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${esc(r.name)}(?:$|[^\\p{L}\\p{N}])`, 'iu').test(words)) ?? null
}

export function setSchedule(db: DatabaseSync, name: string, repeat: Repeat | null, now: string): boolean {
  const due = repeat ? nextDue(repeat, now) : null
  return Number(db.prepare('UPDATE laptop_routines SET repeat = ?, next_due = ? WHERE name = ?').run(repeat ? JSON.stringify(repeat) : null, due, name).changes) > 0
}
/** Every routine due at `now`. Each one's next_due moves to the next slot after now BEFORE it is returned, so nothing fires twice and a missed day is never caught up. */
export function claimDue(db: DatabaseSync, now: string): Routine[] {
  const due = (db.prepare('SELECT * FROM laptop_routines WHERE next_due IS NOT NULL AND next_due <= ? AND repeat IS NOT NULL ORDER BY next_due').all(now) as Row[]).map(toRoutine)
  for (const r of due) db.prepare('UPDATE laptop_routines SET next_due = ? WHERE id = ?').run(nextDue(r.repeat!, now), r.id)
  return due
}
// By row id: a routine replaced while its run was going never gets that run's result.
export const pause = (db: DatabaseSync, id: number, step: number, now: string) => void db.prepare('UPDATE laptop_routines SET paused_step = ?, paused_at = ? WHERE id = ?').run(step, now, id)
export const markRun = (db: DatabaseSync, id: number, result: string, now: string) => void db.prepare('UPDATE laptop_routines SET paused_step = NULL, paused_at = NULL, last_result = ?, last_run_at = ? WHERE id = ?').run(result, now, id)

/** A step as words. Element names are screen text: short and spoken-safe, and only ever shown as data. */
export function stepWords(s: Step): string {
  const el = s.el ? stripSpoken(s.el.name).replace(/\s+/g, ' ').slice(0, 40) : ''
  if (s.tool === 'launch') return `opening ${s.app}`
  if (s.tool === 'focus_app') return `switching to ${s.app}`
  if (s.tool === 'window') return `moving the window (${s.action})`
  if (s.tool === 'key') return `pressing ${s.keys}`
  if (s.tool === 'type') return `typing into ${el}`
  if (s.tool === 'scroll') return `scrolling ${el}`
  return `clicking ${el}`
}

/** "save a routine called morning: open Outlook, open Teams and set me available" -> name + lines. Null without a name and a colon. */
export function splitPlan(words: string): { name: string; lines: string[] } | null {
  const m = /\broutine\s+(?:called|named)\s+([^:]{1,60}?)\s*:\s*(.+)$/is.exec(words)
  if (!m) return null
  const lines = m[2].split(/\s*(?:,|;|\band then\b)\s*/i).map((l) => l.trim()).filter(Boolean).slice(0, MAX_PLAN)
  return lines.length ? { name: m[1].trim(), lines } : null
}


// ---- Recipes: a desk job that fully worked, saved under his normalised words and replayed with no AI on an exact match ----
export type Recipe = { words: string; steps: Step[]; savedAt: string; usedAt: string | null; uses: number; fails: number }
export const MAX_RECIPES = 200
const LEAD = ['hey brixo', 'brixo', 'please', 'can you', 'could you']
/** His words as a key: lowercase, no punctuation, one leading "brixo / please / can you" and a trailing "please" removed. */
export function normWords(s: string): string {
  let w = s.toLowerCase().replace(/(^|\s)["'“”‘’]+|(?<=[\p{L}\p{N}])[.,!?;:]+(?=["'“”‘’]*(\s|$))|["'“”‘’]+(?=\s|$)/gu, '$1').replace(/\s+/g, ' ').trim() // only sentence punctuation after a word, and quotes at word edges: C#, C++, (1) and a lone ? stay
  const lead = LEAD.find((l) => w === l || w.startsWith(`${l} `))
  if (lead) w = w.slice(lead.length).trim()
  if (w === 'please' || w.endsWith(' please')) w = w.slice(0, -'please'.length).trim()
  return w
}
const QUESTION = new Set(['what', 'when', 'who', 'where', 'which', 'how', 'why', 'is', 'are', 'do', 'does', 'did', 'read', 'tell', 'check', 'show', 'find'])
export const isQuestion = (words: string) => QUESTION.has((words.split(' ')[0] ?? '').replace(/['’](s|re|ll|d)$/, '')) // what's, who're: still a question
const toRecipe = (r: Row): Recipe => ({ words: r.words, steps: JSON.parse(r.steps), savedAt: r.saved_at, usedAt: r.used_at, uses: r.uses, fails: r.fails })
export function saveRecipe(db: DatabaseSync, words: string, steps: Step[], now: string): void {
  db.prepare('DELETE FROM laptop_recipes WHERE words = ?').run(words) // a save replaces: fails back to 0
  const n = Number((db.prepare('SELECT COUNT(*) AS n FROM laptop_recipes').get() as { n: number }).n)
  if (n >= MAX_RECIPES) db.prepare('DELETE FROM laptop_recipes WHERE words = (SELECT words FROM laptop_recipes ORDER BY COALESCE(used_at, saved_at) LIMIT 1)').run()
  db.prepare('INSERT INTO laptop_recipes (words, steps, saved_at) VALUES (?, ?, ?)').run(words, JSON.stringify(steps), now)
}
export const getRecipe = (db: DatabaseSync, words: string): Recipe | null => { const r = db.prepare('SELECT * FROM laptop_recipes WHERE words = ?').get(words); return r ? toRecipe(r) : null }
export const dropRecipe = (db: DatabaseSync, words: string) => void db.prepare('DELETE FROM laptop_recipes WHERE words = ?').run(words)
export const recipeUsed = (db: DatabaseSync, words: string, now: string) => void db.prepare('UPDATE laptop_recipes SET used_at = ?, uses = uses + 1, fails = 0 WHERE words = ?').run(now, words)
/** One failed replay: +1; the second in a row deletes it. */
export function recipeFailed(db: DatabaseSync, words: string): void {
  db.prepare('UPDATE laptop_recipes SET fails = fails + 1 WHERE words = ?').run(words)
  db.prepare('DELETE FROM laptop_recipes WHERE words = ? AND fails >= 2').run(words)
}
const SKIP = new Set(['me', 'my', 'the', 'a', 'an', 'in', 'on', 'to', 'for', 'of', 'and', 'please'])
const bag = (w: string) => new Set(w.split(' ').filter((x) => x && x !== '|' && !SKIP.has(x))) // the key's separator is not a word
/** The saved recipe whose words overlap most (Jaccard >= 0.6, stop words dropped), never the exact one. A tie goes to the newest. A hint only. */
/** One utterance can hold several laptop actions, so the key is his words plus this action's words. */
export const recipeKey = (said: string, words: string) => `${normWords(said)} | ${normWords(words)}`
export function nearRecipe(db: DatabaseSync, words: string): Recipe | null {
  const a = bag(words)
  let best: { r: Recipe; score: number } | null = null
  for (const row of db.prepare('SELECT * FROM laptop_recipes WHERE words != ?').all(words) as Row[]) {
    const b = bag(row.words)
    const both = [...a].filter((x) => b.has(x)).length
    const score = both / (a.size + b.size - both || 1)
    if (score >= 0.6 && (!best || score > best.score || (score === best.score && row.saved_at > best.r.savedAt))) best = { r: toRecipe(row), score }
  }
  return best?.r ?? null
}
