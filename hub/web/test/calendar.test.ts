import { describe, expect, it } from 'vitest'
import { monthCells, type CalItem } from '../src/calendar'

const item = (o: Partial<CalItem> & { id: number }): CalItem => ({ text: 't', kind: 'ping', dueAt: '2026-11-18T10:00:00.000Z', repeat: null, at: null, repeatSpec: null, side: 'life', ...o })
const on = (cells: ReturnType<typeof monthCells>, day: string) => cells.find((c) => c.day === day)!

describe('monthCells', () => {
  it('Nov 2026 starts Mon 26 Oct, 6 rows (30 Nov is a Monday), flags out-of-month days', () => {
    const cells = monthCells('2026-11', [], '2026-11-10')
    expect(cells).toHaveLength(42)
    expect(cells[0]).toMatchObject({ day: '2026-10-26', inMonth: false })
    expect(cells[6]).toMatchObject({ day: '2026-11-01', inMonth: true })
    expect(cells[41].day).toBe('2026-12-06')
  })
  it('a 28-day month starting Monday gets 4 rows (Feb 2027)', () => {
    expect(monthCells('2027-02', [], '2027-02-01')).toHaveLength(28)
  })
  it('the 18 Nov reminder sits on 18 Nov', () => {
    const cells = monthCells('2026-11', [item({ id: 1 })], '2026-11-10')
    expect(on(cells, '2026-11-18').items.map((i) => i.id)).toEqual([1])
    expect(cells.flatMap((c) => c.items)).toHaveLength(1)
  })
  it('a mon/wed repeat shows on every Mon/Wed from today on, none before', () => {
    const r = item({ id: 2, repeatSpec: { days: ['mon', 'wed'], time: '08:00' }, repeat: 'Mon, Wed', dueAt: '2026-11-11T08:00:00.000Z' })
    const days = monthCells('2026-11', [r], '2026-11-10').filter((c) => c.items.length).map((c) => c.day)
    expect(days).toEqual(['2026-11-11', '2026-11-16', '2026-11-18', '2026-11-23', '2026-11-25', '2026-11-30', '2026-12-02'])
  })
  it('a repeat keeps its London time across the clock change (25 Oct 2026)', () => {
    const r = item({ id: 3, repeatSpec: { days: ['sat', 'sun', 'mon'], time: '08:00' } })
    const cells = monthCells('2026-10', [r], '2026-10-24')
    expect(on(cells, '2026-10-24').items[0].dueAt).toBe('2026-10-24T07:00:00.000Z') // BST
    expect(on(cells, '2026-10-26').items[0].dueAt).toBe('2026-10-26T08:00:00.000Z') // GMT
  })
  it('23:30 UTC in summer lands on the next London day', () => {
    const cells = monthCells('2026-08', [item({ id: 4, dueAt: '2026-07-31T23:30:00.000Z' })], '2026-07-01')
    expect(on(cells, '2026-08-01').items.map((i) => i.id)).toEqual([4])
    expect(on(cells, '2026-07-31').items).toEqual([])
  })
  it('orders a day by time', () => {
    const cells = monthCells('2026-11', [item({ id: 5, dueAt: '2026-11-18T15:00:00.000Z' }), item({ id: 6, dueAt: '2026-11-18T09:00:00.000Z' })], '2026-11-10')
    expect(on(cells, '2026-11-18').items.map((i) => i.id)).toEqual([6, 5])
  })
})
