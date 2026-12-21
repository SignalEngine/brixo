import { describe, it, expect } from 'vitest'
import { createVoices } from '../src/voices.js'

const BODY = { voices: [
  { voice_id: 'zzzzzzzzzz', name: 'Zed', preview_url: null, high_quality_base_model_ids: ['eleven_v4_turbo'] },
  { voice_id: 'aaaaaaaaaa', name: 'Lily - Velvety Actress', preview_url: 'https://x/p.mp3', high_quality_base_model_ids: ['eleven_v4', 'eleven_turbo_v2'] },
  { voice_id: 'oldoldoldo', name: 'Old', preview_url: null, high_quality_base_model_ids: ['eleven_turbo_v2_5'] },
  { voice_id: 'noneoneone', name: 'Bare', preview_url: null },
] }
const rig = (...a: [] | [undefined]) => {
  const key = a.length ? undefined : 'KEY'
  let t = 0
  let fail = false
  const calls: { url: string; init: any }[] = []
  const fetch = (async (url: string, init: any) => { calls.push({ url, init }); return fail ? new Response('no', { status: 500 }) : new Response(JSON.stringify(BODY)) }) as unknown as typeof globalThis.fetch
  const v = createVoices({ key, fetch, now: () => t })
  return { v, calls, advance: (ms: number) => { t += ms }, setFail: (f: boolean) => { fail = f } }
}

describe('voices', () => {
  it('maps, splits name at " - ", sorts by name, sends the key header', async () => {
    const r = rig()
    expect(await r.v.list()).toEqual([
      { id: 'aaaaaaaaaa', name: 'Lily', about: 'Velvety Actress', preview: 'https://x/p.mp3' },
      { id: 'zzzzzzzzzz', name: 'Zed', about: '', preview: null },
    ])
    expect(r.calls[0].url).toBe('https://api.elevenlabs.io/v1/voices')
    expect(r.calls[0].init.headers['xi-api-key']).toBe('KEY')
  })
  it('shows only v4 voices, plus the one in use, and follows a change of voice without refetching', async () => {
    let cur = 'oldoldoldo'
    const fetch = (async () => new Response(JSON.stringify(BODY))) as unknown as typeof globalThis.fetch
    const v = createVoices({ key: 'KEY', current: () => cur, fetch })
    expect((await v.list()).map((x) => x.id)).toEqual(['aaaaaaaaaa', 'oldoldoldo', 'zzzzzzzzzz'])
    cur = 'zzzzzzzzzz'
    expect((await v.list()).map((x) => x.id)).toEqual(['aaaaaaaaaa', 'zzzzzzzzzz'])
  })
  it('caches for an hour, then refetches', async () => {
    const r = rig()
    await r.v.list(); await r.v.list()
    expect(r.calls).toHaveLength(1)
    r.advance(60 * 60_000 + 1)
    await r.v.list()
    expect(r.calls).toHaveLength(2)
  })
  it('a failure throws and does not replace a good cache', async () => {
    const r = rig()
    const good = await r.v.list()
    r.advance(60 * 60_000 + 1)
    r.setFail(true)
    await expect(r.v.list()).rejects.toThrow()
    r.setFail(false)
    expect(await r.v.list()).toEqual(good)
  })
  it('no key: empty list, no fetch', async () => {
    const r = rig(undefined)
    expect(await r.v.list()).toEqual([])
    expect(r.calls).toHaveLength(0)
  })
})
