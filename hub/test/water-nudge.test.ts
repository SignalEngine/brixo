import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { behindOnWater, waterNudgeTick, waterToday, WATER_BEHIND_MIN_ML } from '../src/water.js'

const blank = { kcal: null, proteinG: null, carbsG: null, fatG: null, photoPath: null }
const mk = () => { const store = createStore(openDb(':memory:')); store.setSetting('water_goal_ml', '2500'); // pinned: these tests use the 650 ml line a 2.5 L goal gives
   const sent: string[] = []; return { store, sent, send: async (t: string) => void sent.push(t) } }
const drink = (s: ReturnType<typeof createStore>, ml: number, at: string) => s.addLog({ ...blank, kind: 'water', side: 'life', name: 'Water', value: ml, unit: 'ml', raw: 'x', at })

describe('daily water nudges', () => {
  it('behind: one ping per slot, naming how far behind', async () => {
    const { store, sent, send } = mk()
    await waterNudgeTick(store, '2026-11-02T10:59:00.000Z', send)
    expect(sent).toEqual([])
    await waterNudgeTick(store, '2026-11-02T11:00:10.000Z', send)
    await waterNudgeTick(store, '2026-11-02T11:00:40.000Z', send)
    expect(sent).toEqual(['⏰ Drink water\nWater: 0 L of 2.5 L, 650 ml behind'])
    await waterNudgeTick(store, '2026-11-02T13:00:10.000Z', send)
    expect(sent).toHaveLength(2)
  })
  it('on track: no ping, and the slot is not retried once he falls behind', async () => {
    const { store, sent, send } = mk()
    drink(store, 650, '2026-11-02T10:00:00.000Z')
    await waterNudgeTick(store, '2026-11-02T11:00:10.000Z', send)
    expect(sent).toEqual([])
    // Later in the same slot the line has passed him: that slot stays spent.
    await waterNudgeTick(store, '2026-11-02T11:25:00.000Z', send)
    expect(sent).toEqual([])
  })
  it('only 400 ml or more behind: 150 behind is silent, 400 behind sends; the reminders gate is the same rule', async () => {
    const at = '2026-11-02T11:00:10.000Z' // line is 650 ml
    const quiet = mk(); drink(quiet.store, 500, '2026-11-02T10:00:00.000Z')
    await waterNudgeTick(quiet.store, at, quiet.send)
    expect(quiet.sent).toEqual([])
    expect(behindOnWater(waterToday(quiet.store, at))).toBe(false)
    const loud = mk(); drink(loud.store, 250, '2026-11-02T10:00:00.000Z')
    await waterNudgeTick(loud.store, at, loud.send)
    expect(loud.sent).toEqual(['⏰ Drink water\nWater: 0.25 L of 2.5 L, 400 ml behind'])
    expect(behindOnWater(waterToday(loud.store, at))).toBe(true)
    expect(WATER_BEHIND_MIN_ML).toBe(400)
  })
  it('off, or more than 30 minutes late: no ping', async () => {
    const a = mk(); a.store.setSetting('water_nudge', 'off')
    await waterNudgeTick(a.store, '2026-11-02T11:00:10.000Z', a.send)
    expect(a.sent).toEqual([])
    const b = mk()
    await waterNudgeTick(b.store, '2026-11-02T11:31:00.000Z', b.send)
    expect(b.sent).toEqual([])
  })
  it('a failed send retries on the next tick', async () => {
    const { store, sent, send } = mk()
    await expect(waterNudgeTick(store, '2026-11-02T11:00:10.000Z', async () => { throw new Error('down') })).rejects.toThrow()
    await waterNudgeTick(store, '2026-11-02T11:00:40.000Z', send)
    expect(sent).toHaveLength(1)
  })
})
