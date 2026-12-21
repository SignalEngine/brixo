import { describe, it, expect } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { totalXp, revokeKey, revokeXp } from '../src/day.js'
import { mealLog } from '../src/create.js'
import { removeLog } from '../src/ingest.js'
import { createStore } from '../src/store.js'
import { createMail } from '../src/mail/index.js'
import { award, gold, statXp } from '../src/game/ledger.js'
import { restToday, restedLeft } from '../src/game/rest.js'
import { offerQuests, pickQuest, checkQuests } from '../src/game/quests.js'
import { saveProposals } from '../src/proposals.js'
import { answers, fakeGoogle, fakeJev, gmailMsg } from './mail-fakes.js'
import { fakeAi, MEAL } from './fakes.js'

const NOW = '2026-11-08T12:00:00Z'
const mk = () => { const db = openDb(':memory:'); db.prepare("UPDATE settings SET value = '2026-11-01T00:00:00Z' WHERE key = 'game_start'").run(); return db }
const count = (db: ReturnType<typeof openDb>, like: string) => (db.prepare('SELECT COUNT(*) AS n FROM xp_events WHERE reason LIKE ?').get(like) as { n: number }).n
const m = (d: string) => ({ description: 'toast', kcal: 200, proteinG: 6, carbsG: 30, fatG: 5, d })

describe('1. undo targets the entry that is removed', () => {
  it("removing yesterday's meal reverses yesterday's award, not today's; the rested bonus goes back", () => {
    const store = createStore(mk()), db = store.db
    const y = mealLog(store, MEAL, 'a', '2026-11-07T10:00:00.000Z'), t = mealLog(store, MEAL, 'b', '2026-11-08T10:00:00.000Z')
    restToday(db, NOW)
    const yRow = db.prepare("SELECT reason FROM xp_events WHERE at = '2026-11-07T10:00:00.000Z' AND reason LIKE 'meal:%'").get() as { reason: string }
    removeLog(store, store.getLog(y.id)!, NOW)
    expect(count(db, `undo:${yRow.reason}`)).toBe(1)
    expect(count(db, 'undo:meal:%')).toBe(1)
    removeLog(store, store.getLog(t.id)!, NOW)
    expect(count(db, 'undo:meal:%')).toBe(2)
    expect(statXp(db).VIT).toBe(0)
  })
  it('a meal that paid nothing (cap) takes back nothing when it is the one removed', () => {
    const store = createStore(mk()), db = store.db
    const logs = [0, 1, 2, 3, 4, 5].map((i) => mealLog(store, MEAL, 'x', `2026-11-08T0${i}:00:00.000Z`))
    expect(statXp(db).VIT).toBe(5)
    removeLog(store, store.getLog(logs[5].id)!, NOW) // the 6th paid 0
    expect(statXp(db).VIT).toBe(5)
    expect(count(db, 'undo:%')).toBe(0)
    removeLog(store, store.getLog(logs[0].id)!, NOW)
    expect(statXp(db).VIT).toBe(4)
  })
})

describe('2. a reversed award can be paid again, once', () => {
  it('complete → reopen → complete = 10, 0, 10; and never above one award', () => {
    const db = mk() // finishTask stamps the real clock: start the game today so no season buff (+25%) applies
    db.prepare("UPDATE settings SET value = ? WHERE key = 'game_start'").run(new Date().toISOString())
    const store = createStore(db)
    const t = store.addTask({ title: 'x', side: 'work', lane: null, estMinutes: null, firstStep: null })
    store.finishTask(t.id); expect(totalXp(store.db)).toBe(10)
    store.reopenTask(t.id); expect(totalXp(store.db)).toBe(0)
    store.finishTask(t.id); expect(totalXp(store.db)).toBe(10)
    store.finishTask(t.id); expect(totalXp(store.db)).toBe(10)
    store.reopenTask(t.id); store.reopenTask(t.id); expect(totalXp(store.db)).toBe(0)
    store.finishTask(t.id); expect(totalXp(store.db)).toBe(10)
  })
  it('a keyed award (people) pays again after its undo, and its cap counts it once', () => {
    const db = mk()
    expect(award(db, { key: 'people:1', stat: 'CHARISMA', xp: 5, at: NOW, capKey: 'people', cap: 15 })).toHaveLength(1)
    revokeKey(db, 'people:1', NOW)
    expect(award(db, { key: 'people:1', stat: 'CHARISMA', xp: 5, at: NOW, capKey: 'people', cap: 15 })).toHaveLength(1)
    expect(award(db, { key: 'people:1', stat: 'CHARISMA', xp: 5, at: NOW })).toEqual([])
    for (const k of [2, 3]) award(db, { key: `people:${k}`, stat: 'CHARISMA', xp: 5, at: NOW, capKey: 'people', cap: 15 })
    expect(statXp(db).CHARISMA).toBe(15)
    expect(award(db, { key: 'people:4', stat: 'CHARISMA', xp: 5, at: NOW, capKey: 'people', cap: 15 })).toEqual([]) // 15 net: the cap is not inflated by the double row
  })
})

