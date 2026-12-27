import { describe, expect, it } from 'vitest'
import { cardsFor, LIFE_PAGES, TILE_IDS, WORK_PAGES, minutesText, nextCard, nudge, pageAfterBlockEnd, tileLabel, tiles, type Extras } from '../src/homeView'
import { landing } from '../src/landing'
import { idleTarget, nextUp } from '../src/screen'
import type { Today } from '../src/types'

const NOW = Date.parse('2026-10-31T10:00:00Z')
const x: Extras = { now: NOW, mail: 3, sessions: 2 }
const base = (o: Partial<Today> = {}): Today => ({
  side: 'work', logs: [], kcalToday: 0, lanes: { client: 0, own: 0, life: 0, fun: 0 }, targets: { client: 120, own: 240 }, tasks: [], running: null,
  xp: 0, xpToday: 0, level: 1, nextLevelXp: 100, streak: { days: 0, skipsLeftThisWeek: 1, freshStart: false }, breakItem: null, recentHabits: [],
  energy: 'ok', blocksToday: [], week: [], reminders: [], ...o,
}) as Today
const task = (id: number, title: string, lane: 'client' | 'own' | null = 'own', side: 'work' | 'life' = 'work') => ({ id, title, side, lane, status: 'open' as const, estMinutes: null, firstStep: null })
const by = (ts: ReturnType<typeof tiles>, id: string) => ts.find((t) => t.id === id)!

describe('tiles and nudge agree with the Focus page', () => {
  const done = { targets: { client: 0, own: 0 } } as Partial<Today>
  it('Focus tile says Break during a break', () => expect(by(tiles(base(), 'work', { ...x, onBreak: true }), 'focus')).toMatchObject({ big: 'Break' }))
  it('Focus tile names the picked task', () => expect(by(tiles(base({ tasks: [task(1, 'Next one')] }), 'work', { ...x, pickTitle: 'Picked' }), 'focus').small).toBe('Picked'))
  it('a finished day has no Next nudge', () => expect(nudge(base({ ...done, tasks: [task(1, 'Ship it')] }), 'work').text).toBe('Nothing urgent'))
  it('Mail: what needs him leads, else what came in today, never a 0 over a full inbox', () => {
    for (const side of ['life', 'work'] as const) {
      const mail = (mail: number | null | undefined, mailIn: number | null) => by(tiles(base({ side }), side, { ...x, mail, mailIn }), 'mail')
      expect(mail(0, 13)).toMatchObject({ big: '13', small: 'in today', quiet: false })
      expect(mail(2, 13)).toMatchObject({ big: '2', small: 'need you · 13 in', quiet: false })
      expect(mail(0, 0)).toMatchObject({ big: '0', small: 'in today', quiet: true })
      expect(mail(null, 13)).toMatchObject({ big: '–', small: "can't check" })
      expect(mail(undefined, null)).toMatchObject({ big: '–', small: 'checking' })
    }
  })
  it('Read: today, else yesterday, else 0', () => {
    const read = (todayMin: number, yesterdayMin: number) => by(tiles(base({ side: 'life', reading: { todayMin, yesterdayMin, weekMin: 0, current: [] } } as Partial<Today>), 'life', x), 'read')
    expect(read(65, 15)).toMatchObject({ big: '1.1h', small: 'today', quiet: false })
    expect(read(0, 15)).toMatchObject({ big: '15m', small: 'yesterday', quiet: false })
    expect(read(0, 0)).toMatchObject({ big: '0m', small: 'today', quiet: true })
  })
  it('Hoover and Heaters say when they could not be checked', () => {
    for (const id of ['hoover', 'heaters'] as const) {
      expect(by(tiles(base({ side: 'life' }), 'life', { ...x, [id]: null }), id)).toMatchObject({ big: '–', small: "can't check" })
      expect(by(tiles(base({ side: 'life' }), 'life', x), id)).toMatchObject({ big: '–', small: 'checking' })
    }
  })
  it('capped lists say so', () => {
    const r = (id: number) => ({ id, text: 'x', kind: 'ping', dueAt: '2026-12-01T09:00:00Z', repeat: null, at: null, repeatSpec: null })
    const ts = tiles(base({ side: 'life', reminders: [1, 2, 3, 4, 5].map(r) } as Partial<Today>), 'life', { ...x, mail: 10 })
    expect(by(ts, 'reminders').big).toBe('5+')
    expect(by(ts, 'mail').big).toBe('10+')
    expect(by(tiles(base({ side: 'life' }), 'life', { ...x, mail: 9 }), 'mail').big).toBe('9')
  })
  it('Tasks total matches its breakdown when a task has no lane', () => {
    const ts = tiles(base({ tasks: [task(1, 'a', 'client'), task(2, 'b', 'own'), task(3, 'c', null)] }), 'work', x)
    expect(by(ts, 'tasks')).toMatchObject({ big: '3', small: 'client 2, own 1' })
  })
})

