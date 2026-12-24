import { normalizeSpoken, type Ai } from './ai.js'
import { londonNow } from './ingest.js'
import type { NtfyPush } from './ntfy.js'

export type Announce = (o: { heard: string; reply: string; nowIso: string; click?: string }) => Promise<void>

// Lily's line to the phone (the Brixo app or ntfy): spoken (with audio) when voice is on, plain text otherwise.
// A speak/TTS failure falls back to the plain reply; only an ntfy failure throws, so callers catch.
export function createAnnounce(d: {
  ai: Ai
  tts: { say(text: string, nowIso: string): Promise<Buffer | null> } | null
  ntfy: { push(p: NtfyPush): Promise<void> }
  voiceOn: () => boolean
  click?: string // where tapping the alert goes when the caller names nowhere: the app's chat
}): Announce {
  const refused = new Map<string, { line: string; audio: Buffer | null }>() // a retry of any refused alert reuses its paid speech, not only the last one
  return async ({ heard, reply, nowIso, click = d.click }) => {
    if (!d.voiceOn()) return d.ntfy.push({ message: reply, click })
    let line = ''
    let audio: Buffer | null = null
    const id = JSON.stringify([heard, reply]) // the speech depends on both
    const kept = refused.get(id)
    if (kept) ({ line, audio } = kept)
    else try {
      line = normalizeSpoken(await d.ai.speak({ heard, reply, now: londonNow(nowIso) }))
      audio = line && d.tts ? await d.tts.say(line, nowIso) : null
    } catch (e) {
      console.error('announce speak failed', e instanceof Error ? e.message : 'error')
    }
    // With no clip the rewritten line alone can lose detail, so the notification shows the full reply.
    // Voice tags like [playfully] are for the speech engine, not for reading.
    try {
      await d.ntfy.push({ message: audio ? line.replace(/\[[a-z ]+\]\s*/gi, '').trim() : reply, audio, click })
      refused.delete(id)
    } catch (e) {
      if (!refused.has(id) && refused.size >= 50) refused.delete(refused.keys().next().value!) // oldest goes first
      refused.set(id, { line, audio })
      if (!audio) throw e
      await d.ntfy.push({ message: reply, click }) // ntfy can refuse an attachment and still take text (daily limits)
      refused.delete(id)
    }
  }
}

export type Say = (o: { heard: string; reply: string; nowIso: string; exact?: boolean }) => Promise<Buffer | null>

// Lily's line as an audio clip for the app's Hear it button. null = no voice (off, no tts, empty line, cap).
// Unlike announce it may throw; the route catches.
export function createSay(d: {
  ai: Ai
  tts: { say(text: string, nowIso: string): Promise<Buffer | null> } | null
  voiceOn: () => boolean
}): Say {
  return async ({ heard, reply, nowIso, exact }) => {
    if (!d.voiceOn() || !d.tts) return null
    // exact: read his text word for word (a Catch me up brief), not Lily's short rewrite of it.
    const line = exact ? reply.trim() : normalizeSpoken(await d.ai.speak({ heard, reply, now: londonNow(nowIso) }))
    return line ? d.tts.say(line, nowIso) : null
  }
}
