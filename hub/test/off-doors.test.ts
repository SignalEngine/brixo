import { Hono } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { featureGate } from '../src/api.js'
import { createBot } from '../src/bot.js'
import { openDb } from '../src/db.js'
import { BOT_BUTTON_FEATURE, BOT_COMMAND_FEATURE, botFeature, offReply, routeFeature } from '../src/features.js'
import { createHealthIngest } from '../src/health.js'
import { createPcIngest } from '../src/pc.js'
import { createStore } from '../src/store.js'
import { BOT_INFO, CHAT, ok } from './bot-http.js'
import { fakeAi } from './fakes.js'
import { addTurn } from '../src/turns.js'
import { writeDigest } from '../src/digest.js'
import { trackTick } from '../src/track.js'
import { waterNudgeTick } from '../src/water.js'
import type { DigestInput } from '../src/ai.js'

// Round 2, H2: an extra that is switched off is off at every door: Telegram commands and buttons, and the non-/api routes.
afterEach(() => vi.unstubAllEnvs())

const setup = () => {
  const sent: string[] = []
  const store = createStore(openDb(':memory:'))
  const clean = vi.fn(async (_ids: number[]) => {})
  const hoover = { state: async () => ({ status: 'charging', battery: 96, active: [] as number[], rooms: [{ id: 4, name: 'Bedroom 3' }] }), clean, start: async () => {}, dock: async () => {}, pause: async () => {} }
  const bot = createBot('123:TEST', CHAT, { store, ai: fakeAi({ actions: [] }), transcribe: async () => '', hoover, apiFetch: (async (url: string, init: { body: string }) => { if (String(url).endsWith('sendMessage')) sent.push(JSON.parse(init.body).text); return ok() }) as never })
  bot.botInfo = BOT_INFO as never
  const from = { id: CHAT, is_bot: false, first_name: 'J' }
  const chat = { id: CHAT, type: 'private' }
  const command = (name: string) => bot.handleUpdate({ update_id: 1, message: { message_id: 1, date: 0, chat, from, text: `/${name}`, entities: [{ type: 'bot_command', offset: 0, length: name.length + 1 }] } } as never)
  const tap = (data: string) => bot.handleUpdate({ update_id: 2, callback_query: { id: 'cb', from, chat_instance: 'ci', data, message: { message_id: 7, date: 0, chat, text: 'x' } } } as never)
  return { sent, clean, command, tap }
}

describe('H2 bot: one table, checked once', () => {
  it('every command and button prefix in the table answers offReply when its feature is off, and never reaches its handler', async () => {
    vi.stubEnv('HUB_FEATURES', 'gym') // everything in the table is off
    const t = setup()
    for (const [name, f] of Object.entries(BOT_COMMAND_FEATURE)) { t.sent.length = 0; await t.command(name); expect(t.sent, `/${name}`).toEqual([offReply(f)]) }
    const sample: Record<string, string> = { ht: 'ht:all', mu: 'mu:next', lt: 'lt:on', hv: 'hv:c:4', ub: 'ub:ab:1', md: 'md:1', mt: 'mt:a:1', mr: 'mr:1', mi: 'mi:1', ru: 'ru:n:1:0', sc: 'sc:1', bn: 'bn:1', ra: 'ra:abc', fm: 'fm:1:1:1', allow: 'allow:app:1', tk: 'tk:own:261109:0900', tf: 'tf:own:1', tp: 'tp:own:1' }
    expect(Object.keys(sample).sort()).toEqual(Object.keys(BOT_BUTTON_FEATURE).sort())
    for (const [prefix, data] of Object.entries(sample)) { t.sent.length = 0; await t.tap(data); expect(t.sent, data).toEqual([offReply(BOT_BUTTON_FEATURE[prefix]!)]) }
    expect(t.clean).not.toHaveBeenCalled()
  })
  it('with the feature on, the same button reaches its handler', async () => {
    vi.stubEnv('HUB_FEATURES', 'hoover')
    const t = setup()
    await t.tap('hv:c:4')
    expect(t.clean).toHaveBeenCalledWith([4])
  })
  it('core commands and buttons are not in the table', () => {
    for (const c of ['today', 'fun', 'done', 'find', 'review', 'dailies', 'reminders']) expect(botFeature(`/${c}`, undefined)).toBeNull()
    for (const d of ['p:1', 'f+:1', 'cd:1']) expect(botFeature(undefined, d)).toBeNull()
    expect(botFeature('/heaters@my_bot on', undefined)).toBe('heaters')
    expect(botFeature('please /heaters', undefined)).toBeNull()
  })
})

