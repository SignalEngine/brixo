import type { DatabaseSync } from 'node:sqlite'
import type { Ai, GameQuestInput } from '../ai.js'
import { addDays, localDay, londonMinuteOfDay } from '../day.js'
import { londonToUtc } from '../reminders.js'
import { waterGoalToday } from './buffs.js'
import { waterMl } from './data.js'
import { dailiesToday, listDailies, weekdayOf } from '../dailies.js'
import { award } from './ledger.js'
import { QUEST_KINDS, type QuestKind, type Stat } from './rules.js'
import { streaks } from './streaks.js'
import { featureOn, type Feature } from '../features.js'

export interface Quest { id: number; day: string; slot: number; title: string; kind: QuestKind; target: string; stat: Stat; xp: number; gold: number; status: string; weekly: number }

const STAT: Record<QuestKind, Stat> = { tasks_done: 'FOCUS', task_done: 'FOCUS', blocks: 'FOCUS', water_goal: 'VIT', chapters: 'INT', steps: 'STR', mail_cleared: 'CHARISMA', people: 'CHARISMA', bed_by: 'VIT', dailies_done: 'VIT' }
const MAX_N: Partial<Record<QuestKind, [number, number]>> = { tasks_done: [1, 5], blocks: [1, 6], chapters: [1, 3], steps: [3000, 15000], mail_cleared: [1, 10], people: [1, 2] }
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

// xp 10-30 and gold 10-30 by size; chapters pay no gold (he enjoys reading already).
export function reward(kind: QuestKind, target: string, weekly = false): { xp: number; gold: number } {
  const n = Number(target) || 1
  const xp = weekly ? 30 : kind === 'steps' ? clamp(Math.round(n / 500), 10, 30) : kind === 'task_done' || kind === 'bed_by' || kind === 'dailies_done' ? 15 : kind === 'water_goal' ? 10 : clamp(8 + 4 * n, 10, 30)
  return { xp, gold: kind === 'chapters' ? 0 : weekly ? 30 : kind === 'water_goal' ? 10 : clamp(xp, 10, 30) }
}

const FALLBACK: { title: string; kind: QuestKind; target: string }[] = [
  { title: 'Hit your water goal', kind: 'water_goal', target: '' },
  { title: 'Do 2 focus blocks', kind: 'blocks', target: '2' },
  { title: 'Walk 6,000 steps', kind: 'steps', target: '6000' },
]

const valid = (q: { title: string; kind: string; target: string }, important: Set<number>, hasBook: boolean): { title: string; kind: QuestKind; target: string } | null => {
  if (!(QUEST_KINDS as readonly string[]).includes(q.kind) || !q.title.trim()) return null
  const kind = q.kind as QuestKind, title = q.title.trim().slice(0, 60)
  if (kind === 'water_goal') return { title, kind, target: '' }
  if (kind === 'dailies_done') return null // the server adds the routine quest itself
  if (kind === 'bed_by') return /^([01]\d|2[0-3]):[0-5]\d$/.test(q.target) && (q.target >= '21:00' || q.target <= '00:30') ? { title, kind, target: q.target } : null
  if (kind === 'chapters' && !hasBook) return null
  if (kind === 'task_done') return /^\d+$/.test(q.target) && important.has(Number(q.target)) ? { title, kind, target: q.target } : null
  const range = MAX_N[kind]!, n = Number(q.target)
  return Number.isInteger(n) && n >= range[0] && n <= range[1] ? { title, kind, target: String(n) } : null
}

const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay() // 0 = Sunday
const monday = (day: string) => addDays(day, -((weekday(day) + 6) % 7))

