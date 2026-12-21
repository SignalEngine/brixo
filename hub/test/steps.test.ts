import { describe, it, expect } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openDb } from '../src/db.js'
import { createApi } from '../src/api.js'
import { createHealthIngest } from '../src/health.js'
import { localDay, addDays } from '../src/day.js'
import { activityOn, burnToday, kcalTarget, stepsBonus } from '../src/kcal.js'
import { gymSessions, saveGym } from '../src/gym.js'
import { PHOTO_MODEL } from '../src/ai.js'
import { parseMcpSteps, pullHealth, upsertSteps } from '../src/steps.js'

const NOW = '2026-10-29T12:00:00Z'
const TODAY = '2026-10-29'
const rows = (db: DatabaseSync) => db.prepare('SELECT day, count FROM steps ORDER BY day').all()
const metric = (db: DatabaseSync, name: string, value: number, unit: string) =>
  db.prepare("INSERT INTO logs (kind, side, name, value, unit, raw, at) VALUES ('metric','life',?,?,?,?,?)").run(name, value, unit, name, '2026-09-01T10:00:00Z')
const profile = (db: DatabaseSync, kg = 99) => { metric(db, 'height', 171, 'cm'); metric(db, 'age', 36, 'years'); metric(db, 'weight', kg, 'kg') }
const seed = (db: DatabaseSync, baseline: number, days = 14, today?: number) => {
  for (let i = 1; i <= days; i++) upsertSteps(db, addDays(TODAY, -i), baseline, NOW)
  if (today !== undefined) upsertSteps(db, TODAY, today, NOW)
}
const reply = (steps: unknown) => ({ result: { content: [{ type: 'text', text: JSON.stringify({ timestamp: 'x', steps }) }] } })

