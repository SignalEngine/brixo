import { describe, expect, it } from 'vitest'
import { CUES_MS, autoPick, type Verdict, echoLeak, fluxPcm, fluxPcmBt, matchStops, measure, rank, stopsAfter, verdict, type MicRow } from '../src/micGrade.js'

const RATE = 16000
// 16-entry sine table: sample n = A * sin(2pi(n % 16)/16). 10 s = 500 frames of 20 ms; the first `loud` frames are loud.
function sig(loudA: number, quietA: number, loud = 130, frames = 500): Float64Array {
  const x = new Float64Array(frames * 320)
  for (let n = 0; n < x.length; n++) x[n] = (n < loud * 320 ? loudA : quietA) * Math.sin((2 * Math.PI * (n % 16)) / 16)
  return x
}
const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 1)

describe('measure and verdict', () => {
  it('a pause is not a quiet mic', () => {
    const l = measure(sig(0.04, 0.0002), RATE)
    close(l.speechDbfs, -30.97); close(l.noiseDbfs, -76.99); close(l.rmsDbfs, -36.82); close(l.snrDb, 40.17); close(l.peakDbfs, -27.96)
    expect(verdict(l)).toBe('Good')
  })
  it('quiet speech is too quiet, very quiet is nothing heard', () => {
    const a = measure(sig(0.02, 0.0002), RATE); close(a.speechDbfs, -36.99); expect(verdict(a)).toBe('Too quiet')
    const b = measure(sig(0.005, 0.0002), RATE); close(b.speechDbfs, -49.03); expect(verdict(b)).toBe('Nothing heard')
  })
  it('lots of background is noisy', () => {
    const l = measure(sig(0.04, 0.01), RATE); close(l.snrDb, 6.9); expect(verdict(l)).toBe('Noisy')
  })
  it('clipping over 0.1% is too loud, exactly 0.1% is not', () => {
    const x = sig(0.04, 0.0002); const y = x.slice(); const z = x.slice()
    for (let i = 0; i < 320; i++) y[x.length - 1 - i] = 1
    for (let i = 0; i < 160; i++) z[x.length - 1 - i] = 1
    const ly = measure(y, RATE); close(ly.clippingPct, 0.2); expect(verdict(ly)).toBe('Too loud')
    expect(verdict(measure(z, RATE))).not.toBe('Too loud')
  })
  it('silence, a hum below -80 dBFS and no samples are a dead mic', () => {
    expect(verdict(measure(new Float64Array(16000), RATE))).toBe('Dead mic')
    expect(verdict(measure(sig(0.00005, 0.00005), RATE))).toBe('Dead mic')
    expect(verdict(measure(new Float64Array(0), RATE))).toBe('Dead mic')
  })
})

describe('echoLeak and matchStops', () => {
  it('echo is the speech level in the 3 s before the first cue', () => {
    const x = new Float64Array(15 * RATE)
    for (let n = 0; n < x.length; n++) { const ms = n / 16; x[n] = (ms >= 1000 && ms < 4000 ? 0.01 : 0.2) * Math.sin((2 * Math.PI * (n % 16)) / 16) }
    close(echoLeak(x, RATE, 4000), -43.01)
  })
  it('three stops just after the cues', () => {
    expect(matchStops([4600, 9000, 13400], CUES_MS)).toEqual({ heard: 3, delaysMs: [600, 500, 400], extra: 0 })
  })
  it('the window is +-1500 ms', () => {
    expect(matchStops([5500], CUES_MS).heard).toBe(1)
    expect(matchStops([5501], CUES_MS).heard).toBe(0)
  })
  it('two stops in one window count once; a stray stop is extra', () => {
    expect(matchStops([4100, 4200], CUES_MS)).toMatchObject({ heard: 1, extra: 1 })
    expect(matchStops([2400], CUES_MS)).toMatchObject({ heard: 0, extra: 1 })
  })
})

describe('fluxPcm', () => {
  it('is the talk path: x4 with a soft limit', () => {
    const src = Buffer.alloc(12); [40, -40, 0, 1000, 8192, -8192].forEach((v, i) => src.writeInt16LE(v, i * 2))
    const out = fluxPcm(src, () => 0.5)
    expect([0, 1, 2, 3, 4, 5].map((i) => out.readInt16LE(i * 2))).toEqual([160, -160, 0, 4000, 17749, -17749])
  })
})

