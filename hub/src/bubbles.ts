// Brixo speech bubbles: a small line beside the desk face. pickBubble is pure (facts in, one decision out); bubbleTick (below) reads the facts and writes the row.
import type { DatabaseSync } from 'node:sqlite'
import { featureOn, type Feature } from './features.js'
import { SUMMARIZE_MODEL, runClaude, type Proposal, type RunClaude } from './ai.js'
import type { CalEvent } from './calendar.js'
import { londonTime } from './calendar.js'
import { addDays, brixoDay, localDay, londonMinuteOfDay } from './day.js'
import { BUBBLE_TTL_MS, HIDDEN_SQL } from './deskFirst.js'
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
import { logWater, waterNudgeDefault, waterToday } from './water.js'
import { bedtimeEstimate, winddownText } from './winddown.js'

export type BubbleKind = 'water' | 'gym' | 'spa' | 'race' | 'meeting' | 'lunch' | 'dinner' | 'wind_down' | 'comment' | 'note'
export type SkipReason = 'night' | 'talk' | 'calendar' | 'meeting' | 'away' | 'live' | 'gap' | 'muted' | 'cap' | 'rest'

// The pop-up switches: their keys and defaults, used here and by the settings API. Water follows the health extra, like the phone ping.
export const BUBBLE_SWITCH_DEFAULTS = { bubble_water: 'on', bubble_race: 'on', bubble_wind_down: 'on', bubble_gym: 'off', bubble_meals: 'off' } as const
export type BubbleSwitch = keyof typeof BUBBLE_SWITCH_DEFAULTS
export const bubbleSwitchDefault = (k: BubbleSwitch): 'on' | 'off' => (k === 'bubble_water' ? waterNudgeDefault() : BUBBLE_SWITCH_DEFAULTS[k])

export type BubbleRow = {
  kind: BubbleKind; text: string; createdAt: string; shownAt: string | null; expiresAt: string
  answeredAt: string | null; outcome: string | null; eventId?: string | null; taskId?: number | null // the raced task
}
export type BubbleFacts = {
  on: boolean; commentsOn: boolean; waterOn: boolean; raceOn: boolean; windDownOn: boolean; gymOn: boolean; mealsOn: boolean
  talk: boolean; deskLastSeen: string | null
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

const MIN = 60_000, GAP_MS = 60 * MIN, SPA_FRESH_MS = 30 * MIN, SKIP_EVERY_MS = 30 * MIN, DAY_MS = 24 * 60 * MIN, MUTE_MS = 60 * MIN, AWAY_MS = 10 * MIN, MEETING_SOON_MS = 10 * MIN
const PRIORITY: BubbleKind[] = ['meeting', 'water', 'lunch', 'dinner', 'gym', 'wind_down', 'race', 'spa', 'comment']
const hm = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + m }
const live = (r: BubbleRow, nowMs: number) => r.answeredAt === null && r.outcome === null && Date.parse(r.expiresAt) > nowMs
// Daily caps (owner decision 2026-12-23): meeting is deduped per event id instead and does not use up the global 4.
const KIND_CAP: Partial<Record<BubbleKind, number>> = { water: 2, gym: 1, spa: 1, race: 2, lunch: 1, dinner: 1, wind_down: 1, comment: 1 }
const GLOBAL_CAP = 4
const MADE_CAP = 8 // fail-safe: rows made in a day, drawn or not, so a lost "shown" report cannot remove the limit
const YES_ENDS_DAY: BubbleKind[] = ['wind_down', 'gym', 'lunch', 'dinner']
const REST_AFTER = 5, REST_MS = 7 * DAY_MS
const ran = (r: BubbleRow) => !(r.outcome ?? '').startsWith('skipped:')
const drawn = (r: BubbleRow) => ran(r) && r.shownAt !== null // caps count what he saw; a bubble that expired unshown costs nothing
const timed = (e: CalEvent) => !e.allDay && !e.cancelled
const shownOn = (rows: BubbleRow[], day: string) => rows.filter((r) => drawn(r) && brixoDay(r.shownAt!) === day)
// Hidden from a stranger (deskApi hideBubbles): no answer and cut short of its 10 min. He did not ignore it.
const hidden = (r: BubbleRow) => r.answeredAt === null && Date.parse(r.expiresAt) < Date.parse(r.createdAt) + BUBBLE_TTL_MS
const finished = (r: BubbleRow, nowMs: number) => r.outcome === 'yes' || r.outcome === 'no' || r.outcome === 'expired' || (r.outcome === null && Date.parse(r.expiresAt) <= nowMs)
// Five drawn questions in a row without a yes: the kind rests for a week, then gets one try.
function resting(kind: BubbleKind, rows: BubbleRow[], nowMs: number): boolean {
  if (kind === 'meeting' || kind === 'comment') return false
  const last = rows.filter((r) => r.kind === kind && r.shownAt !== null && !hidden(r) && finished(r, nowMs)).sort((a, b) => a.shownAt!.localeCompare(b.shownAt!)).slice(-REST_AFTER)
  return last.length === REST_AFTER && !last.some((r) => r.outcome === 'yes') && nowMs - Date.parse(last[REST_AFTER - 1].shownAt!) < REST_MS
}

