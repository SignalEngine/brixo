import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { botFeature, featureOn, offReply, proposalFeature, type Feature } from './features.js'
import { foodLine } from './foodLine.js'
import { fullnessLine } from './fullness.js'
import { saveFood, savedLine, shoppingAddFor } from './foods.js'
import { londonToUtc } from './reminders.js'
import type { Proposal } from './ai.js'
import { alcoholLine } from './alcohol.js'
import { logPastBlock } from './blocks.js'
import { fmtMin } from './reading.js'
import { leftSentence, loggedLine } from './evening.js'
import { removeEntry } from './ingest.js'
import { localDay } from './day.js'
import { dailiesToday, toggleTick, type DailyToday } from './dailies.js'
import type { Task } from './types.js'
import { recordEvent } from './events.js'
import { createReminder, createTask, mealLog, reminderDue } from './create.js'
import { repeatLabel, whenLabel } from './reminders.js'
import { clip } from './ai.js'
import { DRAFTS_URL } from './mail/sync.js'
import { readBookTap } from './readingChat.js'
import { keyLabel, runCalProposal, type EventsBetween } from './calendarChange.js'
import type { CalendarChange } from './calendar.js'
import { BUBBLE_BUTTON, BUBBLE_PROPOSAL_TTL_MS, liveBubble, runBubble } from './bubbles.js'
import type { Store } from './store.js'
import { addMemory, hasMemory } from './turns.js'
import type { Candidate } from './stack.js'

export const PROPOSAL_TTL_MS = 24 * 3_600_000
export const ALREADY_DONE = 'Already done.'
export const EXPIRED = 'That suggestion has expired — ask again.'

export type ProposalRef = { id: number; label: string }

const LANE_NAME = { client: 'Client', own: 'Own' } as const

const labelOf = (p: Proposal, at: string): string =>
  p.type === 'cal_pick' || p.type === 'cal_move' || p.type === 'cal_remove' ? keyLabel(p) : p.type === 'book_read' ? p.title : p.type === 'tasks_done' ? `Tick ${p.what}` : p.type === 'bubble' ? BUBBLE_BUTTON[p.kind] : p.type === 'remember' ? `Remember: ${clip(p.text, 40)}` : p.type === 'mail_draft' ? `Draft reply: ${p.from} — ${clip(p.subject, 40)}` : p.type === 'worked' ? `Add ${fmtMin(p.minutes)} ${LANE_NAME[p.lane]}` : p.type === 'task' ? `Add task: ${p.title}` : p.type === 'shopping_add' ? `Add to shopping: ${clip(p.items.map((i) => i.item).join(', '), 50)}` : p.type === 'save_food' ? `Save as a regular food: ${p.name} (${p.kcal} kcal)` : p.type === 'meal' ? `${p.group ? 'I had this' : 'Log it'}: ${p.description} (${p.kcal} kcal)` : p.type === 'meal_swap' ? `Swap for the label: ${p.meal.description} (${p.meal.kcal} kcal)` : `Remind me: ${p.repeat ? repeatLabel(p.repeat) : whenLabel(reminderDue(p, at) ?? at)} — ${p.text}${p.belowWater ? ' (only if behind on water)' : ''}`

// One message that ticks this many tasks is asked about first: "all of them" once ticked a whole work list he did not mean.
const MANY_TASKS = 3
export type TasksDone = Extract<Proposal, { type: 'tasks_done' }>
const count = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : '')
const tickWords = (sides: string[], dailies: number) => {
  const work = sides.filter((s) => s === 'work').length
  const parts = [count(work, 'work task', 'work tasks'), count(sides.length - work, 'life task', 'life tasks'), count(dailies, 'daily one', 'daily ones')].filter(Boolean)
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts.join('')
}

/** What one message would tick, when it is enough to ask first; null = few enough to tick straight away. */
export function manyTicks(tasks: Task[], dailies: DailyToday[]): TasksDone | null {
  const open = [...new Map(tasks.filter((t) => t.status === 'open').map((t) => [t.id, t])).values()]
  if (open.length < MANY_TASKS) return null
  const left = [...new Map(dailies.filter((d) => !d.done).map((d) => [d.id, d])).values()]
  return { type: 'tasks_done', ids: open.map((t) => t.id), dailies: left.map((d) => d.id), what: tickWords(open.map((t) => t.side), left.length) }
}

