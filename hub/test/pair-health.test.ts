import { describe, expect, it } from 'vitest'
import { openDb } from '../src/db.js'
import { ingestBrixoSleep } from '../src/night.js'
import { parseHealth, saveHealth, type HealthPost } from '../src/pairHealth.js'

const mk = () => openDb(':memory:')
const post = (steps: number | null, minutes: number | null, connected = true): HealthPost => ({
  connected, day: '2026-12-09', steps,
  sleep: minutes === null ? null : { start: '2026-12-08T22:00:00+00:00', end: '2026-12-09T05:00:00+00:00', minutes },
})
const steps = (db: ReturnType<typeof mk>) => db.prepare('SELECT count, at FROM steps WHERE day = ?').get('2026-12-09')
const nights = (db: ReturnType<typeof mk>) => db.prepare('SELECT start, end, duration_s, stages FROM sleep_sessions').all()
const setting = (db: ReturnType<typeof mk>, k: string) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(k) as { value: string } | undefined)?.value

describe('parseHealth', () => {
  it('accepts a whole body and null parts, refuses anything else', () => {
    expect(parseHealth({ connected: true, day: '2026-12-09', steps: 100 })).toEqual({ connected: true, day: '2026-12-09', steps: 100, sleep: null })
    expect(parseHealth({ connected: true, day: '2026-12-09', steps: -1 })).toBeNull()
    expect(parseHealth({ connected: true, day: '09/12/2026' })).toBeNull()
    expect(parseHealth({ connected: 'yes', day: '2026-12-09' })).toBeNull()
    expect(parseHealth({ connected: true, day: '2026-12-09', sleep: { start: 'x', end: 'y', minutes: 5 } })).toBeNull()
  })
})

describe('F8: dates must be real', () => {
  const sleep = (start: string, end: string, minutes: number) => ({ connected: true, day: '2026-12-09', sleep: { start, end, minutes } })
  it('refuses an impossible day', () => {
    for (const day of ['2026-02-31', '2026-13-01', '2026-00-10', '2025-02-29']) expect(parseHealth({ connected: true, day })).toBeNull()
    expect(parseHealth({ connected: true, day: '2028-02-29' })).not.toBeNull()
  })
  it('sleep times need a zone, end after start, and minutes no more than 5 over the span', () => {
    expect(parseHealth(sleep('2026-12-08T22:00:00Z', '2026-12-09T05:00:00Z', 420))).not.toBeNull()
    expect(parseHealth(sleep('2026-12-08T22:00:00+01:00', '2026-12-09T05:04:00+01:00', 420))).not.toBeNull()
    expect(parseHealth(sleep('2026-12-08T22:00:00', '2026-12-09T05:00:00', 420))).toBeNull() // no zone
    expect(parseHealth(sleep('2026-12-08', '2026-12-09', 420))).toBeNull()
    expect(parseHealth(sleep('2026-12-09T05:00:00Z', '2026-12-08T22:00:00Z', 420))).toBeNull() // end before start
    expect(parseHealth(sleep('2026-12-08T22:00:00Z', '2026-12-09T05:00:00Z', 300))).not.toBeNull() // asleep time is less than the span: wake gaps (was refused before the 2026-12-18 fix)
    expect(parseHealth(sleep('2026-12-08T22:00:00Z', '2026-12-09T05:06:00Z', 420))).not.toBeNull() // 426 span, 420 asleep: fine (was refused before the fix)
    expect(parseHealth(sleep('2026-12-08T22:00:00Z', '2026-12-09T05:00:00Z', 426))).toBeNull() // span + 6
    expect(parseHealth(sleep('2026-12-08T22:00:00Z', '2026-12-09T05:00:00Z', 425))).not.toBeNull() // span + 5
  })
})

describe('F7: a night goes through the same reconciliation as the other sources', () => {
  const night = (start: string, end: string, minutes: number): HealthPost => ({ connected: true, day: '2026-12-09', steps: null, sleep: { start, end, minutes } })
  it('22:00-05:00 then 22:05-05:00 is one night (the newest post)', () => {
    const db = mk()
    saveHealth(db, night('2026-12-08T22:00:00Z', '2026-12-09T05:00:00Z', 420), 'a')
    saveHealth(db, night('2026-12-08T22:05:00Z', '2026-12-09T05:00:00Z', 415), 'b')
    expect(nights(db)).toEqual([{ start: '2026-12-08T22:05:00.000Z', end: '2026-12-09T05:00:00.000Z', duration_s: 24900, stages: '[]' }])
  })
})

