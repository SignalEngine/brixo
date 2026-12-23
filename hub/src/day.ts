import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { award, hasKey, insertRow } from './game/ledger.js'
import type { Stat } from './game/rules.js'
import { trackedMinutes } from './track.js'
import type { Lane, Side } from './types.js'

const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }) // YYYY-MM-DD

export const localDay = (isoUtc: string): string => fmt.format(new Date(isoUtc))

const hmFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' })
// London minutes since midnight.
export const londonMinuteOfDay = (isoUtc: string): number => {
  const p = Object.fromEntries(hmFmt.formatToParts(new Date(isoUtc)).map((x) => [x.type, x.value]))
  return Number(p.hour) * 60 + Number(p.minute)
}

// Daily focus targets, minutes. 0 = that lane is off. Read per call so a settings change applies at once.
export function laneTargets(db: DatabaseSync): { client: number; own: number } {
  const get = (key: string, d: number) => {
    const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
    return r ? Number(r.value) : d
  }
  return { client: get('client_min', 240), own: get('own_min', 120) }
}

export type XpReason = 'task' | 'block' | 'meal' | 'habit' | 'metric' | 'daily'

// What each kind of action pays. `cap` is xp per London day for the whole reason.
const PAY: Record<XpReason, { stat: Stat; xp: number; gold: number; cap?: number }> = {
  task: { stat: 'FOCUS', xp: 10, gold: 3 },
  block: { stat: 'FOCUS', xp: 5, gold: 2 },
  meal: { stat: 'VIT', xp: 1, gold: 0, cap: 5 },
  metric: { stat: 'VIT', xp: 1, gold: 0 },
  habit: { stat: 'SPIRIT', xp: 3, gold: 1 },
  daily: { stat: 'SPIRIT', xp: 5, gold: 1 },
}

// key: makes the event findable later (`daily:3:2026-10-29`), so a second award for the same thing can be refused.
// No key (meal, habit, metric): a random one, so two meals are never merged. Returns the xp paid.
export function awardXp(db: DatabaseSync, reason: XpReason, at: string, key?: string, plannedMin?: number): number {
  const p = PAY[reason]
  let xp = p.xp
  if (reason === 'task' && key && (db.prepare('SELECT important FROM tasks WHERE id = ?').get(Number(key)) as { important: number } | undefined)?.important) xp = 15
  if (reason === 'block' && plannedMin) xp = Math.max(5, Math.round(plannedMin / 25) * 5)
  const full = key ? `${reason}:${key}` : `${reason}:${at}:${randomBytes(2).toString('hex')}`
  // Pass the source row's key (`log:<id>`): then removing that entry reverses exactly this award, and a capped one that paid nothing leaves nothing to reverse.
  return award(db, { key: full, stat: p.stat, xp, gold: p.gold, at, ...(p.cap !== undefined ? { capKey: reason, cap: p.cap } : {}) })[0]?.xp ?? 0
}

// Writes the undo row for one award: the negative of what it actually paid. Nothing paid → no row.
// The award's rested bonus (`rested:<key>`) goes with it and goes back into the rested bank. Milestones are never taken back:
// level-up rows, achievements and records earned from the award stay, because undoing a mistaken log must not punish.
function reverse(db: DatabaseSync, row: { id: number; reason: string; points: number; gold: number; stat: Stat | null }, at: string): void {
  if (row.points === 0 && row.gold === 0) return
  insertRow(db, { reason: `undo:${row.reason}`, points: -row.points, gold: -row.gold, at, stat: row.stat, seen: 1 })
  // The bonus belongs to this award instance (`rested:<row id>`); bonuses written before that were keyed by the award's reason.
  for (const k of [String(row.id), row.reason]) {
    const bonus = db.prepare('SELECT points, stat FROM xp_events WHERE reason = ?').get(`rested:${k}`) as { points: number; stat: Stat | null } | undefined
    if (bonus && !db.prepare('SELECT 1 FROM xp_events WHERE reason = ?').get(`undo:rested:${k}`)) { insertRow(db, { reason: `undo:rested:${k}`, points: -bonus.points, at, stat: bonus.stat, seen: 1 }); break }
  }
}

