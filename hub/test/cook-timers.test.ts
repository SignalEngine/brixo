import { describe, expect, it } from 'vitest'
import { cookPaused, cookRinging, cookRunning, MAX_RUNNING, pauseTimer, plainName, resumeTimer, soonLine, startTimer, stopTimer, timerNext } from '../src/cookTimers.js'
import { buildRecipe, newCook, type Cook } from '../src/cookSlides.js'
import { cookCmd, cookStep, loadCook, saveCook } from '../src/cooking.js'
import { openDb } from '../src/db.js'

const AT = '2026-11-24T18:00:00.000Z'
const T0 = Date.parse(AT)
const R = buildRecipe({ title: 'Curry', ingredients: [{ id: 'rice', item: 'rice', qty: '150 g', kcal: 500, proteinG: 10 }], slides: [
  { text: 'Boil the rice', timer: { name: 'Rice', seconds: 600 } }, { text: 'Chop the onion', during: 'Rice' }, { text: 'Fry the onion' }, { text: 'Serve' }] }, 2)
const fresh = (): Cook => ({ ...newCook(R, AT, 'c1'), step: 1, reached: 1 })

describe('cook timers (time passed in, no real clock)', () => {
  it('two timers ending in the same ms both ring, in start order; two stops clear them one at a time', () => {
    let c = startTimer(fresh(), { name: 'Rice', seconds: 60, slide: 1 }, T0).cook
    c = startTimer(c, { name: 'Curry', seconds: 60, slide: 3 }, T0).cook
    expect(cookRunning(c, T0 + 59_999).map((t) => t.name)).toEqual(['Rice', 'Curry'])
    expect(cookRinging(c, T0 + 60_000).map((t) => t.name)).toEqual(['Rice', 'Curry']) // endsAt == now rings
    const a = stopTimer(c, null, T0 + 60_000)
    expect(a.line).toBe('Rice stopped.'); expect(cookRinging(a.cook, T0 + 60_000).map((t) => t.name)).toEqual(['Curry'])
    const b = stopTimer(a.cook, null, T0 + 60_000)
    expect(b.line).toBe('Curry stopped.'); expect(cookRinging(b.cook, T0 + 60_000)).toEqual([])
  })
  it('a reload mid-timer keeps the same end time; a Hub restart past the end loads as ringing, not dropped', () => {
    const db = openDb(':memory:')
    const c = startTimer(fresh(), { name: 'Rice', seconds: 600, slide: 1 }, T0).cook
    saveCook(db, c)
    const back = loadCook(db, new Date(T0 + 60_000).toISOString())!
    expect(back.timers).toEqual(c.timers); expect(cookRunning(back, T0 + 60_000)).toHaveLength(1)
    const late = loadCook(db, new Date(T0 + 700_000).toISOString())!
    expect(cookRinging(late, T0 + 700_000).map((t) => t.name)).toEqual(['Rice'])
  })
  it('a restart after a stop replaces the entry', () => {
    let c = startTimer(fresh(), { name: 'Rice', seconds: 60, slide: 1 }, T0).cook
    c = stopTimer(c, null, T0 + 61_000).cook
    const r = startTimer(c, { name: 'Rice', seconds: 120, slide: 1 }, T0 + 62_000).cook
    expect(r.timers).toHaveLength(1); expect(r.timers[0]).toMatchObject({ name: 'Rice', endsAt: T0 + 62_000 + 120_000 }); expect(r.timers[0].stoppedAt).toBeUndefined()
  })
  it('a timer already running is not restarted', () => {
    const c = startTimer(fresh(), { name: 'Rice', seconds: 600, slide: 1 }, T0).cook
    const r = startTimer(c, { name: 'rice', seconds: 600, slide: 1 }, T0 + 60_000)
    expect(r.cook).toBe(c); expect(r.line).toBe('Rice is already running. 9 minutes left.')
  })
  it('the seventh timer is refused', () => {
    let c = fresh()
    for (let i = 1; i <= MAX_RUNNING; i++) c = startTimer(c, { name: 'T' + i, seconds: 600, slide: null }, T0).cook
    expect(cookRunning(c, T0)).toHaveLength(MAX_RUNNING)
    const r = startTimer(c, { name: 'T7', seconds: 600, slide: null }, T0)
    expect(r.cook).toBe(c); expect(r.line).toBe("That's six timers already. Stop one first.")
  })
  it('plainName table and the collision', () => {
    expect([45, 60, 600, 90, 3600, 5400].map((s) => plainName(s, []))).toEqual(['45 sec', '1 min', '10 min', '1 min 30', '1 hr', '1 hr 30'])
    expect(plainName(600, ['10 min'])).toBe('10 min (2)'); expect(plainName(600, ['10 min', '10 min (2)'])).toBe('10 min (3)')
  })
  it('stop by name, cancel a running one, which one, none', () => {
    let c = startTimer(fresh(), { name: 'Rice', seconds: 600, slide: 1 }, T0).cook
    c = startTimer(c, { name: 'Curry sauce', seconds: 900, slide: 3 }, T0).cook
    expect(stopTimer(c, null, T0 + 1000).line).toBe('Which one: Rice or Curry sauce?')
    const x = stopTimer(c, 'rice', T0 + 1000); expect(x.line).toBe('Rice timer cancelled.'); expect(x.cook.timers.map((t) => t.name)).toEqual(['Curry sauce'])
    expect(stopTimer(c, 'sauce', T0 + 1000).line).toBe('Curry sauce timer cancelled.')
    expect(stopTimer(c, 'pasta', T0 + 1000).line).toBe("There's no pasta timer.")
    expect(stopTimer(fresh(), null, T0).line).toBe('No timer is running.')
  })
  it('soonLine: empty at 61 s, spoken at 59 s', () => {
    const c = startTimer(fresh(), { name: 'Rice', seconds: 600, slide: 1 }, T0).cook
    expect(soonLine(c, T0 + 600_000 - 61_000)).toBe(''); expect(soonLine(c, T0 + 600_000 - 59_000)).toBe(' Rice has 59 seconds left.')
  })
  it('timerNext skips the slides done while the timer runs', () => {
    const c = startTimer(fresh(), { name: 'Rice', seconds: 600, slide: 1 }, T0).cook
    expect(timerNext(R, c.timers[0])).toBe('Fry the onion')
    expect(timerNext(R, { name: '10 min', endsAt: 0, seconds: 600, slide: null })).toBeNull()
  })
})

