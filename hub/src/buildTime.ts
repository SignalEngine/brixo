import { homedir } from 'node:os'
import { createReadStream, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { dueOn } from './focus.js'
import { localDay } from './day.js'
import { folderMap, folderOf, trackedMinutes } from './track.js'
import { DAYS, isTime, londonToUtc } from './reminders.js'
import { fmtMin } from './reading.js'
import { PROPOSAL_TTL_MS, saveProposals, type ProposalRef } from './proposals.js'
import type { Announce } from './announce.js'
import type { Proposal } from './ai.js'
import type { Store } from './store.js'
import { CLAUDE_PROJECTS } from './sessionInfo.js'

type Lane = 'client' | 'own'
export type Prompt = { ms: number; lane: Lane }

export const BUILD_ASK_TIME = '22:30'
const ACTIVE_MIN = 10
const MIN_LANE = 15

// The text of a line only when Robin typed it in Claude Code; null for every automatic line.
export const humanText = (line: unknown): string | null => {
  const l = line as Record<string, any> | null
  if (!l || typeof l !== 'object' || l.type !== 'user' || l.entrypoint !== 'cli' || l.origin?.kind !== 'human') return null
  if (l.isSidechain || l.isMeta || l.isCompactSummary) return null
  const c = l.message?.content
  if (Array.isArray(c) && c.some((x) => x?.type === 'tool_result')) return null
  // A session prompting a pane (a builder brief, Lily's brief) is also marked human; those arrive as a long paste or Lily's opener.
  const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => x?.text ?? '').join(' ') : ''
  // Stack hooks that prompt a session are marked human too: on 31 Oct they were 46 of 105 "typed" prompts, and most of Client's time.
  return /^\s*(<pasted_content|.{1,40}? asked for this by voice or chat|Builder '|Build '|You ended your last turn with WAITING|Stack update from the master stack session|From commentor:|Another Claude session sent a message|fleet-pulse:|Stop hook feedback)/.test(text) ? null : text
}

// The epoch ms of a line only when Robin typed it in Claude Code; null for every automatic line.
// Reads only the markers and the timestamp, never the message text.
export const typedPrompt = (line: unknown): number | null => {
  if (humanText(line) === null) return null
  const l = line as Record<string, any>
  const ms = typeof l.timestamp === 'string' ? Date.parse(l.timestamp) : NaN
  return Number.isFinite(ms) ? ms : null
}

// Builder worktrees and temp dirs: panes other sessions drive, even when their prompts are marked human.
const AUTOMATED_DIR = new RegExp(`^${homedir().replace(/\//g, '-')}-wt-|^-tmp-`)

// Robin picked only oakfield-systems as client work; every other project is Own.
export const laneOf = (_projectDir: string): Lane => 'own'

// Each prompt marks the next 10 whole minutes active for its lane. A minute inside a covered range (a timed block) is skipped;
// otherwise it is shared 1/n between the n lanes active in it. Each lane is rounded to the nearest 5.
export function estimate(prompts: Prompt[], covered: [number, number][]): { client: number; own: number } {
  const active = new Map<number, Set<Lane>>()
  for (const p of prompts) {
    const m = Math.floor(p.ms / 60_000)
    for (let i = 0; i < ACTIVE_MIN; i++) {
      const s = active.get(m + i) ?? new Set<Lane>()
      s.add(p.lane)
      active.set(m + i, s)
    }
  }
  const out = { client: 0, own: 0 }
  for (const [m, lanes] of active) {
    const t = m * 60_000
    if (covered.some(([a, b]) => t >= a && t < b)) continue
    for (const l of lanes) out[l] += 1 / lanes.size
  }
  return { client: Math.round(out.client / 5) * 5, own: Math.round(out.own / 5) * 5 }
}

// Typed prompts in [fromMs, toMs) across every project's transcripts. Duplicate uuids (compaction copies lines) count once; broken lines are skipped.
// laneFor: null drops the prompt. buildAsk passes track.ts's folder mapping, so "Don't count" and not-yet-answered folders are never offered.
export async function scanPrompts(root: string, fromMs: number, toMs: number, laneFor: (cwd: unknown, dir: string) => 'client' | 'own' | null = (_c, dir) => laneOf(dir) as 'client' | 'own'): Promise<Prompt[]> {
  const out: Prompt[] = []
  const seen = new Set<string>()
  let dirs: string[] = []
  try { dirs = readdirSync(root) } catch { return out }
  for (const dir of dirs) {
    if (AUTOMATED_DIR.test(dir)) continue
    let files: string[]
    try { files = readdirSync(join(root, dir)).filter((f) => f.endsWith('.jsonl')) } catch { continue }
    for (const f of files) {
      const path = join(root, dir, f)
      try { if (statSync(path).mtimeMs < fromMs) continue } catch { continue }
      const rl = createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity })
      for await (const line of rl) {
        if (!line.includes('"human"')) continue
        let o: any
        try { o = JSON.parse(line) } catch { continue }
        const ms = typedPrompt(o)
        if (ms === null || ms < fromMs || ms >= toMs) continue
        if (typeof o.uuid === 'string') { if (seen.has(o.uuid)) continue; seen.add(o.uuid) }
        const lane = laneFor(o.cwd, dir)
        if (lane) out.push({ ms, lane })
      }
    }
  }
  return out
}

