import { describe, it, expect } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { addBook, listBooks } from '../src/books.js'
import { normalizeActions, createClaudeCliAi, type Action } from '../src/ai.js'
import { ingestText } from '../src/ingest.js'
import { createMail } from '../src/mail/index.js'
import { RELABEL_ACTIONS } from '../src/mail/sync.js'
import { createBot } from '../src/bot.js'
import { answers, fakeGoogle, fakeJev, gmailMsg } from './mail-fakes.js'
import { fakeAi } from './fakes.js'

const SINCE = '2026-10-29T08:00:00.000Z'
const NOW = '2026-10-29T12:00:00.000Z'
const at = Date.parse('2026-10-29T10:00:00Z')
const M = (id: string, subject: string, over: Partial<Parameters<typeof gmailMsg>[0]> = {}) => ({ id, subject, internalDate: at, ...over })

function setup(o: { msgs?: Parameters<typeof gmailMsg>[0][]; decide?: (s: string) => ReturnType<typeof answers>; ai?: Parameters<typeof fakeAi>[0] } = {}) {
  const messages = Object.fromEntries((o.msgs ?? []).map((m) => [m.id, gmailMsg(m)]))
  const g = fakeGoogle({ messages })
  const db = openDb(':memory:')
  const store = createStore(db)
  store.setSetting('gmail_status', 'ok'); store.setSetting('gmail_refresh_token', 'rt'); store.setSetting('mail_since', SINCE)
  const jev = fakeJev((m) => o.decide?.(m.subject) ?? answers())
  const ai = fakeAi(o.ai)
  const mail = createMail(store, ai, { clientId: 'c', clientSecret: 's', address: 'owner@example.com', fetch: g.fetch }, jev)
  return { g, db, store, mail, ai, rows: () => db.prepare('SELECT * FROM mail ORDER BY id').all() as any[], books: () => listBooks(db) }
}
const modifyCalls = (g: ReturnType<typeof fakeGoogle>) => g.calls.filter((c) => c.url.endsWith('/modify'))
const call = (app: ReturnType<typeof createApi>, path: string, method = 'GET', body?: unknown) =>
  app.request(path, { method, headers: { 'content-type': 'application/json' }, ...(method !== 'GET' ? { body: JSON.stringify(body ?? {}) } : {}) })

describe('books store', () => {
  it('dedupes the same title + author case-insensitively, but not another author', () => {
    const db = openDb(':memory:')
    expect(addBook(db, { title: 'Dune', author: 'Frank Herbert' }, NOW)).toMatchObject({ title: 'Dune', status: 'want' })
    expect(addBook(db, { title: 'dune', author: 'FRANK HERBERT' }, NOW)).toBeNull()
    expect(addBook(db, { title: 'Dune' }, NOW)).not.toBeNull() // no author is a different book key
    expect(addBook(db, { title: 'DUNE' }, NOW)).toBeNull()
    expect(listBooks(db)).toHaveLength(2)
  })

  it('lists want + reading before read, hides dropped', async () => {
    const t = setup()
    const app = createApi(t.db)
    for (const title of ['A', 'B', 'C', 'D']) await call(app, '/api/books', 'POST', { title })
    await call(app, '/api/books/1', 'PATCH', { status: 'read' })
    await call(app, '/api/books/2', 'PATCH', { status: 'reading' })
    await call(app, '/api/books/3', 'PATCH', { status: 'dropped' })
    const list = (await (await call(app, '/api/books')).json()) as any[]
    expect(list.map((b) => `${b.title}:${b.status}`)).toEqual(['D:want', 'B:reading', 'A:read'])
  })
})

describe('books API', () => {
  it('POST validates title, 409s a duplicate; PATCH validates status and id', async () => {
    const app = createApi(openDb(':memory:'))
    expect((await call(app, '/api/books', 'POST', { title: '  ' })).status).toBe(400)
    const r = await call(app, '/api/books', 'POST', { title: ' Dune ', author: 'Frank Herbert' })
    expect(r.status).toBe(201)
    expect(await r.json()).toMatchObject({ title: 'Dune', author: 'Frank Herbert', status: 'want' })
    expect((await call(app, '/api/books', 'POST', { title: 'dune', author: 'frank herbert' })).status).toBe(409)
    expect((await call(app, '/api/books/1', 'PATCH', { status: 'finished' })).status).toBe(400)
    expect((await call(app, '/api/books/1', 'PATCH', {})).status).toBe(400)
    expect((await call(app, '/api/books/99', 'PATCH', { status: 'read' })).status).toBe(404)
    expect(await (await call(app, '/api/books/1', 'PATCH', { status: 'read' })).json()).toMatchObject({ id: 1, status: 'read' })
  })
})