describe('steps store', () => {
  it('MCP reply: per-day sums, +01:00 / +00:00 offsets land on the London day, partial today', () => {
    const m = parseMcpSteps(reply([
      { count: 7000, start_time: '2026-10-18T00:00:00+01:00', end_time: '2026-10-18T23:59:59+01:00' }, // BST day
      { count: 500, start_time: '2026-10-19T00:00:00+01:00', end_time: '2026-10-19T12:00:00+01:00' },
      { count: 300, start_time: '2026-10-19T12:00:00+01:00', end_time: '2026-10-19T23:00:00+01:00' },
      { count: 4000, start_time: '2026-10-29T00:00:00+00:00', end_time: '2026-10-29T11:00:00+00:00' }, // after the clocks went back
      { count: 'x', start_time: '2026-10-20T00:00:00+01:00' },
    ]))
    expect([...m]).toEqual([['2026-10-18', 7000], ['2026-10-19', 800], ['2026-10-29', 4000]])
  })

  it('upsert keeps the larger count', () => {
    const db = openDb(':memory:')
    upsertSteps(db, TODAY, 5000, NOW); upsertSteps(db, TODAY, 3000, NOW); expect(rows(db)).toEqual([{ day: TODAY, count: 5000 }])
    upsertSteps(db, TODAY, 6000, NOW); expect(rows(db)).toEqual([{ day: TODAY, count: 6000 }])
  })

  it('pullHealth sends the MCP call with the bearer token and stores days; no token = no call', async () => {
    const db = openDb(':memory:')
    const seen: { url: string; init: any }[] = []
    const call = async (url: string, init: any) => { seen.push({ url, init }); return { ok: true, status: 200, json: async () => reply([{ count: 9000, start_time: '2026-10-28T00:00:00+00:00' }]) } }
    await pullHealth(db, NOW, call, {})
    await pullHealth(db, NOW, call, { HC_MCP_TOKEN: 'tok' }) // no address = steps not set up, no call to a built-in host
    await pullHealth(db, NOW, call, { HC_MCP_URL: 'http://hc.example.test:8787/mcp' })
    expect(seen).toHaveLength(0)
    await pullHealth(db, NOW, call, { HC_MCP_TOKEN: 'tok', HC_MCP_URL: 'http://hc.example.test:8787/mcp' })
    expect(seen[0].url).toBe('http://hc.example.test:8787/mcp')
    expect(seen[0].init.headers.authorization).toBe('Bearer tok')
    expect(JSON.parse(seen[0].init.body).params.arguments.types).toEqual(['steps'])
    expect(seen).toHaveLength(2)
    const body = JSON.parse(seen[1].init.body)
    expect(body.params).toMatchObject({ name: 'get_health_data', arguments: { types: ['sleep', 'heart_rate', 'heart_rate_variability', 'resting_heart_rate', 'oxygen_saturation', 'respiratory_rate', 'skin_temperature', 'exercise'], start: '2026-10-27T00:00:00Z', end: NOW } })
    expect(rows(db)).toEqual([{ day: '2026-10-28', count: 9000 }])
  })

  it('pullHealth: first run asks 15 days back, ingests sleep and vitals as well as steps', async () => {
    const db = openDb(':memory:')
    const seen: any[] = []
    const payload = { steps: [{ count: 100, start_time: '2026-10-28T00:00:00+00:00' }], sleep: [{ session_end_time: '2026-10-29T07:00:00Z', duration_seconds: 28800, stages: [] }], heart_rate: [{ time: '2026-10-29T03:00:00Z', bpm: 55 }] }
    const call = async (_u: string, init: any) => { seen.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ result: { content: [{ type: 'text', text: JSON.stringify(payload) }] } }) } }
    await pullHealth(db, NOW, call, { HC_MCP_TOKEN: 'tok', HC_MCP_URL: 'http://hc.example.test:8787/mcp' }, 15)
    expect(seen[0].params.arguments.start).toBe('2026-10-14T00:00:00Z')
    expect(db.prepare('SELECT count(*) n FROM sleep_sessions').get()).toEqual({ n: 1 })
    expect(db.prepare('SELECT type, value FROM vitals').all()).toEqual([{ type: 'hr', value: 55 }])
    expect(rows(db)).toEqual([{ day: '2026-10-28', count: 100 }])
  })

  it('pullHealth: a failing vitals call still stores steps, then throws', async () => {
    const db = openDb(':memory:')
    const call = async (_u: string, init: any) => JSON.parse(init.body).params.arguments.types[0] === 'steps'
      ? { ok: true, status: 200, json: async () => reply([{ count: 9000, start_time: '2026-10-28T00:00:00+00:00' }]) }
      : { ok: false, status: 500, json: async () => ({}) }
    await expect(pullHealth(db, NOW, call, { HC_MCP_TOKEN: 'tok', HC_MCP_URL: 'http://hc.example.test:8787/mcp' })).rejects.toThrow('health MCP 500')
    expect(rows(db)).toEqual([{ day: '2026-10-28', count: 9000 }])
  })

  it('pullHealth throws on an HTTP error without touching the table', async () => {
    const db = openDb(':memory:')
    await expect(pullHealth(db, NOW, async () => ({ ok: false, status: 401, json: async () => ({}) }), { HC_MCP_TOKEN: 'tok', HC_MCP_URL: 'http://hc.example.test:8787/mcp' })).rejects.toThrow('health MCP 401')
    expect(rows(db)).toEqual([])
  })

  it("webhook body updates today's row (sum of today's records only)", async () => {
    const db = openDb(':memory:')
    const app = createHealthIngest(db, 'k'.repeat(32))
    const today = localDay(new Date().toISOString())
    const body = JSON.stringify({ steps: [{ count: 1200, start_time: `${today}T10:00:00+00:00` }, { count: 800, start_time: `${today}T12:00:00+00:00` }, { count: 99999, start_time: '2020-01-01T00:00:00+00:00' }] })
    const res = await app.request('/ingest/health', { method: 'POST', headers: { 'x-hub-key': 'k'.repeat(32) }, body })
    expect(res.status).toBe(200)
    expect(rows(db)).toEqual([{ day: today, count: 2000 }])
  })
})

