import type { DatabaseSync } from 'node:sqlite'
import { addDays, levelFor, localDay, londonMinuteOfDay, totalXp } from '../day.js'
import { healthOn } from './data.js'
import { gold, insertRow, statXp } from './ledger.js'
import { statLevel, STATS } from './rules.js'

type Stat = typeof STATS[number]

export interface Achievement {
  id: string; title: string; line: string; hidden: boolean; stat: Stat
  check: (db: DatabaseSync, nowIso: string) => boolean
  gear?: string; titleUnlock?: string
}

type R = { reason: string; at: string }
const rows = (db: DatabaseSync, like: string): R[] => db.prepare("SELECT reason, at FROM xp_events WHERE reason LIKE ? AND reason NOT LIKE 'undo:%' AND points + gold > 0").all(like) as unknown as R[]
const count = (db: DatabaseSync, like: string): number => rows(db, like).length
const dayOf = (r: R) => localDay(r.at)
const dayTail = (r: R) => r.reason.slice(r.reason.lastIndexOf(':') + 1) // the YYYY-MM-DD at the end of steps:/water:/ex:/sleep: keys
const mondayOf = (day: string) => addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7))
const run = (days: Set<string>, n: number) => [...days].some((d) => Array.from({ length: n }, (_, i) => addDays(d, -i)).every((x) => days.has(x)))
const bookChapters = (db: DatabaseSync) => rows(db, 'int:%').filter((r) => !r.reason.includes(':base:')).length
const focusBlocksByDay = (db: DatabaseSync) => {
  const m = new Map<string, number>()
  for (const b of db.prepare("SELECT ended_at FROM blocks WHERE completed = 1 AND ended_at IS NOT NULL AND (lane IS NULL OR lane != 'fun')").all() as { ended_at: string }[]) m.set(localDay(b.ended_at), (m.get(localDay(b.ended_at)) ?? 0) + 1)
  return m
}
const statD = (stat: Stat) => (db: DatabaseSync) => statLevel(statXp(db)[stat]) >= 5

