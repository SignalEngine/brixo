// "Allow this from now on" for Brixo's laptop. Order is deny-first: the laptop refuses money pages before it ever asks (dispatch.py),
// then only an ALLOW LIST of final words can ever match (never a destructive name), then a routine rule, a button rule, an app rule, then the allow-all switch.
// A missing app or word never matches: it asks, as it always did.
import type { DatabaseSync } from 'node:sqlite'

export type Kind = 'routine' | 'button' | 'app'
export type Rule = { id: number; kind: Kind; routineId: number | null; app: string; word: string | null; createdAt: string; uses: number; lastUsed: string | null }
export type Ask = { id: number; routineId: number | null; app: string; word: string; element: string; at: string; grantable: boolean; browser: boolean; used: boolean }

const ASK_MS = 30 * 60_000
const KEEP = 20
// The only words a rule can ever press. Every other final word (delete, remove, confirm, ok, pay...) always asks.
export const GRANT_WORDS = ['send', 'post', 'reply', 'publish']
// Never auto-press when the control's full name or its window title says one of these (checked on the untruncated strings, at ask time).
// Unanchored stems (R9-1): a false match ("Scorecard", "information") only means a question; a missed one would press on a payment page ("Alipay", "Repayment", "Autodelete").
const NEVER = /\bbin\b|delet|remov|eras|clear|wipe|empt|trash|discard|uninstall|reset|cancel|unsubscrib|terminat|destroy|revok|deactivat|disabl|suspend|purg|format|clos\w*\s+(\w+\s+)?account/i
// Money stems: a window title with one of these is never auto-pressed.
const MONEY = /pay|order|checkout|purchas|buy|transfer|money|bank|card|subscri|invoice|billing/i
// The control's WHOLE name, trimmed and without surrounding punctuation, lower case.
const plain = (s: string) => s.trim().replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '').toLowerCase()
/** Can a rule ever press this? Only a control whose WHOLE name is exactly send, post, reply or publish, and nothing destructive in its name or money/destructive in its window title. */
export function grantable(word: string | null | undefined, element: string, window: string | null | undefined): boolean {
  const w = (word ?? '').toLowerCase()
  if (/\p{Sc}/u.test(element)) return false // a currency sign in the name: "Send £"
  return GRANT_WORDS.includes(w) && plain(element) === w && !NEVER.test(element) && !NEVER.test(window ?? '') && !MONEY.test(window ?? '')
}
// Store apps (Calculator, Settings, Mail...) all run under this one program, so a rule for it would cover every one of them.
// The only apps an "everything in this app" rule can cover: each one is a messaging or mail program. Any other app (a browser, a store app) gets a routine or button rule only.
export const KNOWN_APPS = ['teams.exe', 'ms-teams.exe', 'outlook.exe', 'olk.exe', 'slack.exe', 'whatsapp.exe', 'discord.exe']
const NO_GRANT_APPS = ['applicationframehost.exe']
const NAMES: Record<string, string> = { 'ms-teams.exe': 'Teams', 'teams.exe': 'Teams', 'outlook.exe': 'Outlook', 'olk.exe': 'Outlook', 'chrome.exe': 'Chrome', 'msedge.exe': 'Edge', 'firefox.exe': 'Firefox', 'brave.exe': 'Brave', 'opera.exe': 'Opera', 'slack.exe': 'Slack', 'whatsapp.exe': 'WhatsApp' }
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export const appName = (app: string) => NAMES[app.toLowerCase()] ?? cap(app.toLowerCase().replace(/\.exe$/, ''))
export const wordName = cap

type Row = Record<string, any>
const toRule = (r: Row): Rule => ({ id: r.id, kind: r.kind, routineId: r.routine_id, app: r.app, word: r.word, createdAt: r.created_at, uses: r.uses, lastUsed: r.last_used })
const toAsk = (r: Row): Ask => ({ id: r.id, routineId: r.routine_id, app: r.app, word: r.word, element: r.element, at: r.at, grantable: r.grantable === 1, browser: r.browser !== 0, used: r.used === 1 })

