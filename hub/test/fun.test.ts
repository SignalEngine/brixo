import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { createApi } from '../src/api.js'
import { createBot } from '../src/bot.js'
import { laneMinutes, localDay, totalXp } from '../src/day.js'
import { BlockRunning, FunExhausted, funLeft, startBlock, startError, startFun, stopBlock, tick } from '../src/blocks.js'
import { weekData } from '../src/review.js'
import { fakeAi } from './fakes.js'

const T0 = '2026-10-29T10:00:00.000Z' // Thursday
const plus = (iso: string, min: number) => new Date(Date.parse(iso) + min * 60_000).toISOString()
const DAY = localDay(T0)

describe('funLeft / startFun', () => {
  it('allowance is the fun_min_day setting, default 60', () => {
    const db = openDb(':memory:')
    expect(funLeft(db, DAY, T0)).toBe(60)
    createStore(db).setSetting('fun_min_day', '90')
    expect(funLeft(db, DAY, T0)).toBe(90)
  })

  it('counts ended blocks (capped at plan) and a running one (elapsed so far)', () => {
    const db = openDb(':memory:')
    const a = startFun(db, 20, T0)
    stopBlock(db, a.id, plus(T0, 5), false) // stopped early: 5 min used
    expect(funLeft(db, DAY, plus(T0, 5))).toBe(55)
    startFun(db, 30, plus(T0, 10))
    expect(funLeft(db, DAY, plus(T0, 22))).toBe(43) // 60 - 5 - 12 elapsed
    expect(funLeft(db, DAY, plus(T0, 100))).toBe(25) // running minutes are capped at its plan (30)
  })

  it('an ended block never counts more than its plan', () => {
    const db = openDb(':memory:')
    const a = startFun(db, 10, T0)
    stopBlock(db, a.id, plus(T0, 40), true)
    expect(funLeft(db, DAY, plus(T0, 40))).toBe(50)
  })

  it('startFun caps to what is left, 409-style errors at 0 and while a block runs', () => {
    const db = openDb(':memory:')
    expect(startFun(db, 45, T0).plannedMin).toBe(45)
    const b = startFun(db, 45, plus(T0, 45)) // previous block expired on its own; 15 left
    expect(b).toMatchObject({ side: 'life', lane: 'fun', plannedMin: 15 })
    expect(() => startFun(db, 5, plus(T0, 50))).toThrow(BlockRunning)
    expect(() => startFun(db, 5, plus(T0, 60))).toThrow(FunExhausted)
    expect(() => startFun(db, 5, plus(T0, 60))).toThrow('No fun minutes left today')
  })

  it('a running focus block refuses a fun start', () => {
    const db = openDb(':memory:')
    startBlock(db, { side: 'work', lane: 'client' }, T0)
    expect(() => startFun(db, 10, T0)).toThrow(BlockRunning)
  })

  it('fun earns no XP, on natural end or on stop', () => {
    const db = openDb(':memory:')
    startFun(db, 10, T0)
    startFun(db, 10, plus(T0, 11)) // closes the first by expiry
    const run = startFun(db, 10, plus(T0, 30)) // closes the second
    stopBlock(db, run.id, plus(T0, 40), true)
    expect(totalXp(db)).toBe(0)
  })

  it('startError: fun only on life; other lanes on life still refused', () => {
    const db = openDb(':memory:')
    expect(startError(db, { side: 'life', lane: 'fun' })).toBeNull()
    expect(startError(db, { side: 'work', lane: 'fun' })).not.toBeNull()
    expect(startError(db, { side: 'life', lane: 'client' })).toBe('a life block has no lane')
  })

  it('laneMinutes splits fun from life', () => {
    const db = openDb(':memory:')
    const f = startFun(db, 10, T0)
    stopBlock(db, f.id, plus(T0, 10), true)
    const l = startBlock(db, { side: 'life', lane: null }, plus(T0, 20))
    stopBlock(db, l.id, plus(T0, 40), true)
    expect(laneMinutes(db, DAY)).toEqual({ client: 0, own: 0, life: 20, fun: 10 })
  })
})

