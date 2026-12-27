import { BooksCard } from '../src/cards/BooksCard'
import { MailCard } from '../src/cards/MailCard'
import { Upcoming } from '../src/cards/Upcoming'
import { Clock } from '../src/Work'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'

// Hooks mocked as in books-card.test.ts: state lives in slots, effects are captured and run by hand, a re-render is a second call.
const hk = vi.hoisted(() => ({ slots: [] as unknown[], idx: 0, effects: [] as ((() => unknown) & { deps?: unknown[] })[] }))
vi.mock('preact/hooks', () => ({
  useState: (init: unknown) => {
    const i = hk.idx++
    if (!(i in hk.slots)) hk.slots[i] = typeof init === 'function' ? (init as () => unknown)() : init
    return [hk.slots[i], (v: unknown) => { hk.slots[i] = typeof v === 'function' ? (v as (o: unknown) => unknown)(hk.slots[i]) : v }]
  },
  useRef: () => ({ current: null }),
  useEffect: (f: () => unknown, deps?: unknown[]) => { hk.effects.push(Object.assign(f, { deps })) },
}))
vi.mock('../src/api', () => ({ api: { tickDaily: vi.fn(), hooverState: vi.fn(), waterAdd: vi.fn() }, ApiError: class extends Error {} }))

import type { VNode } from 'preact'
import { api } from '../src/api'
import { HeaterCard } from '../src/cards/HeaterCard'
import { HistoryPage } from '../src/cards/HistoryPage'
import { SpotifyCard } from '../src/cards/SpotifyCard'
import { DailyList } from '../src/cards/DailyCard'
import { HooverView } from '../src/cards/HooverCard'
import { FoodHero } from '../src/cards/LifeRings'
import { NO_NIGHT, NightHead } from '../src/cards/RecoveryCard'
import { ShoppingView } from '../src/cards/ShoppingCard'
import { SpaCard } from '../src/cards/SpaCard'
import { TaskList } from '../src/cards/TaskList'
import { WaterView } from '../src/cards/WaterCard'
import { AppCard } from '../src/desk/AppCard'
import { DeskEngineer } from '../src/cards/DeskEngineer'
import { APP_FIXTURES } from '../src/desk/appFixtures'
import { CARD_APPS, type Card, type CardApp } from '../src/desk/faceState'
import { EMPTY_DAILIES } from '../src/lifeView'
import { WAITING } from '../src/recoveryView'
import { MoreMenu } from '../src/ui/MoreMenu'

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
  return text(kids(v as V)).replace(/\s+/g, ' ')
}
const cls = (c: string) => (n: V) => typeof n.type === 'string' && String(n.props.class ?? '').split(' ').includes(c)
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }
const mocked = (f: unknown) => f as ReturnType<typeof vi.fn>

const onClose = vi.fn(), onTouch = vi.fn()
// One render: the component is called again with the same slots, like a re-render.
const draw = (card: Card, leaving = false) => { hk.idx = 0; hk.effects = []; return AppCard({ card, leaving, onClose, onTouch }) as V }
const fit = (v: V) => findAll(v, cls('desk-app-fit'))[0]
beforeEach(() => { hk.slots = []; hk.idx = 0; hk.effects = []; vi.clearAllMocks(); vi.stubGlobal('matchMedia', () => ({ matches: true })) }) // the Work clock asks about reduced motion
afterEach(() => { vi.useRealTimers() })

const VIEW: Record<CardApp, unknown> = { spa: SpaCard, kcal: FoodHero, tasks: DailyList, hoover: HooverView, sleep: NightHead, shopping: ShoppingView, water: WaterView, habits: DailyList, health: FoodHero, music: SpotifyCard, heaters: HeaterCard, history: HistoryPage, reminders: Upcoming, reading: BooksCard, mail: MailCard, work: Clock, engineer: DeskEngineer }
const cases = CARD_APPS.flatMap((app) => (['ok', 'empty', 'long'] as const).map((state) => [app, state] as const))

