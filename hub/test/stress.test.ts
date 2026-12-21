import { describe, it, expect } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'

const post = (app: ReturnType<typeof createApi>, b: unknown) =>
  app.request('/api/watch/stress', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
const hours = (f: (i: number) => number | string) => Array.from({ length: 24 }, (_, i) => f(i))
const nowS = () => Math.floor(Date.now() / 1000)

describe('stressDay on /api/today', () => {
  it('is on both sides, keeps the last reading with its time, and is null with no readings', async () => {
    const app = createApi(openDb(':memory:'))
    expect((await (await app.request('/api/today?side=work')).json()).stressDay).toBeNull()
    await post(app, { hourly: [10, 0, 30, ...Array(21).fill(0)], current: null })
    for (const side of ['work', 'life']) {
      const d = (await (await app.request(`/api/today?side=${side}`)).json()).stressDay
      expect(d.avg).toBe(20)
      expect(d.last.value).toBe(30)
      expect(d.hourly).toHaveLength(24)
    }
    await post(app, { hourly: Array(24).fill(0), current: null })
    expect((await (await app.request('/api/today?side=work')).json()).stressDay).toBeNull()
  })
})

describe('POST /api/watch/stress', () => {
  it('rejects bad hourly and bad current with 400', async () => {
    const app = createApi(openDb(':memory:'))
    for (const hourly of [undefined, [1, 2], hours(() => 101), hours(() => -1), hours(() => 1.5), hours(() => '5')]) {
      const r = await post(app, { hourly, current: null })
      expect(r.status).toBe(400)
      expect((await r.json()).error).toBe('hourly must be 24 numbers 0-100')
    }
    expect((await post(app, { hourly: hours(() => 5), current: { value: 150, time: nowS() } })).status).toBe(400)
    expect((await post(app, { hourly: hours(() => 5), current: { value: 30, time: Date.now() } })).status).toBe(400) // ms, not unix seconds
    expect((await post(app, { hourly: hours(() => 5), current: { value: 1.5, time: nowS() } })).status).toBe(400)
  })

  it('ignores zeros in avg; all zeros is fine and gives avg null', async () => {
    const app = createApi(openDb(':memory:'))
    const j = await (await post(app, { hourly: hours((i) => (i === 3 ? 20 : i === 4 ? 40 : 0)), current: null })).json()
    expect(j).toMatchObject({ avg: 30, now: null })
    const z = await post(app, { hourly: hours(() => 0), current: null })
    expect(z.status).toBe(200)
    expect(await z.json()).toMatchObject({ avg: null, now: null })
  })

  it('a current older than 2 h gives now null; value 0 is no reading', async () => {
    const app = createApi(openDb(':memory:'))
    expect((await (await post(app, { hourly: hours(() => 10), current: { value: 34, time: nowS() - 60 } })).json()).now).toBe(34)
    expect((await (await post(app, { hourly: hours(() => 10), current: { value: 34, time: nowS() - 3 * 3600 } })).json()).now).toBeNull()
    expect((await (await post(app, { hourly: hours(() => 10), current: { value: 0, time: nowS() } })).json()).now).toBeNull()
    expect((await (await post(app, { hourly: hours(() => 10), current: { value: 25, time: nowS() + 86400 } })).json()).now).toBeNull() // future clock
  })

  it('a second POST on the same day replaces the first, and the Life payload carries stress', async () => {
    const app = createApi(openDb(':memory:'))
    expect((await (await app.request('/api/today?side=life')).json()).stress).toBeNull()
    await post(app, { hourly: hours(() => 50), current: null })
    await post(app, { hourly: hours(() => 20), current: { value: 25, time: nowS() } })
    const j = await (await app.request('/api/today?side=life')).json()
    expect(j.stress).toEqual({ avg: 20, now: 25 })
  })
})
