import type { DatabaseSync } from 'node:sqlite'
import { awardXp, laneMinutes, laneTargets, localDay } from './day.js'
import { createStore } from './store.js'
import type { Announce } from './announce.js'
import type { Block, Lane, Side, Task } from './types.js'

export class BlockRunning extends Error {
  constructor() {
    super('A block is already running')
  }
}

export class FunExhausted extends Error {
  constructor() {
    super('No fun minutes left today')
  }
}

type Row = Record<string, any>

const toBlock = (r: Row): Block => ({
  id: r.id, taskId: r.task_id, side: r.side, lane: r.lane, plannedMin: r.planned_min,
  startedAt: r.started_at, endedAt: r.ended_at, completed: r.completed === 1, notified: r.notified === 1,
})

const getBlock = (db: DatabaseSync, id: number): Block | null => {
  const r = db.prepare('SELECT * FROM blocks WHERE id = ?').get(id)
  return r ? toBlock(r) : null
}

const minutesBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 60_000

export function runningBlock(db: DatabaseSync): Block | null {
  const r = db.prepare('SELECT * FROM blocks WHERE ended_at IS NULL ORDER BY id DESC LIMIT 1').get()
  return r ? toBlock(r) : null
}

// Why a block can't start on this task / side / lane (a message), or null when it can. The block's
// minutes go to its lane, so its task must be open and on that side and lane.
export function startError(db: DatabaseSync, o: { taskId?: number | null; side: Side; lane: Lane }): string | null {
  if (o.lane === 'fun' && o.side !== 'life') return 'fun is only on the life side'
  if (o.side === 'life' && o.lane != null && o.lane !== 'fun') return 'a life block has no lane'
  if (o.taskId != null) {
    const t = createStore(db).listTasks().find((x) => x.id === o.taskId)
    if (!t || t.status !== 'open' || t.side !== o.side || (t.lane != null && t.lane !== o.lane)) return 'task is not an open task on that side and lane'
  }
  return null
}

// The work lane furthest behind its daily target that has an open task; else the furthest-behind lane with a lane-less task or none.
// Same rule as the app's nextUp.
export function nextUp(db: DatabaseSync, day: string): { lane: 'client' | 'own'; task: Task | null } {
  const mins = laneMinutes(db, day)
  const store = createStore(db)
  const tasks = store.listActive('work')
  const pinned = tasks.filter((t) => t.pinnedDay === day)
  const targets = laneTargets(db)
  const on = (['client', 'own'] as const).filter((l) => targets[l] > 0) // an off lane (target 0) is never picked
  const behind = on.slice().sort((a, b) => mins[a] / targets[a] - mins[b] / targets[b])
  // An open important task wins over lane balance (oldest first; listActive puts them first), unless its lane is off.
  const important = tasks.find((t) => t.important && (t.lane === null || on.includes(t.lane as 'client' | 'own')))
  if (important) return { lane: (important.lane as 'client' | 'own' | null) ?? behind[0], task: important }
  for (const lane of behind) {
    const task = pinned.find((x) => x.lane === lane) ?? tasks.find((x) => x.lane === lane)
    if (task) return { lane, task }
  }
  return { lane: behind[0], task: pinned.find((x) => x.lane === null) ?? tasks.find((x) => x.lane === null) ?? null }
}

export function startBlock(db: DatabaseSync, o: { taskId?: number; side: Side; lane: Lane }, at: string): Block {
  endExpired(db, at)
  if (runningBlock(db)) throw new BlockRunning()
  const plannedMin = Number(createStore(db).getSetting('focus_min', '20'))
  const r = db.prepare(
    'INSERT INTO blocks (task_id, side, lane, planned_min, started_at) VALUES (?, ?, ?, ?, ?)',
  ).run(o.taskId ?? null, o.side, o.lane, plannedMin, at)
  return getBlock(db, Number(r.lastInsertRowid))!
}

// Time he already spent and didn't time: a finished block ending at `at`. Touches no running block, awards no XP.
// notified = 1 so the tick sends no break message for it.
export function logPastBlock(db: DatabaseSync, o: { side: Side; lane: Lane | null; minutes: number }, at: string): Block {
  if (!Number.isInteger(o.minutes) || o.minutes < 1 || o.minutes > 600) throw new Error('minutes must be a whole number, 1-600')
  const start = new Date(Date.parse(at) - o.minutes * 60_000).toISOString()
  const r = db.prepare(
    'INSERT INTO blocks (task_id, side, lane, planned_min, started_at, ended_at, completed, notified) VALUES (NULL, ?, ?, ?, ?, ?, 1, 1)',
  ).run(o.side, o.lane, o.minutes, start, at)
  return getBlock(db, Number(r.lastInsertRowid))!
}

// A manual stop means Robin is looking at the app, so no break message is owed (notified = 1).
export function stopBlock(db: DatabaseSync, id: number, at: string, completed: boolean): Block {
  const b = getBlock(db, id)!
  // "Done early" counts its elapsed minutes (laneMinutes caps at the plan) but only a full block earns XP.
  const full = completed && minutesBetween(b.startedAt, at) >= b.plannedMin - 1
  // Only the stop that actually ends the block awards XP (two racing stops must not both pay).
  const r = db.prepare('UPDATE blocks SET ended_at = ?, completed = ?, notified = 1 WHERE id = ? AND ended_at IS NULL').run(at, completed ? 1 : 0, id)
  if (full && r.changes === 1 && b.lane !== 'fun') awardXp(db, 'block', at, undefined, b.plannedMin)
  return getBlock(db, id)!
}