describe('tick: fun time is up', () => {
  const run = async (db: ReturnType<typeof openDb>, now: string) => {
    const sent: { text: string; keys?: { text: string; data: string }[] }[] = []
    await tick(db, now, async (_b, text, keys) => { sent.push({ text, keys }) })
    return sent
  }

  it('with minutes left: +10 and Done keys', async () => {
    const db = openDb(':memory:')
    const b = startFun(db, 20, T0)
    const sent = await run(db, plus(T0, 21))
    expect(sent).toEqual([{
      text: "Fun time's up. 40 min fun left today.",
      keys: [{ text: '+10 min', data: `f+:${b.id}` }, { text: 'Done', data: `f-:${b.id}` }],
    }])
  })

  it('with none left: no +10 key', async () => {
    const db = openDb(':memory:')
    createStore(db).setSetting('fun_min_day', '20')
    const b = startFun(db, 20, T0)
    const sent = await run(db, plus(T0, 21))
    expect(sent).toEqual([{
      text: "That's today's fun used — enjoy the rest of the evening.",
      keys: [{ text: 'Done', data: `f-:${b.id}` }],
    }])
  })

  it('a focus block still gets the break text and no keys', async () => {
    const db = openDb(':memory:')
    startBlock(db, { side: 'work', lane: 'client' }, T0)
    const sent = await run(db, plus(T0, 21))
    expect(sent[0].text).toMatch(/^Block done/)
    expect(sent[0].keys).toBeUndefined()
  })
})

const mkApi = () => { const db = openDb(':memory:'); return { db, app: createApi(db) } }
const post = (app: ReturnType<typeof createApi>, path: string, body?: unknown) =>
  app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })

describe('api', () => {
  it('POST /api/fun/start: 201, 400 on bad minutes, 409 running / none left', async () => {
    const { db, app } = mkApi()
    for (const minutes of [0, 481, 1.5, 'x', undefined]) expect((await post(app, '/api/fun/start', { minutes })).status).toBe(400)
    const r = await post(app, '/api/fun/start', { minutes: 15 })
    expect(r.status).toBe(201)
    expect(await r.json()).toMatchObject({ side: 'life', lane: 'fun', plannedMin: 15 })
    expect((await post(app, '/api/fun/start', { minutes: 5 })).status).toBe(409)
    const now = Date.now()
    db.prepare('UPDATE blocks SET planned_min = 60, started_at = ?, ended_at = ?, completed = 1').run(new Date(now - 60 * 60_000).toISOString(), new Date(now).toISOString())
    const none = await post(app, '/api/fun/start', { minutes: 5 })
    expect(none.status).toBe(409)
    expect((await none.json()).error).toBe('No fun minutes left today')
  })

  it('/api/today life carries fun {allowance, used, left, running}; work does not', async () => {
    const { app } = mkApi()
    expect((await (await app.request('/api/today?side=life')).json()).fun).toEqual({ allowance: 60, used: 0, left: 60, running: null })
    await post(app, '/api/fun/start', { minutes: 15 })
    const j = await (await app.request('/api/today?side=life')).json()
    expect(j.fun).toMatchObject({ allowance: 60, left: 60, running: { lane: 'fun', plannedMin: 15 } })
    expect((await (await app.request('/api/today?side=work')).json()).fun).toBeUndefined()
  })

  it('fun_min_day setting: default, validated 5-480', async () => {
    const { app } = mkApi()
    expect((await (await app.request('/api/settings')).json()).fun_min_day).toBe('60')
    const put = (v: unknown) => app.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fun_min_day: v }) })
    for (const v of ['4', '481', '1.5', 'x']) expect((await put(v)).status).toBe(400)
    expect((await put('90')).status).toBe(200)
    expect((await (await app.request('/api/settings')).json()).fun_min_day).toBe('90')
  })

  it('GET /api/week sums Mon..today London, not earlier weeks', async () => {
    const { db, app } = mkApi()
    const ins = (lane: string, side: string, start: string, min: number) =>
      db.prepare('INSERT INTO blocks (side, lane, planned_min, started_at, ended_at, completed, notified) VALUES (?, ?, ?, ?, ?, 1, 1)')
        .run(side, lane, min, start, plus(start, min))
    const now = new Date()
    const today = localDay(now.toISOString())
    const iso = (d: string) => `${d}T08:00:00.000Z`
    const monday = (() => { const x = new Date(`${today}T00:00:00Z`); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10) })()
    const lastSunday = (() => { const x = new Date(`${monday}T00:00:00Z`); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10) })()
    ins('client', 'work', iso(monday), 20)
    ins('own', 'work', iso(monday), 10)
    ins('fun', 'life', iso(monday), 30)
    ins('fun', 'life', iso(lastSunday), 45) // previous week: excluded
    expect(await (await app.request('/api/week')).json()).toEqual({ client: 20, own: 10, life: 0, fun: 30 })
  })
})

describe('weekData', () => {
  it('minutes include fun', () => {
    const store = createStore(openDb(':memory:'))
    const f = startFun(store.db, 25, T0)
    stopBlock(store.db, f.id, plus(T0, 25), true)
    expect(weekData(store, plus(T0, 60)).minutes).toMatchObject({ fun: 25, life: 0 })
  })
})

