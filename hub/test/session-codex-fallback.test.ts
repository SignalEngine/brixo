import { describe, expect, it, vi } from 'vitest'
import { openDb } from '../src/db.js'
import { codexHandoffMarker, codexSessionIn } from '../src/codexSession.js'
import { firstTurnQuota } from '../src/sessionQuota.js'
import { createStore } from '../src/store.js'
import { reopenById, startSession, stopSession, type Exec } from '../src/stack.js'

const AT = '2026-12-19T06:25:00.000Z'
const KEYWORDS = { product: 'Anker 555 owner reviews', experience: 'monitors stay connected after sleep', drawback: 'USB-C dock drops monitor', sources: 'Reddit', range: 'All-time experiences' }
const CASE = { text: 'Compare USB-C docks', project: null, isNew: true, at: AT, productResearch: true as const }
const UUID = 'e3402e5c-fd5f-4c7d-a677-d10ab94da1a9'

function fixture() {
  const store = createStore(openDb(':memory:'))
  const calls: string[][] = []
  let tabs = 0
  const exec: Exec = async (_cmd, args) => {
    calls.push(args)
    if (args[0] === 'workspace') return JSON.stringify({ result: { workspaces: [{ label: 'Brixo', workspace_id: 'w1' }] } })
    if (args[0] === 'tab') return JSON.stringify({ result: { root_pane: { pane_id: `w1:p${++tabs}` } } })
    return '{}'
  }
  const fallback = { knownLimit: vi.fn(() => false), afterFirstPrompt: vi.fn(async () => 'unknown' as 'unknown' | 'rejected' | 'worked') }
  return { store, calls, exec, fallback, deps: { store, exec, fallback, researchKeywords: async () => KEYWORDS } }
}

describe('Codex session fallback', () => {
  it('uses Codex for a known Claude limit, publishes the preview once, and reopens Codex with its own session ID', async () => {
    const r = fixture()
    r.fallback.knownLimit.mockReturnValue(true)
    await startSession(r.deps, CASE).launch
    expect(r.calls.filter(c => c[0] === 'agent' && c[1] === 'start').map(c => [c[2], c[4]])).toEqual([['brixo-1', 'codex']])
    expect(r.store.db.prepare('select runner, status from lily_sessions').get()).toEqual({ runner: 'codex', status: 'running' })
    expect(r.store.db.prepare("select count(*) as n from lily_turns where text like '%research keywords%'").get()).toEqual({ n: 1 })
    r.store.db.prepare("update lily_sessions set status='closed', agent_session=?").run(UUID)
    await reopenById(r.deps, 1, 'Try the smaller dock').launch
    const second = r.calls.filter(c => c[0] === 'agent' && c[1] === 'start').at(-1)
    expect(second).toContain('codex')
    expect(second).toContain('resume')
    expect(second).toContain(UUID)
    expect(r.calls.at(-1)).toEqual(['agent', 'prompt', 'brixo-1', 'Try the smaller dock'])
  })

  it('closes a quota-rejected Claude pane before retrying one brief under the same name', async () => {
    const r = fixture()
    r.fallback.afterFirstPrompt.mockResolvedValue('rejected')
    await startSession(r.deps, CASE).launch
    const starts = r.calls.filter(c => c[0] === 'agent' && c[1] === 'start')
    const prompts = r.calls.filter(c => c[0] === 'agent' && c[1] === 'prompt')
    expect(starts.map(c => [c[2], c[4]])).toEqual([['brixo-1', 'claude'], ['brixo-1', 'codex']])
    expect(r.calls.indexOf(starts[1])).toBeGreaterThan(r.calls.findIndex(c => c[0] === 'pane' && c[1] === 'close'))
    expect(prompts[1][3]).toContain(prompts[0][3].split('\nBrixo internal Claude handoff ID:')[0])
    expect(r.store.db.prepare('select count(*) as n from lily_sessions').get()).toEqual({ n: 1 })
    expect(r.store.db.prepare("select count(*) as n from lily_turns where text like '%research keywords%'").get()).toEqual({ n: 1 })
  })

  it('keeps partially worked jobs on Claude and reports that they paused', async () => {
    const r = fixture()
    r.fallback.afterFirstPrompt.mockResolvedValue('worked')
    await startSession(r.deps, CASE).launch
    expect(r.calls.filter(c => c[0] === 'agent' && c[1] === 'start').map(c => c[4])).toEqual(['claude'])
    expect(r.store.db.prepare("select text from lily_turns where text like '%paused%'").get()).toBeDefined()
  })

  it('reports a Codex startup failure without starting Claude or retrying', async () => {
    const r = fixture()
    r.fallback.knownLimit.mockReturnValue(true)
    const send = vi.fn(async () => {})
    const exec: Exec = (cmd, args, timeout) => {
      if (args[0] === 'agent' && args[1] === 'start') {
        r.calls.push(args)
        return Promise.reject(new Error('Codex is unavailable'))
      }
      return r.exec(cmd, args, timeout)
    }
    await startSession({ ...r.deps, exec, send }, CASE).launch
    expect(r.calls.filter(c => c[0] === 'agent' && c[1] === 'start').map(c => c[4])).toEqual(['codex'])
    expect(r.store.db.prepare('select status from lily_sessions').get()).toEqual({ status: 'failed' })
    expect(send).toHaveBeenCalledWith(expect.stringContaining('starting Codex'))
  })

  it('also routes non-shopping source research to Codex without a product keyword preview', async () => {
    const r = fixture()
    r.fallback.knownLimit.mockReturnValue(true)
    await startSession(r.deps, { ...CASE, text: 'Research how warehouse dispatch works', productResearch: undefined, research: true }).launch
    expect(r.calls.filter(c => c[0] === 'agent' && c[1] === 'start').map(c => c[4])).toEqual(['codex'])
    expect(r.store.db.prepare("select count(*) as n from lily_turns where text like '%research keywords%'").get()).toEqual({ n: 0 })
  })

  it('leaves other jobs and unrelated Claude errors on the existing path', async () => {
    const r = fixture()
    r.fallback.knownLimit.mockReturnValue(true)
    await startSession(r.deps, { ...CASE, productResearch: undefined }).launch
    expect(r.calls.filter(c => c[0] === 'agent' && c[1] === 'start').map(c => c[4])).toEqual(['claude'])
    expect(r.fallback.afterFirstPrompt).not.toHaveBeenCalled()
  })

  it('allows Undo while the quota check is running', async () => {
    const r = fixture()
    r.fallback.afterFirstPrompt.mockImplementation(async () => { stopSession(r.deps, 1); return 'rejected' })
    await startSession(r.deps, CASE).launch
    expect(r.calls.filter(c => c[0] === 'agent' && c[1] === 'start').map(c => c[4])).toEqual(['claude'])
    expect(r.store.db.prepare('select status from lily_sessions').get()).toEqual({ status: 'stopped' })
  })
})

