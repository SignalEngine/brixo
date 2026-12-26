import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { readWav } from './micGrade.js'
import { forwardedIp } from './voiceRelay.js'

// "Teach Jarvis" on the desk phone (docs/superpowers/plans/2026-11-17-desk-teach-plan.md): Robin's own wake-word clips, one WAV per upload,
// to retrain jarvis_v1 on the owner's voice and others' (each run names its speaker). Hub only stores them; another session trains. <dir>/<run>/ holds the WAVs and manifest.json, nothing else.
// No run is kept in memory: a Hub restart in the middle of a run loses nothing. A run counts only when manifest.finishedAt is set.
export type WakeClipsDeps = { dir: string; audioDir?: string; audioCapBytes?: number; onWake?: (wav: Buffer, score: number, from: string) => void } // onWake: the sound around a wake, for the name check (wakeCheck.ts)
const SPEAKERS = ['me', 'other'] // who recorded the run: picked on the phone, kept in the run id and the manifest
const RUN_RE = /^\d{8}-\d{6}-[0-9a-f]{4}-(me|other)$/
const NAME_RE = /^((jarvis|brixo)-(0[1-9]|[1-3]\d|40)|hey-(0[1-9]|10)|run-on-(0[1-9]|10)|cmd-(0[1-9]|1\d|20)|talk)\.wav$/
const two = (n: number) => String(n).padStart(2, '0')
const numbered = (stem: string, n: number) => Array.from({ length: n }, (_, i) => `${stem}-${two(i + 1)}.wav`)
// Step 5, "Read these out": cmd-NN.wav is command NN of this list. The phone has the same list (TeachPlan.CMDS in Teach.kt) and sends the one it showed.
export const WAKE_CLIP_CMDS = ["what's the weather like", 'how many people are in the spa', 'add milk to the shopping list', 'how many calories do I have left', 'start a ten minute timer', 'play noughts and crosses', 'play rock paper scissors', 'start the hoover', 'hoover the kitchen', 'turn on all the lights', 'lights out', 'what tasks do I have left today', 'quiet mode', 'talk mode', 'how did I sleep', 'tell me about my day', 'will it rain tomorrow', 'no, cancel that', 'done stretching', "what's on my calendar tomorrow"]
export const WAKE_CLIP_NAMES = [...numbered('jarvis', 40), 'talk.wav', ...numbered('hey', 10), ...numbered('run-on', 10), ...numbered('cmd', WAKE_CLIP_CMDS.length)]
// The other speaker's run skips the owner's health and task commands; the kept ones keep their number. The same list is TeachPlan.OTHER_SKIP in Teach.kt.
export const OTHER_SKIP = [4, 12, 15, 16, 19, 20]
export const clipNamesFor = (speaker: string): string[] => speaker === 'other' ? WAKE_CLIP_NAMES.filter((n) => !OTHER_SKIP.some((k) => n === `cmd-${two(k)}.wav`)) : WAKE_CLIP_NAMES
const SHORT_BYTES = 64_000 // 2.0 s of 16 kHz 16-bit mono
const RUNON_BYTES = 112_000 // 3.5 s: the name and a question in one breath
const TALK_BYTES = 1_920_000 // 60 s
const CMD_MIN_BYTES = 32_000 // a command is as long as it took to say: 1 s to 5 s
const CMD_MAX_BYTES = 160_000
const MAX_B64_SHORT = 150_000 // covers a run-on clip (112,044 bytes)
const MAX_B64_CMD = 220_000 // covers a 5 s command (160,044 bytes)
const MAX_B64_TALK = 2_600_000
const LEVELS = ['ok', 'quiet', 'loud'] // the phone's level check on the take it kept

type Clip = { name: string; peak: number; rms: number; level: string; retakes: number; routed: number; at: string; text?: string }
type Manifest = { run: string; speaker: string; build: string; startedAt: string; finishedAt: string | null; mic: Record<string, unknown> | null; clips: Clip[] }
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const int = (v: unknown, lo: number, hi: number): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi

export function addWakeClips(app: Hono, deps: WakeClipsDeps, now: () => string): void {
  const dirOf = (id: string) => join(deps.dir, id)
  const fileOf = (id: string) => join(dirOf(id), 'manifest.json')
  // The run id is checked before it touches a path.
  const load = (id: string): Manifest | null => {
    if (!RUN_RE.test(id) || !existsSync(fileOf(id))) return null
    try { return JSON.parse(readFileSync(fileOf(id), 'utf8')) as Manifest } catch { return null }
  }
  const save = (m: Manifest) => writeFileSync(fileOf(m.run), JSON.stringify(m, null, 1))
  const small = bodyLimit({ maxSize: 16 * 1024, onError: (c) => c.json({ error: 'too big' }, 413) })
  const big = bodyLimit({ maxSize: 3 * 1024 * 1024, onError: (c) => c.json({ error: 'too big' }, 413) })
  const wakeAudioLimit = bodyLimit({ maxSize: 160 * 1024, onError: (c) => c.json({ error: 'too big' }, 413) })

  app.post('/api/desk/wakeaudio', wakeAudioLimit, async (c) => {
    const b = await c.req.json().catch(() => null) as { wavBase64?: unknown; model?: unknown; score?: unknown; at?: unknown } | null
    const bad = () => c.json({ error: 'bad wake audio' }, 400)
    const models = ['hey_jarvis_v0.1', 'jarvis_v1', 'jarvis_v2', 'brixo_v2']
    if (!b || typeof b.wavBase64 !== 'string' || typeof b.model !== 'string' || !models.includes(b.model) || typeof b.score !== 'number' || !Number.isFinite(b.score) || b.score < 0 || b.score > 1 || typeof b.at !== 'string' || !Number.isFinite(Date.parse(b.at))) return bad()
    if (b.wavBase64.length > 160 * 1024) return c.json({ error: 'too big' }, 413)
    const buf = Buffer.from(b.wavBase64, 'base64')
    const w = readWav(buf)
    if (!w || w.rate !== 16000 || buf.length !== 44 + w.pcm.length || w.pcm.length % 2 !== 0 || w.pcm.length > 3.5 * 16000 * 2 || buf.length < 44 + 2) return bad()
    const audioDir = deps.audioDir ?? join(deps.dir, '..', 'wakeaudio')
    const d = new Date(Date.parse(b.at))
    if (d.getUTCFullYear() < 2000 || d.getUTCFullYear() > 9999) return bad() // the day folder must be 8 digits, or the cap never sees it (review r1 P3)
    deps.onWake?.(buf, b.score, forwardedIp((h) => c.req.header(h))) // before the disk write: a full disk must not stop the check
    const day = `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}`
    const time = `${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())}`
    const dayDir = join(audioDir, day)
    mkdirSync(dayDir, { recursive: true })
    const name = `${time}-${randomBytes(2).toString('hex')}-${b.model}-${b.score.toFixed(2)}.wav`
    writeFileSync(join(dayDir, name), buf)
    const cap = deps.audioCapBytes ?? 300 * 1024 * 1024
    const days = () => readdirSync(audioDir, { withFileTypes: true }).filter((x) => x.isDirectory() && /^\d{8}$/.test(x.name)).map((x) => x.name).sort()
    const size = () => days().reduce((n, folder) => n + readdirSync(join(audioDir, folder)).reduce((m, file) => m + statSync(join(audioDir, folder, file)).size, 0), 0)
    let total = size()
    for (const folder of days()) {
      if (total <= cap) break
      const path = join(audioDir, folder)
      const bytes = readdirSync(path).reduce((n, file) => n + statSync(join(path, file)).size, 0)
      rmSync(path, { recursive: true, force: true })
      total -= bytes
    }
    return c.body(null, 204)
  })

  app.post('/api/desk/wakeclips/start', small, async (c) => {
    const b = await c.req.json().catch(() => null) as { build?: unknown; speaker?: unknown } | null
    if (!b || typeof b.build !== 'string' || b.build.length < 1 || b.build.length > 40 || typeof b.speaker !== 'string' || !SPEAKERS.includes(b.speaker)) return c.json({ error: 'bad start' }, 400)
    const d = new Date(Date.parse(now()))
    const id = `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}-${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())}-${randomBytes(2).toString('hex')}-${b.speaker}`
    mkdirSync(dirOf(id), { recursive: true })
    save({ run: id, speaker: b.speaker, build: b.build, startedAt: now(), finishedAt: null, mic: null, clips: [] })
    return c.json({ run: id })
  })

  app.post('/api/desk/wakeclips/:run/clip', big, async (c) => {
    const m = load(c.req.param('run'))
    if (!m) return c.json({ error: 'not found' }, 404)
    if (m.finishedAt) return c.json({ error: 'finished' }, 409)
    const b = await c.req.json().catch(() => null) as { name?: unknown; wavBase64?: unknown; level?: unknown; retakes?: unknown; routed?: unknown; text?: unknown } | null
    const bad = () => c.json({ error: 'bad clip' }, 400)
    if (!b || typeof b.name !== 'string' || !NAME_RE.test(b.name) || typeof b.wavBase64 !== 'string') return bad()
    const talk = b.name === 'talk.wav'
    const cmd = b.name.startsWith('cmd-')
    if (b.wavBase64.length > (talk ? MAX_B64_TALK : cmd ? MAX_B64_CMD : MAX_B64_SHORT)) return c.json({ error: 'too big' }, 413)
    if (typeof b.level !== 'string' || !LEVELS.includes(b.level) || !int(b.retakes, 0, 9) || !int(b.routed, -1, 100)) return bad()
    // a command carries the prompt the phone showed, and it must be Hub's own prompt for that number; no other clip has one
    const text = cmd ? WAKE_CLIP_CMDS[Number(b.name.slice(4, 6)) - 1] : undefined
    if (b.text !== text) return bad()
    const bytes = talk ? TALK_BYTES : b.name.startsWith('run-on-') ? RUNON_BYTES : SHORT_BYTES
    const buf = Buffer.from(b.wavBase64, 'base64')
    const w = readWav(buf)
    // exactly the phone's WAV: a 44-byte header, 16 kHz mono 16-bit, nothing after it; 2.0 s (3.5 s for a run-on, 60 s for the talk),
    // or for a command 1 s to 5 s of whole samples
    if (!w || w.rate !== 16000 || buf.length !== 44 + w.pcm.length) return bad()
    if (cmd ? (w.pcm.length % 2 !== 0 || w.pcm.length < CMD_MIN_BYTES || w.pcm.length > CMD_MAX_BYTES) : w.pcm.length !== bytes) return bad()
    let peak = 0, sq = 0
    for (let i = 0; i < w.pcm.length; i += 2) { const v = w.pcm.readInt16LE(i); const a = Math.abs(v); if (a > peak) peak = a; sq += v * v }
    const rms = Math.round(Math.sqrt(sq / (w.pcm.length / 2)))
    writeFileSync(join(dirOf(m.run), b.name), buf)
    m.clips = [...m.clips.filter((x) => x.name !== b.name), { name: b.name, peak, rms, level: b.level, retakes: b.retakes, routed: b.routed, at: now(), ...(text ? { text } : {}) }]
    save(m)
    return c.json({ ok: true, clips: m.clips.length })
  })

  app.post('/api/desk/wakeclips/:run/finish', small, async (c) => {
    const m = load(c.req.param('run'))
    if (!m) return c.json({ error: 'not found' }, 404)
    const done = () => c.json({ ok: true, run: m.run, clips: m.clips.length })
    if (m.finishedAt) return done()
    const b = await c.req.json().catch(() => null) as { mic?: unknown } | null
    if (!b || !isObj(b.mic)) return c.json({ error: 'bad finish' }, 400)
    const have = new Set(m.clips.map((x) => x.name))
    const word = [...have].some((n) => n.startsWith('brixo-')) ? 'brixo' : 'jarvis' // Teach asks for Brixo since the 2026-11-30 rename; old runs say jarvis
    const names = clipNamesFor(m.speaker).map((n) => n.replace(/^jarvis-/, `${word}-`))
    const missing = names.filter((n) => !have.has(n))
    if (missing.length) return c.json({ error: 'incomplete', missing }, 409)
    m.clips.sort((x, y) => names.indexOf(x.name) - names.indexOf(y.name))
    m.mic = b.mic
    m.finishedAt = now()
    save(m)
    const flagged = m.clips.filter((x) => x.level !== 'ok').length
    console.log(`desk wakeclips: run ${m.run} speaker ${m.speaker} build ${m.build}: ${m.clips.length} clips, ${flagged} flagged quiet or loud, ${m.clips.reduce((n, x) => n + x.retakes, 0)} retakes, routed ${[...new Set(m.clips.map((x) => x.routed))].join('/')}`)
    return done()
  })
}
