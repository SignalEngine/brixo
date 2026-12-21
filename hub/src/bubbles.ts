// Brixo speech bubbles: a small line beside the desk face. pickBubble is pure (facts in, one decision out); bubbleTick (below) reads the facts and writes the row.
import type { DatabaseSync } from 'node:sqlite'
import { featureOn, type Feature } from './features.js'
import { SUMMARIZE_MODEL, runClaude, type Proposal, type RunClaude } from './ai.js'
import type { CalEvent } from './calendar.js'
import { londonTime } from './calendar.js'
import { addDays, localDay, londonMinuteOfDay } from './day.js'
import { appCard, clip, type Card } from './deskCards.js'
import type { QuickApp } from './quickCards.js'
import { todayTasks } from './todayParts.js'
import { readGym, trainedOn, type GymState } from './gym.js'
import { kcalTarget } from './kcal.js'
import { gymToday } from './morning.js'
import { runProposal, saveProposals } from './proposals.js'
import { readSpa, type Spa } from './spa.js'
import type { Store } from './store.js'
import { addTurn } from './turns.js'
import { logWater, waterNudgeOn, waterToday } from './water.js'
import { bedtimeEstimate, winddownText } from './winddown.js'

export type BubbleKind = 'water' | 'gym' | 'spa' | 'race' | 'meeting' | 'lunch' | 'dinner' | 'wind_down' | 'comment'
export type SkipReason = 'night' | 'talk' | 'calendar' | 'meeting' | 'away' | 'live' | 'gap' | 'muted' | 'cap'

export type BubbleRow = {
  kind: BubbleKind; text: string; createdAt: string; shownAt: string | null; expiresAt: string
  answeredAt: string | null; outcome: string | null; eventId?: string | null
}
export type BubbleFacts = {
  on: boolean; commentsOn: boolean; waterOn: boolean; talk: boolean; deskLastSeen: string | null
  rows: BubbleRow[]; events: CalEvent[] | null // null = the calendar could not be read: fail closed
  water: { ml: number; byNow: number; glass: number }
  gym: { day: boolean; done: boolean }
  spa: { headcount: number; checkedAt: string } | null
  quick: { id: number; title: string }[] // open tasks of 5 min or less, oldest first
  meals: string[] // ISO times of today's meals
  kcalLeft: number | null
  bedtime: string // HH:MM, may be after midnight
}
export type Bubble = { kind: BubbleKind; text: string; action: boolean; taskId?: number; eventId?: string }
export type Pick = Bubble | { skip: SkipReason; kind: BubbleKind } | null

export const BUBBLE_TTL_MS = 10 * 60_000
const MIN = 60_000, GAP_MS = 30 * MIN, MUTE_MS = 60 * MIN, AWAY_MS = 10 * MIN, MEETING_SOON_MS = 10 * MIN
const PRIORITY: BubbleKind[] = ['meeting', 'water', 'lunch', 'dinner', 'gym', 'wind_down', 'race', 'spa', 'comment']
const hm = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + m }
const live = (r: BubbleRow, nowMs: number) => r.answeredAt === null && r.outcome === null && Date.parse(r.expiresAt) > nowMs
// Daily caps (brain decision 2026-12-01): water has none; meeting is deduped per event id instead. Meeting and water do not use up the global 8.
const KIND_CAP: Partial<Record<BubbleKind, number>> = { gym: 2, spa: 1, race: 2, lunch: 1, dinner: 1, wind_down: 1, comment: 3 }
const GLOBAL_CAP = 8
const ran = (r: BubbleRow) => !(r.outcome ?? '').startsWith('skipped:')
const drawn = (r: BubbleRow) => ran(r) && r.shownAt !== null // caps count what he saw; a bubble that expired unshown costs nothing
const timed = (e: CalEvent) => !e.allDay && !e.cancelled

// A bubble that belongs to an extra is not drawn while it is off.
const BUBBLE_FEATURE: Partial<Record<BubbleKind, Feature>> = { gym: 'gym', spa: 'spa', lunch: 'health', dinner: 'health', wind_down: 'health' } // meals and wind down log to health

