import { readFileSync } from 'node:fs'
import { canReadCalendar, canWriteCalendar, createCalendarAdd, createEventsBetween, forgetSeen, seedSeen } from '../calendar.js'
import { parseEnv } from 'node:util'
import { HUB_DIR } from '../paths.js'
import { join } from 'node:path'
import type { Ai } from '../ai.js'
import { localDay } from '../day.js'
import type { Store } from '../store.js'
import { mailDigestTick, buildDigest } from './digest.js'
import { createGmail } from './gmail.js'
import { createMailAuth, type MailConfig } from './oauth.js'
import type { MailAction } from './triage.js'
import { createJev, type Jev } from './questions.js'
import { meetingAdd, meetingFree, meetingInstruction } from './meeting.js'
import { MailError, bookFromMailId, doneMail, draftReply, openMail, addWatch, listRules, listWatch, relabelMail, removeWatch, removeRule, syncMail, threadUrl, undoMail, type MailDeps, type SyncResult } from './sync.js'

export const SYNC_EVERY_MS = 10 * 60_000

export interface MailEnv { GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string; GMAIL_ADDRESS?: string; TYPESAFE_API_KEY?: string }

// Jev key: env first, else ~/.config/typesafe-key.
export function envFileValue(name: string, file = join(HUB_DIR, '.env')): string | null {
  try { return parseEnv(readFileSync(file, 'utf8'))[name]?.trim() || null } catch { return null } // no file, a bad file or no such line = off
}
export function jevKey(_env: MailEnv, file?: string): string | null { return envFileValue('TYPESAFE_API_KEY', file) } // the launch environment is never read

export function mailConfig(env: MailEnv): MailConfig {
  return { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, address: env.GMAIL_ADDRESS ?? '' }
}

type Row = { id: number; thread_id: string; from_addr: string; from_name: string | null; subject: string; received_at: string; action: string; status: string; deadline: number; project: string | null; draft_id: string | null; at: string }
const FILED: Record<string, 'receipts' | 'newsletters' | 'books' | 'spam'> = { receipt: 'receipts', newsletter: 'newsletters', book: 'books', trash: 'spam' }

// Mail on only when Google client id + secret and a Jev key are all present; `missing` names what isn't (never a value).
export function buildMail(store: Store, ai: Ai | undefined, env: MailEnv, key: string | null = jevKey(env), notify?: MailDeps['notify']): { mail: MailService | null; missing: string[] } {
  const cfg = mailConfig(env)
  const missing = [!cfg.clientId && 'client id', !cfg.clientSecret && 'client secret', !cfg.address && 'gmail address', !key && 'jev key'].filter(Boolean) as string[]
  return { mail: missing.length ? null : createMail(store, ai, cfg, createJev(key!), notify), missing }
}

