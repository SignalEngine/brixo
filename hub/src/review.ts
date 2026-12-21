import type { DatabaseSync } from 'node:sqlite'
import type { Ai } from './ai.js'
import { addDays, laneMinutes, laneTargets, localDay, mondayOf, streak } from './day.js'
import { guessReport, guessSentence } from './guess.js'
import { featureOn } from './features.js'
import { kcalTarget } from './kcal.js'
import { isTime, londonToUtc } from './reminders.js'
import type { Store } from './store.js'

const RETRY_MS = 15 * 60_000

export type WeekData = {
  weekStart: string
  done: { total: number; tasks: { title: string; side: string; lane: string | null }[] }
  slipped: { title: string; ageDays: number }[]
  minutes: { client: number; own: number; life: number; fun: number; daysHitTarget: number }
  streak: number
  xpThisWeek: number
  guess: string[]
  body: { avgKcal: number | null; loggedDays: number; target: number | null; weightStart: number | null; weightEnd: number | null }
}

type TaskRow = { id: number; title: string; side: string; lane: string | null; created_at: string; done_at: string | null; pinned_day: string | null }

// The London week (Monday..Sunday) containing nowIso, up to now.
export function weekData(store: Store, nowIso: string): WeekData {
  const db = store.db
  const today = localDay(nowIso)
  const monday = mondayOf(today)
  const days: string[] = []
  for (let d = monday; d <= today; d = addDays(d, 1)) days.push(d)
  const inWeek = (iso: string) => { const d = localDay(iso); return d >= monday && d <= today }

  const tasks = db.prepare('SELECT id, title, side, lane, created_at, done_at, pinned_day FROM tasks WHERE parent_id IS NULL').all() as TaskRow[]
  const status = new Map((db.prepare('SELECT id, status FROM tasks').all() as { id: number; status: string }[]).map((r) => [r.id, r.status]))
  const done = tasks.filter((t) => status.get(t.id) === 'done' && t.done_at && inWeek(t.done_at)).sort((a, b) => (a.done_at! < b.done_at! ? 1 : -1))

  const weekAgo = new Date(Date.parse(nowIso) - 7 * 86_400_000).toISOString()
  const slipped = tasks
    .filter((t) => status.get(t.id) === 'open' && ((t.pinned_day !== null && t.pinned_day >= monday && t.pinned_day < today) || t.created_at <= weekAgo))
    .sort((a, b) => (a.created_at < b.created_at ? -1 : 1))
    .slice(0, 5)
    .map((t) => ({ title: t.title, ageDays: Math.floor((Date.parse(nowIso) - Date.parse(t.created_at)) / 86_400_000) }))

  const minutes = { client: 0, own: 0, life: 0, fun: 0, daysHitTarget: 0 }
  const targets = laneTargets(db) // today's targets for every day of the week; no history of old ones
  for (const d of days) {
    const m = laneMinutes(db, d)
    minutes.client += m.client; minutes.own += m.own; minutes.life += m.life; minutes.fun += m.fun
    if (m.client >= targets.client && m.own >= targets.own) minutes.daysHitTarget++
  }

  const xpThisWeek = (db.prepare('SELECT points, at FROM xp_events').all() as { points: number; at: string }[]).filter((e) => inWeek(e.at)).reduce((n, e) => n + e.points, 0)

  const kcalByDay = new Map<string, number>()
  for (const r of db.prepare("SELECT kcal, at FROM logs WHERE kind = 'meal' AND kcal IS NOT NULL").all() as { kcal: number; at: string }[]) {
    if (inWeek(r.at)) kcalByDay.set(localDay(r.at), (kcalByDay.get(localDay(r.at)) ?? 0) + r.kcal)
  }
  const weights = (db.prepare("SELECT value, at FROM logs WHERE kind = 'metric' AND lower(name) = 'weight' AND value IS NOT NULL AND (unit IS NULL OR lower(unit) = 'kg') ORDER BY at, id").all() as { value: number; at: string }[]).filter((r) => inWeek(r.at))

  return {
    weekStart: monday,
    done: { total: done.length, tasks: done.slice(0, 20).map((t) => ({ title: t.title, side: t.side, lane: t.lane })) },
    slipped,
    minutes,
    streak: streak(db, today).days,
    xpThisWeek,
    guess: guessReport(db, nowIso).map(guessSentence),
    body: !featureOn('health') ? { avgKcal: null, loggedDays: 0, target: null, weightStart: null, weightEnd: null } : { // health off: no Body section (the prompt skips it)
      avgKcal: kcalByDay.size ? Math.round([...kcalByDay.values()].reduce((a, b) => a + b, 0) / kcalByDay.size) : null,
      loggedDays: kcalByDay.size,
      target: kcalTarget(db, nowIso)?.target ?? null,
      weightStart: weights[0]?.value ?? null,
      weightEnd: weights.length ? weights[weights.length - 1].value : null,
    },
  }
}

