import type { Block, LogEntry, ReminderItem, Task, Today } from './types'

export interface Actions {
  startBlock(lane: 'client' | 'own', taskId?: number): void
  stopBlock(id: number, completed: boolean): void
  toggleTask(t: Task, checkEl: HTMLElement): void
  dropTask(t: Task): void
  moveTask(t: Task): void
  pinTask(t: Task): void
  importantTask(t: Task): void
  breakTask(t: Task): void
  removeLog(l: LogEntry): void
  dropReminder(r: ReminderItem): void
  backToWork(): void
  reload(): Promise<void>
  edit(e: EditTarget): void
}

export type EditTarget = { kind: 'task'; task: Task } | { kind: 'log'; log: LogEntry } | { kind: 'reminder'; reminder: ReminderItem }

// A block that just finished while the app was open: 'pop' shows the pill over the clock, then 'break'.
export interface Ended { block: Block; endAt: number; phase: 'pop' | 'break' }

export interface ScreenProps {
  today: Today
  running: Block | null
  ended: Ended | null
  focusMin: number
  breakMin: number
  doneIds: Set<number>
  features?: string[] // the parts of Hub that are on; absent = all on
  act: Actions
}

// The lane furthest behind its target that has an open task; else the furthest-behind lane with no task.
// What the idle clock is set to. A picked task that got ticked or moved falls back to the top task in its lane.
export function idleTarget(t: Today, pick: { lane: 'client' | 'own'; taskId: number | null } | null): { lane: 'client' | 'own'; task: Task | null } {
  const auto = nextUp(t)
  const lane = pick?.lane ?? auto.lane
  const task = (pick && t.tasks.find((k) => k.id === pick.taskId && (k.lane === lane || k.lane === null)))
    ?? (lane === auto.lane ? auto.task : t.tasks.find((k) => k.lane === lane) ?? null)
  return { lane, task }
}

export function nextUp(t: Today): { lane: 'client' | 'own'; task: Task | null } {
  const on = (['client', 'own'] as const).filter((l) => t.targets[l] > 0) // an off lane (target 0) is never picked
  const behind = on.slice().sort((a, b) => t.lanes[a] / t.targets[a] - t.lanes[b] / t.targets[b])
  // An open important task wins over lane balance (oldest first), unless its lane is off.
  const important = t.tasks.filter((x) => x.important && (x.lane === null || on.includes(x.lane))).sort((a, b) => a.id - b.id)[0]
  if (important) return { lane: important.lane ?? behind[0], task: important }
  for (const lane of behind) {
    const task = t.tasks.find((x) => x.lane === lane && x.pinned) ?? t.tasks.find((x) => x.lane === lane)
    if (task) return { lane, task }
  }
  return { lane: behind[0], task: t.tasks.find((x) => x.lane === null && x.pinned) ?? t.tasks.find((x) => x.lane === null) ?? null }
}

export const workDone = (t: ScreenProps['today']) => t.lanes.client >= t.targets.client && t.lanes.own >= t.targets.own // a 0 target is off, so always met
