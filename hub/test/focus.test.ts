import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore, PinLimit } from '../src/store.js'
import { createApi } from '../src/api.js'
import { createBot } from '../src/bot.js'
import { ingestText } from '../src/ingest.js'
import { nextUp, startBlock, stopBlock } from '../src/blocks.js'
import { breakDown, dueOn, focusTick, pickFromChat, pickReply, sendNudge, sendPick, pickMessage } from '../src/focus.js'
import { localDay } from '../src/day.js'
import { normalizeActions, normalizeBreakdown } from '../src/ai.js'
import { totalXp } from '../src/day.js'
import { fakeAi } from './fakes.js'

const DAY = '2026-10-29' // Thursday, GMT
const NOW = '2026-10-29T09:00:00.000Z'
const PICK_LATE = '2026-10-29T10:31:00.000Z' // past the 10:30 backstop: no sleep data needed for the list to go
// Morning message off: these tests are about the Pick on its own (with it on, the briefing carries the Pick).
const setup = () => { const db = openDb(':memory:'), store = createStore(db); store.setSetting('morning_on', 'off'); return { db, store } }
const task = (store: ReturnType<typeof createStore>, title: string, lane: 'client' | 'own' | null = 'client', side: 'work' | 'life' = 'work') =>
  store.addTask({ title, side, lane, estMinutes: null, firstStep: null })
const sender = () => { const sent: string[] = []; let id = 100; return { sent, send: async (t: string) => { sent.push(t); return ++id } } }
const steps = (n: number) => ({ steps: Array.from({ length: n }, (_, i) => ({ title: `step ${i + 1}`, firstStep: `open file ${i + 1}` })) })

describe('pinning', () => {
  it('refuses a 4th pin and keeps the first three', () => {
    const { store } = setup()
    const ts = [1, 2, 3, 4].map((n) => task(store, `t${n}`))
    for (const t of ts.slice(0, 3)) store.pin(t.id, DAY)
    expect(() => store.pin(ts[3].id, DAY)).toThrow(PinLimit)
    expect(store.pinnedOn(DAY).map((t) => t.title)).toEqual(['t1', 't2', 't3'])
    store.pin(ts[0].id, DAY) // re-pinning one already pinned is fine
    store.unpin(ts[0].id)
    store.pin(ts[3].id, DAY)
    expect(store.pinnedOn(DAY).map((t) => t.title)).toEqual(['t2', 't3', 't4'])
  })

  it('yesterday\'s pins do not count today', () => {
    const { store } = setup()
    for (const n of [1, 2, 3]) store.pin(task(store, `old${n}`).id, '2026-10-28')
    expect(() => store.pin(task(store, 'new').id, DAY)).not.toThrow()
  })

  it('API pin / unpin; 4th is 409 with the one-line message; /api/today carries pinned', async () => {
    const { db, store } = setup()
    const app = createApi(db)
    const post = (p: string) => app.request(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date())
    const ts = [1, 2, 3, 4].map((n) => task(store, `t${n}`))
    for (const t of ts.slice(0, 3)) expect((await post(`/api/tasks/${t.id}/pin`)).status).toBe(200)
    const r = await post(`/api/tasks/${ts[3].id}/pin`)
    expect(r.status).toBe(409)
    expect(await r.json()).toEqual({ error: 'Already 3 pinned today — unpin one first' })
    const today = await (await app.request('/api/today?side=work')).json()
    expect(today.tasks.map((t: any) => [t.title, t.pinned])).toEqual([['t1', true], ['t2', true], ['t3', true], ['t4', false]])
    expect((await post(`/api/tasks/${ts[0].id}/unpin`)).status).toBe(200)
    expect((await post(`/api/tasks/${ts[3].id}/pin`)).status).toBe(200)
    expect((await post('/api/tasks/999/pin')).status).toBe(404)
    expect(day).toBeTruthy()
  })

  it('nextUp prefers the pinned task in the chosen lane', () => {
    const { db, store } = setup()
    task(store, 'plain client')
    const pinned = task(store, 'pinned client')
    store.pin(pinned.id, DAY)
    expect(nextUp(db, DAY).task?.title).toBe('pinned client')
    expect(nextUp(db, '2026-10-30').task?.title).toBe('plain client')
  })
})

