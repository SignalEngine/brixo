import { readFileSync } from 'node:fs'
import { afterEach, describe, it, expect, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openDb } from '../src/db.js'
import { createApi } from '../src/api.js'
import { createStore } from '../src/store.js'
import { createHealthIngest } from '../src/health.js'
import { addDays, localDay } from '../src/day.js'
import { londonToUtc } from '../src/reminders.js'
import { sendPick } from '../src/focus.js'
import { dayShape, exerciseOn, healthStatus, ingestHealth, napMinutes, nightDetail, nightSummary } from '../src/night.js'

const fx = (n: string) => JSON.parse(readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url), 'utf8'))
const DAY = '2026-10-29'
const count = (db: DatabaseSync, t: string) => (db.prepare(`SELECT count(*) n FROM ${t}`).get() as { n: number }).n
const mk = () => openDb(':memory:')

// A night ending DAY 07:00Z with the given vitals, for baseline tests.
function seedNight(db: DatabaseSync, day: string, v: { rhr?: number; hrv?: number; skin?: number; mins?: number }) {
  const end = `${day}T07:00:00Z`
  const mins = v.mins ?? 450
  const p: Record<string, unknown> = { sleep: [{ session_end_time: end, duration_seconds: mins * 60, stages: [] }] }
  if (v.rhr !== undefined) p.resting_heart_rate = [{ time: `${day}T08:00:00Z`, bpm: v.rhr }]
  if (v.hrv !== undefined) p.heart_rate_variability = [{ time: `${day}T03:00:00Z`, rmssd_millis: v.hrv }]
  if (v.skin !== undefined) p.skin_temperature = [{ time: `${day}T03:00:00Z`, delta_celsius: v.skin }]
  ingestHealth(db, p)
}
const prior = (db: DatabaseSync, vals: { rhr?: number; hrv?: number; skin?: number }[]) => vals.forEach((v, i) => seedNight(db, addDays(DAY, -(i + 1)), v))

describe('ingest', () => {
  it('raw fixture: upserting twice leaves one row per record; a changed value overwrites', () => {
    const db = mk(); const p = fx('hc-raw')
    ingestHealth(db, p); const first = ['vitals', 'sleep_sessions', 'exercise_sessions'].map((t) => count(db, t))
    ingestHealth(db, p)
    expect(['vitals', 'sleep_sessions', 'exercise_sessions'].map((t) => count(db, t))).toEqual(first)
    expect(first).toEqual([11 + 7 + 2 + 2 + 2 + 1, 1, 1])
    p.resting_heart_rate[0].bpm = 61; ingestHealth(db, p)
    expect(db.prepare("SELECT value FROM vitals WHERE type = 'rhr'").all()).toEqual([{ value: 61 }])
  })

  it('aggregate form: value = avg, min/max kept; numeric stage strings map to names; out_of_bed / awake_in_bed are awake', () => {
    const db = mk(); ingestHealth(db, fx('hc-aggregate'))
    expect(db.prepare("SELECT type, value, min, max FROM vitals ORDER BY type").all()).toEqual([
      { type: 'hr', value: 59, min: 55, max: 64 }, { type: 'hrv', value: 42, min: null, max: null },
      { type: 'skin_temp', value: 0.25, min: 0.1, max: 0.4 }, { type: 'spo2', value: 94, min: 88, max: 97 },
    ])
    const s = db.prepare('SELECT stages FROM sleep_sessions').get() as { stages: string }
    expect(JSON.parse(s.stages).map((x: { stage: string }) => x.stage)).toEqual(['light', 'deep', 'rem', 'awake', 'sleeping'])
    ingestHealth(db, { sleep: [{ session_end_time: '2026-10-30T07:00:00Z', duration_seconds: 600, stages: [{ stage: 'out_of_bed', start_time: '2026-10-30T06:50:00Z', end_time: '2026-10-30T07:00:00Z' }, { stage: 'Awake-in-bed', start_time: '2026-10-30T06:40:00Z', end_time: '2026-10-30T06:50:00Z' }, { stage: 'wat', start_time: '2026-10-30T06:30:00Z', end_time: '2026-10-30T06:40:00Z' }] }] })
    const last = db.prepare('SELECT stages FROM sleep_sessions ORDER BY start DESC').get() as { stages: string }
    expect(JSON.parse(last.stages).map((x: { stage: string }) => x.stage)).toEqual(['awake', 'awake', 'unknown'])
  })

  it('malformed records are skipped, never throw; the good ones land', () => {
    const db = mk()
    expect(() => ingestHealth(db, fx('hc-malformed'))).not.toThrow()
    expect(db.prepare('SELECT type, time, value FROM vitals').all()).toEqual([{ type: 'hr', time: '2026-10-29T01:02:00.000Z', value: 61 }])
    expect(db.prepare('SELECT duration_s, stages FROM sleep_sessions').all()).toEqual([{ duration_s: 3600, stages: '[]' }])
    expect(count(db, 'exercise_sessions')).toBe(0)
    for (const junk of [null, 'x', 7, [], [1]]) expect(() => ingestHealth(db, junk)).not.toThrow()
  })

  it('webhook POST ingests sleep and vitals; a non-object JSON body still returns 200', async () => {
    const db = mk(); const app = createHealthIngest(db, 'k'.repeat(32))
    const post = (body: string) => app.request('/ingest/health', { method: 'POST', headers: { 'x-hub-key': 'k'.repeat(32) }, body })
    expect((await post(JSON.stringify(fx('hc-raw')))).status).toBe(200)
    expect([count(db, 'vitals'), count(db, 'sleep_sessions')]).toEqual([25, 1])
    for (const b of ['null', '[]', '"str"', '7']) expect((await post(b)).status).toBe(200)
    expect(count(db, 'health_raw')).toBe(5)
  })
})

