import { backfillNotes } from './brain.js'
import type { DatabaseSync } from 'node:sqlite'
import { revokeLogXp } from './day.js'

export interface Judgment {
  id: number
  source: string
  question: string
  version: number
  payload: string // exact request JSON
  answer: string // JSON incl. probabilities
  model: string
  action: string
  recordType: 'task' | 'log' | 'reminder' | 'capture' | 'item' | 'mail'
  recordId: number
  at: string
}

export type CorrectionField = 'side' | 'lane' | 'type'

type Row = Record<string, any>

export function logJudgment(db: DatabaseSync, j: Omit<Judgment, 'id'>): number {
  const r = db.prepare(
    `INSERT INTO judgments (source, question, version, payload, answer, model, action, record_type, record_id, at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(j.source, j.question, j.version, j.payload, j.answer, j.model, j.action, j.recordType, j.recordId, j.at)
  return Number(r.lastInsertRowid)
}

export function getJudgment(db: DatabaseSync, id: number): Judgment | null {
  const r = db.prepare('SELECT * FROM judgments WHERE id = ?').get(id) as Row | undefined
  return r
    ? { id: r.id, source: r.source, question: r.question, version: r.version, payload: r.payload, answer: r.answer,
        model: r.model, action: r.action, recordType: r.record_type, recordId: r.record_id, at: r.at }
    : null
}

// Applies the change to the record AND stores the correction (the label).
export function correct(db: DatabaseSync, c: { judgmentId: number; field: CorrectionField; to: string }, at: string): void {
  const j = getJudgment(db, c.judgmentId)
  if (!j) throw new Error(`no judgment ${c.judgmentId}`)
  let from: string
  if (c.field === 'type') {
    if (c.to !== 'note' || j.recordType !== 'log') throw new Error('type can only be corrected to note, on a log')
    const row = db.prepare('SELECT kind, at FROM logs WHERE id = ?').get(j.recordId) as (Row & { at: string }) | undefined
    if (!row) throw new Error(`no log ${j.recordId}`)
    if (row.kind !== 'meal') throw new Error('only a meal can be corrected to note')
    from = row.kind
    db.prepare("UPDATE logs SET kind = 'note', kcal = NULL, protein_g = NULL, carbs_g = NULL, fat_g = NULL WHERE id = ?").run(j.recordId)
    revokeLogXp(db, { id: j.recordId, kind: 'meal', at: row.at }, at) // it was never a meal, so its XP goes too
    backfillNotes(db)
  } else {
    if (j.recordType !== 'task') throw new Error(`${c.field} can only be corrected on a task`)
    const row = db.prepare('SELECT side, lane FROM tasks WHERE id = ?').get(j.recordId) as Row | undefined
    if (!row) throw new Error(`no task ${j.recordId}`)
    if (c.field === 'side') {
      if (c.to !== 'work' && c.to !== 'life') throw new Error('side must be work or life')
      from = row.side
      // A life task has no lane; one moved back to Work lands on Client (same default as the API's plain move).
      db.prepare('UPDATE tasks SET side = ?, lane = ? WHERE id = ? OR parent_id = ?').run(c.to, c.to === 'work' ? (row.lane ?? 'client') : null, j.recordId, j.recordId) // steps follow their parent
    } else {
      if (c.to !== 'client' && c.to !== 'own') throw new Error('lane must be client or own')
      from = row.lane ?? ''
      // Setting a lane means the task is work.
      db.prepare("UPDATE tasks SET side = 'work', lane = ? WHERE id = ? OR parent_id = ?").run(c.to, j.recordId, j.recordId)
    }
  }
  // Confirming the value it already had is not a correction (it would count as wrong in accuracy()).
  if (from === c.to) return
  db.prepare('INSERT INTO corrections (judgment_id, field, from_value, to_value, at) VALUES (?, ?, ?, ?, ?)')
    .run(j.id, c.field, from, c.to, at)
}

export function accuracy(db: DatabaseSync, question: string, sinceIso: string): { n: number; correct: number } {
  const r = db.prepare(
    `SELECT COUNT(*) AS n,
            SUM(CASE WHEN EXISTS (SELECT 1 FROM corrections c WHERE c.judgment_id = j.id) THEN 0 ELSE 1 END) AS ok
     FROM judgments j WHERE j.question = ? AND j.at >= ?`,
  ).get(question, sinceIso) as Row
  return { n: r.n, correct: r.ok ?? 0 }
}