describe('Pick 3 message', () => {
  it('sends Mon-Fri at pick_time with numbered work tasks (client first, then own, oldest first) and the pick3 marker; once a day', async () => {
    const { store } = setup()
    task(store, 'own A', 'own'); task(store, 'client A'); task(store, 'client B'); task(store, 'groceries', null, 'life')
    const s = sender()
    await sendPick(store, '2026-10-29T08:29:00.000Z', s.send)
    expect(s.sent).toEqual([])
    await sendPick(store, '2026-10-29T08:30:00.000Z', s.send)
    await sendPick(store, '2026-10-29T12:00:00.000Z', s.send)
    expect(s.sent).toEqual(['Pick 3 for today:\n1. client A\n2. client B\n3. own A\nReply with three numbers, e.g. 1 3 4'])
    expect(store.replyKeys(101)).toEqual(['task_2', 'task_3', 'task_1', 'pick3'])
  })

  it('three already pinned after a failed send: the stored list is not asked again', async () => {
    const { store } = setup()
    const ids = ['a', 'b', 'c', 'd'].map((t) => task(store, t).id)
    await expect(sendPick(store, PICK_LATE, async () => { throw new Error('down') })).rejects.toThrow()
    pickFromChat(store, '1 2 3', PICK_LATE)
    expect(store.pinnedOn(PICK_LATE.slice(0, 10))).toHaveLength(3)
    expect(ids).toHaveLength(4)
    expect(pickMessage(store, PICK_LATE)).toBeNull()
  })
  it('0 tasks: nothing; 1 task: only the top-task line, no Pick and no reply keys; 2 tasks: "Pick 2" and a reply that takes 1 or 2 numbers', async () => {
    const zero = setup(), one = setup(), two = setup(), s = sender()
    await sendPick(zero.store, PICK_LATE, s.send)
    expect(s.sent).toEqual([])
    task(one.store, 'only one')
    await sendPick(one.store, PICK_LATE, s.send)
    expect(s.sent).toEqual(['Top task today: only one'])
    expect(one.store.replyKeys(101)).toEqual([])
    const a = task(two.store, 'a'), b = task(two.store, 'b')
    await sendPick(two.store, PICK_LATE, s.send)
    expect(s.sent[1]).toBe('Pick 2 for today:\n1. a\n2. b\nReply with the numbers')
    const keys = two.store.replyKeys(102)
    expect(keys).toEqual([`task_${a.id}`, `task_${b.id}`, 'pick3'])
    expect(pickReply(two.store, keys, '2', PICK_LATE)).toBe('Today: b')
    expect(pickReply(two.store, keys, '2 1', PICK_LATE)).toBe('Today: b, a')
  })

  it('caps the list at 9', async () => {
    const { store } = setup()
    for (let i = 1; i <= 12; i++) task(store, `t${i}`)
    const s = sender()
    await sendPick(store, PICK_LATE, s.send)
    expect(s.sent[0].split('\n').filter((l) => /^\d+\./.test(l))).toHaveLength(9)
  })

  it('skipped when 3 are pinned today, when there are no open work tasks, and at the weekend', async () => {
    const a = setup(); const s = sender()
    for (const n of [1, 2, 3]) a.store.pin(task(a.store, `t${n}`).id, DAY)
    task(a.store, 'extra')
    await sendPick(a.store, PICK_LATE, s.send)
    const b = setup()
    task(b.store, 'life only', null, 'life')
    await sendPick(b.store, PICK_LATE, s.send)
    const c = setup(); task(c.store, 'x')
    await sendPick(c.store, '2026-10-31T10:31:00.000Z', s.send) // Saturday
    expect(s.sent).toEqual([])
  })

  it('a failed send is retried next tick', async () => {
    const { store } = setup(); task(store, 'x')
    await expect(sendPick(store, PICK_LATE, async () => { throw new Error('down') })).rejects.toThrow()
    const s = sender()
    await sendPick(store, PICK_LATE, s.send)
    expect(s.sent).toHaveLength(1)
  })

  it('is DST-safe: 08:30 London is 07:30Z in BST and 08:30Z in GMT, via nextDue', () => {
    expect(dueOn('2026-03-30', '08:30')).toBe('2026-03-30T07:30:00.000Z') // clocks went forward on 03-29
    expect(dueOn('2026-10-26', '08:30')).toBe('2026-10-26T08:30:00.000Z') // clocks went back on 10-25
    expect(dueOn('2026-10-25', '08:30')).toBeNull() // Sunday
  })
})