function triggers(f: BubbleFacts, now: string): Bubble[] {
  const nowMs = Date.parse(now), min = londonMinuteOfDay(now), today = localDay(now)
  const within = (from: string, to: string) => min >= hm(from) && min < hm(to)
  const events = (f.events ?? []).filter(timed)
  const startsIn = (e: CalEvent) => Date.parse(e.start) - nowMs
  const out: Bubble[] = []
  const told = new Set(f.rows.filter((r) => r.kind === 'meeting' && ran(r) && r.eventId).map((r) => r.eventId))
  const next = events.filter((e) => startsIn(e) >= 0 && !told.has(e.id)).sort((a, b) => a.start.localeCompare(b.start))[0]
  if (next && startsIn(next) <= MEETING_SOON_MS) out.push({ kind: 'meeting', text: `${clip(next.title, 28)} at ${londonTime(next.start)}`, action: false, eventId: next.id })
  if (f.waterOn && within('08:00', '21:00') && f.water.byNow - f.water.ml >= f.water.glass) out.push({ kind: 'water', text: 'How about some water?', action: true })
  const left = f.kcalLeft === null ? '' : ` ${f.kcalLeft} kcal left`
  const ate = (since: string) => f.meals.some((m) => localDay(m) === today && londonMinuteOfDay(m) >= hm(since))
  if (within('12:45', '15:00') && !ate('11:00')) out.push({ kind: 'lunch', text: `Lunch?${left}`, action: true })
  if (within('19:15', '21:00') && !ate('17:00')) out.push({ kind: 'dinner', text: `Dinner?${left}`, action: true })
  if (f.gym.day && !f.gym.done && within('07:00', '20:00') && !events.some((e) => startsIn(e) > 0 && startsIn(e) <= 60 * MIN)) out.push({ kind: 'gym', text: 'Gym time?', action: true })
  const bed = hm(f.bedtime) < 720 ? hm(f.bedtime) + 1440 : hm(f.bedtime)
  const m = min < 720 ? min + 1440 : min // a bedtime after midnight: 00:20 is 24:20
  if (m >= bed - 45 && m < bed) out.push({ kind: 'wind_down', text: 'Wind down soon?', action: true })
  if (within('09:00', '18:00') && f.quick.length >= 2) out.push({ kind: 'race', text: `Got 2 min for ${clip(f.quick[0].title, 32)}?`, action: true, taskId: f.quick[0].id })
  const sp = f.spa
  if (sp && sp.headcount <= 5 && nowMs - Date.parse(sp.checkedAt) <= GAP_MS && within('07:00', '21:00') && !f.rows.some((r) => r.kind === 'spa' && drawn(r) && localDay(r.createdAt) === today)) out.push({ kind: 'spa', text: "Spa's quiet, wanna go?", action: true })
  if (!out.length && f.commentsOn && within('10:00', '20:00')) {
    const said = f.rows.filter((r) => r.kind === 'comment' && ran(r))
    const todays = said.filter((r) => drawn(r) && localDay(r.createdAt) === today)
    const last = said.reduce((a, r) => Math.max(a, Date.parse(r.createdAt)), 0)
    if (todays.length < 3 && nowMs - last >= 120 * MIN) out.push({ kind: 'comment', text: '', action: false })
  }
  return PRIORITY.flatMap((k) => out.filter((b) => b.kind === k && (!BUBBLE_FEATURE[k] || featureOn(BUBBLE_FEATURE[k]!))))
}

const muted = (kind: BubbleKind, rows: BubbleRow[], nowMs: number): boolean => kind !== 'meeting' && rows.some((r) => {
  if (r.kind !== kind) return false
  if (r.answeredAt !== null) return (r.outcome === 'no' || (r.outcome === 'yes' && kind === 'gym')) && nowMs - Date.parse(r.answeredAt) < MUTE_MS
  return r.outcome === null && Date.parse(r.expiresAt) <= nowMs && nowMs - Date.parse(r.expiresAt) < MUTE_MS
})

