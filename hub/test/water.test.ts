import { describe, it, expect } from 'vitest'
import { normalizeActions } from '../src/ai.js'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { ingestText, removeLog } from '../src/ingest.js'
import { createStore } from '../src/store.js'
import { fastDrinkWarn, waterGoal, waterLine, waterToday, weatherTick } from '../src/water.js'
import { fakeAi } from './fakes.js'

const store = () => createStore(openDb(':memory:'))
const blank = { kcal: null, proteinG: null, carbsG: null, fatG: null, photoPath: null }
const drink = (s: ReturnType<typeof store>, ml: number, at: string) =>
  s.addLog({ ...blank, kind: 'water', side: 'life', name: 'Water', value: ml, unit: 'ml', raw: `water ${ml}`, at })
// 2026-07-15 is BST (UTC+1): 12:00 UTC = 13:00 London.
const NOON = '2026-07-15T12:00:00.000Z'
const post = (app: ReturnType<typeof createApi>, path: string, body?: unknown) =>
  app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })

describe('waterToday', () => {
  it('sums today, defaults goal 2000 and glass 300, lastId is the newest', () => {
    const s = store()
    expect(waterToday(s, NOON)).toMatchObject({ ml: 0, goal: 2000, glass: 300, lastId: null })
    drink(s, 300, '2026-07-15T08:00:00.000Z')
    const b = drink(s, 500, '2026-07-15T09:00:00.000Z')
    expect(waterToday(s, NOON)).toMatchObject({ ml: 800, lastId: b.id })
  })
  it('the day turns over at London midnight, not UTC', () => {
    const s = store()
    drink(s, 300, '2026-07-14T22:59:00.000Z') // 23:59 London on the 14th
    drink(s, 500, '2026-07-14T23:00:00.000Z') // 00:00 London on the 15th
    expect(waterToday(s, NOON).ml).toBe(500)
  })
  it('reads the goal and glass settings', () => {
    const s = store()
    s.setSetting('water_goal_ml', '3000'); s.setSetting('water_glass_ml', '250')
    expect(waterToday(s, NOON)).toMatchObject({ goal: 3000, glass: 250 })
  })
  it('byNow: 0 before 07:00, a straight line to goal at 22:00, rounded to 50', () => {
    const s = store()
    expect(waterToday(s, '2026-07-15T05:00:00.000Z').byNow).toBe(0) // 06:00 London
    expect(waterToday(s, '2026-07-15T13:30:00.000Z').byNow).toBe(1000) // 14:30 London
    expect(waterToday(s, '2026-07-15T22:00:00.000Z').byNow).toBe(2000) // 23:00 London
    expect(waterToday(s, '2026-07-15T08:00:00.000Z').byNow).toBe(250) // 09:00 London: 120/900 of 2000 = 266.7 -> 250
  })
  it('kind water never counts as kcal', () => {
    const s = store()
    drink(s, 300, NOON)
    expect(s.logsOn('2026-07-15').reduce((n, l) => n + (l.kcal ?? 0), 0)).toBe(0)
  })
})

describe('waterLine', () => {
  it('litres to 2 places, trailing zero dropped', () => {
    const w = (ml: number, goal = 2500) => waterLine({ ml, goal, base: goal, extras: [], heatC: null, glass: 300, byNow: 0, lastId: null })
    expect(w(600)).toBe('Water: 0.6 L of 2.5 L')
    expect(w(1250)).toBe('Water: 1.25 L of 2.5 L')
    expect(w(2000, 3000)).toBe('Water: 2 L of 3 L')
  })
})

