import type { Task } from './types'

// The ImportantCard's rows: open important tasks, oldest first. Empty = the card is not shown.
export const importantTasks = (tasks: Task[]): Task[] => tasks.filter((t) => t.important && t.status === 'open').sort((a, b) => a.id - b.id)
