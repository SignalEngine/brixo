// Echo study (Robin 2026-12-01, 3 days): each hands-free talk session's mic audio and the audio Brixo plays, so the
// "is that his own playback?" match can be measured offline against talk-test.jsonl (overHeard = echo, heard = Robin).
// On only while the setting echo_capture_until (ISO time) is in the future. Kept 7 days, then deleted.
import { appendFileSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

const KEEP_MS = 7 * 24 * 3600 * 1000

export type EchoCapture = { mic(b: Buffer): void; out(b: Buffer): void }

/** A recorder for one session, or null when capture is off. Files: mic.pcm (16 kHz), out.pcm (24 kHz), index.jsonl ({ms, s, n}: when each chunk arrived). */
export function startEchoCapture(dir: string, until: string, now = Date.now()): EchoCapture | null {
  try { for (const d of readdirSync(dir)) if (now - statSync(join(dir, d)).mtimeMs > KEEP_MS) rmSync(join(dir, d), { recursive: true, force: true }) } catch { /* no folder yet */ } // every session, on or off: the study's audio never outlives 7 days
  if (!(Date.parse(until) > now)) return null
  try {
    mkdirSync(dir, { recursive: true })
    const at = new Date(now).toISOString()
    const here = join(dir, at.replace(/[:.]/g, '-'))
    mkdirSync(here)
    const t0 = now
    const add = (s: 'mic' | 'out', b: Buffer) => {
      try { appendFileSync(join(here, `${s}.pcm`), b); appendFileSync(join(here, 'index.jsonl'), JSON.stringify({ ms: Date.now() - t0, s, n: b.length }) + '\n') } catch { /* a full disk never stops the talk */ }
    }
    appendFileSync(join(here, 'index.jsonl'), JSON.stringify({ start: at }) + '\n')
    return { mic: (b) => add('mic', b), out: (b) => add('out', b) }
  } catch { return null }
}
