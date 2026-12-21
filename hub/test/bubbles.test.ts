import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CalEvent } from '../src/calendar.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { bubbleFacts, bubbleTick, pickBubble, type BubbleDeps, type BubbleFacts, type BubbleRow } from '../src/bubbles.js'

// December: London = UTC, so the clock strings below are London times.
const at = (hm: string, day = '2026-12-01') => `${day}T${hm}:00.000Z`
const ago = (now: string, min: number) => new Date(Date.parse(now) - min * 60_000).toISOString()
const ahead = (now: string, min: number) => ago(now, -min)

// A quiet moment: nothing is true.
const facts = (now: string, o: Partial<BubbleFacts> = {}): BubbleFacts => ({
  on: true, commentsOn: false, waterOn: true, talk: false, deskLastSeen: ago(now, 1), rows: [], events: [],
  water: { ml: 2000, byNow: 0, glass: 300 }, gym: { day: false, done: false }, spa: null, quick: [], meals: [], kcalLeft: null, bedtime: '23:00', ...o,
})
const pick = (hm: string, o: Partial<BubbleFacts> = {}) => pickBubble(facts(at(hm), o), at(hm))
const kind = (hm: string, o: Partial<BubbleFacts> = {}) => { const p = pick(hm, o); return p && 'text' in p ? p.kind : null }
const ev = (startIso: string, mins = 30, o: Partial<CalEvent> = {}): CalEvent => ({ id: 'e', title: 'Standup', start: startIso, end: ahead(startIso, mins), allDay: false, ...o })
const row = (o: Partial<BubbleRow> = {}): BubbleRow => ({ kind: 'water', text: 'x', createdAt: at('09:00'), shownAt: null, expiresAt: at('09:10'), answeredAt: null, outcome: null, ...o })