describe('AppCard', () => {
  it.each(cases)('%s %s: the app card frame around the real app component', (app, state) => {
    const card = APP_FIXTURES[app][state]
    const v = draw(card)
    expect(v.type).toBe('div'); expect(v.props.class).toBe('desk-card desk-app')
    expect(v.props['data-kind']).toBe('app'); expect(v.props['data-app']).toBe(app); expect(v.props['data-state']).toBe(card.state)
    expect(v.props['data-leaving']).toBeUndefined()
    expect(fit(v).props.inert).toBe(!['habits', 'tasks', 'water', 'music', 'heaters', 'history', 'reminders', 'reading', 'health', 'mail', 'work', 'engineer'].includes(app)) // water has its +Glass key; the pages scroll
    if (['music', 'heaters', 'history', 'reminders', 'reading', 'mail', 'engineer'].includes(app)) return // they fetch for themselves: desk-tiles.test.ts
    const real = findAll(v, (n) => n.type === VIEW[app]).length
    const bare = state === 'empty' && ['spa', 'tasks', 'sleep', 'habits'].includes(app) // these have no app component for "nothing": one line of the app's own text
    expect(real).toBe(bare ? 0 : 1)
    expect(findAll(v, (n) => n.type === MoreMenu)).toHaveLength(0) // no menus on the desk
  })
  it('a closing card is marked data-leaving', () => { expect(draw(APP_FIXTURES.spa.ok, true).props['data-leaving']).toBe('') })

  it('the Health card: calories big as the app shows them, every row under it; with no target, the app\'s line', () => {
    const ok = text(draw(APP_FIXTURES.health.ok))
    expect(ok).toContain('820 kcal left')
    const long = draw(APP_FIXTURES.health.long)
    for (const r of APP_FIXTURES.health.long.data.rows) for (const part of [r.label, r.value, r.sub]) if (part) expect(text(long)).toContain(part)
    expect(text(findAll(long, (n) => n.type === 'h3'))).toContain('Health')
    expect(text(findAll(draw(APP_FIXTURES.health.ok), cls('desk-health-label')))).toMatch(/Food.*Protein.*Steps.*Burnt.*Sleep/s)
    const bar = findAll(draw(APP_FIXTURES.health.ok), cls('food-bar'))
    expect(bar).toHaveLength(1); expect(bar[0].props.children.props.style.width).toBe(`${(80 / 144) * 100}%`)
    const empty = text(draw(APP_FIXTURES.health.empty))
    expect(empty).toContain('Add height, age and weight to get a calorie target.'); expect(empty).toContain('No night in yet.')
  })
  it('the Health card lays its rows in two columns only when its frame is wide (sideways the frame is the right half); else one column', () => {
    const at = (w: number, h: number) => { hk.slots = []; vi.stubGlobal('window', { innerWidth: w, innerHeight: h }); const v = draw(APP_FIXTURES.health.long); vi.unstubAllGlobals(); return v }
    const wide = at(2000, 500), tall = at(690, 828), phone = at(915, 412) // a phone sideways: the right half is 457 x 412, one column
    const sec = (v: V) => findAll(v, cls('desk-health'))[0]
    expect(sec(wide).props['data-wide']).toBe(''); expect(sec(tall).props['data-wide']).toBeUndefined(); expect(sec(phone).props['data-wide']).toBeUndefined()
    const cols = findAll(wide, cls('desk-health-col')).map((c) => findAll(c, cls('desk-health-label')).map((l) => text(l).trim()))
    expect(cols).toEqual([['Food', 'Protein', 'Steps'], ['Burnt', 'Sleep', 'Training', 'Alcohol']])
    expect(fit(wide).props.style.width).toBe('720px') // Health is a page now (it grows when the charts load): zoom, refitted in the effect; the first paint is the width fit
    expect(fit(wide).props.style.zoom).toBe((2000 * 0.92) / 400); expect(fit(tall).props.style.zoom).toBe((690 * 0.92) / 400)
  })
  it('the sleep card with a nap and no night shows the nap, not "No night in yet"', () => {
    const t = text(draw({ ...APP_FIXTURES.sleep.empty, state: 'ok', data: { night: null, napMin: 25, dayShape: null, healthStatus: APP_FIXTURES.sleep.empty.data.healthStatus } }))
    expect(t).toContain('25 min nap'); expect(t).not.toContain('No night in yet')
  })
  it('the Sleep tile (Hub sends today too) with a nap and no night still shows the nap (review P3)', () => {
    const hs = APP_FIXTURES.sleep.empty.data.healthStatus
    const t = text(draw({ ...APP_FIXTURES.sleep.empty, state: 'ok', data: { night: null, napMin: 25, dayShape: null, healthStatus: hs, today: { night: null, napMin: 25, healthStatus: hs } } } as never))
    expect(t).toContain('25 min nap'); expect(t).not.toContain('No night in yet')
  })
  it('the fixtures hold what the plan lists', () => {
    const d = (app: CardApp, s: 'ok' | 'empty' | 'long') => APP_FIXTURES[app][s].data
    expect(d('spa', 'ok').spa.headcount).toBe(6); expect(d('spa', 'ok').spa.temps).toHaveLength(3); expect(d('spa', 'long').spa.temps).toHaveLength(4)
    expect([d('kcal', 'ok').kcal, d('kcal', 'ok').target.target, d('kcal', 'long').kcal, d('kcal', 'empty').target]).toEqual([1180, 2000, 2120, null])
    expect([d('tasks', 'ok').tasks.length, d('tasks', 'ok').dailies.length, d('tasks', 'long').tasks.length, d('tasks', 'long').dailies.length, d('tasks', 'long').tasks.filter((t: { pinned?: boolean }) => t.pinned).length]).toEqual([4, 5, 12, 9, 2])
    expect([d('hoover', 'ok').state.battery, d('hoover', 'ok').state.rooms.length, d('hoover', 'long').state.rooms.length, d('hoover', 'long').state.active.length, d('hoover', 'empty').state]).toEqual([96, 4, 6, 2, null])
    expect([d('sleep', 'ok').night.asleep_min, d('sleep', 'long').napMin, d('sleep', 'empty').night]).toEqual([430, 25, null])
    expect([d('shopping', 'ok').items.length, d('shopping', 'empty').items.length, d('shopping', 'long').items.length]).toEqual([5, 0, 12])
    expect([d('water', 'ok').water.ml, d('water', 'empty').water.ml, d('water', 'long').water.ml]).toEqual([1200, 0, 2600])
    expect([d('habits', 'ok').dailies.length, d('habits', 'ok').dailies.filter((x: { done: boolean }) => x.done).length, d('habits', 'empty').dailies.length, d('habits', 'long').dailies.length]).toEqual([5, 3, 0, 9])
    expect(APP_FIXTURES.habits.ok.holdMs).toBe(20000)
    for (const app of CARD_APPS) for (const s of ['ok', 'empty', 'long'] as const) { expect(APP_FIXTURES[app][s].kind).toBe('app'); expect(APP_FIXTURES[app][s].app).toBe(app) }
  })

  it('the empty states say what the app says', () => {
    expect(text(draw(APP_FIXTURES.spa.empty))).toContain('No spa reading yet.')
    expect(text(draw(APP_FIXTURES.kcal.empty))).toContain('Add height, age and weight to get a calorie target.')
    expect(text(draw(APP_FIXTURES.tasks.empty))).toContain(EMPTY_DAILIES)
    expect(text(draw(APP_FIXTURES.shopping.empty))).toContain('Nothing to buy.')
    expect(text(draw(APP_FIXTURES.habits.empty))).toContain('No dailies today')
    expect(text(draw({ ...APP_FIXTURES.habits.empty, data: { dailies: [], total: 0 } }))).toContain(EMPTY_DAILIES)
  })
  it('sleep with no night: the watch text when sleep data is not coming in, else the no-night text', () => {
    const e = APP_FIXTURES.sleep.empty
    expect(text(draw({ ...e, data: { ...e.data, healthStatus: { lastData: null, types: ['sleep'] } } }))).toContain(NO_NIGHT)
    hk.slots = []
    expect(text(draw({ ...e, data: { ...e.data, healthStatus: { lastData: null, types: [] } } }))).toContain(WAITING)
  })
  it('the card shows the numbers it was sent', () => {
    expect(text(draw(APP_FIXTURES.kcal.ok))).toContain('820 kcal left')
    expect(text(draw(APP_FIXTURES.kcal.long))).toContain('120 kcal over')
    expect(text(draw(APP_FIXTURES.sleep.ok))).toContain('7h 10m')
    expect(text(draw(APP_FIXTURES.water.ok))).toContain('1.2 L')
  })
  it('tasks: Morning and Work tabs; Morning first while a daily is left, the work list grouped and read only', () => {
    const tabs = (v: V) => findAll(v, (n) => n.type === 'button' && n.props.role === 'radio')
    let v = draw(APP_FIXTURES.tasks.long)
    expect(tabs(v).map((b) => [text(b), b.props['aria-checked']])).toEqual([['Morning · 6 left', true], ['Work · 12', false]])
    expect(findAll(v, (n) => n.type === DailyList)[0].props.dailies.map((x: { done: boolean }) => x.done)).toEqual([false, false, false, false, false, false, true, true, true]); expect(findAll(v, (n) => n.type === TaskList)).toHaveLength(0)
    tabs(v)[1].props.onClick(); expect(onTouch).toHaveBeenCalledTimes(1)
    v = draw(APP_FIXTURES.tasks.long)
    const t = findAll(v, (n) => n.type === TaskList)[0]
    expect(t.props.grouped).toBe(true); expect(t.props.readOnly).toBe(true); expect(t.props.tasks).toHaveLength(12)
    expect(findAll(v, (n) => n.type === DailyList)).toHaveLength(0)
    hk.slots = [] // every daily done: opens on Work
    const done = APP_FIXTURES.tasks.long.data.dailies.map((x: object) => ({ ...x, done: true }))
    expect(findAll(draw({ ...APP_FIXTURES.tasks.long, data: { ...APP_FIXTURES.tasks.long.data, dailies: done } }), (n) => n.type === TaskList)).toHaveLength(1)
  })
  it('tasks: scrolls (zoomed to the width, not shrunk), a touch keeps it up, a tab tap does not close it', () => {
    vi.stubGlobal('window', { innerWidth: 375 })
    const v = draw(APP_FIXTURES.tasks.long)
    expect(fit(v).props.style).toEqual({ zoom: (375 * 0.92) / 400 })
    vi.unstubAllGlobals()
    v.props.onTouchStart(); expect(onTouch).toHaveBeenCalledTimes(1)
    v.props.onClick({ target: { closest: (sel: string) => (sel.includes('.desk-tabs') ? {} : null) }, stopPropagation: vi.fn() })
    expect(onClose).not.toHaveBeenCalled()
    expect(APP_FIXTURES.tasks.long.holdMs).toBe(30000)
  })
  it('read-only views carry no app buttons: no Check now, no shopping keys', () => {
    expect(text(draw(APP_FIXTURES.spa.ok))).not.toContain('Check now')
    hk.slots = []
    expect(findAll(draw(APP_FIXTURES.shopping.long), (n) => n.type === 'button')).toHaveLength(0)
  })

  it('hoover: loading shows the app\'s checking text; error shows the app\'s notice', () => {
    const loading: Card = { kind: 'app', app: 'hoover', state: 'loading', heading: 'Hoover', lines: [], data: { state: null } }
    expect(text(draw(loading))).toContain('Checking the hoover...')
    hk.slots = []
    expect(text(draw({ ...loading, state: 'error' }))).toContain("Couldn't reach the hoover. Try again.")
  })

  it('a click on the card closes it; a click inside a daily row does not', () => {
    const v = draw(APP_FIXTURES.habits.ok)
    const stop = vi.fn()
    v.props.onClick({ target: { closest: () => null }, stopPropagation: stop })
    expect(onClose).toHaveBeenCalledTimes(1); expect(stop).toHaveBeenCalledTimes(1)
    v.props.onClick({ target: { closest: (sel: string) => (sel.includes('.row.daily') ? {} : null) }, stopPropagation: stop })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('a card too tall for a short screen is not cut: past the 55% fit it scrolls, and a touch keeps it up', () => {
    // the Spa card on the sideways screen: 400 app px wide, 300 tall, in a frame 841 x 194
    const measure = (v: V, height: number) => { (fit(v) as any).ref.current = { parentElement: { clientWidth: 841, clientHeight: 194 }, scrollHeight: height }; hk.effects[0]() }
    const v = draw(APP_FIXTURES.spa.ok); measure(v, 600)
    const cut = draw(APP_FIXTURES.spa.ok)
    expect(cut.props['data-scroll']).toBe('')
    expect(fit(cut).props.style).toEqual({ zoom: 0.55 * (841 * 0.92) / 400 })
    cut.props.onTouchStart(); expect(onTouch).toHaveBeenCalledTimes(1)
    hk.slots = []
    const w = draw(APP_FIXTURES.spa.ok); measure(w, 120) // fits: scaled, no scroll
    expect(draw(APP_FIXTURES.spa.ok).props['data-scroll']).toBeUndefined()
    expect(fit(draw(APP_FIXTURES.spa.ok)).props.style.transform).toContain('scale(')
  })
  it('fit: scaled to the width before the frame is measured', () => {
    vi.stubGlobal('window', { innerWidth: 375 })
    expect(fit(draw(APP_FIXTURES.spa.ok)).props.style.transform).toBe(`scale(${(375 * 0.92) / 400})`)
    vi.unstubAllGlobals()
  })
})

describe('AppCard: a daily row tap', () => {
  const rowsOf = (v: V) => findAll(v, (n) => n.type === DailyList)[0].props.dailies as { id: number; title: string; done: boolean }[]
  const tap = (v: V, i: number) => { const l = findAll(v, (n) => n.type === DailyList)[0].props; return l.onTick(l.dailies[i], {}) as Promise<void> }

  it('ticks at once, saves through the app\'s toggle, and keeps the card up', async () => {
    mocked(api.tickDaily).mockResolvedValue({ done: true, streak: 1 })
    const v = draw(APP_FIXTURES.habits.ok)
    expect(rowsOf(v)[3].done).toBe(false)
    const saving = tap(v, 3)
    expect(rowsOf(draw(APP_FIXTURES.habits.ok))[3].done).toBe(true) // before the save answers
    await saving
    expect(api.tickDaily).toHaveBeenCalledTimes(1); expect(api.tickDaily).toHaveBeenCalledWith(4) // no `done` flag: a toggle, as in the app
    expect(onTouch).toHaveBeenCalledTimes(1)
    expect(rowsOf(draw(APP_FIXTURES.habits.ok))[3].done).toBe(true)
  })
  it('a tap on a ticked row un-ticks it, as in the app', async () => {
    mocked(api.tickDaily).mockResolvedValue({ done: false, streak: 0 })
    await tap(draw(APP_FIXTURES.habits.ok), 0)
    expect(api.tickDaily).toHaveBeenCalledWith(1)
    expect(rowsOf(draw(APP_FIXTURES.habits.ok))[0].done).toBe(false)
  })
  it('the row shows what the server saved, not what was tapped', async () => {
    mocked(api.tickDaily).mockResolvedValue({ done: false, streak: 0 })
    await tap(draw(APP_FIXTURES.habits.ok), 3)
    expect(rowsOf(draw(APP_FIXTURES.habits.ok))[3].done).toBe(false)
  })
  it('a save that fails puts the row back and says so', async () => {
    mocked(api.tickDaily).mockRejectedValue(new Error('offline'))
    await tap(draw(APP_FIXTURES.habits.ok), 3)
    const v = draw(APP_FIXTURES.habits.ok)
    expect(rowsOf(v)[3].done).toBe(false)
    expect(text(v)).toContain('Could not save that tick')
    expect(onTouch).toHaveBeenCalledTimes(1)
  })
  it('the last row ticked shows the all-done line', async () => {
    mocked(api.tickDaily).mockResolvedValue({ done: true, streak: 1 })
    const v = draw(APP_FIXTURES.habits.ok)
    await tap(v, 3); await tap(draw(APP_FIXTURES.habits.ok), 4)
    expect(findAll(draw(APP_FIXTURES.habits.ok), (n) => n.type === DailyList)[0].props.allDone).toBe(true)
  })
})

describe('AppCard: the tasks list keeps still', () => {
  const card: Card = { ...APP_FIXTURES.tasks.long, data: { ...APP_FIXTURES.tasks.long.data, dailies: [{ id: 1, title: 'Done one', done: true }, { id: 2, title: 'First to do', done: false }, { id: 3, title: 'Second to do', done: false }] } }
  const list = (v: V) => findAll(v, (n) => n.type === DailyList)[0].props
  const order = (v: V) => (list(v).dailies as { id: number; done: boolean }[]).map((d) => [d.id, d.done])

  it('opens with the undone ones first; a tick changes only the mark, and the next open sorts again', async () => {
    mocked(api.tickDaily).mockResolvedValue({ done: true, streak: 1 })
    const v = draw(card)
    expect(order(v)).toEqual([[2, false], [3, false], [1, true]])
    const saving = list(v).onTick(list(v).dailies[0], {}) as Promise<void>
    expect(order(draw(card))).toEqual([[2, true], [3, false], [1, true]])
    await saving
    expect(order(draw(card))).toEqual([[2, true], [3, false], [1, true]])
    hk.slots = []
    expect(order(draw({ ...card, data: { ...card.data as object, dailies: [{ id: 2, title: 'First to do', done: true }, { id: 3, title: 'Second to do', done: false }] } }))).toEqual([[3, false], [2, true]])
  })
})

describe('AppCard: the water card adds a glass', () => {
  const card = APP_FIXTURES.water.ok
  const after = { ...(card.data as { water: object }).water, ml: 1500, lastId: 9 }
  const key = (v: V) => findAll(v, (n) => n.type === 'button')[0]
  const shown = (v: V) => findAll(v, (n) => n.type === WaterView)[0].props.w.ml

  it('one key with the glass size, tappable, and its tap does not close the card', () => {
    const v = draw(card)
    expect(findAll(v, (n) => n.type === 'button')).toHaveLength(1)
    expect(text(key(v))).toBe('+Glass · 300 ml'); expect(key(v).props['aria-label']).toBe('Add 300 millilitres'); expect(key(v).props.disabled).toBe(false)
    expect(fit(v).props.inert).toBe(false)
    expect(findAll(v, cls('water-keys'))).toHaveLength(1)
    v.props.onClick({ target: { closest: (sel: string) => (sel.includes('.water-keys') ? {} : null) }, stopPropagation: vi.fn() })
    expect(onClose).not.toHaveBeenCalled()
  })
  it('a finger reaches the key: the rest of the fitted card takes no pointer', () => {
    expect(readFileSync(new URL('../src/desk/desk.css', import.meta.url), 'utf8')).toContain(".desk-app[data-app='water'] .desk-app-fit .water-keys { pointer-events: auto; }")
  })
  it('the saved glass size is the amount; with none it is 300', () => {
    const at = (glass: number | undefined) => { hk.slots = []; return key(draw({ ...card, data: { water: { ...(card.data as { water: object }).water, glass } } })) }
    expect(at(250).props['aria-label']).toBe('Add 250 millilitres')
    expect(at(undefined).props['aria-label']).toBe('Add 300 millilitres')
  })
  it('a tap posts once, keeps the card up, is busy until saved, then shows the new total and the undo line', async () => {
    let done: (v: unknown) => void = () => {}
    mocked(api.waterAdd).mockReturnValue(new Promise((r) => { done = r }))
    key(draw(card)).props.onClick()
    expect(onTouch).toHaveBeenCalledTimes(1); expect(api.waterAdd).toHaveBeenCalledWith(300)
    const busy = draw(card)
    expect(key(busy).props.disabled).toBe(true); expect(shown(busy)).toBe(1200); expect(text(busy)).not.toContain('Undo last')
    key(busy).props.onClick(); expect(api.waterAdd).toHaveBeenCalledTimes(1)
    done(after); await flush()
    const v = draw(card)
    expect(shown(v)).toBe(1500); expect(key(v).props.disabled).toBe(false); expect(text(v)).toContain('Undo last')
  })
  it('the fast-drinking warning shows as in the app: from the answer, kept through a failed tap, gone with the next saved one', async () => {
    const warn = 'That is a lot of water in an hour. Slow down.'
    mocked(api.waterAdd).mockResolvedValueOnce({ ...after, warn }).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ ...after, warn: null })
    const tap = async () => { key(draw(card)).props.onClick(); await flush(); return text(draw(card)) }
    expect(text(draw(card))).not.toContain(warn)
    expect(await tap()).toContain(warn)
    expect(await tap()).toContain(warn)
    expect(await tap()).not.toContain(warn)
  })
  it('a save that fails says so until the next tap', async () => {
    mocked(api.waterAdd).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(after)
    key(draw(card)).props.onClick(); await flush()
    const v = draw(card)
    expect(text(v)).toContain('Not saved, tap again'); expect(shown(v)).toBe(1200); expect(key(v).props.disabled).toBe(false)
    key(v).props.onClick()
    expect(text(draw(card))).not.toContain('Not saved')
    await flush(); expect(shown(draw(card))).toBe(1500)
  })
})