export function pickBubble(f: BubbleFacts, now: string): Pick {
  if (!f.on) return null
  const nowMs = Date.parse(now), min = londonMinuteOfDay(now)
  const list = triggers(f, now)
  if (!list.length) return null
  const skip = (reason: SkipReason): Pick => ({ skip: reason, kind: list[0].kind })
  if (min >= 22 * 60 || min < 7 * 60) { // wind down is the one kind that runs until bedtime
    const w = list.filter((b) => b.kind === 'wind_down')
    if (!w.length) return skip('night')
    list.splice(0, list.length, ...w)
  }
  const meeting = list[0].kind === 'meeting' // after the night filter: a wind down that replaced a meeting keeps the live/gap checks (review r2 F5)
  if (f.talk) return skip('talk')
  if (f.events === null) return skip('calendar')
  if (f.events.filter(timed).some((e) => Date.parse(e.start) <= nowMs && nowMs < Date.parse(e.end))) return skip('meeting')
  if (f.deskLastSeen === null || nowMs - Date.parse(f.deskLastSeen) > AWAY_MS) return skip('away')
  const today = localDay(now), asked = f.rows.filter((r) => drawn(r) && localDay(r.createdAt) === today)
  const full = (k: BubbleKind) => k in KIND_CAP && (asked.filter((r) => r.kind === k).length >= KIND_CAP[k]! || asked.filter((r) => r.kind !== 'meeting' && r.kind !== 'water').length >= GLOBAL_CAP)
  const open = list.filter((b) => !full(b.kind))
  if (!open.length) return skip('cap')
  if (!meeting && f.rows.some((r) => live(r, nowMs))) return skip('live')
  if (!meeting && f.rows.some((r) => r.shownAt !== null && nowMs - Date.parse(r.shownAt) < GAP_MS)) return skip('gap')
  return open.find((b) => !muted(b.kind, f.rows, nowMs)) ?? skip('muted')
}

// The app button under a bubble's chat turn (fix 4); the desk shows Yes / Not now.
export const BUBBLE_BUTTON: Record<BubbleKind, string> = { water: 'Log a glass', gym: 'On my way', spa: 'Show spa', race: 'Show tasks', lunch: 'Food', dinner: 'Food', wind_down: 'Wind down', meeting: '', comment: '' }

export type BubbleDeps = {
  events: () => Promise<CalEvent[] | null> // null or a throw = unreadable: no bubble
  talkOpen: () => boolean
  spa?: (day: string) => Spa | null
  gym?: (db: DatabaseSync) => GymState | null
  comment?: (ctx: Record<string, unknown>) => Promise<string | null>
}

type DbRow = { kind: BubbleKind; text: string; created_at: string; shown_at: string | null; expires_at: string; answered_at: string | null; outcome: string | null; event_id: string | null }

