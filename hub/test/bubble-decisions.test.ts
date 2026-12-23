import { describe, expect, it } from 'vitest'
import type { CalEvent } from '../src/calendar.js'
import { answerBubbleCard, pickBubble, type BubbleFacts, type BubbleRow } from '../src/bubbles.js'

// Brain decisions 2026-12-01 20:05: per-kind and global daily caps, no new bubble while one is unexpired, one meeting bubble per event id.
const at = (hm: string) => `2026-12-01T${hm}:00.000Z`
const ago = (now: string, min: number) => new Date(Date.parse(now) - min * 60_000).toISOString()
const facts = (now: string, o: Partial<BubbleFacts> = {}): BubbleFacts => ({
  on: true, commentsOn: false, waterOn: true, raceOn: true, windDownOn: true, gymOn: true, mealsOn: true, talk: false, deskLastSeen: ago(now, 1), rows: [], events: [],
  water: { ml: 2000, byNow: 0, glass: 300 }, gym: { day: false, done: false }, spa: null, quick: [], meals: [], kcalLeft: null, bedtime: '23:00', ...o,
})
const row = (o: Partial<BubbleRow> = {}): BubbleRow => ({ kind: 'water', text: 'x', createdAt: at('09:00'), shownAt: at('09:00'), expiresAt: at('09:10'), answeredAt: null, outcome: null, ...o })
const gone = (kind: BubbleRow['kind'], hm: string, o: Partial<BubbleRow> = {}) => row({ kind, createdAt: at(hm), shownAt: at(hm), expiresAt: ago(at(hm), -10), outcome: 'no', answeredAt: at(hm), ...o })
const kind = (now: string, o: Partial<BubbleFacts>) => { const p = pickBubble(facts(at(now), o), at(now)); return p ? ('text' in p ? p.kind : `skip:${p.skip}`) : null }
const gymDay = { gym: { day: true, done: false }, meals: [at('07:30'), at('12:00')] }

describe('per-kind daily caps (decision 2, tightened 2026-12-23)', () => {
  it('gym: one ask a day, the second is capped', () => {
    const one = [gone('gym', '08:00', { outcome: 'yes' })]
    expect(kind('13:00', { ...gymDay, rows: [] })).toBe('gym')
    expect(kind('13:00', { ...gymDay, rows: one })).toBe('skip:cap')
  })
  it('spa, lunch, dinner, wind_down: once a day', () => {
    expect(kind('13:00', { rows: [gone('lunch', '12:50')] })).toBe('skip:cap')
    expect(kind('19:30', { rows: [gone('dinner', '19:16')] })).toBe('skip:cap')
    expect(kind('22:00', { bedtime: '22:15', rows: [gone('wind_down', '21:40')] })).toBe('skip:cap') // wind down runs past 22:00 until bedtime
    expect(kind('21:50', { bedtime: '22:15', rows: [gone('wind_down', '21:46')] })).toBe('skip:cap')
  })
  it('caps count shown bubbles only: expired unshown rows cost nothing', () => {
    const quick = [{ id: 1, title: 'a' }, { id: 2, title: 'b' }]
    const unshown = (k: BubbleRow['kind'], hm: string) => gone(k, hm, { shownAt: null, outcome: null, answeredAt: null })
    expect(kind('14:30', { rows: [unshown('lunch', '12:50')] })).toBe('lunch')
    expect(kind('15:00', { quick, rows: [unshown('race', '10:00'), unshown('race', '12:00')] })).toBe('race')
    const seven = [8, 9, 10, 11, 12, 13, 14].map((h) => unshown('race', `${String(h).padStart(2, '0')}:00`))
    expect(kind('17:00', { ...gymDay, water: { ml: 2000, byNow: 0, glass: 300 }, rows: seven })).toBe('gym')
  })
  it('race: twice a day', () => {
    const quick = [{ id: 1, title: 'a' }, { id: 2, title: 'b' }]
    const done = (hm: string) => gone('race', hm, { outcome: 'yes' })
    expect(kind('15:00', { quick, rows: [done('10:00')] })).toBe('race')
    expect(kind('15:00', { quick, rows: [done('10:00'), done('12:00')] })).toBe('skip:cap')
  })
  it('water: two a day, and yesterday does not count', () => {
    const water = { ml: 0, byNow: 900, glass: 300 }
    const two = [8, 9].map((h) => gone('water', `0${h}:00`, { outcome: 'yes' }))
    expect(kind('17:00', { water, rows: two.slice(0, 1) })).toBe('water')
    expect(kind('17:00', { water, rows: two })).toBe('skip:cap')
    expect(kind('13:00', { rows: [{ ...gone('lunch', '12:50'), createdAt: '2026-11-30T12:50:00.000Z', shownAt: '2026-11-30T12:50:00.000Z', answeredAt: null, outcome: 'no' }] })).toBe('lunch')
  })
  it('a skipped row is not an ask: it does not count toward the cap', () => {
    expect(kind('13:00', { rows: [row({ kind: 'lunch', createdAt: at('12:50'), shownAt: null, expiresAt: at('12:50'), outcome: 'skipped:away' })] })).toBe('lunch')
  })
})