describe('trigger edges', () => {
  const behind = { water: { ml: 700, byNow: 1000, glass: 300 } }
  it('water: exactly one glass behind is true, less is false', () => {
    expect(pick('12:00', behind)).toEqual({ kind: 'water', text: 'How about some water?', action: true })
    expect(kind('12:00', { water: { ml: 701, byNow: 1000, glass: 300 } })).toBeNull()
  })
  it('water: 08:00 to 21:00, and off with the water_nudge setting', () => {
    expect(kind('07:59', behind)).toBeNull()
    expect(kind('08:00', behind)).toBe('water')
    expect(kind('20:59', behind)).toBe('water')
    expect(kind('21:00', behind)).toBeNull()
    expect(kind('12:00', { ...behind, waterOn: false })).toBeNull()
  })
  it('gym: a gym day, not trained, 07:00-20:00, no event starting within 60 min', () => {
    const gym = { gym: { day: true, done: false }, meals: [at('17:30')] } // a meal keeps dinner out of the way
    expect(pick('10:00', gym)).toEqual({ kind: 'gym', text: 'Gym time?', action: true })
    expect(kind('07:00', gym)).toBe('gym')
    expect(kind('19:59', gym)).toBe('gym')
    expect(kind('20:00', gym)).toBeNull()
    expect(kind('10:00', { gym: { day: false, done: false } })).toBeNull()
    expect(kind('10:00', { gym: { day: true, done: true } })).toBeNull()
    expect(kind('10:00', { ...gym, events: [ev(at('11:00'))] })).toBeNull()
    expect(kind('10:00', { ...gym, events: [ev(at('11:01'))] })).toBe('gym')
    expect(kind('10:00', { ...gym, events: [ev(at('10:30'), 30, { cancelled: true })] })).toBe('gym')
  })
  it('race: two quick tasks, the oldest, title cut to 32, 09:00-18:00', () => {
    const two = { quick: [{ id: 7, title: 'Book dentist appointment for the family next week' }, { id: 9, title: 'Pay' }] }
    expect(pick('09:00', two)).toEqual({ kind: 'race', text: 'Got 2 min for Book dentist appointment for…?', action: true, taskId: 7 })
    expect(kind('09:00', { quick: [two.quick[0]] })).toBeNull()
    expect(kind('08:59', two)).toBeNull()
    expect(kind('18:00', two)).toBeNull()
  })
  it('meeting: the next event starts within 10 min, title cut to 28, no action', () => {
    const e = ev(at('12:10'), 30, { title: 'Quarterly planning with the whole team' })
    expect(pick('12:00', { events: [e] })).toEqual({ kind: 'meeting', text: 'Quarterly planning with the… at 12:10', action: false, eventId: 'e' })
    expect(kind('11:59', { events: [e] })).toBeNull()
    expect(kind('12:00', { events: [ev(at('12:05'), 30, { allDay: true })] })).toBeNull()
  })
  it('lunch: 12:45-15:00, no meal since 11:00, with kcal left when known', () => {
    expect(pick('12:45', { kcalLeft: 900 })).toEqual({ kind: 'lunch', text: 'Lunch? 900 kcal left', action: true })
    expect(pick('12:45')).toEqual({ kind: 'lunch', text: 'Lunch?', action: true })
    expect(kind('12:44')).toBeNull()
    expect(kind('15:00')).toBeNull()
    expect(kind('13:00', { meals: [at('11:00')] })).toBeNull()
    expect(kind('13:00', { meals: [at('10:59')] })).toBe('lunch')
  })
  it('dinner: 19:15-21:00, no meal since 17:00', () => {
    expect(pick('19:15', { kcalLeft: 700 })).toEqual({ kind: 'dinner', text: 'Dinner? 700 kcal left', action: true })
    expect(kind('19:14')).toBeNull()
    expect(kind('21:00')).toBeNull()
    expect(kind('20:00', { meals: [at('17:00')] })).toBeNull()
    expect(kind('20:00', { meals: [at('16:59')] })).toBe('dinner')
  })
  it('wind down: the 45 min before bedtime, also after 22:00 and after midnight', () => {
    expect(pick('21:00', { bedtime: '21:45' })).toEqual({ kind: 'wind_down', text: 'Wind down soon?', action: true })
    expect(kind('20:59', { bedtime: '21:45', meals: [at('18:00')] })).toBeNull()
    expect(kind('21:45', { bedtime: '21:45' })).toBeNull()
    expect(kind('21:59', { bedtime: '00:20' })).toBeNull()
    expect(kind('23:35', { bedtime: '00:20' })).toBe('wind_down')
    expect(kind('00:19', { bedtime: '00:20' })).toBe('wind_down')
    expect(kind('00:20', { bedtime: '00:20' })).toBeNull()
    expect(kind('22:10', { bedtime: '22:30' })).toBe('wind_down') // not stopped by the night block
  })
  it('comment: only when nothing else is true, 10:00-20:00, 2 h apart, under 3 a day', () => {
    const c = { commentsOn: true, meals: [at('17:30')] }
    const said = (hm: string, o: Partial<BubbleRow> = {}) => row({ kind: 'comment', createdAt: at(hm), shownAt: at(hm), expiresAt: ahead(at(hm), 10), ...o })
    expect(pick('10:00', c)).toEqual({ kind: 'comment', text: '', action: false })
    expect(kind('09:59', c)).toBeNull()
    expect(kind('20:00', c)).toBeNull()
    expect(kind('12:00', { ...c, water: { ml: 0, byNow: 1000, glass: 300 } })).toBe('water')
    expect(kind('12:00', { ...c, rows: [said('10:01')] })).toBeNull()
    expect(kind('12:01', { ...c, rows: [said('10:01')] })).toBe('comment')
    expect(kind('19:00', { ...c, rows: [said('10:00'), said('12:00'), said('14:00')] })).toBeNull()
  })
})