export const tickAsk = (p: TasksDone): string => `That ticks off ${p.what}. Tick them all?`
export const isTickAsk = (q: string): boolean => q.endsWith('Tick them all?')
const TICK_YES = /^((yes|yeah|yep|yup|ok|okay|sure|go ahead|please)[,.! ]+)*(tick (them( all)?|all of them)( off)?|(them )?all|all of them)([, ]+(please|thanks|thank you))?[.! ]*$/i
/** "Tick them all" is a yes to that question only: said to any other offer it is not. */
export const isTickYes = (text: string): boolean => TICK_YES.test(text.trim())
export const isTicks = (store: Store, id: number): boolean => {
  const row = store.db.prepare('SELECT action FROM proposals WHERE id = ? AND done_at IS NULL').get(id) as { action: string } | undefined
  return !!row && (JSON.parse(row.action) as { type: string }).type === 'tasks_done'
}

/** After his yes. Only what is still open is ticked, so the count said is the count done. A daily belongs to the day he said it. */
export function tickAll(store: Store, p: TasksDone, askedAt: string, at: string): string {
  const stillOpen = () => store.listTasks(undefined, 'open').filter((t) => p.ids.includes(t.id))
  const open = stillOpen()
  for (const t of open) if (stillOpen().some((o) => o.id === t.id)) store.finishTask(t.id) // the last step of a task finishes its parent too: never twice
  const due = localDay(askedAt) === localDay(at) ? dailiesToday(store.db, at).filter((d) => p.dailies.includes(d.id) && !d.done) : []
  for (const d of due) toggleTick(store.db, d.id, at, true)
  return open.length || due.length ? `Done: ${tickWords(open.map((t) => t.side), due.length)}.` : 'Those were already ticked.'
}

export function saveProposals(store: Store, list: Proposal[], at: string): ProposalRef[] {
  const ins = store.db.prepare('INSERT INTO proposals (action, label, created_at) VALUES (?, ?, ?)')
  return list.map((p) => {
    const label = labelOf(p, at)
    return { id: Number(ins.run(JSON.stringify(p), label, at).lastInsertRowid), label }
  })
}

/** The feature a chat button belongs to. `p:<id>` = the saved proposal's feature (unknown type or missing row: none); anything else = the Telegram table. */
export function buttonFeature(db: DatabaseSync, data: string): Feature | null {
  const id = /^p:(\d+)$/.exec(data)?.[1]
  if (id === undefined) return botFeature(undefined, data)
  const row = db.prepare('SELECT action FROM proposals WHERE id = ?').get(Number(id)) as { action: string } | undefined
  if (!row) return null
  try { return proposalFeature((JSON.parse(row.action) as { type?: string }).type ?? '') } catch { return null }
}

const offProposal = (type: string): string | null => { const f = proposalFeature(type); return f && !featureOn(f) ? offReply(f) : null }

type Row = { id: number; action: string; created_at: string; done_at: string | null }

// Runs once. 'missing' / 'done' / 'expired' are the three ways it can refuse.
export const TIME_PASSED = 'That time has already passed — ask again.'

