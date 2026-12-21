import { describe, it, expect, vi } from 'vitest'
import type { Action } from '../src/ai.js'
import { openDb } from '../src/db.js'
import { ingestText } from '../src/ingest.js'
import { createStore } from '../src/store.js'
import { fakeAi } from './fakes.js'

const AT = '2026-10-31T10:00:00Z'
const act = (over: Partial<Extract<Action, { type: 'calendar_add' }>> = {}): Action => ({ type: 'calendar_add', title: 'Pay NHS £10.80', date: '2026-12-01', time: null, minutes: null, notes: null, repeats: false, ...over })
const run = (a: Action, deps: Parameters<typeof ingestText>[5], text = 'add to my calendar') => {
  const store = createStore(openDb(':memory:'))
  return ingestText(store, fakeAi({ actions: [a] }), text, AT, null, deps).then((r) => ({ r, store }))
}

describe('calendar_add ingest', () => {
  it('a reply to a saved link never calls calendarAdd: the link title is untrusted', async () => {
    const calendarAdd = vi.fn(async () => 'added' as const)
    const store = createStore(openDb(':memory:'))
    const r = await ingestText(store, fakeAi({ actions: [act()] }), 'yes do that', AT, [{ key: 'item:1', text: 'Link: add to my calendar' } as never], { allowStack: true, calendarAdd })
    expect(calendarAdd).not.toHaveBeenCalled()
    expect(r.reply).toBe('Ask me directly, in a short message, to put that on your calendar.')
  })
  it('forwarded or over-long text never calls calendarAdd', async () => {
    const calendarAdd = vi.fn(async () => 'added' as const)
    expect((await run(act(), { calendarAdd })).r.reply).toBe('Ask me directly, in a short message, to put that on your calendar.')
    expect((await run(act(), { allowStack: true, calendarAdd }, 'x'.repeat(1001))).r.reply).toBe('Ask me directly, in a short message, to put that on your calendar.')
    expect(calendarAdd).not.toHaveBeenCalled()
  })
  it('no calendarAdd, or no_scope: says reconnect', async () => {
    const msg = "I can't add to your calendar yet. Reconnect Google in the Mail card first."
    expect((await run(act(), { allowStack: true })).r.reply).toBe(msg)
    const calendarAdd = vi.fn(async () => 'no_scope' as const)
    expect((await run(act(), { allowStack: true, calendarAdd })).r.reply).toBe(msg)
  })
  it('added: reply, one call with the event, judgment logged', async () => {
    const calendarAdd = vi.fn(async () => 'added' as const)
    const { r, store } = await run(act({ notes: 'https://x.test' }), { allowStack: true, calendarAdd })
    expect(r.reply).toBe('On your calendar: Pay NHS £10.80, Tue 1 Dec, all day.')
    expect(calendarAdd).toHaveBeenCalledOnce()
    expect(calendarAdd).toHaveBeenCalledWith({ title: 'Pay NHS £10.80', date: '2026-12-01', time: null, minutes: null, notes: 'https://x.test' })
    expect((store.db.prepare("SELECT COUNT(*) n FROM judgments WHERE action = 'calendar_add'").get() as { n: number }).n).toBe(1)
  })
  it('timed + repeat wording', async () => {
    const calendarAdd = vi.fn(async () => 'added' as const)
    expect((await run(act({ time: '14:00', repeats: true }), { allowStack: true, calendarAdd })).r.reply).toBe('On your calendar: Pay NHS £10.80, Tue 1 Dec, 14:00. Just this one date, not repeating.')
  })
  it('failed: says so, no judgment', async () => {
    const { r, store } = await run(act(), { allowStack: true, calendarAdd: async () => 'failed' })
    expect(r.reply).toBe("Couldn't add that to your calendar.")
    expect((store.db.prepare("SELECT COUNT(*) n FROM judgments WHERE action = 'calendar_add'").get() as { n: number }).n).toBe(0)
  })
  it('voice: question has no yes; no never calls; yes calls once', async () => {
    const calendarAdd = vi.fn(async () => 'added' as const)
    const asked: string[] = []
    const no = await run(act({ time: '14:00' }), { allowStack: true, calendarAdd, confirmStack: async (q) => { asked.push(q); return false } })
    expect(no.r.reply).toBe('Okay, left that.')
    expect(calendarAdd).not.toHaveBeenCalled()
    await run(act(), { allowStack: true, calendarAdd, confirmStack: async (q) => { asked.push(q); return true } })
    expect(calendarAdd).toHaveBeenCalledOnce()
    expect(asked[0]).toBe('Add to your calendar: Pay NHS £10.80, Tue 1 Dec, 14:00?')
    for (const q of asked) expect(q).not.toMatch(/yes/i)
  })
  it('voice: an \'allow\' answer (yes + allow from now on) counts as a plain yes, once', async () => {
    const calendarAdd = vi.fn(async () => 'added' as const)
    await run(act(), { allowStack: true, calendarAdd, confirmStack: async () => 'allow' })
    expect(calendarAdd).toHaveBeenCalledOnce()
  })
})

