import { describe, expect, it } from 'vitest'
import { openDb } from '../src/db.js'
import { ingestPhoto } from '../src/ingest.js'
import { createStore } from '../src/store.js'
import { lookReacts, speakDeskLook } from '../src/deskLook.js'
import { MEAL, fakeAi } from './fakes.js'

const AT = '2026-12-06T18:03:35.000Z'
const look = (photo: Record<string, unknown>) => ingestPhoto(createStore(openDb(':memory:')), fakeAi({ understandPhoto: async () => photo as never }), Buffer.from([1]), "What's this?", 'p.jpg', AT)

describe('desk look reaction, from an ingestPhoto result', () => {
  it('a non-food photo (the gear and rack part) reacts, though its photo note is saved', async () => {
    const r = await look({ isFood: false, meal: null, description: 'A 3D-printed gear and rack.' })
    expect(r.entryKeys.length).toBeGreaterThan(0) // the photo note: why entryKeys alone was the wrong gate (review P2-1)
    expect(lookReacts(r)).toBe(true)
    const inputs: Record<string, unknown>[] = []
    await speakDeskLook({ ai: { speak: async (i) => { inputs.push(i); return 'line' } }, words: "What's this?", result: r, now: AT })
    expect(inputs[0].react).toBe(true)
  })
  it('a kitchen photo (rows added) does not react (review r2)', async () => {
    expect(lookReacts(await look({ isFood: false, meal: null, description: null, kitchen: ['oats'] }))).toBe(false)
  })
  it('a grocery order screenshot (an open yes/no) does not react (review r2)', async () => {
    const r = await look({ isFood: false, meal: null, description: null, groceryOrder: [{ name: 'Oats 1kg', count: 1, pack: '1kg', unit: '100 g', unitGrams: null, per100: { kcal: 370, proteinG: 13, carbsG: 60, fatG: 7 } }] })
    expect(lookReacts(r)).toBe(false)
  })
  it('a meal photo does not react', async () => {
    expect(lookReacts(await look({ isFood: true, meal: MEAL }))).toBe(false)
  })
  it('a food question with a Log-it offer open does not react', async () => {
    const r = await look({ isFood: true, meal: MEAL, consider: true, tip: null })
    expect(lookReacts(r)).toBe(false)
  })
})
