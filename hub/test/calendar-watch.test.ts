import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { calendarTick, calendarWatch, seedSeen, type WatchDeps } from '../src/calendar.js'
import { addReminder, openReminders } from '../src/reminders.js'
import type { CalEvent } from '../src/calendar.js'

// 2026-11-09 is GMT (London = UTC).
const NOW = '2026-11-09T09:20:00.000Z'
const ev = (id: string, title: string, start: string, end: string, allDay = false): CalEvent => ({ id, title, start, end, allDay })
const KICKOFF = ev('k1', 'Project kickoff', '2026-11-09T10:30:00Z', '2026-11-09T11:30:00Z')

function setup(first: CalEvent[] | null = []) {
  const store = createStore(openDb(':memory:'))
  let events: CalEvent[] | null = first
  const said: string[] = []
  let sayFails = false
  const d: WatchDeps = { store, events: async () => events, say: async (t) => { if (sayFails) throw new Error('down'); said.push(t) } }
  return { store, d, said, set: (e: CalEvent[] | null) => { events = e }, failSay: (b: boolean) => { sayFails = b }, reminders: () => openReminders(store.db) }
}

describe('calendar watch', () => {
  it('the first run seeds silently: no messages, no reminders', async () => {
    const t = setup([KICKOFF])
    await calendarWatch(t.d, NOW)
    expect(t.said).toEqual([])
    expect(t.reminders()).toEqual([])
    expect(JSON.parse(t.store.getSetting('cal_seen', ''))).toEqual({ k1: '2026-11-09T10:30:00.000Z' })
  })

  it('a new event: one confirmation and one reminder 10 minutes before; a second poll adds nothing', async () => {
    const t = setup([])
    await calendarWatch(t.d, NOW)
    t.set([KICKOFF])
    await calendarWatch(t.d, '2026-11-09T09:30:00.000Z')
    await calendarWatch(t.d, '2026-11-09T09:40:00.000Z')
    expect(t.said).toEqual(['📅 In your calendar: Mon 9 Nov 10:30 Project kickoff.'])
    expect(t.reminders().map((r) => [r.text, r.dueAt, r.kind, r.side])).toEqual([['Project kickoff', '2026-11-09T10:20:00.000Z', 'ping', 'life']])
  })

  it('an event with other people on it files its reminder under Work', async () => {
    const t = setup([])
    await calendarWatch(t.d, NOW)
    t.set([{ ...KICKOFF, attendees: 2 }])
    await calendarWatch(t.d, '2026-11-09T09:30:00.000Z')
    expect(t.reminders().map((r) => r.side)).toEqual(['work'])
  })

  it('a moved event says Moved once and its reminder moves with it', async () => {
    const t = setup([])
    await calendarWatch(t.d, NOW)
    t.set([KICKOFF])
    await calendarWatch(t.d, '2026-11-09T09:25:00.000Z')
    t.set([ev('k1', 'Project kickoff', '2026-11-09T14:00:00Z', '2026-11-09T15:00:00Z')])
    await calendarWatch(t.d, '2026-11-09T09:30:00.000Z')
    await calendarWatch(t.d, '2026-11-09T09:40:00.000Z')
    expect(t.said).toEqual(['📅 In your calendar: Mon 9 Nov 10:30 Project kickoff.', '📅 Moved: Mon 9 Nov 14:00 Project kickoff.'])
    expect(t.reminders().map((r) => r.dueAt)).toEqual(['2026-11-09T13:50:00.000Z'])
  })

  it('a cancelled event (gone from the list) says nothing', async () => {
    const t = setup([KICKOFF])
    await calendarWatch(t.d, NOW)
    t.set([])
    await calendarWatch(t.d, '2026-11-09T09:30:00.000Z')
    expect(t.said).toEqual([])
  })

  it('an unreadable diary changes nothing: no messages, cal_seen untouched, the next poll retries', async () => {
    const t = setup([])
    await calendarWatch(t.d, NOW)
    const before = t.store.getSetting('cal_seen', '')
    t.set(null)
    await calendarWatch(t.d, '2026-11-09T09:30:00.000Z')
    expect(t.said).toEqual([])
    expect(t.store.getSetting('cal_seen', '')).toBe(before)
    t.set([KICKOFF])
    await calendarWatch(t.d, '2026-11-09T09:40:00.000Z')
    expect(t.said).toHaveLength(1)
  })

  it('a failed message leaves the event unseen (retried), and the retry does not double the reminder', async () => {
    const t = setup([])
    await calendarWatch(t.d, NOW)
    t.set([KICKOFF]); t.failSay(true)
    await calendarWatch(t.d, '2026-11-09T09:30:00.000Z')
    expect(JSON.parse(t.store.getSetting('cal_seen', ''))).toEqual({})
    t.failSay(false)
    await calendarWatch(t.d, '2026-11-09T09:40:00.000Z')
    expect(t.said).toHaveLength(1)
    expect(t.reminders()).toHaveLength(1)
  })

  it('Lily\'s own write is seeded at write time: no confirmation, no reminder', async () => {
    const t = setup([])
    await calendarWatch(t.d, NOW)
    seedSeen(t.store, { id: 'k1', start: '2026-11-09T10:30:00Z' })
    t.set([KICKOFF])
    await calendarWatch(t.d, '2026-11-09T09:30:00.000Z')
    expect(t.said).toEqual([])
    expect(t.reminders()).toEqual([])
  })

  it('an all-day event is confirmed but gets no reminder', async () => {
    const t = setup([])
    await calendarWatch(t.d, NOW)
    t.set([ev('h1', 'Holiday', '2026-11-12', '2026-11-13', true)])
    await calendarWatch(t.d, '2026-11-09T09:30:00.000Z')
    expect(t.said).toEqual(['📅 In your calendar: Thu 12 Nov all day Holiday.'])
    expect(t.reminders()).toEqual([])
  })

  it('a same-title reminder AT the start still gets the 10-minute heads-up (11-21: Jordan pinged at 10:00 only)', async () => {
    const t = setup([])
    await calendarWatch(t.d, NOW)
    addReminder(t.store.db, { text: 'Project kickoff with Alex', side: 'life', lane: null, kind: 'ping', dueAt: '2026-11-09T10:30:00.000Z', repeat: null, createdAt: NOW })
    t.set([KICKOFF])
    await calendarWatch(t.d, '2026-11-09T09:30:00.000Z')
    expect(t.reminders().map((r) => r.dueAt).sort()).toEqual(['2026-11-09T10:20:00.000Z', '2026-11-09T10:30:00.000Z'])
  })

  it('no second reminder when one at that minute, or a same-title one in the hour before, exists', async () => {
    for (const [text, dueAt] of [['Anything', '2026-11-09T10:20:00.000Z'], ['Project kickoff with Alex', '2026-11-09T10:15:00.000Z'], ['Project kickoff call', '2026-11-09T10:00:00.000Z']]) {
      const t = setup([])
      await calendarWatch(t.d, NOW)
      addReminder(t.store.db, { text, side: 'life', lane: null, kind: 'ping', dueAt, repeat: null, createdAt: NOW })
      t.set([KICKOFF])
      await calendarWatch(t.d, '2026-11-09T09:30:00.000Z')
      expect(t.said).toHaveLength(1)
      expect(t.reminders()).toHaveLength(1)
    }
    // one shared word, a different minute: not a duplicate
    const t = setup([])
    await calendarWatch(t.d, NOW)
    addReminder(t.store.db, { text: 'Kickoff', side: 'life', lane: null, kind: 'ping', dueAt: '2026-11-09T10:30:00.000Z', repeat: null, createdAt: NOW })
    t.set([KICKOFF])
    await calendarWatch(t.d, '2026-11-09T09:30:00.000Z')
    expect(t.reminders()).toHaveLength(2)
  })

  it('no reminder when its time has already passed', async () => {
    const t = setup([])
    await calendarWatch(t.d, NOW)
    t.set([ev('k2', 'Quick call', '2026-11-09T09:25:00Z', '2026-11-09T09:55:00Z')])
    await calendarWatch(t.d, '2026-11-09T09:30:00.000Z')
    expect(t.said).toHaveLength(1)
    expect(t.reminders()).toEqual([])
  })

  it('forgets an event once the diary stops returning it (it ended)', async () => {
    const t = setup([ev('old', 'Old', '2026-11-09T08:00:00Z', '2026-11-09T09:00:00Z'), KICKOFF])
    await calendarWatch(t.d, '2026-11-09T07:30:00.000Z')
    t.set([KICKOFF]) // the API only returns events that end after timeMin
    await calendarWatch(t.d, NOW)
    expect(Object.keys(JSON.parse(t.store.getSetting('cal_seen', '')))).toEqual(['k1'])
  })
})

