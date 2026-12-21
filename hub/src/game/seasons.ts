import type { DatabaseSync } from 'node:sqlite'
import type { Ai } from '../ai.js'
import { addDays, localDay } from '../day.js'
import { insertRow } from './ledger.js'
import { STAT_NAME, STATS, type Stat } from './rules.js'

export const SEASON_DAYS = 42
export const TITLE_AT = 600
export const THEMES: { name: string; stats: [Stat, Stat] }[] = [
  { name: 'Season of the Long Night', stats: ['VIT', 'INT'] },
  { name: 'Iron Spring', stats: ['STR', 'FOCUS'] },
  { name: 'The Gathering', stats: ['CHARISMA', 'SPIRIT'] },
  { name: 'Deep Work', stats: ['FOCUS', 'INT'] },
  { name: 'Wild Roads', stats: ['STR', 'VIT'] },
  { name: 'Hearth', stats: ['SPIRIT', 'CHARISMA'] },
]

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400_000)
const startDay = (db: DatabaseSync, fallback: string): string => {
  const v = (db.prepare("SELECT value FROM settings WHERE key = 'game_start'").get() as { value: string } | undefined)?.value
  return v ? localDay(v) : fallback
}

// The season a moment belongs to, or null before the game started.
export function seasonAt(db: DatabaseSync, iso: string) {
  const day = localDay(iso), s = startDay(db, day), since = daysBetween(s, day)
  if (since < 0) return null
  const n = Math.floor(since / SEASON_DAYS), theme = THEMES[n % THEMES.length]
  const from = addDays(s, n * SEASON_DAYS), to = addDays(from, SEASON_DAYS - 1)
  return { n, name: theme.name, stats: theme.stats, from, to, daysLeft: daysBetween(day, to) }
}

const fallbackIntro = (name: string, stats: Stat[]) => `${name} begins: ${STAT_NAME[stats[0]]} and ${STAT_NAME[stats[1]]} grow faster for six weeks.`

function seasonRows(db: DatabaseSync, from: string, to: string) {
  const lo = new Date(Date.parse(`${from}T00:00:00Z`) - 86400_000).toISOString(), hi = new Date(Date.parse(`${to}T23:59:59Z`) + 86400_000).toISOString()
  return (db.prepare('SELECT reason, points, stat, meta, at FROM xp_events WHERE at >= ? AND at <= ?').all(lo, hi) as { reason: string; points: number; stat: Stat | null; meta: string | null; at: string }[])
    .filter((r) => { const d = localDay(r.at); return d >= from && d <= to })
}

export function seasonXp(db: DatabaseSync, from: string, to: string): number {
  return seasonRows(db, from, to).filter((r) => r.stat).reduce((n, r) => n + r.points, 0)
}

// What the phase 4 recap comic draws from.
export function seasonRecap(db: DatabaseSync, n: number) {
  const s = startDay(db, localDay(new Date().toISOString())), from = addDays(s, n * SEASON_DAYS), to = addDays(from, SEASON_DAYS - 1)
  const rows = seasonRows(db, from, to)
  const xpByStat = Object.fromEntries(STATS.map((st) => [st, rows.filter((r) => r.stat === st).reduce((a, r) => a + r.points, 0)])) as Record<Stat, number>
  const meta = (r: { meta: string | null }) => (r.meta ? JSON.parse(r.meta) as { record?: string; achievement?: string } : {})
  return {
    xpByStat,
    records: rows.filter((r) => r.reason.startsWith('record:')).map((r) => meta(r).record).filter((x): x is string => !!x),
    achievements: rows.filter((r) => r.reason.startsWith('ach:')).map((r) => meta(r).achievement).filter((x): x is string => !!x),
  }
}

// Sync part, run by gameSync: the season title at 600 season XP, and the recap of a season that just ended. Each is written once.
export function checkSeason(db: DatabaseSync, nowIso: string): void {
  const cur = seasonAt(db, nowIso)
  if (!cur) return
  const has = (k: string) => !!db.prepare('SELECT 1 FROM xp_events WHERE reason = ?').get(k)
  if (!has(`seasontitle:${cur.n}`) && seasonXp(db, cur.from, cur.to) >= TITLE_AT) {
    insertRow(db, { reason: `seasontitle:${cur.n}`, points: 0, gold: 50, at: nowIso, stat: null, meta: { title: `${cur.name} Veteran` } })
  }
  if (cur.n > 0 && !has(`seasonend:${cur.n - 1}`)) insertRow(db, { reason: `seasonend:${cur.n - 1}`, points: 0, at: nowIso, stat: null, seen: 1, meta: { recap: seasonRecap(db, cur.n - 1) } })
}

// Once per season, from Lily through `claude -p`. A failure stores the fixed line, so it is not retried every 30 seconds.
export async function ensureSeasonIntro(db: DatabaseSync, ai: Pick<Ai, 'seasonIntro'>, nowIso: string): Promise<void> {
  const cur = seasonAt(db, nowIso)
  if (!cur || db.prepare('SELECT 1 FROM xp_events WHERE reason = ?').get(`seasonintro:${cur.n}`)) return
  let intro = fallbackIntro(cur.name, cur.stats)
  try { const t = (await ai.seasonIntro({ theme: cur.name, stats: cur.stats.map((x) => STAT_NAME[x]) })).trim(); if (t) intro = t.slice(0, 140) } catch { /* the fixed line stands */ }
  if (!db.prepare('SELECT 1 FROM xp_events WHERE reason = ?').get(`seasonintro:${cur.n}`)) insertRow(db, { reason: `seasonintro:${cur.n}`, points: 0, at: nowIso, stat: null, seen: 1, meta: { intro } })
}

export function seasonView(db: DatabaseSync, nowIso: string) {
  const cur = seasonAt(db, nowIso)
  if (!cur) return null
  const row = db.prepare('SELECT meta FROM xp_events WHERE reason = ?').get(`seasonintro:${cur.n}`) as { meta: string } | undefined
  return { n: cur.n, name: cur.name, stats: cur.stats, intro: row ? (JSON.parse(row.meta) as { intro: string }).intro : fallbackIntro(cur.name, cur.stats), daysLeft: cur.daysLeft, seasonXp: seasonXp(db, cur.from, cur.to), titleAt: TITLE_AT }
}
