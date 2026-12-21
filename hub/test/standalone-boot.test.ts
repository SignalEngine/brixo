import { describe, expect, it, vi } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { createBot, parseTelegramConfig } from '../src/bot.js'
import { fakeAi } from './fakes.js'

const localDeps = () => {
  const store = createStore(openDb(':memory:'))
  const network = vi.fn(async () => { throw new Error('network must be disabled') })
  const spotify = {
    status: async () => ({ connected: false }),
    command: async () => ({ ok: false, reply: 'Spotify is not connected.' }),
  } as any
  const bot = createBot(null, null, {
    store, ai: fakeAi(), transcribe: async () => '', spotify, telegramOut: () => true,
    apiFetch: network as never,
  })
  return { store, bot, network }
}

describe('standalone Telegram configuration', () => {
  it.each([
    [{}, null],
    [{ TELEGRAM_BOT_TOKEN: ' ', ALLOWED_CHAT_ID: '\t' }, null],
    [{ TELEGRAM_BOT_TOKEN: 'abc:token', ALLOWED_CHAT_ID: '4242' }, { token: 'abc:token', chatId: 4242 }],
    [{ TELEGRAM_BOT_TOKEN: 'abc:token', ALLOWED_CHAT_ID: '-100123' }, { token: 'abc:token', chatId: -100123 }],
  ])('parses valid environment pair %#', (env, expected) => {
    expect(parseTelegramConfig(env as NodeJS.ProcessEnv)).toEqual(expected)
  })

  it.each([
    [{ TELEGRAM_BOT_TOKEN: 'abc:token' }, 'ALLOWED_CHAT_ID'],
    [{ ALLOWED_CHAT_ID: '42' }, 'TELEGRAM_BOT_TOKEN'],
    [{ TELEGRAM_BOT_TOKEN: 'abc:token', ALLOWED_CHAT_ID: '0' }, 'nonzero safe integer'],
    [{ TELEGRAM_BOT_TOKEN: 'abc:token', ALLOWED_CHAT_ID: '1.5' }, 'nonzero safe integer'],
    [{ TELEGRAM_BOT_TOKEN: 'abc:token', ALLOWED_CHAT_ID: '9007199254740992' }, 'nonzero safe integer'],
  ])('rejects invalid environment %#', (env, expected) => {
    expect(() => parseTelegramConfig(env as NodeJS.ProcessEnv)).toThrow(expected)
  })

  it('stores local pushes and runs app callbacks without any Telegram request', async () => {
    const { store, bot, network } = localDeps()
    store.setSetting('telegram_out', 'on')

    await bot.push('Reminder from local Hub', [{ text: 'Open', data: 'mu:toggle' }])
    const before = store.db.prepare("SELECT source, who, text FROM lily_turns WHERE source = 'push'").all()
    expect(before).toHaveLength(1)
    expect(before[0]).toMatchObject({ source: 'push', who: 'lily', text: 'Reminder from local Hub' })

    await bot.chatKey('mu:toggle')
    const after = store.db.prepare("SELECT source, who, text FROM lily_turns WHERE source = 'push' ORDER BY id").all()
    expect(after).toHaveLength(2)
    expect(after[1]).toMatchObject({ source: 'push', who: 'lily', text: 'Spotify is not connected.' })
    await bot.sendMessage('direct message')
    await bot.deliver('direct delivery', {})
    expect(network).not.toHaveBeenCalled()
  })

  it('keeps configured transport and injected fetch active', async () => {
    const store = createStore(openDb(':memory:'))
    const requests: string[] = []
    const bot = createBot('123:TEST', 4242, {
      store, ai: fakeAi(), transcribe: async () => '',
      apiFetch: (async (input: string | URL | Request) => {
        requests.push(String(input))
        return new Response(JSON.stringify({ ok: true, result: { message_id: 17, date: 0, chat: { id: 4242, type: 'private' }, text: 'configured' } }), { headers: { 'content-type': 'application/json' } })
      }) as never,
    })
    await bot.sendMessage('configured')
    expect(requests).toHaveLength(1)
    expect(requests[0]).toContain('/bot123:TEST/sendMessage')
  })
})
