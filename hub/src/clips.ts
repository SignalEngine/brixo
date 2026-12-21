import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TalkDeps, VisemeItem } from './conversation.js'
import type { OpenerGroup } from './talk-jev.js'
import { lampLine } from './govee.js'
import { heaterReply } from './heater.js'
import type { VoiceMood } from './voiceMood.js'

// Every success line of the device runners that has no variable part (ingest.ts lights/hoover/music, govee.ts, spotify.ts, heater.ts). Named lamp and heater lines come from deviceLines below; "<heater> on, set 21°, room 19°." holds live temperatures, so it stays live voice.
export const CONFIRMS = [
  'All lights off.', 'All lights on.', 'All lights set.', 'All heaters off.',
  'Cleaning the whole house.', 'Sending it home.', 'Paused.',
  'Playing.', 'Skipped.', 'Back one.',
]
export const OPENERS: Record<OpenerGroup, string[]> = {
  command: ['Gotcha, one sec.', 'Yep, one sec.', 'On it.', 'Sure, doing that now.', 'Right, one moment.'],
  search: ['Giving it a search now.', 'Let me look that up.', 'Checking now.', 'Okay, looking.'],
  thinking: ["Hmmm, yeah, I'll look.", 'Hold up one moment.', 'Let me think.', 'Good one, give me a second.'],
}
export const ONE_SEC = 'One sec.'

/** Fixed, honest status lines. Each turn uses its captured voice mood and each stage has different wording. */
export const PROGRESS_LINES: Record<VoiceMood, [string[], string[], string[]]> = {
  normal: [["One sec, I'm checking.", "I'll check that now."], ['Still checking. Give me a moment.', 'I need a little longer.'], ["I haven't got the answer yet. I'm still on it.", "I'm still checking. No answer yet."]],
  cheeky: [["Hang on, I'm having a look.", "All right, let's see what I can find."], ['Still on it. Try not to panic.', 'Still checking. Keep your socks on.'], ["No answer yet. I'm still working on it.", "Still looking. I haven't got it yet."]],
  grumpy: [['Give me a second. I am checking.', 'All right, I am looking.'], ['Still checking. This takes a moment.', 'I need a bit longer.'], ["I haven't got it yet. I'm still at it.", 'Still no answer. I am checking.']],
  rude: [['One sec. I am checking.', 'Hold on, I am looking.'], ['Still checking. Hold your horses.', 'I need another moment, mate.'], ["I haven't got the answer yet. I'm still working.", 'Still no answer. I am on it.']],
}

type Bridge = { ok: string[]; miss: string[] }
const CMD: Bridge = { ok: ['Okay.', 'Right then.', 'All right.'], miss: ['Hmm, no luck.', 'Ah, sorry about that.'] }
const SEARCH: Bridge = { ok: ['So then.', 'Okay, so.', 'Right, so.'], miss: ['Hmm, no luck.', 'Ah, sorry about that.'] }
const THINK: Bridge = { ok: ['Okay, so.', 'Right, so.', 'Well then.'], miss: ['Hmm, no luck.', 'Ah, sorry about that.'] }
/** What she says between her opener and an action's result: one list per opener, so the bridge follows from it. Ok lines never claim the outcome (a result can still fail without act throwing: "No lamps found."); miss lines never repeat "didn't work". */
export const BRIDGES: Record<string, Bridge> = Object.fromEntries([
  ...OPENERS.command.map((l) => [l, CMD]),
  ...OPENERS.search.map((l) => [l, SEARCH]),
  ...OPENERS.thinking.map((l) => [l, THINK]),
])
export const GENERIC_BRIDGE: Bridge = { ok: ['Okay.', 'Right then.', 'All right.'], miss: ['Hmm, no luck.', 'Ah, sorry about that.'] }
/** Retired wait lines (Robin, 1 Dec 2026): not spoken or saved; kept so scripts/bridge-replay.ts can strip them from older rows. */
export const HMMMS = ['Mm, nearly.', 'Almost there.', 'Bear with me.']

/** Every fixed line saved as a clip: confirms, openers, bridges (shared lines once), one-sec and progress. */
export const SAVED_LINES: string[] = [...new Set([
  ...CONFIRMS, ...Object.values(OPENERS).flat(),
  ...Object.values(BRIDGES).flatMap((b) => [...b.ok, ...b.miss]), ...GENERIC_BRIDGE.ok, ...GENERIC_BRIDGE.miss,
  ONE_SEC,
  ...Object.values(PROGRESS_LINES).flat(2),
])]

/** Pick a fixed line without repeating the last one used at this mood and stage. */
export function pickProgressLine(mood: VoiceMood, stage: number, last: string | null, rand: () => number = Math.random): string {
  const all = PROGRESS_LINES[mood][stage]
  const pool = all.filter((line) => line !== last)
  const list = pool.length ? pool : all
  return list[Math.min(list.length - 1, Math.floor(rand() * list.length))]
}

/** The success lines of the named lamps and heaters in the house, built by the runners' own reply functions. */
export function deviceLines(lamps: string[], heaters: string[]): string[] {
  const words = ['on', 'off', 'set'] as const
  return [...new Set([
    ...lamps.filter((n) => n.trim()).flatMap((n) => words.map((w) => lampLine(n, w))),
    ...heaters.filter((n) => n.trim()).map((name) => heaterReply({ ok: true, on: false, name })),
  ])]
}