describe('tiles: Life', () => {
  it('has the eight tiles in order', () => expect(tiles(base({ side: 'life' }), 'life', x).map((t) => t.id)).toEqual(TILE_IDS.life))
  it('shows live numbers', () => {
    const t = base({ side: 'life', kcalToday: 1050, protein: { eaten: 68, target: 120 }, night: { asleep_min: 360 } as Today['night'], napMin: 18,
      tasks: [task(1, 'Buy milk', null, 'life')], dailies: [{ id: 1, title: 'Stretch', done: false, streak: 0 }, { id: 2, title: 'Vitamins', done: true, streak: 1 }],
      reminders: [{ id: 1, text: 'NHS, by 1 Dec', kind: 'ping', dueAt: '2026-12-01T09:00:00Z', repeat: null, at: null, repeatSpec: null }], reading: { todayMin: 20, yesterdayMin: 0, weekMin: 50, current: [] } })
    const ts = tiles(t, 'life', x)
    expect(by(ts, 'food')).toMatchObject({ big: '1050', small: '68g protein' })
    const burn = { soFar: 2100, byMidnight: 2590, stepsToday: 2275 }
    expect(by(tiles({ ...t, kcalTarget: { burn } as never }, 'life', x), 'food').small).toBe('eaten · 2,100 burnt')
    expect(by(tiles({ ...t, kcalToday: 2353, kcalTarget: { burn, target: 2176 } as never }, 'life', x), 'food').small).toBe('177 over · 2,100 burnt')
    expect(by(ts, 'sleep')).toMatchObject({ big: '6.3h', small: 'with your nap' })
    expect(by(ts, 'today')).toMatchObject({ big: '2', small: 'Buy milk' })
    expect(by(ts, 'reminders')).toMatchObject({ big: '1', small: 'NHS, by 1 Dec' })
    expect(by(ts, 'mail')).toMatchObject({ big: '3', small: 'need you' })
    expect(by(ts, 'read')).toMatchObject({ big: '20m', small: 'today' })
  })
  it('says last night without a nap, and handles empty values', () => {
    expect(by(tiles(base({ night: { asleep_min: 360 } as Today['night'], napMin: 0 }), 'life', x), 'sleep').small).toBe('last night')
    const e = tiles(base({ side: 'life' }), 'life', x)
    expect(by(e, 'sleep')).toMatchObject({ big: '–', small: 'no sleep yet' })
    expect(by(e, 'food')).toMatchObject({ big: '0', small: 'kcal today' })
    expect(by(e, 'today')).toMatchObject({ big: '0', small: 'All clear' })
    expect(by(e, 'reminders')).toMatchObject({ big: '0', small: 'none coming' })
    expect(by(e, 'read').big).toBe('0m')
  })
  it('clips a long reminder', () => {
    const r = { id: 1, text: 'x'.repeat(80), kind: 'ping' as const, dueAt: '2026-12-01T09:00:00Z', repeat: null, at: null, repeatSpec: null }
    expect(by(tiles(base({ reminders: [r] }), 'life', x), 'reminders').small.length).toBeLessThanOrEqual(28)
  })
})