describe('eat-back', () => {
  it('bonus maths: kg 99, baseline 2100, today 10100 -> burn 316.8 -> 158', () => {
    const db = openDb(':memory:'); seed(db, 2100, 14, 10100)
    expect(stepsBonus(db, NOW, 99)).toEqual({ steps: 10100, baseline: 2100, bonus: 158 })
  })
  it('capped at 600; below baseline -> 0', () => {
    const db = openDb(':memory:'); seed(db, 2100, 14, 100000)
    expect(stepsBonus(db, NOW, 99)!.bonus).toBe(600)
    upsertSteps(db, TODAY, 100001, NOW)
    const db2 = openDb(':memory:'); seed(db2, 8000, 14, 3000)
    expect(stepsBonus(db2, NOW, 99)!.bonus).toBe(0)
  })
  it('baseline is the median of the 14 prior days; today and older days are excluded', () => {
    const db = openDb(':memory:')
    for (let i = 1; i <= 14; i++) upsertSteps(db, addDays(TODAY, -i), i * 1000, NOW) // 1000..14000, median 7500
    upsertSteps(db, addDays(TODAY, -15), 999999, NOW)
    upsertSteps(db, TODAY, 7500, NOW)
    expect(stepsBonus(db, NOW, 99)).toMatchObject({ baseline: 7500, bonus: 0 })
  })
  it('fewer than 7 prior days -> null (bonus 0); exactly 7 works', () => {
    const db = openDb(':memory:'); seed(db, 2100, 6, 10100)
    expect(stepsBonus(db, NOW, 99)).toBeNull()
    upsertSteps(db, addDays(TODAY, -7), 2100, NOW)
    expect(stepsBonus(db, NOW, 99)!.bonus).toBe(158)
  })
  it('kcalTarget includes the bonus and reports steps; without history it is the old target', () => {
    const base = openDb(':memory:'); profile(base)
    const t0 = kcalTarget(base, NOW)!
    expect(t0).toMatchObject({ stepsBonus: 0, steps: null })
    const db = openDb(':memory:'); profile(db); seed(db, 2100, 14, 10100)
    const t = kcalTarget(db, NOW)!
    expect(t).toMatchObject({ stepsBonus: 158, steps: { today: 10100, baseline: 2100 } })
    expect(t.target).toBe(t0.target + 158)
    expect(t.tdee).toBe(t0.tdee)
  })
  it('/api/today life carries kcalTarget.stepsBonus', async () => {
    const db = openDb(':memory:'); profile(db)
    const today = localDay(new Date().toISOString())
    for (let i = 1; i <= 14; i++) upsertSteps(db, addDays(today, -i), 2100, today)
    upsertSteps(db, today, 10100, today)
    const j = await (await createApi(db).request('/api/today?side=life')).json()
    expect(j.kcalTarget).toMatchObject({ stepsBonus: 158, steps: { today: 10100, baseline: 2100 } })
  })
})

describe('photo model', () => {
  it('is opus', () => expect(PHOTO_MODEL).toBe('claude-opus-5-5'))
})