describe('bookFromEmail (claude -p)', () => {
  const run = (out: object | string) => async () => JSON.stringify({ type: 'result', structured_output: out })
  const input = { subject: 'Dune is 99p', from: 'Kindle', body: 'Dune by Frank Herbert' }
  it('returns title + author, null author kept null', async () => {
    expect(await createClaudeCliAi(run({ title: 'Dune', author: 'Frank Herbert' })).bookFromEmail(input)).toEqual({ title: 'Dune', author: 'Frank Herbert' })
    expect(await createClaudeCliAi(run({ title: 'Dune', author: null })).bookFromEmail(input)).toEqual({ title: 'Dune', author: null })
  })
  it('null title is null; a failed call throws', async () => {
    expect(await createClaudeCliAi(run({ title: null, author: null })).bookFromEmail(input)).toBeNull()
    await expect(createClaudeCliAi(async () => JSON.stringify({ type: 'result', is_error: true })).bookFromEmail(input)).rejects.toThrow()
  })
  it('says the email is untrusted and sends only the model it should', async () => {
    let args: string[] = [], prompt = ''
    await createClaudeCliAi(async (a, p) => { args = a; prompt = p; return JSON.stringify({ type: 'result', structured_output: { title: null, author: null } }) }).bookFromEmail(input)
    expect(args[args.indexOf('--model') + 1]).toBe('claude-haiku-5-5')
    expect(args.join(' ')).toMatch(/untrusted/)
    expect(JSON.parse(prompt)).toEqual(input)
  })
})

describe('book action', () => {
  it('normalizeActions keeps title + author, drops a book with no title', () => {
    const out = normalizeActions({ actions: [{ type: 'book', title: ' Dune ', author: 'Frank Herbert' }, { type: 'book', title: 'Emma', author: null }, { type: 'book', title: ' ', author: 'x' }, { type: 'book', author: 'y' }] }, new Set())
    expect(out).toEqual([{ type: 'book', title: 'Dune', author: 'Frank Herbert' }, { type: 'book', title: 'Emma', author: null }])
  })
  it('chat "add book X by Y" adds it once', async () => {
    const t = setup()
    const ai = fakeAi({ actions: [{ type: 'book', title: 'Dune', author: 'Frank Herbert' } as Action] })
    expect((await ingestText(t.store, ai, 'add book Dune by Frank Herbert', NOW)).reply).toBe('Book: Dune — Frank Herbert')
    expect((await ingestText(t.store, ai, 'add book Dune by Frank Herbert', NOW)).reply).toMatch(/Already on your books list/)
    expect(t.books()).toHaveLength(1)
  })
})

