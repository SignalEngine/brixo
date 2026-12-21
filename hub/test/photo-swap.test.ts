import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { ingestPhoto, removeEntry } from '../src/ingest.js'
import { runProposal } from '../src/proposals.js'
import { mealLog } from '../src/create.js'
import { addTurn } from '../src/turns.js'
import { fakeAi, MEAL } from './fakes.js'
import type { PhotoDayContext } from '../src/ai.js'

const at = (hm: string) => `2026-11-07T${hm}:00.000Z`
const FISH = { ...MEAL, description: 'Birds Eye fish fingers x4', kcal: 220, proteinG: 14 }
const meals = (s: ReturnType<typeof createStore>) => s.db.prepare("SELECT id, name, kcal FROM logs WHERE kind = 'meal' ORDER BY id").all() as { id: number; name: string; kcal: number }[]

function setup() {
  const s = createStore(openDb(':memory:'))
  const guess = mealLog(s, { ...MEAL, description: 'white fish fillet', kcal: 120, proteinG: 18 }, 'fish', at('18:00'))
  const other = mealLog(s, { ...MEAL, description: 'toast', kcal: 200, proteinG: 6 }, 'toast', at('08:00'))
  addTurn(s.db, { at: at('18:01'), source: 'telegram', who: 'james', text: 'had fish for tea' })
  const seen: (PhotoDayContext | undefined)[] = []
  const photoAi = (replacesKey: string | null | undefined) => fakeAi({ understandPhoto: async (_j, _c, ctx) => { seen.push(ctx); return { isFood: true, meal: FISH, replacesKey } } })
  return { s, guess, other, seen, photoAi }
}

