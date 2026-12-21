import type { DatabaseSync } from 'node:sqlite'
import type { Lane, LogEntry, Side, Task } from './types.js'
import { awardXp, localDay, revokeTaskXp } from './day.js'
import type { VoiceMood } from './voiceMood.js'

type Row = Record<string, any>
export type MoodLine = { id: number; mood: VoiceMood; text: string; at: string; rating: 'up' | 'down' | null }

const toTask = (r: Row): Task => ({
  id: r.id, title: r.title, side: r.side, lane: r.lane, status: r.status,
  estMinutes: r.est_minutes, firstStep: r.first_step, createdAt: r.created_at, doneAt: r.done_at,
  pinnedDay: r.pinned_day, parentId: r.parent_id, important: r.important === 1,
})

const toLog = (r: Row): LogEntry => ({
  id: r.id, kind: r.kind, side: r.side, name: r.name, value: r.value, unit: r.unit,
  kcal: r.kcal, alcoholUnits: r.alcohol_units ?? null, proteinG: r.protein_g, carbsG: r.carbs_g, fatG: r.fat_g,
  photoPath: r.photo_path, raw: r.raw, at: r.at,
})

export const MAX_PINNED = 3
export class PinLimit extends Error {
  constructor() {
    super('Already 3 pinned today — unpin one first')
  }
}

