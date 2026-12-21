import { describe, it, expect, vi, beforeEach } from 'vitest'

// Hooks mocked as in desk-app-card.test.ts: state lives in slots, effects are captured and run by hand, a re-render is a second call.
const hk = vi.hoisted(() => ({ slots: [] as unknown[], idx: 0, effects: [] as (() => unknown)[] }))
vi.mock('preact/hooks', () => ({
  useState: (init: unknown) => {
    const i = hk.idx++
    if (!(i in hk.slots)) hk.slots[i] = typeof init === 'function' ? (init as () => unknown)() : init
    return [hk.slots[i], (v: unknown) => { hk.slots[i] = typeof v === 'function' ? (v as (o: unknown) => unknown)(hk.slots[i]) : v }]
  },
  useRef: (v: unknown) => { const i = hk.idx++; if (!(i in hk.slots)) hk.slots[i] = { current: v ?? null }; return hk.slots[i] },
  useEffect: (f: () => unknown) => { hk.effects.push(f) },
}))
vi.mock('../src/api', () => ({
  api: { spotifyState: vi.fn(), spotifyAct: vi.fn(), lightsState: vi.fn(), lightsAct: vi.fn(), heaterState: vi.fn(), heaterAct: vi.fn(), history: vi.fn(), bookNap: vi.fn(), remindersMonth: vi.fn(), dropReminder: vi.fn(), books: vi.fn(), readingDay: vi.fn(), mail: vi.fn() },
  ApiError: class extends Error { constructor(public status = 0, public detail = '') { super(detail) } },
}))

import type { VNode } from 'preact'
import { api } from '../src/api'
import { HeaterCard } from '../src/cards/HeaterCard'
import { HistoryPage } from '../src/cards/HistoryPage'
import { LightsCard } from '../src/cards/LightsCard'
import { NO_NIGHT, RecoveryCard } from '../src/cards/RecoveryCard'
import { SpotifyCard } from '../src/cards/SpotifyCard'
import { AppCard } from '../src/desk/AppCard'
import { BooksCard } from '../src/cards/BooksCard'
import { ClockCard } from '../src/cards/ClockCard'
import { LaneBars } from '../src/cards/LaneBars'
import { MailCard } from '../src/cards/MailCard'
import { Upcoming } from '../src/cards/Upcoming'
import { Clock } from '../src/Work'
import { APP_FIXTURES } from '../src/desk/appFixtures'
import { MENU_TILES } from '../src/desk/menu'
import type { Card } from '../src/desk/faceState'

type V = VNode<any>
// One pass over the tree: a component node becomes what it draws, so each is called once.
function expand(v: unknown): any {
  if (v == null || typeof v !== 'object') return v
  if (Array.isArray(v)) return v.map(expand)
  const n = v as V
  if (typeof n.type === 'function') return expand((n.type as (p: unknown) => unknown)(n.props))
  return { type: n.type, props: { ...n.props, children: expand(n.props.children) } }
}
function findAll(v: any, pred: (n: any) => boolean, out: any[] = []): any[] {
  if (v == null || typeof v !== 'object') return out
  if (Array.isArray(v)) { for (const c of v) findAll(c, pred, out); return out }
  if (pred(v)) out.push(v)
  return findAll(v.props.children, pred, out)
}
const text = (v: any): string => (v == null || typeof v === 'boolean' ? '' : Array.isArray(v) ? v.map(text).join('') : typeof v !== 'object' ? String(v) : `${text(v.props.children)} `)
const render = (C: (p: any) => unknown, props: object = {}) => { hk.idx = 0; hk.effects = []; return expand(C(props)) }
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }
const mocked = (f: unknown) => f as ReturnType<typeof vi.fn>
// First draw, run the effects (the fetch), draw again.
const mount = async (C: (p: any) => unknown, props: object) => { hk.slots = []; render(C, props); for (const f of hk.effects) f(); await flush(); return render(C, props) }
const buttons = (v: any) => findAll(v, (n) => n.type === 'button')
const key = (v: any, label: string) => buttons(v).find((b) => b.props['aria-label'] === label || text(b).trim() === label)!
const named = (v: any) => `${text(v)} ${findAll(v, () => true).map((n) => n.props['aria-label'] ?? '').join(' ')}`
const cleanNames = (v: any) => { expect(named(v)).not.toMatch(/Lily/i); expect(named(v).replace(/Hey Jarvis/g, '')).not.toMatch(/Jarvis/i) }

