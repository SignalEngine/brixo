import { describe, it, expect } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { laneMinutes, localDay, totalXp } from '../src/day.js'
import { BlockRunning, nextUp, runningBlock, startBlock, startError, stopBlock, tick, breakNotifier } from '../src/blocks.js'

const T0 = '2026-10-29T10:00:00.000Z'
const plus = (iso: string, min: number) => new Date(Date.parse(iso) + min * 60_000).toISOString()

describe('nextUp with an off lane', () => {
  it('never returns a lane whose target is 0', () => {
    const db = openDb(':memory:')
    const store = createStore(db)
    store.addTask({ title: 'c', side: 'work', lane: 'client', estMinutes: null, firstStep: null })
    store.addTask({ title: 'o', side: 'work', lane: 'own', estMinutes: null, firstStep: null })
    store.setSetting('client_min', '0')
    expect(nextUp(db, localDay(T0))).toMatchObject({ lane: 'own', task: { title: 'o' } })
    store.setSetting('client_min', '240'); store.setSetting('own_min', '0')
    expect(nextUp(db, localDay(T0))).toMatchObject({ lane: 'client', task: { title: 'c' } })
  })
})

describe('blocks', () => {
  it('startBlock twice throws BlockRunning', () => {
    const db = openDb(':memory:')
    const b = startBlock(db, { side: 'work', lane: 'client' }, T0)
    expect(b).toMatchObject({ plannedMin: 20, completed: false, notified: false, endedAt: null })
    expect(() => startBlock(db, { side: 'work', lane: 'own' }, T0)).toThrow(BlockRunning)
    expect(runningBlock(db)?.id).toBe(b.id)
  })

  it('startBlock uses focus_min setting', () => {
    const db = openDb(':memory:')
    createStore(db).setSetting('focus_min', '25')
    expect(startBlock(db, { side: 'life', lane: null }, T0).plannedMin).toBe(25)
  })

  it('a second stop of the same block awards nothing', () => {
    const db = openDb(':memory:')
    const b = startBlock(db, { side: 'work', lane: 'client' }, T0)
    stopBlock(db, b.id, plus(T0, 20), true)
    stopBlock(db, b.id, plus(T0, 20), true)
    expect(totalXp(db)).toBe(5)
  })

  it('stopBlock early gives no XP; a full block gives 5', () => {
    const db = openDb(':memory:')
    const a = startBlock(db, { side: 'work', lane: 'client' }, T0)
    const early = stopBlock(db, a.id, plus(T0, 5), true)
    expect(totalXp(db)).toBe(0)
    expect(early.completed).toBe(true) // done early: its 5 minutes count, but no XP
    expect(laneMinutes(db, localDay(T0)).client).toBe(5)
    expect(runningBlock(db)).toBeNull()

    const b = startBlock(db, { side: 'work', lane: 'client' }, plus(T0, 30))
    const done = stopBlock(db, b.id, plus(T0, 30 + 19), true) // plannedMin - 1 is enough
    expect(done).toMatchObject({ completed: true })
    expect(totalXp(db)).toBe(6) // 5 × 1.25: two completed blocks today (the early one counts) switch on In the Zone

    const c = startBlock(db, { side: 'work', lane: 'client' }, plus(T0, 60))
    stopBlock(db, c.id, plus(T0, 90), false) // not completed: no XP
    expect(totalXp(db)).toBe(6)
    expect(laneMinutes(db, localDay(T0)).client).toBe(5 + 20) // a plain Stop adds nothing; full block counts its plan
  })

  it('tick notifies once after restart', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'hub-blocks-')), 'hub.db')
    const db1 = openDb(file)
    createStore(db1).addTask({ title: 'Reply to Sam', side: 'life', lane: null, estMinutes: null, firstStep: null })
    startBlock(db1, { side: 'work', lane: 'client' }, T0)

    const sent: string[] = []
    const notify = async (_b: unknown, text: string) => { sent.push(text) }
    const now = plus(T0, 21)
    const db2 = openDb(file) // "restarted" process
    await tick(db2, now, notify)
    await tick(db2, now, notify)
    await tick(openDb(file), plus(T0, 40), notify) // yet another fresh handle, later
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('Block done — 5 min break.')
    expect(sent[0]).toContain('Reply to Sam')
    expect(totalXp(db2)).toBe(5)
    expect(runningBlock(db2)).toBeNull()
  })

  it('tick leaves a block that is not due, and retries a failed notify without double XP', async () => {
    const db = openDb(':memory:')
    startBlock(db, { side: 'work', lane: 'own' }, T0)
    const sent: string[] = []
    await tick(db, plus(T0, 10), async (_b, t) => { sent.push(t) })
    expect(sent).toHaveLength(0)
    expect(runningBlock(db)).not.toBeNull()

    await expect(tick(db, plus(T0, 21), async () => { throw new Error('telegram down') })).rejects.toThrow()
    await tick(db, plus(T0, 22), async (_b, t) => { sent.push(t) })
    expect(sent).toHaveLength(1)
    expect(totalXp(db)).toBe(5)
  })

  it('start closes a block whose time is up but the tick has not run yet', () => {
    const db = openDb(':memory:')
    const first = startBlock(db, { side: 'work', lane: 'client' }, '2026-10-29T10:00:00.000Z')
    const second = startBlock(db, { side: 'work', lane: 'own' }, '2026-10-29T10:20:05.000Z')
    expect(second.id).not.toBe(first.id)
    expect(db.prepare('SELECT completed, notified, ended_at FROM blocks WHERE id = ?').get(first.id)).toEqual({ completed: 1, notified: 0, ended_at: '2026-10-29T10:20:00.000Z' })
    expect(totalXp(db)).toBeGreaterThan(0)
  })

  describe('startError / nextUp (shared by the API and the chat start action)', () => {
    const open = (db: ReturnType<typeof openDb>, title: string, side: 'work' | 'life', lane: 'client' | 'own' | null) =>
      createStore(db).addTask({ title, side, lane, estMinutes: null, firstStep: null })

    it('startError: the same rules the POST /api/blocks/start route had', () => {
      const db = openDb(':memory:')
      const t = open(db, 'quote', 'work', 'client')
      const done = createStore(db).completeTask(open(db, 'old', 'work', 'client').id)
      expect(startError(db, { side: 'work', lane: 'client' })).toBeNull()
      expect(startError(db, { side: 'work', lane: 'client', taskId: t.id })).toBeNull()
      expect(startError(db, { side: 'life', lane: 'client' })).toMatch(/no lane/)
      expect(startError(db, { side: 'work', lane: 'own', taskId: t.id })).toMatch(/open task/)
      expect(startError(db, { side: 'life', lane: null, taskId: t.id })).toMatch(/open task/)
      expect(startError(db, { side: 'work', lane: 'client', taskId: done.id })).toMatch(/open task/)
      expect(startError(db, { side: 'work', lane: 'client', taskId: 999 })).toMatch(/open task/)
    })

    it('nextUp: furthest-behind lane that has an open task; else furthest-behind lane with a lane-less task or none', () => {
      const db = openDb(':memory:')
      const day = '2026-10-29'
      expect(nextUp(db, day)).toEqual({ lane: 'client', task: null }) // tie at 0/target -> client first
      const own = open(db, 'own thing', 'work', 'own')
      expect(nextUp(db, day)).toMatchObject({ lane: 'own', task: { id: own.id } }) // client has no task
      const client = open(db, 'client thing', 'work', 'client')
      expect(nextUp(db, day)).toMatchObject({ lane: 'client', task: { id: client.id } })
      // 120 of 240 client minutes done = 0.5; own 0/120 = 0 -> own is further behind
      db.prepare("INSERT INTO blocks (side, lane, planned_min, started_at, ended_at, completed) VALUES ('work','client',120,?,?,1)").run(T0, plus(T0, 120))
      expect(nextUp(db, '2026-10-29')).toMatchObject({ lane: 'own', task: { id: own.id } })
    })
  })
})

describe('breakNotifier (timer end -> Lily on the phone)', () => {
  const run = async (announce: (o: any) => Promise<void>) => {
    const db = openDb(':memory:')
    startBlock(db, { side: 'work', lane: 'client' }, T0)
    const sent: string[] = []
    const calls: any[] = []
    const now = plus(T0, 21)
    await tick(db, now, breakNotifier(db, now, async (t, _k, alert) => { sent.push(t); await alert?.(t) }, async (o) => { calls.push(o); return announce(o) })).catch(() => {})
    await new Promise((r) => setTimeout(r, 0))
    return { db, sent, calls }
  }

  it('announces once with heard "" and lane context; Telegram text unchanged', async () => {
    const { sent, calls } = await run(async () => {})
    expect(sent).toHaveLength(1)
    expect(calls).toHaveLength(1)
    expect(calls[0].heard).toBe('')
    expect(calls[0].reply).toBe(`${sent[0]} Today: Client 20/240, Own 0/120.`)
  })

  it('a refused alert the send waits on leaves the block pending for the next tick', async () => {
    const { db } = await run(async () => { throw new Error('ntfy 500') })
    expect((db.prepare('SELECT notified FROM blocks').get() as { notified: number }).notified).toBe(0)
  })
})