const LANE_NAME = { client: 'Client', own: 'Own' } as const

// This London day's untimed building as one `worked` proposal per lane, or null when under 15 minutes in every lane.
export async function buildAsk(store: Store, at: string, root = CLAUDE_PROJECTS): Promise<{ text: string; refs: ProposalRef[] } | null> {
  const day = localDay(at)
  const dayStart = Date.parse(londonToUtc(day, '00:00')), now = Date.parse(at)
  const map = folderMap(store.db)
  const prompts = await scanPrompts(root, dayStart, now, (cwd, dir) => {
    if (typeof cwd !== 'string') return laneOf(dir) as 'client' | 'own' // no cwd on the line: the old by-dir rule
    const f = folderOf(cwd), m = f ? map[f] : undefined
    return m && (m.lane === 'client' || m.lane === 'own') ? m.lane : null
  })
  const rows = store.db.prepare('SELECT started_at, ended_at FROM blocks').all() as { started_at: string; ended_at: string | null }[]
  const covered = rows.map((r): [number, number] => [Date.parse(r.started_at), r.ended_at ? Date.parse(r.ended_at) : now])
  const est = estimate(prompts, covered)
  // Time Hub already found by itself today (src/track.ts) is not offered again: only the remainder is untimed.
  const found = trackedMinutes(store.db, day)
  for (const l of ['client', 'own'] as const) est[l] = Math.min(Math.max(0, est[l] - found[l]), MAX_PAST_MIN) // logPastBlock's limit
  const lanes = (['client', 'own'] as const).filter((l) => est[l] >= MIN_LANE)
  if (!lanes.length) return null
  const refs = saveProposals(store, lanes.map((l): Proposal => ({ type: 'worked', minutes: est[l], lane: l, endAt: at })), at)
  const text = `Looks like ${lanes.map((l) => `${fmtMin(est[l])} ${l}`).join(' and ')} you didn't time. Add it?`
  return { text, refs }
}

const MAX_PAST_MIN = 600
const RETRY_MS = 15 * 60_000

type BuildAskStored = { day: string; text: string; ids: number[] }

// Once per London day at or after build_ask_time. The day is marked BEFORE the scan so a crash or an overlapping tick can't send twice.
// The scan is slow: the server calls this detached, never inside the 30 s tick chain.
export async function buildAskTick(
  store: Store, now: string,
  send: (text: string, keys?: { text: string; data: string }[], alert?: (text: string) => Promise<unknown>) => Promise<unknown>, announce: Announce, root = CLAUDE_PROJECTS,
): Promise<void> {
  const day = localDay(now)
  const t = store.getSetting('build_ask_time', BUILD_ASK_TIME)
  const due = dueOn(day, isTime(t) ? t : BUILD_ASK_TIME, DAYS)
  if (!due || due > now || store.getSetting('build_ask_day', '') === day || now < store.getSetting('build_ask_retry', '')) return
  store.setSetting('build_ask_day', day)
  let ask: Awaited<ReturnType<typeof buildAsk>>
  try {
    ask = await buildAsk(store, now, root)
    if (!ask) return
    store.setSetting('build_ask', JSON.stringify({ day, text: ask.text, ids: ask.refs.map((r) => r.id) } satisfies BuildAskStored))
    await send(ask.text, ask.refs.map((r) => ({ text: r.label.slice(0, 60), data: `p:${r.id}` })), (reply) => announce({ heard: '', reply, nowIso: now }))
  } catch (e) {
    // Not delivered: try again in 15 min rather than losing tonight's ask or rescanning every tick.
    store.setSetting('build_ask_day', '')
    store.setSetting('build_ask_retry', new Date(Date.parse(now) + RETRY_MS).toISOString())
    throw e
  }
}

// Today's stored ask with only the proposals still open (not run, not expired).
export function currentBuildAsk(store: Store, now: string): { text: string | null; proposals: ProposalRef[] } {
  let s: BuildAskStored | null = null
  try { s = JSON.parse(store.getSetting('build_ask', 'null')) } catch { /* unreadable: no ask */ }
  if (!s || s.day !== localDay(now) || !Array.isArray(s.ids)) return { text: null, proposals: [] }
  const rows = s.ids.length ? store.db.prepare(`SELECT id, label, created_at, done_at FROM proposals WHERE id IN (${s.ids.map(() => '?').join(',')})`).all(...s.ids) as { id: number; label: string; created_at: string; done_at: string | null }[] : []
  return { text: s.text, proposals: rows.filter((r) => !r.done_at && Date.parse(now) - Date.parse(r.created_at) <= PROPOSAL_TTL_MS).map((r) => ({ id: r.id, label: r.label })) }
}