const SPOTIFY = { connected: true, playing: true, track: { id: 't', title: 'Teardrop', artist: 'Massive Attack' }, device: { name: 'Echo', volume: 40, supportsVolume: true } }
const LAMPS = { configured: true, lamps: [{ device: 'a', name: 'Desk lamp', on: true, online: true, brightness: 50, rgb: null, kelvin: 3000, can: { brightness: true, colour: true, white: true } }] }
const HEAT = [{ name: 'Office', on: true, room: 19, set: 21, fault: false }]
const DAY = { day: '', food: { kcal: 0, proteinG: 0, kcalTarget: null, meals: [] }, weight: { kg: null, weekChangeKg: null }, health: { sleepMin: null, steps: null, restingHr: null }, books: [], work: { focusMin: 0, blocks: 0, done: [] } }

beforeEach(() => {
  hk.slots = []; vi.clearAllMocks()
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: vi.fn(), removeEventListener: vi.fn() })
  vi.stubGlobal('window', { setTimeout, innerWidth: 400, innerHeight: 800 })
  mocked(api.spotifyState).mockResolvedValue(SPOTIFY); mocked(api.lightsState).mockResolvedValue(LAMPS); mocked(api.heaterState).mockResolvedValue(HEAT); mocked(api.history).mockResolvedValue(DAY)
})

describe('desk Music: Spotify', () => {
  it('has no typing box on the desk; the phone keeps it', async () => {
    const desk = await mount(SpotifyCard, { desk: true })
    expect(findAll(desk, (n) => n.type === 'input' || n.type === 'form')).toHaveLength(0)
    expect(findAll(await mount(SpotifyCard, {}), (n) => n.type === 'input')).toHaveLength(1)
  })
  it('draws the mobile controls and does not poll', async () => {
    const every = vi.spyOn(globalThis, 'setInterval')
    const v = await mount(SpotifyCard, { desk: true })
    for (const l of ['Previous', 'Pause', 'Next']) expect(key(v, l)).toBeTruthy()
    expect(every).not.toHaveBeenCalled(); cleanNames(v); every.mockRestore()
  })
  it('a tap calls the mobile api and redraws from the answer', async () => {
    mocked(api.spotifyAct).mockResolvedValue({ status: { ...SPOTIFY, playing: false } })
    const v = await mount(SpotifyCard, { desk: true })
    key(v, 'Pause').props.onClick(); await flush()
    expect(api.spotifyAct).toHaveBeenCalledWith({ cmd: 'pause' })
    expect(key(render(SpotifyCard, { desk: true }), 'Play')).toBeTruthy()
  })
  it('a failed tap keeps the state and says so; the next tap clears the line', async () => {
    mocked(api.spotifyAct).mockRejectedValueOnce(new Error('x')).mockReturnValue(new Promise(() => {}))
    const v = await mount(SpotifyCard, { desk: true })
    key(v, 'Next').props.onClick(); await flush()
    const after = render(SpotifyCard, { desk: true })
    expect(text(after)).toContain("Didn't work, tap again"); expect(text(after)).toContain('Teardrop'); cleanNames(after)
    key(after, 'Next').props.onClick()
    expect(text(render(SpotifyCard, { desk: true }))).not.toContain("Didn't work")
  })
  it('not connected: the fix place, no link; nothing playing: the mobile line; a load error: Couldn\'t open', async () => {
    mocked(api.spotifyState).mockResolvedValue({ connected: false })
    const off = await mount(SpotifyCard, { desk: true })
    expect(text(off)).toContain("Spotify isn't connected. Set it up in Hub on your phone → Music.")
    expect(findAll(off, (n) => n.type === 'a')).toHaveLength(0); cleanNames(off)
    mocked(api.spotifyState).mockResolvedValue({ ...SPOTIFY, playing: false, track: null })
    expect(text(await mount(SpotifyCard, { desk: true }))).toContain('Nothing playing.')
    mocked(api.spotifyState).mockRejectedValue(new Error('x'))
    const bad = await mount(SpotifyCard, { desk: true })
    expect(text(bad)).toContain("Couldn't open Spotify."); expect(buttons(bad)).toHaveLength(0); cleanNames(bad)
  })
  it('mobile is unchanged: it still links to connect', async () => {
    mocked(api.spotifyState).mockResolvedValue({ connected: false })
    expect(findAll(await mount(SpotifyCard, {}), (n) => n.type === 'a')).toHaveLength(1)
  })
})

