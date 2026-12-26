import { describe, it, expect } from 'vitest'
import { createBot } from '../src/bot.js'
import { openDb } from '../src/db.js'
import { ingestText } from '../src/ingest.js'
import { runProposal } from '../src/proposals.js'
import { sessionCandidates, type LilyRow, type SessionAgent, type Exec } from '../src/stack.js'
import { createApi } from '../src/api.js'
import { createStore } from '../src/store.js'
import { addTurn } from '../src/turns.js'
import { clip } from '../src/ai.js'
import type { Action } from '../src/ai.js'
import { fakeAi } from './fakes.js'

const NOW = '2026-11-05T12:00:00Z'
const day = (n: number) => new Date(Date.parse(NOW) - n * 86_400_000).toISOString()
const ag = (name: string, cwd: string, o: Partial<SessionAgent> = {}): SessionAgent =>
  ({ pane: `p-${name}`, name, status: 'idle', cwd, title: '', session: '', workspace: '', label: clip(name, 40), space: 'x', lastActive: null, active: true, ...o })
const row = (id: number, o: Partial<LilyRow> = {}): LilyRow => ({ id, name: `lily-${id}`, cwd: '/root/oakfield-systems', text: 'fix the tests', status: 'closed', agent_session: 's', started_at: day(1), ...o })
const TPL = '/root/oakfield-systems'

describe('sessionCandidates', () => {
  const ask = { project: 'template', text: 'run the tests' }
  it('running: same cwd', () => {
    expect(sessionCandidates([ag('tpl', TPL), ag('other', '/root/x')], [], ask, TPL, NOW)).toEqual([{ kind: 'running', name: 'tpl', pane: 'p-tpl' }])
  })
  it('running: matchAgent hit by name when the cwd differs', () => {
    expect(sessionCandidates([ag('template-box', '/root/elsewhere')], [], ask, TPL, NOW)).toEqual([{ kind: 'running', name: 'template-box', pane: 'p-template-box' }])
  })
  it('closed within 7 days, same cwd; 8 days ago excluded', () => {
    const rows = [row(1, { started_at: day(8) }), row(2, { started_at: day(6) }), row(3, { cwd: '/root/else' })]
    expect(sessionCandidates([], rows, ask, TPL, NOW)).toEqual([{ kind: 'closed', id: 2, name: 'lily-2' }])
  })
  it('closed in the same folder about something else is not offered', () => {
    const rows = [row(1, { text: 'Research the whole book' }), row(2, { text: 'Why did the tests go red' })]
    expect(sessionCandidates([], rows, ask, TPL, NOW)).toEqual([{ kind: 'closed', id: 2, name: 'lily-2' }])
  })
  it('"still" with a subject: the session about that subject comes first, before newer ones', () => {
    const rows = [row(1, { text: 'fix the nav bar', started_at: day(4) }), ...[2, 3, 4].map((n) => row(n, { text: 'write the invoice page' }))]
    expect(sessionCandidates([], rows, { project: 'template', text: "the nav bar still doesn't work" }, TPL, NOW)[0]).toMatchObject({ id: 1 })
    const both = [row(1, { text: 'the export still fails', started_at: day(3) }), row(2, { text: 'fix the login bug' })]
    expect(sessionCandidates([], both, { project: 'template', text: 'it still does not work' }, TPL, NOW)[0]).toMatchObject({ id: 2 }) // "still" is not a subject
  })
  it.each([
    ['fix the login page', 'carry on where we left off'], ['fix the login page', 'continue'], ['fix the login page', 'do it again'],
    ['fix the jaw clip', 'the jaw clip is too thin'], ['add a logo to the app', 'make the logo on the app red'], ['fix the heater tile', 'the heaters are broken again'],
    ['fix the nav bar in the app', "it still doesn't work"], ['fix the nav bar in the app', 'finish it'], ['fix the nav bar in the app', 'keep going'], ['fix the nav bar in the app', 'try once more'],
    ['fix the nav bar in the app', 'undo the last change'], ['fix the nav bar in the app', 'the nav bar is broken'], ['show the battery', 'the batteries are wrong'],
    ['fix the nav bar in the app', "it's not working"], ['fix the nav bar in the app', 'it doesn’t work'], ['fix the nav bar in the app', 'try again'], ['fix the nav bar in the app', 'change it back'],
  ])('closed "%s" is offered for "%s"', (old, text) => {
    expect(sessionCandidates([], [row(1, { text: old })], { project: 'template', text }, TPL, NOW)).toHaveLength(1)
  })
  it.each([
    ['Research the whole book Dune', 'Research the best oil heaters'], ['Find out where the money goes', 'Find out where to buy pipes'], ['Write a summary of the book', 'Write a letter to the council'],
    ['Research oil heaters', 'write a resume template'], ['Research oil heaters', 'add a continue button to checkout'], ['Fix the login bug', 'pick up the parcel tracking feature'], ['fix the login page', 'add a pricing page'], ['Fix the login bug', 'add an undo button to the editor'], ['update the readme', 'update the pricing table'],
  ])('closed "%s" is not offered for "%s"', (old, text) => {
    for (const project of ['template', null]) expect(sessionCandidates([], [row(1, { text: old })], { project, text }, TPL, NOW)).toEqual([])
  })
  it('stopped, failed, starting, and rows without an agent_session never count', () => {
    const rows = [row(1, { status: 'stopped' }), row(2, { status: 'failed' }), row(3, { status: 'starting' }), row(4, { agent_session: null }), row(5, { agent_session: '' })]
    expect(sessionCandidates([], rows, ask, TPL, NOW)).toEqual([])
  })
  it('project null: shares a 5-letter word with his text', () => {
    const a = { project: null, text: 'Check the cinema listings tonight' }
    const agents = [ag('c1', '/root/a', { title: 'Cinema listings scraper' }), ag('c2', '/root/b', { title: 'Gym tracker' })]
    const rows = [row(7, { cwd: '/root/z', text: 'look at cinema times' }), row(8, { cwd: '/root/z', text: 'unrelated stuff' })]
    expect(sessionCandidates(agents, rows, a, null, NOW)).toEqual([{ kind: 'running', name: 'c1', pane: 'p-c1' }, { kind: 'closed', id: 7, name: 'lily-7' }])
    expect(sessionCandidates(agents, rows, { project: null, text: 'a b see go' }, null, NOW)).toEqual([])
  })
  it('caps at 3, running first, closed newest first', () => {
    const rows = [row(1, { started_at: day(5) }), row(2, { started_at: day(1) }), row(3, { started_at: day(3) })]
    expect(sessionCandidates([ag('tpl', TPL)], rows, ask, TPL, NOW)).toEqual([{ kind: 'running', name: 'tpl', pane: 'p-tpl' }, { kind: 'closed', id: 2, name: 'lily-2' }, { kind: 'closed', id: 3, name: 'lily-3' }])
  })
})

