import { describe, it, expect, vi } from 'vitest'
import { TALK_PROMPT } from '../src/ai.js'
import { calendarAddFor, createCalendarAdd, createCalendarChange, CALENDAR_WRITE_SCOPE } from '../src/calendar.js'

const ok = (good = true) => vi.fn(async (_u: string, _i?: unknown) => ({ ok: good, status: good ? 200 : 403 }) as Response)
const add = (f: unknown, hasScope = true) => createCalendarAdd({ token: async () => 'tok', hasScope: () => hasScope, fetch: f as any })
const sent = (f: ReturnType<typeof ok>) => {
  const [url, init] = f.mock.calls[0] as [string, { method: string; headers: Record<string, string>; body: string }]
  return { url, init, body: JSON.parse(init.body) }
}

describe('calendar add', () => {
  it('all-day: end is the next day, with month and year rollover', async () => {
    for (const [d, next] of [['2026-12-01', '2026-12-02'], ['2026-10-31', '2026-11-01'], ['2026-12-31', '2027-01-01'], ['2028-02-28', '2028-02-29']]) {
      const f = ok()
      expect(await add(f)({ title: 'Pay NHS', date: d, time: null, minutes: null, notes: null })).toBe('added')
      const { body } = sent(f)
      expect(body.start).toEqual({ date: d })
      expect(body.end).toEqual({ date: next })
      expect(body.description).toBeUndefined()
    }
  })
  it('timed: local London times, default 60 min, custom length, notes as description', async () => {
    const f = ok()
    await add(f)({ title: 'Dentist', date: '2026-11-06', time: '14:00', minutes: null, notes: 'https://x.test/a' })
    const s = sent(f)
    expect(s.url).toBe('https://www.googleapis.com/calendar/v3/calendars/primary/events')
    expect(s.init.method).toBe('POST')
    expect(s.init.headers.authorization).toBe('Bearer tok')
    expect(s.body).toEqual({ summary: 'Dentist', description: 'https://x.test/a', start: { dateTime: '2026-11-06T14:00:00', timeZone: 'Europe/London' }, end: { dateTime: '2026-11-06T15:00:00', timeZone: 'Europe/London' } })
    const g = ok()
    await add(g)({ title: 'Late', date: '2026-12-31', time: '23:30', minutes: 90, notes: null })
    expect(sent(g).body.end).toEqual({ dateTime: '2027-01-01T01:00:00', timeZone: 'Europe/London' })
  })
  it('no scope makes no request', async () => {
    const f = ok()
    expect(await add(f, false)({ title: 'x', date: '2026-12-01', time: null, minutes: null, notes: null })).toBe('no_scope')
    expect(f).not.toHaveBeenCalled()
  })
  it('a 403 or a throw is failed, and the log carries no event text or token', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const ev = { title: 'SECRET-TITLE', date: '2026-12-01', time: null, minutes: null, notes: null }
    expect(await add(ok(false))(ev)).toBe('failed')
    expect(await add(vi.fn(async () => { throw new Error('boom tok SECRET-TITLE') }))(ev)).toBe('failed')
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/SECRET-TITLE|tok/)
    log.mockRestore()
  })
})

