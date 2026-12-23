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
  on: true, commentsOn: false, waterOn: true, raceOn: true, windDownOn: true, gymOn: true, mealsOn: true, talk: false, deskLastSeen: ago(now, 1), rows: [], events: [],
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
  it('water: 08:00 to 21:00, and off with its pop-up switch', () => {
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
  it('comment: only when nothing else is true, 10:00-20:00, 2 h apart, one a day', () => {
    const c = { commentsOn: true, meals: [at('17:30')] }
    const said = (hm: string, o: Partial<BubbleRow> = {}) => row({ kind: 'comment', createdAt: at(hm), shownAt: at(hm), expiresAt: ahead(at(hm), 10), ...o })
    expect(pick('10:00', c)).toEqual({ kind: 'comment', text: '', action: false })
    expect(kind('09:59', c)).toBeNull()
    expect(kind('20:00', c)).toBeNull()
    expect(kind('12:00', { ...c, water: { ml: 0, byNow: 1000, glass: 300 } })).toBe('water')
    const unseen = (hm: string) => said(hm, { shownAt: null })
    expect(kind('12:00', { ...c, rows: [unseen('10:01')] })).toBeNull() // 2 h apart, drawn or not
    expect(kind('12:01', { ...c, rows: [unseen('10:01')] })).toBe('comment')
    expect(pick('19:00', { ...c, rows: [said('10:00')] })).toBeNull() // one drawn comment a Brixo day: nothing is picked, not even a skip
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
  it('the gap is 60 min from SHOWN: a bubble never shown does not count', () => {
    const shown = (m: number) => row({ kind: 'gym', createdAt: ago(NOW, m), shownAt: ago(NOW, m), expiresAt: ago(NOW, m - 10), answeredAt: ago(NOW, m), outcome: 'yes' })
    expect(pickBubble(facts(NOW, { ...behind, rows: [shown(59)] }), NOW)).toEqual({ skip: 'gap', kind: 'water' })
    expect(pickBubble(facts(NOW, { ...behind, rows: [shown(60)] }), NOW)).toMatchObject({ kind: 'water', action: expect.any(Boolean) })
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
  it('hidden rows do not push older ignores out of the last five read from the database', async () => {
    const m = mk()
    const put = (shown: string, mins: number) => m.store.db.prepare("INSERT INTO bubbles (kind, text, created_at, shown_at, expires_at) VALUES ('water', 'x', ?, ?, ?)").run(shown, shown, ahead(shown, mins))
    for (const d of [24, 25, 26, 27, 28]) put(at('09:00', `2026-11-${d}`), 10)
    put(at('09:00', '2026-11-29'), 9) // older than the 36 h window, like the five
    const read = (await bubbleFacts(m.store, T0, m.deps)).rows.map((r) => r.createdAt.slice(8, 10))
    expect(read).toEqual(['24', '25', '26', '27', '28'])
    await bubbleTick(m.store, T0, m.deps)
    expect(m.rows().at(-1)!.outcome).toBe('skipped:rest')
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
  it('bubble_water alone decides the water pop-up: water_nudge is the phone ping only', async () => {
    const off = mk(); off.store.setSetting('bubble_water', 'off')
    await bubbleTick(off.store, T0, off.deps)
    expect(off.rows()).toEqual([])
    const r = mk(); r.store.setSetting('water_nudge', 'off')
    await bubbleTick(r.store, T0, r.deps)
    expect(r.rows()).toMatchObject([{ kind: 'water' }])
  })
  it('each switch is read with its own default: gym and meals off, the rest on', async () => {
    const r = mk()
    expect(await bubbleFacts(r.store, T0, r.deps)).toMatchObject({ waterOn: true, raceOn: true, windDownOn: true, gymOn: false, mealsOn: false })
    for (const k of ['bubble_water', 'bubble_race', 'bubble_wind_down']) r.store.setSetting(k, 'off')
    for (const k of ['bubble_gym', 'bubble_meals']) r.store.setSetting(k, 'on')
    expect(await bubbleFacts(r.store, T0, r.deps)).toMatchObject({ waterOn: false, raceOn: false, windDownOn: false, gymOn: true, mealsOn: true })
  })
  it('facts carry the last 5 finished drawn rows of a kind and the drawn races of 7 days, with their task', async () => {
    const r = mk()
    const add = (kind: string, day: string, outcome: string | null, shown: boolean, pid: number | null = null) => r.store.db.prepare('INSERT INTO bubbles (kind, text, proposal_id, created_at, shown_at, expires_at, outcome) VALUES (?, ?, ?, ?, ?, ?, ?)').run(kind, 'x', pid, at('09:00', day), shown ? at('09:00', day) : null, at('09:10', day), outcome)
    for (const d of ['01', '02', '03', '04', '05', '06']) add('gym', `2026-11-${d}`, 'no', true)
    add('gym', '2026-11-07', 'no', false); add('gym', '2026-11-08', 'replaced', true)
    r.store.db.prepare('INSERT INTO proposals (action, label, created_at) VALUES (?, \'x\', ?)').run(JSON.stringify({ type: 'bubble', kind: 'race', taskId: 42 }), at('09:00', '2026-11-27'))
    add('race', '2026-11-27', 'yes', true, 1)
    const rows = (await bubbleFacts(r.store, T0, r.deps)).rows
    expect(rows.filter((x) => x.kind === 'gym').map((x) => x.createdAt.slice(8, 10))).toEqual(['02', '03', '04', '05', '06'])
    expect(rows.find((x) => x.kind === 'race')).toMatchObject({ taskId: 42 })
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

describe('smarter rules (2026-12-23)', () => {
  const NOW = at('12:00')
  const behind = { water: { ml: 0, byNow: 1000, glass: 300 } }
  const gym = { gym: { day: true, done: false } }
  type K = BubbleRow['kind']
  // Drawn at `when`; unanswered and expired unless told otherwise.
  const drew = (k: K, when: string, o: Partial<BubbleRow> = {}) => row({ kind: k, createdAt: when, shownAt: when, expiresAt: ahead(when, 10), ...o })
  const yes = (when: string) => ({ answeredAt: when, outcome: 'yes' })
  const no = (when: string) => ({ answeredAt: when, outcome: 'no' })
  const run = (now: string, o: Partial<BubbleFacts>) => pickBubble(facts(now, o), now)
  const isWater = { kind: 'water', action: true }

  it('R2.1 gap: a shown meeting starts it for the others; a meeting ignores it', () => {
    const m = drew('meeting', ago(NOW, 59))
    expect(run(NOW, { ...behind, rows: [m] })).toEqual({ skip: 'gap', kind: 'water' })
    expect(run(NOW, { ...behind, rows: [drew('meeting', ago(NOW, 60))] })).toMatchObject(isWater)
  })

  it('R2.2 caps count drawn rows of the Brixo day: 4 in all, water included, meetings not', () => {
    const three = [drew('gym', at('07:00')), drew('spa', at('08:00')), drew('race', at('09:00'))]
    const o = { ...behind, windDownOn: false }
    expect(run(NOW, { ...o, rows: [...three, drew('meeting', at('10:00'))] })).toMatchObject(isWater)
    expect(run(NOW, { ...o, rows: [...three, drew('water', at('10:00'))] })).toEqual({ skip: 'cap', kind: 'water' })
    expect(run(NOW, { ...o, rows: [...three, drew('lunch', at('10:00'), { shownAt: null })] })).toMatchObject(isWater)
  })
  it('R2.2 kind caps: water 2, race 2, the others 1', () => {
    const o = { ...behind, windDownOn: false }
    expect(run(NOW, { ...o, rows: [drew('water', at('08:00'))] })).toMatchObject(isWater)
    expect(run(NOW, { ...o, rows: [drew('water', at('08:00')), drew('water', at('09:00'))] })).toEqual({ skip: 'cap', kind: 'water' })
    const race = { quick: [{ id: 1, title: 'a' }, { id: 2, title: 'b' }] }
    expect(run(NOW, { ...race, rows: [drew('race', at('09:00'))] })).toMatchObject({ kind: 'race' })
    expect(run(NOW, { ...race, rows: [drew('race', at('08:00')), drew('race', at('09:00'))] })).toEqual({ skip: 'cap', kind: 'race' })
    for (const [k, facts2] of [['gym', gym], ['spa', {}], ['wind_down', { bedtime: '12:30' }], ['lunch', {}], ['dinner', {}]] as const) {
      const now = k === 'lunch' ? at('13:00') : k === 'dinner' ? at('20:00') : NOW
      const extra = k === 'spa' ? { spa: { headcount: 1, checkedAt: now } } : facts2
      const p = run(now, { ...extra, rows: [drew(k, ago(now, 120), yes(ago(now, 2880)))] }) // an answer long ago mutes nothing: only the cap is left
      if (k === 'spa') expect(p).toBeNull()
      else expect(p).toEqual({ skip: 'cap', kind: k })
    }
  })
  it('R2 Brixo day ends at 04:00', () => {
    const rows = [drew('wind_down', at('23:30', '2026-11-30'))]
    expect(run(at('00:10'), { bedtime: '00:20', rows })).toEqual({ skip: 'cap', kind: 'wind_down' })
    expect(run(at('22:10'), { bedtime: '22:30', rows })).toMatchObject({ kind: 'wind_down', action: true })
  })
  it('R2.2 one place is kept for wind down while it can still fire', () => {
    const three = [drew('gym', at('07:00')), drew('spa', at('08:00')), drew('race', at('09:00'))]
    expect(run(NOW, { ...behind, rows: three })).toEqual({ skip: 'cap', kind: 'water' })
    expect(run(NOW, { ...behind, rows: three, windDownOn: false })).toMatchObject(isWater)
    const refused = row({ kind: 'wind_down', createdAt: at('05:00'), expiresAt: at('05:10'), ...no(at('05:01')) })
    expect(run(NOW, { ...behind, rows: [...three, refused] })).toMatchObject(isWater)
    const tired = [1, 2, 3, 4, 5].map((d) => drew('wind_down', at('21:00', `2026-11-2${d + 3}`), no(at('21:01', `2026-11-2${d + 3}`))))
    expect(run(NOW, { ...behind, rows: [...tired, ...three] })).toMatchObject(isWater)
    vi.stubEnv('HUB_FEATURES', 'mail')
    expect(run(NOW, { ...behind, rows: three })).toMatchObject(isWater)
    vi.unstubAllEnvs()
    expect(run(at('22:10'), { bedtime: '22:30', rows: three })).toMatchObject({ kind: 'wind_down', action: true })
  })
  it('R2.2 fail-safe: 8 rows made in a day, drawn or not, stop the rest; skipped, meeting rows do not count', () => {
    const made = (i: number, o: Partial<BubbleRow> = {}) => row({ kind: 'comment', createdAt: at(`0${i % 6 + 4}:00`), expiresAt: at(`0${i % 6 + 4}:10`), ...o })
    const seven = [0, 1, 2, 3, 4, 5, 6].map((i) => made(i))
    const other = [made(1, { kind: 'meeting' }), made(2, { outcome: 'skipped:gap' })]
    expect(run(NOW, { ...behind, rows: [...seven, ...other] })).toMatchObject(isWater)
    expect(run(NOW, { ...behind, rows: [...seven, made(3)] })).toEqual({ skip: 'cap', kind: 'water' })
  })

  it('R2.3 "Not now" ends that kind for the Brixo day', () => {
    const rows = [drew('water', at('05:00'), no(at('05:01')))]
    expect(run(at('20:00'), { ...behind, mealsOn: false, rows })).toEqual({ skip: 'muted', kind: 'water' })
    expect(run(at('12:00', '2026-12-02'), { ...behind, rows })).toMatchObject(isWater)
  })
  it('R2.3 a Yes ends wind_down, gym, lunch and dinner for the day, not water or race', () => {
    for (const [k, now, o] of [['gym', at('12:00'), gym], ['lunch', at('14:00'), {}], ['dinner', at('20:00'), {}], ['wind_down', at('22:10'), { bedtime: '22:30' }]] as const) {
      expect(run(now, { ...o, rows: [row({ kind: k, createdAt: at('05:00'), expiresAt: at('05:10'), ...yes(at('05:01')) })] })).toEqual({ skip: 'muted', kind: k })
    }
    expect(run(NOW, { ...behind, rows: [drew('water', at('05:00'), yes(at('05:01')))] })).toMatchObject(isWater)
    expect(run(NOW, { quick: [{ id: 1, title: 'a' }, { id: 2, title: 'b' }], rows: [drew('race', at('05:00'), yes(at('05:01')))] })).toMatchObject({ kind: 'race' })
  })
  it('R2.3 an ignored bubble keeps the 60 min mute', () => {
    expect(run(NOW, { ...behind, rows: [drew('water', ago(NOW, 69))] })).toEqual({ skip: 'muted', kind: 'water' })
    expect(run(NOW, { ...behind, rows: [drew('water', ago(NOW, 70))] })).toMatchObject(isWater)
  })

  const day = (d: number, o: (w: string) => Partial<BubbleRow> = (w) => no(w), k: K = 'water') => { const w = at('09:00', `2026-11-${String(d).padStart(2, '0')}`); return drew(k, w, o(w)) }
  it('R2.4 five drawn refusals or ignores rest a kind for 7 days after the newest, then one try', () => {
    const five = [day(20), day(21, () => ({})), day(22, () => ({ outcome: 'expired' })), day(23), day(24)]
    expect(run(at('08:59'), { ...behind, rows: five })).toEqual({ skip: 'rest', kind: 'water' })
    expect(run(at('09:00'), { ...behind, rows: five })).toMatchObject(isWater) // 7 days since the newest, 24 Nov 09:00
    expect(run(NOW, { ...behind, rows: [...five.slice(0, 4), day(25)] })).toEqual({ skip: 'rest', kind: 'water' })
    expect(run(at('09:00', '2026-12-02'), { ...behind, rows: [...five.slice(0, 4), day(25)] })).toMatchObject(isWater)
    expect(run(NOW, { ...behind, rows: [...five, day(25, (w) => yes(w))] })).toMatchObject(isWater)
    expect(run(NOW, { ...behind, rows: [day(19, (w) => yes(w)), ...five.slice(1), day(25)] })).toEqual({ skip: 'rest', kind: 'water' })
  })
  it('R2.4 fewer than 5 is no rest; undrawn and replaced rows do not count; comments never rest', () => {
    const four = [day(26), day(27), day(28), day(29)]
    expect(run(NOW, { ...behind, rows: four })).toMatchObject(isWater)
    expect(run(NOW, { ...behind, rows: [...four, { ...day(30), shownAt: null }] })).toMatchObject(isWater)
    expect(run(NOW, { ...behind, rows: [...four, day(30, () => ({ outcome: 'replaced' }))] })).toMatchObject(isWater)
    const said = [26, 27, 28, 29, 30].map((d) => day(d, () => ({}), 'comment'))
    expect(run(NOW, { commentsOn: true, rows: said })).toMatchObject({ kind: 'comment' })
  })
  // Hidden from a stranger: no answer and cut short of its 10 minutes.
  const hidden = (shown: string): BubbleRow => drew('water', shown, { expiresAt: ahead(shown, 2) })
  it('a hidden pop-up is no ignore: no 60 min mute and no part in the rest rule, but it still counts for the gap', () => {
    expect(run(NOW, { ...behind, rows: [hidden(ago(NOW, 61))] })).toMatchObject(isWater)
    expect(run(NOW, { ...behind, rows: [hidden(ago(NOW, 30))] })).toEqual({ skip: 'gap', kind: 'water' })
    const four = [day(26), day(27), day(28), day(29)]
    expect(run(NOW, { ...behind, rows: [...four, hidden(at('09:00', '2026-11-30'))] })).toMatchObject(isWater)
    expect(run(NOW, { ...behind, rows: [...four, day(30), hidden(at('08:00'))] })).toEqual({ skip: 'rest', kind: 'water' })
  })
  it('R2.4 a resting kind gives way to the next true one', () => {
    const rows = [26, 27, 28, 29, 30].map((d) => day(d))
    expect(run(NOW, { ...behind, ...gym, rows })).toMatchObject({ kind: 'gym' })
  })

  it('R2.5 race: not the same task twice in 7 days; only drawn rows use one up', () => {
    const quick = [{ id: 1, title: 'a' }, { id: 2, title: 'b' }]
    const raced = (id: number, when: string, o: Partial<BubbleRow> = {}) => drew('race', when, { taskId: id, ...o })
    expect(run(NOW, { quick, rows: [raced(1, ago(NOW, 1440))] })).toMatchObject({ kind: 'race', taskId: 2 })
    expect(run(NOW, { quick, rows: [raced(1, ago(NOW, 1440), { shownAt: null })] })).toMatchObject({ kind: 'race', taskId: 1 })
    expect(run(NOW, { quick, rows: [raced(1, ago(NOW, 7 * 1440 + 1))] })).toMatchObject({ kind: 'race', taskId: 1 })
    expect(run(NOW, { quick, rows: [raced(1, ago(NOW, 1440)), raced(2, ago(NOW, 2880))] })).toBeNull()
  })
  it('R2.6 each switch stops its own kind', () => {
    expect(run(NOW, { ...gym, gymOn: false })).toBeNull()
    expect(run(at('13:00'), { mealsOn: false })).toBeNull()
    expect(run(at('20:00'), { mealsOn: false })).toBeNull()
    expect(run(at('22:10'), { bedtime: '22:30', windDownOn: false })).toBeNull()
    expect(run(NOW, { quick: [{ id: 1, title: 'a' }, { id: 2, title: 'b' }], raceOn: false })).toBeNull()
  })
})
