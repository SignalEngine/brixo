import { saveProposals } from '../src/proposals.js'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createApi } from '../src/api.js'
import { addTurn, chatTurns } from '../src/turns.js'
import { httpBot, ok } from './bot-http.js'

// an hour ago, not a fixed date: addTurn prunes turns older than KEEP_DAYS (30) before the real-time turn a request adds
import { addBook } from '../src/books.js'
import { FEATURES } from '../src/features.js'
const FEATURES_WITHOUT = (f: string) => FEATURES.filter((x) => x !== f).join(',')
const AT = new Date(Date.now() - 3_600_000).toISOString()
const setup = (keys: { text: string; data: string }[] = [{ text: 'Done', data: 'f-:1' }]) => {
  const t = httpBot(() => ok())
  const turnId = addTurn(t.store.db, { at: AT, source: 'push', who: 'lily', text: 'Time is up', keys })!
  const app = createApi(t.store.db, { chatKey: (d) => t.bot.chatKey(d), rootPeer: () => true, stackCallers: { login: 'james', ips: ['100.1.1.1'] } }) // the owner: a mail draft key is owner only
  const post = (b: unknown) => app.request('/api/chat/key', { method: 'POST', headers: { 'content-type': 'application/json', 'tailscale-user-login': 'james', 'x-forwarded-for': '100.1.1.1' }, body: JSON.stringify(b) })
  return { ...t, app, post, turnId }
}

