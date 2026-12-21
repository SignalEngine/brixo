import { describe, it, expect } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { normalizeActions } from '../src/ai.js'
import { openDb } from '../src/db.js'
import { ingestText, removeEntry } from '../src/ingest.js'
import { createStore } from '../src/store.js'
import { createMail } from '../src/mail/index.js'
import { doneMail } from '../src/mail/sync.js'
import { statXp, gold } from '../src/game/ledger.js'
import { fakeAi } from './fakes.js'
import { answers, fakeGoogle, fakeJev, gmailMsg } from './mail-fakes.js'

const AT = '2026-11-08T10:00:00.000Z'
const xp = (db: DatabaseSync, like: string) => db.prepare('SELECT * FROM xp_events WHERE reason LIKE ?').all(like) as any[]

describe('people / rest / character by chat', () => {
  it('normalisation: who trimmed, ≤ 60 chars, dropped when empty; rest and character pass', () => {
    const a = normalizeActions({ actions: [{ type: 'people', who: '  Mum  ' }, { type: 'people', who: 'x'.repeat(80) }, { type: 'people', who: '   ' }, { type: 'rest' }, { type: 'character' }] }, new Set())
    expect(a).toEqual([{ type: 'people', who: 'Mum' }, { type: 'people', who: 'x'.repeat(60) }, { type: 'rest' }, { type: 'character' }])
  })
  it('"saw Mum" → a people log, 5 CHARISMA + 2 gold, exact reply; undo takes it back', async () => {
    const store = createStore(openDb(':memory:'))
    const r = await ingestText(store, fakeAi({ actions: [{ type: 'people', who: 'Mum' }] }), 'saw Mum', AT)
    expect(r.reply).toBe('Noted: saw Mum.')
    expect(store.db.prepare("SELECT kind, name FROM logs").all()).toEqual([{ kind: 'people', name: 'Mum' }])
    expect(statXp(store.db).CHARISMA).toBe(5)
    expect(gold(store.db)).toBe(2)
    expect(removeEntry(store, r.entryKeys[0], AT)).toBe(true)
    expect(statXp(store.db).CHARISMA).toBe(0)
    expect(gold(store.db)).toBe(0)
    expect(store.db.prepare('SELECT COUNT(*) AS n FROM logs').get()).toEqual({ n: 0 })
  })
  it('4 people logs in a day → 15 XP (the cap)', async () => {
    const store = createStore(openDb(':memory:'))
    for (let i = 0; i < 4; i++) await ingestText(store, fakeAi({ actions: [{ type: 'people', who: `P${i}` }] }), 'saw', `2026-11-08T1${i}:00:00.000Z`)
    expect(statXp(store.db).CHARISMA).toBe(15)
  })
  it('rest → a rest:<day> row and the fixed reply', async () => {
    const store = createStore(openDb(':memory:'))
    const r = await ingestText(store, fakeAi({ actions: [{ type: 'rest' }] }), "I'm resting today", AT)
    expect(xp(store.db, 'rest:2026-11-08')).toHaveLength(1)
    expect(r.reply).toBe("Rest day noted. Nothing breaks today, and you've banked bonus XP for when you're back.")
  })
  it('character → a code-built sheet line', async () => {
    const store = createStore(openDb(':memory:'))
    store.db.prepare("UPDATE settings SET value = '2027-01-01T00:00:00Z' WHERE key = 'game_start'").run() // no season buff yet
    const r = await ingestText(store, fakeAi({ actions: [{ type: 'character' }] }), "how's my character", AT)
    expect(r.reply).toBe('Level 1 Ironblood Ranger · 0 gold. Strength E1 · Vitality E1 · Intelligence E1 · Focus E1 · Spirit E1 · Charisma E1')
  })
})

describe('mail XP', () => {
  const setup = () => {
    const at = Date.parse('2026-10-29T10:00:00Z')
    const g = fakeGoogle({ messages: { '0a0001': gmailMsg({ id: '0a0001', subject: 'hello', internalDate: at }), '0a0002': gmailMsg({ id: '0a0002', subject: 'again', internalDate: at }) } })
    const db = openDb(':memory:'); const store = createStore(db)
    store.setSetting('gmail_status', 'ok'); store.setSetting('gmail_refresh_token', 'rt'); store.setSetting('mail_since', '2026-10-29T08:00:00.000Z')
    const mail = createMail(store, fakeAi({}), { clientId: 'c', clientSecret: 's', address: 'a@b.c', fetch: g.fetch }, fakeJev(() => answers()))
    return { db, store, mail }
  }
  it('his Done tap and his re-file each pay CHARISMA 2 + 1 gold, once per mail; sync alone pays nothing', async () => {
    const t = setup()
    await t.mail.sync('2026-10-29T12:00:00.000Z')
    expect(xp(t.db, 'mail:%')).toHaveLength(0)
    const ids = (t.db.prepare('SELECT id FROM mail ORDER BY id').all() as { id: number }[]).map((r) => r.id)
    doneMail(t.store, ids[0]); doneMail(t.store, ids[0])
    expect(statXp(t.db).CHARISMA).toBe(2)
    await t.mail.relabel(ids[1], 'receipt')
    expect(statXp(t.db).CHARISMA).toBe(4)
    expect(gold(t.db)).toBe(2)
    await t.mail.relabel(ids[1], 'receipt')
    expect(statXp(t.db).CHARISMA).toBe(4)
  })
})
