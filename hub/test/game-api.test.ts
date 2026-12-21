import { describe, it, expect } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { insertRow } from '../src/game/ledger.js'

function setup() {
  const db = openDb(':memory:')
  const app = createApi(db)
  const call = (method: string, path: string, body?: unknown) => app.request(path, { method, headers: { 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) })
  return { db, call }
}

describe('game api', () => {
  it('GET /api/game on an empty DB: level 1, six stats at level 1 rank E', async () => {
    const { call } = setup()
    const r = await (await call('GET', '/api/game')).json()
    expect(r).toMatchObject({ level: 1, xp: 0, nextLevelXp: 50, gold: 0, restedLeft: 0, quests: [], records: [], treats: [] })
    expect(r.season).toMatchObject({ n: 0, name: 'Season of the Long Night', stats: ['VIT', 'INT'], seasonXp: 0, titleAt: 600 })
    expect(r.achievements).toHaveLength(30)
    expect(r.achievements.every((a: any) => a.earned === false)).toBe(true)
    expect(r.stats).toEqual(['STR', 'VIT', 'INT', 'FOCUS', 'SPIRIT', 'CHARISMA'].map((stat) => ({ stat, xp: 0, level: 1, rank: 'E' })))
    expect(r.class).toEqual({ name: 'Ironblood Ranger', stats: ['STR', 'VIT'] })
    expect(r.streaks.map((s: any) => s.id)).toEqual(['sleep', 'steps', 'focus', 'dailies'])
  })
  it('POST a meal → gains[0] is VIT; it stays unseen until acked, so a reload gets it again', async () => {
    const { call } = setup()
    const r = await call('POST', '/api/logs', { kind: 'meal', name: 'toast', kcal: 200 })
    expect(r.status).toBe(201)
    const j = await r.json()
    expect(j.gains[0]).toMatchObject({ stat: 'VIT', xp: 1 })
    expect((await (await call('GET', '/api/game/gains')).json()).gains.map((x: any) => x.id)).toEqual([j.gains[0].id])
    await call('POST', '/api/game/gains/seen', { ids: [j.gains[0].id] })
    expect((await (await call('GET', '/api/game/gains')).json()).gains).toEqual([])
  })
  it('a task done / a block stop / a daily tick all carry gains', async () => {
    const { call, db } = setup()
    db.prepare("INSERT INTO tasks (title, side, status, created_at) VALUES ('t', 'work', 'open', '2026-11-08T08:00:00Z')").run()
    const t = await (await call('POST', '/api/tasks/1/done')).json()
    expect(t.gains[0]).toMatchObject({ stat: 'FOCUS', xp: 10, gold: 3 })
    db.prepare("INSERT INTO dailies (title, days, position, at) VALUES ('d', ?, 0, 'x')").run(JSON.stringify(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']))
    const d = await (await call('POST', '/api/dailies/1/tick', {})).json()
    expect(d.gains[0]).toMatchObject({ stat: 'SPIRIT', xp: 5 })
  })
  it('a steps row added then GET /gains → STR gains, then seen', async () => {
    const { call, db } = setup()
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date())
    db.prepare('INSERT INTO steps (day, count, at) VALUES (?, 3200, ?)').run(today, new Date().toISOString())
    const g = (await (await call('GET', '/api/game/gains')).json()).gains
    expect(g.filter((x: any) => x.stat === 'STR')).toHaveLength(3)
    expect(g.length).toBeLessThanOrEqual(50)
    const ids = g.map((x: any) => x.id)
    expect((await call('POST', '/api/game/gains/seen', { ids })).status).toBe(204)
    expect((await (await call('GET', '/api/game/gains')).json()).gains.filter((x: any) => x.stat === 'STR')).toEqual([])
    expect((await call('POST', '/api/game/gains/seen', { ids: 'x' })).status).toBe(400)
  })
  it('POST /api/game/rest → gains once; a second tap returns none', async () => {
    const { call } = setup()
    expect((await (await call('POST', '/api/game/rest')).json()).gains).toHaveLength(1)
    expect((await (await call('POST', '/api/game/rest')).json()).gains).toHaveLength(0)
  })
  it('undo rows and empty markers never crowd out a real award in /gains', async () => {
    const { db, call } = setup()
    for (let i = 0; i < 60; i++) insertRow(db, { reason: `undo:meal:${i}`, points: -1, at: '2026-11-08T08:00:00Z', stat: 'VIT' })
    for (let i = 0; i < 5; i++) insertRow(db, { reason: `zero:meal:${i}`, points: 0, at: '2026-11-08T08:00:00Z', stat: null })
    insertRow(db, { reason: 'steps:2026-11-08', points: 8, at: '2026-11-08T09:00:00Z', stat: 'STR' })
    const g = (await (await call('GET', '/api/game/gains')).json()).gains
    expect(g.map((x: any) => x.reason)).toEqual(['steps:2026-11-08'])
  })
  it('POST /rest returns its gains still unseen: the client acks them after showing', async () => {
    const { db, call } = setup()
    const r = await (await call('POST', '/api/game/rest')).json()
    const listed = (await (await call('GET', '/api/game/gains')).json()).gains.map((x: any) => x.id)
    expect(listed).toEqual(r.gains.map((x: any) => x.id))
    expect(r.gains.length).toBeGreaterThan(0); void db
  })
})
