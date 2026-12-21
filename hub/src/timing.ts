import type { DatabaseSync } from 'node:sqlite'

// Per-stage wall-clock spans of one turn. Rows hold stage names and ms only: no message text.
export type TimingPath = 'app' | 'telegram' | 'talk'
export type Timer = {
  mark(stage: string): void // ms since the previous mark (or the start)
  extra(stage: string, ms: number): void // a span measured elsewhere (e.g. the model's own time)
  end(): void // writes the rows plus `total`; safe to call twice
}

export const NO_TIMER: Timer = { mark() {}, extra() {}, end() {} }

const KEEP_MS = 14 * 86_400_000

export function startTimer(db: DatabaseSync, turnKey: string, path: TimingPath, now: () => number = Date.now): Timer {
  const start = now()
  let last = start
  let ended = false
  const spans: [string, number][] = []
  return {
    mark(stage) {
      const t = now()
      spans.push([stage, t - last])
      last = t
    },
    extra(stage, ms) {
      spans.push([stage, Math.round(ms)])
    },
    end() {
      if (ended) return
      ended = true
      const t = now()
      try {
        const at = new Date(t).toISOString()
        const ins = db.prepare('INSERT INTO turn_timing (at, turn, path, stage, ms) VALUES (?, ?, ?, ?, ?)')
        for (const [stage, ms] of [...spans, ['total', t - start] as [string, number]]) ins.run(at, turnKey, path, stage, ms)
        db.prepare('DELETE FROM turn_timing WHERE at < ?').run(new Date(t - KEEP_MS).toISOString())
      } catch (e) {
        console.error('timing write failed', e) // timing never breaks a turn
      }
    },
  }
}

export function timingSummary(db: DatabaseSync, sinceIso: string): { path: string; stage: string; n: number; p50: number; p95: number }[] {
  const rows = db.prepare('SELECT path, stage, ms FROM turn_timing WHERE at >= ? ORDER BY path, stage, ms').all(sinceIso) as { path: string; stage: string; ms: number }[]
  const groups = new Map<string, number[]>()
  for (const r of rows) {
    const k = `${r.path}\0${r.stage}`
    groups.set(k, [...(groups.get(k) ?? []), r.ms])
  }
  const pct = (xs: number[], p: number) => xs[Math.max(0, Math.ceil(p * xs.length) - 1)] // nearest rank; xs is sorted
  return [...groups].map(([k, xs]) => {
    const [path, stage] = k.split('\0')
    return { path, stage, n: xs.length, p50: pct(xs, 0.5), p95: pct(xs, 0.95) }
  })
}

// `seen`: ms from a reply being saved to the first chat poll that carries it. Kept in memory: a restart loses at most the replies in flight.
type Unseen = { turn: string; path: TimingPath; savedAt: number }
const unseen = new WeakMap<DatabaseSync, Map<number, Unseen>>()
const UNSEEN_MS = 10 * 60_000 // the app was closed: stop waiting for a poll

export function replySaved(db: DatabaseSync, replyTurnId: number, turnKey: string, path: TimingPath, now: () => number = Date.now): void {
  const m = unseen.get(db) ?? new Map<number, Unseen>()
  unseen.set(db, m)
  const t = now()
  for (const [id, u] of m) if (t - u.savedAt > UNSEEN_MS) m.delete(id)
  m.set(replyTurnId, { turn: turnKey, path, savedAt: t })
}

// Called with the turn ids a chat poll is about to return. Each reply counts once.
export function replySeen(db: DatabaseSync, turnIds: number[], now: () => number = Date.now): void {
  const m = unseen.get(db)
  if (!m?.size) return
  for (const id of turnIds) {
    const u = m.get(id)
    if (!u) continue
    m.delete(id)
    const t = now()
    try {
      db.prepare('INSERT INTO turn_timing (at, turn, path, stage, ms) VALUES (?, ?, ?, ?, ?)').run(new Date(t).toISOString(), u.turn, u.path, 'seen', t - u.savedAt)
    } catch (e) {
      console.error('timing write failed', e)
    }
  }
}