describe('H2 doors outside /api', () => {
  const doors = () => {
    const db = openDb(':memory:')
    const app = new Hono()
    app.use('/ingest/*', featureGate as never)
    app.use('/mcp/*', featureGate as never)
    app.route('/', createHealthIngest(db, 'k'))
    app.route('/', createPcIngest(db, 'k'))
    app.post('/mcp/laptop', (c) => c.json({ reached: true }))
    return app
  }
  const post = (app: Hono, path: string) => app.request(path, { method: 'POST', headers: { 'x-hub-key': 'k', 'content-type': 'application/json' }, body: '{}' })
  it('the table names the three doors', () => {
    expect([routeFeature('/ingest/pc'), routeFeature('/ingest/health'), routeFeature('/mcp/laptop')]).toEqual(['laptop', 'health', 'laptop'])
  })
})

// ---- scheduled messages and shortcuts ----
import { addBook } from '../src/books.js'
import { eveningNote } from '../src/evening.js'
import { ANSWER_PROMPT, normalizeActions } from '../src/ai.js'
import { fillOwner } from '../src/ai.js'
import { ingestPhotos, ingestText } from '../src/ingest.js'
import { morningNote, sendMorning } from '../src/morning.js'
import { weekData } from '../src/review.js'
import type { KindleItem } from '../src/ai.js'

const NOW = '2026-11-06T18:30:00.000Z' // a Friday evening, London = UTC in November
const freshStore = () => createStore(openDb(':memory:'))
void normalizeActions

describe('H2 morning and evening leave out what is off', () => {
  const deps = { calendar: async () => [{ time: '09:00', title: 'Standup' }], idea: async () => ({ start: 'Up you get.', meal: 'Eggs on toast' }) }
  it('everything on: sleep, weigh-in, calendar, breakfast idea', async () => {
    const s = freshStore()
    const n = (await morningNote(s.db, '2026-11-06T08:00:00.000Z', 'backstop', deps)).lines.join('\n')
    expect(n).toContain('No sleep data yet.')
    expect(n).toContain('Weigh in before breakfast')
    expect(n).toContain('Calendar: 09:00 Standup')
    expect(n).toContain('Breakfast idea')
  })
  it('everything off: no lines at all', async () => {
    vi.stubEnv('HUB_FEATURES', '')
    const s = freshStore()
    expect((await morningNote(s.db, '2026-11-06T08:00:00.000Z', 'backstop', deps)).lines).toEqual([])
  })
  it('only mail on: the calendar line stays and nothing about health', async () => {
    vi.stubEnv('HUB_FEATURES', 'mail')
    const s = freshStore()
    const n = (await morningNote(s.db, '2026-11-06T08:00:00.000Z', 'backstop', deps)).lines.join('\n')
    expect(n).toContain('Calendar: 09:00 Standup')
    for (const w of ['sleep', 'Weigh', 'Breakfast']) expect(n).not.toContain(w)
  })
  it('a paper-book question is not asked with reading off', async () => {
    const s = freshStore()
    const b = addBook(s.db, { title: 'Paper Thing' }, NOW)!
    s.db.prepare("UPDATE books SET status = 'reading', format = 'paper', pos_at = ? WHERE id = ?").run('2026-11-05T10:00:00.000Z', b.id)
    expect((await morningNote(s.db, '2026-11-06T08:00:00.000Z', 'backstop')).lines.join('\n')).toContain('Paper Thing')
    vi.stubEnv('HUB_FEATURES', 'health')
    expect((await morningNote(s.db, '2026-11-06T08:00:00.000Z', 'backstop')).lines.join('\n')).not.toContain('Paper Thing')
  })
  it('sendMorning sends nothing when nothing is left, and is spent for the day', async () => {
    vi.stubEnv('HUB_FEATURES', '')
    const s = freshStore()
    const send = vi.fn(async () => {})
    await sendMorning(s, '2026-11-06T10:40:00.000Z', send, deps)
    expect(send).not.toHaveBeenCalled()
    expect(s.getSetting('morning_sent', '')).toBe('2026-11-06')
  })
  it('evening: with everything off and no work, no note; with health off, no kcal or protein line', () => {
    vi.stubEnv('HUB_FEATURES', '')
    const s = freshStore()
    expect(eveningNote(s.db, NOW)).toBeNull()
    s.db.prepare("INSERT INTO settings (key, value) VALUES ('protein_g_per_kg', '1.8')").run()
    s.db.prepare("INSERT INTO logs (kind, name, kcal, protein_g, at, side, raw) VALUES ('meal', 'x', 500, 30, ?, 'life', 'x')").run('2026-11-06T12:00:00.000Z')
    expect(eveningNote(s.db, NOW)).toBeNull()
  })
})

