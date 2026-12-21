import type { DatabaseSync } from 'node:sqlite'
import { award } from '../game/ledger.js'
import { revokeKey } from '../day.js'
import { logJudgment } from '../learn.js'
import type { Store } from '../store.js'
import { clip, type Ai } from '../ai.js'
import type { Gmail, Mail } from './gmail.js'
import { MAIL_PROJECTS, MAIL_QUESTIONS_VERSION, type Jev } from './questions.js'
import { addBook, type Book } from '../books.js'
import { localDay, addDays } from '../day.js'
import { ALL_LABELS, decide, isQuiet, labelsFor, type MailAction } from './triage.js'
import type { CalEvent, CalendarAddResult, CalendarEvent } from '../calendar.js'
import { londonNow } from '../ingest.js'
import { meetingPing } from './meeting.js'

export const DRAFTS_URL = 'https://mail.google.com/mail/u/0/#drafts'
export const threadUrl = (threadId: string) => `https://mail.google.com/mail/u/0/#inbox/${threadId}`

export interface MailDeps {
  store: Store
  gmail: Gmail
  jev: Jev
  ai?: Ai
  // Phone/chat ping for a watched sender's new mail; keys are chat buttons (a Gmail URL is a link).
  notify?: (text: string, keys?: { text: string; data: string }[]) => Promise<unknown>
  // Diary reads and writes for a meeting email. Absent or null results = the ping says nothing about availability.
  events?: (fromIso: string, toIso: string) => Promise<CalEvent[] | null>
  calendarAdd?: (ev: CalendarEvent) => Promise<CalendarAddResult>
  // Gmail ids older than mail_since, remembered for this process so they are not re-fetched every sync.
  skipped?: Set<string>
}

export class MailError extends Error {
  constructor(readonly status: 400 | 404 | 409, message: string) { super(message) }
}

// "Ann Lee <ann@x.com>" -> { name: 'Ann Lee', addr: 'ann@x.com' }
export function parseFrom(from: string): { name: string | null; addr: string } {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(from)
  const addr = (m ? m[2] : from).trim().toLowerCase()
  return { name: m && m[1].trim() ? m[1].trim() : null, addr }
}

const safeSenders = (store: Store): string[] => JSON.parse(store.getSetting('mail_safe_senders', '[]'))

// addr -> the action Robin last chose for that sender with "Wrong label"; wins over the model in syncMail.
const MAIL_ACTIONS: readonly string[] = ['trash', 'receipt', 'book', 'newsletter', 'needs_reply', 'important', 'none']
type SenderRule = { action: MailAction; at: string }
const senderRules = (store: Store): Record<string, SenderRule> => JSON.parse(store.getSetting('mail_sender_rules', '{}'))
const saveRules = (store: Store, rules: Record<string, SenderRule>) => store.setSetting('mail_sender_rules', JSON.stringify(rules))

export function listRules(store: Store): { sender: string; action: MailAction; at: string }[] {
  return Object.entries(senderRules(store)).map(([sender, r]) => ({ sender, action: r.action, at: r.at })).sort((a, b) => b.at.localeCompare(a.at))
}
export function removeRule(store: Store, sender: string): void {
  const rules = senderRules(store)
  const key = sender.toLowerCase()
  if (!(key in rules)) throw new MailError(404, 'no such rule')
  delete rules[key]
  saveRules(store, rules)
}

// Senders Robin wants a ping for the moment they write. `match` is a lower-case address or domain.
type Watch = { match: string; label: string; at: string }
const DEFAULT_WATCH: Watch[] = []
export const listWatch = (store: Store): Watch[] => {
  const raw = store.getSetting('mail_watch', '')
  return raw ? JSON.parse(raw) : DEFAULT_WATCH
}
export function addWatch(store: Store, match: string, label: string, at: string): void {
  const m = match.trim().toLowerCase(), l = label.trim()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$|^[a-z0-9.-]+\.[a-z]{2,}$/i.test(m)) throw new MailError(400, 'enter an email address or a domain')
  if (l.length < 1 || l.length > 40) throw new MailError(400, 'name must be 1-40 characters')
  const list = listWatch(store)
  if (list.some((w) => w.match === m)) throw new MailError(400, 'already watching that')
  store.setSetting('mail_watch', JSON.stringify([...list, { match: m, label: l, at }]))
}
export function removeWatch(store: Store, match: string): void {
  const m = match.toLowerCase(), list = listWatch(store)
  if (!list.some((w) => w.match === m)) throw new MailError(404, 'no such watch')
  store.setSetting('mail_watch', JSON.stringify(list.filter((w) => w.match !== m)))
}
const watchFor = (store: Store, addr: string): Watch | undefined => listWatch(store).find((w) => addr === w.match || addr.endsWith('@' + w.match) || addr.endsWith('.' + w.match))

