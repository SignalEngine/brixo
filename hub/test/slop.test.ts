import { describe, it, expect } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { createSlopCheck, decideSlop, readSlop, slopReply, SLOP_QUESTIONS, SlopInputError, type SlopCheck } from '../src/slop.js'

const answers = (p: Record<string, number>) => Object.fromEntries(Object.keys(SLOP_QUESTIONS).map((k) => [k, { noul: p[k] ?? 0.1 }]))
const jevFetch = (p: Record<string, number>, sent: any[] = [], status = 200) =>
  (async (_u: any, init: any) => { sent.push(JSON.parse(init.body)); return new Response(JSON.stringify({ answers: answers(p) }), { status }) }) as unknown as typeof fetch
const POST = 'In today\'s fast-paced world, leadership is not about titles. It is about impact. Agree?'

describe('slop check', () => {
  it('verdict bands: above 0.7 slop, below 0.3 not slop, between unclear; reasons are the signals above 0.7', () => {
    expect(decideSlop(readSlop(answers({ slop: 0.9, noSpecifics: 0.8, stockPhrasing: 0.75, padded: 0.6 })), 'x')).toEqual({ verdict: 'slop', slop: 0.9, reasons: ['no concrete specifics', 'stock AI phrasing'], checked: 'x' })
    expect(decideSlop(readSlop(answers({ slop: 0.1, noSpecifics: 0.9 })), 'x')).toMatchObject({ verdict: 'not slop', reasons: [] })
    expect(decideSlop(readSlop(answers({ slop: 0.5 })), 'x').verdict).toBe('unclear')
    expect(slopReply(decideSlop(readSlop(answers({ slop: 0.92, ad: 0.8 })), 'Post'))).toBe("Slop (92%). Why: it's an advert.\nChecked: Post")
  })

  it('a missing answer is an error, never a "not slop"', () => {
    const a = answers({}); delete (a as any).padded
    expect(() => readSlop(a)).toThrow(/padded/)
  })

  it('pasted text goes to Jev as the item; a link is fetched first', async () => {
    const sent: any[] = []
    const c = createSlopCheck('k', { fetch: jevFetch({ slop: 0.9 }, sent), fetchPage: async () => ({ title: 'A page', text: 'Some page text that is long enough to judge properly.' }) })
    expect((await c.check(`  ${POST}  `)).verdict).toBe('slop')
    expect(sent[0].state.item).toEqual({ title: '', text: POST, source: 'pasted text' })
    expect((await c.check(`${'word '.repeat(30)}end`)).checked).toBe(`${'word '.repeat(16).slice(0, 79)}…`)
    sent.shift()
    expect(Object.keys(sent[0].questions)).toEqual(Object.keys(SLOP_QUESTIONS))
    const r = await c.check('https://example.com/post')
    expect(sent[1].state.item).toMatchObject({ title: 'A page', source: 'example.com' })
    expect(r.checked).toBe('A page')
  })

  it('refuses empty, too short, too long and unreadable links with a plain message', async () => {
    const c = createSlopCheck('k', { fetch: jevFetch({}), fetchPage: async () => { throw new Error('HTTP 403') } })
    for (const bad of ['   ', 'too short', 'x'.repeat(20_001), 'https://example.com/a']) await expect(c.check(bad)).rejects.toBeInstanceOf(SlopInputError)
    const thin = createSlopCheck('k', { fetch: jevFetch({}), fetchPage: async () => ({ title: '', text: 'Sign in' }) })
    await expect(thin.check('https://linkedin.com/x')).rejects.toThrow(/Paste the post/)
    const titleOnly = createSlopCheck('k', { fetch: jevFetch({}), fetchPage: async () => ({ title: 'An inspiring guide to leadership in uncertain times', text: '' }) })
    await expect(titleOnly.check('https://example.com/x')).rejects.toThrow(/Paste the post/)
  })

  it('a Jev outage is an error, not a verdict', async () => {
    await expect(createSlopCheck('k', { fetch: jevFetch({}, [], 500) }).check(POST)).rejects.toThrow(/typesafe 500/)
  })

  it('POST /api/slop: result, 400 for bad input, 502 when Jev fails, 503 when off', async () => {
    const ok: SlopCheck = { check: async (s) => { if (s === 'short') throw new SlopInputError('Not enough text'); if (s === 'boom') throw new Error('x'); return { verdict: 'not slop', slop: 0.1, reasons: [], checked: s } } }
    const app = createApi(openDb(':memory:'), { slop: ok })
    const post = (body: unknown, a = app) => a.request('/api/slop', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect(await (await post({ input: 'hello there' })).json()).toMatchObject({ verdict: 'not slop', checked: 'hello there' })
    const r = await post({ input: 'short' }); expect(r.status).toBe(400); expect(await r.json()).toEqual({ error: 'Not enough text' })
    expect((await post({ input: 5 })).status).toBe(400)
    expect((await post({ input: 'boom' })).status).toBe(502)
    expect((await post({ input: 'x' }, createApi(openDb(':memory:')))).status).toBe(503)
  })
})
