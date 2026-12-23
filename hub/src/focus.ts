import type { Ai, Step } from './ai.js'
import { nextUp } from './blocks.js'
import { morningToCome, nightReady } from './morning.js'
import { localDay } from './day.js'
import { dayShape, nightSummary } from './night.js'
import { londonToUtc, isTime, nextDue, type Day } from './reminders.js'
import type { Store } from './store.js'
import { PinLimit } from './store.js'
import type { Task } from './types.js'

const WEEKDAYS: Day[] = ['mon', 'tue', 'wed', 'thu', 'fri']
export const PIN_FULL = 'Already 3 pinned today — unpin one first'
export const BREAKDOWN_FAILED = "Couldn't break that down right now."
export const APP_URL = process.env.APP_URL || `http://127.0.0.1:${process.env.HUB_PORT ?? 8790}/`

// When a message due at `time` goes out on London `day` (ISO UTC), or null on a day not in `days` (Mon-Fri by default). DST-safe via nextDue.
export function dueOn(day: string, time: string, days: Day[] = WEEKDAYS): string | null {
  const before = new Date(Date.parse(londonToUtc(day, '00:00')) - 1).toISOString()
  const at = nextDue({ days, time }, before)
  return localDay(at) === day ? at : null
}

const timeSetting = (store: Store, key: string, fallback: string) => {
  const v = store.getSetting(key, fallback)
  return isTime(v) ? v : fallback
}

// ---- Pick 3 ----

// Open work tasks to choose from: client first, then own, then lane-less; oldest first; steps' parents are hidden.
export function pickCandidates(store: Store): Task[] {
  const rank = (t: Task) => (t.lane === 'client' ? 0 : t.lane === 'own' ? 1 : 2)
  return store.listActive('work').sort((a, b) => rank(a) - rank(b) || a.id - b.id).slice(0, 9)
}

export const PICK_MARKER = 'pick3'

type Pick = { text: string; keys: string[] }
export type PickMessage = Pick & { attempt: () => void; commit: (messageId: number) => void }

function buildPick(store: Store, day: string): Pick | null {
  const tasks = pickCandidates(store)
  if (store.pinnedOn(day).length >= 3 || !tasks.length) return null
  const shape = dayShape(nightSummary(store.db, day))
  const head = shape ? `${shape}\n` : ''
  // One task is not a choice: no Pick, just the top task.
  if (tasks.length === 1) return { text: `${head}Top task today: ${tasks[0].title}`, keys: [] }
  const n = Math.min(3, tasks.length) // "Pick 2" with two to choose from; the numbers-only reply accepts 1 to 3
  const ask = n === 3 ? 'Reply with three numbers, e.g. 1 3 4' : 'Reply with the numbers'
  return { text: `${head}Pick ${n} for today:\n${tasks.map((t, i) => `${i + 1}. ${t.title}`).join('\n')}\n${ask}`, keys: [...tasks.map((t) => `task_${t.id}`), PICK_MARKER] }
}

// Today's Pick, or null when there is none to send. Nothing is written until attempt() (just before a send) and commit() (after it).
export function pickMessage(store: Store, nowIso: string): PickMessage | null {
  const day = localDay(nowIso)
  if (!dueOn(day, timeSetting(store, 'pick_time', '08:30')) || store.getSetting('pick_sent_day', '') === day) return null
  if (store.pinnedOn(day).length >= 3) return null // already picked: a list stored before a failed send is not asked again
  // Built once a day: a retry sends the same list.
  let p: (Pick & { day: string }) | null = null
  try { p = JSON.parse(store.getSetting('morning_pick', 'null')) } catch { /* rebuilt */ }
  const pick = p?.day === day ? { text: p.text, keys: p.keys } : buildPick(store, day)
  if (!pick) return null
  return {
    ...pick,
    attempt: () => {
      store.setSetting('morning_pick', JSON.stringify({ day, ...pick }))
      if (pick.keys.length) store.setSetting('pick_list', JSON.stringify({ day, keys: pick.keys })) // the app's chat has no reply-to: its numbers answer today's list
    },
    commit: (messageId) => {
      if (pick.keys.length) store.saveReply(messageId, pick.keys)
      store.setSetting('pick_sent_day', day)
    },
  }
}