export const ACHIEVEMENTS: Achievement[] = [
  { id: 'first_blood', title: 'First Blood', line: 'Earned your first points.', hidden: false, stat: 'SPIRIT', check: (db) => !!db.prepare("SELECT 1 FROM xp_events WHERE stat IS NOT NULL AND reason NOT LIKE 'undo:%' LIMIT 1").get() },
  { id: 'night_owl', title: 'Night Owl', line: 'Read or listened after 11pm.', hidden: true, stat: 'INT', check: (db) =>
    (db.prepare("SELECT at FROM logs WHERE kind = 'reading'").all() as { at: string }[]).some((l) => londonMinuteOfDay(l.at) >= 23 * 60)
    || (db.prepare('SELECT at FROM book_listens').all() as { at: string }[]).some((l) => londonMinuteOfDay(l.at) >= 23 * 60) },
  { id: 'hydra', title: 'Hydra', line: 'Hit your water goal 7 days running.', hidden: true, stat: 'VIT', gear: 'Water Flask', check: (db) => run(new Set(rows(db, 'water:%').map(dayTail)), 7) },
  { id: 'inbox_zero', title: 'Inbox Zero', line: 'Cleared 10 emails in a day.', hidden: false, stat: 'CHARISMA', check: (db) => { const m = new Map<string, number>(); for (const r of rows(db, 'mail:%')) m.set(dayOf(r), (m.get(dayOf(r)) ?? 0) + 1); return [...m.values()].some((n) => n >= 10) } },
  { id: 'bookworm_1', title: 'Bookworm I', line: '10 chapters read.', hidden: false, stat: 'INT', gear: 'Ink-stained Gloves', check: (db) => bookChapters(db) >= 10 },
  { id: 'bookworm_2', title: 'Bookworm II', line: '50 chapters read.', hidden: false, stat: 'INT', check: (db) => bookChapters(db) >= 50 },
  { id: 'bookworm_3', title: 'Bookworm III', line: '150 chapters read.', hidden: false, stat: 'INT', titleUnlock: 'Bookworm', check: (db) => bookChapters(db) >= 150 },
  { id: 'iron_week', title: 'Iron Week', line: 'Exercised on 3 days in one week.', hidden: false, stat: 'STR', gear: 'Iron Bracers', check: (db) => { const m = new Map<string, number>(); for (const r of rows(db, 'ex:%')) m.set(mondayOf(dayTail(r)), (m.get(mondayOf(dayTail(r))) ?? 0) + 1); return [...m.values()].some((n) => n >= 3) } },
  { id: 'deep_diver', title: 'Deep Diver', line: '4 focus blocks in one day.', hidden: false, stat: 'FOCUS', check: (db) => [...focusBlocksByDay(db).values()].some((n) => n >= 4) },
  { id: 'social_butterfly', title: 'Social Butterfly', line: 'Saw 5 people in a week.', hidden: true, stat: 'CHARISMA', check: (db) => { const ds = rows(db, 'people:%').map((r) => Date.parse(r.at)).sort((a, b) => a - b); return ds.some((t, i) => i + 4 < ds.length && ds[i + 4] - t < 7 * 86400_000) } },
  { id: 'rested_return', title: 'Rested Return', line: 'Spent a full 50 of banked rest.', hidden: false, stat: 'VIT', check: (db) => ((db.prepare("SELECT COALESCE(SUM(points), 0) AS n FROM xp_events WHERE reason LIKE 'rested:%'").get() as { n: number }).n) >= 50 },
  { id: 'level_5', title: 'Level 5', line: 'Reached character level 5.', hidden: false, stat: 'SPIRIT', gear: "Traveller's Cloak", check: (db) => levelFor(totalXp(db)) >= 5 },
  { id: 'level_10', title: 'Level 10', line: 'Reached character level 10.', hidden: false, stat: 'SPIRIT', check: (db) => levelFor(totalXp(db)) >= 10 },
  { id: 'level_20', title: 'Level 20', line: 'Reached character level 20.', hidden: true, stat: 'SPIRIT', titleUnlock: 'Veteran', check: (db) => levelFor(totalXp(db)) >= 20 },
  { id: 'str_d', title: 'Road Warrior', line: 'Strength reached rank D.', hidden: false, stat: 'STR', check: statD('STR') },
  { id: 'vit_d', title: 'Well Kept', line: 'Vitality reached rank D.', hidden: false, stat: 'VIT', check: statD('VIT') },
  { id: 'int_d', title: 'Quick Study', line: 'Intelligence reached rank D.', hidden: false, stat: 'INT', check: statD('INT') },
  { id: 'focus_d', title: 'In the Flow', line: 'Focus reached rank D.', hidden: false, stat: 'FOCUS', check: statD('FOCUS') },
  { id: 'spirit_d', title: 'Inner Calm', line: 'Spirit reached rank D.', hidden: false, stat: 'SPIRIT', check: statD('SPIRIT') },
  { id: 'charisma_d', title: 'Good Company', line: 'Charisma reached rank D.', hidden: false, stat: 'CHARISMA', check: statD('CHARISMA') },
  { id: 'first_quest', title: 'Quest Taker', line: 'Finished your first quest.', hidden: false, stat: 'FOCUS', check: (db) => count(db, 'quest:%') >= 1 },
  { id: 'five_quests', title: 'Questing Party', line: 'Finished 5 quests.', hidden: false, stat: 'FOCUS', check: (db) => count(db, 'quest:%') >= 5 },
  { id: 'ten_k', title: 'Ten Thousand', line: '10,000 steps in a day.', hidden: true, stat: 'STR', check: (db) => healthOn() && !!db.prepare('SELECT 1 FROM steps WHERE count >= 10000 LIMIT 1').get() },
  { id: 'dreamer', title: 'Dreamer', line: '5 nights of 7 hours or more in a week.', hidden: true, stat: 'VIT', check: (db) => { if (!healthOn()) return false; const ds = new Set(rows(db, 'sleep:%:top').map((r) => r.reason.split(':')[1])); return [...ds].some((d) => Array.from({ length: 7 }, (_, i) => addDays(d, -i)).filter((x) => ds.has(x)).length >= 5) } },
  { id: 'early_bird', title: 'Early Bird', line: 'Finished a focus block before 7am.', hidden: true, stat: 'FOCUS', check: (db) => (db.prepare("SELECT ended_at FROM blocks WHERE completed = 1 AND ended_at IS NOT NULL AND (lane IS NULL OR lane != 'fun')").all() as { ended_at: string }[]).some((b) => londonMinuteOfDay(b.ended_at) < 7 * 60) },
  { id: 'treat_yourself', title: 'Treat Yourself', line: 'Spent gold on a real treat.', hidden: true, stat: 'SPIRIT', check: (db) => !!db.prepare('SELECT 1 FROM treat_claims LIMIT 1').get() },
  { id: 'gentle_day', title: 'Gentle Day', line: 'Took a rest day.', hidden: true, stat: 'VIT', check: (db) => count(db, 'rest:%') >= 1 },
  { id: 'hello_there', title: 'Hello There', line: 'Logged seeing someone you care about.', hidden: false, stat: 'CHARISMA', check: (db) => count(db, 'people:%') >= 1 },
  { id: 'task_slayer', title: 'Task Slayer', line: '10 tasks done.', hidden: false, stat: 'FOCUS', check: (db) => count(db, 'task:%') >= 10 },
  { id: 'gold_hoard', title: 'Gold Hoard', line: 'Holding 500 gold.', hidden: true, stat: 'SPIRIT', check: (db) => gold(db) >= 500 },
]

