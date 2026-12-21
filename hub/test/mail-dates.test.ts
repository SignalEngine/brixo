import { describe, it, expect } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { createMail } from '../src/mail/index.js'
import { decide } from '../src/mail/triage.js'
import { mailDateAnswer, mailDatesTick } from '../src/mailDates.js'
import { upcoming } from '../src/reminders.js'
import { addTurn } from '../src/turns.js'
import { answers, fakeGoogle, fakeJev, gmailMsg } from './mail-fakes.js'
import { httpBot, ok } from './bot-http.js'
import { fakeAi } from './fakes.js'

// 6 Nov 2026 is a Friday; London is on GMT, so UTC clock = London clock.
const SINCE = '2026-11-06T08:00:00.000Z'
const NOW = '2026-11-06T12:00:00.000Z'
const at = Date.parse('2026-11-06T10:00:00Z')
type Ex = { kind: 'parcel' | 'bill' | 'none'; what: string | null; day: string | null; time: string | null }
const M = (id: string, subject: string) => ({ id, subject, internalDate: at })

function setup(msgs: { id: string; subject: string; internalDate: number }[], decideFn: () => ReturnType<typeof answers>, extract: (subject: string) => Ex | Promise<Ex>) {
  const g = fakeGoogle({ messages: Object.fromEntries(msgs.map((m) => [m.id, gmailMsg(m)])) })
  const db = openDb(':memory:')
  const store = createStore(db)
  store.setSetting('gmail_status', 'ok'); store.setSetting('gmail_refresh_token', 'rt'); store.setSetting('mail_since', SINCE)
  const ai = fakeAi({ dateFromEmail: async (i: { subject: string }) => extract(i.subject) } as never)
  const mail = createMail(store, ai, { clientId: 'c', clientSecret: 's', address: 'owner@example.com', fetch: g.fetch }, fakeJev(decideFn))
  return { g, db, store, mail, dates: () => db.prepare('SELECT * FROM mail_dates ORDER BY id').all() as any[] }
}
const parcel = (over: Partial<Ex> = {}): Ex => ({ kind: 'parcel', what: 'Amazon: desk lamp', day: '2026-11-08', time: null, ...over })
const isParcel = () => answers({ delivery: 0.9 })

describe('decide: dated', () => {
  it('bill wins over parcel; below 0.7 is null; trash is always null', () => {
    expect(decide(answers({ billDue: 0.8, delivery: 0.9 }), false).dated).toBe('bill')
    expect(decide(answers({ delivery: 0.8 }), false).dated).toBe('parcel')
    expect(decide(answers({ delivery: 0.69, billDue: 0.69 }), false).dated).toBeNull()
    expect(decide(answers({ spam: 0.95, delivery: 0.9, billDue: 0.9 }), false).dated).toBeNull()
    expect(decide(answers({ billDue: 0.9 }), false, false, 'trash').dated).toBeNull()
  })
})