export type Review = { week: string; text: string; createdAt: string; sentAt: string | null }
const toReview = (r: { week: string; text: string; created_at: string; sent_at: string | null }): Review => ({ week: r.week, text: r.text, createdAt: r.created_at, sentAt: r.sent_at })

export function getReview(db: DatabaseSync, week: string): Review | null {
  const r = db.prepare('SELECT * FROM reviews WHERE week = ?').get(week) as Parameters<typeof toReview>[0] | undefined
  return r ? toReview(r) : null
}

export function latestReview(db: DatabaseSync): Review | null {
  const r = db.prepare('SELECT * FROM reviews ORDER BY week DESC LIMIT 1').get() as Parameters<typeof toReview>[0] | undefined
  return r ? toReview(r) : null
}

// Generates this week's review so far and upserts its text + created_at; sent_at is left alone.
export async function writeReview(store: Store, ai: Ai, nowIso: string): Promise<Review> {
  const data = weekData(store, nowIso)
  const text = (await ai.weeklyReview(data)).trim()
  if (!text) throw new Error('empty review')
  store.db.prepare(
    'INSERT INTO reviews (week, text, created_at) VALUES (?, ?, ?) ON CONFLICT(week) DO UPDATE SET text = excluded.text, created_at = excluded.created_at',
  ).run(data.weekStart, text, nowIso)
  return getReview(store.db, data.weekStart)!
}

// Sunday from review_time: write this week's review once, then send it once. A row written before this
// Sunday's review_time (a mid-week "write it now") counts as missing. A failed generation waits 15 minutes.
// This Sunday's send time, or null on any other day.
function sundayDue(store: Store, nowIso: string): string | null {
  const today = localDay(nowIso)
  if (today !== addDays(mondayOf(today), 6)) return null
  const configured = store.getSetting('review_time', '19:00')
  return londonToUtc(today, isTime(configured) ? configured : '19:00')
}

// A /review reply sent on Sunday from review_time is that week's message, so the tick must not send it again.
export function markDelivered(store: Store, nowIso: string): void {
  const due = sundayDue(store, nowIso)
  if (due && nowIso >= due) store.db.prepare('UPDATE reviews SET sent_at = ? WHERE week = ? AND sent_at IS NULL').run(nowIso, mondayOf(localDay(nowIso)))
}

export async function reviewTick(store: Store, ai: Ai, nowIso: string, send: (text: string) => Promise<unknown>): Promise<void> {
  const due = sundayDue(store, nowIso)
  if (!due || nowIso < due) return
  const week = mondayOf(localDay(nowIso))

  let row = getReview(store.db, week)
  if (!row || row.createdAt < due) {
    const failAt = store.getSetting('review_fail_at', '')
    if (failAt && Date.parse(nowIso) < Date.parse(failAt) + RETRY_MS) return
    try {
      row = await writeReview(store, ai, nowIso)
    } catch (e) {
      store.setSetting('review_fail_at', nowIso)
      throw e
    }
  }
  if (row.sentAt === null) {
    await send(row.text)
    store.db.prepare('UPDATE reviews SET sent_at = ? WHERE week = ?').run(nowIso, week)
  }
}
