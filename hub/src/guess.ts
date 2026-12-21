import type { DatabaseSync } from 'node:sqlite'
import { addDays, localDay } from './day.js'

export type GuessLane = 'client' | 'own' | 'life'
export type GuessRow = { lane: GuessLane; tasks: number; guessMin: number; actualMin: number; ratio: number }

// Minutes actually spent per task: every ended block (stopped early counts too) is worth min(plan, elapsed).
// A step's blocks also count toward its parent. taskIds limits which entries are returned.
export function actualMinutes(db: DatabaseSync, taskIds?: number[]): Map<number, number> {
  const rows = db.prepare(
    `SELECT b.task_id AS id, t.parent_id AS parent, b.planned_min AS planned, b.started_at AS s, b.ended_at AS e
     FROM blocks b JOIN tasks t ON t.id = b.task_id WHERE b.ended_at IS NOT NULL`,
  ).all() as { id: number; parent: number | null; planned: number; s: string; e: string }[]
  const out = new Map<number, number>()
  const add = (id: number, n: number) => out.set(id, (out.get(id) ?? 0) + n)
  for (const r of rows) {
    const min = Math.max(0, Math.min(r.planned, Math.round((Date.parse(r.e) - Date.parse(r.s)) / 60_000)))
    add(r.id, min)
    if (r.parent !== null) add(r.parent, min)
  }
  if (!taskIds) return out
  const want = new Set(taskIds)
  return new Map([...out].filter(([id]) => want.has(id)))
}

const round1 = (n: number) => Math.round(n * 10) / 10

// Top-level tasks done in the 7 London days ending today that have a guess and some real time, per lane (3+ tasks only).
export function guessReport(db: DatabaseSync, nowIso: string): GuessRow[] {
  const from = addDays(localDay(nowIso), -6)
  const tasks = (db.prepare(
    "SELECT id, side, lane, est_minutes, done_at FROM tasks WHERE status = 'done' AND parent_id IS NULL AND est_minutes IS NOT NULL AND done_at IS NOT NULL",
  ).all() as { id: number; side: string; lane: string | null; est_minutes: number; done_at: string }[])
    .filter((t) => localDay(t.done_at) >= from && localDay(t.done_at) <= localDay(nowIso))
  const actual = actualMinutes(db, tasks.map((t) => t.id))
  const groups = new Map<GuessLane, { tasks: number; guessMin: number; actualMin: number }>()
  for (const t of tasks) {
    const a = actual.get(t.id) ?? 0
    const lane: GuessLane | null = t.side === 'life' ? 'life' : t.lane === 'client' || t.lane === 'own' ? t.lane : null
    if (a <= 0 || !lane) continue // shortcut: a lane-less work task has no lane to report under, so it is left out
    const g = groups.get(lane) ?? { tasks: 0, guessMin: 0, actualMin: 0 }
    g.tasks++; g.guessMin += t.est_minutes; g.actualMin += a
    groups.set(lane, g)
  }
  return (['client', 'own', 'life'] as const)
    .flatMap((lane) => { const g = groups.get(lane); return g && g.tasks >= 3 ? [{ lane, ...g, ratio: round1(g.actualMin / g.guessMin) }] : [] })
}

export function guessSentence(g: GuessRow): string {
  if (g.ratio >= 0.8 && g.ratio <= 1.25) return `Your ${g.lane} guesses were about right (${g.tasks} tasks).`
  return `${g.lane[0].toUpperCase()}${g.lane.slice(1)} work took ${g.ratio}× your guess (${g.tasks} tasks).`
}

// " — guessed 15 min, took 12 min." for a task that has both, else "".
export function guessSuffix(db: DatabaseSync, task: { id: number; estMinutes: number | null }): string {
  const a = actualMinutes(db, [task.id]).get(task.id) ?? 0
  return task.estMinutes && a > 0 ? ` — guessed ${task.estMinutes} min, took ${a} min.` : ''
}
