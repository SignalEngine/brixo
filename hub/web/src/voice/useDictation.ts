import { useEffect, useRef, useState } from 'preact/hooks'
import { emptyLive, foldDeepgram, liveText, spoken, type Live } from '../liveVoice'

const MIMES = ['audio/webm;codecs=opus', 'audio/ogg', 'audio/mp4']
const MAX_REC_MS = 60_000
const voiceUrl = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/voice/stream`
const CLOSE_WAIT_MS = 3000

// One tap-to-talk session.
interface Rec { mr: MediaRecorder; timer: number; stream: MediaStream; cancelled: boolean; chunks: Blob[]; sent: number; mime: string; ws: WebSocket | null; live: Live; base: string }

const LIVE_UNAVAILABLE = 'Live words unavailable — try again'

export function useDictation(o: {
  getBase: () => string
  setText: (text: string) => void
  setMsg: (message: string | null) => void
  onWords: (words: string) => void
  onAudio?: (blob: Blob, mime: string) => void
}) {
  const { setText, setMsg, onAudio } = o
  const micBlocked = onAudio
    ? "Mic blocked — use the keyboard's mic instead"
    : 'Mic blocked — allow it in Settings > Apps > Brixo'
  const [recording, setRecording] = useState(false)
  const [stopping, setStopping] = useState(false) // live Stop is flushing Deepgram: mic key stays disabled
  const [startingMic, setStartingMic] = useState(false)
  const rec = useRef<Rec | null>(null)
  const starting = useRef<{ cancelled: boolean } | null>(null)
  const alive = useRef(true)
  // Closing the sheet mid-recording discards it: mic off, nothing uploaded.
  useEffect(() => () => {
    alive.current = false
    const r = rec.current
    if (!r) return
    r.cancelled = true; clearTimeout(r.timer)
    if (r.mr.state !== 'inactive') r.mr.stop()
    r.stream.getTracks().forEach((t) => t.stop())
    r.ws?.close()
  }, [])

  const stopRec = () => { if (rec.current) { clearTimeout(rec.current.timer); if (rec.current.mr.state !== 'inactive') rec.current.mr.stop() } }
  // Cancel: mic off, socket closed, nothing sent.
  const cancel = (keepText = false) => {
    if (starting.current) starting.current.cancelled = true
    const r = rec.current
    if (!r) return
    r.cancelled = true; clearTimeout(r.timer)
    if (r.mr.state !== 'inactive') r.mr.stop()
    r.stream.getTracks().forEach((t) => t.stop())
    r.ws?.close()
    rec.current = null; setRecording(false); setStopping(false); if (!keepText) setText(r.base); setMsg(null)
  }
  // The Add sheet keeps recording for upload. Chat stops when live transcription fails.
  const toUpload = (r: Rec) => {
    const ws = r.ws
    if (!ws) return
    ws.onmessage = ws.onerror = ws.onclose = null
    ws.close()
    r.ws = null
    setText(r.base)
    if (onAudio) setMsg('Live words unavailable — recording instead')
    else {
      stopRec()
      setMsg(LIVE_UNAVAILABLE)
    }
  }

  const toggle = async () => {
    if (recording) return stopRec()
    if (starting.current || stopping) return
    const mime = MIMES.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m))
    if (!mime) return setMsg(micBlocked)
    let stream: MediaStream
    const request = { cancelled: false }
    starting.current = request
    if (!onAudio) setStartingMic(true)
    const base = o.getBase()
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      if (alive.current && !request.cancelled) setMsg(micBlocked)
      return
    } finally {
      starting.current = null
      if (alive.current && !onAudio) setStartingMic(false)
    }
    if (!alive.current || request.cancelled) return void stream.getTracks().forEach((t) => t.stop()) // sheet closed while the permission prompt was open
    let mr: MediaRecorder
    try { mr = new MediaRecorder(stream, { mimeType: mime }) } catch { stream.getTracks().forEach((t) => t.stop()); return setMsg(micBlocked) }
    const r: Rec = { mr, stream, cancelled: false, chunks: [], sent: 0, mime, ws: null, live: emptyLive(), base, timer: window.setTimeout(stopRec, MAX_REC_MS) }
    rec.current = r
    // Every chunk is kept; whatever the socket hasn't seen yet goes out, in order, once it is open.
    const flush = () => { const ws = r.ws; while (ws && ws.readyState === WebSocket.OPEN && r.sent < r.chunks.length) { const c = r.chunks[r.sent++]; if (c.size) ws.send(c) } }
    mr.ondataavailable = (e) => { if (r.ws || onAudio) { r.chunks.push(e.data); flush() } }
    mr.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop())
      if (r.cancelled) return
      setRecording(false)
      const ws = r.ws
      if (!ws) {
        if (rec.current === r) rec.current = null
        if (onAudio) onAudio(new Blob(r.chunks, { type: mime }), mime)
        return
      }
      // Live: ask Deepgram to flush, wait for it to close (max 3 s), then submit the words like typed text.
      setStopping(true)
      await new Promise<void>((done) => {
        const t = window.setTimeout(done, CLOSE_WAIT_MS)
        ws.onclose = () => { clearTimeout(t); done() }
        if (ws.readyState === WebSocket.OPEN) { flush(); ws.send(JSON.stringify({ type: 'CloseStream' })) } else done()
      })
      ws.close()
      if (alive.current && rec.current === r) setStopping(false)
      if (r.cancelled) return
      if (rec.current === r) rec.current = null
      if (!spoken(r.live)) { setText(r.base); return setMsg("Didn't catch anything — try again") }
      const words = liveText(r.live, r.base)
      setText(words)
      o.onWords(words)
    }
    if (typeof WebSocket !== 'undefined') {
      try {
        const ws = new WebSocket(voiceUrl())
        r.ws = ws
        ws.onopen = flush
        ws.onmessage = (e) => { r.live = foldDeepgram(r.live, String(e.data)); if (!r.cancelled) setText(liveText(r.live, r.base)) }
        // an error or early close with no words yet falls back to recording; after words it just ends the live part
        ws.onerror = ws.onclose = () => { if (r.ws === ws && !spoken(r.live) && mr.state === 'recording') toUpload(r) }
      } catch { r.ws = null }
    }
    if (!r.ws && !onAudio) {
      rec.current = null
      clearTimeout(r.timer)
      stream.getTracks().forEach((t) => t.stop())
      setMsg(LIVE_UNAVAILABLE)
      return
    }
    if (!r.ws) setMsg(typeof WebSocket === 'undefined' ? 'Live words unavailable — recording instead' : null)
    mr.start(250)
    setRecording(true)
    if (r.ws) setMsg(null)
  }

  return { recording, stopping: stopping || startingMic, toggle, cancel }
}
