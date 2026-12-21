import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { eveningNote } from '../src/evening.js'
import { exerciseNames, gymSessions, gymToday, gymTomorrow, pullGym, readGym, saveGym, sessionMets, trainedOn, type GymState } from '../src/gym.js'

const ME = 'me1'
const jsonl = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join('\n') + '\nnot json\n'
const fakeRun = (entries: unknown[], settings: unknown[]) => async (args: string[]) => (args[0] === 'entries' ? jsonl(entries) : jsonl(settings))
const byTable = (t: Record<string, unknown[]>) => async (args: string[]) => jsonl(t[args[0]] ?? [])
const g = (days: string[], restDays: string[] = [], weekTarget = 3): GymState => ({ days, restDays, weekTarget, rampSteps: [], rampTicks: [], at: '', sessions: [] })

describe('gym days from Larkspur Lifts', () => {
  it('pullGym keeps only my non-skipped entries as unique sorted days, reads weekSessions and restDays', async () => {
    const run = fakeRun([
      { userId: ME, iso: '2026-10-27T18:00:00.000Z' }, { userId: ME, iso: '2026-10-27T18:30:00.000Z' },
      { userId: ME, iso: '2026-10-25T09:00:00.000Z' }, { userId: ME, iso: '2026-10-26T09:00:00.000Z', skipped: true },
      { userId: 'other', iso: '2026-10-28T09:00:00.000Z' },
    ], [{ userId: 'other', json: '{"weekSessions":5}' }, { userId: ME, json: '{"weekSessions":4}', extrasJson: '{"restDays":["2026-10-24","bad"]}' }])
    expect(await pullGym(ME, 'now', run)).toEqual({ days: ['2026-10-25', '2026-10-27'], restDays: ['2026-10-24'], weekTarget: 4, rampSteps: [], rampTicks: [], at: 'now', lastSync: null, sessions: [{ start: '2026-10-25T08:00:00.000Z', end: '2026-10-25T09:00:00.000Z', dayId: null, exercises: [], mets: 5 }, { start: '2026-10-27T18:00:00.000Z', end: '2026-10-27T18:30:00.000Z', dayId: null, exercises: [], mets: 5 }] })
  })

  it('lastSync is the newest of my rows across the four tables', async () => {
    const t = (iso: string) => Date.parse(iso)
    const tables = (settingsAt: string) => ({
      entries: [
        { userId: ME, iso: '2026-11-14T11:40:00.000Z', _creationTime: t('2026-11-14T11:40:00.000Z') },
        { userId: 'other', iso: '2026-11-17T09:00:00.000Z', _creationTime: t('2026-11-17T09:00:00.000Z') },
        { userId: ME, iso: '2026-11-14T11:45:00.000Z', dayId: 'hc|Walk|x|1', _creationTime: t('2026-11-14T11:45:00.000Z') },
      ],
      stepDays: [{ userId: ME, _creationTime: t('2026-11-14T11:30:00.000Z') }],
      telemetry: [{ userId: ME, _creationTime: t('2026-11-14T11:46:00.000Z') }],
      settings: [{ userId: ME, json: '{}', updatedAt: t(settingsAt) }],
    })
    const a = await pullGym(ME, 'now', byTable(tables('2026-11-13T08:00:00.000Z')))
    expect(a.lastSync).toBe('2026-11-14T11:46:00.000Z')
    expect(a.days).toEqual(['2026-11-14'])
    const b = await pullGym(ME, 'now', byTable(tables('2026-11-15T09:00:00.000Z')))
    expect(b.lastSync).toBe('2026-11-15T09:00:00.000Z')
  })
  it('lastSync: stepDays and telemetry failing does not fail the pull', async () => {
    const run = async (args: string[]) => {
      if (args[0] === 'stepDays' || args[0] === 'telemetry') throw new Error('no table')
      return args[0] === 'entries' ? jsonl([{ userId: ME, iso: '2026-11-14T11:40:00.000Z', _creationTime: Date.parse('2026-11-14T11:40:00.000Z') }]) : jsonl([])
    }
    expect((await pullGym(ME, 'now', run)).lastSync).toBe('2026-11-14T11:40:00.000Z')
  })
  it('lastSync is null with no timed rows', async () => {
    expect((await pullGym(ME, 'now', byTable({ entries: [{ userId: ME, iso: '2026-11-14T11:40:00.000Z' }] }))).lastSync).toBeNull()
  })

  it('pullGym skips Health Connect imports (dayId hc|…): a walk is not a gym session or a gym day', async () => {
    const run = fakeRun([
      { userId: ME, iso: '2026-11-09T19:19:48.000Z', startedAt: Date.parse('2026-11-09T16:19:48.000Z'), dayId: 'hc|Walk|another app|21' },
      { userId: ME, iso: '2026-10-27T18:30:00.000Z' },
    ], [])
    const s = await pullGym(ME, 'now', run)
    expect(s.days).toEqual(['2026-10-27'])
    expect(s.sessions.map((x) => x.start.slice(0, 10))).toEqual(['2026-10-27'])
  })
  it('pullGym keeps ramp ticks from extras, ramp kind only; broken extras means none', async () => {
    const run = fakeRun([], [{ userId: ME, json: '{}', extrasJson: JSON.stringify({ atomic: [{ kind: 'ramp', iso: '2026-10-31', label: 'Stretch', skipped: true }, { kind: 'routine', iso: '2026-10-31', label: 'Coffee' }, { kind: 'ramp', iso: 'bad', label: 'x' }, 'junk'] }) }])
    expect((await pullGym(ME, 'now', run)).rampTicks).toEqual([{ iso: '2026-10-31', label: 'Stretch' }])
    expect((await pullGym(ME, 'now', fakeRun([], [{ userId: ME, json: '{}', extrasJson: '{oops' }]))).rampTicks).toEqual([])
  })

  it('pullGym defaults to 3 a week and no rest days when settings are missing or broken', async () => {
    expect(await pullGym(ME, 'now', fakeRun([], [{ userId: ME, json: '{oops' }]))).toMatchObject({ weekTarget: 3, restDays: [] })
    expect(await pullGym(ME, 'now', fakeRun([], []))).toMatchObject({ weekTarget: 3, restDays: [], days: [] })
  })

  it('pullGym reads atomic.rampSteps (strings only); missing or broken means none; saved state from before still reads', async () => {
    const withRamp = (json: string) => fakeRun([], [{ userId: ME, json }])
    expect((await pullGym(ME, 'now', withRamp('{"atomic":{"rampSteps":["Music on","Do 10 reps",5,""]}}'))).rampSteps).toEqual(['Music on', 'Do 10 reps'])
    expect((await pullGym(ME, 'now', withRamp('{"atomic":{}}'))).rampSteps).toEqual([])
    expect((await pullGym(ME, 'now', withRamp('{"atomic":{"rampSteps":"x"}}'))).rampSteps).toEqual([])
    expect((await pullGym(ME, 'now', withRamp('{"weekSessions":4}'))).weekTarget).toBe(4)
    const db = openDb(':memory:')
    db.prepare("INSERT INTO settings (key, value) VALUES ('gym_state', ?)").run('{"days":[],"restDays":[],"weekTarget":3,"at":"old"}')
    expect(readGym(db)).toMatchObject({ weekTarget: 3, rampSteps: [] })
  })

  it('gymTomorrow: short of the weekly target → yes; target met → no; rest day → no; a new week resets', () => {
    // 2026-10-29 is Thursday; week starts Mon 10-26.
    expect(gymTomorrow(g(['2026-10-27']), '2026-10-29')).toBe(true)
    expect(gymTomorrow(g(['2026-10-26', '2026-10-27', '2026-10-29']), '2026-10-29')).toBe(false)
    expect(gymTomorrow(g(['2026-10-27'], ['2026-10-30']), '2026-10-29')).toBe(false)
    expect(gymTomorrow(g(['2026-10-22', '2026-10-23', '2026-10-24']), '2026-10-25')).toBe(true) // Sunday: Monday starts a new week
    expect(gymTomorrow(g(['2026-10-27', '2026-10-29']), '2026-10-29')).toBe(false) // trained today: tomorrow is a rest day, even with one still owed
    expect(trainedOn(g(['2026-10-29']), '2026-10-29')).toBe(true)
  })

  it('evening protein line follows Larkspur Lifts', () => {
    const db = openDb(':memory:'), store = createStore(db)
    for (const [name, value, unit] of [['weight', 80, 'kg'], ['height', 180, 'cm'], ['age', 40, 'years']] as const) {
      store.addLog({ kind: 'metric', side: 'life', name, value, unit, raw: name, at: '2026-10-28T08:00:00.000Z', kcal: null, proteinG: null, carbsG: null, fatG: null, photoPath: null })
    }
    const protein = () => eveningNote(db, '2026-10-29T19:00:00.000Z')!.lines.find((l) => l.startsWith('Protein'))
    saveGym(db, g(['2026-10-26', '2026-10-27', '2026-10-28'])) // target met: tomorrow is not a gym day
    expect(readGym(db)?.days).toHaveLength(3)
    expect(protein()).toBe('Protein 0 of 128 g — 128 g to go.') // not trained today: the rest-day 1.6 g/kg
    saveGym(db, g(['2026-10-27', '2026-10-29'])) // owes 1, 3 days left from tomorrow: not tight, no nag
    expect(protein()).toBe('Protein 0 of 144 g — 144 g to go.')
    saveGym(db, g(['2026-10-27', '2026-10-29'], [], 5)) // owes 3 >= 3: tight
    expect(protein()).toBe('Protein 0 of 144 g — 144 g to go. You trained today, so get it in tonight.')
    saveGym(db, g(['2026-10-27'], [], 4))
    expect(protein()).toBe('Protein 0 of 128 g — 128 g to go. Tomorrow is a gym day, so get it in tonight.')
  })
})