describe('pause and resume', () => {
  const one = () => startTimer(fresh(), { name: 'Rice', seconds: 600, slide: 1 }, T0).cook
  const two = () => startTimer(one(), { name: 'Onion', seconds: 300, slide: 2 }, T0).cook
  const later = T0 + 360_000 // 4 minutes left on Rice

  it('pause freezes what is left; it never runs or rings while paused; resume carries on from there', () => {
    const p = pauseTimer(one(), null, later)
    expect(p.line).toBe('Rice paused, 4 minutes left.')
    expect(p.cook.timers[0].pausedLeft).toBe(240_000)
    expect(cookPaused(p.cook).map((t) => t.name)).toEqual(['Rice'])
    expect(cookRunning(p.cook, later)).toEqual([])
    expect(cookRinging(p.cook, T0 + 9_000_000)).toEqual([])
    expect(soonLine(p.cook, T0 + 590_000)).toBe('')
    const r = resumeTimer(p.cook, null, T0 + 1_000_000)
    expect(r.line).toBe('Rice going again, 4 minutes left.')
    expect(r.cook.timers[0]).toEqual({ name: 'Rice', endsAt: T0 + 1_240_000, seconds: 600, slide: 1 })
  })
  it('by name; no name with two to choose from asks which and changes nothing', () => {
    expect(pauseTimer(two(), 'onion', T0).cook.timers.map((t) => t.pausedLeft)).toEqual([undefined, 300_000])
    const c = two(), ask = pauseTimer(c, null, T0)
    expect(ask.line).toBe('Which one: Onion or Rice?'); expect(ask.cook).toBe(c)
    const both = pauseTimer(pauseTimer(two(), 'rice', T0).cook, 'onion', T0).cook
    expect(resumeTimer(both, null, T0).line).toBe('Which one: Onion or Rice?')
    expect(resumeTimer(both, 'Rice', T0, true).cook.timers.map((t) => t.pausedLeft)).toEqual([undefined, 300_000])
  })
  it('the refusals leave the cook alone', () => {
    const p = pauseTimer(one(), null, T0).cook
    for (const [r, line] of [
      [pauseTimer(p, null, T0), 'Rice is already paused.'],
      [pauseTimer(p, 'rice', T0), 'Rice is already paused.'],
      [pauseTimer(p, 'egg', T0), "There's no egg timer."],
      [resumeTimer(p, 'egg', T0), "There's no egg timer."],
    ] as const) { expect(r.cook).toBe(p); expect(r.line).toBe(line) }
    const none = fresh(), running = one()
    expect(pauseTimer(none, null, T0)).toEqual({ cook: none, line: 'No timer is running.' })
    expect(resumeTimer(running, null, T0)).toEqual({ cook: running, line: 'Nothing is paused.' })
    expect(resumeTimer(running, 'rice', T0)).toEqual({ cook: running, line: 'Nothing is paused.' })
  })
  it('a ringing timer is not paused', () => {
    const c = one()
    expect(pauseTimer(c, null, T0 + 601_000)).toEqual({ cook: c, line: 'Rice is ringing. Say stop.' })
    expect(pauseTimer(c, 'Rice', T0 + 601_000, true).cook).toBe(c)
  })
  it('stop cancels a paused timer, long after its old end time too', () => {
    const p = pauseTimer(one(), null, T0).cook
    for (const name of [null, 'Rice']) {
      const r = stopTimer(p, name, T0 + 9_000_000)
      expect(r.line).toBe('Rice timer cancelled.'); expect(r.cook.timers).toEqual([])
    }
    const mixed = pauseTimer(two(), 'rice', T0).cook // one paused, one running: stop with no name asks
    expect(stopTimer(mixed, null, T0).line).toBe('Which one: Onion or Rice?')
  })
  it('starting a paused timer again is refused', () => {
    const p = pauseTimer(one(), null, T0).cook
    const r = startTimer(p, { name: 'rice', seconds: 600, slide: 1 }, T0 + 9_000_000)
    expect(r.cook).toBe(p); expect(r.line).toBe('Rice is paused. Say resume.')
  })
  it('the paused time survives a save and a reload', () => {
    const db = openDb(':memory:'), p = pauseTimer(one(), null, later).cook
    saveCook(db, p)
    expect(loadCook(db, new Date(later).toISOString())!.timers).toEqual(p.timers)
  })
  it('voice: pause and resume phrases; "carry on" alone is still next', () => {
    const c = two(), kind = (s: string) => { const k = cookCmd(s, c); return k && ('name' in k ? `${k.kind}:${k.name}` : k.kind) }
    for (const s of ['pause the timer', 'pause timer', 'hold the timer', 'okay, pause the timer', 'pause all timers', 'pause both timers']) expect(kind(s), s).toBe('timerPause:null')
    for (const s of ['pause the rice timer', 'pause rice timer', 'hold the rice timer']) expect(kind(s), s).toBe('timerPause:rice')
    for (const s of ['resume the timer', 'unpause the timer', 'carry on the timer', 'resume all the timers']) expect(kind(s), s).toBe('timerResume:null')
    expect(kind('resume the rice timer')).toBe('timerResume:rice')
    expect(kind('pause the 10 minute timer')).toBe('timerPause:10 minute') // never a new ten minute timer
    expect(kind('carry on')).toBe('next')
    for (const s of ['pause the music', 'hold on', 'resume the music']) expect(kind(s), s).toBeNull()
  })
  it('voice with no cook timer at all is not a cooking command (as "stop the timer"), so music keeps "pause"', () => {
    for (const s of ['pause', 'resume', 'pause the timer', 'stop the timer']) expect(cookCmd(s, fresh()), s).toBeNull()
  })
  it('cookStep runs them', () => {
    const p = cookStep(two(), { kind: 'timerPause', name: 'rice' }, AT)
    expect(p.line).toBe('Rice paused, 10 minutes left.')
    expect(cookStep(p.cook!, { kind: 'timerResume', name: null }, AT).line).toBe('Rice going again, 10 minutes left.')
  })
})

