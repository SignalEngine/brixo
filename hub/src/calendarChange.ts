import { addDays, localDay } from './day.js'
import { clip } from './ai.js'
import { clashAt, dayWhen, dropOwnReminder, londonTime, remind, words, type CalEvent, type CalendarChange, type EventTime } from './calendar.js'
import { londonToUtc } from './reminders.js'
import { saveProposals, type ProposalRef } from './proposals.js'
import type { Store } from './store.js'

// Move or delete one event Google already has. Used by chat (ingest) and by the proposal keys, so both do the same reminder work.
export type EventsBetween = (fromIso: string, toIso: string) => Promise<CalEvent[] | null>
export type Intent = { kind: 'move'; date: string | null; time: string | null; minutes: number | null } | { kind: 'remove' }
export type Find = { title: string; fromDate: string | null; fromTime: string | null }

export const CAL_CHANGE_DENIED = 'Ask me directly, in a short message, to change your calendar.'
export const CAL_CHANGE_NO_SCOPE = "I can't change your calendar yet. Reconnect Google in the Mail card first."
export const CAL_CHANGE_FAILED = "Couldn't reach your calendar. Nothing changed. Try again in a minute."
export const CAL_GONE = 'That event has already gone.'
const SERIES = ' Just this one, not the series.'

const evDay = (e: CalEvent) => (e.allDay ? e.start : localDay(e.start))
const hm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
const at = (date: string, time: string): EventTime['start'] => londonToUtc(date, time)

// Events in the next 2 weeks (or on his day) whose title matches his words, narrowed by the start time he gave. null = could not read.
export async function findEvents(events: EventsBetween, f: Find, nowIso: string): Promise<CalEvent[] | null> {
  const from = f.fromDate ? londonToUtc(f.fromDate, '00:00') : nowIso
  const to = f.fromDate ? londonToUtc(addDays(f.fromDate, 1), '00:00') : new Date(Date.parse(nowIso) + 14 * 86_400_000).toISOString()
  const all = await events(from, to)
  if (!all) return null
  const want = f.title.toLowerCase().trim(), ww = words(f.title)
  return all.filter((e) => {
    const t = e.title.toLowerCase()
    if (!(t.includes(want) || [...words(e.title)].filter((w) => ww.has(w)).length >= 2)) return false
    return !f.fromTime || (!e.allDay && londonTime(e.start) === f.fromTime)
  })
}

// Where a move puts the event. All-day with no new time stays all-day (same number of days).
export function moveTarget(e: CalEvent, i: Extract<Intent, { kind: 'move' }>): EventTime {
  const date = i.date ?? evDay(e)
  if (e.allDay && !i.time) return { start: date, end: addDays(date, Math.max(1, Math.round((Date.parse(e.end) - Date.parse(e.start)) / 86_400_000))), allDay: true }
  const time = i.time ?? londonTime(e.start)
  const minutes = i.minutes ?? (e.allDay ? 60 : Math.round((Date.parse(e.end) - Date.parse(e.start)) / 60_000))
  const start = at(date, time)
  return { start, end: new Date(Date.parse(start) + minutes * 60_000).toISOString(), allDay: false } // instant + length: right across a clock change
}

const sameSlot = (e: CalEvent, to: EventTime) => to.allDay === e.allDay && (to.allDay ? to.start === e.start && to.end === e.end : Date.parse(to.start) === Date.parse(e.start) && Date.parse(to.end) === Date.parse(e.end))
const whenOf = (to: EventTime) => dayWhen({ allDay: to.allDay, start: to.start })

// The confirm sentence, built from the EVENT's own title (never the model's words).
export const confirmText = (e: CalEvent, to: EventTime | null, clash: string | null = null): string =>
  (to ? `Move "${e.title}" from ${dayWhen(e)} to ${whenOf(to)}?` : `Delete "${e.title}" (${dayWhen(e)}) from your calendar?`) +
  (clash ? ` ${clash}` : '') +
  (e.attendees ? (to ? " Guests get Google's update email." : " Guests get Google's cancel email.") : '') +
  (e.recurring ? SERIES : '')

async function clashLine(events: EventsBetween | undefined, e: CalEvent, to: EventTime): Promise<string | null> {
  if (!events || to.allDay) return null
  const date = localDay(to.start)
  const day = await events(londonToUtc(date, '00:00'), londonToUtc(addDays(date, 1), '00:00'))
  if (!day) return null
  const c = clashAt(day.filter((x) => x.id !== e.id), date, londonTime(to.start), Math.round((Date.parse(to.end) - Date.parse(to.start)) / 60_000))
  return c ? `Clashes with ${c.title} at ${c.time}.` : null
}

