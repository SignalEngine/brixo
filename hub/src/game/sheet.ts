import type { DatabaseSync } from 'node:sqlite'
import { levelFor, totalXp } from '../day.js'
import { achievementList } from './achievements.js'
import { buffsToday, type Buff } from './buffs.js'
import { gold, statXp } from './ledger.js'
import { listTreats } from './shop.js'
import { recordList } from './records.js'
import { questsFor } from './quests.js'
import { seasonView } from './seasons.js'
import { restedLeft } from './rest.js'
import { rankOf, statLevel, STAT_NAME, STATS, type Stat } from './rules.js'
import { classOf } from './klass.js'
import { autoEquip, chosenTitle, equipped, GEAR_SLOT, ownedGear, ownedTitles, SLOTS, type Slot } from './gear.js'
import { getLook, portraitView, type PortraitView } from './portrait.js'
import { createStore } from '../store.js'
import type { Engine } from '../artDraw.js'
import { streaks } from './streaks.js'
import { memoryList, type MemoryView } from './memories.js'

export interface Sheet {
  level: number; xp: number; nextLevelXp: number; gold: number
  stats: { stat: Stat; xp: number; level: number; rank: string }[]
  class: { name: string; stats: [Stat, Stat] }
  buffs: Buff[]; restedLeft: number; streaks: ReturnType<typeof streaks>
  portrait: PortraitView; look: boolean; memories: MemoryView[]
  gear: { slot: Slot; item: string | null; owned: string[] }[]; title: string; titles: string[]
  quests: unknown[]; achievements: unknown[]; records: unknown[]; season: unknown; treats: { id: number; title: string; price: number }[]
}

export function gameSheet(db: DatabaseSync, nowIso: string, engines?: { codex: Engine; api: Engine }): Sheet {
  const store = createStore(db)
  const sx = statXp(db), xp = totalXp(db), level = levelFor(xp)
  const stats = STATS.map((stat) => ({ stat, xp: sx[stat], level: statLevel(sx[stat]), rank: rankOf(statLevel(sx[stat])) }))
  const klass = classOf(db), season = seasonView(db, nowIso)
  autoEquip(db, store)
  const have = ownedGear(db), worn = equipped(store), titles = ownedTitles(db, klass.name)
  return {
    level, xp, nextLevelXp: 50 * level * level, gold: gold(db), stats,
    class: klass,
    portrait: portraitView(db, store, engines, nowIso), look: !!getLook(store), memories: memoryList(db),
    gear: SLOTS.map((slot) => ({ slot, item: worn[slot] ?? null, owned: have.filter((g) => GEAR_SLOT[g] === slot) })), title: chosenTitle(store, titles), titles,
    buffs: buffsToday(db, nowIso), restedLeft: restedLeft(db), streaks: streaks(db, nowIso),
    quests: questsFor(db, nowIso), achievements: achievementList(db), records: recordList(db), season, treats: listTreats(db),
  }
}

// Lily's "how's my character" reply, built here and not by the model.
export function characterReply(db: DatabaseSync, nowIso: string): string {
  const s = gameSheet(db, nowIso)
  const lines = [`Level ${s.level} ${s.class.name} · ${s.gold} gold. ${s.stats.map((x) => `${STAT_NAME[x.stat]} ${x.rank}${x.level}`).join(' · ')}`]
  if (s.buffs.length) lines.push(`Buffs: ${s.buffs.map((b) => b.label).join(', ')}`)
  if (s.restedLeft > 0) lines.push(`Rested XP: ${s.restedLeft} banked.`)
  return lines.join('\n')
}
