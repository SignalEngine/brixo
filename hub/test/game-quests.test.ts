import { describe, it, expect } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { sendMorning } from '../src/morning.js'
import { ingestText } from '../src/ingest.js'
import { createStore } from '../src/store.js'
import { offerQuests, pickQuest, checkQuests, skipQuest } from '../src/game/quests.js'
import { gameSync } from '../src/game/sync.js'
import { statXp, gold } from '../src/game/ledger.js'
import { fakeAi } from './fakes.js'

const WED = '2026-11-04T07:30:00Z' // a Wednesday; London = UTC
const MON = '2026-11-02T07:30:00Z'
const ai = (quests: { title: string; kind: string; target: string }[]) => fakeAi({ gameQuests: async () => quests })
const rows = (db: ReturnType<typeof openDb>) => db.prepare('SELECT slot, title, kind, target, stat, xp, gold, status, weekly FROM quests ORDER BY id').all() as any[]
const block = (db: ReturnType<typeof openDb>, end: string) => db.prepare("INSERT INTO blocks (side, lane, planned_min, started_at, ended_at, completed, notified) VALUES ('work', NULL, 25, ?, ?, 1, 1)").run(end, end)

describe('bed_by', () => {
  const setup = async (target: string) => {
    const db = openDb(':memory:')
    await offerQuests(db, ai([{ title: 'Bed by ' + target, kind: 'bed_by', target }]), WED)
    expect(rows(db)[0]).toMatchObject({ kind: 'bed_by', stat: 'VIT', target })
    pickQuest(db, '2026-11-04', 1)
    return db
  }
  const sleepAt = (db: ReturnType<typeof openDb>, start: string) => db.prepare("INSERT INTO sleep_sessions (start, end, duration_s, stages) VALUES (?, ?, 25200, '[]')").run(start, new Date(Date.parse(start) + 25200_000).toISOString())
  it('bed_by 00:30, sleep starts 00:10, synced 07:00 → done', async () => {
    const db = await setup('00:30'); sleepAt(db, '2026-11-05T00:10:00Z')
    checkQuests(db, '2026-11-05T07:00:00Z')
    expect(rows(db)[0].status).toBe('done')
  })
  it('bed_by 23:30, sleep starts 00:10 → NOT done; expires at noon without a word', async () => {
    const db = await setup('23:30'); sleepAt(db, '2026-11-05T00:10:00Z')
    checkQuests(db, '2026-11-05T07:00:00Z')
    expect(rows(db)[0].status).toBe('picked')
    checkQuests(db, '2026-11-05T12:00:00Z')
    expect(rows(db)[0].status).toBe('expired')
    expect(db.prepare("SELECT COUNT(*) AS n FROM xp_events WHERE reason LIKE 'quest:%'").get()).toEqual({ n: 0 })
  })
  it('bed_by 23:30, sleep 23:05 synced 07:00 → done; a sleep before 18:00 does not count', async () => {
    const db = await setup('23:30'); sleepAt(db, '2026-11-04T15:00:00Z')
    checkQuests(db, '2026-11-04T16:00:00Z')
    expect(rows(db)[0].status).toBe('picked')
    sleepAt(db, '2026-11-04T23:05:00Z')
    checkQuests(db, '2026-11-05T07:00:00Z')
    expect(rows(db)[0].status).toBe('done')
  })
  it('a bad HH:MM is dropped', async () => {
    const db = openDb(':memory:')
    await offerQuests(db, ai([{ title: 'x', kind: 'bed_by', target: '25:99' }]), WED)
    expect(rows(db).some((r) => r.kind === 'bed_by')).toBe(false)
  })
})