describe('nightSummary', () => {
  it('raw fixture: sleep, stage minutes, hr_low rolling avg, spo2 dips, vitals means, rhr', () => {
    const db = mk(); ingestHealth(db, fx('hc-raw'))
    expect(nightSummary(db, DAY)).toMatchObject({
      day: DAY, asleep_min: 415, bed: '23:40', wake: '07:05', deep_min: 65, rem_min: 90, light_min: 260, awake_min: 30,
      hr_low: 58, hrv_avg: 42, spo2_min: 85, spo2_below90_min: 6, resp_avg: 16, skin_temp_delta: 0.2, rhr: 58,
      usual: { rhr: null, hrv_avg: null, skin_temp_delta: null }, flags: [], building: 0,
    })
  })

  it('rhr falls back to hr_low without a resting_heart_rate record', () => {
    const db = mk(); const p = fx('hc-raw'); delete p.resting_heart_rate; ingestHealth(db, p)
    expect(nightSummary(db, DAY)).toMatchObject({ hr_low: 58, rhr: 58 })
  })

  it('aggregate fixture: stage minutes from numeric stages; spo2 uses the min column', () => {
    const db = mk(); ingestHealth(db, fx('hc-aggregate'))
    expect(nightSummary(db, DAY)).toMatchObject({ asleep_min: 415, light_min: 140, deep_min: 60, rem_min: 60, awake_min: 30, spo2_min: 88, hrv_avg: 42, skin_temp_delta: 0.25 })
  })

  it('summary mode (no stages): asleep = duration, stage minutes null', () => {
    const db = mk(); ingestHealth(db, fx('hc-summary'))
    expect(nightSummary(db, DAY)).toMatchObject({ asleep_min: 330, deep_min: null, rem_min: null, light_min: null, awake_min: null, hr_low: null, spo2_min: null, spo2_below90_min: null })
  })

  it('picks the longest session across midnight in BST; an afternoon nap before and a session after 14:00 are not the night', () => {
    const db = mk(); const day = '2026-07-15'
    ingestHealth(db, { sleep: [
      { session_end_time: '2026-07-14T14:30:00Z', duration_seconds: 3600, stages: [] },  // yesterday's 15:30 BST nap: in window, shorter
      { session_end_time: '2026-07-15T06:00:00Z', duration_seconds: 450 * 60, stages: [] }, // 23:30 -> 07:00 BST
      { session_end_time: '2026-07-15T14:00:00Z', duration_seconds: 480 * 60, stages: [] }, // 15:00 BST: after the 14:00 cut-off, longer, starts as the night ends
    ] })
    expect(nightSummary(db, day)).toMatchObject({ asleep_min: 450, bed: '23:30', wake: '07:00' })
    expect(nightSummary(db, '2026-07-14')).toBeNull() // 14 July's window closes 14:00 BST; the 15:30 nap ended after it
  })

  it('same night re-sent without start_time and a different duration leaves one row', () => {
    const db = mk()
    ingestHealth(db, { sleep: [{ session_end_time: `${DAY}T07:00:00Z`, start_time: `${DAY}T00:00:00Z`, duration_seconds: 7 * 3600, stages: [] }] })
    ingestHealth(db, { sleep: [{ session_end_time: `${DAY}T07:00:00Z`, duration_seconds: 7.5 * 3600, stages: [] }] })
    expect(db.prepare('SELECT duration_s FROM sleep_sessions').all()).toEqual([{ duration_s: 27000 }])
  })

  it('hr_low needs a full 5-minute window: one low sample at wake is not hr_low', () => {
    const db = mk()
    ingestHealth(db, { sleep: [{ session_end_time: `${DAY}T07:00:00Z`, duration_seconds: 7 * 3600, stages: [] }], heart_rate: [
      { time: `${DAY}T03:00:00Z`, bpm: 60 }, { time: `${DAY}T03:05:00Z`, bpm: 60 }, { time: `${DAY}T06:58:00Z`, bpm: 40 }, { time: `${DAY}T07:00:00Z`, bpm: 40 }] })
    expect(nightSummary(db, DAY)?.hr_low).toBe(60)
  })

  it('no baseline line when tonight has no rhr/hrv/skin', () => {
    const db = mk(); ingestHealth(db, fx('hc-summary'))
    expect(nightSummary(db, DAY)?.building).toBeNull()
  })

  it('window edges (London): ends 11:59 the day before is out, 12:01 is in; 13:59 on the day is in, 14:01 is out', () => {
    const one = (end: string) => { const db = mk(); ingestHealth(db, { sleep: [{ session_end_time: end, duration_seconds: 3600, stages: [] }] }); return nightSummary(db, DAY) }
    expect(one('2026-10-28T11:59:00Z')).toBeNull()
    expect(one('2026-10-28T12:01:00Z')).not.toBeNull()
    expect(one('2026-10-29T13:59:00Z')).not.toBeNull()
    expect(one('2026-10-29T14:01:00Z')).toBeNull()
  })

  it('no session in the window -> null', () => expect(nightSummary(mk(), DAY)).toBeNull())
})