import { buildContext } from '../src/ingest.js'

const ms = (s: string) => Date.parse(s)
const set = (at: number | null, e: number | null, w = 0, r = 12) => ({ w, r, e, at })
const ex = (...sets: ReturnType<typeof set>[]) => ({ sets })

describe('gymSessions exercises', () => {
  const lib = 'x: { id: "lib_band_rdl", name: "Band Romanian Deadlift", cat: 1 }, { id: "lib_a",\n name: "A" }'
  it('names from the library string, falls back to the id, skips bad sets, keeps time order', () => {
    expect(exerciseNames(lib).get('lib_band_rdl')).toBe('Band Romanian Deadlift')
    const [s] = gymSessions([
      { iso: '2026-11-05T10:30:00.000Z', dayId: 'blitz', exId: 'lib_bw_squat', startedAt: ms('2026-11-05T10:20:00Z'), ts: ms('2026-11-05T10:30:00Z'), sets: [{ w: 0, r: 12, e: 3, at: 5 }, { w: 'x', r: 1 }] },
      { iso: '2026-11-05T10:20:00.000Z', dayId: 'blitz', exId: 'lib_band_rdl', startedAt: ms('2026-11-05T10:00:00Z'), ts: ms('2026-11-05T10:20:00Z'), sets: [{ w: 20, r: 10 }] },
      { iso: '2026-11-05T10:25:00.000Z', exId: 'lib_x', startedAt: ms('2026-11-05T10:10:00Z'), ts: ms('2026-11-05T10:25:00Z'), sets: 'bad' },
    ], exerciseNames(lib))
    expect(s.dayId).toBe('blitz')
    expect(s.exercises).toEqual([
      { exId: 'lib_band_rdl', name: 'Band Romanian Deadlift', sets: [{ w: 20, r: 10, e: null, at: null }] },
      { exId: 'lib_bw_squat', name: 'bw squat', sets: [{ w: 0, r: 12, e: 3, at: 5 }] },
    ])
  })
})

