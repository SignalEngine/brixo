import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { visemeStream, type Alignment, type Viseme } from '../src/visemes.js'

// A real ElevenLabs with-timestamps capture of "Mum bought five blue boats."
const lines = readFileSync(new URL('./fixtures/el-with-timestamps.jsonl', import.meta.url), 'utf8').split('\n').filter((l) => l.trim())
  .map((l) => (JSON.parse(l) as { alignment: Alignment | null }).alignment)
const lineByLine = () => {
  const s = visemeStream(), out: [number, Viseme][] = []
  for (const a of lines) if (a) out.push(...s.push(a))
  return [...out, ...s.end()]
}
const at = (list: [number, Viseme][], ms: number) => list.find(([t]) => t === ms)?.[1]

describe('visemeStream on the real fixture', () => {
  const list = lineByLine()
  it('closes the lips on M and every b', () => {
    expect(list[0]).toEqual([0, 'mbp']) // "M"
    for (const ms of [160, 320, 1360, 1760]) expect(at(list, ms)).toBe('mbp') // m of Mum, b of bought, blue, boats
  })
  it('fv at f and v, u at u, o at oa', () => {
    expect(at(list, 880)).toBe('fv'); expect(at(list, 1040)).toBe('fv')
    expect(at(list, 80)).toBe('u'); expect(at(list, 1480)).toBe('u')
    expect(at(list, 1856)).toBe('o'); expect(at(list, 1952)).toBe('ai')
  })
  it('no two equal shapes in a row except mbp', () => {
    list.forEach(([, s], i) => { if (i && s !== 'mbp') expect(s).not.toBe(list[i - 1][1]) })
  })
  it('the silent e of "five" and "blue" makes no shape', () => {
    const after = (ms: number) => list[list.findIndex(([t]) => t === ms) + 1][1]
    expect(after(1040)).not.toBe('e'); expect(after(1480)).not.toBe('e')
    expect(at(list, 1120)).toBeUndefined(); expect(at(list, 1540)).toBeUndefined()
  })
  it('one rest at the end, at the last character\'s end time, and no rest after the last letter before it', () => {
    expect(list.at(-1)).toEqual([2560, 'rest'])
    expect(list.filter(([t, s]) => s === 'rest' && t > 2048)).toHaveLength(1)
  })
  it('a gap over 120 ms between words is a rest at the space', () => {
    expect(at(list, 640)).toBe('rest') // 240 ms before "five"
    expect(at(list, 240)).toBeUndefined() // 80 ms inside "Mum bought": no rest
  })
  it('no shape under 60 ms except mbp', () => {
    list.forEach(([t, s], i) => { if (s !== 'mbp' && i < list.length - 1) expect(list[i + 1][0] - t).toBeGreaterThanOrEqual(60) })
  })
  it('all lines in one push give the same list', () => {
    const all: Alignment = { characters: [], character_start_times_seconds: [], character_end_times_seconds: [] }
    for (const a of lines) if (a) { all.characters.push(...a.characters); all.character_start_times_seconds.push(...a.character_start_times_seconds); all.character_end_times_seconds.push(...a.character_end_times_seconds) }
    const s = visemeStream()
    expect([...s.push(all), ...s.end()]).toEqual(list)
  })
  it('the whole list', () => {
    expect(list).toEqual([[0, 'mbp'], [80, 'u'], [160, 'mbp'], [320, 'mbp'], [400, 'o'], [544, 'e'], [640, 'rest'], [880, 'fv'], [960, 'e'], [1040, 'fv'], [1200, 'rest'],
      [1360, 'mbp'], [1420, 'l'], [1480, 'u'], [1600, 'rest'], [1760, 'mbp'], [1856, 'o'], [1952, 'ai'], [2048, 'e'], [2560, 'rest']])
  })
})

describe('visemeStream rules', () => {
  const run = (text: string, step = 0.1) => {
    const chars = [...text], s = visemeStream()
    return [...s.push({ characters: chars, character_start_times_seconds: chars.map((_, i) => i * step), character_end_times_seconds: chars.map((_, i) => (i + 1) * step) }), ...s.end()]
  }
  it('th is l, sh and ch are u, and the h makes nothing', () => {
    expect(run('tha')).toEqual([[0, 'l'], [200, 'ai'], [300, 'rest']])
    expect(run('sho')).toEqual([[0, 'u'], [200, 'o'], [300, 'rest']])
    expect(run('cha')).toEqual([[0, 'u'], [200, 'ai'], [300, 'rest']])
  })
  it('a digraph split across two pushes is still one shape', () => {
    const s = visemeStream()
    const a = s.push({ characters: ['t'], character_start_times_seconds: [0], character_end_times_seconds: [0.1] })
    const b = s.push({ characters: ['h', 'o'], character_start_times_seconds: [0.1, 0.2], character_end_times_seconds: [0.2, 0.3] })
    expect([...a, ...b, ...s.end()]).toEqual([[0, 'l'], [200, 'o'], [300, 'rest']])
  })
  it('push never emits the final rest; end does, once', () => {
    const s = visemeStream()
    expect(s.push({ characters: ['m', 'a'], character_start_times_seconds: [0, 0.1], character_end_times_seconds: [0.1, 0.2] }).some(([, v]) => v === 'rest')).toBe(false)
    expect(s.end().filter(([, v]) => v === 'rest')).toEqual([[200, 'rest']])
  })
  it('two lip closes in a row are both kept', () => { expect(run('mb')).toEqual([[0, 'mbp'], [100, 'mbp'], [200, 'rest']]) })
  it('the e of a word with no other vowel is spoken (me, the)', () => {
    expect(run('me')).toEqual([[0, 'mbp'], [100, 'e'], [200, 'rest']])
    expect(run('the')).toEqual([[0, 'l'], [200, 'e'], [300, 'rest']])
  })
  it('the first push already gives the first shape, so the mouth moves with the first audio', () => {
    expect(visemeStream().push(lines[0]!)[0]).toEqual([0, 'mbp'])
  })
})