describe('wiring', () => {
  const mailWith = (scopes: string, status = 'ok') => ({ status: () => status, scopes: () => scopes, token: async () => 'tok' }) as any
  it('no mail: undefined. Read-only grant: no_scope with no request. calendar.events: posts', async () => {
    expect(calendarAddFor(null)).toBeUndefined()
    const ev = { title: 'x', date: '2026-12-01', time: null, minutes: null, notes: null }
    const f = vi.fn(async () => ({ ok: true, status: 200 }) as Response)
    vi.stubGlobal('fetch', f)
    expect(await calendarAddFor(mailWith('https://www.googleapis.com/auth/calendar.readonly'))!(ev)).toBe('no_scope')
    expect(await calendarAddFor(mailWith(CALENDAR_WRITE_SCOPE, 'reauth'))!(ev)).toBe('no_scope')
    expect(f).not.toHaveBeenCalled()
    expect(await calendarAddFor(mailWith(CALENDAR_WRITE_SCOPE))!(ev)).toBe('added')
    expect(f).toHaveBeenCalledOnce()
    vi.unstubAllGlobals()
  })
  it('Lily sends calendar requests to ACT and never claims she cannot', () => {
    const act = TALK_PROMPT.split('\n').find((l) => l.startsWith('ACT on its own'))!
    expect(act).toMatch(/calendar/)
    expect(TALK_PROMPT).not.toMatch(/can't|cannot/i)
  })
})

describe('calendar change', () => {
  const E = { id: 'a b/1', title: 'Dentist', start: '2026-11-02T15:00:00Z', end: '2026-11-02T16:00:00Z', allDay: false }
  const res = (status: number, json: unknown = {}) => vi.fn(async (_u: string, _i?: unknown) => ({ ok: status < 300, status, json: async () => json }) as Response)
  const change = (f: unknown, hasScope = true, extra: object = {}) => createCalendarChange({ token: async () => 'tok', hasScope: () => hasScope, fetch: f as any, ...extra })
  const call = (f: ReturnType<typeof res>) => f.mock.calls[0] as unknown as [string, { method: string; headers: Record<string, string>; body?: string }]
  it('move timed: PATCH to the encoded id, sendUpdates=all, body only start and end; onMoved gets the API start', async () => {
    const f = res(200, { id: 'a b/1', start: { dateTime: '2026-11-02T16:00:00Z' } }), onMoved = vi.fn()
    expect(await change(f, true, { onMoved }).move(E, { start: '2026-11-02T16:00:00.000Z', end: '2026-11-02T17:00:00.000Z', allDay: false })).toBe('done')
    const [url, init] = call(f)
    expect(url).toBe('https://www.googleapis.com/calendar/v3/calendars/primary/events/a%20b%2F1?sendUpdates=all')
    expect(init.method).toBe('PATCH')
    expect(init.headers.authorization).toBe('Bearer tok')
    expect(JSON.parse(init.body!)).toEqual({ start: { dateTime: '2026-11-02T16:00:00.000Z', timeZone: 'Europe/London', date: null }, end: { dateTime: '2026-11-02T17:00:00.000Z', timeZone: 'Europe/London', date: null } })
    expect(onMoved).toHaveBeenCalledWith({ id: 'a b/1', start: '2026-11-02T16:00:00Z' })
  })
  it('move all-day: date fields, exclusive end', async () => {
    const f = res(200)
    await change(f).move({ ...E, allDay: true, start: '2026-11-02', end: '2026-11-03' }, { start: '2026-11-04', end: '2026-11-05', allDay: true })
    expect(JSON.parse(call(f)[1].body!)).toEqual({ start: { date: '2026-11-04', dateTime: null }, end: { date: '2026-11-05', dateTime: null } })
  })
  it('remove: DELETE with sendUpdates=all; 204 and 410 are done and call onRemoved; 500 fails', async () => {
    const onRemoved = vi.fn()
    for (const status of [204, 404, 410]) {
      const f = res(status)
      expect(await change(f, true, { onRemoved }).remove(E)).toBe('done')
      expect(call(f)[0]).toBe('https://www.googleapis.com/calendar/v3/calendars/primary/events/a%20b%2F1?sendUpdates=all')
      expect(call(f)[1].method).toBe('DELETE')
    }
    expect(onRemoved).toHaveBeenCalledTimes(3)
    const bad = res(500), nope = vi.fn()
    expect(await change(bad, true, { onRemoved: nope }).remove(E)).toBe('failed')
    expect(nope).not.toHaveBeenCalled()
  })
  it('move: 500 fails, 404 and 410 are gone; none of it logs the title or token', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const to = { start: '2026-11-02T16:00:00.000Z', end: '2026-11-02T17:00:00.000Z', allDay: false }
    expect(await change(res(500)).move(E, to)).toBe('failed')
    expect(await change(res(404)).move(E, to)).toBe('gone')
    expect(await change(res(410)).move(E, to)).toBe('gone')
    expect(await change(vi.fn(async () => { throw new Error('Dentist tok') })).move(E, to)).toBe('failed')
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/Dentist|tok/)
    log.mockRestore()
  })
  it('no scope: no_scope and no fetch', async () => {
    const f = res(200)
    expect(await change(f, false).move(E, { start: '2026-11-02', end: '2026-11-03', allDay: true })).toBe('no_scope')
    expect(await change(f, false).remove(E)).toBe('no_scope')
    expect(f).not.toHaveBeenCalled()
  })
})