// Takes back the award of the entry Robin removed. `entryAt` is that entry's own time: the award stamped with exactly that time goes,
// else the newest standing one that London day. `at` is when it is undone. Nothing paid → no row (a capped meal leaves a zero marker, which is deleted).
export function revokeXp(db: DatabaseSync, reason: XpReason, at: string, entryAt: string = at): void {
  const day = localDay(entryAt)
  const rows = db.prepare(
    `SELECT id, reason, points, gold, stat, at FROM xp_events x
     WHERE (reason = ? OR reason LIKE ? OR reason LIKE ?) AND at >= ? AND at <= ?
       AND NOT EXISTS (SELECT 1 FROM xp_events u WHERE u.reason = 'undo:' || x.reason)
     ORDER BY id DESC`,
  ).all(reason, `${reason}:%`, `zero:${reason}:%`, new Date(Date.parse(entryAt) - 36 * 3600_000).toISOString(), new Date(Date.parse(entryAt) + 36 * 3600_000).toISOString()) as { id: number; reason: string; points: number; gold: number; stat: Stat | null; at: string }[]
  const row = rows.find((r) => r.at === entryAt) ?? rows.find((r) => localDay(r.at) === day)
  if (!row) return
  if (row.reason.startsWith('zero:')) { db.prepare('DELETE FROM xp_events WHERE id = ?').run(row.id); return }
  reverse(db, row, at)
}

// Takes back one keyed award (`people:12`) while it stands; nothing paid → no row.
export function revokeKey(db: DatabaseSync, key: string, at: string): void {
  if (!hasKey(db, key)) return
  const row = db.prepare('SELECT id, reason, points, gold, stat FROM xp_events WHERE reason = ? ORDER BY id DESC LIMIT 1').get(key) as { id: number; reason: string; points: number; gold: number; stat: Stat | null } | undefined
  if (row) reverse(db, row, at)
}

// The award for a meal, habit or metric log, found by the log's own id. Logs from before the keys existed use the old newest-that-day rule.
export function revokeLogXp(db: DatabaseSync, rec: { id: number; kind: string; at: string }, at: string): void {
  if (rec.kind !== 'meal' && rec.kind !== 'habit' && rec.kind !== 'metric') return
  if (hasKey(db, `${rec.kind}:log:${rec.id}`)) return revokeKey(db, `${rec.kind}:log:${rec.id}`, at)
  const cut = Number((db.prepare("SELECT value FROM settings WHERE key = 'log_keys_from'").get() as { value: string } | undefined)?.value ?? 0)
  if (rec.id <= cut) revokeXp(db, rec.kind, at, rec.at)
}

// Takes back a task's XP only if that task still holds an award: steps finished along with their parent never earned any.
export function revokeTaskXp(db: DatabaseSync, id: number, at: string): void {
  revokeKey(db, `task:${id}`, at)
}

// A block that crosses midnight shows on both days (lane minutes count it on the day it ended).
export const blockOnDay = (b: { startedAt: string; endedAt: string | null }, day: string): boolean =>
  localDay(b.startedAt) === day || (b.endedAt !== null && localDay(b.endedAt) === day)

// The side's blocks on a day, with their task titles: GET /api/today and the desk Work card.
export function blocksOn(db: DatabaseSync, side: Side, day: string) {
  return (db.prepare(
    `SELECT b.id, t.title, b.lane, b.started_at, b.ended_at, b.completed FROM blocks b LEFT JOIN tasks t ON t.id = b.task_id WHERE b.side = ? ORDER BY b.id`,
  ).all(side) as { id: number; title: string | null; lane: Lane; started_at: string; ended_at: string | null; completed: number }[])
    .map((b) => ({ id: b.id, title: b.title, lane: b.lane, startedAt: b.started_at, endedAt: b.ended_at, completed: b.completed === 1 }))
    .filter((b) => blockOnDay(b, day))
}

export function totalXp(db: DatabaseSync): number {
  const r = db.prepare('SELECT COALESCE(SUM(points), 0) AS n FROM xp_events').get() as { n: number }
  return r.n
}

export const levelFor = (xp: number): number => Math.floor(Math.sqrt(xp / 50)) + 1

// A completed block (not fun) counts on the London day it ended; a done task on the day it was done.
function activeDays(db: DatabaseSync): Set<string> {
  const rows = db.prepare(
    `SELECT ended_at AS t FROM blocks WHERE completed = 1 AND ended_at IS NOT NULL AND (lane IS NULL OR lane != 'fun')
     UNION ALL SELECT done_at AS t FROM tasks WHERE status = 'done' AND done_at IS NOT NULL`,
  ).all() as { t: string }[]
  return new Set(rows.map((r) => localDay(r.t)))
}

