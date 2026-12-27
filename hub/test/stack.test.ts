import { clip } from '../src/ai.js'
import { resolveEntries } from '../src/ingest.js'
import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { peerUid, startingNames, listAgents, matchAgent, resolveProject, startSession, statusText, stopSession, tellAgent, enrichAgents, workspaceLabels, isActive, type Agent, type SessionAgent, type Exec } from '../src/stack.js'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
const R = homedir() // never a literal /root: the tests also run where the home folder is another path

const ag = (name: string, status: string, title = '', cwd = `${R}/x`, o: Partial<SessionAgent> = {}): SessionAgent =>
  ({ pane: `p-${name}`, name, status, cwd, title, session: '', workspace: '', label: clip(title || name, 40), space: 'x', lastActive: null, active: true, ...o })

describe('statusText', () => {
  it('groups by state', () => {
    expect(statusText([ag('a', 'working', 'Build A'), ag('b', 'idle', 'B waits'), ag('c', 'done', 'C done'), ag('d', 'working')]))
      .toBe('Working: Build A, d. Finished: B waits, C done.')
  })
  it('empty', () => expect(statusText([])).toBe("Nothing's running."))
  it('a launch not visible yet still shows; an old stuck row does not', () => {
    const store = createStore(openDb(':memory:'))
    const ins = store.db.prepare("INSERT INTO lily_sessions (name, pane, cwd, text, status, started_at) VALUES (?, '', '/x', 'x', 'starting', ?)")
    ins.run('lily-1', '2026-10-30T10:00:00.000Z'); ins.run('lily-2', '2026-10-30T08:00:00.000Z')
    expect(statusText([], startingNames(store, [], '2026-10-30T10:01:00.000Z'))).toBe('Starting: lily-1.')
  })
  it('caps each group at 8 and clips labels to 40', () => {
    const many = Array.from({ length: 12 }, (_, i) => ag(`w${i}`, 'working', 'x'.repeat(60)))
    const t = statusText(many)
    expect(t.split(', ')).toHaveLength(8)
    expect(t.split(', ')[0].replace('Working: ', '').length).toBeLessThanOrEqual(40)
  })
})

describe('active filter and new wording', () => {
  const NOW = '2026-10-31T12:00:00.000Z'
  it('isActive: working/blocked always, no data active, 12 h boundary', () => {
    expect(isActive('working', '2026-10-01T00:00:00.000Z', NOW)).toBe(true)
    expect(isActive('blocked', '2026-10-01T00:00:00.000Z', NOW)).toBe(true)
    expect(isActive('idle', null, NOW)).toBe(true)
    expect(isActive('idle', '2026-10-31T00:00:01.000Z', NOW)).toBe(true)
    expect(isActive('idle', '2026-10-31T00:00:00.000Z', NOW)).toBe(false)
    expect(isActive('done', '2026-10-30T00:00:00.000Z', NOW)).toBe(false)
  })
  it('statusText: blocked and unknown wait on you, idle and done are finished, older sessions left out', () => {
    const t = statusText([ag('b', 'blocked', 'Blocked one'), ag('u', 'weird', 'Odd one'), ag('i', 'idle', 'Idle one'), ag('d', 'done', 'Done one'), ag('old', 'idle', 'Old one', `${R}/x`, { active: false })])
    expect(t).toBe('Waiting on you: Blocked one, Odd one. Finished: Idle one, Done one.')
    expect(statusText([ag('old', 'done', 'Old one', `${R}/x`, { active: false })])).toBe("Nothing's running.")
  })
  it('label prefers the stored name; enrichAgents reads session_info and workspace labels', () => {
    const store = createStore(openDb(':memory:'))
    store.db.prepare('INSERT INTO session_info (session_id, name, last_active) VALUES (?, ?, ?)').run('s1', 'Hub sessions card naming', '2026-10-31T11:00:00.000Z')
    const base = (o: Partial<Agent>): Agent => ({ pane: 'p', name: 'n', status: 'idle', cwd: `${R}/brixo`, title: 'Old title', session: '', workspace: 'w1', ...o })
    const [a, b, c] = enrichAgents(store, [base({ session: 's1' }), base({ pane: 'q', workspace: 'zz' }), base({ pane: 'r', session: 's1', status: 'idle' })], { w1: 'Life Hub' }, NOW)
    expect(a).toMatchObject({ label: 'Hub sessions card naming', space: 'Life Hub', lastActive: '2026-10-31T11:00:00.000Z', active: true })
    expect(b).toMatchObject({ label: 'Old title', space: 'brixo', lastActive: null, active: true })
    expect(c.label).toBe('Hub sessions card naming')
  })
  it('workspaceLabels: a failing herdr gives {} instead of throwing', async () => {
    expect(await workspaceLabels(async () => { throw new Error('boom') })).toEqual({})
    expect(await workspaceLabels(async () => JSON.stringify({ result: { workspaces: [{ workspace_id: 'w1', label: 'Life Hub' }, { workspace_id: 'w2' }] } }))).toEqual({ w1: 'Life Hub' })
  })
})

