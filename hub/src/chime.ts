// Jarvis's "done" sound on the desk, in place of a spoken line: two rising notes, in the talk socket's own format (24 kHz 16-bit LE mono PCM).
const RATE = 24_000, PEAK = 0.25 * 32767, FADE = 0.008 * RATE, END = Math.exp(-5)

function note(hz: number, ms: number): Buffer {
  const n = (RATE * ms) / 1000
  const b = Buffer.alloc(n * 2)
  for (let i = 0; i < n; i++) {
    const decay = (Math.exp((-5 * i) / (n - 1)) - END) / (1 - END) // 1 at the start, exactly 0 on the last sample
    b.writeInt16LE(Math.round(PEAK * Math.min(1, i / FADE) * decay * Math.sin((2 * Math.PI * hz * i) / RATE)), i * 2)
  }
  return b
}

export const CHIME: Buffer = Buffer.concat([note(660, 130), note(880, 170)])
