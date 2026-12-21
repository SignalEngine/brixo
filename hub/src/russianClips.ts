import type { DatabaseSync } from 'node:sqlite'
import type { createClipStore } from './clips.js'
import type { TalkDeps } from './conversation.js'
import { ruTopUpSays } from './russian.js'

type Clips = ReturnType<typeof createClipStore>

/** A 44-byte WAV header (24 kHz, 16-bit, mono) and the PCM unchanged. No gain. */
export function cardWav(pcm: Buffer): Buffer {
  const h = Buffer.alloc(44)
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12)
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(24000, 24); h.writeUInt32LE(48000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34)
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([h, pcm])
}

export type RuAudioOpts = {
  db: DatabaseSync; clips: Clips; voice: TalkDeps['voice']
  reserve(say: string): boolean; release(say: string): void
  serial(job: () => Promise<void>): void // runs jobs one at a time
  gate(): boolean // the voice gate has passed
}

/** Russian clips: saved once per card, never rendered twice, every render reserved against the daily cap. */
export function createRuAudio(o: RuAudioOpts) {
  const has = (say: string) => o.clips.has(say)
  const ensure = (says: string[]): Promise<void> => {
    if (!o.gate()) return Promise.resolve()
    return new Promise((done) => o.serial(async () => {
      try {
        for (const say of says) {
          if (has(say)) continue
          if (!o.reserve(say)) break
          await o.clips.record(o.voice, [say])
          if (!has(say)) o.release(say)
        }
      } finally { done() }
    }))
  }
  return {
    has,
    wav(say: string): Buffer | null { const p = o.clips.pcm(say); return p ? cardWav(p) : null },
    ensure,
    topUp(): Promise<void> { return ensure(ruTopUpSays(o.db, new Date().toISOString())).catch((e) => console.error('russian clips failed', e instanceof Error ? e.message.slice(0, 80) : 'error')) },
  }
}
