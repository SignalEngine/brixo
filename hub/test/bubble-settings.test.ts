import { describe, expect, it, vi } from 'vitest'
import { createApi } from '../src/api.js'
import { bubbleTick } from '../src/bubbles.js'
import { openDb } from '../src/db.js'
import { createDeskApi } from '../src/deskApi.js'
import { createStore } from '../src/store.js'

const NOW = '2026-12-01T12:00:00.000Z'
function mk() {
  const store = createStore(openDb(':memory:'))
  store.setSetting('water_goal_ml', '2500'); store.setSetting('desk_last_seen', NOW)
  const api = createApi(store.db, {})
  const desk = createDeskApi(store, { allowed: () => true, now: () => NOW })
  const put = (b: unknown) => api.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
  const tick = (comment?: () => Promise<string | null>) => bubbleTick(store, NOW, { events: async () => [], talkOpen: () => false, ...(comment ? { comment } : {}) })
  return { store, api, desk, put, tick, rows: () => store.db.prepare('SELECT kind FROM bubbles WHERE outcome IS NULL OR outcome NOT LIKE \'skipped:%\'').all() }
}

describe('bubble settings (fix 6)', () => {
  it('the three settings default to on and take only on or off', async () => {
    const r = mk()
    expect(await (await r.api.request('/api/settings')).json()).toMatchObject({ bubbles: 'on', bubble_beep: 'on', bubble_comments: 'on' })
    for (const k of ['bubbles', 'bubble_beep', 'bubble_comments']) {
      expect((await r.put({ [k]: 'off' })).status).toBe(200)
      expect((await r.put({ [k]: 'on' })).status).toBe(200)
      for (const bad of ['maybe', '', 1, true]) expect((await r.put({ [k]: bad })).status).toBe(400)
    }
  })
  it('the five pop-up switches: their defaults, on or off only, and water follows the health extra', async () => {
    const r = mk()
    const get = async () => (await r.api.request('/api/settings')).json()
    expect(await get()).toMatchObject({ bubble_water: 'on', bubble_race: 'on', bubble_wind_down: 'on', bubble_gym: 'off', bubble_meals: 'off' })
    for (const k of ['bubble_water', 'bubble_race', 'bubble_wind_down', 'bubble_gym', 'bubble_meals']) {
      for (const bad of ['maybe', '', 1, true]) expect((await r.put({ [k]: bad })).status).toBe(400)
      for (const v of ['off', 'on']) { expect((await r.put({ [k]: v })).status).toBe(200); expect(await get()).toMatchObject({ [k]: v }) }
    }
    vi.stubEnv('HUB_FEATURES', 'mail')
    expect(await (await mk().api.request('/api/settings')).json()).toMatchObject({ bubble_water: 'off' })
    vi.unstubAllEnvs()
  })
  it('bubbles off through the settings route: the tick makes nothing; on again: it makes one', async () => {
    const r = mk()
    await r.put({ bubbles: 'off' }); await r.tick()
    expect(r.rows()).toHaveLength(0)
    await r.put({ bubbles: 'on' }); await r.tick()
    expect(r.rows()).toHaveLength(1)
  })
  it('bubble_comments off: a comment bubble is never made', async () => {
    const r = mk()
    r.store.setSetting('water_nudge', 'off') // nothing else is due, so a comment is the only candidate
    let asked = 0
    const comment = async () => { asked++; return 'Quiet one today.' }
    await r.put({ bubble_comments: 'off' }); await r.tick(comment)
    expect(asked).toBe(0)
    expect(r.rows().filter((x: any) => x.kind === 'comment')).toHaveLength(0)
  })
  it('bubble_beep off: the status bubble carries beep:false; on: it does not', async () => {
    const r = mk()
    await r.tick()
    const get = async () => ((await (await r.desk.request('/api/desk/status')).json()) as any).bubble
    expect(await get()).not.toHaveProperty('beep', false)
    await r.put({ bubble_beep: 'off' })
    expect(await get()).toMatchObject({ beep: false })
  })
})