describe('the idle target', () => {
  const t = base({ tasks: [task(1, 'A', null), task(2, 'B', null), task(3, 'C', 'own')] })
  it('accepts a picked task with no lane', () => expect(idleTarget(t, { lane: nextUp(t).lane, taskId: 2 }).task?.title).toBe('B'))
  it('falls back to the top task in the lane', () => expect(idleTarget(t, { lane: 'own', taskId: 99 }).task?.title).toBe('C'))
  it('the nudge names the pick', () => expect(nudge(base({ tasks: [task(1, 'A')] }), 'work', false, NOW, 'B').text).toBe('Next: B'))
  it('an overdue reminder reaches the nudge', () => {
    const r = { id: 1, text: 'Late', kind: 'ping', dueAt: '2026-10-30T09:00:00Z', repeat: null, at: null, repeatSpec: null }
    expect(nudge(base({ reminders: [r] } as Partial<Today>), 'work', false, NOW).text).toBe('Late')
  })
})

describe('tiles: Work', () => {
  it('has the six tiles in order', () => expect(tiles(base(), 'work', x).map((t) => t.id)).toEqual(TILE_IDS.work))
  it('Focus: Start with the next lane, countdown while a block runs, Done when the day is met', () => {
    const idle = by(tiles(base({ tasks: [task(1, 'Ship it')] }), 'work', x), 'focus')
    expect(idle).toMatchObject({ big: 'Start', small: 'own projects' })
    expect(by(tiles(base(), 'work', x), 'focus').small).toBe('client')
    const run = base({ tasks: [task(1, 'Ship it')], running: { id: 9, taskId: 1, side: 'work', lane: 'own', plannedMin: 20, startedAt: new Date(NOW - 5 * 60_000).toISOString(), endedAt: null, completed: false }, blocksToday: [{ id: 9, title: 'Ship it', lane: 'own', startedAt: '', endedAt: null, completed: false }] })
    expect(by(tiles(run, 'work', x), 'focus')).toMatchObject({ big: '15:00', small: 'Ship it' })
    expect(by(tiles(base({ lanes: { client: 200, own: 300, life: 0, fun: 0 } }), 'work', x), 'focus').big).toBe('Done')
  })
  it('Focus ignores a fun block', () => {
    const fun = base({ running: { id: 9, taskId: null, side: 'work', lane: 'fun', plannedMin: 20, startedAt: new Date(NOW).toISOString(), endedAt: null, completed: false } })
    expect(by(tiles(fun, 'work', x), 'focus').big).toBe('Start')
  })
  it('Tasks, Hours, Sessions', () => {
    const ts = tiles(base({ tasks: [task(1, 'a', 'client'), task(2, 'b', 'own'), task(3, 'c', 'own')], lanes: { client: 30, own: 50, life: 0, fun: 0 }, targets: { client: 180, own: 180 } }), 'work', x)
    expect(by(ts, 'tasks')).toMatchObject({ big: '3', small: 'client 1, own 2' })
    expect(by(ts, 'hours')).toMatchObject({ big: '1h 20', small: 'of 6h' })
    expect(by(ts, 'sessions')).toMatchObject({ big: '2', small: 'running' })
    expect(ts.map((t) => t.id)).toEqual(['focus', 'tasks', 'hours', 'sessions', 'mail'])
    expect(by(tiles(base(), 'work', x), 'hours').big).toBe('0m')
  })
  it('a failed fetch shows a muted dash and "can\'t check", never 0', () => {
    const bad = tiles(base(), 'work', { now: NOW, mail: null, sessions: null })
    expect(by(bad, 'mail')).toMatchObject({ big: '–', small: "can't check", quiet: true })
    expect(by(bad, 'sessions')).toMatchObject({ big: '–', small: "can't check", quiet: true })
    expect(by(tiles(base({ side: 'life' }), 'life', { now: NOW, mail: null, sessions: null }), 'mail')).toMatchObject({ big: '–', small: "can't check" })
    expect(by(tiles(base(), 'work', { ...x, mail: 0 }), 'mail').big).toBe('0') // a real zero is still 0
  })
  it('before the count answers the tile says checking, not a failure', () => {
    const first = tiles(base(), 'work', { now: NOW })
    expect(by(first, 'mail')).toMatchObject({ big: '–', small: 'checking', quiet: true })
    expect(by(first, 'sessions')).toMatchObject({ big: '–', small: 'checking', quiet: true })
    expect(by(tiles(base({ side: 'life' }), 'life', { now: NOW }), 'mail')).toMatchObject({ big: '–', small: 'checking' })
  })
  it('minutesText', () => { expect(minutesText(45)).toBe('45m'); expect(minutesText(120)).toBe('2h'); expect(minutesText(80)).toBe('1h 20') })
})

