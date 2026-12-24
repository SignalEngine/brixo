import { describe, expect, it } from 'vitest'
import { LIFE_PAGES, TILE_IDS, tileLabel, tiles } from '../src/homeView'
import { ICON } from '../src/tileIcons'
import {
  bookRow, booksHead, canGoForward, changeText, dayKey, dayLabel, focusRow, foodEmpty, foodLine, foodPct, healthEmpty, healthRows, hm, kgText, mealKcal,
  shiftWeek, weekDays, workEmpty, workHead, type HistoryDay,
} from '../src/historyView'

describe('week strip', () => {
  it('7 days ending on the given day, oldest first, across a month end', () => {
    expect(weekDays('2026-11-07')).toEqual(['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07'])
    expect(weekDays('2026-11-03')[0]).toBe('2026-10-28')
  })
  it('weekday and date number', () => expect(dayKey('2026-11-07')).toEqual({ weekday: 'Sat', date: '7' }))
  it('full label', () => expect(dayLabel('2026-11-06')).toBe('Fri 6 Nov'))
  it('› is off while the strip holds today, on one week back', () => {
    expect(canGoForward('2026-11-07', '2026-11-07')).toBe(false)
    expect(canGoForward('2026-10-31', '2026-11-07')).toBe(true)
  })
  it('‹ moves the strip and the picked day back 7 days; › at today stays put', () => {
    expect(shiftWeek('2026-11-07', '2026-11-06', -1, '2026-11-07')).toEqual({ end: '2026-10-31', picked: '2026-10-30' })
    expect(shiftWeek('2026-10-31', '2026-10-30', 1, '2026-11-07')).toEqual({ end: '2026-11-07', picked: '2026-11-06' })
    expect(shiftWeek('2026-11-07', '2026-11-06', 1, '2026-11-07')).toEqual({ end: '2026-11-07', picked: '2026-11-06' })
    // left open past midnight: › stops at today, never a future day
    expect(shiftWeek('2026-11-07', '2026-11-06', 1, '2026-11-08')).toEqual({ end: '2026-11-08', picked: '2026-11-08' })
    expect(shiftWeek('2026-11-03', '2026-10-30', 1, '2026-11-08')).toEqual({ end: '2026-11-08', picked: '2026-11-06' })
  })
})

const day = (o: Partial<HistoryDay> = {}): HistoryDay => ({
  day: '2026-11-06',
  food: { kcal: 0, proteinG: 0, kcalTarget: null, meals: [] },
  weight: { kg: null, weekChangeKg: null },
  health: { sleepMin: null, steps: null, restingHr: null },
  books: [], work: { blocks: 0, focusMin: 0, done: [] }, ...o,
})

describe('formatting', () => {
  it('hm', () => { expect(hm(45)).toBe('45m'); expect(hm(135)).toBe('2h 15m'); expect(hm(120)).toBe('2h') })
  it('food line, bar percent, empty rule', () => {
    const f = { kcal: 1850, proteinG: 112.4, kcalTarget: 2100, meals: [] }
    expect(foodLine(f)).toBe('1,850 kcal · 112 g protein')
    expect(foodPct(f)).toBe(88)
    expect(foodPct({ ...f, kcal: 3000 })).toBe(100)
    expect(foodPct({ ...f, kcalTarget: null })).toBeNull()
    expect(foodEmpty(day().food)).toBe(true)
    expect(foodEmpty({ ...f, kcal: 0, meals: [{ name: 'tea', kcal: null, proteinG: null, at: 'x' }] })).toBe(false)
  })
  it('meal kcal with and without a number', () => { expect(mealKcal({ kcal: 320 })).toBe('320 kcal'); expect(mealKcal({ kcal: null })).toBe('—') })
  it('weight and the week change with a real minus', () => {
    expect(kgText(68.6)).toBe('68.6 kg')
    expect(changeText(-0.4)).toBe('−0.4 on the week')
    expect(changeText(0.3)).toBe('+0.3 on the week')
    expect(changeText(0)).toBe('no change on the week')
    expect(changeText(null)).toBeNull()
  })
  it('health rows carry units; a missing value is a dash', () => {
    expect(healthRows({ sleepMin: 450, steps: 7421, restingHr: 58 })).toEqual([{ label: 'Sleep', value: '7h 30m' }, { label: 'Steps', value: '7,421 steps' }, { label: 'Resting HR', value: '58 bpm' }])
    expect(healthRows({ sleepMin: null, steps: null, restingHr: null }).map((r) => r.value)).toEqual(['—', '—', '—'])
    expect(healthEmpty({ sleepMin: null, steps: null, restingHr: null })).toBe(true)
    expect(healthEmpty({ sleepMin: null, steps: 1, restingHr: null })).toBe(false)
  })
  it('book rows: pages, minutes and the source chip for each way minutes are known', () => {
    expect(bookRow({ bookId: 1, title: 'Dune', pages: 30, minutes: 45, how: 'pages' })).toEqual({ title: 'Dune', detail: '30 pages · 45m', chip: 'from pages' })
    expect(bookRow({ bookId: 1, title: 'Dune', pages: null, minutes: 90, how: 'audible' })).toEqual({ title: 'Dune', detail: '1h 30m', chip: 'Audible' })
    expect(bookRow({ bookId: 1, title: 'Dune', pages: 1, minutes: 20, how: 'timed' })).toEqual({ title: 'Dune', detail: '1 page · 20m', chip: 'timed' })
    expect(bookRow({ bookId: 1, title: 'Dune', pages: 12, minutes: null, how: null })).toEqual({ title: 'Dune', detail: '12 pages', chip: null })
  })
  it('books head: time when any, else pages, else nothing', () => {
    expect(booksHead([{ bookId: 1, title: 'a', pages: 30, minutes: 45, how: 'pages' }, { bookId: 2, title: 'b', pages: null, minutes: 30, how: 'audible' }])).toBe('1h 15m')
    expect(booksHead([{ bookId: 1, title: 'a', pages: 12, minutes: null, how: null }])).toBe('12 pages')
    expect(booksHead([])).toBeNull()
  })
  it('work head, focus row, empty rule', () => {
    const w = { blocks: 3, focusMin: 135, done: [{ title: 'a', lane: 'own' }, { title: 'b', lane: null }] }
    expect(workHead(w)).toBe('2 done')
    expect(workHead({ ...w, done: [] })).toBeNull()
    expect(focusRow(w)).toBe('3 · 2h 15m')
    expect(workEmpty(w)).toBe(false)
    expect(workEmpty(day().work)).toBe(true)
  })
})

describe('History tile', () => {
  it('sits last on Life, opens a page of its own card, has a label and an icon', () => {
    expect(TILE_IDS.life.at(-1)).toBe('history')
    expect(TILE_IDS.life.indexOf('history')).toBe(TILE_IDS.life.indexOf('read') + 2) // engineer sits between them
    expect(LIFE_PAGES.history).toEqual(['history'])
    expect(tileLabel('history')).toBe('History')
    expect(ICON.history.length).toBeGreaterThan(0)
  })
  it('says what the page holds', () => {
    const t = tiles({ side: 'life', logs: [], kcalToday: 0, lanes: { client: 0, own: 0, life: 0, fun: 0 }, targets: { client: 1, own: 1 }, tasks: [], reminders: [] } as never, 'life', { now: 0 }).find((x) => x.id === 'history')!
    expect(t).toMatchObject({ label: 'History', big: 'Yesterday', small: 'food, sleep, books, work' })
  })
})
