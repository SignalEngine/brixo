// Mic test grading. Pure: no I/O. A port of millbrook's mics.py measure()/verdict() plus the stop-counting and ranking rules
// (docs/superpowers/plans/2026-11-16-desk-mic-test.md, Task 1).
export type Levels = { peakDbfs: number; speechDbfs: number; rmsDbfs: number; noiseDbfs: number; clippingPct: number; snrDb: number }
export type Verdict = 'Good' | 'Noisy' | 'Too quiet' | 'Too loud' | 'Nothing heard' | 'Dead mic'
export const CUES_MS = [4000, 8500, 13000]
const WINDOW_MS = 1500
const FRAME_MS = 20

export type MicRow = {
  id: string; label: string; rank: number | null
  failed: null | 'open' | 'read' | 'flux'
  part1: { verdict: Verdict; speechDbfs: number | null; noiseDbfs: number | null; snrDb: number | null; peakDbfs: number | null; clippingPct: number } | null
  part2: { stops: number; delaysMs: number[]; delayMs: number | null; echoDbfs: number | null; echoOverVoiceDb: number | null; extraStops: number; transcript: string; timeSource: 'window' | 'sent' } | null
  applied: Record<string, unknown>
  safe: boolean
}

// 16-bit mono PCM WAV only. Anything else is null.
export function readWav(buf: Buffer): { rate: number; pcm: Buffer } | null {
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return null
  let rate = 0, ok = false
  let pos = 12
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4)
    const size = buf.readUInt32LE(pos + 4)
    const body = pos + 8
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > buf.length) return null
      ok = buf.readUInt16LE(body) === 1 && buf.readUInt16LE(body + 2) === 1 && buf.readUInt16LE(body + 14) === 16
      rate = buf.readUInt32LE(body + 4)
    } else if (id === 'data') {
      if (!ok) return null
      const end = Math.min(buf.length, body + size)
      return { rate, pcm: buf.subarray(body, end - ((end - body) % 2)) }
    }
    pos = body + size + (size % 2)
  }
  return null
}

export function floats(pcm: Buffer): Float64Array {
  const n = pcm.length >> 1
  const x = new Float64Array(n)
  for (let i = 0; i < n; i++) x[i] = pcm.readInt16LE(i * 2) / 32768
  return x
}

const db = (v: number) => (v > 0 ? 20 * Math.log10(v) : -Infinity)
// numpy's default: linear between neighbours.
function percentile(sorted: number[], p: number): number {
  const idx = (p / 100) * (sorted.length - 1)
  const lo = Math.floor(idx), hi = Math.ceil(idx)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)
}

export function measure(x: Float64Array, rate: number): Levels {
  if (x.length === 0) return { peakDbfs: -Infinity, speechDbfs: -Infinity, rmsDbfs: -Infinity, noiseDbfs: -Infinity, clippingPct: 0, snrDb: 0 }
  let peak = 0, sq = 0, clip = 0
  for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > peak) peak = a; sq += x[i] * x[i]; if (a >= 0.99) clip++ }
  const rms = Math.sqrt(sq / x.length)
  const frameLen = Math.max(1, Math.floor((rate * FRAME_MS) / 1000))
  const count = Math.floor(x.length / frameLen)
  let noise = rms, speech = rms
  if (count > 0) {
    const fr: number[] = []
    for (let f = 0; f < count; f++) { let s = 0; for (let i = f * frameLen; i < (f + 1) * frameLen; i++) s += x[i] * x[i]; fr.push(Math.sqrt(s / frameLen)) }
    const sorted = [...fr].sort((a, b) => a - b)
    noise = percentile(sorted, 10)
    const p75 = percentile(sorted, 75)
    const top = fr.filter((v) => v >= p75)
    speech = top.reduce((a, b) => a + b, 0) / top.length
  }
  const rmsDb = db(rms), noiseDb = db(noise)
  const snr = rmsDb === -Infinity ? 0 : noiseDb === -Infinity ? Infinity : rmsDb - noiseDb
  return { peakDbfs: db(peak), speechDbfs: db(speech), rmsDbfs: rmsDb, noiseDbfs: noiseDb, clippingPct: (clip / x.length) * 100, snrDb: snr }
}

export function verdict(l: Levels): Verdict {
  if (!(l.peakDbfs >= -80)) return 'Dead mic'
  if (l.clippingPct > 0.1) return 'Too loud'
  if (l.speechDbfs < -45) return 'Nothing heard'
  if (l.speechDbfs < -32) return 'Too quiet'
  if (l.snrDb < 15) return 'Noisy'
  return 'Good'
}

// How loud Jarvis's own voice is in the mic: the 3 s before the first cue, while he talks and Robin is quiet.
export function echoLeak(x: Float64Array, rate: number, firstCueMs: number): number {
  const a = Math.max(0, Math.round(((firstCueMs - 3000) * rate) / 1000)), b = Math.round((firstCueMs * rate) / 1000)
  return measure(x.subarray(a, b), rate).speechDbfs
}

export function matchStops(stopsMs: number[], cuesMs: number[]): { heard: number; delaysMs: number[]; extra: number } {
  const left = [...stopsMs].sort((a, b) => a - b)
  const delaysMs: number[] = []
  for (const cue of cuesMs) {
    const i = left.findIndex((s) => Math.abs(s - cue) <= WINDOW_MS)
    if (i >= 0) { delaysMs.push(left[i] - cue); left.splice(i, 1) }
  }
  return { heard: delaysMs.length, delaysMs, extra: left.length }
}

