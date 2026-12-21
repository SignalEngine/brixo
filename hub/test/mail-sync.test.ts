import { MAIL_QUESTIONS_VERSION } from '../src/mail/questions.js'
import { describe, it, expect, vi } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { buildRaw, doneMail, parseFrom } from '../src/mail/sync.js'
import { createMail, buildMail } from '../src/mail/index.js'
import { buildDigest, mailDigestTick } from '../src/mail/digest.js'
import { answers, fakeGoogle, fakeJev, gmailMsg, mailRow } from './mail-fakes.js'
import { fakeAi } from './fakes.js'

const SINCE = '2026-10-29T08:00:00.000Z'
const NOW = '2026-10-29T12:00:00.000Z'
const at = (h: number) => Date.parse(`2026-10-29T${String(h).padStart(2, '0')}:00:00Z`)
type A = Parameters<typeof answers>

function setup(o: { msgs?: Parameters<typeof gmailMsg>[0][]; decide?: (subject: string) => ReturnType<typeof answers>; google?: Parameters<typeof fakeGoogle>[0]; ai?: Parameters<typeof fakeAi>[0] } = {}) {
  const messages = Object.fromEntries((o.msgs ?? []).map((m) => [m.id, gmailMsg(m)]))
  const g = fakeGoogle({ messages, ...o.google })
  const db = openDb(':memory:')
  const store = createStore(db)
  store.setSetting('gmail_status', 'ok'); store.setSetting('gmail_refresh_token', 'rt'); store.setSetting('mail_since', SINCE)
  const jev = fakeJev((m) => o.decide?.(m.subject) ?? answers())
  const drafted: any[] = []
  const ai = fakeAi({ draftReply: async (i) => { drafted.push(i); return 'Hi Ann,\nSent the quote.\nRobin' }, ...o.ai })
  const mail = createMail(store, ai, { clientId: 'c', clientSecret: 's', address: 'owner@example.com', fetch: g.fetch }, jev)
  return { g, db, store, jev, mail, ai, drafted, rows: () => db.prepare('SELECT * FROM mail ORDER BY id').all() as any[] }
}
const M = (id: string, subject: string, over: Partial<Parameters<typeof gmailMsg>[0]> = {}) => ({ id, subject, internalDate: at(10), ...over })

