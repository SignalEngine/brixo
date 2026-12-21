import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { createMail } from '../src/mail/index.js'
import { CALENDAR_WRITE_SCOPE } from '../src/calendar.js'
import { answers, fakeGoogle, fakeJev, gmailMsg } from './mail-fakes.js'
import { fakeAi } from './fakes.js'
import { chatTurns } from '../src/turns.js'
import { httpBot, ok } from './bot-http.js'
import type { Meeting } from '../src/ai.js'
import { openReminders } from '../src/reminders.js'

// Contact-shaped: a watched sender (Northwind) proposing a kickoff, 2026-11-09 (GMT) 10:30.
const NOW = '2026-11-09T09:20:00.000Z'
const CONTACT = 'Alex Brooks <alexbrooks@northwind.example>'
const MSG = gmailMsg({ id: '0a0249', from: CONTACT, subject: 'Project kickoff', internalDate: Date.parse('2026-11-09T09:17:00Z'), plain: 'Can we do a kickoff call on Monday at 10:30?' })
const MEETING: Meeting = { title: 'Project kickoff', date: '2026-11-09', time: '10:30', minutes: 60 }
const cal = (items: object[] | 'fail') => ({ items: items === 'fail' ? undefined : items, fail: items === 'fail' })
const event = (id: string, summary: string, from: string, to: string) => ({ id, summary, start: { dateTime: `2026-11-09T${from}:00Z` }, end: { dateTime: `2026-11-09T${to}:00Z` } })

function setup(o: { msg?: ReturnType<typeof gmailMsg>; push?: (text: string, keys?: { text: string; data: string }[]) => Promise<unknown>; meeting?: Meeting | null | 'throw'; calendar?: ReturnType<typeof cal>; scopes?: string } = {}) {
  const msg = o.msg ?? MSG
  const g = fakeGoogle({ messages: { [msg.id]: msg } })
  const calls: { method: string; url: string; body: any }[] = []
  const calendar = o.calendar ?? cal([])
  const fetch = (async (input: any, init: any = {}) => {
    const url = String(input)
    if (!url.includes('/calendar/v3/')) return g.fetch(input, init)
    calls.push({ method: init.method ?? 'GET', url, body: init.body ? JSON.parse(init.body) : null })
    if ((init.method ?? 'GET') === 'POST') return new Response(JSON.stringify({ id: 'newev', start: JSON.parse(init.body).start }), { status: 200 })
    return calendar.fail ? new Response('no', { status: 500 }) : new Response(JSON.stringify({ items: calendar.items }), { status: 200 })
  }) as typeof globalThis.fetch
  const store = createStore(openDb(':memory:'))
  store.setSetting('gmail_status', 'ok'); store.setSetting('gmail_refresh_token', 'rt'); store.setSetting('mail_since', '2026-11-09T08:00:00.000Z')
  store.setSetting('google_scopes', o.scopes ?? CALENDAR_WRITE_SCOPE)
  store.setSetting('mail_watch', JSON.stringify([{ match: 'northwind.example', label: 'Northwind', at: '2026-11-03T00:00:00.000Z' }])) // the owner's default, set here so both trees run the same
  const sent: { text: string; keys?: { text: string; data: string }[] }[] = []
  const drafts: any[] = []
  const ai = fakeAi({
    mailMeeting: async () => { if (o.meeting === 'throw') throw new Error('claude down'); return o.meeting === undefined ? MEETING : o.meeting },
    draftReply: async (i: any) => { drafts.push(i); return 'Hi Alex' },
  } as never)
  const mail = createMail(store, ai, { clientId: 'c', clientSecret: 's', address: 'owner@example.com', fetch }, fakeJev(() => answers()), async (text, keys) => { sent.push({ text, keys }); await o.push?.(text, keys) })
  return { store, mail, sent, calls, drafts, g }
}
const HEAD = '📧 Northwind: Alex Brooks — Project kickoff'
const OPEN = 'https://mail.google.com/mail/u/0/#inbox/ee0a0249'

