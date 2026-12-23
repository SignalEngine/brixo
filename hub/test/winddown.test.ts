import { describe, it, expect } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { bedtimeEstimate, winddownTick } from '../src/winddown.js'

// November: London is GMT, so London time = UTC.
const setup = () => { const store = createStore(openDb(':memory:')); return { store, db: store.db } }
const sleep = (db: ReturnType<typeof openDb>, start: string) => db.prepare("INSERT INTO sleep_sessions (start, end, duration_s, stages) VALUES (?, ?, 25000, '[]')").run(start, new Date(Date.parse(start) + 25_000_000).toISOString())
// Starts on the nights before 2026-11-06 at the given London HH:MM (after midnight = the next calendar day).
const nights = (db: ReturnType<typeof openDb>, times: string[]) => times.forEach((t, i) => {
  const night = `2026-11-0${5 - i}`
  const after = t < '12:00'
  sleep(db, `${after ? `2026-11-0${6 - i}` : night}T${t}:00.000Z`)
})
const meal = (db: ReturnType<typeof openDb>, at: string, isDrink = 0) => db.prepare("INSERT INTO logs (kind, side, name, kcal, raw, at, is_drink) VALUES ('meal', 'life', 'x', 300, 'x', ?, ?)").run(at, isDrink)
const run = async (store: ReturnType<typeof createStore>, now: string) => { const sent: string[] = []; await winddownTick(store, now, async (t) => void sent.push(t)); return sent }

describe('bedtimeEstimate', () => {
  it('is the median start of the last nights, across midnight', () => {
    const { db } = setup()
    nights(db, ['23:00', '23:30', '00:30', '23:15', '23:45']) // sorted on the noon-to-noon axis: 23:00 23:15 23:30 23:45 00:30
    expect(bedtimeEstimate(db, '2026-11-06')).toBe('23:30')
  })
  it('averages the middle two of an even count, and ignores naps and old nights', () => {
    const { db } = setup()
    nights(db, ['23:00', '23:10', '23:20', '23:40', '23:50', '00:10']) // middle two 23:20 and 23:40
    sleep(db, '2026-11-05T14:00:00.000Z') // an afternoon nap
    sleep(db, '2026-10-20T01:00:00.000Z') // more than 14 nights back
    expect(bedtimeEstimate(db, '2026-11-06')).toBe('23:30')
  })
  it('counts a night with two sessions once, by its earliest start', () => {
    const { db } = setup()
    nights(db, ['23:00', '23:00', '23:00', '23:00'])
    sleep(db, '2026-11-05T22:50:00.000Z'); sleep(db, '2026-11-06T02:00:00.000Z') // same two nights, a second wake-and-resleep session
    expect(bedtimeEstimate(db, '2026-11-06')).toBe('23:00') // 4 nights: fallback
    db.prepare("INSERT INTO settings (key, value) VALUES ('bedtime', '22:15')").run()
    expect(bedtimeEstimate(db, '2026-11-06')).toBe('22:15')
  })
  it('falls back to the bedtime setting (default 23:00) with fewer than 5 nights', () => {
    const { db } = setup()
    nights(db, ['22:00', '22:00', '22:00', '22:00'])
    expect(bedtimeEstimate(db, '2026-11-06')).toBe('23:00')
    db.prepare("INSERT INTO settings (key, value) VALUES ('bedtime', '23:40')").run()
    expect(bedtimeEstimate(db, '2026-11-06')).toBe('23:40')
  })
})