// The Pick on its own, once per day at pick_time: only when no morning message can carry it. A day with nothing to pick is spent too.
export async function sendPick(store: Store, nowIso: string, send: (text: string) => Promise<number>): Promise<void> {
  const day = localDay(nowIso)
  const due = dueOn(day, timeSetting(store, 'pick_time', '08:30'))
  if (!due || due > nowIso || store.getSetting('pick_sent_day', '') === day || morningToCome(store, nowIso) || !nightReady(store, nowIso)) return
  const pick = pickMessage(store, nowIso)
  if (!pick) { store.setSetting('pick_sent_day', day); return }
  pick.attempt()
  pick.commit(await send(pick.text))
}

const NUMBERS = /^\s*\d(\s*[ ,]\s*\d){0,2}\s*$/

// A numbers-only reply to the Pick 3 message pins those tasks. Null when the reply isn't one (the caller falls through to Claude).
export function pickReply(store: Store, replyKeys: string[], text: string, nowIso: string): string | null {
  if (!replyKeys.includes(PICK_MARKER) || !NUMBERS.test(text)) return null
  const day = localDay(nowIso)
  const nums = [...new Set(text.match(/\d/g)!.map(Number))]
  const keys = replyKeys.filter((k) => k !== PICK_MARKER)
  const chosen: Task[] = []
  for (const n of nums) {
    const t = store.listTasks().find((x) => `task_${x.id}` === keys[n - 1])
    if (!t || t.status !== 'open') return `There's no number ${n} on that list.`
    chosen.push(t)
  }
  try {
    for (const t of chosen) store.pin(t.id, day)
  } catch (e) {
    if (!(e instanceof PinLimit)) throw e
    for (const t of chosen) if (t.pinnedDay !== day) store.unpin(t.id) // a refused pick pins nothing
    return PIN_FULL
  }
  return `Today: ${chosen.map((t) => t.title).join(', ')}`
}

// The same reply typed in the app's chat. Null when it isn't numbers or there's no open list from today. Used once it pins.
export function pickFromChat(store: Store, text: string, nowIso: string): string | null {
  let list: { day: string; keys: string[] } | null = null
  try { list = JSON.parse(store.getSetting('pick_list', 'null')) } catch { return null }
  if (list?.day !== localDay(nowIso)) return null
  const r = pickReply(store, list.keys, text, nowIso)
  if (r?.startsWith('Today: ')) store.setSetting('pick_list', 'null')
  return r
}

// ---- Break a task into 20-minute steps ----

export class CantBreakDown extends Error {}

// Asks Claude for 3-5 steps and creates them as child tasks. Throws CantBreakDown (nothing created) on any failure.
export async function breakDown(store: Store, ai: Ai, taskId: number): Promise<Task[]> {
  const task = store.listTasks().find((t) => t.id === taskId)
  if (!task || task.status !== 'open' || task.parentId !== null || store.hasOpenChildren(task.id)) throw new CantBreakDown(BREAKDOWN_FAILED)
  let steps: Step[]
  try {
    steps = (await ai.breakdown(task.title, task.firstStep)).steps
  } catch {
    throw new CantBreakDown(BREAKDOWN_FAILED)
  }
  if (steps.length < 3 || steps.length > 5 || steps.some((s) => !s.title.trim() || !s.firstStep.trim())) throw new CantBreakDown(BREAKDOWN_FAILED)
  // Re-check after the await: a second tap may have broken it down (or it was done/moved) meanwhile.
  const now = store.listTasks().find((t) => t.id === taskId)
  if (!now || now.status !== 'open' || store.hasOpenChildren(taskId)) throw new CantBreakDown(BREAKDOWN_FAILED)
  const children = steps.map((s) => store.addTask({ title: s.title, side: now.side, lane: now.lane, estMinutes: 20, firstStep: s.firstStep, parentId: taskId, important: now.important }))
  // A pinned parent hides behind its steps, so its pin moves to the first step (the pin count stays the same).
  if (now.pinnedDay) { store.unpin(taskId); store.pin(children[0].id, now.pinnedDay) }
  return children
}