let checking = false

// Live in production. The test setup file (test/setup.ts) turns it off before each test so XP-total tests are not shifted by First Blood.
let live = true
export const isAchievementsLive = (): boolean => live
export const setAchievementsLive = (v: boolean): void => { live = v }

// Called at the end of award(). Each achievement is earned once: an `ach:<id>` row, 25 xp (no stat), 15 gold, gear in meta.
// The rows are written with insertRow, not award(), so earning one never starts another check.
export function checkAchievements(db: DatabaseSync, nowIso: string): { id: number; reason: string; points: number; gold: number; achievement: string }[] {
  if (!live || checking) return []
  // New rules apply from game_start forward: an award stamped before it (old data, a back-dated entry) earns no achievement.
  const start = (db.prepare("SELECT value FROM settings WHERE key = 'game_start'").get() as { value: string } | undefined)?.value
  if (!start || nowIso < start) return []
  checking = true
  const out: { id: number; reason: string; points: number; gold: number; achievement: string }[] = []
  try {
    const have = new Set((db.prepare("SELECT reason FROM xp_events WHERE reason LIKE 'ach:%'").all() as { reason: string }[]).map((r) => r.reason.slice(4)))
    for (const a of ACHIEVEMENTS) {
      if (have.has(a.id)) continue
      let ok = false
      try { ok = a.check(db, nowIso) } catch { /* a broken check never blocks an award */ }
      if (!ok) continue
      const id = insertRow(db, { reason: `ach:${a.id}`, points: 25, gold: 15, at: nowIso, stat: null, meta: { achievement: a.title, ...(a.gear ? { gear: a.gear } : {}), ...(a.titleUnlock ? { title: a.titleUnlock } : {}) } })
      out.push({ id, reason: `ach:${a.id}`, points: 25, gold: 15, achievement: a.title })
    }
  } finally { checking = false }
  return out
}

type Listed = { id: string; title: string; line: string; earned: boolean; at: string | null; stat: Stat }

// Everything shown, in catalogue order: earned ones in full, unearned hidden ones as "???" (so he can count them).
// For the sync path (treat claims, reading logs, level and season gold are not awards): check, then add the level-up rows the 25 xp may cause.
export function runAchievements(db: DatabaseSync, nowIso: string): void {
  const before = levelFor(totalXp(db))
  if (!checkAchievements(db, nowIso).length) return
  for (let n = before + 1; n <= levelFor(totalXp(db)); n++) {
    if (!db.prepare('SELECT 1 FROM xp_events WHERE reason = ?').get(`level:${n}`)) insertRow(db, { reason: `level:${n}`, points: 0, gold: 50, at: nowIso, stat: null, meta: { levelUp: n } })
  }
}

export function achievementList(db: DatabaseSync): Listed[] {
  const earned = new Map((db.prepare("SELECT reason, at FROM xp_events WHERE reason LIKE 'ach:%'").all() as { reason: string; at: string }[]).map((r) => [r.reason.slice(4), r.at]))
  return ACHIEVEMENTS.map((a): Listed => earned.has(a.id)
    ? { id: a.id, title: a.title, line: a.line, earned: true, at: earned.get(a.id)!, stat: a.stat }
    : a.hidden ? { id: 'hidden', title: '???', line: '', earned: false, at: null, stat: a.stat } : { id: a.id, title: a.title, line: a.line, earned: false, at: null, stat: a.stat })
}