export function runProposal(store: Store, id: number, at: string): { status: 'ok'; reply: string; entryKeys: string[] } | { status: 'missing' | 'done' | 'expired'; reply: string } {
  const row = store.db.prepare('SELECT * FROM proposals WHERE id = ?').get(id) as Row | undefined
  if (!row) return { status: 'missing', reply: 'No such suggestion.' }
  if ((JSON.parse(row.action) as { type: string }).type === 'session_choice') return { status: 'missing', reply: 'No such suggestion.' } // only an sc: tap runs these
  if (row.done_at) return { status: 'done', reply: ALREADY_DONE }
  const p = JSON.parse(row.action) as Proposal
  const off = offProposal(p.type)
  if (off) return { status: 'missing', reply: off } // left open: switching the feature on later makes it run
  if (Date.parse(at) - Date.parse(row.created_at) > (p.type === 'bubble' ? BUBBLE_PROPOSAL_TTL_MS : PROPOSAL_TTL_MS)) return { status: 'expired', reply: EXPIRED }
  if (p.type === 'mail_draft' || p.type === 'cal_pick' || p.type === 'cal_move' || p.type === 'cal_remove') return { status: 'missing', reply: 'No such suggestion.' } // only runProposalAsync runs these
  let reply: string, key: string, more: string[] = []
  if (p.type === 'task') {
    const r = createTask(store, p)
    reply = r.line; key = `task_${r.task.id}`
  } else if (p.type === 'worked') {
    const b = logPastBlock(store.db, { side: 'work', lane: p.lane, minutes: p.minutes }, p.endAt ?? at) // the day it was worked, not the day he tapped
    reply = `Added ${fmtMin(p.minutes)} to ${LANE_NAME[p.lane]}.`; key = `block:${b.id}`
  } else if (p.type === 'shopping_add') {
    const r = shoppingAddFor(store.db, p, at)
    reply = r.line; key = r.keys[0] ?? ''; more = r.keys.slice(1)
  } else if (p.type === 'save_food') {
    const { type: _t, ...f } = p
    const foodId = saveFood(store.db, f, at)
    reply = savedLine(f); key = `food:${foodId}`
  } else if (p.type === 'remember') {
    // The fact may have been kept another way since she offered. An empty key is dropped below, so that reply has no Undo.
    if (hasMemory(store.db, p.text)) { reply = 'Already remembered.'; key = '' }
    else { const m = addMemory(store.db, p.text, at); reply = `Remembered: ${m.text}`; key = `memory:${m.id}` }
  } else if (p.type === 'book_read') {
    const r = readBookTap(store, p, at)
    if (!r.ok) return { status: 'missing', reply: r.reply }
    reply = r.reply; key = r.entryKey
  } else if (p.type === 'tasks_done') {
    reply = tickAll(store, p, row.created_at, at); key = ''
  } else if (p.type === 'meal') {
    const { type: _t, photoPath, group: _g, ...meal } = p
    const m = mealLog(store, meal, meal.description, at, photoPath ?? null)
    reply = [loggedLine(store.db, meal, at), alcoholLine(store.db, meal.alcoholUnits, at, false), foodLine(store, meal.saltyFoods ?? [], at, fullnessLine(meal))].filter(Boolean).join('\n'); key = `log_${m.id}`
  } else if (p.type === 'meal_swap') {
    // His tap is the go-ahead. The old row goes only if it is still a meal logged today; a second photo of the same packet finds it gone.
    const old = /^log_(\d+)$/.exec(p.removeKey), log = old ? store.getLog(Number(old[1])) : null
    const gone = !(log && log.kind === 'meal' && localDay(log.at) === localDay(at) && removeEntry(store, p.removeKey, at))
    const m = mealLog(store, p.meal, p.meal.description, gone ? at : log.at, p.photoPath ?? null) // a swap corrects the numbers, not when he ate
    const left = gone ? null : leftSentence(store.db, at) // leftSentence spends the once-a-day sync warning
    reply = [gone ? `The old entry was already gone, so I just logged the label.\n${loggedLine(store.db, p.meal, at)}` : `Swapped my guess for the label: ${p.meal.description} ${p.meal.kcal} kcal, ${p.meal.proteinG} g protein.${left ? ` ${left}` : ''}`, alcoholLine(store.db, p.meal.alcoholUnits, at, false)].filter(Boolean).join('\n'); key = `log_${m.id}`
  } else if (p.type === 'bubble') {
    const r = runBubble(store, id, p.kind, at)
    if (r === 'done') { store.db.prepare('UPDATE proposals SET done_at = ? WHERE id = ?').run(at, id); return { status: 'done', reply: ALREADY_DONE } }
    reply = r.reply; key = r.key ?? ''
  } else {
    // A one-off reminder tapped after its time would be created in the past.
    if (p.at && londonToUtc(p.at.slice(0, 10), p.at.slice(11)) <= at) return { status: 'expired', reply: TIME_PASSED }
    const r = createReminder(store, p, at)
    if (!r) return { status: 'expired', reply: EXPIRED } // normalised proposals always carry a time; this is only a guard
    reply = r.line; key = `reminder:${r.reminder.id}`
  }
  store.db.prepare('UPDATE proposals SET done_at = ? WHERE id = ?').run(at, id)
  if (p.type === 'meal' || p.type === 'save_food' || p.type === 'reminder' || p.type === 'task') recordEvent(store.db, at, 'done', reply.split('\n')[0]) // code-built replies only
  // Several "should I" options in one reply are one pick: running one closes the others (never logged).
  if ((p.type === 'meal' || p.type === 'book_read') && p.group) store.db.prepare("UPDATE proposals SET done_at = ? WHERE done_at IS NULL AND json_extract(action, '$.group') = ?").run(at, p.group)
  // Two photos of one packet are two offers for one guess: the first tap closes the other, so the label is logged once.
  if (p.type === 'meal_swap') store.db.prepare("UPDATE proposals SET done_at = ? WHERE done_at IS NULL AND json_extract(action, '$.type') = 'meal_swap' AND json_extract(action, '$.removeKey') = ?").run(at, p.removeKey)
  return { status: 'ok', reply, entryKeys: [key, ...more].filter(Boolean) }
}

