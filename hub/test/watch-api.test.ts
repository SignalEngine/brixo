import { describe, it, expect } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'

describe('GET /api/watch', () => {
  it('glance: lanes vs targets, running block, next task, fun left, protein null without weight', async () => {
    const db = openDb(':memory:'), store = createStore(db)
    const app = createApi(db)
    const t = store.addTask({ title: 'Send the invoice', side: 'work', lane: 'client', estMinutes: null, firstStep: null, important: true })
    const empty = await (await app.request('/api/watch')).json()
    expect(empty).toMatchObject({ running: null, lanes: { client: { min: 0, target: 240 }, own: { min: 0, target: 120 } }, next: { title: 'Send the invoice', lane: 'client' }, protein: null })
    expect(typeof empty.funLeft).toBe('number')
    const started = await (await app.request('/api/blocks/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ side: 'work', lane: 'client', taskId: t.id }) })).json()
    const live = await (await app.request('/api/watch')).json()
    expect(live.running).toEqual({ id: started.id, lane: 'client', side: 'work', startedAt: started.startedAt, plannedMin: 20 })
  })

  it('water: ml and goal only, so the glance stays small', async () => {
    const db = openDb(':memory:'), store = createStore(db)
    const app = createApi(db)
    expect((await (await app.request('/api/watch')).json()).water).toEqual({ ml: 0, goal: 2000 })
    await app.request('/api/water', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ml: 300 }) })
    expect((await (await app.request('/api/watch')).json()).water).toEqual({ ml: 300, goal: 2000 })
  })

  it('kcal: eaten matches /api/today kcalToday, target matches kcalTarget; null without a profile', async () => {
    const db = openDb(':memory:')
    const app = createApi(db)
    expect((await (await app.request('/api/watch')).json()).kcal).toBeNull()
    const old = new Date(Date.now() - 40 * 86_400_000).toISOString()
    for (const [name, value, unit] of [['weight', 80, 'kg'], ['height', 171, 'cm'], ['age', 36, 'years']] as const) {
      db.prepare("INSERT INTO logs (kind, side, name, value, unit, raw, at) VALUES ('metric','life',?,?,?,?,?)").run(name, value, unit, name, old)
    }
    db.prepare("INSERT INTO logs (kind, side, name, kcal, raw, at) VALUES ('meal','life','m',640,'m',?)").run(new Date().toISOString())
    db.prepare("INSERT INTO logs (kind, side, name, kcal, raw, at) VALUES ('meal','life','n',null,'n',?)").run(new Date().toISOString())
    const w = (await (await app.request('/api/watch')).json()).kcal
    const t = await (await app.request('/api/today?side=life')).json()
    expect(w.eaten).toBe(640)
    expect(w.eaten).toBe(t.kcalToday)
    expect(w.target).toBe(t.kcalTarget.target)
  })

  it('tick with done:true never unticks; a bare tick still toggles', async () => {
    const db = openDb(':memory:'), store = createStore(db)
    const app = createApi(db)
    const post = (url: string, body: object) => app.request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const d = await (await post('/api/dailies', { title: 'Coffee' })).json()
    expect((await (await post(`/api/dailies/${d.id}/tick`, { done: true })).json()).done).toBe(true)
    expect((await (await post(`/api/dailies/${d.id}/tick`, { done: true })).json()).done).toBe(true)
    expect((await (await post(`/api/dailies/${d.id}/tick`, {})).json()).done).toBe(false)
  })

  it('dailies (today, in order, with done) and energy (null until set)', async () => {
    const db = openDb(':memory:'), store = createStore(db)
    const app = createApi(db)
    const post = (url: string, body: object) => app.request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const before = await (await app.request('/api/watch')).json()
    expect(before.dailies).toEqual([])
    expect(before.energy).toBeNull()
    const a = await (await post('/api/dailies', { title: 'Stretch' })).json()
    const b = await (await post('/api/dailies', { title: 'Read' })).json()
    await post(`/api/dailies/${b.id}/tick`, {})
    await post('/api/energy', { level: 'high' })
    const g = await (await app.request('/api/watch')).json()
    expect(g.dailies).toEqual([{ id: a.id, title: 'Stretch', done: false }, { id: b.id, title: 'Read', done: true }])
    expect(g.energy).toBe('high')
  })
})

describe('GET /api/watch game field', () => {
  const ask = async (app: ReturnType<typeof createApi>) => (await (await app.request('/api/watch')).json()).game
  it('carries level, xp, next, class, no quest, offered count and buff ids', async () => {
    const app = createApi(openDb(':memory:'))
    const g = await ask(app)
    expect(g).toMatchObject({ lv: 1, xp: 0, next: 50, quest: null })
    expect(g.buffs.length).toBeLessThanOrEqual(3)
    expect(typeof g.cls).toBe('string')
    expect(Number.isInteger(g.offered)).toBe(true)
  })
  it('a picked quest shows id, title and have/need; offered drops by one; the whole glance stays small', async () => {
    const db = openDb(':memory:'), app = createApi(db)
    const before = await ask(app)
    const day = new Date().toISOString().slice(0, 10)
    db.prepare("INSERT INTO quests (day, slot, title, kind, target, stat, xp, gold, weekly, at) VALUES (?, 9, 'Do 2 focus blocks', 'blocks', '2', 'FOCUS', 16, 16, 0, ?)").run(day, new Date().toISOString())
    const offered = await ask(app)
    expect(offered.offered).toBe(before.offered + 1)
    const id = (db.prepare('SELECT id FROM quests WHERE slot = 9').get() as { id: number }).id
    await app.request(`/api/game/quests/${id}/pick`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    const g = await ask(app)
    expect(g.quest).toEqual({ id, title: 'Do 2 focus blocks', progress: '0/2' })
    expect(g.offered).toBe(before.offered)
    const raw = await (await app.request('/api/watch')).text()
    expect(raw.length).toBeLessThan(2500)
  })
  it("shows today's daily pick before a weekly one still running from Monday", async () => {
    const db = openDb(':memory:'), app = createApi(db)
    const day = new Date().toISOString().slice(0, 10), at = new Date().toISOString()
    const ins = db.prepare("INSERT INTO quests (day, slot, title, kind, target, stat, xp, gold, weekly, at, status) VALUES (?, ?, ?, 'blocks', '2', 'FOCUS', 16, 16, ?, ?, 'picked')")
    ins.run(day, 4, 'Do 8 focus blocks this week', 1, at)
    ins.run(day, 8, 'Do 2 focus blocks', 0, at)
    expect((await ask(app)).quest.title).toBe('Do 2 focus blocks')
  })
  it('a done quest shows only when nothing is left to pick', async () => {
    const db = openDb(':memory:'), app = createApi(db)
    const day = new Date().toISOString().slice(0, 10), at = new Date().toISOString()
    db.prepare("DELETE FROM quests").run()
    const ins = db.prepare("INSERT INTO quests (day, slot, title, kind, target, stat, xp, gold, weekly, at, status) VALUES (?, ?, ?, 'blocks', '2', 'FOCUS', 16, 16, 0, ?, ?)")
    ins.run(day, 7, 'Walk', at, 'done')
    ins.run(day, 8, 'Read', at, 'offered')
    expect((await ask(app)).quest).toBeNull()
    db.prepare("UPDATE quests SET status = 'skipped' WHERE title = 'Read'").run()
    expect((await ask(app)).quest?.title).toBe('Walk')
  })
})
