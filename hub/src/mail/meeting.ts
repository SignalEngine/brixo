import { addDays } from '../day.js'
import { londonToUtc } from '../reminders.js'
import { clashAt, freeSlots, londonTime, remind, type CalEvent } from '../calendar.js'
import { localDay } from '../day.js'
import { threadUrl, type MailDeps } from './sync.js'
import type { Mail } from './gmail.js'
import type { Meeting } from '../ai.js'
import { clip } from '../ai.js'
import type { Store } from '../store.js'

type Key = { text: string; data: string }
type Saved = Meeting & { added?: boolean }
const settingKey = (id: number) => `mail_meeting:${id}`
const MINUTES = 60 // length used for the clash check and the new event when the email gives none

export const getMeeting = (store: Store, id: number): Saved | null => {
  const raw = store.getSetting(settingKey(id), '')
  return raw ? JSON.parse(raw) : null
}
const saveMeeting = (store: Store, id: number, m: Saved) => store.setSetting(settingKey(id), JSON.stringify(m))

export const dayLabel = (date: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${date}T00:00:00Z`)).replace(',', '')

const PAST = '\u0000past' // the synthetic busy block for today's hours already gone
const clashLine = (c: { title: string; time: string }) => (c.title === PAST ? 'That time has already gone.' : `You have ${c.title} at ${c.time} then.`)

// null = the diary could not be read. Today, the hours already gone count as busy, so no past time is offered.
async function dayEvents(d: MailDeps, date: string, now: string): Promise<CalEvent[] | null> {
  let ev: CalEvent[] | null
  try { ev = (await d.events?.(londonToUtc(date, '00:00'), londonToUtc(addDays(date, 1), '00:00'))) ?? null } catch { return null }
  return ev && date === localDay(now) ? [...ev, { id: '', title: PAST, start: londonToUtc(date, '00:00'), end: now, allDay: false }] : ev
}

// The line after the meeting's time. Empty when the diary could not be read.
function availability(m: Meeting, events: CalEvent[] | null): { line: string; free: boolean | null } {
  if (!events) return { line: '', free: null }
  if (m.time) {
    const c = clashAt(events, m.date, m.time, m.minutes ?? MINUTES)
    return c ? { line: clashLine(c), free: false } : { line: "You're free then.", free: true }
  }
  const slots = freeSlots(events, m.date, m.minutes ?? MINUTES)
  return { line: slots.length ? `Free that day: ${slots.join(', ')}.` : 'Nothing free that day.', free: null }
}

// The text and keys for a watched sender's mail that proposes a meeting. Never throws; null = no meeting (the caller sends today's text).
export async function meetingPing(d: MailDeps, row: { id: number; thread_id: string }, m: Mail, head: string, nowIso: string, londonNow: string): Promise<{ text: string; keys: Key[] } | null> {
  const inv = m.invite ? await inviteEvent(d, m.subject, nowIso) : null
  if (inv) {
    saveMeeting(d.store, row.id, { ...inv, added: true })
    return { text: `${head}\n${inv.title} · ${dayLabel(inv.date)}${inv.time ? ` ${inv.time}` : ''}. Already in your calendar.`, keys: [{ text: 'Draft reply', data: `mt:d:${row.id}` }, { text: 'Open email', data: threadUrl(row.thread_id) }] }
  }
  if (!d.ai) return null
  let meeting: Meeting | null
  try { meeting = await d.ai.mailMeeting({ subject: m.subject, body: m.body, now: londonNow }) } catch (e) { console.error('mail meeting failed', e instanceof Error ? e.message : e); return null }
  if (!meeting) return null
  saveMeeting(d.store, row.id, meeting)
  const a = availability(meeting, await dayEvents(d, meeting.date, nowIso))
  const text = `${head}\n${meeting.title} · ${dayLabel(meeting.date)}${meeting.time ? ` ${meeting.time}` : ''}.${a.line ? ` ${a.line}` : ''}`
  const keys: Key[] = [
    ...(meeting.time && a.free !== false ? [{ text: 'Add to calendar', data: `mt:a:${row.id}` }] : []),
    { text: 'Free times', data: `mt:f:${row.id}` },
    { text: 'Draft reply', data: `mt:d:${row.id}` },
    { text: 'Open email', data: threadUrl(row.thread_id) },
  ]
  return { text, keys }
}

// An invite's date is in its .ics, not the body. Gmail puts invites in the diary, so find that event by title (next 30 days).
const bare = (s: string) => s.toLowerCase().replace(/^((updated )?invitation|accepted|re|fwd?):\s*/g, '').replace(/\s@\s.*$/, '').replace(/\s+/g, ' ').trim()
async function inviteEvent(d: MailDeps, subject: string, nowIso: string): Promise<Meeting | null> {
  let events: CalEvent[] | null = null
  try { events = (await d.events?.(nowIso, new Date(Date.parse(nowIso) + 30 * 86_400_000).toISOString())) ?? null } catch { return null }
  const e = events?.find((x) => bare(x.title) === bare(subject))
  if (!e) return null
  return e.allDay ? { title: e.title, date: e.start, time: null, minutes: null }
    : { title: e.title, date: localDay(e.start), time: londonTime(e.start), minutes: Math.round((Date.parse(e.end) - Date.parse(e.start)) / 60_000) || null }
}

const NONE = 'No such meeting.'

export async function meetingFree(d: MailDeps, id: number, nowIso = new Date().toISOString()): Promise<string> {
  const m = getMeeting(d.store, id)
  if (!m) return NONE
  const events = await dayEvents(d, m.date, nowIso)
  if (!events) return "Couldn't read your calendar right now."
  const slots = freeSlots(events, m.date, m.minutes ?? MINUTES)
  return slots.length ? `Free on ${dayLabel(m.date)}: ${slots.join(', ')}.` : `Nothing free on ${dayLabel(m.date)} between 09:00 and 18:00.`
}

export async function meetingAdd(d: MailDeps, id: number, add: NonNullable<MailDeps['calendarAdd']> | undefined, nowIso = new Date().toISOString()): Promise<string> {
  const m = getMeeting(d.store, id)
  if (!m) return NONE
  if (m.added) return 'Already in your calendar.'
  if (!m.time) return 'That one needs a time first.'
  if (!add) return "I can't write to your calendar yet."
  saveMeeting(d.store, id, { ...m, added: true }) // claimed before the await: a second tap says "Already"
  const events = await dayEvents(d, m.date, nowIso)
  if (!events) { saveMeeting(d.store, id, m); return "Couldn't check your calendar, so I didn't add it. Try again in a minute." }
  const c = clashAt(events, m.date, m.time, m.minutes ?? MINUTES)
  if (c) { saveMeeting(d.store, id, m); return `Not added. ${clashLine(c)}` }
  const r = await add({ title: m.title, date: m.date, time: m.time, minutes: m.minutes ?? MINUTES, notes: null })
  if (r !== 'added') { saveMeeting(d.store, id, m); return r === 'no_scope' ? "I can't write to your calendar yet." : "Couldn't add that to your calendar." }
  remind(d.store, { title: m.title, start: londonToUtc(m.date, m.time) }, nowIso) // the watch skips Lily's own writes, so the reminder is made here
  return `Added to your calendar: ${clip(m.title, 80)}, ${dayLabel(m.date)} ${m.time}.`
}

// What to tell the drafting model: accept the time when it is free, nothing when the diary is unreadable, else offer the day's free slots.
export async function meetingInstruction(d: MailDeps, id: number, nowIso = new Date().toISOString()): Promise<string | undefined> {
  const m = getMeeting(d.store, id)
  if (!m) return undefined
  const events = await dayEvents(d, m.date, nowIso)
  if (m.added && m.time) return `accept ${m.time} on ${dayLabel(m.date)}` // already in his diary: it would clash with itself
  if (!events) return undefined // diary unreadable: don't promise a time
  if (m.time && !clashAt(events, m.date, m.time, m.minutes ?? MINUTES)) return `accept ${m.time} on ${dayLabel(m.date)}`
  const slots = events ? freeSlots(events, m.date, m.minutes ?? MINUTES) : []
  return slots.length ? `offer these times on ${dayLabel(m.date)}: ${slots.join(', ')}` : undefined
}