function pickFrom(all: string[], last: string | null, rand: () => number): string {
  const pool = all.filter((l) => l !== last)
  const list = pool.length ? pool : all
  return list[Math.min(list.length - 1, Math.floor(rand() * list.length))]
}
const firstWord = (s: string) => (s.trim().split(/\s+/)[0] ?? '').toLowerCase().replace(/[^a-z']/g, '')
/** `result` is the line said next: a bridge that starts with the same word ("Okay." then "Okay Robin, …") is skipped when another one exists. */
export function pickBridge(opener: string, failed: boolean, last: string | null, rand: () => number = Math.random, result = ''): string {
  const b = BRIDGES[opener] ?? GENERIC_BRIDGE
  const all = failed ? b.miss : b.ok
  const w = firstWord(result)
  const fits = w ? all.filter((l) => firstWord(l) !== w) : all
  return pickFrom(fits.length ? fits : all, last, rand)
}
/** A result whose FIRST sentence reports a problem ("Couldn't reach the lamp.") gets a miss bridge even though act did not throw. */
// Only a line that OPENS with the failure counts: "Note: Sorry I missed it." echoes his words and is a success.
export const looksFailed = (line: string): boolean => /^(?:(?:that|it|i|we)\s+)?(didn['’]t|couldn['’]t|can['’]t|cannot|failed|no luck|sorry|unable)\b/i.test(line.trim())

/** A random line of the group, never the one played last time. */
export function pickOpener(group: OpenerGroup, last: string | null, rand: () => number = Math.random): string {
  const pool = OPENERS[group].filter((l) => l !== last)
  const list = pool.length ? pool : OPENERS[group]
  return list[Math.min(list.length - 1, Math.floor(rand() * list.length))]
}

type Entry = { v: [number, string][] } | { b: number } // v: a mouth-shape item, b: that many bytes of audio

/** Saved talk clips (24 kHz PCM + mouth shapes) under dir/<voiceId>/<sha1(line)>. A different voice id is a different folder, so a voice change records fresh clips. */
export function createClipStore(dir: string, voiceId: string | (() => string)) {
  const base = (line: string) => join(dir, typeof voiceId === 'function' ? voiceId() : voiceId, createHash('sha1').update(line).digest('hex'))
  const has = (line: string) => existsSync(`${base(line)}.json`) && existsSync(`${base(line)}.bin`)
  return {
    has,
    /** A saved line's whole sound (24 kHz 16-bit mono PCM), or null when it is not saved. */
    pcm(line: string): Buffer | null { if (!has(line)) return null; try { return readFileSync(`${base(line)}.bin`) } catch { return null } },
    play(line: string): AsyncIterable<Buffer | VisemeItem> | null {
      const p = base(line)
      let entries: Entry[], pcm: Buffer
      try { entries = JSON.parse(readFileSync(`${p}.json`, 'utf8')); pcm = readFileSync(`${p}.bin`) } catch { return null } // a missing file throws: no clip
      return (async function* () {
        let at = 0
        for (const e of entries) {
          if ('b' in e) { yield pcm.subarray(at, at + e.b); at += e.b } else yield { visemes: e.v } as unknown as VisemeItem
        }
      })()
    },
    /** Records the lines not saved yet. One failing line is skipped; a clip counts only once both files are in place. */
    async record(voice: TalkDeps['voice'], lines: string[]): Promise<void> {
      for (const line of lines) {
        if (has(line)) continue
        const p = base(line) // read the voice id once: a voice change mid-stream must not file this audio under the new voice
        try {
          const entries: Entry[] = [], chunks: Buffer[] = []
          for await (const item of voice.stream(line, new AbortController().signal)) {
            if (Buffer.isBuffer(item)) { chunks.push(item); entries.push({ b: item.length }) } else entries.push({ v: item.visemes as unknown as [number, string][] })
          }
          if (!chunks.length) continue
          mkdirSync(join(p, '..'), { recursive: true })
          writeFileSync(`${p}.bin.tmp`, Buffer.concat(chunks)); renameSync(`${p}.bin.tmp`, `${p}.bin`)
          writeFileSync(`${p}.json.tmp`, JSON.stringify(entries)); renameSync(`${p}.json.tmp`, `${p}.json`) // json last: it is the "complete" marker has() needs
        } catch (e) {
          console.error('clip record failed', e instanceof Error ? e.message.slice(0, 80) : 'error')
        }
      }
    },
  }
}
type Store = ReturnType<typeof createClipStore>

/** An exact saved line plays from disk; anything else goes to the live voice. */
export function clipVoice(voice: TalkDeps['voice'], clips: Store): TalkDeps['voice'] {
  return {
    async *stream(text, signal) {
      const saved = clips.play(text)
      if (saved) yield* saved
      else yield* voice.stream(text, signal)
    },
  }
}

/** Saved clips cost no ElevenLabs characters, so they do not count against the daily cap. */
export function clipCap(cap: TalkDeps['cap'], clips: Store): TalkDeps['cap'] {
  return { reserve: (t) => clips.has(t) || cap.reserve(t), release: (t) => { if (!clips.has(t)) cap.release(t) }, force: (t) => { if (!clips.has(t)) cap.force?.(t) } }
}