describe('POST /api/chat/key', () => {
  it('a key that is not in the turn gets 404 and runs no handler', async () => {
    const t = setup()
    for (const data of ['f+:1', 'p:1', 'f-:2', 'nonsense']) expect((await t.post({ turnId: t.turnId, data })).status).toBe(404)
    expect((await t.post({ turnId: 999, data: 'f-:1' })).status).toBe(404)
    expect(t.http).toEqual([])
    expect(t.store.db.prepare('SELECT COUNT(*) n FROM blocks').get()).toEqual({ n: 0 })
  })
  it('positive control: a stored f+ key runs the real handler and starts the fun block, with no call to Telegram', async () => {
    const t = setup([{ text: '+10 min', data: 'f+:1' }])
    expect((await t.post({ turnId: t.turnId, data: 'f+:1' })).status).toBe(200)
    expect(t.store.db.prepare("SELECT COUNT(*) n FROM blocks WHERE lane = 'fun'").get()).toEqual({ n: 1 })
    expect(t.http).toEqual([])
    const turns = chatTurns(t.store.db)
    expect(turns.at(-1)).toMatchObject({ source: 'push', who: 'lily' })
    expect(turns.at(-1)!.text).toMatch(/^\+10 min/)
  })
  it('the stored f- key runs its handler and records the line', async () => {
    const t = setup()
    expect((await t.post({ turnId: t.turnId, data: 'f-:1' })).status).toBe(200)
    expect(chatTurns(t.store.db).at(-1)!.text).toMatch(/^Done\. \d+ min left today\.$/)
  })
  it('a used key gets 404 the second time, and the turn has no keys left', async () => {
    const t = setup()
    expect((await t.post({ turnId: t.turnId, data: 'f-:1' })).status).toBe(200)
    expect((await t.post({ turnId: t.turnId, data: 'f-:1' })).status).toBe(404)
    expect(chatTurns(t.store.db)[0].keys).toBeNull()
  })
  it('two taps at once run the handler once', async () => {
    const t = setup([{ text: '+10 min', data: 'f+:1' }])
    const [a, b] = await Promise.all([t.post({ turnId: t.turnId, data: 'f+:1' }), t.post({ turnId: t.turnId, data: 'f+:1' })])
    expect([a.status, b.status].sort()).toEqual([200, 404])
  })
  it('a mail draft that fails gives 502 and keeps its button for a retry', async () => {
    const t = setup()
    const [p2] = saveProposals(t.store, [{ type: 'mail_draft', mailId: 1, from: 'Grace', subject: 'Contract' } as any], new Date().toISOString())
    t.store.db.prepare('UPDATE lily_turns SET keys = ? WHERE id = ?').run(JSON.stringify([{ text: 'Draft reply', data: `p:${p2.id}` }]), t.turnId)
    const res = await t.post({ turnId: t.turnId, data: `p:${p2.id}` })
    expect(res.status).toBe(502) // no mail drafter wired: the draft fails
    expect(chatTurns(t.store.db)[0].keys).toEqual([{ text: 'Draft reply', data: `p:${p2.id}` }])
  })
  it('a handler that throws gives 502 and keeps the key', async () => {
    const t = setup([{ text: '+10 min', data: 'f+:1' }])
    t.store.db.exec('DROP TABLE blocks')
    expect((await t.post({ turnId: t.turnId, data: 'f+:1' })).status).toBe(502)
    expect(chatTurns(t.store.db)[0].keys).toEqual([{ text: '+10 min', data: 'f+:1' }])
  })
  it('tapping one key leaves the others usable, and each runs once', async () => {
    const t = setup([{ text: 'A', data: 'f+:1' }, { text: 'B', data: 'f-:1' }])
    expect((await t.post({ turnId: t.turnId, data: 'f+:1' })).status).toBe(200)
    expect(chatTurns(t.store.db).find((x) => x.id === t.turnId)!.keys).toEqual([{ text: 'B', data: 'f-:1' }])
    expect((await t.post({ turnId: t.turnId, data: 'f+:1' })).status).toBe(404)
    expect((await t.post({ turnId: t.turnId, data: 'f-:1' })).status).toBe(200)
    expect(chatTurns(t.store.db).find((x) => x.id === t.turnId)!.keys).toBeNull()
  })
  it('a handler that throws gives back only its own key, in its place', async () => {
    const t = setup([{ text: 'A', data: 'f+:1' }, { text: 'B', data: 'f-:1' }, { text: 'C', data: 'f+:2' }])
    t.store.db.exec('DROP TABLE blocks')
    expect((await t.post({ turnId: t.turnId, data: 'f-:1' })).status).toBe(502)
    expect(chatTurns(t.store.db)[0].keys!.map((k) => k.text)).toEqual(['A', 'B', 'C'])
  })
  it('a proposal tapped in the chat offers Undo on its result', async () => {
    const t = setup()
    const before = chatTurns(t.store.db).length
    const id = saveProposals(t.store, [{ type: 'task', title: 'Ring the vet', side: 'life', lane: null } as never], new Date().toISOString())[0].id
    const turnId = addTurn(t.store.db, { at: AT, source: 'push', who: 'lily', text: 'Add it?', keys: [{ text: 'Do it', data: `p:${id}` }] })!
    expect((await t.post({ turnId, data: `p:${id}` })).status).toBe(200)
    const made = chatTurns(t.store.db).slice(before + 1)
    expect(made.map((x) => x.undoable)).toEqual([true])
  })
  it('a URL is never run as a key: 400 even when the turn stores it', async () => {
    const url = 'https://mail.google.com/mail/u/0/#inbox/aa0001'
    const t = setup([{ text: 'Open: Ann', data: url }])
    expect((await t.post({ turnId: t.turnId, data: url })).status).toBe(400)
    expect(t.http).toEqual([])
    expect(chatTurns(t.store.db).find((x) => x.id === t.turnId)!.keys).toEqual([{ text: 'Open: Ann', data: url }])
  })
  it('without chatKey it is 503', async () => {
    const t = setup()
    const app = createApi(t.store.db)
    expect((await app.request('/api/chat/key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ turnId: t.turnId, data: 'f-:1' }) })).status).toBe(503)
  })
})

// Round 5, T: a saved proposal's button follows the proposal's feature (the bot table only knew the prefix, and `p:` has none).
describe('POST /api/chat/key: a proposal of a switched-off extra', () => {
  afterEach(() => vi.unstubAllEnvs())
  const mail = { token: async () => 't', status: () => 'ok', scopes: () => ['https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/calendar'], seedCalendar: () => {}, forgetCalendar: () => {} } as never
  const ev = { id: 'e1', title: 'Dentist', start: '2026-12-22T10:00:00Z', end: '2026-12-22T11:00:00Z', allDay: false }
  const cases: [string, object, string][] = [
    ['reading', { type: 'book_read', do: 'start', bookId: 1, title: 'Start reading: Dune', page: 5, group: null }, 'reading'],
    ['health', { type: 'meal', description: 'toast', kcal: 200, proteinG: 5, carbsG: 30, fatG: 3 }, 'health'],
    ['mail', { type: 'cal_pick', ev, intent: { kind: 'remove' } }, 'mail'],
  ]
  for (const [name, action, off] of cases) {
    it(`${action['type' as keyof typeof action]} with ${name} off: 409, the key stays, and it runs after the feature is on again`, async () => {
      const t = httpBot(() => ok(), { extra: { mail } })
      const turnId = addTurn(t.store.db, { at: AT, source: 'push', who: 'lily', text: 'Do it?', keys: [{ text: 'Go', data: 'p:1' }] })!
      const app = createApi(t.store.db, { chatKey: (d) => t.bot.chatKey(d), rootPeer: () => true, stackCallers: { login: 'james', ips: ['100.1.1.1'] } })
      const post = () => app.request('/api/chat/key', { method: 'POST', headers: { 'content-type': 'application/json', 'tailscale-user-login': 'james', 'x-forwarded-for': '100.1.1.1' }, body: JSON.stringify({ turnId, data: 'p:1' }) })
      addBook(t.store.db, { title: 'Dune' }, AT)
      t.store.db.prepare('INSERT INTO proposals (id, action, label, created_at) VALUES (1, ?, ?, ?)').run(JSON.stringify(action), 'Go', new Date().toISOString())
      vi.stubEnv('HUB_FEATURES', FEATURES_WITHOUT(off))
      expect((await post()).status).toBe(409)
      expect(chatTurns(t.store.db).find((x) => x.id === turnId)!.keys).toEqual([{ text: 'Go', data: 'p:1' }])
      expect(t.store.db.prepare('SELECT done_at FROM proposals WHERE id = 1').get()).toEqual({ done_at: null })
      vi.unstubAllEnvs()
      expect((await post()).status).toBe(200)
      expect(chatTurns(t.store.db).find((x) => x.id === turnId)!.keys).toBeNull()
    })
  }
  it('an unknown type or a missing row: no feature, today\'s path (404 / its own refusal) is unchanged', async () => {
    const t = setup([{ text: 'Go', data: 'p:99' }])
    vi.stubEnv('HUB_FEATURES', '')
    expect((await t.post({ turnId: t.turnId, data: 'p:99' })).status).not.toBe(409)
  })
})

describe('capture isolation', () => {
  it('during a key zero calls reach Telegram; a normal send at the same moment still goes out', async () => {
    const t = httpBot(() => ok())
    const keyRun = t.bot.chatKey('f-:1')
    const normal = t.bot.sendMessage('normal')
    await Promise.all([keyRun, normal])
    expect(t.http.map((h) => `${h.method}:${h.payload.text ?? ''}`)).toEqual(['sendMessage:normal'])
  })
  it('outside a key the bot behaves as before: a reply reaches Telegram and is saved against its message id', async () => {
    const t = httpBot(() => ok())
    await t.bot.handleUpdate({ update_id: 1, callback_query: { id: 'q', chat_instance: 'c', from: { id: 4242, is_bot: false, first_name: 'J' }, message: { message_id: 1, date: 0, chat: { id: 4242, type: 'private' }, text: '' }, data: 'f-:1' } } as never)
    expect(t.http.map((h) => h.method)).toEqual(['answerCallbackQuery', 'sendMessage'])
  })
  it('message_id 0 is never saved as a reply key', async () => {
    const t = httpBot(() => ok())
    t.store.saveReply(0, ['log_1'])
    expect(t.store.replyKeys(0)).toEqual([])
  })
})