describe('bot', () => {
  const CHAT = 4242
  let uid = 9000
  const setup = () => {
    const store = createStore(openDb(':memory:'))
    const bot = createBot('123:TEST', CHAT, { store, ai: fakeAi(), transcribe: async () => '', fetchFile: async () => Buffer.from([1]) })
    bot.botInfo = { id: 1, is_bot: true, first_name: 'Hub', username: 'hub_bot', can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false, has_topics_enabled: false, allows_users_to_create_topics: false, can_manage_bots: false, supports_join_request_queries: false } as any
    const calls: { method: string; payload: any }[] = []
    bot.api.config.use(async (_p, method, payload) => {
      calls.push({ method, payload })
      return { ok: true, result: { message_id: 1, date: 0, chat: { id: CHAT, type: 'private' }, text: '' } } as any
    })
    const cmd = (text: string) => bot.handleUpdate({
      update_id: uid++,
      message: { message_id: uid, date: 0, chat: { id: CHAT, type: 'private' }, from: { id: CHAT, is_bot: false, first_name: 'J' }, text, entities: [{ type: 'bot_command', offset: 0, length: text.split(' ')[0].length }] },
    } as any)
    const tap = (data: string) => bot.handleUpdate({
      update_id: uid++,
      callback_query: { id: 'cb', from: { id: CHAT, is_bot: false, first_name: 'J' }, chat_instance: 'ci', data, message: { message_id: 7, date: 0, chat: { id: CHAT, type: 'private' }, text: 'x' } },
    } as any)
    const last = () => calls.filter((c) => c.method === 'sendMessage').at(-1)?.payload.text as string
    return { store, cmd, tap, last }
  }

  it('/fun starts all that is left; /fun 15 starts 15; a second is refused', async () => {
    const t = setup()
    await t.cmd('/fun 15')
    expect(t.last()).toMatch(/^Fun on: 15 min, ends \d\d:\d\d\.$/)
    await t.cmd('/fun')
    expect(t.last()).toBe('A fun session is already running')
  })

  it('/fun with no minutes uses everything left', async () => {
    const t = setup()
    await t.cmd('/fun')
    expect(t.last()).toMatch(/^Fun on: 60 min, ends/)
  })

  it('/fun with nonsense minutes prints usage and starts nothing', async () => {
    const t = setup()
    await t.cmd('/fun abc')
    expect(t.last()).toBe('Usage: /fun [minutes]')
    expect(t.store.db.prepare('SELECT COUNT(*) AS n FROM blocks').get()).toEqual({ n: 0 })
  })

  it('f+ adds 10 min; f- changes nothing', async () => {
    const t = setup()
    await t.tap('f+:1')
    expect(t.last()).toMatch(/^\+10 min — ends \d\d:\d\d\.$/)
    const before = t.store.db.prepare('SELECT COUNT(*) AS n FROM blocks').get()
    await t.tap('f-:1')
    expect(t.last()).toMatch(/^Done\. \d+ min left today\.$/)
    expect(t.store.db.prepare('SELECT COUNT(*) AS n FROM blocks').get()).toEqual(before)
  })

  it('f+ while a fun block is still running is refused', async () => {
    const t = setup()
    t.store.setSetting('fun_min_day', '5')
    await t.tap('f+:1') // 5 min block starts
    await t.tap('f+:1') // block still running
    expect(t.last()).toBe('A fun session is already running')
  })

  it("f+ from an earlier day's message starts nothing", async () => {
    const t = setup()
    const b = startFun(t.store.db, 15, '2020-01-01T12:00:00.000Z')
    stopBlock(t.store.db, b.id, '2020-01-01T12:15:00.000Z', true)
    await t.tap(`f+:${b.id}`)
    expect(t.last()).toBe('That button is from an earlier day. Send /fun to start a new session.')
    expect(t.store.db.prepare('SELECT COUNT(*) AS n FROM blocks').get()).toEqual({ n: 1 })
  })
})

describe('fun is not work', () => {
  it('a finished fun session does not keep the streak alive', async () => {
    const { streak } = await import('../src/day.js')
    const db = openDb(':memory:')
    const b = startFun(db, 15, T0)
    stopBlock(db, b.id, plus(T0, 15), true)
    expect(streak(db, DAY).days).toBe(0)
  })

  it('a fun session does not stop the "nothing started" nudge', async () => {
    const { sendNudge } = await import('../src/focus.js')
    const db = openDb(':memory:')
    const store = createStore(db)
    store.addTask({ title: 'x', side: 'work', lane: 'client', estMinutes: null, firstStep: null } as any)
    startFun(db, 15, '2026-10-29T09:00:00.000Z')
    const sent: string[] = []
    await sendNudge(store, '2026-10-29T10:30:00.000Z', async (t: string) => { sent.push(t); return 1 })
    expect(sent.some((t) => t.startsWith('Nothing started'))).toBe(true)
  })
})
