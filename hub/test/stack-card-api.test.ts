import { describe, it, expect, vi } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import type { Exec } from '../src/stack.js'

const AGENTS = JSON.stringify({ result: { agents: [{ pane_id: 'p1', name: 'tpl', agent_status: 'idle', cwd: '/root/oakfield-systems', terminal_title_stripped: 'Template tests' }, { pane_id: 'p2', name: 'bld', agent_status: 'working', cwd: '/root/x', terminal_title_stripped: 'Builder' }] } })
const ME: Record<string, string> = { 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' }
const DENIED: [string, Record<string, string>, boolean][] = [
  ['no identity', {}, true],
  ['the TV with his login', { 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.9.9.9' }, true],
  ['rootPeer false', ME, false],
]

const setup = (o: { rootPeer?: boolean; listFails?: boolean; closeFails?: boolean } = {}) => {
  const calls: string[][] = []
  const exec: Exec = async (cmd, args) => {
    calls.push([cmd, ...args])
    if (args[0] === 'agent' && args[1] === 'list') { if (o.listFails) throw new Error('boom'); return AGENTS }
    if (args[0] === 'pane' && args[1] === 'close' && o.closeFails) throw new Error('boom')
    if (args[0] === 'workspace') return JSON.stringify({ result: { workspaces: [{ label: 'Lily', workspace_id: 'wL' }] } })
    if (args[0] === 'tab') return JSON.stringify({ result: { root_pane: { pane_id: 'wL:p9' } } })
    return '{}'
  }
  const db = openDb(':memory:')
  const app = createApi(db, { stack: { exec }, rootPeer: () => o.rootPeer ?? true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } })
  const get = (p: string, h = ME) => app.request(p, { headers: h })
  const post = (p: string, b: unknown, h = ME) => app.request(p, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(b) })
  return { calls, db, get, post }
}
const tick = () => new Promise((r) => setTimeout(r, 10))

describe('stack card routes', () => {
  it('an app-started session that fails to launch tells him through push, so it reaches the chat', async () => {
    const pushed: string[] = [], told: string[] = []
    const exec: Exec = async () => { throw new Error('boom') }
    const app = createApi(openDb(':memory:'), { stack: { exec }, rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] }, push: async (t) => { pushed.push(t) }, tell: async (t) => { told.push(t) } })
    await app.request('/api/stack/start', { method: 'POST', headers: { 'content-type': 'application/json', ...ME }, body: JSON.stringify({ text: 'research X', project: 'lily-test', isNew: true }) })
    await vi.waitFor(() => expect(pushed).toHaveLength(1))
    expect(told).toEqual([])
  })
  it.each(DENIED)('403 and zero exec for %s', async (_n, h, rootPeer) => {
    const t = setup({ rootPeer })
    expect((await t.get('/api/stack', h)).status).toBe(403)
    expect((await t.post('/api/stack/start', { text: 'x' }, h)).status).toBe(403)
    expect((await t.post('/api/stack/tell', { pane: 'p1', text: 'x' }, h)).status).toBe(403)
    expect((await t.post('/api/stack/close', { pane: 'p1' }, h)).status).toBe(403)
    await tick()
    expect(t.calls).toEqual([])
  })

  it('GET shape: agents, starting, lily; stopped rows left out', async () => {
    const t = setup()
    const ins = (name: string, status: string) => t.db.prepare('INSERT INTO lily_sessions (name, pane, cwd, text, status, started_at) VALUES (?, ?, ?, ?, ?, ?)').run(name, '', '/root/x', 't', status, new Date().toISOString())
    ins('lily-1', 'running'); ins('lily-2', 'stopped'); ins('lily-3', 'starting'); ins('lily-4', 'failed')
    const j = await (await t.get('/api/stack')).json()
    expect(j.agents).toEqual([
      { pane: 'p1', name: 'tpl', status: 'idle', title: 'Template tests', label: 'Template tests', space: 'oakfield-systems', lastActive: null, active: true },
      { pane: 'p2', name: 'bld', status: 'working', title: 'Builder', label: 'Builder', space: 'x', lastActive: null, active: true },
    ])
    expect(j.starting).toEqual(['lily-3'])
    expect(j.lily).toEqual([{ key: 'session:1', name: 'lily-1' }, { key: 'session:3', name: 'lily-3' }])
  })

  it('GET with herdr failing is 502', async () => {
    const t = setup({ listFails: true })
    expect((await t.get('/api/stack')).status).toBe(502)
  })

  it('start: blank 400, 1001 chars 400, valid launches and returns a session key', async () => {
    const t = setup()
    expect((await t.post('/api/stack/start', { text: '   ' })).status).toBe(400)
    expect((await t.post('/api/stack/start', { text: 'a'.repeat(1001) })).status).toBe(400)
    expect(t.calls).toEqual([])
    const r = await t.post('/api/stack/start', { text: 'research X', project: 'lily-test', isNew: true })
    expect(r.status).toBe(200)
    const j = await r.json()
    expect(j.entryKeys).toHaveLength(1)
    expect(j.entryKeys[0]).toMatch(/^session:\d+$/)
    expect(j.reply).toContain('Starting brixo-')
    await tick()
    expect(t.calls.length).toBeGreaterThan(0)
  })

  it('tell: blank 400; idle -> one agent prompt with the text as a single argument', async () => {
    const t = setup()
    expect((await t.post('/api/stack/tell', { pane: '', text: 'x' })).status).toBe(400)
    expect((await t.post('/api/stack/tell', { pane: 'p1', text: ' ' })).status).toBe(400)
    const j = await (await t.post('/api/stack/tell', { pane: 'p1', text: 'run the tests; rm -rf /' })).json()
    expect(j.reply).toContain('Told Template tests')
    await tick()
    expect(t.calls.filter((c) => c[1] === 'agent' && c[2] === 'prompt')).toEqual([['herdr', 'agent', 'prompt', 'p1', 'run the tests; rm -rf /']])
  })

  it('tell: a working agent still gets the prompt, and the reply says it is busy', async () => {
    const t = setup()
    const j = await (await t.post('/api/stack/tell', { pane: 'p2', text: 'go' })).json()
    expect(j.reply).toContain('busy')
    await tick()
    expect(t.calls.some((c) => c[2] === 'prompt')).toBe(true)
  })

  it('tell: a pane that has gone gets a plain reply and no prompt', async () => {
    const t = setup()
    const j = await (await t.post('/api/stack/tell', { pane: 'nope', text: 'go' })).json()
    expect(j.reply).toBe('That session has gone.')
    await tick()
    expect(t.calls.some((c) => c[2] === 'prompt')).toBe(false)
  })

  it('tell with herdr failing is 502', async () => {
    const t = setup({ listFails: true })
    expect((await t.post('/api/stack/tell', { pane: 'p1', text: 'x' })).status).toBe(502)
  })

  it('close: blank 400, unknown pane 404, working 409, idle runs the exact args, failure 502', async () => {
    const t = setup()
    const closes = () => t.calls.filter((c) => c[1] === 'pane' && c[2] === 'close')
    expect((await t.post('/api/stack/close', { pane: ' ' })).status).toBe(400)
    const gone = await t.post('/api/stack/close', { pane: 'nope' })
    expect(gone.status).toBe(404)
    const busy = await t.post('/api/stack/close', { pane: 'p2' })
    expect(busy.status).toBe(409)
    expect((await busy.json()).reply).toContain('busy')
    expect(closes()).toEqual([])
    const ok = await t.post('/api/stack/close', { pane: 'p1' })
    expect(ok.status).toBe(200)
    expect((await ok.json()).reply).toBe('Closed Template tests.')
    expect(closes()).toEqual([['herdr', 'pane', 'close', 'p1']])
    const bad = setup({ closeFails: true })
    expect((await bad.post('/api/stack/close', { pane: 'p1' })).status).toBe(502)
  })

  it('close: a pane id with shell characters stays one argument and is a 404, not a command', async () => {
    const t = setup()
    expect((await t.post('/api/stack/close', { pane: 'p1; rm -rf /' })).status).toBe(404)
    expect(t.calls.some((c) => c[2] === 'close')).toBe(false)
  })
})
