import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { keepJobNotes, readTail, refreshSessions, type TailReader } from '../src/sessionInfo.js'
import type { Exec } from '../src/stack.js'

const ID = '6d9b2d4c-e940-4b5b-987a-4e8950de87be'
const human = (text: string, timestamp: string) => ({ type: 'user', entrypoint: 'cli', origin: { kind: 'human' }, timestamp, message: { content: text } })
const asst = (text: string, timestamp: string) => ({ type: 'assistant', timestamp, message: { content: [{ type: 'text', text }] } })
const reader = (lines: unknown[], o: { cut?: boolean; missing?: boolean; raw?: string } = {}): TailReader => ({
  find: () => (o.missing ? null : '/fake.jsonl'),
  tail: () => ({ text: o.raw ?? lines.map((l) => JSON.stringify(l)).join('\n'), cut: !!o.cut }),
})

describe('readTail', () => {
  it('last activity ignores bookkeeping lines; prompts ignore tool results and non-human lines', () => {
    const t = readTail(ID, reader([
      human('first ask', '2026-10-31T10:00:00.000Z'),
      asst('did it', '2026-10-31T10:01:00.000Z'),
      { type: 'user', entrypoint: 'cli', origin: { kind: 'human' }, timestamp: '2026-10-31T10:02:00.000Z', message: { content: [{ type: 'tool_result', content: 'WEBTEXT' }] } },
      { type: 'user', entrypoint: 'cli', origin: { kind: 'human' }, timestamp: '2026-10-31T10:03:00.000Z', message: { content: '<pasted_content id="1">brief' } },
      { type: 'user', entrypoint: 'sdk', origin: { kind: 'agent' }, timestamp: '2026-10-31T10:04:00.000Z', message: { content: 'automatic' } },
      { type: 'mode', timestamp: '2026-10-31T23:00:00.000Z' },
      { type: 'ai-title', timestamp: '2026-10-31T23:30:00.000Z' },
      { type: 'bridge-session', timestamp: '2026-10-31T23:40:00.000Z' },
    ]))!
    expect(t.lastActive).toBe('2026-10-31T10:04:00.000Z')
    expect(t.lastPromptAt).toBe('2026-10-31T10:00:00.000Z')
    expect(t.prompts).toEqual(['first ask'])
    expect(t.lastAssistant).toBe('did it')
    expect(JSON.stringify(t)).not.toContain('WEBTEXT')
  })
  it('keeps the last 5 prompts, each clipped to 500 chars', () => {
    const lines = Array.from({ length: 7 }, (_, i) => human(`p${i} ${'x '.repeat(400)}`, `2026-10-31T10:0${i}:00.000Z`))
    const t = readTail(ID, reader(lines))!
    expect(t.prompts).toHaveLength(5)
    expect(t.prompts[0].startsWith('p2')).toBe(true)
    expect(t.prompts.every((p) => p.length <= 500)).toBe(true)
  })
  it('drops a cut first line, skips malformed lines', () => {
    const raw = ['{"type":"user","entry', JSON.stringify(human('kept', '2026-10-31T10:00:00.000Z')), 'not json {', JSON.stringify(asst('ok', '2026-10-31T10:01:00.000Z'))].join('\n')
    const t = readTail(ID, reader([], { cut: true, raw }))!
    expect(t.prompts).toEqual(['kept'])
    expect(t.lastActive).toBe('2026-10-31T10:01:00.000Z')
  })
  it('looks further back when bookkeeping fills the last 512 KB, and only then', () => {
    const seen: number[] = []
    const reader: TailReader = { find: (id) => id, tail: (_p, bytes) => { seen.push(bytes); return { text: bytes > 512 * 1024 ? JSON.stringify(asst('older', '2026-10-30T21:48:00.000Z')) : JSON.stringify({ type: 'attachment', timestamp: '2026-10-31T04:00:00.000Z' }), cut: true } } }
    expect(readTail(ID, { ...reader, tail: (p, b) => { const r = reader.tail(p, b); return { ...r, text: `cut\n${r.text}` } } })?.lastActive).toBe('2026-10-30T21:48:00.000Z')
    expect(seen).toEqual([512 * 1024, 8 << 20])
  })
  it('missing file and non-UUID id give null; a non-UUID id never reaches the reader', () => {
    expect(readTail(ID, reader([], { missing: true }))).toBeNull()
    let touched = false
    const r: TailReader = { find: () => { touched = true; return null }, tail: () => ({ text: '', cut: false }) }
    expect(readTail('../../etc/passwd', r)).toBeNull()
    expect(readTail('', r)).toBeNull()
    expect(touched).toBe(false)
  })
})

