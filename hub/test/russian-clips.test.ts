import { describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createClipStore } from '../src/clips.js'
import { openDb } from '../src/db.js'
import { ruImport } from '../src/russian.js'
import { cardWav, createRuAudio } from '../src/russianClips.js'

const PCM = Buffer.alloc(4800, 1)
function rig(o: { gate?: boolean; refuseAfter?: number } = {}) {
  const db = openDb(':memory:')
  ruImport(db, ['а', 'б', 'в'].map((c, i) => ({ key: 'k' + i, kind: 'phrase', pos: i + 1, en: c, ru: 'ру' + c, note: null, source: 't' })), 'plain', '2026-11-22T09:00:00Z')
  const clips = createClipStore(mkdtempSync(join(tmpdir(), 'ruc-')), 'v1')
  const asked: string[] = [], reserved: string[] = [], released: string[] = []
  const voice = { async *stream(text: string) { asked.push(text); yield PCM } }
  let chain = Promise.resolve()
  const a = createRuAudio({
    db, clips, voice,
    reserve: (s) => { if (o.refuseAfter !== undefined && reserved.length >= o.refuseAfter) return false; reserved.push(s); return true },
    release: (s) => released.push(s),
    serial: (job) => { chain = chain.then(job) },
    gate: () => o.gate ?? true,
  })
  return { a, asked, reserved, released, clips }
}

describe('russian clips', () => {
  it('a saved clip is never asked for again', async () => {
    const r = rig()
    await r.a.ensure(['ру1'])
    await r.a.ensure(['ру1'])
    expect(r.asked).toEqual(['ру1'])
    expect(r.reserved).toEqual(['ру1'])
    expect(r.a.has('ру1')).toBe(true)
  })
  it('a refused reserve renders nothing more', async () => {
    const r = rig({ refuseAfter: 1 })
    await r.a.ensure(['ру1', 'ру2', 'ру3'])
    expect(r.asked).toEqual(['ру1'])
  })
  it('the gate off renders nothing', async () => {
    const r = rig({ gate: false })
    await r.a.ensure(['ру1']); await r.a.topUp()
    expect(r.asked).toEqual([])
  })
  it('a clip that failed to save gives its reservation back', async () => {
    const r = rig()
    const bad = createRuAudio({ db: openDb(':memory:'), clips: r.clips, voice: { async *stream() { /* no audio */ } }, reserve: () => true, release: (s) => r.released.push(s), serial: (j) => { void j() }, gate: () => true })
    await bad.ensure(['ру9'])
    expect(r.released).toEqual(['ру9'])
  })
  it('topUp renders the queue texts and wav() wraps the saved sound', async () => {
    const r = rig()
    await r.a.topUp()
    expect(r.asked.sort()).toEqual(['руа', 'руб', 'рув'])
    const w = r.a.wav('руа')!
    expect(w.subarray(0, 4).toString()).toBe('RIFF')
    expect(w.length).toBe(44 + PCM.length)
    expect(r.a.wav('nope')).toBeNull()
  })
  it('cardWav header fields', () => {
    const w = cardWav(PCM)
    expect(w.readUInt32LE(24)).toBe(24000); expect(w.readUInt16LE(22)).toBe(1); expect(w.readUInt16LE(34)).toBe(16)
    expect(w.readUInt32LE(40)).toBe(PCM.length); expect(w.readUInt32LE(4)).toBe(36 + PCM.length)
    expect(w.subarray(44).equals(PCM)).toBe(true)
  })
})
