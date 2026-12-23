import { describe, it, expect } from 'vitest'
import { resumeSide, startSide } from '../src/startSide'
import { ALL_DONE, EMPTY_DAILIES, NO_BOOK, READ_KEYS, WEEKDAYS, currentBookId, dailyCardState, eveningLines, movedPosition, readFormat, readingDur, readingLine, readingRow, streakText, toggleDay, todayRing } from '../src/lifeView'
import { kcalSentence } from '../src/cards/LifeRings'
import type { DailyToday, LogEntry, ReadingToday } from '../src/types'

describe('startSide', () => {
  const saved = { side: 'life', at: '2026-10-01T09:00:00.000Z' } as const
  it('opens on Life from 18:00 until 04:59 London, else Work', () => {
    expect(startSide('2026-10-29T17:59:00.000Z', saved)).toBe('work') // GMT
    expect(startSide('2026-10-29T18:00:00.000Z', saved)).toBe('life')
    expect(startSide('2026-10-30T04:59:00.000Z', saved)).toBe('life')
    expect(startSide('2026-10-30T05:00:00.000Z', saved)).toBe('work')
  })
  it('uses London clock time in BST: 17:59 BST is 16:59Z', () => {
    expect(startSide('2026-07-15T16:59:00.000Z', saved)).toBe('work')
    expect(startSide('2026-07-15T17:00:00.000Z', saved)).toBe('life') // 18:00 BST
    expect(startSide('2026-07-16T03:59:00.000Z', saved)).toBe('life') // 04:59 BST
    expect(startSide('2026-07-16T04:00:00.000Z', saved)).toBe('work') // 05:00 BST
  })
  it('a morning Work tap does not beat 18:00 that evening', () => {
    expect(startSide('2026-10-29T19:00:00.000Z', { side: 'work', at: '2026-10-29T09:00:00.000Z' })).toBe('life')
  })
  it('a 23:00 switch still counts at 01:00 next morning, but not the evening after', () => {
    const at = '2026-10-29T23:00:00.000Z'
    expect(startSide('2026-10-30T01:00:00.000Z', { side: 'work', at })).toBe('work')
    expect(startSide('2026-10-30T23:00:00.000Z', { side: 'work', at })).toBe('life')
  })
  it('outside the window a switch counts if made today after 05:00, not before or yesterday', () => {
    expect(startSide('2026-10-29T10:00:00.000Z', { side: 'life', at: '2026-10-29T06:00:00.000Z' })).toBe('life')
    expect(startSide('2026-10-29T10:00:00.000Z', { side: 'life', at: '2026-10-29T03:00:00.000Z' })).toBe('work') // made at 03:00, old window
    expect(startSide('2026-10-29T10:00:00.000Z', { side: 'life', at: '2026-10-28T10:00:00.000Z' })).toBe('work')
  })
  it('BST: a 23:30 BST switch (22:30Z) counts at 01:00 BST (00:00Z)', () => {
    expect(startSide('2026-07-16T00:00:00.000Z', { side: 'work', at: '2026-07-15T22:30:00.000Z' })).toBe('work')
    expect(startSide('2026-07-15T19:00:00.000Z', { side: 'work', at: '2026-07-15T08:00:00.000Z' })).toBe('life')
  })
  it('nothing saved or no time: Work by day, Life by evening', () => {
    expect(startSide('2026-10-29T10:00:00.000Z', null)).toBe('work')
    expect(startSide('2026-10-29T22:00:00.000Z', null)).toBe('life')
    expect(startSide('2026-10-29T22:00:00.000Z', { side: 'work', at: null })).toBe('life')
  })
})

describe('resumeSide', () => {
  it('a PWA resumed at 19:00 on Work moves to Life; already right or hand-switched stays put', () => {
    const s = { side: 'work', at: '2026-10-29T09:00:00.000Z' } as const
    expect(resumeSide('2026-10-29T19:00:00.000Z', s, 'work')).toBe('life')
    expect(resumeSide('2026-10-29T19:00:00.000Z', s, 'life')).toBeNull()
    expect(resumeSide('2026-10-29T19:00:00.000Z', { side: 'work', at: '2026-10-29T18:30:00.000Z' }, 'work')).toBeNull()
  })
})

