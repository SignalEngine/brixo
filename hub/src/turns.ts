import type { DatabaseSync } from 'node:sqlite'
import { basename } from 'node:path'
import { clip } from './ai.js'
import { localDay } from './day.js'
import { eventLabel, eventsOn, type LilyEvent } from './events.js'

// What he calls the assistant (Settings). Internal names like who: 'lily' stay.
export const assistantName = (s: { getSetting(k: string, d: string): string }): string => s.getSetting('assistant_name', 'Brixo')

// One conversation with Lily across Telegram, the app, voice calls and sessions.
export type TurnSource = 'telegram' | 'app' | 'talk' | 'say' | 'push'
export type TurnMedia = { kind: 'photo' | 'video' | 'doc'; path: string; name: string; foreign?: boolean }
export type TurnKey = { text: string; data: string; pair?: true } // pair: Telegram lays these keys out two to a row
export type Turn = { at: string; source: TurnSource; who: 'james' | 'lily'; text: string }

const KEEP_DAYS = 30
const DAY_MS = 86_400_000

// Never throws: recording must not block a reply. Returns the new turn's id, or null when nothing was stored.
// Retention: every write deletes rows older than 30 days (rows only; files stay on disk).
export function addTurn(db: DatabaseSync, t: { at: string; source: TurnSource; who: 'james' | 'lily'; text: string; untrusted?: boolean; media?: TurnMedia[]; keys?: TurnKey[]; entryKeys?: string[]; plain?: string; replyTo?: number }): number | null {
  try {
    const text = t.text.slice(0, 4096) // what the chat shows: Telegram's own limit
    if (!text.trim()) return null
    const json = (v?: unknown[]) => (v?.length ? JSON.stringify(v) : null)
    const untrusted = t.untrusted || t.source === 'push' // a push can quote a page, a mail or a feed
    const id = Number(db.prepare('INSERT INTO lily_turns (at, source, who, text, untrusted, media, keys, entry_keys, plain, reply_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(t.at, t.source, t.who, text, untrusted ? 1 : 0, json(t.media), json(t.keys), json(t.entryKeys), t.plain?.slice(0, 4096) ?? null, t.replyTo ?? null).lastInsertRowid)
    db.prepare('DELETE FROM lily_turns WHERE at < ?').run(new Date(Date.parse(t.at) - KEEP_DAYS * DAY_MS).toISOString())
    return id
  } catch (e) {
    console.error('turn not recorded', e instanceof Error ? e.message : 'error')
    return null
  }
}

export type ChatTurn = { id: number; at: string; source: TurnSource; who: 'james' | 'lily'; text: string; media: TurnMedia[] | null; keys: TurnKey[] | null; undoable: boolean; replyTo: { id: number; text: string } | null }
// The chat log: a page of the newest turns before `before`, oldest first, no time window, full text.
export function chatTurns(db: DatabaseSync, o: { before?: number; limit?: number } = {}): ChatTurn[] {
  const limit = Math.min(Math.max(o.limit ?? 50, 1), 200)
  const r = db.prepare('SELECT id, at, source, who, text, media, keys, entry_keys, (SELECT substr(q.text, 1, 80) FROM lily_turns q WHERE q.id = lily_turns.reply_to) AS quote, reply_to FROM lily_turns WHERE id < ? ORDER BY id DESC LIMIT ?').all(o.before ?? Number.MAX_SAFE_INTEGER, limit) as
    { id: number; at: string; source: TurnSource; who: 'james' | 'lily'; text: string; media: string | null; keys: string | null; entry_keys: string | null; quote: string | null; reply_to: number | null }[]
  return r.reverse().map((x) => ({ id: x.id, at: x.at, source: x.source, who: x.who, text: x.text, media: x.media ? JSON.parse(x.media) : null, keys: x.keys ? JSON.parse(x.keys) : null, undoable: !!x.entry_keys, replyTo: x.reply_to !== null && x.quote !== null ? { id: x.reply_to, text: x.quote } : null }))
}

type Row = Turn & { untrusted: number; plain: string | null }
const rows = (db: DatabaseSync, nowIso: string, max: number, hours: number, pushes = true): Row[] => {
  const from = new Date(Date.parse(nowIso) - hours * 3_600_000).toISOString()
  const r = db.prepare(`SELECT at, source, who, text, untrusted, plain FROM lily_turns WHERE at >= ? AND at <= ? ${pushes ? '' : "AND source != 'push' "}ORDER BY at DESC, id DESC LIMIT ?`).all(from, nowIso, max) as Row[]
  return r.reverse().map((x) => ({ ...x, text: x.text.slice(0, 400) }))
}

// Newest `max` turns inside the window, oldest first. For answer and Talk, which have no power to act, so everything is included.
export function recentTurns(db: DatabaseSync, nowIso: string, o: { max?: number; hours?: number } = {}): Turn[] {
  return rows(db, nowIso, o.max ?? 12, o.hours ?? 12).map(({ at, source, who, text }) => ({ at, source, who, text }))
}

// What `understand` (which can start sessions and write the calendar) may see: his turns, and Lily's only when written from his words.
// An untrusted Lily turn shows as a placeholder; an untrusted Robin turn (forwarded, pasted) is left out.
export function understandHistory(db: DatabaseSync, nowIso: string, o: { max?: number; hours?: number } = {}): { who: 'james' | 'lily'; text: string }[] {
  // A push could only show as a placeholder, so it must not use up the limit.
  return rows(db, nowIso, o.max ?? 12, o.hours ?? 12, false).flatMap((t) =>
    !t.untrusted ? [{ who: t.who, text: t.plain?.slice(0, 400) ?? t.text }] : t.who === 'lily' ? [{ who: 'lily' as const, text: '[answered him]' }] : [])
}

export type SessionBrief = { name: string; project: string; asked: string; startedAt: string; status: string }

// Sessions Lily started in the last 3 days that are not stopped, newest first, max 10. asked is his own words.
export function lilySessions(db: DatabaseSync, nowIso: string): SessionBrief[] {
  const from = new Date(Date.parse(nowIso) - 3 * DAY_MS).toISOString()
  const r = db.prepare("SELECT name, cwd, text, status, started_at FROM lily_sessions WHERE started_at >= ? AND status != 'stopped' ORDER BY id DESC LIMIT 10").all(from) as { name: string; cwd: string; text: string; status: string; started_at: string }[]
  return r.map((x) => ({ name: x.name, project: basename(x.cwd ?? ''), asked: (x.text ?? '').slice(0, 200), startedAt: x.started_at, status: x.status }))
}

// ---- Facts she keeps ----
export const MEMORY_MAX_CHARS = 200
export type MemoryFact = { id: number; at: string; text: string }

export function addMemory(db: DatabaseSync, text: string, at: string): MemoryFact {
  const t = text.trim().slice(0, MEMORY_MAX_CHARS)
  const id = Number(db.prepare('INSERT INTO lily_memory (at, text) VALUES (?, ?)').run(at, t).lastInsertRowid)
  return { id, at, text: t }
}
// Facts she offers to keep. Same fact = same words once case, outer spaces and closing full stops are gone.
const norm = (t: string) => t.trim().toLowerCase().replace(/\.+$/, '')
// True only when a kept fact equals the new one. Not containment: "Sam is Robin's cousin" sits inside "...sister-in-law" yet corrects it.
export function hasMemory(db: DatabaseSync, text: string): boolean {
  const n = norm(text)
  return (db.prepare('SELECT text FROM lily_memory').all() as { text: string }[]).some((r) => norm(r.text) === n)
}
// True when she offered this same fact in the 30 days before `at`. He used it or ignored it; either way, don't nag.
export function offeredRecently(db: DatabaseSync, text: string, at: string): boolean {
  const n = norm(text), from = new Date(Date.parse(at) - 30 * DAY_MS).toISOString()
  const rows = db.prepare("SELECT json_extract(action, '$.text') AS text FROM proposals WHERE json_extract(action, '$.type') = 'remember' AND created_at >= ? AND created_at <= ?").all(from, at) as { text: string | null }[]
  return rows.some((r) => norm(r.text ?? '') === n)
}
export const getMemory = (db: DatabaseSync, id: number): MemoryFact | null =>
  (db.prepare('SELECT id, at, text FROM lily_memory WHERE id = ?').get(id) as MemoryFact | undefined) ?? null
export const deleteMemory = (db: DatabaseSync, id: number): boolean => db.prepare('DELETE FROM lily_memory WHERE id = ?').run(id).changes === 1
// Newest first. The app lists all of them; the model gets the newest 50.
export const allMemory = (db: DatabaseSync): MemoryFact[] => db.prepare('SELECT id, at, text FROM lily_memory ORDER BY id DESC').all() as MemoryFact[]
export const memoryForModel = (db: DatabaseSync): string[] => allMemory(db).slice(0, 50).map((m) => clip(m.text, MEMORY_MAX_CHARS))

// ---- Today's timeline ----
export const londonHm = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso))
const NEWEST_LILY_CLIP = 1500, LINE_CLIP = 200