describe('refreshSessions', () => {
  it('a closing lily- job copies its notes once; the scaffold and named projects stay out', () => {
    const root = mkdtempSync(join(tmpdir(), 'notes-')); const notes = join(root, 'keep')
    const job = join(root, 'lily-20261031-1458'); mkdirSync(join(job, 'vault/Plans'), { recursive: true })
    for (const f of ['Home.md', 'Inbox.md', 'Plans/cinema.md', 'Plans/x.png']) writeFileSync(join(job, 'vault', f), 'n')
    keepJobNotes(job, notes)
    expect(readdirSync(join(notes, 'lily-20261031-1458'), { recursive: true }).sort()).toEqual(['Plans', 'Plans/cinema.md'])
    const named = join(root, 'cinema'); mkdirSync(join(named, 'vault'), { recursive: true }); writeFileSync(join(named, 'vault/a.md'), 'n')
    keepJobNotes(named, notes); expect(existsSync(join(notes, 'cinema'))).toBe(false)
    const lookalike = join(root, 'lily-app'); mkdirSync(join(lookalike, 'vault'), { recursive: true }); writeFileSync(join(lookalike, 'vault/a.md'), 'n')
    keepJobNotes(lookalike, notes); expect(existsSync(join(notes, 'lily-app'))).toBe(false)
    expect(() => keepJobNotes(join(root, 'lily-20200101-0000'), notes)).not.toThrow()
  })

  it('refresh keeps notes for a closed or stopped job, not a running or old one; one bad file does not stop the rest', async () => {
    const root = mkdtempSync(join(tmpdir(), 'notes-')); const notes = join(root, 'keep')
    const job = (n: string) => { const c = join(root, n); mkdirSync(join(c, 'vault/a.md'), { recursive: true }); writeFileSync(join(c, 'vault/z.md'), 'n'); return c }
    const store = createStore(openDb(':memory:'))
    const add = (cwd: string, status: string, at: string) => store.db.prepare("INSERT INTO lily_sessions (name, pane, cwd, text, status, started_at) VALUES ('n', '', ?, 'x', ?, ?)").run(cwd, status, at)
    const recent = '2026-10-31T10:00:00.000Z'
    add(job('lily-20261031-1000'), 'stopped', recent); add(job('lily-20261031-1001'), 'closed', recent); add(job('lily-20261031-1002'), 'starting', recent); add(job('lily-20261001-1003'), 'stopped', '2026-10-01T10:00:00.000Z')
    await refreshSessions({ store, ai: { nameSession: async () => 'x' } as any, exec: (async () => JSON.stringify({ result: { agents: [] } })) as Exec, now: '2026-10-31T12:00:00.000Z', notesDir: notes })
    expect(readdirSync(notes).sort()).toEqual(['lily-20261031-1000', 'lily-20261031-1001'])
    expect(existsSync(join(notes, 'lily-20261031-1000/z.md'))).toBe(true)
  })

  it('her session rows follow the panes: gone = closed, back = running, an empty list changes nothing', async () => {
    const store = createStore(openDb(':memory:'))
    const add = (name: string, status: string) => store.db.prepare("INSERT INTO lily_sessions (name, pane, cwd, text, status, started_at) VALUES (?, '', '/root/x', 'x', ?, '2026-10-31T10:00:00.000Z')").run(name, status)
    add('lily-1', 'running'); add('lily-2', 'running'); add('lily-3', 'closed'); add('lily-4', 'stopped'); add('lily-5', 'starting')
    const statuses = () => (store.db.prepare('SELECT status FROM lily_sessions ORDER BY id').all() as { status: string }[]).map((r) => r.status)
    const list = (names: string[]) => (async () => JSON.stringify({ result: { agents: names.map((name, i) => ({ pane_id: `p${i}`, name, agent_status: 'idle', cwd: '/root/x' })) } })) as Exec
    const ai = { nameSession: async () => 'x' } as any
    await refreshSessions({ store, ai, exec: list([]), now: '2026-10-31T12:00:00.000Z' })
    expect(statuses()).toEqual(['running', 'running', 'closed', 'stopped', 'starting'])
    await refreshSessions({ store, ai, exec: list(['lily-2', 'lily-3']), now: '2026-10-31T12:00:00.000Z' })
    expect(statuses()).toEqual(['closed', 'running', 'running', 'stopped', 'starting'])
  })
  const NOW = '2026-10-31T12:00:00.000Z'
  const agentList = (sessions: [string, string][]) => JSON.stringify({ result: { agents: sessions.map(([id, st], i) => ({ pane_id: `p${i}`, agent_status: st, cwd: '/root/x', agent_session: { value: id }, workspace_id: 'w1' })) } })
  const setup = (opts: { names?: (i: number) => string | Error; sessions?: [string, string][]; rd?: (id: string) => unknown[] } = {}) => {
    const store = createStore(openDb(':memory:'))
    const calls: { prompts: string[]; lastAssistant: string }[] = []
    const ai = { nameSession: async (i: { prompts: string[]; lastAssistant: string }) => { calls.push(i); const r = (opts.names ?? (() => 'Hub sessions card'))(calls.length); if (r instanceof Error) throw r; return r } }
    const exec: Exec = async () => agentList(opts.sessions ?? [[ID, 'idle']])
    const rd = opts.rd ?? (() => [human('fix the card', '2026-10-31T11:00:00.000Z'), asst('on it', '2026-10-31T11:01:00.000Z')])
    const reader: TailReader = { find: (id) => id, tail: (id) => ({ text: rd(id).map((l) => JSON.stringify(l)).join('\n'), cut: false }) }
    const run = (now = NOW) => refreshSessions({ store, ai, exec, now, reader })
    const row = (id = ID) => store.db.prepare('SELECT * FROM session_info WHERE session_id = ?').get(id) as any
    return { store, calls, run, row }
  }

  it('names an active unnamed session and stores the timestamps', async () => {
    const t = setup(); await t.run()
    expect(t.row()).toMatchObject({ name: 'Hub sessions card', last_active: '2026-10-31T11:01:00.000Z', last_prompt_at: '2026-10-31T11:00:00.000Z', named_at: NOW })
    expect(t.calls).toEqual([{ prompts: ['fix the card'], lastAssistant: 'on it' }])
  })
  it('does not name an inactive session but still records its times', async () => {
    const t = setup({ rd: () => [human('old', '2026-10-30T00:00:00.000Z')] }); await t.run()
    expect(t.calls).toHaveLength(0)
    expect(t.row()).toMatchObject({ name: null, last_active: '2026-10-30T00:00:00.000Z' })
  })
  it('renames only when the prompt changed AND the name is over 20 min old', async () => {
    let prompt = '2026-10-31T11:00:00.000Z'
    const t = setup({ names: (i) => `Name ${i}`, rd: () => [human('p', prompt)] })
    await t.run()
    await t.run('2026-10-31T12:10:00.000Z') // same prompt: no call
    expect(t.calls).toHaveLength(1)
    prompt = '2026-10-31T12:05:00.000Z'
    await t.run('2026-10-31T12:10:00.000Z') // new prompt, named 10 min ago: no call
    expect(t.calls).toHaveLength(1)
    prompt = '2026-10-31T12:30:00.000Z'
    await t.run('2026-10-31T12:31:00.000Z') // new prompt, named 31 min ago
    expect(t.calls).toHaveLength(2)
    expect(t.row().name).toBe('Name 2')
  })
  it('a prompt sent during the 20 minutes still renames once they are up', async () => {
    let prompt = '2026-10-31T11:00:00.000Z'
    const t = setup({ names: (i) => `Name ${i}`, rd: () => [human('p', prompt)] })
    await t.run()
    prompt = '2026-10-31T12:05:00.000Z'
    await t.run('2026-10-31T12:10:00.000Z') // too soon, but the new prompt time gets stored
    await t.run('2026-10-31T12:25:00.000Z')
    expect(t.calls).toHaveLength(2)
  })
  it('sessions that keep failing do not starve the rest', async () => {
    const ids = [1, 2, 3, 4, 5, 6].map((n) => `${ID.slice(0, -1)}${n}`)
    const t = setup({ names: (i) => (i <= 4 ? '' : 'Good name'), sessions: ids.map((id): [string, string] => [id, 'idle']) })
    await t.run()
    expect(t.calls).toHaveLength(4)
    await t.run('2026-10-31T12:01:00.000Z')
    expect(t.calls).toHaveLength(6)
    expect(t.row(ids[5]).name).toBe('Good name')
    expect(t.row(ids[0]).name).toBeNull()
  })
  it('with no typed prompt in the tail, a newer reply renames', async () => {
    let at = '2026-10-31T11:00:00.000Z'
    const t = setup({ names: (i) => `Name ${i}`, rd: () => [asst('now doing y', at)] })
    await t.run()
    at = '2026-10-31T12:20:00.000Z'
    await t.run('2026-10-31T12:30:00.000Z')
    expect(t.row().name).toBe('Name 2')
  })
  it('names from the reply alone when no typed prompt is in the tail; skips when there is neither', async () => {
    const reply = setup({ rd: () => [asst('built the card', '2026-10-31T11:00:00.000Z')] })
    await reply.run()
    expect(reply.calls).toEqual([{ prompts: [], lastAssistant: 'built the card' }])
    const none = setup({ rd: () => [{ type: 'user', timestamp: '2026-10-31T11:00:00.000Z', message: { content: [{ type: 'tool_result', content: 'x' }] } }] })
    await none.run()
    expect(none.calls).toHaveLength(0)
  })
  it('makes at most 4 AI calls per run', async () => {
    const ids = Array.from({ length: 6 }, (_, i) => `6d9b2d4c-e940-4b5b-987a-4e8950de87b${i}`)
    const t = setup({ sessions: ids.map((i): [string, string] => [i, 'working']) }); await t.run()
    expect(t.calls).toHaveLength(4)
  })
  it('an AI failure keeps the old name and logs only the error code', async () => {
    const t = setup({ names: (i) => (i === 1 ? 'Good name' : Object.assign(new Error('PRIVATE-WORDS'), { code: 'E_BOOM' })) })
    await t.run()
    t.store.db.prepare('UPDATE session_info SET named_at = ?, last_prompt_at = ? WHERE session_id = ?').run('2026-10-31T09:00:00.000Z', 'x', ID)
    const seen: string[] = []; const orig = console.error
    console.error = (...a: unknown[]) => { seen.push(a.join(' ')) }
    try { await t.run() } finally { console.error = orig }
    expect(t.row().name).toBe('Good name')
    expect(seen.join(' ')).toContain('E_BOOM')
    expect(seen.join(' ')).not.toContain('PRIVATE-WORDS')
  })
  it('rejects empty and key-shaped names, clips to 60', async () => {
    const a = setup({ names: () => '   ' }); await a.run(); expect(a.row().name).toBeNull()
    const b = setup({ names: () => `Deploy ${'k'.repeat(30)} now` }); await b.run(); expect(b.row().name).toBeNull()
    const c = setup({ names: () => 'word '.repeat(20).trim() }); await c.run(); expect(c.row().name!.length).toBeLessThanOrEqual(60)
  })
  it('skips agents without a UUID session id', async () => {
    const t = setup({ sessions: [['', 'working'], ['../x', 'working']] }); await t.run()
    expect(t.calls).toHaveLength(0)
  })
})