// ---- move / delete an event Google already has ----
import { createCalendarChange, remind, seedSeen, type CalEvent } from '../src/calendar.js'
import { openReminders } from '../src/reminders.js'
import { ALREADY_DONE, runProposalAsync } from '../src/proposals.js'
import { moveTarget } from '../src/calendarChange.js'
import { addTurn } from '../src/turns.js'

const DENTIST: CalEvent = { id: 'ev/1', title: 'Dentist', start: '2026-11-02T15:00:00Z', end: '2026-11-02T16:00:00Z', allDay: false, attendees: 0 }
const mv = (o: Partial<Extract<Action, { type: 'calendar_move' }>> = {}): Action => ({ type: 'calendar_move', title: 'Dentist', fromDate: null, fromTime: null, date: null, time: '16:00', minutes: null, ...o })
const rm = (o: Partial<Extract<Action, { type: 'calendar_remove' }>> = {}): Action => ({ type: 'calendar_remove', title: 'Dentist', fromDate: null, fromTime: null, ...o })

function setup(events: CalEvent[] | null = [DENTIST], status = 200) {
  const store = createStore(openDb(':memory:'))
  store.setSetting('cal_seen', JSON.stringify(Object.fromEntries((events ?? []).map((e) => [e.id, new Date(e.start).toISOString()]))))
  for (const e of events ?? []) remind(store, e, AT)
  const fetch = vi.fn(async (_u: string, init?: { method?: string; body?: string }) =>
    ({ ok: status < 300, status, json: async () => ({ id: DENTIST.id, start: { dateTime: JSON.parse(init?.body ?? '{}').start?.dateTime } }) }) as Response)
  const calendarChange = createCalendarChange({ token: async () => 'tok', hasScope: () => true, fetch: fetch as never, onMoved: (e) => seedSeen(store, e), onRemoved: (id) => { const s = JSON.parse(store.getSetting('cal_seen', '{}')); delete s[id]; store.setSetting('cal_seen', JSON.stringify(s)) } })
  const calendarEvents = vi.fn(async () => events)
  const deps = { allowStack: true, calendarChange, calendarEvents } as const
  const go = (a: Action, extra: object = {}, text = 'move it') => ingestText(store, fakeAi({ actions: [a] }), text, AT, null, { ...deps, ...extra })
  const due = () => openReminders(store.db).map((r) => r.dueAt.slice(0, 16))
  return { store, fetch, calendarChange, calendarEvents, deps, go, due }
}
const yes = (asked: string[]) => ({ confirmStack: async (q: string) => { asked.push(q); return true } })

