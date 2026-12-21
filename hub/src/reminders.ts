import type { DatabaseSync } from 'node:sqlite'
import { localDay } from './day.js'
import type { Lane, Side, Task } from './types.js'

export type Day = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'
export type Repeat = { days: Day[]; time: string }
export interface Reminder {
  id: number; text: string; side: Side; lane: Lane; kind: 'ping' | 'task'
  dueAt: string; repeat: Repeat | null; status: 'open' | 'done' | 'dropped'; createdAt: string; lastFiredAt: string | null
  belowWater: boolean // fires only while he is behind the water line
}

export const DAYS: Day[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
export const isDay = (v: unknown): v is Day => DAYS.includes(v as Day)
export const isTime = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)

const wall = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
})
// London wall-clock offset from UTC at an instant, in ms.
function londonOffset(ms: number): number {
  const p = Object.fromEntries(wall.formatToParts(new Date(ms)).map((x) => [x.type, x.value]))
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000
}

// London local date + time -> ISO UTC. A time that doesn't exist (clocks forward) lands an hour later.
export function londonToUtc(day: string, time: string): string {
  const asUtc = Date.parse(`${day}T${time}:00Z`)
  const guess = asUtc - londonOffset(asUtc)
  return new Date(asUtc - londonOffset(guess)).toISOString()
}

const weekday = (day: string): Day => DAYS[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7]
const addDay = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

// First London-local days x time strictly after afterIso, as ISO UTC.
export function nextDue(repeat: Repeat, afterIso: string): string {
  const start = localDay(afterIso)
  for (let i = 0; i <= 8; i++) {
    const day = addDay(start, i)
    if (!repeat.days.includes(weekday(day))) continue
    const at = londonToUtc(day, repeat.time)
    if (at > afterIso) return at
  }
  throw new Error('repeat has no days')
}

type Row = Record<string, any>
const toReminder = (r: Row): Reminder => ({
  id: r.id, text: r.text, side: r.side, lane: r.lane, kind: r.kind, dueAt: r.due_at,
  repeat: r.repeat ? JSON.parse(r.repeat) : null, status: r.status, createdAt: r.created_at, lastFiredAt: r.last_fired_at, belowWater: !!r.below_water,
})

export function addReminder(db: DatabaseSync, r: Pick<Reminder, 'text' | 'side' | 'lane' | 'kind' | 'dueAt' | 'repeat' | 'createdAt'> & { belowWater?: boolean }): Reminder {
  const res = db.prepare(
    'INSERT INTO reminders (text, side, lane, kind, due_at, repeat, created_at, below_water) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(r.text, r.side, r.side === 'work' ? r.lane : null, r.kind, r.dueAt, r.repeat ? JSON.stringify(r.repeat) : null, r.createdAt, r.belowWater ? 1 : 0)
  return getReminder(db, Number(res.lastInsertRowid))!
}

export const getReminder = (db: DatabaseSync, id: number): Reminder | undefined => {
  const r = db.prepare('SELECT * FROM reminders WHERE id = ?').get(id) as Row | undefined
  return r ? toReminder(r) : undefined
}

export const openReminders = (db: DatabaseSync): Reminder[] =>
  (db.prepare("SELECT * FROM reminders WHERE status = 'open' ORDER BY due_at, id").all() as Row[]).map(toReminder)

// Open reminders, soonest first. Overdue ones stay listed: a failed send must not hide them.
export const upcoming = (db: DatabaseSync, side: Side, limit = 5): Reminder[] =>
  (db.prepare("SELECT * FROM reminders WHERE status = 'open' AND side = ? ORDER BY due_at, id LIMIT ?").all(side, limit) as Row[]).map(toReminder)

export const isMonth = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v)

// Open reminders of both sides for one London month: one-offs due inside it, plus every repeating one (the page expands those).
export function inMonth(db: DatabaseSync, month: string): Reminder[] {
  const [y, m] = month.split('-').map(Number)
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
  const from = londonToUtc(`${month}-01`, '00:00'), to = londonToUtc(`${next}-01`, '00:00')
  return (db.prepare("SELECT * FROM reminders WHERE status = 'open' AND (repeat IS NOT NULL OR (due_at >= ? AND due_at < ?)) ORDER BY due_at, id").all(from, to) as Row[]).map(toReminder)
}

