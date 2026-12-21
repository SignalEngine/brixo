import { describe, it, expect } from 'vitest'
import { createAnnounce, createSay } from '../src/announce.js'
import { SPEAK_PROMPT } from '../src/ai.js'
import { fakeAi } from './fakes.js'

const NOW = '2026-10-30T12:00:00.000Z'
const setup = (o: { click?: string; voice?: boolean; speak?: () => Promise<string>; tts?: () => Promise<Buffer | null> } = {}) => {
  const order: string[] = []
  const pushes: any[] = []
  const ai = { ...fakeAi({ actions: [] }), speak: async (i: any) => { order.push('speak'); order.push(i.heard === '' ? 'empty' : i.heard); return o.speak ? o.speak() : 'Well done boss' } }
  const tts = { say: async (t: string) => { order.push('say:' + t); return o.tts ? o.tts() : Buffer.from('OggS') } }
  const ntfy = { push: async (p: any) => { order.push('push'); pushes.push(p) } }
  const announce = createAnnounce({ ai: ai as any, tts, ntfy, voiceOn: () => o.voice ?? true, click: o.click })
  return { announce, order, pushes }
}

describe('a refused audio alert', () => {
  it('falls back to the plain text', async () => {
    const sent: any[] = []
    const a = createAnnounce({ ai: { speak: async () => 'line' } as never, tts: { say: async () => Buffer.from('x') }, ntfy: { push: async (p: any) => { if (p.audio) throw new Error('429'); sent.push(p) } }, voiceOn: () => true })
    await a({ heard: '', reply: 'full reply', nowIso: '2026-10-31T10:00:00Z' })
    expect(sent).toMatchObject([{ message: 'full reply' }])
  })
})

describe('a refused alert retried', () => {
  it('reuses the speech and the clip rather than paying again', async () => {
    let speaks = 0, says = 0, up = false
    const sent: unknown[] = []
    const a = createAnnounce({ ai: { speak: async () => { speaks++; return 'line' } } as never, tts: { say: async () => { says++; return Buffer.from('x') } }, ntfy: { push: async (p) => { if (!up) throw new Error('503'); sent.push(p) } }, voiceOn: () => true })
    await expect(a({ heard: '', reply: 'r', nowIso: '2026-10-31T10:00:00Z' })).rejects.toThrow('503')
    up = true
    await a({ heard: '', reply: 'r', nowIso: '2026-10-31T10:00:30Z' })
    expect([speaks, says, sent.length]).toEqual([1, 1, 1])
  })
  it('two different refused alerts retried in turn each keep their clip (a bulk import burst)', async () => {
    let says = 0, up = false
    const a = createAnnounce({ ai: { speak: async () => 'line' } as never, tts: { say: async () => { says++; return Buffer.from('x') } }, ntfy: { push: async () => { if (!up) throw new Error('429') } }, voiceOn: () => true })
    for (let i = 0; i < 3; i++) for (const reply of ['A', 'B']) await a({ heard: '', reply, nowIso: '2026-10-31T10:00:00Z' }).catch(() => {})
    up = true
    for (const reply of ['A', 'B']) await a({ heard: '', reply, nowIso: '2026-10-31T10:01:00Z' })
    expect(says).toBe(2)
  })
  it('same reply to a different question is new speech; replacing a kept clip evicts nothing', async () => {
    let speaks = 0, up = false
    const a = createAnnounce({ ai: { speak: async () => { speaks++; return 'line' } } as never, tts: { say: async () => Buffer.from('x') }, ntfy: { push: async () => { if (!up) throw new Error('429') } }, voiceOn: () => true })
    const go = (heard: string, reply: string) => a({ heard, reply, nowIso: '2026-10-31T10:00:00Z' }).catch(() => {})
    await go('a', 'Done'); await go('b', 'Done')
    expect(speaks).toBe(2)
    for (let i = 0; i < 48; i++) await go('', String(i))
    await go('', '47') // a retry of a kept one: the oldest must stay
    up = true
    await go('a', 'Done')
    expect(speaks).toBe(50)
  })
})

describe('Hear it on a Catch me up brief', () => {
  it('exact reads his text word for word, no rewrite', async () => {
    let speaks = 0
    const said: string[] = []
    const say = createSay({ ai: { speak: async () => { speaks++; return 'short' } } as never, tts: { say: async (t) => { said.push(t); return Buffer.from('x') } }, voiceOn: () => true })
    await say({ heard: 'catch me up', reply: '  Last time: Zac reached the tower.\nThen he fought.  ', nowIso: NOW, exact: true })
    expect([speaks, said]).toEqual([0, ['Last time: Zac reached the tower.\nThen he fought.']])
  })
})

