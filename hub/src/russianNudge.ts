import type { DatabaseSync } from 'node:sqlite'
import { APP_URL } from './focus.js'
import { lang } from './learnLang.js'
import { localDay, londonMinuteOfDay } from './day.js'
import { ruPracticePool, ruProgress } from './russian.js'
import type { NtfyPush } from './ntfy.js'

// Practice reminders: a ladder after his last Russian answer of the day (about 20 min, 1 h, 3 h), at most 4 a day, none outside 08:00-21:00.
export const LADDER_MIN = [20, 60, 180]
export const DAY_CAP = 4
export type NudgeState = { nowIso: string; lastActivity: string | null; sentToday: number; sentSinceActivity: number; pool: number; due: number; on: boolean }

export function ruNudgeDue(s: NudgeState): boolean {
  if (!s.on || s.lastActivity === null || s.due !== 0 || s.pool < 1) return false
  if (localDay(s.lastActivity) !== localDay(s.nowIso)) return false
  const m = londonMinuteOfDay(s.nowIso)
  if (m < 8 * 60 || m >= 21 * 60) return false
  if (s.sentToday >= DAY_CAP || s.sentSinceActivity >= LADDER_MIN.length) return false
  return Date.parse(s.nowIso) - Date.parse(s.lastActivity) >= LADDER_MIN[s.sentSinceActivity] * 60_000
}

const get = (db: DatabaseSync, key: string) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value
const put = (db: DatabaseSync, key: string, value: string) => void db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)

export const ruNudgeOn = (db: DatabaseSync): boolean => get(db, 'ru_nudge') !== 'off'
export const setRuNudge = (db: DatabaseSync, on: boolean): void => put(db, 'ru_nudge', on ? 'on' : 'off')

/** One minute tick. A push that throws is logged and not recorded: the next tick retries, the day cap still holds. */
export async function ruNudgeTick(db: DatabaseSync, nowIso: string, push: (p: NtfyPush) => Promise<void>): Promise<void> {
  const day = localDay(nowIso)
  const last = db.prepare('SELECT MAX(at) AS at FROM ru_reviews WHERE day = ?').get(day) as { at: string | null }
  let st: { day: string; sent: string[] } = { day, sent: [] }
  try { const j = JSON.parse(get(db, 'ru_nudge_state') ?? ''); if (j?.day === day && Array.isArray(j.sent)) st = { day, sent: j.sent.filter((x: unknown) => typeof x === 'string') } } catch { /* no state yet */ }
  const pool = ruPracticePool(db, nowIso, 1000).length
  const s: NudgeState = {
    nowIso, lastActivity: last.at, sentToday: st.sent.length, pool, due: ruProgress(db, nowIso).due, on: ruNudgeOn(db),
    sentSinceActivity: last.at ? st.sent.filter((t) => t > last.at!).length : 0,
  }
  if (!ruNudgeDue(s)) return
  try { await push({ message: `${lang().spoken}: 2-minute practice. ${Math.min(pool, 5)} words ready.`, click: new URL('?tile=russian&round=1', APP_URL).href }) } catch (e) { console.error('russian nudge error', e instanceof Error ? e.message : 'error'); return }
  put(db, 'ru_nudge_state', JSON.stringify({ day, sent: [...st.sent, nowIso] }))
}
