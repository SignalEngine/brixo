// Her voice: a queue of 24 kHz 16-bit samples played out, with a smooth volume change and a played-sample count.
class Playback extends AudioWorkletProcessor {
  constructor() {
    super()
    this.q = []; this.head = 0; this.played = 0; this.sent = 0
    this.gain = 1; this.target = 1
    this.port.onmessage = (e) => {
      const m = e.data
      if (m.pcm) this.q.push(new Int16Array(m.pcm))
      else if (m.flush) { this.q = []; this.head = 0; this.port.postMessage({ type: 'flushed', played: this.played }) }
      else if ('gain' in m) this.target = m.gain
    }
  }
  process(_in, outputs) {
    const out = outputs[0][0]
    const step = 1 / (sampleRate * 0.03) // full swing in about 30 ms: no clicks
    for (let i = 0; i < out.length; i++) {
      this.gain += Math.max(-step, Math.min(step, this.target - this.gain))
      const cur = this.q[0]
      if (!cur) { out[i] = 0; continue }
      out[i] = (cur[this.head++] / 32768) * this.gain
      this.played++
      if (this.head >= cur.length) { this.q.shift(); this.head = 0; if (!this.q.length) this.port.postMessage({ type: 'played', played: this.played }) }
    }
    if (this.played - this.sent >= 2400) { this.sent = this.played; this.port.postMessage({ type: 'played', played: this.played }) }
    return true
  }
}
registerProcessor('playback', Playback)
