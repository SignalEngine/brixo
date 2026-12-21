import type { DatabaseSync } from 'node:sqlite'
import { localDay } from './day.js'

export const DEFAULT_DAILY_CHARS = 20000
// Same everyday line for every voice in the picker, so they can be compared on how she'd really sound.
export const VOICE_SAMPLE = "Hey, you've got two tasks left today, and your next break is in ten minutes. Want me to start the next focus block?"

export type TtsOpts = { key?: string; voiceId: () => string; model: string; dailyChars: number; db: DatabaseSync; fetch?: typeof fetch; onSay?: (text: string) => void }

// ElevenLabs text-to-speech as Ogg/Opus (what Telegram plays as a voice message), capped per London day.
export type Tts = { say(text: string, nowIso: string, voiceId?: string): Promise<Buffer | null>; reserve(text: string, nowIso: string): boolean; release(text: string, nowIso: string): void; force(text: string, nowIso: string): void }
export function createTts(o: TtsOpts): Tts {
  const doFetch = o.fetch ?? fetch
  // A bad VOICE_DAILY_CHARS (NaN, negative) must not switch the cap off: fall back to the default.
  const cap = Number.isFinite(o.dailyChars) && o.dailyChars >= 0 ? o.dailyChars : DEFAULT_DAILY_CHARS
  const add = (day: string, n: number) =>
    o.db.prepare('INSERT INTO voice_usage (day, chars) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET chars = chars + excluded.chars').run(day, n)
  // Check + reserve run as one synchronous step, so concurrent callers can't both pass the cap.
  const reserve = (text: string, nowIso: string): boolean => {
    const day = localDay(nowIso)
    const used = (o.db.prepare('SELECT chars FROM voice_usage WHERE day = ?').get(day) as { chars: number } | undefined)?.chars ?? 0
    if (!text || used + text.length > cap) return false
    add(day, text.length)
    return true
  }
  const release = (text: string, nowIso: string) => add(localDay(nowIso), -text.length)
  return {
    reserve, release,
    force: (text, nowIso) => add(localDay(nowIso), text.length), // counted past the cap: a result he must hear
    async say(text, nowIso, voiceId) {
      if (!o.key || !reserve(text, nowIso)) return null
      o.onSay?.(text)
      try {
        const res = await doFetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId ?? o.voiceId()}?output_format=opus_48000_64`, {
        method: 'POST',
        headers: { 'xi-api-key': o.key, 'content-type': 'application/json' },
        body: JSON.stringify({ text, model_id: o.model }),
          signal: AbortSignal.timeout(30_000), // covers the body read too
        })
        if (res.status !== 200) throw new Error(`tts ${res.status}`)
        return Buffer.from(await res.arrayBuffer())
      } catch (e) {
        release(text, nowIso) // nothing was spoken: give the reservation back
        throw e
      }
    },
  }
}
