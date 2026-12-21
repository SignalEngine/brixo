import { describe, it, expect } from 'vitest'
import { PHOTO_PROMPT, UNDERSTAND_PROMPT, mealProps, normalizeMeal } from '../src/ai.js'
import { WEEKLY_UNITS, alcoholLine, drinkDaysThisWeek, unitsThisWeek } from '../src/alcohol.js'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { ingestPhoto, ingestText } from '../src/ingest.js'
import { runProposal } from '../src/proposals.js'
import { createStore } from '../src/store.js'
import { MEAL, fakeAi } from './fakes.js'

const AT = '2026-10-29T10:00:00.000Z' // Thursday
const store = () => createStore(openDb(':memory:'))
const blank = { value: null, unit: null, proteinG: null, carbsG: null, fatG: null, photoPath: null }
const drink = (s: ReturnType<typeof store>, units: number | null, at: string, kind: 'meal' | 'note' = 'meal') =>
  s.addLog({ ...blank, kind, side: 'life', name: 'beer', kcal: 150, alcoholUnits: units, raw: 'beer', at })
const BEER = { ...MEAL, description: 'Peroni', kcal: 140, alcoholUnits: 1.7 }

describe('normalizeMeal alcoholUnits', () => {
  it('keeps a sensible value, rounds to 1 decimal', () => {
    expect(normalizeMeal({ kcal: 140, alcoholUnits: 1.7 })?.alcoholUnits).toBe(1.7)
    expect(normalizeMeal({ kcal: 140, alcoholUnits: 1.66 })?.alcoholUnits).toBe(1.7)
  })
  it('negative, 31, 0 and missing -> null', () => {
    for (const v of [-1, 31, 0, undefined, null, 'x']) expect(normalizeMeal({ kcal: 140, alcoholUnits: v })?.alcoholUnits).toBeNull()
    expect(normalizeMeal({ kcal: 140, alcoholUnits: 30 })?.alcoholUnits).toBe(30)
  })
})

describe('prompts', () => {
  it('photo prompt counts a drink in hand or an empty bottle', () => {
    expect(PHOTO_PROMPT).toContain('real food or drink {owner} is eating or drinking, about to have, or has just finished')
    expect(PHOTO_PROMPT).toContain('an empty bottle, glass or plate, counts')
  })
  it('text prompt says drinks are meals; schema describes units', () => {
    expect(UNDERSTAND_PROMPT).toContain('beer, wine, spirits, soft drinks, coffee')
    expect(JSON.stringify(mealProps.alcoholUnits)).toContain('ml × ABV% ÷ 1000')
  })
})

describe('unitsThisWeek', () => {
  it('London Mon-Sun week: Monday included, last Sunday excluded; counts drink days', () => {
    const s = store()
    drink(s, 5, '2026-10-25T21:00:00.000Z') // Sunday before: excluded
    drink(s, 2, '2026-10-26T08:00:00.000Z') // Monday
    drink(s, 1.5, '2026-10-26T20:00:00.000Z') // Monday again
    drink(s, 3, '2026-10-28T19:00:00.000Z') // Wednesday
    drink(s, null, '2026-10-29T08:00:00.000Z') // no units
    expect(unitsThisWeek(s.db, AT)).toBe(6.5)
    expect(drinkDaysThisWeek(s.db, AT)).toBe(2)
  })
  it('Sunday 23:30 UTC-in-BST belongs to the next London Monday', () => {
    const s = store()
    drink(s, 4, '2026-10-25T23:30:00.000Z') // GMT again after 25 Oct 01:00 UTC; still Sunday
    drink(s, 2, '2026-10-26T00:30:00.000Z') // Monday 00:30 London
    expect(unitsThisWeek(s.db, AT)).toBe(2)
  })
  it('empty week is 0', () => expect(unitsThisWeek(store().db, AT)).toBe(0))
})

describe('alcoholLine', () => {
  it('under, over 2 days, over 14, consider, none', () => {
    const s = store()
    drink(s, 1.7, AT)
    expect(alcoholLine(s.db, 1.7, AT, false)).toBe('≈ 1.7 units. This week: 1.7 of 14 units.')
    drink(s, 3.1, '2026-10-28T19:00:00.000Z')
    expect(alcoholLine(s.db, 3.1, AT, false)).toBe('≈ 3.1 units. This week: 4.8 of 14 units over 2 days.')
    expect(alcoholLine(s.db, 3.1, AT, true)).toBe('≈ 3.1 units. If you have it: 7.9 of 14 units this week.')
    drink(s, 10, '2026-10-27T19:00:00.000Z')
    expect(alcoholLine(s.db, 1.7, AT, false)).toBe('≈ 1.7 units. This week: 14.8 units — over the 14-unit guideline.')
    expect(alcoholLine(s.db, null, AT, false)).toBeNull()
    expect(alcoholLine(s.db, 0, AT, true)).toBeNull()
    expect(WEEKLY_UNITS).toBe(14)
  })
})

describe('logging drinks', () => {
  it('text meal stores units and replies with the line', async () => {
    const s = store()
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'meal', ...BEER }] }), 'had a peroni', AT)
    expect(s.logsOn('2026-10-29')[0]).toMatchObject({ kind: 'meal', alcoholUnits: 1.7 })
    expect(r.reply).toContain('≈ 1.7 units. This week: 1.7 of 14 units.')
  })
  it('text meal without units has no line', async () => {
    const r = await ingestText(store(), fakeAi({ actions: [{ type: 'meal', ...MEAL, alcoholUnits: null }] }), 'toast', AT)
    expect(r.reply).not.toContain('units')
  })
  it('photo meal stores units; consider photo gives the if-you-have-it line and a Log it that keeps units', async () => {
    const s = store()
    const r = await ingestPhoto(s, fakeAi({ understandPhoto: async () => ({ isFood: true, meal: BEER }) }), Buffer.from([1]), '', 'p.jpg', AT)
    expect(s.logsOn('2026-10-29')[0]).toMatchObject({ alcoholUnits: 1.7 })
    expect(r.reply).toContain('This week: 1.7 of 14 units.')
    const s2 = store()
    const c = await ingestPhoto(s2, fakeAi({ understandPhoto: async () => ({ isFood: true, meal: BEER, consider: true, tip: null }) }), Buffer.from([1]), 'ok to have?', 'p.jpg', AT)
    expect(c.reply).toContain('≈ 1.7 units. If you have it: 1.7 of 14 units this week.')
    const run = runProposal(s2, c.proposals![0].id, AT)
    expect(run.reply).toContain('This week: 1.7 of 14 units.')
    expect(s2.logsOn('2026-10-29')[0]).toMatchObject({ alcoholUnits: 1.7 })
  })
  it('text consider gives the if-you-have-it line', async () => {
    const r = await ingestText(store(), fakeAi({ actions: [{ type: 'consider', ...BEER, tip: null }] }), 'can I have a peroni?', AT)
    expect(r.reply).toContain('If you have it: 1.7 of 14 units this week.')
  })
})

describe('/api/today alcohol', () => {
  it('shape', async () => {
    const db = openDb(':memory:')
    const app = createApi(db)
    expect((await (await app.request('/api/today?side=life')).json()).alcohol).toEqual({ week: 0, days: 0, limit: 14 })
    drink(createStore(db), 2.5, new Date().toISOString())
    expect((await (await app.request('/api/today?side=life')).json()).alcohol).toEqual({ week: 2.5, days: 1, limit: 14 })
  })
})
