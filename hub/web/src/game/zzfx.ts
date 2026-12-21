// ZzFX - Zuper Zmall Zound Zynth - MIT License - Copyright 2019 Frank Force
// https://github.com/KilledByAPixel/ZzFX
// Trimmed to the one call Hub needs: a short sine/square blip at a given pitch (volume, randomness, frequency, attack, sustain, release, shape).
let ctx: AudioContext | null = null

export function zzfx(volume = 1, randomness = 0.05, frequency = 220, attack = 0, sustain = 0, release = 0.1, shape = 0): void {
  const C = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext
  if (!C) return
  ctx ??= new C()
  const rate = ctx.sampleRate, n = Math.max(1, Math.floor(rate * (attack + sustain + release)))
  const f = (frequency * (1 + randomness * (Math.random() * 2 - 1))) * 2 * Math.PI / rate
  const buf = ctx.createBuffer(1, n, rate), d = buf.getChannelData(0)
  const a = Math.floor(attack * rate), s = Math.floor(sustain * rate)
  for (let i = 0; i < n; i++) {
    const env = i < a ? i / (a || 1) : i < a + s ? 1 : 1 - (i - a - s) / (n - a - s || 1)
    const w = Math.sin(i * f)
    d[i] = volume * env * (shape === 1 ? (w > 0 ? 1 : -1) * 0.5 : w)
  }
  const src = ctx.createBufferSource()
  src.buffer = buf
  src.connect(ctx.destination)
  src.start()
}