describe('matchAgent', () => {
  it('his name can hold the pane name, on whole words only', () => {
    const l = [ag('tasker', 'working', 'T', `${R}/brixo`), ag('task', 'idle', 'U', `${R}/y`)]
    expect((matchAgent(l, 'AI tasker') as SessionAgent).name).toBe('tasker')
    expect(matchAgent(l, 'AI taskers')).toEqual({ none: true })
  })
  it('finds an older session by its stored name or workspace label', () => {
    const l = [ag('a', 'done', 'Old title', `${R}/x`, { active: false, label: 'Hub sessions card naming', space: 'Life Hub' }), ag('b', 'idle', 'Other', `${R}/y`)]
    expect((matchAgent(l, 'card naming') as SessionAgent).name).toBe('a')
    expect((matchAgent(l, 'life hub') as SessionAgent).name).toBe('a')
  })
  const list = [ag('tpl', 'idle', 'Template tests', `${R}/oakfield-systems`), ag('hub', 'idle', 'Hub work', `${R}/brixo`)]
  it('single by title, name, cwd part (case-insensitive)', () => {
    expect((matchAgent(list, 'TEMPLATE') as Agent).name).toBe('tpl')
    expect((matchAgent(list, 'hub') as Agent).name).toBe('hub')
    expect((matchAgent(list, 'brixo') as Agent).name).toBe('hub')
  })
  it('none', () => expect(matchAgent(list, 'zzz')).toEqual({ none: true }))
  it('several', () => expect(matchAgent([...list, ag('h2', 'idle', 'More work')], 'work')).toEqual({ several: ['Hub work', 'More work'] }))
})

describe('resolveProject', () => {
  const none = () => false
  it('"new" with an alias name makes a new folder, never the existing project', () => {
    expect(resolveProject('Bluebird', true, { isDir: none })).toEqual({ cwd: `${R}/bluebird`, isNew: true })
    expect(resolveProject('cobalt', true, { isDir: (p) => p === `${R}/cobalt` })).toEqual({ cwd: `${R}/cobalt-2`, isNew: true })
  })
  it('existing dir when not new', () => expect(resolveProject('my app', false, { isDir: (p) => p === `${R}/my-app` })).toEqual({ cwd: `${R}/my-app`, isNew: false }))
  it('new slug', () => expect(resolveProject('Lily Test!', true, { isDir: none })).toEqual({ cwd: `${R}/lily-test`, isNew: true }))
  it('../../etc never leaves /root', () => {
    const r = resolveProject('../../etc', true, { isDir: none })
    expect(r.cwd).toBe(`${R}/etc`)
    expect(resolveProject('../..', true, { isDir: none, now: '2026-10-30T10:05:00Z' }).cwd).toBe(`${R}/brixo-20261030-1005`)
  })
  it('taken name gets -2', () => expect(resolveProject('foo', true, { isDir: (p) => p === `${R}/foo` }).cwd).toBe(`${R}/foo-2`))
  it('empty and null fall back to brixo-<stamp>', () => {
    expect(resolveProject('', true, { isDir: none, now: '2026-10-30T10:05:00Z' }).cwd).toBe(`${R}/brixo-20261030-1005`)
    expect(resolveProject(null, false, { isDir: none, now: '2026-10-30T10:05:00Z' })).toEqual({ cwd: `${R}/brixo-20261030-1005`, isNew: true })
  })
})

