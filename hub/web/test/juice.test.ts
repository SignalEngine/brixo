import { describe, it, expect } from 'vitest'
import { ackTracker, chipsFor, momentsFor, planFor } from '../src/game/juice'
import type { Gain } from '../src/game/gains'
import type { GameSheet } from '../src/game/sheet'

const g = (o: Partial<Gain> & { id: number }): Gain => ({ stat: 'FOCUS', xp: 5, gold: 0, reason: 'x', combo: 1, ...o })

describe('chipsFor', () => {
  it('shows nothing for no gains, an undo, or zero points', () => {
    expect(chipsFor([])).toEqual([])
    expect(chipsFor([g({ id: 1, xp: -5, reason: 'undo:task:1' }), g({ id: 2, xp: 0, gold: 0 })])).toEqual([])
  })
  it('stat chip, null stat is XP, gold chip, combo chip', () => {
    const c = chipsFor([g({ id: 1, xp: 8, stat: null, gold: 10, combo: 3 })])
    expect(c.map((x) => x.text)).toEqual(['+8 XP', '+10 gold', '×3 combo'])
  })
  it('gold-only plays the gold sound; a level-up row makes no chip', () => {
    expect(chipsFor([g({ id: 1, xp: 0, gold: 5 })])[0].sound).toBe('gold')
    expect(chipsFor([g({ id: 2, xp: 0, gold: 50, levelUp: 4, stat: null })])).toEqual([])
  })
})

describe('momentsFor', () => {
  it('orders level-up, rank, achievement, record, quest; one list', () => {
    const m = momentsFor([
      g({ id: 1, reason: 'quest:3' }), g({ id: 2, record: 'Best day' }), g({ id: 3, achievement: 'First' }),
      g({ id: 4, rankUp: { stat: 'FOCUS', rank: 'B' } }), g({ id: 5, xp: 0, gold: 50, levelUp: 4, stat: null }),
    ], null)
    expect(m.map((x) => x.kind)).toEqual(['level', 'rank', 'achievement', 'record', 'quest'])
    expect(m[0].chips).toContain('+50 gold')
  })
  it('no moments for plain gains', () => { expect(momentsFor([g({ id: 1 })], null)).toEqual([]) })
})

describe('momentsFor stat and rank', () => {
  const sheet = { achievements: [{ id: 'a', title: 'Hydra', line: 'l', earned: true, at: null, stat: 'VIT' }], quests: [{ id: 3, title: 'Walk', stat: 'STR' }] } as unknown as GameSheet
  it('rank carries stat and rank letter', () => {
    expect(momentsFor([g({ id: 1, rankUp: { stat: 'FOCUS', rank: 'B' } })], null)[0]).toMatchObject({ kind: 'rank', stat: 'FOCUS', rank: 'B' })
  })
  it('achievement and quest take the stat from the sheet; record from the gain', () => {
    const m = momentsFor([g({ id: 1, achievement: 'Hydra' }), g({ id: 2, reason: 'quest:3' }), g({ id: 3, record: 'Best day', stat: 'INT' })], sheet)
    expect(m.map((x) => [x.kind, x.stat])).toEqual([['achievement', 'VIT'], ['record', 'INT'], ['quest', 'STR']])
  })
  it('stat is undefined when the sheet is not loaded (or the title is unknown); a null-stat record has none', () => {
    const m = momentsFor([g({ id: 1, achievement: 'Hydra' }), g({ id: 2, reason: 'quest:3' }), g({ id: 3, record: 'Best day', stat: null })], null)
    expect(m.map((x) => x.stat)).toEqual([undefined, undefined, undefined])
    expect(momentsFor([g({ id: 1, achievement: 'Nope' })], sheet)[0].stat).toBeUndefined()
  })
})

describe('titles', () => {
  it('a gain carrying a title gets its own moment when no level-up shows it', () => {
    const m = momentsFor([g({ id: 1, xp: 0, gold: 50, stat: null, title: 'Winter Veteran', reason: 'seasontitle:1' })], null)
    expect(m).toMatchObject([{ kind: 'title', title: 'New title: Winter Veteran', ids: [1] }])
  })
  it('no second title moment when a level-up in the batch already shows it', () => {
    const m = momentsFor([g({ id: 1, xp: 25, stat: null, achievement: 'Iron', title: 'Ironblood' }), g({ id: 2, xp: 0, gold: 50, stat: null, levelUp: 4 })], null)
    expect(m.map((x) => x.kind)).toEqual(['level', 'achievement'])
  })
  it('the level-up moment names the title it hides', () => {
    const m = momentsFor([g({ id: 1, xp: 25, stat: null, title: 'Ironblood' }), g({ id: 2, xp: 0, gold: 50, stat: null, levelUp: 4 })], null)
    expect(m[0].chips).toContain('New title: Ironblood')
  })
  it('two titles in a level-up batch are both named', () => {
    const m = momentsFor([g({ id: 1, title: 'Ironblood' }), g({ id: 3, title: 'Winter Veteran' }), g({ id: 2, xp: 0, stat: null, levelUp: 4 })], null)
    expect(m[0].chips).toContain('New title: Ironblood, Winter Veteran')
  })
})

describe('planFor', () => {
  it('a gain with no chip and no moment is acked at once; shown ones are not', () => {
    const p = planFor([g({ id: 1, xp: -3, reason: 'undo:x' }), g({ id: 2, xp: 0, gold: 0, reason: 'zero:x' }), g({ id: 3 })], null)
    expect(p.instant).toEqual([1, 2])
    expect(p.chips.map((c) => c.id)).toEqual([3])
  })
})

describe('ackTracker', () => {
  const setup = () => { const sent: number[][] = []; return { sent, t: ackTracker((ids) => sent.push(ids)) } }
  it('acks an instant gain straight away', () => {
    const { sent, t } = setup()
    t.add(planFor([g({ id: 1, xp: 0, reason: 'zero:x' })], null))
    expect(sent).toEqual([[1]])
  })
  it('chip + rank moment: acked only when the moment closes', () => {
    const { sent, t } = setup()
    t.add(planFor([g({ id: 7, rankUp: { stat: 'FOCUS', rank: 'B' } })], null))
    t.shown([7]) // the chip
    expect(sent).toEqual([])
    t.shown([7]) // the moment closes
    expect(sent).toEqual([[7]])
  })
  it('a chip + gold chip + combo chip gain waits for all three', () => {
    const { sent, t } = setup()
    t.add(planFor([g({ id: 5, gold: 4, combo: 2 })], null))
    t.shown([5]); t.shown([5]); expect(sent).toEqual([])
    t.shown([5]); expect(sent).toEqual([[5]])
  })
  it('a gain re-planned after a skipped ack needs only this plan\'s pieces shown', () => {
    const { sent, t } = setup()
    t.add(planFor([g({ id: 9 })], null)) // chip never shown: tab was hidden
    t.add(planFor([g({ id: 9 })], null)) // redelivered by the next poll
    t.shown([9]); expect(sent).toEqual([[9]])
  })
})