describe('nudge: first match wins, in order', () => {
  const run = { id: 9, taskId: 1, side: 'work' as const, lane: 'own' as const, plannedMin: 20, startedAt: new Date(NOW).toISOString(), endedAt: null, completed: false }
  const due = { id: 1, text: 'Call GP', kind: 'ping' as const, dueAt: '2026-10-31T15:00:00Z', repeat: null, at: null, repeatSpec: null }
  const life = (o: Partial<Today> = {}) => base({ side: 'life', energy: 'ok', ...o })
  it('1 block running', () => expect(nudge(base({ running: run, energy: null, tasks: [task(1, 'Ship it')] }), 'work', true, NOW)).toEqual({ text: 'Focus: Ship it', tile: 'focus' }))
  it('2 on a break', () => expect(nudge(base({ energy: null }), 'work', true, NOW)).toEqual({ text: 'On a break', tile: 'focus' }))
  it('3 energy unanswered: Today on Life, Focus on Work', () => {
    expect(nudge(life({ energy: null, evening: { lines: ['x'] } }), 'life', false, NOW)).toEqual({ text: 'Energy right now?', tile: 'today' })
    expect(nudge(base({ energy: null, reminders: [due] }), 'work', false, NOW)).toEqual({ text: 'Energy right now?', tile: 'focus' })
  })
  it('4 evening phase', () => expect(nudge(life({ evening: { lines: ['wind down'] }, dailies: [{ id: 1, title: 'D', done: false, streak: 0 }] }), 'life', false, NOW).tile).toBe('today'))
  it('5 fun ready, only when idle and not blocked', () => {
    const fun = { allowance: 60, used: 0, left: 60, running: null }
    expect(nudge(life({ fun, dailies: [{ id: 1, title: 'D', done: false, streak: 0 }] }), 'life', false, NOW)).toEqual({ text: 'Fun time ready', tile: 'today' })
    expect(nudge(life({ fun: { ...fun, left: 0 }, dailies: [{ id: 1, title: 'D', done: false, streak: 0 }] }), 'life', false, NOW).text).toBe('D still open today')
  })
  it('6 a daily undone', () => expect(nudge(life({ dailies: [{ id: 1, title: 'Stretch', done: true, streak: 0 }, { id: 2, title: 'Vitamins', done: false, streak: 0 }], reminders: [due] }), 'life', false, NOW)).toEqual({ text: 'Vitamins still open today', tile: 'today' }))
  it('7 reminder due today (not tomorrow)', () => {
    expect(nudge(life({ reminders: [due] }), 'life', false, NOW)).toEqual({ text: 'Call GP', tile: 'reminders' })
    expect(nudge(life({ reminders: [{ ...due, dueAt: '2026-11-02T15:00:00Z' }] }), 'life', false, NOW).text).toBe('Nothing urgent')
  })
  it('8 Work next-up task', () => expect(nudge(base({ tasks: [task(1, 'Ship it')] }), 'work', false, NOW)).toEqual({ text: 'Next: Ship it', tile: 'focus' }))
  it('9 nothing', () => {
    expect(nudge(base(), 'work', false, NOW).text).toBe('Nothing urgent')
    expect(nudge(life(), 'life', false, NOW)).toEqual({ text: 'Nothing urgent', tile: 'today' })
  })
  it('a Work block on the Life side is not a Life nudge', () => expect(nudge(life({ running: run }), 'life', false, NOW).text).toBe('Nothing urgent'))
})

