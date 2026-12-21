// Mic -> 80 ms chunks of 16-bit PCM for Flux. The AudioContext runs at 16 kHz, so 1280 samples = 80 ms.
class Capture extends AudioWorkletProcessor {
  buf = new Int16Array(1280); n = 0
  process(inputs) {
    for (const s of inputs[0]?.[0] ?? []) {
      // Faint noise: Flux split and lost words at the phone mic's exact-zero gaps, and heard them better with this.
      this.buf[this.n++] = Math.max(-32768, Math.min(32767, s * 32767 + (Math.random() - 0.5) * 12))
      if (this.n === 1280) { this.port.postMessage(this.buf.slice(0).buffer); this.n = 0 }
    }
    return true
  }
}
registerProcessor('capture', Capture)