export const allowAll = (db: DatabaseSync): boolean => (db.prepare("SELECT value FROM settings WHERE key = 'laptop_allow_all'").get() as { value: string } | undefined)?.value === '1'
export const setAllowAll = (db: DatabaseSync, on: boolean) => void db.prepare("INSERT INTO settings (key, value) VALUES ('laptop_allow_all', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(on ? '1' : '0')

/** The label for a press: what the Telegram line and the recent list say. */
export function labelOf(rule: Rule | 'all', routine: string | null): string {
  if (rule === 'all') return 'Allow everything is on'
  if (rule.kind === 'routine') return `allowed for ${routine ?? 'this routine'}`
  if (rule.kind === 'button') return `allowed: ${wordName(rule.word ?? '')} in ${appName(rule.app)}`
  return `allowed: everything in ${appName(rule.app)}`
}

/** The rule (or 'all') that lets this final button press without a yes, else null. Never without an app and a grantable word (allow list, own name, no destructive name or title). */
export function allowedBy(db: DatabaseSync, q: { routineId: number | null; app?: string | null; word?: string | null; element?: string | null; window?: string | null }): Rule | 'all' | null {
  const app = (q.app ?? '').toLowerCase()
  const word = (q.word ?? '').toLowerCase()
  if (!app || NO_GRANT_APPS.includes(app) || !grantable(word, q.element ?? '', q.window)) return null
  const rules = db.prepare('SELECT * FROM laptop_allow WHERE app = ? ORDER BY id').all(app).map(toRule)
  const hit = (k: Kind, ok: (r: Rule) => boolean) => rules.find((r) => r.kind === k && ok(r))
  return (q.routineId !== null ? hit('routine', (r) => r.routineId === q.routineId && r.word === word) : undefined)
    ?? hit('button', (r) => r.word === word)
    ?? hit('app', () => true)
    ?? (allowAll(db) ? 'all' : null)
}

/** One press a rule allowed: a log row (newest 20 kept), and the rule's use count. `maybe`: the laptop did not answer, so it may not have pressed: logged, not counted. */
export function logPress(db: DatabaseSync, p: Rule | 'all', q: { routineId: number | null; routine: string | null; app: string; element: string }, at: string, maybe = false): string {
  const label = labelOf(p, q.routine)
  db.prepare('INSERT INTO laptop_allow_log (rule_id, label, at, routine_id, app, element) VALUES (?, ?, ?, ?, ?, ?)').run(p === 'all' ? null : p.id, maybe ? `maybe pressed, no answer: ${label}` : label, at, q.routineId, q.app.toLowerCase(), q.element.slice(0, 40))
  db.prepare('DELETE FROM laptop_allow_log WHERE id NOT IN (SELECT id FROM laptop_allow_log ORDER BY id DESC LIMIT ?)').run(KEEP)
  if (p !== 'all' && !maybe) db.prepare('UPDATE laptop_allow SET uses = uses + 1, last_used = ? WHERE id = ?').run(at, p.id)
  return label
}

/** Every ask Robin was actually asked (or a scheduled run paused at), even one with no app or word: it is then the newest and not grantable. Full strings are judged here; only 40 characters of the name are kept. */
export function recordAsk(db: DatabaseSync, a: { routineId: number | null; app?: string | null; word?: string | null; element: string; window?: string | null; browser?: boolean | null; usable?: boolean }, at: string): number { // usable false: the asking run could never use a rule, so nothing is offered
  const app = (a.app ?? '').toLowerCase()
  const word = (a.word ?? '').toLowerCase()
  const ok = a.usable !== false && !!app && !NO_GRANT_APPS.includes(app) && grantable(word, a.element, a.window)
  const id = Number(db.prepare('INSERT INTO laptop_asks (routine_id, app, word, element, at, grantable, browser) VALUES (?, ?, ?, ?, ?, ?, ?)').run(a.routineId, app, word, a.element.slice(0, 40), at, ok ? 1 : 0, a.browser === false ? 0 : 1).lastInsertRowid) // a missing browser flag counts as a browser
  db.prepare('DELETE FROM laptop_asks WHERE id NOT IN (SELECT id FROM laptop_asks ORDER BY id DESC LIMIT ?)').run(KEEP)
  return id
}
export const askById = (db: DatabaseSync, id: number): Ask | null => { const r = db.prepare('SELECT * FROM laptop_asks WHERE id = ?').get(id); return r ? toAsk(r) : null }
/** Under 30 minutes old (judged at the time you call it), else null. */
export const fresh = (a: Ask | null, nowMs: number): Ask | null => (a && nowMs - Date.parse(a.at) <= ASK_MS ? a : null)

export type Saved = { rule: Rule; dup: boolean }
const findRule = (db: DatabaseSync, kind: Kind, routineId: number | null, app: string, word: string | null) => { const r = db.prepare('SELECT * FROM laptop_allow WHERE kind = ? AND routine_id IS ? AND app = ? AND word IS ?').get(kind, routineId, app, word); return r ? toRule(r) : null }
/** Save a rule from an ask. Null: not allowed (not grantable, an app rule in a browser, a routine that is gone). One rule per (kind, routine, app, word). An ask saves once. */
export function saveRule(db: DatabaseSync, kind: Kind, ask: Ask, at: string): Saved | null {
  if (!ask.grantable || ask.used) return null
  if (kind === 'app' && !KNOWN_APPS.includes(ask.app)) return null
  if (kind === 'routine' && (ask.routineId === null || !db.prepare('SELECT 1 FROM laptop_routines WHERE id = ?').get(ask.routineId))) return null
  const routineId = kind === 'routine' ? ask.routineId : null
  const word = kind === 'app' ? null : ask.word
  db.exec('BEGIN IMMEDIATE')
  try {
    const old = findRule(db, kind, routineId, ask.app, word)
    if (old) { db.exec('COMMIT'); return { rule: old, dup: true } }
    const id = Number(db.prepare('INSERT INTO laptop_allow (kind, routine_id, app, word, created_at) VALUES (?, ?, ?, ?, ?)').run(kind, routineId, ask.app, word, at).lastInsertRowid)
    db.prepare('UPDATE laptop_asks SET used = 1 WHERE id = ?').run(ask.id)
    db.exec('COMMIT')
    return { rule: toRule(db.prepare('SELECT * FROM laptop_allow WHERE id = ?').get(id)!), dup: false }
  } catch (e) { db.exec('ROLLBACK'); throw e }
}

export const deleteRule = (db: DatabaseSync, id: number): boolean => Number(db.prepare('DELETE FROM laptop_allow WHERE id = ?').run(id).changes) > 0

/** What the Hub page shows. A rule whose routine was replaced has routine "(routine replaced)". */
export function listAllow(db: DatabaseSync) {
  const rules = db.prepare('SELECT a.*, r.name AS routine_name FROM laptop_allow a LEFT JOIN laptop_routines r ON r.id = a.routine_id ORDER BY a.id').all() as Row[]
  const recent = db.prepare('SELECT l.*, r.name AS routine_name FROM laptop_allow_log l LEFT JOIN laptop_routines r ON r.id = l.routine_id ORDER BY l.id DESC LIMIT ?').all(KEEP) as Row[]
  return {
    all: allowAll(db),
    rules: rules.map((r) => ({ id: r.id, kind: r.kind, routine: r.routine_id === null ? null : r.routine_name ?? '(routine replaced)', app: r.app, appName: appName(r.app), word: r.word, createdAt: r.created_at, uses: r.uses, lastUsed: r.last_used })),
    recent: recent.map((r) => ({ at: r.at, routine: r.routine_id === null ? null : r.routine_name ?? '(routine replaced)', app: r.app, appName: appName(r.app), element: r.element, label: r.label })),
  }
}

export const EXPIRED = "That's expired. Allow it the next time it asks."
/** Save a rule from an ask (a Telegram tap or a spoken scope) and say what happened. Never presses anything. `now` is read at SAVE time. */
export function allowFromAsk(db: DatabaseSync, kind: Kind, askId: number, now: () => number): string {
  const ask = fresh(askById(db, askId), now())
  if (!ask) return EXPIRED
  if (ask.used) return findRule(db, kind, kind === 'routine' ? ask.routineId : null, ask.app, kind === 'app' ? null : ask.word) ? 'Already allowed.' : EXPIRED // an ask is single-use: a deleted rule is not revived by a late tap
  const saved = saveRule(db, kind, ask, new Date(now()).toISOString())
  if (!saved) return 'Not saved.'
  if (saved.dup) return 'Already allowed.'
  const what = kind === 'app' ? `everything in ${appName(ask.app)}` : `${wordName(ask.word)} in ${appName(ask.app)}`
  const name = kind === 'routine' ? (db.prepare('SELECT name FROM laptop_routines WHERE id = ?').get(ask.routineId) as { name: string } | undefined)?.name : null
  return `Saved. ${name ? `Your ${name} routine` : 'Your routines'} will press ${what} without asking. Only recorded routines press allowed buttons, and only when every step before ran as recorded. Remove it on the Hub laptop page.`
}

/** The spoken question for one ask: ONE scope, a strict yes/no through the same confirm as every laptop yes. A routine ask saves a routine rule, a live ask a button rule.
 *  The wider "everything in this app" scope is only offered by the Telegram and Hub chat buttons. Anything but a clear yes saves nothing. */
export async function askScope(db: DatabaseSync, ask: Ask, now: () => number, confirm: (q: string) => Promise<boolean | 'allow'>, alive: () => boolean = () => true): Promise<string> {
  if (!ask.grantable || ask.used || !fresh(ask, now())) return 'Not saved.'
  const routine = ask.routineId === null ? null : (db.prepare('SELECT name FROM laptop_routines WHERE id = ?').get(ask.routineId) as { name: string } | undefined)?.name ?? null
  const where = appName(ask.app), what = wordName(ask.word)
  const heard = await confirm(routine ? `Allow ${what} in ${where} for ${routine} from now on? Yes or no?` : `Allow ${what} in ${where} every time? Yes or no?`).catch(() => false)
  if (!alive() || (heard !== true && heard !== 'allow')) return 'Not saved.' // stopped while he thought, or not a clear yes
  return allowFromAsk(db, routine ? 'routine' : 'button', ask.id, now)
}
