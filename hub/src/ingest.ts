import { atDesk } from './deskFirst.js'
import type { EngineerEnd, EngineerIo } from './partCall.js'
import { actionFeature, featureOn, offReply } from './features.js'
import type { Job, PartJobs, R as PartR } from './partJobs.js'
import { getRoutine, findRoutine, listRoutines, deleteRoutine, setSchedule, saveRoutine, splitPlan, MAX_PLAN, NAME_MAX } from './routines.js'
import { DESK_ONLY_LINE, OFFLINE_LINE, MONEY_LINE, endWithStop, laptopDone, laptopLine, type LaptopPort } from './laptop.js'
import type { DatabaseSync } from 'node:sqlite'
import { randomInt, randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { addBook } from './books.js'
import { CATCH_UP, catchUpFor, type BriefWriter } from './briefs.js'
import { addFact, addNote, bookMemory, chapterNum, findBook, newestReading, pageNum, setPlace, syncFinished, syncPct, startUndo, undoAdd, undoBook, undoPlaced } from './bookMemory.js'
import type { createArt } from './bookArt.js'
import type { Engine } from './artDraw.js'
import { dailiesToday, matchDaily, toggleTick } from './dailies.js'
import { fmtMin, logReading } from './reading.js'
import { alcoholLine } from './alcohol.js'
import { createReminder, createTask, mealLog } from './create.js'
import { digestOn } from './digest.js'
import { recentSessionName, recordEvent } from './events.js'
import { leftSentence, loggedLine } from './evening.js'
import { kcalTarget } from './kcal.js'
import { gymToday, isToldWorkout, readGym, toldNote, WORKOUT_WORDS } from './gym.js'
import { clip, normalizeSpoken, ownerName, stripSpoken, ANSWER_MODEL, PHOTO_MODEL, UNDERSTAND_MODEL, type Action, type Ai, type AnswerInput, type BookPage, type KindleItem, type Aside, type Entry, type Meal, type PhotoDayContext, type UnderstandInput } from './ai.js'
import { addItem, backfillNotes, deleteItem, deleteItemsByLog, getItem, search, setItemSummary, type Item } from './brain.js'
import { BlockRunning, logPastBlock, nextUp, runningBlock, startBlock, startError, stopBlock, endExpired } from './blocks.js'
import { addDays, awardXp, laneMinutes, laneTargets, revokeKey, revokeLogXp, revokeTaskXp, localDay } from './day.js'
import { award } from './game/ledger.js'
import { pickQuest } from './game/quests.js'
import { restToday } from './game/rest.js'
import { addTreat, claimTreat, listTreats, matchTreat } from './game/shop.js'
import { characterReply } from './game/sheet.js'
import { ensurePortrait, setLook } from './game/portrait.js'
import { napMinutes, nightSummary, type Core } from './night.js'
import { weekData } from './review.js'
import { stressSummary } from './stress.js'
import { BREAKDOWN_FAILED, CantBreakDown, breakDown, breakdownReply, setNudge } from './focus.js'
import { guessSuffix } from './guess.js'
import { fetchPage as realFetchPage } from './fetchPage.js'
import { correct, logJudgment } from './learn.js'
import { takeAside } from './asides.js'
import { HOOVER_TRIAL, HooverTrial, matchRooms, type Hoover } from './hoover.js'
import { heaterReply, type Heater } from './heater.js'
import type { InstantAction } from './talk-jev.js'
import { NOT_CONFIGURED as GOVEE_OFF, type Govee } from './govee.js'
import { NOT_CONNECTED as SPOTIFY_OFF, type Spotify } from './spotify.js'
import { UberError, type Uber, type UberAdd } from './ubereats.js'
import { isAffirmation, isMailDraft, isTicks, isTickYes, offeredProposals, offeredSession, manyTicks, runProposalAsync, saveProposals, saveSessionChoices, tickAll, tickAsk, type ProposalRef } from './proposals.js'
import { searchResearch } from './research.js'
import { dropReminder, getReminder, openReminders, repeatLabel, upcoming, whenLabel, type Reminder } from './reminders.js'
import { energyOn } from './energy.js'
import { dayWhen, type CalendarAddResult, type CalendarChange, type CalendarEvent } from './calendar.js'
import { CAL_CHANGE_DENIED, CAL_CHANGE_FAILED, CAL_CHANGE_NO_SCOPE, findEvents, planChange, planPick, type EventsBetween, type Intent } from './calendarChange.js'
import { safeErr, startingNames, liveAgents, matchAgent, recentPhotoPaths, sessionCandidates, type LilyRow, resolveProject, startSession, partRequest, partRequestDetails, isPartPhoto, statusText, stopSession, tellAgent, tellCandidate, heardNote, STACK_DENIED, STACK_OFF, type StackDeps } from './stack.js'
import { strikeOffLine } from './morning.js'
import { readingChat } from './readingChat.js'
import { readSpa } from './spa.js'
import { readCinema } from './cinema.js'
import { NO_TIMER, replySaved, startTimer, type Timer } from './timing.js'
import { addMemory, addTurn, assistantName, deleteMemory, getMemory, hasMemory, lilySessions as recentSessions, memoryForModel, offeredRecently, recentTurns, todayTimeline, understandHistory, type TurnKey, type TurnMedia, type TurnSource } from './turns.js'
import { foodLine } from './foodLine.js'
import { joinedGroup, mealGroups } from './meals.js'
import { fullnessLine } from './fullness.js'
import { groceryOrderAdd } from './grocery.js'
import { foodsForAnswer, foodsForModel, missingFoods, unknownSavedFood, kitchenAdd, kitchenList, kitchenRemoveByName, loggedBefore, recentMeals, shoppingAddFor, shoppingBought, shoppingList, saveFood, savedLine, useSavedFood, isSavedName } from './foods.js'
import { fastDrinkWarn, waterLine, waterToday } from './water.js'
import type { Store } from './store.js'
import type { Lane, LogEntry, Side, Task } from './types.js'
import { NO_PLACE_ORDER } from './home.js'

// untrusted: the reply holds text not written from his words (an answer, a session's name), so `understand` never sees it as history.
export type Result = { saved: (Task | LogEntry)[]; reply: string; entryKeys: string[]; proposals?: ProposalRef[]; choices?: ProposalRef[]; keys?: TurnKey[]; untrusted?: true; onlyQuestion?: true; saveOnly?: true; plain?: string; deviceRan?: InstantAction; spoken?: string; deviceFailed?: true } // plain: the reply without her aside, which is free model text. spoken: what the desk says out loud when it must be shorter than reply (a voice-logged meal names the food, no numbers). deviceRan: set only when the whole turn was one device action that the device answered ok (the talk phrase table learns from it). deviceFailed: a device action in this turn did not succeed, even if the reply reads as partly fine ("2 of 3 off. Kitchen didn't answer.")

const NOTE_FAILED = "Saved as a note — couldn't sort it."
export const AI_DOWN = "Couldn't reach the AI just now, so nothing was saved. Send it again in a few minutes."
// Removing a meal/habit/metric takes its XP back and keeps the entry as a note; removing a note deletes it.
export function removeLog(store: Store, rec: LogEntry, at: string): void {
  if (rec.kind === 'people') { revokeKey(store.db, `people:${rec.id}`, at); return store.deleteLog(rec.id) }
  if (rec.kind === 'water') return store.deleteLog(rec.id) // a drink has no XP and is no note: undo removes it
  if (rec.kind === 'note') {
    deleteItemsByLog(store.db, rec.id)
    return store.deleteLog(rec.id)
  }
  if (rec.kind === 'meal' || rec.kind === 'habit' || rec.kind === 'metric') revokeLogXp(store.db, rec, at)
  store.demoteLog(rec.id)
  backfillNotes(store.db) // the demoted entry is now a note, so Find must see it
}

const NOTHING_REMOVED = "Nothing removed — couldn't find that entry."

const blank = { value: null, unit: null, kcal: null, proteinG: null, carbsG: null, fatG: null, photoPath: null }

// Every note is searchable straight away (fallback notes too, not only after the startup backfill).
const noteLog = (store: Store, name: string, raw: string, at: string, photoPath: string | null = null, side: Side = 'life', kind: 'note' | 'idea' = 'note') => {
  const log = store.addLog({ ...blank, kind: 'note', side, name: name.slice(0, 60), photoPath, raw, at })
  addItem(store.db, { kind, side, text: raw || name || 'photo', logId: log.id }, at)
  return log
}

// A note or idea Robin sent: the log row (so reply-remove and the app's lists see it) plus the searchable item linked to it.
export const noteWithItem = (store: Store, kind: 'note' | 'idea', name: string, raw: string, side: Side, at: string) => {
  return noteLog(store, name, raw, at, null, side, kind)
}

export const londonNow = (iso: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]))
  return `${p.weekday} ${localDay(iso)} ${p.hour}:${p.minute}`
}

const hhmm = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))

const logLabel = (l: LogEntry) =>
  l.kind === 'meal' ? `meal: ${l.name} (${l.kcal} kcal, ${hhmm(l.at)})`
    : l.kind === 'metric' ? `metric: ${l.name} ${l.value}${l.unit ? ` ${l.unit}` : ''} (${hhmm(l.at)})`
    : l.kind === 'people' ? `saw ${l.name} (${hhmm(l.at)})`
    : l.kind === 'water' ? `water: ${l.value} ml (${hhmm(l.at)})`
    : l.kind === 'habit' ? `habit: ${l.name} (${hhmm(l.at)})`
    : l.kind === 'reading' ? `reading: ${l.name} ${l.value} min ${l.unit} (${hhmm(l.at)})`
    : `note: ${l.name}`
const taskLabel = (t: Task) => `task: ${t.title}${t.side === 'work' ? ` (work/${t.lane})` : ''}`

const memoryLabel = (text: string) => `Remembered: ${text}`
const reminderLabel = (r: Reminder) => `reminder: ${r.text} (${r.repeat ? repeatLabel(r.repeat) : whenLabel(r.dueAt)}${r.belowWater ? ', only if behind on water' : ''})`
const isReminder = (r: Task | LogEntry | Reminder): r is Reminder => 'dueAt' in r

// A record by entry key (log_<id> / task_<id> / reminder:<id>), any day.
function entryRecord(store: Store, key: string): { rec: Task | LogEntry | Reminder | Item; label: string } | null {
  // Links are items with no log row behind them.
  if (key.startsWith('item:')) {
    const it = getItem(store.db, Number(key.slice(5)))
    return it ? { rec: it, label: `Link: ${it.title || (it.url ? hostOf(it.url) : it.text)}` } : null
  }
  if (key.startsWith('reminder:')) {
    const r = getReminder(store.db, Number(key.slice(9)))
    return r && r.status === 'open' ? { rec: r, label: reminderLabel(r) } : null
  }
  const [kind, idStr] = key.split('_')
  const id = Number(idStr)
  if (kind === 'task') {
    const t = store.listTasks().find((x) => x.id === id)
    return t ? { rec: t, label: taskLabel(t) } : null
  }
  if (kind === 'log') {
    const l = store.getLog(id)
    return l ? { rec: l, label: logLabel(l) } : null
  }
  return null
}

// Task -> drop (XP back if done); log -> demote to note; reminder -> drop. Every remove path comes through here, so this is where it is journaled
// (a link is not: its label is a page title). The label is built from a model's words, so the event is untrusted.
function removeRecord(store: Store, rec: Task | LogEntry | Reminder | Item, at: string): void {
  const journal = (label: string) => recordEvent(store.db, at, 'removed', `Removed ${label}`)
  if ('logId' in rec) deleteItem(store.db, rec.id)
  else if ('dueAt' in rec) { dropReminder(store.db, rec.id); journal(reminderLabel(rec)) }
  else if ('status' in rec) {
    if (rec.status === 'done') revokeTaskXp(store.db, rec.id, at)
    store.dropTask(rec.id)
    journal(taskLabel(rec))
  } else if (rec.kind === 'note' && (store.db.prepare('SELECT demoted_from FROM logs WHERE id = ?').get(rec.id) as { demoted_from: string | null } | undefined)?.demoted_from) {
    return // already removed once (kept as a note): a retried Undo or second "remove that" must not delete it
  } else { removeLog(store, rec, at); journal(logLabel(rec)) }
}

export const LANE_NAME = { client: 'Client', own: 'Own', life: 'Life' } as const

// "Just did an hour on my own projects": a finished block ending now, in that lane (life = the life side).
export function loggedPast(store: Store, o: { minutes: number; lane: 'client' | 'own' | 'life' }, at: string): { reply: string; entryKeys: string[] } {
  const b = o.lane === 'life' ? logPastBlock(store.db, { side: 'life', lane: null, minutes: o.minutes }, at) : logPastBlock(store.db, { side: 'work', lane: o.lane, minutes: o.minutes }, at)
  return { reply: `Logged ${fmtMin(o.minutes)} on ${LANE_NAME[o.lane]}.`, entryKeys: [`block:${b.id}`] }
}

// Removes one entry by key (the reply-"remove" path and the app's Undo). False when the key matches nothing.
export function removeEntry(store: Store, key: string, at: string, stack?: Omit<StackDeps, 'store'>): boolean {
  if (key.startsWith('session:')) return !!stack && stopSession({ store, ...stack }, Number(key.slice(8)))
  if (key.startsWith('memory:')) return deleteMemory(store.db, Number(key.slice(7)))
  if (key.startsWith('block:')) return store.db.prepare('DELETE FROM blocks WHERE id = ? AND ended_at IS NOT NULL').run(Number(key.slice(6))).changes === 1
  if (key.startsWith('food:')) return store.db.prepare('DELETE FROM foods WHERE id = ?').run(Number(key.slice(5))).changes === 1
  if (key.startsWith('shopping:')) return store.db.prepare('DELETE FROM shopping WHERE id = ?').run(Number(key.slice(9))).changes === 1
  if (key.startsWith('book:')) return undoBook(store.db, Number(key.slice(5)))
  if (key.startsWith('kitchen:')) return store.db.prepare('DELETE FROM kitchen WHERE id = ?').run(Number(key.slice(8))).changes === 1
  const target = entryRecord(store, key)
  if (!target) return false
  removeRecord(store, target.rec, at)
  return true
}

// A voice note whose transcription failed: kept as a note pointing at the audio.
export function untranscribedNote(store: Store, audioPath: string, at: string): LogEntry {
  const log = store.addLog({ ...blank, kind: 'note', side: 'life', name: 'voice note (untranscribed)', raw: `[voice note, transcription failed: ${audioPath}]`, at })
  backfillNotes(store.db)
  return log
}

// What "remove that" can point at: today's logged meals/habits/metrics and open tasks, newest first, max 20.
export function todayEntries(store: Store, at: string, allowStack = true): Entry[] {
  const logs = store.logsOn(localDay(at)).filter((l) => l.kind !== 'note').map((l) => ({ key: `log_${l.id}`, t: l.at, label: logLabel(l) }))
  const tasks = store.listTasks(undefined, 'open').map((t) => ({ key: `task_${t.id}`, t: t.createdAt, label: taskLabel(t) }))
  const reminders = openReminders(store.db).map((r) => ({ key: `reminder:${r.id}`, t: r.createdAt, label: reminderLabel(r) }))
  const memory = (store.db.prepare('SELECT id, at, text FROM lily_memory ORDER BY id DESC LIMIT 20').all() as { id: number; at: string; text: string }[]).filter((m) => localDay(m.at) === localDay(at)).map((m) => ({ key: `memory:${m.id}`, t: m.at, label: memoryLabel(m.text) }))
  // Sessions started in the last 15 min and still alive, so "no, the spa" can stop the one just started.
  const since = new Date(Date.parse(at) - 15 * 60_000).toISOString()
  const sessions = !allowStack ? [] : (store.db.prepare("SELECT id, name, text, started_at FROM lily_sessions WHERE started_at > ? AND started_at <= ? AND status NOT IN ('stopped', 'failed', 'stop_failed', 'closed')").all(since, at) as { id: number; name: string; text: string; started_at: string }[])
    .map((r) => ({ key: `session:${r.id}`, t: r.started_at, label: `Session ${r.name || '(starting)'}: ${clip(r.text ?? '', 60)}` }))
  return [...logs, ...tasks, ...reminders, ...memory, ...sessions].sort((x, y) => y.t.localeCompare(x.t)).slice(0, 20).map(({ key, label, t }) => ({ key, label, at: hhmm(t) }))
}

// A logged-time entry: a finished block, so a running timer can never be picked or removed.
function blockLabel(store: Store, key: string): string | null {
  const r = store.db.prepare('SELECT side, lane, planned_min FROM blocks WHERE id = ? AND ended_at IS NOT NULL').get(Number(key.slice(6))) as { side: string; lane: string | null; planned_min: number } | undefined
  return r ? `Time: ${fmtMin(r.planned_min)} on ${r.side === 'life' ? 'Life' : r.lane === 'client' ? 'Client' : 'Own'}` : null
}

export function resolveEntries(store: Store, keys: string[]): Entry[] {
  return keys.flatMap((key) => {
    if (key.startsWith('block:')) { const l = blockLabel(store, key); return l ? [{ key, label: l }] : [] }
    if (key.startsWith('memory:')) { const m = getMemory(store.db, Number(key.slice(7))); return m ? [{ key, label: memoryLabel(m.text) }] : [] }
    if (key.startsWith('session:')) { const r = store.db.prepare("SELECT name FROM lily_sessions WHERE id = ? AND status != 'stopped'").get(Number(key.slice(8))) as { name: string } | undefined; return r ? [{ key, label: `Session ${r.name}` }] : [] }
    const r = entryRecord(store, key)
    return r ? [{ key, label: r.label }] : []
  })
}

const keyOf = (rec: Task | LogEntry) => ('status' in rec ? `task_${rec.id}` : `log_${rec.id}`)

// "Should I eat this?": numbers come from code. Nothing is logged; "Log it" is a proposal.
function considerReply(store: Store, m: Meal, tip: string | null, at: string): string {
  const lines = [`${m.description} ≈ ${m.kcal} kcal, ${m.proteinG} g protein.`]
  const kt = kcalTarget(store.db, at)
  if (kt) {
    const eaten = store.logsOn(localDay(at)).reduce((sum, l) => sum + (l.kcal ?? 0), 0)
    const left = Math.round(kt.target - eaten - m.kcal)
    lines.push(left >= 0 ? `If you eat it: ${left} kcal left of ${kt.target} today.` : `If you eat it: ${-left} over today's ${kt.target}.`)
  }
  const al = alcoholLine(store.db, m.alcoholUnits, at, true)
  if (al) lines.push(al)
  if (tip) lines.push(tip)
  return lines.join('\n')
}