describe('desk Music: Lights', () => {
  it('a switch tap calls the mobile api; a failure flips it back and says so; no polling', async () => {
    const every = vi.spyOn(globalThis, 'setInterval')
    mocked(api.lightsAct).mockRejectedValue(new Error('x'))
    const v = await mount(LightsCard, { desk: true })
    const sw = (t: any) => findAll(t, (n) => n.props.role === 'switch')[0]
    sw(v).props.onClick(); await flush()
    expect(api.lightsAct).toHaveBeenCalledWith({ device: 'a', on: false })
    const after = render(LightsCard, { desk: true })
    expect(sw(after).props['aria-checked']).toBe(true); expect(text(after)).toContain("Didn't work, tap again")
    expect(every).not.toHaveBeenCalled(); cleanNames(after); every.mockRestore()
  })
  it('not set up, no lamps, load error', async () => {
    mocked(api.lightsState).mockResolvedValue({ configured: false, lamps: [] })
    expect(text(await mount(LightsCard, { desk: true }))).toContain("Lights isn't connected. Set it up in Hub on your phone → Music.")
    mocked(api.lightsState).mockResolvedValue({ configured: true, lamps: [] })
    expect(text(await mount(LightsCard, { desk: true }))).toContain('No lamps found in Govee.')
    mocked(api.lightsState).mockRejectedValue(new Error('x'))
    const bad = await mount(LightsCard, { desk: true })
    expect(text(bad)).toContain("Couldn't open Lights."); expect(buttons(bad)).toHaveLength(0); cleanNames(bad)
  })
})

describe('desk Music: one half not connected', () => {
  it('Spotify off says where to fix it; the lamps still work', async () => {
    mocked(api.spotifyState).mockResolvedValue({ connected: false })
    const Both = () => [{ type: SpotifyCard, props: { desk: true } }, { type: LightsCard, props: { desk: true } }] as unknown
    const v = await mount(Both, {})
    expect(text(v)).toContain("Spotify isn't connected.")
    expect(findAll(v, (n) => n.props.role === 'switch')).toHaveLength(1)
  })
})

describe('desk Heaters', () => {
  it('on/off and temperature call the mobile api and redraw from the answer', async () => {
    mocked(api.heaterAct).mockResolvedValue({ ok: true, heaters: [{ ...HEAT[0], set: 22 }] })
    const v = await mount(HeaterCard, { desk: true })
    key(v, 'Raise Office setpoint').props.onClick(); await flush()
    expect(api.heaterAct).toHaveBeenCalledWith({ name: 'Office', temp: 22 })
    const after = render(HeaterCard, { desk: true })
    expect(text(after)).toContain('set 22°'); cleanNames(after)
    key(after, 'Office power').props.onClick()
    expect(api.heaterAct).toHaveBeenLastCalledWith({ name: 'Office', on: false })
  })
  it('failed tap, empty, load error', async () => {
    mocked(api.heaterAct).mockRejectedValue(new Error('x'))
    const v = await mount(HeaterCard, { desk: true })
    key(v, 'All off').props.onClick(); await flush()
    const after = render(HeaterCard, { desk: true })
    expect(text(after)).toContain("Didn't work, tap again"); expect(text(after)).toContain('set 21°'); cleanNames(after)
    mocked(api.heaterAct).mockReturnValue(new Promise(() => {}))
    key(after, 'All off').props.onClick()
    expect(text(render(HeaterCard, { desk: true }))).not.toContain("Didn't work")
    mocked(api.heaterState).mockResolvedValue([])
    expect(text(await mount(HeaterCard, { desk: true }))).toContain('Nothing in Heaters yet.')
    mocked(api.heaterState).mockRejectedValue(new Error('x'))
    const bad = await mount(HeaterCard, { desk: true })
    expect(text(bad)).toContain("Couldn't open Heaters."); expect(buttons(bad)).toHaveLength(0); cleanNames(bad)
  })
})