describe('POST /api/water', () => {
  it('200 adds a water log and returns the state; today carries it; undo removes', async () => {
    const db = openDb(':memory:'), app = createApi(db)
    const r = await post(app, '/api/water', { ml: 300 })
    expect(r.status).toBe(200)
    const j = await r.json()
    expect(j).toMatchObject({ ml: 300, goal: 2000, glass: 300 })
    expect(typeof j.lastId).toBe('number')
    const row = db.prepare("SELECT kind, side, name, value, unit FROM logs WHERE id = ?").get(j.lastId)
    expect(row).toMatchObject({ kind: 'water', side: 'life', name: 'Water', value: 300, unit: 'ml' })
    const today = await (await app.request('/api/today?side=life')).json()
    expect(today.water).toMatchObject({ ml: 300 })
    expect((await (await app.request('/api/today?side=work')).json()).water).toBeUndefined()
    expect((await post(app, `/api/logs/${j.lastId}/remove`)).status).toBe(200)
    expect((await (await app.request('/api/today?side=life')).json()).water).toMatchObject({ ml: 0, lastId: null })
  })
  it('0, 3001, 1.5, a string, missing -> 400 and nothing logged', async () => {
    const db = openDb(':memory:'), app = createApi(db)
    for (const ml of [0, 3001, 1.5, '300', undefined, null, -5]) expect((await post(app, '/api/water', { ml })).status).toBe(400)
    expect((db.prepare("SELECT COUNT(*) n FROM logs").get() as { n: number }).n).toBe(0)
  })
  it('1 and 3000 are accepted', async () => {
    const app = createApi(openDb(':memory:'))
    expect((await post(app, '/api/water', { ml: 1 })).status).toBe(200)
    expect((await post(app, '/api/water', { ml: 3000 })).status).toBe(200)
  })
})

describe('water settings', () => {
  it('goal 500..6000, glass 50..1500, defaults listed', async () => {
    const app = createApi(openDb(':memory:'))
    const put = (b: unknown) => app.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
    const s = await (await app.request('/api/settings')).json()
    expect(s).toMatchObject({ water_goal_ml: '2000', water_glass_ml: '300', water_adapt: 'on', water_limit_ml: '' })
    for (const b of [{ water_goal_ml: '499' }, { water_goal_ml: '6001' }, { water_goal_ml: 'x' }, { water_goal_ml: '2500.5' }, { water_glass_ml: '49' }, { water_glass_ml: '1501' }, { water_glass_ml: '' }]) expect((await put(b)).status).toBe(400)
    expect((await put({ water_goal_ml: '3000', water_glass_ml: '250' })).status).toBe(200)
    expect(await (await app.request('/api/settings')).json()).toMatchObject({ water_goal_ml: '3000', water_glass_ml: '250' })
  })
})

describe('AI parser', () => {
  it('water {ml} kept; bad ml dropped', () => {
    const keys = new Set<string>()
    expect(normalizeActions({ actions: [{ type: 'water', ml: 300 }] }, keys, NOON)).toEqual([{ type: 'water', ml: 300 }])
    for (const ml of [0, 3001, 1.5, '300', null, undefined, -1]) expect(normalizeActions({ actions: [{ type: 'water', ml }] }, keys, NOON)).toEqual([])
  })
})

describe('ingest water', () => {
  it('"a glass of water" with a fake AI logs 300 and replies with the line', async () => {
    const s = store()
    const ai = fakeAi({ actions: [{ type: 'water', ml: 300 }] })
    const r = await ingestText(s, ai, 'had a glass of water', NOON)
    expect(r.reply).toContain('Water: 0.3 L of 2 L')
    const logs = s.logsOn('2026-07-15')
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({ kind: 'water', value: 300, unit: 'ml', name: 'Water', side: 'life' })
    expect(r.entryKeys).toEqual([`log_${logs[0].id}`])
  })
  it('passes waterGlassMl to the model, from the setting', async () => {
    const s = store()
    const ai = fakeAi({ actions: [] })
    await ingestText(s, ai, 'hello', NOON).catch(() => {})
    expect(ai.inputs[0].waterGlassMl).toBe(300)
    s.setSetting('water_glass_ml', '250')
    await ingestText(s, ai, 'hello again', NOON).catch(() => {})
    expect(ai.inputs[1].waterGlassMl).toBe(250)
  })
  it('a later "remove that" sees a water line and removes the drink', async () => {
    const s = store()
    const ai = fakeAi({ actions: [{ type: 'water', ml: 300 }] })
    await ingestText(s, ai, 'glass of water', NOON)
    let seen: { key: string; label: string }[] = []
    const ai2 = fakeAi({ actions: (i) => { seen = i.entries; return [{ type: 'remove', key: i.entries[0].key }] } })
    await ingestText(s, ai2, 'remove that', '2026-07-15T12:05:00.000Z')
    expect(seen[0].label).toMatch(/^water: 300 ml/)
    expect(waterToday(s, NOON).ml).toBe(0)
  })
})