describe('reading card helpers', () => {
  const r = (over: Partial<ReadingToday> = {}): ReadingToday => ({ todayMin: 80, yesterdayMin: 0, weekMin: 365, current: [], ...over })
  it('durations: hours with padded minutes, minutes alone under an hour', () => {
    expect(readingDur(80)).toBe('1h 20m')
    expect(readingDur(365)).toBe('6h 05m')
    expect(readingDur(45)).toBe('45m')
    expect(readingDur(0)).toBe('0m')
    expect(readingDur(120)).toBe('2h 00m')
  })
  it('the summary line', () => expect(readingLine(r())).toBe('Today 1h 20m · This week 6h 05m'))
  it('empty states: no book on the go; no reading yet', () => {
    expect(NO_BOOK).toBe('No book on the go')
    expect(currentBookId(r())).toBeUndefined()
    expect(readingLine(r({ todayMin: 0, weekMin: 0 }))).toBe('Today 0m · This week 0m')
  })
  it('the keys log against the first book being read', () => {
    expect(READ_KEYS).toEqual([15, 30, 60])
    expect(currentBookId(r({ current: [{ id: 7, title: 'Dune', author: null }, { id: 9, title: 'Emma', author: null }] }))).toBe(7)
  })
  it('format defaults to book and only "audio" is remembered', () => {
    expect(readFormat(null)).toBe('book')
    expect(readFormat('audio')).toBe('audio')
    expect(readFormat('junk')).toBe('book')
  })
  it('rows: time · minutes · format · title, the placeholder title dropped', () => {
    const log = (name: string, unit: string): LogEntry => ({ id: 1, kind: 'reading', name, value: 30, unit, kcal: null, proteinG: null, at: '2026-10-29T09:15:00.000Z' })
    expect(readingRow(log('Dune', 'audio'))).toBe('09:15 · 30 min · Audio · Dune')
    expect(readingRow(log('Reading', 'book'))).toBe('09:15 · 30 min · Book')
  })
})

describe('daily card helpers', () => {
  const d = (id: number, done: boolean): DailyToday => ({ id, title: `d${id}`, done, streak: 0 })
  it('states: none set up (empty), none today (hidden), list, all done', () => {
    expect(dailyCardState([], 0)).toEqual({ kind: 'empty' })
    expect(dailyCardState([], 3)).toEqual({ kind: 'hidden' })
    expect(dailyCardState([d(1, false), d(2, true)], 3)).toEqual({ kind: 'list', allDone: false })
    expect(dailyCardState([d(1, true), d(2, true)], 2)).toEqual({ kind: 'list', allDone: true })
  })
  it('copy', () => {
    expect(EMPTY_DAILIES).toBe('Things you do every day (stretch, vitamins, read 10 pages)')
    expect(ALL_DONE).toBe('All done for today')
  })
  it('streak text appears from 2 days, no emoji', () => {
    expect([0, 1].map(streakText)).toEqual([null, null])
    expect(streakText(2)).toBe('2-day streak')
    expect(streakText(4)).toBe('4-day streak')
  })
  it('weekday chips: M T W T F S S with full names for the aria labels', () => {
    expect(WEEKDAYS.map((w) => w.letter).join(' ')).toBe('M T W T F S S')
    expect(WEEKDAYS.map((w) => w.label)).toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'])
  })
  it('toggleDay flips one day in Mon..Sun order and never empties the list', () => {
    expect(toggleDay(['mon', 'wed'], 'tue')).toEqual(['mon', 'tue', 'wed'])
    expect(toggleDay(['mon', 'tue', 'wed'], 'tue')).toEqual(['mon', 'wed'])
    expect(toggleDay(['mon'], 'mon')).toEqual(['mon'])
    expect(toggleDay([], 'sun', false)).toEqual(['sun'])
    expect(toggleDay(['mon'], 'mon', false)).toEqual([])
  })
  it('up/down: new place, null at either end', () => {
    expect(movedPosition(1, -1, 3)).toBe(0)
    expect(movedPosition(1, 1, 3)).toBe(2)
    expect(movedPosition(0, -1, 3)).toBeNull()
    expect(movedPosition(2, 1, 3)).toBeNull()
  })
})