// Today so far (London day), oldest first, newest `max` lines: his turns, her turns, pushes and what she did (events).
// trustedOnly is for `understand`, which can start sessions and write the calendar: untrusted turns and pushes are dropped (no placeholder),
// events stay, but an untrusted one (its text holds anything a model or page wrote) shows as a code label only. Answer and Talk have no power to act, so they take everything.
export function todayTimeline(db: DatabaseSync, nowIso: string, o: { trustedOnly: boolean; max?: number }): string[] {
  const day = localDay(nowIso)
  const from = new Date(Date.parse(nowIso) - 36 * 3_600_000).toISOString()
  const t = (db.prepare('SELECT at, source, who, text, untrusted, plain FROM lily_turns WHERE at >= ? AND at <= ? ORDER BY at, id').all(from, nowIso) as Row[])
    .filter((x) => localDay(x.at) === day && !(o.trustedOnly && (x.untrusted || x.source === 'push')))
  const e = eventsOn(db, day).filter((x) => x.at <= nowIso)
  type Item = { at: string; ord: number; kind: 'turn' | 'event'; t?: Row; e?: LilyEvent }
  const items: Item[] = [...t.map((x, i): Item => ({ at: x.at, ord: i, kind: 'turn', t: x })), ...e.map((x, i): Item => ({ at: x.at, ord: i, kind: 'event', e: x }))]
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.kind === b.kind ? a.ord - b.ord : a.kind === 'turn' ? -1 : 1))
    .slice(-(o.max ?? 40))
  let newestLily = -1
  items.forEach((x, i) => { if (x.t && x.t.who === 'lily' && x.t.source !== 'push') newestLily = i })
  return items.map((x, i) => {
    const hm = londonHm(x.at)
    if (x.e) return `${hm} [done] ${o.trustedOnly && x.e.untrusted ? eventLabel(x.e) : x.e.text}`
    const r = x.t!
    const text = (o.trustedOnly ? r.plain ?? r.text : r.text).replace(/\s+/g, ' ').trim()
    const body = text.slice(0, i === newestLily ? NEWEST_LILY_CLIP : LINE_CLIP)
    return r.source === 'push' ? `${hm} [push] ${body}` : `${hm} ${r.who === 'james' ? '{owner}' : 'Brixo'}: ${body}`
  })
}