export function createStore(db: DatabaseSync) {
  const getTask = (id: number) => toTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id)!)

  return {
    db,

    addMoodLine(mood: VoiceMood, text: string, at: string): MoodLine {
      const r = db.prepare('INSERT INTO mood_lines (mood, text, at) VALUES (?, ?, ?)').run(mood, text, at)
      return { id: Number(r.lastInsertRowid), mood, text, at, rating: null }
    },

    moodLines(limit: number): MoodLine[] {
      return (db.prepare('SELECT id, mood, text, at, rating FROM mood_lines ORDER BY at DESC, id DESC LIMIT ?').all(limit) as Row[])
        .map((r) => ({ id: r.id, mood: r.mood, text: r.text, at: r.at, rating: r.rating ?? null }))
    },

    rateMoodLine(id: number, rating: 'up' | 'down' | null): boolean {
      return db.prepare('UPDATE mood_lines SET rating = ? WHERE id = ?').run(rating, id).changes > 0
    },

    moodExtras(mood: VoiceMood, nowIso: string): { liked: string[]; banned: string[]; recent: string[] } {
      if (mood === 'normal') return { liked: [], banned: [], recent: [] }
      const since = new Date(Date.parse(nowIso) - 60 * 60_000).toISOString()
      const rated = (r: 'up' | 'down') => (db.prepare('SELECT text FROM mood_lines WHERE mood = ? AND rating = ? ORDER BY at DESC, id DESC LIMIT 30').all(mood, r) as Row[]).map((x) => x.text as string)
      const recent = db.prepare('SELECT text FROM mood_lines WHERE mood = ? AND at >= ? AND at <= ? ORDER BY at DESC, id DESC LIMIT 8').all(mood, since, nowIso) as Row[]
      return { liked: rated('up'), banned: rated('down'), recent: recent.map((x) => x.text as string) }
    },

    addTask(t: Omit<Task, 'id' | 'status' | 'createdAt' | 'doneAt' | 'pinnedDay' | 'parentId' | 'important'> & { parentId?: number | null; important?: boolean; chaseDay?: string | null }): Task {
      const r = db.prepare(
        'INSERT INTO tasks (title, side, lane, est_minutes, first_step, created_at, parent_id, important, chase_day) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(t.title, t.side, t.lane, t.estMinutes, t.firstStep, new Date().toISOString(), t.parentId ?? null, t.important ? 1 : 0, t.chaseDay ?? null)
      return getTask(Number(r.lastInsertRowid))
    },

    completeTask(id: number): Task {
      // Finishing a broken-down task finishes its open steps too (they were the same work).
      db.prepare("UPDATE tasks SET status = 'done', done_at = ? WHERE id = ? OR (parent_id = ? AND status = 'open')").run(new Date().toISOString(), id, id)
      return getTask(id)
    },

    // Completes a task (+10 XP). Finishing a step's last open sibling completes the parent too, once.
    finishTask(id: number): Task {
      const done = this.completeTask(id)
      awardXp(db, 'task', done.doneAt!, String(id))
      const parent = done.parentId === null ? null : getTask(done.parentId)
      if (parent && parent.status === 'open' && !this.hasOpenChildren(parent.id)) this.finishTask(parent.id)
      return done
    },

    // Undo of finishTask: any XP the task holds goes back, and a done parent reopens too (open steps can't sit under it).
    reopenTask(id: number): Task {
      db.prepare("UPDATE tasks SET status = 'open', done_at = NULL WHERE id = ?").run(id)
      const pinned = getTask(id).pinnedDay
      if (pinned && this.pinnedOn(pinned).length > MAX_PINNED) db.prepare('UPDATE tasks SET pinned_day = NULL WHERE id = ?').run(id) // others took its place while it was done
      revokeTaskXp(db, id, new Date().toISOString())
      const task = getTask(id)
      const parent = task.parentId === null ? null : getTask(task.parentId)
      if (parent && parent.status === 'done') this.reopenTask(parent.id)
      return task
    },

    hasOpenChildren(id: number): boolean {
      return !!db.prepare("SELECT 1 FROM tasks WHERE parent_id = ? AND status = 'open'").get(id)
    },

    // Dropping a task drops its open steps too.
    dropTask(id: number): void {
      db.prepare("UPDATE tasks SET status = 'dropped' WHERE id = ? OR (parent_id = ? AND status = 'open')").run(id, id)
    },

    // Open tasks to act on: a task that was broken into open steps is hidden behind them.
    listActive(side?: Side): Task[] {
      return this.listTasks(side, 'open').filter((t) => !this.hasOpenChildren(t.id))
    },

    pinnedOn(day: string): Task[] {
      return this.listTasks(undefined, 'open').filter((t) => t.pinnedDay === day)
    },

    // At most 3 per day; a 4th is refused, never swaps one out.
    pin(id: number, day: string): Task {
      if (getTask(id).pinnedDay !== day && this.pinnedOn(day).length >= MAX_PINNED) throw new PinLimit()
      db.prepare('UPDATE tasks SET pinned_day = ? WHERE id = ?').run(day, id)
      return getTask(id)
    },

    unpin(id: number): Task {
      db.prepare('UPDATE tasks SET pinned_day = NULL WHERE id = ?').run(id)
      return getTask(id)
    },

    setImportant(id: number, important: boolean): Task {
      db.prepare('UPDATE tasks SET important = ? WHERE id = ?').run(important ? 1 : 0, id)
      return getTask(id)
    },

    moveTask(id: number, side: Side, lane: Lane): void {
      db.prepare('UPDATE tasks SET side = ?, lane = ? WHERE id = ? OR parent_id = ?').run(side, lane, id, id) // steps follow their parent
    },

    updateTask(id: number, f: { title?: string; estMinutes?: number | null; firstStep?: string | null }): Task {
      const cur = getTask(id)
      db.prepare('UPDATE tasks SET title = ?, est_minutes = ?, first_step = ? WHERE id = ?').run(
        f.title ?? cur.title, f.estMinutes === undefined ? cur.estMinutes : f.estMinutes, f.firstStep === undefined ? cur.firstStep : f.firstStep, id)
      return getTask(id)
    },

    updateLog(id: number, f: { name?: string; value?: number | null; unit?: string | null; kcal?: number | null; proteinG?: number | null; at?: string }): LogEntry {
      const cur = toLog(db.prepare('SELECT * FROM logs WHERE id = ?').get(id)!)
      const pick = <T,>(v: T | undefined, d: T) => (v === undefined ? d : v)
      db.prepare('UPDATE logs SET name = ?, value = ?, unit = ?, kcal = ?, protein_g = ?, at = ? WHERE id = ?').run(
        pick(f.name, cur.name), pick(f.value, cur.value), pick(f.unit, cur.unit), pick(f.kcal, cur.kcal), pick(f.proteinG, cur.proteinG), pick(f.at, cur.at), id)
      if (f.name !== undefined && f.name !== cur.name) db.prepare('UPDATE logs SET veg_portions = NULL, oily_fish = NULL WHERE id = ?').run(id) // renamed: "chicken" to "salmon" makes the old tags wrong
      return toLog(db.prepare('SELECT * FROM logs WHERE id = ?').get(id)!)
    },

    deleteLog(id: number): void {
      db.prepare('DELETE FROM logs WHERE id = ?').run(id)
    },

    // An undone log stays as a note; its nutrition no longer counts.
    demoteLog(id: number): void {
      db.prepare("UPDATE logs SET demoted_from = kind, kind = 'note', kcal = NULL, protein_g = NULL, carbs_g = NULL, fat_g = NULL WHERE id = ? AND kind != 'note'").run(id)
    },

    listTasks(side?: Side, status?: Task['status']): Task[] {
      const rows = db.prepare(
        'SELECT * FROM tasks WHERE (? IS NULL OR side = ?) AND (? IS NULL OR status = ?) ORDER BY important DESC, id',
      ).all(side ?? null, side ?? null, status ?? null, status ?? null)
      return rows.map(toTask)
    },

    addLog(l: Omit<LogEntry, 'id'> & { vegPortions?: number | null; oilyFish?: boolean | null; fibreG?: number | null; grams?: number | null; isDrink?: boolean | null }): LogEntry {
      const r = db.prepare(
        `INSERT INTO logs (kind, side, name, value, unit, kcal, protein_g, carbs_g, fat_g, alcohol_units, veg_portions, oily_fish, fibre_g, grams, is_drink, photo_path, raw, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(l.kind, l.side, l.name, l.value, l.unit, l.kcal, l.proteinG, l.carbsG, l.fatG, l.alcoholUnits ?? null, l.vegPortions ?? null, l.oilyFish == null ? null : l.oilyFish ? 1 : 0, l.fibreG ?? null, l.grams ?? null, l.isDrink ? 1 : null, l.photoPath, l.raw, l.at)
      return { ...l, alcoholUnits: l.alcoholUnits ?? null, id: Number(r.lastInsertRowid) }
    },

    getLog(id: number): LogEntry | undefined {
      const r = db.prepare('SELECT * FROM logs WHERE id = ?').get(id) as Row | undefined
      return r ? toLog(r) : undefined
    },

    // day = YYYY-MM-DD in Europe/London
    logsOn(day: string): LogEntry[] {
      return db.prepare('SELECT * FROM logs ORDER BY id').all()
        .map(toLog)
        .filter((l) => localDay(l.at) === day)
    },

    addCapture(raw: string, at: string): number {
      return Number(db.prepare('INSERT INTO captures (raw, at) VALUES (?, ?)').run(raw, at).lastInsertRowid)
    },

    setCaptureStatus(id: number, status: 'done' | 'failed'): void {
      db.prepare('UPDATE captures SET status = ? WHERE id = ?').run(status, id)
    },

    // Hub reply (Telegram message id) -> entries it created, so a reply to it survives restarts.
    saveReply(messageId: number, keys: string[]): void {
      if (!messageId) return // a reply made for the app (capture mode) has no Telegram message
      db.prepare('INSERT OR REPLACE INTO hub_replies (telegram_message_id, entry_keys) VALUES (?, ?)').run(messageId, JSON.stringify(keys))
    },

    replyKeys(messageId: number): string[] {
      const r = db.prepare('SELECT entry_keys FROM hub_replies WHERE telegram_message_id = ?').get(messageId) as Row | undefined
      return r ? JSON.parse(r.entry_keys) : []
    },

    getSetting(key: string, fallback: string): string {
      const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as Row | undefined
      return r ? r.value : fallback
    },

    setSetting(key: string, value: string): void {
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
    },
  }
}

export type Store = ReturnType<typeof createStore>