describe('removeLog water', () => {
  it('deletes the row, no note left behind', () => {
    const s = store()
    const l = drink(s, 300, NOON)
    removeLog(s, l, NOON)
    expect(s.getLog(l.id)).toBeUndefined()
  })
})

describe('adaptive goal', () => {
  const gym = (s: ReturnType<typeof store>, min: number) => {
    const start = Date.parse('2026-07-15T08:00:00.000Z')
    s.db.prepare("INSERT INTO exercise_sessions (start, end, type, title) VALUES (?, ?, 'strength_training', NULL)").run(new Date(start).toISOString(), new Date(start + min * 60_000).toISOString())
  }
  const heat = (s: ReturnType<typeof store>, maxC: number | null) => s.setSetting('weather_today', JSON.stringify({ day: '2026-07-15', place: '51.5,-0.12', maxC }))
  it('base only', () => { expect(waterGoal(store(), NOON)).toMatchObject({ goal: 2000, base: 2000, extras: [] }) })
  it('gym: 30 min -> +200, 120 min -> capped at +600', () => {
    const a = store(); gym(a, 30)
    expect(waterGoal(a, NOON)).toMatchObject({ goal: 2200, extras: [{ why: 'gym', ml: 200 }] })
    const b = store(); gym(b, 120)
    expect(waterGoal(b, NOON)).toMatchObject({ goal: 2600, extras: [{ why: 'gym', ml: 600 }] })
  })
  it('heat: 24.9 none, 25 +250, 30 +500', () => {
    const g = (c: number) => { const s = store(); heat(s, c); return waterGoal(s, NOON) }
    expect(g(24.9)).toMatchObject({ goal: 2000, extras: [] })
    expect(g(25)).toMatchObject({ goal: 2250, extras: [{ why: 'heat', ml: 250 }] })
    expect(g(30)).toMatchObject({ goal: 2500, extras: [{ why: 'heat', ml: 500 }] })
  })
  it('stale weather day gives no heat extra', () => { const s = store(); s.setSetting('weather_today', JSON.stringify({ day: '2026-07-14', place: '51.5,-0.12', maxC: 35 })); expect(waterGoal(s, NOON).extras).toEqual([]) })
  it('goal is capped at 3000', () => { const s = store(); s.setSetting('water_goal_ml', '2800'); gym(s, 120); heat(s, 31); const g = waterGoal(s, NOON); expect(g.goal).toBe(3000); expect(g.extras).toHaveLength(2) })
  it('limit caps the goal, extras still listed', () => { const s = store(); s.setSetting('water_limit_ml', '2100'); heat(s, 31); expect(waterGoal(s, NOON)).toMatchObject({ goal: 2100, extras: [{ why: 'heat', ml: 500 }] }) })
  it('adapt off: base, no extras', () => { const s = store(); s.setSetting('water_adapt', 'off'); gym(s, 60); heat(s, 31); expect(waterGoal(s, NOON)).toMatchObject({ goal: 2000, extras: [] }) })
  it('adapt off still obeys the doctor limit', () => { const s = store(); s.setSetting('water_adapt', 'off'); s.setSetting('water_limit_ml', '1000'); expect(waterGoal(s, NOON).goal).toBe(1000) })
  it('fast-drinking hour spans London midnight', () => {
    const s = store()
    drink(s, 600, '2026-07-15T22:45:00.000Z') // 23:45 London
    drink(s, 300, '2026-07-15T23:15:00.000Z') // 00:15 London, next day
    expect(fastDrinkWarn(s, '2026-07-15T23:15:00.000Z')).not.toBeNull()
  })
  it('byNow and waterToday use the adapted goal', () => {
    const s = store(); heat(s, 31)
    expect(waterToday(s, '2026-07-15T22:00:00.000Z')).toMatchObject({ goal: 2500, byNow: 2500 })
  })
})

