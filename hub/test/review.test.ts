import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { createApi } from '../src/api.js'
import { awardXp } from '../src/day.js'
import { latestReview, markDelivered, reviewTick, weekData, writeReview } from '../src/review.js'
import { fakeAi } from './fakes.js'

// Sun 2026-11-01 is the Sunday of the week starting Mon 2026-10-26. London is on GMT from 2026-10-25.
const WED = '2026-10-28T12:00:00.000Z'
const SUN_AM = '2026-11-01T10:00:00.000Z'
const SUN_PM = '2026-11-01T19:30:00.000Z'
const setup = () => { const db = openDb(':memory:'); return { db, store: createStore(db) } }
type S = ReturnType<typeof setup>['store']
const task = (s: S, title: string, o: { lane?: 'client' | 'own' | null; side?: 'work' | 'life' } = {}) =>
  s.addTask({ title, side: o.side ?? 'work', lane: o.side === 'life' ? null : o.lane === undefined ? 'client' : o.lane, estMinutes: null, firstStep: null })
const setTask = (s: S, id: number, f: Record<string, string>) => { for (const [k, v] of Object.entries(f)) s.db.prepare(`UPDATE tasks SET ${k} = ? WHERE id = ?`).run(v, id) }
const done = (s: S, id: number, at: string) => setTask(s, id, { status: 'done', done_at: at })
const blockOf = (s: S, lane: 'client' | 'own', min: number, endIso: string) =>
  s.db.prepare("INSERT INTO blocks (task_id, side, lane, planned_min, started_at, ended_at, completed, notified) VALUES (NULL, 'work', ?, ?, ?, ?, 1, 1)")
    .run(lane, min, new Date(Date.parse(endIso) - min * 60_000).toISOString(), endIso)
const log = (s: S, kind: string, name: string, f: { value?: number; unit?: string; kcal?: number }, at: string) =>
  s.addLog({ kind: kind as any, side: 'life', name, value: f.value ?? null, unit: f.unit ?? null, kcal: f.kcal ?? null, proteinG: null, carbsG: null, fatG: null, photoPath: null, raw: name, at })

