import { readFileSync } from 'node:fs'
import { addTurn } from '../src/turns.js'
import { describe, it, expect, afterEach } from 'vitest'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocket } from 'ws'
import { createLaptop, LINK_PATH } from '../src/laptop.js'
import { openDb } from '../src/db.js'
import { saveRoutine, getRoutine, deleteRoutine, type Step } from '../src/routines.js'
import { grantable, askScope, allowedBy, saveRule, recordAsk, askById, fresh, setAllowAll, listAllow, deleteRule, allowFromAsk, EXPIRED, logPress } from '../src/laptopAllow.js'
import { createApi } from '../src/api.js'
import { createClaudeCliAi } from '../src/ai.js'
import { ingestText } from '../src/ingest.js'
import { createStore } from '../src/store.js'
import { CHAT, httpBot, ok } from './bot-http.js'

const NOW = '2026-12-17T09:00:30.000Z'
const NOWMS = Date.parse(NOW)
const TEAMS = 'ms-teams.exe'
const sendStep: Step = { tool: 'click', front: TEAMS, window: 'Teams', el: { name: 'Send', type: 'Button', nth: 0, count: 1 } }
const cleanup: (() => unknown)[] = []
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f() })
const until = async (ok: () => boolean) => { for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); expect(ok()).toBe(true) }