describe('numbers-only reply', () => {
  const picked = () => {
    const { store } = setup()
    const ts = ['a', 'b', 'c', 'd'].map((t) => task(store, t))
    const keys = [...ts.map((t) => `task_${t.id}`), 'pick3']
    return { store, ts, keys }
  }

  it('pins without calling Ai (bot level, fake Ai throws if called)', async () => {
    const { store, ts, keys } = picked()
    store.saveReply(77, keys)
    const ai = fakeAi({ understand: async () => { throw new Error('Ai must not be called') } })
    const calls: any[] = []
    const bot = createBot('123:TEST', 4242, { store, ai, transcribe: async () => '' })
    bot.botInfo = { id: 1, is_bot: true, first_name: 'Hub', username: 'hub_bot' } as any
    bot.api.config.use(async (_p, method, payload) => { calls.push({ method, payload }); return { ok: true, result: { message_id: 1, date: 0, chat: { id: 4242, type: 'private' }, text: '' } } as any })
    await bot.handleUpdate({ update_id: 1, message: { message_id: 5, date: 0, chat: { id: 4242, type: 'private' }, from: { id: 4242, is_bot: false, first_name: 'J' }, text: '1 3', reply_to_message: { message_id: 77, date: 0, chat: { id: 4242, type: 'private' } } } } as any)
    expect(calls.map((c) => c.payload.text)).toEqual(['Today: a, c'])
    expect(store.listTasks().filter((t) => t.pinnedDay).map((t) => t.id)).toEqual([ts[0].id, ts[2].id])
    expect(ai.inputs).toEqual([])
  })

  it('accepts 1-3 numbers separated by space or comma, rejects everything else', () => {
    const { store, keys } = picked()
    expect(pickReply(store, keys, 'hello', NOW)).toBeNull()
    expect(pickReply(store, keys, '1 2 3 4', NOW)).toBeNull()
    expect(pickReply(store, keys, '12', NOW)).toBeNull()
    expect(pickReply(store, ['task_1'], '1', NOW)).toBeNull() // not a pick3 message
    expect(pickReply(store, keys, '1,2', NOW)).toBe('Today: a, b')
    expect(pickReply(store, keys, ' 3 ', NOW)).toBe('Today: c')
  })

  it('out-of-range number pins nothing', () => {
    const { store, keys } = picked()
    expect(pickReply(store, keys, '1 9', NOW)).toBe("There's no number 9 on that list.")
    expect(store.pinnedOn(DAY)).toEqual([])
  })

  it('a task finished since the message went out counts as not on the list', () => {
    const { store, ts, keys } = picked()
    store.finishTask(ts[1].id)
    expect(pickReply(store, keys, '2', NOW)).toBe("There's no number 2 on that list.")
  })

  it('a pick that would be a 4th pin is refused and pins nothing new', () => {
    const { store, keys } = picked()
    expect(pickReply(store, keys, '1 2', NOW)).toBe('Today: a, b')
    expect(pickReply(store, keys, '3 4', NOW)).toBe('Already 3 pinned today — unpin one first')
    expect(store.pinnedOn(DAY).map((t) => t.title)).toEqual(['a', 'b'])
  })
})