const funAllowance = (db: DatabaseSync): number => Number(createStore(db).getSetting('fun_min_day', '60'))

// Fun minutes used on a London day: ended blocks (laneMinutes, capped at plan) plus a running one's elapsed time, also capped.
export function funUsed(db: DatabaseSync, day: string, nowIso: string): number {
  const run = runningBlock(db)
  const live = run && run.lane === 'fun' && localDay(run.startedAt) === day
    ? Math.min(run.plannedMin, Math.max(0, Math.round(minutesBetween(run.startedAt, nowIso))))
    : 0
  return laneMinutes(db, day).fun + live
}

export const funLeft = (db: DatabaseSync, day: string, nowIso: string): number => Math.max(0, funAllowance(db) - funUsed(db, day, nowIso))

// A life block on the fun lane, planned at min(minutes, what is left of today's allowance).
export function startFun(db: DatabaseSync, minutes: number, at: string): Block {
  endExpired(db, at)
  if (runningBlock(db)) throw new BlockRunning()
  const left = funLeft(db, localDay(at), at)
  if (left < 1) throw new FunExhausted()
  const r = db.prepare(
    "INSERT INTO blocks (task_id, side, lane, planned_min, started_at) VALUES (NULL, 'life', 'fun', ?, ?)",
  ).run(Math.min(minutes, left), at)
  return getBlock(db, Number(r.lastInsertRowid))!
}

export function breakItem(db: DatabaseSync): Task | null {
  return createStore(db).listTasks('life', 'open')[0] ?? null
}

// Ends every block past its planned length, then sends the break message for each block
// still un-notified. notified is set only after notify resolves, so a failed send is retried
// on the next tick and a restart never sends twice. shortcut: a send that succeeds but whose
// response is lost is sent again (at-least-once); a duplicate break ping beats a missed one.
// Closes blocks past their planned length. Also run before a start, so a Start tapped between
// the clock hitting zero and the next tick isn't refused by a block that is really over.
export function endExpired(db: DatabaseSync, now: string): void {
  const running = db.prepare('SELECT * FROM blocks WHERE ended_at IS NULL').all().map(toBlock)
  for (const b of running) {
    const endsAt = new Date(Date.parse(b.startedAt) + b.plannedMin * 60_000).toISOString()
    if (endsAt > now) continue
    db.prepare('UPDATE blocks SET ended_at = ?, completed = 1 WHERE id = ?').run(endsAt, b.id)
    if (b.lane !== 'fun') awardXp(db, 'block', endsAt, undefined, b.plannedMin)
  }
}

export async function tick(db: DatabaseSync, now: string, notify: (b: Block, text: string, keys?: { text: string; data: string }[]) => Promise<void>): Promise<void> {
  endExpired(db, now)

  const breakMin = createStore(db).getSetting('break_min', '5')
  const pending = db.prepare('SELECT * FROM blocks WHERE completed = 1 AND notified = 0 AND ended_at IS NOT NULL').all().map(toBlock)
  // A failed send stays pending (retried next tick) without holding up the rest; the first error is rethrown.
  let failure: unknown = null
  for (const b of pending) {
    let text: string
    let keys: { text: string; data: string }[] | undefined
    if (b.lane === 'fun') {
      const left = funLeft(db, localDay(now), now)
      text = left >= 1 ? `Fun time's up. ${left} min fun left today.` : "That's today's fun used — enjoy the rest of the evening."
      keys = [...(left >= 1 ? [{ text: '+10 min', data: `f+:${b.id}` }] : []), { text: 'Done', data: `f-:${b.id}` }]
    } else {
      const item = breakItem(db)
      text = `Block done — ${breakMin} min break.${item ? ` Here's one thing from Life: ${item.title}` : ''}`
    }
    try {
      await notify(b, text, keys)
      db.prepare('UPDATE blocks SET notified = 1 WHERE id = ?').run(b.id)
    } catch (e) { failure ??= e }
  }
  if (failure) throw failure
}

// The tick notify callback: send the break message with Lily's spoken alert. With Telegram off the send waits for the alert,
// so a slow speak/TTS/ntfy holds this tick (bounded by their timeouts) and a refusal keeps the block pending.
export function breakNotifier(
  db: DatabaseSync, now: string,
  send: (text: string, keys?: { text: string; data: string }[], alert?: (text: string) => Promise<unknown>) => Promise<unknown>,
  announce?: Announce,
): (b: Block, text: string, keys?: { text: string; data: string }[]) => Promise<void> {
  return async (_b, text, keys) => {
    await send(text, keys, announce && (() => {
      const m = laneMinutes(db, localDay(now))
      const t = laneTargets(db)
      return announce({ heard: '', reply: `${text} Today: Client ${m.client}/${t.client}, Own ${m.own}/${t.own}.`, nowIso: now })
    }))
  }
}