describe('sessionMets', () => {
  const T = 1_000_000
  it('rule 1: no sets → 5', () => expect(sessionMets([])).toBe(5))
  it('rule 2: circuit pace, effort ≥3 → 8, else 4.3', () => {
    expect(sessionMets([ex(set(T, 3), set(T + 100_000, 3))])).toBe(8)
    expect(sessionMets([ex(set(T, 2), set(T + 100_000, 2))])).toBe(4.3)
  })
  it('rule 3: slower, loaded, effort ≥3 → 6', () => expect(sessionMets([ex(set(T, 3, 40), set(T + 200_000, 4, 40))])).toBe(6))
  it('rule 4: slower, below grind → 3.5; bands/bodyweight at grind → 5', () => {
    expect(sessionMets([ex(set(T, 2, 40), set(T + 200_000, 2, 40))])).toBe(3.5)
    expect(sessionMets([ex(set(T, 2), set(T + 200_000, 2))])).toBe(3.5)
    expect(sessionMets([ex(set(T, 4), set(T + 200_000, 4))])).toBe(5)
  })
  it('no effort ratings count as 2.5 (grind rule not met); fewer than 2 timed sets skips rule 2', () => {
    expect(sessionMets([ex(set(T, null), set(T + 100_000, null))])).toBe(4.3)
    expect(sessionMets([ex(set(T, null, 40))])).toBe(3.5)
    expect(sessionMets([ex(set(T, 4, 40))])).toBe(6)
  })
  it('a gap over 10 minutes is ignored', () => {
    expect(sessionMets([ex(set(T, 3), set(T + 100_000, 3), set(T + 100_000 + 700_000, 3))])).toBe(8)
  })
  it("the real 5 Nov blitz shape (bands, effort 3-4) → 5", () => {
    const gaps = [108, 149, 145, 125, 113, 120, 138, 143, 127] // median 127
    let t = T
    const sets = [set(t, 3)]
    gaps.forEach((g, i) => { t += g * 1000; sets.push(set(t, i % 2 ? 4 : 3)) })
    expect(sessionMets([ex(...sets.slice(0, 2)), ex(...sets.slice(2, 4)), ex(...sets.slice(4, 6)), ex(...sets.slice(6, 8)), ex(...sets.slice(8))])).toBe(5)
  })
})