describe('calendarTick', () => {
  it('runs every 10 minutes, 07:00-22:00 London only', async () => {
    const t = setup([])
    let reads = 0
    const d = { ...t.d, events: async () => { reads++; return [] as CalEvent[] } }
    await calendarTick(d, '2026-11-09T06:30:00.000Z') // 06:30
    await calendarTick(d, '2026-11-09T22:00:00.000Z') // 22:00
    expect(reads).toBe(0)
    await calendarTick(d, '2026-11-09T07:00:00.000Z')
    await calendarTick(d, '2026-11-09T07:05:00.000Z')
    expect(reads).toBe(1)
    await calendarTick(d, '2026-11-09T07:10:00.000Z')
    expect(reads).toBe(2)
  })
  it('a running or multi-day event is not announced again after it starts', async () => {
    const t = setup([])
    await calendarWatch(t.d, '2026-11-09T07:30:00.000Z')
    const trip = ev('h1', 'Holiday', '2026-11-09', '2026-11-12', true), meet = ev('m1', 'Workshop', '2026-11-09T08:00:00Z', '2026-11-09T12:00:00Z')
    t.set([trip, meet])
    await calendarWatch(t.d, '2026-11-09T07:40:00.000Z')
    await calendarWatch(t.d, '2026-11-09T09:00:00.000Z')
    await calendarWatch(t.d, '2026-11-10T09:20:00.000Z')
    await calendarWatch(t.d, '2026-11-10T09:30:00.000Z')
    expect(t.said).toHaveLength(2)
    t.set([])
    await calendarWatch(t.d, '2026-11-12T09:00:00.000Z')
    expect(JSON.parse(t.store.getSetting('cal_seen', ''))).toEqual({})
  })
})