describe('weatherTick', () => {
  const okFetch = (n: { c: number }, c: number | 'fail') => (async () => { n.c++; if (c === 'fail') throw new Error('down'); return { ok: true, json: async () => ({ daily: { temperature_2m_max: [c] } }) } }) as unknown as typeof fetch
  it('fetches once per London day and caches the max', async () => {
    const s = store(), n = { c: 0 }
    await weatherTick(s, NOON, okFetch(n, 27)); await weatherTick(s, NOON, okFetch(n, 27))
    expect(n.c).toBe(1)
    expect(JSON.parse(s.getSetting('weather_today', ''))).toEqual({ day: '2026-07-15', place: '51.5,-0.12', maxC: 27 })
    await weatherTick(s, '2026-07-16T12:00:00.000Z', okFetch(n, 20))
    expect(n.c).toBe(2)
  })
  it('a failed fetch means no heat extra (and no retry that day)', async () => {
    const s = store(), n = { c: 0 }
    await weatherTick(s, NOON, okFetch(n, 'fail')); await weatherTick(s, NOON, okFetch(n, 'fail'))
    expect(n.c).toBe(1)
    expect(waterGoal(s, NOON).extras).toEqual([])
  })
})

describe('fast drinking', () => {
  it('warns when over 800 ml in the last hour, then not again within the hour', () => {
    const s = store()
    drink(s, 500, '2026-07-15T11:30:00.000Z'); drink(s, 300, '2026-07-15T11:50:00.000Z')
    expect(fastDrinkWarn(s, NOON)).toBeNull() // exactly 800 is not over
    drink(s, 100, '2026-07-15T11:55:00.000Z')
    expect(fastDrinkWarn(s, NOON)).toBe("That's over 0.8 L in an hour. Sip from here; thirst is a good guide.")
    drink(s, 300, '2026-07-15T12:10:00.000Z')
    expect(fastDrinkWarn(s, '2026-07-15T12:20:00.000Z')).toBeNull()
    expect(fastDrinkWarn(s, '2026-07-15T13:05:00.000Z')).toBeNull() // window has slid below
  })
  it('API adds warn once; chat reply carries the line', async () => {
    const app = createApi(openDb(':memory:'))
    expect((await (await post(app, '/api/water', { ml: 500 })).json()).warn).toBeUndefined()
    expect((await (await post(app, '/api/water', { ml: 500 })).json()).warn).toMatch(/over 0\.8 L/)
    expect((await (await post(app, '/api/water', { ml: 500 })).json()).warn).toBeUndefined()
  })
  it('settings: adapt on/off, limit empty or 500..6000', async () => {
    const app = createApi(openDb(':memory:'))
    const put = (b: unknown) => app.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
    for (const b of [{ water_adapt: 'x' }, { water_limit_ml: '499' }, { water_limit_ml: '6001' }, { water_limit_ml: 'x' }, { water_limit_ml: '1500.5' }]) expect((await put(b)).status).toBe(400)
    for (const b of [{ water_adapt: 'off' }, { water_limit_ml: '' }, { water_limit_ml: '1500' }]) expect((await put(b)).status).toBe(200)
  })
})