export async function bubbleFacts(store: Store, now: string, deps: BubbleDeps): Promise<BubbleFacts> {
  const day = localDay(now), on = (k: string) => store.getSetting(k, 'on') !== 'off'
  const g = (deps.gym ?? readGym)(store.db), s = (deps.spa ?? readSpa)(day)
  const w = waterToday(store, now), kt = kcalTarget(store.db, now), logs = store.logsOn(day)
  const night = londonMinuteOfDay(now) < 720 ? addDays(day, -1) : day
  const rows = (store.db.prepare('SELECT kind, text, created_at, shown_at, expires_at, answered_at, outcome, event_id FROM bubbles WHERE created_at >= ? ORDER BY id').all(new Date(Date.parse(now) - 36 * 3_600_000).toISOString()) as DbRow[])
    .map((r): BubbleRow => ({ kind: r.kind, text: r.text, createdAt: r.created_at, shownAt: r.shown_at, expiresAt: r.expires_at, answeredAt: r.answered_at, outcome: r.outcome, eventId: r.event_id }))
  let events: CalEvent[] | null = null
  try { events = await deps.events() } catch { console.error('bubbles: calendar read failed') }
  return {
    on: on('bubbles'), commentsOn: on('bubble_comments'), waterOn: waterNudgeOn(store), talk: deps.talkOpen(), deskLastSeen: store.getSetting('desk_last_seen', '') || null,
    rows, events, water: { ml: w.ml, byNow: w.byNow, glass: w.glass },
    gym: { day: g ? gymToday(g, day).gym : false, done: g ? trainedOn(g, day) : false },
    spa: s ? { headcount: s.headcount, checkedAt: s.checkedAt } : null,
    quick: todayTasks(store, 'work', day).filter((t) => t.estMinutes !== null && t.estMinutes > 0 && t.estMinutes <= 5).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id).map((t) => ({ id: t.id, title: t.title })),
    meals: logs.filter((l) => l.kind === 'meal').map((l) => l.at),
    kcalLeft: kt ? Math.round(kt.target - logs.reduce((n, l) => n + (l.kcal ?? 0), 0)) : null,
    bedtime: bedtimeEstimate(store.db, night),
  }
}

// A comment is one short line with no old names; anything else is dropped (fix 7).
const cleanComment = (t: string | null | undefined): string | null => {
  const line = (t ?? '').replace(/\s+/g, ' ').trim()
  return line && line.split(' ').length <= 8 && !/jarvis|lily/i.test(line) ? line : null
}

export async function bubbleTick(store: Store, now: string, deps: BubbleDeps): Promise<void> {
  const f = await bubbleFacts(store, now, deps)
  const p = pickBubble(f, now)
  if (!p) return
  const db = store.db
  if ('skip' in p) {
    const recent = db.prepare("SELECT 1 FROM bubbles WHERE kind = ? AND outcome LIKE 'skipped:%' AND created_at > ?").get(p.kind, new Date(Date.parse(now) - GAP_MS).toISOString())
    if (!recent) db.prepare('INSERT INTO bubbles (kind, text, created_at, expires_at, outcome) VALUES (?, ?, ?, ?, ?)').run(p.kind, '', now, now, `skipped:${p.skip}`)
    return
  }
  let text = p.text
  if (p.kind === 'comment') {
    text = cleanComment(await deps.comment?.({ time: londonTime(now), waterMl: f.water.ml, mealsToday: f.meals.length, gymDay: f.gym.day, gymDone: f.gym.done })) ?? ''
    if (!text) return
  }
  if (p.kind === 'meeting') db.prepare("UPDATE bubbles SET outcome = 'replaced' WHERE answered_at IS NULL AND outcome IS NULL AND expires_at > ?").run(now)
  const proposalId = p.action ? saveProposals(store, [{ type: 'bubble', kind: p.kind, ...(p.taskId !== undefined ? { taskId: p.taskId } : {}) }], now)[0].id : null
  db.prepare('INSERT INTO bubbles (kind, text, proposal_id, created_at, expires_at, event_id) VALUES (?, ?, ?, ?, ?, ?)').run(p.kind, text, proposalId, now, new Date(Date.parse(now) + BUBBLE_TTL_MS).toISOString(), p.eventId ?? null)
  if (proposalId !== null) addTurn(db, { at: now, source: 'push', who: 'lily', text, keys: [{ text: BUBBLE_BUTTON[p.kind], data: `p:${proposalId}` }] })
}