// Once a day. Returns the briefing block, or [] when today's quests were already offered.
export async function offerQuests(db: DatabaseSync, ai: Pick<Ai, 'gameQuests'>, nowIso: string, calendar: { time: string; title: string }[] = []): Promise<string[]> {
  const day = localDay(nowIso), key = `quests:${day}`
  if (db.prepare('SELECT 1 FROM settings WHERE key = ?').get(key)) return []
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(key, nowIso)
  const important = db.prepare("SELECT id, title FROM tasks WHERE status = 'open' AND important = 1 ORDER BY id LIMIT 10").all() as unknown as { id: number; title: string }[]
  const night = !featureOn('health') ? 0 : (db.prepare('SELECT COALESCE(SUM(duration_s), 0) AS s FROM sleep_sessions WHERE duration_s >= 3600 AND end >= ? AND end <= ?').get(new Date(Date.parse(nowIso) - 20 * 3600_000).toISOString(), nowIso) as { s: number }).s
  const book = !featureOn('reading') ? null : (db.prepare("SELECT title FROM books WHERE status = 'reading' ORDER BY COALESCE(pos_at, at) DESC LIMIT 1").get() as { title: string } | undefined)?.title ?? null
  const input: GameQuestInput = { day, calendar, important, sleepH: night ? Math.round(night / 360) / 10 : null, book, streaks: streaks(db, nowIso).map((s) => ({ id: s.id, of7: s.of7, run: s.run })) }
  // Titles stay short: the watch Quest page clips at 22 characters, its widget pill at 26 with progress.
  // The task-list quest is sized from his real list and comes first, so it holds the FOCUS slot: 10 open → clear 6, 3 or fewer → clear them all.
  const open = (db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE status = 'open'").get() as { n: number }).n
  const need = open <= 3 ? open : clamp(Math.round(open * 0.6), 3, 10)
  let got: { title: string; kind: string; target: string }[] = []
  try { got = await ai.gameQuests(input) } catch { /* the fixed list below fills in */ }
  const ids = new Set(important.map((t) => t.id)), picked: { title: string; kind: QuestKind; target: string }[] = []
  const off = offKinds(db)
  if (open >= 2 && !off.has('tasks_done')) picked.push({ title: open <= 3 ? `Clear all ${open} tasks` : `Clear ${need} of ${open} tasks`, kind: 'tasks_done', target: String(need) })
  // One quest per stat: a candidate whose stat is already taken is dropped. Fewer than 3 is better than a wrong one.
  const taken = () => new Set(picked.map((p) => STAT[p.kind]))
  for (const q of got) { const v = valid(q, ids, book !== null); if (v && !off.has(v.kind) && picked.length < 3 && !taken().has(STAT[v.kind])) picked.push(v) }
  for (const f of FALLBACK) if (!off.has(f.kind) && picked.length < 3 && !taken().has(STAT[f.kind])) picked.push(f)
  const rows = picked.map((p) => ({ ...p, weekly: 0 }))
  // The routine quest sits beside the 3, like the weekly one: every daily due today, ticked today. Not offered once he has ticked them all.
  const due = dailiesToday(db, nowIso)
  if (due.length && !due.every((d) => d.done) && !off.has('dailies_done')) rows.push({ title: 'Morning routine', kind: 'dailies_done', target: '', weekly: 0 })
  if (weekday(day) === 1) rows.push(book ? { title: 'Read 3 chapters this week', kind: 'chapters', target: '3', weekly: 1 } : { title: 'Do 8 focus blocks this week', kind: 'blocks', target: '8', weekly: 1 })
  const ins = db.prepare('INSERT INTO quests (day, slot, title, kind, target, stat, xp, gold, weekly, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  const lines = rows.map((q, i) => {
    const r = reward(q.kind, q.target, !!q.weekly), stat = STAT[q.kind]
    ins.run(day, i + 1, q.title, q.kind, q.target, stat, r.xp, r.gold, q.weekly, nowIso)
    return `${i + 1}. ${q.title}${q.weekly ? ' (all week)' : ''} (+${r.xp} ${stat}, ${r.gold} gold)`
  })
  return ['Quests (reply "quest 2" to pick):\n' + lines.join('\n')]
}

const get = (db: DatabaseSync, id: number) => db.prepare('SELECT * FROM quests WHERE id = ?').get(id) as unknown as Quest | undefined