const ASIDE_FOR: Action['type'][] = ['meal', 'habit', 'metric', 'water', 'task', 'note', 'idea', 'done', 'tick', 'worked', 'reminder', 'offer_memory'] // things he logged; questions and session talk speak for themselves

const CREATING = ['task', 'meal', 'habit', 'metric', 'water', 'note', 'idea']
export const creatingJudgment = (store: Store, rec: Task | LogEntry): number | null => {
  const r = store.db.prepare(
    `SELECT id FROM judgments WHERE record_type = ? AND record_id = ? AND action IN (${CREATING.map(() => '?').join(',')}) ORDER BY id LIMIT 1`,
  ).get('status' in rec ? 'task' : 'log', rec.id, ...CREATING) as { id: number } | undefined
  return r?.id ?? null
}

export type IngestDeps = {
  fetchPage?: (url: string) => Promise<{ title: string; text: string }>
  // Called with the background link fetch, so a test can await it. Default: fire and forget.
  onBackground?: (p: Promise<unknown>) => void
  // Stack control (start/tell/list Claude sessions). allowStack is true ONLY for Robin's own direct text/voice; default false.
  allowStack?: boolean
  stack?: Omit<StackDeps, 'store'>
  // Spoken yes: when set, start / tell / stopping a session ask this first. false = nothing runs. Unset for the app, bot and watch.
  confirmStack?: (question: string) => Promise<boolean | 'allow'>
  // Writes a real Google Calendar event. Same trust rule as sessions: only with allowStack.
  calendarAdd?: (ev: CalendarEvent) => Promise<CalendarAddResult>
  // Moves or deletes an event Google already has; calendarEvents finds it. Same trust rule. Without confirmStack (app, Telegram) nothing changes until a key is tapped.
  calendarChange?: CalendarChange
  calendarEvents?: EventsBetween
  // Brixo on his Windows laptop (laptop.ts). Needs allowStack AND confirmStack: only the desk has a spoken yes.
  laptop?: LaptopPort
  partJobs?: PartJobs // the 3D-print design jobs (partJobs.ts); used only while the `engineer` extra is on
  part?: { show: (job: number) => void; why: () => 'silence' | 'stop' | null } // desk voice: the design card goes up, and a silent question is noticed
  nameStack?: (question: string) => Promise<string | null> // desk only: asks a question whose answer is his next words (conversation.ts askName)
  // The robot hoover. Same trust rule: only with allowStack. Low stakes and reversible, so no confirmStack.
  hoover?: Hoover
  // The panel heaters. Same trust rule: only with allowStack; reversible, so no confirmStack.
  heater?: Heater
  // Spotify and the Govee lamps. Same trust rule: only with allowStack; reversible, so no confirmStack.
  spotify?: Spotify
  govee?: Govee
  // The talk lane: the model `understand` ran on (logged on each judgment row), and an `understand` already started for these same words. The caller checks the words match; a rejected early run falls back to a fresh call.
  understandModel?: string
  early?: Promise<(Action | Aside)[]>
  // His Uber Eats basket: adds an item, never pays. Same trust rule: only with allowStack.
  uber?: Uber
  // Open mail the model may pick from for "draft a reply to X". Same trust rule: only with allowStack.
  openMail?: (at: string) => { id: number; from: string; subject: string }[]
  // Called after a book is added (a cover is looked for soon). Optional: tests and the bot leave it out.
  bookAdded?: () => void
  // Pulls sleep, steps and vitals from the phone now, so a question about them sees last night in full. Optional; a failure is ignored.
  refreshHealth?: () => Promise<void>
  refreshGym?: () => Promise<void> // fetch Larkspur Lifts now: it is otherwise pulled hourly, so a workout just finished is missing
  // Where this message came from. Set, the conversation is recorded for every surface to share; unset (tests, internal callers) records nothing.
  source?: TurnSource
  // A timer the caller already started (Telegram voice: it holds `transcribe`). ingestText marks on it and ends it.
  timer?: Timer
  // A Telegram forward: someone else's words, recorded as untrusted so `understand` never reads them back.
  afterActionsOff?: boolean // talk only: the last thing Brixo said was the switched-off line (conversation.ts)
  forwarded?: boolean
  originalSpokenText?: string
  // Called with his turn's id the moment it is recorded, before the model runs (the app answers 202 from here). null = not recorded.
  onRecorded?: (turnId: number | null) => void
  // He swiped to reply to this Lily turn (app chat): its id is stored on his turn; its text, clipped, goes to the model as data.
  replyTurn?: number
  replyToTelegramMessage?: boolean
  replyToTelegramPhoto?: string
  replyText?: string
  replyUntrusted?: boolean // that turn holds outside text: `understand` gets replyText flagged, to work out what he means, never to act on (Robin chose this 2026-11-09)
  // A page photo taken from one book's page: it is saved to that book, not matched by title or newest-reading.
  bookId?: number
  // With bookId: the chapter and page he typed, overriding what the model read off the photo.
  placeChapter?: number
  placePage?: number
  // Book pictures (comics, "visualise this"). Unset where art isn't wired.
  art?: ReturnType<typeof createArt>
  // "Catch me up" brief writer; unset = the real one (claude -p).
  briefWriter?: BriefWriter
  // Picture engines for his portrait ("my look" starts a draw). Unset where art isn't wired.
  engines?: { codex: Engine; api: Engine }
}
const LEFT = 'Okay, left that.'
// "my look": his selfie (or his words) becomes the look the portrait is drawn from. Not from a forward or a caller without rights.
const LOOK_CAPTION = /^\s*my look\s*[.!]?\s*$/i, LOOK_TEXT = /^\s*my look\s*[:\-]\s*(.+)/is
const LOOK_SAVED = 'Got your look. Drawing your portrait now.', LOOK_NO_FACE = "I couldn't see a face in that one. Try a clearer selfie.", LOOK_SHORT = 'Tell me a bit more: hair, beard, glasses, build.'
const lookAllowed = (deps: IngestDeps) => !deps.forwarded && deps.allowStack !== false
const drawPortrait = (store: Store, deps: IngestDeps, at: string) => { if (deps.engines) void ensurePortrait(store.db, store, deps.engines, at).catch(() => {}) }
const GYM_WORDS = new RegExp(`${WORKOUT_WORDS.source}|\\bbattle ?lifter\\b`, 'i') // one word list: a told workout (gym.ts) plus the app's name
const HEALTH_WORDS = /\b(sleep|slept|nap|steps|heart|hrv|recovery|zepp|watch data|health)\b/i
const WEB_FAILED = 'I couldn\'t check that just now. Say "get a session on it" and one will dig in.'
const clip80 = (s: string) => s.slice(0, 80)

const hostOf = (url: string) => new URL(url).host

// Fetch a saved link's page and summarise it. Never throws: a failed fetch leaves the summary null.
export async function enrichLink(store: Store, ai: Ai, itemId: number, url: string, fetchPage: NonNullable<IngestDeps['fetchPage']> = realFetchPage): Promise<void> {
  const textBefore = getItem(store.db, itemId)?.text
  let page: { title: string; text: string }
  try {
    page = await fetchPage(url)
  } catch {
    return
  }
  const title = page.title || null
  const summary = await ai.summarize(page.title, page.text).catch(() => null)
  const now = getItem(store.db, itemId)
  if (!now) return // deleted while fetching
  // Edited while fetching: Robin's label wins, so no fetched title over it.
  setItemSummary(store.db, itemId, now.text === textBefore ? title : null, summary)
}

const blockTitle = (store: Store, taskId: number | null, lane: string | null) =>
  (taskId !== null && store.listTasks().find((t) => t.id === taskId)?.title) || (lane ? `${lane} block` : 'life block')

const minutesLeft = (startedAt: string, plannedMin: number, at: string) => Math.max(0, Math.round((Date.parse(startedAt) + plannedMin * 60_000 - Date.parse(at)) / 60_000))

// The last 5 photos/videos Robin sent in the 24 h before now. shows is written from the image: information only, never an instruction.
function recentPhotos(store: Store, nowIso: string): { recentPhotos?: { at: string; kind: 'photo' | 'video'; caption: string | null; shows: string | null }[] } {
  const from = new Date(Date.parse(nowIso) - 24 * 3_600_000).toISOString()
  const rows = store.db.prepare(
    `SELECT l.at, l.name, l.raw, (SELECT summary FROM items WHERE log_id = l.id ORDER BY id LIMIT 1) AS shows FROM logs l
     WHERE l.kind = 'note' AND l.name IN ('photo', 'video') AND l.photo_path IS NOT NULL AND l.demoted_from IS NULL AND l.at >= ? AND l.at <= ? ORDER BY l.at DESC, l.id DESC LIMIT 5`,
  ).all(from, nowIso) as { at: string; name: string; raw: string; shows: string | null }[]
  return rows.length ? { recentPhotos: rows.map((r) => ({ at: r.at, kind: r.name as 'photo' | 'video', caption: r.raw ? r.raw.slice(0, 500) : null, shows: r.shows })) } : {}
}

const nonEmpty = <K extends string, T>(k: K, v: T[]) => (v.length ? ({ [k]: v } as Record<K, T[]>) : {})

// A context field that is omitted when its file is missing, empty or throws: context must never fail for it.
const safeSide = <K extends string>(k: K, f: () => unknown): Partial<Record<K, unknown>> => { try { const v = f(); return v ? ({ [k]: v } as Record<K, unknown>) : {} } catch { return {} } }

// context.books: what he has read in reading/read books that have a visible note (at most 5), newest place first. Nothing past his place reaches the model.
// A book the question names (its title, or one of its characters) gets up to 6 KB; the others 2.5 KB. A question about "the series" adds the earlier books of that series he has read, one line per chapter.
const BOOK_FULL = 6000, BOOK_BRIEF = 2500, EARLIER = 3000
const bnorm = (t: string) => t.toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim()
// The stored series and number when he has them (Audible), else the number in the title.
const seriesOf = (title: string, stored?: { series: string | null; series_no: number | null }) => {
  if (stored?.series && stored.series_no !== null) return { base: bnorm(stored.series), n: stored.series_no }
  const m = /^(.*?)[\s,:-]*(?:book\s+)?(\d+)\b/.exec(bnorm(title.replace(/:.*$/, ''))); return m ? { base: m[1], n: Number(m[2]) } : null
}
const size = (v: unknown) => JSON.stringify(v).length
// Fill sections in order of usefulness: characters, places, then the newest chapters (the cut chapters are the oldest).
// An entry too big for what is left is skipped, never a stop: the later, smaller ones still fit.
function fit<T>(items: T[], budget: number): T[] { const out: T[] = []; let used = 0; for (const it of items) { const s = size(it); if (used + s > budget) continue; used += s; out.push(it) } return out }
// A long-running character keeps their latest facts, so one big entry can't crowd out the cast.
const latestFacts = (facts: string[], budget: number) => { const out: string[] = []; let used = 0; for (const f of [...facts].reverse()) { used += f.length + 3; if (used > budget) break; out.unshift(f) } return out }
function compactBook(m: NonNullable<ReturnType<typeof bookMemory>>, budget: number) {
  const latest = (name: string) => { const by = new Map<string, { chapter: number; text: string }>(); for (const p of m.progress) if (p.character.toLowerCase() === name.toLowerCase()) by.set(p.kind, p); return [...by].map(([kind, p]) => `${kind}: ${p.text} (ch ${p.chapter})`) }
  const characters = fit(m.characters.map((c) => ({ name: c.name, ...(c.aliases.length ? { aliases: c.aliases } : {}), ...(c.description ? { description: c.description } : {}), ...(latest(c.name).length ? { progression: latest(c.name) } : {}), facts: latestFacts(c.facts, budget * 0.08) })), budget * 0.4)
  const places = fit(m.places.map((p) => ({ name: p.name, description: p.description })), budget * 0.1)
  const notes = fit([...m.notes].reverse().map((n) => ({ chapter: n.chapter, ...(n.title ? { title: n.title } : {}), note: n.note, fromWeb: n.source === 'web' || n.source === 'research' })), budget - size(characters) - size(places)).reverse()
  return { characters, places, notes }
}
function booksContext(db: Store['db'], question = '') {
  const ids = db.prepare("SELECT id FROM books WHERE status IN ('reading', 'paused', 'read') ORDER BY coalesce(pos_at, '') DESC, id DESC").all() as { id: number }[]
  const q = ` ${bnorm(question)} `
  const stored = new Map((db.prepare('SELECT id, series, series_no FROM books').all() as { id: number; series: string | null; series_no: number | null }[]).map((r) => [r.id, r]))
  const all = ids.map(({ id }) => bookMemory(db, id)).filter((m): m is NonNullable<typeof m> => !!m && (m.notes.length > 0 || m.characters.length > 0 || m.places.length > 0))
  const named = (m: (typeof all)[number]) => q.includes(` ${bnorm(m.book.title)} `) || m.characters.some((c) => [c.name, ...c.aliases].some((n) => bnorm(n).length >= 3 && q.includes(` ${bnorm(n)} `)))
  // Books the question names come first, then the ones he is reading, then the rest; the cap of 5 applies after that.
  const rank = (m: (typeof all)[number]) => (named(m) ? 0 : m.book.status === 'reading' ? 1 : 2)
  const mems = all.map((m, i) => ({ m, i })).sort((a, b) => rank(a.m) - rank(b.m) || a.i - b.i).map((x) => x.m)
  const wantsSeries = /\bseries\b/.test(q)
  return mems.slice(0, 5).map((m) => {
    const { chapter, page } = m.place
    const isNamed = named(m) || (wantsSeries && m === mems[0] && !mems.some(named)) // "the series" with no title: the book he is on
    const detail = compactBook(m, isNamed ? BOOK_FULL : BOOK_BRIEF)
    const s = seriesOf(m.book.title, stored.get(m.book.id))
    const earlier = wantsSeries && isNamed && s
      ? mems.flatMap((o) => { const os = seriesOf(o.book.title, stored.get(o.book.id)); return o.book.status === 'read' && os && os.base === s.base && os.n < s.n ? [{ o, n: os.n }] : [] })
        .sort((a, b) => a.n - b.n).slice(0, 4)
        .map(({ o }) => ({ title: o.book.title, chapters: fit(o.notes.map((n) => `${n.chapter}: ${n.note.slice(0, 120)}`), EARLIER) }))
      : []
    return {
      title: m.book.title, author: m.book.author,
      place: [chapter !== null ? `ch ${chapter}` : '', page !== null ? `p ${page}` : ''].filter(Boolean).join(' ') || 'unknown',
      ...(m.tone ? { tone: m.tone } : {}),
      ...detail,
      ...(earlier.length ? { earlierBooks: earlier } : {}),
    }
  })
}

// Context keys that belong to one feature. Gym has none of its own: its burn rides inside kcal.
const CONTEXT_FEATURE: [Parameters<typeof featureOn>[0], string[]][] = [
  ['health', ['kcal', 'recentWeighIns', 'mealGroups', 'mealsToday', 'recentMeals', 'savedFoods', 'stressToday', 'recentNights']],
  ['reading', ['books']], ['work', ['sessions']], ['spa', ['spa']], ['cinema', ['cinema']],
]
function withoutOff<T extends { week: { body: unknown } }>(ctx: T): T {
  const out: Record<string, unknown> = { ...ctx }
  for (const [f, keys] of CONTEXT_FEATURE) if (!featureOn(f)) for (const k of keys) delete out[k]
  if (!featureOn('health')) { const { body: _b, ...week } = ctx.week; out.week = week }
  return out as T
}

// What the assistant may answer from: the best-matching items, open tasks, the running block, lane minutes, upcoming reminders.
export function buildContext(store: Store, question: string, nowIso: string) {
  const day = localDay(nowIso)
  const mins = laneMinutes(store.db, day)
  const targets = laneTargets(store.db)
  const block = runningBlock(store.db)
  const eaten = Math.round(store.logsOn(day).reduce((sum, l) => sum + (l.kcal ?? 0), 0))
  const kt = kcalTarget(store.db, nowIso)
  return withoutOff({
    yourName: assistantName(store),
    items: search(store.db, question, nowIso).map((i) => ({ kind: i.kind, date: localDay(i.at), text: i.text, title: i.title, summary: i.summary })),
    openTasks: store.listTasks(undefined, 'open').map((t) => ({ title: t.title, side: t.side, lane: t.lane, estMinutes: t.estMinutes, important: t.important })),
    runningBlock: block ? { title: blockTitle(store, block.taskId, block.lane), minutesLeft: minutesLeft(block.startedAt, block.plannedMin, nowIso) } : null,
    laneMinutes: { client: { done: mins.client, target: targets.client }, own: { done: mins.own, target: targets.own }, life: mins.life },
    energyToday: energyOn(store, day),
    kcal: { today: eaten, target: kt?.target ?? null, left: kt ? kt.target - eaten : null, goalKgLostPerWeek: kt?.goalKgWeek ?? null, burntSoFarEstimate: kt?.burn.soFar ?? null, burnByMidnightEstimate: kt?.burn.byMidnight ?? null, stepsToday: kt?.burn.stepsToday ?? null, activeMinutesToday: kt?.burn.activeMin ?? null, watchKcalToday: kt?.burn.watchKcal ?? null, gymMinutesToday: kt?.burn.gymMin ?? null, gymKcalToday: kt?.burn.gymKcal ?? null, gymToday: gymToday(store.db, day), gymYesterday: gymToday(store.db, addDays(day, -1)), gymTodayToldNotInLarkspurLifts: !!readGym(store.db)?.told?.includes(day), larkspurLiftsLastSync: readGym(store.db)?.lastSync ?? null, maintenance: kt ? kt.tdee + kt.stepsBonus : null },
    research: searchResearch(store.db, question).map((r) => ({ title: r.title, heading: r.heading, text: r.text })),
    recentWeighIns: (store.db.prepare("SELECT value, at FROM logs WHERE kind = 'metric' AND name = 'weight' AND value IS NOT NULL ORDER BY at DESC, id DESC LIMIT 5").all() as { value: number; at: string }[])
      .map((w) => ({ day: localDay(w.at), kg: w.value })),
    mealGroups: mealGroups(store, day).map(({ ids: _i, ...g }) => g),
    mealsToday: store.logsOn(day).filter((l) => l.kind === 'meal').map((l) => ({ name: l.name, kcal: l.kcal, proteinG: l.proteinG })),
    reminders: (['work', 'life'] as const).flatMap((side) => upcoming(store.db, side).map((r) => ({ text: r.text, side: r.side, due: whenLabel(r.dueAt), ...(r.belowWater ? { onlyIfBehindOnWater: true } : {}) }))),
    ...recentPhotos(store, nowIso),
    ...nonEmpty('recentTurns', recentTurns(store.db, nowIso)),
    ...nonEmpty('timeline', todayTimeline(store.db, nowIso, { trustedOnly: false })),
    ...safeSide('digest', () => digestOn(store.db, day)),
    ...nonEmpty('sessions', recentSessions(store.db, nowIso)),
    ...nonEmpty('memory', memoryForModel(store.db)),
    ...nonEmpty('books', booksContext(store.db, question)),
    ...nonEmpty('savedFoods', foodsForAnswer(store.db)),
    ...nonEmpty('kitchen', kitchenList(store.db).map((k) => ({ item: k.item, qty: k.qty }))),
    ...nonEmpty('recentMeals', recentMeals(store.db, nowIso)),
    ...nonEmpty('shopping', shoppingList(store.db).map((k) => ({ item: k.item, qty: k.qty }))),
    ...safeSide('spa', () => readSpa(day)),
    ...safeSide('cinema', () => readCinema()),
    week: weekData(store, nowIso),
    dailies: dailiesToday(store.db, nowIso).map((d) => ({ title: d.title, done: d.done })),
    stressToday: stressSummary(store.db, day, nowIso),
    recentNights: ((nights) => Array.from({ length: 7 }, (_, i) => addDays(day, -i)).flatMap((d) => { const n = nightSummary(store.db, d, nights); return n ? [{ ...n, day: d, nap_min: napMinutes(store.db, d) }] : [] }))(new Map<string, Core | null>()), // one cache for the 7 nights: 154 night sums down to 14
  })
}