describe('baselines and flags', () => {
  it('fewer than 4 prior nights: no usual values, no flags, "building" count', () => {
    const db = mk(); prior(db, [{ rhr: 50 }, { rhr: 50 }, { rhr: 50 }]); seedNight(db, DAY, { rhr: 90 })
    expect(nightSummary(db, DAY)).toMatchObject({ usual: { rhr: null }, flags: [], building: 3 })
  })

  it('4 prior nights: usual shown, building cleared', () => {
    const db = mk(); prior(db, [{ rhr: 54 }, { rhr: 56 }, { rhr: 54 }, { rhr: 56 }]); seedNight(db, DAY, { rhr: 55 })
    expect(nightSummary(db, DAY)).toMatchObject({ usual: { rhr: 55 }, flags: [], building: null })
  })

  it('baseline ignores nights older than 7 days', () => {
    const db = mk(); prior(db, [{ rhr: 54 }, { rhr: 56 }, { rhr: 54 }, { rhr: 56 }])
    seedNight(db, addDays(DAY, -8), { rhr: 100 }); seedNight(db, DAY, { rhr: 55 })
    expect(nightSummary(db, DAY)!.usual.rhr).toBe(55)
  })

  it('resting HR flag: mean 55, SD 1 -> 56 is not flagged, 56.5 is', () => {
    for (const [rhr, flagged] of [[56, false], [56.5, true]] as const) {
      const db = mk(); prior(db, [{ rhr: 54 }, { rhr: 56 }, { rhr: 54 }, { rhr: 56 }]); seedNight(db, DAY, { rhr })
      expect(nightSummary(db, DAY)!.flags).toEqual(flagged ? ['Resting HR higher than usual'] : [])
    }
  })

  it('HRV flag: mean 45, SD 5 -> 40 is not flagged, 39.9 is', () => {
    for (const [hrv, flagged] of [[40, false], [39.9, true]] as const) {
      const db = mk(); prior(db, [{ hrv: 40 }, { hrv: 50 }, { hrv: 40 }, { hrv: 50 }]); seedNight(db, DAY, { hrv })
      expect(nightSummary(db, DAY)!.flags).toEqual(flagged ? ['HRV lower than usual'] : [])
    }
  })

  it('skin temp flag: mean 0.2, SD 0.1 -> 0.3 (not above) no, 0.4 (above SD, under +0.5) no, 0.5 yes; and +0.5 alone is not enough', () => {
    const run = (base: number[], skin: number) => { const db = mk(); prior(db, base.map((s) => ({ skin: s }))); seedNight(db, DAY, { skin }); return nightSummary(db, DAY)!.flags }
    const base = [0.1, 0.3, 0.1, 0.3]
    expect(run(base, 0.3)).toEqual([])
    expect(run(base, 0.4)).toEqual([])
    expect(run(base, 0.5)).toEqual(['Skin warmer than usual — watch for a cold'])
    expect(run([0, 1, 0, 1], 0.5)).toEqual([]) // mean 0.5, SD 0.5: +0.5 is not above the SD band
  })

  it('SpO2 is never flagged', () => {
    const db = mk(); prior(db, [{ rhr: 55 }, { rhr: 55 }, { rhr: 55 }, { rhr: 55 }])
    seedNight(db, DAY, { rhr: 55 }); ingestHealth(db, { oxygen_saturation: [{ time: `${DAY}T03:00:00Z`, percentage: 70 }] })
    expect(nightSummary(db, DAY)).toMatchObject({ spo2_min: 70, flags: [] })
  })
})

