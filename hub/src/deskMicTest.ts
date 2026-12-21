import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Hono } from 'hono'
import type { FluxHeard } from './micFlux.js'
import { autoPick, echoLeak, floats, fluxPcm, matchStops, measure, rank, readWav, verdict, type MicRow } from './micGrade.js'

// Mic test routes (docs/superpowers/plans/2026-11-16-desk-mic-test.md, Task 4). The phone posts one WAV per setup and part; Hub grades them.
export type MicTestDeps = { dir: string; flux?: (pcm: Buffer) => Promise<FluxHeard> }
const RUN_RE = /^\d{8}-\d{6}-[0-9a-f]{4}$/
const ID_RE = /^[a-z0-9-]{1,40}$/
const SOURCES = ['COMM', 'RECOG', 'MIC', 'RAW']
const MAX_B64 = 1_400_000
const MAX_REF_B64 = 1_300_000 // the phone caps the reference at 960,000 bytes = 1,280,000 base64 characters
const REF_RATES = [16000, 22050, 24000, 44100, 48000]
const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/

type Setup = { id: string; label: string; source: string; addr: string | null }
type Part = { applied: Record<string, unknown>; failed: 'open' | 'read' | null; speech?: ReturnType<typeof measure> & { verdict: ReturnType<typeof verdict> }; echo?: number; cues?: number[]; flux?: Promise<FluxHeard | null> }
type Run = { id: string; build: string; setups: Setup[]; parts: Map<string, { 1?: Part; 2?: Part }> }