// Longer than a spoken instruction: likely pasted, and a pasted page's words must not start sessions.
const STACK_MAX_CHARS = 1000

type History = NonNullable<UnderstandInput['history']>
// What the models are shown about the day so far, read BEFORE his own words go in. timeline: trusted lines only (see todayTimeline).
type Pre = { history: History; timeline: string[] }
export const TELL_ASK = /\b(tell|send|message|ask|pass|show|give|forward|let|session|stop|close|end|(?:lily|brixo)[- ]?\d+)\b/i

// Records his words before the model sees them, and her reply after. Only the outermost ingest function calls this (a caption routed
// through ingestText records once). Returns the history to show `understand`, read BEFORE his own words go in so it isn't repeated.
type Reply = (text: string, untrusted: boolean, r?: Pick<Result, 'proposals' | 'choices' | 'keys' | 'entryKeys' | 'plain'>) => number | null // her turn's id
// The comic panel Lily last sent him (a data/art/<book>/<art>-<n>[-ms].jpg in her newest turn that carries one), only while it is under 30 minutes old.
const PANEL_FILE = /\/art\/\d+\/(\d+)-(\d+)(?:-\d+)?\.jpg$/
function lastPanelPush(db: Store['db'], at: string): { artId: number; n: number } | null {
  const rows = db.prepare("SELECT at, media FROM lily_turns WHERE who = 'lily' AND media IS NOT NULL AND at <= ? ORDER BY id DESC LIMIT 20").all(at) as { at: string; media: string }[]
  for (const r of rows) {
    let found: RegExpMatchArray | null = null
    try { for (const m of JSON.parse(r.media) as { path?: string }[]) found = found ?? m.path?.match(PANEL_FILE) ?? null } catch { continue }
    if (!found) continue
    if (Date.parse(at) - Date.parse(r.at) > 30 * 60_000) return null
    const artId = Number(found[1]), n = Number(found[2])
    const p = db.prepare('SELECT 1 FROM book_panels WHERE art_id = ? AND n = ?').get(artId, n)
    return p ? { artId, n } : null
  }
  return null
}

function openTurn(store: Store, deps: IngestDeps, james: string, at: string, untrusted: boolean, media?: TurnMedia[]): { pre: Pre; reply: Reply } {
  const pre: Pre = { history: understandHistory(store.db, at), timeline: todayTimeline(store.db, at, { trustedOnly: true }) }
  const source = deps.source
  if (!source) return { pre, reply: () => null }
  // Anything that lost its power over sessions (forward, paste, a reply to a saved link, a caller with no stack rights) can't speak for him later, nor can her reply to it.
  const bad = untrusted || !!deps.forwarded || deps.allowStack === false || james.length > STACK_MAX_CHARS
  // A file that arrived this way is someone else's: recentPhotoPaths keeps it out of session briefs.
  const foreign = !!deps.forwarded || deps.allowStack === false
  const id = addTurn(store.db, { at, source, who: 'james', text: deps.forwarded ? `[forwarded] ${james}` : james, untrusted: bad, media: foreign ? media?.map((m) => ({ ...m, foreign: true })) : media, replyTo: deps.replyTurn })
  deps.onRecorded?.(id)
  return {
    pre,
    reply: (text, u, r) => {
      const keys: TurnKey[] = [...(r?.proposals ?? []).map((p) => ({ text: p.label.slice(0, 60), data: `p:${p.id}` })), ...(r?.choices ?? []).map((p) => ({ text: p.label.slice(0, 60), data: `sc:${p.id}` })), ...(r?.keys ?? [])]
      return addTurn(store.db, { at, source, who: 'lily', text, untrusted: u || bad, keys, entryKeys: r?.entryKeys, plain: r?.plain })
    },
  }
}

const mediaOf = (photos: { photoPath: string }[], videos: string[] = []): TurnMedia[] =>
  [...photos.map((p) => ({ kind: 'photo' as const, path: p.photoPath, name: basename(p.photoPath) })), ...videos.map((v) => ({ kind: 'video' as const, path: v, name: basename(v) }))]

const pastedOrLink = (text: string, replyTo: Entry[] | null) => text.length > STACK_MAX_CHARS || !!replyTo?.some((e) => e.key.startsWith('item:'))

// What the desk speaks for a talk turn: understand already wrote the aside into reply, so no second model call.
export const talkLine = (r: Pick<Result, 'reply' | 'spoken'>): string => {
  const text = r.spoken ?? r.reply
  const stop = text.match(MONEY_LINE)?.[0] // a laptop money stop survives other lines in the same message
  return stop ? endWithStop(text, stop) : normalizeSpoken(text)
}

export async function ingestText(store: Store, ai: Ai, text: string, at: string, replyTo: Entry[] | null = null, deps: IngestDeps = {}): Promise<Result> {
  // Talk times its own turns (conversation.ts); callers with no source are not chat turns.
  const turnKey = randomUUID()
  const timer = deps.timer ?? (deps.source === 'app' || deps.source === 'telegram' ? startTimer(store.db, turnKey, deps.source) : NO_TIMER)
  try {
    const rec = openTurn(store, deps, text, at, pastedOrLink(text, deps.source === 'talk' && partRequest(text) ? null : replyTo))
    timer.mark('open')
    const r = await ingestTextCore(store, ai, text, at, replyTo, deps, rec.pre, timer)
    const replyId = rec.reply(r.reply, !!r.untrusted, r)
    timer.mark('reply_saved')
    if (replyId && deps.source === 'app' && !deps.timer) replySaved(store.db, replyId, turnKey, 'app') // the app's next poll writes `seen`
    return r
  } finally {
    timer.end() // a turn that throws still writes its spans so far
  }
}