describe('H2 reading shortcuts and photos', () => {
  const kindle = (): KindleItem[] => [{ title: 'Half Book', author: null, pct: 42, flag: null }]
  const photoAi = () => fakeAi({ understandPhoto: async () => ({ isFood: false, meal: null, description: null, kindleLibrary: kindle() }) })
  it('"catch me up" reaches the model when reading is off', async () => {
    const s = freshStore()
    addBook(s.db, { title: 'Defiance 13' }, NOW)
    const writer = vi.fn(async () => ({ parts: [] }) as never)
    const on = await ingestText(s, fakeAi(), 'catch me up', NOW, null, { briefWriter: writer })
    expect(on.reply).toMatch(/Previously on|catch|book/i)
    vi.stubEnv('HUB_FEATURES', '')
    const ai = fakeAi({ actions: [] })
    await ingestText(s, ai, 'catch me up', NOW, null, { briefWriter: writer })
    expect(ai.inputs.map((i) => i.message)).toContain('catch me up')
  })
  it('a Kindle library photo is a plain photo note with reading off', async () => {
    vi.stubEnv('HUB_FEATURES', '')
    const s = freshStore()
    await ingestPhotos(s, photoAi(), [{ jpeg: Buffer.from([1]), photoPath: 'data/photos/1.jpg' }], undefined, NOW)
    expect(s.db.prepare('SELECT count(*) AS n FROM books').get()).toEqual({ n: 0 })
  })
})

describe('H2 prompt and weekly review follow health', () => {
  it('the cooking line names no recentMeals or kcal.left with health off', () => {
    vi.stubEnv('HUB_FEATURES', '')
    const p = fillOwner(ANSWER_PROMPT)
    expect(p).not.toContain('recentMeals')
    expect(p).not.toContain('kcal.left')
    vi.stubEnv('HUB_FEATURES', 'health')
    expect(fillOwner(ANSWER_PROMPT)).toContain('kcal.left')
  })
  it('weekData has no body numbers with health off', () => {
    const s = freshStore()
    s.db.prepare("INSERT INTO logs (kind, name, kcal, at, side, raw) VALUES ('meal', 'x', 500, ?, 'life', 'x')").run('2026-11-05T12:00:00.000Z')
    expect(weekData(s, NOW).body.avgKcal).toBe(500)
    vi.stubEnv('HUB_FEATURES', '')
    expect(weekData(s, NOW).body).toEqual({ avgKcal: null, loggedDays: 0, target: null, weightStart: null, weightEnd: null })
  })
})