// A hub + fake laptop. A click on `name` asks for a yes (with process and word, as the new laptop program does) until a token comes.
async function rig(o: { name?: string; process?: string | null; word?: string | null; elements?: () => string[]; browser?: boolean | null; window?: string; steps?: Step[]; keyWord?: string | null; host?: boolean; dropToken?: boolean; tokenReply?: 'fail' | 'die' | 'money'; money?: boolean; cmdMs?: number; failCmd?: string; free?: string[]; front?: string | null; types?: string[]; keyFree?: boolean; where?: ((cmd: string) => { process?: string; window?: string }) | null; snapWindow?: () => string; run?: (args: string[], h: any) => Promise<string> } = {}) {
  let h!: ReturnType<typeof createLaptop>
  const db = openDb(':memory:')
  const told: { text: string; keys?: { text: string; data: string }[] }[] = []
  h = createLaptop({ key: () => 'k', peerLocal: () => true, port: 1, run: async (args: string[]) => (o.run ? o.run(args, h) : ''), settleMs: 0, waitMs: 0, db, now: () => NOWMS, ...(o.cmdMs ? { cmdMs: o.cmdMs } : {}), tell: (text, keys) => told.push({ text, keys }) })
  const server: Server = createServer()
  h.attach(server)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const got: any[] = []
  const pressed: string[] = []
  const ws = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}${LINK_PATH}`, { headers: { Authorization: 'Bearer k' } })
  const name = o.name ?? 'Send'
  ws.on('message', (raw) => {
    const c = JSON.parse(String(raw))
    got.push(c)
    const here = () => (o.where === null ? {} : o.where ? o.where(c.cmd) : { process: o.front ?? o.process ?? TEAMS, window: 'Teams' }) // where the action ran, as the laptop now says (R10-1)
    let a: any = { ok: true, result: {} }
    if (c.cmd === 'snapshot') a = { ok: true, result: { window: o.snapWindow?.() ?? 'Teams', windows: ['Teams'], ...(o.front === null ? {} : { process: o.front ?? o.process ?? TEAMS }), elements: (o.elements?.() ?? [name]).map((n, i) => ({ el: i + 1, name: n, type: o.types?.[i] ?? 'Button', rect: [0, 0, 1, 1], password: false })) } }
    else if (o.failCmd && c.cmd === o.failCmd) a = { ok: false, error: 'failed' }
    else if (c.cmd === 'scroll') a = { ok: true, result: here() }
    else if (c.cmd === 'click' || c.cmd === 'key' || c.cmd === 'type') {
      const n = (o.elements?.() ?? [name])[(c.args.el ?? 1) - 1]
      const word = c.cmd === 'click' ? (o.word === null ? undefined : o.word ?? n.toLowerCase()) : o.keyWord ?? undefined // the new laptop sends no word for key/type
      if (o.keyFree && c.cmd === 'key') { pressed.push(`key:${c.args.keys}`); a = { ok: true, result: here() } }
      else if (o.free?.includes(n) && c.cmd === 'click') { pressed.push(n); a = { ok: true, result: here() } }
      else if (o.money && c.cmd === 'click') a = { ok: false, error: 'money_final', window: 'Tide', word: 'tide' }
      else if (!c.token) a = { ok: false, error: 'needs_confirm', element: n, window: o.window ?? 'Teams', ...(o.process === null ? {} : { process: o.process ?? TEAMS }), ...(word === undefined ? {} : { word }), ...(o.browser === null ? {} : { browser: o.browser ?? false }), ...(o.host ? { host: true } : {}) }
      else if (o.dropToken) return // the laptop never answers the press
      else if (o.tokenReply === 'die') { ws.terminate(); return } // the link drops mid-press
      else if (o.tokenReply === 'fail') a = { ok: false, error: 'failed' }
      else if (o.tokenReply === 'money') a = { ok: false, error: 'money_final', window: 'Tide', word: 'tide' }
      else { pressed.push(`${c.cmd === 'click' ? '' : c.cmd + ':'}${n}`); a = { ok: true, result: here() } }
    }
    ws.send(JSON.stringify({ id: c.id, ...(c.cmd.startsWith('job_') ? { ok: true, result: {} } : a) }))
  })
  await new Promise<void>((res, rej) => { ws.on('open', () => res()); ws.on('error', rej) })
  await until(() => h.online())
  cleanup.push(() => { h.close(); ws.terminate(); server.closeAllConnections(); server.close() })
  const routine = saveRoutine(db, { name: 'mail', steps: (o.steps ?? [{ tool: 'click', front: o.process ?? TEAMS, el: { name, type: 'Button', nth: 0, count: 1 } }]).map((st) => (st.front && !st.window ? { ...st, window: 'Teams' } : st)), plan: null, sourceWords: 'x' }, NOW)
  return { h, db, told, got, pressed, routine, ws }
}
const ask = (db: any, over: object = {}) => askById(db, recordAsk(db, { routineId: null, app: TEAMS, word: 'send', element: 'Send', window: 'Teams', browser: false, ...over }, NOW))!

const newest = (db: any, ms: number) => { const r = db.prepare('SELECT id FROM laptop_asks ORDER BY id DESC LIMIT 1').get(); return r ? fresh(askById(db, r.id), ms) : null }
describe('allowedBy: the rule matrix', () => {
  it('G1: each kind matches only its own scope', () => {
    const db = openDb(':memory:')
    const r = saveRoutine(db, { name: 'mail', steps: [sendStep], plan: null, sourceWords: 'x' }, NOW)
    saveRule(db, 'routine', ask(db, { routineId: r.id }), NOW)
    const q = { routineId: r.id, app: TEAMS, word: 'send', element: 'Send' }
    expect(allowedBy(db, q)).toMatchObject({ kind: 'routine' })
    expect(allowedBy(db, { ...q, routineId: null })).toBeNull() // another job
    expect(allowedBy(db, { ...q, routineId: r.id + 1 })).toBeNull() // another routine
    expect(allowedBy(db, { ...q, app: 'outlook.exe' })).toBeNull() // another app
    expect(allowedBy(db, { ...q, word: 'post' })).toBeNull() // another button
    saveRule(db, 'button', ask(db), NOW)
    expect(allowedBy(db, { ...q, routineId: null })).toMatchObject({ kind: 'button' })
    expect(allowedBy(db, { ...q, routineId: null, word: 'post' })).toBeNull()
    saveRule(db, 'app', ask(db), NOW)
    expect(allowedBy(db, { ...q, routineId: null, word: 'post', element: 'Post' })).toMatchObject({ kind: 'app' })
    expect(allowedBy(db, { ...q, routineId: null, app: 'outlook.exe' })).toBeNull()
  })
  it('G2: no app name or no word never matches, not even allow-all', () => {
    const db = openDb(':memory:')
    saveRule(db, 'app', ask(db), NOW); setAllowAll(db, true)
    expect(allowedBy(db, { routineId: null, app: null, word: 'send', element: 'Send' })).toBeNull()
    expect(allowedBy(db, { routineId: null, app: '', word: 'send', element: 'Send' })).toBeNull()
    expect(allowedBy(db, { routineId: null, app: TEAMS, word: null, element: 'OK' })).toBeNull()
    expect(allowedBy(db, { routineId: null, app: 'x.exe', word: 'send', element: 'Send' })).toBe('all')
  })
  it('G0: delete and remove never match, with a rule or allow-all', () => {
    const db = openDb(':memory:')
    saveRule(db, 'app', ask(db), NOW); setAllowAll(db, true)
    for (const [word, element] of [['delete', 'Delete'], ['remove', 'Remove'], ['send', 'Delete draft and send'], ['confirm', 'Remove from list']]) expect(allowedBy(db, { routineId: null, app: TEAMS, word, element })).toBeNull()
    expect(saveRule(db, 'button', ask(db, { word: 'delete', element: 'Delete' }), NOW)).toBeNull() // never even saved
  })
  it('G0: an app rule for a browser cannot be saved; routine and button rules can', () => {
    const db = openDb(':memory:')
    const r = saveRoutine(db, { name: 'mail', steps: [sendStep], plan: null, sourceWords: 'x' }, NOW)
    expect(saveRule(db, 'app', ask(db, { app: 'chrome.exe', browser: true }), NOW)).toBeNull()
    expect(saveRule(db, 'button', ask(db, { app: 'chrome.exe', browser: true }), NOW)?.dup).toBe(false)
    expect(saveRule(db, 'routine', ask(db, { app: 'chrome.exe', browser: true, routineId: r.id }), NOW)?.dup).toBe(false)
  })
  it('a duplicate tap inserts nothing', () => {
    const db = openDb(':memory:')
    const a = ask(db)
    expect(saveRule(db, 'button', a, NOW)!.dup).toBe(false)
    expect(saveRule(db, 'button', a, NOW)!.dup).toBe(true)
    expect(listAllow(db).rules).toHaveLength(1)
    expect(allowFromAsk(db, 'button', a.id, () => NOWMS)).toBe('Already allowed.')
  })
  it('an unknown or old ask is expired and saves nothing', () => {
    const db = openDb(':memory:')
    const a = ask(db)
    expect(allowFromAsk(db, 'button', 999, () => NOWMS)).toBe(EXPIRED)
    expect(allowFromAsk(db, 'button', a.id, () => NOWMS + 31 * 60_000)).toBe(EXPIRED)
    expect(listAllow(db).rules).toHaveLength(0)
    expect(newest(db, NOWMS + 31 * 60_000)).toBeNull()
  })
  it('G7: the log keeps 20 rows and counts uses', () => {
    const db = openDb(':memory:')
    const rule = saveRule(db, 'button', ask(db), NOW)!.rule
    for (let i = 0; i < 25; i++) logPress(db, rule, { routineId: null, routine: null, app: TEAMS, element: 'Send' }, NOW)
    expect(listAllow(db).recent).toHaveLength(20)
    expect(listAllow(db).rules[0].uses).toBe(25)
  })
})

describe('a scheduled routine', () => {
  it('G4/G7: asks, then a rule presses it with one Telegram line, then a delete asks again', async () => {
    const t = await rig()
    await t.h.tick(NOW) // not due: nothing
    const { setSchedule } = await import('../src/routines.js')
    setSchedule(t.db, 'mail', { days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], time: '09:00' }, '2026-12-16T09:00:00.000Z')
    await t.h.tick(NOW)
    expect(t.pressed).toEqual([])
    const stop = t.told.at(-1)!
    expect(stop.text).toContain('stopped for your yes')
    expect(stop.keys!.map((k) => k.text)).toEqual(['Allow in mail', 'Allow Send in Teams', 'Allow all in Teams'])
    expect(stop.keys!.map((k) => k.data.split(':').slice(0, 2).join(':'))).toEqual(['allow:routine', 'allow:button', 'allow:app'])
    // G5: the tap saves the rule and sends no laptop command
    const before = t.got.length
    const reply = allowFromAsk(t.db, 'button', Number(stop.keys![1].data.split(':')[2]), () => NOWMS)
    expect(reply).toBe('Saved. Your routines will press Send in Teams without asking. Only recorded routines press allowed buttons, and only when every step before ran as recorded. Remove it on the Hub laptop page.')
    expect(t.got.length).toBe(before)
    // next run presses by itself, tells once, logs once
    t.told.length = 0
    setSchedule(t.db, 'mail', { days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], time: '09:00' }, '2026-12-16T09:00:00.000Z')
    await t.h.tick(NOW)
    expect(t.pressed).toEqual(['Send'])
    expect(t.told.map((x) => x.text)).toEqual(['Pressed Send in Teams for mail (allowed: Send in Teams).'])
    const a = listAllow(t.db)
    expect(a.recent).toHaveLength(1); expect(a.rules[0].uses).toBe(1)
    // delete the rule: the run after that stops and asks again
    deleteRule(t.db, a.rules[0].id)
    t.told.length = 0
    setSchedule(t.db, 'mail', { days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], time: '09:00' }, '2026-12-16T09:00:00.000Z')
    await t.h.tick(NOW)
    expect(t.pressed).toEqual(['Send'])
    expect(t.told.at(-1)!.text).toContain('stopped for your yes')
  })
  it('an old laptop program (no app name): asks as before, no buttons, even with allow-all', async () => {
    const t = await rig({ process: null, word: null })
    setAllowAll(t.db, true)
    const { setSchedule } = await import('../src/routines.js')
    setSchedule(t.db, 'mail', { days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], time: '09:00' }, '2026-12-16T09:00:00.000Z')
    await t.h.tick(NOW)
    expect(t.pressed).toEqual([])
    expect(t.told.at(-1)!.keys).toBeUndefined()
  })
  it('allow-all presses Send but never Delete', async () => {
    const t = await rig({ name: 'Send' })
    setAllowAll(t.db, true)
    const { setSchedule } = await import('../src/routines.js')
    setSchedule(t.db, 'mail', { days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], time: '09:00' }, '2026-12-16T09:00:00.000Z')
    await t.h.tick(NOW)
    expect(t.pressed).toEqual(['Send'])
    expect(t.told.at(-1)!.text).toBe('Pressed Send in Teams for mail (Allow everything is on).')
    const d = await rig({ name: 'Delete' })
    setAllowAll(d.db, true)
    setSchedule(d.db, 'mail', { days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], time: '09:00' }, '2026-12-16T09:00:00.000Z')
    await d.h.tick(NOW)
    expect(d.pressed).toEqual([])
  })
  it('a browser stop shows no all-in-app button', async () => {
    const t = await rig({ process: 'chrome.exe', browser: true })
    const { setSchedule } = await import('../src/routines.js')
    setSchedule(t.db, 'mail', { days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], time: '09:00' }, '2026-12-16T09:00:00.000Z')
    await t.h.tick(NOW)
    expect(t.told.at(-1)!.keys!.map((k) => k.text)).toEqual(['Allow in mail', 'Allow Send in Chrome'])
  })
  it('a routine rule stops matching when the routine is replaced, and goes with a delete', async () => {
    const t = await rig()
    saveRule(t.db, 'routine', ask(t.db, { routineId: t.routine.id }), NOW)
    saveRoutine(t.db, { name: 'mail', steps: [sendStep], plan: null, sourceWords: 'y' }, NOW) // new row id
    expect(listAllow(t.db).rules[0].routine).toBe('(routine replaced)')
    const now = getRoutine(t.db, 'mail')!
    expect(allowedBy(t.db, { routineId: now.id, app: TEAMS, word: 'send', element: 'Send' })).toBeNull()
    saveRule(t.db, 'routine', ask(t.db, { routineId: now.id }), NOW)
    deleteRoutine(t.db, 'mail')
    expect(listAllow(t.db).rules.filter((r) => r.routine === 'mail')).toHaveLength(0)
  })
})

describe('the Telegram button', () => {
  it('G5: a tap from the owner saves the rule; another chat is ignored; an old id is expired', async () => {
    const t = httpBot(() => ok())
    const a = askById(t.store.db, recordAsk(t.store.db, { routineId: null, app: TEAMS, word: 'send', element: 'Send', window: 'Teams', browser: false }, new Date().toISOString()))!
    const tap = (data: string, from = CHAT) => t.bot.handleUpdate({ update_id: 1, callback_query: { id: 'q', from: { id: from, is_bot: false, first_name: 'J' }, chat_instance: 'c', data, message: { message_id: 5, date: 0, chat: { id: from, type: 'private' }, text: '' } } } as never)
    const sent = () => t.http.filter((h) => h.method === 'sendMessage').map((h) => h.payload.text)
    await tap(`allow:button:${a.id}`, CHAT + 1)
    expect(sent()).toEqual([]); expect(listAllow(t.store.db).rules).toHaveLength(0)
    await tap(`allow:button:${a.id}`)
    expect(sent().at(-1)).toContain('Saved. Your routines will press Send in Teams without asking. Only recorded routines press allowed buttons, and only when every step before ran as recorded.')
    expect(listAllow(t.store.db).rules).toHaveLength(1)
    await tap('allow:button:999')
    expect(sent().at(-1)).toBe(EXPIRED)
  })
})

describe('the Hub API', () => {
  const owner = { 'tailscale-user-login': 'owner', 'x-forwarded-for': '100.1.1.1' }
  const json = { 'content-type': 'application/json' }
  it('is owner only; the switch and delete work; bad input is refused', async () => {
    const db = openDb(':memory:')
    const rule = saveRule(db, 'button', ask(db), NOW)!.rule
    const api = createApi(db, { rootPeer: () => true, stackCallers: { login: 'owner', ips: ['100.1.1.1'] } } as any)
    const post = (b: unknown) => api.request('/api/laptop/allow/all', { method: 'POST', headers: { ...owner, 'content-type': 'application/json' }, body: JSON.stringify(b) })
    expect((await api.request('/api/laptop/allow')).status).toBe(403)
    expect((await api.request('/api/laptop/allow/all', { method: 'POST', headers: json, body: '{"on":true}' })).status).toBe(403)
    expect((await api.request(`/api/laptop/allow/${rule.id}`, { method: 'DELETE', headers: json })).status).toBe(403)
    expect((await post({ on: 'yes' })).status).toBe(400)
    expect((await post({ on: true })).status).toBe(200)
    const got = await (await api.request('/api/laptop/allow', { headers: owner })).json() as any
    expect(got.all).toBe(true); expect(got.telegram).toBe(false); expect(got.rules).toHaveLength(1); expect(got.rules[0]).toMatchObject({ id: rule.id, kind: 'button', routine: null, app: TEAMS, appName: 'Teams', word: 'send' })
    expect((await api.request('/api/laptop/allow/999', { method: 'DELETE', headers: { ...owner, ...json } })).status).toBe(404)
    expect(await (await api.request(`/api/laptop/allow/${rule.id}`, { method: 'DELETE', headers: { ...owner, ...json } })).json()).toEqual({ ok: true })
    expect(listAllow(db).rules).toHaveLength(0)
  })
})

describe('a live "yes, allow this from now on"', () => {
  it('presses first, then one yes/no question saves the routine rule', async () => {
    const t = await rig()
    const asked: string[] = []
    const line = await t.h.runRoutine!('mail', async (q) => { asked.push(q); return asked.length === 1 ? 'allow' : true })
    expect(t.pressed).toEqual(['Send'])
    expect(asked[1]).toBe('Allow Send in Teams for mail from now on? Yes or no?')
    expect(line).toContain('Saved. Your mail routine will press Send in Teams without asking. Only recorded routines press allowed buttons, and only when every step before ran as recorded.')
    expect(listAllow(t.db).rules).toMatchObject([{ kind: 'routine', app: TEAMS, word: 'send' }])
  })
  it('a no to the scope question: pressed, nothing saved, "Not saved."', async () => {
    const t = await rig()
    let n = 0
    const line = await t.h.runRoutine!('mail', async () => ++n === 1 ? 'allow' : false)
    expect(t.pressed).toEqual(['Send'])
    expect(line).toContain('Not saved.')
    expect(listAllow(t.db).rules).toHaveLength(0)
  })
  it('a plain yes presses and asks nothing; a no presses nothing and saves nothing', async () => {
    const t = await rig()
    const asked: string[] = []
    await t.h.runRoutine!('mail', async () => true, async (q) => { asked.push(q); return 'every time' })
    expect(t.pressed).toEqual(['Send']); expect(asked).toEqual([])
    const n = await rig()
    await n.h.runRoutine!('mail', async () => false, async () => 'every time')
    expect(n.pressed).toEqual([]); expect(listAllow(n.db).rules).toHaveLength(0)
  })
  it('a browser is never offered "everything" by the live question', async () => {
    const t = await rig({ process: 'chrome.exe', browser: true })
    const asked: string[] = []
    await t.h.runRoutine!('mail', async (q) => { asked.push(q); return asked.length === 1 ? 'allow' : true })
    expect(asked[1]).toBe('Allow Send in Chrome for mail from now on? Yes or no?')
    expect(listAllow(t.db).rules.map((r) => r.kind)).toEqual(['routine'])
  })
})

const EVERY = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
const schedule = async (t: Awaited<ReturnType<typeof rig>>, name = 'mail') => {
  const { setSchedule } = await import('../src/routines.js')
  setSchedule(t.db, name, { days: [...EVERY], time: '09:00' }, '2026-12-16T09:00:00.000Z')
}
const tokenOf = (args: string[]) => (JSON.parse(readFileSync(args[args.indexOf('--mcp-config') + 1], 'utf8')).mcpServers.laptop.headers.Authorization as string).slice(7)
const mcp = (h: any, token: string, name: string, args: object) => h.app.request('/mcp/laptop', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })

describe('fix round 1', () => {
  it('F1: a key or typing stop is never pressed by a rule or allow-all, even when the element is named Send and the laptop sends a word', async () => {
    for (const tool of ['key', 'type'] as const) {
      const t = await rig({ name: 'Send', keyWord: 'send', steps: [tool === 'key' ? { tool: 'key', keys: 'enter' } : { tool: 'type', text: 'hi' }] })
      saveRule(t.db, 'app', ask(t.db), NOW); setAllowAll(t.db, true)
      await schedule(t); await t.h.tick(NOW)
      expect(t.pressed).toEqual([])
      expect(t.told.at(-1)!.text).toContain('stopped for your yes')
      expect(t.told.at(-1)!.keys?.map((k) => k.text) ?? []).toEqual([]) // a keyboard ask can never be granted
    }
  })
  it('F2: only the allow list can be granted; a destructive element or window name never can', async () => {
    expect(grantable('send', 'Send', 'Teams')).toBe(true)
    for (const [w, e, win] of [['delete', 'Delete', 'x'], ['confirm', 'Confirm', 'x'], ['ok', 'OK', 'x'], ['send', 'Send to bin', 'x'], ['send', 'Send', 'Delete draft?'], ['send', 'Empty Recycle Bin send', 'x'], ['send', 'Send', 'Discard changes'], ['send', 'Send', 'Cancel subscription'], ['send', 'Stop sending', 'x'], ['submit', 'Submit', 'Confirm account deletion'], ['send', 'Send', 'Removal of access'], ['send', 'Send', 'Clearing history'], ['send', 'Send', 'Erase all data'], ['post', 'Post', 'Unsubscribed'], ['send', 'Send', 'Terminate session'], ['send', 'Send', 'Format disk']] as const) expect(grantable(w, e, win), `${w}/${e}/${win}`).toBe(false)
    // the full name is checked even when the stored copy is cut to 40 characters
    const db = openDb(':memory:')
    const long = `Send ${'a'.repeat(60)} and delete`
    expect(askById(db, recordAsk(db, { routineId: null, app: TEAMS, word: 'send', element: long, window: 'Teams', browser: false }, NOW))!.grantable).toBe(false)
    const t = await rig({ window: 'Delete draft?' })
    saveRule(t.db, 'app', ask(t.db), NOW); setAllowAll(t.db, true)
    await schedule(t); await t.h.tick(NOW)
    expect(t.pressed).toEqual([])
    const saved = (d: any, k: any, a: any) => saveRule(d, k, a, NOW)
    expect(saved(db, 'button', ask(db, { element: 'Send', window: 'Delete draft?' }))).toBeNull()
  })
  it('F4: Vivaldi, or a laptop that sends no browser flag, is a browser: no app button, no app rule', async () => {
    for (const o of [{ process: 'vivaldi.exe', browser: true }, { process: 'vivaldi.exe', browser: null }] as const) {
      const t = await rig(o)
      await schedule(t); await t.h.tick(NOW)
      expect(t.told.at(-1)!.keys!.map((k) => k.data.split(':')[1])).toEqual(['routine', 'button'])
    }
    const db = openDb(':memory:')
    expect(saveRule(db, 'app', ask(db, { app: 'vivaldi.exe', browser: true }), NOW)).toBeNull()
  })
  it('F5: a stop at an ungrantable button offers no buttons, not an older ask from the same routine', async () => {
    const t = await rig({ word: null })
    ask(t.db, { routineId: t.routine.id }) // an earlier, fresh, grantable ask
    await schedule(t); await t.h.tick(NOW)
    expect(t.told.at(-1)!.text).toContain('stopped for your yes')
    expect(t.told.at(-1)!.keys).toBeUndefined()
  })
  it('F5: a press by a rule records no ask', async () => {
    const t = await rig()
    saveRule(t.db, 'button', ask(t.db), NOW)
    const before = (t.db.prepare('SELECT COUNT(*) n FROM laptop_asks').get() as any).n
    await schedule(t); await t.h.tick(NOW)
    expect(t.pressed).toEqual(['Send'])
    expect((t.db.prepare('SELECT COUNT(*) n FROM laptop_asks').get() as any).n).toBe(before)
  })
  it('F6: after a stop at Delete, a covered Send in the same job is not pressed', async () => {
    const run = async (args: string[], h: any) => { const tk = tokenOf(args); await mcp(h, tk, 'click', { el: 1 }); await mcp(h, tk, 'click', { el: 2 }); return JSON.stringify({ type: 'result', is_error: false, result: 'x' }) }
    const t = await rig({ elements: () => ['Delete', 'Send'], run })
    saveRoutine(t.db, { name: 'plan', steps: null, plan: ['clear it'], sourceWords: 'x' }, NOW)
    saveRule(t.db, 'app', ask(t.db), NOW)
    await schedule(t, 'plan'); await t.h.tick(NOW)
    expect(t.pressed).toEqual([])
    // R2-F6: the Send click never reached the laptop and left no ask row; "allow that" has only the Delete ask, which is not grantable
    expect(t.got.filter((c) => c.cmd === 'click').length).toBe(1)
    expect((t.db.prepare('SELECT COUNT(*) n FROM laptop_asks').get() as any).n).toBe(2) // the test's own setup ask + the Delete ask; none for Send
    expect(newest(t.db, NOWMS)).toMatchObject({ element: 'Delete', grantable: false })
    // control: with no Delete first, the rule does press Send
    const c = await rig({ elements: () => ['Send', 'Send'], steps: [{ tool: 'click', front: TEAMS, window: 'Teams', el: { name: 'Send', type: 'Button', nth: 0, count: 2 } }, { tool: 'click', front: TEAMS, window: 'Teams', el: { name: 'Send', type: 'Button', nth: 1, count: 2 } }] })
    saveRule(c.db, 'app', ask(c.db), NOW)
    await schedule(c, 'mail'); await c.h.tick(NOW)
    expect(c.pressed).toEqual(['Send', 'Send'])
  })
  it('P2: a rule saves only from a fresh, unused ask; a deleted rule does not revive it; a gone routine saves nothing', () => {
    const db = openDb(':memory:')
    const a = ask(db)
    expect(saveRule(db, 'button', a, NOW)!.dup).toBe(false)
    deleteRule(db, listAllow(db).rules[0].id)
    expect(saveRule(db, 'button', askById(db, a.id)!, NOW)).toBeNull() // single use
    expect(allowFromAsk(db, 'button', a.id, () => NOWMS)).toBe(EXPIRED)
    expect(listAllow(db).rules).toHaveLength(0)
    expect(saveRule(db, 'routine', ask(db, { routineId: 12345 }), NOW)).toBeNull() // no such routine
    const b = ask(db)
    expect(allowFromAsk(db, 'button', b.id, () => NOWMS + 31 * 60_000)).toBe(EXPIRED)
  })
  it('P2: the age is judged when the answer arrives, and a stopped job saves nothing', async () => {
    const db = openDb(':memory:')
    const a = ask(db)
    let t = NOWMS
    const reply = await askScope(db, a, () => t, async () => { t += 31 * 60_000; return true })
    expect(reply).toBe(EXPIRED); expect(listAllow(db).rules).toHaveLength(0) // 31 minutes old when the answer came
    const b = ask(db)
    expect(await askScope(db, b, () => NOWMS, async () => true, () => false)).toBe('Not saved.')
    expect(listAllow(db).rules).toHaveLength(0)
  })
  it('P2: the "Done" re-run carries the scope question (nameStack)', async () => {
    const db = openDb(':memory:')
    const store = createStore(db)
    const ai = createClaudeCliAi(async () => JSON.stringify({ type: 'result', structured_output: { actions: [] } }))
    const seen: unknown[] = []
    const laptop = { recent: () => ({ words: 'send it', actionsOff: true }), run: async (_m: string, _w: string, _c: unknown, _s: unknown, nameAsk: unknown) => { seen.push(nameAsk); return 'ok' } } as any
    const nameStack = async () => 'x'
    await ingestText(store, ai, 'Done', NOW, null, { source: 'talk', allowStack: true, confirmStack: async () => true, nameStack, afterActionsOff: true, laptop } as any)
    expect(seen).toEqual([nameStack])
  })
  it('P2: the chat key allow: is owner only', async () => {
    const db = openDb(':memory:')
    let called = 0
    const turnId = addTurn(db, { at: new Date().toISOString(), source: 'push', who: 'lily', text: 'Allow?', keys: [{ text: 'Allow', data: 'allow:button:1' }] })! // the button is on its turn: the owner rule is what refuses it
    const api = createApi(db, { chatKey: async () => { called++ }, rootPeer: () => true, stackCallers: { login: 'owner', ips: ['100.1.1.1'] } } as any)
    const r = await api.request('http://127.0.0.1/api/chat/key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ turnId, data: 'allow:button:1' }) })
    expect([r.status, called]).toEqual([403, 0])
  })
})

describe('fix round 3', () => {
  it('R3-A: only the WHOLE name send/post/reply/publish is grantable; partial names, submit/share and money/destructive windows ask', () => {
    for (const n of ['Send', ' send ', 'Post', 'Reply', 'Publish', 'Send.', '"Reply"']) expect(grantable(n.replace(/\W/g, '').toLowerCase(), n, 'Teams')).toBe(true)
    for (const [w, e, win] of [['submit', 'Submit', 'Teams'], ['share', 'Share', 'Teams'], ['send', 'Send money', 'Teams'], ['send', 'Send to bin', 'Teams'], ['send', 'Send now', 'Teams'], ['submit', 'Submit', 'Disable account'], ['submit', 'Submit', 'Submit payment'], ['send', 'Send', 'Send money to Sam'], ['send', 'Send', 'Checkout - Shop'], ['send', 'Send', 'Billing'], ['send', 'Send', 'Disable account'], ['send', 'Send', 'Suspend user']]) expect(grantable(w, e, win), `${e} in ${win}`).toBe(false)
  })
  it('R3-B: the standalone allow action is gone from the classifier', async () => {
    const ai = await import('../src/ai.js')
    expect(ai.UNDERSTAND_PROMPT).not.toContain('laptop_allow')
    expect((ai as any).ALLOW_WORDS).toBeUndefined()
  })
})

describe('fix round 4', () => {
  const DAYS = { days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], time: '09:00' } as any
  const due = async (t: Awaited<ReturnType<typeof rig>>) => { const { setSchedule } = await import('../src/routines.js'); setSchedule(t.db, 'mail', DAYS, '2026-12-16T09:00:00.000Z'); await t.h.tick(NOW) }
  it('R4-2: a currency sign or a symbol in the name is never grantable; plain symbols around the word are fine', () => {
    expect(grantable('send', 'Send £', 'Teams')).toBe(false)
    expect(grantable('send', '€ Send', 'Teams')).toBe(false)
    expect(grantable('send', 'Send', 'Close your account')).toBe(false)
    expect(grantable('send', 'Send', 'Closing the account')).toBe(false)
    expect(grantable('send', 'Send', 'Close account')).toBe(false)
    expect(grantable('send', 'Send!', 'Teams')).toBe(true)
    expect(grantable('send', '+ Send', 'Teams')).toBe(false) // \p{S}: no longer stripped, so the name is not exactly "send"
  })
  it('R4-3: applicationframehost.exe is never grantable and never offered', () => {
    const t = openDb(':memory:')
    const a = ask(t, { app: 'ApplicationFrameHost.exe' })
    expect(a.grantable).toBe(false)
    expect(saveRule(t, 'button', a, NOW)).toBeNull()
    expect(allowedBy(t, { routineId: null, app: 'applicationframehost.exe', word: 'send', element: 'Send', window: 'Mail' })).toBeNull()
    setAllowAll(t, true)
    expect(allowedBy(t, { routineId: null, app: 'applicationframehost.exe', word: 'send', element: 'Send', window: 'Mail' })).toBeNull()
  })
  it('R4-4: a rule press with no answer is logged as maybe, told as maybe, not counted, and presses no more', async () => {
    const t = await rig({ dropToken: true, cmdMs: 80 })
    saveRule(t.db, 'button', ask(t.db), NOW)
    await due(t)
    const said = t.told.map((x) => x.text)
    expect(said.some((x) => x.startsWith('Maybe pressed Send in Teams (the laptop did not confirm it) for mail (allowed: Send in Teams)'))).toBe(true)
    expect(said.some((x) => x.startsWith('Pressed '))).toBe(false)
    const a = listAllow(t.db)
    expect(a.recent).toHaveLength(1); expect(a.recent[0].label).toContain('maybe pressed')
    expect(a.rules[0].uses).toBe(0)
  })
  it('R4-6: the schedule reply no longer says you always press it', async () => {
    const src = (await import('node:fs')).readFileSync(new URL('../src/ingest.ts', import.meta.url), 'utf8')
    expect(src).toContain("tells you, unless you've allowed that button.")
    expect(src).not.toContain('tells you; you press it.')
  })
  it('R4-5: a written routine that got stuck after an allowed press is still partial, with the allow line', async () => {
    const run = async (args: string[], h: any) => { await mcp(h, tokenOf(args), 'click', { el: 1 }); throw new Error('boom') }
    const t = await rig({ run })
    saveRoutine(t.db, { name: 'plan', steps: null, plan: ['send it'], sourceWords: 'x' }, NOW)
    let n = 0
    const line = await t.h.runRoutine!('plan', async () => ++n === 1 ? 'allow' : true)
    expect(t.pressed).toEqual(['Send'])
    expect(line).toContain('I stopped at line 1.')
    expect(line).not.toContain('Done.')
    expect(line).toContain('Not saved.') // R8-4: a written routine can never use a rule, so nothing is saved
    expect(line).not.toContain('Saved. Your plan routine')
  })
})

describe('fix round 5', () => {
  const MAYBE = 'Maybe pressed Send in Teams. Check before you try again.'
  const rules = (t: Awaited<ReturnType<typeof rig>>) => { saveRule(t.db, 'button', ask(t.db), NOW); saveRule(t.db, 'button', ask(t.db, { word: 'reply', element: 'Reply' }), NOW) }
  const two = { elements: () => ['Send', 'Reply'], steps: [{ tool: 'click', front: TEAMS, window: 'Teams', el: { name: 'Send', type: 'Button', nth: 0, count: 1 } }, { tool: 'click', front: TEAMS, window: 'Teams', el: { name: 'Reply', type: 'Button', nth: 0, count: 1 } }] as Step[] }
  for (const [why, o] of [['failed', { tokenReply: 'fail' }], ['no answer', { dropToken: true, cmdMs: 80 }], ['link gone', { tokenReply: 'die' }]] as const) {
    it(`R5-2: a rule press that is not ok (${why}) ends a live run, said once as maybe, nothing later reaches the laptop`, async () => {
      const t = await rig({ ...two, ...o })
      rules(t)
      const line = await t.h.runRoutine!('mail', async () => true)
      expect(line).toBe(MAYBE)
      expect(t.got.filter((c) => c.cmd === 'click' && c.args.el === 2)).toEqual([]) // Reply never reached the laptop
      expect(listAllow(t.db).recent[0].label).toContain('maybe pressed')
    })
    it(`R5-2: ... and a scheduled run (${why}) says maybe once and presses nothing more`, async () => {
      const t = await rig({ ...two, ...o })
      rules(t)
      const { setSchedule } = await import('../src/routines.js')
      setSchedule(t.db, 'mail', { days: [...EVERY], time: '09:00' }, '2026-12-16T09:00:00.000Z')
      await t.h.tick(NOW)
      expect(t.told.filter((x) => x.text.startsWith('Maybe pressed Send in Teams'))).toHaveLength(1)
      expect(t.got.filter((c) => c.cmd === 'click' && c.args.el === 2)).toEqual([])
    })
  }
  it.each([
    ['a no', {}, async (): Promise<boolean> => false, 'friend said no. Stop and say so.'],
    ['a money stop', { money: true }, async (): Promise<boolean> => true, "That's a money page. Stop and tell friend to finish it himself."],
  ] as const)('R5-3: after %s the second action gets that stop\'s own text', async (_n, o, confirm, text) => {
    const texts: string[] = []
    const run = async (args: string[], h: any) => {
      for (let k = 0; k < 2; k++) texts.push(JSON.stringify(await (await mcp(h, tokenOf(args), 'click', { el: 1 })).json()))
      return ''
    }
    const t = await rig({ run, ...o })
    await t.h.run('do', 'send it', confirm)
    expect(texts[1]).toContain(text)
    expect(t.got.filter((c) => c.cmd === 'click')).toHaveLength(1)
  })
})

describe('fix round 6', () => {
  const clicks = (run?: (args: string[], h: any) => Promise<string>) => run ?? (async (args: string[], h: any) => { await mcp(h, tokenOf(args), 'click', { el: 1 }); return JSON.stringify({ type: 'result', is_error: false, result: 'x' }) })
  it('R6-1: a one-off job asks even with Allow everything on or a rule; a saved routine presses', async () => {
    const t = await rig({ run: clicks() })
    setAllowAll(t.db, true)
    saveRule(t.db, 'button', ask(t.db), NOW)
    const asked: string[] = []
    await t.h.run('do', 'send it', async (q) => { asked.push(q); return false })
    expect(asked).toHaveLength(1)
    expect(t.pressed).toEqual([])
    const r = await rig({})
    setAllowAll(r.db, true)
    const q2: string[] = []
    await r.h.runRoutine!('mail', async (q) => { q2.push(q); return false })
    expect(q2).toEqual([])
    expect(r.pressed).toEqual(['Send'])
  })
  it('R6-1: the live "allow" yes still saves, and the reply says routines only', async () => {
    const t = await rig({})
    const line = await t.h.runRoutine!('mail', async (q) => /^Click/.test(q) ? 'allow' : true)
    expect(line).toContain('Only recorded routines press allowed buttons, and only when every step before ran as recorded.')
  })
  it('R6-2: after any failed action in the run, a rule no longer presses; it pauses', async () => {
    const steps: Step[] = [{ tool: 'scroll', dir: 'down', front: TEAMS, window: 'Teams', el: { name: 'Send', type: 'Button', nth: 0, count: 1 } }, sendStep]
    const t = await rig({ failCmd: 'scroll', steps })
    setAllowAll(t.db, true)
    await schedule(t, 'mail'); await t.h.tick(NOW)
    expect(t.pressed).toEqual([])
    expect(t.got.filter((c) => c.cmd === 'click')).toEqual([]) // the run stops at the failed step
    // control: no failed action first, the same routine presses
    const c = await rig({ steps })
    setAllowAll(c.db, true)
    await schedule(c, 'mail'); await c.h.tick(NOW)
    expect(c.pressed).toEqual(['Send'])
  })
  for (const [why, o] of [['failed', { tokenReply: 'fail' }], ['no answer', { dropToken: true, cmdMs: 80 }]] as const) {
    it(`R6-3: a recorded routine keeps the maybe line (${why}), live and scheduled, with one Telegram line`, async () => {
      const t = await rig({ ...o })
      setAllowAll(t.db, true)
      expect(await t.h.runRoutine!('mail', async () => true)).toBe('Maybe pressed Send in Teams. Check before you try again.')
      const s = await rig({ ...o })
      setAllowAll(s.db, true)
      await schedule(s, 'mail'); await s.h.tick(NOW)
      expect(s.told.filter((x) => /Maybe pressed/.test(x.text))).toHaveLength(1)
      expect(s.told.filter((x) => /stopped at/.test(x.text))).toEqual([])
    })
  }
})

describe('fix round 7', () => {
  const clicks = (...els: number[]) => async (args: string[], h: any) => { for (const el of els) await mcp(h, tokenOf(args), 'click', { el }); return JSON.stringify({ type: 'result', is_error: false, result: 'x' }) }
  const stepOf = (name: string): Step => ({ tool: 'click', front: TEAMS, window: 'Teams', el: { name, type: 'Button', nth: 0, count: 1 } })
  it('R7-1: a written routine never uses rules, even with Allow everything', async () => {
    const t = await rig({ elements: () => ['Anna Smith', 'Send'], free: ['Anna Smith'], run: clicks(1, 2) })
    saveRoutine(t.db, { name: 'plan', steps: null, plan: ["open Anna Smith's chat", 'press send'], sourceWords: 'x' }, NOW)
    setAllowAll(t.db, true)
    await schedule(t, 'plan'); await t.h.tick(NOW)
    expect(t.pressed).not.toContain('Send')
    expect(t.told.at(-1)!.text).toContain('stopped for your yes')
  })
  it('R7-1: a recorded run where a name is missing and the model clicks another one asks at Send; a clean run presses', async () => {
    const steps = [stepOf('Anna Smith'), stepOf('Send')]
    const t = await rig({ elements: () => ['Anna Jones', 'Send'], free: ['Anna Jones'], steps, run: clicks(1) })
    setAllowAll(t.db, true)
    await schedule(t, 'mail'); await t.h.tick(NOW)
    expect(t.pressed).toEqual(['Anna Jones'])
    expect(t.told.at(-1)!.text).toContain('stopped for your yes')
    const c = await rig({ elements: () => ['Anna Smith', 'Send'], free: ['Anna Smith'], steps })
    setAllowAll(c.db, true)
    await schedule(c, 'mail'); await c.h.tick(NOW)
    expect(c.pressed).toEqual(['Anna Smith', 'Send'])
  })
  it('brain: a launch and a focus step before Send leave rules on (each click checks its own app)', async () => {
    const steps: Step[] = [{ tool: 'launch', app: 'Microsoft Teams' } as Step, { tool: 'focus_app', app: 'Teams' } as Step, stepOf('Send')]
    const c = await rig({ elements: () => ['Send'], steps })
    setAllowAll(c.db, true)
    await schedule(c, 'mail'); await c.h.tick(NOW)
    expect(c.pressed).toEqual(['Send'])
  })
  it('R7-2: only a known app gets the everything-in-app choice; a server-side grant for another app is refused', async () => {
    const t = await rig({ process: 'arc.exe' })
    await schedule(t, 'mail'); await t.h.tick(NOW)
    const keys = t.told.at(-1)!.keys!
    expect(keys.map((k) => k.text)).toEqual(['Allow in mail', 'Allow Send in Arc'])
    expect(allowFromAsk(t.db, 'app', Number(keys[0].data.split(':')[2]), () => NOWMS)).toBe('Not saved.')
    const k = await rig({ process: 'olk.exe' })
    await schedule(k, 'mail'); await k.h.tick(NOW)
    expect(k.told.at(-1)!.keys).toHaveLength(3)
  })
  it('R7-3: every allow reply in a run is said once (Submit, then Send)', async () => {
    const t = await rig({ elements: () => ['Submit', 'Send'], run: clicks(1, 2) })
    saveRoutine(t.db, { name: 'plan', steps: null, plan: ['x'], sourceWords: 'x' }, NOW)
    const line = await t.h.runRoutine!('plan', async () => 'allow')
    expect(line.split('Not saved.').length - 1).toBe(1) // both replies are "Not saved." (R8-4: a written routine can never use a rule), said once
    expect(line).not.toContain('Saved. Your plan routine')
  })
  it('R7-4: a money answer on a rule press takes the money path, not maybe', async () => {
    const t = await rig({ tokenReply: 'money' })
    setAllowAll(t.db, true)
    const line = await t.h.runRoutine!('mail', async () => true)
    expect(line).toContain("That's a payment or send step")
    expect(line).not.toContain('Maybe')
    expect(listAllow(t.db).recent).toHaveLength(0)
  })
  it('R7-5: a stop key while a rule press is in flight ends with the maybe line, once', async () => {
    const t = await rig({ dropToken: true })
    setAllowAll(t.db, true)
    const p = t.h.runRoutine!('mail', async () => true)
    await until(() => t.got.some((c) => c.cmd === 'click' && c.token))
    t.ws.send(JSON.stringify({ event: 'stopped' }))
    expect(await p).toBe('Maybe pressed Send in Teams. Check before you try again.')
    expect(listAllow(t.db).recent).toHaveLength(1)
    expect(listAllow(t.db).recent[0].label).toContain('maybe pressed')
  })
})

describe('fix round 8', () => {
  const press = async (t: Awaited<ReturnType<typeof rig>>) => { setAllowAll(t.db, true); await schedule(t, 'mail'); await t.h.tick(NOW) }
  const paused = (t: Awaited<ReturnType<typeof rig>>) => expect(t.told.at(-1)!.text).toContain('stopped for your yes')
  const st = (name: string, type: string, nth: number, count: number, front = TEAMS): Step => ({ tool: 'click', front, window: 'Teams', el: { name, type, nth, count } })
  it('R8-3: a role change (same name, other control type) asks at Send; the clean run presses', async () => {
    const steps = [st('Anna Smith', 'ListItem', 0, 1), st('Send', 'Button', 0, 1)]
    const t = await rig({ elements: () => ['Anna Smith', 'Send'], free: ['Anna Smith'], steps }) // the screen has a Button called Anna Smith
    await press(t)
    expect(t.pressed).toEqual(['Anna Smith']); paused(t)
    const c = await rig({ elements: () => ['Anna Smith', 'Send'], types: ['ListItem', 'Button'], free: ['Anna Smith'], steps })
    await press(c)
    expect(c.pressed).toEqual(['Anna Smith', 'Send'])
  })
  it('R8-3: a missing twin (recorded the 2nd of 2, only one is left) asks at Send', async () => {
    const t = await rig({ elements: () => ['Reply', 'Send'], free: ['Reply'], steps: [st('Reply', 'Button', 1, 2), st('Send', 'Button', 0, 1)] })
    await press(t)
    expect(t.pressed).toEqual(['Reply']); paused(t)
  })
  it('R8-3: a different app in front (Slack, recorded in Teams) asks at Send', async () => {
    const t = await rig({ front: 'slack.exe', process: 'slack.exe', steps: [st('Send', 'Button', 0, 1)] })
    await press(t)
    expect(t.pressed).toEqual([]); paused(t)
  })
  it('R8-3: the app the laptop names at the Send ask must equal the recorded one', async () => {
    const t = await rig({ process: 'slack.exe', front: TEAMS, window: 'Teams', steps: [st('Send', 'Button', 0, 1)] }) // front matched at the snapshot, then the ask comes from another app
    await press(t)
    expect(t.pressed).toEqual([]); paused(t)
  })
  it('R8-1/R8-2: an old recording (no app, no twin count) never presses by rule; a snapshot with no process neither', async () => {
    const old = await rig({ steps: [{ tool: 'click', el: { name: 'Send', type: 'Button', nth: 0 } }] })
    await press(old)
    expect(old.pressed).toEqual([]); paused(old)
    const none = await rig({ front: null })
    await press(none)
    expect(none.pressed).toEqual([]); paused(none)
  })
  it('R8-2: a type step on a loose match turns rules off for the rest of the run', async () => {
    const steps: Step[] = [{ tool: 'type', front: TEAMS, window: 'Teams', text: 'hi', el: { name: 'Body', type: 'Edit', nth: 0, count: 1 } }, st('Send', 'Button', 0, 1)]
    const t = await rig({ elements: () => ['Body', 'Send'], types: ['Button', 'Button'], steps }) // the Body is a Button now, not an Edit
    await press(t)
    paused(t)
  })
  it('R8-4: a written routine and a run with rules off get no allow buttons; a usable run does', async () => {
    const w = await rig({})
    saveRoutine(w.db, { name: 'plan', steps: null, plan: ['x'], sourceWords: 'x' }, NOW)
    const { setSchedule } = await import('../src/routines.js')
    setSchedule(w.db, 'plan', { days: [...EVERY], time: '09:00' }, '2026-12-16T09:00:00.000Z')
    await w.h.tick(NOW)
    expect(w.told.at(-1)!.keys).toBeUndefined()
    const off = await rig({ front: 'slack.exe', process: 'slack.exe', steps: [st('Send', 'Button', 0, 1)] })
    await schedule(off, 'mail'); await off.h.tick(NOW)
    expect(off.told.at(-1)!.keys).toBeUndefined()
    const ok = await rig({})
    await schedule(ok, 'mail'); await ok.h.tick(NOW)
    expect(ok.told.at(-1)!.keys).toHaveLength(3)
  })
  it('R9-1: unanchored stems: payment and destructive titles block', () => {
    for (const w of ['Alipay - Google Chrome', 'Barclaycard - Google Chrome', 'Repayment', 'Preorder', 'Mastercard', 'Apple_Pay', 'Autodelete', 'Order #5', 'Format disk']) expect(grantable('send', 'Send', w)).toBe(false)
    expect(grantable('send', 'Send', 'Team chat - Outlook')).toBe(true)
  })
  it('R8-6: the schedule reply names the other stop words', async () => {
    const src = (await import('node:fs')).readFileSync(new URL('../src/ingest.ts', import.meta.url), 'utf8')
    expect(src).toContain('or Cancel, Clear, Share, Erase or Disable, and tells you')
  })
  describe('fix round 9', () => {
    it('R9-3: an app that shows Send only on the 3rd snapshot still presses by rule', async () => {
      let snaps = 0
      const t = await rig({ steps: [{ tool: 'launch', app: 'Teams' }, st('Send', 'Button', 0, 1)], elements: () => (++snaps >= 3 ? ['Send'] : []) })
      await press(t)
      expect(t.pressed).toEqual(['Send']); expect(t.told.at(-1)!.text).toContain('Pressed Send')
    })
    it('R9-4: a pane that opens after a click gets the same waits before the next step', async () => {
      let calls = 0, t!: Awaited<ReturnType<typeof rig>>
      t = await rig({ free: ['New mail'], steps: [st('New mail', 'Button', 0, 1), st('Send', 'Button', 0, 1)], elements: () => (t?.pressed.includes('New mail') && ++calls >= 3 ? ['New mail', 'Send'] : ['New mail']) })
      await press(t)
      expect(t.pressed).toEqual(['New mail', 'Send'])
    })
    it('R9-2: a key step checks the front app right before it', async () => {
      const key = (front: string): Step => ({ tool: 'key', keys: 'down', front, window: 'Teams' })
      const ok = await rig({ keyFree: true, steps: [key(TEAMS), st('Send', 'Button', 0, 1)] })
      await press(ok)
      expect(ok.pressed).toEqual(['key:down', 'Send'])
      const bad = await rig({ keyFree: true, steps: [key('outlook.exe'), st('Send', 'Button', 0, 1)] }) // recorded in Outlook, Teams in front now
      await press(bad)
      expect(bad.pressed).toEqual(['key:down']); paused(bad)
    })
    it('R9-5: a log write that fails still reports the press as pressed', async () => {
      const t = await rig({})
      t.db.exec('DROP TABLE laptop_allow_log')
      await press(t)
      expect(t.pressed).toEqual(['Send']); expect(t.told.at(-1)!.text).toContain('Pressed Send')
    })
  })

  describe('fix round 10', () => {
    it('R10-1: a key recorded in a do batch saves the app the LAPTOP says it ran in (Notepad), and rules stay off when the reply names none', async () => {
      const src = (await import('node:fs')).readFileSync(new URL('../src/laptop.ts', import.meta.url), 'utf8')
      expect(src).toContain('res.process.toLowerCase(); step.window = res.window') // recorded from the reply, not from job.front
      expect(src).not.toContain('step.front = job.front')
    })
    it('R10-2: same app, other window title at the ask: asks, no press', async () => {
      const t = await rig({ window: 'Chat with Anna' }) // recorded window: Teams
      await press(t)
      expect(t.pressed).toEqual([]); paused(t)
    })
    it('R10-1: a recorded step with no window (or an old laptop reply with no where) never presses by rule', async () => {
      const a = await rig({ steps: [{ tool: 'click', front: TEAMS, el: { name: 'Send', type: 'Button', nth: 0, count: 1 } }].map((x) => ({ ...x })) as Step[], where: null })
      // rig adds the window for a step with a front, so strip it again
      a.db.prepare('UPDATE laptop_routines SET steps = ?').run(JSON.stringify([{ tool: 'click', front: TEAMS, el: { name: 'Send', type: 'Button', nth: 0, count: 1 } }]))
      await press(a)
      expect(a.pressed).toEqual([]); paused(a)
      const b = await rig({ where: null }) // old laptop program: its reply names no app, so a step before Send turns rules off
      b.db.prepare('UPDATE laptop_routines SET steps = ?').run(JSON.stringify([{ tool: 'scroll', dir: 'down', front: TEAMS, window: 'Teams', el: { name: 'Send', type: 'Button', nth: 0, count: 1 } }, sendStep]))
      await press(b)
      expect(b.pressed).toEqual([]); paused(b)
    })
    it('R10-1: a key whose reply names another app than recorded turns rules off', async () => {
      const key: Step = { tool: 'key', keys: 'down', front: TEAMS, window: 'Teams' }
      const t = await rig({ keyFree: true, steps: [key, sendStep], where: (cmd) => (cmd === 'key' ? { process: 'notepad.exe', window: 'Untitled' } : { process: TEAMS, window: 'Teams' }) })
      await press(t)
      expect(t.pressed).toEqual(['key:down']); paused(t)
    })
    it('R10-3: a slow pane (right app, wrong window at first) still presses when exact on a later try', async () => {
      let snaps = 0
      const t = await rig({ steps: [{ tool: 'launch', app: 'Teams' }, st('Send', 'Button', 0, 1)], snapWindow: () => (++snaps >= 3 ? 'Teams' : 'Loading') })
      await press(t)
      expect(t.pressed).toEqual(['Send'])
    })
    it('R10-3: never exact in time: asks', async () => {
      const t = await rig({ steps: [{ tool: 'launch', app: 'Teams' }, st('Send', 'Button', 0, 1)], snapWindow: () => 'Loading' })
      await press(t)
      expect(t.pressed).toEqual([]); paused(t)
    })
    it('R10-4: a spoken stop (halt) during a laptop job turns saved rules off for it', async () => {
      let t!: Awaited<ReturnType<typeof rig>>
      t = await rig({ steps: [st('Open', 'Button', 0, 1), st('Send', 'Button', 0, 1)], elements: () => ['Open', 'Send'], free: ['Open'] })
      const orig = t.h.halt!
      expect(typeof orig).toBe('function')
      t.ws.on('message', (raw) => { if (JSON.parse(String(raw)).cmd === 'click' && !t.pressed.includes('Send')) t.h.halt!() }) // the stop lands while the first click runs
      await press(t)
      expect(t.pressed).toEqual(['Open']); paused(t)
    })
  })
})

// fix2 D: a click that could start a program is the same class as Delete: no rule can press it, even with "Allow everything" on.
describe('a click that could start a program is never covered by an allow rule', () => {
  it.each([['run', 'Run'], ['install', 'Install'], ['open file', 'Open file'], ['keep', 'Keep'], ['allow', 'Allow'], ['.exe', 'setup.exe']])('%s', (word, element) => {
    expect(grantable(word, element, 'Downloads')).toBe(false)
    const db = openDb(':memory:')
    setAllowAll(db, true)
    expect(allowedBy(db, { routineId: 1, app: 'chrome.exe', word, element, window: 'Downloads' })).toBeNull()
  })
})

// A terminal, Run box or Start menu: the laptop marks its ask `host`. No rule and no "Allow everything" ever answers it.
describe('a command host is never covered by an allow rule', () => {
  it('a recorded Send with "Allow everything" on and a saved rule still asks, and "allow" saves nothing', async () => {
    const t = await rig({ host: true, process: 'powershell.exe' })
    setAllowAll(t.db, true)
    const asked: string[] = []
    await t.h.runRoutine!('mail', async (q) => { asked.push(q); return 'allow' })
    expect(asked).toEqual(['Click Send in PowerShell? Yes or no?']) // no scope question after it
    expect(t.pressed).toEqual(['Send'])
    expect(listAllow(t.db).rules).toHaveLength(0)
    expect(t.db.prepare('SELECT grantable FROM laptop_asks').all()).toEqual([{ grantable: 0 }])
    // control: the same routine without the mark presses on the rule
    const c = await rig({ process: 'powershell.exe' })
    setAllowAll(c.db, true)
    const q2: string[] = []
    await c.h.runRoutine!('mail', async (q) => { q2.push(q); return false })
    expect(q2).toEqual([])
    expect(c.pressed).toEqual(['Send'])
  })
})