describe('day shape', () => {
  const night = (asleep_min: number, flags: string[] = []) => ({ asleep_min, flags }) as Parameters<typeof dayShape>[0]
  it('short night or any flag -> nap sentence; 6 h exactly and clean -> good-night sentence; none -> null', () => {
    expect(dayShape(night(359))).toMatch(/^Shorter or rougher night: start with an easy task, and a 15-minute nap between 1 and 3 pm would help\.$/)
    expect(dayShape(night(480, ['HRV lower than usual']))).toMatch(/^Shorter or rougher/)
    expect(dayShape(night(360))).toBe("Good night's sleep: a fine start to a full day.")
    expect(dayShape(null)).toBeNull()
  })
})

describe('/api/today and nap', () => {
  afterEach(() => vi.useRealTimers())

  it('counts a nap on its own day, separately from the night', async () => {
    const db = mk()
    const session = (start: string, end: string, min: number) => ({ start_time: start, session_end_time: end, duration_seconds: min * 60, stages: [] })
    ingestHealth(db, { sleep: [session(`${DAY}T00:15:00Z`, `${DAY}T05:34:00Z`, 319), session(`${DAY}T09:56:00Z`, `${DAY}T11:01:00Z`, 65), session(`${addDays(DAY, -1)}T15:00:00Z`, `${addDays(DAY, -1)}T15:30:00Z`, 30)] })
    expect(nightSummary(db, DAY)).toMatchObject({ asleep_min: 319 })
    expect(napMinutes(db, DAY)).toBe(65)
    expect(napMinutes(db, addDays(DAY, 1))).toBe(0)
    expect(dayShape(nightSummary(db, DAY), 65)).toMatch(/got a nap in/)
    expect(dayShape(nightSummary(db, DAY), 65)).not.toMatch(/15-minute nap/)
  })

  it('life side carries night, dayShape, healthStatus and exercise; work side none', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-29T10:00:00Z')) // pinned: the real clock could land in a written-off night
    const db = mk(); const today = localDay(new Date().toISOString()); const y = addDays(today, -1)
    ingestHealth(db, {
      sleep: [{ session_end_time: `${y}T22:00:00Z`, start_time: `${y}T14:30:00Z`, duration_seconds: 300 * 60, stages: [] }],
      heart_rate: [{ time: `${y}T20:00:00Z`, bpm: 55 }],
      exercise: [{ type: 'running', title: 'Run', start_time: `${today}T12:00:00Z`, end_time: `${today}T12:30:00Z` }],
    })
    const api = createApi(db)
    const life = await (await api.request('/api/today?side=life')).json()
    expect(life.night).toMatchObject({ asleep_min: 300 })
    expect(life.dayShape).toMatch(/^Shorter or rougher/)
    expect(life.healthStatus.types.sort()).toEqual(['hr', 'sleep'])
    expect(life.healthStatus.lastData).toBe(`${y}T22:00:00.000Z`)
    expect(life.exercise).toEqual([{ title: 'Run', min: 30 }])
    const work = await (await api.request('/api/today?side=work')).json()
    expect(work.night).toBeUndefined()
  })

  it('waiting state: no data -> night null, healthStatus empty', async () => {
    const life = await (await createApi(mk()).request('/api/today?side=life')).json()
    expect(life).toMatchObject({ night: null, dayShape: null, healthStatus: { lastData: null, types: [] }, exercise: [] })
  })

  it('healthStatus ignores rows older than 3 days', () => {
    const db = mk(); ingestHealth(db, { heart_rate: [{ time: '2026-10-20T01:00:00Z', bpm: 60 }, { time: '2026-10-28T01:00:00Z', bpm: 60 }] })
    expect(healthStatus(db, '2026-10-29T12:00:00Z')).toEqual({ lastData: '2026-10-28T01:00:00.000Z', types: ['hr'] })
    expect(healthStatus(db, '2026-11-20T12:00:00Z')).toEqual({ lastData: null, types: [] })
  })

  it('exerciseOn lists the London day\'s workouts: title or type, minutes', () => {
    const db = mk(); ingestHealth(db, fx('hc-raw'))
    ingestHealth(db, { exercise: [{ type: 'walking', start_time: '2026-10-29T12:00:00Z', end_time: '2026-10-29T12:20:00Z' }, { type: 'x', start_time: '2026-10-28T12:00:00Z', end_time: '2026-10-28T12:20:00Z' }] })
    expect(exerciseOn(db, DAY)).toEqual([{ title: 'Morning run', min: 32 }, { title: 'walking', min: 20 }])
  })

  it('exerciseOn names Health Connect number codes: 79 is a walk, an unknown number is a workout', () => {
    const db = mk()
    ingestHealth(db, { exercise: [{ type: '79', start_time: '2026-10-29T12:00:00Z', end_time: '2026-10-29T12:12:00Z' }, { type: '999', start_time: '2026-10-29T13:00:00Z', end_time: '2026-10-29T13:10:00Z' }] })
    expect(exerciseOn(db, DAY)).toEqual([{ title: 'Walk', min: 12 }, { title: 'Workout', min: 10 }])
  })

  it('Book a nap creates one Life reminder at 13:30 today; a second tap reuses it; after 13:30 it is refused', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-29T10:00:00Z'))
    const db = mk(); const api = createApi(db)
    const tap = () => api.request('/api/nap', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    const r1 = await tap(); expect(r1.status).toBe(201)
    const r2 = await tap(); expect(r2.status).toBe(200)
    expect(db.prepare('SELECT text, side, due_at, status FROM reminders').all()).toEqual([{ text: 'Nap 15 min', side: 'life', due_at: londonToUtc(DAY, '13:30'), status: 'open' }])
    vi.setSystemTime(new Date('2026-10-29T13:30:00Z'))
    expect((await tap()).status).toBe(400)
    expect(count(db, 'reminders')).toBe(1)
  })
})