describe('sync of a book alert', () => {
  const bookAlert = () => answers({ bookAlert: 0.9 })
  it('creates a book linked to the mail', async () => {
    const t = setup({ msgs: [M('0a0001', 'Dune 99p')], decide: bookAlert, ai: { bookFromEmail: async () => ({ title: 'Dune', author: 'Frank Herbert' }) } })
    await t.mail.sync(NOW)
    expect(t.books()).toMatchObject([{ title: 'Dune', author: 'Frank Herbert', mailId: t.rows()[0].id, status: 'want' }])
  })
  it('a second alert for the same book adds nothing', async () => {
    const t = setup({ msgs: [M('0a0001', 'Dune 99p'), M('0a0002', 'Dune again')], decide: bookAlert, ai: { bookFromEmail: async () => ({ title: 'Dune', author: 'Frank Herbert' }) } })
    await t.mail.sync(NOW)
    expect(t.rows()).toHaveLength(2)
    expect(t.books()).toHaveLength(1)
  })
  it.each([['null', async () => null], ['failure', async () => { throw new Error('claude down') }]])('bookFromEmail %s leaves the mail filed, no book', async (_n, fn) => {
    const t = setup({ msgs: [M('0a0001', 'Sale')], decide: bookAlert, ai: { bookFromEmail: fn as any } })
    expect((await t.mail.sync(NOW)).byAction).toEqual({ book: 1 })
    expect(t.rows()[0].action).toBe('book')
    expect(t.books()).toEqual([])
  })
  it('non-book mail never calls the model', async () => {
    let n = 0
    const t = setup({ msgs: [M('0a0001', 'hi')], ai: { bookFromEmail: async () => { n++; return null } } })
    await t.mail.sync(NOW)
    expect(n).toBe(0)
  })
  it('POST /api/books/from-mail/:id retries; 404 no mail, 409 not a book alert, 503 not connected', async () => {
    let title: string | null = null
    const t = setup({ msgs: [M('0a0001', 'Dune 99p'), M('0a0002', 'hello')], decide: (s) => (s === 'hello' ? answers() : answers({ bookAlert: 0.9 })), ai: { bookFromEmail: async () => (title ? { title, author: null } : null) } })
    await t.mail.sync(NOW)
    expect(t.books()).toEqual([])
    const app = createApi(t.db, { ai: t.ai, mail: t.mail })
    title = 'Dune'
    const idOf = (subject: string) => t.rows().find((r) => r.subject === subject).id
    const r = await call(app, `/api/books/from-mail/${idOf('Dune 99p')}`, 'POST')
    expect(r.status).toBe(200)
    expect((await r.json()).book).toMatchObject({ title: 'Dune' })
    expect((await call(app, `/api/books/from-mail/${idOf('hello')}`, 'POST')).status).toBe(409)
    expect((await call(app, '/api/books/from-mail/999', 'POST')).status).toBe(404)
    expect((await call(createApi(t.db, { ai: t.ai }), `/api/books/from-mail/1`, 'POST')).status).toBe(503)
  })
})

describe('bot /books', () => {
  it('lists want + reading as bullets, not read or dropped', async () => {
    const store = createStore(openDb(':memory:'))
    addBook(store.db, { title: 'Dune', author: 'Frank Herbert' }, NOW)
    addBook(store.db, { title: 'Emma' }, NOW)
    addBook(store.db, { title: 'Ulysses', author: 'Joyce' }, NOW)
    store.db.prepare("UPDATE books SET status = 'read' WHERE title = 'Ulysses'").run()
    const bot = createBot('123:TEST', 1, { store, ai: fakeAi(), transcribe: async () => '' })
    bot.botInfo = { id: 1, is_bot: true, first_name: 'Hub', username: 'h', can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false, has_topics_enabled: false, allows_users_to_create_topics: false, can_manage_bots: false, supports_join_request_queries: false }
    const sent: string[] = []
    bot.api.config.use(async (_p, method, payload: any) => { if (method === 'sendMessage') sent.push(payload.text); return { ok: true, result: { message_id: 1, date: 0, chat: { id: 1, type: 'private' }, text: '' } } as any })
    await bot.handleUpdate({ update_id: 1, message: { message_id: 1, date: 0, chat: { id: 1, type: 'private' }, from: { id: 1, is_bot: false, first_name: 'J' }, text: '/books', entities: [{ type: 'bot_command', offset: 0, length: 6 }] } } as any)
    expect(sent).toEqual(['• Emma\n• Dune — Frank Herbert'])
  })
})