// Round 3, I: scheduled messages follow the switch.
describe('I scheduled senders', () => {
  it('water nudge: silent with health off, sends with it on', async () => {
    const store = createStore(openDb(':memory:')), sent: string[] = []
    const send = async (t: string) => void sent.push(t)
    vi.stubEnv('HUB_FEATURES', 'gym')
    await waterNudgeTick(store, '2026-11-02T11:00:10.000Z', send)
    expect(sent).toEqual([])
    vi.stubEnv('HUB_FEATURES', 'health')
    await waterNudgeTick(store, '2026-11-02T11:00:10.000Z', send)
    expect(sent).toHaveLength(1)
  })
  it('digest input leaves out meals, stress and last night with health off', async () => {
    const s = createStore(openDb(':memory:')), calls: DigestInput[] = []
    const ai = fakeAi({ dayDigest: async (i) => { calls.push(i); return 'x' } })
    addTurn(s.db, { at: '2026-11-07T09:00:00.000Z', source: 'app', who: 'james', text: 'hi' })
    s.addLog({ kind: 'meal', side: 'life', name: 'Toast', value: null, unit: null, raw: 'toast', at: '2026-11-07T08:00:00.000Z', kcal: 200, proteinG: 5, carbsG: 30, fatG: 3, photoPath: null })
    s.db.prepare('INSERT INTO watch_stress (day, hourly, current, current_at, at) VALUES (?, ?, ?, ?, ?)').run('2026-11-07', JSON.stringify([40, 50]), 45, '2026-11-07T09:25:00.000Z', '2026-11-07T09:25:00.000Z')
    vi.stubEnv('HUB_FEATURES', 'gym')
    await writeDigest(s, ai, '2026-11-07T09:30:00.000Z')
    expect(calls[0]!.mealGroups).toEqual([]); expect(calls[0]!.stressToday).toBeNull(); expect(calls[0]!.lastNight).toBeNull()
    s.db.prepare('DELETE FROM lily_digest').run()
    vi.stubEnv('HUB_FEATURES', 'health')
    await writeDigest(s, ai, '2026-11-07T09:30:00.000Z')
    expect((calls[1]!.mealGroups as unknown[]).length).toBeGreaterThan(0); expect(calls[1]!.stressToday).not.toBeNull()
  })
})