describe('meeting ping', () => {
  it('free at that time: what, when, "You\'re free then", and the 4 keys', async () => {
    const t = setup({ calendar: cal([event('e1', 'Dentist', '14:00', '15:00')]) })
    await t.mail.sync(NOW)
    expect(t.sent).toEqual([{ text: `${HEAD}\nProject kickoff · Mon 9 Nov 10:30. You're free then.`, keys: [
      { text: 'Add to calendar', data: 'mt:a:1' }, { text: 'Free times', data: 'mt:f:1' }, { text: 'Draft reply', data: 'mt:d:1' }, { text: 'Open email', data: OPEN },
    ] }])
    expect(t.calls[0].url).toContain('timeMin=2026-11-09T00%3A00%3A00.000Z')
  })

  it('a clash names the event and hides Add to calendar', async () => {
    const t = setup({ calendar: cal([event('e1', 'Standup', '10:00', '11:00')]) })
    await t.mail.sync(NOW)
    expect(t.sent[0].text).toBe(`${HEAD}\nProject kickoff · Mon 9 Nov 10:30. You have Standup at 10:00 then.`)
    expect(t.sent[0].keys!.map((k) => k.text)).toEqual(['Free times', 'Draft reply', 'Open email'])
  })

  it('a date with no time lists the free slots and hides Add to calendar', async () => {
    const t = setup({ meeting: { ...MEETING, time: null, minutes: null }, calendar: cal([event('e1', 'Standup', '10:00', '11:00')]) })
    await t.mail.sync(NOW)
    expect(t.sent[0].text).toBe(`${HEAD}\nProject kickoff · Mon 9 Nov. Free that day: 11:00–18:00.`)
    expect(t.sent[0].keys!.map((k) => k.text)).toEqual(['Free times', 'Draft reply', 'Open email'])
  })

  it('an unreadable diary says nothing about availability; the keys still come', async () => {
    const t = setup({ calendar: cal('fail') })
    await t.mail.sync(NOW)
    expect(t.sent[0].text).toBe(`${HEAD}\nProject kickoff · Mon 9 Nov 10:30.`)
    expect(t.sent[0].keys!.map((k) => k.text)).toEqual(['Add to calendar', 'Free times', 'Draft reply', 'Open email'])
  })

  it.each([['no meeting', null], ['model failure', 'throw']] as const)('%s: the ping is exactly today\'s text, with no keys', async (_n, meeting) => {
    const t = setup({ meeting })
    await t.mail.sync(NOW)
    expect(t.sent).toEqual([{ text: '📧 Northwind replied: Alex Brooks — Project kickoff', keys: undefined }])
    expect(t.calls).toEqual([])
  })

  it('another sender is never asked about meetings', async () => {
    const t = setup()
    t.store.setSetting('mail_watch', '[]')
    await t.mail.sync(NOW)
    expect(t.sent).toEqual([])
    expect(t.calls).toEqual([])
  })
})