describe('saveHealth writes the Hub tables', () => {
  it('steps keep the larger count', () => {
    const db = mk(); saveHealth(db, post(9000, null), 'a'); saveHealth(db, post(2000, null), 'b')
    expect(steps(db)).toEqual({ count: 9000, at: 'a' })
  })
  it('a night is ISO UTC, minutes*60 seconds, empty stages; a repeat is ignored', () => {
    const db = mk(); saveHealth(db, post(null, 420), 'a'); saveHealth(db, post(null, 420), 'b')
    expect(nights(db)).toEqual([{ start: '2026-12-08T22:00:00.000Z', end: '2026-12-09T05:00:00.000Z', duration_s: 25200, stages: '[]' }])
  })
  it('connected:false writes nothing', () => {
    const db = mk(); saveHealth(db, post(5000, 400, false), 'a')
    expect(steps(db)).toBeUndefined(); expect(nights(db)).toEqual([]); expect(setting(db, 'health_connected')).toBeUndefined()
  })
  it('a connected post sets the two settings even with no rows', () => {
    const db = mk(); saveHealth(db, post(null, null), 'now')
    expect([setting(db, 'health_connected'), setting(db, 'health_last_post')]).toEqual(['1', 'now'])
  })
})

describe('a night posted twice with start times 5 min apart (report only)', () => {
  it('leaves one row in sleep_sessions', () => {
    const db = mk()
    ingestBrixoSleep(db, '2026-12-08T22:00:00.000Z', '2026-12-09T05:30:00.000Z', 450)
    ingestBrixoSleep(db, '2026-12-08T22:05:00.000Z', '2026-12-09T05:30:00.000Z', 445)
    const n = (db.prepare('SELECT count(*) AS n FROM sleep_sessions').get() as { n: number }).n
    console.log('SLEEP ROWS after two posts 5 min apart:', n)
    expect(n).toBe(1)
  })
})

// The body the Hub Desk app builds: copied verbatim from desk-app HealthBodyTest.kt:15 (432 asleep in a 440 min span).
describe('the Hub Desk app body', () => {
  const body = '{"connected":true,"day":"2026-12-08","steps":0,"sleep":{"start":"2026-12-07T23:10:00Z","end":"2026-12-08T06:30:00Z","minutes":432}}'
  it('parseHealth accepts the exact string HealthBody.kt builds, and it saves', () => {
    const p = parseHealth(JSON.parse(body))
    expect(p).toEqual({ connected: true, day: '2026-12-08', steps: 0, sleep: { start: '2026-12-07T23:10:00Z', end: '2026-12-08T06:30:00Z', minutes: 432 } })
    const db = mk(); saveHealth(db, p!, 'now')
    expect(nights(db)).toHaveLength(1)
  })
  it('minutes = span + 6 is refused', () => {
    expect(parseHealth(JSON.parse(body.replace('"minutes":432', '"minutes":446')))).toBeNull()
  })
})

describe('r1: the sleep span is bounded (night.ts deletes every stored night inside start..end)', () => {
  const sl = (start: string, end: string, minutes: number) => ({ connected: true, day: '2026-12-09', sleep: { start, end, minutes } })
  it('a year-long body is refused and three stored nights survive', () => {
    const db = mk()
    for (const d of ['04', '05', '06']) saveHealth(db, { connected: true, day: `2026-12-${d}`, steps: null, sleep: { start: `2026-12-0${+d - 1}T22:00:00Z`, end: `2026-12-${d}T05:00:00Z`, minutes: 420 } }, 'a')
    expect(parseHealth(sl('2025-12-08T22:00:00Z', '2026-12-09T05:00:00Z', 1560))).toBeNull()
    expect(nights(db)).toHaveLength(3)
  })
  it('26 h exactly is accepted, 26 h 10 min is refused', () => {
    expect(parseHealth(sl('2026-12-08T03:00:00Z', '2026-12-09T05:00:00Z', 1560))).not.toBeNull()
    expect(parseHealth(sl('2026-12-08T02:50:00Z', '2026-12-09T05:00:00Z', 1560))).toBeNull()
  })
  it('a 2-session night with a 3 h wake gap inside 12 h is accepted', () => {
    expect(parseHealth(sl('2026-12-08T22:00:00Z', '2026-12-09T10:00:00Z', 540))).not.toBeNull()
  })
})