export type MailDrafter = { draft: (id: number) => Promise<{ draftUrl: string }> }

// A tap on any proposal. A mail draft calls Gmail, so it is async; every other kind runs as before.
// Only createDraft is ever reached: nothing here sends. Marked done only after the draft exists, so a failure stays tappable.
export type CalendarRunner = { change: CalendarChange; events?: EventsBetween }
export type ProposalResult = ReturnType<typeof runProposal> | { status: 'failed'; reply: string }

export async function runProposalAsync(store: Store, id: number, at: string, mail?: MailDrafter, cal?: CalendarRunner): Promise<ProposalResult | { status: 'ok'; reply: string; entryKeys: string[]; proposals?: ProposalRef[] }> {
  const row = store.db.prepare('SELECT * FROM proposals WHERE id = ?').get(id) as Row | undefined
  const p = row ? (JSON.parse(row.action) as Proposal) : null
  const off = p && offProposal(p.type)
  if (off) return { status: 'missing', reply: off }
  if (row && (p?.type === 'cal_pick' || p?.type === 'cal_move' || p?.type === 'cal_remove')) {
    if (row.done_at) return { status: 'done', reply: ALREADY_DONE }
    if (Date.parse(at) - Date.parse(row.created_at) > PROPOSAL_TTL_MS) return { status: 'expired', reply: EXPIRED }
    if (!cal) return { status: 'failed', reply: "I can't change your calendar yet. Reconnect Google in the Mail card first." }
    // Claimed first so a double tap runs once; given back if Google didn't take it, so the key still works.
    if (store.db.prepare('UPDATE proposals SET done_at = ? WHERE id = ? AND done_at IS NULL').run(at, id).changes !== 1) return { status: 'done', reply: ALREADY_DONE }
    const r = await runCalProposal(store, p, { ...cal, nowIso: at })
    if (r.status === 'failed') { store.db.prepare('UPDATE proposals SET done_at = NULL WHERE id = ?').run(id); return r }
    if (p.type === 'cal_pick') store.db.prepare("UPDATE proposals SET done_at = ? WHERE done_at IS NULL AND json_extract(action, '$.type') = 'cal_pick' AND created_at = ?").run(at, row.created_at) // one pick closes its siblings
    return { status: 'ok', reply: r.reply, entryKeys: [], ...(r.proposals ? { proposals: r.proposals } : {}) }
  }
  if (!row || p?.type !== 'mail_draft') return runProposal(store, id, at)
  if (row.done_at) return { status: 'done', reply: ALREADY_DONE }
  if (Date.parse(at) - Date.parse(row.created_at) > PROPOSAL_TTL_MS) return { status: 'expired', reply: EXPIRED }
  if (!mail) return { status: 'failed', reply: "Mail isn't set up." }
  try {
    const r = await mail.draft(p.mailId)
    store.db.prepare('UPDATE proposals SET done_at = ? WHERE id = ?').run(at, id)
    return { status: 'ok', reply: `Draft saved in Gmail for ${p.from}. Check it and send it yourself.\n${r.draftUrl || DRAFTS_URL}`, entryKeys: [] }
  } catch (e) {
    console.error('mail_draft failed:', e)
    return { status: 'failed', reply: "Couldn't draft that — try again in the app." }
  }
}

// "Which session?" buttons: one row per way to carry on, kept beside the proposals but run only by an sc: tap.
export type SessionChoice = { type: 'session_choice'; pick: Candidate | { kind: 'new' }; text: string; project: string | null; at: string; group: string; originalText?: string; productResearch?: true; research?: true }

export function saveSessionChoices(store: Store, picks: { label: string; pick: SessionChoice['pick'] }[], o: { text: string; project: string | null; originalText?: string; productResearch?: true; research?: true }, at: string): ProposalRef[] {
  const group = randomUUID() // one question's buttons, even when one message asks two
  const ins = store.db.prepare('INSERT INTO proposals (action, label, created_at) VALUES (?, ?, ?)')
  return picks.map(({ label, pick }) => {
    const c: SessionChoice = { type: 'session_choice', pick, text: o.text, project: o.project, at, group, originalText: o.originalText, productResearch: o.productResearch, research: o.research }
    return { id: Number(ins.run(JSON.stringify(c), label, at).lastInsertRowid), label }
  })
}

