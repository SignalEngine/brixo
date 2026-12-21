import { addDays, localDay } from './day.js'
import { clip } from './ai.js'
import { addReminder, dropReminder, openReminders } from './reminders.js'
import { CALENDAR_SCOPE } from './morning.js'
import type { Store } from './store.js'
import type { MailService } from './mail/index.js'

export const CALENDAR_WRITE_SCOPE = 'https://www.googleapis.com/auth/calendar.events'
export const canWriteCalendar = (mail: Pick<MailService, 'status' | 'scopes'>) => mail.status() === 'ok' && mail.scopes().includes(CALENDAR_WRITE_SCOPE)

export const canReadCalendar = (mail: Pick<MailService, 'status' | 'scopes'>) => mail.status() === 'ok' && (mail.scopes().includes(CALENDAR_SCOPE) || mail.scopes().includes(CALENDAR_WRITE_SCOPE))

export type CalendarEvent = { title: string; date: string; time: string | null; minutes: number | null; notes: string | null }
export type CalendarAddResult = 'added' | 'no_scope' | 'failed'
export type AddedEvent = { id: string; start: string } // start: the API's own start (dateTime or date)

const hm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`

// Writes one event to Robin's primary Google Calendar. Logs the HTTP status only, never a token or event text.
// onAdded gets the new event's id and start, so the calendar watch can skip Lily's own writes.
export function createCalendarAdd(cfg: { token: () => Promise<string>; hasScope: () => boolean; fetch?: typeof fetch; onAdded?: (e: AddedEvent) => void }) {
  const doFetch = cfg.fetch ?? fetch
  return async (ev: CalendarEvent): Promise<CalendarAddResult> => {
    if (!cfg.hasScope()) return 'no_scope'
    try {
      const body: Record<string, unknown> = { summary: ev.title }
      if (ev.notes) body.description = ev.notes
      if (ev.time) {
        const [h, m] = ev.time.split(':').map(Number)
        const endMin = h * 60 + m + (ev.minutes ?? 60)
        // shortcut: an event that runs past midnight ends on the next day.
        const endDate = endMin >= 1440 ? addDays(ev.date, 1) : ev.date
        body.start = { dateTime: `${ev.date}T${ev.time}:00`, timeZone: 'Europe/London' }
        body.end = { dateTime: `${endDate}T${hm(endMin)}:00`, timeZone: 'Europe/London' }
      } else {
        body.start = { date: ev.date }
        body.end = { date: addDays(ev.date, 1) } // Google's all-day end is exclusive
      }
      const res = await doFetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
        method: 'POST',
        headers: { authorization: `Bearer ${await cfg.token()}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) { console.error('calendar add failed', res.status); return 'failed' }
      try {
        const j = (await res.json()) as { id?: string; start?: { dateTime?: string; date?: string } }
        const start = j.start?.dateTime ?? j.start?.date
        if (cfg.onAdded && j.id && start) cfg.onAdded({ id: j.id, start })
      } catch { /* the event exists; the watch may announce it once */ }
      return 'added'
    } catch {
      console.error('calendar add failed')
      return 'failed'
    }
  }
}

// undefined when mail is off: ingest then tells him to reconnect.
export const calendarAddFor = (mail: MailService | null | undefined) =>
  mail ? createCalendarAdd({ token: () => mail.token(), hasScope: () => canWriteCalendar(mail), onAdded: (e) => mail.seedCalendar(e) }) : undefined

// --- Changing one event: move (PATCH, same event so guests and the Meet link stay) or delete ---
export type CalendarChangeResult = 'done' | 'no_scope' | 'failed' | 'gone'
export type EventTime = { start: string; end: string; allDay: boolean } // start/end: UTC ISO dateTime, or YYYY-MM-DD for all-day (exclusive end)
export type CalendarChange = { move: (e: CalEvent, to: EventTime) => Promise<CalendarChangeResult>; remove: (e: CalEvent) => Promise<CalendarChangeResult> }