describe('global daily cap 4 (2026-12-23)', () => {
  const used = ['gym', 'race', 'water', 'water'] as const
  const four = used.map((k, i) => gone(k, `${String(8 + i).padStart(2, '0')}:00`, { outcome: 'yes' }))
  it('after 4 asks nothing new is picked, water included, except a meeting', () => {
    expect(kind('19:30', { rows: four })).toBe('skip:cap') // dinner is due but the day is full
    expect(kind('17:00', { rows: four, water: { ml: 0, byNow: 900, glass: 300 }, windDownOn: false })).toBe('skip:cap')
    const e: CalEvent = { id: 'm1', title: 'Standup', start: at('17:05'), end: at('17:35'), allDay: false }
    expect(kind('17:00', { rows: four, events: [e] })).toBe('meeting')
  })
  it('meeting rows do not use up the 4', () => {
    const m = ['08', '09', '10', '11'].map((h) => gone('meeting', `${h}:00`, { outcome: null, answeredAt: null }))
    expect(kind('19:30', { rows: [...m, ...four.slice(0, 2)] })).toBe('dinner') // 2 counted asks, one place kept for wind down
  })
})

describe('no new bubble while one is unexpired, shown or not (decision 4)', () => {
  it('a made but never-drawn bubble blocks the next one as live', () => {
    const made = row({ kind: 'water', createdAt: at('12:00'), shownAt: null, expiresAt: at('12:10') })
    expect(kind('12:02', { water: { ml: 0, byNow: 900, glass: 300 }, rows: [made] })).toBe('skip:live')
    expect(kind('12:11', { water: { ml: 0, byNow: 900, glass: 300 }, rows: [made] })).toBe('skip:muted') // expired unseen: the old 60-min mute
  })
})

describe('one meeting bubble per calendar event id (decision 5)', () => {
  const e = (id: string, start: string): CalEvent => ({ id, title: 'Standup', start: at(start), end: at('11:00'), allDay: false })
  it('the same event is not announced twice, a different one is', () => {
    const rows = [gone('meeting', '09:52', { eventId: 'a' })]
    expect(kind('09:54', { events: [e('a', '10:00')], rows })).toBeNull()
    expect(kind('09:54', { events: [e('b', '10:00')], rows })).toBe('meeting')
  })
  it('with the next event already announced, a later one in the window still shows', () => {
    const rows = [gone('meeting', '09:52', { eventId: 'a' })]
    expect(kind('09:58', { events: [e('a', '10:00'), e('b', '10:05')], rows })).toBe('meeting')
  })
})

// ---- decisions 6 and 7: the app button's page, and the food label ----
import { BUBBLE_BUTTON, bubbleKeyStates, runBubble } from '../src/bubbles.js'
import { openDb } from '../src/db.js'
import { runProposal, saveProposals } from '../src/proposals.js'
import { createStore } from '../src/store.js'