// One short remark from Claude on this machine's login (same runner as the morning idea); null on any failure.
export const COMMENT_PROMPT = "You are Brixo, {owner}'s small desk robot. Say one short remark about his day, 8 words or fewer, in a plain adult tone. No question, no advice, no emoji. Use only the facts given."
const COMMENT_SCHEMA = { type: 'object', properties: { line: { type: 'string' } }, required: ['line'], additionalProperties: false }
export function createBubbleComment(run: RunClaude = runClaude): NonNullable<BubbleDeps['comment']> {
  return async (ctx) => {
    try {
      const out = await run(['-p', '--model', SUMMARIZE_MODEL, '--output-format', 'json', '--json-schema', JSON.stringify(COMMENT_SCHEMA), '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence', '--system-prompt', COMMENT_PROMPT, '--tools', ''], JSON.stringify(ctx), 30_000)
      const lines = out.trim().split('\n').map((l) => JSON.parse(l) as { type?: string; is_error?: boolean; structured_output?: { line?: unknown } })
      const env = lines.findLast((l) => l.type === 'result') ?? lines[lines.length - 1]
      const line = env.is_error ? null : env.structured_output?.line
      return typeof line === 'string' ? line : null
    } catch { return null }
  }
}

// The line a Yes answers with, per kind (fix 10). Water also names the day's total, in the app chat.
const RESULT: Partial<Record<BubbleKind, string>> = { gym: "Go get it! I'll check again in an hour", spa: "Here's the spa", race: "Here's your list", lunch: 'Tell me what you ate.', dinner: 'Tell me what you ate.' }
export const BUBBLE_PROPOSAL_TTL_MS = 30 * MIN // the app button's window; the desk and the voice only see 10 min

// The page the phone opens after the button: Spa, Food, or the raced task's side (Life today / Work tasks).
export type BubblePage = 'life:spa' | 'life:food' | 'life:today' | 'work:tasks'
function bubblePage(db: DatabaseSync, kind: BubbleKind, taskId?: number): BubblePage | undefined {
  if (kind === 'spa') return 'life:spa'
  if (kind === 'lunch' || kind === 'dinner') return 'life:food'
  if (kind !== 'race') return undefined
  const t = taskId === undefined ? undefined : db.prepare('SELECT side FROM tasks WHERE id = ?').get(taskId) as { side: string } | undefined
  return t?.side === 'work' ? 'work:tasks' : 'life:today'
}

// The chat's view of a bubble button: Done / Not now once it was answered anywhere, Expired after the app's 30 min. Other keys pass through.
export function bubbleKeyStates<K extends { data: string }>(db: DatabaseSync, keys: K[], at: string): (K & { state?: 'done' | 'no' | 'expired'; page?: BubblePage; bubble?: true })[] {
  return keys.map((k) => {
    const id = /^p:(\d+)$/.exec(k.data)?.[1]
    const r = id ? db.prepare('SELECT b.outcome, b.answered_at, b.kind, p.action, p.created_at FROM bubbles b JOIN proposals p ON p.id = b.proposal_id WHERE b.proposal_id = ?').get(Number(id)) as { outcome: string | null; answered_at: string | null; kind: BubbleKind; action: string; created_at: string } | undefined : undefined
    if (!r) return k
    const page = bubblePage(db, r.kind, (JSON.parse(r.action) as { taskId?: number }).taskId)
    const kp = { ...k, bubble: true as const, ...(page ? { page } : {}) }
    if (r.outcome === 'yes') return { ...kp, state: 'done' as const }
    if (r.outcome === 'no') return { ...kp, state: 'no' as const }
    if (r.outcome === 'replaced' || r.outcome === 'expired') return { ...kp, state: 'expired' as const }
    return r.outcome === null && Date.parse(at) - Date.parse(r.created_at) > BUBBLE_PROPOSAL_TTL_MS ? { ...kp, state: 'expired' as const } : kp
  })
}

// The card a Yes opens (brain decision 1): the app named by the bubble's kind. Gym, wind down, meeting and comment have none.
const CARD_APP: Partial<Record<BubbleKind, QuickApp>> = { water: 'water', spa: 'spa', race: 'tasks', lunch: 'kcal', dinner: 'kcal' }
export const bubbleCard = (store: Store, kind: BubbleKind, at: string): Card | null => (CARD_APP[kind] ? appCard(store, CARD_APP[kind]!, at) : null)