describe('burnToday', () => {
  const NOON = '2026-10-29T12:00:00Z' // 12:00 in London, clocks went back on the 25th
  const KG = 100, AGE = 36 // heart-rate max 183; rest 53 gives a reserve of 130 and a threshold of 92
  const hr = (db: DatabaseSync, at: string, bpm: number) => db.prepare("INSERT INTO vitals (type, time, value) VALUES ('hr', ?, ?)").run(at, bpm)
  const mins = (db: DatabaseSync, hhmm: string, list: number[]) => list.forEach((b, i) => hr(db, `2026-10-29T${hhmm.slice(0, 2)}:${String(Number(hhmm.slice(3)) + i).padStart(2, '0')}:00Z`, b))
  const mk = () => { const db = openDb(':memory:'); db.prepare("INSERT INTO vitals (type, time, value) VALUES ('rhr', '2026-10-29T03:00:00Z', 53)").run(); return db }
  it('half the day gone is half the sitting burn; sitting heart rate adds nothing', () => {
    const db = mk()
    mins(db, '09:00', [70, 75, 80, 85, 80])
    expect(burnToday(db, NOON, 2400, KG, AGE, 2000)).toMatchObject({ soFar: 1200, byMidnight: 2400, activeMin: 0, hrUpTo: '2026-10-29T09:04:00Z' })
  })
  it('three minutes up counts, by how hard; a one or two minute blip does not', () => {
    const db = mk()
    mins(db, '09:00', [118, 118, 118, 70]) // 65 over rest = half the reserve = 4.5 METs: 7.5 kcal a minute at 100 kg
    mins(db, '10:00', [150, 150, 70])
    const b = burnToday(db, NOON, 2400, KG, AGE, 2000)
    expect(b.activeMin).toBe(3)
    expect(b.byMidnight).toBe(2420)
    expect(b.soFar).toBe(1220)
  })
  it('a gap in the readings breaks a run', () => {
    const db = mk()
    hr(db, '2026-10-29T09:00:00Z', 118); hr(db, '2026-10-29T09:01:00Z', 118); hr(db, '2026-10-29T09:10:00Z', 118)
    expect(burnToday(db, NOON, 2400, KG, AGE, 2000).activeMin).toBe(0)
  })
  it('a gym session counts by time, and its heart rate is not counted again', () => {
    const db = mk()
    saveGym(db, { days: [], restDays: [], weekTarget: 3, rampSteps: [], rampTicks: [], at: NOON, sessions: [{ start: '2026-10-29T09:00:00Z', end: '2026-10-29T10:00:00Z', dayId: null, exercises: [], mets: 5 }] })
    mins(db, '09:10', [140, 140, 140, 140])
    const b = burnToday(db, NOON, 2400, KG, AGE, 2000)
    expect(b).toMatchObject({ gymMin: 60, activeMin: 0 })
    expect(b.byMidnight).toBe(2400 + 400)
  })
  it('a watch strength workout counts as gym, overlapping a logged session once; a walk stays with the heart rate', () => {
    const db = mk()
    saveGym(db, { days: [], restDays: [], weekTarget: 3, rampSteps: [], rampTicks: [], at: NOON, sessions: [{ start: '2026-10-29T09:00:00Z', end: '2026-10-29T10:00:00Z', dayId: null, exercises: [], mets: 5 }] })
    const ins = db.prepare('INSERT INTO exercise_sessions (start, end, type, title) VALUES (?, ?, ?, ?)')
    ins.run('2026-10-29T09:30:00Z', '2026-10-29T10:30:00Z', 'strength_training', null)
    ins.run('2026-10-29T11:00:00Z', '2026-10-29T11:30:00Z', 'walking', null)
    expect(burnToday(db, NOON, 2400, KG, AGE, null).gymMin).toBe(90)
  })
  it('on a gym day the watch figure and the gym estimate are not added: the bigger counts', () => {
    const db = mk()
    saveGym(db, { days: [], restDays: [], weekTarget: 3, rampSteps: [], rampTicks: [], at: NOON, sessions: [{ start: '2026-10-29T09:00:00Z', end: '2026-10-29T10:00:00Z', dayId: null, exercises: [], mets: 5 }] }) // 400 kcal at 100 kg
    db.prepare("INSERT INTO settings (key, value) VALUES ('watch_kcal_at', ?)").run(NOON)
    const watch = (v: number) => db.prepare("INSERT OR REPLACE INTO vitals (type, time, value) VALUES ('watch_kcal', ?, ?)").run(`${TODAY}T12:00:00.000Z`, v)
    watch(300)
    expect(burnToday(db, NOON, 2400, KG, AGE, null).byMidnight).toBe(2400 + 400)
    watch(550)
    expect(burnToday(db, NOON, 2400, KG, AGE, null).byMidnight).toBe(2400 + 550)
  })
  it('gym kcal follow the session METs; a watch-only window is 5; overlap keeps the session rating, watch time beyond it is 5', () => {
    const sess = (start: string, end: string, mets: number) => ({ start, end, dayId: 'blitz', exercises: [{ exId: 'a', name: 'A', sets: [{ w: 0, r: 1, e: null, at: null }] }], mets })
    const db = mk()
    saveGym(db, { days: [], restDays: [], weekTarget: 3, rampSteps: [], rampTicks: [], at: NOON, sessions: [sess('2026-10-29T09:00:00Z', '2026-10-29T10:00:00Z', 8)] })
    expect(activityOn(db, TODAY, KG, AGE)).toMatchObject({ gymKcal: 7 * KG, gymWhat: 'blitz: 1 exercise, 1 set' })
    const w = mk()
    w.prepare('INSERT INTO exercise_sessions (start, end, type, title) VALUES (?, ?, ?, ?)').run('2026-10-29T09:00:00Z', '2026-10-29T10:00:00Z', 'strength_training', null)
    expect(activityOn(w, TODAY, KG, AGE)).toMatchObject({ gymKcal: 4 * KG, gymWhat: null })
    w.prepare('INSERT INTO exercise_sessions (start, end, type, title) VALUES (?, ?, ?, ?)').run('2026-10-29T09:30:00Z', '2026-10-29T10:30:00Z', 'strength_training', null)
    saveGym(w, { days: [], restDays: [], weekTarget: 3, rampSteps: [], rampTicks: [], at: NOON, sessions: [sess('2026-10-29T09:00:00Z', '2026-10-29T10:00:00Z', 3.5)] })
    expect(activityOn(w, TODAY, KG, AGE).gymKcal).toBeCloseTo(2.5 * KG + 4 * KG * 0.5) // the session's hour at its own 3.5, the watch's extra half hour at 5
    expect(burnToday(db, NOON, 2400, KG, AGE, null)).toMatchObject({ gymKcal: 700, gymWhat: 'blitz: 1 exercise, 1 set' })
  })
  it('another day counts for nothing, and no heart rate today falls back to steps above the usual', () => {
    const db = mk()
    db.prepare("INSERT INTO vitals (type, time, value) VALUES ('hr', '2026-10-28T09:00:00Z', 150)").run()
    upsertSteps(db, localDay(NOON), 7000, NOON)
    expect(burnToday(db, NOON, 2400, KG, AGE, 2000)).toMatchObject({ byMidnight: 2600, soFar: 1400, stepsToday: 7000, hrUpTo: null })
    expect(burnToday(db, NOON, 2400, KG, AGE, null).byMidnight).toBe(2400)
  })
  it('with heart rate, steps are not added on top', () => {
    const db = mk()
    upsertSteps(db, localDay(NOON), 7000, NOON)
    mins(db, '09:00', [70])
    expect(burnToday(db, NOON, 2400, KG, AGE, 2000).byMidnight).toBe(2400)
  })
  it('readings closer than a minute count as one minute', () => {
    const db = mk()
    for (const m of ['00', '01', '02']) for (const s of ['00', '20', '40']) hr(db, `2026-10-29T09:${m}:${s}Z`, 118)
    expect(burnToday(db, NOON, 2400, KG, AGE, 2000)).toMatchObject({ activeMin: 3, byMidnight: 2420 })
  })
  it('a session past midnight counts once, on the day it started, and its heart rate on neither', () => {
    const db = mk()
    saveGym(db, { days: [], restDays: [], weekTarget: 3, rampSteps: [], rampTicks: [], at: NOON, sessions: [{ start: '2026-10-28T23:30:00Z', end: '2026-10-29T00:30:00Z', dayId: null, exercises: [], mets: 5 }] })
    hr(db, '2026-10-28T23:40:00Z', 150); hr(db, '2026-10-28T23:41:00Z', 150); hr(db, '2026-10-28T23:42:00Z', 150)
    mins(db, '00:00', [150, 150, 150])
    expect(burnToday(db, NOON, 2400, KG, AGE, null)).toMatchObject({ gymMin: 0, activeMin: 0, byMidnight: 2400 })
    expect(burnToday(db, '2026-10-28T23:59:00Z', 2400, KG, AGE, null)).toMatchObject({ gymMin: 60, activeMin: 0 })
  })
  it('numeric Health Connect strength codes count as gym', () => {
    const db = mk()
    db.prepare('INSERT INTO exercise_sessions (start, end, type, title) VALUES (?, ?, ?, ?)').run('2026-10-29T09:00:00Z', '2026-10-29T10:00:00Z', '70', null)
    expect(burnToday(db, NOON, 2400, KG, AGE, null).gymMin).toBe(60)
  })
  it('his usual activity is averaged over days the watch saw, whatever he did on them', () => {
    const db = openDb(':memory:')
    profile(db)
    db.prepare("INSERT INTO settings (key, value) VALUES ('tdee_fit', ?)").run(JSON.stringify({ tdee: 3000, day: TODAY }))
    const sessions = Array.from({ length: 7 }, (_, i) => { const end = new Date(Date.parse(NOW) - (i + 1) * 86_400_000).toISOString(); return { start: new Date(Date.parse(end) - 3_600_000).toISOString(), end, dayId: null, exercises: [], mets: 5 } })
    saveGym(db, { days: [], restDays: [], weekTarget: 3, rampSteps: [], rampTicks: [], at: NOW, sessions })
    // Gym days with no heart-rate cover don't count as his usual: falls back to the ratio.
    expect(kcalTarget(db, NOW)!.burn.byMidnight).toBe(Math.round(3000 * 1.2 / 1.375 / 10) * 10)
  })
  it('never says more burnt so far than the whole day', () => {
    const db = mk()
    mins(db, '09:00', [150, 150, 150])
    const late = burnToday(db, '2026-10-29T23:58:00Z', 2400, KG, AGE, 2000)
    expect(late.soFar).toBeLessThanOrEqual(late.byMidnight)
  })
  it('an estimate starts from sitting burn; a fitted burn takes his usual activity back off', () => {
    const db = openDb(':memory:')
    profile(db)
    const t = kcalTarget(db, NOW)!
    expect(t.source).toBe('estimate')
    expect(t.burn.byMidnight).toBe(Math.round(t.bmr * 1.2 / 10) * 10)
    db.prepare("INSERT INTO settings (key, value) VALUES ('tdee_fit', ?)").run(JSON.stringify({ tdee: 3000, day: TODAY }))
    expect(kcalTarget(db, NOW)!.burn.byMidnight).toBe(Math.round(3000 * 1.2 / 1.375 / 10) * 10)
  })
})

