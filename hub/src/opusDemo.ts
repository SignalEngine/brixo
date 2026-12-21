// The Zepp watch Recorder writes bare Opus packets in opus_demo layout:
// [4-byte BE length][4-byte BE final range][packet] ... Transcribers need Ogg, so wrap them.

const CRC = new Uint32Array(256).map((_, i) => {
  let r = i << 24
  for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1
  return r >>> 0
})
const crc32 = (b: Buffer) => {
  let c = 0
  for (const x of b) c = ((c << 8) ^ CRC[((c >>> 24) ^ x) & 0xff]) >>> 0
  return c
}

// Samples at 48 kHz in one packet, from its TOC byte (RFC 6716 §3.1).
function packetSamples(p: Buffer): number {
  const cfg = p[0] >> 3
  const ms = cfg < 12 ? [10, 20, 40, 60][cfg % 4] : cfg < 16 ? [10, 20][cfg % 2] : [2.5, 5, 10, 20][cfg % 4]
  const code = p[0] & 3
  const frames = code === 0 ? 1 : code < 3 ? 2 : (p[1] ?? 0) & 0x3f
  return ms * 48 * frames
}

export function readOpusDemo(b: Buffer): Buffer[] | null {
  const packets: Buffer[] = []
  for (let i = 0; i < b.length; ) {
    // A cut-off last packet is normal: the watch's 2 s fallback can read the file before the Recorder has finished writing it.
    if (i + 8 > b.length) break
    const len = b.readUInt32BE(i)
    // 1275 = Opus max packet. The Recorder doesn't truncate: a shorter note leaves the old note's tail after it, so the first bad length ends this note.
    if (len === 0 || len > 1275) break
    if (i + 8 + len > b.length) break
    packets.push(b.subarray(i + 8, i + 8 + len))
    i += 8 + len
  }
  return packets.length ? packets : null // no whole packet at all: not this layout
}

function page(data: Buffer, granule: bigint, seq: number, flags: number): Buffer {
  const lacing: number[] = []
  let n = data.length
  while (n >= 255) { lacing.push(255); n -= 255 }
  lacing.push(n)
  const h = Buffer.alloc(27 + lacing.length)
  h.write('OggS', 0)
  h[5] = flags
  h.writeBigInt64LE(granule, 6)
  h.writeUInt32LE(0x48554221, 14) // stream serial
  h.writeUInt32LE(seq, 18)
  h[26] = lacing.length
  lacing.forEach((v, i) => (h[27 + i] = v))
  const out = Buffer.concat([h, data])
  out.writeUInt32LE(crc32(out), 22)
  return out
}

// Ogg Opus file from opus_demo bytes, or null when the bytes aren't that layout.
export function opusDemoToOgg(b: Buffer): Buffer | null {
  const packets = readOpusDemo(b)
  if (!packets) return null
  const channels = packets[0][0] & 4 ? 2 : 1
  const head = Buffer.alloc(19)
  head.write('OpusHead', 0)
  head[8] = 1
  head[9] = channels
  head.writeUInt16LE(312, 10) // pre-skip
  head.writeUInt32LE(16000, 12) // original rate (informational)
  const tags = Buffer.concat([Buffer.from('OpusTags'), Buffer.from([3, 0, 0, 0]), Buffer.from('hub'), Buffer.alloc(4)])
  const pages = [page(head, 0n, 0, 2), page(tags, 0n, 1, 0)]
  let granule = 0n
  packets.forEach((p, i) => {
    granule += BigInt(packetSamples(p))
    pages.push(page(p, granule, i + 2, i === packets.length - 1 ? 4 : 0))
  })
  return Buffer.concat(pages)
}