// A bubble that belongs to an extra is not drawn while it is off.
const BUBBLE_FEATURE: Partial<Record<BubbleKind, Feature>> = { gym: 'gym', spa: 'spa', lunch: 'health', dinner: 'health', wind_down: 'health' } // meals and wind down log to health

function triggers(f: BubbleFacts, now: string): Bubble[] {
  const nowMs = Date.parse(now), min = londonMinuteOfDay(now), today = localDay(now), shownToday = shownOn(f.rows, brixoDay(now))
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
  if (f.mealsOn && within('12:45', '15:00') && !ate('11:00')) out.push({ kind: 'lunch', text: `Lunch?${left}`, action: true })
  if (f.mealsOn && within('19:15', '21:00') && !ate('17:00')) out.push({ kind: 'dinner', text: `Dinner?${left}`, action: true })
  if (f.gymOn && f.gym.day && !f.gym.done && within('07:00', '20:00') && !events.some((e) => startsIn(e) > 0 && startsIn(e) <= 60 * MIN)) out.push({ kind: 'gym', text: 'Gym time?', action: true })
  const bed = hm(f.bedtime) < 720 ? hm(f.bedtime) + 1440 : hm(f.bedtime)
  const m = min < 720 ? min + 1440 : min // a bedtime after midnight: 00:20 is 24:20
  if (f.windDownOn && m >= bed - 45 && m < bed) out.push({ kind: 'wind_down', text: 'Wind down soon?', action: true })
  const raced = new Set(f.rows.filter((r) => r.kind === 'race' && r.shownAt !== null && nowMs - Date.parse(r.shownAt) < 7 * DAY_MS).map((r) => r.taskId))
  const fresh = f.quick.find((q) => !raced.has(q.id))
  if (f.raceOn && within('09:00', '18:00') && f.quick.length >= 2 && fresh) out.push({ kind: 'race', text: `Got 2 min for ${clip(fresh.title, 32)}?`, action: true, taskId: fresh.id })
  const sp = f.spa
  if (sp && sp.headcount <= 5 && nowMs - Date.parse(sp.checkedAt) <= SPA_FRESH_MS && within('07:00', '21:00') && !shownToday.some((r) => r.kind === 'spa')) out.push({ kind: 'spa', text: "Spa's quiet, wanna go?", action: true })
  if (!out.length && f.commentsOn && within('10:00', '20:00')) {
    const said = f.rows.filter((r) => r.kind === 'comment' && ran(r))
    const last = said.reduce((a, r) => Math.max(a, Date.parse(r.createdAt)), 0)
    if (!shownToday.some((r) => r.kind === 'comment') && nowMs - last >= 120 * MIN) out.push({ kind: 'comment', text: '', action: false })
  }
  return PRIORITY.flatMap((k) => out.filter((b) => b.kind === k && (!BUBBLE_FEATURE[k] || featureOn(BUBBLE_FEATURE[k]!))))
}

// "Not now" (and, for some kinds, Yes) ends the kind for the day; an ignored one is quiet for an hour.
const muted = (kind: BubbleKind, rows: BubbleRow[], nowMs: number, today: string): boolean => kind !== 'meeting' && rows.some((r) => {
  if (r.kind !== kind) return false
  if (r.answeredAt !== null) return (r.outcome === 'no' || (r.outcome === 'yes' && YES_ENDS_DAY.includes(kind))) && brixoDay(r.answeredAt) === today
  return !hidden(r) && r.outcome === null && Date.parse(r.expiresAt) <= nowMs && nowMs - Date.parse(r.expiresAt) < MUTE_MS
})