describe('gymSessions', () => {
  const ms = (s: string) => Date.parse(s)
  it('first start to last log, one per day', () => {
    expect(gymSessions([
      { iso: '2026-10-27T10:02:00.000Z', startedAt: ms('2026-10-27T09:30:00Z'), ts: ms('2026-10-27T09:50:00Z') },
      { iso: '2026-10-27T10:30:00.000Z', startedAt: ms('2026-10-27T10:00:00Z'), ts: ms('2026-10-27T10:30:00Z') },
    ])).toEqual([{ start: '2026-10-27T09:30:00.000Z', end: '2026-10-27T10:30:00.000Z', dayId: null, exercises: [], mets: 5 }])
  })
  it('a log time on a later day is ignored: the day comes from iso', () => {
    expect(gymSessions([{ iso: '2026-10-27T09:00:00.000Z', ts: ms('2026-10-27T09:00:00Z') }, { iso: '2026-10-27T10:00:00.000Z', ts: ms('2026-10-29T20:00:00Z') }]))
      .toEqual([{ start: '2026-10-27T09:00:00.000Z', end: '2026-10-27T10:00:00.000Z', dayId: null, exercises: [], mets: 5 }])
  })
  it('logged in one go counts as an hour; junk is skipped; a huge gap is capped at 3 hours', () => {
    expect(gymSessions([{ iso: '2026-10-27T10:00:00.000Z', ts: ms('2026-10-27T10:00:00Z') }, { iso: 5 }, { iso: 'nope' }]))
      .toEqual([{ start: '2026-10-27T09:00:00.000Z', end: '2026-10-27T10:00:00.000Z', dayId: null, exercises: [], mets: 5 }])
    expect(gymSessions([{ iso: '2026-10-27T20:00:00.000Z', startedAt: ms('2026-10-27T08:00:00Z'), ts: ms('2026-10-27T20:00:00Z') }]))
      .toEqual([{ start: '2026-10-27T17:00:00.000Z', end: '2026-10-27T20:00:00.000Z', dayId: null, exercises: [], mets: 5 }])
  })
})
