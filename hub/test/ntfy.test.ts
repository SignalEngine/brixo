import { describe, it, expect } from 'vitest'
import { asciiHeader, createNtfy, namedAlert } from '../src/ntfy.js'

const setup = (status = 200) => {
  const calls: { url: string; init: any }[] = []
  const fetch = (async (url: string, init: any) => { calls.push({ url, init }); return new Response('', { status }) }) as unknown as typeof globalThis.fetch
  return { calls, fetch }
}

describe('namedAlert', () => {
  it('carries none of his numbers, and an unknown name stays as it is', () => {
    for (const name of ['Water', 'Morning focus', 'Morning briefing', 'Evening update', 'Weekly review', 'Mail digest'])
      for (const pick of [0, 0.5, 0.999]) { expect(namedAlert(name, pick)).toBeTruthy(); expect(namedAlert(name, pick)).not.toMatch(/\d/) }
    expect(namedAlert('Something else')).toBe('Something else')
  })
})

describe('asciiHeader', () => {
  it('curly quotes to straight, em dash to -, emoji dropped, plain unchanged', () => {
    expect(asciiHeader('it’s “done” — go 😀')).toBe('it\'s "done" - go ')
    expect(asciiHeader('plain text 123')).toBe('plain text 123')
    expect(asciiHeader('a\nb')).toBe('ab')
  })
})

describe('ntfy.push', () => {
  it('with audio: PUT to the topic with the bytes and 4 headers', async () => {
    const s = setup()
    const audio = Buffer.from('OggSxxxx')
    await createNtfy({ topic: 'tpc', fetch: s.fetch }).push({ message: 'Done — nice', audio })
    const { url, init } = s.calls[0]
    expect(url).toBe('https://ntfy.sh/tpc')
    expect(init.method).toBe('PUT')
    expect(Buffer.from(init.body).equals(audio)).toBe(true)
    expect(init.headers).toEqual({ 'X-Filename': 'lily.ogg', 'X-Message': 'Done - nice', 'X-Title': 'Life Hub', 'X-Priority': '4', 'X-Actions': 'broadcast, Stop, extras.cmd=stop, clear=true' })
  })

  it('self-hosted: posts to NTFY_URL with the bearer token', async () => {
    const s = setup()
    await createNtfy({ topic: 'tpc', url: 'http://127.0.0.1:2586/', token: 'tk_x', fetch: s.fetch }).push({ message: 'hi' })
    expect(s.calls[0].url).toBe('http://127.0.0.1:2586/tpc')
    expect(s.calls[0].init.headers.Authorization).toBe('Bearer tk_x')
  })

  it('Stop action only on audio pushes', async () => {
    const s = setup()
    await createNtfy({ topic: 'tpc', fetch: s.fetch }).push({ message: 'hi' })
    expect(s.calls[0].init.headers['X-Actions']).toBeUndefined()
  })

  it('without audio: POST with the message as body and title/priority', async () => {
    const s = setup()
    await createNtfy({ topic: 'tpc', fetch: s.fetch }).push({ message: 'hi', title: 'T', priority: 3 })
    const { init } = s.calls[0]
    expect(init.method).toBe('POST')
    expect(init.body).toBe('hi')
    expect(init.headers).toEqual({ 'X-Title': 'T', 'X-Priority': '3' })
  })

  it('click: X-Click on the POST and the PUT; absent when none; PUT otherwise identical', async () => {
    const s = setup()
    const n = createNtfy({ topic: 'tpc', fetch: s.fetch })
    const audio = Buffer.from('OggSxxxx')
    await n.push({ message: 'hi', click: 'https://a.b/' })
    await n.push({ message: 'hi', audio, click: 'https://a.b/' })
    await n.push({ message: 'hi', audio })
    expect(s.calls[0].init.headers).toEqual({ 'X-Title': 'Life Hub', 'X-Priority': '4', 'X-Click': 'https://a.b/' })
    expect(s.calls[1].init.headers).toEqual({ ...s.calls[2].init.headers, 'X-Click': 'https://a.b/' })
    expect(s.calls[2].init.headers).toEqual({ 'X-Filename': 'lily.ogg', 'X-Message': 'hi', 'X-Title': 'Life Hub', 'X-Priority': '4', 'X-Actions': 'broadcast, Stop, extras.cmd=stop, clear=true' })
    expect(s.calls[1].init.method).toBe('PUT')
  })

  it('no topic: fetch never called', async () => {
    const s = setup()
    await createNtfy({ fetch: s.fetch }).push({ message: 'hi' })
    expect(s.calls).toHaveLength(0)
  })

  it('a 500 throws "ntfy 500"', async () => {
    const s = setup(500)
    await expect(createNtfy({ topic: 'tpc', fetch: s.fetch }).push({ message: 'hi' })).rejects.toThrow('ntfy 500')
  })
})