describe('evening card', () => {
  it('no note means no lines (the card hides)', () => {
    expect(eveningLines(null)).toEqual([])
    expect(eveningLines(undefined)).toEqual([])
    expect(eveningLines({ lines: ['a', 'b'] })).toEqual(['a', 'b'])
  })
})

describe('kcalSentence protein', () => {
  it('adds Protein eaten/target g before the full stop when a target exists', () => {
    expect(kcalSentence(1200, 2040, undefined, { eaten: 95, target: 160 })).toBe('1,200 kcal so far — 840 left of 2,040 · Protein 95/160 g.')
    expect(kcalSentence(2300, 2040, undefined, { eaten: 95, target: 160 })).toBe("260 over today's 2,040 · Protein 95/160 g.")
    expect(kcalSentence(1200, 2198, { bonus: 158, today: 10100 }, { eaten: 1, target: 2 })).toBe('1,200 kcal so far — 998 left of 2,198 (includes +158 for 10100 steps) · Protein 1/2 g.')
  })
  it('no protein target leaves the sentence unchanged', () => {
    expect(kcalSentence(1200, 2040, undefined, null)).toBe('1,200 kcal so far — 840 left of 2,040.')
    expect(kcalSentence(500, null, undefined, { eaten: 1, target: 2 })).toBe('Add height, age and weight to get a calorie target.')
  })
})

describe('weekends open on Life', () => {
  it('Saturday and Sunday mornings go to Life; a Monday morning and Friday afternoon stay on Work', () => {
    for (const at of ['2026-10-31T07:00:00.000Z', '2026-11-01T09:00:00.000Z', '2026-11-01T14:00:00.000Z']) expect(startSide(at, { side: 'work', at: null })).toBe('life')
    for (const at of ['2026-11-02T07:00:00.000Z', '2026-10-30T14:00:00.000Z']) expect(startSide(at, { side: 'life', at: null })).toBe('work')
  })
  it("yesterday's hand switch to Work doesn't carry over; one made this morning still counts", () => {
    expect(startSide('2026-11-01T09:00:00.000Z', { side: 'work', at: '2026-10-30T11:00:00.000Z' })).toBe('life')
    expect(startSide('2026-11-01T09:00:00.000Z', { side: 'work', at: '2026-11-01T08:00:00.000Z' })).toBe('work')
  })
})

describe('todayRing', () => {
  const d = (title: string, done: boolean, streak = 0, id = 1): DailyToday => ({ id, title, done, streak })
  const six = [d('Coffee', true, 4, 1), d('Stretch', true, 2, 2), d('Bed', true, 0, 3), d('Shower', false, 0, 4), d('Teeth', false, 0, 5), d('Chore', false, 0, 6)]
  const fun = (left: number, allowance = 60) => ({ allowance, used: allowance - left, left, running: null })
  it('3 of 6 gives dailyPart 0.5', () => {
    const r = todayRing(six, fun(60))
    expect([r.done, r.total, r.dailyPart]).toEqual([3, 6, 0.5])
  })
  it('fun 60 of 60 left gives funPart 0 and the words', () => {
    const r = todayRing(six, fun(60))
    expect([r.funPart, r.funText]).toEqual([0, '60 of 60 min fun left'])
  })
  it('used up gives funPart 1; partial 42 left gives 0.3', () => {
    expect(todayRing(six, fun(0)).funPart).toBe(1)
    expect(todayRing(six, fun(42)).funPart).toBeCloseTo(0.3)
  })
  it('no fun gives null part and text', () => {
    const r = todayRing(six, undefined)
    expect([r.funPart, r.funText]).toEqual([null, null])
  })
  it('streak: highest above 1, ties go to the first; none above 1 gives null', () => {
    expect(todayRing([d('A', false, 0, 1), d('Coffee', false, 4, 2), d('B', false, 2, 3)], undefined).streak).toEqual({ title: 'Coffee', days: 4 })
    expect(todayRing([d('A', false, 3, 1), d('B', false, 3, 2)], undefined).streak).toEqual({ title: 'A', days: 3 })
    expect(todayRing([d('A', false, 1, 1), d('B', false, 0, 2)], undefined).streak).toBeNull()
  })
  it('all done gives dailyPart 1; no dailies gives 0', () => {
    expect(todayRing([d('A', true)], undefined).dailyPart).toBe(1)
    expect(todayRing([], undefined).dailyPart).toBe(0)
  })
})