describe('spa and cinema tile', () => {
  const now = Date.parse('2026-10-31T12:00:00.000Z'), checkedAt = '2026-10-31T11:50:00.000Z'
  const spa = { headcount: 3, busyness: 'Quiet', updatedAt: '2026-10-31T11:30:00.000Z' }
  const tile = (o: object) => tiles(base({ side: 'life', spa, ...o } as any), 'life', { ...x, now }).find((t) => t.id === 'spa')!
  it('one tile: no separate cinema tile, and its page holds both cards', () => {
    expect(TILE_IDS.life).not.toContain('cinema')
    expect(LIFE_PAGES.spa).toEqual(['spa', 'cinema'])
  })
})

describe('pages', () => {
  const oldLife = ['water', 'evening', 'daily', 'important', 'spa', 'cinema', 'fun', 'rings', 'recovery', 'upcoming', 'mail', 'meals', 'books', 'habits', 'tasks', 'energy', 'kitchen', 'shopping', 'history', 'hoover', 'heaters', 'music', 'lights', 'basket', 'russian', 'engineer'] // russian: a Life tile with its own page; music, lights: added with Spotify and the Govee lamps; heaters: added with the panel heaters; history: added later, a card of its own; reading: left the Read page (its keys live on each book's Book tab)
  const oldWork = ['important', 'clock', 'lanes', 'upcoming', 'mail', 'spine', 'tasks', 'buildtime', 'stack', 'energy', 'pc', 'laptop'] // pc, laptop: added later, cards of their own
  const flat = (p: Record<string, string[]>) => Object.values(p).flat().sort()
  it('every old Life card is in exactly one page', () => expect(flat(LIFE_PAGES)).toEqual([...oldLife].sort()))
  it('every old Work card is in exactly one page', () => expect(flat(WORK_PAGES)).toEqual([...oldWork].sort()))
  it('the Read page is the books card alone', () => expect(LIFE_PAGES.read).toEqual(['books']))
  it('tile ids match the page maps', () => {
    expect(Object.keys(LIFE_PAGES)).toEqual(TILE_IDS.life)
    expect(Object.keys(WORK_PAGES)).toEqual(TILE_IDS.work)
  })
  it('a block ending opens Focus unless it is already open', () => {
    expect(pageAfterBlockEnd(null)).toBe('focus')
    expect(pageAfterBlockEnd('tasks')).toBe('focus')
    expect(pageAfterBlockEnd('focus')).toBeNull()
  })
})

describe('nudge: every tile it names exists on that side', () => {
  it('a reminder due today on Work opens Tasks, where its card lives', () => {
    const now = Date.parse('2026-11-01T09:00:00Z')
    const r = { id: 1, text: 'Call GP', kind: 'ping', dueAt: '2026-11-01T12:00:00Z', repeat: null, at: null } as never
    const t = base({ reminders: [r], tasks: [], energy: 'ok' as never })
    expect(nudge(t, 'work', false, now).tile).toBe('tasks')
    expect(WORK_PAGES.tasks).toContain('upcoming')
    for (const side of ['work', 'life'] as const) expect(TILE_IDS[side]).toContain(nudge(t, side, false, now).tile)
  })
})

