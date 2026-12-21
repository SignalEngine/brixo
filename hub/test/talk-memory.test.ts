import { describe, it, expect } from 'vitest'
import { Conversation, talkContext, type ModelHandlers, type TalkDeps } from '../src/conversation.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { addTurn } from '../src/turns.js'

const tick = () => new Promise<void>((r) => setImmediate(r))
const rig = (o: { recent?: TalkDeps['recent']; recentThrows?: boolean } = {}) => {
  let now = 0
  const timers: { at: number; fn: () => void; live: boolean }[] = []
  const rec: [string, string][] = []
  const models: { input: string; h: ModelHandlers }[] = []
  const acts: { words: string; prev?: string; done(l: string): void }[] = []
  const deps: TalkDeps = {
    flux: { send() {}, close() {} }, client: { json() {}, audio() {}, close() {} },
    model: { start: (prompt, h) => { models.push({ input: prompt.split('\n\nConversation so far:\n')[1], h }); return { kill() {} } } },
    voice: { stream: async function* () { yield Buffer.alloc(48000) } },
    cap: { reserve: () => true, release() {} },
    context: () => 'CTX',
    clock: { now: () => now, after: (ms, fn) => { const t = { at: now + ms, fn, live: true }; timers.push(t); return () => { t.live = false } } },
    log() {}, modelName: 'haiku',
    act: (words, _c, prev) => new Promise<string>((res) => acts.push({ words, prev, done: res })),
    record: (who, text) => rec.push([who, text]),
    recent: o.recentThrows ? () => { throw new Error('db') } : o.recent,
  }
  const conv = new Conversation(deps)
  // Push to talk: he holds the key, speaks, lets go; the EndOfTurn lands in the release wait and sends at once.
  const say = (t: string) => {
    conv.onClient({ type: 'hold' }); conv.onFlux({ type: 'TurnInfo', event: 'StartOfTurn' })
    conv.onClient({ type: 'release' }); conv.onFlux({ type: 'TurnInfo', event: 'EndOfTurn', transcript: t })
  }
  return { conv, say, models, rec, acts, last: () => models[models.length - 1] }
}

describe('Talk shares the conversation', () => {
  it('seeds history from the recent turns, oldest first, as Robin:/Brixo: lines', async () => {
    const r = rig({ recent: () => [{ who: 'james', text: 'the cinema session is about the room', at: '2026-11-07T17:05:00.000Z' }, { who: 'lily', text: 'Got it.', at: '2026-11-07T17:06:00.000Z' }] })
    r.say('carry on with that')
    await tick()
    expect(r.last().input).toMatch(/^\[17:05\] \{owner\}: the cinema session is about the room\n\[17:06\] Brixo: Got it\.\n\[\d\d:\d\d\] \{owner\}: carry on with that$/) // every line carries its London time
  })
  it('act gets his previous utterance of THIS call, never a line seeded from earlier; none for the first thing he says', async () => {
    const r = rig({ recent: () => [{ who: 'james', text: 'seeded from yesterday', at: '2026-11-07T10:00:00.000Z' }] })
    r.say('yes')
    await tick()
    r.last().h.text('ACT\n'); await tick()
    expect(r.acts[0]).toMatchObject({ words: 'yes', prev: undefined })
    r.acts[0].done('Done.')
    await tick(); await tick()
    r.conv.onClient({ type: 'drained', turn: 1 })
    r.say('start a session on the goblin comic')
    await tick()
    r.last().h.text('SAY Okay. '); r.last().h.end(true)
    await tick(); await tick()
    r.conv.onClient({ type: 'drained', turn: 2 })
    r.say('yeah go ahead')
    await tick()
    r.last().h.text('ACT\n'); await tick()
    expect(r.acts.at(-1)).toMatchObject({ words: 'yeah go ahead', prev: 'start a session on the goblin comic' })
  })
  it('a failing recent() never blocks the call', async () => {
    const r = rig({ recentThrows: true })
    r.say('hello')
    await tick()
    expect(r.last().input).toMatch(/^\[\d\d:\d\d\] \{owner\}: hello$/)
  })
  it('a SAY turn records his words then what she said, once, after playback drains', async () => {
    const r = rig()
    r.say('how am I doing')
    await tick()
    r.last().h.text('SAY You are fine. ')
    r.last().h.end(true)
    await tick(); await tick()
    expect(r.rec).toEqual([])
    r.conv.onClient({ type: 'drained', turn: 1 })
    expect(r.rec).toEqual([['james', 'how am I doing'], ['lily', 'You are fine.']])
  })
  it('an ACT turn records nothing here (ingestText records it)', async () => {
    const r = rig()
    r.say('add a task to buy milk')
    await tick()
    r.last().h.text('ACT')
    r.last().h.text(' ')
    await tick()
    expect(r.acts.map((a) => a.words)).toEqual(['add a task to buy milk'])
    r.acts[0].done('Added buy milk.')
    await tick(); await tick()
    r.conv.onClient({ type: 'drained', turn: 1 })
    await tick()
    expect(r.rec).toEqual([])
  })
  it('hanging up while she speaks still records the exchange, once', async () => {
    const r = rig()
    r.say('what about cinema')
    await tick()
    r.last().h.text('SAY It opens Tuesday. ')
    await tick(); await tick()
    r.conv.end('bye')
    expect(r.rec).toEqual([['james', 'what about cinema'], ['lily', 'It opens Tuesday. [call ended]']])
  })
  it('a turn he cut short records what he heard, with the marker', async () => {
    const r = rig()
    r.say('tell me a story')
    await tick()
    r.last().h.text('SAY Once upon a time there was a fox. ')
    await tick(); await tick()
    r.conv.onClient({ type: 'cutIn' })
    r.conv.onClient({ type: 'heard', turn: 1, seconds: 0 })
    await tick(); await tick()
    expect(r.rec.map((x) => x[0])).toEqual(['james', 'lily'])
    expect(r.rec[1][1]).toContain('[he cut in]')
  })
  it('talkContext includes the recent turns from every surface', () => {
    const s = createStore(openDb(':memory:'))
    addTurn(s.db, { at: '2026-10-31T09:50:00.000Z', source: 'telegram', who: 'james', text: 'cinema room availability' })
    expect(talkContext(s, 'carry on', '2026-10-31T10:00:00.000Z')).toContain('cinema room availability')
  })
})
