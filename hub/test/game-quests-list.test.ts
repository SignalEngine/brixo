import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { addDaily, toggleTick, removeDaily } from '../src/dailies.js'
import { offerQuests, pickQuest, checkQuests } from '../src/game/quests.js'
import { statXp } from '../src/game/ledger.js'
import { fakeAi } from './fakes.js'

const WED = '2026-11-04T07:30:00Z' // London = UTC in November
const ai = (quests: { title: string; kind: string; target: string }[]) => fakeAi({ gameQuests: async () => quests })
const rows = (db: ReturnType<typeof openDb>) => db.prepare('SELECT slot, title, kind, target, stat, xp, status FROM quests ORDER BY id').all() as any[]
const tasks = (db: ReturnType<typeof openDb>, n: number) => { for (let i = 0; i < n; i++) db.prepare("INSERT INTO tasks (title, side, lane, created_at) VALUES (?, 'work', 'own', ?)").run(`t${i}`, WED) }

describe('task-list quest', () => {
  it.each([[10, 'Clear 6 of 10 tasks', '6'], [4, 'Clear 3 of 4 tasks', '3'], [3, 'Clear all 3 tasks', '3'], [2, 'Clear all 2 tasks', '2'], [30, 'Clear 10 of 30 tasks', '10']])('%i open → %s', async (n, title, target) => {
    const db = openDb(':memory:'); tasks(db, n)
    await offerQuests(db, ai([{ title: 'Two blocks', kind: 'blocks', target: '2' }, { title: 'Walk', kind: 'steps', target: '3000' }]), WED)
    const r = rows(db)
    expect(r[0]).toMatchObject({ slot: 1, title, kind: 'tasks_done', target, stat: 'FOCUS' })
    expect(r.filter((q) => q.stat === 'FOCUS')).toHaveLength(1) // the AI's blocks quest gave way
    expect(r.map((q) => q.kind)).toContain('steps')
  })
  it('0 or 1 open task → no list quest, the AI picks as before', async () => {
    const db = openDb(':memory:'); tasks(db, 1)
    await offerQuests(db, ai([{ title: 'Two blocks', kind: 'blocks', target: '2' }]), WED)
    expect(rows(db)[0]).toMatchObject({ kind: 'blocks' })
  })
})

describe('routine quest', () => {
  const setup = async () => {
    const db = openDb(':memory:')
    const a = addDaily(db, { title: 'Coffee' }, WED), b = addDaily(db, { title: 'Stretch' }, WED)
    addDaily(db, { title: 'Weekend lie-in', days: ['sat', 'sun'] }, WED)
    await offerQuests(db, ai([]), WED)
    const r = rows(db).find((q) => q.kind === 'dailies_done')
    return { db, a, b, r }
  }
  it('offered beside the 3 when he has dailies today', async () => {
    const { db, r } = await setup()
    expect(r).toMatchObject({ slot: 4, title: 'Morning routine', stat: 'VIT', xp: 15 })
    expect(rows(db)).toHaveLength(4)
  })
  it('all already ticked before the briefing → not offered', async () => {
    const db = openDb(':memory:'); const a = addDaily(db, { title: 'Coffee' }, WED)
    toggleTick(db, a.id, '2026-11-04T07:00:00Z'); await offerQuests(db, ai([]), WED)
    expect(rows(db).map((q) => q.kind)).not.toContain('dailies_done')
  })
  it('Monday: routine is slot 4, weekly slot 5', async () => {
    const db = openDb(':memory:'); addDaily(db, { title: 'Coffee' }, WED)
    await offerQuests(db, ai([]), '2026-11-02T07:30:00Z')
    expect(rows(db).slice(3).map((q) => [q.slot, q.kind])).toEqual([[4, 'dailies_done'], [5, 'blocks']])
  })
  it('no dailies → no routine quest', async () => {
    const db = openDb(':memory:'); await offerQuests(db, ai([]), WED)
    expect(rows(db).map((q) => q.kind)).not.toContain('dailies_done')
  })
  it('the AI cannot invent one', async () => {
    const db = openDb(':memory:'); await offerQuests(db, ai([{ title: 'x', kind: 'dailies_done', target: '' }]), WED)
    expect(rows(db).map((q) => q.kind)).not.toContain('dailies_done')
  })
  it('pays only when every daily due today is ticked (weekend one ignored)', async () => {
    const { db, a, b, r } = await setup()
    pickQuest(db, '2026-11-04', r.slot)
    toggleTick(db, a.id, '2026-11-04T08:00:00Z'); checkQuests(db, '2026-11-04T08:00:00Z')
    expect(rows(db).find((q) => q.kind === 'dailies_done').status).toBe('picked')
    const before = statXp(db).VIT
    toggleTick(db, b.id, '2026-11-04T08:05:00Z'); checkQuests(db, '2026-11-04T08:05:00Z')
    expect(rows(db).find((q) => q.kind === 'dailies_done').status).toBe('done')
    expect(statXp(db).VIT).toBe(before + 15)
  })
  it('a removed daily no longer blocks it', async () => {
    const { db, a, b, r } = await setup()
    pickQuest(db, '2026-11-04', r.slot); toggleTick(db, a.id, '2026-11-04T08:00:00Z'); removeDaily(db, b.id)
    checkQuests(db, '2026-11-04T08:10:00Z')
    expect(rows(db).find((q) => q.kind === 'dailies_done').status).toBe('done')
  })
})

describe('quest_pick slot range', () => {
  it('accepts 5 (Monday weekly behind the routine), refuses 6', async () => {
    const { normalizeActions } = await import('../src/ai.js')
    expect(normalizeActions({ actions: [{ type: 'quest_pick', slot: 5 }] }, new Set())).toEqual([{ type: 'quest_pick', slot: 5 }])
    expect(normalizeActions({ actions: [{ type: 'quest_pick', slot: 6 }] }, new Set())).toEqual([])
  })
})