async function ingestTextCore(store: Store, ai: Ai, text: string, at: string, replyTo: Entry[] | null, deps: IngestDeps, pre: Pre, timer: Timer = NO_TIMER, captionRouted = false): Promise<Result> {
  const { history, timeline } = pre
  // A reply to a saved link puts the page's own title in front of the model, so it gets no power over sessions or the calendar.
  const wantsPart = partRequest(text)
  const chosenReply = deps.source === 'talk' && wantsPart ? null : replyTo
  if (pastedOrLink(text, chosenReply)) deps = { ...deps, allowStack: false }
  // The raw message is stored before anything can fail.
  const captureId = store.addCapture(text, at)
  if (wantsPart || (!captionRouted && ai.partIntent && deps.allowStack && !deps.forwarded && (deps.stack || engineerOn(deps)))) {
    // A desk action's reply entries are for Undo, not a photo Robin explicitly replied to.
    const explicitReply = deps.source !== 'talk' && (chosenReply?.length || deps.replyTurn || deps.replyToTelegramMessage)
    const job = engineerOn(deps) ? deps.partJobs!.current(at) : null
    const photos = explicitReply
      ? deps.replyToTelegramPhoto ? ownerPartPhotos(store, null, at, deps.replyToTelegramPhoto) : repliedPartPhotos(store, chosenReply ?? [])
      : recentPartPhotos(store, at)
    // With a design in view, a photo he did not point at (his lunch) decides nothing: `understand` sees the job and the history.
    const ask = photos.length > 0 && (!job || (!!explicitReply && !deps.partJobs!.fixedReply(job, text)))
    const intent = wantsPart ? 'design' : ask ? await classifyPartIntent(ai, text, deps, job) : 'other'
    if (intent !== 'other') {
      const r = intent === 'cancel' ? { saved: [], entryKeys: [], reply: LEFT } : await routePartRequest(store, text, at, deps, photos)
      store.setCaptureStatus(captureId, 'done')
      return r
    }
  }
  // His words about a Larkspur Lifts ramp step get a nudge to tick it off there (Hub only reads Larkspur Lifts).
  const strike = (reply: string) => { const l = strikeOffLine(store.db, text); return l ? `${reply}\n${l}` : reply }
  // "Done" after the switched-off line: his last laptop request runs again, by code (it would otherwise be a note, or nothing).
  const desk = deps.allowStack && deps.confirmStack && deps.laptop && !deps.forwarded
  const again = desk && laptopDone(text) ? deps.laptop!.recent() : null // desk replyTo is the last act's entries, not a reply he chose: it must not stop the re-run
  if (deps.afterActionsOff && again?.actionsOff) {
    store.setCaptureStatus(captureId, 'done')
    return { saved: [], reply: await deps.laptop!.run('do', again.words, deps.confirmStack!, undefined, deps.nameStack), entryKeys: [], untrusted: true } // written from what is on his screen
  }
  const lookText = lookAllowed(deps) ? LOOK_TEXT.exec(text) : null
  if (lookText) {
    store.setCaptureStatus(captureId, 'done')
    const saved = lookText[1].replace(/\s+/g, ' ').trim().length >= 10 ? setLook(store, lookText[1]) : null
    if (saved) drawPortrait(store, deps, at)
    return { saved: [], reply: saved ? LOOK_SAVED : LOOK_SHORT, entryKeys: [] }
  }
  const catchUp = featureOn('reading') ? CATCH_UP.exec(text) : null // reading off: the normal path takes the words
  if (catchUp) {
    const reply = await catchUpFor(store.db, catchUp[1], at, (t) => findBook(store.db, t), () => newestReading(store.db), deps.briefWriter)
    store.setCaptureStatus(captureId, 'done')
    return { saved: [], reply, entryKeys: [] }
  }
  const artAnswer = featureOn('reading') && deps.allowStack && !deps.forwarded && deps.art?.answerAsk ? deps.art.answerAsk(text) : null // his reply to "Who should it be?" about a comic panel
  if (artAnswer) {
    store.setCaptureStatus(captureId, 'done')
    return { saved: [], reply: artAnswer, entryKeys: [] }
  }
  const reading = featureOn('reading') && deps.allowStack && !deps.forwarded ? readingChat(store, text, at) : null
  if (reading) {
    store.setCaptureStatus(captureId, 'done')
    return reading
  }
  // A job's own words, by code: "carry on", or a plain yes to the question Brixo asked last. Before proposals and offered sessions, so a yes never starts the wrong thing.
  if (engineerOn(deps) && deps.allowStack && !deps.forwarded && (deps.source === 'talk' || !replyTo?.length)) { // desk replyTo is the last act's entries, not a reply he chose
    const last = (store.db.prepare("SELECT text FROM lily_turns WHERE who = 'lily' ORDER BY id DESC LIMIT 1").get() as { text: string } | undefined)?.text ?? ''
    const took = deps.partJobs!.take((deps.source === 'talk' && deps.originalSpokenText) || text, at, last, !!deps.nameStack)
    if (took) {
      store.setCaptureStatus(captureId, 'done')
      return partResult(took)
    }
  }
  // "Yes / go ahead" does what she just offered, exactly as the button would. Nothing recent to point at, or a reply to a particular message: the model sees it as today.
  const answers = !deps.forwarded && deps.allowStack !== false && !replyTo?.length
  const affirm = answers && isAffirmation(text)
  const goAhead = affirm ? offeredProposals(store, at) : answers && isTickYes(text) ? offeredProposals(store, at).filter((id) => isTicks(store, id)) : []
  if (goAhead.length > 1 || (goAhead.length === 1 && !isMailDraft(store, goAhead[0]))) {
    store.setCaptureStatus(captureId, 'done')
    if (goAhead.length > 1) return { saved: [], reply: 'Which one? Tap it above.', entryKeys: [] }
    const r = await runProposalAsync(store, goAhead[0], at, undefined, deps.allowStack && deps.calendarChange ? { change: deps.calendarChange, events: deps.calendarEvents } : undefined)
    return { saved: [], reply: r.reply, entryKeys: 'entryKeys' in r ? r.entryKeys : [], ...('proposals' in r && r.proposals ? { proposals: r.proposals } : {}), untrusted: true } // the reply can quote an outsider's event title or the answer step's words
  }
  // "Yes go" after she offered a session in words, with no button to point at: start it on what she offered. isNew: he said yes to a session, so old ones are not asked about.
  const sessionOffer = affirm && !goAhead.length ? offeredSession(store, at) : null
  if (sessionOffer) {
    store.setCaptureStatus(captureId, 'done')
    const r = await stackAction(store, { type: 'stack_start', text: `${ownerName()} said yes to this offer from Brixo in the Hub app. Do what it offers:\n${sessionOffer}`, project: null, isNew: true }, at, deps)
    return { saved: [], reply: r.reply, entryKeys: r.entryKeys, ...(r.choices ? { choices: r.choices } : {}), untrusted: true }
  }
  // Both pulls run beside the understand call instead of in front of it. Nothing before the model answers reads their rows.
  const gym = featureOn('gym') && GYM_WORDS.test(text) && deps.refreshGym ? deps.refreshGym().catch(() => {}) : null
  const health = featureOn('health') && HEALTH_WORDS.test(text) && deps.refreshHealth ? deps.refreshHealth().catch(() => {}) : null // his own words; the model's question is checked again at the answer
  // Gym rows feed the kcal lines, the strike-off line and the answer's context: the pull is finished before any of them. gym_refresh = the wait left after understand.
  const gymDone = async () => { if (gym) { await gym; timer.mark('gym_refresh') } }
  // Data of a switched-off feature is not sent to the model.
  const sessions = featureOn('work') ? recentSessions(store.db, at) : []
  const memory = memoryForModel(store.db)
  const foods = featureOn('health') ? foodsForModel(store.db) : []
  const openMail = featureOn('mail') && deps.allowStack && deps.openMail ? deps.openMail(at) : []
  const panel = featureOn('reading') ? lastPanelPush(store.db, at) : null
  const lap = desk ? deps.laptop!.recent() : null
  const partJob = engineerOn(deps) && deps.allowStack && !deps.forwarded ? deps.partJobs!.current(at) : null
  const input: UnderstandInput = { ...(partJob ? { partJob: { title: partJob.title, waitingFor: deps.partJobs!.waitingFor(partJob) } } : {}), ...(lap ? { laptopLine: laptopLine(lap.words) } : {}), ...(desk && listRoutines(store.db).length ? { routines: listRoutines(store.db).map((r) => r.name) } : {}), message: text, entries: todayEntries(store, at, !!deps.allowStack), replyTo, now: londonNow(at), ...(panel ? { lastPanel: { n: panel.n } } : {}), ...(history.length ? { history } : {}), ...(timeline.length ? { timeline } : {}), ...(sessions.length ? { sessions } : {}), ...(memory.length ? { memory } : {}), ...(foods.length ? { foods } : {}), ...(openMail.length ? { openMail } : {}), waterGlassMl: waterToday(store, at).glass, ...(deps.replyText ? { replyText: deps.replyText, ...(deps.replyUntrusted ? { replyUntrusted: true as const } : {}) } : {}), ...(deps.source ? { source: deps.source } : {}) }
  const payload = JSON.stringify(input)
  let actions: Action[]
  let aside: string | null = null
  let viaGemini = false // the backup model answered: its meal list is checked against his words (P9)
  try {
    const fresh = () => ai.understand(input, at, (ms) => timer.extra('understand_api', ms), { ...(deps.understandModel ? { model: deps.understandModel } : {}), onGemini: () => { viaGemini = true } })
    const understood = await (deps.early ? deps.early.catch(fresh) : fresh()).finally(() => timer.mark('understand'))
    aside = understood.find((a): a is Aside => a.type === 'aside')?.text ?? null
    actions = understood.filter((a): a is Action => a.type !== 'aside')
  } catch (e) {
    console.error('understand failed', e instanceof Error ? e.message.slice(0, 120) : 'error')
    await gymDone()
    // Every model is down. A bare weigh-in needs no model; anything else stays in captures (raw) instead of becoming a junk note (Robin, 2026-11-29).
    const w = deps.forwarded || !featureOn('health') ? null : /^\s*(?:my\s+)?weight\s*(?:is\s*)?(\d{2,3}(?:\.\d{1,2})?)\s*(?:kg|kgs)?\s*\.?\s*$/i.exec(text)
    if (w) {
      const log = store.addLog({ ...blank, kind: 'metric', side: 'life', name: 'weight', value: Number(w[1]), unit: 'kg', raw: text, at })
      awardXp(store.db, 'metric', at, `log:${log.id}`)
      store.setCaptureStatus(captureId, 'done')
      return { saved: [log], reply: strike(`Metric: weight ${w[1]} kg`), entryKeys: [keyOf(log)] }
    }
    store.setCaptureStatus(captureId, 'failed')
    return { saved: [], reply: strike(AI_DOWN), entryKeys: [] }
  }
  await gymDone()

  // An offer to keep a fact needs his own direct words, a fact she doesn't have, and no same offer in the last 30 days.
  // Blocked offers go before anything runs, so a blocked lone one is handled like a message with no action.
  const lone = actions.length === 1
  let knownFact = false
  actions = actions.filter((a) => {
    if (a.type !== 'offer_memory') return true
    if (!deps.allowStack || deps.forwarded) return false
    if (hasMemory(store.db, a.text)) { knownFact = true; return false }
    return !offeredRecently(store.db, a.text, at)
  })
  if (lone && knownFact) {
    store.setCaptureStatus(captureId, 'done')
    return { saved: [], reply: 'I already have that.', entryKeys: [] }
  }

  // panel_feedback is only offered with a fresh panel push; anything else is a plain note.
  if (!panel && actions.some((a) => a.type === 'panel_feedback')) {
    actions = actions.filter((a) => a.type !== 'panel_feedback')
    if (!actions.length) actions = [{ type: 'note', text }]
  }

  // A tick that names none of today's dailies is not a tick: drop it, so a message with nothing else is handled like any unsorted one.
  const dailies = dailiesToday(store.db, at)
  actions = actions.filter((a) => a.type !== 'tick' || matchDaily(dailies, a.title))

  // With history in front of it the model can guess he wants a session told. Typing into a session takes his own words asking for it.
  if (history.length && !TELL_ASK.test(text) && actions.some((a) => a.type === 'stack_tell')) {
    actions = actions.filter((a) => a.type !== 'stack_tell')
    const has = affirm ? recentSessionName(store.db, at) : null // "Yeah. Go ahead." after she told a session: it already has it
    if (!actions.length) actions = [has ? { type: 'unclear', question: `${has} already has it.` } : text.length < 30 ? { type: 'unclear', question: 'Tell which session what? Say "tell the cinema session to…".' } : { type: 'note', text }]
  }

  const out: Result = { saved: [], reply: '', entryKeys: [] }
  const lines: string[] = []
  let answerFailed = false
  const device: { a: InstantAction; ok: boolean; reply: string }[] = [] // the device actions this turn ran, and whether each answered ok
  let untrustedReply = false // answers and session talk carry text written from pages, images and session names
  const proposals: ProposalRef[] = []
  const judged = (rec: Task | LogEntry | Reminder | Item, a: Action) =>
    logJudgment(store.db, {
      source: 'capture', question: 'capture.understand', version: 1, payload, answer: JSON.stringify(a), model: deps.understandModel ?? UNDERSTAND_MODEL,
      action: a.type, recordType: 'logId' in rec ? 'item' : isReminder(rec) ? 'reminder' : 'status' in rec ? 'task' : 'log', recordId: rec.id, at,
    })
  const saveLine = new Map<number, string>() // lines that only say what was saved (one line, nothing added): the desk may ding for these
  const created = (rec: Task | LogEntry, a: Action, line: string) => {
    out.saved.push(rec)
    out.entryKeys.push(keyOf(rec))
    judged(rec, a)
    if (!line.includes('\n')) saveLine.set(lines.length, line)
    lines.push(line)
  }
  // Only entries the model was shown can be touched.
  const known = new Set([...input.entries, ...(replyTo ?? [])].map((e) => e.key))

  // Two or more options in one reply are one pick: they share a group, so running one closes the rest.
  let unjoined = 0 // meals in this message that started a group
  const mealLines: number[] = [] // index in lines of each meal's sentence
  const mealSaid = new Map<number, string>() // talk: what the desk says for that meal line
  const fulls: (string | null)[] = [] // fullness line of each meal; foodLine says the first, once a day
  let offered = false // at most one "save as a regular food" button per reply
  const considerGroup = actions.filter((a) => a.type === 'consider').length >= 2 ? randomUUID() : null
  let memoryOffer: string | null = null // a fact she may offer to keep, once the other actions have run
  let prev: Action['type'] | null = null
  const many = manyTicks(
    actions.flatMap((a) => { const t = a.type === 'done' && known.has(a.key) ? entryRecord(store, a.key)?.rec : null; return t && 'status' in t && 'title' in t ? [t] : [] }),
    actions.flatMap((a) => { const d = a.type === 'tick' ? matchDaily(dailies, a.title) : null; return d ? [d] : [] }),
  )
  let manyAsked = false
  // Each action's time is its own row, so a slow one (web, calendar, session) shows by name. A question marks its own stages.
  const markPrev = () => { if (prev && prev !== 'question') timer.mark(`act_${prev}`) }
  for (const a of actions) {
    markPrev()
    prev = a.type
    if (a.type === 'task') {
      const r = createTask(store, a)
      created(r.task, a, r.line)
    } else if (a.type === 'meal') {
      if (unknownSavedFood(store.db, a)) { lines.push("I couldn't find that saved food. What did you have?"); continue }
      const m = useSavedFood(store.db, a) // a saved food's numbers beat the model's guess
      const repeat = !offered && !a.foodId && loggedBefore(store.db, m.description, at) && !isSavedName(store.db, m.description) // before this one is logged; a saved name or alias is saved already
      const rec = mealLog(store, m, text, at)
      const grp = joinedGroup(store, localDay(at), rec.id) // a meal within 45 min of the last one is part of it: say the total, skip the nudges
      if (!grp) unjoined++
      mealLines.push(lines.length)
      mealSaid.set(lines.length, `Logged ${m.description}.`)
      created(rec, a, [`Logged ${m.description}: ${m.kcal} kcal, ${m.proteinG} g protein.${grp ? ` ${grp.label} so far: ${grp.kcal} kcal, ${grp.proteinG} g protein.` : ''}`, alcoholLine(store.db, a.alcoholUnits, at, false)].filter(Boolean).join('\n'))
      fulls.push(fullnessLine(m))
      if (repeat) { offered = true; proposals.push(...saveProposals(store, [{ type: 'save_food', name: m.description, unit: 'portion', kcal: m.kcal, proteinG: m.proteinG, carbsG: m.carbsG, fatG: m.fatG, fibreG: m.fibreG ?? 0, aliases: [] }], at)) }
    } else if (a.type === 'consider') {
      const { type: _t, tip, ...meal0 } = a
      if (unknownSavedFood(store.db, meal0)) { lines.push("I couldn't find that saved food. What did you have?"); continue }
      const meal = useSavedFood(store.db, meal0)
      lines.push(considerReply(store, meal, tip, at))
      proposals.push(...saveProposals(store, [{ type: 'meal', ...meal, ...(considerGroup ? { group: considerGroup } : {}) }], at))
    } else if (a.type === 'habit') {
      const log = store.addLog({ ...blank, kind: 'habit', side: 'life', name: a.name, raw: text, at })
      awardXp(store.db, 'habit', at, `log:${log.id}`)
      const told = isToldWorkout(a.name) ? toldNote(store.db, at) : null // the Larkspur Lifts pull has finished by here (gymDone)
      created(log, a, told ? `Habit: ${a.name}\n${told}` : `Habit: ${a.name}`)
    } else if (a.type === 'metric') {
      const log = store.addLog({ ...blank, kind: 'metric', side: 'life', name: a.name, value: a.value, unit: a.unit, raw: text, at })
      awardXp(store.db, 'metric', at, `log:${log.id}`)
      created(log, a,
        `Metric: ${a.name} ${a.value}${a.unit ? ` ${a.unit}` : ''}`)
    } else if (a.type === 'water') {
      const log = store.addLog({ ...blank, kind: 'water', side: 'life', name: 'Water', value: a.ml, unit: 'ml', raw: text, at })
      created(log, a, [waterLine(waterToday(store, at)), fastDrinkWarn(store, at)].filter(Boolean).join('\n'))
    } else if (a.type === 'note') {
      created(noteWithItem(store, 'note', a.text, text, a.side ?? 'life', at), a, `Note: ${a.text}`)
    } else if (a.type === 'idea') {
      created(noteWithItem(store, 'idea', a.text, text, a.side, at), a, `Idea: ${a.text}`)
    } else if (a.type === 'link') {
      const item = addItem(store.db, { kind: 'link', side: a.side, text, url: a.url }, at)
      const bg = enrichLink(store, ai, item.id, a.url, deps.fetchPage)
      if (deps.onBackground) deps.onBackground(bg)
      lines.push(`Saved link: ${hostOf(a.url)}`)
      out.entryKeys.push(`item:${item.id}`)
    } else if (a.type === 'remember') {
      // Only his direct words: a pasted or forwarded message can't plant a standing rule.
      if (!deps.allowStack) created(noteWithItem(store, 'note', a.text, text, 'life', at), { type: 'note', text: a.text }, `Note: ${a.text}`)
      else { const m = addMemory(store.db, a.text, at); out.entryKeys.push(`memory:${m.id}`); lines.push(`Remembered: ${m.text}`) }
    } else if (a.type === 'offer_memory') {
      memoryOffer = a.text
    } else if (a.type === 'panel_feedback') {
      lines.push(!deps.allowStack || deps.forwarded ? 'Open the comic to change pictures.' : !deps.art || !panel ? "Pictures aren't set up." : deps.art.panelFeedback(panel.artId, panel.n, a.comment))
    } else if ((a.type === 'save_food' || a.type === 'book_place' || a.type === 'book_art' || a.type === 'kitchen_add' || a.type === 'kitchen_remove' || a.type === 'shopping_add' || a.type === 'shopping_bought') && (!deps.allowStack || deps.forwarded)) {
      lines.push('Only from your own words: nothing saved.') // same rule as remember
    } else if (a.type === 'book_place') {
      const book = a.title ? findBook(store.db, a.title) : newestReading(store.db)
      if (!book) lines.push('Which book?')
      else {
        const chapter = chapterNum(a.chapter), page = pageNum(a.page)
        if (chapter === null) lines.push('Which chapter?')
        else {
          const undo = startUndo(store.db, book.id, at)
          out.entryKeys.push(`book:${undo}`)
          setPlace(store.db, book.id, { chapter, page, pct: null, source: 'chat' }, at)
          undoPlaced(store.db, undo)
          lines.push(`${book.title}: you're on ${[chapter !== null ? `ch ${chapter}` : '', page !== null ? `p ${page}` : ''].filter(Boolean).join(' ')}.`)
        }
      }
    } else if (a.type === 'book_art') {
      const book = a.title ? findBook(store.db, a.title) : newestReading(store.db)
      const m = book && bookMemory(store.db, book.id)
      if (!deps.art) lines.push("Pictures aren't set up.")
      else if (!book || !m) lines.push('Which book?')
      else if (a.what === 'redraw') lines.push(a.name ? deps.art.redraw(book.id, a.name) : 'Whose picture?')
      else if (a.what === 'style') lines.push(a.style ? deps.art.setStyle(book.id, a.style) : 'Which style?')
      else if (a.what === 'comic') {
        const chapter = a.chapter ?? m.place.chapter
        lines.push(chapter === null ? "Snap the page you're on first." : deps.art.comic(book.id, chapter))
      } else {
        const ch = a.chapter ?? m.place.chapter // no chapter named: the one he is in, not the newest note (web fill adds older chapters)
        const n = m.notes.reduce<(typeof m.notes)[number] | null>((best, x) => ((ch == null || x.chapter === ch) && (!best || x.id > best.id) ? x : best), null)
        lines.push(n ? deps.art.scene(book.id, n.note, n.chapter, n.chapter === m.place.chapter ? m.place.page : null) : a.chapter != null ? `I have no notes from chapter ${a.chapter} yet. Snap a page first.` : 'Snap the page first.')
      }
    } else if (a.type === 'save_food') {
      const { type: _t, ...f } = a
      out.entryKeys.push(`food:${saveFood(store.db, f, at)}`)
      lines.push(savedLine(f))
    } else if (a.type === 'kitchen_add') {
      for (const i of a.items) { const id = kitchenAdd(store.db, i.item, i.qty, at); if (id) out.entryKeys.push(`kitchen:${id}`) }
      lines.push(`Kitchen: added ${a.items.map((i) => i.item).join(', ')}.`)
    } else if (a.type === 'shopping_add') {
      const r = shoppingAddFor(store.db, a, at)
      out.entryKeys.push(...r.keys)
      lines.push(r.line)
    } else if (a.type === 'shopping_bought') {
      for (const i of a.items) shoppingBought(store.db, i, at)
      lines.push(`Bought: ${a.items.join(', ')}. In the kitchen now.`)
    } else if (a.type === 'kitchen_remove') {
      // shortcut: undo of a kitchen remove is saying "got X" again
      const gone = a.items.filter((i) => kitchenRemoveByName(store.db, i)), kept = a.items.filter((i) => !gone.includes(i))
      lines.push([gone.length ? `Kitchen: removed ${gone.join(', ')}.` : '', kept.length ? `Not on the kitchen list: ${kept.join(', ')}.` : ''].filter(Boolean).join(' '))
    } else if (a.type === 'question') {
      untrustedReply = true
      // The pull started beside understand is awaited here, before the context reads its rows; otherwise the model's question decides, as before.
      if (health) { await health; timer.mark('health_refresh') }
      else if (HEALTH_WORDS.test(a.text) && deps.refreshHealth) { await deps.refreshHealth().catch(() => {}); timer.mark('health_refresh') }
      const input: AnswerInput = { question: a.text, now: londonNow(at), context: JSON.stringify(buildContext(store, a.text, at)), ...(lines.length ? { justDone: [...lines] } : {}), ...(deps.replyText ? { replyText: deps.replyText } : {}) }
      timer.mark('answer_context')
      try {
        const answer = await ai.answer(input, at, (ms) => timer.extra('answer_api', ms)).finally(() => timer.mark('answer'))
        logJudgment(store.db, {
          source: 'assistant', question: 'assistant.answer', version: 1, payload: JSON.stringify(input), answer: JSON.stringify(answer), model: ANSWER_MODEL,
          action: 'question', recordType: 'capture', recordId: captureId, at,
        })
        lines.push(answer.answer)
        proposals.push(...saveProposals(store, answer.proposals, at))
      } catch {
        answerFailed = true
        lines.push("Couldn't answer that right now.")
      }
    } else if (a.type === 'web_question') {
      untrustedReply = true
      try {
        lines.push(await ai.webAnswer(a.text, londonNow(at)))
      } catch (e) {
        console.error('web_question failed:', e)
        lines.push(WEB_FAILED)
      }
    } else if (many && (a.type === 'done' || a.type === 'tick')) {
      if (manyAsked) continue // one question for the lot
      manyAsked = true
      const ask = tickAsk(many)
      if (!deps.confirmStack) {
        store.db.prepare("UPDATE proposals SET done_at = ? WHERE done_at IS NULL AND json_extract(action, '$.type') = 'tasks_done'").run(at) // asked twice: only the newest question can be answered
        proposals.push(...saveProposals(store, [many], at)); lines.push(ask)
      } else lines.push((await deps.confirmStack(ask)) ? tickAll(store, many, at, at) : LEFT)
    } else if (a.type === 'done') {
      const target = known.has(a.key) ? entryRecord(store, a.key) : null
      if (!target || !('status' in target.rec) || target.rec.status !== 'open') { lines.push("Couldn't find that entry — nothing changed."); continue }
      const done = store.finishTask(target.rec.id)
      lines.push(`Done: ${done.title} +10 XP${guessSuffix(store.db, done)}`)
    } else if (a.type === 'breakdown') {
      const target = known.has(a.key) ? entryRecord(store, a.key) : null
      if (!target || !('status' in target.rec) || !('title' in target.rec)) { lines.push(BREAKDOWN_FAILED); continue }
      try {
        const kids = await breakDown(store, ai, target.rec.id)
        out.entryKeys.push(...kids.map(keyOf))
        lines.push(breakdownReply((target.rec as Task).title, kids))
      } catch (e) {
        if (!(e instanceof CantBreakDown)) throw e
        lines.push(e.message)
      }
    } else if (a.type === 'setting') {
      if (a.key === 'water_nudge') {
        store.setSetting('water_nudge', a.value); store.setSetting('bubble_water', a.value) // one spoken switch for both places
        lines.push(`Water reminders ${a.value === 'on' ? 'on' : 'off'}, on the desk and the phone.`)
      } else lines.push(setNudge(store, a.value === 'on'))
    } else if (a.type === 'start') {
      lines.push(startFromChat(store, a, at))
    } else if (a.type === 'stop') {
      endExpired(store.db, at)
      const b = runningBlock(store.db)
      if (!b) { lines.push('No block running.'); continue }
      stopBlock(store.db, b.id, at, false)
      const t = b.taskId !== null ? store.listTasks().find((x) => x.id === b.taskId) : undefined
      lines.push(t ? `Stopped the block on ${t.title}.` : `Stopped the ${b.lane ?? 'life'} block.`)
    } else if (a.type === 'reminder') {
      const made = createReminder(store, a, at)
      if (!made) { lines.push("Couldn't set that reminder."); continue }
      const rem = made.reminder
      out.entryKeys.push(`reminder:${rem.id}`)
      logJudgment(store.db, {
        source: 'capture', question: 'capture.understand', version: 1, payload, answer: JSON.stringify(a), model: deps.understandModel ?? UNDERSTAND_MODEL,
        action: 'reminder', recordType: 'reminder', recordId: rem.id, at,
      })
      lines.push(made.line)
    } else if (a.type === 'book') {
      const bookRow = addBook(store.db, a, at)
      if (bookRow) deps.bookAdded?.()
      lines.push(bookRow ? `Book: ${a.title}${a.author ? ` — ${a.author}` : ''}` : `Already on your books list: ${a.title}`)
    } else if (a.type === 'reading') {
      const r = logReading(store, a, at)
      created(r.log, a, r.reply)
    } else if (a.type === 'people') {
      const log = store.addLog({ ...blank, kind: 'people', side: 'life', name: a.who, raw: text, at })
      award(store.db, { key: `people:${log.id}`, stat: 'CHARISMA', xp: 5, gold: 2, at, capKey: 'people', cap: 15 })
      created(log, a, `Noted: saw ${a.who}.`)
    } else if (a.type === 'rest') {
      restToday(store.db, at)
      lines.push("Rest day noted. Nothing breaks today, and you've banked bonus XP for when you're back.")
    } else if (a.type === 'treat_add') {
      const t = addTreat(store.db, a.title, a.price, at)
      lines.push(t ? `Added ${t.title} to your shop for ${t.price} gold.` : "Couldn't add that treat. Nothing changed.")
    } else if (a.type === 'treat_claim') {
      const t = matchTreat(listTreats(store.db), a.title)
      const r = t ? claimTreat(store.db, t.id, at) : null
      lines.push(!t || !r ? "Couldn't find that treat. Nothing changed." : r.ok ? `Enjoy it! ${r.gold} gold left.` : `${r.short} gold to go for ${t.title}.`)
    } else if (a.type === 'quest_pick') {
      const q = pickQuest(store.db, localDay(at), a.slot)
      lines.push(q ? `Quest picked: ${q.title}.` : `There's no quest ${a.slot} to pick today.`)
    } else if (a.type === 'character') {
      lines.push(characterReply(store.db, at))
    } else if (a.type === 'worked') {
      const r = loggedPast(store, a, at)
      lines.push(r.reply); out.entryKeys.push(...r.entryKeys)
    } else if (a.type === 'tick') {
      // Chat only ever ticks: "did my stretches" twice must not untick.
      const d = matchDaily(dailiesToday(store.db, at), a.title)
      if (!d) { lines.push("Couldn't find that daily — nothing changed."); continue }
      if (d.done) lines.push(`Already ticked today: ${d.title}`)
      else { toggleTick(store.db, d.id, at); lines.push(`Ticked: ${d.title}`) }
    } else if (a.type === 'stack_status' || a.type === 'stack_start' || a.type === 'stack_tell') {
      untrustedReply = true
      const r = await stackAction(store, a, at, deps, deps.originalSpokenText ?? text, ai.researchKeywords)
      lines.push(r.reply)
      out.entryKeys.push(...r.entryKeys)
      if (r.choices) out.choices = [...(out.choices ?? []), ...r.choices]
    } else if (a.type === 'part_design' || a.type === 'part_answer') {
      untrustedReply = true // the engineer's questions are the AI's words
      lines.push(await partAction(store, a, deps.originalSpokenText ?? text, at, deps))
    } else if (a.type === 'laptop') {
      untrustedReply = true // written from what is on his screen
      if (!deps.allowStack || !deps.confirmStack || !deps.laptop) lines.push(DESK_ONLY_LINE)
      else if (!deps.laptop.online()) { deps.laptop.spoke(text); lines.push(OFFLINE_LINE) }
      else lines.push(await deps.laptop.run(a.mode, a.text, deps.confirmStack, text, deps.nameStack))
    } else if (a.type === 'laptop_routine') {
      untrustedReply = true // a replay's lines come from what is on his screen
      lines.push(await routineAction(store, a, text, at, deps))
    } else if (a.type === 'calendar_add') {
      const r = await calendarAction(a, deps)
      if (r === 'added') logJudgment(store.db, { source: 'capture', question: 'capture.understand', version: 1, payload, answer: JSON.stringify(a), model: deps.understandModel ?? UNDERSTAND_MODEL, action: 'calendar_add', recordType: 'capture', recordId: captureId, at })
      lines.push(r === 'added' ? `On your calendar: ${calendarWhen(a)}.${a.repeats ? ' Just this one date, not repeating.' : ''}` : r)
    } else if (a.type === 'calendar_move' || a.type === 'calendar_remove') {
      untrustedReply = true // event titles are written by whoever invited him
      const r = await calendarChangeAction(store, a, deps, at)
      lines.push(r.reply)
      if (r.proposals) proposals.push(...r.proposals)
      if (r.done) logJudgment(store.db, { source: 'capture', question: 'capture.understand', version: 1, payload, answer: JSON.stringify(a), model: deps.understandModel ?? UNDERSTAND_MODEL, action: a.type, recordType: 'capture', recordId: captureId, at })
    } else if (a.type === 'hoover_clean' || a.type === 'hoover_start' || a.type === 'hoover_dock' || a.type === 'hoover_pause') {
      const r = await hooverAction(a, deps)
      lines.push(r.reply)
      device.push({ a, ok: !!r.done, reply: r.reply })
      if (r.keys) out.keys = [...(out.keys ?? []), ...r.keys]
    } else if (a.type === 'heater') {
      const r = await heaterAction(a, deps)
      lines.push(r.reply)
      device.push({ a, ok: !!r.done, reply: r.reply })
    } else if (a.type === 'music') {
      const r = await musicAction(a, deps)
      lines.push(r.reply)
      device.push({ a, ok: !!r.keys, reply: r.reply })
      if (r.keys) out.keys = [...(out.keys ?? []), ...r.keys]
    } else if (a.type === 'lights') {
      const r = await lightsAction(a, deps)
      lines.push(r.reply)
      device.push({ a, ok: !!r.keys, reply: r.reply })
      if (r.keys) out.keys = [...(out.keys ?? []), ...r.keys]
    } else if (a.type === 'basket') {
      const r = await basketAction(a, deps)
      lines.push(r.reply)
      if (r.keys) out.keys = [...(out.keys ?? []), ...r.keys]
    } else if (a.type === 'mail_draft') {
      const m = openMail.find((o) => o.id === a.mailId)
      if (!m) lines.push('Which email do you mean? Name the sender or the subject.')
      else {
        untrustedReply = true // sender and subject are written by outsiders
        proposals.push(...saveProposals(store, [{ type: 'mail_draft', mailId: m.id, from: m.from, subject: m.subject }], at))
        lines.push(`Draft a reply to ${m.from} about ${m.subject}?`)
      }
    } else if (a.type === 'unclear') {
      lines.push(a.question)
    } else if (a.type === 'remove' && a.key.startsWith('block:') && known.has(a.key)) {
      const label = blockLabel(store, a.key)
      lines.push(label && removeEntry(store, a.key, at) ? `Removed: ${label}` : NOTHING_REMOVED)
    } else if (a.type === 'remove' && a.key.startsWith('memory:') && deps.allowStack === false) {
      lines.push(NOTHING_REMOVED) // words that can't plant a fact can't delete one either
    } else if (a.type === 'remove' && a.key.startsWith('memory:') && known.has(a.key)) {
      const m = getMemory(store.db, Number(a.key.slice(7)))
      lines.push(m && removeEntry(store, a.key, at) ? `Removed: ${memoryLabel(m.text)}` : NOTHING_REMOVED)
    } else if (a.type === 'remove' && a.key.startsWith('session:') && known.has(a.key)) {
      const row = store.db.prepare('SELECT name FROM lily_sessions WHERE id = ?').get(Number(a.key.slice(8))) as { name: string } | undefined
      if (deps.allowStack && deps.stack && deps.confirmStack && !(await deps.confirmStack(`Stop ${row?.name ?? 'that session'}?`))) lines.push(LEFT)
      else lines.push(deps.allowStack && removeEntry(store, a.key, at, deps.stack) ? 'Stopped that session.' : NOTHING_REMOVED)
    } else {
      const target = known.has(a.key) ? entryRecord(store, a.key) : null
      if (!target) {
        lines.push(a.type === 'remove' ? NOTHING_REMOVED : "Couldn't find that entry — nothing changed.")
        continue
      }
      const { rec, label } = target
      if (a.type === 'remove') {
        removeRecord(store, rec, at)
        judged(rec, a) // removal is not a wrong judgment: no correction row
        if ('kind' in rec && rec.kind === 'meal') mealSaid.set(lines.length, `Removed ${rec.name}.`)
        lines.push(`Removed: ${label}`)
      } else if ('logId' in rec || isReminder(rec) || !('status' in rec)) {
        // A reply to a message that made a task and a reminder: the task's move is the answer, so say nothing about the reminder.
        if (!actions.some((o) => o !== a && o.type === 'correct' && o.key.startsWith('task_'))) lines.push("Couldn't change that — only tasks have a side or lane.")
      } else {
        const jid = creatingJudgment(store, rec)
        try {
          if (jid !== null) correct(store.db, { judgmentId: jid, field: a.field, to: a.to }, at)
          else if (a.field === 'side') store.moveTask(rec.id, a.to as Side, a.to === 'work' ? (rec.lane ?? 'client') : null)
          else store.moveTask(rec.id, 'work', a.to as 'client' | 'own')
        } catch {
          lines.push("Couldn't change that — nothing changed.")
          continue
        }
        judged(rec, a)
        lines.push(`Moved to ${a.field === 'side' ? a.to : `work/${a.to}`}: ${rec.title}`)
      }
    }
  }
  markPrev()
  // One ask per reply, so a "yes" stays unambiguous: the offer goes only when nothing else made a key. The line carries the whole fact; the key is cut short.
  if (memoryOffer && !proposals.length) {
    lines.push(`Remember this? "${memoryOffer}"`)
    proposals.push(...saveProposals(store, [{ type: 'remember', text: memoryOffer }], at))
  }
  if (actions.length === 0) {
    const note = noteLog(store, text, text, at)
    out.saved.push(note)
    out.entryKeys.push(keyOf(note))
    out.reply = strike(NOTE_FAILED)
  } else {
    // Once, after the whole message: "eggs and toast" is two meals but one answer.
    const left = actions.some((a) => a.type === 'meal') ? leftSentence(store.db, at) : null
    const meals = actions.filter((a) => a.type === 'meal')
    // Food-only messages: in a mixed one, "remove the chicken" is not a missed food.
    const missed = viaGemini && meals.length && meals.length === actions.length && !deps.forwarded ? missingFoods(text, out.saved.filter((r) => 'kind' in r && r.kind === 'meal').map((r) => (r as LogEntry).name)) : []
    if (missed.length) lines.push(`Did you also have ${missed.join(' and ')}? Tell me and I'll log it.`)
    const food = meals.length && unjoined ? foodLine(store, meals.flatMap((a) => a.saltyFoods ?? []), at, fulls.find(Boolean) ?? null) : null
    // One meal: what's left follows its sentence on the same line. Several: it closes the message on its own line.
    const joined = left && meals.length === 1 && !lines[mealLines[0]]?.includes('\n')
    if (joined) lines[mealLines[0]] += ` ${left}`
    out.reply = [...lines, ...(left && !joined ? [left] : []), ...(food ? [food] : [])].join('\n')
    // Said out loud in the room: the meal's name only. kcal, protein and what's left stay in the app.
    if (deps.source === 'talk' && mealSaid.size) out.spoken = lines.map((l, i) => mealSaid.get(i) ?? l).join('\n')
    if (aside && !manyAsked && actions.every((a) => ASIDE_FOR.includes(a.type)) && !/couldn't|nothing changed/i.test(out.reply) && takeAside(store, aside, at)) {
      out.plain = out.reply; out.reply = `${aside}\n${out.reply}`
      if (out.spoken) out.spoken = `${aside}\n${out.spoken}`
    }
    if (actions.some((a) => (a.type === 'done' && !manyAsked) || a.type === 'note') && !out.reply.includes('nothing changed')) { out.reply = strike(out.reply); if (out.spoken) out.spoken = strike(out.spoken) }
    // Only save lines, each untouched, and nothing added after them (a warning, advice, what's left, an aside, a strike-off): a ding loses nothing.
    if (lines.length && lines.every((l, i) => saveLine.get(i) === l) && out.reply === lines.join('\n') && (out.spoken === undefined || out.spoken === out.reply)) out.saveOnly = true
  }
  store.setCaptureStatus(captureId, answerFailed ? 'failed' : 'done')
  if (proposals.length) out.proposals = proposals
  if (untrustedReply) out.untrusted = true
  if (actions.length === 1 && device.length === 1 && device[0].ok) out.deviceRan = device[0].a
  if (device.some((d) => !d.ok && !/^which\b/i.test(d.reply))) out.deviceFailed = true // a "Which room?" is a question, not a failure: no miss bridge before it
  if (actions.length && actions.every((a) => a.type === 'question')) out.onlyQuestion = true
  return out
}