// Leaves it open: markSessionChoice closes it once the work is handed off.
export function claimSessionChoice(store: Store, id: number, at: string): { status: 'ok'; choice: SessionChoice } | { status: 'missing' | 'done' | 'expired'; reply: string } {
  const row = store.db.prepare('SELECT * FROM proposals WHERE id = ?').get(id) as Row | undefined
  const c = row ? (JSON.parse(row.action) as { type: string }) : null
  if (!row || c?.type !== 'session_choice') return { status: 'missing', reply: 'No such suggestion.' }
  if (row.done_at) return { status: 'done', reply: ALREADY_DONE }
  if (Date.parse(at) - Date.parse(row.created_at) > PROPOSAL_TTL_MS) return { status: 'expired', reply: EXPIRED }
  return { status: 'ok', choice: c as SessionChoice }
}

// Marked only once the work is handed off. False = another tap got there first. The other buttons from the same question close with it.
const SIBLINGS = "action LIKE '{\"type\":\"session_choice\"%' AND json_extract(action, '$.group') = (SELECT json_extract(action, '$.group') FROM proposals WHERE id = ?)"
export function markSessionChoice(store: Store, id: number, at: string): boolean {
  if (store.db.prepare('UPDATE proposals SET done_at = ? WHERE id = ? AND done_at IS NULL').run(at, id).changes !== 1) return false
  store.db.prepare(`UPDATE proposals SET done_at = ? WHERE done_at IS NULL AND ${SIBLINGS}`).run(at, id)
  return true
}
export const unmarkSessionChoice = (store: Store, id: number): void => { store.db.prepare(`UPDATE proposals SET done_at = NULL WHERE ${SIBLINGS}`).run(id) }

// "yes" / "go ahead": a lone affirmation, optionally repeated ("Yeah. Go ahead.").
const LEAD = /^(yes|yeah|yep|ok|okay|sure)[,.! ]+(?=\S)/i
const AFFIRM = /^(yes|yeah|yep|ok|okay|sure|go|go ahead|do it|do that|please|please do|go for it|go on|go on then|sounds good|let'?s do it|why not)[.! ]*$/i
export const GO_AHEAD_MS = 30 * 60_000
export const isAffirmation = (text: string): boolean => AFFIRM.test(text.trim().replace(LEAD, ''))

// What an affirmation points at: every one-tap button on her newest turn (mail drafts included), if that turn is under 30 min old.
// The turn carries the time his message arrived, not when a slow photo batch finished, so the window is wider than a reply gap.
// More than one means he must pick; a lone mail draft is left to its button (it needs the mailbox).
export function offeredProposals(store: Store, at: string): number[] {
  const t = store.db.prepare("SELECT at, keys FROM lily_turns WHERE who = 'lily' AND at <= ? ORDER BY at DESC, id DESC LIMIT 1").get(at) as { at: string; keys: string | null } | undefined
  const isBubble = (id: number) => (JSON.parse((store.db.prepare('SELECT action FROM proposals WHERE id = ?').get(id) as { action: string }).action) as { type: string }).type === 'bubble'
  const fromTurn = !t?.keys || Date.parse(at) - Date.parse(t.at) > GO_AHEAD_MS ? [] : (JSON.parse(t.keys) as { data: string }[]).flatMap((k) => /^p:(\d+)$/.exec(k.data)?.[1] ?? []).map(Number)
    .filter((id) => !!store.db.prepare('SELECT 1 FROM proposals WHERE id = ?').get(id)).filter((id) => !isBubble(id)) // a bubble's own chat button lives 30 min; by voice it counts only while it is on the desk (below)
  // Last fallback: the bubble on the desk now, unless a newer turn of hers offers buttons.
  const live = liveBubble(store, at)
  return live && (!fromTurn.length || live.createdAt >= (t?.at ?? '')) ? [live.proposalId] : fromTurn
}
// Her newest turn offered a session in words ("get a session on it", "just say the word"): its text, so "yes" can start one.
const SESSION_OFFER = /\b(get|start|spin up|put) (a|another) (claude )?session on (it|this|that)\b|\bsay the word\b.*\bsession\b|\bsession\b.*\bsay the word\b/is
export function offeredSession(store: Store, at: string): string | null {
  const t = store.db.prepare("SELECT at, text FROM lily_turns WHERE who = 'lily' AND at <= ? ORDER BY at DESC, id DESC LIMIT 1").get(at) as { at: string; text: string } | undefined
  return t && Date.parse(at) - Date.parse(t.at) <= GO_AHEAD_MS && SESSION_OFFER.test(t.text) ? t.text : null
}
export const isMailDraft = (store: Store, id: number): boolean => {
  const row = store.db.prepare('SELECT action FROM proposals WHERE id = ?').get(id) as { action: string } | undefined
  return !!row && (JSON.parse(row.action) as { type: string }).type === 'mail_draft'
}
