import { callsHim } from './wakeName.js'

// Was he called in the sound around a wake (his name, and not only talk about him)? The phone posts that sound about 1 s after the wake (deskWakeClips.ts); the talk session that the
// wake opened asks by the wake's score and the phone's address: two phones in one room often score the same. null = not known (speech-to-text failed): the caller goes on as without a check.
const KEEP_MS = 5000
export function createWakeCheck(d: { hear: (wav: Buffer) => Promise<string>; now?: () => number }) {
  const now = d.now ?? Date.now
  const same = (a: number, b: number) => Math.abs(a - b) < 0.006 // the session's score is rounded to 2 decimals
  const phone = (a: string, b: string) => a === b || a.includes(':') !== b.includes(':') // one phone may use IPv4 for one and IPv6 for the other. shortcut: two phones that do this at the same second with the same score can still swap; send a phone id when that happens
  const find = (list: { score: number; from: string }[], score: number, from: string) => { // the same address first
    const i = list.findIndex((x) => same(x.score, score) && x.from === from)
    return i >= 0 ? i : list.findIndex((x) => same(x.score, score) && phone(x.from, from))
  }
  let clips: { score: number; from: string; at: number; named: Promise<boolean | null> }[] = []
  let asks: { score: number; from: string; at: number; res: (v: Promise<boolean | null>) => void }[] = []
  const fresh = () => { const t = now() - KEEP_MS; clips = clips.filter((x) => x.at > t); asks = asks.filter((x) => x.at > t) }
  return {
    clip(wav: Buffer, score: number, from: string): void {
      fresh()
      const named = d.hear(wav).then(callsHim).catch((e: unknown) => { console.error('wake name check failed', e instanceof Error ? e.message : 'error'); return null })
      const i = find(asks, score, from)
      if (i >= 0) asks.splice(i, 1)[0].res(named)
      else clips.push({ score, from, at: now(), named })
    },
    named(score: number, from: string): Promise<boolean | null> {
      fresh()
      const i = find(clips, score, from)
      if (i >= 0) return clips.splice(i, 1)[0].named
      return new Promise((res) => { asks.push({ score, from, at: now(), res }) })
    },
  }
}