describe('sync stores a date, code decides what is kept', () => {
  it('stores a good parcel, clips what, makes no Gmail write for an unlabelled mail', async () => {
    const t = setup([M('0a0001', 'Arriving Saturday')], isParcel, () => parcel({ what: ' Amazon:  desk lamp ' + 'x'.repeat(80), time: '14:30' }))
    await t.mail.sync(NOW)
    expect(t.dates()).toMatchObject([{ kind: 'parcel', day: '2026-11-08', time: '14:30', status: 'new' }])
    expect(t.dates()[0].what.length).toBe(60)
    expect(t.g.calls.filter((c) => c.url.endsWith('/modify') || c.url.endsWith('/trash') || c.method === 'DELETE')).toEqual([])
  })
  it.each([
    ['yesterday', parcel({ day: '2026-11-05' })],
    ['more than 60 days out', parcel({ day: '2027-01-06' })],
    ['not a date', parcel({ day: 'Saturday' })],
    ['impossible date', parcel({ day: '2026-02-31' })],
    ['wrong kind', parcel({ kind: 'bill' })],
    ['none', parcel({ kind: 'none' })],
    ['empty what', parcel({ what: '  ' })],
    ['null what', parcel({ what: null })],
  ])('drops a result with %s', async (_n, ex) => {
    const t = setup([M('0a0001', 'x')], isParcel, () => ex)
    await t.mail.sync(NOW)
    expect(t.dates()).toEqual([])
  })
  it('keeps today and today+60, nulls a bad time', async () => {
    const t = setup([M('0a0001', 'a'), M('0a0002', 'b')], isParcel, (s) => (s === 'a' ? parcel({ day: '2026-11-06', time: '25:00' }) : parcel({ what: 'Other', day: '2027-01-05' })))
    await t.mail.sync(NOW)
    expect(t.dates().map((r) => [r.day, r.time]).sort()).toEqual([['2026-11-06', null], ['2027-01-05', null]])
  })
  it('three notices for one parcel give one row (what compared case-insensitively)', async () => {
    const t = setup([M('0a0001', 'a'), M('0a0002', 'b'), M('0a0003', 'c')], isParcel, (s) => parcel({ what: s === 'b' ? 'AMAZON: DESK LAMP' : 'Amazon: desk lamp' }))
    await t.mail.sync(NOW)
    expect(t.dates()).toHaveLength(1)
  })
  it('a pending parcel given a new day moves (and is announced again); once acted on, a new day is a new row', async () => {
    let n = 0
    const t = setup([M('0a0001', 'a'), M('0a0002', 'b')], isParcel, () => parcel({ day: n++ === 0 ? '2026-11-08' : '2026-11-09' }))
    await t.mail.sync(NOW)
    expect(t.dates().map((r) => [r.day, r.status])).toEqual([['2026-11-09', 'new']])
    t.db.prepare("UPDATE mail_dates SET status = 'added'").run()
    const u = setup([M('0a0003', 'c')], isParcel, () => parcel({ day: '2026-11-12' }))
    u.db.prepare("INSERT INTO mail_dates (mail_id, kind, what, day, time, status, at) VALUES (1, 'parcel', ?, '2026-11-09', NULL, 'added', ?)").run(parcel().what, NOW)
    await u.mail.sync(NOW)
    expect(u.dates().map((r) => [r.day, r.status])).toEqual([['2026-11-09', 'added'], ['2026-11-12', 'new']])
  })
  it('a bill from the same biller on another day is a new bill, not a move; a parcel 3 weeks later is a new row', async () => {
    let n = 0
    const t = setup([M('0a0001', 'a'), M('0a0002', 'b')], () => answers({ billDue: 0.9 }), () => ({ kind: 'bill', what: 'Octopus Energy', day: n++ === 0 ? '2026-11-20' : '2026-12-20', time: null }))
    await t.mail.sync(NOW)
    expect(t.dates().map((r) => r.day).sort()).toEqual(['2026-11-20', '2026-12-20'])
    let k = 0
    const u = setup([M('0a0003', 'a'), M('0a0004', 'b')], isParcel, () => parcel({ day: k++ === 0 ? '2026-11-08' : '2026-11-29' }))
    await u.mail.sync(NOW)
    expect(u.dates()).toHaveLength(2)
  })
  it('a date change moves only the nearest pending parcel of that name', async () => {
    const t = setup([M('0a0005', 'c')], isParcel, () => parcel({ day: '2026-11-18' }))
    for (const d of ['2026-11-08', '2026-11-29']) t.db.prepare("INSERT INTO mail_dates (mail_id, kind, what, day, time, status, at) VALUES (1, 'parcel', ?, ?, NULL, 'sent', ?)").run(parcel().what, d, NOW)
    await t.mail.sync(NOW)
    expect(t.dates().map((r) => r.day).sort()).toEqual(['2026-11-18', '2026-11-29']) // the 8th is 10 days off, the 29th 11: only the 8th moves
  })
  it('one model failure is retried once', async () => {
    let n = 0
    const t = setup([M('0a0001', 'a')], isParcel, () => { if (n++ === 0) throw new Error('timeout'); return parcel() })
    await t.mail.sync(NOW)
    expect(t.dates()).toHaveLength(1)
  })
  it('an extractor failure leaves the mail filed and no row', async () => {
    const t = setup([M('0a0001', 'a')], isParcel, () => { throw new Error('claude down') })
    expect((await t.mail.sync(NOW)).triaged).toBe(1)
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM mail').get()).toEqual({ n: 1 })
    expect(t.dates()).toEqual([])
  })
  it('mail with no date question yes never calls the extractor', async () => {
    let n = 0
    const t = setup([M('0a0001', 'hello')], () => answers(), () => { n++; return parcel() })
    await t.mail.sync(NOW)
    expect(n).toBe(0)
  })
  it('a bill is stored as a bill', async () => {
    const t = setup([M('0a0001', 'Your bill')], () => answers({ billDue: 0.9 }), () => ({ kind: 'bill', what: 'Octopus Energy', day: '2026-11-20', time: null }))
    await t.mail.sync(NOW)
    expect(t.dates()).toMatchObject([{ kind: 'bill', what: 'Octopus Energy', day: '2026-11-20' }])
  })
})

