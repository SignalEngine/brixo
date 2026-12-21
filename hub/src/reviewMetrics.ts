import type { DatabaseSync } from 'node:sqlite'
import { execFileSync } from 'node:child_process'

export type Reason = 'failed' | 'correction' | 'no_reply' | 'repeat' | 'slow'
export type Flagged = { id: number; at: string; source: string; reason: Reason; james: string; lily: string }
export type Metrics = {
  window: { since: string; until: string }
  turns: { bySource: Record<string, number> }
  timing: { n: number; p50: number; p95: number } | null
  flagged: Flagged[]
  usage: { pcTop: { key: string; min: number }[]; sessionFolders: { folder: string; blocks: number }[] }
  errors: { journal: number } | null
}

// Hub's own fallback and error replies (ingest.ts, bot.ts). Keep in step when a new fallback is added.
export const FAILED_PHRASES = [
  "Saved as a note — couldn't sort it.",
  "Nothing removed — couldn't find that entry.",
  "Couldn't answer that right now.",
  "Couldn't find that entry — nothing changed.",
  "Couldn't set that reminder.",
  "Couldn't add that treat. Nothing changed.",
  "Couldn't reach the hoover. Try again in a minute.",
  "Couldn't reach the sessions right now.",
  "Couldn't change that — nothing changed.",
  "Couldn't add that to your calendar.",
  "Saved it, but I couldn't read it just now.",
  "Couldn't check that right now. Try again in a minute.",
  "Couldn't work that out just now. Tap Not yet again.",
]
const FAILED_RE = /couldn't|nothing changed|try again/i
const CORRECTION_RE = /\b((that'?s|it'?s|you'?re|you got (it|that)|all) wrong|that'?s not|not what i|you didn'?t|why did you|no,? i (said|meant)|what do you mean|you just (changed|did|said|logged|added|deleted|removed|put)|i (already|just) (said|told))\b/i
// Lily owning a mistake ("that was me getting it wrong") marks the Robin turn before it as a correction.
const ADMIT_RE = /\b(getting it wrong|my mistake|i got (that|it) wrong|my bad)\b/i
const RANK: Reason[] = ['failed', 'correction', 'no_reply', 'repeat', 'slow']
const tokens = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9']+/g) ?? [])
const clip = (s: string) => s.replace(/\s+/g, ' ').slice(0, 80)
const pct = (a: number[], p: number) => a.length ? a.slice().sort((x, y) => x - y)[Math.max(0, Math.ceil(p * a.length) - 1)] : 0

type Row = { id: number; at: string; source: string; who: string; text: string }

function journalErrors(since: string, until: string): number | null {
  try {
    const out = execFileSync('journalctl', ['-u', 'hub.service', '--since', since, '--until', until, '--no-pager', '-o', 'cat'], { encoding: 'utf8', timeout: 20000, maxBuffer: 64 << 20 })
    return out.split('\n').filter((l) => /error|unhandled|failed/i.test(l)).length
  } catch { return null }
}

export function reviewMetrics(db: DatabaseSync, since: string, until: string, opts: { journal?: boolean } = {}): Metrics {
  const rows = db.prepare('SELECT id, at, source, who, text FROM lily_turns WHERE at >= ? AND at < ? ORDER BY at, id').all(since, until) as Row[]
  const bySource: Record<string, number> = {}
  for (const r of rows) bySource[r.source] = (bySource[r.source] ?? 0) + 1

  const found = new Map<number, Flagged>()
  const flag = (r: Row, reason: Reason, lily: string) => {
    const old = found.get(r.id)
    if (!old || RANK.indexOf(reason) < RANK.indexOf(old.reason)) found.set(r.id, { id: r.id, at: r.at, source: r.source, reason, james: clip(r.text), lily: clip(lily) })
  }
  const ms = (r: Row) => Date.parse(r.at)
  // The reply is the next row of that source, if it is Lily's and within 5 min; Robin writing again first means this turn got none.
  const nextLily = (i: number) => { const x = rows.slice(i + 1).find((y) => y.source === rows[i].source); return x && x.who === 'lily' && ms(x) - ms(rows[i]) <= 5 * 60_000 ? x : undefined }
  // The Robin turn a Lily reply answers: the latest one of that source within 5 min before it. Pushes answer nobody.
  const askedBy = (i: number) => rows[i].source === 'push' ? undefined : [...rows.slice(0, i)].reverse().find((x) => x.who === 'james' && x.source === rows[i].source && ms(rows[i]) - ms(x) <= 5 * 60_000)
  rows.forEach((r, i) => {
    if (r.who === 'james') {
      const reply = nextLily(i)
      if (CORRECTION_RE.test(r.text)) flag(r, 'correction', reply?.text ?? '')
      if (!reply) flag(r, 'no_reply', '')
      const mine = tokens(r.text)
      if (mine.size >= 3 && !/^\[sent /.test(r.text) && rows.slice(0, i).some((p) => p.who === 'james' && ms(r) - ms(p) <= 10 * 60_000 && (() => { const t = tokens(p.text); let hit = 0; for (const w of mine) if (t.has(w)) hit++; return hit / mine.size >= 0.8 })())) flag(r, 'repeat', reply?.text ?? '')
    } else if (ADMIT_RE.test(r.text)) {
      const jr = askedBy(i)
      if (jr) flag(jr, 'correction', r.text)
    } else if (FAILED_RE.test(r.text) || FAILED_PHRASES.includes(r.text)) {
      // the failed reply belongs to the Robin turn it answers; flag that turn's id so it can be replayed
      const jr = askedBy(i)
      if (jr) flag(jr, 'failed', r.text)
    }
  })

  let timing: Metrics['timing'] = null
  const hasTiming = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'turn_timing'").get()
  if (hasTiming) {
    const t = db.prepare("SELECT at, path, ms FROM turn_timing WHERE stage = 'total' AND at >= ? AND at < ?").all(since, until) as { at: string; path: string; ms: number }[]
    if (t.length) {
      const all = t.map((x) => x.ms), p95 = pct(all, 0.95)
      timing = { n: t.length, p50: pct(all, 0.5), p95 }
      // Timing rows carry no turn id (a random key, written at the turn's end): the Robin turn of that path that started inside the span is the one.
      // shortcut: with < 20 timed turns p95 is the maximum, so nothing is slow on a quiet day; fine until there is a daily volume to compare.
      for (const x of t) if (x.ms > p95) { const end = ms(x as unknown as Row); const r = rows.find((y) => y.who === 'james' && y.source === x.path && ms(y) <= end && ms(y) >= end - x.ms - 5000); if (r) flag(r, 'slow', '') }
    }
  }

  // Without a known site, pcKey's browser suffix is the tail of the window title: only a hostname may leave here.
  const pc = new Map<string, number>()
  for (const x of db.prepare("SELECT key, SUM((julianday(end) - julianday(start)) * 1440) AS min FROM tracked WHERE source = 'pc' AND start >= ? AND start < ? GROUP BY key").all(since, until) as { key: string; min: number }[]) {
    const key = x.key.replace(/^(opera|chrome|msedge|firefox|brave):(?![a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$).*/s, '$1:other')
    pc.set(key, (pc.get(key) ?? 0) + x.min)
  }
  const pcTop = [...pc].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([key, min]) => ({ key, min: Math.round(min) }))
  const sessionFolders = db.prepare("SELECT key AS folder, COUNT(*) AS blocks FROM tracked WHERE source = 'claude' AND start >= ? AND start < ? GROUP BY key ORDER BY blocks DESC LIMIT 5").all(since, until) as { folder: string; blocks: number }[]

  const flagged = [...found.values()].sort((a, b) => RANK.indexOf(a.reason) - RANK.indexOf(b.reason) || a.id - b.id)
  return { window: { since, until }, turns: { bySource }, timing, flagged, usage: { pcTop, sessionFolders }, errors: opts.journal ? (() => { const n = journalErrors(since, until); return n === null ? null : { journal: n } })() : null }
}