describe('trusted Claude quota evidence', () => {
  const submitted = Date.parse(AT)
  const quota = {
    type: 'assistant', timestamp: AT, isApiErrorMessage: true, error: 'rate_limit',
    message: { model: '<synthetic>', content: [{ type: 'text', text: "You've hit your weekly limit · resets Dec 20, 11am (UTC)" }] },
  }
  const action = { type: 'assistant', timestamp: AT, message: { model: 'claude-opus-5-5', content: [{ type: 'tool_use', name: 'Read' }] } }
  const lines = (...events: unknown[]) => events.map(event => JSON.stringify(event)).join('\n')

  it('replays a rejected first prompt only when no other assistant work is present', () => {
    expect(firstTurnQuota(lines(quota), submitted)).toBe('rejected')
    expect(firstTurnQuota(lines(action, quota), submitted)).toBe('worked')
    expect(firstTurnQuota(lines(quota, action), submitted)).toBe('worked')
  })

  it('checks that the real prompt contains the same Hub marker', () => {
    const marker = 'Brixo internal Claude handoff ID: verified'
    const user = { type: 'user', timestamp: AT, message: { content: [{ type: 'text', text: `Job brief\n${marker}` }] } }
    expect(firstTurnQuota(lines(user, quota), submitted, marker)).toBe('rejected')
    expect(firstTurnQuota(lines(quota), submitted, marker)).toBe('unknown')
    expect(firstTurnQuota(lines(user, quota), submitted, 'another job')).toBe('unknown')
  })

  it('does not use a quota rejection from a different user turn', () => {
    const marker = 'Brixo internal Claude handoff ID: verified'
    const user = { type: 'user', timestamp: AT, message: { content: marker } }
    const later = { ...user, message: { content: 'Another job' } }
    expect(firstTurnQuota(lines(quota, user), submitted, marker)).toBe('unknown')
    expect(firstTurnQuota(lines(user, later, quota), submitted, marker)).toBe('unknown')
    expect(firstTurnQuota(lines(user, quota, later), submitted, marker)).toBe('worked')
  })

  it('ignores a user, an ordinary model quoting the error and a non-quota API error', () => {
    expect(firstTurnQuota(lines({ ...quota, type: 'user' }), submitted)).toBe('unknown')
    expect(firstTurnQuota(lines({ ...quota, isApiErrorMessage: false }), submitted)).toBe('unknown')
    expect(firstTurnQuota(lines({ ...quota, error: 'authentication' }), submitted)).toBe('unknown')
    expect(firstTurnQuota(lines(quota), submitted + 1)).toBe('unknown')
  })
})

it('identifies only the Codex transcript whose user prompt has the matching Hub token', () => {
  const marker = codexHandoffMarker(UUID)
  const session = JSON.stringify({ type: 'session_meta', payload: { id: UUID } })
  const input = (role: string, text: string) => JSON.stringify({ type: 'response_item', payload: { type: 'message', role, content: [{ type: 'input_text', text }] } })
  expect(codexSessionIn(`${session}\n${input('user', `Run this job.\n${marker}\nKeep it private.`)}`, UUID)).toBe(UUID)
  expect(codexSessionIn(`${session}\n${input('assistant', marker)}`, UUID)).toBeNull()
  expect(codexSessionIn(`${session}\n${input('user', 'An unrelated job')}`, UUID)).toBeNull()
})