const dayMs = 86_400_000
const parse = (d: string) => Date.parse(`${d}T00:00:00Z`)
export const addDays = (d: string, n: number) => new Date(parse(d) + n * dayMs).toISOString().slice(0, 10)
// The London Monday of the week containing d.
export const mondayOf = (d: string): string => addDays(d, -((new Date(parse(d)).getUTCDay() + 6) % 7))
const isMonday = (d: string) => new Date(parse(d)).getUTCDay() === 1

const MAX_SKIPS = 2

export function streak(db: DatabaseSync, today: string): { days: number; skipsLeftThisWeek: number; freshStart: boolean } {
  const active = activeDays(db)
  const first = [...active].filter((d) => d <= today).sort()[0]
  let days = 0
  let misses = 0
  if (first) {
    for (let d = first; d <= today; d = addDays(d, 1)) {
      if (isMonday(d)) misses = 0
      if (active.has(d)) days++
      else if (d < today) { // today is not a miss until it ends
        misses++
        if (misses > MAX_SKIPS) days = 0
      }
    }
  }
  return { days, skipsLeftThisWeek: Math.max(0, MAX_SKIPS - misses), freshStart: isMonday(today) }
}

export type WeekState = 'done' | 'skip' | 'future' | 'none'

// Monday to Sunday of today's week. A miss is forgiven (skip) while the week still has skips left, same rule as streak().
export function weekStrip(db: DatabaseSync, today: string): { day: string; state: WeekState }[] {
  const active = activeDays(db)
  const first = [...active].filter((d) => d <= today).sort()[0]
  const monday = addDays(today, -((new Date(parse(today)).getUTCDay() + 6) % 7))
  let misses = 0
  return Array.from({ length: 7 }, (_, i) => {
    const day = addDays(monday, i)
    if (day > today) return { day, state: 'future' as const }
    if (active.has(day)) return { day, state: 'done' as const }
    if (day === today || !first || day < first) return { day, state: 'none' as const }
    misses++
    return { day, state: misses <= MAX_SKIPS ? ('skip' as const) : ('none' as const) }
  })
}

// Fun blocks count whether or not they ran to the end: a stopped one still used its minutes of the allowance.
export function laneMinutes(db: DatabaseSync, day: string): { client: number; own: number; life: number; fun: number } {
  const out = { client: 0, own: 0, life: 0, fun: 0 }
  const rows = db.prepare("SELECT side, lane, planned_min, started_at, ended_at FROM blocks WHERE (completed = 1 OR lane = 'fun') AND ended_at IS NOT NULL")
    .all() as { side: string; lane: string | null; planned_min: number; started_at: string; ended_at: string }[]
  for (const r of rows) {
    if (localDay(r.ended_at) !== day) continue
    // A block finished early counts the minutes actually worked; within a minute of the plan counts in full (as stopBlock).
    const worked = Math.round((Date.parse(r.ended_at) - Date.parse(r.started_at)) / 60_000)
    const min = worked >= r.planned_min - 1 ? r.planned_min : worked
    if (r.lane === 'fun') out.fun += min
    else if (r.side === 'life') out.life += min
    else if (r.lane === 'client' || r.lane === 'own') out[r.lane] += min
  }
  // Time Hub found by itself (Claude prompts, meetings, check-in answers); never paid XP or gold: nothing in src/game reads it.
  const t = trackedMinutes(db, day)
  out.client += t.client; out.own += t.own; out.life += t.life
  return out
}

// Lane minutes for the London week so far (Monday..today).
export function weekMinutes(db: DatabaseSync, nowIso: string): { client: number; own: number; life: number; fun: number } {
  const today = localDay(nowIso)
  const out = { client: 0, own: 0, life: 0, fun: 0 }
  for (let d = mondayOf(today); d <= today; d = addDays(d, 1)) {
    const m = laneMinutes(db, d)
    out.client += m.client; out.own += m.own; out.life += m.life; out.fun += m.fun
  }
  return out
}

// Brixo's day ends at 04:00: every pop-up rule counts by it.
export const brixoDay = (iso: string): string => localDay(new Date(Date.parse(iso) - 4 * 3_600_000).toISOString())