describe('desk History', () => {
  it('yesterday only: no week or day keys, the mobile empty line', async () => {
    mocked(api.history).mockImplementation(async (day: string) => ({ ...DAY, day }))
    const v = await mount(HistoryPage, { desk: true })
    expect(api.history).toHaveBeenCalledTimes(1)
    expect(buttons(v)).toHaveLength(0); expect(text(v)).toContain('Food'); expect(text(v)).toContain('Nothing logged'); expect(text(v)).not.toContain('NaN'); cleanNames(v)
  })
  it('a load error: Couldn\'t open, no Try again', async () => {
    mocked(api.history).mockRejectedValue(new Error('x'))
    const v = await mount(HistoryPage, { desk: true })
    expect(text(v)).toContain("Couldn't open History."); expect(buttons(v)).toHaveLength(0); cleanNames(v)
  })
})

describe('desk Reminders', () => {
  const NONE: never[] = []
  const props = { side: 'life', items: NONE, onEdit: () => {}, onDrop: () => {}, desk: true }
  const at = new Date().toISOString()
  const rem = (id: number, text: string, over: object = {}) => ({ id, text, side: 'life', kind: 'ping', dueAt: at, repeat: null, at: null, repeatSpec: null, ...over })
  const ROWS = [rem(1, 'Bins out'), rem(2, 'Stretch', { repeat: 'Mon' }), rem(3, 'Call mum', { kind: 'task' })]
  beforeEach(() => { mocked(api.remindersMonth).mockResolvedValue(ROWS) })
  it('no Done on a ping not yet due (a tap would drop it for good, with no undo on the desk)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 11, 8, 12, 0)) // noon: the later ping stays on today's list
    try {
      mocked(api.remindersMonth).mockResolvedValue([rem(1, 'Bins out', { dueAt: new Date(2026, 11, 8, 11, 0).toISOString() }), rem(4, 'Renew passport', { dueAt: new Date(2026, 11, 8, 15, 0).toISOString() })])
      const v = await mount(Upcoming, props)
      expect(text(v)).toContain('Renew passport')
      expect(buttons(v).filter((b) => text(b).trim() === 'Done').map((b) => b.props['aria-label'])).toEqual(['Done: Bins out'])
    } finally { vi.useRealTimers() }
  })
  it('the mobile list; Done only on a one-off ping; no Edit or Remove; the footer', async () => {
    const v = await mount(Upcoming, props)
    for (const t of ['Bins out', 'Stretch', 'Call mum', "To add one, say 'Hey Jarvis, remind me…'"]) expect(text(v)).toContain(t)
    expect(buttons(v).filter((b) => text(b).trim() === 'Done').map((b) => b.props['aria-label'])).toEqual(['Done: Bins out'])
    expect(findAll(v, (n) => /menu/i.test(String(n.props.class ?? ''))).length).toBe(0)
    expect(text(v)).not.toContain('Edit'); cleanNames(v)
  })
  it('Done drops it and reads the month again; a failure keeps it and says so; the next tap clears the line', async () => {
    mocked(api.dropReminder).mockRejectedValueOnce(new Error('x')).mockResolvedValue({})
    const v = await mount(Upcoming, props)
    key(v, 'Done: Bins out').props.onClick(); await flush()
    const failed = render(Upcoming, props)
    expect(text(failed)).toContain("Didn't work, tap again"); expect(text(failed)).toContain('Bins out'); cleanNames(failed)
    mocked(api.remindersMonth).mockClear()
    key(failed, 'Done: Bins out').props.onClick(); await flush()
    expect(api.dropReminder).toHaveBeenLastCalledWith(1)
    const after = render(Upcoming, props); for (const f of hk.effects) f()
    expect(text(after)).not.toContain("Didn't work"); expect(api.remindersMonth).toHaveBeenCalledTimes(1)
  })
  it('a load error: Couldn\'t open; an empty day: the mobile line', async () => {
    mocked(api.remindersMonth).mockResolvedValue([])
    const empty = await mount(Upcoming, props)
    expect(text(empty)).toContain('Nothing on this day.'); cleanNames(empty)
    mocked(api.remindersMonth).mockRejectedValue(new Error('x'))
    const bad = await mount(Upcoming, props)
    expect(text(bad)).toContain("Couldn't open Reminders."); expect(buttons(bad)).toHaveLength(0); cleanNames(bad)
  })
})

