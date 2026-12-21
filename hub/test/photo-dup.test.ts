import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { ingestPhotos } from '../src/ingest.js'
import { createStore } from '../src/store.js'
import { MEAL, fakeAi } from './fakes.js'

const AT = '2026-11-29T12:51:51.000Z'
const P = (n: number) => ({ jpeg: Buffer.from([n]), photoPath: `data/photos/${n}.jpg` })
const meals = (s: ReturnType<typeof createStore>) => s.logsOn('2026-11-29').filter((l) => l.kind === 'meal')

// Two photos with one caption must log the meal once, not twice.
describe('two photos of one captioned meal', () => {
  it('a caption: the meal is logged once, the other photo is kept as a note', async () => {
    const s = createStore(openDb(':memory:'))
    const ai = fakeAi({ understandPhoto: async () => ({ isFood: true, meal: { ...MEAL, description: 'fish, bread, lite mayo', kcal: 359 } }) })
    await ingestPhotos(s, ai, [P(1), P(2)], 'One slice and one fish and 10g lite mayo', AT)
    expect(meals(s)).toHaveLength(1)
    expect(s.logsOn('2026-11-29').filter((l) => l.kind === 'note')).toHaveLength(1)
  })
  it('no caption: each photo is its own meal, as before', async () => {
    const s = createStore(openDb(':memory:'))
    const ai = fakeAi({ understandPhoto: async () => ({ isFood: true, meal: MEAL }) })
    await ingestPhotos(s, ai, [P(1), P(2)], undefined, AT)
    expect(meals(s)).toHaveLength(2)
  })
})
