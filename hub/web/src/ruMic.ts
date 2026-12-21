import { toBase64 } from './photo'

const MIMES = ['audio/webm;codecs=opus', 'audio/ogg', 'audio/mp4']
const pick = () => (typeof MediaRecorder === 'undefined' ? undefined : MIMES.find((m) => MediaRecorder.isTypeSupported(m)))
export const micSupported = () => !!pick() && !!navigator.mediaDevices?.getUserMedia

/** One recording for the say-it drill. ready rejects when the mic is blocked or missing; stop() ends it (it ends by itself at maxMs) and resolves with the clip; cancel() drops it. */
export function record(maxMs = 6000): { ready: Promise<void>; stop(): Promise<{ mime: string; base64: string }>; cancel(): void } {
  let mr: MediaRecorder | null = null
  let stream: MediaStream | null = null
  let dead = false
  let timer = 0
  const chunks: Blob[] = []
  let finish!: (r: { mime: string; base64: string }) => void
  let fail!: (e: unknown) => void
  const done = new Promise<{ mime: string; base64: string }>((res, rej) => { finish = res; fail = rej })
  done.catch(() => {})
  const halt = () => { clearTimeout(timer); if (mr && mr.state === 'recording') mr.stop() }
  const ready = (async () => {
    const mime = pick()
    if (!mime) throw new Error('no recorder')
    stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    if (dead) { stream.getTracks().forEach((t) => t.stop()); return }
    mr = new MediaRecorder(stream, { mimeType: mime })
    mr.ondataavailable = (e) => chunks.push(e.data)
    mr.onstop = async () => {
      stream?.getTracks().forEach((t) => t.stop())
      if (dead) return
      try { finish({ mime, base64: await toBase64(new Blob(chunks, { type: mime })) }) } catch (e) { fail(e) }
    }
    mr.start()
    timer = window.setTimeout(halt, maxMs)
  })()
  return { ready, stop: () => { halt(); return done }, cancel: () => { dead = true; halt(); stream?.getTracks().forEach((t) => t.stop()) } }
}

// ---- hands-free: one tap, many tries (plan ru-handsfree-2026-11-26) ----
export type Clip = { mime: string; base64: string }
export const listenSupported = () => typeof AudioContext !== 'undefined' && 'createAnalyser' in AudioContext.prototype

const TRY_START = 150, TRY_END = 700, TRY_MAX = 6000, QUIET = 15_000, FLOOR_WINDOW = 2000

/** Cuts a stream of RMS levels (one per frame) into tries. */
function segmenter(frameMs: number) {
  // The 2 s before the tap were never heard: they count as silent, so speech straight after the tap cannot raise the floor.
  const win = Array<number>(FLOOR_WINDOW / frameMs).fill(0)
  let inTry = false, threshold = 0, above = 0, below = 0, len = 0, idle = 0
  return (level: number): 'start' | 'end' | 'quiet' | null => {
    win.push(level); win.shift()
    idle += frameMs
    if (inTry) {
      len += frameMs
      below = level < threshold ? below + frameMs : 0
      if (below < TRY_END && len < TRY_MAX) return null
      inTry = false; above = 0
      return 'end'
    }
    // Held for the whole try: a floor that followed the speech would cut a long try short.
    threshold = Math.max(0.02, 3 * [...win].sort((a, b) => a - b)[Math.floor(win.length / 10)])
    above = level > threshold ? above + frameMs : 0
    if (above >= TRY_START) { inTry = true; len = above; below = 0; idle = 0; return 'start' }
    return idle === QUIET ? 'quiet' : null
  }
}

/** The tries in a run of levels (times in ms), and when 15 s passed with no try start. */
export function segment(levels: number[], frameMs: number): { tries: { start: number; end: number }[]; quiet: number | null } {
  const next = segmenter(frameMs)
  const tries: { start: number; end: number }[] = []
  let start = 0, quiet: number | null = null
  levels.forEach((l, i) => {
    const e = next(l), t = (i + 1) * frameMs
    if (e === 'start') start = t - TRY_START
    else if (e === 'end') tries.push({ start, end: t })
    else if (e === 'quiet') quiet ??= t
  })
  return { tries, quiet }
}

/** Runs finished tries one at a time, in order. At most `max` wait. clear() drops them, and live() turns false for the running one. */
export function tryQueue<T>(run: (item: T, live: () => boolean) => Promise<void>, max = 5) {
  let gen = 0, running = -1
  let waiting: T[] = []
  const pump = async () => {
    const g = gen
    if (running === g) return
    running = g
    while (g === gen && waiting.length) await run(waiting.shift()!, () => g === gen)
    if (running === g) running = -1
  }
  return {
    push(item: T) { if (waiting.length < max) { waiting.push(item); void pump() } },
    clear() { gen++; waiting = [] },
  }
}

/** One mic session that cuts itself into tries. ready rejects when the mic is blocked or missing; stop() releases the mic and drops the unfinished try. */
export function listen(on: { onTry(clip: Promise<Clip>): void; onQuiet(): void; onError(): void }): { ready: Promise<void>; stop(): void } {
  let stream: MediaStream | null = null
  let ctx: AudioContext | null = null
  let mr: MediaRecorder | null = null
  let dead = false
  let timer = 0
  const stop = () => {
    dead = true
    clearInterval(timer)
    if (mr && mr.state === 'recording') mr.stop()
    stream?.getTracks().forEach((t) => t.stop())
    if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {})
  }
  const broke = () => { if (!dead) { stop(); on.onError() } }
  const ready = (async () => {
    const mime = pick()
    if (!mime) throw new Error('no recorder')
    stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    if (dead) return stop()
    const fresh = () => {
      const chunks: Blob[] = []
      const r = new MediaRecorder(stream!, { mimeType: mime })
      const clip = new Promise<Clip>((res, rej) => {
        r.ondataavailable = (e) => chunks.push(e.data)
        r.onstop = () => { void toBase64(new Blob(chunks, { type: mime })).then((base64) => res({ mime, base64 }), rej) }
      })
      clip.catch(() => {})
      r.onerror = broke
      r.start()
      mr = r
      return { r, clip }
    }
    try {
      ctx = new AudioContext()
      void ctx.resume()
      const an = ctx.createAnalyser()
      an.fftSize = 2048
      ctx.createMediaStreamSource(stream).connect(an)
      stream.getTracks().forEach((t) => { t.onended = broke })
      const buf = new Float32Array(an.fftSize)
      const next = segmenter(50)
      let cur = fresh()
      timer = window.setInterval(() => {
        try {
          an.getFloatTimeDomainData(buf)
          const e = next(Math.sqrt(buf.reduce((sum, v) => sum + v * v, 0) / buf.length))
          if (e === 'end') { const done = cur; done.r.stop(); cur = fresh(); on.onTry(done.clip) }
          else if (e === 'quiet') { stop(); on.onQuiet() }
        } catch { broke() }
      }, 50)
    } catch (e) { stop(); throw e }
  })()
  return { ready, stop }
}