describe('calendar_move / calendar_remove ingest', () => {
  it('talk, one match: confirm names the EVENT, PATCHes it, moves the reminder, seeds cal_seen', async () => {
    const t = setup()
    expect(t.due()).toEqual(['2026-11-02T14:50'])
    const asked: string[] = []
    const r = await t.go(mv({ title: 'dent' }), yes(asked))
    expect(asked).toEqual(['Move "Dentist" from Mon 2 Nov 15:00 to Mon 2 Nov 16:00?'])
    expect(t.fetch).toHaveBeenCalledOnce()
    const [url, init] = t.fetch.mock.calls[0] as [string, { method: string; body: string }]
    expect(url).toBe('https://www.googleapis.com/calendar/v3/calendars/primary/events/ev%2F1?sendUpdates=all')
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(init.body)).toEqual({ start: { dateTime: '2026-11-02T16:00:00.000Z', timeZone: 'Europe/London', date: null }, end: { dateTime: '2026-11-02T17:00:00.000Z', timeZone: 'Europe/London', date: null } })
    expect(r.reply).toBe('Moved: Mon 2 Nov 16:00 Dentist.')
    expect(r.untrusted).toBe(true)
    expect(JSON.parse(t.store.getSetting('cal_seen', '{}'))['ev/1']).toBe('2026-11-02T16:00:00.000Z')
    expect(t.due()).toEqual(['2026-11-02T15:50'])
    expect((t.store.db.prepare("SELECT COUNT(*) n FROM judgments WHERE action = 'calendar_move'").get() as { n: number }).n).toBe(1)
  })
  it('a different day keeps the time; length can change', async () => {
    const t = setup()
    const asked: string[] = []
    await t.go(mv({ date: '2026-11-04', time: null, minutes: 30 }), yes(asked))
    expect(asked[0]).toBe('Move "Dentist" from Mon 2 Nov 15:00 to Wed 4 Nov 15:00?')
    expect(JSON.parse((t.fetch.mock.calls[0] as unknown as [string, { body: string }])[1].body).end.dateTime).toBe('2026-11-04T15:30:00.000Z')
  })
  it('shows the event title, not the model words; guests and series are said', async () => {
    const t = setup([{ ...DENTIST, title: 'Weekly sync Sam/Robin', attendees: 2, recurring: true }])
    const asked: string[] = []
    const r = await t.go(mv({ title: 'sam robin' }), yes(asked))
    expect(asked[0]).toBe('Move "Weekly sync Sam/Robin" from Mon 2 Nov 15:00 to Mon 2 Nov 16:00? Guests get Google\'s update email. Just this one, not the series.')
    expect(r.reply).toBe('Moved: Mon 2 Nov 16:00 Weekly sync Sam/Robin. Just this one, not the series.')
  })
  it('already there: no confirm, no PATCH', async () => {
    const t = setup()
    const asked: string[] = []
    const r = await t.go(mv({ time: '15:00' }), yes(asked))
    expect(r.reply).toBe("It's already at Mon 2 Nov 15:00.")
    expect(asked).toEqual([])
    expect(t.fetch).not.toHaveBeenCalled()
  })
  it('a clash is added to the confirm', async () => {
    const t = setup([DENTIST, { id: 'x', title: 'Gym', start: '2026-11-02T16:30:00Z', end: '2026-11-02T17:30:00Z', allDay: false }])
    const asked: string[] = []
    await t.go(mv(), yes(asked))
    expect(asked[0]).toBe('Move "Dentist" from Mon 2 Nov 15:00 to Mon 2 Nov 16:00? Clashes with Gym at 16:30.')
  })
  it('2 matches on talk: lists them, changes nothing', async () => {
    const t = setup([DENTIST, { ...DENTIST, id: 'ev2', title: 'Dentist follow-up', start: '2026-11-05T09:00:00Z', end: '2026-11-05T10:00:00Z' }])
    const asked: string[] = []
    const r = await t.go(mv(), yes(asked))
    expect(r.reply).toBe('Which one? Mon 2 Nov 15:00 Dentist; Thu 5 Nov 09:00 Dentist follow-up. Say the day and time.')
    expect(asked).toEqual([])
    expect(t.fetch).not.toHaveBeenCalled()
  })
  it('a start time he gave picks between two on one day', async () => {
    const t = setup([DENTIST, { ...DENTIST, id: 'ev2', start: '2026-11-02T09:00:00Z', end: '2026-11-02T10:00:00Z' }])
    const asked: string[] = []
    await t.go(mv({ fromTime: '09:00', time: '11:00' }), yes(asked))
    expect(asked[0]).toBe('Move "Dentist" from Mon 2 Nov 09:00 to Mon 2 Nov 11:00?')
  })
  it('4+ matches: first 3 and a count', async () => {
    const many = [1, 2, 3, 4, 5].map((i) => ({ ...DENTIST, id: `e${i}`, start: `2026-11-0${i}T09:00:00Z`, end: `2026-11-0${i}T10:00:00Z` }))
    const r = await setup(many).go(mv())
    expect(r.reply).toMatch(/and 2 more$/)
  })
  it('app / Telegram, 2 matches: one key per candidate, label day · title clipped to 60; tapping one gives the confirm key', async () => {
    const long = 'Dentist ' + 'x'.repeat(80)
    const t = setup([{ ...DENTIST, title: long }, { ...DENTIST, id: 'ev2', start: '2026-11-05T09:00:00Z', end: '2026-11-05T10:00:00Z' }])
    const r = await t.go(mv({ time: '16:00' }), {}, 'move dentist')
    expect(r.proposals).toHaveLength(2)
    expect(r.proposals![0].label.length).toBeLessThanOrEqual(60)
    expect(r.proposals![1].label).toBe('Thu 5 Nov 09:00 · Dentist')
    expect(t.fetch).not.toHaveBeenCalled()
    const tap = await runProposalAsync(t.store, r.proposals![1].id, AT, undefined, { change: t.calendarChange, events: t.calendarEvents })
    expect(t.fetch).not.toHaveBeenCalled() // a pick only leads to the confirm
    expect(tap).toMatchObject({ status: 'ok', reply: 'Move "Dentist" from Thu 5 Nov 09:00 to Thu 5 Nov 16:00?' })
    expect((tap as { proposals: { label: string }[] }).proposals[0].label).toBe('Move to Thu 5 Nov 16:00')
    expect((await runProposalAsync(t.store, r.proposals![0].id, AT, undefined, { change: t.calendarChange }))).toMatchObject({ status: 'done' }) // the pick closed its sibling
  })
  it('app / Telegram, 1 match: confirm sentence + key, no PATCH until the key; a second tap is ALREADY_DONE', async () => {
    const t = setup()
    const r = await t.go(mv(), {}, 'move dentist to 4')
    expect(r.reply).toBe('Move "Dentist" from Mon 2 Nov 15:00 to Mon 2 Nov 16:00?')
    expect(r.proposals!.map((p) => p.label)).toEqual(['Move to Mon 2 Nov 16:00'])
    expect(r.untrusted).toBe(true)
    expect(t.fetch).not.toHaveBeenCalled()
    const run = () => runProposalAsync(t.store, r.proposals![0].id, AT, undefined, { change: t.calendarChange, events: t.calendarEvents })
    expect(await run()).toMatchObject({ status: 'ok', reply: 'Moved: Mon 2 Nov 16:00 Dentist.' })
    expect(t.fetch).toHaveBeenCalledOnce()
    expect(t.due()).toEqual(['2026-11-02T15:50'])
    expect(await run()).toEqual({ status: 'done', reply: ALREADY_DONE })
    expect(t.fetch).toHaveBeenCalledOnce()
  })
  it('a failed key tap leaves the key usable', async () => {
    const t = setup(null, 500)
    const r = await t.go(mv(), {}, 'move dentist')
    expect(r.reply).toBe("Couldn't reach your calendar. Nothing changed. Try again in a minute.") // events null: nothing to move
    const t2 = setup([DENTIST], 500)
    const r2 = await t2.go(mv(), {}, 'move dentist')
    const tap = await runProposalAsync(t2.store, r2.proposals![0].id, AT, undefined, { change: t2.calendarChange })
    expect(tap).toEqual({ status: 'failed', reply: "Couldn't reach your calendar. Nothing changed. Try again in a minute." })
    t2.fetch.mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({}) }) as Response)
    expect(await runProposalAsync(t2.store, r2.proposals![0].id, AT, undefined, { change: t2.calendarChange })).toMatchObject({ status: 'ok' })
  })
  it('404 on the PATCH: the event has already gone', async () => {
    const t = setup([DENTIST], 404)
    expect((await t.go(mv(), yes([]))).reply).toBe('That event has already gone.')
    expect(t.due()).toEqual(['2026-11-02T14:50']) // nothing changed
  })
  it('0 matches names the window; with a day it names the day', async () => {
    expect((await setup([]).go(mv({ title: 'zzz' }), yes([]))).reply).toBe('I can\'t find "zzz" in the next 2 weeks. Tell me the day.')
    expect((await setup([]).go(mv({ title: 'zzz', fromDate: '2026-11-03' }), yes([]))).reply).toBe('I can\'t find "zzz" on Tue 3 Nov. Tell me the day.')
  })
  it('confirm declined: nothing is sent', async () => {
    const t = setup()
    const r = await t.go(mv(), { confirmStack: async () => false })
    expect(r.reply).toBe('Okay, left that.')
    expect(t.fetch).not.toHaveBeenCalled()
  })
  it('remove with guests: confirm mentions the cancel email; DELETE; reminder and cal_seen gone', async () => {
    const t = setup([{ ...DENTIST, attendees: 3 }])
    const asked: string[] = []
    const r = await t.go(rm(), yes(asked))
    expect(asked).toEqual(['Delete "Dentist" (Mon 2 Nov 15:00) from your calendar? Guests get Google\'s cancel email.'])
    const [url, init] = t.fetch.mock.calls[0] as [string, { method: string }]
    expect([url, init.method]).toEqual(['https://www.googleapis.com/calendar/v3/calendars/primary/events/ev%2F1?sendUpdates=all', 'DELETE'])
    expect(r.reply).toBe('Deleted from your calendar: Mon 2 Nov 15:00 Dentist.')
    expect(t.due()).toEqual([])
    expect(JSON.parse(t.store.getSetting('cal_seen', '{}'))).toEqual({})
    expect((t.store.db.prepare("SELECT COUNT(*) n FROM judgments WHERE action = 'calendar_remove'").get() as { n: number }).n).toBe(1)
  })
  it('app delete: key "Delete it", nothing until tapped', async () => {
    const t = setup()
    const r = await t.go(rm(), {}, 'delete the dentist')
    expect(r.proposals!.map((p) => p.label)).toEqual(['Delete it'])
    expect(t.fetch).not.toHaveBeenCalled()
  })
  it('no allowStack: denied, nothing read or sent; no calendarChange: reconnect', async () => {
    const t = setup()
    expect((await ingestText(t.store, fakeAi({ actions: [mv()] }), 'move it', AT, null, { calendarChange: t.calendarChange, calendarEvents: t.calendarEvents })).reply).toBe('Ask me directly, in a short message, to change your calendar.')
    expect(t.calendarEvents).not.toHaveBeenCalled()
    expect((await t.go(mv(), { calendarChange: undefined })).reply).toBe("I can't change your calendar yet. Reconnect Google in the Mail card first.")
  })
})

