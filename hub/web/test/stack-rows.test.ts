import { describe, it, expect } from 'vitest'
import { stackRows, stackSummary, ago } from '../src/cards/StackCard'

type A = { pane: string; name: string; status: string; title: string; label?: string; space?: string; lastActive?: string | null; active?: boolean }
const a = (name: string, status: string, o: Partial<A> = {}): A => ({ pane: `p-${name}`, name, status, title: '', space: 'Hub', lastActive: null, active: true, ...o })
const view = (agents: A[], starting: string[] = [], lily: { key: string; name: string }[] = []) => ({ agents, starting, lily })
const names = (v: ReturnType<typeof stackRows>) => v.spaces.map((s) => [s.space, s.rows.map((r) => r.name)])

describe('stackRows', () => {
  it('inside a workspace: Starting, Working, Waiting on you, Finished; newest first within a status', () => {
    const v = stackRows(view([
      a('d', 'done', { lastActive: '2026-10-31T09:00:00Z' }), a('i', 'idle', { lastActive: '2026-10-31T11:00:00Z' }), a('w', 'working'), a('b', 'blocked'),
    ], ['lily-9'], []))
    expect(v.spaces.find((s) => s.space === 'Hub')!.rows.map((r) => [r.name, r.group])).toEqual([['w', 'Working'], ['b', 'Waiting on you'], ['i', 'Finished'], ['d', 'Finished']])
    expect(v.spaces.find((s) => s.space === 'Brixo')!.rows.map((r) => [r.name, r.group])).toEqual([['lily-9', 'Starting']])
  })
  it('an unknown status lands under Waiting on you, after known ones', () => {
    const v = stackRows(view([a('x', 'weird'), a('b', 'blocked')]))
    expect(v.spaces[0].rows.map((r) => [r.name, r.group])).toEqual([['b', 'Waiting on you'], ['x', 'Waiting on you']])
  })
  it('workspaces with starting or working rows come first, then newest activity', () => {
    const v = stackRows(view([
      a('quiet-new', 'idle', { space: 'B', lastActive: '2026-10-31T11:00:00Z' }),
      a('quiet-old', 'idle', { space: 'C', lastActive: '2026-10-31T10:00:00Z' }),
      a('busy', 'working', { space: 'D' }),
    ]))
    expect(v.spaces.map((s) => s.space)).toEqual(['D', 'B', 'C'])
    expect(stackRows(view([a('q', 'idle', { space: 'B' })], ['lily-1'])).spaces.map((s) => s.space)).toEqual(['Brixo', 'B'])
  })
  it('older rows are hidden and counted until asked for; a workspace with only older rows disappears', () => {
    const agents = [a('now', 'working'), a('old', 'done', { space: 'Gone', active: false, lastActive: '2026-10-01T00:00:00Z' })]
    const v = stackRows(view(agents))
    expect(names(v)).toEqual([['Hub', ['now']]])
    expect(v.older).toBe(1)
    const all = stackRows(view(agents), true)
    expect(all.spaces.map((s) => s.space).sort()).toEqual(['Gone', 'Hub'])
    expect(all.older).toBe(1)
  })
  it('label prefers the card label, then title, then name', () => {
    const v = stackRows(view([a('n1', 'idle', { label: 'Named' , title: 'T' }), a('n2', 'blocked', { title: 'Only title' }), a('n3', 'done')]))
    expect(v.spaces[0].rows.map((r) => r.label).sort()).toEqual(['Named', 'Only title', 'n3'])
  })
  it('working rows have no Tell and no Close; Lily rows have Stop and no Close; others get Close', () => {
    const v = stackRows(view([a('w', 'working'), a('lily-3', 'idle'), a('plain', 'idle')], [], [{ key: 'session:3', name: 'lily-3' }]))
    const r = Object.fromEntries(v.spaces[0].rows.map((x) => [x.name, x]))
    expect([r.w.tell, r.w.close, r.w.stopKey]).toEqual([false, false, null])
    expect([r['lily-3'].tell, r['lily-3'].close, r['lily-3'].stopKey]).toEqual([true, false, 'session:3'])
    expect([r.plain.tell, r.plain.close, r.plain.stopKey]).toEqual([true, true, null])
  })
  it('starting rows have no Close', () => {
    expect(stackRows(view([], ['lily-1'])).spaces[0].rows[0]).toMatchObject({ close: false, tell: false, group: 'Starting', space: 'Brixo' })
  })
  it('empty gives no spaces', () => { expect(stackRows(view([]))).toEqual({ spaces: [], older: 0 }) })
})

describe('stackSummary and ago', () => {
  it('counts active rows only', () => {
    const s = view([a('w1', 'working'), a('w2', 'working'), a('b', 'blocked'), a('f1', 'idle'), a('f2', 'done'), a('f3', 'done'), a('old', 'done', { active: false })])
    expect(stackSummary(s)).toBe('2 working · 1 waiting · 3 finished')
  })
  it('nothing active', () => {
    expect(stackSummary(view([]))).toBe('nothing active')
    expect(stackSummary(view([a('old', 'done', { active: false })]))).toBe('nothing active')
  })
  it('ago', () => {
    const now = Date.parse('2026-10-31T12:00:00Z')
    expect([ago('2026-10-31T11:55:00Z', now), ago('2026-10-31T10:00:00Z', now), ago('2026-10-29T12:00:00Z', now), ago(null, now)]).toEqual(['5m ago', '2h ago', '2d ago', ''])
  })
})
