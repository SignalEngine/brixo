import { describe, it, expect, vi, beforeEach } from 'vitest'

// The pure views split out of the app cards for the desk. Hooks mocked as in books-card.test.ts: the walk calls each component as a function.
const hk = vi.hoisted(() => ({ slots: [] as unknown[], idx: 0 }))
vi.mock('preact/hooks', () => ({
  useState: (init: unknown) => {
    const i = hk.idx++
    if (!(i in hk.slots)) hk.slots[i] = typeof init === 'function' ? (init as () => unknown)() : init
    return [hk.slots[i], (v: unknown) => { hk.slots[i] = v }]
  },
  useRef: () => ({ current: null }),
  useEffect: () => {},
}))
vi.mock('../src/api', () => ({ api: {}, ApiError: class extends Error {} }))

import { h } from 'preact'
import type { VNode } from 'preact'
import { DailyList } from '../src/cards/DailyCard'
import { FoodHero } from '../src/cards/LifeRings'
import { NO_NIGHT, NightHead } from '../src/cards/RecoveryCard'
import { ShoppingView } from '../src/cards/ShoppingCard'
import { SpaCard, SpaCheck } from '../src/cards/SpaCard'
import { TaskList } from '../src/cards/TaskList'
import { WaterView } from '../src/cards/WaterCard'
import type { DailyToday, Spa, Task, Water } from '../src/types'
import { Check } from '../src/ui/Check'
import { MoreMenu } from '../src/ui/MoreMenu'
import { litres } from '../src/waterView'

type V = VNode<any>
const kids = (n: V) => (typeof n.type === 'function' ? (n.type as (p: unknown) => unknown)(n.props) : n.props?.children)
function findAll(v: unknown, pred: (n: V) => boolean, out: V[] = []): V[] {
  if (v == null || typeof v !== 'object') return out
  if (Array.isArray(v)) { for (const c of v) findAll(c, pred, out); return out }
  const n = v as V
  if (pred(n)) out.push(n)
  return findAll(kids(n), pred, out)
}
function text(v: unknown): string {
  if (v == null || typeof v === 'boolean') return ''
  if (Array.isArray(v)) return v.map(text).join(' ')
  if (typeof v !== 'object') return String(v)
  return text(kids(v as V)).replace(/\s+/g, ' ') // the walk joins text nodes with spaces
}
const tag = (name: string) => (n: V) => n.type === name
const cls = (c: string) => (n: V) => typeof n.type === 'string' && String(n.props.class ?? '').split(' ').includes(c)
beforeEach(() => { hk.slots = []; hk.idx = 0 })

const spa: Spa = { headcount: 3, checkedAt: '2026-11-01T08:40:00.000Z', updatedAt: '2026-11-01T08:30:00.000Z', busyness: 'Quiet', temps: [], nextHour: null, forecast: [], today: [] }
const task = (id: number, o: Partial<Task> = {}): Task => ({ id, title: `Task ${id}`, side: 'life', lane: null, estMinutes: null, pinned: false, parentTitle: null, important: false, ...o } as Task)
const noop = () => {}

describe('SpaCard readOnly', () => {
  it('readOnly: no Check now', () => {
    expect(findAll(h(SpaCard, { spa, readOnly: true }), (n) => n.type === SpaCheck)).toHaveLength(0)
    expect(findAll(h(SpaCard, { spa, reload: noop, readOnly: true }), (n) => n.type === SpaCheck)).toHaveLength(0)
  })
})

describe('TaskList readOnly', () => {
  const props = { tasks: [task(1), task(2, { estMinutes: 15 }), task(3)], grouped: false, doneIds: new Set<number>(), onToggle: noop, onDrop: noop, onMove: noop, onEdit: noop }
  it('readOnly: no menu, no hint, one tick box per task, the row keeps 4 columns', () => {
    const v = h(TaskList, { ...props, onPick: noop, readOnly: true })
    expect(findAll(v, (n) => n.type === MoreMenu)).toHaveLength(0)
    expect(findAll(v, cls('hint'))).toHaveLength(0)
    expect(findAll(v, (n) => n.type === Check)).toHaveLength(3)
    for (const row of findAll(v, cls('row'))) expect((row.props.children as unknown[]).length).toBe(4)
  })
  it('the app: a menu per task and the hint', () => {
    const v = h(TaskList, { ...props, onPick: noop })
    expect(findAll(v, (n) => n.type === MoreMenu)).toHaveLength(3)
    expect(findAll(v, cls('hint'))).toHaveLength(1)
  })
})