// Round 4, M: off means off, and nothing is lost.
describe('M off doors', () => {
  it('the app chat button of a switched-off extra answers 409 with the reason and keeps the key', async () => {
    const { createApi } = await import('../src/api.js')
    const { httpBot } = await import('./bot-http.js')
    const t = httpBot(() => ok())
    const turnId = addTurn(t.store.db, { at: new Date(Date.now() - 3_600_000).toISOString(), source: 'push', who: 'lily', text: 'Heaters?', keys: [{ text: 'All', data: 'ht:all' }] })!
    const app = createApi(t.store.db, { chatKey: (d) => t.bot.chatKey(d), rootPeer: () => true, stackCallers: { login: 'james', ips: ['100.1.1.1'] } })
    const post = () => app.request('/api/chat/key', { method: 'POST', headers: { 'content-type': 'application/json', 'tailscale-user-login': 'james', 'x-forwarded-for': '100.1.1.1' }, body: JSON.stringify({ turnId, data: 'ht:all' }) })
    vi.stubEnv('HUB_FEATURES', 'gym')
    const r = await post()
    expect(r.status).toBe(409)
    expect(await r.json()).toEqual({ error: offReply('heaters') })
    expect((t.store.db.prepare('SELECT keys FROM lily_turns WHERE id = ?').get(turnId) as { keys: string | null }).keys).toContain('ht:all')
  })
  it('POST /api/health: 404 with the reason and nothing saved when health is off; saved when on', async () => {
    const { createPairing } = await import('../src/pairing.js')
    const db = openDb(':memory:'), token = 'a'.repeat(64)
    const app = new Hono(); app.route('/', createPairing({ db, token }))
    const post = () => app.request('/api/health', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ connected: true, day: '2026-12-09', steps: 1234, sleep: null }) })
    vi.stubEnv('HUB_FEATURES', 'gym')
    const r = await post()
    expect(r.status).toBe(404); expect(await r.json()).toEqual({ error: offReply('health') })
    expect(db.prepare('SELECT COUNT(*) n FROM steps').get()).toEqual({ n: 0 })
    vi.stubEnv('HUB_FEATURES', 'health')
    expect((await post()).status).toBe(200)
    expect(db.prepare('SELECT count FROM steps WHERE day = ?').get('2026-12-09')).toEqual({ count: 1234 })
  })
  it('the watch Russian page is a language route', () => {
    expect(routeFeature('/api/watch/russian')).toBe('language')
    expect(routeFeature('/api/watch/today')).toBeNull()
    expect(routeFeature('/api/health')).toBe('health')
    expect(routeFeature('/oauth/google/start')).toBe('mail')
    expect(routeFeature('/oauth/google/callback')).toBe('mail')
  })
  it('water nudge default follows health; his own choice always wins', async () => {
    const { waterNudgeOn } = await import('../src/water.js')
    const store = createStore(openDb(':memory:')), sent: string[] = []
    const send = async (t: string) => void sent.push(t)
    vi.stubEnv('HUB_FEATURES', 'gym')
    expect(waterNudgeOn(store)).toBe(false)
    store.setSetting('water_nudge', 'on')
    await waterNudgeTick(store, '2026-11-02T11:00:10.000Z', send)
    expect(sent).toHaveLength(1) // chosen on, health off: still sends
    store.setSetting('water_nudge', 'off')
    vi.stubEnv('HUB_FEATURES', 'health')
    expect(waterNudgeOn(store)).toBe(false) // chosen off, health on: silent
    store.db.prepare("DELETE FROM settings WHERE key = 'water_nudge'").run()
    expect(waterNudgeOn(store)).toBe(true)
  })
  it('the settings list shows the water default for the current switch', async () => {
    const { createApi } = await import('../src/api.js')
    const app = createApi(openDb(':memory:'))
    vi.stubEnv('HUB_FEATURES', 'gym')
    expect(((await (await app.request('/api/settings')).json()) as { water_nudge: string }).water_nudge).toBe('off')
    vi.stubEnv('HUB_FEATURES', 'health')
    expect(((await (await app.request('/api/settings')).json()) as { water_nudge: string }).water_nudge).toBe('on')
  })
  it('quests: steps, bedtime, chapters and mail kinds are not offered when their extra is off, and sleep and book stay out of the model input', async () => {
    const { offerQuests } = await import('../src/game/quests.js')
    const db = openDb(':memory:'), inputs: any[] = []
    db.prepare("INSERT INTO books (title, author, status, at) VALUES ('B', 'A', 'reading', '2026-11-01T00:00:00Z')").run()
    db.prepare("INSERT INTO sleep_sessions (start, end, duration_s, stages) VALUES ('2026-11-03T22:00:00Z', '2026-11-04T05:30:00Z', 27000, '[]')").run()
    const ai = fakeAi({ gameQuests: async (i) => { inputs.push(i); return [{ title: 'Walk', kind: 'steps', target: '5000' }, { title: 'Bed', kind: 'bed_by', target: '23:00' }, { title: 'Read', kind: 'chapters', target: '2' }, { title: 'Mail', kind: 'mail_cleared', target: '3' }] } })
    vi.stubEnv('HUB_FEATURES', 'gym')
    await offerQuests(db, ai, '2026-11-04T07:30:00Z')
    expect(inputs[0].sleepH).toBeNull(); expect(inputs[0].book).toBeNull()
    expect((db.prepare('SELECT kind FROM quests').all() as { kind: string }[]).map((r) => r.kind).filter((k) => ['steps', 'bed_by', 'chapters', 'mail_cleared'].includes(k))).toEqual([])
    db.prepare("INSERT INTO sleep_sessions (start, end, duration_s, stages) VALUES ('2026-11-04T22:00:00Z', '2026-11-05T05:30:00Z', 27000, '[]')").run()
    vi.stubEnv('HUB_FEATURES', 'health,reading,mail')
    await offerQuests(db, ai, '2026-11-05T07:30:00Z')
    expect(inputs[1].sleepH).not.toBeNull(); expect(inputs[1].book).toBe('B')
    expect((db.prepare("SELECT kind FROM quests WHERE day = '2026-11-05'").all() as { kind: string }[]).map((r) => r.kind)).toContain('steps')
  })
  it('the mail reconnect text opens the mail page without an owner login, the sign-in link with one', async () => {
    const { buildDigest } = await import('../src/mail/digest.js')
    const store = createStore(openDb(':memory:'))
    store.setSetting('gmail_status', 'reauth')
    vi.stubEnv('HUB_OWNER_LOGIN', '')
    expect(buildDigest(store, '2026-11-07T09:00:00.000Z').text).toMatch(/\?tile=mail$/)
    vi.stubEnv('HUB_OWNER_LOGIN', 'someone@example.com')
    expect(buildDigest(store, '2026-11-07T09:00:00.000Z').text).toMatch(/oauth\/google\/start$/)
  })
})
