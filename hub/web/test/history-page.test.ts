import { describe, it, expect, vi, beforeEach } from 'vitest'

// Same harness as books-card.test.ts: hooks mocked, effects run by hand.
const hk = vi.hoisted(() => ({ slots: [] as unknown[], idx: 0, effects: [] as (() => unknown)[] }))
vi.mock('preact/hooks', () => ({
  useState: (init: unknown) => {
    const i = hk.idx++
    if (!(i in hk.slots)) hk.slots[i] = typeof init === 'function' ? (init as () => unknown)() : init
    return [hk.slots[i], (v: unknown) => { hk.slots[i] = typeof v === 'function' ? (v as (o: unknown) => unknown)(hk.slots[i]) : v }]
  },
  useRef: () => ({ current: null }),
  useEffect: (f: () => unknown, deps?: unknown[]) => { hk.effects.push(Object.assign(f, { deps })) },
}))
vi.mock('../src/api', () => ({ api: { history: vi.fn() }, ApiError: class extends Error {} }))

import type { VNode } from 'preact'
import { api } from '../src/api'
import { HistoryPage } from '../src/cards/HistoryPage'
import { isoDay } from '../src/time'
import { addDays, dayLabel, type HistoryDay } from '../src/historyView'

type V = VNode<any>
function text(v: unknown): string {
  if (v == null || typeof v === 'boolean') return ''
  if (Array.isArray(v)) return v.map(text).join(' ')
  if (typeof v !== 'object') return String(v)
  const n = v as V
  if (typeof n.type === 'function') return text((n.type as (p: unknown) => unknown)(n.props))
  return text(n.props?.children)
}
const kids = (n: V) => (typeof n.type === 'function' ? (n.type as (p: unknown) => unknown)(n.props) : n.props?.children)
function findAll(v: unknown, pred: (n: V) => boolean, out: V[] = []): V[] {
  if (v == null || typeof v !== 'object') return out
  if (Array.isArray(v)) { for (const c of v) findAll(c, pred, out); return out }
  const n = v as V
  if (pred(n)) out.push(n)
  return findAll(kids(n), pred, out)
}
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }
const hist = api.history as unknown as ReturnType<typeof vi.fn>

const empty = (day: string): HistoryDay => ({
  day, food: { kcal: 0, proteinG: 0, kcalTarget: null, meals: [] }, weight: { kg: null, weekChangeKg: null },
  health: { sleepMin: null, steps: null, restingHr: null }, books: [], work: { blocks: 0, focusMin: 0, done: [] },
})
const TODAY = isoDay(new Date().toISOString())
const YESTERDAY = addDays(TODAY, -1)