// An app tap has no push channel to the desk: keep the card, and the next status poll hands it over once (up to 60 s late; a card over 10 min old is dropped).
const CARD_KEEP_MS = 10 * MIN
export const bubbleOpen = (db: DatabaseSync, proposalId: number): boolean => !!db.prepare('SELECT 1 FROM bubbles WHERE proposal_id = ? AND answered_at IS NULL AND outcome IS NULL').get(proposalId)
export function queueAppCard(store: Store, proposalId: number, at: string): void {
  const r = store.db.prepare("SELECT kind FROM bubbles WHERE proposal_id = ? AND outcome = 'yes'").get(proposalId) as { kind: BubbleKind } | undefined
  const card = r ? bubbleCard(store, r.kind, at) : null
  if (card) store.setSetting('pending_card', JSON.stringify({ at, card }))
}
export function takePendingCard(store: Store, at: string): Card | null {
  const raw = store.getSetting('pending_card', '')
  if (!raw) return null
  store.setSetting('pending_card', '')
  try { const p = JSON.parse(raw) as { at: string; card: Card }; return Date.parse(at) - Date.parse(p.at) <= CARD_KEEP_MS ? p.card : null } catch { return null }
}

// ONE validity check for the desk, the tap and the voice: bubbles on, not answered, not replaced, not expired.
type BubbleState = 'live' | 'answered' | 'expired' | 'off'
const bubbleState = (store: Store, r: { expires_at: string; answered_at: string | null; outcome: string | null }, at: string): BubbleState =>
  store.getSetting('bubbles', 'on') === 'off' ? 'off' : r.answered_at !== null || r.outcome !== null ? 'answered' : r.expires_at <= at ? 'expired' : 'live'

export type LiveBubble = { id: number; proposalId: number; kind: BubbleKind; text: string; createdAt: string }
// The bubble on the desk now: drawn, unanswered, unexpired and carrying a proposal.
export function liveBubble(store: Store, at: string): LiveBubble | null {
  const r = store.db.prepare('SELECT id, proposal_id, kind, text, created_at, expires_at, answered_at, outcome FROM bubbles WHERE proposal_id IS NOT NULL AND shown_at IS NOT NULL ORDER BY id DESC LIMIT 1').get() as { id: number; proposal_id: number; kind: BubbleKind; text: string; created_at: string; expires_at: string; answered_at: string | null; outcome: string | null } | undefined
  return r && bubbleState(store, r, at) === 'live' ? { id: r.id, proposalId: r.proposal_id, kind: r.kind, text: r.text, createdAt: r.created_at } : null
}

// Called by runProposal when a bubble's proposal runs: does the thing and books the answer. 'done' = this bubble was already answered another way.
export function runBubble(store: Store, proposalId: number, kind: BubbleKind, at: string): { reply: string; key: string | null } | 'done' {
  const row = store.db.prepare('SELECT id, answered_at, outcome FROM bubbles WHERE proposal_id = ?').get(proposalId) as { id: number; answered_at: string | null; outcome: string | null } | undefined
  if (row && (row.answered_at !== null || row.outcome !== null)) return 'done'
  let reply: string, key: string | null = null
  if (kind === 'water') {
    const w = waterToday(store, at), made = logWater(store, w.glass, at), now = waterToday(store, at)
    reply = `Logged a glass, ${now.ml} of ${now.goal} ml`; key = `log_${made.id}`
  } else if (kind === 'wind_down') {
    reply = winddownText(store, londonMinuteOfDay(at) < 720 ? addDays(localDay(at), -1) : localDay(at), at)
  } else reply = RESULT[kind] ?? ''
  store.db.prepare("UPDATE bubbles SET answered_at = ?, outcome = 'yes' WHERE proposal_id = ?").run(at, proposalId)
  return { reply, key }
}

