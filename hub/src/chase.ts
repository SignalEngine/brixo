import { addDays, localDay } from './day.js'
import { dueOn } from './focus.js'
import { DAYS } from './reminders.js'
import { guessSuffix } from './guess.js'
import type { Store } from './store.js'

export const CHASE_TIME = '17:00'
const MAX_CHASED = 3
const DROP_AFTER = 3 // the 3rd ask offers Drop

type Row = { id: number; title: string; chase_day: string | null; chase_count: number; status: string }
type Keys = { text: string; data: string }[]

// Open tasks due a chase today, oldest first. Sent once a day at 17:00 London; nothing when none match.
export async function chaseTick(store: Store, now: string, send: (text: string, keys: Keys) => Promise<unknown>): Promise<void> {
  const day = localDay(now)
  const due = dueOn(day, CHASE_TIME, DAYS)
  if (!due || due > now || store.getSetting('chase_sent_day', '') === day) return
  const rows = store.db.prepare("SELECT id, title, chase_day, chase_count, status FROM tasks WHERE status = 'open' AND chase_day IS NOT NULL AND chase_day <= ? ORDER BY chase_day, created_at, id LIMIT ?").all(day, MAX_CHASED) as Row[]
  if (!rows.length) return
  store.setSetting('chase_sent_day', day)
  const keys: Keys = []
  rows.forEach((r, i) => {
    const n = i + 1, count = r.chase_count + 1
    keys.push({ text: `Done ${n}`, data: `cd:${r.id}` }, { text: `Tomorrow ${n}`, data: `ct:${r.id}` })
    if (count >= DROP_AFTER) keys.push({ text: `Drop ${n}`, data: `cx:${r.id}` })
  })
  try {
    await send(['Did these happen?', ...rows.map((r, i) => `${i + 1}. ${r.title}`)].join('\n'), keys)
  } catch (e) {
    store.setSetting('chase_sent_day', '') // not delivered: the next tick tries again
    throw e
  }
  // Asked: move on to tomorrow so the unlisted due tasks (older chase_day) come first next time.
  for (const r of rows) store.db.prepare('UPDATE tasks SET chase_count = chase_count + 1, chase_day = ? WHERE id = ?').run(addDays(day, 1), r.id)
}

const open = (store: Store, id: number) => store.db.prepare('SELECT id, title, chase_day, chase_count, status FROM tasks WHERE id = ?').get(id) as Row | undefined

// The three buttons. Each returns the reply line; a task that is no longer open says so and changes nothing.
export function chaseAnswer(store: Store, kind: 'cd' | 'ct' | 'cx', id: number, now = new Date().toISOString()): string {
  const t = open(store, id)
  if (!t) return 'No such task.'
  if (t.status !== 'open') return `"${t.title}" is already ${t.status === 'done' ? 'done' : 'off your list'}.`
  if (kind === 'cd') {
    const done = store.finishTask(id)
    return `Done: "${done.title}" +10 XP${guessSuffix(store.db, done)}`
  }
  if (kind === 'ct') {
    store.db.prepare('UPDATE tasks SET chase_day = ? WHERE id = ?').run(addDays(localDay(now), 1), id)
    return `Tomorrow: I'll ask about "${t.title}" again.`
  }
  store.db.prepare('UPDATE tasks SET chase_day = NULL WHERE id = ?').run(id)
  return `Dropped the check-in on "${t.title}". It stays on your list.`
}