export function pickBubble(f: BubbleFacts, now: string): Pick {
  f = { ...f, rows: f.rows.filter((r) => r.kind !== 'note') } // a note is outside every cap, gap, mute, rest and live check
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
  const today = brixoDay(now), asked = shownOn(f.rows, today).filter((r) => r.kind !== 'meeting')
  const made = f.rows.filter((r) => ran(r) && r.kind !== 'meeting' && brixoDay(r.createdAt) === today).length
  // One of the 4 is kept for wind down while it can still be asked today.
  const reserve = f.windDownOn && featureOn('health') && !asked.some((r) => r.kind === 'wind_down') && !muted('wind_down', f.rows, nowMs, today) && !resting('wind_down', f.rows, nowMs)
  const full = (k: BubbleKind) => k in KIND_CAP && (asked.filter((r) => r.kind === k).length >= KIND_CAP[k]! || asked.length >= GLOBAL_CAP - (reserve && k !== 'wind_down' ? 1 : 0) || made >= MADE_CAP)
  const open = list.filter((b) => !full(b.kind))
  if (!open.length) return skip('cap')
  if (!meeting && f.rows.some((r) => live(r, nowMs))) return skip('live')
  if (!meeting && f.rows.some((r) => r.shownAt !== null && nowMs - Date.parse(r.shownAt) < GAP_MS)) return skip('gap')
  const held = (k: BubbleKind): SkipReason | null => (resting(k, f.rows, nowMs) ? 'rest' : muted(k, f.rows, nowMs, today) ? 'muted' : null)
  return open.find((b) => !held(b.kind)) ?? skip(held(open[0].kind)!)
}

// The app button under a bubble's chat turn (fix 4); the desk shows Yes / Not now.
export const BUBBLE_BUTTON: Record<BubbleKind, string> = { water: 'Log a glass', gym: 'On my way', spa: 'Show spa', race: 'Show tasks', lunch: 'Food', dinner: 'Food', wind_down: 'Wind down', meeting: '', comment: '', note: '' }

export type BubbleDeps = {
  events: () => Promise<CalEvent[] | null> // null or a throw = unreadable: no bubble
  talkOpen: () => boolean
  spa?: (day: string) => Spa | null
  gym?: (db: DatabaseSync) => GymState | null
  comment?: (ctx: Record<string, unknown>) => Promise<string | null>
}

type DbRow = { kind: BubbleKind; text: string; created_at: string; shown_at: string | null; expires_at: string; answered_at: string | null; outcome: string | null; event_id: string | null; task_id: number | null }

export async function bubbleFacts(store: Store, now: string, deps: BubbleDeps): Promise<BubbleFacts> {
  const day = localDay(now), on = (k: string) => store.getSetting(k, 'on') !== 'off'
  const sw = (k: BubbleSwitch) => store.getSetting(k, bubbleSwitchDefault(k)) === 'on'
  const g = (deps.gym ?? readGym)(store.db), s = (deps.spa ?? readSpa)(day)
  const w = waterToday(store, now), kt = kcalTarget(store.db, now), logs = store.logsOn(day)
  const night = londonMinuteOfDay(now) < 720 ? addDays(day, -1) : day
  // The last day and a half, plus what the longer rules need: each kind's last 5 finished drawn rows, and the races drawn in 7 days.
  const rows = (store.db.prepare(`SELECT b.kind, b.text, b.created_at, b.shown_at, b.expires_at, b.answered_at, b.outcome, b.event_id, json_extract(p.action, '$.taskId') AS task_id
    FROM bubbles b LEFT JOIN proposals p ON p.id = b.proposal_id
    WHERE b.created_at >= ? OR (b.kind = 'race' AND b.shown_at >= ?) OR b.id IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY kind ORDER BY shown_at DESC) AS n FROM bubbles
      WHERE shown_at IS NOT NULL AND (outcome IN ('yes', 'no', 'expired') OR (outcome IS NULL AND expires_at <= ?))
        AND NOT ${HIDDEN_SQL}) WHERE n <= ${REST_AFTER})
    ORDER BY b.id`).all(new Date(Date.parse(now) - 36 * 3_600_000).toISOString(), new Date(Date.parse(now) - 7 * DAY_MS).toISOString(), now) as DbRow[])
    .map((r): BubbleRow => ({ kind: r.kind, text: r.text, createdAt: r.created_at, shownAt: r.shown_at, expiresAt: r.expires_at, answeredAt: r.answered_at, outcome: r.outcome, eventId: r.event_id, taskId: r.task_id }))
  let events: CalEvent[] | null = null
  try { events = await deps.events() } catch { console.error('bubbles: calendar read failed') }
  return {
    on: on('bubbles'), commentsOn: on('bubble_comments'), waterOn: sw('bubble_water'), raceOn: sw('bubble_race'), windDownOn: sw('bubble_wind_down'), gymOn: sw('bubble_gym'), mealsOn: sw('bubble_meals'), talk: deps.talkOpen(), deskLastSeen: store.getSetting('desk_last_seen', '') || null,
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
    const recent = db.prepare("SELECT 1 FROM bubbles WHERE kind = ? AND outcome LIKE 'skipped:%' AND created_at > ?").get(p.kind, new Date(Date.parse(now) - SKIP_EVERY_MS).toISOString())
    if (!recent) db.prepare('INSERT INTO bubbles (kind, text, created_at, expires_at, outcome) VALUES (?, ?, ?, ?, ?)').run(p.kind, '', now, now, `skipped:${p.skip}`)
    return
  }
  let text = p.text
  if (p.kind === 'comment') {
    text = cleanComment(await deps.comment?.({ time: londonTime(now), waterMl: f.water.ml, mealsToday: f.meals.length, gymDay: f.gym.day, gymDone: f.gym.done })) ?? ''
    if (!text) return
  }
  if (p.kind === 'meeting') db.prepare("UPDATE bubbles SET outcome = 'replaced' WHERE answered_at IS NULL AND outcome IS NULL AND expires_at > ? AND kind != 'note'").run(now)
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
const RESULT: Partial<Record<BubbleKind, string>> = { gym: 'Go get it!', spa: "Here's the spa", race: "Here's your list", lunch: 'Tell me what you ate.', dinner: 'Tell me what you ate.' }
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
const bubbleState = (store: Store, r: { kind?: string; expires_at: string; answered_at: string | null; outcome: string | null }, at: string): BubbleState =>
  store.getSetting('bubbles', 'on') === 'off' ? 'off' : r.answered_at !== null || (r.outcome !== null && !(r.kind === 'note' && r.outcome === 'seen')) ? 'answered' : r.expires_at <= at ? 'expired' : 'live'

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
  store.db.prepare("UPDATE bubbles SET answered_at = ?, shown_at = COALESCE(shown_at, ?), outcome = 'yes' WHERE proposal_id = ?").run(at, at, proposalId) // he can answer before the desk's "shown" post
  return { reply, key }
}

