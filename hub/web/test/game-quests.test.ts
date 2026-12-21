import { describe, it, expect } from 'vitest'
import { inflight, offeredQuests, skippable, type GameQuest } from '../src/game/sheet'
describe('quest lists and the in-flight guard', () => {
  const q = (id: number, o: Partial<GameQuest>): GameQuest => ({ id, day: 'd', slot: 0, title: `q${id}`, kind: 'k', target: '', stat: 'FOCUS', xp: 5, gold: 0, status: 'offered', weekly: 0, progress: { have: 0, need: 1 }, ...o })
  it('offers all of them; Not today skips the dailies only', () => {
    const qs = [q(1, {}), q(2, {}), q(3, {}), q(4, {}), q(5, { weekly: 1 }), q(6, { status: 'picked' })]
    expect(offeredQuests(qs).map((x) => x.id)).toEqual([1, 2, 3, 4, 5])
    expect(skippable(qs).map((x) => x.id)).toEqual([1, 2, 3, 4])
  })
  it('drops a second run of the same key while the first is pending, allows other keys and later reruns', async () => {
    const g = inflight(); let n = 0; let go!: () => void
    const slow = () => new Promise<void>((r) => { n++; go = r })
    const a = g.run(1, slow); const b = await g.run(1, slow)
    expect(b).toBeUndefined(); expect(n).toBe(1); expect(g.has(1)).toBe(true)
    void g.run(2, async () => { n++ }); expect(n).toBe(2)
    go(); await a; expect(g.has(1)).toBe(false)
    void g.run(1, async () => { n++ }); expect(n).toBe(3)
  })
})
