import { hhmm, isoDay } from './time'
import type { MailFiled, MailView, RelabelAction } from './types'

const short = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short' })
// London "HH:MM" for mail that arrived today, else "Mon 14 Oct".
export const DRAFTS_URL = 'https://mail.google.com/mail/u/0/#drafts'

export const receivedLabel = (iso: string, now: number = Date.now()): string =>
  isoDay(iso) === isoDay(new Date(now).toISOString()) ? hhmm(iso) : short.format(new Date(iso)).replace(',', '')

// What the Mail card shows. undefined = still loading.
export type MailState = 'hidden' | 'connect' | 'empty' | 'list'
export const mailState = (m: MailView | undefined): MailState =>
  !m || !m.configured ? 'hidden' : !m.connected ? 'connect' : m.items.length ? 'list' : 'empty'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
// "Filed today: 3 receipts · 5 newsletters · 1 spam", or null when nothing was filed.
export function filedLine(f: MailFiled): string | null {
  const parts = [f.receipts && plural(f.receipts, 'receipt'), f.newsletters && plural(f.newsletters, 'newsletter'), f.books && plural(f.books, 'book alert'), f.spam && `${f.spam} spam`].filter(Boolean)
  return parts.length ? `Filed today: ${parts.join(' · ')}` : null
}

export const actionLabel = (action: string): string =>
  ({ receipt: 'Filed as receipt', newsletter: 'Filed as newsletter', book: 'Filed as book alert', trash: 'Moved to bin as spam' })[action] ?? action

// "Wrong label" sheet: key label -> the action it relabels to.
export const RELABEL_KEYS: { label: string; action: RelabelAction }[] = [
  { label: 'Needs reply', action: 'needs_reply' }, { label: 'Important', action: 'important' }, { label: 'Receipt', action: 'receipt' },
  { label: 'Newsletter', action: 'newsletter' }, { label: 'Book', action: 'book' }, { label: 'Spam', action: 'trash' }, { label: 'Nothing', action: 'none' },
]

export const NO_RULES = 'No sender rules yet. Use Wrong label on a mail to make one.'
export const NO_WATCH = 'No one yet. Add an email address or domain to get a ping the moment they write.'
export const watchRow = (w: { match: string; label: string }): { text: string; removeLabel: string } => ({ text: `${w.label} · ${w.match}`, removeLabel: `Stop pinging for ${w.label}` })
export const wrongLabelAria = (subject: string): string => `Wrong label: ${subject}`
// One "sender → Label" row of the Sender rules sheet.
export function ruleRow(r: { sender: string; action: RelabelAction }): { text: string; removeLabel: string } {
  const label = RELABEL_KEYS.find((k) => k.action === r.action)?.label ?? r.action
  return { text: `${r.sender} → ${label}`, removeLabel: `Remove rule for ${r.sender}` }
}