describe('nextCard: first match wins', () => {
  const run = { id: 7, taskId: 1, side: 'work', lane: 'client', plannedMin: 20, startedAt: new Date(NOW - 5 * 60_000).toISOString(), endedAt: null, completed: false }
  const life = (o: Partial<Today> = {}) => base({ side: 'life', ...o } as Partial<Today>)
  const water = (ml: number, byNow: number) => ({ ml, goal: 2500, glass: 300, byNow, lastId: null })
  const rem = (id: number, dueAt: string) => ({ id, text: 'Call the dentist', kind: 'ping' as const, dueAt, repeat: null, at: null, repeatSpec: null })
  const daily = { id: 4, title: 'Stretch', done: false, streak: 0 }

  it('1 block running: title, timer, lane, no key', () => expect(nextCard(base({ running: run, tasks: [task(1, 'Ship it')] } as Partial<Today>), 'work', false, NOW)).toMatchObject({ tile: 'focus', head: 'Ship it', line: '15:00', timer: true, lane: 'client', action: null, undoText: '' }))
  it('2 on a break', () => expect(nextCard(base(), 'work', true, NOW)).toMatchObject({ tile: 'focus', head: 'Focus', line: 'On a break', action: null }))
  it('3 energy unset: Work goes to focus, Life to today', () => {
    expect(nextCard(base({ energy: null }), 'work', false, NOW)).toMatchObject({ tile: 'focus', head: null, line: 'Energy right now?', action: { kind: 'energy' }, undoText: 'Energy saved' })
    expect(nextCard(life({ energy: null }), 'life', false, NOW)).toMatchObject({ tile: 'today', action: { kind: 'energy' } })
  })
  it('4 Life evening lines match nudge', () => {
    const t = life({ evening: { lines: ['Bed by 22:30 (details)'] } } as unknown as Partial<Today>)
    expect(nextCard(t, 'life', false, NOW)).toMatchObject({ tile: 'today', head: 'Today', line: 'Bed by 22:30', action: null })
    expect(nextCard(t, 'life', false, NOW).line).toBe(nudge(t, 'life', false, NOW).text)
  })
  it('5 Life fun idle', () => {
    const t = life({ fun: { allowance: 60, used: 0, left: 60, running: null } } as unknown as Partial<Today>)
    expect(nextCard(t, 'life', false, NOW)).toMatchObject({ tile: 'today', line: 'Fun time ready', action: null })
    expect(nextCard({ ...t, running: run } as Today, 'life', false, NOW).line).not.toBe('Fun time ready') // disabled while a focus block runs
  })
  it('6 water a glass behind: +Glass with progress', () => expect(nextCard(life({ water: water(500, 800) }), 'life', false, NOW)).toMatchObject({ tile: 'water', head: 'Water', line: '300 ml behind', action: { kind: 'water', ml: 300 }, label: '+Glass', progress: 0.2, undoText: 'Added a glass' }))
  it('6 water behind by less than a glass falls through', () => expect(nextCard(life({ water: water(500, 799), dailies: [daily] } as Partial<Today>), 'life', false, NOW)).toMatchObject({ tile: 'today', action: { kind: 'daily', id: 4 } }))
  it('6 water progress caps at 1', () => expect(nextCard(life({ water: { ...water(2600, 3000), goal: 2500 } }), 'life', false, NOW).progress).toBe(1))
  it('6 does not appear on Work', () => expect(nextCard(base({ water: water(0, 2000) } as Partial<Today>), 'work', false, NOW).tile).not.toBe('water'))
  it('7 daily not done', () => expect(nextCard(life({ dailies: [{ ...daily, done: true }, { ...daily, id: 5, title: 'Walk' }] } as Partial<Today>), 'life', false, NOW)).toMatchObject({ tile: 'today', head: 'Today', line: 'Walk still open', action: { kind: 'daily', id: 5 }, label: 'Done', undoText: 'Walk done' }))
  it('8 reminder due now: Done key; Work goes to tasks, Life to reminders', () => {
    const t = { reminders: [rem(9, new Date(NOW - 60_000).toISOString())] }
    expect(nextCard(base(t), 'work', false, NOW)).toMatchObject({ tile: 'tasks', head: 'Reminder', line: 'Call the dentist', action: { kind: 'reminder', id: 9 }, label: 'Done', undoText: 'Reminder done' })
    expect(nextCard(life(t), 'life', false, NOW)).toMatchObject({ tile: 'reminders', action: { kind: 'reminder', id: 9 } })
  })
  it('8 Done only for a one-off ping: dropping a repeat ends the series, dropping a task reminder cancels the task', () => {
    const r = rem(9, new Date(NOW - 60_000).toISOString())
    expect(nextCard(life({ reminders: [{ ...r, repeat: 'daily' }] }), 'life', false, NOW)).toMatchObject({ tile: 'reminders', action: null, label: '' })
    expect(nextCard(life({ reminders: [{ ...r, kind: 'task' }] }), 'life', false, NOW)).toMatchObject({ tile: 'reminders', action: null, label: '' })
  })
  it('9 no Start while a fun block runs: the server would refuse it', () => {
    expect(nextCard(base({ tasks: [task(1, 'Ship it')], running: { id: 1, lane: 'fun', startedAt: new Date(NOW).toISOString(), plannedMin: 20 } as never }), 'work', false, NOW)).toMatchObject({ line: 'Ship it', action: null, label: '' })
  })
  it('8 reminder due later today has no action', () => expect(nextCard(life({ reminders: [rem(9, new Date(NOW + 3 * 3600_000).toISOString())] }), 'life', false, NOW)).toMatchObject({ tile: 'reminders', action: null, label: '' }))
  it('9 Work next task: Start with its lane', () => expect(nextCard(base({ tasks: [task(1, 'Write spec', 'own')] }), 'work', false, NOW)).toMatchObject({ tile: 'focus', head: 'Focus', line: 'Write spec', action: { kind: 'start' }, label: 'Start', lane: 'own' }))
  it('9 pick title and pickLane win', () => expect(nextCard(base({ tasks: [task(1, 'Write spec', 'own')] }), 'work', false, NOW, 'Picked', 'client')).toMatchObject({ line: 'Picked', lane: 'client' }))
  it('9 no task falls back to the lane name', () => expect(nextCard(base(), 'work', false, NOW, undefined, 'own')).toMatchObject({ line: 'Own project time', lane: 'own' }))
  it('10 nothing urgent is quiet with no key', () => {
    expect(nextCard(life(), 'life', false, NOW)).toMatchObject({ tile: 'today', head: null, line: 'Nothing urgent', quiet: true, action: null })
    expect(nextCard(base({ targets: { client: 0, own: 0 } }), 'work', false, NOW)).toMatchObject({ tile: 'focus', quiet: true })
  })
})

