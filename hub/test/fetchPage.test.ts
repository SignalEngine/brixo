import { describe, it, expect } from 'vitest'
import { createServer } from 'node:http'
import { fetchPage, guardedLookup, pinnedFetch, type FetchDeps } from '../src/fetchPage.js'

const html = (body: string, headers: Record<string, string> = {}) =>
  new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } })

// Resolves hostnames from a map; unknown hosts resolve to a public address.
const deps = (hosts: Record<string, string>, responses: Record<string, Response | (() => Response)>): FetchDeps & { fetched: string[] } => {
  const fetched: string[] = []
  return {
    fetched,
    lookup: async (host) => [{ address: hosts[host] ?? '93.184.216.34' }],
    fetch: async (url) => {
      fetched.push(String(url))
      const r = responses[String(url)]
      if (!r) throw new Error(`unexpected fetch ${url}`)
      return typeof r === 'function' ? r() : r
    },
  }
}

describe('fetchPage', () => {
  it('extracts title and visible text', async () => {
    const d = deps({}, { 'https://a.test/x': html('<html><head><title> Hello  World </title><style>p{}</style></head><body><script>evil()</script><p>Some   <b>bold</b> text</p></body></html>') })
    expect(await fetchPage('https://a.test/x', d)).toEqual({ title: 'Hello World', text: 'Some bold text' })
  })

  it('caps text at 8000 chars', async () => {
    const d = deps({}, { 'https://a.test/x': html(`<p>${'a'.repeat(20_000)}</p>`) })
    expect((await fetchPage('https://a.test/x', d)).text).toHaveLength(8000)
  })

  it.each([
    ['ftp://a.test/x', 'scheme'],
    ['file:///etc/passwd', 'scheme'],
    ['not a url', 'url'],
  ])('refuses %s', async (url) => {
    await expect(fetchPage(url, deps({}, {}))).rejects.toThrow()
  })

  it.each([
    ['http://127.0.0.1/', {}],
    ['http://10.1.2.3/', {}],
    ['http://172.16.0.1/', {}],
    ['http://172.31.255.255/', {}],
    ['http://192.168.1.1/', {}],
    ['http://169.254.169.254/', {}],
    ['http://100.64.0.0/', {}], // the two ends of 100.64.0.0/10 (the only CGNAT addresses the export audit allows)
    ['http://100.127.255.255/', {}],
    ['http://0.0.0.0/', {}],
    ['http://198.18.0.1/', {}],
    ['http://198.19.255.1/', {}],
    ['http://192.0.0.8/', {}],
    ['http://224.0.0.1/', {}],
    ['http://[::1]/', {}],
    ['http://[fe80::1]/', {}],
    ['http://[fd00::1]/', {}],
    ['http://[::ffff:10.0.0.1]/', {}],
    ['http://evil.test/', { 'evil.test': '10.0.0.5' }],
    ['http://evil6.test/', { 'evil6.test': '::1' }],
  ])('refuses private/loopback target %s', async (url, hosts) => {
    const d = deps(hosts, {})
    await expect(fetchPage(url, d)).rejects.toThrow(/refused/)
    expect(d.fetched).toEqual([])
  })

  it('allows public addresses just outside the private ranges', async () => {
    for (const [url, ip] of [['http://p1.test/', '172.32.0.1'], ['http://p2.test/', '100.128.0.1'], ['http://p3.test/', '192.169.0.1']]) {
      const d = deps({ [new URL(url).hostname]: ip }, { [url]: html('<title>ok</title>') })
      await expect(fetchPage(url, d)).resolves.toMatchObject({ title: 'ok' })
    }
  })

  it('refuses when any resolved address is private', async () => {
    const d: FetchDeps = { lookup: async () => [{ address: '93.184.216.34' }, { address: '192.168.0.9' }], fetch: async () => html('x') }
    await expect(fetchPage('http://mixed.test/', d)).rejects.toThrow(/refused/)
  })

  it('refuses a redirect to a private host and never fetches it', async () => {
    const d = deps({}, { 'https://a.test/x': new Response(null, { status: 302, headers: { location: 'http://192.168.1.5/admin' } }) })
    await expect(fetchPage('https://a.test/x', d)).rejects.toThrow(/refused/)
    expect(d.fetched).toEqual(['https://a.test/x'])
  })

  it('follows up to 3 redirects, then fails', async () => {
    const hop = (to: string) => new Response(null, { status: 301, headers: { location: to } })
    const ok = deps({}, { 'https://a.test/1': hop('/2'), 'https://a.test/2': hop('/3'), 'https://a.test/3': hop('/4'), 'https://a.test/4': html('<title>end</title>') })
    await expect(fetchPage('https://a.test/1', ok)).resolves.toMatchObject({ title: 'end' })
    const loop = deps({}, { 'https://a.test/1': hop('/2'), 'https://a.test/2': hop('/3'), 'https://a.test/3': hop('/4'), 'https://a.test/4': hop('/5') })
    await expect(fetchPage('https://a.test/1', loop)).rejects.toThrow(/redirect/)
  })

  it('passes redirect: manual and an abort signal to fetch', async () => {
    let seen: RequestInit | undefined
    const d: FetchDeps = { lookup: async () => [{ address: '93.184.216.34' }], fetch: async (_u, init) => { seen = init; return html('<title>t</title>') } }
    await fetchPage('https://a.test/', d)
    expect(seen?.redirect).toBe('manual')
    expect(seen?.signal).toBeInstanceOf(AbortSignal)
  })

  it('stops reading after 2 MB', async () => {
    let pulled = 0
    const stream = new ReadableStream<Uint8Array>({ pull(c) { pulled += 1_000_000; c.enqueue(new Uint8Array(1_000_000).fill(97)); if (pulled > 10_000_000) c.close() } })
    const d = deps({}, { 'https://a.test/x': new Response(stream, { headers: { 'content-type': 'text/html' } }) })
    await fetchPage('https://a.test/x', d)
    expect(pulled).toBeLessThanOrEqual(4_000_000)
  })

  it('refuses a non-text page and a non-200', async () => {
    await expect(fetchPage('https://a.test/x', deps({}, { 'https://a.test/x': new Response('%PDF', { headers: { 'content-type': 'application/pdf' } }) }))).rejects.toThrow()
    await expect(fetchPage('https://a.test/x', deps({}, { 'https://a.test/x': new Response('no', { status: 404, headers: { 'content-type': 'text/html' } }) }))).rejects.toThrow()
  })

  it('the connection-time lookup refuses a host that re-resolves to a private address (DNS rebinding)', async () => {
    const answers = [[{ address: '93.184.216.34', family: 4 }], [{ address: '127.0.0.1', family: 4 }]]
    const lookup = guardedLookup((_h, _o, cb) => cb(null, answers.shift()!))
    const call = () => new Promise<string>((res, rej) => lookup('flip.test', {}, (e, a) => (e ? rej(e) : res(String(a)))))
    expect(await call()).toBe('93.184.216.34')
    await expect(call()).rejects.toThrow(/private address/)
  })

  it('real fetch refuses at connect time even when the first lookup said public (rebinding)', async () => {
    const srv = createServer((_q, r) => r.end('<title>inside</title>')).listen(0, '127.0.0.1')
    await new Promise((r) => srv.once('listening', r))
    const port = (srv.address() as { port: number }).port
    try {
      const d: FetchDeps = { lookup: async () => [{ address: '93.184.216.34' }], fetch: pinnedFetch }
      await expect(fetchPage(`http://localhost:${port}/`, d)).rejects.toThrow(/private address/)
    } finally { srv.close() }
  })
})
