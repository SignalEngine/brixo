import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { createApi } from '../src/api.js'
import { laneMinutes, localDay, totalXp } from '../src/day.js'
import { logPastBlock, runningBlock, startBlock } from '../src/blocks.js'
import { normalizeActions } from '../src/ai.js'
import { ingestText, removeEntry } from '../src/ingest.js'
import { fakeAi } from './fakes.js'

const AT = '2026-10-29T10:00:00.000Z'
const DAY = localDay(AT)
const db = () => openDb(':memory:')

describe('logPastBlock', () => {
  it('counts in laneMinutes for its lane; life goes to life', () => {
    const d = db()
    logPastBlock(d, { side: 'work', lane: 'own', minutes: 60 }, AT)
    logPastBlock(d, { side: 'life', lane: null, minutes: 30 }, AT)
    expect(laneMinutes(d, DAY)).toMatchObject({ client: 0, own: 60, life: 30 })
  })
  it('does not end a running block and awards no XP', () => {
    const d = db()
    startBlock(d, { side: 'work', lane: 'client' }, AT)
    const xp = totalXp(d)
    logPastBlock(d, { side: 'work', lane: 'own', minutes: 45 }, AT)
    expect(runningBlock(d)).toMatchObject({ lane: 'client', endedAt: null })
    expect(totalXp(d)).toBe(xp)
    expect(d.prepare('SELECT COUNT(*) AS n FROM xp_events').get()).toEqual({ n: 0 })
  })
  it('rejects minutes outside 1-600 or non-integers', () => {
    for (const minutes of [0, 601, 1.5, NaN]) expect(() => logPastBlock(db(), { side: 'work', lane: 'own', minutes }, AT)).toThrow()
  })
})

describe('worked action', () => {
  it('normalizer: valid kept; minutes 0 / 601 and a missing lane rejected', () => {
    const keep = (r: object) => normalizeActions({ actions: [{ type: 'worked', ...r }] }, new Set())
    expect(keep({ minutes: 60, lane: 'own' })).toEqual([{ type: 'worked', minutes: 60, lane: 'own' }])
    expect(keep({ minutes: 30, lane: 'life' })).toHaveLength(1)
    expect(keep({ minutes: 0, lane: 'own' })).toEqual([])
    expect(keep({ minutes: 601, lane: 'own' })).toEqual([])
    expect(keep({ minutes: 60 })).toEqual([])
    expect(keep({ minutes: 60, lane: null })).toEqual([])
  })
  it('ingest: reply and key; removeEntry takes the minutes back', async () => {
    const s = createStore(db())
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'worked', minutes: 90, lane: 'client' }] }), 'forgot the timer, 90 min of client work', AT)
    expect(r.reply).toBe('Logged 1h 30m on Client.')
    expect(r.entryKeys).toHaveLength(1)
    expect(r.entryKeys[0]).toMatch(/^block:\d+$/)
    expect(laneMinutes(s.db, DAY).client).toBe(90)
    expect(removeEntry(s, r.entryKeys[0], AT)).toBe(true)
    expect(laneMinutes(s.db, DAY).client).toBe(0)
    expect(removeEntry(s, r.entryKeys[0], AT)).toBe(false)
  })
  it('ingest: life lane replies Life and lands in life', async () => {
    const s = createStore(db())
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'worked', minutes: 20, lane: 'life' }] }), 'did 20 min of life admin', AT)
    expect(r.reply).toBe('Logged 20m on Life.')
    expect(laneMinutes(s.db, DAY).life).toBe(20)
  })
})

describe('POST /api/blocks/past', () => {
  const post = (app: ReturnType<typeof createApi>, b: unknown) => app.request('/api/blocks/past', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
  it('201 with reply + keys; 400 on bad minutes or lane', async () => {
    const d = db()
    const app = createApi(d)
    const ok = await post(app, { minutes: 60, lane: 'own' })
    expect(ok.status).toBe(201)
    expect(await ok.json()).toMatchObject({ reply: 'Logged 1h 0m on Own.', entryKeys: [expect.stringMatching(/^block:\d+$/)] })
    for (const b of [{ minutes: 0, lane: 'own' }, { minutes: 601, lane: 'own' }, { minutes: 1.5, lane: 'own' }, { minutes: '60', lane: 'own' }, { minutes: 60 }, { minutes: 60, lane: 'fun' }]) {
      expect((await post(app, b)).status).toBe(400)
    }
    expect(d.prepare('SELECT COUNT(*) AS n FROM blocks').get()).toEqual({ n: 1 })
  })
})
