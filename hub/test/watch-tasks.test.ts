import { describe, expect, it } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { totalXp } from '../src/day.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const task = (o: { title: string; side: 'life' | 'work'; lane?: 'client' | 'own'; parentId?: number }) => ({ lane: null, estMinutes: null, firstStep: null, ...o })
const setup = () => { const db = openDb(':memory:'); return { store: createStore(db), app: createApi(db) } }
const post = (app: ReturnType<typeof createApi>, path: string) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
const list = async (app: ReturnType<typeof createApi>) => (await (await app.request('/api/watch/tasks')).json())
const xp = async (app: ReturnType<typeof createApi>) => (await (await app.request('/api/today?side=life')).json()).xp

describe('watch tasks', () => {
  it('lists every open task on both sides, with no more fields than the watch needs', async () => {
    const { store, app } = setup()
    const a = store.addTask(task({ title: 'Go to the gym', side: 'life' })), b = store.addTask(task({ title: 'Launch', side: 'work', lane: 'own' }))
    const r = await list(app)
    expect(r.tasks).toEqual([{ id: a.id, title: 'Go to the gym', side: 'life', done: false }, { id: b.id, title: 'Launch', side: 'work', done: false }])
    expect(r.dailies).toEqual([])
  })

  it('tick then reopen: stays listed, XP returns to where it was, a second reopen changes nothing, missing is 404', async () => {
    const { store, app } = setup()
    const a = store.addTask(task({ title: 'Read', side: 'life' }))
    const before = await xp(app)
    expect((await post(app, `/api/tasks/${a.id}/done`)).status).toBe(200)
    expect(await xp(app)).toBe(before + 10)
    expect((await list(app)).tasks).toEqual([{ id: a.id, title: 'Read', side: 'life', done: true }])
    expect((await post(app, `/api/tasks/${a.id}/reopen`)).status).toBe(200)
    expect(await xp(app)).toBe(before)
    expect((await list(app)).tasks).toEqual([{ id: a.id, title: 'Read', side: 'life', done: false }])
    expect((await post(app, `/api/tasks/${a.id}/reopen`)).status).toBe(200)
    expect(await xp(app)).toBe(before)
    expect((await post(app, '/api/tasks/9999/reopen')).status).toBe(404)
  })

  it('a parent is hidden behind its step; reopening the last step reopens the auto-finished parent with its XP', async () => {
    const { store, app } = setup()
    const p = store.addTask(task({ title: 'Big', side: 'life' }))
    const k = store.addTask(task({ title: 'Step', side: 'life', parentId: p.id }))
    expect((await list(app)).tasks.map((t: any) => t.title)).toEqual(['Step'])
    const before = await xp(app)
    await post(app, `/api/tasks/${k.id}/done`)
    expect(await xp(app)).toBe(before + 20)
    expect((await list(app)).tasks.map((t: any) => t.title)).toEqual(['Step'])
    await post(app, `/api/tasks/${k.id}/reopen`)
    expect(await xp(app)).toBe(before)
    expect(store.listTasks().find((t) => t.id === p.id)!.status).toBe('open')
  })

  it('steps finished along with their parent never earned XP, so unticking them takes back only the parent\'s', async () => {
    const { store, app } = setup()
    const p = store.addTask(task({ title: 'Big', side: 'life' }))
    const a = store.addTask(task({ title: 'A', side: 'life', parentId: p.id })), b = store.addTask(task({ title: 'B', side: 'life', parentId: p.id }))
    const before = await xp(app)
    await post(app, `/api/tasks/${p.id}/done`)
    expect(await xp(app)).toBe(before + 10)
    await post(app, `/api/tasks/${a.id}/reopen`)
    expect(await xp(app)).toBe(before)
    await post(app, `/api/tasks/${b.id}/reopen`)
    expect(await xp(app)).toBe(before)
  })

  it('a parent finished after its step was earned and a later cascade keep the right total', async () => {
    const { store, app } = setup()
    const p = store.addTask(task({ title: 'Big', side: 'life' }))
    const a = store.addTask(task({ title: 'A', side: 'life', parentId: p.id })), b = store.addTask(task({ title: 'B', side: 'life', parentId: p.id }))
    const before = await xp(app)
    await post(app, `/api/tasks/${a.id}/done`)
    await post(app, `/api/tasks/${p.id}/done`)
    expect(await xp(app)).toBe(before + 20)
    await post(app, `/api/tasks/${b.id}/reopen`)
    expect(await xp(app)).toBe(before + 10)
  })

  it('a parent whose steps were all removed stays listed once ticked', async () => {
    const { store, app } = setup()
    const p = store.addTask(task({ title: 'Big', side: 'life' }))
    const a = store.addTask(task({ title: 'A', side: 'life', parentId: p.id }))
    store.dropTask(a.id)
    await post(app, `/api/tasks/${p.id}/done`)
    expect((await list(app)).tasks).toEqual([{ id: p.id, title: 'Big', side: 'life', done: true }])
  })

  it('a step of a removed parent cannot be reopened, nor can a removed task', async () => {
    const { store, app } = setup()
    const p = store.addTask(task({ title: 'Big', side: 'life' }))
    const a = store.addTask(task({ title: 'A', side: 'life', parentId: p.id })), b = store.addTask(task({ title: 'B', side: 'life', parentId: p.id }))
    await post(app, `/api/tasks/${a.id}/done`)
    store.dropTask(p.id)
    expect((await post(app, `/api/tasks/${a.id}/reopen`)).status).toBe(409)
    expect((await post(app, `/api/tasks/${b.id}/reopen`)).status).toBe(409)
  })

  it('titles are cut to 30 characters for the Bluetooth reply', async () => {
    const { store, app } = setup()
    store.addTask(task({ title: 'x'.repeat(200), side: 'life' }))
    expect((await list(app)).tasks[0].title).toHaveLength(30)
  })

  it('at most 40 tasks reach the watch', async () => {
    const { store, app } = setup()
    for (let i = 0; i < 45; i++) store.addTask(task({ title: `T${i}`, side: 'life' }))
    expect((await list(app)).tasks).toHaveLength(40)
  })

  it('reopening a pinned task when the day has filled up does not make a fourth pin', async () => {
    const { store, app } = setup()
    const day = '2026-11-01'
    const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((title) => store.addTask(task({ title, side: 'work', lane: 'own' })))
    store.pin(a.id, day)
    await post(app, `/api/tasks/${a.id}/done`)
    for (const t of [b, c, d]) store.pin(t.id, day)
    await post(app, `/api/tasks/${a.id}/reopen`)
    expect(store.pinnedOn(day).map((t) => t.id)).toEqual([b.id, c.id, d.id])
  })

  it('awards from before the key change still come back, once, after the database reopens', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hub-xp-'))
    const file = join(dir, 'hub.db')
    const db = openDb(file)
    const store = createStore(db)
    const p = store.addTask(task({ title: 'Old', side: 'life' }))
    const k = store.addTask(task({ title: 'Step', side: 'life', parentId: p.id }))
    const at = store.completeTask(p.id).doneAt!
    db.prepare("INSERT INTO xp_events (reason, points, at) VALUES ('task', 10, ?)").run(at)
    db.prepare("INSERT INTO xp_events (reason, points, at) VALUES ('task', 10, '2020-01-01T00:00:00.000Z')").run()
    db.close()
    const db2 = openDb(file), store2 = createStore(db2)
    const reasons = (db2.prepare('SELECT reason FROM xp_events ORDER BY id').all() as { reason: string }[]).map((r) => r.reason)
    expect(reasons).toEqual([`task:${p.id}`, 'task']) // the parent, not its step; a row with no match is left alone
    store2.reopenTask(k.id) // the step earned nothing, its parent gives its 10 back
    expect(totalXp(db2)).toBe(10)
    db2.close()
    rmSync(dir, { recursive: true })
  })
})
