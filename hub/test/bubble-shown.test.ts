import { describe, expect, it } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { createDeskApi } from '../src/deskApi.js'
import { createStore } from '../src/store.js'
import { shownPost } from '../web/src/desk/bubble.js'

describe('the desk "shown" post goes through the real API gate', () => {
  it('records shown_at with exactly the init the page sends', async () => {
    const db = openDb(':memory:'), store = createStore(db)
    const app = createApi(db, {})
    app.route('/', createDeskApi(store, { allowed: () => true })) // as server.ts mounts it
    db.prepare("INSERT INTO bubbles (kind, text, created_at, expires_at) VALUES ('water', 'x', '2026-12-01T12:00:00.000Z', '2026-12-01T12:10:00.000Z')").run()
    const res = await app.request('/api/desk/bubble/1/shown', shownPost)
    expect(res.status).toBe(204)
    expect((db.prepare('SELECT shown_at FROM bubbles WHERE id = 1').get() as { shown_at: string | null }).shown_at).not.toBeNull()
  })
})