export function updateReminder(db: DatabaseSync, id: number, r: Pick<Reminder, 'text' | 'kind' | 'dueAt' | 'repeat' | 'belowWater'>): Reminder {
  db.prepare('UPDATE reminders SET text = ?, kind = ?, due_at = ?, repeat = ?, below_water = ? WHERE id = ?').run(r.text, r.kind, r.dueAt, r.repeat ? JSON.stringify(r.repeat) : null, r.belowWater ? 1 : 0, id)
  return getReminder(db, id)!
}

// ISO UTC -> London "YYYY-MM-DD HH:MM", the shape a one-off reminder is entered in.
export function londonWall(iso: string): string {
  const p = Object.fromEntries(wall.formatToParts(new Date(iso)).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`
}

export function dropReminder(db: DatabaseSync, id: number): void {
  db.prepare("UPDATE reminders SET status = 'dropped' WHERE id = ?").run(id)
}

export function undropReminder(db: DatabaseSync, id: number): void {
  db.prepare("UPDATE reminders SET status = 'open' WHERE id = ? AND status = 'dropped'").run(id)
}

const fmtWhen = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
// "Thu 30 Oct 09:00" (London)
export const whenLabel = (iso: string): string => {
  const p = Object.fromEntries(fmtWhen.formatToParts(new Date(iso)).map((x) => [x.type, x.value]))
  return `${p.weekday} ${p.day} ${p.month} ${p.hour}:${p.minute}`
}

// "mon-fri 08:00", "every day 08:00", else "mon,wed 08:00"
// Plain words for the days: "Every day", "Weekdays", "Mon, Wed, Fri".
export function repeatDays(r: Repeat): string {
  const set = DAYS.filter((d) => r.days.includes(d))
  if (set.length === 7) return 'Every day'
  if (set.join() === 'mon,tue,wed,thu,fri') return 'Weekdays'
  if (set.join() === 'sat,sun') return 'Weekends'
  return set.map((d) => d[0].toUpperCase() + d.slice(1)).join(', ')
}

export const repeatLabel = (r: Repeat): string => `${repeatDays(r)} ${r.time}`

// Fires every open reminder that is due. A send that throws leaves its row untouched (retried next tick); later reminders still fire, then the first error propagates.
export async function fireDue(
  db: DatabaseSync, nowIso: string, send: (text: string, o?: { water: boolean }) => Promise<void>, // water: a below-water reminder, which gets no aside
  addTask: (t: { title: string; side: Side; lane: Lane }) => Task,
  behindOnWater: () => boolean = () => true,
): Promise<void> {
  let failure: unknown = null
  for (const r of openReminders(db)) {
    if (r.dueAt > nowIso) continue
    try {
      // On track for water: this one stays quiet but still moves on.
      if (r.belowWater && !behindOnWater()) {
        if (r.repeat) db.prepare('UPDATE reminders SET due_at = ? WHERE id = ?').run(nextDue(r.repeat, nowIso), r.id)
        else db.prepare("UPDATE reminders SET status = 'done' WHERE id = ?").run(r.id)
        continue
      }
      if (r.kind === 'ping') {
        await send(`⏰ ${r.text}`, { water: !!r.belowWater })
      } else {
        const open = db.prepare("SELECT 1 FROM tasks WHERE status = 'open' AND title = ? AND side = ? AND lane IS ?").get(r.text, r.side, r.lane)
        if (!open) addTask({ title: r.text, side: r.side, lane: r.lane })
        await send(`New today: ${r.text}`)
      }
      if (r.repeat) db.prepare('UPDATE reminders SET due_at = ?, last_fired_at = ? WHERE id = ?').run(nextDue(r.repeat, nowIso), nowIso, r.id)
      else db.prepare("UPDATE reminders SET status = 'done', last_fired_at = ? WHERE id = ?").run(nowIso, r.id)
    } catch (e) { failure ??= e }
  }
  if (failure) throw failure
}