describe('fluxPcmBt and stopsAfter (the Bluetooth speaker mic in live talk)', () => {
  it('is the Bluetooth talk path: x4 with a plain limit, no knee (the same numbers as PcmTest.kt)', () => {
    const vals = [40, -40, 0, 1000, 8191, 8192, -8192, 20000, -32768]
    const src = Buffer.alloc(vals.length * 2); vals.forEach((v, i) => src.writeInt16LE(v, i * 2))
    const out = fluxPcmBt(src, () => 0.5)
    expect(vals.map((_, i) => out.readInt16LE(i * 2))).toEqual([160, -160, 0, 4000, 32764, 32767, -32768, 32767, -32768])
  })
  it('the faint noise is at most 6 either way and never wraps', () => {
    const src = Buffer.alloc(4); src.writeInt16LE(8192, 0); src.writeInt16LE(-8192, 2)
    expect(fluxPcmBt(src, () => 0.999).readInt16LE(0)).toBe(32767)
    expect(fluxPcmBt(src, () => 0).readInt16LE(2)).toBe(-32768)
    const one = Buffer.alloc(2); one.writeInt16LE(100, 0)
    expect(fluxPcmBt(one, () => 0).readInt16LE(0)).toBe(394)
  })
  it('a stop counts from its cue to 2.5 s after it, once', () => {
    expect(stopsAfter([5280, 9920, 15400], CUES_MS, 2500)).toEqual({ heard: 3, delaysMs: [1280, 1420, 2400] })
    expect(stopsAfter([6500], CUES_MS, 2500).heard).toBe(1)
    expect(stopsAfter([6501], CUES_MS, 2500).heard).toBe(0)
    expect(stopsAfter([3999], CUES_MS, 2500).heard).toBe(0) // before the cue: not his answer to it
    expect(stopsAfter([4100, 4200], CUES_MS, 2500).heard).toBe(1)
  })
})

const row = (id: string, stops: number | null, echo: number | null, o: Partial<MicRow> = {}, v: MicRow['part1'] = null): MicRow => ({
  id, label: id, rank: null, failed: null, part1: v, applied: {}, safe: false,
  part2: stops === null ? null : { stops, delaysMs: [], delayMs: null, echoDbfs: echo, echoOverVoiceDb: null, extraStops: 0, transcript: '', timeSource: 'window' }, ...o,
})
const p1 = (verdict: Verdict, snrDb: number): MicRow['part1'] => ({ verdict, speechDbfs: -30, noiseDbfs: -60, snrDb, peakDbfs: -20, clippingPct: 0 })