export type Plan = { reply: string; proposals?: ProposalRef[]; ask?: string; run?: () => Promise<string> }

// One event found. talk = confirmStack is set: the caller asks `ask` out loud, then runs `run`. Everywhere else the reply is the confirm
// sentence with a key, and nothing changes until the key is tapped.
export async function planChange(store: Store, e: CalEvent, i: Intent, o: { change: CalendarChange; events?: EventsBetween; talk: boolean; nowIso: string }): Promise<Plan> {
  const to = i.kind === 'move' ? moveTarget(e, i) : null
  if (to && sameSlot(e, to)) return { reply: `It's already at ${dayWhen(e)}.` }
  const text = confirmText(e, to, to ? await clashLine(o.events, e, to) : null)
  const op = to ? { type: 'cal_move' as const, ev: e, to } : { type: 'cal_remove' as const, ev: e }
  if (o.talk) return { reply: '', ask: text, run: () => applyChange(store, o.change, op, o.nowIso) }
  return { reply: text, proposals: saveProposals(store, [op], o.nowIso) }
}

// 2+ events fit his words. Talk cannot show keys, so he says the day and time; elsewhere each one is a key.
export function planPick(store: Store, hits: CalEvent[], i: Intent, o: { talk: boolean; nowIso: string }): Plan {
  const shown = hits.slice(0, 3), more = hits.length - shown.length
  const list = shown.map((e) => `${dayWhen(e)} ${e.title}`).join('; ') + (more > 0 ? ` and ${more} more` : '')
  if (o.talk) return { reply: `Which one? ${list}. Say the day and time.` }
  return { reply: `Which one? ${list}`, proposals: saveProposals(store, shown.map((ev) => ({ type: 'cal_pick' as const, ev, intent: i })), o.nowIso) }
}

export type ChangeOp = { type: 'cal_move'; ev: CalEvent; to: EventTime } | { type: 'cal_remove'; ev: CalEvent }

// Does the Google call, then keeps Hub in step: the watch was told about the new start (so it says nothing), so the reminder is moved here.
export async function applyChange(store: Store, change: CalendarChange, op: ChangeOp, nowIso: string): Promise<string> {
  const e = op.ev, series = e.recurring ? SERIES : ''
  const r = op.type === 'cal_move' ? await change.move(e, op.to) : await change.remove(e)
  if (r === 'no_scope') return CAL_CHANGE_NO_SCOPE
  if (r === 'gone') return CAL_GONE
  if (r === 'failed') return CAL_CHANGE_FAILED
  try {
    if (!e.allDay) dropOwnReminder(store, e.title, new Date(e.start).toISOString())
    if (op.type === 'cal_move' && !op.to.allDay) remind(store, { title: e.title, start: op.to.start, attendees: e.attendees }, nowIso)
  } catch (err) { console.error('calendar reminder move failed', err instanceof Error ? err.message : err) }
  return op.type === 'cal_move' ? `Moved: ${whenOf(op.to)} ${e.title}.${series}` : `Deleted from your calendar: ${dayWhen(e)} ${e.title}.${series}`
}

// A tap on a cal_* key. A pick leads to the confirm; the confirm key does the change.
export async function runCalProposal(store: Store, p: { type: 'cal_pick'; ev: CalEvent; intent: Intent } | ChangeOp, o: { change: CalendarChange; events?: EventsBetween; nowIso: string }): Promise<{ status: 'ok'; reply: string; proposals?: ProposalRef[] } | { status: 'failed'; reply: string }> {
  if (p.type === 'cal_pick') {
    const r = await planChange(store, p.ev, p.intent, { ...o, talk: false })
    return { status: 'ok', reply: r.reply, ...(r.proposals ? { proposals: r.proposals } : {}) }
  }
  const reply = await applyChange(store, o.change, p, o.nowIso)
  return reply === CAL_CHANGE_FAILED || reply === CAL_CHANGE_NO_SCOPE ? { status: 'failed', reply } : { status: 'ok', reply }
}

export const keyLabel = (p: { type: 'cal_pick'; ev: CalEvent } | ChangeOp): string =>
  p.type === 'cal_pick' ? clip(`${dayWhen(p.ev)} · ${p.ev.title}`, 60) : p.type === 'cal_move' ? `Move to ${whenOf(p.to)}` : 'Delete it'