describe('syncMail', () => {
  it('skips ids already in mail and mail from before mail_since', async () => {
    const t = setup({ msgs: [M('0a0001', 'old backlog', { internalDate: at(7) }), M('0a0002', 'fresh'), M('0a0003', 'seen already')] })
    t.db.prepare("INSERT INTO mail (gmail_id, thread_id, from_addr, subject, received_at, side, action, at) VALUES ('0a0003','t','x@y.z','seen already',?,'life','none',?)").run(NOW, NOW)
    const r = await t.mail.sync(NOW)
    expect(r).toMatchObject({ seen: 3, triaged: 1 })
    expect(t.jev.asked.map((m) => m.subject)).toEqual(['fresh'])
    expect(t.g.calls.filter((c) => c.url.includes('/modify') || c.url.includes('/trash'))).toHaveLength(0) // the backlog is never touched
    await t.mail.sync(NOW) // second run: nothing new, the old one is not re-fetched
    expect(t.g.calls.filter((c) => c.url.includes('/messages/0a0001'))).toHaveLength(1)
  })

  it('works oldest first, writes the row and logs the judgment with the exact payload', async () => {
    const t = setup({ msgs: [M('0a0002', 'newer', { internalDate: at(11) }), M('0a0001', 'older')], google: { list: ['0a0002', '0a0001'] }, decide: () => answers({ needsReply: 0.9, deadline: 0.8, aboutProject: 0.9 }, { work: 0.9, life: 0.1 }, { bluebird: 0.8, hub: 0.2 }) })
    const r = await t.mail.sync(NOW)
    expect(t.jev.asked.map((m) => m.subject)).toEqual(['older', 'newer'])
    expect(r).toEqual({ seen: 2, triaged: 2, byAction: { needs_reply: 2 } })
    const row = t.rows()[0]
    expect(row).toMatchObject({ gmail_id: '0a0001', thread_id: 'ee0a0001', from_addr: 'ann@client.com', from_name: 'Ann Lee', subject: 'older', side: 'work', project: 'bluebird', action: 'needs_reply', deadline: 1, status: 'open' })
    const j = t.db.prepare('SELECT * FROM judgments WHERE record_id = ?').get(row.id) as any
    expect(j).toMatchObject({ source: 'email', question: 'mail.triage', version: MAIL_QUESTIONS_VERSION, model: 'jev-1.13.0', action: 'needs_reply', record_type: 'mail' })
    expect(JSON.parse(j.payload)).toEqual({ state: { email: { subject: 'older' } } })
    expect(JSON.parse(j.answer).needsReply.noul).toBe(0.9)
  })

  it('applies labels + archive in Gmail (receipt) and trash (spam)', async () => {
    const t = setup({ msgs: [M('0a0001', 'receipt'), M('0a0002', 'scam')], google: { list: ['0a0002', '0a0001'] }, decide: (s) => (s === 'scam' ? answers({ spam: 0.99 }) : answers({ receipt: 0.9 }, { work: 0.9, life: 0.1 })) })
    await t.mail.sync(NOW)
    const mod = t.g.calls.find((c) => c.url.endsWith('/messages/0a0001/modify'))!
    expect(mod.body.removeLabelIds).toEqual(['INBOX'])
    expect(mod.body.addLabelIds).toHaveLength(2)
    expect(t.g.labels.map((l) => l.name)).toEqual(['Hub/Receipts', 'Hub/Work'])
    expect(t.g.calls.some((c) => c.url.endsWith('/messages/0a0002/trash'))).toBe(true)
    expect(t.rows().map((r) => r.action)).toEqual(['receipt', 'trash'])
  })

  it('a TypeSafe failure leaves no row and the mail is retried next sync', async () => {
    let fail = true
    const t = setup({ msgs: [M('0a0001', 'x')] })
    const ask = t.jev.ask.bind(t.jev)
    t.jev.ask = async (m) => { if (fail) throw new Error('typesafe 500'); return ask(m) }
    expect((await t.mail.sync(NOW)).triaged).toBe(0)
    expect(t.rows()).toHaveLength(0)
    fail = false
    expect((await t.mail.sync(NOW)).triaged).toBe(1)
    expect(t.rows()).toHaveLength(1)
  })

  it('a Gmail failure leaves no row and no judgment, retried next sync', async () => {
    let broken = true
    const t = setup({ msgs: [M('0a0001', 'x')], decide: () => answers({ receipt: 0.9 }), google: { failOn: (c) => broken && c.url.endsWith('/modify') } })
    expect((await t.mail.sync(NOW)).triaged).toBe(0)
    expect(t.rows()).toHaveLength(0)
    expect(t.db.prepare('SELECT count(*) n FROM judgments').get()).toEqual({ n: 0 })
    broken = false
    expect((await t.mail.sync(NOW)).triaged).toBe(1)
  })

  it('syncTick syncs at most every 10 minutes and only when connected', async () => {
    const settle = () => new Promise((r) => setTimeout(r, 20))
    const t = setup({ msgs: [M('0a0001', 'x')] })
    t.mail.syncTick(NOW); await settle()
    t.mail.syncTick('2026-10-29T12:05:00.000Z'); await settle()
    expect(t.jev.asked).toHaveLength(1)
    t.g.setList(['0a0001'])
    expect(t.g.calls.filter((c) => c.method === 'GET' && c.url.includes('/messages?'))).toHaveLength(1)
    t.mail.syncTick('2026-10-29T12:11:00.000Z'); await settle()
    expect(t.g.calls.filter((c) => c.method === 'GET' && c.url.includes('/messages?'))).toHaveLength(2)
    const off = setup(); off.store.setSetting('gmail_status', 'reauth')
    off.mail.syncTick(NOW); await settle()
    expect(off.g.calls).toHaveLength(0)
  })
})

describe('undo / done', () => {
  it('undo of a trash untrashes and makes the sender safe; twice is 409', async () => {
    const t = setup({ msgs: [M('0a0001', 'scam', { from: 'Spammy <Bad@Example.com>' })], decide: () => answers({ spam: 0.99 }) })
    await t.mail.sync(NOW)
    const id = t.rows()[0].id
    await t.mail.undo(id)
    expect(t.g.calls.some((c) => c.url.endsWith('/messages/0a0001/untrash'))).toBe(true)
    expect(JSON.parse(t.store.getSetting('mail_safe_senders', '[]'))).toEqual(['bad@example.com'])
    expect(t.rows()[0].status).toBe('undone')
    await expect(t.mail.undo(id)).rejects.toMatchObject({ status: 409 })
    // the same sender is now never trashed
    t.g.messages['0a0009'] = gmailMsg(M('0a0009', 'again', { from: 'Bad@example.com' }))
    t.g.setList(['0a0009'])
    await t.mail.sync(NOW)
    expect(t.rows()[1].action).toBe('none')
  })

  it('undo of a label+archive removes the Hub labels and returns it to the inbox', async () => {
    const t = setup({ msgs: [M('0a0001', 'receipt')], decide: () => answers({ receipt: 0.9 }, { work: 0.9, life: 0.1 }) })
    await t.mail.sync(NOW)
    await t.mail.undo(t.rows()[0].id)
    const mod = t.g.calls.filter((c) => c.url.endsWith('/messages/0a0001/modify')).at(-1)!
    expect(mod.body.addLabelIds).toEqual(['INBOX'])
    expect(mod.body.removeLabelIds).toEqual(expect.arrayContaining(t.g.labels.map((l) => l.id)))
    await expect(t.mail.undo(t.rows()[0].id)).rejects.toMatchObject({ status: 409 })
    expect(JSON.parse(t.store.getSetting('mail_safe_senders', '[]'))).toEqual([]) // only a trash undo trusts the sender
  })

  it('done changes only the status; unknown ids are 404', async () => {
    const t = setup({ msgs: [M('0a0001', 'q')], decide: () => answers({ needsReply: 0.9 }) })
    await t.mail.sync(NOW)
    const before = t.g.calls.length
    t.mail.done(t.rows()[0].id)
    expect(t.rows()[0].status).toBe('done')
    expect(t.g.calls.length).toBe(before)
    expect(() => t.mail.done(999)).toThrow(expect.objectContaining({ status: 404 }))
    await expect(t.mail.undo(999)).rejects.toMatchObject({ status: 404 })
  })
})