describe('which page the app button opens (decisions 6 and 7)', () => {
  const NOW = '2026-12-01T12:00:00.000Z'
  function key(bubble: { type: 'bubble'; kind: BubbleRow['kind']; taskId?: number }, side?: 'life' | 'work') {
    const store = createStore(openDb(':memory:'))
    const taskId = side ? store.addTask({ title: 'Ring the vet', side, lane: side === 'work' ? 'own' : null, estMinutes: 2, firstStep: null }).id : undefined
    const p = saveProposals(store, [{ ...bubble, ...(taskId !== undefined ? { taskId } : {}) }] as never, NOW)[0]
    store.db.prepare('INSERT INTO bubbles (kind, text, proposal_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(bubble.kind, 't', p.id, NOW, '2026-12-01T12:10:00.000Z')
    return bubbleKeyStates(store.db, [{ text: BUBBLE_BUTTON[bubble.kind], data: `p:${p.id}` }], NOW)[0] as { page?: string }
  }
  it('Show tasks opens Life today or Work tasks by the raced task side', () => {
    expect(key({ type: 'bubble', kind: 'race' }, 'life').page).toBe('life:today')
    expect(key({ type: 'bubble', kind: 'race' }, 'work').page).toBe('work:tasks')
  })
  it('Show spa opens Spa, Food opens Food, the rest open nothing', () => {
    expect(key({ type: 'bubble', kind: 'spa' }).page).toBe('life:spa')
    expect(key({ type: 'bubble', kind: 'lunch' }).page).toBe('life:food')
    expect(key({ type: 'bubble', kind: 'dinner' }).page).toBe('life:food')
    for (const k of ['water', 'gym', 'wind_down'] as const) expect(key({ type: 'bubble', kind: k }).page).toBeUndefined()
  })
  it('the food button says Food and the reply says what to do, in plain words', () => {
    expect([BUBBLE_BUTTON.lunch, BUBBLE_BUTTON.dinner]).toEqual(['Food', 'Food'])
    const store = createStore(openDb(':memory:'))
    const p = saveProposals(store, [{ type: 'bubble', kind: 'lunch' }] as never, NOW)[0]
    expect(runBubble(store, p.id, 'lunch', NOW)).toMatchObject({ reply: 'Tell me what you ate.' })
  })
  it('no old names in any bubble text', () => {
    expect(Object.values(BUBBLE_BUTTON).join(' ')).not.toMatch(/jarvis|lily/i)
  })
})

// ---- decision 1: the card a Yes opens, on each path ----
import { createApi } from '../src/api.js'
import { createDeskApi } from '../src/deskApi.js'
import { answerOnDesk, bubbleCard } from '../src/bubbles.js'

describe('the card after a Yes (decision 1)', () => {
  const NOW = '2026-12-01T12:00:00.000Z'
  const later = (s: number) => new Date(Date.parse(NOW) + s * 1000).toISOString()
  function mkBubble(kind: BubbleRow['kind'], taskSide?: 'life' | 'work') {
    const store = createStore(openDb(':memory:'))
    const taskId = taskSide ? store.addTask({ title: 'Ring the vet', side: taskSide, lane: null, estMinutes: 2, firstStep: null }).id : undefined
    const p = saveProposals(store, [{ type: 'bubble', kind, ...(taskId !== undefined ? { taskId } : {}) }] as never, NOW)[0]
    const bubbleId = Number(store.db.prepare('INSERT INTO bubbles (kind, text, proposal_id, created_at, shown_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)').run(kind, 't', p.id, NOW, NOW, later(600)).lastInsertRowid)
    return { store, pid: p.id, bubbleId }
  }
  const CARD_KIND = { water: 'water', spa: 'spa', race: 'tasks', lunch: 'kcal', dinner: 'kcal' } as const
  it('a card for water, spa, race, lunch and dinner; none for gym, wind_down, meeting, comment', () => {
    const store = createStore(openDb(':memory:'))
    for (const [k, c] of Object.entries(CARD_KIND)) expect(bubbleCard(store, k as BubbleRow['kind'], NOW)).toMatchObject({ kind: 'app', app: c })
    for (const k of ['gym', 'wind_down', 'meeting', 'comment'] as const) expect(bubbleCard(store, k, NOW)).toBeNull()
  })
  it('(a) the desk Yes returns the line and the card; No and a card-less kind return no card', () => {
    const y = mkBubble('spa'); const r = answerOnDesk(y.store, y.bubbleId, 'yes', later(5))
    expect(r).toMatchObject({ status: 200, card: { kind: 'app', app: 'spa' } }); expect(r.line).toBeTruthy()
    const n = mkBubble('spa'); expect(answerOnDesk(n.store, n.bubbleId, 'no', later(5)).card).toBeUndefined()
    const g = mkBubble('gym'); expect(answerOnDesk(g.store, g.bubbleId, 'yes', later(5))).toMatchObject({ status: 200 }); expect(answerOnDesk(mkBubble('gym').store, 1, 'yes', later(5)).card).toBeUndefined()
  })
  it('(b) the voice yes returns the line and the card; no returns the line only; gym has no card', () => {
    const y = mkBubble('spa'); expect(answerBubbleCard(y.store, 'yes', later(5))).toMatchObject({ line: expect.any(String), card: { kind: 'app', app: 'spa' } })
    const n = mkBubble('spa'); expect(answerBubbleCard(n.store, 'no', later(5))?.card).toBeUndefined()
    const g = mkBubble('gym'); const gv = answerBubbleCard(g.store, 'yes', later(5)); expect(gv?.line).toBeTruthy(); expect(gv?.card).toBeUndefined()
  })
  it('(a) the desk route puts the card in the body', async () => {
    const m = mkBubble('lunch'); const desk = createDeskApi(m.store, { allowed: () => true, now: () => later(5) })
    const res = await desk.request(`/api/desk/bubble/${m.bubbleId}/answer`, { method: 'POST', body: JSON.stringify({ answer: 'yes' }), headers: { 'content-type': 'application/json' } })
    expect(await res.json()).toMatchObject({ ok: true, line: 'Tell me what you ate.', card: { kind: 'app', app: 'kcal' } })
  })
  it('(c) an app tap stores the card; the next status carries it once, and a stale one is dropped', async () => {
    const m = mkBubble('water'); let clock = later(5)
    const api = createApi(m.store.db, { chatKey: async (d: string) => { runProposal(m.store, Number(d.slice(2)), clock) }, stackCallers: undefined, rootPeer: () => true } as never)
    m.store.db.prepare("INSERT INTO lily_turns (at, source, who, text, keys) VALUES (?, 'push', 'lily', 'x', ?)").run(NOW, JSON.stringify([{ text: 'Log a glass', data: `p:${m.pid}` }]))
    const turn = (m.store.db.prepare('SELECT id FROM lily_turns ORDER BY id DESC LIMIT 1').get() as { id: number }).id
    const res = await api.request('/api/chat/key', { method: 'POST', body: JSON.stringify({ turnId: turn, data: `p:${m.pid}` }), headers: { 'content-type': 'application/json' } })
    expect(res.status).toBe(200)
    const desk = createDeskApi(m.store, { allowed: () => true, now: () => clock })
    expect((await (await desk.request('/api/desk/status')).json() as any).card).toMatchObject({ kind: 'app', app: 'water' })
    expect((await (await desk.request('/api/desk/status')).json() as any).card ?? null).toBeNull() // once
    m.store.setSetting('pending_card', JSON.stringify({ at: NOW, card: { kind: 'water', state: 'ok', heading: 'Water', lines: [] } }))
    clock = later(15 * 60)
    expect((await (await desk.request('/api/desk/status')).json() as any).card ?? null).toBeNull() // older than 10 min
  })
})
