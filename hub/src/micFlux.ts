import { WebSocket } from 'ws'

// Deepgram Flux on a recorded file, the way live talk hears it (same URL as conversation.ts: key terms Jarvis and stop).
// Audio goes in at real-time pace so the turn model behaves as on a call. Returns when each "stop" was heard.
export const FLUX_FILE_URL = 'wss://api.deepgram.com/v2/listen?model=flux-general-en&encoding=linear16&sample_rate=16000&keyterm=Brixo&keyterm=Jarvis&keyterm=stop'
export type FluxHeard = { stopsMs: number[]; transcript: string; timeSource: 'window' | 'sent' }

const PIECE = 2560 // 80 ms of 16 kHz 16-bit mono
const TAIL_PIECES = 25 // 2 s of zeros so the last turn can end
const TOTAL_MS = 40_000

export function fluxFile(pcm: Buffer, o: { key: string; url?: string; pace?: (ms: number) => Promise<void>; settleMs?: number }): Promise<FluxHeard> {
  const pace = o.pace ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)))
  const settleMs = o.settleMs ?? 3000
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(o.url ?? FLUX_FILE_URL, { headers: { Authorization: `Token ${o.key}` } })
    let bytesSent = 0, allSent = false, finished = false
    let highest = 0, usedFallback = false
    const stopsMs: number[] = []
    const ended: string[] = []
    let open = ''
    let settle: ReturnType<typeof setTimeout> | undefined
    const done = (err?: Error) => {
      if (finished) return
      finished = true
      clearTimeout(total); if (settle) clearTimeout(settle)
      try { ws.close() } catch { /* already closed */ }
      if (err) return reject(err)
      resolve({ stopsMs, transcript: [...ended, ...(open ? [open] : [])].join(' ').slice(0, 300), timeSource: usedFallback ? 'sent' : 'window' })
    }
    const total = setTimeout(() => done(new Error('flux')), TOTAL_MS)
    ws.on('error', () => done(new Error('flux')))
    ws.on('close', (code) => done(allSent && (code === 1000 || code === 1005) ? undefined : new Error('flux'))) // an error close after upload is a Flux failure, not zero stops (review r1)
    ws.on('message', (data) => {
      let m: { type?: string; event?: string; transcript?: string; audio_window_end?: unknown }
      try { m = JSON.parse(data.toString()) } catch { return }
      if (m.type === 'Error') return done(new Error('flux')) // an error message is a failure, never a zero-stop score (review r3)
      if (m.type !== 'TurnInfo') return
      if (m.event === 'StartOfTurn') { highest = 0; open = ''; return }
      const text = typeof m.transcript === 'string' ? m.transcript : ''
      const count = (text.toLowerCase().match(/[a-z']+/g) ?? []).filter((w) => w === 'stop').length
      if (count > highest) {
        const w = m.audio_window_end
        const t = typeof w === 'number' && Number.isFinite(w) ? Math.round(w * 1000) : (usedFallback = true, Math.round(bytesSent / 32))
        for (let i = highest; i < count; i++) stopsMs.push(t)
        highest = count
      }
      if (m.event === 'EndOfTurn') { if (text) ended.push(text); open = '' } else open = text
    })
    ws.on('open', async () => {
      try {
        const zeros = Buffer.alloc(PIECE)
        for (let i = 0; i < pcm.length; i += PIECE) { const p = pcm.subarray(i, i + PIECE); ws.send(p); bytesSent += p.length; await pace(80); if (finished) return }
        for (let i = 0; i < TAIL_PIECES; i++) { ws.send(zeros); bytesSent += PIECE; await pace(80); if (finished) return }
        allSent = true
        ws.send(JSON.stringify({ type: 'CloseStream' }))
        settle = setTimeout(() => done(), settleMs)
      } catch { done(new Error('flux')) }
    })
  })
}