describe('a water-conditional reminder is quiet on Home while on track', () => {
  const r = { id: 1, text: 'Drink water', kind: 'ping', dueAt: '2026-10-31T09:00:00Z', repeat: null, at: null, repeatSpec: null, belowWater: true }
  const life = (ml: number) => base({ side: 'life', reminders: [r], water: { ml, goal: 2500, glass: 300, byNow: 500, lastId: null } } as Partial<Today>)
  it('on track: no nudge, no card', () => {
    expect(nudge(life(500), 'life', false, NOW).text).not.toBe('Drink water')
    expect(JSON.stringify(nextCard(life(500), 'life', false, NOW))).not.toContain('Drink water')
  })
  it('behind: the nudge names it', () => expect(nudge(life(400), 'life', false, NOW).text).toBe('Drink water'))
})

describe('features: tiles and cards that are off', () => {
  const ids = (side: 'life' | 'work', features?: string[]) => tiles(base({ side }), side, { ...x, features }).map((t) => t.id)
  const one = (id: string, features?: string[], side: 'life' | 'work' = 'life') => tiles(base({ side }), side, { ...x, features }).find((t) => t.id === id)
  it('a missing list shows every tile', () => {
    expect(ids('life')).toEqual(TILE_IDS.life)
    expect(ids('work')).toEqual(TILE_IDS.work)
  })
  it('an empty list leaves the tiles that have a core card', () => {
    expect(ids('life', [])).toEqual(['food', 'water', 'today', 'reminders', 'history'])
    expect(ids('work', [])).toEqual(['focus', 'tasks'])
  })
  it('a tile shows when at least one of its cards is on', () => {
    expect(ids('life', ['health'])).toEqual(['food', 'sleep', 'water', 'today', 'reminders', 'history'])
    expect(ids('life', ['language'])).toEqual(['food', 'water', 'today', 'reminders', 'russian', 'history'])
    expect(ids('life', ['reading'])).toContain('read')
    expect(ids('life', ['lights'])).toContain('music'); expect(ids('life', ['cinema'])).toContain('spa')
    expect(ids('work', ['mail'])).toEqual(['focus', 'tasks', 'mail'])
    expect(ids('work', ['laptop'])).toContain('hours'); expect(ids('work', ['work'])).toEqual(['focus', 'tasks', 'hours', 'sessions'])
  })
  it('cards follow their own feature', () => {
    expect(cardsFor(LIFE_PAGES.music, ['music'])).toEqual(['music'])
    expect(cardsFor(LIFE_PAGES.music, ['music', 'lights'])).toEqual(['music', 'lights'])
    expect(cardsFor(LIFE_PAGES.spa, [])).toEqual([])
    expect(cardsFor(LIFE_PAGES.food, [])).toEqual(['kitchen', 'shopping'])
    expect(cardsFor(LIFE_PAGES.food, ['takeaway'])).toEqual(['kitchen', 'shopping', 'basket'])
    expect(cardsFor(LIFE_PAGES.sleep, ['health'])).toEqual(['recovery'])
    expect(cardsFor(WORK_PAGES.hours, ['work'])).toEqual(['lanes', 'spine', 'buildtime'])
    expect(cardsFor(WORK_PAGES.hours, ['laptop'])).toEqual(['laptop'])
    expect(cardsFor(WORK_PAGES.hours, ['pclog'])).toEqual(['pc'])
    expect(cardsFor(WORK_PAGES.hours)).toEqual(['lanes', 'pc', 'laptop', 'spine', 'buildtime'])
  })
  it('without work, the Hours tile is the Computer tile', () => {
    expect(tileLabel('hours', ['laptop'])).toBe('Computer'); expect(tileLabel('hours', ['laptop', 'work'])).toBe('Hours'); expect(tileLabel('hours')).toBe('Hours')
    expect(one('hours', ['laptop'], 'work')).toMatchObject({ label: 'Computer', big: 'Rules', small: 'what Brixo may press', quiet: false })
    expect(one('hours', ['laptop', 'work'], 'work')?.big).toBe('0m')
  })
  it('page titles say what is in them', () => {
    expect(tileLabel('music', ['lights'])).toBe('Lights'); expect(tileLabel('music', ['music'])).toBe('Music'); expect(tileLabel('music', ['music', 'lights'])).toBe('Music & lights')
    expect(tileLabel('spa', ['cinema'])).toBe('Cinema'); expect(tileLabel('spa', ['spa', 'cinema'])).toBe('Spa & Cinema'); expect(tileLabel('spa', ['spa'])).toBe('Spa')
    expect(tileLabel('food', [])).toBe('Kitchen'); expect(tileLabel('food', ['health'])).toBe('Fuel'); expect(tileLabel('food')).toBe('Fuel')
    expect(one('food', [])?.label).toBe('Kitchen'); expect(one('music', ['lights'])?.label).toBe('Lights')
  })
  it('the Kitchen tile never shows calories', () => {
    const t = one('food', [])!; expect(`${t.big} ${t.small}`).not.toMatch(/kcal|protein|burnt|eaten/); expect(t.big).toBe('–')
  })
  it('the lamps line shows only when lights are on', () => {
    const lit = { configured: true, lamps: [{ on: true }] } as never
    expect(one('music', ['music', 'lights'])?.small).not.toBe('paused')
    const only = tiles(base({ side: 'life' }), 'life', { ...x, features: ['lights'], lights: lit }).find((t) => t.id === 'music')!
    expect(only.big).toBe('1'); expect(only.small).toBe('lamp on')
    const musicOnly = tiles(base({ side: 'life' }), 'life', { ...x, features: ['music'], lights: lit }).find((t) => t.id === 'music')!
    expect(musicOnly.small).not.toMatch(/lamp/)
  })
  it('landing: a link to an off page is ignored; lights lands on its page only when lights are on', () => {
    expect(landing('?tile=lights', ['music'])?.tile).toBeUndefined()
    expect(landing('?tile=lights', ['lights'])?.tile).toBe('music')
    expect(landing('?tile=russian', [])).toBeNull(); expect(landing('?tile=russian', ['language'])?.tile).toBe('russian')
    expect(landing('?tile=russian')?.tile).toBe('russian')
    expect(landing('?tile=spa', ['cinema'])?.tile).toBe('spa')
  })
  it('the next card and nudge only point at shown tiles', () => {
    const t = base({ side: 'life' })
    expect(ids('life', []).includes(nextCard(t, 'life', false, NOW).tile)).toBe(true)
    expect(ids('life', []).includes(nudge(t, 'life', false, NOW).tile)).toBe(true)
  })
})
