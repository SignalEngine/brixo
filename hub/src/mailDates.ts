import { addDays, localDay, londonMinuteOfDay } from './day.js'
import { addReminder, londonToUtc, whenLabel } from './reminders.js'
import type { Store } from './store.js'

type Row = { id: number; kind: 'parcel' | 'bill'; what: string; day: string; time: string | null; status: string }
type Keys = { text: string; data: string }[]

const dayLabel = (day: string) => whenLabel(londonToUtc(day, '12:00')).replace(/ \d\d:\d\d$/, '') // "Sat 8 Nov"
const OPEN_FROM = 8 * 60, OPEN_TO = 21 * 60 // London minutes: pushes only between 08:00 and 21:00

// One push per new parcel/bill row, oldest first. Nothing sent outside the window; the row stays new until it is.
export async function mailDatesTick(store: Store, now: string, send: (text: string, keys: Keys) => Promise<unknown>): Promise<void> {
  const m = londonMinuteOfDay(now)
  if (m < OPEN_FROM || m >= OPEN_TO) return
  // Never announce a passed date. shortcut: a date for today that arrives after 21:00 expires unannounced; one mail carries one date (a bill wins over a delivery).
  store.db.prepare("UPDATE mail_dates SET status = 'expired' WHERE status = 'new' AND day < ?").run(localDay(now))
  const rows = store.db.prepare("SELECT id, kind, what, day, time, status FROM mail_dates WHERE status = 'new' ORDER BY id").all() as Row[]
  for (const r of rows) {
    store.db.prepare("UPDATE mail_dates SET status = 'sent' WHERE id = ?").run(r.id)
    const text = r.kind === 'parcel' ? `📦 Parcel: ${r.what}, ${dayLabel(r.day)}${r.time ? ` around ${r.time}` : ''}` : `🧾 Bill: ${r.what}, due ${dayLabel(r.day)}`
    try {
      await send(text, [{ text: 'Remind me', data: `mr:${r.id}` }, { text: 'Ignore', data: `mi:${r.id}` }])
    } catch (e) {
      store.db.prepare("UPDATE mail_dates SET status = 'new' WHERE id = ?").run(r.id) // not delivered: the next tick tries again
      throw e
    }
  }
}

// Parcel: 08:00 on the day. Bill: 09:00 two days before the due day; if past, the next 09:00 still before the due day; failing that, now + 1 h.
function remindAt(r: Row, now: string): string {
  const hour = new Date(Date.parse(now) + 3_600_000).toISOString()
  if (r.kind === 'parcel') {
    const at = londonToUtc(r.day, '08:00')
    return at > now ? at : hour
  }
  const early = londonToUtc(addDays(r.day, -2), '09:00')
  if (early > now) return early
  const today = localDay(now)
  const first = londonToUtc(today, '09:00') > now ? today : addDays(today, 1)
  return first < r.day ? londonToUtc(first, '09:00') : hour
}

// The Remind me (mr) and Ignore (mi) buttons. Each returns the reply line; a row already acted on says so and changes nothing.
export function mailDateAnswer(store: Store, kind: 'mr' | 'mi', id: number, now = new Date().toISOString()): string {
  const r = store.db.prepare('SELECT id, kind, what, day, time, status FROM mail_dates WHERE id = ?').get(id) as Row | undefined
  if (!r) return 'No such reminder.'
  if (r.status === 'added' || r.status === 'ignored') return 'Already handled.'
  if (kind === 'mr' && r.day < localDay(now)) return 'That date has passed.'
  if (kind === 'mi') {
    store.db.prepare("UPDATE mail_dates SET status = 'ignored' WHERE id = ?").run(id)
    return 'Ignored.'
  }
  const text = r.kind === 'parcel' ? `Parcel today: ${r.what}` : `Bill due ${dayLabel(r.day)}: ${r.what}`
  const dueAt = remindAt(r, now)
  addReminder(store.db, { text, side: 'life', lane: null, kind: 'ping', dueAt, repeat: null, createdAt: now })
  store.db.prepare("UPDATE mail_dates SET status = 'added' WHERE id = ?").run(id)
  return `Reminder set: ${whenLabel(dueAt)} — ${text}`
}