const at = new Date().toISOString()
describe('desk Reading', () => {
  const book = { id: 7, title: 'Dune', author: 'Frank Herbert', mailId: null, status: 'reading', at, format: 'paper', place: { chapter: 12, page: 88, pct: null, at }, cover: false, sortOrder: null }
  beforeEach(() => { mocked(api.books).mockResolvedValue([book]); mocked(api.readingDay).mockResolvedValue([{ bookId: 7, minutes: 15 }]) })
  it('the book and its place, a row to open it and the ⋯ menu', async () => {
    const v = await mount(BooksCard, { desk: true })
    for (const t of ['Dune', 'Ch 12 · p 88', '15 min today']) expect(text(v)).toContain(t)
    expect(buttons(v)).toHaveLength(2); expect(findAll(v, (n) => n.type === 'input')).toHaveLength(0); cleanNames(v)
  })
  it('every book is there, so the header count matches (the card scrolls)', async () => {
    mocked(api.books).mockResolvedValue(Array.from({ length: 8 }, (_, i) => ({ ...book, id: i + 1, title: `Book ${i + 1}.` })))
    const v = await mount(BooksCard, { desk: true })
    for (let i = 1; i <= 8; i++) expect(text(v)).toContain(`Book ${i}.`)
  })
  it('empty and load error', async () => {
    mocked(api.books).mockResolvedValue([])
    const empty = await mount(BooksCard, { desk: true })
    expect(text(empty)).toContain('Nothing in Reading yet.'); cleanNames(empty)
    mocked(api.books).mockRejectedValue(new Error('x'))
    const bad = await mount(BooksCard, { desk: true })
    expect(text(bad)).toContain("Couldn't open Reading."); expect(text(bad)).not.toContain('Nothing in'); cleanNames(bad)
  })
})

describe('desk Mail', () => {
  const MAIL = { configured: true, connected: true, status: 'ok', calendarWrite: false, filed: { receipts: 2, newsletters: 0, books: 0, spam: 0 }, actions: [], items: [{ id: 1, fromName: 'Sam', fromAddr: 's@x.test', subject: 'Invoice question', deadline: true, hasDraft: true }], arrived: { count: 1, items: [{ id: 2, fromName: 'Shop', subject: 'Receipt', action: 'receipt', threadUrl: 'https://mail.test/2' }] } }
  const draw = () => mount(MailCard, { side: 'life', desk: true })
  it('the life mail, read only: no keys, no links away, no polling', async () => {
    const every = vi.spyOn(globalThis, 'setInterval')
    mocked(api.mail).mockResolvedValue(MAIL)
    const v = await draw()
    expect(api.mail).toHaveBeenCalledWith('life')
    for (const t of ['Sam', 'Invoice question', 'In today (1)', 'Receipt', 'Filed today: 2 receipts']) expect(text(v)).toContain(t)
    expect(buttons(v)).toHaveLength(0); expect(findAll(v, (n) => n.type === 'a')).toHaveLength(0)
    expect(every).not.toHaveBeenCalled(); cleanNames(v); every.mockRestore()
  })
  it('not set up or signed out: the fix place; nothing waiting: the mobile line; load error', async () => {
    for (const off of [{ configured: false, connected: false }, { configured: true, connected: false }]) {
      mocked(api.mail).mockResolvedValue({ ...MAIL, ...off, items: [], arrived: undefined })
      const v = await draw()
      expect(text(v)).toContain("Mail isn't connected. Set it up in Hub on your phone → Mail."); expect(findAll(v, (n) => n.type === 'a')).toHaveLength(0); cleanNames(v)
    }
    mocked(api.mail).mockResolvedValue({ ...MAIL, items: [] })
    expect(text(await draw())).toContain('Nothing needs you.')
    mocked(api.mail).mockRejectedValue(new Error('x'))
    const bad = await draw()
    expect(text(bad)).toContain("Couldn't open Mail."); expect(text(bad)).not.toContain("isn't connected"); cleanNames(bad)
  })
})