const recorder = (over: (cmd: string, args: string[]) => Promise<string> | null = () => null) => {
  const calls: { cmd: string; args: string[] }[] = []
  const exec: Exec = async (cmd, args) => {
    calls.push({ cmd, args })
    const o = over(cmd, args)
    if (o) return o
    if (args[0] === 'workspace' && args[1] === 'list') return JSON.stringify({ result: { workspaces: [{ label: 'Lily', workspace_id: 'wL' }] } })
    if (args[0] === 'tab') return JSON.stringify({ result: { tab: { tab_id: 'wL:t9' }, root_pane: { pane_id: 'wL:p9' } } })
    return '{}'
  }
  return { calls, exec }
}
const setup = (over?: Parameters<typeof recorder>[0]) => {
  const store = createStore(openDb(':memory:'))
  const r = recorder(over)
  const sent: string[] = []
  const said: string[] = []
  return { store, ...r, sent, said, deps: { store, exec: r.exec, send: async (t: string) => void sent.push(t), announce: async (o: { reply: string }) => void said.push(o.reply) } }
}
const AT = '2026-10-30T10:00:00Z'

describe('startSession', () => {
  it('runs the steps in order with his text as ONE argument', async () => {
    const s = setup()
    const text = 'research $(rm -rf /); echo "hi" `x` && y'
    const r = startSession(s.deps, { text, project: 'Lily Test', isNew: true, at: AT })
    expect(r.reply).toBe('Starting brixo-1 in lily-test: ' + text)
    expect(r.entryKeys).toEqual(['session:1'])
    await r.launch
    const init = `${R}/.claude/scripts/stack-init.sh`, dog = `${R}/.claude/scripts/pane-watchdog.sh` // the owner's helper scripts: a step runs only where the file exists
    expect(s.calls.map((c) => [c.cmd, c.args[0], c.args[1]])).toEqual([
      ['mkdir', '-p', `${R}/lily-test`], ...(existsSync(init) ? [['bash', init, `${R}/lily-test`]] : []),
      ['herdr', 'workspace', 'list'], ['herdr', 'tab', 'create'], ['herdr', 'agent', 'start'], ...(existsSync(dog) ? [['bash', dog, 'brixo-1']] : []), ['herdr', 'agent', 'prompt'],
    ])
    expect(s.calls.find((c) => c.args[0] === 'tab' && c.args[1] === 'create')!.args).toEqual(['tab', 'create', '--workspace', 'wL', '--cwd', `${R}/lily-test`, '--label', 'brixo-1', '--no-focus'])
    expect(s.calls.find((c) => c.args[0] === 'agent' && c.args[1] === 'start')!.args).toEqual(['agent', 'start', 'brixo-1', '--kind', 'claude', '--pane', 'wL:p9', '--timeout', '60000', '--', '--model', 'claude-opus-5-5'])
    const prompt = s.calls.at(-1)!.args
    expect(prompt).toHaveLength(4) // agent, prompt, name, brief
    expect(prompt[3]).toContain(text)
    expect(prompt[3]).toContain(`His words, as he said them:\n${text}\n`)
    expect(s.store.db.prepare('SELECT status, pane FROM lily_sessions WHERE id = 1').get()).toMatchObject({ status: 'running', pane: 'wL:p9' })
  })
  it('the 9th start in a day is refused with no exec calls; a new day resets', async () => {
    const s = setup()
    for (let i = 0; i < 8; i++) await startSession(s.deps, { text: 'x', project: 'hub', isNew: false, at: AT }).launch
    const n = s.calls.length
    const r = startSession(s.deps, { text: 'x', project: 'hub', isNew: false, at: AT })
    expect(r.reply).toBe("That's 8 sessions today, so I've stopped there.")
    await r.launch
    expect(s.calls).toHaveLength(n)
    expect(startSession(s.deps, { text: 'x', project: 'hub', isNew: false, at: '2026-10-31T10:00:00Z' }).reply).toMatch(/^Starting/)
  })
  it('replies before the launch finishes', async () => {
    let release!: () => void
    const gate = new Promise<string>((res) => { release = () => res('{}') })
    const s = setup((c) => (c === 'mkdir' ? gate : null))
    const r = startSession(s.deps, { text: 'x', project: 'zed', isNew: true, at: AT })
    expect(r.reply).toMatch(/^Starting brixo-1/)
    expect(s.calls).toHaveLength(1) // launch begun, held open
    expect(s.store.db.prepare('SELECT status FROM lily_sessions').get()).toEqual({ status: 'starting' })
    release()
    await r.launch
    expect(s.store.db.prepare('SELECT status FROM lily_sessions').get()).toEqual({ status: 'running' })
  })
  it('a failing step marks the row failed and notifies once on both channels', async () => {
    const s = setup((_c, a) => (a[0] === 'agent' && a[1] === 'start' ? Promise.reject(new Error('boom')) : null))
    await startSession(s.deps, { text: 'x', project: 'hub', isNew: false, at: AT }).launch
    expect(s.store.db.prepare('SELECT status FROM lily_sessions').get()).toEqual({ status: 'failed' })
    expect(s.sent).toEqual(["Couldn't start brixo-1 (starting Claude)."])
    expect(s.said).toEqual(s.sent)
    expect(s.calls.some((c) => c.args[1] === 'prompt')).toBe(false)
  })
})