const CAL_DENIED = 'Ask me directly, in a short message, to put that on your calendar.'
const CAL_NO_SCOPE = "I can't add to your calendar yet. Reconnect Google in the Mail card first."
const calendarWhen = (a: { title: string; date: string; time: string | null }) =>
  `${a.title}, ${new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${a.date}T00:00:00Z`)).replace(',', '')}, ${a.time ?? 'all day'}`

// 'added', or the reply line to give instead.
async function calendarAction(a: Extract<Action, { type: 'calendar_add' }>, deps: IngestDeps): Promise<'added' | string> {
  if (!deps.allowStack) return CAL_DENIED
  if (!deps.calendarAdd) return CAL_NO_SCOPE
  if (deps.confirmStack && !(await deps.confirmStack(`Add to your calendar: ${calendarWhen(a)}?`))) return LEFT
  const r = await deps.calendarAdd({ title: a.title, date: a.date, time: a.time, minutes: a.minutes, notes: a.notes })
  return r === 'added' ? 'added' : r === 'no_scope' ? CAL_NO_SCOPE : "Couldn't add that to your calendar."
}

// Finds the one event he means, then asks (talk) or offers a key (everywhere else) before anything changes.
async function calendarChangeAction(store: Store, a: Extract<Action, { type: 'calendar_move' | 'calendar_remove' }>, deps: IngestDeps, at: string): Promise<{ reply: string; proposals?: ProposalRef[]; done?: boolean }> {
  if (!deps.allowStack) return { reply: CAL_CHANGE_DENIED }
  if (!deps.calendarChange || !deps.calendarEvents) return { reply: CAL_CHANGE_NO_SCOPE }
  const hits = await findEvents(deps.calendarEvents, a, at)
  if (!hits) return { reply: CAL_CHANGE_FAILED }
  const intent: Intent = a.type === 'calendar_move' ? { kind: 'move', date: a.date, time: a.time, minutes: a.minutes } : { kind: 'remove' }
  const talk = !!deps.confirmStack
  if (!hits.length) return { reply: `I can't find "${a.title}" ${a.fromDate ? `on ${dayWhen({ allDay: true, start: a.fromDate }).replace(/ all day$/, '')}` : 'in the next 2 weeks'}. Tell me the day.` }
  if (hits.length > 1) { const p = planPick(store, hits, intent, { talk, nowIso: at }); return { reply: p.reply, proposals: p.proposals } }
  const p = await planChange(store, hits[0], intent, { change: deps.calendarChange, events: deps.calendarEvents, talk, nowIso: at })
  if (!p.ask) return { reply: p.reply, proposals: p.proposals }
  if (!(await deps.confirmStack!(p.ask))) return { reply: LEFT }
  const reply = await p.run!()
  return { reply, done: reply.startsWith('Moved: ') || reply.startsWith('Deleted from') }
}

const HOOVER_DENIED = 'I only run the hoover on your own direct messages.'
const HOOVER_DOWN = "Couldn't reach the hoover. Try again in a minute."
const roomKeys = (rooms: { id: number; name: string }[], also: number[] = []): TurnKey[] => rooms.map((r) => ({ text: r.name.slice(0, 60), data: `hv:c:${[...also.filter((i) => i !== r.id), r.id].join(',')}` }))

const HEATER_DOWN = "Couldn't reach the heaters. Try again in a minute."

async function heaterAction(a: Extract<Action, { type: 'heater' }>, deps: IngestDeps): Promise<{ reply: string; done?: true }> {
  if (!deps.allowStack) return { reply: 'I only run the heaters on your own direct messages.' }
  if (!deps.heater) return { reply: "Heaters aren't connected." }
  if (a.on === false && (a.temp !== null || a.mode !== null)) return { reply: "Can't set temperature or mode while switching off." } // off never turns a heater on
  try {
    const r = await deps.heater.set({ name: a.name ?? undefined, on: a.on ?? undefined, temp: a.temp ?? undefined, mode: a.mode ?? undefined })
    return { reply: heaterReply(r), ...(r.ok ? { done: true as const } : {}) }
  } catch {
    return { reply: HEATER_DOWN }
  }
}

// The instant lane's door to the same runners a normal turn uses: no copies, so the same rules (allowStack, off-with-setting, unknown lamp) apply.
// Did the device answer ok? From the runner's own result, never the reply text (it holds room names and free-text reasons): heater and hoover say done, music and lights hand back keys only on success.

export async function runDeviceAction(a: InstantAction, deps: IngestDeps): Promise<{ ok: boolean; reply: string; needsYes?: true }> {
  const feature = actionFeature(a.type === 'laptop_quick' ? 'laptop' : a.type) // fast phrases skip the model, so the switch is checked here too
  if (feature && !featureOn(feature)) return { ok: false, reply: offReply(feature) }
  if (a.type === 'heater') { const r = await heaterAction(a, deps); return { ok: !!r.done, reply: r.reply } }
  if (a.type === 'laptop_quick') return deps.allowStack && deps.laptop ? deps.laptop.quick(a.cmd, a.args) : { ok: false, reply: DESK_ONLY_LINE }
  if (a.type !== 'music' && a.type !== 'lights') { const r = await hooverAction(a, deps); return { ok: !!r.done, reply: r.reply } }
  const r = a.type === 'music' ? await musicAction(a, deps) : await lightsAction(a, deps)
  return { ok: !!r.keys, reply: r.reply }
}

// The basic buttons under a music or lights reply; the bot runs them (mu:, lt:).
export const MUSIC_KEYS: TurnKey[] = [{ text: '⏯', data: 'mu:toggle' }, { text: '⏭', data: 'mu:next' }, { text: 'Vol −', data: 'mu:vol-' }, { text: 'Vol +', data: 'mu:vol+' }]
export const LIGHTS_KEYS: TurnKey[] = [{ text: 'All on', data: 'lt:on' }, { text: 'All off', data: 'lt:off' }]

async function musicAction(a: Extract<Action, { type: 'music' }>, deps: IngestDeps): Promise<{ reply: string; keys?: TurnKey[] }> {
  if (!deps.allowStack) return { reply: 'I only run the music on your own direct messages.' }
  if (!deps.spotify) return { reply: SPOTIFY_OFF }
  const r = await deps.spotify.command({ cmd: a.cmd, query: a.query ?? undefined, volume: a.volume ?? undefined }) // never throws: every failure is its own line
  return r.ok ? { reply: r.reply, keys: MUSIC_KEYS } : { reply: r.reply }
}