describe('breakdown', () => {
  it('creates 3-5 child tasks (same side/lane, 20 min), hides the parent, lists them numbered', async () => {
    const { store } = setup()
    const parent = task(store, 'Ship pricing page', 'own')
    const ai = fakeAi({ actions: [{ type: 'breakdown', key: `task_${parent.id}` }], breakdown: async () => steps(4) })
    const r = await ingestText(store, ai, 'break it down', NOW, [{ key: `task_${parent.id}`, label: 'x' }])
    const kids = store.listTasks().filter((t) => t.parentId === parent.id)
    expect(kids).toHaveLength(4)
    expect(kids.every((k) => k.side === 'work' && k.lane === 'own' && k.estMinutes === 20)).toBe(true)
    expect(r.reply).toBe('Broke "Ship pricing page" into steps:\n1. step 1 — first: open file 1\n2. step 2 — first: open file 2\n3. step 3 — first: open file 3\n4. step 4 — first: open file 4')
    expect(r.entryKeys).toEqual(kids.map((k) => `task_${k.id}`))
    expect(store.listActive('work').map((t) => t.title)).toEqual(['step 1', 'step 2', 'step 3', 'step 4'])
    expect(nextUp(store.db, DAY).task?.title).toBe('step 1')
  })

  it('API: 201 with the children; failure is 502 and creates nothing', async () => {
    const { db, store } = setup()
    const parent = task(store, 'P')
    const post = (app: ReturnType<typeof createApi>) => app.request(`/api/tasks/${parent.id}/breakdown`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    const bad = await post(createApi(db, { ai: fakeAi({ breakdown: async () => { throw new Error('down') } }) }))
    expect(bad.status).toBe(502)
    expect(await bad.json()).toEqual({ error: "Couldn't break that down right now." })
    expect(store.listTasks()).toHaveLength(1)
    const short = await post(createApi(db, { ai: fakeAi({ breakdown: async () => steps(2) }) }))
    expect(short.status).toBe(502)
    expect(store.listTasks()).toHaveLength(1)
    const ok = await post(createApi(db, { ai: fakeAi({ breakdown: async () => steps(3) }) }))
    expect(ok.status).toBe(201)
    expect(await ok.json()).toHaveLength(3)
    const today = await (await createApi(db).request('/api/today?side=work')).json()
    expect(today.tasks.map((t: any) => [t.title, t.parentTitle])).toEqual([['step 1', 'P'], ['step 2', 'P'], ['step 3', 'P']])
  })

  it('chat failure says so and creates nothing', async () => {
    const { store } = setup()
    const parent = task(store, 'P')
    const ai = fakeAi({ actions: [{ type: 'breakdown', key: `task_${parent.id}` }], breakdown: async () => { throw new Error('down') } })
    const r = await ingestText(store, ai, 'split this up', NOW, [{ key: `task_${parent.id}`, label: 'x' }])
    expect(r.reply).toBe("Couldn't break that down right now.")
    expect(store.listTasks()).toHaveLength(1)
  })

  it('parent completes automatically when its last step is done, +10 XP once each', () => {
    const { db, store } = setup()
    const parent = task(store, 'P')
    const kids = [1, 2, 3].map((n) => store.addTask({ title: `k${n}`, side: 'work', lane: 'client', estMinutes: 20, firstStep: null, parentId: parent.id }))
    store.finishTask(kids[0].id); store.finishTask(kids[1].id)
    expect(store.listTasks().find((t) => t.id === parent.id)!.status).toBe('open')
    store.finishTask(kids[2].id)
    expect(store.listTasks().find((t) => t.id === parent.id)!.status).toBe('done')
    expect(totalXp(db)).toBe(40)
    store.finishTask(kids[2].id) // already done: parent is not completed or paid twice
    expect(store.listTasks().filter((t) => t.status === 'done')).toHaveLength(4)
  })

  it('dropping the parent drops its open children; done children stay done', () => {
    const { store } = setup()
    const parent = task(store, 'P')
    const kids = [1, 2, 3].map((n) => store.addTask({ title: `k${n}`, side: 'work', lane: 'client', estMinutes: 20, firstStep: null, parentId: parent.id }))
    store.finishTask(kids[0].id)
    store.dropTask(parent.id)
    expect(store.listTasks().map((t) => t.status)).toEqual(['dropped', 'done', 'dropped', 'dropped'])
  })

  it('finishing or moving the parent takes its open steps with it', () => {
    const { store } = setup()
    const parent = task(store, 'P')
    const kids = [1, 2, 3].map((n) => store.addTask({ title: `k${n}`, side: 'work', lane: 'client', estMinutes: 20, firstStep: null, parentId: parent.id }))
    store.moveTask(parent.id, 'work', 'own')
    expect(store.listTasks().map((t) => t.lane)).toEqual(['own', 'own', 'own', 'own'])
    store.finishTask(parent.id)
    expect(store.listTasks().map((t) => t.status)).toEqual(['done', 'done', 'done', 'done'])
    expect(kids).toHaveLength(3)
  })

  it('two breakdowns at once create one set of steps; the second fails', async () => {
    const { store } = setup()
    const parent = task(store, 'P')
    const ai = fakeAi({ breakdown: async () => { await new Promise((r) => setTimeout(r, 5)); return steps(3) } })
    const r = await Promise.allSettled([breakDown(store, ai, parent.id), breakDown(store, ai, parent.id)])
    expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(store.listTasks().filter((t) => t.parentId === parent.id)).toHaveLength(3)
  })

  it('a pinned parent passes its pin to the first step', async () => {
    const { store } = setup()
    const parent = task(store, 'P')
    store.pin(parent.id, DAY)
    const kids = await breakDown(store, fakeAi({ breakdown: async () => steps(3) }), parent.id)
    expect(store.pinnedOn(DAY).map((t) => t.id)).toEqual([kids[0].id])
  })

  it('normalizeBreakdown keeps 3-5 well-formed steps or fails', () => {
    expect(normalizeBreakdown(steps(3))!.steps).toHaveLength(3)
    expect(normalizeBreakdown(steps(7))!.steps).toHaveLength(5)
    expect(normalizeBreakdown(steps(2))).toBeNull()
    expect(normalizeBreakdown({ steps: [...steps(2).steps, { title: 'x', firstStep: '' }, { title: '', firstStep: 'y' }] })).toBeNull()
    expect(normalizeBreakdown({})).toBeNull()
    const keys = new Set(['task_1'])
    expect(normalizeActions({ actions: [{ type: 'breakdown', key: 'task_1' }, { type: 'breakdown', key: 'task_9' }] }, keys)).toEqual([{ type: 'breakdown', key: 'task_1' }])
  })
})

describe('nothing-started nudge', () => {
  const T1030 = '2026-10-29T10:30:00.000Z'
  const day = (n: number) => `2026-11-${String(n).padStart(2, '0')}` // Mon 2026-11-02 ...

  it('sends once per day with the top task and its first step; pinned first', async () => {
    const { store } = setup()
    store.addTask({ title: 'plain', side: 'work', lane: 'client', estMinutes: null, firstStep: 'Open plain.ts' })
    const pin = task(store, 'pinned', 'own')
    store.pin(pin.id, DAY)
    const s = sender()
    await sendNudge(store, '2026-10-29T10:29:00.000Z', s.send)
    expect(s.sent).toEqual([])
    await sendNudge(store, T1030, s.send)
    await sendNudge(store, '2026-10-29T11:00:00.000Z', s.send)
    expect(s.sent).toEqual(['Nothing started yet. Top task: pinned. First step: open it. Start: http://127.0.0.1:8790/'])
  })

  it('falls back to the nextUp task and its first step', async () => {
    const { store } = setup()
    store.addTask({ title: 'plain', side: 'work', lane: 'client', estMinutes: null, firstStep: 'Open plain.ts' })
    const s = sender()
    await sendNudge(store, T1030, s.send)
    expect(s.sent[0]).toContain('Top task: plain. First step: Open plain.ts.')
  })

  it('does not send when a block has started today, at weekends, with no tasks, or when off', async () => {
    const a = setup(); task(a.store, 'x'); const s = sender()
    startBlock(a.db, { side: 'work', lane: 'client' }, '2026-10-29T09:00:00.000Z')
    await sendNudge(a.store, T1030, s.send)
    const b = setup(); task(b.store, 'x')
    await sendNudge(b.store, '2026-10-31T10:30:00.000Z', s.send)
    const c = setup()
    await sendNudge(c.store, T1030, s.send)
    const d = setup(); task(d.store, 'x'); d.store.setSetting('nudge', 'off')
    await sendNudge(d.store, T1030, s.send)
    expect(s.sent).toEqual([])
  })

  it('backs off after 3 ignored nudges in a row, pauses a week, and "nudge on" resumes', async () => {
    const { db, store } = setup(); task(store, 'x')
    const s = sender()
    const run = async (iso: string) => sendNudge(store, iso, s.send)
    for (const d of [2, 3, 4]) { await run(`${day(d)}T10:30:00.000Z`); await run(`${day(d)}T11:01:00.000Z`) }
    expect(s.sent.filter((t) => t.startsWith('Nothing started'))).toHaveLength(3)
    expect(s.sent[s.sent.length - 1]).toBe('Pausing the morning nudge for a week — it isn\'t helping. Reply "nudge on" to bring it back.')
    expect(s.sent.filter((t) => t.startsWith('Pausing'))).toHaveLength(1)
    // paused: nothing for the rest of the week
    for (const d of [5, 6, 9]) await run(`${day(d)}T10:30:00.000Z`)
    expect(s.sent).toHaveLength(4)
    // "nudge on" via chat
    const ai = fakeAi({ actions: [{ type: 'setting', key: 'nudge', value: 'on' }] })
    expect((await ingestText(store, ai, 'nudge on', `${day(9)}T12:00:00.000Z`)).reply).toBe('Nudge on.')
    await run(`${day(10)}T10:30:00.000Z`)
    expect(s.sent).toHaveLength(5)
    expect(s.sent[4]).toContain('Nothing started yet')
    void db
  })

  it('a pause announcement that fails to send is retried, and the pause starts only once it is sent', async () => {
    const { store } = setup(); task(store, 'x')
    const s = sender()
    let failNext = false
    const send = async (t: string) => { if (failNext && t.startsWith('Pausing')) throw new Error('telegram down'); return s.send(t) }
    for (const d of [2, 3]) { await sendNudge(store, `${day(d)}T10:30:00.000Z`, send); await sendNudge(store, `${day(d)}T11:01:00.000Z`, send) }
    await sendNudge(store, `${day(4)}T10:30:00.000Z`, send)
    failNext = true
    await expect(sendNudge(store, `${day(4)}T11:01:00.000Z`, send)).rejects.toThrow('telegram down')
    expect(store.getSetting('nudge_paused_until', '')).toBe('')
    failNext = false
    await sendNudge(store, `${day(4)}T11:02:00.000Z`, send)
    expect(s.sent.filter((t) => t.startsWith('Pausing'))).toHaveLength(1)
    expect(store.getSetting('nudge_paused_until', '')).not.toBe('')
  })

  it('a block started within 30 minutes of a nudge breaks the streak', async () => {
    const { db, store } = setup(); task(store, 'x')
    const s = sender()
    for (const d of [2, 3]) { await sendNudge(store, `${day(d)}T10:30:00.000Z`, s.send); await sendNudge(store, `${day(d)}T11:01:00.000Z`, s.send) }
    await sendNudge(store, `${day(4)}T10:30:00.000Z`, s.send)
    const b = startBlock(db, { side: 'work', lane: 'client' }, `${day(4)}T10:40:00.000Z`)
    stopBlock(db, b.id, `${day(4)}T10:45:00.000Z`, false)
    await sendNudge(store, `${day(4)}T11:01:00.000Z`, s.send)
    await sendNudge(store, `${day(5)}T10:30:00.000Z`, s.send)
    expect(s.sent.filter((t) => t.startsWith('Pausing'))).toHaveLength(0)
    expect(s.sent.filter((t) => t.startsWith('Nothing started'))).toHaveLength(4)
  })

  it('"nudge off" via chat turns it off; focusTick runs pick and nudge', async () => {
    const { store } = setup(); task(store, 'x'); task(store, 'y'); task(store, 'z')
    const ai = fakeAi({ actions: [{ type: 'setting', key: 'nudge', value: 'off' }] })
    expect((await ingestText(store, ai, 'nudge off', NOW)).reply).toBe('Nudge off.')
    const water = fakeAi({ actions: [{ type: 'setting', key: 'water_nudge', value: 'off' }] })
    expect((await ingestText(store, water, 'stop the water nudges', NOW)).reply).toBe('Water reminders off, on the desk and the phone.')
    expect([store.getSetting('water_nudge', 'on'), store.getSetting('bubble_water', 'on')]).toEqual(['off', 'off'])
    const start = fakeAi({ actions: [{ type: 'setting', key: 'water_nudge', value: 'on' }] })
    expect((await ingestText(store, start, 'start the water nudges', NOW)).reply).toBe('Water reminders on, on the desk and the phone.')
    expect([store.getSetting('water_nudge', 'off'), store.getSetting('bubble_water', 'off')]).toEqual(['on', 'on'])
    const s = sender()
    await focusTick(store, T1030, s.send)
    expect(s.sent).toHaveLength(1) // pick only
    expect(s.sent[0]).toMatch(/^Pick 3/)
    store.setSetting('nudge', 'on')
    await focusTick(store, T1030, s.send)
    expect(s.sent[1]).toMatch(/^Nothing started/)
  })
})

describe('schema', () => {
  it('migration is idempotent', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'hub-test-db-')), 'hub.db')
    openDb(path).close()
    const db = openDb(path) // second open must not re-add the columns
    for (const t of ['pinned_day', 'parent_id']) expect((db.prepare('PRAGMA table_info(tasks)').all() as any[]).filter((c) => c.name === t)).toHaveLength(1)
  })
})

describe('pickFromChat', () => {
  it('a list sent while Telegram is down can still be answered in the chat', async () => {
    const { store } = setup()
    const a = task(store, 'Ring the vet'); task(store, 'Second')
    const at = PICK_LATE
    await expect(sendPick(store, at, async () => { throw new Error('down') })).rejects.toThrow()
    expect(pickFromChat(store, 'hello', at)).toBeNull()
    expect(pickFromChat(store, '3', at)).toBe("There's no number 3 on that list.")
    expect(pickFromChat(store, '1', at)).toBe('Today: Ring the vet')
    expect(pickFromChat(store, '1', at)).toBeNull()
    expect(store.pinnedOn(localDay(at)).map((t) => t.id)).toEqual([a.id])
    expect(pickFromChat(store, '1', new Date(Date.parse(at) + 86_400_000).toISOString())).toBeNull()
  })
})