describe('calendar change: review fixes', () => {
  it('a typed "yes" that runs a calendar change stores its reply as untrusted (it quotes the event title)', async () => {
    const t = setup()
    const asked = await t.go(mv(), {}, 'move dentist to 4')
    addTurn(t.store.db, { at: AT, source: 'app', who: 'lily', text: asked.reply, keys: asked.proposals!.map((p) => ({ text: p.label, data: `p:${p.id}` })) })
    const r = await ingestText(t.store, fakeAi({ actions: [] }), 'yes', AT, null, t.deps)
    expect(r.reply).toBe('Moved: Mon 2 Nov 16:00 Dentist.')
    expect(r.untrusted).toBe(true)
  })
  it('a move across the October clock change keeps its length (instant + minutes)', () => {
    const to = moveTarget(DENTIST, { kind: 'move', date: '2026-10-25', time: '00:30', minutes: 60 })
    expect(Date.parse(to.end) - Date.parse(to.start)).toBe(60 * 60_000)
  })
  it('an all-day event moved to a time becomes a 60-minute timed event', () => {
    expect(moveTarget({ ...DENTIST, allDay: true, start: '2026-11-02', end: '2026-11-03' }, { kind: 'move', date: null, time: '15:00', minutes: null })).toEqual({ start: '2026-11-02T15:00:00.000Z', end: '2026-11-02T16:00:00.000Z', allDay: false })
  })
})