describe('stopSession', () => {
  it('closes that pane and marks stopped; missing row is false', async () => {
    const s = setup()
    await startSession(s.deps, { text: 'x', project: 'hub', isNew: false, at: AT }).launch
    s.calls.length = 0
    expect(stopSession(s.deps, 1)).toBe(true)
    expect(s.calls).toEqual([{ cmd: 'herdr', args: ['pane', 'close', 'wL:p9'] }])
    expect(s.store.db.prepare('SELECT status FROM lily_sessions').get()).toEqual({ status: 'stopped' })
    expect(stopSession(s.deps, 99)).toBe(false)
    expect(s.calls).toHaveLength(1)
  })
})

describe('tellAgent', () => {
  const list = [ag('tpl', 'idle', 'Template tests', `${R}/oakfield-systems`), ag('bus', 'working', 'Busy one'), ag('b2', 'idle', 'Busy two')]
  it('idle -> prompt with the text as one argument', async () => {
    const s = setup()
    const r = tellAgent(s.deps, list, 'template', 'run the tests; rm -rf /')
    expect(r.reply).toBe('Told Template tests: run the tests; rm -rf /')
    await r.launch
    expect(s.calls).toEqual([{ cmd: 'herdr', args: ['agent', 'prompt', 'p-tpl', 'run the tests; rm -rf /'] }])
  })
  it('working -> still told, and the reply says so', async () => {
    const s = setup()
    const r = tellAgent(s.deps, list, 'busy one', 'x')
    expect(r.reply).toBe("Told Busy one (it's busy, it'll read this next): x")
    await r.launch
    expect(s.calls.some((c) => c.args.includes('prompt'))).toBe(true)
  })
  it('none and several', () => {
    const s = setup()
    expect(tellAgent(s.deps, list, 'zzz', 'x').reply).toBe("I can't see a session called zzz. Working: Busy one. Finished: Template tests, Busy two.")
    expect(tellAgent(s.deps, list, 'busy', 'x').reply).toBe('Which one: Busy one, Busy two?')
    expect(s.calls).toHaveLength(0)
  })
  it('a failing prompt notifies', async () => {
    const s = setup(() => Promise.reject(new Error('x')))
    await tellAgent(s.deps, list, 'template', 'x').launch
    expect(s.sent).toEqual(["Couldn't tell Template tests."])
  })
})

describe('listAgents', () => {
  it('maps herdr JSON', async () => {
    const out = JSON.stringify({ result: { agents: [{ pane_id: 'w1:p1', name: 'n', agent_status: 'idle', cwd: `${R}/a`, terminal_title_stripped: 'T', other: 1 }, { pane_id: 'w1:p2', agent_status: 'done', cwd: `${R}/b` }] } })
    expect(await listAgents(async () => out)).toEqual([{ pane: 'w1:p1', name: 'n', status: 'idle', cwd: `${R}/a`, title: 'T', session: '', workspace: '' }, { pane: 'w1:p2', name: '', status: 'done', cwd: `${R}/b`, title: '', session: '', workspace: '' }])
  })
})