describe('the wind-down push', () => {
  const AT = '2026-11-06T22:15:30.000Z' // default bedtime 23:00, minus 45 min
  it('waits until bedtime minus 45 min, then sends once for the night', async () => {
    const { store } = setup()
    expect(await run(store, '2026-11-06T22:10:00.000Z')).toEqual([])
    expect(await run(store, AT)).toHaveLength(1)
    expect(await run(store, '2026-11-06T22:40:00.000Z')).toEqual([])
    expect(await run(store, '2026-11-07T22:15:30.000Z')).toHaveLength(1) // next night
  })
  it('on the spring clock-change day the 22:15 London tick is 21:15Z, not 22:15Z', async () => {
    const { store } = setup() // 2026-03-29: clocks go forward at 01:00; London is BST (UTC+1) by evening
    expect(await run(store, '2026-03-29T20:30:00.000Z')).toEqual([])
    expect(await run(store, '2026-03-29T21:15:30.000Z')).toHaveLength(1)
  })
  it('does not send late, after the bedtime has passed', async () => {
    const { store } = setup()
    expect(await run(store, '2026-11-06T23:30:00.000Z')).toEqual([])
  })
  it('toggle off (winddown_on = 0) sends nothing; unset means on', async () => {
    const { store } = setup()
    store.setSetting('winddown_on', '0')
    expect(await run(store, AT)).toEqual([])
    store.setSetting('winddown_on', '1')
    expect(await run(store, AT)).toHaveLength(1)
  })
  it('a bedtime after midnight still sends the evening before', async () => {
    const { store } = setup()
    store.setSetting('bedtime', '00:30')
    expect(await run(store, '2026-11-06T23:40:00.000Z')).toEqual([]) // 23:45 is the time
    expect(await run(store, '2026-11-06T23:50:00.000Z')).toHaveLength(1)
    expect(await run(store, '2026-11-07T00:05:00.000Z')).toEqual([]) // same night, already sent
  })
  it('a failed send is retried on the next tick', async () => {
    const { store } = setup()
    await expect(winddownTick(store, AT, async () => { throw new Error('down') })).rejects.toThrow('down')
    expect(await run(store, '2026-11-06T22:20:00.000Z')).toHaveLength(1)
  })
  it('adds the snack line only with a gap of 3 h or more since a meal, or no meal today', async () => {
    const tip = (t: string) => t.split('\n').at(-1)
    const a = setup()
    meal(a.db, '2026-11-06T19:20:00.000Z') // 2 h 55 min before 22:15:30... not yet 3 h
    const recent = (await run(a.store, AT))[0]
    expect(recent).not.toContain('snack')
    expect(recent.split('\n')).toHaveLength(2)
    const b = setup()
    meal(b.db, '2026-11-06T19:15:00.000Z') // exactly 3 h 0 min 30 s
    expect((await run(b.store, AT))[0]).toContain('Last ate at 19:15. A small planned snack now (yoghurt, oats or a banana) can stop hunger waking you.')
    const c = setup()
    expect((await run(c.store, AT))[0]).toContain('Nothing logged since this morning. A small planned snack now')
    const d = setup()
    meal(d.db, '2026-11-05T19:00:00.000Z') // yesterday's meal is not "today"
    expect((await run(d.store, AT))[0]).toContain('Nothing logged since this morning.')
    const e = setup()
    meal(e.db, '2026-11-06T22:00:00.000Z', 1) // a drink is not a meal
    expect((await run(e.store, AT))[0]).toContain('Nothing logged since this morning.')
    expect(tip(recent)).toMatch(/\.$/)
  })
  it('starts with the fixed line and rotates four tips by day, with no extra line', async () => {
    const first = new Set<string>()
    for (const d of ['06', '07', '08', '09', '10']) {
      const { store } = setup()
      const t = (await run(store, `2026-11-${d}T22:15:30.000Z`))[0]
      expect(t.startsWith('Wind down: bed in about 45 min.\n')).toBe(true)
      first.add(t.split('\n').at(-1)!)
    }
    expect(first.size).toBe(4) // 5 days, 4 tips: the 5th repeats the 1st
  })
})

describe('winddown_on setting', () => {
  it('is in the settings API, defaults to on, accepts 1 and 0 only', async () => {
    const app = createApi(openDb(':memory:'))
    const put = (b: unknown) => app.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
    expect((await (await app.request('/api/settings')).json() as any).winddown_on).toBe('1')
    expect((await put({ winddown_on: 'off' })).status).toBe(400)
    expect((await put({ winddown_on: '0' })).status).toBe(200)
    expect((await (await app.request('/api/settings')).json() as any).winddown_on).toBe('0')
  })
})

