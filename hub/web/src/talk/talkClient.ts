import type { TalkMsg } from './talkView'

// The audio and socket side of Talk, moved from public/talk-test.html. One instance per talk; Talk again makes a new one.
export type TalkClient = {
  start(): Promise<void>
  end(): void
  cutIn(): void
  answer(id: number, yes: boolean): void
  hold(): void
  release(): void
}
export type TalkClientOpts = { onMessage(m: TalkMsg): void; onLevel(level: number): void }

const TAIL_MS = 300 // the mic stays open this long after he lets go, so his last word reaches Flux
const MIC_REFUSED = 'Hub needs the microphone. Allow it for this site in Chrome.'
const NO_MIC = 'No microphone found. Check Chrome can use it, then tap Talk again.'

export function createTalkClient(o: TalkClientOpts): TalkClient {
  let ws: WebSocket | undefined, micCtx: AudioContext | undefined, outCtx: AudioContext | undefined, player: AudioWorkletNode | undefined
  let stream: MediaStream | undefined, lock: WakeLockSentinel | null | undefined
  let over = false, open = false, tail: ReturnType<typeof setTimeout> | undefined
  let played = 0, enqueued = 0 // samples, her audio; a turn's mark is how much was queued before its first clause
  const marks: Record<number, number> = {}
  const ended: Record<number, boolean> = {}
  let flushing: number | null = null, markOf = 0
  let doneTurn: number | null = null

  const send = (m: Record<string, unknown>) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)) }
  // Everything she was sent has played: only now is she really finished.
  const checkDrained = () => { if (doneTurn !== null && played >= enqueued) { send({ type: 'drained', turn: doneTurn }); doneTurn = null } }

  function handle(d: Record<string, any>) {
    if (d.type === 'clause' && !(d.turn in marks)) marks[d.turn] = enqueued
    else if (d.type === 'duck') player?.port.postMessage({ gain: 0.2 })
    else if (d.type === 'restore') player?.port.postMessage({ gain: 1 })
    else if (d.type === 'flush') {
      flushing = d.turn
      markOf = marks[d.turn] ?? enqueued
      player?.port.postMessage({ flush: true })
    } else if (d.type === 'turnDone') { doneTurn = d.turn; checkDrained() }
    if (d.type === 'timing' || d.type === 'visemes') return // debugging data, and the desk robot's mouth shapes: the screen ignores both
    o.onMessage(d as TalkMsg) // first: stop() sends a bare 'ended', and this one carries the reason
    if (d.type === 'ended') stop(false)
  }

  const level = (buf: ArrayBuffer) => {
    const s = new Int16Array(buf)
    let sum = 0, n = 0
    for (let i = 0; i < s.length; i += 8) { sum += s[i] * s[i]; n++ }
    o.onLevel(n ? Math.min(1, Math.sqrt(sum / n) / 8000) : 0)
  }

  async function start() {
    // Android's default mic with processing on: tested on his Fold, her voice still plays in a connected headset. Picking the headset's mic by name heard him worse.
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    const devices = await navigator.mediaDevices.enumerateDevices() // names only appear after the mic grant
    // 2026-11-09: with a car/speaker on Bluetooth, her voice came through one speaker, quietly (likely Android call mode: mono, call volume). Try without echo cancelling; push-to-talk keeps her voice off the line unless he holds. Unproven: the 'devices' log shows what applied.
    // 2026-11-10: still quiet. Listen on the phone's own mic instead, so the earphones never switch to call mode (Robin chose this). Unproven until his Fold test.
    if (!over && devices.some((d) => d.kind === 'audioinput' && /bluetooth/i.test(d.label))) {
      const phone = devices.find((d) => d.kind === 'audioinput' && d.deviceId && !/bluetooth|speakerphone|^default$/i.test(d.label))
      stream.getTracks().forEach((t) => t.stop())
      stream = await navigator.mediaDevices.getUserMedia({ audio: { ...(phone ? { deviceId: { exact: phone.deviceId } } : {}), echoCancellation: false, noiseSuppression: true, autoGainControl: true } })
    }
    if (over) return stream.getTracks().forEach((t) => t.stop()) // End tapped while the mic was opening
    micCtx = new AudioContext({ sampleRate: 16000 })
    await micCtx.audioWorklet.addModule('/talk-test/capture.js')
    if (over) return // ended mid-start: stop() closed what existed, nothing more may open
    const node = new AudioWorkletNode(micCtx, 'capture')
    const silent = micCtx.createGain(); silent.gain.value = 0
    micCtx.createMediaStreamSource(stream).connect(node); node.connect(silent); silent.connect(micCtx.destination)
    outCtx = new AudioContext({ sampleRate: 24000 })
    await outCtx.audioWorklet.addModule('/talk-test/playback.js')
    if (over) return
    player = new AudioWorkletNode(outCtx, 'playback')
    // Her voice 2.5x louder; the compressor stops the boost clipping.
    const boost = outCtx.createGain(); boost.gain.value = 2.5
    const limit = outCtx.createDynamicsCompressor(); limit.threshold.value = -6; limit.ratio.value = 12
    player.connect(boost); boost.connect(limit); limit.connect(outCtx.destination)
    const track = stream.getAudioTracks()[0]
    const deviceReport = { type: 'devices', mic: track?.label ?? '', settings: track?.getSettings(), list: devices.map((d) => ({ kind: d.kind, label: d.label })) }
    let firstFor: number | null = null
    player.port.onmessage = (e) => {
      const m = e.data
      if (m.type === 'played') {
        played = m.played
        const t = Object.keys(marks).map(Number).sort((a, b) => b - a)[0]
        if (t !== undefined && t !== firstFor && played > marks[t] && !ended[t]) { firstFor = t; send({ type: 'firstSound', turn: t }) }
        checkDrained()
      } else if (m.type === 'flushed') {
        // Seconds of this turn that were really played: total played minus what was queued before it.
        const seconds = Math.max(0, m.played - markOf) / 24000
        send({ type: 'heard', turn: flushing, seconds })
        if (flushing !== null) ended[flushing] = true
        played = m.played; enqueued = m.played
        doneTurn = null
      }
    }
    await Promise.all([micCtx.resume(), outCtx.resume()])
    if (over) return
    const sock = ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/voice/talk`)
    sock.binaryType = 'arraybuffer'
    await new Promise<void>((ok, no) => { sock.onopen = () => ok(); sock.onerror = () => no(new Error('could not reach Hub')) })
    if (over) return sock.close()
    sock.onmessage = (m) => {
      if (typeof m.data === 'string') return handle(JSON.parse(m.data))
      const pcm = m.data as ArrayBuffer
      enqueued += pcm.byteLength / 2
      player?.port.postMessage({ pcm }, [pcm])
    }
    send(deviceReport)
    sock.onclose = (e) => { if (e.reason) o.onMessage({ type: 'error', message: `Closed: ${e.reason}` }); stop(false) }
    node.port.onmessage = (e) => {
      const buf = e.data as ArrayBuffer
      level(buf)
      // Key not held: same-length silence, so the voice connection stays open.
      if (sock.readyState === 1) sock.send(open ? buf : new ArrayBuffer(buf.byteLength))
    }
    o.onMessage({ type: 'ready' })
    await takeLock()
  }

  // A lock granted after the end is released at once.
  const takeLock = async () => {
    lock = await navigator.wakeLock?.request('screen').catch(() => null)
    if (over) void lock?.release?.()
  }

  function stop(tell: boolean) {
    if (over) return
    over = true
    clearTimeout(tail)
    document.removeEventListener('visibilitychange', onVisibility)
    if (tell) send({ type: 'end' })
    try { ws?.close() } catch { /* already closed */ }
    stream?.getTracks().forEach((t) => t.stop())
    void micCtx?.close(); void outCtx?.close(); void lock?.release?.()
    o.onLevel(0)
    o.onMessage({ type: 'ended' })
  }

  async function onVisibility() {
    if (document.visibilityState === 'hidden') { send({ type: 'end' }); stop(false) }
    else if (!over) await takeLock()
  }
  document.addEventListener('visibilitychange', onVisibility)

  return {
    start: () => start().catch((e: unknown) => {
      if (over) return
      const refused = e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'SecurityError')
      const noMic = e instanceof DOMException && e.name === 'NotFoundError'
      o.onMessage({ type: 'error', message: refused ? MIC_REFUSED : noMic ? NO_MIC : e instanceof Error ? e.message : 'Could not start' })
      stop(false)
    }),
    end: () => stop(true),
    cutIn: () => send({ type: 'cutIn' }),
    answer: (id, yes) => send({ type: 'answer', id, yes }),
    hold: () => { clearTimeout(tail); tail = undefined; open = true; send({ type: 'hold' }) },
    release: () => {
      clearTimeout(tail)
      tail = setTimeout(() => { tail = undefined; open = false; send({ type: 'release' }) }, TAIL_MS)
    },
  }
}