// Live-talk check: a stop counts for a cue when Flux heard it at the cue or up to withinMs after it. Each stop and each cue counts once.
export function stopsAfter(stopsMs: number[], cuesMs: number[], withinMs: number): { heard: number; delaysMs: number[] } {
  const left = [...stopsMs].sort((a, b) => a - b)
  const delaysMs: number[] = []
  for (const cue of cuesMs) {
    const i = left.findIndex((s) => s >= cue && s - cue <= withinMs)
    if (i >= 0) { delaysMs.push(left[i] - cue); left.splice(i, 1) }
  }
  return { heard: delaysMs.length, delaysMs }
}

// What the talk path sends Flux: Pcm.kt louder() with gain 4, plus faint noise (TalkSocket.kt pcm()).
export function fluxPcm(pcm: Buffer, rnd: () => number = Math.random): Buffer {
  const out = Buffer.alloc(pcm.length - (pcm.length % 2))
  for (let i = 0; i < out.length; i += 2) {
    const x = (pcm.readInt16LE(i) * 4) / 32768
    const y = Math.abs(x) > 0.5 ? Math.sign(x) * (0.5 + (Math.abs(x) - 0.5) / 12) : x
    const lo = Math.max(-32768, Math.min(32767, Math.trunc(y * 32768)))
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.trunc(lo + (rnd() - 0.5) * 12))), i)
  }
  return out
}

// What the talk path sends Flux from the Bluetooth speaker's own mic: Pcm.kt hard() with gain 4 (a plain limit, no soft knee), plus the same faint noise.
export function fluxPcmBt(pcm: Buffer, rnd: () => number = Math.random): Buffer {
  const out = Buffer.alloc(pcm.length - (pcm.length % 2))
  for (let i = 0; i < out.length; i += 2) {
    const lo = Math.max(-32768, Math.min(32767, pcm.readInt16LE(i) * 4))
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.trunc(lo + (rnd() - 0.5) * 12))), i)
  }
  return out
}

const ORDER: Verdict[] = ['Good', 'Noisy', 'Too quiet', 'Too loud', 'Nothing heard', 'Dead mic']

export function rank(rows: MicRow[]): MicRow[] {
  const done = rows.map((r, i) => ({ r, i })).filter((e) => e.r.part2 && !e.r.failed) // a failed row is never ranked or safe (review r1)
  const rest = rows.filter((r) => !r.part2 || r.failed)
  done.sort((a, b) => {
    const p = a.r.part2!, q = b.r.part2!
    if (p.stops !== q.stops) return q.stops - p.stops
    const ea = p.echoDbfs === null ? Infinity : Math.round(p.echoDbfs), eb = q.echoDbfs === null ? Infinity : Math.round(q.echoDbfs)
    if (ea !== eb) return ea - eb
    const va = a.r.part1 ? ORDER.indexOf(a.r.part1.verdict) : 99, vb = b.r.part1 ? ORDER.indexOf(b.r.part1.verdict) : 99
    if (va !== vb) return va - vb
    const sa = a.r.part1?.snrDb ?? -Infinity, sb = b.r.part1?.snrDb ?? -Infinity
    if (sa !== sb) return sb - sa
    return a.i - b.i
  })
  const okRow = (r: MicRow) => (r.failed ? null : r.part2)
  const commRow = rows.find((r) => r.id === 'comm')
  const comm = commRow ? okRow(commRow) : null
  const out = [...done.map((e) => e.r), ...rest]
  out.forEach((r, i) => {
    const p = okRow(r)
    r.rank = p ? i + 1 : null
    if (r.id === 'comm') r.safe = !!p
    else r.safe = !!(p && comm && p.stops >= 1 && p.stops >= comm.stops && p.echoDbfs !== null && comm.echoDbfs !== null && p.echoDbfs <= comm.echoDbfs + 6)
  })
  return out
}

// An external mic (USB, Bluetooth) attached for the test: ranked beside the phone's own setups. The phone gives these ids.
// USB inputs ('ext-usb', 'ext-usbset') can be picked like any setup; Bluetooth ones (call audio) are measured only, never picked.
export const isExternal = (id: string) => id.startsWith('ext-')
export const measuredOnly = (id: string) => isExternal(id) && !id.startsWith('ext-usb')

export function autoPick(rows: MicRow[], placement: 'in' | 'out' | 'known'): { pick: string | null; why: string } {
  if (placement !== 'in') return { pick: null, why: 'Out-of-casing runs never change the mic.' }
  const comm = rows.find((r) => r.id === 'comm')
  if (!comm?.part2) return { pick: null, why: 'The default setup could not be measured.' }
  const win = rows.filter((r) => r.rank !== null && !measuredOnly(r.id)).sort((a, b) => a.rank! - b.rank!)[0] // the best of the setups Jarvis can use
  if (!win?.part2 || win.part2.stops === 0) return { pick: null, why: rows.some((r) => measuredOnly(r.id)) ? 'None of the setups Brixo can use heard your stop.' : 'No setup heard your stop.' }
  if (win.id === 'comm') return { pick: 'comm', why: 'The default mic is the best.' }
  if (!win.safe) {
    const w = win.part2.echoDbfs, c = comm.part2.echoDbfs
    if (w === null || c === null) return { pick: null, why: `The best setup (${win.label}) could not be compared with the default.` }
    return { pick: null, why: `The best setup (${win.label}) let ${Math.round(w - c)} dB more of Brixo's own voice through than the default.` }
  }
  return { pick: win.id, why: `${win.label} heard ${win.part2.stops} of 1 stop (default ${comm.part2.stops} of 1).` }
}
