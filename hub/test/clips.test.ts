import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CONFIRMS, HMMMS, BRIDGES, GENERIC_BRIDGE, pickBridge, SAVED_LINES, ONE_SEC, OPENERS, clipCap, clipVoice, createClipStore, pickOpener, looksFailed, deviceLines } from '../src/clips.js'
import { clean, type TalkDeps, type VisemeItem } from '../src/conversation.js'

const dirs: string[] = []
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'clips-')); dirs.push(d); return d }
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

const fakeVoice = (): TalkDeps['voice'] & { calls: string[] } => {
  const calls: string[] = []
  return {
    calls,
    async *stream(text) {
      calls.push(text)
      yield { visemes: [[0, 'aa'], [80, 'oh']] } as unknown as VisemeItem
      yield Buffer.from([1, 2, 3, 4])
      yield Buffer.from([5, 6])
    },
  }
}
const drain = async (it: AsyncIterable<Buffer | VisemeItem> | null) => { const out: (Buffer | VisemeItem)[] = []; if (it) for await (const x of it) out.push(x); return out }

describe('lists', () => {
  it('openers: 4+ per group, no duplicates, Robin\'s lines present; confirms are exact runner lines', () => {
    for (const g of ['command', 'search', 'thinking'] as const) expect(OPENERS[g].length).toBeGreaterThanOrEqual(4)
    const all = Object.values(OPENERS).flat()
    expect(new Set(all).size).toBe(all.length)
    expect(all).toEqual(expect.arrayContaining(['Gotcha, one sec.', 'Yep, one sec.', 'Giving it a search now.', 'Hold up one moment.', "Hmmm, yeah, I'll look."]))
    expect(CONFIRMS).toEqual(expect.arrayContaining(['All lights off.', 'All lights on.']))
    expect(ONE_SEC).toBe('One sec.')
  })
})

describe('pickOpener', () => {
  it('never repeats the last line', () => {
    for (const g of ['command', 'search', 'thinking'] as const) {
      for (const last of OPENERS[g]) for (let i = 0; i < 100; i++) expect(pickOpener(g, last, () => i / 100)).not.toBe(last)
    }
  })
  it('uses the group and covers every other line over many draws', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 100; i++) seen.add(pickOpener('search', null, () => i / 100))
    expect([...seen].sort()).toEqual([...OPENERS.search].sort())
  })
})

describe('clip store', () => {
  it('records a line, then plays the same audio and mouth shapes back', async () => {
    const store = createClipStore(tmp(), 'voiceA')
    const v = fakeVoice()
    await store.record(v, ['All lights off.'])
    expect(store.has('All lights off.')).toBe(true)
    const back = await drain(store.play('All lights off.'))
    expect(back.filter((x): x is Buffer => Buffer.isBuffer(x))).toEqual([Buffer.from([1, 2, 3, 4]), Buffer.from([5, 6])])
    expect(back[0]).toEqual({ visemes: [[0, 'aa'], [80, 'oh']] })
  })
  it("pcm gives a saved line's whole sound, null when it is not saved", async () => {
    const store = createClipStore(tmp(), 'voiceA')
    await store.record(fakeVoice(), ['Snap.'])
    expect(store.pcm('Snap.')).toEqual(Buffer.from([1, 2, 3, 4, 5, 6]))
    expect(store.pcm('Nope.')).toBeNull()
  })
  it('does not re-record a saved line', async () => {
    const store = createClipStore(tmp(), 'voiceA')
    const v = fakeVoice()
    await store.record(v, ['Paused.']); await store.record(v, ['Paused.'])
    expect(v.calls).toEqual(['Paused.'])
  })
  it('a different voice id is a different folder: re-recorded (Review Focus 5)', async () => {
    const dir = tmp()
    const a = createClipStore(dir, 'voiceA'); const b = createClipStore(dir, 'voiceB')
    await a.record(fakeVoice(), ['Paused.'])
    expect(a.has('Paused.')).toBe(true); expect(b.has('Paused.')).toBe(false)
  })
  it('a voice id given as a function is read each time', async () => {
    let id = 'voiceA'
    const store = createClipStore(tmp(), () => id)
    await store.record(fakeVoice(), ['Paused.'])
    expect(store.has('Paused.')).toBe(true)
    id = 'voiceB'
    expect(store.has('Paused.')).toBe(false)
  })
  it('missing clip dir → has false, play null, no throw', () => {
    const store = createClipStore(join(tmp(), 'nope', 'deeper'), 'v')
    expect(store.has('x')).toBe(false)
    expect(store.play('x')).toBeNull()
  })
  it('a failing voice records nothing for that line and carries on with the rest; no half file counts as a clip', async () => {
    const dir = tmp()
    const store = createClipStore(dir, 'v')
    const v: TalkDeps['voice'] = { async *stream(t) { if (t === 'bad') throw new Error('tts 500'); yield Buffer.from([9]) } }
    await store.record(v, ['bad', 'good'])
    expect(store.has('bad')).toBe(false); expect(store.has('good')).toBe(true)
    expect(readdirSync(join(dir, 'v')).filter((f) => f.includes('.tmp'))).toEqual([])
  })
})