describe('rank and autoPick', () => {
  it('more stops first, then less echo', () => {
    const rows = rank([row('comm', 1, -50), row('comm-back', 3, -47), row('raw', 3, -20)])
    expect(rows.map((r) => r.id)).toEqual(['comm-back', 'raw', 'comm'])
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3])
    expect(autoPick(rows, 'in').pick).toBe('comm-back')
  })
  it('a winner with much more of Jarvis in the mic is not picked', () => {
    const r = rank([row('comm', 1, -50), row('raw', 3, -20)])
    const a = autoPick(r, 'in'); expect(a.pick).toBeNull(); expect(a.why).toContain('30 dB')
  })
  it('the +6 dB rule uses the exact numbers', () => {
    expect(autoPick(rank([row('comm', 1, -50), row('raw', 3, -44)]), 'in').pick).toBe('raw')
    expect(autoPick(rank([row('comm', 1, -50), row('raw', 3, -43.9)]), 'in').pick).toBeNull()
  })
  it('stay-put cases', () => {
    expect(autoPick(rank([row('comm', 3, -50), row('raw', 2, -60)]), 'in').pick).toBe('comm')
    expect(autoPick(rank([row('comm', null, null, { failed: 'open' }), row('raw', 3, -60)]), 'in').pick).toBeNull()
    expect(autoPick(rank([row('comm', 0, -50), row('raw', 0, -60)]), 'in').pick).toBeNull()
    expect(autoPick(rank([row('comm', 1, -50), row('raw', 3, -60)]), 'out').pick).toBeNull()
  })
  it('a USB mic is picked like a built-in setup; a Bluetooth mic is ranked but never picked', () => {
    const usb = rank([row('comm', 1, -50), row('comm-back', 2, -50), row('ext-usb-jabra', 3, -50)])
    expect(usb.map((r) => [r.id, r.rank])).toEqual([['ext-usb-jabra', 1], ['comm-back', 2], ['comm', 3]])
    expect(autoPick(usb, 'in').pick).toBe('ext-usb-jabra')
    expect(autoPick(rank([row('comm', 1, -50), row('ext-usbset-x', 3, -40)]), 'in').pick).toBeNull() // the safe rule applies to USB rows too: 10 dB more echo
    const bt = rank([row('comm', 1, -50), row('comm-back', 2, -50), row('ext-bt-lapel', 3, -50)])
    expect(bt[0].id).toBe('ext-bt-lapel')
    expect(autoPick(bt, 'in').pick).toBe('comm-back')
    expect(autoPick(rank([row('comm', 1, -50), row('ext-ble-lapel', 3, -60)]), 'in').pick).toBe('comm')
    expect(autoPick(rank([row('comm', 0, -50), row('ext-bt-lapel', 3, -60)]), 'in')).toEqual({ pick: null, why: "None of the setups Brixo can use heard your stop." })
  })
  it('the reason counts the one stop cue of a run', () => {
    expect(autoPick(rank([row('comm', 0, -50), row('ext-usb-jabra', 1, -50)]), 'in')).toEqual({ pick: 'ext-usb-jabra', why: 'ext-usb-jabra heard 1 of 1 stop (default 0 of 1).' })
  })
  it('a failed row goes last with no rank', () => {
    const r = rank([row('a', null, null, { failed: 'flux' }), row('comm', 1, -50)])
    expect(r.map((x) => [x.id, x.rank])).toEqual([['comm', 1], ['a', null]])
  })
  it('ties break on verdict, then SNR, then given order', () => {
    const r = rank([row('a', 2, -40.2, {}, p1('Noisy', 30)), row('b', 2, -40.4, {}, p1('Good', 10)), row('c', 2, -40.1, {}, p1('Good', 20)), row('d', 2, -40.3, {}, p1('Good', 20))])
    expect(r.map((x) => x.id)).toEqual(['c', 'd', 'b', 'a'])
    expect(rank([row('x', 2, -40), row('y', 2, -40)]).map((x) => x.id)).toEqual(['x', 'y'])
  })
})

import { readFileSync } from 'node:fs'
import { floats, readWav } from '../src/micGrade.js'

describe('the known clip', () => {
  const wav = readWav(readFileSync('test/fixtures/mictest/three-stops.wav'))!
  const x = floats(wav.pcm)
  const rms = (a: number, b: number) => { const s = x.subarray(a * 16, b * 16); return Math.sqrt(s.reduce((t, v) => t + v * v, 0) / s.length) }
  it('the port matches the Python original on the known clip', () => {
    const py = JSON.parse(readFileSync('test/fixtures/mictest/three-stops.levels.json', 'utf8'))
    const l = measure(x, wav.rate)
    for (const [mine, theirs] of [[l.peakDbfs, py.peak_dbfs], [l.speechDbfs, py.speech_dbfs], [l.rmsDbfs, py.rms_dbfs], [l.noiseDbfs, py.noise_floor_dbfs], [l.clippingPct, py.clipping_pct], [l.snrDb, py.snr_db]]) {
      expect(Math.abs(mine - theirs)).toBeLessThan(0.01)
    }
  })
  it('the known clip has its three stops just before the cues', () => {
    const quiet = rms(5000, 7000)
    for (const [a, b] of [[3500, 4100], [8000, 8600], [12500, 13100]]) expect(rms(a, b)).toBeGreaterThan(100 * quiet)
  })
  it('readWav refuses anything but 16-bit mono PCM', () => {
    const bad = Buffer.from(readFileSync('test/fixtures/mictest/three-stops.wav')); bad.writeUInt16LE(2, 22)
    expect(readWav(bad)).toBeNull()
    expect(readWav(Buffer.from('nope'))).toBeNull()
  })
})