describe('quests', () => {
  it('garbage from the model → the fixed fallback fills 3, and offering twice in a day is a no-op', async () => {
    const db = openDb(':memory:')
    const a = ai([{ title: 'x', kind: 'bogus', target: '1' }, { title: 'y', kind: 'steps', target: '5' }, { title: '', kind: 'blocks', target: '2' }, { title: 'z', kind: 'task_done', target: '99' }])
    const lines = await offerQuests(db, a, WED)
    expect(rows(db).map((r) => r.kind)).toEqual(['water_goal', 'blocks', 'steps'])
    expect(lines[0]).toContain('Quests (reply "quest 2" to pick):')
    expect(await offerQuests(db, a, WED)).toEqual([])
    expect(rows(db)).toHaveLength(3)
  })
  it('a throwing model also falls back; valid model quests are kept with rewards in range', async () => {
    const db = openDb(':memory:')
    await offerQuests(db, fakeAi({ gameQuests: async () => { throw new Error('down') } }), WED)
    expect(rows(db)).toHaveLength(3)
    const db2 = openDb(':memory:')
    db2.prepare("INSERT INTO tasks (title, side, status, created_at, important) VALUES ('Invoice', 'work', 'open', 'x', 1)").run()
    db2.prepare("INSERT INTO books (title, status, at) VALUES ('B', 'reading', 'x')").run() // chapters quests need a current book
    await offerQuests(db2, ai([{ title: 'Send the invoice', kind: 'task_done', target: '1' }, { title: 'Read a bit', kind: 'chapters', target: '2' }, { title: 'Walk 8,000 steps', kind: 'steps', target: '8000' }]), WED)
    const r = rows(db2)
    expect(r.map((x) => [x.kind, x.stat])).toEqual([['task_done', 'FOCUS'], ['chapters', 'INT'], ['steps', 'STR']])
    for (const x of r) { expect(x.xp).toBeGreaterThanOrEqual(10); expect(x.xp).toBeLessThanOrEqual(30); expect(x.gold).toBe(x.kind === 'chapters' ? 0 : x.gold) }
    expect(r.find((x) => x.kind === 'chapters').gold).toBe(0)
  })
  it('Monday adds a weekly 4th quest', async () => {
    const db = openDb(':memory:')
    await offerQuests(db, ai([]), MON)
    expect(rows(db)).toHaveLength(4)
    expect(rows(db)[3]).toMatchObject({ slot: 4, kind: 'blocks', target: '8', weekly: 1 })
  })
  it('picked blocks 2 → done after 2 blocks, paid once; an unpicked quest never pays', async () => {
    const db = openDb(':memory:'); db.prepare("UPDATE settings SET value = '2026-11-01T00:00:00Z' WHERE key = 'game_start'").run()
    await offerQuests(db, ai([{ title: 'Two blocks', kind: 'blocks', target: '2' }, { title: 'Walk', kind: 'steps', target: '3000' }]), WED)
    db.prepare("INSERT INTO steps (day, count, at) VALUES ('2026-11-04', 9000, ?)").run(WED) // steps quest met but never picked
    expect(pickQuest(db, '2026-11-04', 1)?.status).toBe('picked')
    block(db, '2026-11-04T08:00:00Z')
    checkQuests(db, '2026-11-04T09:00:00Z')
    expect(rows(db)[0].status).toBe('picked')
    block(db, '2026-11-04T09:30:00Z')
    checkQuests(db, '2026-11-04T10:00:00Z'); checkQuests(db, '2026-11-04T10:00:30Z')
    expect(rows(db).map((r) => r.status)).toEqual(['done', 'offered', 'offered'])
    expect(db.prepare("SELECT COUNT(*) AS n FROM xp_events WHERE reason LIKE 'quest:%'").get()).toEqual({ n: 1 })
    expect(gold(db)).toBeGreaterThan(0)
  })
  it('midnight expires picked and offered quests silently; a weekly one lives to Sunday', async () => {
    const db = openDb(':memory:')
    await offerQuests(db, ai([]), MON)
    pickQuest(db, '2026-11-02', 1); pickQuest(db, '2026-11-02', 4)
    checkQuests(db, '2026-11-03T00:05:00Z') // still inside the grace to noon
    expect(rows(db).map((r) => r.status)).toEqual(['picked', 'offered', 'offered', 'picked'])
    checkQuests(db, '2026-11-03T12:00:00Z')
    expect(rows(db).map((r) => r.status)).toEqual(['expired', 'expired', 'expired', 'picked'])
    checkQuests(db, '2026-11-09T11:00:00Z')
    expect(rows(db)[3].status).toBe('picked')
    checkQuests(db, '2026-11-09T12:00:00Z')
    expect(rows(db)[3].status).toBe('expired')
  })
  it('skip costs nothing and a skipped quest cannot be picked', async () => {
    const db = openDb(':memory:')
    await offerQuests(db, ai([]), WED)
    expect(skipQuest(db, 1)).toBe(true)
    expect(pickQuest(db, '2026-11-04', 1)).toBeNull()
    expect(gold(db)).toBe(0)
  })
  it('the morning briefing carries the quests', async () => {
    const db = openDb(':memory:'), store = createStore(db)
    db.prepare('INSERT INTO sleep_sessions (start, end, duration_s, stages) VALUES (?, ?, ?, ?)').run('2026-11-03T23:10:00.000Z', '2026-11-04T06:40:00.000Z', 7.5 * 3600, '[]')
    const sent: string[] = []
    await sendMorning(store, '2026-11-04T09:00:00.000Z', async (t) => void sent.push(t), { ai: ai([{ title: 'Two blocks', kind: 'blocks', target: '2' }]) })
    expect(sent[0]).toContain('Quests (reply "quest 2" to pick):')
    expect(sent[0]).toMatch(/1\. Two blocks \(\+\d+ FOCUS, \d+ gold\)/)
  })
  it('chat "quest 2" picks slot 2; API pick/skip', async () => {
    const db = openDb(':memory:'), store = createStore(db)
    await offerQuests(db, ai([]), new Date().toISOString())
    const r = await ingestText(store, fakeAi({ actions: [{ type: 'quest_pick', slot: 2 }] }), 'quest 2', new Date().toISOString())
    expect(r.reply).toBe('Quest picked: Do 2 focus blocks.')
    expect(rows(db).filter((x) => !x.weekly).map((x) => x.status)).toEqual(['offered', 'picked', 'offered']) // real date: Mondays add a weekly quest
    const app = createApi(db)
    const call = (p: string) => app.request(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect((await call('/api/game/quests/3/skip')).status).toBe(200)
    expect((await call('/api/game/quests/3/pick')).status).toBe(404)
    const sheet = await (await app.request('/api/game')).json()
    expect(sheet.quests.filter((q: any) => !q.weekly).map((q: any) => q.status)).toEqual(['offered', 'picked'])
  })
  it('"never" skips a quest and its kind is not offered again', async () => {
    const db = openDb(':memory:')
    for (const t of ['A', 'B', 'C', 'D']) db.prepare("INSERT INTO tasks (title, side, status, created_at) VALUES (?, 'work', 'open', 'x')").run(t)
    await offerQuests(db, ai([]), '2026-11-04T09:00:00.000Z')
    const all = () => db.prepare('SELECT id, day, kind, status FROM quests ORDER BY id').all() as any[]
    const first = all().find((x) => x.kind === 'tasks_done')!
    const call = (p: string) => createApi(db).request(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect((await call(`/api/game/quests/${first.id}/never`)).status).toBe(200)
    expect(all().find((x) => x.id === first.id)!.status).toBe('skipped')
    await offerQuests(db, ai([{ title: 'Clear 2 tasks', kind: 'tasks_done', target: '2' }]), '2026-11-05T09:00:00.000Z')
    expect(all().filter((x) => x.day === '2026-11-05').map((x) => x.kind)).not.toContain('tasks_done')
    expect(all().filter((x) => x.day === '2026-11-05').length).toBeGreaterThan(0)
  })
  it('gameSync pays a picked steps quest through checkQuests', async () => {
    const db = openDb(':memory:')
    const now = new Date().toISOString(), today = now.slice(0, 10)
    await offerQuests(db, ai([{ title: 'Walk', kind: 'steps', target: '3000' }]), now)
    pickQuest(db, today, 1)
    db.prepare('INSERT INTO steps (day, count, at) VALUES (?, 3500, ?)').run(today, now)
    gameSync(db, now)
    expect(rows(db)[0].status).toBe('done')
    expect(statXp(db).STR).toBeGreaterThan(3)
  })
})