describe('announce', () => {
  it('voice on: speak, then say, then push with the audio', async () => {
    const s = setup()
    await s.announce({ heard: '', reply: 'Break over.', nowIso: NOW })
    expect(s.order).toEqual(['speak', 'empty', 'say:Well done boss', 'push'])
    expect(s.pushes[0].message).toBe('Well done boss')
    expect(s.pushes[0].audio.equals(Buffer.from('OggS'))).toBe(true)
  })
  it('with no click named the alert opens the app chat, spoken or text; a named click wins', async () => {
    for (const voice of [true, false]) {
      const s = setup({ voice, click: 'https://h/?lily=1' })
      await s.announce({ heard: '', reply: 'Break over.', nowIso: NOW })
      await s.announce({ heard: '', reply: 'Break over.', nowIso: NOW, click: 'https://a.b/' })
      expect(s.pushes.map((p) => p.click)).toEqual(['https://h/?lily=1', 'https://a.b/'])
    }
  })
  it('click reaches the push (audio and text-only); speech never sees it', async () => {
    const s = setup()
    await s.announce({ heard: '', reply: 'Report ready', nowIso: NOW, click: 'https://a.b/secret' })
    expect(s.pushes[0].click).toBe('https://a.b/secret')
    expect(JSON.stringify(s.order)).not.toContain('secret')
    const v = setup({ voice: false })
    await v.announce({ heard: '', reply: 'x', nowIso: NOW, click: 'https://a.b/' })
    expect(v.pushes[0]).toEqual({ message: 'x', click: 'https://a.b/' })
  })
  it('a voice tag goes to the speech engine but not into the notification text', async () => {
    const s = setup({ speak: async () => '[playfully] Right, Robin.' })
    await s.announce({ heard: '', reply: 'x', nowIso: NOW })
    expect(s.order).toContain('say:[playfully] Right, Robin.')
    expect(s.pushes[0].message).toBe('Right, Robin.')
  })
  it('voice off: text only, no speak call', async () => {
    const s = setup({ voice: false })
    await s.announce({ heard: '', reply: 'Break over.', nowIso: NOW })
    expect(s.order).toEqual(['push'])
    expect(s.pushes[0]).toEqual({ message: 'Break over.' })
  })
  it('speak throws: the reply is pushed as text', async () => {
    const s = setup({ speak: async () => { throw new Error('boom') } })
    await s.announce({ heard: '', reply: 'Break over.', nowIso: NOW })
    expect(s.pushes[0].message).toBe('Break over.')
    expect(s.pushes[0].audio).toBeFalsy()
  })
  it('no clip (cap, or tts throws): the full reply is pushed, not the rewritten line', async () => {
    for (const tts of [async () => null, async () => { throw new Error('tts 500') }]) {
      const s = setup({ tts })
      await s.announce({ heard: '', reply: 'Break over.', nowIso: NOW })
      expect(s.pushes[0].message).toBe('Break over.')
      expect(s.pushes[0].audio).toBeFalsy()
    }
  })
  it('the speak prompt tells the model what an empty heard means', () => {
    expect(SPEAK_PROMPT).toContain('If heard is empty, he said nothing')
    expect(SPEAK_PROMPT).toContain('just confirms something was saved')
  })
})

describe('createSay', () => {
  const mk = (o: { voice?: boolean; tts?: boolean; line?: string } = {}) => {
    const order: string[] = []
    const ai = { speak: async () => { order.push('speak'); return o.line ?? 'Well done boss' } }
    const tts = o.tts === false ? null : { say: async (t: string) => { order.push('say:' + t); return Buffer.from('OggS') } }
    return { say: createSay({ ai: ai as any, tts, voiceOn: () => o.voice ?? true }), order }
  }
  it('voice off or tts null: null, no speak call', async () => {
    for (const o of [{ voice: false }, { tts: false }]) {
      const s = mk(o)
      expect(await s.say({ heard: '', reply: 'x', nowIso: NOW })).toBeNull()
      expect(s.order).toEqual([])
    }
  })
  it('blank line: null and no tts.say', async () => {
    const s = mk({ line: '   ' })
    expect(await s.say({ heard: '', reply: 'x', nowIso: NOW })).toBeNull()
    expect(s.order).toEqual(['speak'])
  })
  it('passes the normalized line to tts.say and returns the bytes', async () => {
    const s = mk()
    const b = await s.say({ heard: '', reply: 'x', nowIso: NOW })
    expect(b!.equals(Buffer.from('OggS'))).toBe(true)
    expect(s.order).toEqual(['speak', 'say:Well done boss'])
  })
})