// "Not now" from the desk or the voice: no action, the kind is muted for 60 min, and the chat button is closed.
export function declineBubble(store: Store, bubbleId: number, at: string): { ok: boolean; reply: string } {
  const r = store.db.prepare("UPDATE bubbles SET answered_at = ?, outcome = 'no' WHERE id = ? AND answered_at IS NULL AND outcome IS NULL RETURNING proposal_id").get(at, bubbleId) as { proposal_id: number | null } | undefined
  if (!r) return { ok: false, reply: 'Already done.' }
  if (r.proposal_id !== null) store.db.prepare('UPDATE proposals SET done_at = ? WHERE id = ? AND done_at IS NULL').run(at, r.proposal_id)
  return { ok: true, reply: 'OK, later.' }
}

// A bare yes / no by voice (the talk lane): the line to say, or null when no bubble is on the desk. Same run path as the tap.
export function answerBubble(store: Store, answer: 'yes' | 'no', at: string): string | null { return answerBubbleCard(store, answer, at)?.line ?? null }
// The voice path: the line, plus the card a Yes opens (the session shows it).
export function answerBubbleCard(store: Store, answer: 'yes' | 'no', at: string): { line: string; card?: Card } | null {
  const live = liveBubble(store, at)
  if (!live) return null
  if (answer === 'no') return { line: declineBubble(store, live.id, at).reply }
  const r = runProposal(store, live.proposalId, at)
  if (r.status !== 'ok') return null
  const card = bubbleCard(store, live.kind, at)
  return { line: live.kind === 'water' ? 'Logged a glass.' : r.reply, ...(card ? { card } : {}) }
}

// The bubble the desk should draw: newest, unexpired, unanswered, not replaced. `action` = it has Yes / Not now.
export function currentBubble(store: Store, at: string): { id: number; kind: BubbleKind; text: string; action: boolean; expiresAt: string; beep?: false } | null {
  const r = store.db.prepare("SELECT id, kind, text, proposal_id, expires_at, answered_at, outcome FROM bubbles WHERE outcome IS NULL OR outcome NOT LIKE 'skipped:%' ORDER BY id DESC LIMIT 1").get() as { id: number; kind: BubbleKind; text: string; proposal_id: number | null; expires_at: string; answered_at: string | null; outcome: string | null } | undefined
  return r && bubbleState(store, r, at) === 'live' ? { id: r.id, kind: r.kind, text: r.text, action: r.proposal_id !== null, expiresAt: r.expires_at, ...(store.getSetting('bubble_beep', 'on') === 'off' ? { beep: false as const } : {}) } : null // beep:false = the desk draws it silently
}
export function markShown(store: Store, id: number, at: string): boolean {
  if (!store.db.prepare('SELECT 1 FROM bubbles WHERE id = ?').get(id)) return false
  store.db.prepare('UPDATE bubbles SET shown_at = ? WHERE id = ? AND shown_at IS NULL').run(at, id)
  return true
}
// A tap on the desk: same run path as the voice and the app button. status is the HTTP code the route answers with.
export function answerOnDesk(store: Store, id: number, answer: unknown, at: string): { status: 200 | 400 | 404 | 409 | 410; line?: string; card?: Card } {
  if (answer !== 'yes' && answer !== 'no') return { status: 400 }
  const r = store.db.prepare('SELECT kind, proposal_id, expires_at, answered_at, outcome FROM bubbles WHERE id = ?').get(id) as { kind: BubbleKind; proposal_id: number | null; expires_at: string; answered_at: string | null; outcome: string | null } | undefined
  if (!r) return { status: 404 }
  const st = bubbleState(store, r, at)
  if (st === 'answered') return { status: 409 }
  if (st !== 'live') return { status: 410 }
  if (r.proposal_id === null) return { status: 400 }
  if (answer === 'no') return { status: 200, line: declineBubble(store, id, at).reply }
  const run = runProposal(store, r.proposal_id, at)
  if (run.status !== 'ok') return { status: run.status === 'expired' ? 410 : 409 }
  const card = bubbleCard(store, r.kind, at)
  return { status: 200, line: r.kind === 'water' ? 'Logged a glass' : run.reply, ...(card ? { card } : {}) }
}