// Asks the model which book a mail names and adds it. Never throws: a failure or no single book leaves the mail filed and the list untouched.
async function bookFromMail(d: MailDeps, m: Mail, mailId: number, at: string): Promise<Book | null> {
  if (!d.ai) return null
  try {
    const b = await d.ai.bookFromEmail({ subject: m.subject, from: m.from, body: m.body })
    return b ? addBook(d.store.db, { ...b, mailId }, at) : null
  } catch { return null }
}

// Asks the model for the delivery/due date and stores it for the 08:00-21:00 push. Never throws: a bad or missing answer stores nothing.
// Code, not the model, decides what is kept: matching kind, a real day from today to +60, no duplicate of the same parcel or bill.
async function dateFromMail(d: MailDeps, m: Mail, mailId: number, kind: 'parcel' | 'bill', nowIso: string): Promise<void> {
  if (!d.ai) return
  try {
    const today = localDay(nowIso)
    const ask = () => d.ai!.dateFromEmail({ subject: m.subject, from: m.from, body: m.body, today })
    // The mail row is already saved, so a later sync never comes back to it: one retry covers a passing model failure.
    const r = await ask().catch(() => ask())
    const what = typeof r.what === 'string' ? r.what.replace(/\s+/g, ' ').trim().slice(0, 60) : ''
    const day = typeof r.day === 'string' ? r.day : ''
    const validDay = /^\d{4}-\d\d-\d\d$/.test(day) && !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day
    if (r.kind !== kind || !what || !validDay || day < today || day > addDays(today, 60)) return
    const time = typeof r.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time) ? r.time : null
    if (d.store.db.prepare('SELECT 1 FROM mail_dates WHERE kind = ? AND lower(what) = lower(?) AND day = ?').get(kind, what, day)) return
    // A parcel still pending (not yet acted on) given a day within 14 days of its old one moves and is announced again: "delayed to Monday".
    // Bills never move: next month's bill from the same biller is a new bill.
    // shortcut: identity is kind + name, so two orders of the same thing a few days apart merge, and a "delivered" mail cancels nothing; add an order id if that bites.
    if (kind === 'parcel' && d.store.db.prepare("UPDATE mail_dates SET day = ?, time = ?, status = 'new', mail_id = ? WHERE id = (SELECT id FROM mail_dates WHERE kind = 'parcel' AND lower(what) = lower(?) AND status IN ('new', 'sent') AND abs(julianday(day) - julianday(?)) <= 14 ORDER BY abs(julianday(day) - julianday(?)), id LIMIT 1)").run(day, time, mailId, what, day, day).changes) return
    d.store.db.prepare('INSERT INTO mail_dates (mail_id, kind, what, day, time, at) VALUES (?, ?, ?, ?, ?, ?)').run(mailId, kind, what, day, time, nowIso)
  } catch (e) { console.error('mail date failed', e instanceof Error ? e.message : e) }
}

// Runs fn with label ids; a 400/404 means a cached id went stale, so rebuild the cache and retry once.
async function withLabels<T>(gmail: Gmail, names: string[], fn: (ids: Record<string, string>) => Promise<T>): Promise<T> {
  try { return await fn(await gmail.ensureLabels(names)) } catch (e) {
    const status = (e as { status?: number }).status
    if (status !== 400 && status !== 404) throw e
    gmail.resetLabels()
    return fn(await gmail.ensureLabels(names))
  }
}

export type SyncResult = { seen: number; triaged: number; byAction: Record<string, number> }

