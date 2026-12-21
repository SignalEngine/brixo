import type { Action, Meal } from './ai.js'
import { awardXp } from './day.js'
import { recordEvent } from './events.js'
import { addReminder, londonToUtc, nextDue, repeatLabel, whenLabel, type Reminder } from './reminders.js'
import type { Store } from './store.js'
import type { Task } from './types.js'

const blank = { value: null, unit: null, kcal: null, proteinG: null, carbsG: null, fatG: null, alcoholUnits: null, photoPath: null }

// The one place a meal becomes a log row + XP, so a typed meal, a photo and a "Log it" proposal make the same thing.
export const mealLog = (store: Store, m: Omit<Meal, 'carbsG' | 'fatG'> & { carbsG: number | null; fatG: number | null }, raw: string, at: string, photoPath: string | null = null) => {
  const log = store.addLog({ ...blank, kind: 'meal', side: 'life', name: m.description, kcal: m.kcal, proteinG: m.proteinG, carbsG: m.carbsG, fatG: m.fatG, alcoholUnits: m.alcoholUnits ?? null, vegPortions: m.vegPortions ?? null, oilyFish: m.oilyFish ?? null, fibreG: m.fibreG ?? null, grams: m.grams ?? null, isDrink: m.isDrink ?? null, photoPath, raw, at })
  awardXp(store.db, 'meal', at, `log:${log.id}`)
  recordEvent(store.db, at, 'meal', `Logged ${m.description} (${m.kcal} kcal, ${m.proteinG} g protein)`)
  return log
}

// The one place a task / reminder action becomes rows, so typed capture and a "Do it" proposal make the same thing.
export function createTask(store: Store, a: Extract<Action, { type: 'task' }>): { task: Task; line: string } {
  const task = store.addTask({ title: a.title, side: a.side, lane: a.side === 'work' ? a.lane : null, estMinutes: a.estMinutes ?? null, firstStep: null, important: a.important === true, chaseDay: a.chaseDay ?? null })
  return { task, line: `Task: ${a.title} (${a.side === 'work' ? `work/${a.lane}` : 'life'})` }
}

export const reminderDue = (a: Extract<Action, { type: 'reminder' }>, at: string): string | null =>
  a.repeat ? nextDue(a.repeat, at) : a.at ? londonToUtc(a.at.slice(0, 10), a.at.slice(11)) : null

// null when the reminder has no usable time.
export function createReminder(store: Store, a: Extract<Action, { type: 'reminder' }>, at: string): { reminder: Reminder; line: string } | null {
  const dueAt = reminderDue(a, at)
  if (!dueAt) return null
  const reminder = addReminder(store.db, { text: a.text, side: a.side, lane: a.lane, kind: a.kind, dueAt, repeat: a.repeat, createdAt: at, belowWater: a.belowWater })
  return { reminder, line: (a.repeat ? `${repeatLabel(a.repeat)}: ${a.text}` : `Reminder: ${a.text} — ${whenLabel(dueAt)}`) + (a.belowWater ? ' (only if you are behind on water)' : '') }
}