// "Not now" from the desk or the voice: no action, the kind is muted for the day, and the chat button is closed.
export function declineBubble(store: Store, bubbleId: number, at: string): { ok: boolean; reply: string } {
  const r = store.db.prepare("UPDATE bubbles SET answered_at = ?, shown_at = COALESCE(shown_at, ?), outcome = 'no' WHERE id = ? AND answered_at IS NULL AND outcome IS NULL RETURNING proposal_id").get(at, at, bubbleId) as { proposal_id: number | null } | undefined
  if (!r) return { ok: false, reply: 'Already done.' }
  if (r.proposal_id !== null) store.db.prepare('UPDATE proposals SET done_at = ? WHERE id = ? AND done_at IS NULL').run(at, r.proposal_id)
  return { ok: true, reply: 'OK, not today.' }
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
// A note (src/deskFirst.ts) that already went to the phone is never drawn; a live question takes over from a note drawn for 60 s, a meeting at once.
type DrawRow = { id: number; kind: BubbleKind; text: string; proposal_id: number | null; shown_at: string | null; expires_at: string; answered_at: string | null; outcome: string | null }
const NOTE_FIRST_MS = 60_000
const MORE = ' … more in the chat'
// A note draws its first line; one with more lines, or too long for the face, says where the rest is.
function noteText(text: string): string {
  const [first, ...rest] = text.trim().split('\n')
  if (!rest.length && first.length <= 80) return first
  const room = 80 - MORE.length
  return (first.length <= room ? first : first.slice(0, room).replace(/\s+\S*$/, '')) + MORE
}
export function currentBubble(store: Store, at: string): { id: number; kind: BubbleKind; text: string; action: boolean; expiresAt: string; beep?: false } | null {
  const newest = (where: string): DrawRow | null => {
    const r = store.db.prepare(`SELECT id, kind, text, proposal_id, shown_at, expires_at, answered_at, outcome FROM bubbles WHERE ${where} ORDER BY id DESC LIMIT 1`).get() as DrawRow | undefined
    return r && bubbleState(store, r, at) === 'live' ? r : null
  }
  const q = newest("kind != 'note' AND (outcome IS NULL OR outcome NOT LIKE 'skipped:%')")
  const note = newest("kind = 'note' AND (outcome IS NULL OR outcome = 'seen')")
  const yields = !!q && !!note && (q.kind === 'meeting' || (q.proposal_id !== null && note.shown_at !== null && Date.parse(at) - Date.parse(note.shown_at) >= NOTE_FIRST_MS))
  const r = note && !yields && (!q || note.id > q.id) ? note : q
  if (!r) return null
  const isNote = r.kind === 'note'
  return { id: r.id, kind: r.kind, text: isNote ? noteText(r.text) : r.text, action: r.proposal_id !== null, expiresAt: r.expires_at, ...(isNote || store.getSetting('bubble_beep', 'on') === 'off' ? { beep: false as const } : {}) } // beep:false = the desk draws it silently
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
