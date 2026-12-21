// Brixo 2b A6: the sheet sends only the keys he changed, so an untouched key keeps following its default (water_nudge follows health).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { settingsPayload } from '../web/src/voiceView.js'
import type { Settings } from '../web/src/types.js'

afterEach(() => vi.unstubAllEnvs())

const mk = () => {
  const api = createApi(createStore(openDb(':memory:')).db, {})
  const put = (b: unknown) => api.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
  const get = async () => (await api.request('/api/settings')).json() as Promise<Settings>
  return { put, get }
}

describe('settings sheet save', () => {
  it('health off: save the sheet, then turn health on: the water nudge default follows health', async () => {
    vi.stubEnv('HUB_FEATURES', 'work')
    const r = mk()
    const loaded = await r.get()
    expect(loaded.water_nudge).toBe('off')
    const edited = { ...loaded, focus_min: '25' } as Settings // he changed one thing and pressed Save
    const payload = settingsPayload(edited, '', loaded.brixo_mood, loaded)
    expect(payload).toEqual({ focus_min: '25' })
    expect((await r.put(payload)).status).toBe(200)
    vi.stubEnv('HUB_FEATURES', 'work,health')
    const after = await r.get()
    expect(after.focus_min).toBe('25')
    expect(after.water_nudge).toBe('on')
  })
  it('without the loaded copy the whole sheet goes up and pins the default (what the fix prevents)', async () => {
    vi.stubEnv('HUB_FEATURES', 'work')
    const r = mk()
    const loaded = await r.get()
    await r.put(settingsPayload(loaded, '', loaded.brixo_mood))
    vi.stubEnv('HUB_FEATURES', 'work,health')
    expect((await r.get()).water_nudge).toBe('off')
  })
  it('a changed voice pick and a changed mood still go up', () => {
    const loaded = { focus_min: '20', assistant_name: 'Brixo', brixo_mood: 'normal', voice_id: '' } as unknown as Settings
    expect(settingsPayload({ ...loaded, brixo_mood: 'grumpy' }, 'v1', 'normal', loaded)).toEqual({ brixo_mood: 'grumpy', voice_id: 'v1' })
  })
})