describe('Undo during a launch', () => {
  it('stops at the next step and closes the pane; the row stays stopped; no failure message', async () => {
    const store = createStore(openDb(':memory:'))
    const calls: string[][] = []; const sent: string[] = []
    let release!: () => void
    const held = new Promise<void>((res) => { release = res })
    const exec = async (cmd: string, args: string[]) => {
      calls.push([cmd, ...args])
      if (args[0] === 'agent' && args[1] === 'start') await held
      if (args[0] === 'workspace') return JSON.stringify({ result: { workspaces: [{ label: 'Lily', workspace_id: 'wL' }] } })
      if (args[0] === 'tab') return JSON.stringify({ result: { root_pane: { pane_id: 'wL:p9' } } })
      return '{}'
    }
    const d = { store, exec, send: async (t: string) => { sent.push(t) } }
    const r = startSession(d, { text: 'x', project: 'hub', isNew: false, at: '2026-10-30T10:00:00.000Z' })
    await new Promise((res) => setTimeout(res, 10))
    expect(stopSession(d, 1)).toBe(true)
    release()
    await r.launch
    expect(calls.some((c) => c[1] === 'agent' && c[2] === 'prompt')).toBe(false)
    expect(calls.filter((c) => c[1] === 'pane' && c[2] === 'close').length).toBeGreaterThan(0)
    expect((store.db.prepare('SELECT status FROM lily_sessions').get() as any).status).toBe('stopped')
    expect(sent).toEqual([])
  })
  it('a pane that will not close tells him', async () => {
    const store = createStore(openDb(':memory:')); const sent: string[] = []
    store.db.prepare("INSERT INTO lily_sessions (name, pane, cwd, text, status, started_at) VALUES ('lily-1', 'wL:p9', '/root', 'x', 'running', 'x')").run()
    const exec = async () => { throw new Error('nope') }
    expect(stopSession({ store, exec, send: async (t: string) => { sent.push(t) } }, 1)).toBe(true)
    await new Promise((res) => setTimeout(res, 10))
    expect(sent[0]).toContain("Couldn't close lily-1")
    expect(store.db.prepare('SELECT status, pane FROM lily_sessions').get()).toEqual({ status: 'stop_failed', pane: 'wL:p9' })
    expect(resolveEntries(store, ['session:1'])).toHaveLength(1)
  })
  it('Undo during a launch whose close fails still never sends the brief', async () => {
    const store = createStore(openDb(':memory:')); const calls: string[][] = []; let release = () => {}
    const exec = async (_c: string, a: string[]) => {
      calls.push(a)
      if (a[0] === 'workspace' && a[1] === 'list') return JSON.stringify({ result: { workspaces: [{ label: 'Lily', workspace_id: 'wL' }] } })
      if (a[0] === 'tab') return JSON.stringify({ result: { root_pane: { pane_id: 'wL:p9' } } })
      if (a[0] === 'agent' && a[1] === 'start') await new Promise<void>((r) => { release = r })
      if (a[0] === 'pane') throw new Error('nope')
      return '{}'
    }
    const s = startSession({ store, exec, send: async () => {} }, { text: 'x', project: 'hub', isNew: false, at: '2026-10-30T10:00:00.000Z' })
    await new Promise((r) => setTimeout(r, 10))
    expect(stopSession({ store, exec, send: async () => {} }, 1)).toBe(true)
    await new Promise((r) => setTimeout(r, 10))
    release(); await s.launch
    expect(calls.some((a) => a[0] === 'agent' && a[1] === 'prompt')).toBe(false)
    expect((store.db.prepare('SELECT status FROM lily_sessions').get() as any).status).toBe('stop_failed')
  })
  it('Undo during a launch closes the pane once', async () => {
    const store = createStore(openDb(':memory:')); const calls: string[][] = []; let release = () => {}
    const exec = async (_c: string, a: string[]) => {
      calls.push(a)
      if (a[0] === 'workspace' && a[1] === 'list') return JSON.stringify({ result: { workspaces: [{ label: 'Lily', workspace_id: 'wL' }] } })
      if (a[0] === 'tab') return JSON.stringify({ result: { root_pane: { pane_id: 'wL:p9' } } })
      if (a[0] === 'agent' && a[1] === 'start') await new Promise<void>((r) => { release = r })
      return '{}'
    }
    const s = startSession({ store, exec, send: async () => {} }, { text: 'x', project: 'hub', isNew: false, at: '2026-10-30T10:00:00.000Z' })
    await new Promise((r) => setTimeout(r, 10))
    stopSession({ store, exec, send: async () => {} }, 1)
    await new Promise((r) => setTimeout(r, 10))
    release(); await s.launch
    expect(calls.filter((a) => a[0] === 'pane' && a[1] === 'close')).toHaveLength(1)
  })
})