// He picks one. Picking a picked quest is fine; a finished, skipped or expired one cannot be picked.
export function pickQuestById(db: DatabaseSync, id: number): Quest | null {
  const q = get(db, id)
  if (!q || !['offered', 'picked'].includes(q.status) || featureOff(q.kind)) return null // a kind whose extra is off is refused like an unknown quest
  db.prepare("UPDATE quests SET status = 'picked' WHERE id = ?").run(id)
  return { ...q, status: 'picked' }
}
export function pickQuest(db: DatabaseSync, day: string, slot: number): Quest | null {
  const q = db.prepare('SELECT id FROM quests WHERE day = ? AND slot = ?').get(day, slot) as { id: number } | undefined
  return q ? pickQuestById(db, q.id) : null
}
export function skipQuest(db: DatabaseSync, id: number): boolean {
  return db.prepare("UPDATE quests SET status = 'skipped' WHERE id = ? AND status IN ('offered', 'picked')").run(id).changes > 0
}
// "Stop showing this": skip it and never offer its kind again (the work-tasks one is out of reach when his tasks are far off).
export function neverQuest(db: DatabaseSync, id: number): boolean {
  const q = get(db, id)
  if (!q || !skipQuest(db, id)) return false
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(`quest_off:${q.kind}`, '1')
  return true
}
// A quest kind that reads an extra's data is off with that extra (steps and bedtime = health, chapters = reading, mail = mail).
const KIND_FEATURE: Partial<Record<QuestKind, Feature>> = { steps: 'health', bed_by: 'health', chapters: 'reading', mail_cleared: 'mail' }
const featureOff = (k: string): boolean => { const f = KIND_FEATURE[k as QuestKind]; return !!f && !featureOn(f) }
const offKinds = (db: DatabaseSync) => new Set([...QUEST_KINDS.filter(featureOff), ...(db.prepare("SELECT key FROM settings WHERE key LIKE 'quest_off:%'").all() as { key: string }[]).map((r) => r.key.slice(10))] as string[])

// Last day a quest can still be met: its own day, or the Sunday of its week.
const lastDay = (q: Quest) => (q.weekly ? addDays(monday(q.day), 6) : q.kind === 'bed_by' ? addDays(q.day, 1) : q.day)

// A quest can still be completed until noon the day after it ends (a bedtime: noon after the night), so late watch, steps and chapter data
// count. The Monday-noon cut-off is the weekly quest's.
const over = (q: Quest, nowIso: string): boolean => {
  const today = localDay(nowIso), closes = q.kind === 'bed_by' ? lastDay(q) : addDays(lastDay(q), 1)
  return today > closes || (today === closes && londonMinuteOfDay(nowIso) >= 12 * 60)
}

// Bedtime window: from 18:00 on the quest day to HH:MM, which is the next day when it is before 18:00 ("00:30").
const bedWindow = (q: Quest): { from: string; to: string } => ({ from: londonToUtc(q.day, '18:00'), to: londonToUtc(q.target < '18:00' ? addDays(q.day, 1) : q.day, q.target) })

// Standing awards only: an undone one (more undo rows than award rows for its key) does not count.
const dayCount = (db: DatabaseSync, like: string, from: string, to: string): number =>
  (db.prepare("SELECT MAX(at) AS at FROM xp_events x WHERE reason LIKE ? AND reason NOT LIKE '%:base:%' AND reason NOT LIKE 'undo:%' AND points > 0 AND at >= ? GROUP BY reason HAVING COUNT(*) > (SELECT COUNT(*) FROM xp_events u WHERE u.reason = 'undo:' || x.reason)").all(like, new Date(Date.parse(`${from}T00:00:00Z`) - 86400_000).toISOString()) as { at: string }[])
    .filter((r) => { const d = localDay(r.at); return d >= from && d <= to }).length

