export const STATS = ['STR', 'VIT', 'INT', 'FOCUS', 'SPIRIT', 'CHARISMA'] as const
export type Stat = typeof STATS[number]
// What Robin reads: never the short code (Robin, 2026-11-10).
export const STAT_NAME: Record<Stat, string> = { STR: 'Strength', VIT: 'Vitality', INT: 'Intelligence', FOCUS: 'Focus', SPIRIT: 'Spirit', CHARISMA: 'Charisma' }
export const isStat = (s: unknown): s is Stat => (STATS as readonly unknown[]).includes(s)

export const statLevel = (xp: number): number => Math.floor(Math.sqrt(Math.max(0, xp) / 20)) + 1

export type Rank = 'E' | 'D' | 'C' | 'B' | 'A' | 'S'
export const rankOf = (level: number): Rank =>
  level >= 30 ? 'S' : level >= 20 ? 'A' : level >= 15 ? 'B' : level >= 10 ? 'C' : level >= 5 ? 'D' : 'E'

// Key = the two stats in STATS order joined with '+'.
export const CLASSES: Record<string, string> = {
  'STR+VIT': 'Ironblood Ranger',
  'STR+INT': 'Battle Scholar',
  'STR+FOCUS': 'Duelist',
  'STR+SPIRIT': 'Pilgrim Knight',
  'STR+CHARISMA': 'Vanguard Captain',
  'VIT+INT': 'Herbalist Sage',
  'VIT+FOCUS': 'Steady Artisan',
  'VIT+SPIRIT': 'Wandering Monk',
  'VIT+CHARISMA': 'Hearth Keeper',
  'INT+FOCUS': 'Arcane Engineer',
  'INT+SPIRIT': 'Moon Oracle',
  'INT+CHARISMA': 'Court Loremaster',
  'FOCUS+SPIRIT': 'Zen Archer',
  'FOCUS+CHARISMA': 'Guild Master',
  'SPIRIT+CHARISMA': 'Bard',
}

// Quest kinds Lily may offer.
export const QUEST_KINDS = ['tasks_done', 'task_done', 'blocks', 'water_goal', 'chapters', 'steps', 'mail_cleared', 'people', 'bed_by', 'dailies_done'] as const
export type QuestKind = typeof QUEST_KINDS[number]