describe('meeting invite (2026-11-09 real case: Teams invite, date only in the .ics attachment)', () => {
  const b = (s: string) => Buffer.from(s).toString('base64url')
  const INVITE = gmailMsg({ id: '0a0249', from: CONTACT, subject: 'Project kickoff', internalDate: Date.parse('2026-11-09T09:17:00Z'),
    payload: { mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/plain', body: { data: b('Microsoft Teams meeting\nJoin: https://teams.example/x') } }, { mimeType: 'text/calendar', filename: 'invite.ics', body: { attachmentId: 'a1' } }] } })

  it('finds the invite in the diary by title: time shown, "Already in your calendar", no Add', async () => {
    const t = setup({ msg: INVITE, calendar: cal([event('k1', 'Project kickoff', '10:30', '11:00')]), meeting: null })
    await t.mail.sync(NOW)
    expect(t.sent).toHaveLength(1)
    expect(t.sent[0].text).toBe(`${HEAD}\nProject kickoff · Mon 9 Nov 10:30. Already in your calendar.`)
    expect(t.sent[0].keys).toEqual([{ text: 'Draft reply', data: 'mt:d:1' }, { text: 'Open email', data: OPEN }])
    expect(await t.mail.meetingInstruction(1, NOW)).toBe('accept 10:30 on Mon 9 Nov')
    expect(await t.mail.meetingAdd(1, NOW)).toBe('Already in your calendar.')
  })

  it('an invite not in the diary falls back to reading the body', async () => {
    const t = setup({ msg: INVITE, calendar: cal([]) })
    await t.mail.sync(NOW)
    expect(t.sent[0].keys?.map((k) => k.text)).toEqual(['Add to calendar', 'Free times', 'Draft reply', 'Open email'])
  })
})

describe('meeting keys', () => {
  const synced = async (o: Parameters<typeof setup>[0] = {}) => { const t = setup({ calendar: cal([event('e1', 'Dentist', '14:00', '15:00')]), ...o }); await t.mail.sync(NOW); t.calls.length = 0; return t }

  it('Add writes the event once; a second tap says so and writes nothing', async () => {
    const t = await synced()
    expect(await t.mail.meetingAdd(1, NOW)).toBe('Added to your calendar: Project kickoff, Mon 9 Nov 10:30.')
    const post = t.calls.filter((c) => c.method === 'POST')
    expect(post).toHaveLength(1)
    expect(post[0].body).toMatchObject({ summary: 'Project kickoff', start: { dateTime: '2026-11-09T10:30:00' }, end: { dateTime: '2026-11-09T11:30:00' } })
    expect(await t.mail.meetingAdd(1, NOW)).toBe('Already in your calendar.')
    expect(t.calls.filter((c) => c.method === 'POST')).toHaveLength(1)
  })

  it('two Add taps at once write one event; Add makes the 10-minute reminder', async () => {
    const t = await synced()
    const [a, b] = await Promise.all([t.mail.meetingAdd(1, NOW), t.mail.meetingAdd(1, NOW)])
    expect([a, b].sort()).toEqual(['Added to your calendar: Project kickoff, Mon 9 Nov 10:30.', 'Already in your calendar.'])
    expect(t.calls.filter((c) => c.method === 'POST')).toHaveLength(1)
    expect(openReminders(t.store.db).map((r) => [r.text, r.dueAt])).toEqual([['Project kickoff', '2026-11-09T10:20:00.000Z']])
  })

  it('Add checks the diary again at tap time: a new clash means no write, and a later tap can still add', async () => {
    const t = await synced({ calendar: cal([event('e2', 'Standup', '10:00', '11:00')]) })
    expect(await t.mail.meetingAdd(1, NOW)).toBe('Not added. You have Standup at 10:00 then.')
    expect(t.calls.filter((c) => c.method === 'POST')).toEqual([])
    expect(await t.mail.meetingAdd(1, NOW)).toBe('Not added. You have Standup at 10:00 then.')
  })

  it('free ranges fit the meeting length; an unreadable diary gives the draft no instruction', async () => {
    const t = await synced({ calendar: cal([event('e1', 'A', '09:40', '10:30'), event('e2', 'B', '11:00', '17:00')]) })
    expect(await t.mail.meetingFree(1, NOW)).toBe('Free on Mon 9 Nov: 17:00–18:00.')
    const bad = await synced({ calendar: cal('fail') })
    expect(await bad.mail.meetingInstruction(1, NOW)).toBeUndefined()
  })

  it('Add does not write when it cannot re-read the diary; free times today skip hours already gone', async () => {
    const bad = await synced({ calendar: cal('fail') })
    expect(await bad.mail.meetingAdd(1, NOW)).toBe("Couldn't check your calendar, so I didn't add it. Try again in a minute.")
    expect(bad.calls.filter((c) => c.method === 'POST')).toEqual([])
    const t = await synced({ calendar: cal([]) })
    expect(await t.mail.meetingFree(1, '2026-11-09T13:05:00.000Z')).toBe('Free on Mon 9 Nov: 13:05–18:00.')
    expect(await t.mail.meetingAdd(1, '2026-11-09T13:05:00.000Z')).toBe('Not added. That time has already gone.')
  })

  it('Add without the write scope replies plainly and writes nothing', async () => {
    const t = await synced({ scopes: 'https://www.googleapis.com/auth/calendar.readonly' })
    expect(await t.mail.meetingAdd(1, NOW)).toBe("I can't write to your calendar yet.")
    expect(t.calls.filter((c) => c.method === 'POST')).toEqual([])
  })

  it('Add seeds cal_seen (when the watch already ran) so the watch skips Lily\'s own write', async () => {
    const t = await synced()
    t.store.setSetting('cal_seen', '{}')
    await t.mail.meetingAdd(1, NOW)
    expect(JSON.parse(t.store.getSetting('cal_seen', ''))).toEqual({ newev: '2026-11-09T10:30:00.000Z' })
  })

  it('Free times replies with that day\'s slots; an unreadable diary says so', async () => {
    const t = await synced()
    expect(await t.mail.meetingFree(1, NOW)).toBe('Free on Mon 9 Nov: 09:20–14:00, 15:00–18:00.') // NOW is 09:20: the morning before it is gone
    const bad = await synced({ calendar: cal('fail') })
    expect(await bad.mail.meetingFree(1, NOW)).toBe("Couldn't read your calendar right now.")
    expect(await bad.mail.meetingFree(99, NOW)).toBe('No such meeting.')
  })

  it('Draft reply: "accept" when free, "offer these times" when not', async () => {
    const free = await synced()
    await free.mail.draft(1, await free.mail.meetingInstruction(1, NOW))
    expect(free.drafts[0].instruction).toBe('accept 10:30 on Mon 9 Nov')
    const busy = await synced({ calendar: cal([event('e1', 'Standup', '10:00', '11:00')]) })
    await busy.mail.draft(1, await busy.mail.meetingInstruction(1, NOW))
    expect(busy.drafts[0].instruction).toBe('offer these times on Mon 9 Nov: 11:00–18:00') // 09:20–10:00 is shorter than the 60-minute meeting
  })
})

describe('app parity', () => {
  it('the ping is a normal Lily turn: the stored chat turn carries the same keys the app shows', async () => {
    const b = httpBot(() => ok())
    const t = setup({ calendar: cal([]), push: (text, keys) => b.bot.push(text, keys) })
    await t.mail.sync(NOW)
    const turns = chatTurns(b.store.db)
    expect(turns).toHaveLength(1)
    expect(turns[0]).toMatchObject({ source: 'push', who: 'lily', text: `${HEAD}\nProject kickoff · Mon 9 Nov 10:30. You're free then.`, keys: t.sent[0].keys })
    expect(turns[0].keys!.map((k) => k.data)).toEqual(['mt:a:1', 'mt:f:1', 'mt:d:1', OPEN])
  })
})