// opts: a one-off backfill (Robin 2026-10-29) widens the window; the tick uses the defaults.
export async function syncMail(d: MailDeps, nowIso: string, opts: { query?: string; max?: number; since?: string } = {}): Promise<SyncResult> {
  const { store, gmail, jev } = d
  const skipped = (d.skipped ??= new Set())
  const since = opts.since ?? store.getSetting('mail_since', nowIso)
  const ids = await gmail.listInbox(opts.query ?? 'in:inbox newer_than:2d', opts.max ?? 50)
  const known = new Set((store.db.prepare('SELECT gmail_id FROM mail').all() as { gmail_id: string }[]).map((r) => r.gmail_id))
  const fresh = ids.filter((id) => !known.has(id) && !skipped.has(id)).reverse() // list is newest first; work oldest first
  const out: SyncResult = { seen: ids.length, triaged: 0, byAction: {} }
  for (const id of fresh) {
    try {
      const m = await gmail.getMessage(id)
      const receivedAt = new Date(m.internalDate).toISOString()
      if (receivedAt < since) { skipped.add(id); continue }
      const from = parseFrom(m.from)
      const r = await jev.ask(m)
      const safe = safeSenders(store).includes(from.addr)
      const rule = senderRules(store)[from.addr]?.action
      const w = watchFor(store, from.addr)
      // A trash rule never applies to a safe sender; a watched sender is never trashed as spam by the model.
      const dec = decide(r.answers, safe || !!w, isQuiet(from.addr), MAIL_ACTIONS.includes(rule) && !(rule === 'trash' && safe) ? rule : undefined)
      // Gmail first: a failure leaves no row, so the next sync retries the whole mail.
      if (dec.action === 'trash') await gmail.trash(id)
      else if (dec.labels.length || dec.archive) {
        await withLabels(gmail, dec.labels, (ids) => gmail.modify(id, dec.labels.map((l) => ids[l]), dec.archive ? ['INBOX'] : []))
      }
      const rowId = Number(store.db.prepare(
        `INSERT INTO mail (gmail_id, thread_id, from_addr, from_name, subject, received_at, side, side_label, project, action, deadline, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, m.threadId, from.addr, from.name, m.subject || '(no subject)', receivedAt, dec.side, dec.sideLabel, dec.project, dec.action, dec.deadline ? 1 : 0, nowIso).lastInsertRowid)
      logJudgment(store.db, {
        source: 'email', question: 'mail.triage', version: MAIL_QUESTIONS_VERSION, payload: r.payload, answer: JSON.stringify(r.raw),
        model: r.model, action: dec.action, recordType: 'mail', recordId: rowId, at: nowIso,
      })
      if (dec.action === 'book') await bookFromMail(d, m, rowId, nowIso)
      if (dec.dated) await dateFromMail(d, m, rowId, dec.dated, nowIso)
      if (w && dec.action !== 'trash') {
        try {
          const who = `${from.name || from.addr} — ${clip(m.subject || '(no subject)', 80)}`
          const meeting = await meetingPing(d, { id: rowId, thread_id: m.threadId }, m, `📧 ${w.label}: ${who}`, nowIso, londonNow(nowIso))
          await (meeting ? d.notify?.(meeting.text, meeting.keys) : d.notify?.(`📧 ${w.label} replied: ${who}`))
        } catch (e) { console.error('mail watch ping failed', e instanceof Error ? e.message : e) }
      }
      out.triaged++
      out.byAction[dec.action] = (out.byAction[dec.action] ?? 0) + 1
    } catch (e) {
      console.error('mail sync error', id, e instanceof Error ? e.message : e)
    }
  }
  await closeDealtWith(d)
  return out
}

// An open needs-reply / important row is done once Robin has answered in Gmail (a SENT message after it) or taken the mail out of the inbox. Read/unread changes nothing.
// A Gmail error on one thread leaves that row open; this never throws.
async function closeDealtWith(d: MailDeps): Promise<void> {
  try {
    // Every open row, one Gmail call per thread: open needs-reply mail is a handful, and a cap would never reach the oldest.
    const rows = d.store.db.prepare("SELECT id, gmail_id, thread_id, received_at FROM mail WHERE status = 'open' AND action IN ('needs_reply','important') ORDER BY id DESC").all() as { id: number; gmail_id: string; thread_id: string; received_at: string }[]
    const threads = new Map<string, ReturnType<MailDeps['gmail']['getThread']>>()
    for (const r of rows) {
      try {
        if (!threads.has(r.thread_id)) threads.set(r.thread_id, d.gmail.getThread(r.thread_id))
        const msgs = await threads.get(r.thread_id)!
        const own = msgs.find((m) => m.id === r.gmail_id)
        const at = own?.internalDate || Date.parse(r.received_at)
        const answered = msgs.some((m) => m.labelIds.includes('SENT') && m.internalDate > at)
        if (answered || !own?.labelIds.includes('INBOX')) d.store.db.prepare("UPDATE mail SET status = 'done' WHERE id = ? AND status = 'open'").run(r.id)
      } catch (e) {
        // 404: the thread was deleted for good, so it's dealt with. Anything else may be a hiccup: leave it open.
        if ((e as { status?: number }).status === 404) d.store.db.prepare("UPDATE mail SET status = 'done' WHERE id = ? AND status = 'open'").run(r.id)
        else console.error('mail close check failed', r.id, e instanceof Error ? e.message : e)
      }
    }
  } catch (e) { console.error('mail close failed', e instanceof Error ? e.message : e) }
}

type Row = { id: number; gmail_id: string; thread_id: string; from_addr: string; from_name: string | null; subject: string; action: string; status: string; project: string | null; side: string; side_label: string | null; draft_id: string | null }
const getRow = (store: Store, id: number): Row => {
  const r = store.db.prepare('SELECT * FROM mail WHERE id = ?').get(id) as Row | undefined
  if (!r) throw new MailError(404, 'no such mail')
  return r
}

export async function undoMail(d: MailDeps, id: number): Promise<void> {
  const r = getRow(d.store, id)
  if (r.status === 'undone') throw new MailError(409, 'already undone')
  if (r.action === 'trash') {
    await d.gmail.untrash(r.gmail_id)
    await d.gmail.modify(r.gmail_id, ['INBOX'], [])
    const safe = new Set(safeSenders(d.store))
    safe.add(r.from_addr)
    d.store.setSetting('mail_safe_senders', JSON.stringify([...safe]))
  } else {
    await withLabels(d.gmail, ALL_LABELS, (ids) => d.gmail.modify(r.gmail_id, ['INBOX'], ALL_LABELS.map((l) => ids[l])))
  }
  d.store.db.prepare("UPDATE mail SET status = 'undone' WHERE id = ?").run(id)
  revokeKey(d.store.db, `mail:${id}`, new Date().toISOString()) // his tap paid CHARISMA + gold; undoing it takes that back
  // Undo means the rule that filed it was wrong.
  const rules = senderRules(d.store)
  if (r.from_addr in rules) { delete rules[r.from_addr]; saveRules(d.store, rules) }
}

// His own action cleared a mail (a Done tap or a re-file): CHARISMA +2, 1 gold, 20 xp a day. A sync that notices it is done never calls this.
const mailCleared = (db: DatabaseSync, id: number, at: string): void => void award(db, { key: `mail:${id}`, stat: 'CHARISMA', xp: 2, gold: 1, at, capKey: 'mail', cap: 20 })

export const RELABEL_ACTIONS: readonly MailAction[] = ['needs_reply', 'important', 'receipt', 'newsletter', 'book', 'trash', 'none']

// "Wrong label": re-files one mail as `action`, records the correction, and makes it the rule for that sender.
export async function relabelMail(d: MailDeps, id: number, action: MailAction, nowIso: string): Promise<{ ok: true; book: Book | null }> {
  const r = getRow(d.store, id)
  const { labels, archive } = labelsFor(action, r.side_label === 'work' || r.side_label === 'life' ? r.side_label : null)
  // Gmail first: a failure leaves the row as it was.
  if (r.action === 'trash' && r.status !== 'undone') await d.gmail.untrash(r.gmail_id)
  await withLabels(d.gmail, ALL_LABELS, (ids) => d.gmail.modify(
    r.gmail_id,
    [...labels.map((l) => ids[l]), ...(archive || action === 'trash' ? [] : ['INBOX'])],
    [...ALL_LABELS.filter((l) => !labels.includes(l)).map((l) => ids[l]), ...(archive ? ['INBOX'] : [])],
  ))
  if (action === 'trash') await d.gmail.trash(r.gmail_id)
  const { db } = d.store
  db.prepare('UPDATE mail SET action = ?, status = ? WHERE id = ?').run(action, action === 'needs_reply' || action === 'important' ? 'open' : 'done', id)
  if (action !== 'needs_reply' && action !== 'important') mailCleared(db, id, nowIso)
  else revokeKey(db, `mail:${id}`, nowIso) // moved back to open: the clearing it paid for is undone
  if (r.action !== action) {
    for (const j of db.prepare("SELECT id FROM judgments WHERE record_type = 'mail' AND record_id = ?").all(id) as { id: number }[]) {
      db.prepare("INSERT INTO corrections (judgment_id, field, from_value, to_value, at) VALUES (?, 'action', ?, ?, ?)").run(j.id, r.action, action, nowIso)
    }
  }
  if (!(action === 'trash' && safeSenders(d.store).includes(r.from_addr))) {
    saveRules(d.store, { ...senderRules(d.store), [r.from_addr]: { action, at: nowIso } })
  }
  let book: Book | null = null
  if (action === 'book') try { book = await bookFromMail(d, await d.gmail.getMessage(r.gmail_id), id, nowIso) } catch { /* mail stays filed */ }
  return { ok: true, book }
}

// Manual retry of the book extraction for a mail filed as a book.
export async function bookFromMailId(d: MailDeps, id: number, nowIso: string): Promise<{ book: Book | null }> {
  const r = getRow(d.store, id)
  if (r.action !== 'book' || r.status === 'undone') throw new MailError(409, 'not filed as a book alert')
  return { book: await bookFromMail(d, await d.gmail.getMessage(r.gmail_id), id, nowIso) }
}

// The whole thread: lists show one row per thread, so an older open row would otherwise pop up in its place.
export function doneMail(store: Store, id: number): void {
  const r = getRow(store, id)
  mailCleared(store.db, id, new Date().toISOString())
  store.db.prepare("UPDATE mail SET status = 'done' WHERE id = ? OR (thread_id = ? AND side = ? AND status = 'open')").run(id, r.thread_id, r.side)
}

const hdr = (v: string) => v.replace(/[\r\n]+/g, ' ').trim()
const encSubject = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`)

// Plain-text reply as a base64url RFC 2822 message.
export function buildRaw(m: Mail, text: string): string {
  const to = hdr(m.replyTo || m.from)
  const subject = hdr(m.subject).replace(/^(re:\s*)+/i, '')
  const head = [`To: ${to}`, `Subject: ${encSubject(`Re: ${subject}`)}`]
  if (m.messageId) head.push(`In-Reply-To: ${hdr(m.messageId)}`, `References: ${hdr(m.messageId)}`)
  head.push('MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64')
  return Buffer.from(`${head.join('\r\n')}\r\n\r\n${Buffer.from(text).toString('base64')}`).toString('base64url')
}

const drafting = new Map<number, Promise<{ text: string; draftUrl: string }>>()

// One draft per email: a second tap, or one after leaving the page mid-draft, must not make a second Gmail draft.
export function draftReply(d: MailDeps, id: number, instruction?: string): Promise<{ text: string; draftUrl: string }> {
  const running = drafting.get(id)
  if (running) return running
  const p = writeDraft(d, id, instruction).finally(() => drafting.delete(id))
  drafting.set(id, p)
  return p
}

async function writeDraft(d: MailDeps, id: number, instruction?: string): Promise<{ text: string; draftUrl: string }> {
  if (!d.ai) throw new Error('no ai')
  const r = getRow(d.store, id)
  if (r.draft_id && await d.gmail.draftExists(r.draft_id)) return { text: '', draftUrl: DRAFTS_URL }
  const m = await d.gmail.getMessage(r.gmail_id)
  const vault = r.project ? MAIL_PROJECTS[r.project]?.vault ?? null : null
  const text = await d.ai.draftReply({ email: { from: m.from, subject: m.subject, body: m.body }, vault, ...(instruction ? { instruction } : {}) })
  const draftId = await d.gmail.createDraft(r.thread_id, buildRaw(m, text))
  d.store.db.prepare('UPDATE mail SET draft_id = ? WHERE id = ?').run(draftId, id)
  return { text, draftUrl: DRAFTS_URL }
}

// What Lily may show the understand model: id, sender and subject of open needs-reply / important mail from the last 7 days, newest first, at most 10. Never the body.
export function openMail(store: Store, nowIso: string): { id: number; from: string; subject: string }[] {
  const since = new Date(Date.parse(nowIso) - 7 * 86_400_000).toISOString()
  const rows = store.db.prepare("SELECT id, from_addr, from_name, subject FROM mail WHERE status = 'open' AND action IN ('needs_reply','important') AND received_at >= ? ORDER BY received_at DESC, id DESC LIMIT 10").all(since) as { id: number; from_addr: string; from_name: string | null; subject: string }[]
  return rows.map((r) => ({ id: r.id, from: clip(r.from_name || r.from_addr, 60), subject: clip(r.subject, 100) }))
}
