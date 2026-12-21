import { closeSync, fstatSync, openSync, readSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const PREFIX_BYTES = 512 * 1024
export const codexHandoffMarker = (token: string) => `Brixo internal handoff ID: ${token}`

// The standalone Codex pane does not always return its UUID through Herdr. The first
// user input records a unique Hub marker in the actual rollout, even when jobs share a cwd.
export function codexSessionIn(text: string, token: string): string | null {
  let id: string | null = null
  const marker = codexHandoffMarker(token)
  for (const line of text.split('\n')) {
    if (!line) continue
    try {
      const row = JSON.parse(line), p = row?.payload
      if (row.type === 'session_meta' && typeof p?.id === 'string' && UUID.test(p.id)) id = p.id
      if (id && row.type === 'response_item' && p?.type === 'message' && p.role === 'user' &&
        Array.isArray(p.content) && p.content.some((c: { type?: string; text?: string }) =>
          c?.type === 'input_text' && typeof c.text === 'string' && c.text.split('\n').includes(marker))) return id
    } catch { /* the last line may still be in the process of writing */ }
  }
  return null
}

export function findCodexSession(token: string, startedAt: string, root = join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'sessions')): string | null {
  if (!UUID.test(token) || !Number.isFinite(Date.parse(startedAt))) return null
  const when = Date.parse(startedAt)
  const days = new Set([when, when - 86_400_000, when + 86_400_000].map(t => new Date(t).toISOString().slice(0, 10).replace(/-/g, '/')))
  for (const day of days) {
    const dir = join(root, day)
    let files: string[]
    try { files = readdirSync(dir).filter(f => f.startsWith('rollout-') && f.endsWith('.jsonl')).sort().reverse() } catch { continue }
    for (const file of files) {
      try {
        const fd = openSync(join(dir, file), 'r')
        try {
          if (fstatSync(fd).mtimeMs < when - 120_000) continue
          const buf = Buffer.alloc(PREFIX_BYTES)
          const id = codexSessionIn(buf.subarray(0, readSync(fd, buf, 0, buf.length, 0)).toString('utf8'), token)
          if (id) return id
        } finally { closeSync(fd) }
      } catch { /* the rollout may have moved or been archived */ }
    }
  }
  return null
}