describe('weekData', () => {
  it('week starts Monday (London): Sunday before is excluded, Monday 00:30 local is in', () => {
    const { store } = setup()
    done(store, task(store, 'sun').id, '2026-10-25T23:30:00.000Z') // Sunday: last week
    done(store, task(store, 'mon').id, '2026-10-26T00:30:00.000Z')
    const d = weekData(store, WED)
    expect(d.weekStart).toBe('2026-10-26')
    expect(d.done).toEqual({ total: 1, tasks: [{ title: 'mon', side: 'work', lane: 'client' }] })
  })
  it('BST: Monday 00:30 London (Sun 23:30 UTC) is in the new week', () => {
    const { store } = setup()
    done(store, task(store, 'bst').id, '2026-10-18T23:30:00.000Z') // Mon 19 Oct 00:30 BST
    expect(weekData(store, '2026-10-21T12:00:00.000Z').done.total).toBe(1)
    expect(weekData(store, '2026-10-21T12:00:00.000Z').weekStart).toBe('2026-10-19')
  })
  it('done: top-level only, newest first, 20 listed but total counted', () => {
    const { store } = setup()
    for (let i = 0; i < 22; i++) done(store, task(store, `t${i}`).id, `2026-10-27T${String(8 + (i % 10)).padStart(2, '0')}:${String(i).padStart(2, '0')}:00.000Z`)
    const step = task(store, 'step'); setTask(store, step.id, { parent_id: '1' }); done(store, step.id, WED)
    const d = weekData(store, WED)
    expect(d.done.total).toBe(22)
    expect(d.done.tasks).toHaveLength(20)
    expect(d.done.tasks[0].title).toBe('t19') // 17:19 is the latest
  })
  it('slipped: missed pins + week-old open tasks, deduped, oldest first, max 5, not today\'s pin', () => {
    const { store } = setup()
    const old = task(store, 'old'); setTask(store, old.id, { created_at: '2026-10-10T09:00:00.000Z', pinned_day: '2026-10-27' }) // both rules: once
    const missed = task(store, 'missed'); setTask(store, missed.id, { created_at: '2026-10-26T09:00:00.000Z', pinned_day: '2026-10-27' })
    const todayPin = task(store, 'today'); setTask(store, todayPin.id, { created_at: '2026-10-27T09:00:00.000Z', pinned_day: '2026-10-28' })
    const fresh = task(store, 'fresh'); setTask(store, fresh.id, { created_at: '2026-10-27T09:00:00.000Z' })
    for (let i = 0; i < 6; i++) setTask(store, task(store, `older${i}`).id, { created_at: `2026-10-0${i + 1}T09:00:00.000Z` })
    const d = weekData(store, WED)
    expect(d.slipped).toHaveLength(5)
    expect(d.slipped.map((s) => s.title)).toEqual(['older0', 'older1', 'older2', 'older3', 'older4'])
    expect(d.slipped[0].ageDays).toBe(27)
    const small = setup(); const m = task(small.store, 'missed'); setTask(small.store, m.id, { created_at: '2026-10-26T09:00:00.000Z', pinned_day: '2026-10-27' })
    const o = task(small.store, 'old'); setTask(small.store, o.id, { created_at: '2026-10-10T09:00:00.000Z', pinned_day: '2026-10-27' })
    task(small.store, 'fresh'); const tp = task(small.store, 'today'); setTask(small.store, tp.id, { pinned_day: '2026-10-28' })
    expect(weekData(small.store, WED).slipped.map((s) => s.title)).toEqual(['old', 'missed'])
  })
  it('daysHitTarget counts an off lane as hit', () => {
    const { store } = setup()
    blockOf(store, 'own', 120, '2026-10-26T16:00:00.000Z') // Mon: own only
    expect(weekData(store, WED).minutes.daysHitTarget).toBe(0)
    store.setSetting('client_min', '0')
    expect(weekData(store, WED).minutes.daysHitTarget).toBe(1)
  })
  it('minutes, daysHitTarget, xp, streak', () => {
    const { store } = setup()
    blockOf(store, 'client', 240, '2026-10-26T14:00:00.000Z'); blockOf(store, 'own', 120, '2026-10-26T16:00:00.000Z') // Mon hits both
    blockOf(store, 'client', 240, '2026-10-27T14:00:00.000Z') // Tue: client only
    blockOf(store, 'client', 60, '2026-10-25T14:00:00.000Z') // last week
    awardXp(store.db, 'task', '2026-10-27T10:00:00.000Z'); awardXp(store.db, 'block', '2026-10-20T10:00:00.000Z')
    const d = weekData(store, WED)
    expect(d.minutes).toEqual({ client: 480, own: 120, life: 0, fun: 0, daysHitTarget: 1 })
    expect(d.xpThisWeek).toBe(10)
    expect(d.streak).toBeGreaterThanOrEqual(1)
  })
  it('body: nulls with no data; averages logged days; first/last weigh-in of the week', () => {
    const { store } = setup()
    expect(weekData(store, WED).body).toEqual({ avgKcal: null, loggedDays: 0, target: null, weightStart: null, weightEnd: null })
    log(store, 'meal', 'a', { kcal: 1000 }, '2026-10-26T12:00:00.000Z'); log(store, 'meal', 'b', { kcal: 800 }, '2026-10-26T18:00:00.000Z')
    log(store, 'meal', 'c', { kcal: 1200 }, '2026-10-27T12:00:00.000Z')
    log(store, 'meal', 'old', { kcal: 5000 }, '2026-10-20T12:00:00.000Z')
    log(store, 'metric', 'weight', { value: 82, unit: 'kg' }, '2026-10-26T07:00:00.000Z'); log(store, 'metric', 'weight', { value: 81.4, unit: 'kg' }, '2026-10-28T07:00:00.000Z')
    log(store, 'metric', 'weight', { value: 90, unit: 'kg' }, '2026-10-19T07:00:00.000Z')
    expect(weekData(store, WED).body).toMatchObject({ avgKcal: 1500, loggedDays: 2, weightStart: 82, weightEnd: 81.4 })
  })
})

