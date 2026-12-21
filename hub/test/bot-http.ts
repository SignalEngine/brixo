import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { createBot } from '../src/bot.js'
import { fakeAi } from './fakes.js'

export const CHAT = 4242
export const BOT_INFO = { id: 1, is_bot: true, first_name: 'Hub', username: 'hub_bot', can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false, has_topics_enabled: false, allows_users_to_create_topics: false, can_manage_bots: false, supports_join_request_queries: false } as const

// A bot whose HTTP layer is a stub, so every grammY transformer runs and we see exactly what would reach Telegram.
export const httpBot = (reply: (method: string, payload: any) => Response | Promise<Response>, over: { ai?: ReturnType<typeof fakeAi>; telegramOut?: () => boolean; extra?: Partial<Parameters<typeof createBot>[2]> } = {}) => {
  const store = createStore(openDb(':memory:'))
  const http: { method: string; payload: any }[] = []
  const bot = createBot('123:TEST', CHAT, {
    store, ai: over.ai ?? fakeAi({ actions: [{ type: 'note', text: 'n' }] }), transcribe: async () => '', telegramOut: over.telegramOut, ...over.extra,
    apiFetch: (async (url: string, init: { body: string }) => {
      const method = String(url).split('/').pop()!
      const payload = JSON.parse(init.body)
      http.push({ method, payload })
      return reply(method, payload)
    }) as never,
  })
  bot.botInfo = BOT_INFO as never
  return { store, bot, http }
}
export const ok = (result: unknown = { message_id: 7, date: 0, chat: { id: CHAT, type: 'private' } }) => new Response(JSON.stringify({ ok: true, result }), { headers: { 'content-type': 'application/json' } })