describe('review round 2', () => {
  const at = '2026-10-30T10:00:00.000Z'
  const fakeExec = (fail?: (a: string[]) => boolean) => {
    const calls: string[][] = []
    const exec = async (cmd: string, args: string[]) => {
      calls.push([cmd, ...args])
      if (fail?.(args)) throw Object.assign(new Error(`Command failed: ${args.join(' ')}`), { code: 1 })
      if (args[0] === 'workspace' && args[1] === 'list') { await new Promise((r) => setTimeout(r, 5)); return JSON.stringify({ result: { workspaces: [] } }) }
      if (args[0] === 'workspace') return JSON.stringify({ result: { workspace: { workspace_id: 'wL' } } })
      if (args[0] === 'tab') return JSON.stringify({ result: { root_pane: { pane_id: 'wL:p9' } } })
      return '{}'
    }
    return { exec, calls }
  }
  it('two starts at once get different new folders and one workspace', async () => {
    const store = createStore(openDb(':memory:')); const { exec, calls } = fakeExec()
    const d = { store, exec }
    const a = startSession(d, { text: 'x', project: 'collision proof zz', isNew: true, at })
    const b = startSession(d, { text: 'y', project: 'collision proof zz', isNew: true, at })
    await Promise.all([a.launch, b.launch])
    const cwds = (store.db.prepare('SELECT cwd FROM lily_sessions').all() as { cwd: string }[]).map((r) => r.cwd)
    expect(new Set(cwds).size).toBe(2)
    expect(calls.filter((c) => c[1] === 'workspace' && c[2] === 'create')).toHaveLength(1)
  })
  it('a launch failing after the tab opened closes the pane', async () => {
    const store = createStore(openDb(':memory:')); const { exec, calls } = fakeExec((a) => a[0] === 'agent' && a[1] === 'start')
    await startSession({ store, exec }, { text: 'x', project: 'hub', isNew: false, at }).launch
    expect(calls.some((c) => c[1] === 'pane' && c[2] === 'close' && c[3] === 'wL:p9')).toBe(true)
    expect((store.db.prepare('SELECT status FROM lily_sessions').get() as any).status).toBe('failed')
  })
  it('a failed command never logs his words', async () => {
    const store = createStore(openDb(':memory:')); const { exec } = fakeExec((a) => a[0] === 'agent' && a[1] === 'prompt')
    const seen: string[] = []; const orig = console.error
    console.error = (...x: unknown[]) => { seen.push(x.join(' ')) }
    try {
      await startSession({ store, exec }, { text: 'PRIVATE-CLIENT-WORDS', project: 'hub', isNew: false, at }).launch
      await tellAgent({ store, exec }, [ag('n', 'idle', 't')], 'n', 'PRIVATE-CLIENT-WORDS').launch
    } finally { console.error = orig }
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.join(' ')).not.toContain('PRIVATE-CLIENT-WORDS')
  })
})

describe('Undo before any side effect of a new project', () => {
  it('stops after mkdir: stack-init and tab never run', async () => {
    const store = createStore(openDb(':memory:')); const calls: string[] = []; let release = () => {}
    const exec = async (c: string, a: string[]) => {
      calls.push(`${c} ${a[0]}`)
      if (c === 'mkdir') await new Promise<void>((r) => { release = r })
      return '{}'
    }
    const s = startSession({ store, exec, send: async () => {} }, { text: 'x', project: 'undo proof zz', isNew: true, at: '2026-10-30T10:00:00.000Z' })
    await new Promise((r) => setTimeout(r, 5))
    stopSession({ store, exec, send: async () => {} }, 1)
    release(); await s.launch
    expect(calls).toEqual(['mkdir -p'])
  })
})

describe('peerUid', () => {
  const head = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n'
  // 0xC350 = 50000, 0x2256 = 8790
  const row = (l: string, r: string, uid: number) => `   0: ${l} ${r} 01 00000000:00000000 00:00000000 00000000  ${uid}        0 1 1 ff\n`
  const t = head + row('0100007F:C351', '0100007F:2256', 1001) + row('0100007F:C350', '0100007F:2256', 0) + row('0100007F:2256', '0100007F:C350', 0)
  it('reads the uid of the matching client side', () => {
    expect(peerUid(50000, 8790, t)).toBe(0)
    expect(peerUid(50001, 8790, t)).toBe(1001)
  })
  it('unknown or missing port is null, so callers refuse', () => {
    expect(peerUid(50002, 8790, t)).toBeNull()
    expect(peerUid(undefined, 8790, t)).toBeNull()
  })
  // A closed or closing client socket reads as uid 0: it must not pass as root.
  const dying = (st: string, uid: number, inode: number) => head + `   0: 0100007F:C350 0100007F:2256 ${st} 00000000:00000000 00:00000000 00000000  ${uid}        0 ${inode} 1 ff\n`
  it.each([['08', 0, 42], ['05', 0, 42], ['06', 0, 0], ['01', 0, 0], ['08', 1001, 42]])('state %s, uid %i, inode %i is null', (st, uid, inode) => {
    expect(peerUid(50000, 8790, dying(st, uid, inode))).toBeNull()
  })
  it('a live root row stays uid 0', () => {
    expect(peerUid(50000, 8790, dying('01', 0, 42))).toBe(0)
  })
})