const seed = (store: ReturnType<typeof createStore>, kind: string, what: string, day: string, time: string | null = null) =>
  Number(store.db.prepare('INSERT INTO mail_dates (mail_id, kind, what, day, time, at) VALUES (1, ?, ?, ?, ?, ?)').run(kind, what, day, time, NOW).lastInsertRowid)
const fresh = () => { const db = openDb(':memory:'); return { db, store: createStore(db) } }

describe('mailDatesTick', () => {
  it('sends nothing outside 08:00-21:00 London, then each row once, oldest first, with the two buttons', async () => {
    const { store } = fresh()
    const a = seed(store, 'parcel', 'Amazon: desk lamp', '2026-11-08', '14:30')
    const b = seed(store, 'bill', 'Octopus Energy', '2026-11-20')
    const sent: { text: string; keys: { text: string; data: string }[] }[] = []
    const send = async (text: string, keys: { text: string; data: string }[]) => void sent.push({ text, keys })
    await mailDatesTick(store, '2026-11-06T07:59:00.000Z', send)
    await mailDatesTick(store, '2026-11-06T21:00:00.000Z', send)
    expect(sent).toEqual([])
    await mailDatesTick(store, '2026-11-06T08:00:00.000Z', send)
    expect(sent.map((s) => s.text)).toEqual(['📦 Parcel: Amazon: desk lamp, Sun 8 Nov around 14:30', '🧾 Bill: Octopus Energy, due Fri 20 Nov'])
    expect(sent[0].keys).toEqual([{ text: 'Remind me', data: `mr:${a}` }, { text: 'Ignore', data: `mi:${a}` }])
    expect(sent[1].keys[0].data).toBe(`mr:${b}`)
    await mailDatesTick(store, '2026-11-06T12:00:00.000Z', send)
    expect(sent).toHaveLength(2)
  })
  it('a failed send leaves the row new for the next tick', async () => {
    const { store } = fresh()
    seed(store, 'parcel', 'Amazon: desk lamp', '2026-11-08')
    await expect(mailDatesTick(store, NOW, async () => { throw new Error('down') })).rejects.toThrow('down')
    const sent: string[] = []
    await mailDatesTick(store, NOW, async (t) => void sent.push(t))
    expect(sent).toHaveLength(1)
  })
  it('a new row whose day has passed is expired, never announced; Remind me on a passed day adds nothing', async () => {
    const { store } = fresh()
    const id = seed(store, 'bill', 'Octopus Energy', '2026-11-05')
    const sent: string[] = []
    await mailDatesTick(store, NOW, async (t) => void sent.push(t))
    expect(sent).toEqual([])
    expect(store.db.prepare('SELECT status FROM mail_dates WHERE id = ?').get(id)).toEqual({ status: 'expired' })
    const late = seed(store, 'parcel', 'x', '2026-11-05')
    store.db.prepare("UPDATE mail_dates SET status = 'sent' WHERE id = ?").run(late)
    expect(mailDateAnswer(store, 'mr', late, NOW)).toBe('That date has passed.')
    expect(upcoming(store.db, 'life')).toEqual([])
  })
  it('uses London time in summer (BST): 07:30 UTC is 08:30 and sends', async () => {
    const { store } = fresh()
    seed(store, 'parcel', 'x', '2026-07-10')
    const sent: string[] = []
    await mailDatesTick(store, '2026-07-06T20:30:00.000Z', async (t) => void sent.push(t)) // 21:30 BST: closed
    expect(sent).toEqual([])
    await mailDatesTick(store, '2026-07-06T07:30:00.000Z', async (t) => void sent.push(t))
    expect(sent).toHaveLength(1)
  })
})

const due = (store: ReturnType<typeof createStore>) => upcoming(store.db, 'life').map((r) => ({ text: r.text, dueAt: r.dueAt, kind: r.kind }))

