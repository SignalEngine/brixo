import { describe, it, expect } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/db.js'
import { createApi } from '../src/api.js'
import { createStore } from '../src/store.js'
import { addReminder, dropReminder, fireDue, nextDue, upcoming, type Day } from '../src/reminders.js'

const ALL: Day[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
const setup = () => { const db = openDb(':memory:'); return { db, store: createStore(db) } }
const base = { text: 'stretch', side: 'life' as const, lane: null, kind: 'ping' as const, repeat: null, createdAt: '2026-10-29T09:00:00.000Z' }

describe('nextDue', () => {
  it('every day 08:00 across clocks going back (2026-10-25)', () => {
    expect(nextDue({ days: ALL, time: '08:00' }, '2026-10-24T07:00:00.000Z')).toBe('2026-10-25T08:00:00.000Z')
  })
  it('every day 08:00 across clocks going forward (2026-03-29)', () => {
    expect(nextDue({ days: ALL, time: '08:00' }, '2026-03-28T08:00:00.000Z')).toBe('2026-03-29T07:00:00.000Z')
  })
  it('is strictly after, and skips days not listed', () => {
    // Thu 2026-10-29 08:00 GMT fired; mon-fri next is Fri
    expect(nextDue({ days: ['mon', 'tue', 'wed', 'thu', 'fri'], time: '08:00' }, '2026-10-29T08:00:00.000Z')).toBe('2026-10-30T08:00:00.000Z')
    // Fri fired; next is Mon
    expect(nextDue({ days: ['mon', 'tue', 'wed', 'thu', 'fri'], time: '08:00' }, '2026-10-30T08:00:00.000Z')).toBe('2026-11-02T08:00:00.000Z')
  })
  it('same day later time still fires today', () => {
    expect(nextDue({ days: ALL, time: '18:30' }, '2026-10-29T08:00:00.000Z')).toBe('2026-10-29T18:30:00.000Z')
  })
})

describe('fireDue', () => {
  const NOW = '2026-10-29T09:00:00.000Z'
  const run = async (db: ReturnType<typeof setup>['db'], store: ReturnType<typeof setup>['store'], now = NOW, send = async (_t: string) => {}) =>
    fireDue(db, now, send, (t) => store.addTask({ ...t, estMinutes: null, firstStep: null }))

  it('ping sends once and a one-off is done', async () => {
    const { db, store } = setup()
    const r = addReminder(db, { ...base, dueAt: '2026-10-29T08:00:00.000Z' })
    const sent: string[] = []
    await run(db, store, NOW, async (t) => { sent.push(t) })
    await run(db, store, NOW, async (t) => { sent.push(t) })
    expect(sent).toEqual(['⏰ stretch'])
    expect(db.prepare('SELECT status, last_fired_at FROM reminders WHERE id = ?').get(r.id)).toMatchObject({ status: 'done', last_fired_at: NOW })
  })

  it('not yet due does nothing', async () => {
    const { db, store } = setup()
    addReminder(db, { ...base, dueAt: '2026-10-29T09:00:01.000Z' })
    const sent: string[] = []
    await run(db, store, NOW, async (t) => { sent.push(t) })
    expect(sent).toEqual([])
  })

  it('repeat reschedules to the next slot', async () => {
    const { db, store } = setup()
    const r = addReminder(db, { ...base, dueAt: '2026-10-29T08:00:00.000Z', repeat: { days: ALL, time: '08:00' } })
    await run(db, store)
    expect(db.prepare('SELECT status, due_at FROM reminders WHERE id = ?').get(r.id)).toMatchObject({ status: 'open', due_at: '2026-10-30T08:00:00.000Z' })
  })

  it('task kind creates the task once: no pile-up while the first is still open', async () => {
    const { db, store } = setup()
    addReminder(db, { ...base, text: 'use Juniper for the launch', side: 'work', lane: 'own', kind: 'task', dueAt: '2026-10-29T08:00:00.000Z', repeat: { days: ALL, time: '08:00' } })
    const sent: string[] = []
    await run(db, store, NOW, async (t) => { sent.push(t) })
    await run(db, store, '2026-10-30T09:00:00.000Z', async (t) => { sent.push(t) }) // next day, task still open
    expect(store.listTasks(undefined, 'open')).toMatchObject([{ title: 'use Juniper for the launch', side: 'work', lane: 'own' }])
    expect(sent[0]).toBe('New today: use Juniper for the launch')
  })

  it('task kind still creates its task when a same-title task is open on another side', async () => {
    const { db, store } = setup()
    store.addTask({ title: 'call mum', side: 'life', lane: null, estMinutes: null, firstStep: null })
    addReminder(db, { ...base, text: 'call mum', side: 'work', lane: 'client', kind: 'task', dueAt: '2026-10-29T08:00:00.000Z', repeat: null })
    await run(db, store)
    expect(store.listTasks(undefined, 'open').map((t) => `${t.side}/${t.lane}`).sort()).toEqual(['life/null', 'work/client'])
  })

  it('task kind creates a fresh task once the earlier one is done', async () => {
    const { db, store } = setup()
    addReminder(db, { ...base, kind: 'task', dueAt: '2026-10-29T08:00:00.000Z', repeat: { days: ALL, time: '08:00' } })
    await run(db, store)
    store.completeTask(store.listTasks()[0].id)
    await run(db, store, '2026-10-30T09:00:00.000Z')
    expect(store.listTasks().map((t) => t.status)).toEqual(['done', 'open'])
  })

  it('one failing send does not stop later due reminders', async () => {
    const { db, store } = setup()
    addReminder(db, { ...base, text: 'first', dueAt: '2026-10-29T08:00:00.000Z' })
    addReminder(db, { ...base, text: 'second', dueAt: '2026-10-29T08:01:00.000Z' })
    const sent: string[] = []
    await expect(run(db, store, NOW, async (t) => { if (t.includes('first')) throw new Error('telegram down'); sent.push(t) })).rejects.toThrow('telegram down')
    expect(sent).toEqual(['⏰ second'])
  })

  it('send throwing leaves the row unchanged; next tick retries', async () => {
    const { db, store } = setup()
    const r = addReminder(db, { ...base, dueAt: '2026-10-29T08:00:00.000Z' })
    await expect(run(db, store, NOW, async () => { throw new Error('telegram down') })).rejects.toThrow('telegram down')
    expect(db.prepare('SELECT status, due_at, last_fired_at FROM reminders WHERE id = ?').get(r.id)).toMatchObject({ status: 'open', due_at: '2026-10-29T08:00:00.000Z', last_fired_at: null })
    const sent: string[] = []
    await run(db, store, NOW, async (t) => { sent.push(t) })
    expect(sent).toEqual(['⏰ stretch'])
  })

  it('overdue by more than 12 h fires once, not once per missed slot', async () => {
    const { db, store } = setup()
    const r = addReminder(db, { ...base, dueAt: '2026-10-24T08:00:00.000Z', repeat: { days: ALL, time: '08:00' } })
    const sent: string[] = []
    await run(db, store, '2026-10-29T09:00:00.000Z', async (t) => { sent.push(t) })
    await run(db, store, '2026-10-29T09:00:30.000Z', async (t) => { sent.push(t) })
    expect(sent).toEqual(['⏰ stretch'])
    expect((db.prepare('SELECT due_at FROM reminders WHERE id = ?').get(r.id) as any).due_at).toBe('2026-10-30T08:00:00.000Z')
  })
})

describe('upcoming / dropReminder', () => {
  it('lists open reminders for the side, soonest first, limited', () => {
    const { db } = setup()
    addReminder(db, { ...base, text: 'b', dueAt: '2026-10-31T08:00:00.000Z' })
    addReminder(db, { ...base, text: 'a', dueAt: '2026-10-30T08:00:00.000Z' })
    addReminder(db, { ...base, text: 'w', side: 'work', lane: 'own', dueAt: '2026-10-30T07:00:00.000Z' })
    const gone = addReminder(db, { ...base, text: 'x', dueAt: '2026-10-30T06:00:00.000Z' })
    dropReminder(db, gone.id)
    expect(upcoming(db, 'life').map((r) => r.text)).toEqual(['a', 'b'])
    expect(upcoming(db, 'life', 1).map((r) => r.text)).toEqual(['a'])
  })

  it('keeps an overdue open reminder (a failed send must not hide it)', () => {
    const { db } = setup()
    addReminder(db, { ...base, text: 'late', dueAt: '2026-10-29T08:00:00.000Z' })
    addReminder(db, { ...base, text: 'soon', dueAt: '2026-10-29T10:00:00.000Z' })
    expect(upcoming(db, 'life').map((r) => r.text)).toEqual(['late', 'soon'])
  })
})

describe('water reminders stay quiet on track', () => {
  const setup = () => {
    const db = openDb(':memory:')
    const add = (repeat: { days: Day[]; time: string } | null) => addReminder(db, { text: 'Drink water', side: 'life', lane: 'own', kind: 'ping', dueAt: '2026-11-02T13:00:00.000Z', repeat, createdAt: '2026-11-02T09:00:00.000Z', belowWater: true })
    return { db, add }
  }
  const now = '2026-11-02T13:00:30.000Z'
  const task = () => { throw new Error('no task') }

  it('sends when behind the line', async () => {
    const { db, add } = setup(); add(null)
    const sent: string[] = []
    await fireDue(db, now, async (t) => void sent.push(t), task, () => true)
    expect(sent).toEqual(['⏰ Drink water'])
  })

  it('on track: a one-off ends unsent, so it cannot fire late', async () => {
    const { db, add } = setup(); const r = add(null)
    const sent: string[] = []
    await fireDue(db, now, async (t) => void sent.push(t), task, () => false)
    await fireDue(db, now, async (t) => void sent.push(t), task, () => true)
    expect(sent).toEqual([])
    expect(db.prepare('SELECT status, last_fired_at FROM reminders WHERE id = ?').get(r.id)).toEqual({ status: 'done', last_fired_at: null })
  })

  it('on track: a repeating one moves to its next time', async () => {
    const { db, add } = setup(); const r = add({ days: ['mon', 'tue'], time: '13:00' })
    const sent: string[] = []
    await fireDue(db, now, async (t) => void sent.push(t), task, () => false)
    expect(sent).toEqual([])
    expect((db.prepare('SELECT due_at FROM reminders WHERE id = ?').get(r.id) as { due_at: string }).due_at).toBe('2026-11-03T13:00:00.000Z')
  })

  it('an ordinary reminder ignores the water line', async () => {
    const db = openDb(':memory:')
    addReminder(db, { text: 'Water the plants', side: 'life', lane: 'own', kind: 'ping', dueAt: '2026-11-02T13:00:00.000Z', repeat: null, createdAt: '2026-11-02T09:00:00.000Z' })
    const sent: string[] = []
    await fireDue(db, now, async (t) => void sent.push(t), task, () => false)
    expect(sent).toEqual(['⏰ Water the plants'])
  })

  it('the column migration flags his drink reminders once, never a later one', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'hub-')), 'hub.db')
    let db = openDb(path)
    db.exec('ALTER TABLE reminders DROP COLUMN below_water')
    const ins = (text: string) => db.prepare("INSERT INTO reminders (text, side, kind, due_at, created_at) VALUES (?, 'life', 'ping', 'x', 'x')").run(text)
    const flags = () => (db.prepare('SELECT below_water AS f FROM reminders ORDER BY id').all() as { f: number }[]).map((r) => r.f)
    ins('Drink water – aim for 2.5 L today'); ins('Water the plants')
    db.close(); db = openDb(path)
    expect(flags()).toEqual([1, 0])
    ins('Drink water before bed')
    db.close(); db = openDb(path)
    expect(flags()).toEqual([1, 0, 0])
    db.close()
  })

  it('the app sets it, and an edit that does not mention it keeps it', async () => {
    const api = createApi(openDb(':memory:'))
    const send = (path: string, method: string, b: unknown) => api.request(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
    const made = await (await send('/api/reminders', 'POST', { text: 'Drink', side: 'life', kind: 'ping', at: '2099-01-01 13:00', belowWater: true })).json() as { id: number; belowWater: boolean }
    expect(made.belowWater).toBe(true)
    const path = `/api/reminders/${made.id}`
    const edit = async (extra: object) => ((await (await send(path, 'PATCH', { text: 'Drink', kind: 'ping', at: '2099-01-01 14:00', ...extra })).json()) as { belowWater: boolean }).belowWater
    expect(await edit({})).toBe(true)
    expect(await edit({ belowWater: false })).toBe(false)
  })
})

describe('fireDue tells send when a reminder is the water one', () => {
  it('belowWater ping -> { water: true }; plain ping -> { water: false }', async () => {
    const { db, store } = setup()
    addReminder(db, { ...base, text: 'Drink water', dueAt: '2026-10-29T08:00:00.000Z', belowWater: true })
    addReminder(db, { ...base, text: 'Call mum', dueAt: '2026-10-29T08:00:00.000Z' })
    const seen: [string, boolean | undefined][] = []
    await fireDue(db, '2026-10-29T09:00:00.000Z', async (t, o) => { seen.push([t, o?.water]) }, (t) => store.addTask({ ...t, estMinutes: null, firstStep: null }), () => true)
    expect(seen.sort()).toEqual([['⏰ Call mum', false], ['⏰ Drink water', true]])
  })
})