describe('brain fixes 8 Dec', () => {
  it('resume refuses past six running timers', async () => {
    const { startTimer, pauseTimer, resumeTimer, cookRunning } = await import('../src/cookTimers.js')
    let c: any = { timers: [] }
    c = startTimer(c, { name: 'A', seconds: 600, slide: null }, 0).cook
    c = pauseTimer(c, 'A', 0, true).cook
    for (const n of ['B', 'C', 'D', 'E', 'F', 'G']) c = startTimer(c, { name: n, seconds: 600, slide: null }, 0).cook
    const r = resumeTimer(c, 'A', 0, true)
    expect(r.line).toMatch(/six timers/)
    expect(cookRunning(r.cook, 0)).toHaveLength(6)
  })
})
describe('brain fixes 8 Dec: idle drop', () => {
  it('a cook with only a paused timer is dropped after 3 h idle', () => {
    const db = openDb(':memory:')
    const p = pauseTimer(startTimer(fresh(), { name: 'Rice', seconds: 600, slide: 1 }, T0).cook, null, T0).cook
    saveCook(db, { ...p, at: AT })
    expect(loadCook(db, new Date(T0 + 60_000).toISOString())).not.toBeNull()
    expect(loadCook(db, new Date(T0 + 4 * 3_600_000).toISOString())).toBeNull()
  })
})