describe('reviewTick', () => {
  const run = () => {
    const { db, store } = setup()
    const calls = { gen: 0, sent: [] as string[], failSend: false, failGen: false }
    const ai = fakeAi({ weeklyReview: async () => { calls.gen++; if (calls.failGen) throw new Error('boom'); return `Week of 26 Oct\nreview ${calls.gen}` } })
    const send = async (t: string) => { if (calls.failSend) throw new Error('tg'); calls.sent.push(t) }
    return { db, store, ai, calls, tick: (at: string) => reviewTick(store, ai, at, send) }
  }
  it('does nothing before Sunday 19:00 London, on a weekday, or the Saturday', async () => {
    const t = run()
    for (const at of [WED, '2026-10-31T19:30:00.000Z', SUN_AM, '2026-11-01T18:59:00.000Z']) await t.tick(at)
    expect(t.calls.gen).toBe(0)
  })
  it('a /review written and delivered after Sunday 19:00 is not sent again by the tick', async () => {
    const t = run()
    await writeReview(t.store, t.ai, '2026-11-01T19:00:10.000Z')
    markDelivered(t.store, '2026-11-01T19:00:10.000Z')
    await t.tick(SUN_PM)
    expect(t.calls.sent).toEqual([])
    // a /review started before 19:00 but replied after it counts too (bot marks with the reply time)
    const v = run()
    await writeReview(v.store, v.ai, '2026-11-01T18:59:50.000Z')
    markDelivered(v.store, '2026-11-01T19:00:10.000Z')
    await v.tick('2026-11-01T19:00:30.000Z')
    expect(v.calls.sent).toEqual([])
    // before 19:00 a /review does not count as Sunday's message
    const u = run()
    await writeReview(u.store, u.ai, SUN_AM)
    markDelivered(u.store, SUN_AM)
    await u.tick(SUN_PM)
    expect(u.calls.sent).toHaveLength(1)
  })

  it('generates once and sends once', async () => {
    const t = run()
    await t.tick(SUN_PM); await t.tick('2026-11-01T19:31:00.000Z'); await t.tick('2026-11-01T22:00:00.000Z')
    expect(t.calls.gen).toBe(1)
    expect(t.calls.sent).toEqual(['Week of 26 Oct\nreview 1'])
    expect(latestReview(t.db)).toMatchObject({ week: '2026-10-26', sentAt: '2026-11-01T19:30:00.000Z' })
  })
  it('a failed send is retried next tick without regenerating', async () => {
    const t = run()
    t.calls.failSend = true
    await expect(t.tick(SUN_PM)).rejects.toThrow('tg')
    t.calls.failSend = false
    await t.tick('2026-11-01T19:31:00.000Z')
    expect(t.calls.gen).toBe(1)
    expect(t.calls.sent).toHaveLength(1)
  })
  it('a failed generation waits 15 minutes', async () => {
    const t = run()
    t.calls.failGen = true
    await expect(t.tick(SUN_PM)).rejects.toThrow('boom')
    await t.tick('2026-11-01T19:40:00.000Z') // inside the wait: no new attempt
    expect(t.calls.gen).toBe(1)
    t.calls.failGen = false
    await t.tick('2026-11-01T19:45:00.000Z')
    expect(t.calls.gen).toBe(2)
    expect(t.calls.sent).toHaveLength(1)
  })
  it('a mid-week row (POST) is regenerated on Sunday and its text is what is sent', async () => {
    const t = run()
    const app = createApi(t.db, { ai: t.ai })
    const res = await app.request('/api/review', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect(res.status).toBe(200)
    const before = t.calls.gen
    await t.tick(SUN_PM)
    expect(t.calls.gen).toBe(before + 1)
    expect(t.calls.sent).toEqual([`Week of 26 Oct\nreview ${before + 1}`])
  })
})

describe('/api/review', () => {
  const post = (app: ReturnType<typeof createApi>) => app.request('/api/review', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  it('GET is null until one exists; POST writes it; a second POST replaces text and keeps sent_at', async () => {
    const db = openDb(':memory:'); let n = 0
    const app = createApi(db, { ai: fakeAi({ weeklyReview: async () => `text ${++n}` }) })
    expect(await (await app.request('/api/review')).json()).toBeNull()
    const r1 = await (await post(app)).json()
    expect(r1.text).toBe('text 1')
    db.prepare('UPDATE reviews SET sent_at = ?').run('2026-11-01T19:30:00.000Z')
    await post(app)
    const got = await (await app.request('/api/review')).json()
    expect(got).toMatchObject({ text: 'text 2' })
    expect(Object.keys(got).sort()).toEqual(['createdAt', 'text', 'week'])
    expect((db.prepare('SELECT sent_at FROM reviews').get() as any).sent_at).toBe('2026-11-01T19:30:00.000Z')
  })
  it('503 without ai, 502 when generation fails (and nothing saved)', async () => {
    expect((await post(createApi(openDb(':memory:')))).status).toBe(503)
    const db = openDb(':memory:')
    const app = createApi(db, { ai: fakeAi({ weeklyReview: async () => { throw new Error('x') } }) })
    expect((await post(app)).status).toBe(502)
    expect(latestReview(db)).toBeNull()
  })
})
