import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { createGmail, extractBody, validId } from '../src/mail/gmail.js'
import { b64url, fakeGoogle, gmailMsg } from './mail-fakes.js'

const part = (mimeType: string, text: string) => ({ mimeType, body: { data: b64url(text) } })

describe('MIME body extraction', () => {
  it('plain text part: line breaks kept, extra spaces and 3+ blank lines collapsed', () =>
    expect(extractBody(part('text/plain', 'hi\r\n\n\n\n  there   you\nok'))).toBe('hi\n\nthere you\nok'))
  it('html: <br> and closing blocks become line breaks, source newlines do not', () =>
    expect(extractBody(part('text/html', '<p>Hi\nAnn,</p><p>Line one<br>Line two</p>'))).toBe('Hi Ann,\nLine one\nLine two'))
  it('html-only: tags, style and entities stripped', () =>
    expect(extractBody(part('text/html', '<style>p{color:red}</style><p>Hello&nbsp;<b>Ann</b> &amp; co</p>'))).toBe('Hello Ann & co'))
  it('nested multipart: prefers text/plain over html, finds it deep', () => {
    const p = { mimeType: 'multipart/mixed', parts: [{ mimeType: 'multipart/alternative', parts: [part('text/html', '<p>HTML</p>'), part('text/plain', 'PLAIN')] }, { mimeType: 'application/pdf', body: {} }] }
    expect(extractBody(p)).toBe('PLAIN')
  })
  it('nested multipart with only html falls back to stripped html', () =>
    expect(extractBody({ mimeType: 'multipart/related', parts: [{ mimeType: 'multipart/alternative', parts: [part('text/html', '<div>Only <i>html</i></div>')] }] })).toBe('Only html'))
  it('caps at 3000 chars', () => expect(extractBody(part('text/plain', 'a'.repeat(5000))).length).toBe(3000))
})

describe('gmail client', () => {
  it('validates ids before they reach a URL path', async () => {
    expect(validId('abc123')).toBe(true)
    for (const bad of ['', 'abc', '../labels', 'ABC123', 'abc123/trash', 'g'.repeat(8), 'a'.repeat(33)]) expect(validId(bad)).toBe(false)
    const g = fakeGoogle()
    const gm = createGmail(createStore(openDb(':memory:')), async () => 't', g.fetch)
    await expect(gm.getMessage('../labels')).rejects.toThrow('bad gmail id')
    await expect(gm.trash('abc/../x')).rejects.toThrow('bad gmail id')
    expect(g.calls).toHaveLength(0)
  })

  it('parses headers and body, and flags List-Unsubscribe', async () => {
    const g = fakeGoogle({ messages: { abc123: gmailMsg({ id: 'abc123', replyTo: 'r@x.com', unsub: true, subject: 'Quote' }) } })
    const m = await createGmail(createStore(openDb(':memory:')), async () => 't', g.fetch).getMessage('abc123')
    expect(m).toMatchObject({ id: 'abc123', from: 'Ann Lee <ann@client.com>', replyTo: 'r@x.com', subject: 'Quote', hasUnsubscribeLink: true, body: 'Can you send the quote?', messageId: '<abc123@mail.client.com>' })
  })

  it('retries once on 401 with a fresh token', async () => {
    let tries = 0
    const tokens: boolean[] = []
    const f = (async () => (++tries === 1 ? new Response('{}', { status: 401 }) : new Response(JSON.stringify({ messages: [{ id: 'abc123' }] })))) as typeof fetch
    const gm = createGmail(createStore(openDb(':memory:')), async (force) => { tokens.push(!!force); return 't' }, f)
    expect(await gm.listInbox('in:inbox', 5)).toEqual(['abc123'])
    expect(tokens).toEqual([false, true])
  })

  it('creates missing labels once and caches their ids', async () => {
    const g = fakeGoogle()
    const store = createStore(openDb(':memory:'))
    const gm = createGmail(store, async () => 't', g.fetch)
    const a = await gm.ensureLabels(['Hub/Receipts', 'Hub/Work'])
    expect(Object.keys(a)).toEqual(['Hub/Receipts', 'Hub/Work'])
    const n = g.calls.length
    await gm.ensureLabels(['Hub/Receipts'])
    expect(g.calls.length).toBe(n) // served from the cache
    expect(JSON.parse(store.getSetting('mail_label_ids', '{}'))).toEqual(a)
  })
})
