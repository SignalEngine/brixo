import { STAT_NAME, type Gain, type Stat } from './gains'
import type { GameSheet } from './sheet'

export interface Chip { text: string; kind: 'stat' | 'gold' | 'rested' | 'combo'; sound?: 'stat' | 'gold'; combo?: number; id: number }
export interface MomentData { kind: 'level' | 'rank' | 'achievement' | 'title' | 'record' | 'quest'; title: string; line?: string; chips: string[]; ids: number[]; level?: number; stat?: Stat; rank?: string }

// The server marks an undo with an `undo:` reason; nothing shows for it, and no gain below zero ever does.
const shown = (g: Gain) => !g.reason.startsWith('undo:') && (g.xp > 0 || g.gold > 0)

export function chipsFor(gains: Gain[]): Chip[] {
  const out: Chip[] = []
  for (const g of gains) {
    if (!shown(g) || g.levelUp !== undefined) continue // a level-up row carries only its 50 gold, which the overlay shows
    if (g.reason.startsWith('rested:')) { if (g.xp > 0) out.push({ text: `+${g.xp} rested`, kind: 'rested', id: g.id }); continue }
    if (g.xp > 0) out.push({ text: `+${g.xp} ${g.stat ? STAT_NAME[g.stat] : 'XP'}`, kind: 'stat', sound: 'stat', combo: g.combo, id: g.id })
    if (g.gold > 0) out.push({ text: `+${g.gold} gold`, kind: 'gold', sound: g.xp > 0 ? undefined : 'gold', id: g.id })
    if (g.combo >= 2 && g.xp > 0) out.push({ text: `×${g.combo} combo`, kind: 'combo', id: g.id })
  }
  return out
}

const ORDER: MomentData['kind'][] = ['level', 'rank', 'achievement', 'title', 'record', 'quest']

export function momentsFor(gains: Gain[], sheet: GameSheet | null): MomentData[] {
  const out: MomentData[] = []
  const hasLevel = gains.some((g) => g.levelUp !== undefined), newTitle = gains.filter((g) => g.title).map((g) => g.title).join(', ')
  for (const g of gains) {
    if (g.reason.startsWith('undo:')) continue
    if (g.levelUp !== undefined) out.push({ kind: 'level', title: `Level ${g.levelUp}`, level: g.levelUp, chips: [...(g.gold > 0 ? [`+${g.gold} gold`] : []), ...(newTitle ? [`New title: ${newTitle}`] : [])], ids: [g.id] })
    if (g.rankUp) out.push({ kind: 'rank', title: `${STAT_NAME[g.rankUp.stat]} rank ${g.rankUp.rank}`, chips: [], ids: [g.id], stat: g.rankUp.stat, rank: g.rankUp.rank })
    if (g.achievement) {
      const gear = (g as Gain & { gear?: string }).gear
      out.push({ kind: 'achievement', title: g.achievement, line: sheet?.achievements.find((a) => a.title === g.achievement)?.line, stat: sheet?.achievements.find((a) => a.title === g.achievement)?.stat, chips: gear ? [gear] : [], ids: [g.id] })
    }
    if (g.title && !hasLevel) out.push({ kind: 'title', title: `New title: ${g.title}`, chips: [], ids: [g.id] }) // a level-up moment already says 'New title'
    if (g.record) out.push({ kind: 'record', title: `New best: ${g.record}`, chips: [], ids: [g.id], stat: g.stat ?? undefined })
    const q = /^quest:(\d+)$/.exec(g.reason)
    if (q) {
      const quest = sheet?.quests.find((x) => x.id === Number(q[1]))
      out.push({ kind: 'quest', title: `Quest done: ${quest?.title ?? 'well played'}`, chips: [], ids: [g.id], stat: quest?.stat })
    }
  }
  return out.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))
}

export interface Plan { chips: Chip[]; moments: MomentData[]; instant: number[] }

// What to show for a batch, and which gains show nothing at all (those are acked at once).
export function planFor(gains: Gain[], sheet: GameSheet | null): Plan {
  const chips = chipsFor(gains), moments = momentsFor(gains, sheet)
  const covered = new Set([...chips.map((c) => c.id), ...moments.flatMap((m) => m.ids)])
  return { chips, moments, instant: gains.map((g) => g.id).filter((id) => !covered.has(id)) }
}

// A gain is acked when its LAST piece (chip or moment) has been shown, so a reload before that brings it back.
export function ackTracker(send: (ids: number[]) => void) {
  const left = new Map<number, number>()
  return {
    add(p: Plan) {
      if (p.instant.length) send(p.instant)
      // set, not add: a gain re-pushed after a skipped ack is planned afresh.
      const n = new Map<number, number>()
      for (const id of [...p.chips.map((c) => c.id), ...p.moments.flatMap((m) => m.ids)]) n.set(id, (n.get(id) ?? 0) + 1)
      for (const [id, k] of n) left.set(id, k)
    },
    shown(ids: number[]) {
      const done: number[] = []
      for (const id of ids) { const n = (left.get(id) ?? 1) - 1; if (n <= 0) { left.delete(id); done.push(id) } else left.set(id, n) }
      if (done.length) send(done)
    },
  }
}