describe('FoodHero', () => {
  const target = (t: number) => ({ target: t }) as never
  it('kcal left', () => { const t = text(h(FoodHero, { kcal: 1200, target: target(2000) })); expect(t).toContain('800'); expect(t).toContain('kcal left') })
  it('over', () => { const t = text(h(FoodHero, { kcal: 2120, target: target(2000) })); expect(t).toContain('120'); expect(t).toContain('over') })
  it('no target', () => { expect(text(h(FoodHero, { kcal: 500, target: null }))).toContain('Add height, age and weight to get a calorie target.') })
})

describe('NightHead', () => {
  it('430 minutes reads 7h 10m, with bed and wake', () => {
    const t = text(h(NightHead, { night: { asleep_min: 430, bed: '23:40', wake: '07:05' } as never }))
    expect(t).toContain('Last night'); expect(t).toContain('7h 10m'); expect(t).toContain('23:40 to 07:05')
    expect(t).not.toContain('nap')
  })
  it('a nap and the day shape are added when given', () => {
    const t = text(h(NightHead, { night: { asleep_min: 430, bed: '23:40', wake: '07:05' } as never, napMin: 25, dayShape: 'A short night.' }))
    expect(t).toContain('nap'); expect(t).toContain('A short night.')
  })
  it('NO_NIGHT is the app text', () => { expect(NO_NIGHT).toBe('No night in yet. It shows here after the watch syncs.') })
})

describe('ShoppingView', () => {
  const items = [{ id: 1, item: 'Milk', qty: null }, { id: 2, item: 'Onion powder', qty: '1 jar' }]
  it('readOnly: the rows, no button, no form', () => {
    const v = h(ShoppingView, { items, readOnly: true })
    expect(text(v)).toContain('Milk'); expect(text(v)).toContain('1 jar')
    expect(findAll(v, tag('button'))).toHaveLength(0); expect(findAll(v, tag('form'))).toHaveLength(0)
  })
  it('the app: two buttons a row, wired, and the children (the add form) after the rows', () => {
    const bought = vi.fn(), remove = vi.fn()
    const v = h(ShoppingView, { items, onBought: bought, onRemove: remove, children: h('form', {}) })
    const b = findAll(v, tag('button'))
    expect(b).toHaveLength(4)
    b[0].props.onClick(); b[1].props.onClick()
    expect(bought).toHaveBeenCalledWith(items[0]); expect(remove).toHaveBeenCalledWith(items[0])
    expect(findAll(v, tag('form'))).toHaveLength(1)
  })
  it('empty: the app text', () => {
    expect(text(h(ShoppingView, { items: [], readOnly: true }))).toContain('Nothing to buy. Add items here or ask Brixo what you need for a dish.')
  })
})

describe('WaterView', () => {
  it('the bottle says litres of the goal', () => {
    const w: Water = { ml: 1200, goal: 2000, base: 2000, extras: [], heatC: null, glass: 300, byNow: 1000, lastId: null }
    const svg = findAll(h(WaterView, { w, risen: true }), tag('svg'))[0]
    expect(svg.props['aria-label']).toContain(`${litres(1200)} litres of ${litres(2000)}`)
    expect(findAll(h(WaterView, { w, risen: true }), tag('button'))).toHaveLength(0)
  })
})

describe('DailyList', () => {
  const dailies: DailyToday[] = [{ id: 1, title: 'Stretch', done: false, streak: 0 }, { id: 2, title: 'Shower', done: true, streak: 3 }]
  it('a row click ticks that daily; no menu unless one is given', () => {
    const onTick = vi.fn()
    const v = h(DailyList, { dailies, allDone: false, err: null, onTick })
    const rows = findAll(v, cls('daily'))
    expect(rows).toHaveLength(2)
    const el = {}
    rows[1].props.onClick({ target: { closest: () => null }, currentTarget: { querySelector: () => el } })
    expect(onTick).toHaveBeenCalledWith(dailies[1], el)
    rows[0].props.onClick({ target: { closest: () => ({}) }, currentTarget: { querySelector: () => el } }) // a click on the box itself: the box's own handler ticks
    expect(onTick).toHaveBeenCalledTimes(1)
    expect(findAll(v, (n) => n.type === MoreMenu)).toHaveLength(0)
    expect(findAll(v, (n) => n.type === Check)).toHaveLength(2)
  })
  it('the menu, the error and the children are drawn when given', () => {
    const v = h(DailyList, { dailies, allDone: true, err: 'Could not save that tick', onTick: noop, menu: h(MoreMenu, { name: 'dailies', actions: [] }), children: h('aside', {}) })
    expect(findAll(v, (n) => n.type === MoreMenu)).toHaveLength(1)
    expect(text(v)).toContain('Could not save that tick')
    expect(findAll(v, tag('aside'))).toHaveLength(1)
    expect(findAll(v, cls('sentence'))).toHaveLength(1)
  })
})