describe('Pick 3 first line', () => {
  const NOW = '2026-10-29T10:31:00.000Z'
  const run = async (night: boolean) => {
    const db = mk(); const store = createStore(db)
    store.setSetting('morning_on', 'off') // the Pick on its own
    for (const title of ['client A', 'client B', 'client C']) store.addTask({ title, side: 'work', lane: 'client', estMinutes: null, firstStep: null })
    if (night) ingestHealth(db, { sleep: [{ session_end_time: '2026-10-29T06:00:00Z', duration_seconds: 300 * 60, stages: [] }] })
    const sent: string[] = []
    await sendPick(store, NOW, async (t) => { sent.push(t); return 1 })
    return sent[0]
  }
  it('starts with the day-shape sentence when a night exists; unchanged without one', async () => {
    expect((await run(true)).split('\n')[0]).toBe('Shorter or rougher night: start with an easy task, and a 15-minute nap between 1 and 3 pm would help.')
    expect((await run(true)).split('\n')[1]).toBe('Pick 3 for today:')
    expect((await run(false)).split('\n')[0]).toBe('Pick 3 for today:')
  })
})

describe('nightDetail', () => {
  it('shape: session bounds, stages, 5-minute HR means, null with no night', () => {
    const db = mk(); ingestHealth(db, fx('hc-raw'))
    const d = nightDetail(db, DAY)!
    expect(d.start).toBe('2026-10-28T23:40:00.000Z'); expect(d.end).toBe('2026-10-29T07:05:00.000Z')
    expect(d.stages).toHaveLength(6); expect(d.stages[2]).toEqual({ stage: 'deep', start: '2026-10-29T02:00:00.000Z', end: '2026-10-29T03:05:00.000Z' })
    expect(d.hr.length).toBeGreaterThan(0)
    for (const r of d.hr) expect((Date.parse(r.time) - Date.parse(d.start)) % 300_000).toBe(0)
    expect(nightDetail(mk(), DAY)).toBeNull()
  })
  it('hr buckets average the samples inside each 5 minutes from the start', () => {
    const db = mk()
    ingestHealth(db, { sleep: [{ session_end_time: '2026-10-29T07:00:00Z', start_time: '2026-10-29T01:00:00Z', duration_seconds: 21600, stages: [] }],
      heart_rate: [{ time: '2026-10-29T01:01:00Z', bpm: 60 }, { time: '2026-10-29T01:04:00Z', bpm: 50 }, { time: '2026-10-29T01:05:00Z', bpm: 70 }, { time: '2026-10-29T00:30:00Z', bpm: 99 }] })
    expect(nightDetail(db, DAY)!.hr).toEqual([{ time: '2026-10-29T01:00:00.000Z', value: 55 }, { time: '2026-10-29T01:05:00.000Z', value: 70 }])
  })
  it('history: last 14 London days oldest first, nights only, asleep minutes as core computes them', () => {
    const db = mk()
    seedNight(db, DAY, { mins: 400 }); seedNight(db, addDays(DAY, -1), { mins: 300 }); seedNight(db, addDays(DAY, -3), { mins: 420 }); seedNight(db, addDays(DAY, -14), { mins: 480 })
    const h = nightDetail(db, DAY)!.history
    expect(h).toEqual([{ day: addDays(DAY, -3), asleep_min: 420 }, { day: addDays(DAY, -1), asleep_min: 300 }, { day: DAY, asleep_min: 400 }])
    expect(h.at(-1)!.asleep_min).toBe(nightSummary(db, DAY)!.asleep_min)
  })
  it('history: a lone session in the overlap counts once, on the day the summary shows it', () => {
    const db = mk()
    ingestHealth(db, { sleep: [{ session_end_time: '2026-10-28T13:00:00Z', start_time: '2026-10-28T11:00:00Z', duration_seconds: 7200, stages: [] }] })
    expect(nightSummary(db, DAY)).not.toBeNull()
    expect(nightDetail(db, DAY)!.history.map((h) => h.day)).toEqual([DAY])
  })
  it('history: a session ending in the 12:00-14:00 overlap stays on its own day when the next has a longer night', () => {
    const db = mk()
    ingestHealth(db, { sleep: [{ session_end_time: '2026-10-28T13:00:00Z', start_time: '2026-10-28T11:00:00Z', duration_seconds: 7200, stages: [] }] })
    seedNight(db, DAY, { mins: 400 })
    expect(nightDetail(db, DAY)!.history.map((h) => h.day)).toEqual(['2026-10-28', DAY])
  })
  it('names the time of the lowest oxygen reading', () => {
    const db = mk()
    db.prepare('INSERT INTO sleep_sessions (start, end, duration_s, stages) VALUES (?, ?, ?, ?)').run(`${DAY}T01:00:00.000Z`, `${DAY}T07:00:00.000Z`, 21600, '[]')
    for (const [t, v] of [['02:00', 95], ['04:51', 88], ['06:00', 93]] as const) db.prepare("INSERT INTO vitals (type, time, value) VALUES ('spo2', ?, ?)").run(`${DAY}T${t}:00.000Z`, v)
    expect(nightSummary(db, DAY)).toMatchObject({ spo2_min: 88, spo2_min_at: '04:51' })
  })

  it('NightSummary carries none of the chart data; /api/today does', async () => {
    const db = mk(); ingestHealth(db, fx('hc-raw'))
    expect(Object.keys(nightSummary(db, DAY)!).sort()).toEqual(['asleep_min', 'awake_min', 'bed', 'building', 'day', 'deep_min', 'flags', 'hr_low', 'hrv_avg', 'light_min', 'rem_min', 'resp_avg', 'rhr', 'skin_temp_delta', 'spo2_below90_min', 'spo2_min', 'spo2_min_at', 'usual', 'wake'])
    const life = await (await createApi(mk()).request('/api/today?side=life')).json()
    expect(life.nightDetail).toBeNull()
  })
})