const AGENTS = JSON.stringify({ result: { agents: [{ pane_id: 'p1', name: 'tpl', agent_status: 'idle', cwd: TPL, terminal_title_stripped: 'Template tests' }] } })
const agentsJson = (list: { pane: string; name: string }[]) => JSON.stringify({ result: { agents: list.map((a) => ({ pane_id: a.pane, name: a.name, agent_status: 'idle', cwd: TPL, terminal_title_stripped: 'Template tests' })) } })
const rig = (actions: Action[], o: { agents?: string; stack?: boolean } = {}) => {
  const state = { agents: o.agents ?? AGENTS, failList: false }
  const store = createStore(openDb(':memory:'))
  const calls: string[][] = []
  const exec: Exec = async (cmd, args) => {
    calls.push([cmd, ...args])
    if (args[0] === 'agent' && args[1] === 'list') { if (state.failList) throw new Error('boom'); return state.agents }
    if (args[0] === 'workspace') return JSON.stringify({ result: { workspaces: [{ label: 'Lily', workspace_id: 'wL' }] } })
    if (args[0] === 'tab') return JSON.stringify({ result: { root_pane: { pane_id: 'wL:p9' } } })
    return '{}'
  }
  const sent: { text: string; kb: { text: string; data: string }[] }[] = []
  const bot = createBot('123:TEST', 4242, { store, ai: fakeAi({ actions }), transcribe: async () => '', ...(o.stack === false ? {} : { stack: { exec } }) })
  bot.botInfo = { id: 1, is_bot: true, first_name: 'Hub', username: 'hub_bot' } as never
  bot.api.config.use(async (_p, method, payload: any) => {
    if (method === 'sendMessage') sent.push({ text: payload.text, kb: (payload.reply_markup?.inline_keyboard ?? []).flat().map((b: any) => ({ text: b.text, data: b.callback_data })) })
    return { ok: true, result: { message_id: 1, date: 0, chat: { id: 4242, type: 'private' }, text: '' } } as never
  })
  let uid = 1
  const say = (text: string) => bot.handleUpdate({ update_id: uid++, message: { message_id: uid, date: 0, chat: { id: 4242, type: 'private' }, from: { id: 4242, is_bot: false, first_name: 'J' }, text } } as never)
  const tap = (data: string, from = 4242) => bot.handleUpdate({ update_id: uid++, callback_query: { id: `q${uid}`, chat_instance: 'c', from: { id: from, is_bot: false, first_name: 'J' }, message: { message_id: 1, date: 0, chat: { id: 4242, type: 'private' }, text: '' }, data } } as never)
  const prompts = () => calls.filter((c) => c[1] === 'agent' && c[2] === 'prompt' && c[3] === 'p1')
  const promptsTo = (pane: string) => calls.filter((c) => c[1] === 'agent' && c[2] === 'prompt' && c[3] === pane)
  const starts = () => store.db.prepare('SELECT * FROM lily_sessions').all()
  return { store, calls, sent, say, tap, prompts, promptsTo, starts, state, bot }
}
const START: Action = { type: 'stack_start', text: 'run the tests', project: 'template', isNew: false }