describe('photo sees the day and can replace an earlier guess', () => {
  it('the call gets the trusted timeline and today\'s meals with their keys', async () => {
    const t = setup()
    await ingestPhoto(t.s, t.photoAi(null), Buffer.from([1]), 'label', 'p.jpg', at('18:05'), { source: 'telegram' })
    expect(t.seen[0]!.meals).toEqual([
      { key: `log_${t.guess.id}`, at: '18:00', name: 'white fish fillet', kcal: 120 },
      { key: `log_${t.other.id}`, at: '08:00', name: 'toast', kcal: 200 },
    ].sort((a, b) => a.at.localeCompare(b.at)))
    expect(t.seen[0]!.timeline.some((l) => l.includes('{owner}: had fish for tea'))).toBe(true)
    expect(t.seen[0]!.timeline.length).toBeLessThanOrEqual(12)
  })
  it('R3: a valid key only suggests: nothing logged or removed, one swap button, the reply names the old meal', async () => {
    const t = setup()
    const r = await ingestPhoto(t.s, t.photoAi(`log_${t.guess.id}`), Buffer.from([1]), '', 'p.jpg', at('18:05'), { source: 'telegram' })
    expect(r.reply).toBe('This looks like the packet for white fish fillet (18:00). Swap my guess for the label: Birds Eye fish fingers x4 220 kcal, 14 g protein?')
    expect(meals(t.s).map((m) => m.name).sort()).toEqual(['toast', 'white fish fillet'])
    expect(meals(t.s)).toHaveLength(2)
    expect(t.s.db.prepare("SELECT text FROM lily_events WHERE kind = 'removed'").all()).toHaveLength(0)
    expect(r.proposals).toHaveLength(1)
  })
  it('R3: tapping it removes the old meal and logs the label; a second photo of the same packet is closed by the first tap, so the label is logged once', async () => {
    const t = setup()
    const a = await ingestPhoto(t.s, t.photoAi(`log_${t.guess.id}`), Buffer.from([1]), '', 'p1.jpg', at('18:05'), { source: 'telegram' })
    const b = await ingestPhoto(t.s, t.photoAi(`log_${t.guess.id}`), Buffer.from([1]), '', 'p2.jpg', at('18:06'), { source: 'telegram' })
    expect(a.proposals).toHaveLength(1); expect(b.proposals).toHaveLength(1)
    const first = runProposal(t.s, a.proposals![0].id, at('18:07'))
    expect(first).toMatchObject({ status: 'ok', reply: expect.stringMatching(/^Swapped my guess for the label: Birds Eye fish fingers x4 220 kcal, 14 g protein\./) })
    expect(meals(t.s).map((m) => m.name).sort()).toEqual(['Birds Eye fish fingers x4', 'toast'])
    const second = runProposal(t.s, b.proposals![0].id, at('18:08'))
    expect(second.status).toBe('done')
    expect(meals(t.s).map((m) => m.name).sort()).toEqual(['Birds Eye fish fingers x4', 'toast'])
    expect(t.s.db.prepare("SELECT text FROM lily_events WHERE kind = 'removed'").all()).toHaveLength(1)
  })
  it('the label takes the guessed meal\'s time, not the tap\'s (a 17:31 snack swapped at 22:07 stays at 17:31)', async () => {
    const t = setup()
    const a = await ingestPhoto(t.s, t.photoAi(`log_${t.guess.id}`), Buffer.from([1]), '', 'p1.jpg', at('22:06'), { source: 'telegram' })
    runProposal(t.s, a.proposals![0].id, at('22:07'))
    expect(t.s.db.prepare("SELECT at FROM logs WHERE kind = 'meal' AND name = ?").get(FISH.description)).toEqual({ at: at('18:00') })
  })
  it('R3: a swap tapped after the old meal was removed by hand just logs the label', async () => {
    const t = setup()
    const a = await ingestPhoto(t.s, t.photoAi(`log_${t.guess.id}`), Buffer.from([1]), '', 'p1.jpg', at('18:05'), { source: 'telegram' })
    expect(removeEntry(t.s, `log_${t.guess.id}`, at('18:06'))).toBe(true)
    const r = runProposal(t.s, a.proposals![0].id, at('18:07'))
    expect(r.reply).toMatch(/^The old entry was already gone/)
    expect(meals(t.s).map((m) => m.name).sort()).toEqual(['Birds Eye fish fingers x4', 'toast'])
  })
  it('an unknown key: normal log, nothing removed', async () => {
    const t = setup()
    const r = await ingestPhoto(t.s, t.photoAi('log_9999'), Buffer.from([1]), '', 'p.jpg', at('18:05'), { source: 'telegram' })
    expect(r.reply).toMatch(/^Logged Birds Eye fish fingers x4:/)
    expect(meals(t.s).map((m) => m.name)).toEqual(['white fish fillet', 'toast', 'Birds Eye fish fingers x4'])
  })
  it('a key that is not a meal he was shown (task, other day) is ignored', async () => {
    const t = setup()
    const task = t.s.addTask({ title: 'ring dentist', side: 'life', lane: null, estMinutes: null, firstStep: null })
    const r = await ingestPhoto(t.s, t.photoAi(`task_${task.id}`), Buffer.from([1]), '', 'p.jpg', at('18:05'), { source: 'telegram' })
    expect(r.reply).toMatch(/^Logged /)
    expect(t.s.listTasks(undefined, 'open')).toHaveLength(1)
  })
  it('null: today\'s behaviour', async () => {
    const t = setup()
    const r = await ingestPhoto(t.s, t.photoAi(null), Buffer.from([1]), '', 'p.jpg', at('18:05'), { source: 'telegram' })
    expect(r.reply).toMatch(/^Logged /)
    expect(meals(t.s)).toHaveLength(3)
  })
  // "2 of these" + a chicken bites pack was offered as the label of 2 mini quiches; the tap removed the quiches.
  it('"2 of these" with a different food is a new meal, not a swap', async () => {
    const t = setup()
    const bites = fakeAi({ understandPhoto: async () => ({ isFood: true, meal: { ...MEAL, description: 'M&S southern fried chicken bites' }, replacesKey: `log_${t.guess.id}` }) })
    const r = await ingestPhoto(t.s, bites, Buffer.from([1]), '2 of these', 'p.jpg', at('18:05'), { source: 'telegram' })
    expect(r.reply).toMatch(/^Logged M&S southern fried chicken bites:/)
    expect(meals(t.s)).toHaveLength(3)
  })
  it('"2 of these" with the same food still offers the swap', async () => {
    const t = setup()
    const r = await ingestPhoto(t.s, t.photoAi(`log_${t.guess.id}`), Buffer.from([1]), '2 of these', 'p.jpg', at('18:05'), { source: 'telegram' })
    expect(r.reply).toMatch(/^This looks like the packet for white fish fillet/)
  })
})
