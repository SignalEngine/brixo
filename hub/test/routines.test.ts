import { describe, it, expect, beforeEach } from 'vitest'
import { openDb } from '../src/db.js'
import { saveRoutine, getRoutine, listRoutines, deleteRoutine, findRoutine, setSchedule, claimDue, markRun, pause, stepWords, splitPlan, type Step } from '../src/routines.js'

const click = (name: string): Step => ({ tool: 'click', el: { name, type: 'button', nth: 0 } })
let db: ReturnType<typeof openDb>
beforeEach(() => { db = openDb(':memory:') })

describe('routine store', () => {
  it('saves steps, finds the name in any case, replaces on a second save', () => {
    saveRoutine(db, { name: 'Teams', steps: [{ tool: 'launch', app: 'Teams' }, click('Available')], plan: null, sourceWords: 'open teams and set me available' }, '2026-12-17T10:00:00.000Z')
    expect(getRoutine(db, 'teams')?.steps).toHaveLength(2)
    saveRoutine(db, { name: 'teams', steps: [click('Busy')], plan: null, sourceWords: 'x' }, '2026-12-17T10:01:00.000Z')
    expect(listRoutines(db)).toHaveLength(1)
    expect(getRoutine(db, 'TEAMS')?.steps).toEqual([click('Busy')])
  })
  it('matches a saved name inside spoken words, never an unknown one', () => {
    saveRoutine(db, { name: 'teams', steps: [click('A')], plan: null, sourceWords: '' }, '2026-12-17T10:00:00.000Z')
    expect(findRoutine(db, 'run my teams routine')?.name).toBe('teams')
    expect(findRoutine(db, 'teams')?.name).toBe('teams')
    expect(findRoutine(db, 'run my steamship routine')).toBeNull()
  })
  it('deletes', () => {
    saveRoutine(db, { name: 'a', steps: [click('A')], plan: null, sourceWords: '' }, '2026-12-17T10:00:00.000Z')
    expect(deleteRoutine(db, 'A')).toBe(true)
    expect(listRoutines(db)).toEqual([])
  })
})

describe('routine schedule', () => {
  const now = '2026-12-17T08:00:00.000Z' // Thursday 08:00 London (winter = UTC)
  beforeEach(() => saveRoutine(db, { name: 'teams', steps: [click('A')], plan: null, sourceWords: '' }, now))
  it('sets next_due from the repeat; unschedule clears it', () => {
    setSchedule(db, 'teams', { days: ['mon', 'tue', 'wed', 'thu', 'fri'], time: '09:00' }, now)
    expect(getRoutine(db, 'teams')?.nextDue).toBe('2026-12-17T09:00:00.000Z')
    setSchedule(db, 'teams', null, now)
    expect(getRoutine(db, 'teams')?.nextDue).toBeNull()
  })
  it('claimDue advances next_due before the run and returns each due routine once', () => {
    setSchedule(db, 'teams', { days: ['mon', 'tue', 'wed', 'thu', 'fri'], time: '09:00' }, now)
    expect(claimDue(db, '2026-12-17T08:59:00.000Z')).toEqual([])
    const due = claimDue(db, '2026-12-17T09:00:30.000Z')
    expect(due.map((r) => r.name)).toEqual(['teams'])
    expect(getRoutine(db, 'teams')?.nextDue).toBe('2026-12-18T09:00:00.000Z')
    expect(claimDue(db, '2026-12-17T09:00:40.000Z')).toEqual([])
  })
  it('a long-missed run skips to the next one after now, no catch-up', () => {
    setSchedule(db, 'teams', { days: ['mon', 'tue', 'wed', 'thu', 'fri'], time: '09:00' }, now)
    const due = claimDue(db, '2026-12-21T12:00:00.000Z') // Monday noon
    expect(due).toHaveLength(1)
    expect(getRoutine(db, 'teams')?.nextDue).toBe('2026-12-22T09:00:00.000Z')
  })
  it('pause and markRun keep the paused step and result', () => {
    const id = getRoutine(db, 'teams')!.id
    pause(db, id, 2, now)
    expect(getRoutine(db, 'teams')).toMatchObject({ pausedStep: 2, pausedAt: now })
    markRun(db, id, 'ok', now)
    expect(getRoutine(db, 'teams')).toMatchObject({ pausedStep: null, lastResult: 'ok', lastRunAt: now })
  })
  it('a result for a replaced routine lands nowhere (writes go by row id)', () => {
    const old = getRoutine(db, 'teams')!.id
    saveRoutine(db, { name: 'TEAMS', steps: null, plan: ['say hi'], sourceWords: '' }, now)
    pause(db, old, 1, now)
    expect(getRoutine(db, 'teams')).toMatchObject({ pausedStep: null })
  })
})

describe('words', () => {
  it('says a step with its element name', () => {
    expect(stepWords(click('Available'))).toBe('clicking Available')
    expect(stepWords({ tool: 'launch', app: 'Outlook' })).toBe('opening Outlook')
  })
  it('splits a written list on commas, "and then", semicolons after the colon; max 10, empties dropped', () => {
    expect(splitPlan('save a routine called morning: open Outlook, open Teams and set me available')).toEqual({ name: 'morning', lines: ['open Outlook', 'open Teams and set me available'] })
    expect(splitPlan('save a routine called x: a and then b; c,, d')?.lines).toEqual(['a', 'b', 'c', 'd'])
    expect(splitPlan('save a routine called x: ' + Array.from({ length: 12 }, (_, i) => `s${i}`).join(', '))?.lines).toHaveLength(10)
    expect(splitPlan('save a routine called morning')).toBeNull()
  })
})
