import { describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startEchoCapture } from '../src/echoCapture.js'

describe('echo capture (the 3-day echo study)', () => {
  const NOW = Date.parse('2026-12-01T16:00:00Z')
  it('off when the setting is empty or in the past: nothing written', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ec-'))
    expect(startEchoCapture(dir, '', NOW)).toBeNull()
    expect(startEchoCapture(dir, '2026-12-01T15:59:00Z', NOW)).toBeNull()
    expect(readdirSync(dir)).toEqual([])
  })
  it('on: mic and playback land in their own files, each chunk indexed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ec-'))
    const rec = startEchoCapture(dir, '2026-12-04T16:00:00Z', NOW)!
    rec.mic(Buffer.alloc(320, 1)); rec.out(Buffer.alloc(480, 2)); rec.mic(Buffer.alloc(320, 3))
    const [s] = readdirSync(dir), here = join(dir, s)
    expect(readFileSync(join(here, 'mic.pcm')).length).toBe(640)
    expect(readFileSync(join(here, 'out.pcm')).length).toBe(480)
    const idx = readFileSync(join(here, 'index.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    expect(idx[0]).toEqual({ start: '2026-12-01T16:00:00.000Z' })
    expect(idx.slice(1).map((r) => [r.s, r.n])).toEqual([['mic', 320], ['out', 480], ['mic', 320]])
  })
  it('sessions older than 7 days are deleted when a new one starts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ec-'))
    mkdirSync(join(dir, 'old')); const old = (NOW - 8 * 24 * 3600 * 1000) / 1000; utimesSync(join(dir, 'old'), old, old)
    mkdirSync(join(dir, 'recent')); const rec = (NOW - 2 * 24 * 3600 * 1000) / 1000; utimesSync(join(dir, 'recent'), rec, rec)
    startEchoCapture(dir, '2026-12-04T16:00:00Z', NOW)
    expect(readdirSync(dir).sort()).toEqual(['2026-12-01T16-00-00-000Z', 'recent'])
  })
  it('review: old sessions are deleted even after the study has ended (capture off)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ec-'))
    mkdirSync(join(dir, 'old')); const old = (NOW - 8 * 24 * 3600 * 1000) / 1000; utimesSync(join(dir, 'old'), old, old)
    expect(startEchoCapture(dir, '2026-11-30T00:00:00Z', NOW)).toBeNull()
    expect(readdirSync(dir)).toEqual([])
  })
})
