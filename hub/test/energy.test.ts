import { describe, expect, it } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { energyOn } from '../src/energy.js'
import { normalizeActions } from '../src/ai.js'
import { buildContext } from '../src/ingest.js'
import { localDay } from '../src/day.js'

const post = (app: ReturnType<typeof createApi>, body: unknown) =>
  app.request('/api/energy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const todayEnergy = async (app: ReturnType<typeof createApi>, side = 'work') => (await (await app.request(`/api/today?side=${side}`)).json()).energy

describe('energy', () => {
  it('POST /api/energy stores a metric log, no XP; invalid level is 400', async () => {
    const app = createApi(openDb(':memory:'))
    const res = await post(app, { level: 'high' })
    expect(res.status).toBe(201)
    expect(await res.json()).toMatchObject({ kind: 'metric', name: 'energy', unit: 'level', value: 3 })
    expect((await (await app.request('/api/today?side=work')).json()).xp).toBe(0)
    for (const level of ['', 'medium', 3, null, undefined]) expect((await post(app, { level })).status).toBe(400)
  })

  it('/api/today carries energy on both sides: null, then set, latest of the day wins', async () => {
    const app = createApi(openDb(':memory:'))
    expect(await todayEnergy(app)).toBeNull()
    expect(await todayEnergy(app, 'life')).toBeNull()
    await post(app, { level: 'low' })
    expect(await todayEnergy(app)).toBe('low')
    await post(app, { level: 'high' })
    expect(await todayEnergy(app)).toBe('high')
    expect(await todayEnergy(app, 'life')).toBe('high')
  })

  it('undo of the energy key deletes it: no XP taken, no note left; other logs are refused', async () => {
    const db = openDb(':memory:')
    const app = createApi(db)
    const undo = (id: number) => app.request(`/api/energy/${id}/undo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    const log = await (await post(app, { level: 'low' })).json()
    expect((await undo(log.id)).status).toBe(200)
    expect((await (await app.request('/api/today?side=work')).json()).xp).toBe(0)
    expect(db.prepare('SELECT COUNT(*) AS n FROM logs').get()).toMatchObject({ n: 0 })
    expect((await undo(log.id)).status).toBe(404)
    expect(await todayEnergy(app)).toBeNull()
  })

  it("yesterday's energy does not count", () => {
    const store = createStore(openDb(':memory:'))
    const now = new Date().toISOString()
    const yesterday = new Date(Date.now() - 36 * 3_600_000).toISOString()
    store.addLog({ kind: 'metric', side: 'life', name: 'energy', value: 1, unit: 'level', kcal: null, proteinG: null, carbsG: null, fatG: null, photoPath: null, raw: 'energy low', at: yesterday })
    expect(energyOn(store, localDay(now))).toBeNull()
    expect(energyOn(store, localDay(yesterday))).toBe('low')
  })

  it('matches the metric name case-insensitively (the bot may say "Energy")', () => {
    const store = createStore(openDb(':memory:'))
    const now = new Date().toISOString()
    store.addLog({ kind: 'metric', side: 'life', name: 'Energy', value: 3, unit: 'level', kcal: null, proteinG: null, carbsG: null, fatG: null, photoPath: null, raw: 'Energy high', at: now })
    expect(energyOn(store, localDay(now))).toBe('high')
  })

  it('normalizeActions keeps an energy metric as an ordinary metric', () => {
    expect(normalizeActions({ actions: [{ type: 'metric', name: 'energy', value: 1, unit: 'level' }] }, new Set())).toEqual([{ type: 'metric', name: 'energy', value: 1, unit: 'level' }])
  })

  it('buildContext carries energyToday', async () => {
    const db = openDb(':memory:')
    const app = createApi(db)
    const store = createStore(db)
    const now = new Date().toISOString()
    expect(buildContext(store, 'q', now).energyToday).toBeNull()
    await post(app, { level: 'ok' })
    expect(buildContext(store, 'q', now).energyToday).toBe('ok')
  })
})