async function lightsAction(a: Extract<Action, { type: 'lights' }>, deps: IngestDeps): Promise<{ reply: string; keys?: TurnKey[] }> {
  if (!deps.allowStack) return { reply: 'I only run the lights on your own direct messages.' }
  if (!deps.govee) return { reply: GOVEE_OFF }
  const r = await deps.govee.set({ name: a.name ?? undefined, on: a.on ?? undefined, brightness: a.brightness ?? undefined, colour: a.colour ?? undefined })
  return r.ok ? { reply: r.reply, keys: LIGHTS_KEYS } : { reply: r.reply }
}

// Uber basket. Adds an item; never pays. A tie or a missing size comes back as ub:<id>:<n> keys. Each question gets its own id,
// so a key from an older question can never run a newer one. Questions live here (not in an Uber client) so the bot and the
// app's chat both find them: 10 minutes, the newest 5, one use each.
const gbp = (pence: number) => `£${(pence / 100).toFixed(2)}`
const UBER_DOWN = { expired: 'Your Uber login has expired. Send a new cookie.', captcha: 'Uber asked for a robot check. Open Uber on your phone, then try again.', network: "Couldn't reach Uber.", place: NO_PLACE_ORDER }
const BASKET_GONE = 'That choice has timed out. Ask me again.'
type BasketReply = { reply: string; keys?: TurnKey[] }
type BasketPick = { storeUuid: string; itemUuid: string; options?: string[] }
type BasketQuestion = { at: number; qty: number; words: string; picks: BasketPick[] }
const basketWaiting = new Map<string, BasketQuestion>()
const basketSweep = () => { for (const [id, w] of basketWaiting) if (Date.now() - w.at > 600_000) basketWaiting.delete(id) }
function basketAsk(q: Omit<BasketQuestion, 'at'>): string {
  basketSweep()
  let id: string
  do { id = randomInt(36 ** 5).toString(36).padStart(5, '0') } while (basketWaiting.has(id))
  basketWaiting.set(id, { ...q, at: Date.now() })
  while (basketWaiting.size > 5) basketWaiting.delete(basketWaiting.keys().next().value!) // a Map keeps insertion order: the oldest goes
  return id
}
const uberLine = async (run: () => Promise<BasketReply>): Promise<BasketReply> => {
  try { return await run() } catch (e) { if (e instanceof UberError) return { reply: UBER_DOWN[e.kind] }; throw e }
}

async function basketAdd(uber: Uber, p: BasketPick & { qty: number; words: string }): Promise<BasketReply> {
  let r: UberAdd
  try { r = await uber.addToBasket(p) } catch (e) {
    // The add may or may not have landed: never invite a blind second try.
    if (e instanceof UberError && e.kind === 'network') return { reply: "Couldn't reach Uber. Check your basket in Uber before asking again." }
    throw e
  }
  if ('added' in r) return { reply: `Added ${r.item}${r.option ? ` (${r.option})` : ''} ×${r.qty}, ${gbp(r.price)}, to your ${r.store} basket. Pay in the Uber app: ${r.storeUrl}` }
  if ('needsChoice' in r) {
    const id = basketAsk({ qty: p.qty, words: p.words, picks: r.needsChoice.ids.map((option) => ({ storeUuid: p.storeUuid, itemUuid: p.itemUuid, options: [...(p.options ?? []), option] })) })
    return { reply: `${r.store} ${r.item}. ${r.needsChoice.group}: ${r.needsChoice.options.join(', ')}`, keys: r.needsChoice.options.map((t, i) => ({ text: t.slice(0, 60), data: `ub:${id}:${i}`, pair: true })) }
  }
  if ('closed' in r) return { reply: `${r.store} is closed on Uber right now. ${r.storeUrl}` }
  if ('soldOut' in r) return { reply: `${r.item} is sold out at ${r.store} right now. Nothing was added.\n${r.storeUrl}` }
  if ('extras' in r) return { reply: `This one has extras to choose. Open in Uber to add it there. ${r.storeUrl}` }
  return { reply: 'That item is not on the menu any more.' }
}

async function basketAction(a: Extract<Action, { type: 'basket' }>, deps: IngestDeps): Promise<BasketReply> {
  if (!deps.allowStack) return { reply: 'I only add to your Uber basket on your own direct messages.' }
  const uber = deps.uber
  if (!uber?.loggedIn()) return { reply: 'Uber login not connected' }
  return uberLine(async () => {
    const f = await uber.findItem(a.item, a.store ?? undefined)
    if ('none' in f) return { reply: `No match on Uber Eats for ${a.item}` }
    if ('closed' in f) return { reply: `${f.store} is closed on Uber right now. ${f.storeUrl}` }
    const qty = a.qty ?? 1
    if ('choices' in f) {
      const id = basketAsk({ qty, words: a.item, picks: f.choices.map((c) => ({ storeUuid: c.storeUuid, itemUuid: c.itemUuid })) })
      const rows = f.choices.map((c) => `${c.title} ${gbp(c.price)}`)
      return { reply: `Which one? ${rows.join(', ')}`, keys: rows.map((t, i) => ({ text: t.slice(0, 60), data: `ub:${id}:${i}` })) }
    }
    return basketAdd(uber, { storeUuid: f.storeUuid, itemUuid: f.item.uuid, qty, words: a.item })
  })
}

// A tapped ub:<id>:<n> key. The caller has already checked it is him. The id names one question; it is used once.
export async function basketPick(id: string, n: number, uber: Uber): Promise<BasketReply> {
  basketSweep()
  const w = basketWaiting.get(id), pick = w?.picks[n]
  if (!w || !pick) return { reply: BASKET_GONE }
  basketWaiting.delete(id)
  return uberLine(() => basketAdd(uber, { ...pick, qty: w.qty, words: w.words }))
}

async function hooverAction(a: Extract<Action, { type: 'hoover_clean' | 'hoover_start' | 'hoover_dock' | 'hoover_pause' }>, deps: IngestDeps): Promise<{ reply: string; keys?: TurnKey[]; done?: true }> {
  if (!deps.allowStack) return { reply: HOOVER_DENIED }
  const h = deps.hoover
  if (!h) return { reply: "Hoover isn't connected." }
  try {
    if (a.type === 'hoover_start') { await h.start(); return { reply: 'Cleaning the whole house.', done: true } }
    if (a.type === 'hoover_dock') { await h.dock(); return { reply: 'Sending it home.', done: true } }
    if (a.type === 'hoover_pause') { await h.pause(); return { reply: 'Paused.', done: true } }
    const { rooms } = await h.state()
    if (!a.rooms.length) return { reply: 'Which room?', keys: roomKeys(rooms) }
    const m = matchRooms(rooms, a.rooms)
    const named = (ids: number[]) => ids.map((id) => rooms.find((r) => r.id === id)!.name).join(' and ')
    if ('ambiguous' in m) return { reply: m.ids.length ? `Which one? I'll do ${named(m.ids)} too.` : 'Which one?', keys: roomKeys(m.ambiguous, m.ids) }
    if ('unknown' in m) return { reply: `I don't know a room called ${m.unknown}.`, keys: roomKeys(rooms) }
    await h.clean(m.ids)
    return { reply: `Cleaning ${named(m.ids)}.`, done: true }
  } catch (e) {
    return { reply: e instanceof HooverTrial ? HOOVER_TRIAL : HOOVER_DOWN }
  }
}

const CANCEL_LEAD = String.raw`(?:(?:actually|wait|no|oh|sorry)[,.\s]+)*`
const CANCEL_END = String.raw`(?:[,\s]+(?:please|thanks))?\s*[.!?]*\s*$`
const CANCEL_EXPLICIT = String.raw`(?:forget it|never ?mind(?: that)?|don['’]t bother|(?:cancel|(?:don['’]t|do not) (?:start|make)) (?:it|that|this))`
const CANCEL_ONLY = new RegExp(String.raw`^${CANCEL_LEAD}(?:${CANCEL_EXPLICIT}|no|stop|cancel|don['’]t)${CANCEL_END}`, 'i')
const CANCEL_AFTER_DETAILS = new RegExp(String.raw`(?:[.!?,;\n]|[ \t][–—-]|\bactually\s+)\s*(?:${CANCEL_LEAD}${CANCEL_EXPLICIT}|(?:actually|wait|no)[,.\s]+${CANCEL_LEAD}(?:no|stop|cancel|don[\x27’]t))${CANCEL_END}`, 'i')

// Chat records uploaded media before image classification. Meal photos and photos still processing count here.
function ownerPartPhotos(store: Store, from: string | null, to: string, path: string | null = null): string[] {
  const rows = store.db.prepare(`
    SELECT DISTINCT json_extract(m.value, '$.path') AS path
    FROM lily_turns t, json_each(t.media) m
    WHERE t.who = 'james' AND t.at <= ? AND (? IS NULL OR t.at >= ?)
      AND json_extract(m.value, '$.kind') = 'photo'
      AND coalesce(json_extract(m.value, '$.foreign'), 0) = 0
      AND (? IS NULL OR json_extract(m.value, '$.path') = ?)
  `).all(to, from, from, path, path) as { path: string }[]
  return rows.map(row => row.path)
}

function repliedPartPhotos(store: Store, entries: Entry[]): string[] {
  const photo = store.db.prepare(`
    SELECT l.photo_path AS path
    FROM logs l
    WHERE l.id = ? AND l.photo_path IS NOT NULL AND l.demoted_from IS NULL
      AND EXISTS (
        SELECT 1 FROM lily_turns t, json_each(t.media) m
        WHERE t.who = 'james' AND t.at = l.at
          AND json_extract(m.value, '$.kind') = 'photo'
          AND json_extract(m.value, '$.path') = l.photo_path
          AND coalesce(json_extract(m.value, '$.foreign'), 0) = 0
      )
  `)
  return [...new Set(entries.flatMap(({ key }) => {
    if (!/^log_\d+$/.test(key)) return []
    const row = photo.get(Number(key.slice(4))) as { path: string } | undefined
    return row ? [row.path] : []
  }))]
}

// after = the open job's last change: an older photo belongs to that job, so his next words are for the job, not a new request.
function recentPartPhotos(store: Store, at: string): string[] {
  return ownerPartPhotos(store, new Date(Date.parse(at) - 30 * 60_000).toISOString(), at).filter(isPartPhoto)
}

async function classifyPartIntent(ai: Ai, text: string, deps: IngestDeps, job: Job | null = null): Promise<'design' | 'cancel' | 'other'> {
  const eng = engineerOn(deps)
  if (!featureOn('work') && !eng) return 'other' // work and engineer off: no model call, no session
  if (!deps.allowStack || deps.forwarded || (!deps.stack && !eng) || !ai.partIntent || text.length > STACK_MAX_CHARS) return 'other'
  if (deps.source === 'talk' && !deps.confirmStack && !eng) return 'other'
  try {
    return await (job ? ai.partIntent(text, { title: job.title, state: deps.partJobs!.waitingFor(job) }) : ai.partIntent(text)) // it must know the design he may be talking about
  } catch {
    return 'other'
  }
}

async function routePartRequest(store: Store, text: string, at: string, deps: IngestDeps, attached: string[]): Promise<Result> {
  const reply = (line: string): Result => ({ saved: [], entryKeys: [], reply: line })
  const eng = engineerOn(deps)
  if (!featureOn('work') && !eng) return reply(offReply('work'))
  if (!deps.allowStack || deps.forwarded || text.length > STACK_MAX_CHARS) return reply(STACK_DENIED)
  const details = partRequestDetails(text)
  if (CANCEL_ONLY.test(details) || CANCEL_AFTER_DETAILS.test(details)) return reply(LEFT)
  if (eng) {
    // The engineer takes the photo (optional) and the words; no yes/no question first. The job is saved before any AI runs.
    const shots = attached.filter(isPartPhoto)
    if (shots.length > 1) return reply('Send one photo with your part request so I know which one to use.')
    const r = await deps.partJobs!.start({ words: text, ...(shots[0] ? { photo: shots[0] } : {}), at }, !!deps.nameStack)
    return { ...partResult(await partDrive(r, deps)), saved: [], entryKeys: [] }
  }
  if (!deps.stack) return reply(STACK_OFF)
  if (deps.source === 'talk' && !deps.confirmStack) return reply('Say your part request after sending the photo so I can confirm it.')
  const photos = attached.filter(isPartPhoto)
  if (photos.length === 0) return reply('Send me a photo of what the part needs to fit, with your part request.')
  if (photos.length > 1) return reply('Send one photo with your part request so I know which one to use.')
  if (deps.confirmStack && !(await deps.confirmStack('Start a new 3D-printing session with this photo?'))) return reply(LEFT)
  const start = startSession({ store, ...deps.stack }, { text, project: null, isNew: false, at, partPhoto: photos[0] })
  return { saved: [], reply: start.reply, entryKeys: start.entryKeys }
}

const NEW_ONE = /^\W*(a new one|new one|something new|something else|start again|new|no)\W*$/i
const CARRY = /^\W*(carry on|continue|yes|that one)\W*$/i
const MAKE_Q = 'What shall we make?'
// The docked phone's Engineer: the tile, and he calls back about a design. Code only; the words reach the job, never the talk model.
export async function engineerTalk(store: Store, deps: IngestDeps, o: EngineerIo): Promise<EngineerEnd> {
  if (!featureOn('engineer')) return offReply('engineer')
  if (!deps.allowStack || deps.forwarded) return STACK_DENIED
  if (!deps.partJobs) return STACK_OFF
  const jobs = deps.partJobs
  return o.call ? calledBack(store, jobs, o) : tileTalk(jobs, o)
}
async function tileTalk(jobs: NonNullable<IngestDeps['partJobs']>, o: EngineerIo): Promise<EngineerEnd> {
  const drive = (r: PartR): Promise<string> | string => (r.kept ? r.reply : jobs.talk(r, o.ask, { show: o.show, silent: (id) => { if (o.why() === 'silence') void jobs.unanswered(id) } }))
  const make = async (q: string): Promise<string> => {
    const words = await o.ask(q)
    if (words === null || jobs.isStop(words) || jobs.isNo(words)) return LEFT
    if (words.length > STACK_MAX_CHARS) return STACK_DENIED
    const id = jobs.create({ words, at: new Date().toISOString() }).id
    o.show(id)
    o.say("Got it. A quick question or two, then I'll show you.")
    return drive(await jobs.think(id, true))
  }
  const j = jobs.forTile()
  if (!j) return make(MAKE_Q)
  if (j.status === 'thinking' || j.status === 'picturing' || j.status === 'working' || j.status === 'finishing') {
    return { line: `I'm still working on it. ${jobs.callable() ? "I'll call you when it's ready." : "I'll send it to your phone."}` }
  }
  o.show(j.id)
  if (j.status === 'done') return make('Your last print file is here if you need it. What shall we make next?')
  for (const q of ['You have a design waiting. Carry on with it, or make something new?', 'Carry on, or something new?']) {
    const a = await o.ask(q)
    if (a === null) { if (o.why() === 'silence') await jobs.unanswered(j.id); return LEFT }
    if (CARRY.test(a)) return drive(jobs.answer(j.id, 'carry on', true))
    if (NEW_ONE.test(a)) return make(MAKE_Q)
    if (jobs.isStop(a)) return LEFT
  }
  return LEFT
}

// Room talk guard: until one answer is accepted, only a fixed reply is taken as said; any other words are read back first.
async function calledBack(store: Store, jobs: NonNullable<IngestDeps['partJobs']>, o: EngineerIo): Promise<EngineerEnd> {
  if (!atDesk(store, new Date().toISOString()) || !jobs.callable()) return '' // away, quiet mode or cooking: left for the time-out: the phone notice reaches him
  const j = jobs.takeCall()
  if (!j) return ''
  o.show(j.id)
  if (j.status === 'done') {
    return { line: jobs.callLine(j), played: (ok) => void jobs.endCall(j.id, ok ? 'heard' : o.why() === 'stop' ? 'stop' : 'missed') }
  }
  let accepted = false, refused = false, first = true
  const ask = async (q: string): Promise<string | null> => {
    const a = await o.ask(first ? jobs.callLine(j) : q)
    first = false
    if (a === null || accepted) return a
    const now = jobs.get(j.id)
    if (!now || !(jobs.fixedReply(now, a) || (await o.confirm(`Did you say: "${a}"?`)))) { refused = !!now; return null }
    accepted = true
    o.accept()
    jobs.answered(j.id)
    return a
  }
  // A stuck job takes "carry on" first. The rest are the job's own questions, asked through the guard.
  try {
    let r: PartR | null = { ok: true, reply: '', job: j }
    if (j.status === 'failed') { const a = await ask(''); r = a === null ? null : jobs.answer(j.id, a, true) }
    let line = !r ? '' : r.kept ? r.reply : await jobs.talk(r, ask, { show: o.show, silent: (id) => { if (accepted && o.why() === 'silence') void jobs.unanswered(id) } })
    if (!accepted) {
      await jobs.endCall(j.id, o.why() === 'stop' ? 'stop' : 'missed')
      line = refused && !o.why() ? 'OK, nothing changed. Say my name to change it.' : ''
    }
    return { line }
  } catch (e) { await jobs.endCall(j.id, 'missed'); throw e } // else the sweep would skip this call until a restart
}
const engineerOn = (deps: IngestDeps): boolean => featureOn('engineer') && !!deps.partJobs

