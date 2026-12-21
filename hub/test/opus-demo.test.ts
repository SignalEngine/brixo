import { describe, it, expect } from 'vitest'
import { opusDemoToOgg, readOpusDemo } from '../src/opusDemo.js'
import { demo } from './fakes.js'

const pages = (ogg: Buffer) => {
  const out: { flags: number; granule: bigint; body: Buffer; raw: Buffer }[] = []
  for (let i = 0; i < ogg.length; ) {
    expect(ogg.toString('latin1', i, i + 4)).toBe('OggS')
    const n = ogg[i + 26]
    const size = [...ogg.subarray(i + 27, i + 27 + n)].reduce((a, b) => a + b, 0)
    const end = i + 27 + n + size
    out.push({ flags: ogg[i + 5], granule: ogg.readBigInt64LE(i + 6), body: ogg.subarray(i + 27 + n, end), raw: ogg.subarray(i, end) })
    i = end
  }
  return out
}

describe('opus_demo -> Ogg Opus', () => {
  it('head, tags, one page per packet; granule counts 48 kHz samples; last page is EOS', () => {
    const p = pages(opusDemoToOgg(demo(3))!)
    expect(p.map((x) => x.flags)).toEqual([2, 0, 0, 0, 4])
    expect(p[0].body.toString('latin1', 0, 8)).toBe('OpusHead')
    expect(p[0].body[9]).toBe(1) // mono
    expect(p[1].body.toString('latin1', 0, 8)).toBe('OpusTags')
    expect(p.slice(2).map((x) => x.granule)).toEqual([960n, 1920n, 2880n])
    expect(p[3].body).toEqual(Buffer.from([0x48, 1, 1, 2, 3]))
  })

  it('page CRCs are the Ogg CRC (a flipped byte would fail ffmpeg)', () => {
    const crc = (b: Buffer) => {
      let c = 0
      for (const x of b) { c ^= x << 24; for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1; c >>>= 0 }
      return c
    }
    for (const { raw } of pages(opusDemoToOgg(demo(2))!)) {
      const z = Buffer.from(raw)
      const want = z.readUInt32LE(22)
      z.writeUInt32LE(0, 22)
      expect(crc(z)).toBe(want)
    }
  })

  it('a cut-off last packet or header keeps the whole packets before it', () => {
    const whole = demo(3)
    expect(readOpusDemo(whole)).toHaveLength(3)
    expect(readOpusDemo(whole.subarray(0, whole.length - 1))).toHaveLength(2)
    const one = demo(1)
    expect(readOpusDemo(Buffer.concat([one, Buffer.from([0, 0])]))).toHaveLength(1)
    expect(readOpusDemo(one.subarray(0, one.length - 1))).toBeNull() // nothing whole
  })

  it('a shorter note over an older one keeps the new note and drops the old tail', () => {
    const junk = Buffer.from('e3bc00d9abb43b68ffff', 'hex') // mid-packet bytes of the older note
    expect(readOpusDemo(Buffer.concat([demo(3), junk, demo(2)]))).toHaveLength(3)
  })

  it('refuses bytes that are not opus_demo packets', () => {
    for (const bad of [Buffer.alloc(0), Buffer.from('OggS not this'), Buffer.from([0, 0, 9, 0, 0, 0, 0, 0, 1])]) expect(readOpusDemo(bad)).toBeNull()
    expect(opusDemoToOgg(Buffer.from('hello world'))).toBeNull()
  })
})
