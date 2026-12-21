import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createTts, DEFAULT_DAILY_CHARS } from '../src/tts.js'

const OGG = Buffer.from('OggSxxxx')
let voice = 'VOICE'
const setup = (o: { key?: string; dailyChars?: number; status?: number; onSay?: (t: string) => void } = {}) => {
  const db = openDb(':memory:')
  const calls: { url: string; init: any }[] = []
  const fetch = (async (url: string, init: any) => {
    calls.push({ url, init })
    return new Response(o.status && o.status !== 200 ? 'secret body' : OGG, { status: o.status ?? 200 })
  }) as unknown as typeof globalThis.fetch
  const tts = createTts({ key: 'key' in o ? o.key : 'KEY123', voiceId: () => voice, model: 'eleven_v4_turbo', dailyChars: o.dailyChars ?? 100, db, fetch, onSay: o.onSay })
  const used = () => db.prepare('SELECT day, chars FROM voice_usage ORDER BY day').all() as { day: string; chars: number }[]
  return { tts, calls, used }
}
const NOON = '2026-10-30T12:00:00.000Z'

describe('tts.say', () => {
  it('R1: tells onSay the words it sends to speech, and nothing when it will not speak them', async () => {
    const heard: string[] = []
    await setup({ onSay: (t) => heard.push(t) }).tts.say('hello boss', NOON)
    await setup({ onSay: (t) => heard.push(t), key: undefined }).tts.say('no key', NOON)
    await setup({ onSay: (t) => heard.push(t), dailyChars: 1 }).tts.say('over the cap', NOON)
    expect(heard).toEqual(['hello boss'])
  })
  it('a voice id for one call overrides the chosen voice and still counts against the cap', async () => {
    const t = setup()
    await t.tts.say('hello boss', NOON, 'OTHER')
    expect(t.calls[0].url).toContain('/text-to-speech/OTHER?')
    expect(t.used()).toEqual([{ day: '2026-10-30', chars: 10 }])
  })
  it('posts to the voice with opus output, key header and json body; returns bytes and records usage', async () => {
    const t = setup()
    const audio = await t.tts.say('hello boss', NOON)
    expect(audio?.equals(OGG)).toBe(true)
    const { url, init } = t.calls[0]
    expect(url).toBe('https://api.elevenlabs.io/v1/text-to-speech/VOICE?output_format=opus_48000_64')
    expect(init.method).toBe('POST')
    expect(init.headers['xi-api-key']).toBe('KEY123')
    expect(JSON.parse(init.body)).toEqual({ text: 'hello boss', model_id: 'eleven_v4_turbo' })
    expect(t.used()).toEqual([{ day: '2026-10-30', chars: 10 }])
  })

  it('voiceId is read at each call: changing it changes the URL of the next say', async () => {
    const t = setup()
    voice = 'FIRSTVOICE1'
    await t.tts.say('hello', NOON)
    voice = 'SECONDVOICE'
    await t.tts.say('hello', NOON)
    voice = 'VOICE'
    expect(t.calls.map((c) => c.url.split('/')[5].split('?')[0])).toEqual(['FIRSTVOICE1', 'SECONDVOICE'])
  })

  it('over the daily cap: null and no fetch', async () => {
    const t = setup({ dailyChars: 15 })
    expect(await t.tts.say('hello boss', NOON)).not.toBeNull()
    expect(await t.tts.say('hello boss', NOON)).toBeNull()
    expect(t.calls).toHaveLength(1)
    expect(t.used()[0].chars).toBe(10)
  })

  it('two calls at once cannot both pass the cap', async () => {
    const t = setup({ dailyChars: 10 })
    const [a, b] = await Promise.all([t.tts.say('hello boss', NOON), t.tts.say('hello boss', NOON)])
    expect([a, b].filter(Boolean)).toHaveLength(1)
    expect(t.calls).toHaveLength(1)
    expect(t.used()[0].chars).toBe(10)
  })

  it('a bad cap (NaN, negative) falls back to the default instead of switching the cap off', async () => {
    for (const dailyChars of [NaN, -1]) {
      const t = setup({ dailyChars })
      expect(await t.tts.say('x'.repeat(DEFAULT_DAILY_CHARS + 1), NOON)).toBeNull()
      expect(t.calls).toHaveLength(0)
    }
  })

  it('no key or empty text: null and no fetch', async () => {
    const t = setup({ key: undefined })
    expect(await t.tts.say('hi', NOON)).toBeNull()
    const u = setup()
    expect(await u.tts.say('', NOON)).toBeNull()
    expect(t.calls.length + u.calls.length).toBe(0)
  })

  it('401 throws "tts 401" without body or key, and records no usage', async () => {
    const t = setup({ status: 401 })
    const err = await t.tts.say('hi', NOON).catch((e: Error) => e)
    expect((err as Error).message).toBe('tts 401')
    expect(t.used().reduce((n, r) => n + r.chars, 0)).toBe(0) // reserved, then given back
  })

  it('usage resets on the next London day', async () => {
    const t = setup({ dailyChars: 10 })
    expect(await t.tts.say('hello boss', NOON)).not.toBeNull()
    expect(await t.tts.say('hello boss', NOON)).toBeNull()
    expect(await t.tts.say('hello boss', '2026-10-31T12:00:00.000Z')).not.toBeNull()
    expect(t.used().map((r) => r.day)).toEqual(['2026-10-30', '2026-10-31'])
  })
})

describe('tts.reserve / release', () => {
  it('reserve adds to the day and fails over the cap; release gives it back', () => {
    const t = setup({ dailyChars: 15 })
    expect(t.tts.reserve('hello boss', NOON)).toBe(true)
    expect(t.tts.reserve('hello boss', NOON)).toBe(false)
    expect(t.tts.reserve('', NOON)).toBe(false)
    expect(t.used()[0].chars).toBe(10)
    t.tts.release('hello boss', NOON)
    expect(t.used()[0].chars).toBe(0)
    expect(t.tts.reserve('hello boss', NOON)).toBe(true)
  })
  it('say shares the same cap with reserve', async () => {
    const t = setup({ dailyChars: 15 })
    expect(t.tts.reserve('hello boss', NOON)).toBe(true)
    expect(await t.tts.say('hello boss', NOON)).toBeNull()
    expect(t.calls).toHaveLength(0)
  })
})
