import { closeSync, copyFileSync, fstatSync, mkdirSync, openSync, readSync, readdirSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { clip } from './ai.js'
import type { Ai } from './ai.js'
import { humanText } from './buildTime.js'
import { closePane, isActive, listAgents, safeErr, sawWorking, recordQuotaPause, type Exec } from './stack.js'
import type { Store } from './store.js'
import { JOB_FOLDER } from './wakeName.js'
import { isClaudeQuotaRow } from './sessionQuota.js'
import { findCodexSession } from './codexSession.js'

export const CLAUDE_PROJECTS = join(homedir(), '.claude/projects')
const TAIL_BYTES = 512 * 1024
const DEEP_BYTES = 8 << 20 // bookkeeping can fill the last 512 KB of a big idle transcript
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_NAMES_PER_RUN = 4
const RENAME_AFTER_MS = 20 * 60_000
const CLOSE_AFTER_MS = 30 * 60_000
const KEY_SHAPED = /[A-Za-z0-9_-]{24,}/

export type Tail = { lastActive: string | null; lastPromptAt: string | null; prompts: string[]; lastAssistant: string; lastAssistantText: string; quotaAt?: string }

// File access seam so tests use fixtures: tail() returns the last `bytes` of the file at `path` and whether it was cut at the front.
export type TailReader = { find: (id: string) => string | null; tail: (path: string, bytes: number) => { text: string; cut: boolean } }

export const realReader = (root = CLAUDE_PROJECTS): TailReader => ({
  find: (id) => {
    let dirs: string[] = []
    try { dirs = readdirSync(root) } catch { return null }
    for (const d of dirs) { const p = join(root, d, `${id}.jsonl`); if (existsSync(p)) return p }
    return null
  },
  tail: (path, bytes) => {
    const fd = openSync(path, 'r')
    try {
      const size = fstatSync(fd).size
      const start = Math.max(0, size - bytes)
      const buf = Buffer.alloc(size - start)
      readSync(fd, buf, 0, buf.length, start)
      return { text: buf.toString('utf8'), cut: start > 0 }
    } finally { closeSync(fd) }
  },
})

const assistantText = (l: any): string => {
  const c = l?.message?.content
  return typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x?.type === 'text').map((x) => x.text ?? '').join(' ') : ''
}

// Last 512 KB of one session's transcript. null = no such file or not a session id. Transcript text is never logged.
export function readTail(sessionId: string, reader: TailReader = realReader()): Tail | null {
  if (!UUID.test(sessionId)) return null
  const path = reader.find(sessionId)
  if (!path) return null
  const near = parseTail(path, TAIL_BYTES, reader)
  return near && !near.lastActive ? parseTail(path, DEEP_BYTES, reader) ?? near : near
}

function parseTail(path: string, bytes: number, reader: TailReader): Tail | null {
  let t: { text: string; cut: boolean }
  try { t = reader.tail(path, bytes) } catch { return null }
  const lines = t.text.split('\n')
  if (t.cut) lines.shift() // starts mid-line
  const out: Tail = { lastActive: null, lastPromptAt: null, prompts: [], lastAssistant: '', lastAssistantText: '' }
  const newer = (cur: string | null, ts: unknown) => (typeof ts === 'string' && Number.isFinite(Date.parse(ts)) && (!cur || Date.parse(ts) > Date.parse(cur)) ? ts : cur)
  for (const line of lines) {
    if (!line.trim()) continue
    let l: any
    try { l = JSON.parse(line) } catch { continue }
    if (l?.type !== 'user' && l?.type !== 'assistant') continue // mode / bridge-session / ai-title keep touching the file
    out.lastActive = newer(out.lastActive, l.timestamp)
    if (isClaudeQuotaRow(l)) out.quotaAt = newer(out.quotaAt ?? null, l.timestamp) ?? undefined
    const h = humanText(l)
    if (h !== null) {
      out.lastPromptAt = newer(out.lastPromptAt, l.timestamp)
      out.prompts.push(clip(h, 500))
    } else if (l.type === 'assistant' && !l.isSidechain) {
      const a = assistantText(l)
      if (a.trim()) { out.lastAssistant = clip(a, 500); out.lastAssistantText = a }
    }
  }
  out.prompts = out.prompts.slice(-5)
  return out
}

export type RefreshDeps = { store: Store; ai: Pick<Ai, 'nameSession'>; exec: Exec; now: string; reader?: TailReader; notesDir?: string }
type Row = { name: string | null; last_active: string | null; last_prompt_at: string | null; named_at: string | null }

// A general Lily job works in a throwaway /root/lily-<date> folder. When it closes, its notes are copied here so a vault search finds them.
export function keepJobNotes(cwd: string, notesDir: string): void {
  const folder = basename(cwd)
  if (!JOB_FOLDER.test(folder)) return // only the generated folders: a named project has its own vault
  const vault = join(cwd, 'vault')
  let files: string[] = []
  try { files = readdirSync(vault, { recursive: true }) as string[] } catch { return } // no vault, no notes
  for (const f of files) {
    if (!f.endsWith('.md') || f === 'Home.md' || f === 'Inbox.md') continue // the scaffold's two files say nothing about the job
    try {
      mkdirSync(dirname(join(notesDir, folder, f)), { recursive: true })
      copyFileSync(join(vault, f), join(notesDir, folder, f))
    } catch (e) { console.error('job notes failed', safeErr(e)) }
  }
}