describe('at the desk the pop-up asks instead', () => {
  const AT = '2026-12-01T22:20:00.000Z'
  const hub = (seenSecondsAgo: number, set: Record<string, string> = {}) => {
    const store = createStore(openDb(':memory:'))
    store.setSetting('desk_last_seen', new Date(Date.parse(AT) - seenSecondsAgo * 1000).toISOString())
    for (const [k, v] of Object.entries(set)) store.setSetting(k, v)
    return store
  }
  const plus = (iso: string, min: number) => new Date(Date.parse(iso) + min * 60_000).toISOString()
  const LEAD = '2026-12-01T22:15:00.000Z' // default bedtime 23:00, minus 45 min
  const tickAt = async (store: ReturnType<typeof hub>, at: string, desk = true) => {
    store.setSetting('desk_last_seen', desk ? at : '')
    return [(await run(store, at)).length, store.getSetting('winddown_sent_day', '') !== '']
  }
  const popUp = (store: ReturnType<typeof hub>, at: string, shown: boolean, outcome: string | null = null) =>
    store.db.prepare("INSERT INTO bubbles (kind, text, created_at, shown_at, expires_at, answered_at, outcome) VALUES ('wind_down', 'x', ?, ?, ?, ?, ?)").run(at, shown ? at : null, plus(at, 10), outcome ? at : null, outcome)

  it('at the desk with nothing drawn: waits 20 min for the pop-up, then pings', async () => {
    const store = hub(0)
    popUp(store, LEAD, false); popUp(store, LEAD, false, 'skipped:gap')
    expect(await tickAt(store, LEAD)).toEqual([0, false])
    expect(await tickAt(store, plus(LEAD, 19))).toEqual([0, false])
    store.setSetting('desk_last_seen', plus(LEAD, 20))
    expect((await run(store, plus(LEAD, 20)))[0]).toMatch(/^Wind down: bed in about 25 min\.\n/) // counted from now
    expect(store.getSetting('winddown_sent_day', '')).not.toBe('')
  })
  it('leaves the desk before anything is drawn: the ping goes out then', async () => {
    const store = hub(0)
    await tickAt(store, LEAD)
    expect(await tickAt(store, plus(LEAD, 5), false)).toEqual([1, true])
  })
  it('drawn or "Not now": no ping and the night is spent', async () => {
    const drawn = hub(0); popUp(drawn, LEAD, true)
    expect(await tickAt(drawn, plus(LEAD, 1))).toEqual([0, false]) // still on his face
    expect(await tickAt(drawn, plus(LEAD, 11))).toEqual([0, true])
    const refused = hub(0); popUp(refused, plus(LEAD, -180), true, 'no')
    expect(await tickAt(refused, LEAD, false)).toEqual([0, true])
    const lastNight = hub(0); popUp(lastNight, plus(LEAD, -1440), true, 'no')
    expect(await tickAt(lastNight, LEAD, false)).toEqual([1, true])
  })
  it('a bedtime after midnight: a refusal before midnight holds the ping after it', async () => {
    const store = hub(0); store.setSetting('bedtime', '00:30')
    popUp(store, '2026-12-01T20:00:00.000Z', false, 'no')
    expect(await tickAt(store, '2026-12-02T00:05:00.000Z', false)).toEqual([0, true])
  })
  it('switch off or bubbles off: no wait at the desk', async () => {
    for (const k of ['bubble_wind_down', 'bubbles']) expect(await tickAt(hub(0, { [k]: 'off' }), LEAD), k).toEqual([1, true])
  })
  it('a failed send after the wait retries', async () => {
    const store = hub(0); store.setSetting('desk_last_seen', plus(LEAD, 20))
    await expect(winddownTick(store, plus(LEAD, 20), async () => { throw new Error('down') })).rejects.toThrow()
    expect(store.getSetting('winddown_sent_day', '')).toBe('')
    expect(await run(store, plus(LEAD, 20))).toHaveLength(1)
  })
})