// What a job call says back: the AI's words are untrusted data, so the reply is flagged.
const partResult = (r: PartR | string): Result => ({ saved: [], entryKeys: [], reply: typeof r === 'string' ? r : r.reply, untrusted: true })
// Voice asks the rest of the questions aloud, one by one; text and the app return the first question as the reply.
async function partDrive(r: PartR, deps: IngestDeps): Promise<string> {
  return deps.nameStack && !r.kept
    ? deps.partJobs!.talk(r, deps.nameStack, deps.part && { show: deps.part.show, silent: (id) => { if (deps.part!.why() === 'silence') void deps.partJobs!.unanswered(id) } })
    : r.reply
}
// "a bracket for that", just after a photo: the photo he means goes with the new design.
// "That", "those" and "here" count only at the end: "a stand that holds my iPad" points at nothing.
const POINTS_AT_PHOTO = /\b(this|these|photo|picture)\b|\b(that|those|here)\W*$/i
async function partAction(store: Store, a: Extract<Action, { type: 'part_design' | 'part_answer' }>, text: string, at: string, deps: IngestDeps): Promise<string> {
  if (!featureOn('engineer')) return offReply('engineer')
  if (!deps.allowStack || deps.forwarded || a.text.length > STACK_MAX_CHARS) return STACK_DENIED
  if (!deps.partJobs) return STACK_OFF
  const jobs = deps.partJobs
  if (a.type === 'part_design') {
    const shots = POINTS_AT_PHOTO.test(text) ? recentPartPhotos(store, at) : []
    return partDrive(await jobs.start({ words: a.text, ...(shots.length === 1 ? { photo: shots[0] } : {}), at }, !!deps.nameStack), deps)
  }
  const open = jobs.current(at)
  if (!open) return "I don't have a design waiting for an answer."
  return partDrive(jobs.answer(open.id, a.text, !!deps.nameStack), deps)
}

// Stack actions run only on Robin's direct messages. Listing is awaited (read-only); starting and telling run detached.
const STOP_WORDS = /^(please\s+|can you\s+)?(stop|close|end|kill)(\s+(it|that|this|the)(\s+(one|session))?)?(\s+please)?[.!?]*$/i

async function stackAction(store: Store, a: Extract<Action, { type: 'stack_status' | 'stack_start' | 'stack_tell' }>, at: string, deps: IngestDeps, originalText?: string, researchKeywords?: Ai['researchKeywords']): Promise<{ reply: string; entryKeys: string[]; choices?: ProposalRef[] }> {
  if (!featureOn('work')) return { reply: offReply('work'), entryKeys: [] }
  if (!deps.allowStack) return { reply: STACK_DENIED, entryKeys: [] }
  if (!deps.stack) return { reply: STACK_OFF, entryKeys: [] }
  const d: StackDeps = { store, ...deps.stack, researchKeywords }
  try {
    // A name he didn't call new, with no folder behind it, means a running session or a mishearing. Never make a folder from it.
    if (a.type === 'stack_start' && !a.isNew && a.project && resolveProject(a.project, false).isNew) {
      const m = matchAgent(await liveAgents(store, d.exec, at), a.project)
      if ('none' in m) return { reply: `I can't see a session or project called ${a.project}. Say "new project" to make one.`, entryKeys: [] }
      a = { type: 'stack_tell', target: a.project, text: a.text, withMedia: true }
    }
    // "Stop that session" arrives as a tell. A session Lily started can really be closed, so close it; any other session just gets told.
    // talk/say = Brixo heard it; a Telegram voice note holds a timer.
    const spokenText = deps.source === 'talk' || deps.source === 'say' || deps.timer ? heardNote('text' in a ? a.text : '') : ('text' in a ? a.text : '')
    if (a.type === 'stack_tell' && STOP_WORDS.test(a.text.trim())) {
      const row = store.db.prepare("SELECT id, name FROM lily_sessions WHERE lower(name) = lower(?) AND status NOT IN ('stopped', 'failed') ORDER BY id DESC LIMIT 1").get(a.target) as { id: number; name: string } | undefined
      if (row) {
        if (deps.confirmStack && !(await deps.confirmStack(`Stop ${row.name}?`))) return { reply: LEFT, entryKeys: [] }
        return { reply: removeEntry(store, `session:${row.id}`, at, deps.stack) ? 'Stopped that session.' : NOTHING_REMOVED, entryKeys: [] }
      }
    }
    // A session or project that already exists is asked about first; isNew means he wants a fresh one.
    if (a.type === 'stack_start' && !a.isNew) {
      const agents = await liveAgents(store, d.exec, at)
      const rows = store.db.prepare("SELECT id, name, cwd, text, status, agent_session, started_at FROM lily_sessions WHERE status = 'closed'").all() as LilyRow[]
      const cwd = a.project ? (({ cwd, isNew }) => (isNew ? null : cwd))(resolveProject(a.project, false)) : null
      const cands = sessionCandidates(agents, rows, a, cwd, at)
      if (cands.length) {
        if (!deps.confirmStack) {
          const picks = [
            ...cands.map((c) => ({ label: `${c.kind === 'running' ? 'Send to' : 'Reopen'} ${c.name}`, pick: c })),
            { label: 'Start new', pick: { kind: 'new' as const } },
          ]
          const names = cands.map((c) => c.name).join(', ')
          return { reply: `There's already ${cands.length === 1 ? 'a session' : 'sessions'} ${names}. Which one?`, entryKeys: [], choices: saveSessionChoices(store, picks, { text: spokenText, project: a.project, originalText, productResearch: a.productResearch, research: a.research }, at) }
        }
        if (await deps.confirmStack(`Send it to ${cands[0].name}?`)) {
          const photos = recentPhotoPaths(store, at)
          const told = tellCandidate(d, agents, cands[0], spokenText, photos)
          return { reply: told.reply, entryKeys: [] }
        }
      }
    }
    if (deps.confirmStack && a.type !== 'stack_status') {
      const q = a.type === 'stack_start'
        ? `Start a ${resolveProject(a.project ?? null, !!a.isNew).isNew ? 'new ' : ''}session${a.project ? ` in ${a.project}` : ''}: ${clip80(a.text).replace(/[.?!]+$/, '')}?`
        : `Tell ${a.target}: ${clip80(a.text).replace(/[.?!]+$/, '')}?`
      if (!(await deps.confirmStack(q))) return { reply: LEFT, entryKeys: [] }
    }
    if (a.type === 'stack_start') {
      const r = startSession(d, { text: a.text, originalText, productResearch: a.productResearch, research: a.research, project: a.project, isNew: a.isNew, at, photos: recentPhotoPaths(store, at) })
      return { reply: r.reply, entryKeys: r.entryKeys }
    }
    const agents = await liveAgents(store, d.exec, at)
    if (a.type === 'stack_status') return { reply: statusText(agents, startingNames(store, agents, at)), entryKeys: [] }
    const photos = a.withMedia ? recentPhotoPaths(store, at) : []
    const told = tellAgent(d, agents, a.target, spokenText, photos)
    // Saying it plainly: "send it" with nothing to send must not read as if the file went.
    return { reply: a.withMedia && !photos.length ? `${told.reply}\nI had no photo from the last 30 minutes to send, only those words.` : told.reply, entryKeys: [] }
  } catch (e) {
    console.error('stack action failed', safeErr(e))
    return { reply: "Couldn't reach the sessions right now.", entryKeys: [] }
  }
}

// "start a block on X" / "start an own block" / "start a block": picks the task and lane, starts it, says what it did.
function startFromChat(store: Store, a: Extract<Action, { type: 'start' }>, at: string): string {
  const task = a.key ? (entryRecord(store, a.key)?.rec as Task | undefined) : undefined
  if (a.key && (!task || !('status' in task) || task.status !== 'open')) return "Couldn't find that entry — nothing changed."
  let lane: Lane, side: Side, chosen: Task | null
  if (task) {
    side = task.side
    chosen = task
    lane = side === 'work' ? (task.lane ?? a.lane ?? nextUp(store.db, localDay(at)).lane) : null
  } else if (a.lane) {
    side = 'work'
    lane = a.lane
    chosen = store.listTasks('work', 'open').find((t) => t.lane === lane) ?? null
  } else {
    side = 'work'
    ;({ lane, task: chosen } = nextUp(store.db, localDay(at)))
  }
  const invalid = startError(store.db, { taskId: chosen?.id, side, lane })
  if (invalid) return `Couldn't start a block: ${invalid}.`
  try {
    const b = startBlock(store.db, { taskId: chosen?.id, side, lane }, at)
    return `Started ${b.plannedMin} min${chosen ? ` on ${chosen.title}` : ''} (${lane ?? 'life'}).${chosen?.firstStep ? ` First step: ${chosen.firstStep}` : ''}`
  } catch (e) {
    if (!(e instanceof BlockRunning)) throw e
    const r = runningBlock(store.db)!
    const left = Math.max(0, Math.round((Date.parse(r.startedAt) + r.plannedMin * 60_000 - Date.parse(at)) / 1000))
    return `A block is already running: ${blockTitle(store, r.taskId, r.lane)}, ${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')} left.`
  }
}