describe('draft reply', () => {
  const draftOf = (t: ReturnType<typeof setup>) => t.g.calls.find((c) => c.url.endsWith('/drafts'))!
  const decode = (raw: string) => Buffer.from(raw, 'base64url').toString()


  it('view lists what came in today on that side, apart from what needs him', async () => {
    const t = setup({ msgs: [M('0a0001', 'Reply me'), M('0a0002', 'Code'), M('0a0003', 'Old'), M('0a0004', 'Other side')] })
    await t.mail.sync(NOW)
    const id = (subject: string) => t.rows().find((r) => r.subject === subject).id
    const set = t.db.prepare('UPDATE mail SET side = ?, action = ?, received_at = ? WHERE id = ?')
    const yesterday = new Date(Date.parse(NOW) - 86_400_000).toISOString()
    set.run('life', 'needs_reply', NOW, id('Reply me')); set.run('life', 'none', NOW, id('Code')); set.run('life', 'none', yesterday, id('Old')); set.run('work', 'none', NOW, id('Other side'))
    const a = t.mail.view('life', NOW).arrived
    expect(a.count).toBe(2)
    expect(a.items.map((i) => i.subject)).toEqual(['Code'])
  })

  it('a second tap, during or after the first, makes no second draft', async () => {
    const t = setup({ msgs: [M('0a0001', 'Quote')], decide: () => answers({ needsReply: 0.9 }) })
    await t.mail.sync(NOW)
    const id = t.rows()[0].id
    const [a, b] = await Promise.all([t.mail.draft(id), t.mail.draft(id)])
    expect(b).toEqual(a)
    expect(await t.mail.draft(id)).toEqual({ text: '', draftUrl: 'https://mail.google.com/mail/u/0/#drafts' })
    expect(t.drafted).toHaveLength(1)
    expect(t.g.calls.filter((c) => c.method === 'POST' && c.url.includes('/drafts'))).toHaveLength(1)
  })

  it('a draft deleted or sent in Gmail can be drafted again', async () => {
    const t = setup({ msgs: [M('0a0001', 'Quote')], decide: () => answers({ needsReply: 0.9 }) })
    await t.mail.sync(NOW)
    const id = t.rows()[0].id
    t.store.db.prepare("UPDATE mail SET draft_id = 'gone' WHERE id = ?").run(id)
    expect((await t.mail.draft(id)).text).toContain('Hi Ann')
    expect(t.rows()[0].draft_id).not.toBe('gone')
  })

  it('no project -> vault null; From used when there is no Reply-To; plain subject gets one Re:', async () => {
    const t = setup({ msgs: [M('0a0001', 'Quote')], decide: () => answers({ needsReply: 0.9 }) })
    await t.mail.sync(NOW)
    await t.mail.draft(t.rows()[0].id)
    expect(t.drafted[0].vault).toBeNull()
    const raw = decode(draftOf(t).body.message.raw)
    expect(raw).toContain('To: Ann Lee <ann@client.com>')
    expect(raw).toContain('Subject: Re: Quote')
  })

  it('header injection is stripped and non-ASCII subjects are encoded', () => {
    const raw = decode(buildRaw(mailRow({ subject: 'Café\r\nBcc: evil@x.com', replyTo: 'a@b.c\r\nBcc: e@x.com' }), 'body'))
    const head = raw.split('\r\n\r\n')[0]
    expect(head.split('\r\n').filter((l) => l.startsWith('Bcc'))).toEqual([])
    expect(head).toContain('=?UTF-8?B?')
  })

  it('parseFrom handles names, quotes and bare addresses', () => {
    expect(parseFrom('"Lee, Ann" <Ann@X.com>')).toEqual({ name: 'Lee, Ann', addr: 'ann@x.com' })
    expect(parseFrom('bob@x.com')).toEqual({ name: null, addr: 'bob@x.com' })
  })
})