// Logs the HTTP status only, never a title or token. sendUpdates=all: guests get Google's update or cancel email.
export function createCalendarChange(cfg: { token: () => Promise<string>; hasScope: () => boolean; fetch?: typeof fetch; onMoved?: (e: AddedEvent) => void; onRemoved?: (id: string) => void }): CalendarChange {
  const doFetch = cfg.fetch ?? fetch
  const url = (e: CalEvent) => `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(e.id)}?sendUpdates=all`
  const send = async (method: 'PATCH' | 'DELETE', e: CalEvent, body?: unknown) => {
    const res = await doFetch(url(e), { method, headers: { authorization: `Bearer ${await cfg.token()}`, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15_000) })
    if (!res.ok) console.error(`calendar ${method === 'PATCH' ? 'move' : 'delete'} failed`, res.status)
    return res
  }
  return {
    async move(e, to) {
      if (!cfg.hasScope()) return 'no_scope'
      try {
        const slot = (v: string) => (to.allDay ? { date: v, dateTime: null } : { dateTime: v, timeZone: 'Europe/London', date: null }) // PATCH merges: clear the other form or Google keeps both
        const res = await send('PATCH', e, { start: slot(to.start), end: slot(to.end) })
        if (res.status === 404 || res.status === 410) return 'gone'
        if (!res.ok) return 'failed'
        try {
          const j = (await res.json()) as { id?: string; start?: { dateTime?: string; date?: string } }
          const start = j.start?.dateTime ?? j.start?.date
          if (cfg.onMoved && j.id && start) cfg.onMoved({ id: j.id, start })
        } catch { /* the event moved; the watch may say so once */ }
        return 'done'
      } catch { console.error('calendar move failed'); return 'failed' }
    },
    async remove(e) {
      if (!cfg.hasScope()) return 'no_scope'
      try {
        const res = await send('DELETE', e)
        if (!res.ok && res.status !== 404 && res.status !== 410) return 'failed' // 404/410: already gone, which is what he asked for
        try { cfg.onRemoved?.(e.id) } catch { /* deleted; the watch forgets it on its next read */ }
        return 'done'
      } catch { console.error('calendar delete failed'); return 'failed' }
    },
  }
}

export const calendarChangeFor = (mail: MailService | null | undefined): CalendarChange | undefined =>
  mail ? createCalendarChange({ token: () => mail.token(), hasScope: () => canWriteCalendar(mail), onMoved: (e) => mail.seedCalendar(e), onRemoved: (id) => mail.forgetCalendar(id) }) : undefined

// --- Reading the diary ---
export type CalEvent = { id: string; title: string; start: string; end: string; allDay: boolean; attendees?: number; cancelled?: boolean; recurring?: boolean } // start/end: ISO dateTime, or YYYY-MM-DD for all-day
const londonHm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' })
export const londonTime = (iso: string) => londonHm.format(new Date(iso))
const pad = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`

// null = unavailable (no scope, HTTP or network trouble): callers change nothing. Reads fine with the read-only or the write scope.
export function createEventsBetween(cfg: { token: () => Promise<string>; hasScope: () => boolean; fetch?: typeof fetch }) {
  const doFetch = cfg.fetch ?? fetch
  return async (fromIso: string, toIso: string): Promise<CalEvent[] | null> => {
    if (!cfg.hasScope()) return null
    try {
      const q = new URLSearchParams({ timeMin: fromIso, timeMax: toIso, singleEvents: 'true', orderBy: 'startTime', maxResults: '2500' }) // the API max: one page covers any real week
      const res = await doFetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${q}`, { headers: { authorization: `Bearer ${await cfg.token()}` }, signal: AbortSignal.timeout(15_000) })
      if (!res.ok) { console.error('calendar events failed', res.status); return null }
      const items = ((await res.json()) as { items?: { id?: string; status?: string; summary?: string; recurringEventId?: string; attendees?: { self?: boolean; responseStatus?: string; resource?: boolean }[]; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string } }[] }).items
      if (!Array.isArray(items)) return null
      return items.flatMap((e) => {
        const start = e.start?.dateTime ?? e.start?.date, end = e.end?.dateTime ?? e.end?.date
        return e.status === 'cancelled' || !e.id || !start || !end ? [] : [{ id: e.id, title: clip((e.summary ?? '(no title)').replace(/\s+/g, ' ').trim(), 80), start, end, allDay: !e.start?.dateTime, attendees: otherPeople(e.attendees), ...(e.recurringEventId ? { recurring: true } : {}) }]
      })
    } catch {
      console.error('calendar events failed')
      return null
    }
  }
}