describe('Telegram: an existing session is asked about, never silently duplicated', () => {
  it('isNew: true never asks', async () => {
    const r = rig([{ ...START, isNew: true }])
    await r.say('go')
    expect(r.sent[0].kb).toEqual([])
    expect(r.starts().length).toBe(1)
  })
  it('no candidates: starts as before', async () => {
    const r = rig([{ type: 'stack_start', text: 'research X', project: 'lily-test', isNew: true }])
    await r.say('go')
    expect(r.starts().length).toBe(1)
  })
})


const settle = () => new Promise((res) => setTimeout(res, 20))

describe('review fixes', () => {
  it('1. /api/chat/key: sc: is 403 without stack rights, nothing runs, the key stays; with rights it runs', async () => {
    const db = openDb(':memory:')
    const ran: string[] = []
    const app = createApi(db, { chatKey: async (d) => { ran.push(d) }, rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } })
    const turnId = addTurn(db, { at: NOW, source: 'push', who: 'lily', text: 'which?', keys: [{ text: 'Send', data: 'sc:1' }] })!
    const post = (h: Record<string, string>) => app.request('/api/chat/key', { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify({ turnId, data: 'sc:1' }) })
    expect((await post({ 'tailscale-user-login': 'tv@github', 'x-forwarded-for': '100.9.9.9' })).status).toBe(403)
    expect(ran).toEqual([])
    expect((db.prepare('SELECT keys FROM lily_turns WHERE id = ?').get(turnId) as { keys: string }).keys).toContain('sc:1')
    expect((await post({ 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' })).status).toBe(200)
    expect(ran).toEqual(['sc:1'])
  })


  it('1c. a calendar change key (p: on a cal_ proposal) and /api/proposals/:id/run are 403 without stack rights', async () => {
    const db = openDb(':memory:')
    const ran: string[] = []
    const app = createApi(db, { chatKey: async (d) => { ran.push(d) }, rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } })
    const id = Number(db.prepare("INSERT INTO proposals (action, label, created_at) VALUES (?, 'Delete it', ?)").run(JSON.stringify({ type: 'cal_remove' }), NOW).lastInsertRowid)
    const turnId = addTurn(db, { at: NOW, source: 'push', who: 'lily', text: 'Delete it?', keys: [{ text: 'Delete it', data: `p:${id}` }] })!
    const tv = { 'content-type': 'application/json', 'tailscale-user-login': 'tv@github', 'x-forwarded-for': '100.9.9.9' }
    expect((await app.request('/api/chat/key', { method: 'POST', headers: tv, body: JSON.stringify({ turnId, data: `p:${id}` }) })).status).toBe(403)
    expect((await app.request(`/api/proposals/${id}/run`, { method: 'POST', headers: tv })).status).toBe(403)
    expect(ran).toEqual([])
  })







  it('5. filler words never match: "get a session to check the price of the Amazon order"', () => {
    const a = { project: null, text: 'get a session to check the price of the Amazon order' }
    expect(sessionCandidates([ag('x', '/root/a', { title: 'Lily session pick plan' })], [], a, null, NOW)).toEqual([])
    expect(sessionCandidates([ag('y', '/root/a', { title: 'Amazon order lookup' })], [], a, null, NOW)).toEqual([{ kind: 'running', name: 'y', pane: 'p-y' }])
  })
})
