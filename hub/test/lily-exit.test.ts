import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { refreshSessions, type TailReader } from '../src/sessionInfo.js'
import { stopSession, tellAgent, type Exec } from '../src/stack.js'

const SID = '6d9b2d4c-e940-4b5b-987a-4e8950de87be'
const NOW = '2026-11-03T12:00:00.000Z'
const ago = (min: number) => new Date(Date.parse(NOW) - min * 60_000).toISOString()
const reader = (text: string, at: string): TailReader => ({
  find: () => '/fake.jsonl',
  tail: () => ({ text: JSON.stringify({ type: 'assistant', timestamp: at, message: { content: [{ type: 'text', text }] } }), cut: false }),
})
const setup = (names: string[] = ['lily-1']) => {
  const store = createStore(openDb(':memory:'))
  for (const n of names) store.db.prepare("INSERT INTO lily_sessions (name, pane, cwd, text, status, started_at) VALUES (?, 'p1', '/root/x', 'x', 'running', ?)").run(n, ago(500))
  return store
}
const run = async (store: ReturnType<typeof setup>, status: string, text: string, min: number, name = 'lily-1') => {
  const calls: string[][] = []
  const exec: Exec = async (_c, args) => {
    calls.push(args)
    return JSON.stringify({ result: { agents: [{ pane_id: 'p1', name, agent_status: status, cwd: '/root/x', agent_session: { value: SID } }] } })
  }
  await refreshSessions({ store, ai: { nameSession: async () => '' } as any, exec, now: NOW, reader: reader(text, ago(min)) })
  return calls
}
const row = (store: ReturnType<typeof setup>) => store.db.prepare('SELECT status, agent_session FROM lily_sessions WHERE id = 1').get() as { status: string; agent_session: string }

describe('closing a finished Lily session', () => {
  it('a bold **DONE — x** status line counts too', async () => {
    const s = setup(); await run(s, 'idle', 'all set\n**DONE — shipped**', 31); expect(row(s).status).toBe('closed')
  })
  it('idle + DONE + 31 min quiet: pane closed, status closed, session id kept', async () => {
    const s = setup(); const calls = await run(s, 'idle', 'ok\nDONE — fixed it', 31)
    expect(calls).toContainEqual(['pane', 'close', 'p1'])
    expect(row(s)).toEqual({ status: 'closed', agent_session: SID })
  })
  it('29 min quiet: kept', async () => {
    const s = setup(); const calls = await run(s, 'idle', 'DONE — x', 29)
    expect(calls.some((a) => a[0] === 'pane')).toBe(false); expect(row(s).status).toBe('running')
  })
  it('WAITING last line: kept', async () => {
    const s = setup(); await run(s, 'idle', 'DONE — a\nWAITING — b', 90); expect(row(s).status).toBe('running')
  })
  it('working: kept', async () => {
    const s = setup(); await run(s, 'working', 'DONE — x', 90); expect(row(s).status).toBe('running')
  })
  it('an agent not in lily_sessions is never closed', async () => {
    const s = setup(); const calls = await run(s, 'idle', 'DONE — x', 90, 'builder-9')
    expect(calls.some((a) => a[0] === 'pane')).toBe(false)
  })
})

describe('reopening on a follow-up', () => {
  const closed = (session: string | null) => {
    const s = setup(); s.db.prepare("UPDATE lily_sessions SET status = 'closed', agent_session = ? WHERE id = 1").run(session); return s
  }
  it('closed row with agent_session: tab create, agent start --resume, prompt; row running', async () => {
    const s = closed(SID); const calls: string[][] = []
    const exec: Exec = async (_c, args) => {
      calls.push(args)
      if (args[0] === 'workspace') return JSON.stringify({ result: { workspaces: [{ workspace_id: 'w1', label: 'Lily projects' }] } })
      if (args[0] === 'tab') return JSON.stringify({ result: { root_pane: { pane_id: 'p9' } } })
      return '{}'
    }
    const t = tellAgent({ store: s, exec }, [], 'lily-1', 'one more thing')
    expect(t.reply).toBe('Reopening lily-1 to pass that on.')
    await t.launch
    expect(calls.find((a) => a[0] === 'tab')).toEqual(['tab', 'create', '--workspace', 'w1', '--cwd', '/root/x', '--label', 'lily-1', '--no-focus'])
    expect(calls.find((a) => a[0] === 'agent' && a[1] === 'start')).toContain(SID)
    expect(calls.find((a) => a[0] === 'agent' && a[1] === 'start')).toContain('--resume')
    expect(calls.find((a) => a[0] === 'agent' && a[1] === 'prompt')).toEqual(['agent', 'prompt', 'lily-1', 'one more thing'])
    expect(s.db.prepare('SELECT status, pane FROM lily_sessions WHERE id = 1').get()).toEqual({ status: 'running', pane: 'p9' })
  })
  it('a second quick tell while it reopens opens no second tab', async () => {
    const s = closed(SID); let tabs = 0
    const exec: Exec = async (_c, args) => {
      if (args[0] === 'workspace') return JSON.stringify({ result: { workspaces: [{ workspace_id: 'w1', label: 'Lily projects' }] } })
      if (args[0] === 'tab') { tabs++; return JSON.stringify({ result: { root_pane: { pane_id: 'p9' } } }) }
      return '{}'
    }
    const a = tellAgent({ store: s, exec }, [], 'lily-1', 'one'), b = tellAgent({ store: s, exec }, [], 'lily-1', 'two')
    expect(b.reply).toBe('lily-1 is still opening. Tell it again in a minute.')
    await a.launch; await b.launch
    expect(tabs).toBe(1)
  })
  it('a Stop tapped while it reopens wins: the row stays stopped, the new pane closes', async () => {
    const s = closed(SID); const calls: string[][] = []
    const exec: Exec = async (_c, args) => {
      calls.push(args)
      if (args[0] === 'workspace') return JSON.stringify({ result: { workspaces: [{ workspace_id: 'w1', label: 'Lily projects' }] } })
      if (args[0] === 'tab') return JSON.stringify({ result: { root_pane: { pane_id: 'p9' } } })
      if (args[0] === 'agent' && args[1] === 'start') stopSession({ store: s, exec }, 1) // he taps Stop while Claude starts
      return '{}'
    }
    await tellAgent({ store: s, exec }, [], 'lily-1', 'one').launch
    expect((s.db.prepare('SELECT status FROM lily_sessions WHERE id = 1').get() as { status: string }).status).toBe('stopped')
    expect(calls.some((a) => a[0] === 'agent' && a[1] === 'prompt')).toBe(false)
  })
  it('a starting row cut off by a restart (over 10 min old) reopens instead of "still opening" for ever', () => {
    const s = closed(SID); s.db.prepare("UPDATE lily_sessions SET status = 'starting', started_at = ? WHERE id = 1").run(new Date(Date.now() - 11 * 60_000).toISOString())
    const t = tellAgent({ store: s, exec: async () => '{}' }, [], 'lily-1', 'hi')
    expect(t.reply).toBe('Reopening lily-1 to pass that on.')
  })
  it('closed row without agent_session: old reply', () => {
    const s = closed(null)
    const t = tellAgent({ store: s, exec: async () => '{}' }, [], 'lily-1', 'hi')
    expect(t.reply).toContain('has closed, so I didn\'t send that')
  })
})