describe('phone_hr_at only moves on real, past readings', () => {
  it('ignores a future time and an out-of-range reading', () => {
    const db = mk()
    const at = () => (db.prepare("SELECT value FROM settings WHERE key = 'phone_hr_at'").get() as { value: string } | undefined)?.value
    ingestHealth(db, { heart_rate: [{ time: '2099-01-01T00:00:00Z', avg: 50 }, { time: '2026-10-30T06:00:00Z', avg: 0 }] })
    expect(at()).toBeUndefined()
    ingestHealth(db, { heart_rate: [{ time: '2026-10-30T06:00:00Z', avg: 50 }] })
    expect(at()).toBe('2026-10-30T06:00:00.000Z')
  })
})

describe('nightSummary with a shared cache (the talk context asks for 7 nights at once)', () => {
  const seeded = () => {
    const db = mk()
    for (let i = 0; i < 10; i++) {
      const d = addDays(DAY, -i)
      seedNight(db, d, { rhr: 50 + i, hrv: 40 + (i % 3) * 5, skin: 0.1 * (i % 4) })
      ingestHealth(db, { heart_rate: Array.from({ length: 30 }, (_, m) => ({ time: `${d}T03:${String(m).padStart(2, '0')}:00Z`, bpm: 48 + ((i + m) % 7) })) })
    }
    return db
  }
  const week = Array.from({ length: 7 }, (_, i) => addDays(DAY, -i))
  it('gives the same summary as no cache, for each of the 7 days', () => {
    const db = seeded(); const cache = new Map()
    for (const d of week) expect(nightSummary(db, d, cache)).toEqual(nightSummary(db, d))
    expect(nightSummary(db, DAY, cache)!.hr_low).not.toBeNull() // the seed really has heart-rate windows
  })
  it('works each night out once: at most 14 for the 7-day loop (154 without the cache)', () => {
    const db = seeded()
    let worked = 0
    // every night worked out reads its sleep session once
    const counting = { prepare: (sql: string) => { if (sql.includes('FROM sleep_sessions WHERE end >=')) worked++; return db.prepare(sql) } } as unknown as DatabaseSync
    const cache = new Map()
    for (const d of week) nightSummary(counting, d, cache)
    expect(worked).toBeLessThanOrEqual(14)
    expect(worked).toBeGreaterThan(0)
    worked = 0
    for (const d of week) nightSummary(counting, d)
    expect(worked).toBe(154)
  })
})
