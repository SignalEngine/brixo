import { describe, it, expect, vi } from 'vitest'
import { createBot } from '../src/bot.js'
import { openDb } from '../src/db.js'
import type { Govee } from '../src/govee.js'
import type { Spotify, SpotifyStatus } from '../src/spotify.js'
import { createStore } from '../src/store.js'
import { chatTurns } from '../src/turns.js'
import { BOT_INFO, CHAT, ok } from './bot-http.js'
import { fakeAi } from './fakes.js'

const PLAYING: SpotifyStatus = { connected: true, playing: true, device: { name: 'Fold', volume: 95, supportsVolume: true }, track: null }
const setup = (status: SpotifyStatus | Error = PLAYING) => {
  const store = createStore(openDb(':memory:'))
  const spotify = { loginUrl: () => null, callback: async () => 'ok' as const, status: vi.fn(async () => { if (status instanceof Error) throw status; return status }), command: vi.fn(async (c: { cmd: string; volume?: number }) => ({ ok: true, reply: `did ${c.cmd}${c.volume === undefined ? '' : ` ${c.volume}`}` })) } satisfies Spotify
  const govee = { configured: true, lamps: vi.fn(async () => []), set: vi.fn(async (a: { on?: boolean }) => ({ ok: true, reply: `All lights ${a.on ? 'on' : 'off'}.` })) } satisfies Govee
  const bot = createBot('123:TEST', CHAT, { store, ai: fakeAi({ actions: [] }), transcribe: async () => '', spotify, govee, apiFetch: (async () => ok()) as never })
  bot.botInfo = BOT_INFO as never
  return { store, bot, spotify, govee }
}
const lastLily = (store: ReturnType<typeof createStore>) => chatTurns(store.db, {}).filter((t) => t.who === 'lily').at(-1)?.text

describe('mu: buttons', () => {
  it('⏯ pauses when playing and plays when paused', async () => {
    const a = setup()
    await a.bot.chatKey('mu:toggle')
    expect(a.spotify.command).toHaveBeenCalledWith({ cmd: 'pause' })
    const b = setup({ ...PLAYING, playing: false })
    await b.bot.chatKey('mu:toggle')
    expect(b.spotify.command).toHaveBeenCalledWith({ cmd: 'play' })
  })
  it('⏭ skips', async () => {
    const { bot, spotify, store } = setup()
    await bot.chatKey('mu:next')
    expect(spotify.command).toHaveBeenCalledWith({ cmd: 'next' })
    expect(lastLily(store)).toBe('did next')
  })
  it('volume steps by 10 from the real level and stays within 0 to 100', async () => {
    const a = setup()
    await a.bot.chatKey('mu:vol+')
    expect(a.spotify.command).toHaveBeenCalledWith({ cmd: 'volume', volume: 100 })
    await a.bot.chatKey('mu:vol-')
    expect(a.spotify.command).toHaveBeenLastCalledWith({ cmd: 'volume', volume: 85 })
  })
  it('a device that cannot set volume says so and sends nothing', async () => {
    const { bot, spotify, store } = setup({ ...PLAYING, device: { name: 'TV', volume: null, supportsVolume: false } })
    await bot.chatKey('mu:vol+')
    expect(spotify.command).not.toHaveBeenCalled()
    expect(lastLily(store)).toBe('Volume is set on the device.')
  })
  it('Spotify unreachable is one plain line', async () => {
    const { bot, spotify, store } = setup(new Error('spotify unavailable'))
    await bot.chatKey('mu:toggle')
    expect(spotify.command).not.toHaveBeenCalled()
    expect(lastLily(store)).toBe("Couldn't reach Spotify. Try again.")
  })
  it('an unknown mu: key does nothing', async () => {
    const { bot, spotify } = setup()
    await bot.chatKey('mu:volume:9000')
    expect(spotify.command).not.toHaveBeenCalled()
  })
})

describe('lt: buttons', () => {
  it('all on and all off', async () => {
    const { bot, govee, store } = setup()
    await bot.chatKey('lt:off')
    expect(govee.set).toHaveBeenCalledWith({ on: false })
    expect(lastLily(store)).toBe('All lights off.')
    await bot.chatKey('lt:on')
    expect(govee.set).toHaveBeenLastCalledWith({ on: true })
  })
})
