import { describe, it, expect, vi } from 'vitest'
import { createApi } from '../src/api.js'
import { addTurn } from '../src/turns.js'
import { httpBot, ok } from './bot-http.js'

const OWNER = { 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' }
// fix 1: every key that drives a device, the stack, the PC or mail is owner only on /api/chat/key.
describe('/api/chat/key owner gate', () => {
  const KEYS = ['ht:off:main bedroom', 'ht:on:main bedroom', 'ht:all', 'md:5', 'mt:a:5', 'mt:f:5', 'mt:d:5']
  for (const data of KEYS) {
    it(`${data}: non-owner 403, handler not called; owner reaches it`, async () => {
      const t = httpBot(() => ok())
      const turnId = addTurn(t.store.db, { at: '2026-11-15T10:00:00.000Z', source: 'push', who: 'lily', text: 'x', keys: [{ text: 'k', data }] })!
      const chatKey = vi.fn(async () => {})
      const app = createApi(t.store.db, { chatKey, rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } })
      const post = (who: Record<string, string>) => app.request('/api/chat/key', { method: 'POST', headers: { 'content-type': 'application/json', ...who }, body: JSON.stringify({ turnId, data }) })
      expect((await post({})).status).toBe(403)
      expect(chatKey).not.toHaveBeenCalled()
      expect((await post(OWNER)).status).toBe(200)
      expect(chatKey).toHaveBeenCalledWith(data)
    })
  }
})