describe('old saved state and Lily context', () => {
  it('a saved session without the new fields reads with defaults', () => {
    const db = openDb(':memory:')
    db.prepare("INSERT INTO settings (key, value) VALUES ('gym_state', ?)").run('{"days":[],"restDays":[],"weekTarget":3,"at":"o","sessions":[{"start":"a","end":"b"}]}')
    expect(readGym(db)!.sessions).toEqual([{ start: 'a', end: 'b', dayId: null, exercises: [], mets: 5 }])
  })
  it('gymToday lists today only, in his words; buildContext carries it', () => {
    const db = openDb(':memory:')
    const mkS = (start: string, name: string, sets: { w: number; r: number; e: number | null; at: null }[]) => ({ start, end: start, dayId: 'blitz', mets: 5, exercises: [{ exId: 'x', name, sets }] })
    saveGym(db, { ...g([]), sessions: [mkS('2026-11-04T10:00:00.000Z', 'Old', [{ w: 0, r: 1, e: null, at: null }]), mkS('2026-11-05T10:00:00.000Z', 'Squat', [{ w: 0, r: 12, e: 3, at: null }, { w: 40, r: 8, e: null, at: null }])] })
    const want = [{ exercise: 'Squat', sets: '12×bodyweight/band e3, 8×40kg' }]
    expect(gymToday(db, '2026-11-05')).toEqual(want)
    expect((buildContext(createStore(db), 'q', '2026-11-05T12:00:00.000Z') as any).kcal.gymToday).toEqual(want)
    expect((buildContext(createStore(db), 'q', '2026-11-06T12:00:00.000Z') as any).kcal.gymYesterday).toEqual(want)
    expect((buildContext(createStore(db), 'q', '2026-11-06T12:00:00.000Z') as any).kcal.gymToday).toEqual([])
  })
})
