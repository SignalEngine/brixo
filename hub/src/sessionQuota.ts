import { closeSync, fstatSync, openSync, readSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Exec } from './stack.js'

const QUOTA_TEXT = /^(?:you['’]ve |you have )?hit your (?:weekly|5-hour|daily|session) limit\b|^usage limit reached\b/i
const SESSION_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const SIGNAL_MS = 30 * 60_000
let quotaAt = -Infinity

export function noteClaudeQuota(message: unknown, now = Date.now()): void {
  if (typeof message === 'string' && QUOTA_TEXT.test(message.trim())) quotaAt = now
}

export function noteClaudeQuotaOutput(output: string): void {
  for (const line of output.trim().split('\n').reverse()) {
    try {
      const row = JSON.parse(line) as { type?: string; is_error?: boolean; result?: unknown }
      if (row.type !== 'result') continue
      if (row.is_error) noteClaudeQuota(row.result)
      return
    } catch { /* ignore non-JSON notices */ }
  }
}

export function isClaudeQuotaRow(row: { type?: string; error?: string; isApiErrorMessage?: boolean; message?: { model?: string; content?: unknown } }): boolean {
  if (row.type !== 'assistant' || !row.isApiErrorMessage || row.error !== 'rate_limit' || row.message?.model !== '<synthetic>') return false
  const content = row.message.content
  return Array.isArray(content) && content.some(c => c?.type === 'text' && typeof c.text === 'string' && QUOTA_TEXT.test(c.text.trim()))
}

export type FirstTurnQuota = 'unknown' | 'rejected' | 'worked'
export type SessionFallback = {
  knownLimit(): boolean
  afterFirstPrompt(pane: string, cwd: string, submittedAt: number, marker: string): Promise<FirstTurnQuota>
}

// Only a synthetic API-error record is a quota signal. A user or model saying “limit” is not one.
export function firstTurnQuota(transcript: string, submittedAt: number, marker?: string): FirstTurnQuota {
  let worked = false
  let quota = false
  let sawBrief = !marker
  for (const line of transcript.split('\n')) {
    if (!line) continue
    try {
      const row = JSON.parse(line)
      if (row?.isSidechain || !(Date.parse(row?.timestamp) >= submittedAt)) continue
      if (row.type === 'user' && marker && !row.isMeta) {
        const content = row.message?.content
        const text = typeof content === 'string' ? content : Array.isArray(content) && !content.some(c => c?.type === 'tool_result')
          ? content.filter(c => c?.type === 'text').map(c => c.text).join('\n') : ''
        if (text.split('\n').includes(marker)) sawBrief = true
        else if (sawBrief && text.trim()) return quota ? 'worked' : 'unknown' // a later user turn makes a replay unsafe
      }
      if (!sawBrief || row.type !== 'assistant') continue
      if (isClaudeQuotaRow(row)) quota = true
      if (!row.isApiErrorMessage && row.message?.model !== '<synthetic>') worked = true
    } catch { /* the transcript may end with a partial write */ }
  }
  return quota ? (worked ? 'worked' : 'rejected') : 'unknown'
}

function readTranscriptWindow(path: string, submittedAt: number): string {
  let fd: number
  try { fd = openSync(path, 'r') } catch { return '' }
  try {
    const { size, mtimeMs } = fstatSync(fd)
    if (mtimeMs < submittedAt) return ''
    const offset = Math.max(0, size - 4 * 1024 * 1024)
    const buf = Buffer.alloc(size - offset)
    const tail = buf.subarray(0, readSync(fd, buf, 0, buf.length, offset)).toString('utf8')
    // Without the exact prompt marker in this window no replay is permitted.
    return offset ? tail.slice(tail.indexOf('\n') + 1) : tail
  } finally { closeSync(fd) }
}

export function createSessionFallback(exec: Exec): SessionFallback {
  return {
    knownLimit: () => Date.now() - quotaAt < SIGNAL_MS,
    async afterFirstPrompt(pane, cwd, submittedAt, marker) {
      const dir = join(homedir(), '.claude/projects', cwd.replace(/[^a-zA-Z0-9-]/g, '-'))
      // A refused first turn normally writes its quota error immediately. After this bounded watch,
      // normal session polling can report a later refusal but cannot automatically replay it.
      for (let attempt = 0; attempt < 8; attempt++) {
        let hinted: string | undefined
        try {
          const info = JSON.parse(await exec('herdr', ['agent', 'get', pane], 2_500))
          const id = info.result?.agent?.agent_session?.value
          if (typeof id === 'string' && SESSION_ID.test(id)) hinted = `${id}.jsonl`
        } catch { /* discover by the marker when pane metadata is unavailable */ }
        let files: string[] = []
        try { files = readdirSync(dir).filter(file => file.endsWith('.jsonl') && SESSION_ID.test(file.slice(0, -6))) } catch { /* no transcript yet */ }
        for (const file of new Set(hinted ? [hinted, ...files] : files)) {
          try {
            const result = firstTurnQuota(readTranscriptWindow(join(dir, file), submittedAt), submittedAt, marker)
            if (result !== 'unknown') { quotaAt = Date.now(); return result }
          } catch { /* an unreadable transcript cannot authorise a retry */ }
        }
        if (attempt < 7) await delay(1_000)
      }
      return 'unknown'
    },
  }
}
