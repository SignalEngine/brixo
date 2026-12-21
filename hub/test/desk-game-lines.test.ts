import { describe, expect, it } from 'vitest'
import { GAME_LINES, GAME_LINE_TEXTS, gameLineText, voiceWav } from '../src/deskGameLines.js'

describe('game lines', () => {
  it('every moment has at least 4 lines, none twice', () => {
    expect(Object.keys(GAME_LINES)).toEqual(['win', 'lose', 'draw', 'matchwin', 'matchlose', 'again'])
    for (const l of Object.values(GAME_LINES)) expect(l.length).toBeGreaterThanOrEqual(4)
    expect(new Set(GAME_LINE_TEXTS).size).toBe(GAME_LINE_TEXTS.length)
    expect(GAME_LINE_TEXTS.length).toBe(26)
  })
  it('every line is at most 20 characters and 6 words, and never says his name', () => {
    for (const t of GAME_LINE_TEXTS) {
      expect(t.length, t).toBeLessThanOrEqual(20)
      expect(t.split(/\s+/).length, t).toBeLessThanOrEqual(6)
      expect(t).not.toMatch(/jarvis/i)
    }
  })
  it('gameLineText finds a line by id, null for anything else', () => {
    expect(gameLineText('win0')).toBe('Oh, you got me.')
    expect(gameLineText('again3')).toBe('Sorry, once more.')
    for (const id of ['win9', 'nope0', 'win', '__proto__0', '']) expect(gameLineText(id)).toBeNull()
  })
  it('voiceWav makes a 24 kHz mono 16-bit WAV with the phone boost and soft knee', () => {
    const pcm = Buffer.alloc(9)
    ;[4000, 20000, -20000, 0].forEach((v, i) => pcm.writeInt16LE(v, 2 * i))
    const w = voiceWav(pcm)
    expect(w.length).toBe(52)
    expect(w.toString('ascii', 0, 4)).toBe('RIFF'); expect(w.toString('ascii', 8, 12)).toBe('WAVE')
    expect(w.readUInt32LE(24)).toBe(24000); expect(w.readUInt16LE(22)).toBe(1); expect(w.readUInt16LE(34)).toBe(16); expect(w.readUInt32LE(40)).toBe(8)
    expect([44, 46, 48, 50].map((o) => w.readInt16LE(o))).toEqual([10000, 19185, -19185, 0])
  })
})
