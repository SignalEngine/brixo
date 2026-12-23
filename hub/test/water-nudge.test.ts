import { describe, it, expect } from 'vitest'
import { bubbleTick, markShown, type BubbleDeps } from '../src/bubbles.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { behindOnWater, waterNudgeTick, waterToday, WATER_BEHIND_MIN_ML } from '../src/water.js'

const blank = { kcal: null, proteinG: null, carbsG: null, fatG: null, photoPath: null }
const mk = () => { const store = createStore(openDb(':memory:')); store.setSetting('water_goal_ml', '2500'); // pinned: these tests use the 1000 ml line a 2.5 L goal gives at 13:00
   const sent: string[] = []; return { store, sent, send: async (t: string) => void sent.push(t) } }
const drink = (s: ReturnType<typeof createStore>, ml: number, at: string) => s.addLog({ ...blank, kind: 'water', side: 'life', name: 'Water', value: ml, unit: 'ml', raw: 'x', at })

describe('daily water nudges', () => {
  it('behind: one ping per slot, naming how far behind', async () => {
    const { store, sent, send } = mk()
    await waterNudgeTick(store, '2026-11-02T12:59:00.000Z', send)
    expect(sent).toEqual([])
    await waterNudgeTick(store, '2026-11-02T13:00:10.000Z', send)
    await waterNudgeTick(store, '2026-11-02T13:00:40.000Z', send)
    expect(sent).toEqual(['⏰ Drink water\nWater: 0 L of 2.5 L, 1000 ml behind'])
    await waterNudgeTick(store, '2026-11-02T17:00:10.000Z', send)
    expect(sent).toHaveLength(2)
  })
  it('on track: no ping, and the slot is not retried once he falls behind', async () => {
    const { store, sent, send } = mk()
    drink(store, 1000, '2026-11-02T10:00:00.000Z')
    await waterNudgeTick(store, '2026-11-02T13:00:10.000Z', send)
    expect(sent).toEqual([])
    // Later in the same slot the line has passed him: that slot stays spent.
    await waterNudgeTick(store, '2026-11-02T13:25:00.000Z', send)
    expect(sent).toEqual([])
  })
  it('only 400 ml or more behind: 150 behind is silent, 400 behind sends; the reminders gate is the same rule', async () => {
    const at = '2026-11-02T13:00:10.000Z' // line is 1000 ml
    const quiet = mk(); drink(quiet.store, 850, '2026-11-02T10:00:00.000Z')
    await waterNudgeTick(quiet.store, at, quiet.send)
    expect(quiet.sent).toEqual([])
    expect(behindOnWater(waterToday(quiet.store, at))).toBe(false)
    const loud = mk(); drink(loud.store, 600, '2026-11-02T10:00:00.000Z')
    await waterNudgeTick(loud.store, at, loud.send)
    expect(loud.sent).toEqual(['⏰ Drink water\nWater: 0.6 L of 2.5 L, 400 ml behind'])
    expect(behindOnWater(waterToday(loud.store, at))).toBe(true)
    expect(WATER_BEHIND_MIN_ML).toBe(400)
  })
  it('off, or more than 30 minutes late: no ping', async () => {
    const a = mk(); a.store.setSetting('water_nudge', 'off')
    await waterNudgeTick(a.store, '2026-11-02T13:00:10.000Z', a.send)
    expect(a.sent).toEqual([])
    const b = mk()
    await waterNudgeTick(b.store, '2026-11-02T13:31:00.000Z', b.send)
    expect(b.sent).toEqual([])
  })
  it('only 13:00 and 17:00 ping', async () => {
    for (const [at, n] of [['11:00', 0], ['13:00', 1], ['15:00', 0], ['17:00', 1], ['19:00', 0]] as const) {
      const { store, sent, send } = mk()
      await waterNudgeTick(store, `2026-11-02T${at}:10.000Z`, send)
      expect(sent, at).toHaveLength(n)
    }
  })
  const AT = '2026-11-02T13:00:10.000Z'
  const bubble = (s: ReturnType<typeof createStore>, shownAt: string, lifeMin = 10) => s.db.prepare("INSERT INTO bubbles (kind, text, created_at, shown_at, expires_at) VALUES ('water', 'x', ?, ?, ?)").run(shownAt, shownAt, new Date(Date.parse(shownAt) + lifeMin * 60_000).toISOString())
  it('a water pop-up he saw in the last 2 h spends the slot without a ping', async () => {
    const near = mk(); bubble(near.store, '2026-11-02T11:30:00.000Z')
    await waterNudgeTick(near.store, AT, near.send)
    expect([near.sent, near.store.getSetting('water_nudge_last', '')]).toEqual([[], '2026-11-02 13:00'])
    const old = mk(); bubble(old.store, '2026-11-02T10:59:00.000Z')
    await waterNudgeTick(old.store, AT, old.send)
    expect(old.sent).toHaveLength(1)
  })
  it('a pop-up hidden from a stranger after 2 min does not count: the ping goes out', async () => {
    const h = mk(); bubble(h.store, '2026-11-02T12:30:00.000Z', 2)
    await waterNudgeTick(h.store, AT, h.send)
    expect(h.sent).toHaveLength(1)
  })
  const SLOT = '2026-11-02T13:00:00.000Z'
  const plus = (min: number) => new Date(Date.parse(SLOT) + min * 60_000).toISOString()
  // At the desk at `at`, then one tick: how many pings so far, and whether the slot is spent.
  const tickAt = async (h: ReturnType<typeof mk>, at: string, desk = true) => {
    h.store.setSetting('desk_last_seen', desk ? at : '')
    await waterNudgeTick(h.store, at, h.send)
    return [h.sent.length, h.store.getSetting('water_nudge_last', '') !== '']
  }
  const popUpTick = (h: ReturnType<typeof mk>, at: string, deps: Partial<BubbleDeps> = {}) =>
    bubbleTick(h.store, at, { events: async () => [], talkOpen: () => false, spa: () => null, gym: () => null, ...deps })
  const kinds = (h: ReturnType<typeof mk>) => (h.store.db.prepare('SELECT kind, outcome FROM bubbles ORDER BY id').all() as { kind: string; outcome: string | null }[]).map((r) => `${r.kind} ${r.outcome}`)

  it('at the desk with nothing drawn: waits 20 min for the pop-up, then pings', async () => {
    const h = mk()
    expect(await tickAt(h, plus(0))).toEqual([0, false])
    expect(await tickAt(h, plus(19))).toEqual([0, false])
    expect(await tickAt(h, plus(20))).toEqual([1, true])
  })
  it.each([
    ['skipped:calendar', { events: async () => null }],
    ['skipped:meeting', { events: async () => [{ id: 'e', title: 'Call', start: plus(-5), end: plus(25), allDay: false }] }],
  ])('a pop-up that never appeared (%s) does not spend the slot', async (outcome, deps) => {
    const h = mk()
    h.store.setSetting('desk_last_seen', plus(0)); await popUpTick(h, plus(0), deps)
    expect(kinds(h)).toEqual([`water ${outcome}`])
    await tickAt(h, plus(0))
    expect(await tickAt(h, plus(20))).toEqual([1, true])
  })
  it('held by the 60 min gap: the ping goes out', async () => {
    const h = mk(); h.store.db.prepare("INSERT INTO bubbles (kind, text, created_at, shown_at, expires_at, outcome) VALUES ('race', 'x', ?, ?, ?, 'replaced')").run(plus(-30), plus(-30), plus(-20))
    h.store.setSetting('desk_last_seen', plus(0)); await popUpTick(h, plus(0))
    expect(kinds(h).at(-1)).toBe('water skipped:gap')
    await tickAt(h, plus(0))
    expect(await tickAt(h, plus(20))).toEqual([1, true])
  })
  it('leaves the desk before anything is drawn: the ping goes out then', async () => {
    const h = mk()
    await tickAt(h, plus(0))
    expect(await tickAt(h, plus(5), false)).toEqual([1, true])
  })
  it('a made but undrawn pop-up does not count; once drawn there is no ping', async () => {
    const h = mk()
    h.store.setSetting('desk_last_seen', plus(0)); await popUpTick(h, plus(0))
    expect(await tickAt(h, plus(0))).toEqual([0, false])
    markShown(h.store, 1, plus(1))
    expect(await tickAt(h, plus(2))).toEqual([0, false]) // still on his face
    expect(await tickAt(h, plus(25), false)).toEqual([0, true])
  })
  it.each([['a stranger hides it', "UPDATE bubbles SET expires_at = ? WHERE kind = 'water'"], ['a meeting replaces it', "UPDATE bubbles SET outcome = 'replaced', answered_at = NULL WHERE kind = 'water' AND ? != ''"]])('drawn, then %s: the ping still goes out', async (_, sql) => {
    const h = mk()
    h.store.setSetting('desk_last_seen', plus(0)); await popUpTick(h, plus(0))
    markShown(h.store, 1, plus(1))
    expect(await tickAt(h, plus(2))).toEqual([0, false])
    h.store.db.prepare(sql).run(plus(3))
    expect(await tickAt(h, plus(4), false)).toEqual([1, true])
  })
  it('"Not now" earlier today: no ping, at the desk or away; yesterday\'s does not count', async () => {
    const refused = (at: string) => { const h = mk(); h.store.db.prepare("INSERT INTO bubbles (kind, text, created_at, shown_at, expires_at, answered_at, outcome) VALUES ('water', 'x', ?, ?, ?, ?, 'no')").run(at, at, at, at); return h }
    expect(await tickAt(refused(plus(-300)), plus(0))).toEqual([0, true])
    expect(await tickAt(refused(plus(-300)), plus(0), false)).toEqual([0, true])
    expect(await tickAt(refused(plus(-1440)), plus(0), false)).toEqual([1, true])
  })
  it('pop-up switch or all bubbles off: no wait at the desk', async () => {
    for (const k of ['bubble_water', 'bubbles']) { const h = mk(); h.store.setSetting(k, 'off'); expect(await tickAt(h, plus(0)), k).toEqual([1, true]) }
  })
  it('a failed send retries on the next tick', async () => {
    const { store, sent, send } = mk()
    await expect(waterNudgeTick(store, '2026-11-02T13:00:10.000Z', async () => { throw new Error('down') })).rejects.toThrow()
    await waterNudgeTick(store, '2026-11-02T13:00:40.000Z', send)
    expect(sent).toHaveLength(1)
  })
})
