import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import { normalizeActions } from '../src/ai.js'
import { createApi } from '../src/api.js'
import { nextUp } from '../src/blocks.js'
import { formatTasks, parseArgs } from '../src/cli.js'
import { openDb } from '../src/db.js'
import { createMail } from '../src/mail/index.js'
import { breakDown } from '../src/focus.js'
import { createStore } from '../src/store.js'
import { createTranscribe } from '../src/voice.js'
import { fakeAi } from './fakes.js'
import { b64url, fakeGoogle, gmailMsg } from './mail-fakes.js'

const J = { 'content-type': 'application/json' }
const task = (s: ReturnType<typeof createStore>, title: string, over: object = {}) => s.addTask({ title, side: 'work', lane: 'client', estMinutes: null, firstStep: null, ...over })
const api = (deps = {}) => {
  const db = openDb(':memory:')
  const app = createApi(db, deps)
  const send = (method: string, path: string, body?: unknown) => app.request(path, method === 'GET' ? { method } : { method, headers: J, body: JSON.stringify(body ?? {}) })
  return { db, store: createStore(db), send }
}

describe('important tasks', () => {
  it('column migrates additively and defaults to false', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'hub-mig-')), 'h.db')
    const d1 = openDb(path)
    d1.exec('ALTER TABLE tasks DROP COLUMN important')
    d1.prepare("INSERT INTO tasks (title, side, created_at) VALUES ('old', 'work', 'x')").run()
    d1.close()
    const d2 = openDb(path) // reopening adds the column to an existing table
    expect(createStore(d2).listTasks()[0]).toMatchObject({ title: 'old', important: false })
    d2.close()
    expect(task(createStore(openDb(':memory:')), 'new').important).toBe(false)
  })

  it('PATCH important true / false; non-boolean 400', async () => {
    const { store, send } = api()
    const t = task(store, 'a')
    expect(await (await send('PATCH', `/api/tasks/${t.id}`, { important: true })).json()).toMatchObject({ important: true })
    expect(store.listTasks()[0].important).toBe(true)
    expect(await (await send('PATCH', `/api/tasks/${t.id}`, { important: false })).json()).toMatchObject({ important: false })
    for (const bad of ['yes', 1, null]) expect((await send('PATCH', `/api/tasks/${t.id}`, { important: bad })).status).toBe(400)
    expect(store.listTasks()[0].important).toBe(false)
  })

  it('POST /api/tasks keeps important (CLI add --important)', async () => {
    const { send } = api()
    expect(await (await send('POST', '/api/tasks', { title: 'x', side: 'work', important: true })).json()).toMatchObject({ important: true })
    expect((await send('POST', '/api/tasks', { title: 'x', side: 'work', important: 'y' })).status).toBe(400)
  })

  it('understand: task action important only for a real boolean true', () => {
    const out = normalizeActions({ actions: [
      { type: 'task', title: 'a', side: 'work', lane: 'client', important: true },
      { type: 'task', title: 'b', side: 'work', lane: 'own', important: 'true' },
      { type: 'task', title: 'c', side: 'life' },
    ] }, new Set())
    expect(out.map((a) => (a as { important: boolean }).important)).toEqual([true, false, false])
  })

  it('a captured important task is stored important', async () => {
    const { store, send } = api({ ai: fakeAi({ actions: [{ type: 'task', title: 'Pay VAT', side: 'work', lane: 'client', important: true }] }) })
    expect((await send('POST', '/api/capture', { text: 'pay VAT, it is urgent' })).status).toBe(201)
    expect(store.listTasks()[0]).toMatchObject({ title: 'Pay VAT', important: true })
  })

  it('every list orders important first, then by id', async () => {
    const { store, send } = api()
    task(store, 'first'); const b = task(store, 'second'); task(store, 'third'); const d = task(store, 'fourth')
    store.setImportant(d.id, true); store.setImportant(b.id, true)
    expect(store.listTasks('work', 'open').map((t) => t.title)).toEqual(['second', 'fourth', 'first', 'third'])
    expect(store.listActive('work').map((t) => t.title)).toEqual(['second', 'fourth', 'first', 'third'])
    const j = await (await send('GET', '/api/today?side=work')).json()
    expect(j.tasks.map((t: { title: string }) => t.title)).toEqual(['second', 'fourth', 'first', 'third'])
    expect(j.tasks[0].important).toBe(true)
  })

  it('CLI: --important parses; tasks list stars important ones', () => {
    expect(parseArgs(['add', 'X', '--important'])).toMatchObject({ cmd: 'add', important: true })
    expect(parseArgs(['note', 'X', '--important'])).toHaveProperty('usage')
    const t = { id: 1, title: 'A', side: 'work' as const, lane: 'own' as const, estMinutes: null, pinned: false, parentId: null, parentTitle: null }
    expect(formatTasks([{ ...t, important: true }, { ...t, id: 2, title: 'B' }])).toBe('★ #1 [work/own] A\n#2 [work/own] B')
  })

  it('breakdown steps inherit important: still listed and still preferred by nextUp', async () => {
    const db = openDb(':memory:')
    const s = createStore(db)
    task(s, 'plain')
    const parent = task(s, 'P'); s.setImportant(parent.id, true)
    const steps = [1, 2, 3].map((n) => ({ title: `s${n}`, firstStep: `f${n}` }))
    const kids = await breakDown(s, fakeAi({ breakdown: async () => ({ steps }) }), parent.id)
    expect(kids.every((k) => k.important)).toBe(true)
    const listed = s.listActive('work')
    expect(listed.slice(0, 3).map((t) => t.title)).toEqual(['s1', 's2', 's3'])
    expect(listed.filter((t) => t.important)).toHaveLength(3)
    expect(nextUp(db, '2026-10-29').task?.title).toBe('s1')
  })

  it('nextUp: oldest important wins over lane balance, never from an off lane', () => {
    const db = openDb(':memory:')
    const s = createStore(db)
    task(s, 'c1'); const o = task(s, 'o1', { lane: 'own' }); const o2 = task(s, 'o2', { lane: 'own' })
    expect(nextUp(db, '2026-10-29').task?.title).toBe('c1')
    s.setImportant(o2.id, true); s.setImportant(o.id, true)
    expect(nextUp(db, '2026-10-29')).toMatchObject({ lane: 'own', task: { title: 'o1' } })
    s.setSetting('own_min', '0') // own is off: its important tasks are ignored
    expect(nextUp(db, '2026-10-29')).toMatchObject({ lane: 'client', task: { title: 'c1' } })
  })
})