function mount() {
  hk.slots = []
  const m = {
    tree: null as unknown,
    effects: [] as (() => unknown)[],
    render() { hk.idx = 0; hk.effects = []; m.tree = (HistoryPage as any)({}); m.effects = hk.effects.slice() },
    // Run the effects whose deps changed since last run (the harness has no scheduler).
    ran: new Map<number, unknown[] | undefined>(),
    run() { m.effects.forEach((e, i) => { const d = (e as any).deps as unknown[] | undefined; const prev = m.ran.get(i); if (!m.ran.has(i) || !prev || !d || d.some((x, j) => x !== prev[j])) { m.ran.set(i, d); e() } }) },
    text: () => text(m.tree).replace(/\s+/g, ' ').trim(),
    dayKey: (day: string) => findAll(m.tree, (n) => n.type === 'button' && n.props?.class === 'hday' && n.props['aria-label'] === label(day))[0],
    btn: (aria: string) => findAll(m.tree, (n) => n.type === 'button' && n.props?.['aria-label'] === aria)[0],
  }
  return m
}
const label = (day: string) => text(findAll(mount().tree, () => false)) || new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`)).replace(',', '')
async function settle(m: ReturnType<typeof mount>) { m.run(); await flush(); m.render() }

beforeEach(() => { hist.mockReset(); hk.slots = []; hk.effects = [] })

describe('HistoryPage', () => {
  it('opens on yesterday and fetches it', async () => {
    hist.mockResolvedValue(empty(YESTERDAY))
    const m = mount(); m.render(); await settle(m)
    expect(hist).toHaveBeenCalledTimes(1)
    expect(hist).toHaveBeenCalledWith(YESTERDAY)
  })
  it('picking a day key fetches that day, and the picked key is the pressed one', async () => {
    hist.mockImplementation(async (d: string) => empty(d))
    const m = mount(); m.render(); await settle(m)
    const other = addDays(TODAY, -3)
    m.dayKey(other).props.onClick()
    m.render(); await settle(m)
    expect(hist).toHaveBeenLastCalledWith(other)
    expect(m.dayKey(other).props['aria-pressed']).toBe(true)
    expect(m.dayKey(YESTERDAY).props['aria-pressed']).toBe(false)
  })
  it('right after a tap, the last day\'s numbers are not shown under the new day', async () => {
    hist.mockImplementation(async (d: string) => ({ ...empty(d), health: { sleepMin: null, steps: 9999, restingHr: null } }))
    const m = mount(); m.render(); await settle(m)
    expect(m.text()).toContain('9,999 steps')
    // looked up without m.dayKey: its label helper re-mounts and wipes the state under test
    findAll(m.tree, (n) => n.type === 'button' && n.props?.class === 'hday' && n.props['aria-label'] === dayLabel(addDays(TODAY, -3)))[0].props.onClick()
    m.render()
    expect(m.text()).not.toContain('9,999 steps')
    expect(m.text()).toContain('Loading')
  })
  it('an empty day keeps all five cards in order, each saying Nothing logged', async () => {
    hist.mockResolvedValue(empty(YESTERDAY))
    const m = mount(); m.render(); await settle(m)
    const cards = findAll(m.tree, (n) => n.type === 'section').map((n) => n.props['aria-label'])
    expect(cards).toEqual(['Food', 'Weight', 'Health', 'Books', 'Work'])
    expect((m.text().match(/Nothing logged/g) ?? []).length).toBe(5)
  })
  it('a full day shows its numbers with units', async () => {
    hist.mockResolvedValue({
      ...empty(YESTERDAY),
      food: { kcal: 1850, proteinG: 112, kcalTarget: 2100, meals: [{ name: 'Porridge', kcal: 320, proteinG: 12, at: '2026-11-06T08:00:00.000Z' }] },
      weight: { kg: 68.6, weekChangeKg: -0.4 }, health: { sleepMin: 450, steps: 7421, restingHr: 58 },
      books: [{ bookId: 1, title: 'Dune', pages: 30, minutes: 45, how: 'pages' }], work: { blocks: 3, focusMin: 135, done: [{ title: 'Invoice Acme', lane: 'client' }] },
    })
    const m = mount(); m.render(); await settle(m)
    for (const s of ['1,850 kcal · 112 g protein', 'Porridge', '320 kcal', '68.6 kg', '−0.4 on the week', '7h 30m', '7,421 steps', '58 bpm', 'Dune', '30 pages · 45m', 'from pages', '3 · 2h 15m', '1 done', 'Invoice Acme'])
      expect(m.text()).toContain(s)
    expect(m.text()).not.toContain('Nothing logged')
  })
  it('‹ goes back a week and fetches the day 7 earlier; › is off on the first strip', async () => {
    hist.mockImplementation(async (d: string) => empty(d))
    const m = mount(); m.render(); await settle(m)
    expect(m.btn('Next week').props.disabled).toBe(true)
    m.btn('Previous week').props.onClick()
    m.render(); await settle(m)
    expect(hist).toHaveBeenLastCalledWith(addDays(YESTERDAY, -7))
    expect(m.btn('Next week').props.disabled).toBe(false)
  })
  it('a failed load says so and Try again fetches again', async () => {
    hist.mockRejectedValueOnce(new Error('x')).mockResolvedValue(empty(YESTERDAY))
    const m = mount(); m.render(); await settle(m)
    expect(m.text()).toContain("Couldn't load this day")
    findAll(m.tree, (n) => n.type === 'button' && text(n) === 'Try again')[0].props.onClick()
    m.render(); await settle(m)
    expect(hist).toHaveBeenCalledTimes(2)
    expect(m.text()).not.toContain("Couldn't load")
  })
})
