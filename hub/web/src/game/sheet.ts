import type { Stat } from './gains'

// The shape of GET /api/game (hub/src/game/sheet.ts).
export interface GameQuest { id: number; day: string; slot: number; title: string; kind: string; target: string; stat: Stat; xp: number; gold: number; status: 'offered' | 'picked' | 'done'; weekly: number; progress: { have: number; need: number } }
export interface GameSheet {
  level: number; xp: number; nextLevelXp: number; gold: number
  stats: { stat: Stat; xp: number; level: number; rank: string }[]
  class: { name: string; stats: [Stat, Stat] }
  buffs: { id: string; label: string; line: string; stats: Stat[] | 'all'; pct: number }[]
  restedLeft: number
  quests: GameQuest[]
  achievements: { id: string; title: string; line: string; earned: boolean; at: string | null; stat: Stat }[]
  records: { id: string; label: string; value: number }[]
  season: { n: number; name: string; stats: [Stat, Stat]; intro: string; daysLeft: number; seasonXp: number; titleAt: number } | null
  treats: { id: number; title: string; price: number }[]
  portrait: { url: string | null; state: 'none' | 'ready' | 'drawing' | 'waiting' }; look: boolean
  memories: { id: number; kind: 'level' | 'season'; label: string; scene: string; url: string | null; status: string }[]
  gear: { slot: 'head' | 'body' | 'hand' | 'back'; item: string | null; owned: string[] }[]; title: string; titles: string[]
}

export const offeredQuests = (qs: GameQuest[]): GameQuest[] => qs.filter((q) => q.status === 'offered')
// "Not today" waves off the daily offers only; the weekly one stays for the week.
export const skippable = (qs: GameQuest[]): GameQuest[] => offeredQuests(qs).filter((q) => !q.weekly)

// One call per key at a time: a second tap while the first is pending is dropped.
export function inflight() {
  const busy = new Set<string | number>()
  return { has: (k: string | number) => busy.has(k), run: async <T,>(k: string | number, f: () => Promise<T>): Promise<T | undefined> => { if (busy.has(k)) return; busy.add(k); try { return await f() } finally { busy.delete(k) } } }
}
