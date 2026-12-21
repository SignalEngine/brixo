import { describe, it, expect, vi } from 'vitest'
import { clashAt, createEventsBetween, freeSlots, type CalEvent } from '../src/calendar.js'
import { createClaudeCliAi, normalizeMeeting } from '../src/ai.js'

// 2026-11-09 is GMT (London = UTC).
const ev = (id: string, title: string, start: string, end: string, allDay = false): CalEvent => ({ id, title, start, end, allDay })
const D = '2026-11-09'

describe('freeSlots', () => {
  it('lists gaps of 30+ minutes between 09:00 and 18:00', () => {
    const events = [ev('1', 'Standup', `${D}T10:30:00Z`, `${D}T11:30:00Z`), ev('2', 'Lunch', `${D}T12:00:00Z`, `${D}T12:20:00Z`)]
    expect(freeSlots(events, D)).toEqual(['09:00–10:30', '11:30–12:00', '12:20–18:00'])
  })
  it('a gap under 30 minutes is not listed; an empty day is the whole window', () => {
    expect(freeSlots([ev('1', 'A', `${D}T09:20:00Z`, `${D}T17:45:00Z`)], D)).toEqual([])
    expect(freeSlots([], D)).toEqual(['09:00–18:00'])
  })
  it('all-day events do not block; events on other days are ignored; overlaps merge', () => {
    const events = [ev('1', 'Holiday', D, '2026-11-10', true), ev('2', 'Other day', '2026-11-10T10:00:00Z', '2026-11-10T11:00:00Z'), ev('3', 'A', `${D}T10:00:00Z`, `${D}T12:00:00Z`), ev('4', 'B', `${D}T11:00:00Z`, `${D}T13:00:00Z`)]
    expect(freeSlots(events, D)).toEqual(['09:00–10:00', '13:00–18:00'])
  })
  it('reads London time in summer (BST)', () => {
    expect(freeSlots([ev('1', 'A', '2026-07-01T09:00:00Z', '2026-07-01T10:00:00Z')], '2026-07-01')).toEqual(['09:00–10:00', '11:00–18:00'])
  })
})

describe('clashAt', () => {
  const events = [ev('1', 'Northwind call', `${D}T10:00:00Z`, `${D}T11:00:00Z`), ev('2', 'Holiday', D, '2026-11-10', true)]
  it('finds the overlapping timed event and its start', () => {
    expect(clashAt(events, D, '10:30', 60)).toEqual({ title: 'Northwind call', time: '10:00' })
    expect(clashAt(events, D, '09:30', 60)).toEqual({ title: 'Northwind call', time: '10:00' })
  })
  it('back-to-back is not a clash; all-day never clashes', () => {
    expect(clashAt(events, D, '11:00', 60)).toBeNull()
    expect(clashAt(events, D, '09:00', 60)).toBeNull()
    expect(clashAt([events[1]], D, '10:00', 60)).toBeNull()
  })
})

describe('createEventsBetween', () => {
  const mk = (res: unknown, hasScope = true) => {
    const f = vi.fn(async () => res as Response)
    return { f, get: createEventsBetween({ token: async () => 'tok', hasScope: () => hasScope, fetch: f as never }) }
  }
  it('maps timed and all-day events, drops cancelled ones, clips the title', async () => {
    const items = [
      { id: 'a', summary: 'x'.repeat(200), start: { dateTime: `${D}T10:30:00Z` }, end: { dateTime: `${D}T11:30:00Z` } },
      { id: 'b', summary: 'Day off', start: { date: D }, end: { date: '2026-11-10' } },
      { id: 'c', status: 'cancelled', summary: 'Gone', start: { dateTime: `${D}T10:30:00Z` }, end: { dateTime: `${D}T11:30:00Z` } },
    ]
    const r = await mk(new Response(JSON.stringify({ items }))).get('2026-11-09T00:00:00Z', '2026-11-16T00:00:00Z')
    expect(r!.map((e) => [e.id, e.allDay, e.title.length])).toEqual([['a', false, 80], ['b', true, 7]])
  })
  it('null on no scope (no request), HTTP error or a throw', async () => {
    const a = mk(new Response('{}'), false)
    expect(await a.get('a', 'b')).toBeNull()
    expect(a.f).not.toHaveBeenCalled()
    expect(await mk(new Response('no', { status: 500 })).get('a', 'b')).toBeNull()
    const f = createEventsBetween({ token: async () => 'tok', hasScope: () => true, fetch: (async () => { throw new Error('net') }) as never })
    expect(await f('a', 'b')).toBeNull()
  })
})

describe('normalizeMeeting / mailMeeting', () => {
  const ok = { meeting: true, title: 'Project kickoff', date: '2026-11-09', time: '10:30', minutes: 45 }
  it('keeps a good meeting', () => expect(normalizeMeeting(ok)).toEqual({ title: 'Project kickoff', date: '2026-11-09', time: '10:30', minutes: 45 }))
  it('rejects not-a-meeting, bad or missing dates', () => {
    expect(normalizeMeeting({ ...ok, meeting: false })).toBeNull()
    for (const date of ['2026-02-30', '09/11/2026', '', null, 5]) expect(normalizeMeeting({ ...ok, date })).toBeNull()
    expect(normalizeMeeting(null)).toBeNull()
  })
  it('a bad time becomes date-only; a bad length is dropped; the title is one line of at most 80', () => {
    expect(normalizeMeeting({ ...ok, time: '25:99' })).toEqual({ title: 'Project kickoff', date: '2026-11-09', time: null, minutes: null })
    expect(normalizeMeeting({ ...ok, minutes: 0 })!.minutes).toBeNull()
    expect(normalizeMeeting({ ...ok, minutes: 20000 })!.minutes).toBeNull()
    const t = normalizeMeeting({ ...ok, title: `A\n${'b'.repeat(200)}` })!.title
    expect(t).toHaveLength(80)
    expect(t).not.toContain('\n')
  })
  it('the claude call has no tools and sends only subject, clipped body and now', async () => {
    let args: string[] = [], prompt = ''
    const ai = createClaudeCliAi(async (a, p) => { args = a; prompt = p; return JSON.stringify({ type: 'result', structured_output: ok }) })
    expect(await ai.mailMeeting({ subject: 'Kickoff', body: 'y'.repeat(9000), now: 'Mon 9 Nov 09:17' })).toMatchObject({ title: 'Project kickoff' })
    expect(args.slice(args.indexOf('--tools'), args.indexOf('--tools') + 2)).toEqual(['--tools', ''])
    expect(JSON.parse(prompt).body).toHaveLength(3000)
  })
})
