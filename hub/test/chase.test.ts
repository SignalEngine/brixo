import { describe, it, expect } from 'vitest'
import { normalizeActions } from '../src/ai.js'
import { createApi } from '../src/api.js'
import { chaseAnswer, chaseTick } from '../src/chase.js'
import { addDays, localDay } from '../src/day.js'
import { openDb } from '../src/db.js'
import { ingestText } from '../src/ingest.js'
import { createStore } from '../src/store.js'
import { addTurn, chatTurns } from '../src/turns.js'
import { httpBot, ok } from './bot-http.js'
import { fakeAi } from './fakes.js'

const DAY = '2026-11-06' // a Friday; London is GMT in November, so 17:00 London = 17:00Z
const T1700 = `${DAY}T17:00:30.000Z`
const setup = () => { const store = createStore(openDb(':memory:')); return { store, db: store.db } }
type Sent = { text: string; keys: { text: string; data: string }[] }
const sender = () => { const sent: Sent[] = []; return { sent, send: async (text: string, keys: Sent['keys']) => void sent.push({ text, keys }) } }
const task = (store: ReturnType<typeof createStore>, title: string, chaseDay: string | null) => store.addTask({ title, side: 'life', lane: null, estMinutes: null, firstStep: null, chaseDay })
const col = (db: ReturnType<typeof openDb>, id: number) => db.prepare('SELECT status, chase_day, chase_count FROM tasks WHERE id = ?').get(id) as { status: string; chase_day: string | null; chase_count: number }

describe('chaseDay from the model', () => {
  it('keeps a real date, drops a malformed or impossible one', () => {
    const t = (chaseDay: unknown) => normalizeActions({ actions: [{ type: 'task', title: 'call Northwind', side: 'life', chaseDay }] }, new Set())[0]
    expect(t('2026-11-07')).toMatchObject({ chaseDay: '2026-11-07' })
    for (const bad of ['tomorrow', '2026-13-40', '2026-02-30', null, 5]) expect(t(bad)).not.toHaveProperty('chaseDay')
  })
  it('"I\'ll call Northwind tomorrow" becomes a task with chase_day set', async () => {
    const { db, store } = setup()
    await ingestText(store, fakeAi({ actions: [{ type: 'task', title: 'Call Northwind', side: 'life', lane: null, chaseDay: '2026-11-07' }] }), "I'll call Northwind tomorrow", T1700)
    expect(db.prepare('SELECT title, chase_day, chase_count FROM tasks').all()).toEqual([{ title: 'Call Northwind', chase_day: '2026-11-07', chase_count: 0 }])
  })
  it('a task with no chaseDay is never chased', async () => {
    const { db, store } = setup()
    await ingestText(store, fakeAi({ actions: [{ type: 'task', title: 'Tidy desk', side: 'life', lane: null }] }), 'tidy desk', T1700)
    expect(db.prepare('SELECT chase_day FROM tasks').get()).toEqual({ chase_day: null })
  })
})

describe('the 17:00 chase', () => {
  it('lists only due open tasks, oldest chase day first, at most 3, with Done and Tomorrow under each', async () => {
    const { store } = setup()
    const a = task(store, 'Call Northwind', DAY), b = task(store, 'Send Grace the invoice', '2026-11-04'), c = task(store, 'Pay Sam', DAY), d = task(store, 'Ring the vet', DAY)
    task(store, 'Later one', '2026-11-07'); task(store, 'No chase', null)
    const done = task(store, 'Already done', DAY); store.finishTask(done.id)
    const s = sender()
    await chaseTick(store, T1700, s.send)
    expect(s.sent).toHaveLength(1)
    expect(s.sent[0].text).toBe('Did these happen?\n1. Send Grace the invoice\n2. Call Northwind\n3. Pay Sam')
    expect(s.sent[0].keys).toEqual([
      { text: 'Done 1', data: `cd:${b.id}` }, { text: 'Tomorrow 1', data: `ct:${b.id}` },
      { text: 'Done 2', data: `cd:${a.id}` }, { text: 'Tomorrow 2', data: `ct:${a.id}` },
      { text: 'Done 3', data: `cd:${c.id}` }, { text: 'Tomorrow 3', data: `ct:${c.id}` },
    ])
    expect(JSON.stringify(s.sent)).not.toContain(`:${d.id}"`) // the 4th waits for tomorrow
  })
  it('waits for 17:00 London, sends once a day, and sends nothing when nothing is due', async () => {
    const { store } = setup()
    const s = sender()
    task(store, 'Call Northwind', DAY)
    await chaseTick(store, `${DAY}T16:59:00.000Z`, s.send)
    expect(s.sent).toHaveLength(0)
    await chaseTick(store, T1700, s.send)
    await chaseTick(store, `${DAY}T20:00:00.000Z`, s.send)
    expect(s.sent).toHaveLength(1)
    const empty = setup(), e = sender()
    task(empty.store, 'Not yet', '2026-11-08')
    await chaseTick(empty.store, T1700, e.send)
    expect(e.sent).toHaveLength(0)
    task(empty.store, 'Now due', DAY) // an empty day does not use up the day's one send
    await chaseTick(empty.store, `${DAY}T17:05:00.000Z`, e.send)
    expect(e.sent).toHaveLength(1)
  })
  it('a failed send is retried on the next tick and does not count as an ask', async () => {
    const { store, db } = setup()
    const t = task(store, 'Call Northwind', DAY)
    await expect(chaseTick(store, T1700, async () => { throw new Error('down') })).rejects.toThrow('down')
    expect(col(db, t.id).chase_count).toBe(0)
    const s = sender()
    await chaseTick(store, `${DAY}T17:01:00.000Z`, s.send)
    expect(s.sent).toHaveLength(1)
  })
  it('4 due tasks: day 1 asks 3, day 2 asks the 4th first', async () => {
    const { store } = setup()
    const ts = ['A', 'B', 'C', 'D'].map((n) => task(store, n, DAY))
    const s = sender()
    await chaseTick(store, T1700, s.send)
    expect(s.sent[0].text).toBe('Did these happen?\n1. A\n2. B\n3. C')
    await chaseTick(store, '2026-11-07T17:00:30.000Z', s.send)
    expect(s.sent[1].text).toBe('Did these happen?\n1. D\n2. A\n3. B')
    expect(ts).toHaveLength(4)
  })
  it('the 3rd ask for a task adds Drop; the first two do not', async () => {
    const { store, db } = setup()
    const t = task(store, 'Call Northwind', DAY)
    const seen: string[][] = []
    for (let n = 0; n < 3; n++) {
      const s = sender()
      await chaseTick(store, `2026-11-${String(9 + n).padStart(2, '0')}T17:00:30.000Z`, s.send) // Mon 9, Tue 10, Wed 11
      seen.push(s.sent[0].keys.map((k) => k.text))
    }
    expect(seen).toEqual([['Done 1', 'Tomorrow 1'], ['Done 1', 'Tomorrow 1'], ['Done 1', 'Tomorrow 1', 'Drop 1']])
    expect(col(db, t.id).chase_count).toBe(3)
  })
})