describe('Remind me / Ignore', () => {
  it('parcel: reminder at 08:00 on the day', () => {
    const { store } = fresh()
    const id = seed(store, 'parcel', 'Amazon: desk lamp', '2026-11-08')
    expect(mailDateAnswer(store, 'mr', id, NOW)).toBe('Reminder set: Sun 8 Nov 08:00 — Parcel today: Amazon: desk lamp')
    expect(due(store)).toEqual([{ text: 'Parcel today: Amazon: desk lamp', dueAt: '2026-11-08T08:00:00.000Z', kind: 'ping' }])
  })
  it('bill: 09:00 two days before the due day', () => {
    const { store } = fresh()
    const id = seed(store, 'bill', 'Octopus Energy', '2026-11-20')
    expect(mailDateAnswer(store, 'mr', id, NOW)).toBe('Reminder set: Wed 18 Nov 09:00 — Bill due Fri 20 Nov: Octopus Energy')
    expect(due(store)[0]).toMatchObject({ dueAt: '2026-11-18T09:00:00.000Z', kind: 'ping' })
  })
  it('bill: two days before is already past -> next 09:00 still before the due day', () => {
    const { store } = fresh()
    const id = seed(store, 'bill', 'Octopus Energy', '2026-11-08') // two days before = today 09:00 (past at 12:00)
    mailDateAnswer(store, 'mr', id, NOW)
    expect(due(store)[0].dueAt).toBe('2026-11-07T09:00:00.000Z')
  })
  it('bill: today 09:00 still ahead counts as the next 09:00', () => {
    const { store } = fresh()
    const id = seed(store, 'bill', 'Octopus Energy', '2026-11-07')
    mailDateAnswer(store, 'mr', id, '2026-11-06T07:00:00.000Z') // 05 Nov 09:00 is past; today 09:00 is ahead and before the due day
    expect(due(store)[0].dueAt).toBe('2026-11-06T09:00:00.000Z')
  })
  it('bill: nothing 09:00 left before the due day -> now + 1 h', () => {
    const { store } = fresh()
    const id = seed(store, 'bill', 'Octopus Energy', '2026-11-07') // due tomorrow, today 09:00 gone
    mailDateAnswer(store, 'mr', id, NOW)
    expect(due(store)[0].dueAt).toBe('2026-11-06T13:00:00.000Z')
  })
  it('Ignore marks it; a second tap on either button says already handled and adds nothing', () => {
    const { store } = fresh()
    const id = seed(store, 'parcel', 'x', '2026-11-08')
    expect(mailDateAnswer(store, 'mi', id, NOW)).toBe('Ignored.')
    expect(mailDateAnswer(store, 'mr', id, NOW)).toBe('Already handled.')
    expect(mailDateAnswer(store, 'mi', id, NOW)).toBe('Already handled.')
    expect(due(store)).toEqual([])
    const id2 = seed(store, 'parcel', 'y', '2026-11-08')
    mailDateAnswer(store, 'mr', id2, NOW)
    expect(mailDateAnswer(store, 'mr', id2, NOW)).toBe('Already handled.')
    expect(due(store)).toHaveLength(1)
    expect(mailDateAnswer(store, 'mr', 999, NOW)).toBe('No such reminder.')
  })
})

describe('buttons from Telegram and app chat run the same handlers', () => {
  it('app chat mr: tap makes the reminder, no call to Telegram', async () => {
    const t = httpBot(() => ok())
    const id = seed(t.store, 'parcel', 'Amazon: desk lamp', '2099-11-08')
    const keys = [{ text: 'Remind me', data: `mr:${id}` }, { text: 'Ignore', data: `mi:${id}` }]
    const turnId = addTurn(t.store.db, { at: NOW, source: 'push', who: 'lily', text: 'parcel', keys })!
    const app = createApi(t.store.db, { chatKey: (d) => t.bot.chatKey(d) })
    const res = await app.request('/api/chat/key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ turnId, data: `mr:${id}` }) })
    expect(res.status).toBe(200)
    expect(due(t.store)).toMatchObject([{ text: 'Parcel today: Amazon: desk lamp', dueAt: '2099-11-08T08:00:00.000Z' }])
    expect(t.http).toEqual([])
  })
  it('a Telegram mi: tap ignores and replies', async () => {
    const t = httpBot(() => ok())
    const id = seed(t.store, 'bill', 'Octopus Energy', '2099-11-20')
    await t.bot.handleUpdate({ update_id: 1, callback_query: { id: 'x', chat_instance: 'x', from: { id: 4242, is_bot: false, first_name: 'J' }, message: { message_id: 1, date: 0, chat: { id: 4242, type: 'private' }, text: '' }, data: `mi:${id}` } } as never)
    expect(t.store.db.prepare('SELECT status FROM mail_dates WHERE id = ?').get(id)).toEqual({ status: 'ignored' })
    expect(t.http.some((h) => h.method === 'sendMessage' && h.payload.text === 'Ignored.')).toBe(true)
  })
})