export const breakdownReply = (title: string, children: Task[]) =>
  `Broke "${title}" into steps:\n${children.map((t, i) => `${i + 1}. ${t.title} — first: ${t.firstStep}`).join('\n')}`

// ---- Nothing-started nudge ----

type NudgeEntry = { day: string; startedWithin30: boolean }
const PAUSE_MS = 7 * 86_400_000
const BACKOFF = 3

const blockStartedBetween = (store: Store, fromIso: string, toIso: string) =>
  !!store.db.prepare("SELECT 1 FROM blocks WHERE started_at >= ? AND started_at <= ? AND (lane IS NULL OR lane != 'fun')").get(fromIso, toIso)

// "nudge on" / "nudge off". On also clears any pause and the ignored count.
export function setNudge(store: Store, on: boolean): string {
  store.setSetting('nudge', on ? 'on' : 'off')
  if (on) {
    store.setSetting('nudge_paused_until', '')
    store.setSetting('nudge_log', '[]')
  }
  return on ? 'Nudge on.' : 'Nudge off.'
}

export async function sendNudge(store: Store, nowIso: string, send: (text: string) => Promise<unknown>): Promise<void> {
  // Settle the last nudge once its 30 minutes are over, then back off after 3 ignored in a row.
  const sentAt = store.getSetting('nudge_sent_at', '')
  if (sentAt && store.getSetting('nudge_settled_at', '') !== sentAt && Date.parse(nowIso) >= Date.parse(sentAt) + 30 * 60_000) {
    const log: NudgeEntry[] = JSON.parse(store.getSetting('nudge_log', '[]'))
    log.push({ day: localDay(sentAt), startedWithin30: blockStartedBetween(store, sentAt, new Date(Date.parse(sentAt) + 30 * 60_000).toISOString()) })
    const kept = log.slice(-10)
    if (kept.length >= BACKOFF && kept.slice(-BACKOFF).every((e) => !e.startedWithin30)) {
      // Send first: if it fails nothing is saved, so the next tick settles and announces again.
      await send('Pausing the morning nudge for a week — it isn\'t helping. Reply "nudge on" to bring it back.')
      store.setSetting('nudge_paused_until', new Date(Date.parse(nowIso) + PAUSE_MS).toISOString())
      store.setSetting('nudge_log', '[]')
      store.setSetting('nudge_settled_at', sentAt)
      return
    }
    store.setSetting('nudge_log', JSON.stringify(kept))
    store.setSetting('nudge_settled_at', sentAt)
  }

  const day = localDay(nowIso)
  const due = dueOn(day, timeSetting(store, 'nudge_time', '10:30'))
  if (store.getSetting('nudge', 'on') !== 'on' || nowIso < store.getSetting('nudge_paused_until', '') || !due || due > nowIso) return
  if (store.getSetting('nudge_sent_day', '') === day) return
  const startedToday = (store.db.prepare("SELECT started_at FROM blocks WHERE lane IS NULL OR lane != 'fun'").all() as { started_at: string }[]).some((b) => localDay(b.started_at) === day)
  if (!startedToday) {
    const top = store.pinnedOn(day).find((t) => !store.hasOpenChildren(t.id)) ?? nextUp(store.db, day).task
    if (top) {
      await send(`Nothing started yet. Top task: ${top.title}. First step: ${top.firstStep ?? 'open it'}. Start: ${APP_URL}`)
      store.setSetting('nudge_sent_at', nowIso)
    }
  }
  store.setSetting('nudge_sent_day', day)
}

// One call per server tick.
export async function focusTick(store: Store, nowIso: string, send: (text: string) => Promise<number>): Promise<void> {
  await sendPick(store, nowIso, send)
  await sendNudge(store, nowIso, send)
}
