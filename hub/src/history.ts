import type { DatabaseSync } from 'node:sqlite'
import { addDays, blockOnDay, laneMinutes, localDay } from './day.js'
import { kcalTarget } from './kcal.js'
import { napMinutes, nightSummary } from './night.js'
import { readingOn } from './readingDays.js'
import type { Lane } from './types.js'

const WEIGH = "kind = 'metric' AND lower(name) = 'weight' AND value IS NOT NULL AND (unit IS NULL OR lower(unit) = 'kg')"

// One London day for the History page, from data the other tiles already read.
export function historyOn(db: DatabaseSync, day: string, nowIso: string) {
  const logs = (db.prepare('SELECT * FROM logs ORDER BY id').all() as { id: number; kind: string; name: string; value: number | null; kcal: number | null; protein_g: number | null; at: string }[])
    .filter((l) => localDay(l.at) === day)
  const meals = logs.filter((l) => l.kind === 'meal')
  const kt = kcalTarget(db, nowIso)

  const weights = (db.prepare(`SELECT value, at FROM logs WHERE ${WEIGH} ORDER BY at, id`).all() as { value: number; at: string }[])
  const kg = weights.filter((w) => localDay(w.at) === day).at(-1)?.value ?? null
  let weekChangeKg: number | null = null
  if (kg !== null) {
    const near = [7, 6, 8, 5, 9].map((n) => addDays(day, -n)) // nearest first: 7 days back, then ±1, ±2
    for (const d of near) {
      const w = weights.filter((x) => localDay(x.at) === d).at(-1)
      if (w) { weekChangeKg = Math.round((kg - w.value) * 10) / 10; break }
    }
  }

  const night = nightSummary(db, day)
  const loggedSleep = logs.filter((l) => l.kind === 'metric' && /sleep/i.test(l.name)).at(-1)?.value ?? null
  const sleepMin = night ? night.asleep_min + napMinutes(db, day) : loggedSleep === null ? null : Math.round(loggedSleep * 60)
  const steps = (db.prepare('SELECT count FROM steps WHERE day = ?').get(day) as { count: number } | undefined)?.count ?? null
  const rhr = (db.prepare("SELECT time, value FROM vitals WHERE type = 'rhr' ORDER BY time").all() as { time: string; value: number }[]).filter((v) => localDay(v.time) === day).at(-1)?.value ?? null

  const blocks = (db.prepare("SELECT started_at, ended_at FROM blocks WHERE completed = 1 AND (lane IS NULL OR lane != 'fun')").all() as { started_at: string; ended_at: string | null }[])
    .filter((b) => blockOnDay({ startedAt: b.started_at, endedAt: b.ended_at }, day)).length
  const m = laneMinutes(db, day)
  const done = (db.prepare("SELECT title, lane, done_at FROM tasks WHERE status = 'done' AND done_at IS NOT NULL ORDER BY done_at, id").all() as { title: string; lane: Lane | null; done_at: string }[])
    .filter((t) => localDay(t.done_at) === day).map((t) => ({ title: t.title, lane: t.lane }))

  return {
    day,
    food: {
      kcal: logs.reduce((n, l) => n + (l.kcal ?? 0), 0),
      proteinG: Math.round(meals.reduce((n, l) => n + (l.protein_g ?? 0), 0)),
      kcalTarget: kt?.target ?? null,
      meals: meals.map((l) => ({ name: l.name, kcal: l.kcal, proteinG: l.protein_g, at: l.at })),
    },
    weight: { kg, weekChangeKg },
    health: { sleepMin, steps, restingHr: rhr },
    books: readingOn(db, day).map((b) => ({ bookId: b.bookId, title: b.title, pages: b.pages, minutes: b.minutes, how: b.how })),
    work: { blocks, focusMin: m.client + m.own + m.life, done },
  }
}
