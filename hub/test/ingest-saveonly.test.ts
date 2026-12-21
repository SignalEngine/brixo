import { describe, expect, it } from 'vitest'
import { openDb } from '../src/db.js'
import { ingestText } from '../src/ingest.js'
import { createStore } from '../src/store.js'
import { fakeAi } from './fakes.js'
import type { Action } from '../src/ai.js'

// saveOnly: the desk may ding in place of the line only when the result is nothing but its save lines.
const NOON = '2026-11-29T12:00:00.000Z'
const run = async (actions: Action[], words: string, first?: Action[]) => {
  const s = createStore(openDb(':memory:'))
  if (first) await ingestText(s, fakeAi({ actions: first }), 'earlier', NOON)
  return ingestText(s, fakeAi({ actions }), words, NOON)
}

describe('saveOnly', () => {
  it('a glass of water with nothing added: save-only', async () => {
    expect((await run([{ type: 'water', ml: 300 }], 'glass of water')).saveOnly).toBe(true)
  })
  it('900 ml at once: the fast-drink warning is added, so not save-only', async () => {
    const r = await run([{ type: 'water', ml: 900 }], 'log 900 millilitres of water')
    expect(r.reply.split('\n').length).toBeGreaterThan(1)
    expect(r.saveOnly).toBeUndefined()
  })
  it('review-gate F3: 900 ml plus a 2-item kitchen add, so lines and keys are both 3; still not save-only', async () => {
    const r = await run([{ type: 'water', ml: 900 }, { type: 'kitchen_add', items: [{ item: 'rice', qty: null }, { item: 'beans', qty: null }] }], 'log 900 millilitres of water and add rice and beans to the kitchen')
    expect(r.saveOnly).toBeUndefined()
  })
})
