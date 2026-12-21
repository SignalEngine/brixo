import { describe, expect, it } from 'vitest'
import { openDb } from '../src/db.js'
import { createDeskApi } from '../src/deskApi.js'
import { createStore } from '../src/store.js'
import { addMemory } from '../src/turns.js'

const NOW = '2026-12-01T12:00:00.000Z'
const at = (s: number) => new Date(Date.parse(NOW) + s * 1000).toISOString()
function mk() {
  const store = createStore(openDb(':memory:'))
  const clock = { t: NOW }
  const app = createDeskApi(store, { allowed: () => true, now: () => clock.t })
  const status = async () => (await (await app.request('/api/desk/status')).json()) as any
  return { store, clock, status }
}

describe('memory flash (fix 9)', () => {
  it('no memory saved: null', async () => { expect((await mk().status()).memory).toBeNull() })
  it('a memory saved just now shows its first 6 words, for 90 s, with its id', async () => {
    const r = mk()
    addMemory(r.store.db, 'Sam is my cousin and lives near the canal', NOW)
    expect((await r.status()).memory).toEqual({ id: 1, text: 'Sam is my cousin and lives', at: NOW })
    r.clock.t = at(89); expect((await r.status()).memory).not.toBeNull()
    r.clock.t = at(91); expect((await r.status()).memory).toBeNull()
  })
  it('a short memory is shown whole; an older one is never shown', async () => {
    const r = mk()
    addMemory(r.store.db, 'No dairy', at(-120))
    expect((await r.status()).memory).toBeNull()
    addMemory(r.store.db, 'No dairy', NOW)
    expect((await r.status()).memory).toMatchObject({ text: 'No dairy' })
  })
})
