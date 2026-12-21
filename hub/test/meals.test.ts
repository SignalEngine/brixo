import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { ingestText } from '../src/ingest.js'
import { mealGroups } from '../src/meals.js'
import { fakeAi } from './fakes.js'
import type { Action } from '../src/ai.js'

const at = (hm: string) => `2026-11-07T${hm}:00.000Z`
const deps = { source: 'telegram' as const, allowStack: true }
const meal = (description: string, kcal: number, proteinG: number, salty: string[] = []): Action => ({ type: 'meal', description, kcal, proteinG, carbsG: 0, fatG: 0, saltyFoods: salty }) as Action
const eat = (s: ReturnType<typeof createStore>, d: string, kcal: number, p: number, when: string, salty: string[] = []) => ingestText(s, fakeAi({ actions: [meal(d, kcal, p, salty)] }), d, at(when), null, deps)
const DINNER: [string, number, number, string][] = [['broccoli', 35, 3, '16:59'], ['butter', 100, 0.1, '17:06'], ['chicken', 200, 38, '17:10'], ['chips', 62, 1.1, '17:11']]

describe('meal groups', () => {
  it("tonight's four items are one Dinner group, labelled from the last item", async () => {
    const s = createStore(openDb(':memory:'))
    for (const [d, k, p, w] of DINNER) await eat(s, d, k, p, w)
    const g = mealGroups(s, '2026-11-07')
    expect(g).toHaveLength(1)
    expect(g[0]).toMatchObject({ label: 'Dinner', from: '16:59', to: '17:11', kcal: 397, proteinG: 42.2, items: ['broccoli', 'butter', 'chicken', 'chips'] })
  })
  it('the 4th reply gives the total and no nudge; the first item keeps its normal reply', async () => {
    const s = createStore(openDb(':memory:'))
    const replies: string[] = []
    for (const [d, k, p, w] of DINNER) replies.push((await eat(s, d, k, p, w)).reply)
    expect(replies[0]).not.toContain('so far')
    expect(replies[3]).toContain('Logged chips: 62 kcal, 1.1 g protein. Dinner so far: 397 kcal, 42.2 g protein')
    expect(replies[3].split('\n')).toHaveLength(1) // sentence + left line on one line, no nudge line
  })
  it('a nudge fires for the first item of a group, not for one that joins it', async () => {
    const first = createStore(openDb(':memory:'))
    expect((await eat(first, 'ham', 100, 10, '17:00', ['ham'])).reply).toContain('Usually salty')
    const joined = createStore(openDb(':memory:'))
    await eat(joined, 'rice', 100, 2, '17:00')
    const r = await eat(joined, 'ham', 100, 10, '17:10', ['ham'])
    expect(r.reply).toContain('Dinner so far: 200 kcal, 12 g protein')
    expect(r.reply).not.toContain('Usually salty')
  })
  it('a log more than 45 min later starts a new group and keeps its nudge path', async () => {
    const s = createStore(openDb(':memory:'))
    await eat(s, 'chips', 62, 1.1, '17:11')
    const r = await eat(s, 'cake', 300, 4, '18:00')
    expect(mealGroups(s, '2026-11-07').map((g) => g.label)).toEqual(['Dinner', 'Dinner 2'])
    expect(r.reply).not.toContain('so far')
  })
  it('labels by the last item time', () => {
    const s = createStore(openDb(':memory:'))
    for (const w of ['08:00', '12:00', '15:30']) s.addLog({ kind: 'meal', side: 'life', name: w, value: null, unit: null, kcal: 100, proteinG: 1, carbsG: null, fatG: null, photoPath: null, raw: w, at: at(w) })
    expect(mealGroups(s, '2026-11-07').map((g) => g.label)).toEqual(['Breakfast', 'Lunch', 'Snack'])
  })
})