// How far along a quest is: { have, need } for counted goals, or a yes/no (1 of 1).
export function questProgress(db: DatabaseSync, q: Quest, nowIso: string): { have: number; need: number } {
  const from = q.weekly ? monday(q.day) : q.day, to = lastDay(q)
  const n = Number(q.target) || 1
  const inRange = (iso: string) => { const d = localDay(iso); return d >= from && d <= to }
  switch (q.kind) {
    case 'tasks_done': return { have: (db.prepare("SELECT done_at FROM tasks WHERE status = 'done' AND done_at IS NOT NULL").all() as { done_at: string }[]).filter((t) => inRange(t.done_at)).length, need: n }
    case 'task_done': return { have: (db.prepare("SELECT done_at FROM tasks WHERE id = ? AND status = 'done' AND done_at IS NOT NULL").all(Number(q.target)) as { done_at: string }[]).filter((t) => inRange(t.done_at)).length, need: 1 }
    case 'blocks': return { have: (db.prepare("SELECT ended_at FROM blocks WHERE completed = 1 AND ended_at IS NOT NULL AND (lane IS NULL OR lane != 'fun')").all() as { ended_at: string }[]).filter((b) => inRange(b.ended_at)).length, need: n }
    case 'water_goal': { const g = waterGoalToday(db, `${q.day}T12:00:00Z`); return { have: g > 0 && waterMl(db, q.day) >= g ? 1 : 0, need: 1 } } // that day's goal, that day's water
    case 'chapters': return { have: dayCount(db, 'int:%', from, to), need: n }
    case 'steps': if (featureOff(q.kind)) return { have: 0, need: n }; return { have: (db.prepare('SELECT count FROM steps WHERE day = ?').get(q.day) as { count: number } | undefined)?.count ?? 0, need: n }
    case 'mail_cleared': return { have: dayCount(db, 'mail:%', from, to), need: n }
    case 'people': return { have: dayCount(db, 'people:%', from, to), need: n }
    case 'dailies_done': {
      const due = listDailies(db).filter((d) => d.days.includes(weekdayOf(q.day)))
      return { have: due.filter((d) => db.prepare('SELECT 1 FROM daily_ticks WHERE daily_id = ? AND day = ?').get(d.id, q.day)).length, need: Math.max(due.length, 1) }
    }
    case 'bed_by': { if (featureOff(q.kind)) return { have: 0, need: 1 }; const w = bedWindow(q); return { have: db.prepare('SELECT 1 FROM sleep_sessions WHERE duration_s >= 3600 AND start >= ? AND start <= ? LIMIT 1').get(w.from, w.to) ? 1 : 0, need: 1 } }
  }
}

// Pays every picked quest whose goal is met (for its own day, even a little after it), then expires what is over. Offered but unpicked quests never pay.
export function checkQuests(db: DatabaseSync, nowIso: string): void {
  for (const q of db.prepare("SELECT * FROM quests WHERE status IN ('offered', 'picked')").all() as unknown as Quest[]) {
    if (q.status === 'picked' && !featureOff(q.kind)) {
      const p = questProgress(db, q, nowIso)
      if (p.have >= p.need && db.prepare("UPDATE quests SET status = 'done' WHERE id = ? AND status = 'picked'").run(q.id).changes === 1) {
        award(db, { key: `quest:${q.id}`, stat: q.stat, xp: q.xp, gold: q.gold, at: nowIso })
        continue
      }
    }
    if (over(q, nowIso)) db.prepare("UPDATE quests SET status = 'expired' WHERE id = ?").run(q.id)
  }
}

// Today's quests plus any weekly one still running, for the sheet.
export function questsFor(db: DatabaseSync, nowIso: string) {
  const today = localDay(nowIso)
  return (db.prepare("SELECT * FROM quests WHERE status IN ('offered', 'picked', 'done') ORDER BY day, slot").all() as unknown as Quest[])
    .filter((q) => !featureOff(q.kind) && (q.weekly ? lastDay(q) >= today : q.day === today))
    .map((q) => ({ ...q, progress: questProgress(db, q, nowIso) }))
}