describe('3. undone actions do not count', () => {
  const ai = (q: { title: string; kind: string; target: string }[]) => fakeAi({ gameQuests: async () => q })
  it('an undone people log no longer meets a people quest; the redo does', async () => {
    const db = mk()
    await offerQuests(db, ai([{ title: 'See someone', kind: 'people', target: '1' }]), '2026-11-08T07:30:00Z')
    pickQuest(db, '2026-11-08', 1)
    award(db, { key: 'people:1', stat: 'CHARISMA', xp: 5, at: '2026-11-08T09:00:00Z' })
    revokeKey(db, 'people:1', '2026-11-08T09:05:00Z')
    checkQuests(db, '2026-11-08T10:00:00Z')
    expect((db.prepare('SELECT status FROM quests WHERE slot = 1').get() as { status: string }).status).toBe('picked')
    award(db, { key: 'people:2', stat: 'CHARISMA', xp: 5, at: '2026-11-08T11:00:00Z' })
    checkQuests(db, '2026-11-08T11:30:00Z')
    expect((db.prepare('SELECT status FROM quests WHERE slot = 1').get() as { status: string }).status).toBe('done')
  })
  it('undoMail takes back the mail XP and gold', async () => {
    const at = Date.parse('2026-10-29T10:00:00Z')
    const g = fakeGoogle({ messages: { '0a0001': gmailMsg({ id: '0a0001', subject: 'hello', internalDate: at }) } })
    const db = openDb(':memory:'), store = createStore(db)
    store.setSetting('gmail_status', 'ok'); store.setSetting('gmail_refresh_token', 'rt'); store.setSetting('mail_since', '2026-10-29T08:00:00.000Z')
    const mail = createMail(store, fakeAi({}), { clientId: 'c', clientSecret: 's', address: 'a@b.c', fetch: g.fetch }, fakeJev(() => answers()))
    await mail.sync('2026-10-29T12:00:00.000Z')
    const id = (db.prepare('SELECT id FROM mail').get() as { id: number }).id
    await mail.relabel(id, 'receipt')
    expect(statXp(db).CHARISMA).toBe(2); expect(gold(db)).toBe(1)
    await mail.undo(id)
    expect(statXp(db).CHARISMA).toBe(0); expect(gold(db)).toBe(0)
  })
})

describe('4. capture and proposal responses carry gains', () => {
  it('a captured meal returns its VIT gain; a proposal run does too', async () => {
    const db = openDb(':memory:')
    const dir = mkdtempSync(join(tmpdir(), 'hub-gf-'))
    const app = createApi(db, { ai: fakeAi({ actions: [{ type: 'meal', ...MEAL }] }), photosDir: join(dir, 'p'), voicesDir: join(dir, 'v') })
    const post = (p: string, b: unknown) => app.request(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
    const j = await (await post('/api/capture', { text: 'had toast' })).json()
    expect(j.gains[0]).toMatchObject({ stat: 'VIT' })
    const [p] = saveProposals(createStore(db), [{ type: 'meal', ...MEAL }], new Date().toISOString())
    const r = await (await post(`/api/proposals/${p.id}/run`, {})).json()
    expect(r.gains[0]).toMatchObject({ stat: 'VIT' })
  })
})

describe('5. quest validation in code', () => {
  const ai = (q: { title: string; kind: string; target: string }[]) => fakeAi({ gameQuests: async () => q })
  const kinds = (db: ReturnType<typeof openDb>) => (db.prepare('SELECT kind, target FROM quests ORDER BY slot').all() as { kind: string; target: string }[]).map((r) => `${r.kind}:${r.target}`)
  it('out-of-range targets are dropped, the fallback fills what is left', async () => {
    const db = mk()
    await offerQuests(db, ai([{ title: 'a', kind: 'steps', target: '2000' }, { title: 'b', kind: 'steps', target: '20000' }, { title: 'c', kind: 'people', target: '3' }, { title: 'd', kind: 'bed_by', target: '20:00' }, { title: 'e', kind: 'bed_by', target: '01:00' }]), '2026-11-04T07:30:00Z')
    expect(kinds(db)).toEqual(['water_goal:', 'blocks:2', 'steps:6000'])
  })
  it('edges are accepted: steps 3000 and 15000 (distinct stats only), people 2, bed_by 21:00 and 00:30', async () => {
    const db = mk()
    await offerQuests(db, ai([{ title: 'a', kind: 'people', target: '2' }, { title: 'b', kind: 'bed_by', target: '00:30' }, { title: 'c', kind: 'steps', target: '15000' }]), '2026-11-04T07:30:00Z')
    expect(kinds(db)).toEqual(['people:2', 'bed_by:00:30', 'steps:15000'])
    const db2 = mk()
    await offerQuests(db2, ai([{ title: 'a', kind: 'bed_by', target: '21:00' }, { title: 'b', kind: 'steps', target: '3000' }]), '2026-11-04T07:30:00Z')
    expect(kinds(db2).slice(0, 2)).toEqual(['bed_by:21:00', 'steps:3000'])
  })
  it('stats are distinct: a second FOCUS quest is dropped, and the fallback never doubles a stat', async () => {
    const db = mk()
    await offerQuests(db, ai([{ title: 'a', kind: 'blocks', target: '2' }, { title: 'b', kind: 'tasks_done', target: '2' }, { title: 'c', kind: 'blocks', target: '3' }]), '2026-11-04T07:30:00Z')
    expect(kinds(db)).toEqual(['blocks:2', 'water_goal:', 'steps:6000'])
  })
  it('chapters need a current book', async () => {
    const db = mk()
    await offerQuests(db, ai([{ title: 'read', kind: 'chapters', target: '2' }]), '2026-11-04T07:30:00Z')
    expect(kinds(db)).not.toContain('chapters:2')
    const db2 = mk()
    db2.prepare("INSERT INTO books (title, status, at) VALUES ('B', 'reading', 'x')").run()
    await offerQuests(db2, ai([{ title: 'read', kind: 'chapters', target: '2' }]), '2026-11-04T07:30:00Z')
    expect(kinds(db2)[0]).toBe('chapters:2')
  })
})