describe('digest', () => {
  const seed = (t: ReturnType<typeof setup>, rows: { action: string; subject: string; name?: string; deadline?: number; at?: string; status?: string }[]) =>
    rows.forEach((r, i) => t.db.prepare("INSERT INTO mail (gmail_id, thread_id, from_addr, from_name, subject, received_at, side, action, deadline, status, at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
      .run(`0b${String(i).padStart(4, '0')}`, `t${i}`, 'a@b.c', r.name ?? 'Ann', r.subject, NOW, 'work', r.action, r.deadline ?? 0, r.status ?? 'open', r.at ?? '2026-10-29T06:00:00.000Z'))

  it('lists sections, deadline tag, books and filed line; omits empty sections', () => {
    const t = setup()
    seed(t, [
      { action: 'needs_reply', subject: 'Quote?', deadline: 1 }, { action: 'important', subject: 'Contract' },
      { action: 'book', subject: 'New Sanderson' }, { action: 'book', subject: 'Deal' },
      { action: 'receipt', subject: 'r1' }, { action: 'receipt', subject: 'r2' }, { action: 'newsletter', subject: 'n' }, { action: 'trash', subject: 's' }, { action: 'none', subject: 'z' },
    ])
    const d = buildDigest(t.store, NOW)
    expect(d.text).toBe([
      'Mail since yesterday: 9 in.', 'Needs reply (1):', '• Ann: Quote? (deadline)', 'Important (1):', '• Ann: Contract',
      'Books: New Sanderson; Deal', 'Filed: 2 receipts, 1 newsletters · binned 1 spam',
    ].join('\n'))
    expect(d.keys).toEqual([{ label: 'Open: Ann', data: 'https://mail.google.com/mail/u/0/#inbox/t0' }, { label: 'Draft: Ann', data: `md:${(t.db.prepare("SELECT id FROM mail WHERE subject='Quote?'").get() as any).id}` }])
    expect(buildDigest(setup().store, NOW).text).toBe('Mail since yesterday: 0 in.')
  })

  it('caps a section at 5 bullets then "+n more in the app"; at most 5 rows of keys', () => {
    const t = setup()
    seed(t, Array.from({ length: 7 }, (_, i) => ({ action: 'needs_reply', subject: `s${i}`, name: `P${i}` })))
    const d = buildDigest(t.store, NOW)
    expect(d.text.split('\n').filter((l) => l.startsWith('•'))).toHaveLength(5)
    expect(d.text).toContain('Needs reply (7):')
    expect(d.text).toContain('+2 more in the app')
    expect(d.keys).toHaveLength(10)
  })

  it('daily covers the last 24 h; /mail also lists older open needs-reply; done ones drop out', () => {
    const t = setup()
    seed(t, [{ action: 'needs_reply', subject: 'old', at: '2026-10-27T09:00:00.000Z' }, { action: 'needs_reply', subject: 'finished', status: 'done' }, { action: 'needs_reply', subject: 'new' }])
    expect(buildDigest(t.store, NOW).text).not.toContain('old')
    const od = buildDigest(t.store, NOW, true).text
    expect(od).toContain('Ann: old')
    expect(od).toContain('Ann: new')
    expect(od).not.toContain('finished')
  })

  it('reauth -> one reconnect line', () => {
    const t = setup(); t.store.setSetting('gmail_status', 'reauth')
    vi.stubEnv('HUB_OWNER_LOGIN', 'someone@example.com')
    expect(buildDigest(t.store, NOW)).toEqual({ text: expect.stringMatching(/^Gmail needs reconnecting: .*oauth\/google\/start$/), keys: [] })
    vi.stubEnv('HUB_OWNER_LOGIN', '') // no owner login: the sign-in link has no Bearer, so the text opens the mail page
    expect(buildDigest(t.store, NOW)).toEqual({ text: expect.stringMatching(/^Gmail needs reconnecting: .*\?tile=mail$/), keys: [] })
    vi.unstubAllEnvs()
  })

  it('sends once a day at mail_digest_time, weekends too, not before the time', async () => {
    const t = setup()
    const sent: string[] = []
    const send = async (d: { text: string }) => void sent.push(d.text)
    await mailDigestTick(t.store, '2026-10-29T07:59:00.000Z', send)
    expect(sent).toHaveLength(0)
    await mailDigestTick(t.store, '2026-10-29T08:00:00.000Z', send) // Thu, GMT
    await mailDigestTick(t.store, '2026-10-29T15:00:00.000Z', send)
    expect(sent).toHaveLength(1)
    await mailDigestTick(t.store, '2026-10-31T08:00:00.000Z', send) // Saturday
    expect(sent).toHaveLength(2)
    await mailDigestTick(t.store, '2026-11-01T07:00:00.000Z', send) // Sunday, still before 08:00 GMT
    t.store.setSetting('mail_digest_time', '06:30')
    await mailDigestTick(t.store, '2026-11-01T07:00:00.000Z', send)
    expect(sent).toHaveLength(3)
  })

  it('does not send when mail was never connected', async () => {
    const t = setup(); t.store.setSetting('gmail_status', '')
    const sent: string[] = []
    await mailDigestTick(t.store, NOW, async (d) => void sent.push(d.text))
    expect(sent).toEqual([])
  })
})

describe('/api/mail', () => {
  const json = { 'content-type': 'application/json' }
  const call = (app: ReturnType<typeof createApi>, path: string, method = 'GET') => app.request(path, { method, headers: json, ...(method === 'POST' ? { body: '{}' } : {}) })

  it('is off without mail configured', async () => {
    const app = createApi(openDb(':memory:'), {})
    expect(await (await call(app, '/api/mail?side=work')).json()).toMatchObject({ configured: false, connected: false, items: [] })
    expect((await call(app, '/api/mail?side=x')).status).toBe(400)
    expect((await call(app, '/api/mail/1/done', 'POST')).status).toBe(503)
  })

  it('calendarWrite is true only when connected and Google granted calendar.events', async () => {
    const t = setup({ msgs: [], google: { list: [] } })
    const app = createApi(t.db, { ai: t.ai, mail: t.mail })
    const get = async () => ((await (await call(app, '/api/mail?side=work')).json()) as any).calendarWrite
    t.store.setSetting('google_scopes', 'https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.readonly')
    expect(await get()).toBe(false)
    t.store.setSetting('google_scopes', 'https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.events')
    expect(await get()).toBe(true)
    t.store.setSetting('gmail_status', 'reauth')
    expect(await get()).toBe(false)
    expect(((await (await call(createApi(openDb(':memory:'), {}), '/api/mail?side=work')).json()) as any).calendarWrite).toBe(false)
  })

  it('returns items for the side, filed counts and today\'s actions; actions work', async () => {
    const t = setup({
      msgs: [M('0a0001', 'work q'), M('0a0002', 'life q'), M('0a0003', 'contract'), M('0a0004', 'receipt'), M('0a0005', 'scam'), M('0a0006', 'nl')],
      google: { list: ['0a0006', '0a0005', '0a0004', '0a0003', '0a0002', '0a0001'] },
      decide: (s) => ({ 'work q': answers({ needsReply: 0.9, deadline: 0.9 }, { work: 0.9, life: 0.1 }), 'life q': answers({ needsReply: 0.9 }, { work: 0.1, life: 0.9 }), contract: answers({ important: 0.9 }, { work: 0.9, life: 0.1 }),
        receipt: answers({ receipt: 0.9 }), scam: answers({ spam: 0.99 }), nl: answers({ newsletter: 0.9 }) } as any)[s],
    })
    const app = createApi(t.db, { ai: t.ai, mail: t.mail })
    const sync = await call(app, '/api/mail/sync', 'POST')
    expect(sync.status).toBe(200)
    expect(await sync.json()).toMatchObject({ seen: 6, triaged: 6 })
    const work: any = await (await call(app, `/api/mail?side=work`)).json()
    expect(work).toMatchObject({ configured: true, connected: true, status: 'ok', filed: { receipts: 1, newsletters: 1, books: 0, spam: 1 } })
    expect(work.items.map((i: any) => i.subject).sort()).toEqual(['contract', 'work q'])
    const wq = work.items.find((i: any) => i.subject === 'work q')
    expect(wq).toEqual({ id: expect.any(Number), fromName: 'Ann Lee', fromAddr: 'ann@client.com', subject: 'work q', reason: 'needs_reply', deadline: true, project: null, receivedAt: '2026-10-29T10:00:00.000Z', threadUrl: 'https://mail.google.com/mail/u/0/#inbox/ee0a0001', hasDraft: false })
    expect(work.items.find((i: any) => i.subject === 'contract').reason).toBe('important')
    const life: any = await (await call(app, `/api/mail?side=life`)).json()
    expect(life.items.map((i: any) => i.subject)).toEqual(['life q'])
    expect(work.actions.map((a: any) => a.action).sort()).toEqual(['newsletter', 'receipt', 'trash'])
    expect(work.actions[0]).toEqual({ id: expect.any(Number), fromName: 'Ann Lee', subject: expect.any(String), action: expect.any(String), status: 'open' })

    // done drops it from the list; undo twice is 409; unknown is 404
    expect((await call(app, `/api/mail/${wq.id}/done`, 'POST')).status).toBe(200)
    expect((await (await call(app, '/api/mail?side=work')).json() as any).items.map((i: any) => i.subject)).toEqual(['contract'])
    const trash = work.actions.find((a: any) => a.action === 'trash')
    expect((await call(app, `/api/mail/${trash.id}/undo`, 'POST')).status).toBe(200)
    expect((await call(app, `/api/mail/${trash.id}/undo`, 'POST')).status).toBe(409)
    expect((await call(app, '/api/mail/9999/done', 'POST')).status).toBe(404)
    const drafted = await call(app, `/api/mail/${wq.id}/draft`, 'POST')
    expect(drafted.status).toBe(200)
    expect(await drafted.json()).toEqual({ text: expect.any(String), draftUrl: 'https://mail.google.com/mail/u/0/#drafts' })
    expect(((await (await call(app, '/api/mail?side=work')).json()) as any).actions.find((a: any) => a.id === trash.id).status).toBe('undone')
  })

  it('draft: 503 with no ai or not connected, 404 unknown, 502 when the model fails', async () => {
    const t = setup({ msgs: [M('0a0001', 'q')], decide: () => answers({ needsReply: 0.9 }), ai: { draftReply: async () => { throw new Error('x') } } })
    await t.mail.sync(NOW)
    const id = t.rows()[0].id
    expect((await call(createApi(t.db, { mail: t.mail }), `/api/mail/${id}/draft`, 'POST')).status).toBe(503)
    const app = createApi(t.db, { ai: t.ai, mail: t.mail })
    expect((await call(app, `/api/mail/${id}/draft`, 'POST')).status).toBe(502)
    expect((await call(app, '/api/mail/777/draft', 'POST')).status).toBe(404)
    t.store.setSetting('gmail_status', 'reauth')
    expect((await call(app, `/api/mail/${id}/draft`, 'POST')).status).toBe(503)
    expect((await call(app, '/api/mail/sync', 'POST')).status).toBe(503)
    expect(((await (await call(app, '/api/mail?side=work')).json()) as any)).toMatchObject({ configured: true, connected: false, status: 'reauth' })
  })
})

describe('wiring', () => {
  it('buildMail: all three present -> service; each missing -> null naming it, never a value', () => {
    const store = createStore(openDb(':memory:'))
    const env = { GOOGLE_CLIENT_ID: 'cid-secret-1', GOOGLE_CLIENT_SECRET: 'csec-secret-2', GMAIL_ADDRESS: 'owner@example.com' }
    expect(buildMail(store, undefined, env, 'jevkey-3')).toMatchObject({ missing: [] })
    expect(buildMail(store, undefined, env, 'jevkey-3').mail).not.toBeNull()
    const cases: [object, string | null, string][] = [
      [{ ...env, GOOGLE_CLIENT_ID: undefined }, 'jevkey-3', 'client id'],
      [{ ...env, GOOGLE_CLIENT_SECRET: undefined }, 'jevkey-3', 'client secret'],
      [{ ...env, GMAIL_ADDRESS: undefined }, 'jevkey-3', 'gmail address'], // no address = mail not configured (round 2 H1)
      [env, null, 'jev key'],
    ]
    for (const [e, key, name] of cases) {
      const r = buildMail(store, undefined, e, key)
      expect(r.mail).toBeNull()
      expect(r.missing).toEqual([name])
      expect(JSON.stringify(r)).not.toMatch(/secret-|jevkey-/)
    }
  })

  it('syncTick returns at once even if the sync never resolves, and the digest still runs', async () => {
    const t = setup({ msgs: [M('0a0001', 'stuck')], decide: () => answers() })
    t.jev.ask = () => new Promise(() => {})
    expect(t.mail.syncTick(NOW)).toBeUndefined()
    await new Promise((r) => setTimeout(r, 10))
    expect(t.jev.asked).toHaveLength(0) // ask is replaced, so the sync really is parked in it
    t.store.setSetting('mail_digest_day', '')
    const sent: unknown[] = []
    await t.mail.digestTick('2026-10-29T09:00:00.000Z', async (d) => void sent.push(d))
    expect(sent).toHaveLength(1)
  })

  it('syncTick waits 10 min between runs; a tick and a manual sync share one run', async () => {
    const t = setup({ msgs: [M('0a0001', 'once')] })
    t.mail.syncTick(NOW)
    const manual = t.mail.sync(NOW)
    expect(await manual).toMatchObject({ triaged: 1 })
    expect(t.jev.asked).toHaveLength(1)
    t.g.messages['0a0002'] = gmailMsg({ id: '0a0002', subject: 'later' }); t.g.setList(['0a0002', '0a0001'])
    t.mail.syncTick('2026-10-29T12:05:00.000Z') // inside 10 min: skipped
    await new Promise((r) => setTimeout(r, 20))
    expect(t.jev.asked).toHaveLength(1)
    const [a, b] = await Promise.all([t.mail.sync(NOW), t.mail.sync(NOW)])
    expect(a).toBe(b)
    expect(t.jev.asked).toHaveLength(2) // one new mail, asked once
  })
})

describe('gmail hardening', () => {
  const needsReplyArchive = () => setup({ msgs: [M('0a0001', 'a receipt')], decide: () => answers({ receipt: 0.9 }) })

  it('modify 404 clears the label cache and retries once', async () => {
    const t = needsReplyArchive()
    let failed = false
    const inner = t.g.fetch
    const mail = createMail(t.store, t.ai, { clientId: 'c', clientSecret: 's', address: 'owner@example.com', fetch: (async (u: any, i: any) => {
      if (String(u).endsWith('/modify') && !failed) { failed = true; return new Response('{}', { status: 404 }) }
      return inner(u, i)
    }) as typeof fetch }, t.jev)
    t.store.setSetting('mail_label_ids', JSON.stringify({ receipts: 'STALE', 'Hub/receipts': 'STALE' }))
    await mail.sync(NOW)
    const mods = t.g.calls.filter((c) => c.url.endsWith('/modify'))
    expect(mods).toHaveLength(1) // the 404 never reached the fake; the retry did
    expect(JSON.stringify(mods[0].body)).not.toContain('STALE')
    expect(t.rows()).toHaveLength(1)
  })

  it('label lookup by name is case-insensitive', async () => {
    const t = needsReplyArchive()
    const first = await t.mail.sync(NOW)
    expect(first.triaged).toBe(1)
    const name = t.g.labels[0].name
    t.g.labels[0].name = name.toUpperCase()
    t.store.setSetting('mail_label_ids', '{}')
    const before = t.g.labels.length
    t.g.messages['0a0002'] = gmailMsg({ id: '0a0002', subject: 'another' }); t.g.setList(['0a0002'])
    await t.mail.sync(NOW)
    expect(t.g.labels).toHaveLength(before) // reused, not created again
  })

  it('trash undo restores INBOX after untrash', async () => {
    const t = setup({ msgs: [M('0a0001', 'junk')], decide: () => answers({ spam: 0.95 }) })
    await t.mail.sync(NOW)
    const id = t.rows()[0].id
    expect(t.rows()[0].action).toBe('trash')
    await t.mail.undo(id)
    const tail = t.g.calls.filter((c) => /untrash|modify/.test(c.url)).map((c) => c.url.split('/').pop())
    expect(tail).toEqual(['untrash', 'modify'])
    expect(t.g.calls.filter((c) => c.url.endsWith('/modify')).pop()!.body).toEqual({ addLabelIds: ['INBOX'], removeLabelIds: [] })
  })
})

describe('digest Open keys and one row per thread', () => {
  const row = (t: ReturnType<typeof setup>, gmail: string, thread: string, subject: string, action = 'needs_reply') =>
    t.db.prepare("INSERT INTO mail (gmail_id, thread_id, from_addr, from_name, subject, received_at, side, action, status, at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run(gmail, thread, 'a@b.c', 'Ann', subject, NOW, 'work', action, 'open', '2026-10-29T06:00:00.000Z')

  it('Open comes before Draft for every row, pointing at that row\'s thread', () => {
    const t = setup()
    row(t, '0c0001', 'aa0001', 'one'); row(t, '0c0002', 'aa0002', 'two')
    const ids = (t.db.prepare('SELECT id FROM mail ORDER BY id DESC').all() as { id: number }[]).map((r) => r.id)
    expect(buildDigest(t.store, NOW).keys).toEqual([
      { label: 'Open: Ann', data: 'https://mail.google.com/mail/u/0/#inbox/aa0002' }, { label: 'Draft: Ann', data: `md:${ids[0]}` },
      { label: 'Open: Ann', data: 'https://mail.google.com/mail/u/0/#inbox/aa0001' }, { label: 'Draft: Ann', data: `md:${ids[1]}` },
    ])
  })

  it('two rows on one thread are listed once, the newest', () => {
    const t = setup()
    row(t, '0c0001', 'aa0001', 'first'); row(t, '0c0002', 'aa0001', 'second')
    const d = buildDigest(t.store, NOW)
    expect(d.text).toContain('Needs reply (1):')
    expect(d.text).toContain('second')
    expect(d.text).not.toContain('first')
    expect(d.keys).toHaveLength(2)
  })

  it('a thread already listed under needs-reply is not repeated under important', () => {
    const t = setup()
    row(t, '0c0001', 'aa0001', 'a', 'needs_reply'); row(t, '0c0002', 'aa0001', 'b', 'important')
    expect(buildDigest(t.store, NOW).text).not.toContain('Important')
  })

  it('the app card lists a thread once', () => {
    const t = setup()
    row(t, '0c0001', 'aa0001', 'first'); row(t, '0c0002', 'aa0001', 'second'); row(t, '0c0003', 'aa0002', 'other')
    const items = (t.mail.view('work', NOW) as any).items
    expect(items.map((i: any) => i.subject).sort()).toEqual(['other', 'second'])
  })
})

describe('mail that was dealt with in Gmail drops off', () => {
  const sent = (id: string, h: number) => ({ id, internalDate: at(h), labelIds: ['SENT'] })
  const inbox = (id: string, h: number, extra: string[] = []) => ({ id, internalDate: at(h), labelIds: ['INBOX', ...extra] })
  const open = (t: ReturnType<typeof setup>, gmail: string, thread: string, action = 'needs_reply') =>
    t.db.prepare("INSERT INTO mail (gmail_id, thread_id, from_addr, subject, received_at, side, action, status, at) VALUES (?,?,?,?,?,?,?,'open',?)")
      .run(gmail, thread, 'a@b.c', 's', new Date(at(10)).toISOString(), 'work', action, NOW)
  const status = (t: ReturnType<typeof setup>, gmail: string) => (t.db.prepare('SELECT status FROM mail WHERE gmail_id = ?').get(gmail) as any).status
  const run = (t: ReturnType<typeof setup>) => t.mail.sync(NOW)

  it('a later SENT message in the thread closes the row (needs_reply and important)', async () => {
    const t = setup({ google: { list: [], threads: { aa0001: [inbox('0d0001', 10), sent('0d0009', 11)], aa0002: [inbox('0d0002', 10), sent('0d0008', 12)] } } })
    open(t, '0d0001', 'aa0001'); open(t, '0d0002', 'aa0002', 'important')
    await run(t)
    expect([status(t, '0d0001'), status(t, '0d0002')]).toEqual(['done', 'done'])
  })

  it('a SENT message from BEFORE the mail does not close it', async () => {
    const t = setup({ google: { list: [], threads: { aa0001: [sent('0d0009', 8), inbox('0d0001', 10)] } } })
    open(t, '0d0001', 'aa0001')
    await run(t)
    expect(status(t, '0d0001')).toBe('open')
  })

  it('a row whose message left the inbox closes', async () => {
    const t = setup({ google: { list: [], threads: { aa0001: [{ id: '0d0001', internalDate: at(10), labelIds: ['Label_1'] }] } } })
    open(t, '0d0001', 'aa0001')
    await run(t)
    expect(status(t, '0d0001')).toBe('done')
  })

  it('a row that is only read (still INBOX, no SENT) stays open', async () => {
    const t = setup({ google: { list: [], threads: { aa0001: [inbox('0d0001', 10)] } } })
    open(t, '0d0001', 'aa0001')
    await run(t)
    expect(status(t, '0d0001')).toBe('open')
  })

  it('a Gmail error on one thread leaves that row open and the next still closes; the sync does not throw', async () => {
    const t = setup({ google: { list: [], threads: { aa0001: 'error', aa0002: [inbox('0d0002', 10), sent('0d0008', 12)] } } })
    open(t, '0d0001', 'aa0001'); open(t, '0d0002', 'aa0002')
    await expect(run(t)).resolves.toBeTruthy()
    expect([status(t, '0d0001'), status(t, '0d0002')]).toEqual(['open', 'done'])
  })

  it('checks every open thread once per run: two rows on one thread share one call', async () => {
    const t = setup({ google: { list: [] } })
    for (let i = 0; i < 35; i++) open(t, `0e${String(i).padStart(4, '0')}`, `bb${String(i).padStart(4, '0')}`)
    open(t, '0e9999', 'bb0000')
    await run(t)
    expect(t.g.calls.filter((c) => c.url.includes('/threads/'))).toHaveLength(35)
  })
})

describe('review fixes: whole-thread Done, side-scoped dedupe, no cap', () => {
  const put = (t: ReturnType<typeof setup>, gmail: string, thread: string, side = 'work') =>
    t.db.prepare("INSERT INTO mail (gmail_id, thread_id, from_addr, from_name, subject, received_at, side, action, status, at) VALUES (?,?,?,?,?,?,?,'needs_reply','open',?)")
      .run(gmail, thread, 'a@b.c', 'Ann', gmail, NOW, side, '2026-10-29T06:00:00.000Z')
  const status = (t: ReturnType<typeof setup>, gmail: string) => (t.db.prepare('SELECT status FROM mail WHERE gmail_id = ?').get(gmail) as any).status

  it('Done on the listed row closes the older open row on the same thread, so nothing pops up in its place', () => {
    const t = setup()
    put(t, '0e0001', 'bb0001'); put(t, '0e0002', 'bb0001'); put(t, '0e0003', 'bb0002')
    doneMail(t.store, (t.db.prepare("SELECT id FROM mail WHERE gmail_id = '0e0002'").get() as any).id)
    expect([status(t, '0e0001'), status(t, '0e0002'), status(t, '0e0003')]).toEqual(['done', 'done', 'open'])
    expect((t.mail.view('work', NOW) as any).items.map((i: any) => i.subject)).toEqual(['0e0003'])
  })

  it('Done on a Work row leaves a Life row on the same thread open', () => {
    const t = setup()
    put(t, '0e0001', 'bb0001', 'life'); put(t, '0e0002', 'bb0001', 'work')
    doneMail(t.store, (t.db.prepare("SELECT id FROM mail WHERE gmail_id = '0e0002'").get() as any).id)
    expect([status(t, '0e0001'), status(t, '0e0002')]).toEqual(['open', 'done'])
  })

  it('a thread Gmail no longer has (404) closes; a 500 stays open', async () => {
    const t = setup({ google: { list: [], threads: { bb0002: 'error' } } })
    put(t, '0e0001', 'bb0001'); put(t, '0e0002', 'bb0002')
    await t.mail.sync(NOW)
    expect([status(t, '0e0001'), status(t, '0e0002')]).toEqual(['done', 'open'])
  })

  it('a newer Life row on a thread does not hide the Work row from the Work card', () => {
    const t = setup()
    put(t, '0e0001', 'bb0001', 'work'); put(t, '0e0002', 'bb0001', 'life')
    expect((t.mail.view('work', NOW) as any).items.map((i: any) => i.subject)).toEqual(['0e0001'])
  })

  it('every open row is checked: the oldest of 31 closes when answered', async () => {
    const threads: Record<string, { id: string; internalDate: number; labelIds: string[] }[]> = {}
    for (let i = 0; i < 31; i++) threads[`cc${String(i).padStart(4, '0')}`] = [{ id: `0f${String(i).padStart(4, '0')}`, internalDate: 1, labelIds: ['INBOX'] }]
    threads.cc0000.push({ id: '0f9999', internalDate: 2, labelIds: ['SENT'] })
    const t = setup({ google: { list: [], threads } })
    for (let i = 0; i < 31; i++) put(t, `0f${String(i).padStart(4, '0')}`, `cc${String(i).padStart(4, '0')}`)
    await t.mail.sync(NOW)
    expect(status(t, '0f0000')).toBe('done')
    expect(status(t, '0f0030')).toBe('open')
  })
})
