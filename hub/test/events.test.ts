import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { eventsOn, recordEvent } from '../src/events.js'
import { ingestText, removeEntry } from '../src/ingest.js'
import { mealLog } from '../src/create.js'
import { runProposal, saveProposals } from '../src/proposals.js'
import { startSession, stopSession, tellPane, type Exec, type SessionAgent } from '../src/stack.js'
import { MEAL, fakeAi } from './fakes.js'

const AT = '2026-11-07T17:00:00.000Z'
const all = (db: ReturnType<typeof openDb>) => db.prepare('SELECT at, kind, text FROM lily_events ORDER BY id').all() as { at: string; kind: string; text: string }[]
const okExec: Exec = async (_c, args) => (args[0] === 'workspace' ? JSON.stringify({ result: { workspaces: [{ label: 'Lily', workspace_id: 'wL' }] } }) : args[0] === 'tab' ? JSON.stringify({ result: { root_pane: { pane_id: 'wL:p9' } } }) : '{}')
const agent = { pane: 'p1', label: 'Template tests', cwd: '/root/x', status: 'idle' } as unknown as SessionAgent

describe('events', () => {
  it('recordEvent clips to 200 and eventsOn reads one London day oldest first', () => {
    const db = openDb(':memory:')
    recordEvent(db, '2026-11-07T23:30:00.000Z', 'meal', 'x'.repeat(300))
    recordEvent(db, '2026-11-07T10:00:00.000Z', 'meal', 'early')
    recordEvent(db, '2026-11-08T00:30:00.000Z', 'meal', 'other day') // 00:30 UTC on the 8th is still the 8th in London (GMT)
    expect(eventsOn(db, '2026-11-07').map((e) => e.text.length)).toEqual([5, 200])
    expect(eventsOn(db, '2026-11-08').map((e) => e.text)).toEqual(['other day'])
  })
  it('a meal log writes one meal event', () => {
    const s = createStore(openDb(':memory:'))
    mealLog(s, { ...MEAL, description: 'broccoli', kcal: 30, proteinG: 3 }, 'broccoli', AT)
    expect(all(s.db)).toEqual([{ at: AT, kind: 'meal', text: 'Logged broccoli (30 kcal, 3 g protein)' }])
  })
  it('removing an entry writes one removed event, a missing key writes none', () => {
    const s = createStore(openDb(':memory:'))
    const m = mealLog(s, MEAL, 'toast', AT)
    s.db.prepare('DELETE FROM lily_events').run()
    expect(removeEntry(s, 'log_999', AT)).toBe(false)
    expect(all(s.db)).toEqual([])
    expect(removeEntry(s, `log_${m.id}`, AT)).toBe(true)
    expect(all(s.db).map((e) => [e.kind, e.text])).toEqual([['removed', expect.stringMatching(/^Removed meal: toast/)]])
  })
  it('R6: a session start is journaled only after the launch succeeds; a failed one writes none', async () => {
    const s = createStore(openDb(':memory:'))
    const d = { store: s, exec: okExec }
    const st = startSession(d, { text: 'research the goblin comic '.repeat(10), project: 'lily-test', isNew: true, at: AT })
    expect(all(s.db)).toHaveLength(0) // not before the launch is up
    await st.launch
    expect(all(s.db)).toHaveLength(1)
    expect(all(s.db)[0]).toMatchObject({ kind: 'session', text: expect.stringMatching(/^Started session brixo-1 in lily-test: research the goblin/) })
    expect(all(s.db)[0].text.length).toBeLessThan(140)
    const s2 = createStore(openDb(':memory:'))
    await startSession({ store: s2, exec: async () => { throw new Error('herdr down') } }, { text: 'x', project: 'lily-test', isNew: true, at: AT }).launch
    expect(all(s2.db)).toHaveLength(0)
  })
  it('a tell writes one session event; a failed tell none; a capped start none', async () => {
    const s = createStore(openDb(':memory:'))
    const d = { store: s, exec: okExec }
    await tellPane(d, agent, 'run the tests').launch
    expect(all(s.db).at(-1)).toMatchObject({ kind: 'session', text: 'Told session Template tests: run the tests' })
    const before = all(s.db).length
    await tellPane({ store: s, exec: async () => { throw new Error('down') } }, agent, 'again').launch
    expect(all(s.db)).toHaveLength(before)
    s.setSetting('stack_starts_day', '2026-11-07:999')
    startSession(d, { text: 'x', project: null, isNew: false, at: AT })
    expect(all(s.db)).toHaveLength(before)
  })
  it('R6: a stop is journaled once the pane is closed, trusted; a failed close writes none', async () => {
    const s = createStore(openDb(':memory:'))
    const d = { store: s, exec: okExec }
    await startSession(d, { text: 'x', project: 'lily-test', isNew: true, at: AT }).launch
    const n = all(s.db).length
    const closes: string[] = []
    const closing = { store: s, exec: (async (_c, a) => { closes.push(a.join(' ')); return '{}' }) as Exec }
    stopSession(closing, 1)
    expect(all(s.db)).toHaveLength(n) // not yet
    await new Promise((r) => setTimeout(r, 10))
    expect(all(s.db).at(-1)).toMatchObject({ kind: 'session', text: 'Stopped session brixo-1' })
    expect(s.db.prepare("SELECT untrusted FROM lily_events WHERE text = 'Stopped session brixo-1'").get()).toEqual({ untrusted: 0 })
    const f = createStore(openDb(':memory:'))
    await startSession({ store: f, exec: okExec }, { text: 'x', project: 'lily-test', isNew: true, at: AT }).launch
    const m = all(f.db).length
    stopSession({ store: f, exec: async (_c, a) => { if (a[0] === 'pane') throw new Error('close failed'); return '{}' } }, 1)
    await new Promise((r) => setTimeout(r, 10))
    expect(all(f.db)).toHaveLength(m)
  })
  it('R1: meal, removal, session start and told events are untrusted; only code-only text is trusted', async () => {
    const s = createStore(openDb(':memory:'))
    mealLog(s, MEAL, 'toast', AT)
    await startSession({ store: s, exec: okExec }, { text: 'x', project: 'lily-test', isNew: true, at: AT }).launch
    await tellPane({ store: s, exec: okExec }, agent, 'hi').launch
    expect(s.db.prepare('SELECT kind, untrusted FROM lily_events ORDER BY id').all()).toEqual([{ kind: 'meal', untrusted: 1 }, { kind: 'session', untrusted: 1 }, { kind: 'session', untrusted: 1 }])
  })
  it('R6: typed "remove the toast" through ingestText journals one removal at the shared choke point', async () => {
    const s = createStore(openDb(':memory:'))
    const m = mealLog(s, MEAL, 'toast', AT)
    s.db.prepare('DELETE FROM lily_events').run()
    await ingestText(s, fakeAi({ actions: [{ type: 'remove', key: `log_${m.id}` }] as never }), 'remove the toast', AT)
    expect(all(s.db).map((e) => [e.kind, e.text])).toEqual([['removed', expect.stringMatching(/^Removed meal: toast/)]])
    expect(s.db.prepare("SELECT untrusted FROM lily_events WHERE kind = 'removed'").get()).toEqual({ untrusted: 1 })
  })
  it('a proposal run writes a done event with the first reply line, only for code-built kinds', () => {
    const s = createStore(openDb(':memory:'))
    const [p] = saveProposals(s, [{ type: 'task', title: 'Ring the dentist', side: 'life', lane: null } as never], AT)
    runProposal(s, p.id, AT)
    expect(all(s.db).map((e) => [e.kind, e.text])).toEqual([['done', 'Task: Ring the dentist (life)']])
    const [q] = saveProposals(s, [{ type: 'worked', minutes: 30, lane: 'own' }], AT)
    runProposal(s, q.id, AT)
    expect(all(s.db)).toHaveLength(1)
  })
  it('a typed meal through ingestText writes exactly one meal event', async () => {
    const s = createStore(openDb(':memory:'))
    await ingestText(s, fakeAi({ actions: [{ type: 'meal', ...MEAL }] as never }), 'toast', AT)
    expect(all(s.db).map((e) => e.kind)).toEqual(['meal'])
  })
})
