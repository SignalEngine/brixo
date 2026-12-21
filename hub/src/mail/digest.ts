import { localDay } from '../day.js'
import { APP_URL, dueOn } from '../focus.js'
import { DAYS, isTime } from '../reminders.js'
import type { Store } from '../store.js'
import { threadUrl } from './sync.js'

export type DigestKey = { label: string; data: string }
export type Digest = { text: string; keys: DigestKey[] }

type Row = { id: number; thread_id: string; from_addr: string; from_name: string | null; subject: string; action: string; deadline: number }
const CAP = 5

const who = (r: Row) => r.from_name || r.from_addr
const bullet = (r: Row) => `• ${who(r)}: ${r.subject}${r.deadline ? ' (deadline)' : ''}`
const more = (n: number) => (n > CAP ? [`+${n - CAP} more in the app`] : [])

// Code-built, no model. daily: mail created in the 24 h before `nowIso`. onDemand: also every open needs-reply / important, whenever it arrived.
export function buildDigest(store: Store, nowIso: string, onDemand = false): Digest {
  // No owner login: the sign-in link has no Bearer and is refused, so the text opens the mail page (its Reconnect button) instead.
  if (store.getSetting('gmail_status', '') === 'reauth') return { text: `Gmail needs reconnecting: ${process.env.HUB_OWNER_LOGIN ? `${APP_URL}oauth/google/start` : `${APP_URL}?tile=mail`}`, keys: [] }
  const since = new Date(Date.parse(nowIso) - 86_400_000).toISOString()
  const recent = store.db.prepare('SELECT * FROM mail WHERE at >= ? AND at <= ? ORDER BY id').all(since, nowIso) as Row[]
  // One row per Gmail thread, the newest; needs-reply claims a thread before important does.
  const seen = new Set<string>()
  const open = (action: string) => (store.db.prepare("SELECT * FROM mail WHERE action = ? AND status = 'open' AND (? = 1 OR at >= ?) ORDER BY id DESC").all(action, onDemand ? 1 : 0, since) as Row[]).filter((r) => !seen.has(r.thread_id) && !!seen.add(r.thread_id))
  const needs = open('needs_reply'), important = open('important')
  const books = recent.filter((r) => r.action === 'book')
  const n = (a: string) => recent.filter((r) => r.action === a).length

  const lines = [`Mail since yesterday: ${recent.length} in.`]
  for (const [title, rows] of [['Needs reply', needs], ['Important', important]] as const) {
    if (rows.length) lines.push(`${title} (${rows.length}):`, ...rows.slice(0, CAP).map(bullet), ...more(rows.length))
  }
  if (books.length) lines.push(`Books: ${books.slice(0, CAP).map((r) => r.subject).join('; ')}${books.length > CAP ? `; +${books.length - CAP} more in the app` : ''}`)
  const filed = [n('receipt') && `${n('receipt')} receipts`, n('newsletter') && `${n('newsletter')} newsletters`].filter(Boolean).join(', ')
  const binned = n('trash') ? `binned ${n('trash')} spam` : ''
  if (filed || binned) lines.push(`Filed: ${[filed, binned].filter(Boolean).join(' · ')}`)
  return { text: lines.join('\n'), keys: needs.slice(0, CAP).flatMap((r) => [{ label: `Open: ${who(r)}`.slice(0, 60), data: threadUrl(r.thread_id) }, { label: `Draft: ${who(r)}`.slice(0, 60), data: `md:${r.id}` }]) }
}

// Once a day (weekends too) at mail_digest_time, London.
export async function mailDigestTick(store: Store, nowIso: string, send: (d: Digest) => Promise<unknown>): Promise<void> {
  const status = store.getSetting('gmail_status', '')
  if (status !== 'ok' && status !== 'reauth') return
  const day = localDay(nowIso)
  const t = store.getSetting('mail_digest_time', '08:00')
  const due = dueOn(day, isTime(t) ? t : '08:00', DAYS)
  if (!due || due > nowIso || store.getSetting('mail_digest_day', '') === day) return
  await send(buildDigest(store, nowIso))
  store.setSetting('mail_digest_day', day)
}