describe('mail message route', () => {
  const setup = (connected = true, plain = 'Hello\nworld') => {
    const g = fakeGoogle({ messages: { abc123: gmailMsg({ id: 'abc123', plain }) } })
    const { db, store, send } = api()
    const mail = createMail(store, undefined, { clientId: 'c', clientSecret: 's', address: 'owner@example.com', fetch: g.fetch }, null)
    if (connected) { store.setSetting('gmail_status', 'ok'); store.setSetting('gmail_refresh_token', 'rt') }
    db.prepare("INSERT INTO mail (gmail_id, thread_id, from_addr, from_name, subject, received_at, side, action, at) VALUES ('abc123', 'tt1', 'ann@client.com', 'Ann Lee', 'Quote', '2026-10-29T10:00:00.000Z', 'work', 'needs_reply', 'x')").run()
    const app = createApi(db, { mail })
    return { g, get: (p: string) => app.request(p) }
  }

  it('ok shape: plain text body and the Gmail thread link', async () => {
    const { get } = setup(true, 'Can you send the quote?')
    const r = await get('/api/mail/1/message')
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ fromName: 'Ann Lee', fromAddr: 'ann@client.com', subject: 'Quote', receivedAt: '2026-10-29T10:00:00.000Z', body: 'Can you send the quote?', threadUrl: 'https://mail.google.com/mail/u/0/#inbox/tt1' })
  })

  it('body is capped at 20000 chars, not the sync-time 3000', async () => {
    const { get } = setup(true, 'x'.repeat(25000))
    expect((await (await get('/api/mail/1/message')).json()).body).toHaveLength(20000)
  })

  it('html in the body comes back as text, never markup', async () => {
    const g = fakeGoogle({ messages: { abc123: gmailMsg({ id: 'abc123', payload: { mimeType: 'text/html', body: { data: b64url('<p>Hi <script>alert(1)</script><b>there</b></p>') } } }) } })
    const { db, store } = api()
    store.setSetting('gmail_status', 'ok'); store.setSetting('gmail_refresh_token', 'rt')
    db.prepare("INSERT INTO mail (gmail_id, thread_id, from_addr, subject, received_at, side, action, at) VALUES ('abc123', 't', 'a@b.com', 's', 'x', 'work', 'needs_reply', 'x')").run()
    const mail = createMail(store, undefined, { clientId: 'c', clientSecret: 's', address: 'a@b.com', fetch: g.fetch }, null)
    const j = await (await createApi(db, { mail }).request('/api/mail/1/message')).json()
    expect(j.body).toBe('Hi there')
  })

  it('404 unknown id, 400 bad id, 503 disconnected, 502 Gmail failure', async () => {
    expect((await setup().get('/api/mail/99/message')).status).toBe(404)
    expect((await setup().get('/api/mail/abc/message')).status).toBe(400)
    expect((await setup(false).get('/api/mail/1/message')).status).toBe(503)
    const g = fakeGoogle({ messages: {} })
    const { db, store } = api()
    store.setSetting('gmail_status', 'ok'); store.setSetting('gmail_refresh_token', 'rt')
    db.prepare("INSERT INTO mail (gmail_id, thread_id, from_addr, subject, received_at, side, action, at) VALUES ('abc123', 't', 'a@b.com', 's', 'x', 'work', 'needs_reply', 'x')").run()
    const mail = createMail(store, undefined, { clientId: 'c', clientSecret: 's', address: 'a@b.com', fetch: g.fetch }, null)
    expect((await createApi(db, { mail }).request('/api/mail/1/message')).status).toBe(502)
  })
})

