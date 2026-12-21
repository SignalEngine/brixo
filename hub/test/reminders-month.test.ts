import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createApi } from '../src/api.js'
import { addReminder, dropReminder, inMonth } from '../src/reminders.js'

const base = { text: 'x', side: 'life' as const, lane: null, kind: 'ping' as const, repeat: null, createdAt: '2026-10-29T09:00:00.000Z' }

describe('inMonth', () => {
  it('30 Nov 23:30 London is in Nov, not Dec', () => {
    const db = openDb(':memory:')
    addReminder(db, { ...base, text: 'late', dueAt: '2026-11-30T23:30:00.000Z' }) // GMT: same day
    expect(inMonth(db, '2026-11').map((r) => r.text)).toEqual(['late'])
    expect(inMonth(db, '2026-12')).toEqual([])
  })
  it('23:30 UTC in summer is the next London day, so the next month on the 31st', () => {
    const db = openDb(':memory:')
    addReminder(db, { ...base, text: 'bst', dueAt: '2026-07-31T23:30:00.000Z' }) // 00:30 BST 1 Aug
    expect(inMonth(db, '2026-07')).toEqual([])
    expect(inMonth(db, '2026-08').map((r) => r.text)).toEqual(['bst'])
  })
  it('returns both sides, repeating ones every month, orders by due_at', () => {
    const db = openDb(':memory:')
    addReminder(db, { ...base, text: 'work', side: 'work', lane: 'own', dueAt: '2026-11-18T10:00:00.000Z' })
    addReminder(db, { ...base, text: 'life', dueAt: '2026-11-02T10:00:00.000Z' })
    addReminder(db, { ...base, text: 'rep', dueAt: '2026-10-30T08:00:00.000Z', repeat: { days: ['mon'], time: '08:00' } })
    addReminder(db, { ...base, text: 'other month', dueAt: '2027-01-05T10:00:00.000Z' })
    expect(inMonth(db, '2026-11').map((r) => r.text)).toEqual(['rep', 'life', 'work'])
  })
  it('a dropped row is left out', () => {
    const db = openDb(':memory:')
    const r = addReminder(db, { ...base, dueAt: '2026-11-18T10:00:00.000Z' })
    dropReminder(db, r.id)
    expect(inMonth(db, '2026-11')).toEqual([])
  })
})

describe('GET /api/reminders?month=', () => {
  const setup = () => { const db = openDb(':memory:'); return { db, api: createApi(db) } }
  it('returns the today.reminders shape plus side', async () => {
    const { db, api } = setup()
    addReminder(db, { ...base, text: 'ins', side: 'work', lane: 'own', dueAt: '2026-11-18T10:00:00.000Z' })
    addReminder(db, { ...base, text: 'rep', dueAt: '2026-10-30T08:00:00.000Z', repeat: { days: ['mon', 'wed'], time: '08:00' } })
    const res = await api.request('/api/reminders?month=2026-11')
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject([
      { text: 'rep', side: 'life', kind: 'ping', repeat: 'Mon, Wed', at: null, repeatSpec: { days: ['mon', 'wed'], time: '08:00' }, belowWater: false },
      { text: 'ins', side: 'work', repeat: null, at: '2026-11-18 10:00', repeatSpec: null },
    ])
  })
  it.each(['', '?month=2026-13', '?month=2026-1', '?month=abc', '?month=2026-11-01'])('bad month %j -> 400', async (q) => {
    const { api } = setup()
    expect((await api.request(`/api/reminders${q}`)).status).toBe(400)
  })
})
