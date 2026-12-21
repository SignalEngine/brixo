import { describe, it, expect, vi } from 'vitest'
import { createBot } from '../src/bot.js'
import { openDb } from '../src/db.js'
import type { Heater } from '../src/heater.js'
import { createStore } from '../src/store.js'
import { chatTurns } from '../src/turns.js'
import { BOT_INFO, CHAT, ok } from './bot-http.js'
import { fakeAi } from './fakes.js'

const setup = (down = false) => {
  const store = createStore(openDb(':memory:'))
  const fail = async () => { throw new Error('heater unavailable') }
  const heater = {
    status: vi.fn(down ? fail : async () => [{ name: 'main bedroom', on: true, set: 21, room: 19, mode: 'High', fault: 0 }, { name: 'bedroom 2', on: false, set: 20, room: 18, mode: 'Low', fault: 0 }]),
    set: vi.fn(async (a: { name?: string; on?: boolean }) => (a.name ? { ok: true, name: a.name, on: a.on, set: 21, room: 19 } : { ok: true, all: [] })),
  } satisfies Heater
  const bot = createBot('123:TEST', CHAT, { store, ai: fakeAi({ actions: [] }), transcribe: async () => '', heater, apiFetch: (async () => ok()) as never })
  bot.botInfo = BOT_INFO as never
  return { store, bot, heater }
}
const lastLily = (store: ReturnType<typeof createStore>) => chatTurns(store.db, {}).filter((t) => t.who === 'lily').at(-1)?.text

describe('ht: buttons', () => {
  it('turns a listed heater off and says so', async () => {
    const { bot, heater, store } = setup()
    await bot.chatKey('ht:off:main bedroom')
    expect(heater.set).toHaveBeenCalledWith({ name: 'main bedroom', on: false })
    expect(lastLily(store)).toBe('Main bedroom off.')
  })
  it('All off', async () => {
    const { bot, heater, store } = setup()
    await bot.chatKey('ht:all')
    expect(heater.set).toHaveBeenCalledWith({ on: false })
    expect(lastLily(store)).toBe('All heaters off.')
  })
  it('refuses a heater the cloud does not list', async () => {
    const { bot, heater, store } = setup()
    await bot.chatKey('ht:on:garage')
    expect(heater.set).not.toHaveBeenCalled()
    expect(lastLily(store)).toBe("I don't know that heater any more.")
  })
  it('an unreachable cloud throws so the app puts the button back', async () => {
    const { bot, heater } = setup(true)
    await expect(bot.chatKey('ht:off:main bedroom')).rejects.toThrow('heater unavailable')
    expect(heater.set).not.toHaveBeenCalled()
  })
})