describe('clipVoice and clipCap', () => {
  it('a recorded line plays without calling voice.stream; an unknown line goes to the voice', async () => {
    const store = createClipStore(tmp(), 'v')
    const rec = fakeVoice(); await store.record(rec, ['Paused.'])
    const live = fakeVoice()
    const voice = clipVoice(live, store)
    await drain(voice.stream('Paused.', new AbortController().signal))
    expect(live.calls).toEqual([])
    await drain(voice.stream('Something new.', new AbortController().signal))
    expect(live.calls).toEqual(['Something new.'])
  })
  it('clipCap does not reserve or release for a clip line, and does for others', async () => {
    const store = createClipStore(tmp(), 'v')
    await store.record(fakeVoice(), ['Paused.'])
    const cap = { reserve: vi.fn(() => true), release: vi.fn() }
    const c = clipCap(cap, store)
    expect(c.reserve('Paused.')).toBe(true); c.release('Paused.')
    expect(cap.reserve).not.toHaveBeenCalled(); expect(cap.release).not.toHaveBeenCalled()
    expect(c.reserve('Other.')).toBe(true); c.release('Other.')
    expect(cap.reserve).toHaveBeenCalledWith('Other.'); expect(cap.release).toHaveBeenCalledWith('Other.')
  })
})

describe('bridges', () => {
  it('looksFailed spots failure lines only', () => {
    for (const l of ["Couldn't reach the lamp.", 'Sorry, the plug is offline.', 'That didn’t work.', 'Unable to find it.', "I can't open your emails."]) expect(looksFailed(l)).toBe(true)
    for (const l of ['Lights off.', 'Added eggs.', 'Here it is.', "Glad that went well. I can't open your emails, though.", 'Note: Sorry I missed the meeting.', 'Remembered: Sorry I missed the meeting.']) expect(looksFailed(l)).toBe(false)
  })
  const lines = [...Object.values(BRIDGES).flatMap((b) => [...b.ok, ...b.miss]), ...GENERIC_BRIDGE.ok, ...GENERIC_BRIDGE.miss, ...HMMMS]
  it('every opener has 2+ ok and 2+ miss bridges', () => {
    for (const l of Object.values(OPENERS).flat()) { expect(BRIDGES[l].ok.length).toBeGreaterThanOrEqual(2); expect(BRIDGES[l].miss.length).toBeGreaterThanOrEqual(2) }
  })
  it('bridges and hmmms are 4 words or fewer and survive clean()', () => {
    expect(HMMMS.length).toBeGreaterThanOrEqual(3)
    for (const l of lines) { expect(l.split(/\s+/).length).toBeLessThanOrEqual(4); expect(clean(l).text).toBe(l) }
  })
  it('ok bridges never claim the outcome', () => {
    for (const b of [...Object.values(BRIDGES), GENERIC_BRIDGE]) {
      for (const l of b.ok) expect(l).not.toMatch(/\b(done|found|got|here'?s|here is|there we go|sorted|worked)\b/i)
      for (const l of b.miss) expect(l).not.toMatch(/didn't work/i)
    }
  })
  it('search openers lead to a search bridge', () => {
    expect(BRIDGES['Giving it a search now.'].ok).toContain('Right, so.')
    expect(BRIDGES['Giving it a search now.'].ok).toContain(pickBridge('Giving it a search now.', false, null, () => 0))
  })
  it('failed act gives a miss bridge', () => {
    expect(BRIDGES['On it.'].miss).toContain(pickBridge('On it.', true, null, () => 0))
  })
  it('never the last bridge', () => {
    for (const r of [0, 0.5, 0.99]) expect(pickBridge('On it.', false, BRIDGES['On it.'].ok[0], () => r)).not.toBe(BRIDGES['On it.'].ok[0])
  })
  it('unknown opener uses the generic list', () => {
    expect(GENERIC_BRIDGE.ok).toContain(pickBridge('Banana.', false, null, () => 0))
  })
  it('no bridge starts with the same word as the result', () => {
    for (const r of [0, 0.5, 0.99]) {
      expect(pickBridge('On it.', false, null, () => r, 'Okay Robin, added.')).not.toMatch(/^okay\b/i)
      expect(pickBridge('On it.', true, null, () => r, 'Hmm, the hub is down.')).not.toMatch(/^hmm\b/i)
    }
  })
})

describe('saved lines', () => {
  it('every bridge and wait line is a saved clip', () => {
    for (const l of [...Object.values(OPENERS).flat(), ...Object.values(BRIDGES).flatMap((b) => [...b.ok, ...b.miss]), ...GENERIC_BRIDGE.ok, ...GENERIC_BRIDGE.miss]) expect(SAVED_LINES).toContain(l)
    for (const l of HMMMS) expect(SAVED_LINES).not.toContain(l) // retired wait lines are not saved as clips
    expect(new Set(SAVED_LINES).size).toBe(SAVED_LINES.length)
  })
})

describe('deviceLines', () => {
  it('makes on/off/set per named lamp and off per heater, drops blank names', () => {
    expect(deviceLines(['bedroom', ' '], ['Office', ''])).toEqual(['Bedroom on.', 'Bedroom off.', 'Bedroom set.', 'Office off.'])
  })
  it('saved lines match the runners\' real replies (govee.test.ts pins "Bedroom lamp off.", heater.ts "All heaters off.")', () => {
    expect(deviceLines(['bedroom lamp'], [])).toContain('Bedroom lamp off.')
    expect(CONFIRMS).toContain('All heaters off.')
  })
})
