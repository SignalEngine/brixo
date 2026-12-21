import type { DatabaseSync } from 'node:sqlite'
import { addDays, localDay } from '../day.js'
import { eatenToday, proteinTarget } from '../evening.js'
import { kcalTarget } from '../kcal.js'
import { createStore } from '../store.js'
import { waterGoal } from '../water.js'
import { healthOn, nightSeconds, noon, waterMl } from './data.js'
import { runAchievements } from './achievements.js'
import { setWaterGoal } from './buffs.js'
import { award, hasKey, insertRow } from './ledger.js'
import { checkSeason } from './seasons.js'
import { checkRecords } from './records.js'
import { checkQuests } from './quests.js'
import { bankEmptyDays } from './rest.js'
import { syncMemories } from './memories.js'

setWaterGoal((db, nowIso) => waterGoal(createStore(db), nowIso).goal)

const WINDOW_DAYS = 7 // passive sources are reconciled for the last week only; a source older than that is never back-paid
const setting = (db: DatabaseSync, key: string): string | null => (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null

// Pays every passive source (steps, exercise, sleep, reading, fun blocks, finished days) that has not been paid yet.
// Idempotent: every award has its own key, so running it twice in a tick pays nothing the second time.
export function gameSync(db: DatabaseSync, nowIso: string): void {
  const start = setting(db, 'game_start')
  if (!start) return
  const today = localDay(nowIso)
  const from = [localDay(start), addDays(today, -WINDOW_DAYS)].sort().pop()!
  const startMs = Date.parse(start)

  // STR: 1 per 1,000 steps, up to 10.
  for (const r of (healthOn() ? db.prepare('SELECT day, count FROM steps WHERE day >= ?').all(from) : []) as { day: string; count: number }[]) {
    for (let k = 1; k <= Math.min(10, Math.floor(r.count / 1000)); k++) award(db, { key: `steps:${r.day}:${k}`, stat: 'STR', xp: 1, at: noon(r.day) })
  }

  // STR: a session happened (only that it exists: never its length, type or heart rate).
  for (const r of (healthOn() ? db.prepare('SELECT start, end FROM exercise_sessions WHERE start >= ?').all(new Date(Math.max(startMs, Date.parse(noon(from)) - 12 * 3600_000)).toISOString()) : []) as { start: string; end: string }[]) {
    award(db, { key: `ex:${localDay(r.start)}`, stat: 'STR', xp: 10, gold: 5, at: r.end })
  }

  // VIT: last night's sleep, on its wake day, stamped at that day's own last wake time.
  const wakes = new Map<string, string>()
  for (const r of (healthOn() ? db.prepare('SELECT end FROM sleep_sessions WHERE duration_s >= 3600 AND end >= ?').all(new Date(Math.max(startMs, Date.parse(noon(from)) - 12 * 3600_000)).toISOString()) : []) as { end: string }[]) {
    const d = localDay(r.end)
    if (!wakes.has(d) || r.end > wakes.get(d)!) wakes.set(d, r.end)
  }
  for (const [day, at] of wakes) {
    const h = nightSeconds(db, day) / 3600
    if (h >= 6) award(db, { key: `sleep:${day}`, stat: 'VIT', xp: 4, at, noMult: true })
    if (h >= 7) award(db, { key: `sleep:${day}:top`, stat: 'VIT', xp: 4, at, noMult: true })
  }

  // INT: new chapters of a book. First sight of a book only records where it is.
  for (const b of db.prepare('SELECT id, pos_chapter FROM books WHERE pos_chapter IS NOT NULL').all() as { id: number; pos_chapter: number }[]) {
    const paid = (db.prepare("SELECT reason FROM xp_events WHERE reason LIKE ? AND reason NOT LIKE 'undo:%'").all(`int:${b.id}:%`) as { reason: string }[])
      .map((x) => Number(x.reason.split(':').pop())).filter(Number.isFinite)
    if (!paid.length) { insertRow(db, { reason: `int:${b.id}:base:${b.pos_chapter}`, points: 0, at: nowIso, stat: null, seen: 1 }); continue }
    for (let ch = Math.max(...paid) + 1; ch <= b.pos_chapter; ch++) {
      if (!award(db, { key: `int:${b.id}:${ch}`, stat: 'INT', xp: 5, at: nowIso, capKey: 'int:', cap: 15 }).length) break // cap full: the rest continue tomorrow
    }
  }

  // SPIRIT: a fun block was taken (once a day, no gold).
  for (const r of db.prepare("SELECT ended_at FROM blocks WHERE lane = 'fun' AND completed = 1 AND ended_at >= ?").all(new Date(Math.max(startMs, Date.parse(noon(from)) - 12 * 3600_000)).toISOString()) as { ended_at: string }[]) {
    award(db, { key: `fun:${localDay(r.ended_at)}`, stat: 'SPIRIT', xp: 3, at: r.ended_at })
  }

  judgeFinishedDays(db, from, today)
  bankEmptyDays(db, from, today, addDays)
  checkRecords(db, nowIso)
  checkSeason(db, nowIso)
  checkQuests(db, nowIso)
  runAchievements(db, nowIso)
  syncMemories(db, nowIso)
}

// Food and water are judged once, for a day that is over, against that day's final targets.
function judgeFinishedDays(db: DatabaseSync, from: string, today: string): void {
  const store = createStore(db), recent = addDays(today, -3)
  for (let d = from; d < today; d = addDays(d, 1)) {
    if (d < recent && hasKey(db, `judged:${d}`)) continue // the last 3 finished days are re-judged each sync: a late log or edit can only add pay
    if (!hasKey(db, `judged:${d}`)) insertRow(db, { reason: `judged:${d}`, points: 0, at: noon(d), stat: null, seen: 1 })
    const at = noon(d), kt = kcalTarget(db, at), pt = proteinTarget(db, d), wg = waterGoal(store, at).goal
    if (kt) {
      const eaten = eatenToday(db, d)
      if (eaten >= kt.target * 0.9 && eaten <= kt.target * 1.1) award(db, { key: `kcal:${d}`, stat: 'VIT', xp: 5, at, noMult: true })
    }
    if (pt !== null && pt > 0) {
      const g = (db.prepare("SELECT protein_g, at FROM logs WHERE kind = 'meal' AND protein_g IS NOT NULL").all() as { protein_g: number; at: string }[]).filter((x) => localDay(x.at) === d).reduce((n, x) => n + x.protein_g, 0)
      if (Math.round(g) >= pt) award(db, { key: `protein:${d}`, stat: 'VIT', xp: 3, at, noMult: true })
    }
    if (wg > 0) {
      if (waterMl(db, d) >= wg) award(db, { key: `water:${d}`, stat: 'VIT', xp: 5, at, noMult: true })
    }
  }
}
