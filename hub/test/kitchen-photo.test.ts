import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { ingestPhotos } from '../src/ingest.js'
import { MEAL, fakeAi } from './fakes.js'

const AT = '2026-11-06T10:00:00.000Z'
const store = () => createStore(openDb(':memory:'))
const rows = (s: ReturnType<typeof store>, sql: string) => s.db.prepare(sql).all() as any[]
const P = (n: number) => ({ jpeg: Buffer.from([n]), photoPath: `data/photos/${n}.jpg` })
const fridge = (kitchen: string[]) => async () => ({ isFood: false, meal: null, kitchen, description: null })

describe('fridge photo fills the kitchen list', () => {
  it('adds items and replies; with no caption it never asks the text model', async () => {
    const s = store()
    const ai = fakeAi({ understandPhoto: fridge(['eggs', 'milk']) })
    const r = await ingestPhotos(s, ai, [P(1)], undefined, AT)
    expect(rows(s, 'SELECT item FROM kitchen ORDER BY item')).toEqual([{ item: 'eggs' }, { item: 'milk' }])
    expect(r.reply).toBe('Kitchen: added eggs, milk.')
    expect(r.untrusted).toBe(true)
    expect(ai.inputs).toHaveLength(0)
    expect(rows(s, "SELECT * FROM logs WHERE kind = 'note' AND photo_path IS NOT NULL")).toHaveLength(1)
  })

  it('a caption is still routed as a request: the text model sees it and the reply carries both', async () => {
    const s = store()
    const ai = fakeAi({ understandPhoto: fridge(['eggs']) })
    const r = await ingestPhotos(s, ai, [P(1)], "this is what's in my fridge", AT)
    expect(ai.inputs).toHaveLength(1)
    expect(r.reply.split('\n')[0]).toBe('Kitchen: added eggs.')
    expect(rows(s, 'SELECT item FROM kitchen')).toEqual([{ item: 'eggs' }])
  })

  it('a food photo with kitchen null logs a meal, kitchen stays empty', async () => {
    const s = store()
    const ai = fakeAi({ understandPhoto: async () => ({ isFood: true, meal: MEAL, kitchen: null }) })
    await ingestPhotos(s, ai, [P(1)], undefined, AT)
    expect(rows(s, "SELECT * FROM logs WHERE kind = 'meal'")).toHaveLength(1)
    expect(rows(s, 'SELECT * FROM kitchen')).toHaveLength(0)
  })

  it('a food photo plus a fridge photo: both lines in the reply', async () => {
    const s = store()
    const ai = fakeAi({ understandPhoto: async (j) => (j[0] === 1 ? { isFood: true, meal: MEAL, kitchen: null } : { isFood: false, meal: null, kitchen: ['eggs'] }) })
    const r = await ingestPhotos(s, ai, [P(1), P(2)], undefined, AT)
    expect(r.reply).toContain('Kitchen: added eggs.')
    expect(r.reply).toMatch(/toast|200/)
    expect(rows(s, 'SELECT * FROM kitchen')).toHaveLength(1)
    expect(rows(s, "SELECT * FROM logs WHERE kind = 'meal'")).toHaveLength(1)
  })
})

describe('only his own words fill the kitchen', () => {
  it.each([['forwarded', { forwarded: true }], ['allowStack false', { allowStack: false }]])('%s photo writes no kitchen row', async (_n, deps) => {
    const s = store()
    const r = await ingestPhotos(s, fakeAi({ understandPhoto: fridge(['eggs']) }), [P(1)], undefined, AT, deps)
    expect(rows(s, 'SELECT * FROM kitchen')).toHaveLength(0)
    expect(r.reply).toContain('Only from your own words: nothing saved.')
    expect(rows(s, "SELECT * FROM logs WHERE kind = 'note' AND photo_path IS NOT NULL")).toHaveLength(1)
  })
})
