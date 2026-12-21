import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { mealLog } from '../src/create.js'
import { removeLog } from '../src/ingest.js'
import { createStore } from '../src/store.js'
import { createMail } from '../src/mail/index.js'
import { restToday, restedLeft } from '../src/game/rest.js'
import { statXp, gold } from '../src/game/ledger.js'
import { revokeLogXp } from '../src/day.js'
import { offerQuests, pickQuest, checkQuests } from '../src/game/quests.js'
import { gameSync } from '../src/game/sync.js'
import { answers, fakeGoogle, fakeJev, gmailMsg } from './mail-fakes.js'
import { fakeAi, MEAL } from './fakes.js'

const mk = () => { const db = openDb(':memory:'); db.prepare("UPDATE settings SET value = '2026-11-01T00:00:00Z' WHERE key = 'game_start'").run(); return db }

describe('A. every award links to its source row', () => {
  it('six meals at the same instant: removing the first leaves 4 paid, whatever order they are in', () => {
    const store = createStore(mk()), db = store.db
    const logs = Array.from({ length: 6 }, () => mealLog(store, MEAL, 'x', '2026-11-08T10:00:00.000Z'))
    expect(statXp(db).VIT).toBe(5)
    removeLog(store, store.getLog(logs[0].id)!, '2026-11-08T12:00:00Z')
    expect(statXp(db).VIT).toBe(4)
    removeLog(store, store.getLog(logs[5].id)!, '2026-11-08T12:00:00Z') // the 6th paid nothing
    expect(statXp(db).VIT).toBe(4)
    expect(db.prepare("SELECT COUNT(*) AS n FROM xp_events WHERE reason LIKE 'zero:%'").get()).toEqual({ n: 0 })
  })
  it('done → reopen → done → reopen: each instance’s rested bonus is refunded, 0 FOCUS, full bank', () => {
    const store = createStore(mk())
    restToday(store.db, '2026-11-08T08:00:00Z')
    const t = store.addTask({ title: 'x', side: 'work', lane: null, estMinutes: null, firstStep: null })
    store.finishTask(t.id); store.reopenTask(t.id); store.finishTask(t.id); store.reopenTask(t.id)
    expect(statXp(store.db).FOCUS).toBe(0)
    expect(restedLeft(store.db)).toBe(50)
  })
  it('legacy unkeyed meal logs (id up to the cut-over) still reverse by the old newest-that-day rule', () => {
    const db = mk()
    db.prepare("UPDATE settings SET value = '100' WHERE key = 'log_keys_from'").run()
    db.prepare("INSERT INTO logs (id, kind, side, name, raw, at) VALUES (5, 'meal', 'life', 'm', 'm', '2026-11-08T10:00:00.000Z')").run()
    db.prepare("INSERT INTO xp_events (reason, points, at, stat, seen) VALUES ('meal:2026-11-08T10:00:00.000Z:ab12', 1, '2026-11-08T10:00:00.000Z', 'VIT', 1)").run()
    revokeLogXp(db, { id: 5, kind: 'meal', at: '2026-11-08T10:00:00.000Z' }, '2026-11-08T12:00:00Z')
    expect(statXp(db).VIT).toBe(0)
  })
})

describe('B. a mail moved back to open loses its award', () => {
  it('receipt → important: no XP, no gold, and it no longer counts', async () => {
    const g = fakeGoogle({ messages: { '0a0001': gmailMsg({ id: '0a0001', subject: 'hello', internalDate: Date.parse('2026-10-29T10:00:00Z') }) } })
    const db = openDb(':memory:'), store = createStore(db)
    store.setSetting('gmail_status', 'ok'); store.setSetting('gmail_refresh_token', 'rt'); store.setSetting('mail_since', '2026-10-29T08:00:00.000Z')
    const mail = createMail(store, fakeAi({}), { clientId: 'c', clientSecret: 's', address: 'a@b.c', fetch: g.fetch }, fakeJev(() => answers()))
    await mail.sync('2026-10-29T12:00:00.000Z')
    const id = (db.prepare('SELECT id FROM mail').get() as { id: number }).id
    await mail.relabel(id, 'receipt')
    expect(statXp(db).CHARISMA).toBe(2)
    await mail.relabel(id, 'important')
    expect(statXp(db).CHARISMA).toBe(0); expect(gold(db)).toBe(0)
    await mail.relabel(id, 'receipt') // done again: pays again, once
    expect(statXp(db).CHARISMA).toBe(2)
  })
})

describe('C. quests are judged for their own day, with a grace to next noon', () => {
  const ai = (q: { title: string; kind: string; target: string }[]) => fakeAi({ gameQuests: async () => q })
  it('a 3000-step quest on 8 Nov with steps uploaded at 01:00 on 9 Nov is done and paid', async () => {
    const db = mk()
    await offerQuests(db, ai([{ title: 'Walk', kind: 'steps', target: '3000' }]), '2026-11-08T07:30:00Z')
    pickQuest(db, '2026-11-08', 1)
    db.prepare("INSERT INTO steps (day, count, at) VALUES ('2026-11-08', 8000, '2026-11-09T01:00:00Z')").run()
    gameSync(db, '2026-11-09T01:00:00Z')
    expect((db.prepare('SELECT status FROM quests WHERE slot = 1').get() as { status: string }).status).toBe('done')
    expect(db.prepare("SELECT COUNT(*) AS n FROM xp_events WHERE reason LIKE 'quest:%'").get()).toEqual({ n: 1 })
  })
  it('without evidence it expires at noon the next day, silently', async () => {
    const db = mk()
    await offerQuests(db, ai([{ title: 'Walk', kind: 'steps', target: '3000' }]), '2026-11-08T07:30:00Z')
    pickQuest(db, '2026-11-08', 1)
    checkQuests(db, '2026-11-09T11:59:00Z')
    expect((db.prepare('SELECT status FROM quests WHERE slot = 1').get() as { status: string }).status).toBe('picked')
    checkQuests(db, '2026-11-09T12:00:00Z')
    expect((db.prepare('SELECT status FROM quests WHERE slot = 1').get() as { status: string }).status).toBe('expired')
  })
  it('a weekly quest is checkable until Monday noon', async () => {
    const db = mk()
    await offerQuests(db, ai([]), '2026-11-02T07:30:00Z') // Monday: slot 4 is the weekly one
    pickQuest(db, '2026-11-02', 4)
    checkQuests(db, '2026-11-09T11:00:00Z')
    expect((db.prepare('SELECT status FROM quests WHERE slot = 4').get() as { status: string }).status).toBe('picked')
    checkQuests(db, '2026-11-09T12:00:00Z')
    expect((db.prepare('SELECT status FROM quests WHERE slot = 4').get() as { status: string }).status).toBe('expired')
  })
  it('water_goal is judged for its own day, not today', async () => {
    const db = mk()
    await import('../src/game/sync.js') // registers the water goal
    await offerQuests(db, ai([{ title: 'Water', kind: 'water_goal', target: '' }]), '2026-11-08T07:30:00Z')
    pickQuest(db, '2026-11-08', 1)
    db.prepare("INSERT INTO logs (kind, side, name, value, unit, raw, at) VALUES ('water', 'life', 'Water', 6000, 'ml', 'w', '2026-11-08T20:00:00Z')").run()
    checkQuests(db, '2026-11-09T01:00:00Z')
    expect((db.prepare('SELECT status FROM quests WHERE slot = 1').get() as { status: string }).status).toBe('done')
  })
})