describe('budget', () => {
  const NOW = at('12:00')
  const behind = { water: { ml: 0, byNow: 1000, glass: 300 } }
  const inEvent = ev(ago(NOW, 5))
  const shownLive = row({ kind: 'gym', createdAt: ago(NOW, 2), shownAt: ago(NOW, 2), expiresAt: ahead(NOW, 8) })
  const shownOld = row({ kind: 'gym', createdAt: ago(NOW, 20), shownAt: ago(NOW, 20), expiresAt: ago(NOW, 10), answeredAt: ago(NOW, 19), outcome: 'yes' })
  const saidNo = row({ createdAt: ago(NOW, 50), expiresAt: ago(NOW, 40), answeredAt: ago(NOW, 45), outcome: 'no' })

  it('each skip reason, in order: every earlier block wins over the later ones', () => {
    const all: Partial<BubbleFacts> = { ...behind, talk: true, events: [inEvent], deskLastSeen: ago(NOW, 11), rows: [shownLive, shownOld, saidNo] }
    const night = pickBubble(facts(at('07:00'), { ...behind }), at('06:59')) // water is false at night, so nothing to skip
    expect(night).toBeNull()
    expect(pickBubble(facts(at('22:00'), { ...all, events: [ev(ahead(at('22:00'), 5))] }), at('22:00'))).toEqual({ skip: 'night', kind: 'meeting' })
    expect(pickBubble(facts(at('22:00'), { ...all, bedtime: '22:30' }), at('22:00'))).toEqual({ skip: 'talk', kind: 'wind_down' }) // wind down passes the night block
    const t22 = at('22:00'), liveWater = row({ createdAt: ago(t22, 2), shownAt: ago(t22, 2), expiresAt: ahead(t22, 8) })
    expect(pickBubble(facts(t22, { bedtime: '22:30', events: [ev(ahead(t22, 5))], deskLastSeen: t22, rows: [liveWater] }), t22)).toEqual({ skip: 'live', kind: 'wind_down' }) // review r2 F5: a wind down that replaced a meeting at night keeps the live check
    expect(pickBubble(facts(NOW, { ...behind, events: null }), NOW)).toEqual({ skip: 'calendar', kind: 'water' }) // an unreadable calendar is not an empty one
    expect(pickBubble(facts(NOW, all), NOW)).toEqual({ skip: 'talk', kind: 'water' })
    expect(pickBubble(facts(NOW, { ...all, talk: false }), NOW)).toEqual({ skip: 'meeting', kind: 'water' })
    expect(pickBubble(facts(NOW, { ...all, talk: false, events: [] }), NOW)).toEqual({ skip: 'away', kind: 'water' })
    expect(pickBubble(facts(NOW, { ...behind, rows: [shownLive, shownOld, saidNo] }), NOW)).toEqual({ skip: 'live', kind: 'water' })
    expect(pickBubble(facts(NOW, { ...behind, rows: [shownOld, saidNo] }), NOW)).toEqual({ skip: 'gap', kind: 'water' })
    expect(pickBubble(facts(NOW, { ...behind, rows: [saidNo] }), NOW)).toEqual({ skip: 'muted', kind: 'water' })
    expect(pickBubble(facts(NOW, behind), NOW)).toMatchObject({ kind: 'water', action: expect.any(Boolean) })
  })
  it('away: never seen, or seen more than 10 min ago', () => {
    expect(pickBubble(facts(NOW, { ...behind, deskLastSeen: null }), NOW)).toEqual({ skip: 'away', kind: 'water' })
    expect(pickBubble(facts(NOW, { ...behind, deskLastSeen: ago(NOW, 10) }), NOW)).toMatchObject({ kind: 'water', action: expect.any(Boolean) })
  })
  it('the gap is 30 min from SHOWN: a bubble never shown does not count', () => {
    const shown = (m: number) => row({ kind: 'gym', createdAt: ago(NOW, m), shownAt: ago(NOW, m), expiresAt: ago(NOW, m - 10), answeredAt: ago(NOW, m), outcome: 'yes' })
    expect(pickBubble(facts(NOW, { ...behind, rows: [shown(29)] }), NOW)).toEqual({ skip: 'gap', kind: 'water' })
    expect(pickBubble(facts(NOW, { ...behind, rows: [shown(30)] }), NOW)).toMatchObject({ kind: 'water', action: expect.any(Boolean) })
    expect(pickBubble(facts(NOW, { ...behind, rows: [row({ kind: 'gym', createdAt: ago(NOW, 20), expiresAt: ago(NOW, 10) })] }), NOW)).toMatchObject({ kind: 'water', action: expect.any(Boolean) })
  })
  it('the meeting kind is exempt from gap, and is never muted', () => {
    const soon = ev(ahead(NOW, 8))
    const no = row({ kind: 'meeting', createdAt: ago(NOW, 20), expiresAt: ago(NOW, 10), answeredAt: ago(NOW, 15), outcome: 'no' })
    expect(pickBubble(facts(NOW, { events: [soon], rows: [shownOld, no] }), NOW)).toMatchObject({ kind: 'meeting', action: expect.any(Boolean) })
  })
  it('muted: an expiry or a no in the last 60 min, and a gym yes; a water yes does not mute', () => {
    const expired = (m: number) => row({ createdAt: ago(NOW, m + 10), expiresAt: ago(NOW, m) })
    expect(pickBubble(facts(NOW, { ...behind, rows: [expired(59)] }), NOW)).toEqual({ skip: 'muted', kind: 'water' })
    expect(pickBubble(facts(NOW, { ...behind, rows: [expired(60)] }), NOW)).toMatchObject({ kind: 'water', action: expect.any(Boolean) })
    const yes = (k: BubbleRow['kind']) => row({ kind: k, createdAt: ago(NOW, 40), expiresAt: ago(NOW, 30), answeredAt: ago(NOW, 39), outcome: 'yes' })
    expect(pickBubble(facts(NOW, { gym: { day: true, done: false }, rows: [yes('gym')] }), NOW)).toEqual({ skip: 'muted', kind: 'gym' })
    expect(pickBubble(facts(NOW, { ...behind, rows: [yes('water')] }), NOW)).toMatchObject({ kind: 'water', action: expect.any(Boolean) })
    expect(pickBubble(facts(NOW, { ...behind, rows: [row({ createdAt: ago(NOW, 20), expiresAt: ago(NOW, 10), outcome: 'replaced' })] }), NOW)).toMatchObject({ kind: 'water', action: expect.any(Boolean) })
  })
  it('a muted kind gives way to the next true one, in priority order', () => {
    const noWater = row({ createdAt: ago(NOW, 50), expiresAt: ago(NOW, 40), answeredAt: ago(NOW, 45), outcome: 'no' })
    expect(pickBubble(facts(NOW, { ...behind, gym: { day: true, done: false }, rows: [noWater] }), NOW)).toMatchObject({ kind: 'gym', action: expect.any(Boolean) })
  })
  it('a meeting bubble replaces a live water bubble: live does not block it', () => {
    const live = row({ createdAt: ago(NOW, 2), shownAt: ago(NOW, 2), expiresAt: ahead(NOW, 8) })
    expect(pickBubble(facts(NOW, { events: [ev(ahead(NOW, 8))], rows: [live] }), NOW)).toMatchObject({ kind: 'meeting', action: expect.any(Boolean) })
  })
})

