import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { kcalTarget } from '../src/kcal.js'
import { gymDay, leftSentence, leftToday, proteinTarget } from '../src/evening.js'
import { buildContext, ingestText } from '../src/ingest.js'
import { namedAlert } from '../src/ntfy.js'
import { fakeAi } from './fakes.js'
import { setOwner } from '../src/ai.js'

setOwner(() => 'Robin') // these tests assert the owner's own wording
import { waterGoal } from '../src/water.js'
import { gymSilenceTick, isToldWorkout, readGym, saveGym, toldNote, type GymState } from '../src/gym.js'

const NOW = '2026-11-16T23:56:00.000Z'
const LAST = '2026-11-14T11:46:00.000Z'

const mk = () => {
  const db = openDb(':memory:'), store = createStore(db)
  for (const [n, v, u] of [['height', 171, 'cm'], ['age', 36, 'years'], ['weight', 98.95, 'kg']] as const)
    db.prepare("INSERT INTO logs (kind, side, name, value, unit, raw, at) VALUES ('metric','life',?,?,?,?,'2026-09-01T07:00:00Z')").run(n, v, u, n)
  return { db, store }
}
const state = (over: Partial<GymState> = {}): GymState => ({ days: ['2026-11-10', '2026-11-12'], restDays: [], weekTarget: 3, rampSteps: [], rampTicks: [], at: '2026-11-16T23:50:00.000Z', sessions: [], lastSync: LAST, ...over })
const habit = (store: ReturnType<typeof createStore>, name: string, at: string, kind: 'habit' | 'note' = 'habit') =>
  store.addLog({ kind, side: 'life', name, value: null, unit: null, raw: name, at, kcal: null, proteinG: null, carbsG: null, fatG: null, photoPath: null })
const incident = () => {
  const { db, store } = mk()
  saveGym(db, state())
  habit(store, 'workout', '2026-11-10T18:00:00.000Z')
  habit(store, 'skipped gym today', '2026-11-13T09:00:00.000Z', 'note')
  habit(store, 'gym tomorrow', '2026-11-13T09:05:00.000Z')
  store.demoteLog(habit(store, 'back workout', '2026-11-16T23:49:00.000Z').id)
  habit(store, 'full body workout', '2026-11-16T23:55:00.000Z')
  return { db, store }
}
const REAL = state({
  days: ['2026-11-10', '2026-11-12', '2026-11-16'],
  sessions: [{ start: '2026-11-16T16:58:00.000Z', end: '2026-11-16T17:58:00.000Z', dayId: 'full', mets: 3.5, exercises: [{ exId: 'x', name: 'Hack Squat', sets: [{ w: 143, r: 12, e: null, at: null }] }] }],
})

describe('told workouts in readGym', () => {
  it('incident: one told session for 16 Nov, ending when he told Hub', () => {
    const { db } = incident()
    const g = readGym(db)!
    expect(g.told).toEqual(['2026-11-16'])
    expect(g.days).toEqual(['2026-11-10', '2026-11-12', '2026-11-16'])
    expect(g.sessions).toEqual([{ start: '2026-11-16T22:55:00.000Z', end: '2026-11-16T23:55:00.000Z', dayId: null, exercises: [], mets: 5, source: 'told' }])
  })
  it('isToldWorkout', () => {
    for (const n of ['full body workout', 'back workout', 'workout', 'gym', 'weight training']) expect(isToldWorkout(n), n).toBe(true)
    for (const n of ['skipped gym today', 'gym tomorrow', 'no gym', 'skipped workout', 'booked gym class', 'read', 'legs']) expect(isToldWorkout(n), n).toBe(false)
  })
  it('each of these alone counts nothing', () => {
    const cases: [string, (m: ReturnType<typeof mk>) => void][] = [
      ['note', (m) => habit(m.store, 'skipped gym today', '2026-11-13T09:00:00.000Z', 'note')],
      ['gym tomorrow', (m) => habit(m.store, 'gym tomorrow', '2026-11-13T09:05:00.000Z')],
      ['demoted', (m) => m.store.demoteLog(habit(m.store, 'back workout', '2026-11-16T23:49:00.000Z').id)],
      ['real day', (m) => habit(m.store, 'workout', '2026-11-10T18:00:00.000Z')],
    ]
    for (const [name, add] of cases) {
      const m = mk(); saveGym(m.db, state()); add(m)
      expect(readGym(m.db)!.told, name).toEqual([])
    }
  })
  it('told after midnight counts for the day before', () => {
    const { db, store } = mk(); saveGym(db, state())
    habit(store, 'workout', '2026-11-17T00:20:00.000Z')
    const g = readGym(db)!
    expect(g.told).toEqual(['2026-11-16'])
    expect(g.sessions[0]).toMatchObject({ start: '2026-11-16T22:59:00.000Z', end: '2026-11-16T23:59:00.000Z' })
  })
  it('two told habits one day: one session from the earliest', () => {
    const { db, store } = mk(); saveGym(db, state())
    habit(store, 'workout', '2026-11-16T18:00:00.000Z'); habit(store, 'workout', '2026-11-16T23:55:00.000Z')
    const g = readGym(db)!
    expect(g.sessions).toHaveLength(1)
    expect(g.sessions[0].end).toBe('2026-11-16T18:00:00.000Z')
  })
  it('a real session wins', () => {
    const { db } = incident()
    saveGym(db, REAL)
    const g = readGym(db)!
    expect(g.told).toEqual([])
    expect(g.sessions.filter((s) => s.start.startsWith('2026-11-16'))).toHaveLength(1)
    expect(g.sessions[0].source).toBeUndefined()
  })
  it('no gym_state: null', () => {
    const { db, store } = mk(); habit(store, 'workout', '2026-11-16T23:55:00.000Z')
    expect(readGym(db)).toBeNull()
  })
  it('a session with a non-date string does not throw', () => {
    const { db, store } = mk(); saveGym(db, state({ sessions: [{ start: 'a', end: 'b', dayId: null, exercises: [], mets: 5 }] }))
    habit(store, 'workout', '2026-11-16T23:55:00.000Z')
    expect(readGym(db)!.told).toEqual(['2026-11-16'])
  })
})

