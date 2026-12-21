import { describe, expect, it } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'

const mk = () => {
  const api = createApi(createStore(openDb(':memory:')).db, {})
  const put = (b: unknown) => api.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
  const get = async () => (await api.request('/api/settings')).json() as Promise<Record<string, string>>
  return { put, get }
}

describe('look settings (accent, body)', () => {
  it('start unset: GET leaves them out until one is stored', async () => {
    const r = mk()
    const s = await r.get()
    expect('accent' in s).toBe(false); expect('body' in s).toBe(false)
  })
  it('accent: every preset saves and comes back; anything else is a 400', async () => {
    const r = mk()
    for (const a of ['teal', 'blue', 'purple', 'pink', 'lime', 'red', 'yellow', 'white']) { expect((await r.put({ accent: a })).status).toBe(200); expect((await r.get()).accent).toBe(a) }
    await r.put({ accent: 'blue' })
    for (const bad of ['orange', '', 'Blue', 1, null]) expect((await r.put({ accent: bad })).status).toBe(400)
    expect((await r.get()).accent).toBe('blue')
  })
  it('body: black or white only', async () => {
    const r = mk()
    expect((await r.put({ body: 'white' })).status).toBe(200)
    expect((await r.get()).body).toBe('white')
    for (const bad of ['grey', '', 1]) expect((await r.put({ body: bad })).status).toBe(400)
  })
  it('a typo key is still unknown', async () => { expect((await mk().put({ accnt: 'blue' })).status).toBe(400) })
})