// For live agents only. Always refreshes the two timestamps; asks the AI for a name at most 4 times per run, one at a time.
export async function refreshSessions(d: RefreshDeps): Promise<void> {
  const agents = await listAgents(d.exec)
  const db = d.store.db
  // Her rows say whether the pane still exists, so she doesn't send him to a closed session. An empty list may be a herdr hiccup, so it changes nothing.
  for (const a of agents) if (a.status === 'working') sawWorking(a.pane) // a typed answer landed: that pane may be typed into again
  if (agents.length) {
    const live = new Set(agents.map((a) => a.name))
    for (const r of db.prepare("SELECT id, name, status, cwd FROM lily_sessions WHERE status IN ('running', 'closed')").all() as { id: number; name: string; status: string; cwd: string | null }[]) {
      const status = live.has(r.name) ? 'running' : 'closed'
      if (status !== r.status) db.prepare('UPDATE lily_sessions SET status = ? WHERE id = ?').run(status, r.id)
    }
  }
  // A finished session (idle/done, last line DONE, quiet 30 min) closes its pane; a later tell resumes it. Only rows in lily_sessions, matched by name.
  for (const r of db.prepare("SELECT id, name, agent_session, runner, fallback_enabled, runner_token, runner_started_at FROM lily_sessions WHERE status = 'running'").all() as { id: number; name: string; agent_session: string | null; runner: string; fallback_enabled: number; runner_token: string | null; runner_started_at: string | null }[]) {
    const a = agents.find((x) => x.name === r.name)
    if (!a) continue
    const sessionId = UUID.test(a.session) ? a.session
      : r.runner === 'codex' && !r.agent_session && r.runner_token && r.runner_started_at ? findCodexSession(r.runner_token, r.runner_started_at) : null
    if (sessionId && sessionId !== r.agent_session) db.prepare('UPDATE lily_sessions SET agent_session = ? WHERE id = ?').run(sessionId, r.id)
    const settled = a.status === 'idle' || a.status === 'done'
    if (r.runner !== 'claude' || (!settled && !(r.fallback_enabled && a.status === 'blocked'))) continue
    const tail = readTail(a.session, d.reader)
    if (r.fallback_enabled && tail?.quotaAt && tail.lastActive === tail.quotaAt) recordQuotaPause(d.store, r.id, r.name, tail.quotaAt)
    if (!settled) continue
    const last = tail?.lastAssistantText.split('\n').map((l) => l.replace(/[*_`]/g, '').trim()).filter(Boolean).pop() ?? '' // **DONE — x** counts too
    if (!/^DONE (—|-)/.test(last)) continue
    if (!tail?.lastActive || Date.parse(d.now) - Date.parse(tail.lastActive) <= CLOSE_AFTER_MS) continue
    await closePane({ store: d.store, exec: d.exec }, r.id, r.name)
    if ((db.prepare('SELECT status FROM lily_sessions WHERE id = ?').get(r.id) as { status: string }).status === 'running') db.prepare("UPDATE lily_sessions SET status = 'closed' WHERE id = ?").run(r.id)
  }
  // Every way a job ends (pane closed, "stop that session"), started in the last 30 days. Copying again is harmless, so no marker.
  if (d.notesDir) {
    const since = new Date(Date.parse(d.now) - 30 * 86_400_000).toISOString()
    for (const r of db.prepare("SELECT cwd FROM lily_sessions WHERE status IN ('closed', 'stopped', 'stop_failed') AND started_at > ? AND cwd IS NOT NULL").all(since) as { cwd: string }[]) keepJobNotes(r.cwd, d.notesDir)
  }
  let calls = 0
  for (const a of agents) {
    if (!UUID.test(a.session)) continue
    const tail = readTail(a.session, d.reader)
    const old = db.prepare('SELECT name, last_active, last_prompt_at, named_at FROM session_info WHERE session_id = ?').get(a.session) as Row | undefined
    const lastActive = tail?.lastActive ?? old?.last_active ?? null
    const lastPromptAt = tail?.lastPromptAt ?? old?.last_prompt_at ?? null
    db.prepare('INSERT INTO session_info (session_id, last_active, last_prompt_at) VALUES (?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET last_active = excluded.last_active, last_prompt_at = excluded.last_prompt_at').run(a.session, lastActive, lastPromptAt)
    if (!tail || calls >= MAX_NAMES_PER_RUN || !isActive(a.status, lastActive, d.now)) continue
    // Nothing to describe yet (a Lily brief isn't a typed prompt, so her sessions often name from the reply alone).
    if (!tail.prompts.length && !tail.lastAssistant) continue
    // named_at = last attempt, so failures wait their turn and can't use up every run's 4 calls.
    // Compared to it, not the stored prompt time: a prompt during the 20 minutes must still rename afterwards.
    // No typed prompt in the tail (Lily's sessions, builders): any newer reply counts.
    const namedAt = old?.named_at ? Date.parse(old.named_at) : 0
    const changedAt = Date.parse((tail.prompts.length ? lastPromptAt : lastActive) ?? '') || 0
    const due = Date.parse(d.now) - namedAt > RENAME_AFTER_MS && (!old?.name || changedAt > namedAt)
    if (!due) continue
    calls++
    db.prepare('UPDATE session_info SET named_at = ? WHERE session_id = ?').run(d.now, a.session)
    try {
      const raw = await d.ai.nameSession({ prompts: tail.prompts, lastAssistant: tail.lastAssistant })
      if (!raw.trim() || KEY_SHAPED.test(raw)) continue
      db.prepare('UPDATE session_info SET name = ? WHERE session_id = ?').run(clip(raw.trim(), 60), a.session)
    } catch (e) {
      console.error('session name failed', safeErr(e))
    }
  }
}