const fin = (n: number) => (Number.isFinite(n) ? n : null)
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export function addMicTest(app: Hono, deps: MicTestDeps, now: () => string): void {
  const runs = new Map<string, Run>()
  const dirOf = (id: string) => join(deps.dir, id)

  app.post('/api/desk/mictest/start', async (c) => {
    if (!deps.flux) return c.json({ error: 'voice not configured' }, 503)
    const b = await c.req.json().catch(() => null) as { placement?: unknown; build?: unknown; setups?: unknown } | null
    const bad = () => c.json({ error: 'bad start' }, 400)
    if (!b || b.placement !== 'in' || typeof b.build !== 'string' || b.build.length > 40) return bad()
    if (!Array.isArray(b.setups) || b.setups.length < 1 || b.setups.length > 10) return bad()
    const setups: Setup[] = []
    for (const s of b.setups) {
      if (!isObj(s) || typeof s.id !== 'string' || !ID_RE.test(s.id) || setups.some((x) => x.id === s.id)) return bad()
      if (typeof s.label !== 'string' || s.label.length < 1 || s.label.length > 60 || typeof s.source !== 'string' || !SOURCES.includes(s.source)) return bad()
      if (s.addr !== null && (typeof s.addr !== 'string' || s.addr.length > 40)) return bad()
      setups.push({ id: s.id, label: s.label, source: s.source, addr: s.addr })
    }
    const d = new Date(Date.parse(now()))
    const p = (n: number, w = 2) => String(n).padStart(w, '0')
    const id = `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}-${randomBytes(2).toString('hex')}`
    const run: Run = { id, build: b.build, setups, parts: new Map() }
    runs.set(id, run)
    mkdirSync(dirOf(id), { recursive: true })
    writeFileSync(join(dirOf(id), 'run.json'), JSON.stringify({ run: id, placement: 'in', build: run.build, setups, at: now() }))
    return c.json({ run: id })
  })

  app.post('/api/desk/mictest/:run/clip', async (c) => {
    const id = c.req.param('run')
    const run = RUN_RE.test(id) ? runs.get(id) : undefined
    if (!run) return c.json({ error: 'not found' }, 404)
    const b = await c.req.json().catch(() => null) as { setup?: unknown; part?: unknown; applied?: unknown; wavBase64?: unknown; cuesMs?: unknown; failed?: unknown; refBase64?: unknown; refRate?: unknown } | null
    if (b && ((typeof b.wavBase64 === 'string' && b.wavBase64.length > MAX_B64) || (typeof b.refBase64 === 'string' && b.refBase64.length > MAX_REF_B64))) return c.json({ error: 'too big' }, 413)
    const bad = () => c.json({ error: 'bad clip' }, 400)
    if (!b || typeof b.setup !== 'string' || !run.setups.some((s) => s.id === b.setup) || !isObj(b.applied)) return bad()
    // The reference (raw s16le mono: what Jarvis's track was given) is optional, but a bad one is refused, never dropped. Checked before any write.
    let ref: Buffer | null = null
    if (b.refBase64 !== undefined) {
      if (typeof b.refBase64 !== 'string' || !B64_RE.test(b.refBase64) || typeof b.refRate !== 'number' || !REF_RATES.includes(b.refRate)) return bad()
      ref = Buffer.from(b.refBase64, 'base64')
      if (!ref.length || ref.length % 2) return bad()
    }
    // An accepted take replaces its reference: with none, an older one must not stay beside the new take.
    const putRef = (file: string, data: Buffer | null) => (data ? writeFileSync(file, data) : rmSync(file, { force: true }))
    const refMeta = ref ? { refRate: b.refRate as number } : {}
    if (b.part !== 1 && b.part !== 2) return bad()
    const part = b.part as 1 | 2
    const slot = run.parts.get(b.setup) ?? {}
    const entry: Part = { applied: b.applied, failed: null }
    if (b.failed !== undefined) {
      if (b.failed !== 'open' && b.failed !== 'read') return bad()
      entry.failed = b.failed
    } else {
      if (typeof b.wavBase64 !== 'string') return bad()
      const w = readWav(Buffer.from(b.wavBase64, 'base64'))
      if (!w || w.rate !== 16000 || w.pcm.length < 16000 * 2 || w.pcm.length > 20 * 16000 * 2) return bad()
      const secMs = (w.pcm.length / 2 / 16000) * 1000
      const x = floats(w.pcm)
      if (part === 1) { const l = measure(x, w.rate); entry.speech = { ...l, verdict: verdict(l) } }
      else {
        const cues = b.cuesMs
        if (!Array.isArray(cues) || cues.length !== 1 || !Number.isInteger(cues[0]) || cues[0] < 3000 || cues[0] + 1500 > secMs) return bad()
        entry.cues = cues as number[]
        entry.echo = echoLeak(x, w.rate, cues[0])
        entry.flux = deps.flux!(fluxPcm(w.pcm)).catch(() => null)
      }
      const base = join(dirOf(id), `${b.setup}.part${part}`)
      writeFileSync(`${base}.wav`, Buffer.from(b.wavBase64, 'base64'))
      writeFileSync(`${base}.json`, JSON.stringify({ applied: b.applied, cuesMs: entry.cues ?? null, ...(part === 2 ? refMeta : {}) }))
    }
    if (part === 2) putRef(join(dirOf(id), `${b.setup}.part2.ref.pcm`), entry.failed ? null : ref)
    slot[part] = entry
    run.parts.set(b.setup, slot)
    return c.json({ ok: true })
  })

  app.post('/api/desk/mictest/:run/finish', async (c) => {
    const id = c.req.param('run')
    if (!RUN_RE.test(id)) return c.json({ error: 'not found' }, 404)
    const resultFile = join(dirOf(id), 'result.json')
    if (existsSync(resultFile)) return c.body(readFileSync(resultFile, 'utf8'), 200, { 'content-type': 'application/json' })
    const run = runs.get(id)
    if (!run) return existsSync(dirOf(id)) ? c.json({ error: 'run lost' }, 409) : c.json({ error: 'not found' }, 404)
    let rows: MicRow[] = []
    for (const s of run.setups) {
      const slot = run.parts.get(s.id) ?? {}
      const p1 = slot[1], p2 = slot[2]
      const heard = p2?.flux ? await p2.flux : null
      // any part that failed fails the row: a mic that broke in Part 1 is never auto-picked on its Part 2 alone (review r1)
      const failed: MicRow['failed'] = p1?.failed ?? p2?.failed ?? (p2 && p2.flux && !heard ? 'flux' : null)
      const part1: MicRow['part1'] = p1?.speech ? { verdict: p1.speech.verdict, speechDbfs: fin(p1.speech.speechDbfs), noiseDbfs: fin(p1.speech.noiseDbfs), snrDb: fin(p1.speech.snrDb), peakDbfs: fin(p1.speech.peakDbfs), clippingPct: p1.speech.clippingPct } : null
      let part2: MicRow['part2'] = null
      if (p2 && heard && p2.cues) {
        const m = matchStops(heard.stopsMs, p2.cues)
        const echo = p2.echo === -Infinity ? -120 : fin(p2.echo ?? NaN) // digital silence = the best echo, not missing data (review r1)
        const sp = part1?.speechDbfs ?? null
        part2 = { stops: m.heard, delaysMs: m.delaysMs, delayMs: m.delaysMs.length ? Math.round(m.delaysMs.reduce((a, b) => a + b, 0) / m.delaysMs.length) : null, echoDbfs: echo, echoOverVoiceDb: echo !== null && sp !== null ? echo - sp : null, extraStops: m.extra, transcript: heard.transcript, timeSource: heard.timeSource }
      }
      rows.push({ id: s.id, label: s.label, rank: null, failed, part1, part2, applied: p2?.applied ?? p1?.applied ?? {}, safe: false })
    }
    rows = rank(rows)
    const { pick, why: pickWhy } = autoPick(rows, 'in')
    const at = now()
    writeFileSync(join(dirOf(id), 'rows.jsonl'), rows.map((r) => JSON.stringify({ run: id, placement: 'in', at, ...r })).join('\n') + '\n')
    const result = { run: id, placement: 'in', build: run.build, rows, pick, pickWhy }
    writeFileSync(resultFile, JSON.stringify(result))
    console.log(`desk mictest: run ${id} build ${run.build}: ${rows.map((r) => `${r.id}=${r.part2 ? `${r.part2.stops}/1 echo ${r.part2.echoDbfs === null ? '-' : r.part2.echoDbfs.toFixed(1)} ${r.part1?.verdict ?? 'no voice'}` : r.failed ?? 'none'}`).join('; ')}; pick ${pick ?? 'none'}`)
    return c.json(result)
  })
}
