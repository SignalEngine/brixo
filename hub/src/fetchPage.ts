import { lookup as dnsLookupCb, type LookupAddress, type LookupAllOptions } from 'node:dns'
import { lookup as dnsLookup } from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { Readable } from 'node:stream'

export type FetchDeps = {
  lookup: (host: string) => Promise<{ address: string }[]>
  fetch: (url: string, init: RequestInit) => Promise<Response>
}


const MAX_REDIRECTS = 3
const MAX_BYTES = 2 * 1024 * 1024
const MAX_TEXT = 8000
const TIMEOUT_MS = 10_000

// Loopback, private, link-local, CGNAT / tailnet and their IPv6 equivalents. IPv4-mapped IPv6 is checked against the IPv4 rules by BlockList.
const blocked = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) blocked.addSubnet(net, bits, 'ipv4')
for (const [net, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10]] as const) blocked.addSubnet(net, bits, 'ipv6')

const refuse = (what: string): never => { throw new Error(`refused: ${what}`) }
const isBlocked = (address: string) => blocked.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4')

type Resolve = (host: string, opts: LookupAllOptions, cb: (err: NodeJS.ErrnoException | null, addrs: LookupAddress[]) => void) => void

// The socket's own DNS lookup refuses private addresses, so the address that is checked is the address that is connected to
// (no second resolution for DNS rebinding to swap).
export const guardedLookup = (resolve: Resolve = dnsLookupCb as unknown as Resolve): LookupFunction => (host, options, cb) => {
  resolve(host, { ...options, all: true }, (err, addrs) => {
    if (err) return cb(err, '', 0)
    const bad = !addrs.length || addrs.some((a) => isBlocked(a.address))
    if (bad) return cb(Object.assign(new Error(`refused: ${host} is a private address`), { code: 'EREFUSED' }), '', 0)
    if ((options as { all?: boolean }).all) return (cb as unknown as (e: null, a: LookupAddress[]) => void)(null, addrs)
    cb(null, addrs[0].address, addrs[0].family)
  })
}

const NULL_BODY = new Set([101, 204, 205, 304])
export function pinnedFetch(url: string, init: RequestInit): Promise<Response> {
  const u = new URL(url)
  const mod = u.protocol === 'https:' ? https : http
  return new Promise((resolve, reject) => {
    const req = mod.request(u, { method: 'GET', lookup: guardedLookup(), signal: init.signal ?? undefined, headers: { accept: 'text/html,*/*;q=0.5', 'user-agent': 'Hub/1 (personal link saver)' } }, (res) => {
      const headers = new Headers()
      for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v)
      const status = res.statusCode ?? 502
      if (NULL_BODY.has(status)) { res.resume(); return resolve(new Response(null, { status, headers })) }
      resolve(new Response(Readable.toWeb(res) as ReadableStream, { status, headers }))
    })
    req.on('error', reject)
    req.end()
  })
}

const real: FetchDeps = { lookup: (host) => dnsLookup(host, { all: true }), fetch: pinnedFetch }

async function checkedUrl(raw: string, d: FetchDeps): Promise<URL> {
  let u: URL
  try { u = new URL(raw) } catch { return refuse('not a URL') }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') refuse(`scheme ${u.protocol}`)
  const host = u.hostname.replace(/^\[|\]$/g, '')
  const family = isIP(host)
  const addrs = family ? [{ address: host }] : await d.lookup(host)
  if (!addrs.length) refuse(`${host} did not resolve`)
  for (const { address } of addrs) if (isBlocked(address)) refuse(`${host} is a private address`)
  return u
}

const decode = (s: string) => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
const squash = (s: string) => decode(s).replace(/\s+/g, ' ').trim()

async function readCapped(res: Response): Promise<string> {
  if (!res.body) return ''
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (total < MAX_BYTES) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    total += value.length
  }
  void reader.cancel().catch(() => {})
  return Buffer.concat(chunks).subarray(0, MAX_BYTES).toString('utf8')
}

// Fetches a public web page: title + the first 8000 chars of visible text. Throws on anything unsafe or unreadable.
export async function fetchPage(url: string, d: FetchDeps = real): Promise<{ title: string; text: string }> {
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  let next = url
  for (let hop = 0; ; hop++) {
    const u = await checkedUrl(next, d)
    const res = await d.fetch(u.href, { redirect: 'manual', signal })
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      if (hop >= MAX_REDIRECTS) throw new Error('too many redirects')
      next = new URL(res.headers.get('location')!, u).href
      void res.body?.cancel().catch(() => {})
      continue
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const type = res.headers.get('content-type') ?? ''
    if (type && !/^text\/|xhtml/i.test(type)) throw new Error(`not a page (${type})`)
    const html = await readCapped(res)
    const title = squash(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '')
    const text = squash(html.replace(/<(script|style|noscript|template|title)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]*>/g, ' ')).slice(0, MAX_TEXT)
    return { title, text }
  }
}