describe('settings off', () => {
  const behind = { water: { ml: 0, byNow: 1000, glass: 300 } }
  it('bubbles off: nothing, not even a skip', () => {
    expect(pick('12:00', { ...behind, on: false })).toBeNull()
  })
  it('comments off: no comment', () => {
    expect(pick('12:00', { commentsOn: false })).toBeNull()
  })
})

describe('bubbleTick', () => {
  const blank = { kcal: null, proteinG: null, carbsG: null, fatG: null, photoPath: null }
  const T0 = at('12:00')
  const mk = (o: Partial<BubbleDeps> = {}) => {
    const store = createStore(openDb(':memory:'))
    store.setSetting('water_goal_ml', '2500') // behind-line at noon is well over one glass
    store.setSetting('desk_last_seen', ago(T0, 1))
    const deps: BubbleDeps = { events: async () => [], talkOpen: () => false, spa: () => null, gym: () => null, comment: async () => null, ...o }
    const rows = () => store.db.prepare('SELECT * FROM bubbles ORDER BY id').all() as { id: number; kind: string; text: string; proposal_id: number | null; created_at: string; expires_at: string; outcome: string | null; shown_at: string | null }[]
    const turns = () => store.db.prepare("SELECT * FROM lily_turns ORDER BY id").all() as { text: string; keys: string | null; who: string }[]
    return { store, deps, rows, turns }
  }
  it('an unreadable calendar (null or a throw) shows nothing and logs skipped:calendar once', async () => {
    for (const events of [async () => null, async () => { throw new Error('mail down') }]) {
      const m = mk({ events })
      await bubbleTick(m.store, T0, m.deps); await bubbleTick(m.store, ahead(T0, 2), m.deps)
      expect(m.rows().map((r) => r.outcome)).toEqual(['skipped:calendar'])
      expect(m.turns()).toHaveLength(0)
    }
  })
  it('race picks only a task the desk tasks card shows (work side), not a life task', async () => {
    const m = mk()
    const add = (title: string, side: 'life' | 'work') => m.store.addTask({ title, side, lane: side === 'work' ? 'own' : null, estMinutes: 2, firstStep: null })
    add('Life one', 'life'); add('Life two', 'life'); add('Work one', 'work')
    expect((await bubbleFacts(m.store, T0, m.deps)).quick.map((q) => q.title)).toEqual(['Work one'])
  })
  it('nothing true: no row, no turn', async () => {
    const r = mk({}); r.store.setSetting('water_goal_ml', '100')
    await bubbleTick(r.store, T0, r.deps)
    expect(r.rows()).toEqual([]); expect(r.turns()).toEqual([])
  })
  it('a true water trigger writes one row, one proposal and one Brixo chat turn with a button', async () => {
    const r = mk()
    await bubbleTick(r.store, T0, r.deps)
    const [b] = r.rows()
    expect(r.rows()).toHaveLength(1)
    expect(b).toMatchObject({ kind: 'water', text: 'How about some water?', created_at: T0, expires_at: ahead(T0, 10), outcome: null, shown_at: null })
    const prop = r.store.db.prepare('SELECT * FROM proposals WHERE id = ?').get(b.proposal_id) as { action: string }
    expect(JSON.parse(prop.action)).toEqual({ type: 'bubble', kind: 'water' })
    const [t] = r.turns()
    expect(t.who).toBe('lily'); expect(t.text).toBe('How about some water?')
    expect(JSON.parse(t.keys!)).toEqual([{ text: 'Log a glass', data: `p:${b.proposal_id}` }])
  })
  it('a meeting bubble has no proposal and no chat turn', async () => {
    const r = mk({ events: async () => [ev(ahead(T0, 5))] }); r.store.setSetting('water_goal_ml', '100')
    await bubbleTick(r.store, T0, r.deps)
    expect(r.rows()).toMatchObject([{ kind: 'meeting', text: 'Standup at 12:05', proposal_id: null }])
    expect(r.turns()).toEqual([])
  })
  it('a blocked trigger writes a skipped row once per kind per 30 min, and no turn', async () => {
    const r = mk({ talkOpen: () => true })
    await bubbleTick(r.store, T0, r.deps)
    await bubbleTick(r.store, ahead(T0, 2), r.deps)
    expect(r.rows().map((x) => [x.kind, x.outcome])).toEqual([['water', 'skipped:talk']])
    expect(r.turns()).toEqual([])
    await bubbleTick(r.store, ahead(T0, 31), r.deps)
    expect(r.rows()).toHaveLength(2)
  })
  it('bubbles setting off: no rows at all', async () => {
    const r = mk(); r.store.setSetting('bubbles', 'off')
    await bubbleTick(r.store, T0, r.deps)
    expect(r.rows()).toEqual([])
  })
  it('a meeting bubble replaces a live water bubble: the old row is outcome replaced', async () => {
    const r = mk()
    await bubbleTick(r.store, T0, r.deps)
    r.store.db.prepare('UPDATE bubbles SET shown_at = ?').run(ahead(T0, 1))
    const near = ahead(T0, 3)
    await bubbleTick(r.store, near, { ...r.deps, events: async () => [ev(ahead(near, 8))] })
    expect(r.rows().map((x) => [x.kind, x.outcome])).toEqual([['water', 'replaced'], ['meeting', null]])
  })
  it('comment: one short line from the model; comments with Jarvis or Lily, or over 8 words, are dropped', async () => {
    const say = (line: string | null) => mk({ comment: async () => line })
    const ok = say('Steady day, nice pace.'); ok.store.setSetting('water_goal_ml', '100')
    // 10:00 with a meal logged since 11:00 not needed; lunch not due yet
    await bubbleTick(ok.store, at('10:00'), ok.deps)
    ok.store.setSetting('desk_last_seen', at('10:00'))
    expect(ok.rows()).toMatchObject([{ kind: 'comment', text: 'Steady day, nice pace.' }])
    expect(ok.turns()).toEqual([])
    for (const bad of ['Jarvis says hi', 'Lily would approve', 'one two three four five six seven eight nine', '', null]) {
      const r = say(bad); r.store.setSetting('water_goal_ml', '100'); r.store.setSetting('desk_last_seen', at('10:00'))
      await bubbleTick(r.store, at('10:00'), r.deps)
      expect(r.rows()).toEqual([])
    }
  })
  it('bubble_comments off: the model is never asked', async () => {
    let asked = 0
    const r = mk({ comment: async () => { asked++; return 'Nice.' } }); r.store.setSetting('water_goal_ml', '100'); r.store.setSetting('bubble_comments', 'off'); r.store.setSetting('desk_last_seen', at('10:00'))
    await bubbleTick(r.store, at('10:00'), r.deps)
    expect([asked, r.rows()]).toEqual([0, []])
  })
  it('water_nudge off: no water bubble', async () => {
    const r = mk(); r.store.setSetting('water_nudge', 'off')
    await bubbleTick(r.store, T0, r.deps)
    expect(r.rows()).toEqual([])
  })
  it('two ticks and the desk never drew the first: no second bubble or chat turn while the first is unexpired (never-shown)', async () => {
    const r = mk()
    await bubbleTick(r.store, T0, r.deps)
    await bubbleTick(r.store, ahead(T0, 2), r.deps)
    expect([r.rows().filter((x) => !(x as { outcome?: string }).outcome).length, r.turns().length, r.rows().map((x) => (x as { outcome?: string }).outcome)]).toEqual([1, 1, [null, 'skipped:live']])
  })
  it('meeting repeat: one meeting bubble per event across the 10-min window', async () => {
    const r = mk({ events: async () => [ev(ahead(T0, 9))] }); r.store.setSetting('water_goal_ml', '100')
    for (const m of [0, 2, 4, 6, 8]) await bubbleTick(r.store, ahead(T0, m), r.deps)
    expect(r.rows().filter((x) => x.kind === 'meeting')).toHaveLength(1)
  })
})

describe('build 2c review: meal and wind-down bubbles need health', () => {
  afterEach(() => vi.unstubAllEnvs())
  it('health off: no Lunch?, Dinner? or Wind down soon?; health on: they come back', () => {
    vi.stubEnv('HUB_FEATURES', 'mail')
    expect(kind('13:00')).toBeNull()
    expect(kind('20:00')).toBeNull()
    expect(kind('22:30')).toBeNull()
    vi.stubEnv('HUB_FEATURES', 'health')
    expect(kind('13:00')).toBe('lunch')
    expect(kind('20:00')).toBe('dinner')
    expect(kind('22:30')).toBe('wind_down')
  })
})