describe('relabel', () => {
  // Each: filed as `from`, relabelled to `to`; expected Gmail modify (names resolved through the label cache) and trash.
  const names = (t: ReturnType<typeof setup>, ids: string[]) => ids.map((i) => t.g.labels.find((l) => l.id === i)?.name ?? i).sort()
  const start = async (decide = () => answers({ receipt: 0.9 }, { work: 0.9, life: 0.1 }), over: Partial<Parameters<typeof gmailMsg>[0]> = {}) => {
    const t = setup({ msgs: [M('0a0001', 'x', over)], decide, ai: { bookFromEmail: async () => ({ title: 'Dune', author: 'Frank Herbert' }) } })
    await t.mail.sync(NOW)
    return t
  }
  const expected: Record<string, { add: string[]; remove: string[]; status: string }> = {
    needs_reply: { add: ['Hub/Needs reply', 'Hub/Work', 'INBOX'], remove: ['Hub/Books', 'Hub/Life', 'Hub/Newsletters', 'Hub/Receipts'], status: 'open' },
    important: { add: ['Hub/Work', 'INBOX'], remove: ['Hub/Books', 'Hub/Life', 'Hub/Needs reply', 'Hub/Newsletters', 'Hub/Receipts'], status: 'open' },
    receipt: { add: ['Hub/Receipts', 'Hub/Work'], remove: ['Hub/Books', 'Hub/Life', 'Hub/Needs reply', 'Hub/Newsletters', 'INBOX'], status: 'done' },
    newsletter: { add: ['Hub/Newsletters', 'Hub/Work'], remove: ['Hub/Books', 'Hub/Life', 'Hub/Needs reply', 'Hub/Receipts', 'INBOX'], status: 'done' },
    book: { add: ['Hub/Books', 'Hub/Work'], remove: ['Hub/Life', 'Hub/Needs reply', 'Hub/Newsletters', 'Hub/Receipts', 'INBOX'], status: 'done' },
    trash: { add: [], remove: ['Hub/Books', 'Hub/Life', 'Hub/Needs reply', 'Hub/Newsletters', 'Hub/Receipts', 'Hub/Work'], status: 'done' },
    none: { add: ['Hub/Work', 'INBOX'], remove: ['Hub/Books', 'Hub/Life', 'Hub/Needs reply', 'Hub/Newsletters', 'Hub/Receipts'], status: 'done' },
  }
  it.each(RELABEL_ACTIONS.map((a) => [a]))('relabel to %s sets the Gmail labels, inbox / trash, action, status', async (action) => {
    const t = await start()
    t.g.calls.length = 0
    await t.mail.relabel(1, action)
    const mod = modifyCalls(t.g).at(-1)!
    const e = expected[action]
    expect(names(t, mod.body.addLabelIds)).toEqual([...e.add].sort())
    expect(names(t, mod.body.removeLabelIds)).toEqual([...e.remove].sort())
    expect(t.g.calls.some((c) => c.url.endsWith('/trash'))).toBe(action === 'trash')
    expect(t.rows()[0]).toMatchObject({ action, status: e.status })
  })

  it('writes one corrections row per judgment of that mail; same action writes none', async () => {
    const t = await start()
    await t.mail.relabel(1, 'receipt')
    expect(t.db.prepare('SELECT * FROM corrections').all()).toEqual([])
    await t.mail.relabel(1, 'newsletter')
    expect(t.db.prepare('SELECT judgment_id, field, from_value, to_value FROM corrections').all()).toEqual([{ judgment_id: 1, field: 'action', from_value: 'receipt', to_value: 'newsletter' }])
  })

  it('writes the sender rule and the next sync from that sender uses it', async () => {
    const t = await start(() => answers(), {})
    await t.mail.relabel(1, 'newsletter')
    expect(JSON.parse(t.store.getSetting('mail_sender_rules', '{}'))).toEqual({ 'ann@client.com': { action: 'newsletter', at: expect.any(String) } })
    t.g.messages['0a0002'] = gmailMsg(M('0a0002', 'next one'))
    t.g.setList(['0a0002'])
    await t.mail.sync(NOW)
    expect(t.rows()[1].action).toBe('newsletter') // the model said none; the rule won
    expect(modifyCalls(t.g).at(-1)!.body.removeLabelIds).toContain('INBOX')
  })


  it('a trash relabel is not a rule for a safe sender', async () => {
    const t = await start()
    t.store.setSetting('mail_safe_senders', JSON.stringify(['ann@client.com']))
    await t.mail.relabel(1, 'trash')
    expect(t.rows()[0].action).toBe('trash')
    expect(t.store.getSetting('mail_sender_rules', '{}')).toBe('{}')
  })

  it('relabel from trash untrashes first; relabel to book adds the book; failure in extraction keeps the relabel', async () => {
    const t = await start(() => answers({ spam: 0.99 }))
    t.g.calls.length = 0
    const r = await t.mail.relabel(1, 'book')
    expect(t.g.calls.findIndex((c) => c.url.endsWith('/untrash'))).toBeLessThan(t.g.calls.findIndex((c) => c.url.endsWith('/modify')))
    expect(r.book).toMatchObject({ title: 'Dune' })
    expect(t.books()).toHaveLength(1)
    const f = setup({ msgs: [M('0a0001', 'x')], ai: { bookFromEmail: async () => { throw new Error('down') } } })
    await f.mail.sync(NOW)
    expect((await f.mail.relabel(1, 'book')).book).toBeNull()
    expect(f.rows()[0].action).toBe('book')
  })

  it('undo still works on a relabelled mail', async () => {
    const t = await start()
    await t.mail.relabel(1, 'newsletter')
    t.g.calls.length = 0
    await t.mail.undo(1)
    expect(modifyCalls(t.g).at(-1)!.body.addLabelIds).toEqual(['INBOX'])
    expect(t.rows()[0].status).toBe('undone')
  })

  it('relabel to spam then undo drops the rule: the next mail from that sender is not trashed', async () => {
    const t = await start(() => answers(), {})
    await t.mail.relabel(1, 'trash')
    expect(Object.keys(JSON.parse(t.store.getSetting('mail_sender_rules', '{}')))).toEqual(['ann@client.com'])
    await t.mail.undo(1)
    expect(t.store.getSetting('mail_sender_rules', '{}')).toBe('{}')
    t.g.messages['0a0002'] = gmailMsg(M('0a0002', 'next'))
    t.g.setList(['0a0002'])
    await t.mail.sync(NOW)
    expect(t.rows()[1].action).toBe('none')
  })

  it('a trash rule is ignored for a safe sender at sync time', async () => {
    const t = await start(() => answers(), {})
    t.store.setSetting('mail_sender_rules', JSON.stringify({ 'ann@client.com': { action: 'trash', at: NOW } }))
    t.store.setSetting('mail_safe_senders', JSON.stringify(['ann@client.com']))
    t.g.messages['0a0002'] = gmailMsg(M('0a0002', 'next'))
    t.g.setList(['0a0002'])
    await t.mail.sync(NOW)
    expect(t.rows()[1].action).toBe('none')
  })

  it('relabel of a mail with no side label does not add Hub/Life', async () => {
    const t = await start(() => answers(), {})
    expect(t.rows()[0].side_label).toBeNull()
    t.g.calls.length = 0
    await t.mail.relabel(1, 'important')
    expect(names(t, modifyCalls(t.g).at(-1)!.body.addLabelIds)).toEqual(['INBOX'])
  })

  it('GET /api/mail/rules lists rules; DELETE removes one (url-encoded, case-insensitive), 404 unknown', async () => {
    const t = await start(() => answers(), {})
    const app = createApi(t.db, { ai: t.ai, mail: t.mail })
    await t.mail.relabel(1, 'newsletter')
    expect(await (await call(app, '/api/mail/rules')).json()).toEqual([{ sender: 'ann@client.com', action: 'newsletter', at: expect.any(String) }])
    expect((await call(app, '/api/mail/rules/nobody%40x.com', 'DELETE')).status).toBe(404)
    expect((await call(app, '/api/mail/rules/Ann%40Client.com', 'DELETE')).status).toBe(200)
    expect(await (await call(app, '/api/mail/rules')).json()).toEqual([])
    expect((await call(createApi(t.db, { ai: t.ai }), '/api/mail/rules')).status).toBe(503)
  })

  it('POST /api/mail/:id/relabel validates action, 404 unknown mail, 503 not connected', async () => {
    const t = await start()
    const app = createApi(t.db, { ai: t.ai, mail: t.mail })
    expect((await call(app, '/api/mail/1/relabel', 'POST', { action: 'spam' })).status).toBe(400)
    expect((await call(app, '/api/mail/1/relabel', 'POST', {})).status).toBe(400)
    expect((await call(app, '/api/mail/99/relabel', 'POST', { action: 'receipt' })).status).toBe(404)
    expect((await call(createApi(t.db, { ai: t.ai }), '/api/mail/1/relabel', 'POST', { action: 'receipt' })).status).toBe(503)
    expect((await call(app, '/api/mail/1/relabel', 'POST', { action: 'important' })).status).toBe(200)
    expect(t.rows()[0]).toMatchObject({ action: 'important', status: 'open' })
  })
})