const FULL = 'Counted today as a gym day from what you told me. Your gym app last synced Sat 14 Nov, 11:46. Open your gym app, then the You tab: if it says "Only on this phone", sign in.'
const SILENT = 'Your gym app has sent nothing since Sat 14 Nov, 11:46. Open your gym app, then the You tab: if it says "Only on this phone", sign in.'

describe('toldNote', () => {
  it('mismatch: full line', () => { expect(toldNote(incident().db, NOW)).toBe(FULL) })
  it('synced that day, stale pull, or unknown lastSync: counted line only', () => {
    const only = 'Counted today as a gym day from what you told me.'
    for (const over of [{ lastSync: '2026-11-16T17:10:00.000Z' }, { at: '2026-11-16T20:00:00.000Z' }, { lastSync: null }]) {
      const { db } = incident(); saveGym(db, state(over))
      expect(toldNote(db, NOW), JSON.stringify(over)).toBe(only)
    }
  })
  it('real session wins: null', () => {
    const { db } = incident(); saveGym(db, REAL)
    expect(toldNote(db, NOW)).toBeNull()
  })
  it('after midnight says yesterday', () => {
    const { db, store } = mk(); saveGym(db, state({ at: '2026-11-17T00:15:00.000Z' })); habit(store, 'workout', '2026-11-17T00:20:00.000Z')
    expect(toldNote(db, '2026-11-17T00:21:00.000Z')).toMatch(/^Counted yesterday as a gym day from what you told me\. Your gym app last synced Sat 14 Nov, 11:46\./)
  })
  it('onlyWarn says it once per told day', () => {
    const a = incident().db
    expect(toldNote(a, NOW, { onlyWarn: true })).toBe(FULL)
    expect(toldNote(a, NOW, { onlyWarn: true })).toBeNull()
    const b = incident().db
    toldNote(b, NOW)
    expect(toldNote(b, NOW, { onlyWarn: true })).toBeNull()
  })
})

describe('gymSilenceTick', () => {
  const run = async (db: ReturnType<typeof mk>['db'], at: string, over: Partial<GymState> = {}, send?: (t: string) => Promise<unknown>) => {
    const sent: string[] = []
    saveGym(db, state({ at, ...over }))
    await gymSilenceTick(db, at, send ?? (async (t) => { sent.push(t) }))
    return sent
  }
  it('49 h: nothing; 72 h: one; again: still one; quiet hours hold; next morning sends', async () => {
    const { db } = mk(), all: string[] = []
    all.push(...await run(db, '2026-11-16T12:46:00.000Z')); expect(all).toHaveLength(0)
    all.push(...await run(db, '2026-11-17T11:47:00.000Z')); expect(all).toEqual([SILENT])
    all.push(...await run(db, '2026-11-17T12:47:00.000Z')); expect(all).toHaveLength(1)
    const late = { lastSync: '2026-11-17T22:02:00.000Z' }
    all.push(...await run(db, '2026-11-20T22:30:00.000Z', late)); expect(all).toHaveLength(1)
    all.push(...await run(db, '2026-11-21T08:00:30.000Z', late)); expect(all).toHaveLength(2)
  })
  it('stale pull: nothing', async () => {
    expect(await run(mk().db, '2026-11-17T20:00:00.000Z', { at: '2026-11-17T17:00:00.000Z' })).toHaveLength(0)
  })
  it('a failing send rejects and the next tick sends again', async () => {
    const { db } = mk(), at = '2026-11-17T11:47:00.000Z'
    saveGym(db, state({ at }))
    await expect(gymSilenceTick(db, at, async () => { throw new Error('down') })).rejects.toThrow('down')
    const sent: string[] = []
    await gymSilenceTick(db, at, async (t) => { sent.push(t) })
    expect(sent).toEqual([SILENT])
  })
})

