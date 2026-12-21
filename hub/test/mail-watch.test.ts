import { describe, it, expect } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { createMail } from '../src/mail/index.js'
import { addWatch, listWatch, removeWatch } from '../src/mail/sync.js'
import { answers, fakeGoogle, fakeJev, gmailMsg } from './mail-fakes.js'
import { fakeAi } from './fakes.js'

const NOW = '2026-10-29T12:00:00.000Z'
const CONTACT = 'Alex Brooks <alexbrooks@northwind.example>'
const msg = (id: string, from: string, subject = 'Re: Contractor agreement') => ({ id, from, subject, internalDate: Date.parse('2026-10-29T10:00:00Z') })

function setup(msgs: Parameters<typeof gmailMsg>[0][], o: { notify?: (t: string) => Promise<unknown>; decide?: () => ReturnType<typeof answers> } = {}) {
  const g = fakeGoogle({ messages: Object.fromEntries(msgs.map((m) => [m.id, gmailMsg(m)])) })
  const db = openDb(':memory:')
  const store = createStore(db)
  store.setSetting('gmail_status', 'ok'); store.setSetting('gmail_refresh_token', 'rt'); store.setSetting('mail_since', '2026-10-29T08:00:00.000Z')
  store.setSetting('mail_watch', JSON.stringify([{ match: 'northwind.example', label: 'Northwind', at: '2026-11-03T00:00:00.000Z' }])) // the owner's default, set here so both trees run the same
  const sent: string[] = []
  const notify = o.notify ?? (async (t: string) => { sent.push(t) })
  const ai = fakeAi()
  const mail = createMail(store, ai, { clientId: 'c', clientSecret: 's', address: 'owner@example.com', fetch: g.fetch }, fakeJev(() => o.decide?.() ?? answers()), notify)
  return { db, store, mail, ai, sent, rows: () => db.prepare('SELECT * FROM mail').all() as any[] }
}
const call = (app: ReturnType<typeof createApi>, path: string, method = 'GET', body?: unknown) =>
  app.request(path, { method, headers: { 'content-type': 'application/json' }, ...(method !== 'GET' ? { body: JSON.stringify(body ?? {}) } : {}) })

describe('mail watch', () => {

  it('pings once for a watched sender, with name and subject only', async () => {
    const t = setup([msg('0a0001', CONTACT)])
    await t.mail.sync(NOW)
    expect(t.sent).toEqual(['📧 Northwind replied: Alex Brooks — Re: Contractor agreement'])
  })

  it('does not ping for another sender', async () => {
    const t = setup([msg('0a0001', 'Ann Lee <ann@client.com>')])
    await t.mail.sync(NOW)
    expect(t.sent).toEqual([])
  })

  it('does not ping when the sender is ruled trash', async () => {
    const t = setup([msg('0a0001', CONTACT)])
    t.store.setSetting('mail_sender_rules', JSON.stringify({ 'alexbrooks@northwind.example': { action: 'trash', at: NOW } }))
    await t.mail.sync(NOW)
    expect(t.rows()[0].action).toBe('trash')
    expect(t.sent).toEqual([])
  })

  it('a watched sender scored as spam is kept and pinged, not trashed', async () => {
    const t = setup([msg('0a0001', CONTACT)], { decide: () => answers({ spam: 0.95 }) })
    await t.mail.sync(NOW)
    expect(t.rows()[0].action).not.toBe('trash')
    expect(t.sent).toHaveLength(1)
  })

  it('matches a subdomain of a watched domain, not a lookalike domain', async () => {
    const t = setup([msg('0a0001', 'Bob <bob@mail.northwind.example>'), msg('0a0002', 'Eve <eve@notnorthwind.example>')])
    await t.mail.sync(NOW)
    expect(t.sent).toEqual(['📧 Northwind replied: Bob — Re: Contractor agreement'])
  })

  it('a throwing notify never fails the sync or the row', async () => {
    const t = setup([msg('0a0001', CONTACT)], { notify: async () => { throw new Error('ntfy down') } })
    const r = await t.mail.sync(NOW)
    expect(r.triaged).toBe(1)
    expect(t.rows()).toHaveLength(1)
  })

  it('a second sync of the same mail does not ping again', async () => {
    const t = setup([msg('0a0001', CONTACT)])
    await t.mail.sync(NOW)
    await t.mail.sync(NOW)
    expect(t.sent).toHaveLength(1)
  })

  it('matches a full address as well as a domain, and clips a long subject to 80', async () => {
    const t = setup([msg('0a0001', 'Bob <bob@other.com>', 'x'.repeat(200))])
    addWatch(t.store, 'Bob@Other.com', 'Bob', NOW)
    await t.mail.sync(NOW)
    expect(t.sent).toHaveLength(1)
    expect(t.sent[0].startsWith('📧 Bob replied: Bob — ')).toBe(true)
    expect(t.sent[0].length).toBeLessThanOrEqual('📧 Bob replied: Bob — '.length + 80)
  })

  it('add/remove validate: bad match 400, bad label 400, duplicate 400, remove missing 404', () => {
    const store = createStore(openDb(':memory:'))
    expect(() => addWatch(store, 'not a match', 'X', NOW)).toThrow(expect.objectContaining({ status: 400 }))
    expect(() => addWatch(store, 'a@b.com', '  ', NOW)).toThrow(expect.objectContaining({ status: 400 }))
    expect(() => addWatch(store, 'a@b.com', 'y'.repeat(41), NOW)).toThrow(expect.objectContaining({ status: 400 }))
    addWatch(store, ' A@B.com ', ' Ann ', NOW)
    expect(listWatch(store).at(-1)).toEqual({ match: 'a@b.com', label: 'Ann', at: NOW })
    expect(() => addWatch(store, 'a@b.com', 'Again', NOW)).toThrow(expect.objectContaining({ status: 400 }))
    expect(() => removeWatch(store, 'nobody@x.com')).toThrow(expect.objectContaining({ status: 404 }))
    removeWatch(store, 'A@b.com')
    expect(listWatch(store).map((w) => w.match)).toEqual([])
  })

  it('API GET/POST/DELETE round trip', async () => {
    const t = setup([])
    const app = createApi(t.db, { ai: t.ai, mail: t.mail })
    expect(await (await call(app, '/api/mail/watch')).json()).toHaveLength(1)
    const added = await call(app, '/api/mail/watch', 'POST', { match: 'ann@client.com', label: 'Ann' })
    expect(added.status).toBe(200)
    expect((await added.json()).map((w: any) => w.match)).toEqual(['northwind.example', 'ann@client.com'])
    expect((await call(app, '/api/mail/watch', 'POST', { match: 'ann@client.com', label: 'Ann' })).status).toBe(400)
    expect((await call(app, '/api/mail/watch', 'POST', { match: 5 })).status).toBe(400)
    expect((await call(app, '/api/mail/watch/nobody%40x.com', 'DELETE')).status).toBe(404)
    expect((await call(app, '/api/mail/watch/ann%40client.com', 'DELETE')).status).toBe(200)
    expect((await (await call(app, '/api/mail/watch')).json()).map((w: any) => w.match)).toEqual(['northwind.example'])
  })
})