describe('desk Work', () => {
  const task = { id: 3, title: 'Write the quote', lane: 'client', important: false, pinned: true, firstStep: 'Open the sheet' }
  const today = (running: unknown) => ({ tasks: [task], lanes: { client: 30, own: 0, life: 0, fun: 0 }, targets: { client: 240, own: 120 }, running, blocksToday: [] })
  const clock = (running: any) => ({ today: today(running), running, ended: null, focusMin: 20, pick: null, onPick: () => {}, desk: true })
  beforeEach(() => { vi.stubGlobal('matchMedia', () => ({ matches: true })) })
  it('idle: the clock with nothing to press and no start words', async () => {
    const v = await mount(Clock, clock(null))
    expect(text(v)).toContain('20:00'); expect(buttons(v)).toHaveLength(0); expect(named(v)).not.toMatch(/Start|swipe/i); cleanNames(v)
  })
  it('running: time left and the first step, no stop words', async () => {
    const v = await mount(Clock, clock({ id: 1, taskId: 3, lane: 'client', plannedMin: 20, startedAt: new Date().toISOString() }))
    expect(text(v)).toContain('Write the quote'); expect(text(v)).toContain('First step: Open the sheet'); expect(buttons(v)).toHaveLength(0); expect(named(v)).not.toMatch(/stop/i); cleanNames(v)
  })
  const over = () => ({ id: 1, taskId: 3, lane: 'client', plannedMin: 20, startedAt: new Date(Date.now() - 60 * 60_000).toISOString() }) // ended 40 min ago
  it('a block that ended 40 min ago: no clock on the desk, the phone still shows 00:00', async () => {
    expect(text(await mount(Clock, clock(over()))).trim()).toBe('')
    expect(text(await mount(Clock, { ...clock(over()), desk: false }))).toContain('00:00')
  })
  it('a block that ended 40 min ago: the desk card keeps the hour bars', () => {
    const v = AppCard({ card: { ...APP_FIXTURES.work.ok, data: { focusMin: 20, today: today(over()) } }, leaving: false, onClose: () => {}, onTouch: () => {} })
    expect(findAll(v, (n) => n.type === LaneBars)).toHaveLength(1)
  })
  it('mobile is unchanged: the idle clock still starts a block', async () => {
    expect(named(await mount(Clock, { ...clock(null), desk: false }))).toMatch(/Start 20 min/)
  })
})

describe('desk Sleep', () => {
  const NIGHT = { ...APP_FIXTURES.sleep.ok.data.night, deep_min: 80, rem_min: 90, light_min: 260, awake_min: 20, rhr: 54 }
  const today = (night: unknown) => ({ night, napMin: 0, nightDetail: null, dayShape: null, healthStatus: { lastData: new Date().toISOString(), types: ['sleep'] }, sleepRegularity: null, stress: null })
  it('the whole Last night card with no controls', async () => {
    const v = await mount(RecoveryCard, { today: today(NIGHT), reload: async () => {}, desk: true })
    expect(text(v)).toContain('7h 10m'); expect(text(v)).toContain('Deep'); expect(buttons(v)).toHaveLength(0); cleanNames(v)
  })
  it('no night: the mobile line, no Fix watch sync', async () => {
    const v = await mount(RecoveryCard, { today: today(null), reload: async () => {}, desk: true })
    expect(text(v)).toContain(NO_NIGHT); expect(buttons(v)).toHaveLength(0); cleanNames(v)
  })
})