export function createMail(store: Store, ai: Ai | undefined, cfg: MailConfig, jev: Jev | null, notify?: MailDeps['notify']) {
  const auth = createMailAuth(store, cfg)
  const gmail = createGmail(store, auth.gmailToken, cfg.fetch)
  const status = () => (auth.configured ? auth.status() : '')
  const events = createEventsBetween({ token: auth.gmailToken, hasScope: () => canReadCalendar({ status, scopes: auth.scopes }), fetch: cfg.fetch })
  const calendarAdd = createCalendarAdd({ token: auth.gmailToken, hasScope: () => canWriteCalendar({ status, scopes: auth.scopes }), fetch: cfg.fetch, onAdded: (e) => seedSeen(store, e) })
  const deps: MailDeps = { store, gmail, jev: jev ?? { ask: async () => { throw new Error('jev not configured') } }, ai, notify, events, calendarAdd }
  const connected = () => auth.configured && auth.status() === 'ok'
  // The tick and POST /api/mail/sync share one running sync instead of starting a second.
  let running: Promise<SyncResult> | null = null
  const sync = (nowIso: string): Promise<SyncResult> => (running ??= syncMail(deps, nowIso).finally(() => { running = null }))

  return {
    app: auth.app,
    configured: auth.configured,
    connected,
    token: auth.gmailToken,
    scopes: auth.scopes,
    status: () => (auth.configured ? auth.status() || 'disconnected' : 'off'),
    sync,
    rules: () => listRules(store),
    removeRule: (sender: string) => removeRule(store, sender),
    watch: () => listWatch(store),
    addWatch: (match: string, label: string) => addWatch(store, match, label, new Date().toISOString()),
    removeWatch: (match: string) => removeWatch(store, match),
    undo: (id: number) => undoMail(deps, id),
    done: (id: number) => doneMail(store, id),
    relabel: (id: number, action: MailAction) => relabelMail(deps, id, action, new Date().toISOString()),
    bookFromMail: (id: number) => bookFromMailId(deps, id, new Date().toISOString()),
    draft: (id: number, instruction?: string) => draftReply(deps, id, instruction),
    // The meeting keys under a watched sender's meeting ping (mt:a / mt:f / mt:d).
    events,
    seedCalendar: (e: Parameters<typeof seedSeen>[1]) => seedSeen(store, e),
    forgetCalendar: (id: string) => forgetSeen(store, id),
    meetingAdd: (id: number, nowIso?: string) => meetingAdd(deps, id, calendarAdd, nowIso),
    meetingFree: (id: number, nowIso?: string) => meetingFree(deps, id, nowIso),
    meetingInstruction: (id: number, nowIso?: string) => meetingInstruction(deps, id, nowIso),
    openMail: (nowIso: string) => (connected() ? openMail(store, nowIso) : []),
    // One email, read live from Gmail for the in-app reader (plain text, 20000 chars max).
    async message(id: number) {
      const r = store.db.prepare('SELECT gmail_id, thread_id, from_addr, from_name, subject, received_at FROM mail WHERE id = ?').get(id) as { gmail_id: string; thread_id: string; from_addr: string; from_name: string | null; subject: string; received_at: string } | undefined
      if (!r) throw new MailError(404, 'no such email')
      const m = await gmail.getMessage(r.gmail_id, 20000)
      return { fromName: r.from_name || r.from_addr, fromAddr: r.from_addr, subject: r.subject, receivedAt: r.received_at, body: m.body, threadUrl: threadUrl(r.thread_id) }
    },
    digest: (nowIso: string, onDemand = false) => buildDigest(store, nowIso, onDemand),

    // Fire-and-forget from the tick (every 10 min): a slow sync must not hold up breaks or reminders.
    syncTick(nowIso: string): void {
      if (!connected()) return
      const last = store.getSetting('mail_sync_at', '')
      if (last && Date.parse(nowIso) - Date.parse(last) < SYNC_EVERY_MS) return
      store.setSetting('mail_sync_at', nowIso) // before the run: a failing sync waits its 10 minutes too
      sync(nowIso).catch((e) => console.error('mail sync error', e instanceof Error ? e.message : e))
    },
    // Awaited in the tick chain: the daily digest.
    async digestTick(nowIso: string, send: Parameters<typeof mailDigestTick>[2]) {
      if (auth.configured) await mailDigestTick(store, nowIso, send)
    },

    // What /api/mail returns.
    view(side: 'work' | 'life', nowIso: string) {
      const base = { configured: auth.configured, connected: connected(), status: auth.configured ? auth.status() || 'disconnected' : 'off', calendarWrite: canWriteCalendar({ status: () => (auth.configured ? auth.status() : ''), scopes: auth.scopes }) }
      const empty = { items: [], filed: { receipts: 0, newsletters: 0, books: 0, spam: 0 }, actions: [], arrived: { count: 0, items: [] } }
      if (!base.configured) return { ...base, ...empty }
      const items = (store.db.prepare("SELECT * FROM mail WHERE side = ? AND status = 'open' AND action IN ('needs_reply','important') AND id IN (SELECT MAX(id) FROM mail WHERE side = ? AND status = 'open' AND action IN ('needs_reply','important') GROUP BY thread_id) ORDER BY received_at DESC, id DESC LIMIT 10").all(side, side) as Row[]).map((r) => ({
        id: r.id, fromName: r.from_name || r.from_addr, fromAddr: r.from_addr, subject: r.subject, reason: r.action as 'needs_reply' | 'important',
        deadline: !!r.deadline, project: r.project, receivedAt: r.received_at, threadUrl: threadUrl(r.thread_id), hasDraft: !!r.draft_id,
      }))
      const day = localDay(nowIso)
      const today = (store.db.prepare('SELECT * FROM mail WHERE at >= ? ORDER BY id').all(new Date(Date.parse(nowIso) - 36 * 3_600_000).toISOString()) as Row[]).filter((r) => localDay(r.at) === day)
      const arrivedRows = (store.db.prepare('SELECT * FROM mail WHERE side = ? AND received_at >= ? ORDER BY received_at DESC, id DESC').all(side, new Date(Date.parse(nowIso) - 36 * 3_600_000).toISOString()) as Row[]).filter((r) => localDay(r.received_at) === day)
      // Everything that came in today on this side; what needs him is already listed above it.
      const arrived = { count: arrivedRows.length, items: arrivedRows.filter((r) => r.action !== 'needs_reply' && r.action !== 'important').slice(0, 20).map((r) => ({
        id: r.id, fromName: r.from_name || r.from_addr, subject: r.subject, action: r.action, receivedAt: r.received_at, threadUrl: threadUrl(r.thread_id),
      })) }
      const filed = { receipts: 0, newsletters: 0, books: 0, spam: 0 }
      const actions: { id: number; fromName: string; subject: string; action: string; status: string }[] = []
      for (const r of today) {
        const k = FILED[r.action]
        if (!k) continue
        filed[k]++
        actions.push({ id: r.id, fromName: r.from_name || r.from_addr, subject: r.subject, action: r.action, status: r.status })
      }
      return { ...base, items, filed, actions, arrived }
    },
  }
}
export type MailService = ReturnType<typeof createMail>
export { createJev }