describe('AppCard: the hoover status refresh', () => {
  const run = (v: V) => { void v; return hk.effects.map((f) => f()) } // run this render's effects, like a mount; returns their cleanups
  const NEXT = { status: 'cleaning', battery: 94, rooms: [{ id: 1, name: 'Kitchen' }], active: [1] }

  it('an ok hoover card reads the state once, 5 s later, and draws it', async () => {
    vi.useFakeTimers()
    mocked(api.hooverState).mockResolvedValue(NEXT)
    run(draw(APP_FIXTURES.hoover.ok))
    vi.advanceTimersByTime(4999); expect(api.hooverState).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1); expect(api.hooverState).toHaveBeenCalledTimes(1)
    await flush()
    expect(findAll(draw(APP_FIXTURES.hoover.ok), (n) => n.type === HooverView)[0].props.state).toEqual(NEXT)
    vi.advanceTimersByTime(60_000); expect(api.hooverState).toHaveBeenCalledTimes(1)
  })
  it('a refresh that fails leaves the card as it was', async () => {
    vi.useFakeTimers()
    mocked(api.hooverState).mockRejectedValue(new Error('offline'))
    run(draw(APP_FIXTURES.hoover.ok))
    vi.advanceTimersByTime(5000); await flush()
    const hv = findAll(draw(APP_FIXTURES.hoover.ok), (n) => n.type === HooverView)[0].props
    expect(hv.state).toEqual(APP_FIXTURES.hoover.ok.data.state); expect(hv.failed).toBe(false)
  })
  it('a loading or error hoover card, and any other app, never reads the hoover', () => {
    vi.useFakeTimers()
    const loading: Card = { kind: 'app', app: 'hoover', state: 'loading', heading: 'Hoover', lines: [], data: { state: null } }
    for (const c of [loading, { ...loading, state: 'error' as const }, APP_FIXTURES.spa.ok, APP_FIXTURES.habits.ok]) { hk.slots = []; run(draw(c)) }
    vi.advanceTimersByTime(60_000)
    expect(api.hooverState).not.toHaveBeenCalled()
  })
  it('the timer is cleared when the card goes', () => {
    vi.useFakeTimers()
    const cleanups = run(draw(APP_FIXTURES.hoover.ok))
    for (const c of cleanups) if (typeof c === 'function') (c as () => void)()
    vi.advanceTimersByTime(60_000)
    expect(api.hooverState).not.toHaveBeenCalled()
  })
})
