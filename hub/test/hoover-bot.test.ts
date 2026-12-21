import { describe, it, expect, vi } from 'vitest'
import { createBot } from '../src/bot.js'
import { openDb } from '../src/db.js'
import { HOOVER_TRIAL, HooverTrial, type Hoover } from '../src/hoover.js'
import { createStore } from '../src/store.js'
import { chatTurns } from '../src/turns.js'
import { BOT_INFO, CHAT, ok } from './bot-http.js'
import { fakeAi } from './fakes.js'

const ROOMS = [{ id: 1, name: 'Spare bedroom' }, { id: 4, name: 'Bedroom 3' }]
const sent: string[] = []
const setup = (down: boolean | 'trial' = false) => {
  const store = createStore(openDb(':memory:'))
  const hoover = {
    state: vi.fn(async () => { if (down) throw down === 'trial' ? new HooverTrial() : new Error('hoover unavailable'); return { status: 'charging', battery: 96, active: [] as number[], rooms: ROOMS } }),
    clean: vi.fn(async (_ids: number[]) => {}), start: vi.fn(async () => {}), dock: vi.fn(async () => {}), pause: vi.fn(async () => {}),
  } satisfies Hoover
  const bot = createBot('123:TEST', CHAT, { store, ai: fakeAi({ actions: [] }), transcribe: async () => '', hoover, apiFetch: (async (url: string, init: { body: string }) => { if (String(url).endsWith('sendMessage')) sent.push(JSON.parse(init.body).text); return ok() }) as never })
  bot.botInfo = BOT_INFO as never
  return { store, bot, hoover }
}
const lastLily = (store: ReturnType<typeof createStore>) => chatTurns(store.db, {}).filter((t) => t.who === 'lily').at(-1)?.text

describe('hv:c: button', () => {
  it('cleans a listed room and says so', async () => {
    const { bot, hoover, store } = setup()
    await bot.chatKey('hv:c:4')
    expect(hoover.clean).toHaveBeenCalledWith([4])
    expect(lastLily(store)).toBe('Cleaning Bedroom 3.')
  })
  it('a key with several rooms cleans them all', async () => {
    const { bot, hoover, store } = setup()
    await bot.chatKey('hv:c:1,4')
    expect(hoover.clean).toHaveBeenCalledWith([1, 4])
    expect(lastLily(store)).toBe('Cleaning Spare bedroom and Bedroom 3.')
  })
  it('refuses a room the robot does not list, even beside a real one', async () => {
    const { bot, hoover } = setup()
    await bot.chatKey('hv:c:4,9')
    expect(hoover.clean).not.toHaveBeenCalled()
  })
  it('refuses a room the robot does not list', async () => {
    const { bot, hoover, store } = setup()
    await bot.chatKey('hv:c:9')
    expect(hoover.clean).not.toHaveBeenCalled()
    expect(lastLily(store)).toBe("I don't know that room any more.")
  })
  it('an unreachable robot throws so the app puts the button back', async () => {
    const { bot, hoover } = setup(true)
    await expect(bot.chatKey('hv:c:4')).rejects.toThrow('hoover unavailable')
    expect(hoover.clean).not.toHaveBeenCalled()
  })

  const tap = async (down: boolean | 'trial') => {
    const { bot } = setup(down)
    sent.length = 0
    await bot.handleUpdate({ update_id: 1, callback_query: { id: 'cb', from: { id: CHAT, is_bot: false, first_name: 'J' }, chat_instance: 'ci', data: 'hv:c:4', message: { message_id: 7, date: 0, chat: { id: CHAT, type: 'private' }, text: 'x' } } } as never)
    return sent.join('|')
  }
  it('a Telegram tap says the trial ended', async () => expect(await tap('trial')).toContain(HOOVER_TRIAL))
  it('a Telegram tap on another failure keeps the generic line', async () => expect(await tap(true)).toContain("Couldn't reach the hoover. Try again in a minute."))
})
