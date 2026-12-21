import { describe, it, expect } from 'vitest'
import { reminderToForm, reminderWhen } from '../src/reminderForm'
import type { ReminderItem } from '../src/types'

const item = (o: Partial<ReminderItem>): ReminderItem => ({ id: 1, text: 'call mum', kind: 'ping', dueAt: '2099-07-15T08:00:00.000Z', repeat: null, at: null, repeatSpec: null, ...o })

describe('reminderToForm', () => {
  it('one-off: splits the London "YYYY-MM-DD HH:MM" into date + time', () => {
    expect(reminderToForm(item({ at: '2099-07-15 09:00' }))).toEqual({ text: 'call mum', repeats: false, days: [], date: '2099-07-15', time: '09:00' })
  })
  it('repeat: days + time, no date', () => {
    expect(reminderToForm(item({ repeat: 'Mon, Fri', repeatSpec: { days: ['mon', 'fri'], time: '08:30' } }))).toEqual({ text: 'call mum', repeats: true, days: ['mon', 'fri'], date: '', time: '08:30' })
  })
  it('round trip: an unedited form saves as the same schedule', () => {
    expect(reminderWhen(reminderToForm(item({ at: '2099-07-15 09:00' })))).toEqual({ at: '2099-07-15 09:00' })
    expect(reminderWhen(reminderToForm(item({ repeatSpec: { days: ['mon'], time: '08:30' } })))).toEqual({ repeat: { days: ['mon'], time: '08:30' } })
  })
})

describe('reminderWhen', () => {
  const f = { text: 'x', repeats: false, days: [], date: '', time: '' }
  it('messages for missing fields', () => {
    expect(reminderWhen(f)).toEqual({ error: 'Pick a date and a time' })
    expect(reminderWhen({ ...f, repeats: true })).toEqual({ error: 'Pick at least one day' })
  })
})
