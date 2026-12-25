import { describe, expect, it, vi } from 'vitest'
import { createWakeCheck } from '../src/wakeCheck.js'
import { soundsLikeName } from '../src/wakeName.js'

const wav = (s: string) => Buffer.from(s)
const rig = () => { let t = 0; const c = createWakeCheck({ now: () => t, hear: async (w) => { if (String(w) === 'down') throw new Error('deepgram 500'); return String(w) } }); return { c, pass: (ms: number) => { t += ms } } }

describe('wake name check', () => {
  it('answers whether the clip or the session comes first; the session score is rounded', async () => {
    const { c } = rig()
    const first = c.named(0.97); c.clip(wav('Brixo.'), 0.9712)
    expect(await first).toBe(true)
    c.clip(wav('put the bins out'), 0.9876)
    expect(await c.named(0.99)).toBe(false)
  })
  it('a failed check is "not known", never "no name"', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { c } = rig(); c.clip(wav('down'), 0.99)
    expect(await c.named(0.99)).toBeNull()
    err.mockRestore()
  })
  it('never uses the clip of another or an old wake, and uses each clip once', async () => {
    const { c, pass } = rig(); let got: unknown = 'waiting'
    c.clip(wav('Brixo'), 0.99); pass(6000); c.clip(wav('Brixo'), 0.8)
    void c.named(0.99).then((v) => { got = v }); await new Promise((r) => setTimeout(r, 0))
    expect(got).toBe('waiting')
    c.clip(wav('no'), 0.99); await new Promise((r) => setTimeout(r, 0))
    expect(got).toBe(false)
  })
})

describe('soundsLikeName', () => {
  it.each(['Brixo.', 'Hey, Brixo', 'Jarvis', 'break side', 'Break site.', 'brickside', 'brickso', 'brick so', 'brexit', 'bricks, sir', 'he breaks out'])('%s: yes', (t) => expect(soundsLikeName(t)).toBe(true))
  it.each(['', 'break the eggs', 'a brick wall', 'breakfast is ready', 'bring it outside', 'the bridge is out', 'turn the light on'])('%j: no', (t) => expect(soundsLikeName(t)).toBe(false))
})
