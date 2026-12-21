import type { DatabaseSync } from 'node:sqlite'
import type { Ai } from './ai.js'
import { localDay, londonMinuteOfDay } from './day.js'
import { featureOn } from './features.js'
import { energyOn } from './energy.js'
import { mealGroups } from './meals.js'
import { nightSummary } from './night.js'
import type { Store } from './store.js'
import { stressSummary } from './stress.js'
import { londonNow } from './ingest.js'
import { todayTimeline } from './turns.js'

// Today's digest text, or null when none has been written for this London day.
export const digestOn = (db: DatabaseSync, day: string): string | null =>
  (db.prepare('SELECT text FROM lily_digest WHERE day = ?').get(day) as { text: string } | undefined)?.text ?? null

const STAMP = "SELECT at FROM lily_digest WHERE day = ?"
const EVERY_MS = 30 * 60_000, SETTLE_MS = 2 * 60_000, RETRY_MS = 5 * 60_000
const TRIGGERS = ['art', 'session', 'meal']

// Newest time something happened today that the digest could say: a turn or an event. The digest itself is neither.
function newestSince(db: DatabaseSync, day: string, since: string | null, nowIso: string, kinds?: string[]): string | null {
  const from = since ?? new Date(Date.parse(nowIso) - 36 * 3_600_000).toISOString()
  const t = kinds ? [] : (db.prepare('SELECT at FROM lily_turns WHERE at > ? AND at <= ?').all(from, nowIso) as { at: string }[])
  const e = db.prepare(`SELECT at FROM lily_events WHERE at > ? AND at <= ?${kinds ? ` AND kind IN (${kinds.map(() => '?').join(',')})` : ''}`).all(from, nowIso, ...(kinds ?? [])) as { at: string }[]
  return [...t, ...e].map((x) => x.at).filter((a) => localDay(a) === day).sort().at(-1) ?? null
}

// One digest call when something new happened since the stored digest. A null or thrown answer leaves the stored row alone.
export async function writeDigest(store: Store, ai: Ai, nowIso: string): Promise<void> {
  const day = localDay(nowIso), db = store.db
  const last = (db.prepare(STAMP).get(day) as { at: string } | undefined)?.at ?? null
  if (!newestSince(db, day, last, nowIso)) return
  const health = featureOn('health')
  const text = await ai.dayDigest({
    now: londonNow(nowIso),
    timeline: todayTimeline(db, nowIso, { trustedOnly: true }),
    // health off: the empty values the code already uses for no data
    mealGroups: health ? mealGroups(store, day).map(({ ids: _i, ...g }) => g) : [],
    energyToday: energyOn(store, day),
    stressToday: health ? stressSummary(db, day, nowIso) : null,
    lastNight: health ? nightSummary(db, day) : null,
  })
  if (!text) return
  db.prepare('INSERT INTO lily_digest (day, at, text) VALUES (?, ?, ?) ON CONFLICT(day) DO UPDATE SET at = excluded.at, text = excluded.text').run(day, nowIso, text)
}

let running = false, lastTry = 0
// Called every 30 s by the server tick. Writes at most every 30 min between 07:00 and midnight London, or 2 min after an art, session
// or meal event; a failed attempt waits 5 min. Never throws.
export async function digestTick(store: Store, ai: Ai, nowIso: string): Promise<void> {
  const now = Date.parse(nowIso)
  if (running || now - lastTry < RETRY_MS || londonMinuteOfDay(nowIso) < 7 * 60) return
  const day = localDay(nowIso), db = store.db
  const last = (db.prepare(STAMP).get(day) as { at: string } | undefined)?.at ?? null
  const due = !last || now - Date.parse(last) >= EVERY_MS
  const settled = !!newestSince(db, day, last, new Date(now - SETTLE_MS).toISOString(), TRIGGERS) // a trigger event older than 2 min, newer than the digest
  if (!due && !settled) return
  running = true; lastTry = now
  try { await writeDigest(store, ai, nowIso) } catch (e) { console.error('digest not written', e instanceof Error ? e.message : 'error') } finally { running = false }
}
