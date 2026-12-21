import { describe, it, expect, vi } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { burnToday } from '../src/kcal.js'
import { saveWatchKcal } from '../src/night.js'

const post = (app: ReturnType<typeof createApi>, b: unknown) =>
  app.request('/api/watch/body', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
const rows = (db: ReturnType<typeof openDb>) => db.prepare("SELECT time, value FROM vitals WHERE type = 'hr' ORDER BY time").all() as { time: string; value: number }[]

describe('POST /api/watch/body', () => {
  it("ignores the watch's heart rate: its minutes can't be placed", async () => {
    const db = openDb(':memory:')
    expect((await post(createApi(db), { hr: [60, 61], from: Date.now() - 60_000, steps: 500, kcal: 40 })).status).toBe(200)
    expect(rows(db)).toEqual([])
    expect((db.prepare('SELECT count FROM steps').get() as { count: number }).count).toBe(500)
  })
  it('steps only ever go up, and the watch kcal is kept per day', async () => {
    const db = openDb(':memory:'), app = createApi(db)
    await post(app, { steps: 3000, kcal: 800 }); await post(app, { steps: 10 })
    expect((db.prepare('SELECT count FROM steps').get() as { count: number }).count).toBe(3000)
    expect((db.prepare("SELECT value FROM vitals WHERE type = 'watch_kcal'").get() as { value: number }).value).toBe(800)
  })
  it('dates the day by when the watch read it; a wrong clock falls back to arrival', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-30T00:00:03Z') })
    try {
      const db = openDb(':memory:'), app = createApi(db)
      await post(app, { steps: 12000, at: Date.parse('2026-10-29T23:59:58Z') })
      expect(db.prepare('SELECT day FROM steps').get()).toEqual({ day: '2026-10-29' })
      await post(app, { steps: 5, at: 5 })
      expect((db.prepare('SELECT day FROM steps ORDER BY day DESC').get() as { day: string }).day).toBe('2026-10-30')
    } finally { vi.useRealTimers() }
  })
  it('refuses junk and stores nothing', async () => {
    const db = openDb(':memory:'), app = createApi(db)
    for (const b of [{ steps: -1 }, { kcal: 1.5 }]) expect((await post(app, b)).status).toBe(400)
    expect(db.prepare("SELECT count(*) AS n FROM vitals").get()).toEqual({ n: 0 })
  })
  it("the watch's own calories replace heart rate on the burn; none today falls back", async () => {
    const db = openDb(':memory:'), noon = '2026-10-29T12:00:30Z'
    db.prepare("INSERT INTO vitals (type, time, value) VALUES ('rhr', '2026-10-29T03:00:00Z', 53)").run()
    for (const m of [57, 58, 59]) db.prepare("INSERT INTO vitals (type, time, value, min, max) VALUES ('hr', ?, 118, 118, 118)").run(`2026-10-29T11:${m}:00.000Z`)
    const hrOnly = burnToday(db, noon, 2400, 100, 36, null)
    expect(hrOnly.watchKcal).toBeNull()
    expect(hrOnly.byMidnight).toBeGreaterThan(2400)
    saveWatchKcal(db, 300, noon)
    expect(burnToday(db, noon, 2400, 100, 36, null)).toMatchObject({ watchKcal: 300, byMidnight: 2700 })
  })
})

describe('a watch figure that has gone quiet', () => {
  const NOON = '2026-11-02T12:00:00.000Z'
  const busyMorning = (db: ReturnType<typeof openDb>) => {
    db.prepare("INSERT INTO vitals (type, time, value) VALUES ('rhr', '2026-11-02T01:00:00.000Z', 55)").run()
    for (let m = 0; m < 180; m++) db.prepare("INSERT INTO vitals (type, time, value) VALUES ('hr', ?, 130)").run(new Date(Date.parse('2026-11-02T09:00:00.000Z') + m * 60_000).toISOString())
  }
  it('counts on its own while fresh, and heart rate can overtake it once stale', () => {
    const fresh = openDb(':memory:'), stale = openDb(':memory:')
    busyMorning(fresh); busyMorning(stale)
    saveWatchKcal(fresh, 100, '2026-11-02T11:30:00.000Z')
    saveWatchKcal(stale, 100, '2026-11-02T08:30:00.000Z')
    expect(burnToday(fresh, NOON, 2400, 100, 36, null).byMidnight).toBe(2500)
    expect(burnToday(stale, NOON, 2400, 100, 36, null).byMidnight).toBeGreaterThan(2500)
    expect(burnToday(stale, NOON, 2400, 100, 36, null).watchKcal).toBeNull()
  })
  it('a stale figure is never lowered by a smaller heart rate estimate', () => {
    const db = openDb(':memory:')
    saveWatchKcal(db, 300, '2026-11-02T06:00:00.000Z')
    expect(burnToday(db, NOON, 2400, 100, 36, null).byMidnight).toBe(2700)
  })
})
