import { soundsLikeName } from './wakeName.js'

// Was his name in the sound around a wake? The phone posts that sound about 1 s after the wake (deskWakeClips.ts); the talk session that the
// wake opened asks by the wake's score, the one thing both carry. null = not known (speech-to-text failed): the caller goes on as without a check.
const KEEP_MS = 5000
export function createWakeCheck(d: { hear: (wav: Buffer) => Promise<string>; now?: () => number }) {
  const now = d.now ?? Date.now
  const same = (a: number, b: number) => Math.abs(a - b) < 0.006 // the session's score is rounded to 2 decimals
  let clips: { score: number; at: number; named: Promise<boolean | null> }[] = []
  let asks: { score: number; at: number; res: (v: Promise<boolean | null>) => void }[] = []
  const fresh = () => { const t = now() - KEEP_MS; clips = clips.filter((x) => x.at > t); asks = asks.filter((x) => x.at > t) }
  return {
    clip(wav: Buffer, score: number): void {
      fresh()
      const named = d.hear(wav).then(soundsLikeName).catch((e: unknown) => { console.error('wake name check failed', e instanceof Error ? e.message : 'error'); return null })
      const i = asks.findIndex((x) => same(x.score, score))
      if (i >= 0) asks.splice(i, 1)[0].res(named)
      else clips.push({ score, at: now(), named })
    },
    named(score: number): Promise<boolean | null> {
      fresh()
      const i = clips.findIndex((x) => same(x.score, score))
      if (i >= 0) return clips.splice(i, 1)[0].named
      return new Promise((res) => { asks.push({ score, at: now(), res }) })
    },
  }
}