const clip300 = (x: string) => x.slice(0, 300)
const VISUALISE = /\b(visuali[sz]e|draw (this|it)|picture (this|it))\b/i
// "Don't draw this" is not a request: a negation earlier in the same clause cancels the match.
const wantsPicture = (c: string) => { const m = VISUALISE.exec(c); return !!m && !/\b(?:don['’]?t|do not|no need to)\b/i.test(c.slice(0, m.index).split(/[.,;!?]/).pop()!) }
// The rest of a caption once the visualise phrase (and a joining and/comma) is taken out.
const withoutVisualise = (c: string) => c.replace(/\b(?:visuali[sz]e(?:\s+(?:this|it))?|(?:draw|picture)\s+(?:this|it))\b/i, ' ').replace(/\s+/g, ' ').trim().replace(/^(?:and\b|,)\s*/i, '').replace(/\s*(?:,|\band)$/i, '').trim()

// A book-page photo: find or add the book, move his place, keep Lily's own-words note and character facts. Returns the reply and the photo note's description.
function bookPageSave(store: Store, bp0: BookPage, at: string, bookId?: number, placeChapter?: number, placePage?: number): { reply: string; description: string | null; undoKey?: string; page?: { bookId: number; note: string; chapter: number; page: number | null } } {
  const db = store.db
  const bp: BookPage = { ...bp0, chapter: placeChapter ?? bp0.chapter, page: placePage ?? bp0.page }
  let book = bookId !== undefined ? bookMemory(db, bookId)?.book ?? null : null
  // A named book that is gone never falls back to title matching or the newest book.
  if (bookId !== undefined && !book) return { reply: "That book isn't in your list any more.", description: null }
  if (!book && bp.title) book = findBook(db, bp.title, { exact: true, author: bp.author })
  if (!book && !bp.title) book = newestReading(db)
  if (!book && bp.title) {
    book = addBook(db, { title: bp.title, author: bp.author }, at)
    if (book && bp.screenshot) db.prepare("UPDATE books SET source = 'kindle' WHERE id = ?").run(book.id)
  }
  if (!book) return { reply: 'Which book is this page from?', description: null }
  // How the page arrived says how he reads it; a format already set is never changed.
  db.prepare('UPDATE books SET format = ? WHERE id = ? AND format IS NULL').run(bp.screenshot ? 'kindle' : 'paper', book.id)
  const pos = db.prepare('SELECT pos_chapter, pos_page FROM books WHERE id = ?').get(book.id) as { pos_chapter: number | null; pos_page: number | null }
  const page = pageNum(bp.page)
  // A chapter is inferred only going forward from a page he has already reached in it.
  const chapter = chapterNum(bp.chapter) ?? (page !== null && pos.pos_page !== null && page >= pos.pos_page ? chapterNum(pos.pos_chapter) : null)
  const at_ = [chapter !== null ? `ch ${chapter}` : '', page !== null ? `p ${page}` : ''].filter(Boolean).join(' ')
  const where = at_ ? `${book.title}, ${at_}` : book.title
  const description = `Book page: ${book.title}${at_ ? ` ${at_}` : ''}`
  // Unknown chapter: his place stays as it was and nothing is stored until he says which chapter.
  if (chapter === null) return { reply: `Book: ${where}. Which chapter is this page from?`, description }
  const undo = startUndo(db, book.id, at)
  setPlace(db, book.id, { chapter, page, pct: null, source: 'photo' }, at)
  undoPlaced(db, undo)
  undoAdd(db, undo, 'note_ids', addNote(db, book.id, { chapter, page, note: bp.note, source: 'photo' }, at))
  for (const c of bp.characters) undoAdd(db, undo, 'fact_ids', addFact(db, book.id, { name: c.name, chapter, page, fact: c.fact, look: c.look }, at))
  return { reply: `Book: ${where}.${bp.characters.length ? ` Saved ${bp.characters.map((c) => c.name).join(', ')}.` : ''}`, description, undoKey: `book:${undo}`, page: { bookId: book.id, note: bp.note, chapter, page } }
}

type KindleTally = { added: number; updated: number; reading: number; read: number; skipped: number; seen: Set<string> }
const newKindleTally = (): KindleTally => ({ added: 0, updated: 0, reading: 0, read: 0, skipped: 0, seen: new Set() })

// A Kindle Library screenshot: add the books he has not got, keep every format and status he already has. An unreadable cover (title '') is only counted.
function kindleLibrarySave(db: Store['db'], items: KindleItem[], at: string, t: KindleTally): void {
  for (const it of items) {
    const title = it.title.trim()
    if (!title) { t.skipped++; continue }
    const key = `${title.toLowerCase()}|${(it.author ?? '').toLowerCase()}`
    if (t.seen.has(key)) continue
    t.seen.add(key)
    let book = findBook(db, title, { exact: true, author: it.author })
    const isNew = !book
    if (!book) {
      book = addBook(db, { title, author: it.author }, at)
      if (!book) continue
      db.prepare("UPDATE books SET source = 'kindle', format = 'kindle' WHERE id = ?").run(book.id)
      t.added++
    } else {
      db.prepare("UPDATE books SET format = 'kindle' WHERE id = ? AND format IS NULL").run(book.id)
      t.updated++
    }
    if (book.status === 'dropped') continue
    if (syncFinished(db, book.id, 'kindle', it.flag === 'read' ? true : it.pct !== null && it.pct < 100 ? false : null)) { t.read++; continue }
    if (it.flag === 'read') continue // stale read mark on a book he set himself
    if (it.pct !== null && it.pct < 100) {
      // A place he set with a photo or in chat is worth more than a percent: leave it.
      const src = (db.prepare('SELECT pos_source FROM books WHERE id = ?').get(book.id) as { pos_source: string | null }).pos_source
      const same = (db.prepare('SELECT pos_pct FROM books WHERE id = ?').get(book.id) as { pos_pct: number | null }).pos_pct === it.pct // unchanged: leave the status and the time he last moved
      if (!same && (isNew || (src !== 'photo' && src !== 'chat'))) { setPlace(db, book.id, { chapter: null, page: null, pct: it.pct, source: 'kindle' }, at); t.reading++ }
      else if (!same) syncPct(db, book.id, it.pct)
    }
    // sample / new / no mark: a new row stays 'want' (the default); an existing status is never downgraded
  }
}
const kindleReply = (t: KindleTally) => `Kindle: added ${t.added}, updated ${t.updated} (${t.reading} reading, ${t.read} read).${t.skipped ? ` Couldn't read ${t.skipped} cover${t.skipped === 1 ? '' : 's'}.` : ''}`

// A photo (or video) that isn't a meal: the log row + a searchable item. description is written from the image, so it lives only in items.summary.
const photoNote = (store: Store, name: 'photo' | 'video' | 'document', caption: string | undefined, path: string, description: string | null, at: string): LogEntry => {
  const log = store.addLog({ ...blank, kind: 'note', side: 'life', name, photoPath: path, raw: caption ?? '', at })
  addItem(store.db, { kind: 'note', side: 'life', text: caption || name, summary: description, logId: log.id }, at)
  return log
}

// Caption goes through the normal text path (allowStack/confirm as the caller set them); the notes' keys ride along so a reply can remove them.
async function routeCaption(store: Store, ai: Ai, caption: string, notes: LogEntry[], at: string, deps: IngestDeps, pre: Pre): Promise<Result> {
  const r = partRequest(caption) // Photo captions with this command are handled before photo classification.
    ? await routePartRequest(store, caption, at, deps, [])
    : await ingestTextCore(store, ai, caption, at, null, deps, pre, NO_TIMER, true)
  return { ...r, saved: [...notes, ...r.saved], entryKeys: [...notes.map(keyOf), ...r.entryKeys] }
}

const plural = (n: number, one: string, many: string) => (n === 1 ? `a ${one}` : `${n} ${many}`)
const sentWhat = (np: number, nv: number) => [np ? plural(np, 'photo', 'photos') : '', nv ? plural(nv, 'video', 'videos') : ''].filter(Boolean).join(' and ')

// The outermost media function: records what he sent and her reply once. A photo's description or a food guess comes from the image,
// so only the plain "Saved the photo." line is recorded for it, and an image-derived reply is marked untrusted.
async function withMediaTurn(store: Store, deps: IngestDeps, caption: string | undefined, media: TurnMedia[], at: string, run: (pre: Pre) => Promise<Result>): Promise<Result> {
  const np = media.filter((m) => m.kind === 'photo').length, nv = media.length - np
  const rec = openTurn(store, deps, caption || `[sent ${sentWhat(np, nv)}]`, at, false, media)
  const r = await run(rec.pre)
  if (caption || r.untrusted) rec.reply(r.reply, !!r.untrusted, r)
  else rec.reply(`Saved ${sentWhat(np, nv).replace(/^a /, 'the ')}.`, false, r)
  return r
}

export const ingestPhotos = (store: Store, ai: Ai, photos: { jpeg: Buffer; photoPath: string }[], caption: string | undefined, at: string, deps: IngestDeps = {}): Promise<Result> =>
  withMediaTurn(store, deps, caption, mediaOf(photos), at, (h) => photosCore(store, ai, photos, caption, at, deps, h))

const PORTION_OF_THIS = /^\s*(\d+(\.\d+)?\s*(g|ml)?|one|two|three|four|five|six|half)\s+of\s+(these|this|them)\W*$/i
const foodWords = (x: string) => x.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2 && w !== 'mini' && w !== 'and').map((w) => w.replace(/(es|s)$/, ''))
const sharesFoodWord = (a: string, b: string) => foodWords(a).some((w) => foodWords(b).includes(w))

async function photosCore(store: Store, ai: Ai, photos: { jpeg: Buffer; photoPath: string }[], caption: string | undefined, at: string, deps: IngestDeps, pre: Pre): Promise<Result> {
  const raw = caption ?? ''
  if (LOOK_CAPTION.test(raw) && lookAllowed(deps)) {
    // Skips the meal/book/note paths; the photos are still logged so they show in history. Only the first photo is described.
    const logged = photos.map(({ photoPath }) => photoNote(store, 'photo', caption, photoPath, null, at))
    let look: string | null = null
    try { look = await ai.describeLook(photos[0].jpeg) } catch { /* no answer: same as no face */ }
    const saved = look ? setLook(store, look) : ''
    if (saved) drawPortrait(store, deps, at)
    return { saved: logged, entryKeys: logged.map(keyOf), reply: saved ? LOOK_SAVED : LOOK_NO_FACE }
  }
  const job = caption && engineerOn(deps) ? deps.partJobs!.current(at) : null
  const intent = caption ? (partRequest(caption) ? 'design' : job && deps.partJobs!.fixedReply(job, caption) ? 'other' : await classifyPartIntent(ai, caption, deps, job)) : 'other'
  if (caption && intent !== 'other') {
    const r = intent === 'cancel' ? { saved: [], entryKeys: [], reply: LEFT }
      : await routePartRequest(store, caption, at, deps, photos.map(({ photoPath }) => photoPath))
    const saved = photos.map(({ photoPath }) => photoNote(store, 'photo', caption, photoPath, null, at))
    return { ...r, saved, entryKeys: [...saved.map(keyOf), ...r.entryKeys] }
  }
  const out: Result = { saved: [], reply: '', entryKeys: [] }
  const replies: string[] = []
  const asides: string[] = [] // the ones shown, so `plain` can leave them out
  const salty: string[] = []
  const fulls: (string | null)[] = []
  const proposals: ProposalRef[] = []
  const notes: LogEntry[] = []
  const descriptions: (string | null)[] = []
  const photoLines: string[] = []
  let food = false
  let visualised = false
  let groceryKeys: TurnKey[] | undefined
  const kindle = newKindleTally()
  const booksBefore = (store.db.prepare('SELECT count(*) AS n FROM books').get() as { n: number }).n
  let kindleShots = 0
  // What the photo call may use to see the day: the trusted timeline and today's meals, so a packet or label can replace an earlier guess.
  const todayMeals = store.logsOn(localDay(at)).filter((l) => l.kind === 'meal').sort((x, y) => x.at.localeCompare(y.at)).map((l) => ({ key: `log_${l.id}`, at: hhmm(l.at), name: l.name, kcal: l.kcal ?? 0 }))
  const photoDay: PhotoDayContext = { timeline: pre.timeline.slice(-12), meals: todayMeals }
  let captionMeal = false
  for (const { jpeg, photoPath } of photos) {
    const fail = () => { const note = noteLog(store, raw, raw, at, photoPath); out.saved.push(note); out.entryKeys.push(keyOf(note)); replies.push(NOTE_FAILED) }
    const payload = JSON.stringify({ caption: caption ?? null, photoPath })
    const judged = (rec: LogEntry, answer: unknown, action: string) =>
      logJudgment(store.db, { source: 'capture', question: 'capture.photo', version: 1, payload, answer: JSON.stringify(answer), model: PHOTO_MODEL, action, recordType: 'log', recordId: rec.id, at })
    let r: Awaited<ReturnType<Ai['understandPhoto']>> | null = null
    // One retry: a single failed call used to drop the photo and save the caption as a note (2026-11-13 16:18).
    for (let attempt = 1; attempt <= 2 && !r; attempt++) {
      try {
        r = await ai.understandPhoto(jpeg, caption, photoDay)
      } catch (e) {
        console.error(`photo understand failed (try ${attempt})`, e instanceof Error ? e.message.slice(0, 120) : 'error')
      }
    }
    if (r?.kitchen?.length && (deps.forwarded || deps.allowStack === false)) {
      notes.push(photoNote(store, 'photo', caption, photoPath, null, at))
      descriptions.push(null)
      photoLines.push('Only from your own words: nothing saved.')
      continue
    }
    if (r?.groceryOrder?.length && (deps.forwarded || deps.allowStack === false)) {
      notes.push(photoNote(store, 'photo', caption, photoPath, null, at))
      descriptions.push(null)
      photoLines.push('Only from your own words: nothing saved.')
      continue
    }
    if (r?.groceryOrder?.length) {
      const o = groceryOrderAdd(store.db, r.groceryOrder, at)
      const note = photoNote(store, 'photo', caption, photoPath, 'Grocery order screenshot', at)
      judged(note, r, 'grocery-order')
      out.saved.push(note)
      out.entryKeys.push(keyOf(note))
      if (o.merged) photoLines.push(`Added ${o.added} more to this order.`)
      else {
        photoLines.push(`Order with ${o.total} ${o.total === 1 ? 'item' : 'items'}. Ordered already?`)
        groceryKeys = [{ text: 'Ordered', data: `go:y:${o.id}` }, { text: 'Not yet', data: `go:n:${o.id}` }]
      }
      continue
    }
    if (r?.kitchen?.length) {
      // shortcut: no auto-decrement; photos only add, never remove
      for (const item of r.kitchen) { const id = kitchenAdd(store.db, item, null, at); if (id) out.entryKeys.push(`kitchen:${id}`) }
      const note = photoNote(store, 'photo', caption, photoPath, clip300(`Kitchen photo: ${r.kitchen.join(', ')}`), at)
      judged(note, r, 'kitchen')
      out.saved.push(note)
      out.entryKeys.push(keyOf(note))
      photoLines.push(`Kitchen: added ${r.kitchen.join(', ')}.`)
      continue
    }
    if (r?.kindleLibrary?.length && (deps.forwarded || deps.allowStack === false)) {
      notes.push(photoNote(store, 'photo', caption, photoPath, null, at))
      descriptions.push(null)
      photoLines.push('Only from your own words: nothing saved.')
      continue
    }
    if (r?.kindleLibrary?.length && featureOn('reading')) { // reading off: falls through to a plain photo note
      kindleLibrarySave(store.db, r.kindleLibrary, at, kindle)
      kindleShots++
      const note = photoNote(store, 'photo', caption, photoPath, 'Kindle Library screenshot', at)
      judged(note, r, 'kindle-library')
      out.saved.push(note)
      out.entryKeys.push(keyOf(note))
      continue
    }
    if (r?.bookPage && (deps.forwarded || deps.allowStack === false)) {
      notes.push(photoNote(store, 'photo', caption, photoPath, null, at))
      descriptions.push(null)
      photoLines.push('Only from your own words: nothing saved.')
      continue
    }
    if (r?.bookPage && featureOn('reading')) {
      const saved = bookPageSave(store, r.bookPage, at, deps.bookId, deps.placeChapter, deps.placePage)
      const note = photoNote(store, 'photo', caption, photoPath, saved.description, at)
      if (saved.description) judged(note, r, 'book')
      out.saved.push(note)
      out.entryKeys.push(keyOf(note))
      if (saved.undoKey) out.entryKeys.push(saved.undoKey)
      photoLines.push(saved.reply)
      // "visualise this" on a page photo draws that page; the caption is spent, so it is not routed as text too.
      if (caption && wantsPicture(caption)) {
        visualised = true
        if (saved.page && deps.art) photoLines.push(deps.art.scene(saved.page.bookId, saved.page.note, saved.page.chapter, saved.page.page))
      }
      continue
    }
    if (r?.isFood && featureOn('health')) { // health off: falls through to a plain photo note
      food = true
      if (!r.meal) { fail(); continue }
      if (r.consider) {
        // shortcut: photos don't see saved foods; add if he asks
        replies.push(considerReply(store, r.meal, r.tip ?? null, at))
        proposals.push(...saveProposals(store, [{ type: 'meal', ...r.meal, photoPath }], at))
        continue
      }
      // A packet or label of a meal he already logged today: suggest swapping my guess for the label's numbers, never swap unasked. Only a key I showed the model counts.
      const match = r.replacesKey ? todayMeals.find((m) => m.key === r.replacesKey) : undefined
      // "2 of these" over a food with no word in common is a new portion; a swap would remove the earlier meal (turn 2958).
      const old = match && !(PORTION_OF_THIS.test(caption ?? '') && !sharesFoodWord(match.name, r.meal.description)) ? match : undefined
      if (old) {
        replies.push(`This looks like the packet for ${old.name} (${old.at}). Swap my guess for the label: ${r.meal.description} ${r.meal.kcal} kcal, ${r.meal.proteinG} g protein?`)
        proposals.push(...saveProposals(store, [{ type: 'meal_swap', removeKey: old.key, meal: r.meal, photoPath }], at))
        continue
      }
      // A caption names the whole meal, so every photo of it reads as that same meal: log it once, keep the other photos as notes (3 doubled meals, 17-29 Nov).
      if (caption?.trim() && captionMeal) { const n = photoNote(store, 'photo', caption, photoPath, null, at); judged(n, r, 'note'); notes.push(n); descriptions.push(null); continue }
      const rec = mealLog(store, r.meal, raw, at, photoPath)
      captionMeal = true
      judged(rec, r, 'meal')
      out.saved.push(rec)
      out.entryKeys.push(keyOf(rec))
      salty.push(...(r.meal.saltyFoods ?? []))
      fulls.push(fullnessLine(r.meal))
      const body = [loggedLine(store.db, r.meal, at), alcoholLine(store.db, r.meal.alcoholUnits, at, false)].filter(Boolean).join('\n')
      if (r.aside && asides.length === 0 && takeAside(store, r.aside, at)) { asides.push(r.aside); replies.push(`${r.aside}\n${body}`) } else replies.push(body)
      continue
    }
    const description = r?.description ? clip300(r.description) : null
    const note = photoNote(store, 'photo', caption, photoPath, description, at)
    if (r) judged(note, r, 'note')
    notes.push(note)
    descriptions.push(description)
  }
  if (kindleShots) photoLines.push(kindleReply(kindle))
  if ((store.db.prepare('SELECT count(*) AS n FROM books').get() as { n: number }).n > booksBefore) deps.bookAdded?.()
  if (food) {
    out.saved.push(...notes)
    out.entryKeys.push(...notes.map(keyOf))
    const logged = out.saved.some((x) => 'kind' in x && x.kind === 'meal') ? foodLine(store, salty, at, fulls.find(Boolean) ?? null) : null
    out.reply = [...replies, ...photoLines, ...(logged ? [logged] : [])].join('\n')
    if (asides.length) out.plain = asides.reduce((t, a) => t.replace(`${a}\n`, ''), out.reply)
    if (proposals.length) out.proposals = proposals
    out.untrusted = true // the meal guess came from the image
    return out
  }
  if (photoLines.length) {
    const base: Result = { saved: [...out.saved, ...notes], entryKeys: [...out.entryKeys, ...notes.map(keyOf)], reply: photoLines.join('\n'), untrusted: true, ...(groceryKeys ? { keys: groceryKeys } : {}) }
    const rest = visualised && caption ? withoutVisualise(caption) : caption
    if (!rest) return base
    // A kitchen or book-page photo's caption is still a request: route it too, then show both replies.
    const c = await routeCaption(store, ai, rest, [], at, deps, pre)
    return { ...c, saved: [...base.saved, ...c.saved], entryKeys: [...base.entryKeys, ...c.entryKeys], reply: `${base.reply}\n${c.reply}`, ...(base.keys ? { keys: [...base.keys, ...(c.keys ?? [])] } : {}), ...(c.plain !== undefined ? { plain: `${base.reply}\n${c.plain}` } : {}), untrusted: true }
  }
  // shortcut: a caption that is itself only a note is stored on the photo note and again by ingestText; harmless, search shows it twice.
  // What the photo shows rides along fenced, so "add these dates" can see them; a swipe-reply's own replyText wins.
  const shows = descriptions.filter(Boolean).join('\n')
  if (caption) return routeCaption(store, ai, caption, notes, at, shows && !deps.replyText ? { ...deps, replyText: shows, replyUntrusted: true } : deps, pre)
  const known = descriptions.filter((d): d is string => !!d)
  return {
    saved: notes, entryKeys: notes.map(keyOf),
    reply: notes.length === 1 ? (known[0] ? `Saved the photo: ${known[0]}` : 'Saved the photo as a note.') : `Saved ${notes.length} photos: ${descriptions.map((d) => d ?? 'a photo').join('; ')}`,
  }
}

export const ingestPhoto = (store: Store, ai: Ai, jpeg: Buffer, caption: string | undefined, photoPath: string, at: string, deps: IngestDeps = {}) =>
  ingestPhotos(store, ai, [{ jpeg, photoPath }], caption, at, deps)

// Photos and videos that arrived together under one caption: video notes first (no AI looks at a video), then the photos; the caption is routed once.
export const ingestMedia = (store: Store, ai: Ai, m: { photos: { jpeg: Buffer; photoPath: string }[]; videos: string[] }, caption: string | undefined, at: string, deps: IngestDeps = {}): Promise<Result> =>
  withMediaTurn(store, deps, caption, mediaOf(m.photos, m.videos), at, (h) => mediaCore(store, ai, m, caption, at, deps, h))

async function mediaCore(store: Store, ai: Ai, m: { photos: { jpeg: Buffer; photoPath: string }[]; videos: string[] }, caption: string | undefined, at: string, deps: IngestDeps, pre: Pre): Promise<Result> {
  const vnotes = m.videos.map((p) => photoNote(store, 'video', caption, p, null, at))
  if (m.photos.length) {
    const r = await photosCore(store, ai, m.photos, caption, at, deps, pre)
    return { ...r, saved: [...vnotes, ...r.saved], entryKeys: [...vnotes.map(keyOf), ...r.entryKeys] }
  }
  if (caption) return routeCaption(store, ai, caption, vnotes, at, deps, pre)
  return { saved: vnotes, entryKeys: vnotes.map(keyOf), reply: vnotes.length === 1 ? 'Saved the video.' : `Saved ${vnotes.length} videos.` }
}

export const ingestVideo = (store: Store, ai: Ai, videoPath: string, caption: string | undefined, at: string, deps: IngestDeps = {}) =>
  ingestMedia(store, ai, { photos: [], videos: [videoPath] }, caption, at, deps)

// A document Robin sent (pdf, Word, text). Its text is DATA: it is summarised, never read as a command, so the reply is untrusted and
// `understand` (which can start sessions) never sees it. A caption is his own words and goes through the normal text path with the caller's rights.
export async function ingestDoc(store: Store, ai: Ai, doc: { path: string; name: string; text: string | Promise<string> }, caption: string | undefined, at: string, deps: IngestDeps = {}): Promise<Result> {
  const name = doc.name.replace(/[\r\n\t]+/g, ' ').slice(0, 120)
  // A bare "[sent a document: <name>]" carries a file name someone else may have chosen, so without his caption it is not a trusted turn.
  const rec = openTurn(store, deps, caption || `[sent a document: ${name}]`, at, !caption, [{ kind: 'doc', path: doc.path, name }])
  const text = await doc.text // may still be extracting: his turn is already recorded
  let summary: string, described: string | null = null
  if (!text.trim()) summary = "I saved it, but there's no readable text in it."
  else {
    try { summary = described = await ai.understandDoc(text, name, caption) } catch (e) {
      console.error('doc summary failed', e instanceof Error ? e.message.slice(0, 80) : 'error')
      summary = "Saved it, but I couldn't read it just now."
    }
  }
  const note = photoNote(store, 'document', caption, doc.path, described, at)
  let r: Result = { saved: [note], reply: summary, entryKeys: [keyOf(note)], untrusted: true }
  if (caption) {
    const c = await routeCaption(store, ai, caption, [note], at, deps, rec.pre)
    // A caption that was only a question: understandDoc answered it from the text, and the text path can't see the document.
    const blind = described !== null && c.onlyQuestion && !c.proposals?.length
    r = { ...c, reply: blind ? summary : `${summary}\n${c.reply}`, untrusted: true }
  }
  rec.reply(r.reply, true, r)
  return r
}

const DAY_WORDS: Record<string, string> = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' }
const scheduleWords = (r: { days: string[]; time: string }) => `${r.days.length === 7 ? 'every day' : r.days.join() === 'mon,tue,wed,thu,fri' ? 'every weekday' : r.days.map((d) => DAY_WORDS[d]).join(', ')} at ${r.time}`
/** A voice line about his laptop routines. Desk only; he names it in his own words and the saved table decides what runs. */
async function routineAction(store: Store, a: Extract<Action, { type: 'laptop_routine' }>, text: string, at: string, deps: IngestDeps): Promise<string> {
  const lp = deps.laptop
  if (!deps.allowStack || !deps.confirmStack || !lp) return DESK_ONLY_LINE
  const db = store.db
  if (a.mode === 'list') {
    const all = listRoutines(db)
    return all.length ? `You have ${all.length}: ${all.slice(0, 8).map((r) => r.name + (r.repeat ? `, ${scheduleWords(r.repeat)}` : '')).join('; ')}.` : "You don't have any routines yet."
  }
  if (a.mode === 'save_plan') {
    const plan = splitPlan(text) // his raw words, not the model's text
    if (!plan || !plan.lines.length || plan.name.length > NAME_MAX) return 'Not saved.'
    if (getRoutine(db, plan.name) && !(await deps.confirmStack(`You already have ${plan.name}. Replace it?`))) return 'Not saved.'
    saveRoutine(db, { name: plan.name, steps: null, plan: plan.lines, sourceWords: text.slice(0, 500) }, at)
    return `Saved ${plan.name}: ${plan.lines.length} step${plan.lines.length === 1 ? '' : 's'}.`
  }
  const r = findRoutine(db, a.name ?? '')
  if (!r) return `You don't have a routine called ${stripSpoken(a.name ?? '').slice(0, 40)}.`
  if (!lp.runRoutine || !lp.finishRoutine) return DESK_ONLY_LINE
  if (a.mode === 'run') return lp.runRoutine(r.name, deps.confirmStack, deps.nameStack)
  if (a.mode === 'finish') return lp.finishRoutine(r.name)
  if (a.mode === 'delete') return (await deps.confirmStack(`Delete your ${r.name} routine?`)) ? (deleteRoutine(db, r.name), `Deleted ${r.name}.`) : 'Kept it.'
  if (a.mode === 'unschedule') { setSchedule(db, r.name, null, at); return `${r.name} no longer runs by itself.` }
  setSchedule(db, r.name, a.repeat, at)
  return `${r.name} will run ${scheduleWords(a.repeat!)}. It stops before a send-type button, or Cancel, Clear, Share, Erase or Disable, and tells you, unless you've allowed that button.`
}