// People other than him on an event: none when he declined; rooms and other resources are not people.
const otherPeople = (a: { self?: boolean; responseStatus?: string; resource?: boolean }[] = []): number =>
  a.some((x) => x.self && x.responseStatus === 'declined') ? 0 : a.filter((x) => !x.self && !x.resource).length

// Minutes into London `date` (0..1440); an event that starts before the day counts as 0, one that ends after it as 1440.
const dayMin = (iso: string, date: string): number => {
  const d = localDay(iso)
  if (d < date) return 0
  if (d > date) return 1440
  const [h, m] = londonTime(iso).split(':').map(Number)
  return h * 60 + m
}
const timed = (events: CalEvent[]) => events.filter((e) => !e.allDay)

// Gaps of `min` (30+) minutes between 09:00 and 18:00 London on `date`, as "09:00–10:30". All-day events don't block.
export function freeSlots(events: CalEvent[], date: string, min = 30): string[] {
  min = Math.max(30, min)
  const out: string[] = []
  let cursor = 540
  const busy = timed(events).map((e) => [dayMin(e.start, date), dayMin(e.end, date)] as const).filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0])
  for (const [s, e] of busy) {
    if (Math.min(s, 1080) - cursor >= min) out.push(`${pad(cursor)}–${pad(Math.min(s, 1080))}`)
    cursor = Math.max(cursor, e)
  }
  if (1080 - cursor >= min) out.push(`${pad(cursor)}–${pad(1080)}`)
  return out
}

// The first timed event that overlaps [time, time + minutes) on `date`, or null.
export function clashAt(events: CalEvent[], date: string, time: string, minutes: number): { title: string; time: string } | null {
  const [h, m] = time.split(':').map(Number)
  const start = h * 60 + m, end = start + minutes
  const hit = timed(events).find((e) => dayMin(e.start, date) < end && dayMin(e.end, date) > start && dayMin(e.end, date) > dayMin(e.start, date))
  return hit ? { title: hit.title, time: pad(dayMin(hit.start, date)) } : null
}

// --- Calendar watch: new and moved events are confirmed in chat, with a reminder 10 minutes before ---
// cal_seen: JSON { eventId: startKey }. Absent = the first run, which seeds silently.
const SEEN = 'cal_seen'
const startKey = (start: string) => (/^\d{4}-\d\d-\d\d$/.test(start) ? start : new Date(start).toISOString())
const readSeen = (store: Store): Record<string, string> | null => {
  const raw = store.getSetting(SEEN, '')
  return raw ? JSON.parse(raw) : null
}
// Lily's own writes: seen at once, so she doesn't confirm them. Before the first watch run there is nothing to add to: that run seeds everything.
export function seedSeen(store: Store, e: AddedEvent): void {
  const seen = readSeen(store)
  if (seen) store.setSetting(SEEN, JSON.stringify({ ...seen, [e.id]: startKey(e.start) }))
}

// Lily's own delete: the id is forgotten at once, so the watch has nothing to compare.
export function forgetSeen(store: Store, id: string): void {
  const seen = readSeen(store)
  if (seen && id in seen) { delete seen[id]; store.setSetting(SEEN, JSON.stringify(seen)) }
}