describe('Done, Tomorrow, Drop', () => {
  it('Done finishes the task (+10 XP)', () => {
    const { store, db } = setup()
    const t = task(store, 'Call Northwind', DAY)
    expect(chaseAnswer(store, 'cd', t.id)).toContain('Done: "Call Northwind" +10 XP')
    expect(col(db, t.id).status).toBe('done')
  })
  it('Tomorrow moves chase_day on by one', () => {
    const { store, db } = setup()
    const t = task(store, 'Call Northwind', DAY)
    chaseAnswer(store, 'ct', t.id, T1700)
    expect(col(db, t.id)).toMatchObject({ status: 'open', chase_day: '2026-11-07' })
  })
  it('Tomorrow is the day of the tap plus one, even from a chase day 2 days back', () => {
    const { store, db } = setup()
    const t = task(store, 'Call Northwind', '2026-11-04')
    chaseAnswer(store, 'ct', t.id, T1700)
    expect(col(db, t.id).chase_day).toBe('2026-11-07')
  })
  it('Drop clears chase_day and keeps the task open', () => {
    const { store, db } = setup()
    const t = task(store, 'Call Northwind', DAY)
    chaseAnswer(store, 'cx', t.id)
    expect(col(db, t.id)).toMatchObject({ status: 'open', chase_day: null })
  })
  it('a task already done is not changed again', () => {
    const { store, db } = setup()
    const t = task(store, 'Call Northwind', DAY); store.finishTask(t.id)
    expect(chaseAnswer(store, 'ct', t.id)).toContain('already done')
    expect(col(db, t.id).chase_day).toBe(DAY)
    expect(chaseAnswer(store, 'cd', 999)).toBe('No such task.')
  })
})

describe('app chat runs the same handlers', () => {
  it.each([
    ['cd', (r: ReturnType<typeof col>) => expect(r.status).toBe('done')],
    ['ct', (r: ReturnType<typeof col>) => expect(r).toMatchObject({ status: 'open', chase_day: addDays(localDay(new Date().toISOString()), 1) })],
    ['cx', (r: ReturnType<typeof col>) => expect(r).toMatchObject({ status: 'open', chase_day: null })],
  ])('a %s tap from the stored turn works, with no call to Telegram', async (kind, check) => {
    const t = httpBot(() => ok())
    const task1 = task(t.store, 'Call Northwind', DAY)
    const keys = [{ text: 'Done 1', data: `cd:${task1.id}` }, { text: 'Tomorrow 1', data: `ct:${task1.id}` }, { text: 'Drop 1', data: `cx:${task1.id}` }]
    const turnId = addTurn(t.store.db, { at: T1700, source: 'push', who: 'lily', text: 'Did these happen?\n1. Call Northwind', keys })!
    const app = createApi(t.store.db, { chatKey: (d) => t.bot.chatKey(d) })
    const res = await app.request('/api/chat/key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ turnId, data: `${kind}:${task1.id}` }) })
    expect(res.status).toBe(200)
    check(col(t.store.db, task1.id))
    expect(t.http).toEqual([])
    expect(chatTurns(t.store.db).at(-1)!.who).toBe('lily')
  })
  it('a Telegram tap runs it too', async () => {
    const t = httpBot(() => ok())
    const task1 = task(t.store, 'Call Northwind', DAY)
    await t.bot.handleUpdate({ update_id: 1, callback_query: { id: 'x', chat_instance: 'x', from: { id: 4242, is_bot: false, first_name: 'J' }, message: { message_id: 1, date: 0, chat: { id: 4242, type: 'private' }, text: '' }, data: `cd:${task1.id}` } } as never)
    expect(col(t.store.db, task1.id).status).toBe('done')
    expect(t.http.some((h) => h.method === 'sendMessage' && /Done: "Call Northwind"/.test(h.payload.text))).toBe(true)
  })
})