describe('the desk card frame', () => {
  const onClose = vi.fn(), onTouch = vi.fn()
  const draw = (card: Card) => { hk.slots = []; hk.idx = 0; hk.effects = []; return AppCard({ card, onClose, onTouch }) as V }
  const fit = (v: V) => (v.props.children as V).props as any
  const tapOn = (v: V, hit: string) => (v.props as any).onClick({ target: { closest: (sel: string) => (sel.split(', ').includes(hit) ? {} : null) }, stopPropagation: vi.fn() })
  const body = (v: V) => JSON.stringify(fit(v).children, (k, x) => (typeof x === 'function' ? x.name : x))

  const types = (v: V) => { const c = fit(v).children; return ([] as any[]).concat(typeof c.type === 'function' ? c : c.props.children).map((x: any) => [x.type, x.props.desk]) }
  it('each tile draws its mobile component with desk on', () => {
    expect(types(draw(APP_FIXTURES.music.ok))).toEqual([[SpotifyCard, true], [LightsCard, true]])
    expect(types(draw(APP_FIXTURES.heaters.ok))).toEqual([[HeaterCard, true]])
    expect(types(draw(APP_FIXTURES.history.ok))).toEqual([[HistoryPage, true]])
    const sleep: Card = { ...APP_FIXTURES.sleep.ok, data: { ...APP_FIXTURES.sleep.ok.data, today: { night: null } } }
    expect(types(draw(sleep))).toEqual([[RecoveryCard, true]])
    expect(body(draw(APP_FIXTURES.sleep.ok))).not.toContain('RecoveryCard') // the voice card is as before
    expect(types(draw({ ...sleep, state: 'empty' }))).toEqual([[RecoveryCard, true]]) // no night yet, as Hub sends it
  })
  it('a control tap keeps the card up and restarts its hold; a tap elsewhere closes it', () => {
    for (const app of ['music', 'heaters'] as const) for (const hit of ['button', 'input', 'label']) {
      vi.clearAllMocks()
      const v = draw(APP_FIXTURES[app].ok)
      expect(fit(v).inert).toBe(false)
      tapOn(v, hit)
      expect(onClose).not.toHaveBeenCalled(); expect(onTouch).toHaveBeenCalledTimes(1)
      tapOn(v, 'nothing'); expect(onClose).toHaveBeenCalledTimes(1)
    }
  })
  it('Reminders keeps its Done and month keys; Mail and Work close on any tap; a button in Reading keeps the card', () => {
    vi.clearAllMocks()
    const v = draw(APP_FIXTURES.reminders.ok)
    tapOn(v, 'button'); expect(onClose).not.toHaveBeenCalled(); expect(onTouch).toHaveBeenCalledTimes(1)
    expect(types(draw(APP_FIXTURES.reminders.ok))).toEqual([[Upcoming, true]])
    expect(types(draw(APP_FIXTURES.reading.ok))).toEqual([[BooksCard, true]])
    vi.clearAllMocks(); tapOn(draw(APP_FIXTURES.reading.ok), 'button'); expect(onClose).not.toHaveBeenCalled(); expect(onTouch).toHaveBeenCalledTimes(1)
    expect(types(draw(APP_FIXTURES.mail.ok))).toEqual([[MailCard, true]])
    vi.clearAllMocks(); tapOn(draw(APP_FIXTURES.mail.ok), 'button'); expect(onClose).toHaveBeenCalledTimes(1)
    vi.clearAllMocks(); tapOn(draw(APP_FIXTURES.work.ok), 'button'); expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('Work is the clock then the hours; a fun block is not a focus block', () => {
    const work = (running: unknown): Card => ({ ...APP_FIXTURES.work.ok, data: { ...APP_FIXTURES.work.ok.data, today: { ...APP_FIXTURES.work.ok.data.today, running } } })
    const parts = (c: Card) => (fit(draw(c)).children as any).props.children as any[]
    const idle = parts(work({ id: 9, lane: 'fun', plannedMin: 10, startedAt: new Date().toISOString() }))
    expect(idle.map((x) => x.type)).toEqual([Clock, LaneBars]); expect(idle[0].props.running).toBeNull(); expect(idle[1].props.live).toBeUndefined()
    const own = parts(work({ id: 9, lane: 'own', plannedMin: 20, startedAt: new Date(Date.now() - 5 * 60_000).toISOString() }))
    expect(own[0].props.running.id).toBe(9); expect(own[1].props.live).toEqual({ lane: 'own', min: 5 })
  })
  it('the new cards scroll, fitted to the width; a drag keeps them up', () => {
    const sleep: Card = { ...APP_FIXTURES.sleep.ok, data: { ...APP_FIXTURES.sleep.ok.data, today: { night: null } } }
    for (const card of [APP_FIXTURES.music.ok, APP_FIXTURES.heaters.ok, APP_FIXTURES.history.ok, sleep, APP_FIXTURES.reminders.ok, APP_FIXTURES.reading.ok, APP_FIXTURES.mail.ok, APP_FIXTURES.work.ok]) {
      const v = draw(card) as any
      expect(v.props['data-scroll']).toBe(''); expect(fit(v).style.zoom).toBeCloseTo(0.92); expect(typeof v.props.onTouchStart).toBe('function')
    }
  })
  it('the new tile labels name no one', () => {
    const names = (['music', 'heaters', 'reminders', 'sleep', 'reading', 'mail', 'work', 'history'] as const).map((g) => MENU_TILES.find((t) => t.game === g)!)
    expect(names.map((t) => t.name)).toEqual(['Music', 'Heaters', 'Reminders', 'Sleep', 'Reading', 'Mail', 'Work', 'History'])
    expect(names.every((t) => !!t.path && t.full === t.name)).toBe(true)
  })
})