export const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])
export const dayWhen = (e: Pick<CalEvent, 'allDay' | 'start'>) => {
  const day = e.allDay ? e.start : localDay(e.start)
  return `${new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${day}T00:00:00Z`)).replace(',', '')} ${e.allDay ? 'all day' : londonTime(e.start)}`
}

export type WatchDeps = { store: Store; events: (fromIso: string, toIso: string) => Promise<CalEvent[] | null>; say: (text: string) => Promise<unknown> }

// A failed read changes nothing (the next poll retries). A failed message leaves that event unseen so it is retried; the reminder is not repeated.
export async function calendarWatch(d: WatchDeps, nowIso: string): Promise<void> {
  const until = new Date(Date.parse(nowIso) + 7 * 86_400_000).toISOString()
  const events = await d.events(nowIso, until)
  if (!events) return
  const prev = readSeen(d.store)
  const seen: Record<string, string> = prev ?? {}
  for (const e of events) {
    const key = startKey(e.start), old = seen[e.id]
    if (prev && old !== key) {
      try {
        await d.say(old === undefined ? `📅 In your calendar: ${dayWhen(e)} ${e.title}.` : `📅 Moved: ${dayWhen(e)} ${e.title}.`)
      } catch (err) { console.error('calendar watch say failed', err instanceof Error ? err.message : err); continue }
      try {
        if (old !== undefined) dropOwnReminder(d.store, e.title, old) // moved: the old time's reminder goes
        if (!e.allDay) remind(d.store, e, nowIso)
      } catch (err) { console.error('calendar watch reminder failed', err instanceof Error ? err.message : err) }
    }
    seen[e.id] = key
  }
  // Forget an event once the diary stops returning it (ended or cancelled), not when it starts: a running or multi-day event stays seen.
  // Kept: Lily's own writes beyond the window, until they come into it.
  const ids = new Set(events.map((e) => e.id)), inWindow = (k: string) => (k.length === 10 ? k <= localDay(until) : k < until)
  for (const [id, k] of Object.entries(seen)) if (!ids.has(id) && inWindow(k)) delete seen[id]
  d.store.setSetting(SEEN, JSON.stringify(seen))
}

// The reminder this watch made for `title` at the old start (same text, due 10 minutes before).
export function dropOwnReminder(store: Store, title: string, oldKey: string): void {
  if (oldKey.length === 10) return
  const due = new Date(Date.parse(oldKey) - 10 * 60_000).toISOString().slice(0, 16)
  for (const r of openReminders(store.db)) if (r.text === title && r.dueAt.slice(0, 16) === due) dropReminder(store.db, r.id)
}

// A normal Hub reminder 10 minutes before, on Work when other people are on the event, else Life, unless a heads-up already exists (same minute, or 2+ shared title words in the hour before the heads-up). A reminder AT the start is no heads-up (Robin 11-22).
export function remind(store: Store, e: Pick<CalEvent, 'title' | 'start' | 'attendees'>, nowIso: string): void {
  const start = Date.parse(e.start), dueMs = start - 10 * 60_000
  if (dueMs <= Date.parse(nowIso)) return
  const due = new Date(dueMs).toISOString().slice(0, 16), tw = words(e.title)
  const dup = openReminders(store.db).some((r) => r.dueAt.slice(0, 16) === due || (Date.parse(r.dueAt) <= dueMs && start - Date.parse(r.dueAt) <= 3_600_000 && [...words(r.text)].filter((w) => tw.has(w)).length >= 2))
  if (!dup) addReminder(store.db, { text: e.title, side: e.attendees ? 'work' : 'life', lane: null, kind: 'ping', dueAt: new Date(dueMs).toISOString(), repeat: null, createdAt: nowIso })
}

// Every 10 minutes, 07:00-22:00 London. The stamp is set before the run, so a failing read waits its 10 minutes too.
export async function calendarTick(d: WatchDeps, nowIso: string): Promise<void> {
  const [h] = londonTime(nowIso).split(':').map(Number)
  if (h < 7 || h >= 22) return
  const last = d.store.getSetting('cal_watch_at', '')
  if (last && Date.parse(nowIso) - Date.parse(last) < 10 * 60_000) return
  d.store.setSetting('cal_watch_at', nowIso)
  await calendarWatch(d, nowIso)
}