describe('review r1 8 Dec: timer voice', () => {
  const run = () => startTimer(startTimer(fresh(), { name: 'Rice', seconds: 600, slide: 1 }, T0).cook, { name: '10 min', seconds: 600, slide: null }, T0).cook
  it('bare pause/resume and "restart the timer" are not pause/resume', () => {
    for (const s of ['pause', 'resume', 'unpause', 'okay, pause']) expect(cookCmd(s, run()), s).toBeNull()
    expect(cookCmd('restart the timer', run())?.kind).not.toBe('timerResume')
  })
  it('"the ten minute timer" finds the "10 min" chip by length', () => {
    const c = startTimer(fresh(), { name: '10 min', seconds: 600, slide: null }, T0).cook
    for (const n of ['ten minute', '10 minute', '10 min']) expect(pauseTimer(c, n, T0).line, n).toMatch(/^10 min paused/)
    const p = pauseTimer(c, 'ten minute', T0).cook
    expect(resumeTimer(p, 'ten minute', T0 + 5000).line).toMatch(/^10 min going again/)
    expect(stopTimer(c, 'ten minute', T0).line).toBe('10 min timer cancelled.')
  })
  it('a ringing timer: pause says it is ringing', () => {
    const c = startTimer(fresh(), { name: 'Rice', seconds: 600, slide: 1 }, T0).cook, late = T0 + 601_000
    expect(pauseTimer(c, 'rice', late).line).toBe('Rice is ringing. Say stop.')
    expect(pauseTimer(c, null, late).line).toBe('Rice is ringing. Say stop.')
  })
  it('only stopped timers: pause/resume/stop are not cook commands', () => {
    const c = stopTimer(startTimer(fresh(), { name: 'Rice', seconds: 600, slide: 1 }, T0).cook, null, T0 + 601_000).cook
    expect(c.timers).toHaveLength(1)
    for (const s of ['pause the timer', 'resume the timer', 'stop the timer']) expect(cookCmd(s, c), s).toBeNull()
  })
})