describe('kcal, protein, water see the told workout', () => {
  it('incident: gym-day numbers', () => {
    const { db, store } = incident()
    expect(kcalTarget(db, NOW)).toMatchObject({ target: 2460, dayShift: 300, shiftWhy: 'the workout you told me about, not in your gym app yet', burn: { gymMin: 60, gymKcal: 400, gymWhat: 'told, not in your gym app yet' } })
    expect(proteinTarget(db, '2026-11-16')).toBe(178)
    expect(waterGoal(store, NOW).extras).toEqual([{ why: 'gym', ml: 400 }])
    expect(gymDay(db, '2026-11-16')).toBe(true)
  })
  it('without the 23:55 habit (as it happened): rest-day numbers', () => {
    const { db, store } = mk(); saveGym(db, state())
    habit(store, 'workout', '2026-11-10T18:00:00.000Z')
    expect(kcalTarget(db, NOW)).toMatchObject({ target: 2047, dayShift: -113 })
    expect(proteinTarget(db, '2026-11-16')).toBe(158)
    expect(waterGoal(store, NOW).extras).toEqual([])
  })
  it('real session wins: counted once', () => {
    const { db } = incident(); saveGym(db, REAL)
    const k = kcalTarget(db, NOW)!
    expect(k.burn.gymMin).toBe(60)
    expect(k.dayShift).toBe(247)
    expect(k.shiftWhy).toBe("today's 60 min workout")
  })
  it('watch strength workout drops the told window', () => {
    const { db } = incident()
    db.exec("INSERT INTO exercise_sessions (start, end, type, title) VALUES ('2026-11-16T17:00:00.000Z', '2026-11-16T17:30:00.000Z', 'strength_training', NULL)")
    const k = kcalTarget(db, NOW)!
    expect(k.burn.gymMin).toBe(30)
    expect(k.dayShift).toBe(198)
    expect(k.shiftWhy).toBe("today's 30 min workout")
    expect(gymDay(db, '2026-11-16')).toBe(true)
  })
})

describe('where he reads it', () => {
  const ai = () => fakeAi({ actions: [{ type: 'habit', name: 'full body workout' }] })
  it('habit reply: Habit line, then the note', async () => {
    const { db, store } = mk(); saveGym(db, state())
    expect((await ingestText(store, ai(), 'did a full body workout', NOW)).reply).toBe('Habit: full body workout\n' + FULL)
  })
  it('habit reply keeps the warning when the message starts the Larkspur Lifts pull (review P1)', async () => {
    const { db, store } = mk(); saveGym(db, state())
    const refreshGym = async () => saveGym(db, state({ at: '2026-11-16T23:56:02.000Z' }))
    expect((await ingestText(store, ai(), 'did a full body workout', NOW, null, { refreshGym })).reply).toBe('Habit: full body workout\n' + FULL)
  })
  it('habit reply with a real session: no second line', async () => {
    const { db, store } = mk(); saveGym(db, REAL)
    expect((await ingestText(store, ai(), 'did a full body workout', NOW)).reply).toBe('Habit: full body workout')
  })
  it('leftSentence warns once per day', () => {
    const { db } = incident()
    expect(leftSentence(db, NOW)).toBe('2,460 kcal and 178 g protein left today. ' + FULL)
    expect(leftSentence(db, NOW)).toBe('2,460 kcal and 178 g protein left today.')
  })
  it('leftToday carries the warning', () => {
    expect(leftToday(incident().db, NOW)).toBe('Today: 2,460 kcal left, 178 g protein left. ' + FULL)
  })
  it('Lily context carries the told flag and last sync', () => {
    const { store } = incident()
    expect((buildContext(store, 'q', NOW) as any).kcal).toMatchObject({ gymTodayToldNotInLarkspurLifts: true, larkspurLiftsLastSync: LAST })
  })
})

it('the Larkspur Lifts phone alert carries no data', () => {
  expect(namedAlert('Gym app', 0)).toBe('Your gym app has gone quiet. Details in the chat.')
})

describe('review P3s', () => {
  it('intent is not a done workout', () => {
    for (const n of ['going to the gym', 'heading to the gym', 'off to the gym']) expect(isToldWorkout(n), n).toBe(false)
    for (const n of ['gym at 7am', 'trained with Will']) expect(isToldWorkout(n), n).toBe(true) // a habit row is a done activity: a time or a name is not intent
  })
  it('told after midnight on the autumn clock change still ends 23:59 London the day before', () => {
    const { db, store } = mk(); saveGym(db, state())
    habit(store, 'workout', '2026-10-25T03:00:00.000Z')
    const s = readGym(db)!.sessions.find((x) => x.source === 'told')!
    expect(readGym(db)!.told).toEqual(['2026-10-24'])
    expect(s.end).toBe('2026-10-24T22:59:00.000Z')
  })
})