describe('voice', () => {
  const KEY = 'test-voice-key'
  const res = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status })

  const audio = () => { const p = join(mkdtempSync(join(tmpdir(), 'hub-tr-')), 'a.ogg'); writeFileSync(p, 'bytes'); return p }

  it('transcribe: Deepgram prerecorded when keyed (content type from the file)', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const f = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return res({ results: { channels: [{ alternatives: [{ transcript: ' had toast ' }] }] } }) }) as unknown as typeof fetch
    const t = createTranscribe({ key: KEY, fetch: f, whisper: async () => { throw new Error('whisper must not run') } })
    expect(await t(audio())).toBe('had toast')
    expect(calls[0].url).toBe('https://api.deepgram.com/v1/listen?model=nova-3&language=en-GB&smart_format=true')
    expect(calls[0].init.headers).toEqual({ Authorization: `Token ${KEY}`, 'Content-Type': 'audio/ogg' })
    expect(Buffer.from(calls[0].init.body as Buffer).toString()).toBe('bytes')
  })

  it('transcribe: falls back to whisper on Deepgram error, bad payload, or no key', async () => {
    const whisper = async () => 'from whisper'
    for (const f of [async () => res({}, 500), async () => res({ results: {} }), async () => { throw new Error('net') }]) {
      expect(await createTranscribe({ key: KEY, fetch: f as unknown as typeof fetch, whisper })(audio())).toBe('from whisper')
    }
    const prev = process.env.DEEPGRAM_API_KEY
    delete process.env.DEEPGRAM_API_KEY
    try { expect(await createTranscribe({ fetch: (async () => { throw new Error('no call') }) as unknown as typeof fetch, whisper })(audio())).toBe('from whisper') } finally { if (prev !== undefined) process.env.DEEPGRAM_API_KEY = prev }
  })
})
