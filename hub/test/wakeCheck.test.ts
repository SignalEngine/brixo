import { describe, expect, it, vi } from 'vitest'
import { createWakeCheck } from '../src/wakeCheck.js'
import { callsHim, soundsLikeName } from '../src/wakeName.js'

const wav = (s: string) => Buffer.from(s)
const rig = () => { let t = 0; const c = createWakeCheck({ now: () => t, hear: async (w) => { if (String(w) === 'down') throw new Error('deepgram 500'); return String(w) } }); return { c, pass: (ms: number) => { t += ms } } }

describe('wake name check', () => {
  it('answers whether the clip or the session comes first; the session score is rounded', async () => {
    const { c } = rig()
    const first = c.named(0.97, 'a'); c.clip(wav('Brixo.'), 0.9712, 'a')
    expect(await first).toBe(true)
    c.clip(wav('put the bins out'), 0.9876, 'a')
    expect(await c.named(0.99, 'a')).toBe(false)
  })
  it('a failed check is "not known", never "no name"', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { c } = rig(); c.clip(wav('down'), 0.99, 'a')
    expect(await c.named(0.99, 'a')).toBeNull()
    err.mockRestore()
  })
  it('never uses the clip of another or an old wake, and uses each clip once', async () => {
    const { c, pass } = rig(); let got: unknown = 'waiting'
    c.clip(wav('Brixo'), 0.99, 'a'); pass(6000); c.clip(wav('Brixo'), 0.8, 'a')
    void c.named(0.99, 'a').then((v) => { got = v }); await new Promise((r) => setTimeout(r, 0))
    expect(got).toBe('waiting')
    c.clip(wav('no'), 0.99, 'a'); await new Promise((r) => setTimeout(r, 0))
    expect(got).toBe(false)
  })
})

describe('callsHim', () => {
  it.each(['Brixo.', 'hey brixo', 'oh brixo', 'sorry, hey Brixo', 'Brixo is it raining', 'turn it off Brixo', 'what is that for, Brixo?', 'the new brixo, Brixo stop', 'hold on brixo', 'my brixo brixo', 'what is that for Brixo', 'what is this called Brixo', "what's new Brixo", 'tell me something new Brixo', 'what song am I hearing Brixo', "the Brixo what's the weather", 'we are waiting for Brixo what time is it'])('%s: a call', (t) => expect(callsHim(t)).toBe(true))
  it.each(['look at the new brixo', 'back to my brixo and the old Brixo', 'write the word Brixo', 'on the new brickso', 'put the bins out', ''])('%j: not a call', (t) => expect(callsHim(t)).toBe(false))
  it('the wake check uses it', async () => {
    const { c } = rig(); c.clip(wav('look at the new brixo'), 0.99, 'a')
    expect(await c.named(0.99, 'a')).toBe(false)
  })
})

describe('two phones that score the same', () => {
  it('each gets the answer of its own sound', async () => {
    const { c } = rig(); const one = c.named(0.99, '192.0.2.1')
    c.clip(wav('put the bins out'), 0.99, '192.0.2.2'); c.clip(wav('Brixo'), 0.99, '192.0.2.1')
    expect(await one).toBe(true); expect(await c.named(0.99, '192.0.2.2')).toBe(false)
  })
  it('the same address wins over a phone that only might be the same', async () => {
    const { c } = rig(); c.clip(wav('put the bins out'), 0.99, '2001:db8::2'); c.clip(wav('Brixo'), 0.99, '192.0.2.1')
    expect(await c.named(0.99, '192.0.2.1')).toBe(true)
  })
  it('one phone on IPv4 and IPv6 is still one phone', async () => {
    const { c } = rig(); c.clip(wav('Brixo'), 0.99, '2001:db8::1')
    expect(await c.named(0.99, '192.0.2.1')).toBe(true)
  })
})

describe('soundsLikeName', () => {
  it.each(['Brixo.', 'Hey, Brixo', 'Jarvis', 'break side', 'Break site.', 'brickside', 'brickso', 'brick so', 'brexit', 'bricks, sir', 'the dog breaks out'])('%s: yes', (t) => expect(soundsLikeName(t)).toBe(true))
  it.each(['', 'break the eggs', 'a brick wall', 'breakfast is ready', 'bring it outside', 'the bridge is out', 'turn the light on'])('%j: no', (t) => expect(soundsLikeName(t)).toBe(false))
})
