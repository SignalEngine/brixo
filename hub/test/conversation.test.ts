import { runInstant } from '../src/instant.js'
import { markSubLimited } from '../src/ai.js'
import { EventEmitter } from 'node:events'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'
import { Conversation, clean, afterWords, afterWake, attachTalk, claudeModel, elevenVoice, heardText, isOverInterrupt, dropHerLead, levelOf, rmsOf, isRealInterrupt, joinShortReply, splitClauses, type ModelHandlers, type TalkDeps } from '../src/conversation.js'
import { attachVoiceRelay } from '../src/voiceRelay.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { BRIDGES, PROGRESS_LINES, SAVED_LINES } from '../src/clips.js'
import { startTimer, type Timer } from '../src/timing.js'
import { CARD_BUDGET_MS, HOOVER_ERROR, HOOVER_LOADING, HOOVER_TRIAL_CARD, createPictureStore, menuAppCard, type Card } from '../src/deskCards.js'
import type { Viseme } from '../src/visemes.js'
import { cookStep, type Cook, type Recipe, type WaitingCook } from '../src/cooking.js'
import { buildRecipe, newCook } from '../src/cookSlides.js'
import type { Adapted } from '../src/cookResearch.js'
import { CURRY } from './cook-fixture.js'
import { CHIME } from '../src/chime.js'
import { createLastSaid } from '../src/laptop.js'
import { createOnScreen } from '../src/onScreen.js'
import type { VoiceMood } from '../src/voiceMood.js'
const COOK_SAVED = newCook(CURRY, new Date().toISOString(), 'menu1')

const texts = (s: string, final = true) => splitClauses(s, final).clauses.map((c) => c.text)

describe('bare wake names', () => {
  it('does not make a turn from Hey Jarvis alone', () => {
    const r = rig()
    r.fx('EndOfTurn', 'Hey Jarvis.')
    expect(r.models).toHaveLength(0)
    expect(r.acts).toHaveLength(0)
    expect(r.ofType('you').filter((m) => m.final)).toHaveLength(0)
    expect(r.log).toContainEqual({ bareName: 'Hey Jarvis.' })
  })
  it('"Hey, Jarvis." with a comma is a bare name too (review P3-1)', () => {
    const r = rig()
    r.fx('EndOfTurn', 'Hey, Jarvis.')
    expect(r.models).toHaveLength(0)
  })
  it('treats Brixo followed by a separate question as one turn', async () => {
    const r = rig()
    r.fx('EndOfTurn', 'Brixo.')
    expect(r.models).toHaveLength(0)
    r.fx('EndOfTurn', "What's this?")
    await tick()
    expect(r.models).toHaveLength(1)
    expect(r.last().input.endsWith("{owner}: What's this?")).toBe(true)
  })
  it('keeps a command after the name as a normal turn', async () => {
    const r = rig()
    r.fx('EndOfTurn', 'Brixo, what time is it')
    await tick()
    expect(r.models).toHaveLength(1)
  })
})

describe('name check after a wake', () => {
  const wake = (named: boolean | null | 'never' | 'fails', score = 0.99) => {
    const r = rig({ wakeNamed: () => named === 'never' ? new Promise(() => {}) : named === 'fails' ? Promise.reject(new Error('down')) : Promise.resolve(named) })
    r.conv.onClient({ type: 'devices', wakeScore: score })
    r.conv.onClient({ type: 'hold', auto: true })
    return r
  }
  const say = (r: Rig, text: string) => { r.fxRaw('StartOfTurn'); r.fxRaw('Update', text); r.fxRaw('EndOfTurn', text) }
  const shown = (r: Rig) => r.msgs.filter((m) => m.type === 'you' || m.type === 'say' || (m.type === 'state' && m.state !== 'listening'))

  it.each(['before', 'after'])('no name in the sound or the words, verdict %s the words: ends with nothing shown, said or asked', async (when) => {
    const r = wake(false)
    if (when === 'before') await tick()
    say(r, 'did you put the bins out'); await tick(); await tick()
    expect(r.models).toHaveLength(0); expect(r.acts).toHaveLength(0); expect(r.requested).toEqual([]); expect(shown(r)).toEqual([])
    expect(r.ofType('nothing')).toHaveLength(1)
    expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'no-name' }])
    expect(r.state.fluxClosed).toBe(true)
  })
  it('the name in the sound: the words said while it was checked are answered, once', async () => {
    const r = wake(true)
    say(r, 'what time is it'); expect(shown(r)).toEqual([])
    await tick(); await tick()
    expect(r.models).toHaveLength(1)
    expect(r.ofType('you').filter((m) => m.final)).toHaveLength(1)
  })
  it('missed in the sound, heard in the words: answered', async () => {
    const r = wake(false); await tick()
    say(r, 'Brixo, what time is it'); await tick(); await tick()
    expect(r.models).toHaveLength(1)
  })
  it('talk about him, with his name in the words: closes unseen', async () => {
    const r = wake(false); await tick()
    say(r, 'we painted the new Brixo yesterday'); await tick(); await tick()
    expect(r.models).toHaveLength(0); expect(shown(r)).toEqual([])
    expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'no-name' }])
  })
  it.each([null, 'fails'] as const)('check gives %s: answered as before', async (v) => {
    const r = wake(v); await tick(); await tick()
    say(r, 'what time is it'); await tick(); await tick()
    expect(r.models).toHaveLength(1)
  })
  it('no verdict in time: the held words are answered', async () => {
    const r = wake('never')
    say(r, 'what time is it'); r.advance(2400); expect(r.models).toHaveLength(0)
    r.advance(200); await tick(); await tick()
    expect(r.models).toHaveLength(1)
  })
  it('a session no wake opened (a tap, a ring) is never checked', async () => {
    const r = wake(false, -1)
    say(r, 'what time is it'); await tick(); await tick()
    expect(r.models).toHaveLength(1)
  })
  it('a second report from the phone in the same call is not a new wake', async () => {
    const r = wake(true); await tick(); await tick()
    say(r, 'what time is it'); await tick(); await tick()
    r.conv.onClient({ type: 'devices', wakeScore: 0.99 }); await tick()
    expect(r.log.filter((l) => 'wakeName' in l)).toHaveLength(1)
  })
  it('no name and room talk that never pauses: closes after 6 s and is logged as not for him', async () => {
    const r = wake(false); await tick(); r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'and then she said'); r.advance(6100)
    expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'no-name' }]); expect(shown(r)).toEqual([])
    expect(r.log).toContainEqual({ notForHim: 'and then she said' })
  })
  it('a tile tapped while the sound is checked is not cut off, and the room talk before it is dropped', async () => {
    const r = wake(false)
    say(r, 'did you put the bins out')
    r.conv.onClient({ type: 'mood', mood: 'normal' }); await tick(); await tick()
    expect(r.ofType('ended')).toEqual([]); expect(r.models).toHaveLength(0)
  })
  it('mic level collected while the sound is checked is kept', async () => {
    const r = wake(true); const tone = Buffer.alloc(2560); for (let i = 0; i < 1280; i++) tone.writeInt16LE(i % 2 ? -900 : 900, i * 2)
    r.fxRaw('StartOfTurn'); r.conv.onMic(tone); r.fxRaw('EndOfTurn', 'what time is it'); await tick(); await tick()
    expect(r.log.find((l) => 'micLevel' in l)).toMatchObject({ micLevel: { peak: 900 } })
  })
  it('no name and nobody speaks: closes as nothing after 6 s, as before', async () => {
    const r = wake(false); await tick(); r.advance(6100)
    expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'nothing' }])
  })
})

describe('splitClauses', () => {
  it('splits at . ! ? followed by space or the end, never inside 5.3', () => {
    expect(texts('It is 5.3 degrees. Warm! Really? Yes')).toEqual(['It is 5.3 degrees.', 'Warm!', 'Really?', 'Yes'])
  })
  it('while streaming, waits on a trailing full stop and keeps the rest', () => {
    const r = splitClauses('Four. And 5.', false)
    expect(r.clauses.map((c) => c.text)).toEqual(['Four.'])
    expect(r.rest).toBe(' And 5.')
    expect(texts(r.rest + '3 is next', true)).toEqual(['And 5.3 is next'])
  })
  it('splits at , ; : only once the clause holds 25 characters', () => {
    expect(texts('Well, that is fine and good, thanks')).toEqual(['Well, that is fine and good,', 'thanks'])
    expect(texts('Yes, sure, ok, fine')).toEqual(['Yes, sure, ok, fine'])
  })
  it('flushes the rest at the end, and only then', () => {
    expect(splitClauses('Half a sent', false)).toEqual({ clauses: [], rest: 'Half a sent' })
    expect(texts('Half a sent')).toEqual(['Half a sent'])
  })
  it('keeps voice tags for the voice but not the text; strips urls and markdown without a 300 clip', () => {
    const [c] = splitClauses('[laughs] Fine **really** see https://x.io/a now.', true).clauses
    expect(c.voice).toBe('[laughs] Fine really see now.')
    expect(c.text).toBe('Fine really see now.')
    const long = 'word '.repeat(100).trim() + '.'
    expect(splitClauses(long, true).clauses[0].text.length).toBe(long.length)
  })
  it('drops a clause that is only a tag', () => { expect(texts('[laughs] ')).toEqual([]) })
})

describe('heardText', () => {
  const cl = [{ text: 'Hello Robin.', bytes: 48000 }, { text: 'How are you doing today.', bytes: 96000 }]
  it('0 s: only the marker', () => { expect(heardText(cl, 0)).toBe('[he cut in]') })
  it('mid clause: cut back to a word boundary', () => {
    // clause two is 24 chars over 2 s. 1 s in = 12 chars "How are you " (a boundary).
    expect(heardText(cl, 2)).toBe('Hello Robin. How are you [he cut in]')
    // 0.75 s in = 9 chars "How are y": the half word is dropped.
    expect(heardText(cl, 1.75)).toBe('Hello Robin. How are [he cut in]')
    // 0.4 s in = 4 chars "How ": nothing half-said left
    expect(heardText(cl, 1.4)).toBe('Hello Robin. How [he cut in]')
  })
  it('past the end: everything', () => { expect(heardText(cl, 99)).toBe('Hello Robin. How are you doing today. [he cut in]') })
  it('several clauses, and a clause with no audio never counts', () => {
    const c3 = [{ text: 'A.', bytes: 48000 }, { text: 'B.', bytes: 48000 }, { text: 'C.', bytes: 0 }]
    expect(heardText(c3, 2)).toBe('A. B. [he cut in]')
    expect(heardText(c3, 5)).toBe('A. B. [he cut in]')
  })
})

describe('isRealInterrupt', () => {
  const said = new Set(['hello', 'james', 'how', 'are', 'you'])
  it('stop words', () => { for (const t of ['stop', 'wait a second', 'hang on', 'no way', 'Lily stop']) expect(isRealInterrupt(t, said)).toBe(true) })
  it('"know" is not "no"', () => { expect(isRealInterrupt('know', said)).toBe(false) })
  it('2+ words, at least half new', () => {
    expect(isRealInterrupt('tell me something', said)).toBe(true)
    expect(isRealInterrupt('hello james', said)).toBe(false)
    expect(isRealInterrupt('how are you today', said)).toBe(false) // only 1 of 4 is new
  })
  it('over her voice: misheard echoes with spelled-out numbers stay hers', () => {
    const hers = (t: string) => new Set(t.toLowerCase().match(/[a-z0-9']+/g))
    expect(isOverInterrupt('Khanna sat for two minutes.', hers('Timer set for 2 minutes.'))).toBe(false)
    expect(isOverInterrupt('Your two minute timer is already down for twenty forty seven, so that part at least started.', hers('Your two-minute timer is already down for 20:47, so that part at least landed.'))).toBe(false)
    expect(isOverInterrupt("She's ringlocked. Sixty kilobytes and four point six grams.", hers('The cheese course continues, then. Logged cheese string: 60 kcal, 4.6 g protein.'))).toBe(false)
    expect(isOverInterrupt('what time is it', hers('Timer set for 2 minutes.'))).toBe(false) // only a stop word cuts in over her voice
    const said = hers('Dropped it. Forget Captain Oppenheimer ever happened.')
    expect(dropHerLead('Dropped it. Forget Captain Oppenheimer ever happened. No. Counsel -- The timer.', said)).toBe('No. Counsel -- The timer.')
    expect(dropHerLead('stop the timer', said)).toBe('stop the timer')
    expect(dropHerLead('Dropped it.', said)).toBe('')
    expect(isOverInterrupt('stop what time is it', hers('Timer set for 2 minutes.'))).toBe(true)
    expect(isOverInterrupt('stop', hers('Timer set for 2 minutes.'))).toBe(true)
  })
  it('over her voice: his wake name cuts in, judged like a stop word (Robin 1 Dec)', () => {
    const hers = (t: string) => new Set(t.toLowerCase().match(/[a-z0-9']+/g))
    const said = hers('Timer set for 2 minutes.')
    expect(isOverInterrupt("Brixo what's next", said)).toBe(true)
    expect(isOverInterrupt('Hey Brix Brixo Brixo', said)).toBe(true)
    expect(isOverInterrupt('Jarvis', said)).toBe(true)
    // her echo misheard as his name is still her echo (a name misheard in a sentence)
    const david = hers("David's reply's off the list, the repos are still a mystery though.")
    expect(isOverInterrupt('Jarvis replies off them.', david)).toBe(false)
    expect(isOverInterrupt('Jarvis mark Alex done too', david)).toBe(true) // his own words after the name still cut in
    expect(isOverInterrupt('Jarvis stop', david)).toBe(true)
    expect(isOverInterrupt('Brixo', hers("I'm Brixo, your desk helper."))).toBe(false) // review r3: her own name echoed alone
    expect(isOverInterrupt('Jarvis cancel the timer', hers('The timer is set.'))).toBe(true) // review r2: mostly her words, but his own command word
    expect(isOverInterrupt('Jarvis', david)).toBe(true)
    expect(isOverInterrupt("what's next", said)).toBe(false) // no name, no stop word
    const own = hers("I'm Brixo, your desk helper. Ask me anything.")
    expect(isOverInterrupt('Brixo your desk helper ask me anything', own)).toBe(false) // her own name coming back
    // the name never uses up the one slot for "no"/"wait"
    expect(isOverInterrupt('I am Brixo your desk helper. No, cancel that', hers('I am Brixo your desk helper'))).toBe(true)
    // and a later name counts, like a later "stop"
    expect(isOverInterrupt("I am Brixo your desk helper. Brixo what's next on my list today", hers('I am Brixo your desk helper'))).toBe(true)
    const clear = hers('Got you, I can hear you loud and clear on my end')
    expect(isOverInterrupt('No queue. I can hear you loud and clear on my end.', clear)).toBe(false)
    expect(isOverInterrupt('No queue. I can hear you loud and clear on my end. Brixo cancel that', clear)).toBe(true) // after an echo "no"
  })
  it('over his voice: a stop word misheard inside his own words is echo, not a cut-in', () => {
    const hers = (t: string) => new Set(t.toLowerCase().match(/[a-z0-9']+/g))
    expect(isOverInterrupt('No queue. I can hear you.', hers('Got you, I can hear you'))).toBe(false)
    expect(isOverInterrupt('Hang on with the test. No queue.', hers('Carry on with the test. Got you.'))).toBe(false) // r2 F3: a later weak "no" in echo is not a cut-in
    expect(isOverInterrupt('Hang on with the test. Stop.', hers('Carry on with the test.'))).toBe(true) // a later plain "Stop." still counts
    expect(isOverInterrupt("I haven't seen on my end. You came through fine that time. Hang on with the test.", hers('Loud and clear on my end, you came through fine that time. Carry on with the test.'))).toBe(false)
    const timer = hers('Your timer is set for 2 minutes.')
    expect(isOverInterrupt('No. Cancel the timer.', timer)).toBe(true) // half his words: his
    expect(isOverInterrupt('Your timer is set. Stop.', timer)).toBe(true) // her lead, then his bare stop
    expect(isOverInterrupt('stop stop', timer)).toBe(true)
    // a real stop after echo of his lead still counts (review 2026-11-16)
    const busy = hers("No, I can't do that right now.")
    expect(isOverInterrupt("No, I can't do that right now. Stop.", busy)).toBe(true)
    expect(isOverInterrupt("No, I can't do that right now.", busy)).toBe(false)
  })
  it('one new word alone is not enough', () => { expect(isRealInterrupt('banana', said)).toBe(false) })
})

// ---- state machine rig ----
const tick = () => new Promise<void>((r) => setImmediate(r))
function channel() {
  const q: (Buffer | { visemes: [number, Viseme][] } | Error | null)[] = []
  let wake: (() => void) | null = null
  const poke = () => wake?.()
  return {
    push: (n: number) => { q.push(Buffer.alloc(n)); poke() }, vis: (list: [number, Viseme][]) => { q.push({ visemes: list }); poke() }, end: () => { q.push(null); poke() }, fail: () => { q.push(new Error('boom')); poke() },
    iter: (async function* () {
      for (;;) {
        while (!q.length) await new Promise<void>((r) => { wake = r })
        const x = q.shift()!
        if (x === null) return
        if (x instanceof Error) throw x
        yield x
      }
    })(),
  }
}

function rig(o: { timedProgress?: boolean; budget?: number; ignoreAbort?: boolean; name?: string; card?: TalkDeps['card']; record?: TalkDeps['record']; look?: TalkDeps['look']; prepare?: TalkDeps['prepare']; quiet?: boolean; hooverCard?: TalkDeps['hooverCard']; cook?: TalkDeps['cook']; russian?: TalkDeps['russian']; menuCard?: TalkDeps['menuCard']; screen?: TalkDeps['screen']; lastSaid?: TalkDeps['lastSaid']; laptopRecent?: TalkDeps['laptopRecent']; laptopHalt?: TalkDeps['laptopHalt']; bubble?: TalkDeps['bubble']; voiceMood?: TalkDeps['voiceMood']; moodText?: TalkDeps['moodText']; moodSaid?: TalkDeps['moodSaid']; wakeNamed?: TalkDeps['wakeNamed'] } = {}) {
  let now = 0
  const timers: { at: number; fn: () => void; live: boolean }[] = []
  const clock = {
    now: () => now,
    after: (ms: number, fn: () => void) => { const t = { at: now + ms, fn, live: true }; timers.push(t); return () => { t.live = false } },
  }
  const advance = (ms: number) => {
    const to = now + ms
    for (;;) {
      const t = timers.filter((x) => x.live && x.at <= to).sort((a, b) => a.at - b.at)[0]
      if (!t) break
      t.live = false; now = t.at; t.fn()
    }
    now = to
  }
  const msgs: Record<string, any>[] = []
  const audio: Buffer[] = []
  const events: string[] = [] // order of audio / json, to check "nothing after flush"
  const state = { fluxClosed: false, clientClosed: false }
  const models: { input: string; raw: string; system: string; h: ModelHandlers; killed: boolean }[] = []
  let startThrows = false
  const voices = new Map<string, ReturnType<typeof channel>>()
  const aborted: string[] = []
  const requested: string[] = []
  const reserved: string[] = []
  const released: string[] = []
  let budget = o.budget ?? 1e9
  const log: Record<string, unknown>[] = []
  const acts: { words: string; confirm: (q: string) => Promise<boolean | 'allow'>; askName: (q: string) => Promise<string | null>; timer?: Timer; afterActionsOff?: boolean; done(line: string, keys?: string[], failed?: true, answered?: true, plain?: boolean): void; fail(): void }[] = [] // keys: what the action saved, returned with its line; failed: a device said no
  const tdb = openDb(':memory:')
  let timerN = 0
  let wakes = 0
  const quiet = { on: o.quiet === true, sets: [] as boolean[] } // desk quiet mode: the setting, and every write to it
  // turn key -> { stage: ms } of every talk turn that wrote its timing
  const timing = () => { const out: Record<string, Record<string, number>> = {}; for (const x of tdb.prepare('SELECT turn, stage, ms FROM turn_timing').all() as { turn: string; stage: string; ms: number }[]) (out[x.turn] ??= {})[x.stage] = x.ms; return out }
  const deps: TalkDeps = {
    timedProgress: o.timedProgress ?? true,
    name: o.name ? () => o.name! : undefined,
    card: o.card, record: o.record, look: o.look, prepare: o.prepare, hooverCard: o.hooverCard, cook: o.cook, russian: o.russian, menuCard: o.menuCard, screen: o.screen, laptopRecent: o.laptopRecent, laptopHalt: o.laptopHalt, lastSaid: o.lastSaid, wakeNamed: o.wakeNamed, bubble: o.bubble, voiceMood: o.voiceMood, moodText: o.moodText, moodSaid: o.moodSaid, wake: () => { wakes++ },
    quiet: o.quiet === undefined ? undefined : { get: () => quiet.on, set: (v) => { quiet.on = v; quiet.sets.push(v) } },
    act: (words, confirm, _prev, _lilyLast, timer, afterActionsOff, askName) => new Promise<string | { line: string; keys: string[]; failed?: true; answered?: true; plain?: true }>((res, rej) => acts.push({ words, confirm, askName: askName!, timer, afterActionsOff, done: (line, keys, failed, answered, plain = true) => res(keys ? { line, keys, ...(failed ? { failed } : {}), ...(answered ? { answered } : {}), ...(plain ? { plain: true as const } : {}) } : line), fail: () => rej(new Error('act failed')) })),
    timer: () => startTimer(tdb, `t${++timerN}`, 'talk', clock.now),
    flux: { send: () => {}, close: () => { state.fluxClosed = true } },
    client: {
      json: (m) => { msgs.push(m); events.push(`j:${m.type}`) }, audio: (b) => { audio.push(b); events.push('a') },
      close: () => { state.clientClosed = true },
    },
    model: { start: (prompt, h) => { if (startThrows) throw new Error('spawn failed'); const [system, input] = prompt.split('\n\nConversation so far:\n'); const m = { input: input.replace(/^\[\d\d:\d\d\] /gm, ''), raw: input, system, h, killed: false }; models.push(m); return { kill: () => { m.killed = true } } } },
    voice: {
      stream: (text, signal) => {
        requested.push(text)
        const ch = channel(); voices.set(text, ch)
        signal.addEventListener('abort', () => { aborted.push(text); if (!o.ignoreAbort) ch.fail() })
        return ch.iter
      },
    },
    cap: { reserve: (t) => { if (t.length > budget) return false; budget -= t.length; reserved.push(t); return true }, release: (t) => { budget += t.length; released.push(t) }, force: (t) => { budget -= t.length; reserved.push(t) } },
    context: (heard) => `SYS(${heard})`,
    clock, log: (r) => { log.push(r) }, modelName: 'haiku', rand: () => 0,
  }
  const conv = new Conversation(deps)
  // Push to talk: Flux events only count while the key is held. The hands-free tests speak through this helper, which presses the key
  // for them: the first event of a Flux turn presses, and an EndOfTurn lets go first (so it lands in the release wait and sends at once).
  let pressed = false, autoCut = true
  const press = () => { // like the screen: pressing while she talks cuts her in first
    if (!pressed) { pressed = true; if (autoCut && msgs.filter((m) => m.type === 'state').at(-1)?.state === 'speaking') conv.onClient({ type: 'cutIn' }); conv.onClient({ type: 'hold' }) }
  }
  const letGo = () => { if (pressed) { pressed = false; conv.onClient({ type: 'release' }) } }
  const fxRaw = (event: string, transcript = '') => conv.onFlux({ type: 'TurnInfo', event, transcript })
  const fx = (event: string, transcript = '') => { if (event === 'EndOfTurn') { press(); letGo() } else press(); fxRaw(event, transcript) }
  const ofType = (t: string) => msgs.filter((m) => m.type === t)
  const last = () => models[models.length - 1]
  return { quiet, wakes: () => wakes, timing, setAutoCut: (v: boolean) => { autoCut = v }, press, letGo, fxRaw, acts, setStartThrows: (v: boolean) => { startThrows = v }, conv, fx, advance, msgs, audio, events, state, models, voices, aborted, requested, reserved, released, ofType, last, log, setBudget: (n: number) => { budget = n } }
}
type Rig = ReturnType<typeof rig>

// He says something; she starts answering "Hello Robin. How are you" (clause 1 has 1 s of audio).
async function firstTurn(r: Rig, said = 'hi there') {
  r.fx('StartOfTurn'); r.fx('Update', said); r.fx('EndOfTurn', said)
  r.last().h.text('Hello Robin. How are you')
  await tick()
  r.voices.get('Hello Robin.')!.push(48000)
  await tick()
}

describe('mic level', () => {
  const tone = (amp: number, n = 1280) => { const b = Buffer.alloc(n * 2); for (let i = 0; i < n; i++) b.writeInt16LE(i % 2 ? -amp : amp, i * 2); return b }
  it('rmsOf: square wave RMS is its amplitude; empty is 0', () => {
    expect(rmsOf(tone(1000))).toBe(1000)
    expect(rmsOf(Buffer.alloc(0))).toBe(0)
  })
  it('levelOf: peak, speech (loud quarter) and room (quiet tenth)', () => {
    const l = Array.from({ length: 100 }, (_, i) => i + 1)
    expect(levelOf(l)).toEqual({ peak: 100, speech: 88, room: 6, n: 100 })
    expect(levelOf([5])).toEqual({ peak: 5, speech: 5, room: 5, n: 1 })
  })
  it('a held turn logs his mic level with the words heard', () => {
    const r = rig()
    r.press(); r.fxRaw('StartOfTurn')
    for (const a of [200, 3000, 4000, 300]) r.conv.onMic(tone(a))
    r.fx('EndOfTurn', 'hello there')
    expect(r.log).toContainEqual({ micLevel: { peak: 4000, speech: 4000, room: 200, n: 4 }, heard: 'hello there' })
  })
  it('mic while not held is not counted', () => {
    const r = rig()
    r.press(); r.fxRaw('StartOfTurn'); r.conv.onMic(tone(100))
    r.letGo(); r.conv.onMic(tone(5000)) // after he lets go: not his turn any more
    r.fxRaw('EndOfTurn', 'hi')
    expect(r.log.find((x) => 'micLevel' in x)).toMatchObject({ micLevel: { peak: 100, n: 1 } })
  })
})

describe('Conversation state machine', () => {
  it('normal turn: thinking, clauses in order, turnDone, listening, timing, history', async () => {
    const r = rig()
    await firstTurn(r)
    expect(r.ofType('state').map((m) => m.state)).toEqual(['thinking', 'speaking'])
    expect(r.last().input).toBe('{owner}: hi there')
    expect(r.last().system).toBe('SYS(hi there)')
    r.last().h.end(true)
    await tick()
    r.voices.get('Hello Robin.')!.end()
    r.voices.get('How are you')!.push(24000); r.voices.get('How are you')!.end()
    await tick()
    expect(r.ofType('clause').map((m) => m.text)).toEqual(['Hello Robin.', 'How are you'])
    expect(r.ofType('turnDone')).toHaveLength(1)
    expect(r.audio.map((b) => b.length)).toEqual([48000, 24000])
    r.advance(1600) // 1.5 s of audio sent: the server's estimate has passed, but only the browser knows it has played
    expect(r.ofType('state').at(-1)!.state).toBe('speaking')
    r.conv.onClient({ type: 'drained', turn: 1 })
    expect(r.ofType('state').at(-1)!.state).toBe('listening')
    const tm = r.ofType('timing')[0]
    expect(tm).toMatchObject({ turn: 1, model: 'haiku', replyChars: 'Hello Robin. How are you'.length, interrupted: false })
    expect(tm.firstClause).toBeTypeOf('number')
    // next turn sees both lines
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'thanks')
    expect(r.last().input).toBe('{owner}: hi there\nBrixo: Hello Robin. How are you\n{owner}: thanks')
    expect(r.log[0]).toMatchObject({ you: 'hi there', lily: 'Hello Robin. How are you' })
  })

  it('a bare "stop" just after his reply ends is dropped, not answered', async () => {
    const r = rig()
    await firstTurn(r)
    r.last().h.end(true); await tick()
    r.voices.get('Hello Robin.')!.end(); r.voices.get('How are you')!.end(); await tick()
    r.conv.onClient({ type: 'drained', turn: 1 })
    r.advance(2000)
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'Stop.'); await tick()
    expect(r.models).toHaveLength(1)
    r.advance(7000) // later, a bare stop is a real ask again (music, hoover)
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'stop'); await tick()
    expect(r.models.length + r.acts.length).toBeGreaterThan(1)
  })
  // Robin 27 Dec: "Stop." closed the talk and the mic, twice, while he was still putting him right.
  it('hands-free: a bare "stop" just after his reply is silence, then he listens 6 s and closes quietly', async () => {
    const r = rig()
    await firstTurn(r)
    r.last().h.end(true); await tick()
    r.voices.get('Hello Robin.')!.end(); r.voices.get('How are you')!.end(); await tick()
    r.conv.onClient({ type: 'drained', turn: 1 })
    r.conv.onClient({ type: 'hold', auto: true }); r.advance(1500)
    r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'Stop.'); await tick()
    expect(r.models).toHaveLength(1)
    r.advance(5900); expect(r.ofType('ended')).toEqual([])
    r.advance(200); expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'quiet' }])
    expect(r.ofType('nothing')).toHaveLength(0)
  })
  it('hands-free: what he says after "stop" is answered; a second "stop" closes the talk', async () => {
    const talk = async () => {
      const r = rig()
      await firstTurn(r)
      r.last().h.end(true); await tick()
      r.voices.get('Hello Robin.')!.end(); r.voices.get('How are you')!.end(); await tick()
      r.conv.onClient({ type: 'drained', turn: 1 }); r.conv.onClient({ type: 'hold', auto: true })
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'Stop.'); await tick(); r.advance(2000)
      return r
    }
    const a = await talk()
    a.fxRaw('StartOfTurn'); a.fxRaw('EndOfTurn', 'I said the weather.'); await tick()
    expect(a.models).toHaveLength(2)
    expect(a.last().input.endsWith('{owner}: I said the weather.')).toBe(true)
    const b = await talk()
    b.fxRaw('StartOfTurn'); b.fxRaw('EndOfTurn', 'stop'); await tick()
    expect(b.models).toHaveLength(1)
    expect(b.ofType('ended')).toEqual([{ type: 'ended', reason: 'stop' }])
  })
  it('hands-free: an empty EndOfTurn after his reply listens again and ends quiet in 6 s', async () => {
    const r = rig()
    await firstTurn(r)
    r.last().h.end(true); await tick()
    r.voices.get('Hello Robin.')!.end(); r.voices.get('How are you')!.end(); await tick()
    r.conv.onClient({ type: 'drained', turn: 1 })
    r.conv.onClient({ type: 'hold', auto: true })
    r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'hm'); r.fxRaw('EndOfTurn', ''); await tick()
    expect(r.models).toHaveLength(1)
    r.advance(6100)
    expect(r.ofType('ended')).toHaveLength(1)
  })
  describe('echo just after his reply (Logitech mic, 12-02)', () => {
    const done = async (r: Rig) => {
      await firstTurn(r)
      r.last().h.end(true); await tick()
      r.voices.get('Hello Robin.')!.end(); r.voices.get('How are you')!.end(); await tick()
      r.conv.onClient({ type: 'drained', turn: 1 })
      r.conv.onClient({ type: 'hold', auto: true })
    }
    it('his own words heard back within 6 s start no turn and are logged', async () => {
      const r = rig(); await done(r); r.advance(5500)
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'How are you?'); await tick()
      expect(r.models).toHaveLength(1)
      expect(r.log.at(-1)).toEqual({ echoAfter: 'How are you?' })
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', "what's the weather"); await tick() // still listening: Robin's real line then goes through
      expect(r.last().input).toMatch(/\{owner\}: what's the weather$/)
    })
    it('a line with his own words in it is Robin, not echo', async () => {
      const r = rig(); await done(r); r.advance(1500)
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'how are you doing'); await tick()
      expect(r.models).toHaveLength(2)
    })
    it('a one-word answer like "Robin" or "fine" is never echo', async () => {
      const r = rig(); await done(r); r.advance(500)
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'Robin.'); await tick()
      expect(r.models).toHaveLength(2)
    })
    it('an echo: "Timer set for 2 minutes." heard back as "Set for two minutes."', async () => {
      const r = rig()
      r.fx('StartOfTurn'); r.fx('EndOfTurn', 'hi there'); r.last().h.text('Timer set for 2 minutes.'); r.last().h.end(true); await tick()
      r.voices.get('Timer set for 2 minutes.')!.end(); await tick()
      r.conv.onClient({ type: 'drained', turn: 1 }); r.conv.onClient({ type: 'hold', auto: true }); r.advance(3900)
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'Set for two minutes.'); await tick()
      expect(r.models).toHaveLength(1)
      expect(r.log.at(-1)).toEqual({ echoAfter: 'Set for two minutes.' })
    })
    const asked = async (r: Rig, q: string) => {
      r.fx('StartOfTurn'); r.fx('EndOfTurn', 'cooking mode'); r.last().h.text(q); r.last().h.end(true); await tick()
      r.voices.get(q)!.end(); await tick()
      r.conv.onClient({ type: 'drained', turn: 1 }); r.conv.onClient({ type: 'hold', auto: true }); r.advance(3000)
    }
    it('an echo: his question heard back before the answer is cut, the answer goes on', async () => {
      const r = rig(); await asked(r, 'What are you cooking?')
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'And what are you cooking? Carbonara.'); await tick()
      expect(r.log).toContainEqual({ echoLead: 'And what are you cooking? Carbonara.' })
      expect(r.last().input).toMatch(/\{owner\}: Carbonara\.$/)
    })
    it('a question that starts with "So" is cut too', async () => {
      const r = rig(); await asked(r, 'So what are you cooking?')
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'So what are you cooking? Carbonara.'); await tick()
      expect(r.last().input).toMatch(/\{owner\}: Carbonara\.$/)
    })
    it('his question heard back alone starts no turn', async () => {
      const r = rig(); await asked(r, 'What are you cooking?')
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'What are you cooking?'); await tick()
      expect(r.models).toHaveLength(1)
    })
    it('an answer that picks part of his question is kept whole', async () => {
      const r = rig(); await asked(r, 'Tofu, or leave it out?')
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'leave it out'); await tick()
      expect(r.last().input).toMatch(/\{owner\}: leave it out$/)
      expect(r.log.some((l: any) => 'echoLead' in l)).toBe(false)
    })
    it('a number answer is never echo, even when he just said numbers', async () => {
      const r = rig(); await done(r); r.advance(500)
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'Five hundred.'); await tick()
      expect(r.models).toHaveLength(2)
    })
    it('after 6 s the same words are his', async () => {
      const r = rig(); await done(r); r.advance(4500); r.conv.onClient({ type: 'hold', auto: true }); r.advance(1600) // a fresh hold: the first one's 6 s no-speech end never fires
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'How are you?'); await tick()
      expect(r.models).toHaveLength(2)
    })
  })
  it('after an act turn (music, hoover) a bare "stop" is still a real ask', async () => {
    const r = rig()
    await actTurn(r, 'play some music')
    await finishVoices(r, 'On it.')
    r.acts[0].done('Playing.'); await tick()
    await finishVoices(r, OK, 'Playing.')
    r.conv.onClient({ type: 'drained', turn: 1 })
    r.advance(2000)
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'stop'); await tick()
    expect(r.models.length + r.acts.length).toBeGreaterThan(2)
  })
  it('the backstop finishes her turn if the browser never says drained', async () => {
    const r = rig()
    await firstTurn(r)
    r.last().h.end(true); await tick()
    r.voices.get('Hello Robin.')!.end(); r.voices.get('How are you')!.end(); await tick()
    r.advance(5000); expect(r.ofType('state').at(-1)!.state).toBe('speaking')
    r.advance(1100); expect(r.ofType('state').at(-1)!.state).toBe('listening')
  })
  it('silence does not end the session while she is still playing, and he gets the full 60 s after', async () => {
    const r = rig()
    await firstTurn(r)
    r.last().h.end(true); await tick()
    r.voices.get('Hello Robin.')!.end(); r.voices.get('How are you')!.push(48000 * 70); r.voices.get('How are you')!.end(); await tick() // 70 s of her, sent at once
    r.advance(61_000); expect(r.state.clientClosed).toBe(false)
    r.conv.onClient({ type: 'drained', turn: 1 })
    r.advance(59_000); expect(r.state.clientClosed).toBe(false)
    r.advance(2_000); expect(r.state.clientClosed).toBe(true)
  })
  it('a one-word answer that lands as she finishes is his, not dropped', async () => {
    const r = rig(); r.setAutoCut(false) // held without cutting her in: his words arrive as she finishes
    await firstTurn(r)
    r.last().h.end(true); await tick()
    r.voices.get('Hello Robin.')!.end(); r.voices.get('How are you')!.end(); await tick()
    r.fx('StartOfTurn') // a press while she is still speaking: the server cuts her in
    r.conv.onClient({ type: 'drained', turn: 1 })
    r.fx('EndOfTurn', 'fine')
    r.conv.onClient({ type: 'heard', turn: 1, seconds: 2 }); await tick()
    expect(r.models).toHaveLength(2)
    expect(r.last().input.endsWith('{owner}: fine')).toBe(true)
  })
  it('her own words arriving just after she finishes are still treated as echo', async () => {
    const r = rig()
    await firstTurn(r)
    r.last().h.end(true); await tick()
    r.voices.get('Hello Robin.')!.end(); r.voices.get('How are you')!.end(); await tick()
    r.fx('StartOfTurn')
    r.conv.onClient({ type: 'drained', turn: 1 })
    r.fx('EndOfTurn', 'how are you')
    expect(r.models).toHaveLength(1)
  })
  it('a growing echo does not become his on its first word', async () => {
    const r = rig()
    await firstTurn(r)
    r.last().h.end(true); await tick()
    r.voices.get('Hello Robin.')!.end(); r.voices.get('How are you')!.end(); await tick()
    r.fx('StartOfTurn')
    r.conv.onClient({ type: 'drained', turn: 1 })
    r.fx('Update', 'how'); r.fx('Update', 'how are'); r.fx('EndOfTurn', 'how are you')
    expect(r.models).toHaveLength(1)
  })
  it('a noise while she is thinking: his held words still get an answer', () => {
    const r = rig()
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'what is the weather')
    r.fx('StartOfTurn'); expect(r.models[0].killed).toBe(true)
    r.fx('EndOfTurn', '')
    expect(r.models).toHaveLength(2)
    expect(r.last().input).toBe('{owner}: what is the weather')
  })
  it('a throw while starting the model fails that turn only and says so', () => {
    const r = rig()
    r.setStartThrows(true)
    expect(() => { r.fx('StartOfTurn'); r.fx('EndOfTurn', 'hi') }).not.toThrow()
    expect(r.ofType('error')).toHaveLength(1)
    expect(r.ofType('state').at(-1)!.state).toBe('listening')
    r.setStartThrows(false)
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'again')
    expect(r.last().input).toBe('{owner}: again')
  })
  it('an empty EndOfTurn is ignored', () => {
    const r = rig()
    r.fx('StartOfTurn'); r.fx('EndOfTurn', '')
    expect(r.models).toHaveLength(0)
    expect(r.ofType('you')).toHaveLength(0)
  })

  it('clauses play in order even when a later clause voice answers first', async () => {
    const r = rig()
    r.fx('EndOfTurn', 'go')
    r.last().h.text('One. Two. Three.')
    r.last().h.end(true)
    await tick()
    r.voices.get('Two.')!.push(20); r.voices.get('Two.')!.end()
    await tick()
    expect(r.audio).toHaveLength(0) // clause one has said nothing yet
    r.voices.get('Three.')!.push(10); r.voices.get('Three.')!.end()
    await tick()
    expect(r.audio).toHaveLength(0)
    r.voices.get('One.')!.push(30); r.voices.get('One.')!.end()
    await tick()
    expect(r.audio.map((b) => b.length)).toEqual([30, 20, 10])
    expect(r.ofType('clause').map((m) => m.text)).toEqual(['One.', 'Two.', 'Three.'])
  })

  it('at most 2 voice requests at once: his ElevenLabs plan refuses more', async () => {
    const r = rig()
    r.fx('EndOfTurn', 'go')
    r.last().h.text('One. Two. Three. Four. Five.')
    r.last().h.end(true)
    await tick()
    expect([...r.voices.keys()]).toEqual(['One.', 'Two.'])
    r.voices.get('One.')!.end()
    await tick()
    expect([...r.voices.keys()]).toEqual(['One.', 'Two.', 'Three.'])
    r.voices.get('Two.')!.end(); r.voices.get('Three.')!.end()
    await tick()
    expect([...r.voices.keys()]).toEqual(['One.', 'Two.', 'Three.', 'Four.', 'Five.'])
  })

  it('odd-length chunks are re-joined into whole 16-bit samples', async () => {
    const r = rig()
    r.fx('EndOfTurn', 'go'); r.last().h.text('One. '); await tick()
    r.voices.get('One.')!.push(5); r.voices.get('One.')!.push(5); r.voices.get('One.')!.end(); await tick()
    expect(r.audio.map((b) => b.length)).toEqual([4, 6])
  })

  describe('interrupts', () => {
    // After the interrupt: flush is sent, heard comes back, the next turn's input has only what he heard.
    const interruptWith = async (words: string, o: { ignoreAbort?: boolean } = {}) => {
      const r = rig(o)
      await firstTurn(r)
      r.fx('StartOfTurn') // pressing while she talks cuts her in at once: no duck
      expect(r.ofType('duck')).toHaveLength(0)
      r.fx('Update', words)
      expect(r.ofType('flush')).toEqual([{ type: 'flush', turn: 1 }])
      expect(r.models[0].killed).toBe(true)
      expect(r.aborted.length).toBeGreaterThan(0)
      expect(r.ofType('state').at(-1)!.state).toBe('listening')
      return r
    }

    it('interrupt on "stop": she goes silent (Robin 16 Nov: no "OK, I\'ll stop"), history holds only what played', async () => {
      const r = await interruptWith('stop')
      r.fx('EndOfTurn', 'stop')
      r.conv.onClient({ type: 'heard', turn: 1, seconds: 0.5 })
      await tick()
      expect(r.models).toHaveLength(1) // a bare stop gets no answer turn
      r.fx('StartOfTurn'); r.fx('EndOfTurn', 'what time is it'); await tick()
      expect(r.models).toHaveLength(2)
      // 0.5 s of "Hello Robin." (12 chars, 1 s): 6 chars "Hello " -> "Hello"
      expect(r.last().input).toBe('{owner}: hi there\nBrixo: Hello [he cut in]\n{owner}: what time is it')
    })

    it('interrupt on 2 new words', async () => {
      const r = await interruptWith('actually tell me the weather')
      r.fx('EndOfTurn', 'actually tell me the weather')
      r.conv.onClient({ type: 'heard', turn: 1, seconds: 1 })
      await tick()
      expect(r.last().input).toContain('Brixo: Hello Robin. [he cut in]')
      expect(r.last().input.endsWith('{owner}: actually tell me the weather')).toBe(true)
    })

    it('no heard within 500 ms means 0 s played', async () => {
      const r = await interruptWith('stop now please'); r.fx('EndOfTurn', 'stop now please')
      r.advance(499); await tick(); expect(r.models).toHaveLength(1)
      r.advance(2); await tick()
      expect(r.last().input).toBe('{owner}: hi there\nBrixo: [he cut in]\n{owner}: stop now please')
    })

    it('an interrupt that arrives as the EndOfTurn itself also works', async () => {
      const r = rig(); await firstTurn(r)
      r.fx('StartOfTurn'); r.fx('EndOfTurn', 'wait a sec')
      expect(r.ofType('flush')).toHaveLength(1)
      r.conv.onClient({ type: 'heard', turn: 1, seconds: 1 }); await tick()
      expect(r.models).toHaveLength(2)
    })

    it('nothing is sent for a turn after its flush', async () => {
      const r = await interruptWith('stop', { ignoreAbort: true }) // a voice that keeps talking after abort
      const before = r.events.length
      r.models[0].h.text(' and more. Words here.'); r.models[0].h.end(true)
      r.voices.get('Hello Robin.')!.push(100); r.voices.get('Hello Robin.')!.end()
      await tick(); r.advance(5000)
      expect(r.events.slice(before).filter((e) => e !== 'j:state' && e !== 'j:restore')).toEqual([])
      expect(r.ofType('turnDone')).toHaveLength(0)
    })
  })


  it('StartOfTurn while thinking kills the model and joins his words to the next EndOfTurn', async () => {
    const r = rig()
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'what is the weather')
    expect(r.models).toHaveLength(1)
    r.fx('StartOfTurn')
    expect(r.models[0].killed).toBe(true)
    expect(r.ofType('state').at(-1)!.state).toBe('listening')
    r.fx('Update', 'in London'); r.fx('EndOfTurn', 'in London')
    expect(r.models).toHaveLength(2)
    expect(r.last().input).toBe('{owner}: what is the weather in London')
    expect(r.ofType('flush')).toHaveLength(0)
  })

  it('the name setting changes the bye word and the history label', async () => {
    const r = rig({ name: 'Sam' })
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'bye Brixo')
    expect(r.ofType('ended')).toEqual([])
    r.conv.end('time')
    const s = rig({ name: 'Sam' })
    s.fx('StartOfTurn'); s.fx('EndOfTurn', 'ok bye, sam')
    expect(s.ofType('ended')).toEqual([{ type: 'ended', reason: 'bye' }])
    expect(s.models).toHaveLength(0)
    for (const [name, said, ends] of [['José', 'Bye, José.', true], ['Zoë', 'bye zoë', true], ['Mary-Jo', 'bye Mary Jo', true], ['Sam', 'bye Samuel', false], ['José', 'bye Joséph', false]] as const) {
      const t = rig({ name }); t.fx('StartOfTurn'); t.fx('EndOfTurn', said)
      expect(t.ofType('ended').length, said).toBe(ends ? 1 : 0)
      t.conv.end('time')
    }
  })
  it('the name setting labels her lines in the history', async () => {
    const r = rig({ name: 'Sam' })
    await firstTurn(r)
    r.last().h.end(true); await tick()
    r.voices.get('Hello Robin.')!.end(); r.voices.get('How are you')!.end(); await tick()
    r.conv.onClient({ type: 'drained', turn: 1 })
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'thanks')
    expect(r.last().input).toBe('{owner}: hi there\nSam: Hello Robin. How are you\n{owner}: thanks')
  })
  it('"bye Brixo" ends the session with no model call', () => {
    const r = rig()
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'ok bye, Brixo')
    expect(r.models).toHaveLength(0)
    expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'bye' }])
    expect(r.state.fluxClosed && r.state.clientClosed).toBe(true)
  })

  it('60 s of silence ends it; speech resets the clock', () => {
    const r = rig()
    r.advance(59_000); r.press(); r.letGo(); r.advance(59_000) // an empty press resets the clock too
    expect(r.ofType('ended')).toHaveLength(0)
    r.advance(2_000)
    expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'silence' }])
  })

  it('the 30 minute cap ends it', () => {
    const r = rig()
    for (let i = 0; i < 31; i++) { r.fx('Update', 'still here'); r.advance(59_000) }
    expect(r.ofType('ended').at(-1)).toEqual({ type: 'ended', reason: 'time' })
  })

  it('model failure: plain error, back to listening, his line leaves no history', async () => {
    const r = rig()
    r.fx('EndOfTurn', 'hello'); r.last().h.end(false)
    expect(r.ofType('error')).toEqual([{ type: 'error', message: 'Could not get an answer' }])
    expect(r.ofType('state').at(-1)!.state).toBe('listening')
    r.fx('EndOfTurn', 'again')
    expect(r.last().input).toBe('{owner}: again')
  })

  it('a model that ends with no text is the same failure', () => {
    const r = rig()
    r.fx('EndOfTurn', 'hello'); r.last().h.end(true)
    expect(r.ofType('error')).toHaveLength(1)
    expect(r.ofType('state').at(-1)!.state).toBe('listening')
  })

  it('over the daily voice cap: error line shows the unspoken clause, session ends, nothing spoken', async () => {
    const r = rig({ budget: 5 })
    r.fx('EndOfTurn', 'hello'); r.last().h.text('Hello Robin. More.'); await tick()
    expect(r.ofType('error')).toEqual([{ type: 'error', message: 'Daily voice limit reached. Hello Robin.' }])
    expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'cap' }])
    expect(r.requested).toEqual([])
    expect(r.models[0].killed).toBe(true)
  })

  it('a voice that fails before any sound gives its characters back and stops the turn', async () => {
    const r = rig()
    r.fx('EndOfTurn', 'hello'); r.last().h.text('Hello Robin. '); await tick()
    r.voices.get('Hello Robin.')!.fail(); await tick()
    expect(r.released).toEqual(['Hello Robin.'])
    expect(r.ofType('error')).toEqual([{ type: 'error', message: 'Voice failed' }])
    expect(r.models[0].killed).toBe(true)
  })

  it('an unsent clause is released when he cuts in; a clause that made sound is kept', async () => {
    const r = rig(); await firstTurn(r)
    r.last().h.text('. And more.'); await tick()
    r.fx('StartOfTurn'); r.fx('Update', 'stop')
    expect(r.released).toContain('How are you.')
    expect(r.released).not.toContain('Hello Robin.')
  })

  it('ending kills the model and the voice and closes Flux and the client', async () => {
    const r = rig(); await firstTurn(r)
    r.conv.onClient({ type: 'end' })
    expect(r.models[0].killed).toBe(true)
    expect(r.aborted.length).toBeGreaterThan(0)
    expect(r.state.fluxClosed && r.state.clientClosed).toBe(true)
  })
})

describe('push to talk', () => {
  it('a press as she starts speaking cuts her in on the server, even when the screen sent no cutIn', async () => {
    const r = rig(); await firstTurn(r)
    expect(r.ofType('state').at(-1)!.state).toBe('speaking')
    r.setAutoCut(false); r.press() // the screen still showed thinking: hold only
    expect(r.ofType('flush')).toEqual([{ type: 'flush', turn: 1 }])
    r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'what about tomorrow'); r.letGo(); r.fxRaw('EndOfTurn', 'what about tomorrow')
    r.conv.onClient({ type: 'heard', turn: 1, seconds: 1 }); await tick()
    expect(r.models).toHaveLength(2)
    expect(r.last().input.endsWith('{owner}: what about tomorrow')).toBe(true)
  })
  it('holding the key in silence never ends the call; after release the 60 s silence rule applies', () => {
    const r = rig()
    r.press(); r.advance(120_000)
    expect(r.ofType('ended')).toHaveLength(0)
    r.letGo(); r.advance(700); r.advance(60_500)
    expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'silence' }])
  })
  it('afterWords strips words already sent, compared as words', () => {
    expect(afterWords('whatever you like', 'what')).toBe('whatever you like')
    expect(afterWords('A, b c d', 'a b')).toBe('c d')
    expect(afterWords('what is the weather in leeds', 'what is the weather')).toBe('in leeds')
    expect(afterWords('something else', 'what is')).toBe('something else')
    expect(afterWords('hi', '')).toBe('hi')
  })
  it('a press while she is thinking with no new StartOfTurn adds to his words: one answer to the whole question', async () => {
    const r = rig()
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'what is the weather')
    expect(r.models).toHaveLength(1)
    r.press(); r.fxRaw('Update', 'what is the weather in leeds'); r.letGo(); r.fxRaw('EndOfTurn', 'what is the weather in leeds')
    await tick()
    expect(r.models[0].killed).toBe(true)
    expect(r.models).toHaveLength(2)
    expect(r.last().input.endsWith('{owner}: what is the weather in leeds')).toBe(true)
  })
  const hold = (r: Rig) => r.conv.onClient({ type: 'hold' })
  const release = (r: Rig) => r.conv.onClient({ type: 'release' })
  it('a pause inside one hold: two EndOfTurns, then release, is ONE turn with both parts', () => {
    const r = rig()
    hold(r)
    r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'I was thinking about')
    r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'the weather')
    expect(r.models).toHaveLength(0)
    release(r); r.advance(700)
    expect(r.models).toHaveLength(1)
    expect(r.last().input).toBe('{owner}: I was thinking about the weather')
  })
  it('release with only an Update: after 700 ms the turn starts with that text', () => {
    const r = rig()
    hold(r); r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'what time is it')
    release(r); r.advance(699); expect(r.models).toHaveLength(0)
    r.advance(2)
    expect(r.models).toHaveLength(1)
    expect(r.last().input).toBe('{owner}: what time is it')
  })
  it('an EndOfTurn during the 700 ms wait starts the turn at once, not twice when the timer fires', () => {
    const r = rig()
    hold(r); r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'what time')
    release(r); r.advance(100)
    r.fxRaw('EndOfTurn', 'what time is it')
    expect(r.models).toHaveLength(1)
    r.advance(1000)
    expect(r.models).toHaveLength(1)
    expect(r.last().input).toBe('{owner}: what time is it')
  })
  it('Flux events while not holding are ignored: no turn, nothing shown', () => {
    const r = rig()
    r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'noise'); r.fxRaw('EndOfTurn', 'noise')
    r.advance(2000)
    expect(r.models).toHaveLength(0)
    expect(r.ofType('you')).toHaveLength(0)
  })
  it('a second press inside the same Flux turn only sends the new words', async () => {
    const r = rig()
    hold(r); r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'a b'); r.fxRaw('EndOfTurn', 'a b')
    release(r); r.advance(700)
    expect(r.last().input).toBe('{owner}: a b')
    r.last().h.text('SAY Fine.'); r.last().h.end(true); await tick()
    r.voices.get('Fine.')!.push(48000); r.voices.get('Fine.')!.end(); await tick()
    r.conv.onClient({ type: 'drained', turn: 1 })
    expect(r.ofType('state').at(-1)!.state).toBe('listening')
    hold(r); r.fxRaw('Update', 'a b c'); r.fxRaw('Update', 'a b c d'); r.fxRaw('EndOfTurn', 'a b c d')
    release(r); r.advance(700)
    expect(r.models).toHaveLength(2)
    expect(r.last().input.endsWith('{owner}: c d')).toBe(true)
  })
  it('cutIn then hold while she speaks: she stops, and his words become the next turn without echo filtering', async () => {
    const r = rig()
    await firstTurn(r)
    r.conv.onClient({ type: 'cutIn' })
    expect(r.ofType('flush')).toEqual([{ type: 'flush', turn: 1 }])
    hold(r)
    r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'hello james how are you') // her own words: still his, he chose to talk
    release(r); r.advance(700)
    r.conv.onClient({ type: 'heard', turn: 1, seconds: 1 }); await tick()
    expect(r.models).toHaveLength(2)
    expect(r.last().input.endsWith('{owner}: hello james how are you')).toBe(true)
    expect(r.ofType('duck')).toHaveLength(0)
  })
  it('"bye Brixo" said in a hold ends the session', () => {
    const r = rig()
    hold(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'ok bye Brixo')
    release(r); r.advance(700)
    expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'bye' }])
    expect(r.models).toHaveLength(0)
  })
  it('letting go with nothing said starts no turn', () => {
    const r = rig()
    hold(r); r.fxRaw('StartOfTurn'); release(r); r.advance(700)
    expect(r.models).toHaveLength(0)
  })
})

describe('hands-free (auto hold)', () => {
  const auto = (r: Rig) => r.conv.onClient({ type: 'hold', auto: true })
  it('his words then EndOfTurn start one turn at once, with no release message', () => {
    const r = rig()
    auto(r); r.fxRaw('StartOfTurn'); r.fxRaw('Update', "what's on my calendar"); r.fxRaw('EndOfTurn', "what's on my calendar")
    expect(r.models).toHaveLength(1) // no clock advance: no 200/700 ms release wait
    expect(r.last().input).toBe("{owner}: what's on my calendar")
    r.advance(6000)
    expect(r.models).toHaveLength(1)
    expect(r.ofType('nothing')).toHaveLength(0)
  })
  // Robin 27 Dec: "he stops listening halfway through my sentence or if I'm thinking". The end of a pause sent his half sentence, and all he said until the answer began was thrown away.
  describe('he goes on while Brixo thinks', () => {
    const half = (o?: Parameters<typeof rig>[0]) => { const r = rig(o); auto(r); r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'I need to pay a bill'); r.fxRaw('EndOfTurn', 'I need to pay a bill'); return r }
    it('the rest of his sentence joins the first half: one answer to all of it', async () => {
      const r = half(); expect(r.models).toHaveLength(1)
      r.advance(1500)
      r.fxRaw('StartOfTurn'); expect(r.models[0].killed).toBe(false) // a sound alone stops nothing
      r.fxRaw('Update', 'call the'); expect(r.models[0].killed).toBe(true)
      expect(r.ofType('state').at(-1)!.state).toBe('listening')
      r.fxRaw('EndOfTurn', 'call the bank'); await tick()
      expect(r.models).toHaveLength(2)
      expect(r.last().input).toBe('{owner}: I need to pay a bill call the bank')
      expect(r.log).toContainEqual({ thinkHeard: 'call the', joined: true })
    })
    it('a third part joins too', async () => {
      const r = half()
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'call the bank'); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'on Monday'); await tick()
      expect(r.last().input).toBe('{owner}: I need to pay a bill call the bank on Monday')
      expect(r.models.filter((m) => !m.killed)).toHaveLength(1)
    })
    it.each(['', 'um', 'Mhmm.', 'uh, um', 'Brixo.'])('a noise or a filler (%j) leaves his answer alone', async (heard) => {
      const r = half()
      r.fxRaw('StartOfTurn'); r.fxRaw('Update', heard); r.fxRaw('EndOfTurn', heard); await tick()
      expect(r.models).toHaveLength(1); expect(r.models[0].killed).toBe(false)
    })
    it('words that never get an end still get the answer, never a silent close', async () => {
      const r = half()
      r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'call the bank'); r.advance(6100); await tick()
      expect(r.ofType('ended')).toEqual([])
      expect(r.last().input).toBe('{owner}: I need to pay a bill call the bank')
      const e = half()
      e.fxRaw('StartOfTurn'); e.fxRaw('Update', 'call'); e.fxRaw('EndOfTurn', ''); e.advance(6100); await tick()
      expect(e.ofType('ended')).toEqual([]); expect(e.models).toHaveLength(2)
    })
    it('"stop" while he thinks drops the answer and he listens', async () => {
      const r = half()
      r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'stop'); r.fxRaw('EndOfTurn', 'Stop.'); await tick()
      expect(r.models).toHaveLength(1); expect(r.models[0].killed).toBe(true); expect(r.ofType('ended')).toEqual([])
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'what time is it'); await tick()
      expect(r.last().input.endsWith('{owner}: what time is it')).toBe(true); expect(r.last().input).not.toContain('pay a bill')
    })
    it('an action that has started is never cancelled; the words are logged', async () => {
      const r = half()
      r.last().h.text('ACT\n'); await tick(); expect(r.acts).toHaveLength(1)
      const was = r.models.length
      if (r.ofType('state').at(-1)!.state !== 'thinking') throw new Error('the test needs the thinking state')
      r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'call the bank'); r.fxRaw('EndOfTurn', 'call the bank'); await tick()
      expect(r.acts).toHaveLength(1); expect(r.models).toHaveLength(was)
      expect(r.log).toContainEqual({ thinkHeard: 'call the bank', joined: false })
    })
    it('push to talk is unchanged: words after he lets go are still ignored', async () => {
      const r = rig()
      r.fx('StartOfTurn'); r.fx('EndOfTurn', 'I need to pay a bill'); await tick()
      r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'call the bank'); r.fxRaw('EndOfTurn', 'call the bank'); await tick()
      expect(r.models).toHaveLength(1); expect(r.models[0].killed).toBe(false)
    })
  })
  describe('he stops in the middle of a phrase', () => {
    const say = (r: Rig, t: string) => { r.fxRaw('StartOfTurn'); r.fxRaw('Update', t); r.fxRaw('EndOfTurn', t) }
    it('waits 2.5 s for the rest and sends one sentence', async () => {
      const r = rig(); auto(r); say(r, 'Can you remind me to?'); expect(r.models).toHaveLength(0)
      r.advance(2400); say(r, 'call the bank'); await tick()
      expect(r.models).toHaveLength(1); expect(r.last().input).toBe('{owner}: Can you remind me to? call the bank')
      r.advance(3000); expect(r.models).toHaveLength(1)
    })
    it('nothing more comes: it is answered as it is, after 2.5 s', () => {
      const r = rig(); auto(r); say(r, 'Set a timer for'); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', '')
      r.advance(2499); expect(r.models).toHaveLength(0)
      r.advance(1); expect(r.models).toHaveLength(1)
    })
    it('the rest begins but never ends: all of it is still answered', async () => {
      const r = rig(); auto(r); say(r, 'I was thinking about'); r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'the garden')
      r.advance(3000); expect(r.models).toHaveLength(0) // he is talking: the short wait is off
      r.advance(3100); await tick()
      expect(r.last().input).toBe('{owner}: I was thinking about the garden'); expect(r.ofType('ended')).toEqual([])
    })
    it.each(["What's the weather like?", 'Turn the lamp on.', 'Tell me a joke.', 'Yes.', 'What are we up to today?', 'Bring up the recipe I was just talking about.'])('a finished line is sent at once: %s', (line) => {
      const r = rig(); auto(r); say(r, line); expect(r.models.length + r.acts.length).toBe(1)
    })
  })
  it('6000 ms with nothing said sends nothing and ends the session with reason nothing', () => {
    const r = rig()
    auto(r); r.fxRaw('StartOfTurn'); r.fxRaw('Update', ''); r.advance(5999)
    expect(r.ofType('nothing')).toHaveLength(0)
    r.advance(1)
    expect(r.ofType('nothing')).toEqual([{ type: 'nothing' }])
    expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'nothing' }])
    expect(r.events.indexOf('j:nothing')).toBeLessThan(r.events.indexOf('j:ended'))
    expect(r.state.clientClosed).toBe(true)
    expect(r.models).toHaveLength(0)
  })
  it('words at 5900 ms: no nothing, and the session stays open', () => {
    const r = rig()
    auto(r); r.advance(5900); r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'um what')
    r.advance(200)
    expect(r.ofType('nothing')).toHaveLength(0)
    expect(r.ofType('ended')).toHaveLength(0)
    r.fxRaw('EndOfTurn', 'um what time is it')
    expect(r.last().input).toBe('{owner}: um what time is it')
  })
  it('an empty EndOfTurn does not release an auto hold', () => {
    const r = rig()
    auto(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', '')
    expect(r.models).toHaveLength(0)
    r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'hello there')
    expect(r.last().input).toBe('{owner}: hello there')
  })
  it('words heard but never committed (Update, then an empty EndOfTurn, then silence) still end as nothing 6 s later', () => {
    const r = rig()
    auto(r); r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'hello'); r.fxRaw('EndOfTurn', '')
    r.advance(5999)
    expect(r.ofType('ended')).toHaveLength(0)
    r.advance(1)
    expect(r.ofType('nothing')).toEqual([{ type: 'nothing' }])
    expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'nothing' }])
    expect(r.models).toHaveLength(0)
  })
  it('an Update with words and then no more Flux events ends as nothing 6 s after that Update', () => {
    const r = rig()
    auto(r); r.advance(3000); r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'hello')
    r.advance(5999)
    expect(r.ofType('ended')).toHaveLength(0)
    r.advance(1)
    expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'nothing' }])
  })
  it('empty Updates through silence do not push the 6 s limit back', () => {
    const r = rig()
    auto(r); r.advance(3000); r.fxRaw('Update', ''); r.advance(3000)
    expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'nothing' }])
  })
  it('after his turn is sent, the 6 s limit is off', () => {
    const r = rig()
    auto(r); r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'what time is it'); r.fxRaw('EndOfTurn', 'what time is it')
    r.advance(6000)
    expect(r.ofType('nothing')).toHaveLength(0)
    expect(r.ofType('ended')).toHaveLength(0)
  })
  it('logs the end reason and the hands-free flag, with none of his words', () => {
    const r = rig()
    auto(r); r.advance(6000)
    expect(r.log).toEqual([{ ended: 'nothing', handsFree: true }])
    const p = rig()
    p.conv.onClient({ type: 'hold' }); p.fxRaw('StartOfTurn'); p.fxRaw('Update', 'secret words'); p.conv.onClient({ type: 'end' })
    expect(p.log).toEqual([{ ended: 'end', handsFree: false }])
    p.conv.end('error') // a second end logs nothing more
    expect(p.log).toHaveLength(1)
  })
  it('the face Stop key (end "button") ends the conversation exactly as the Menu button does', () => {
    const run = (why: string) => {
      const r = rig()
      r.conv.onClient({ type: 'hold' }); r.conv.onClient({ type: 'end', why })
      return { types: r.msgs.map((m) => m.type), log: r.log, ended: r.ofType('ended').length }
    }
    const button = run('button'), menu = run('menu')
    expect(button.log).toEqual([{ endWhy: 'button' }, { ended: 'end', handsFree: false }])
    expect({ ...button, log: button.log.slice(1) }).toEqual({ ...menu, log: menu.log.slice(1) })
    expect(button.ended).toBe(1)
  })
  it('logs why the phone ended, cut to 12 letters', () => {
    const r = rig()
    r.conv.onClient({ type: 'hold' }); r.conv.onClient({ type: 'end', why: 'mute' })
    expect(r.log).toEqual([{ endWhy: 'mute' }, { ended: 'end', handsFree: false }])
    const q = rig()
    q.conv.onClient({ type: 'end', why: 'x'.repeat(50) })
    expect(q.log[0]).toEqual({ endWhy: 'x'.repeat(12) })
  })
  it('follow-up: an auto hold after a reply that hears nothing ends quietly, with no nothing face', async () => {
    const r = rig()
    auto(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'hi there')
    r.last().h.text('Hello Robin.'); r.last().h.end(true); await tick()
    r.voices.get('Hello Robin.')!.push(24000); r.voices.get('Hello Robin.')!.end(); await tick()
    r.conv.onClient({ type: 'drained', turn: 1 })
    auto(r); r.advance(6000)
    expect(r.ofType('nothing')).toHaveLength(0)
    expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'quiet' }])
  })
  it('follow-up: after a reply that asks him something, the mic waits 12 s, not 6 (Robin 12-02)', async () => {
    const r = rig()
    auto(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'mark that done')
    r.last().h.text('Which one shall I mark?'); r.last().h.end(true); await tick()
    r.voices.get('Which one shall I mark?')!.push(24000); r.voices.get('Which one shall I mark?')!.end(); await tick()
    r.conv.onClient({ type: 'drained', turn: 1 })
    auto(r); r.advance(11999)
    expect(r.ofType('ended')).toHaveLength(0)
    r.advance(1)
    expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'quiet' }])
  })
  describe('follow-up aside (talking to someone else)', () => {
    async function replied(r: Rig) {
      auto(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'hi there'); await tick(); await tick()
      r.last().h.text('Hello Robin.'); r.last().h.end(true); await tick()
      r.voices.get('Hello Robin.')!.push(24000); r.voices.get('Hello Robin.')!.end(); await tick()
      r.conv.onClient({ type: 'drained', turn: 1 })
      auto(r)
    }
    const prepRig = (seen: boolean[], aside: (w: string) => boolean, extra: Parameters<typeof rig>[0] = {}) =>
      rig({ ...extra, prepare: async (w, _t, _m, followUp) => { seen.push(!!followUp); return followUp && aside(w) ? { opener: '', instant: null, aside: true } : { opener: '', instant: null } } })
    it('an aside after her question keeps the 12 s wait (review P2)', async () => {
      const r = prepRig([], (w) => /tea/.test(w))
      auto(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'mark that done'); await tick(); await tick()
      r.last().h.text('Which one shall I mark?'); r.last().h.end(true); await tick()
      r.voices.get('Which one shall I mark?')!.push(24000); r.voices.get('Which one shall I mark?')!.end(); await tick()
      r.conv.onClient({ type: 'drained', turn: 1 }); auto(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'do you want a cup of tea'); await tick(); await tick()
      r.advance(11999); expect(r.ofType('ended')).toHaveLength(0)
      r.advance(1); expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'quiet' }])
    })
    it('a follow-up aside is dropped: no model, no history, the wait restarts, then a real follow-up runs', async () => {
      const seen: boolean[] = []
      const r = prepRig(seen, (w) => /tea/.test(w))
      await replied(r)
      r.advance(4000)
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'do you want a cup of tea'); await tick(); await tick()
      expect(seen).toEqual([false, true])
      expect(r.models).toHaveLength(1)
      expect(r.ofType('state').at(-1)!.state).toBe('listening')
      expect(r.log).toContainEqual({ aside: 2 })
      r.advance(4000) // 8 s after the reply: the wait restarted at the aside, so the session is still open
      expect(r.ofType('ended')).toHaveLength(0)
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'turn the lamp off'); await tick(); await tick()
      expect(seen).toEqual([false, true, true])
      expect(r.models).toHaveLength(2)
      expect(r.last().input).toBe('{owner}: hi there\nBrixo: Hello Robin.\n{owner}: turn the lamp off')
    })
    // Review 27 Dec: the listening fix must not turn room talk into a request, nor lose his words.
    const line = (r: Rig, t: string) => { r.fxRaw('StartOfTurn'); r.fxRaw('Update', t); r.fxRaw('EndOfTurn', t) }
    it('room talk that goes on while the check runs is still an aside', async () => {
      const seen: boolean[] = [], open: (() => void)[] = []
      const r = rig({ prepare: async (w, _t, _m, f) => { seen.push(!!f); if (f) await new Promise<void>((go) => open.push(go)); return f && /cat/.test(w) ? { opener: '', instant: null, aside: true } : { opener: '', instant: null } } })
      await replied(r)
      line(r, 'did you feed the cat'); await tick(); line(r, 'she looks hungry'); await tick(); open.forEach((f) => f()); await tick(); await tick()
      expect(seen).toEqual([false, true, true]); expect(r.models).toHaveLength(1)
    })
    it('a long background line after a weak wake is still dropped when it goes on', async () => {
      const open: (() => void)[] = []
      const r = rig({ prepare: async () => { await new Promise<void>((go) => open.push(go)); return { opener: '', instant: null } } })
      r.conv.onClient({ type: 'devices', wakeScore: 0.55 }); auto(r)
      line(r, 'the prime minister spoke today'); await tick(); line(r, 'about the brand new tax plan for next year'); await tick(); open.forEach((f) => f()); await tick(); await tick()
      expect(r.models).toHaveLength(0); expect(r.log.some((l: any) => l.bgDropped)).toBe(true)
    })
    it('after "stop" over his voice, a line to someone else is checked as an aside', async () => {
      const seen: boolean[] = [], r = prepRig(seen, (w) => /cat/.test(w))
      auto(r); line(r, 'hi there'); await tick(); await tick()
      r.last().h.text('Hello Robin. More soon'); await tick(); r.voices.get('Hello Robin.')!.push(48000); await tick()
      r.conv.onClient({ type: 'hold', auto: true, over: true }); line(r, 'stop'); await tick()
      line(r, 'did you feed the cat'); await tick(); await tick()
      expect(seen).toEqual([false, true]); expect(r.models).toHaveLength(1)
    })
    it('a second "stop" closes the talk, even more than 6 s after the reply', async () => {
      const r = prepRig([], () => false); await replied(r)
      r.advance(5000); line(r, 'stop'); await tick(); r.advance(2000); line(r, 'Stop.'); await tick(); await tick()
      expect(r.models).toHaveLength(1); expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'stop' }])
    })
    it('"stop" while he thinks also halts the laptop, and a second one closes the talk', async () => {
      let halted = 0; const r = rig({ laptopHalt: () => { halted++ } })
      auto(r); line(r, 'I need to pay a bill'); line(r, 'stop'); await tick()
      expect(halted).toBe(1); expect(r.ofType('ended')).toEqual([])
      line(r, 'stop'); await tick(); expect(r.models).toHaveLength(1); expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'stop' }])
    })
    it('a ringing alarm takes the "stop" said while he thinks', async () => {
      const r = rig(); auto(r); line(r, 'I need to pay a bill'); r.conv.onClient({ type: 'hold', auto: true, ring: true }); line(r, 'stop'); await tick()
      expect(r.models).toHaveLength(1); expect(r.requested.join(' ')).toMatch(/stopped/i)
    })
    it('quiet mode: an answer already on the screen is not cancelled by more words', async () => {
      const r = rig({ quiet: true }); auto(r); line(r, 'what is the capital of France'); r.last().h.text('SAY\nParis.'); r.last().h.end(true); await tick()
      line(r, 'and of Spain'); await tick(); expect(r.models).toHaveLength(1); expect(r.models[0].killed).toBe(false)
    })
    it('a result spoken in the 2.5 s wait does not lose his half sentence', async () => {
      const r = rig(); auto(r); line(r, 'Add milk'); r.last().h.text('ACT\n'); await tick(); await finishVoices(r, 'On it.')
      r.conv.onClient({ type: 'drained', turn: 1 }); auto(r)
      line(r, 'can you remind me to'); const n = r.models.length
      r.acts[0].done('Milk is on the list.'); await tick()
      r.voices.get(r.requested[1])!.push(24000); await tick(); expect(r.ofType('state').at(-1)!.state).toBe('speaking')
      r.conv.onClient({ type: 'hold', auto: true, over: true }); r.advance(2600); await tick()
      for (const [k, c] of r.voices) if (k !== 'On it.') c.end()
      await tick(); r.conv.onClient({ type: 'drained', turn: r.ofType('clause').at(-1)!.turn }); auto(r); r.advance(6100); await tick()
      expect(r.models.length).toBe(n + 1); expect(r.last().input).toContain('can you remind me to')
    })
    it('a result spoken in the 2.5 s wait keeps the start of the rest too', async () => {
      const r = rig(); auto(r); line(r, 'Add milk'); r.last().h.text('ACT\n'); await tick(); await finishVoices(r, 'On it.')
      r.conv.onClient({ type: 'drained', turn: 1 }); auto(r)
      line(r, 'can you remind me to'); r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'call the'); const n = r.models.length
      r.acts[0].done('Milk is on the list.'); await tick()
      r.voices.get(r.requested[1])!.push(24000); await tick(); expect(r.ofType('state').at(-1)!.state).toBe('speaking')
      r.conv.onClient({ type: 'hold', auto: true, over: true }); r.advance(2600); await tick()
      for (const [k, c] of r.voices) if (k !== 'On it.') c.end()
      await tick(); r.conv.onClient({ type: 'drained', turn: r.ofType('clause').at(-1)!.turn }); auto(r); r.advance(6100); await tick()
      expect(r.models.length).toBe(n + 1); expect(r.last().input).toContain('can you remind me to call the')
    })
    it('words he adds that were also in the last reply still join (not taken for echo)', async () => {
      const r = rig(); auto(r); line(r, 'how is the weather'); r.last().h.text('SAY\nIt is sunny in London.'); r.last().h.end(true); await tick()
      await finishVoices(r, 'It is sunny in London.'); r.conv.onClient({ type: 'drained', turn: 1 }); auto(r); r.advance(500)
      line(r, 'what is tomorrow like'); line(r, 'in London'); await tick()
      expect(r.last().input.endsWith('{owner}: what is tomorrow like in London')).toBe(true)
    })
    it('an aside with no more words ends quietly 6 s later', async () => {
      const r = prepRig([], () => true)
      await replied(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'do you want a cup of tea'); await tick(); await tick()
      r.advance(5999); expect(r.ofType('ended')).toHaveLength(0)
      r.advance(1)
      expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'quiet' }])
    })
    const TV = 'she just ran right in front of me and I could not stop in time'
    it('a 9-word follow-up after a plain reply is answered (Robin 1 Dec: his requests were dropped)', async () => {
      const r = prepRig([], () => false, { laptopRecent: () => null })
      await replied(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'Can you bring out the rest of my chores'); await tick(); await tick()
      expect(r.models).toHaveLength(2)
      expect(r.log.some((l: any) => l.bgDropped)).toBe(false)
    })
    it('background: a follow-up is not a weak-wake drop, even with a low score sent mid-call', async () => {
      const r = prepRig([], () => false)
      await replied(r)
      r.conv.onClient({ type: 'devices', wakeScore: 0.55 })
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', TV); await tick(); await tick()
      expect(r.models).toHaveLength(2)
    })
    // 1 Dec 10:21: an act reply ending in "." and then his correction, 15 words, was dropped as room chatter.
    const FIX = "No. That's wrong. Um, I've got a terminal open now. Can you not see the terminal?"
    const BLOCKED = "I won't look: a bank or payment page is open."
    async function acted(r: Rig) {
      auto(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', "What's on my laptop?"); await tick(); await tick()
      r.last().h.text('ACT\n'); await tick()
    }
    async function followsUp(r: Rig, turn: number) {
      r.conv.onClient({ type: 'drained', turn }); auto(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', FIX); await tick(); await tick()
    }
    it("background: his correction right after an action's result is kept", async () => {
      const r = prepRig([], () => false, { laptopRecent: () => RECENT })
      await acted(r)
      await finishVoices(r, 'On it.')
      r.acts[0].done(BLOCKED); await tick(); await finishVoices(r, ...r.requested.slice(1))
      await followsUp(r, 1)
      expect(r.ofType('timing')[0].lane).toBe('act')
      expect(r.log.some((l: any) => l.bgDropped)).toBe(false)
      expect(r.models).toHaveLength(2)
    })
    it("background: it is kept too when the action's result had a turn of its own", async () => {
      const r = prepRig([], () => false, { laptopRecent: () => RECENT })
      await acted(r)
      r.voices.get('On it.')!.push(48000); await tick()
      r.conv.onClient({ type: 'cutIn' }); r.conv.onClient({ type: 'heard', turn: 1, seconds: 0.2 }); await tick()
      r.acts[0].done(BLOCKED); await tick(); await finishVoices(r, ...r.requested.slice(1))
      expect(r.ofType('clause').at(-1)).toMatchObject({ turn: 2, text: BLOCKED })
      await followsUp(r, 2)
      expect(r.log.some((l: any) => l.bgDropped)).toBe(false)
      expect(r.models).toHaveLength(2)
    })
    it.each([['its own turn ended first', false], ['the result had a turn of its own', true]])('a long follow-up after a music or lights reply is answered too (%s)', async (_n, own) => {
      const r = prepRig([], () => false, { laptopRecent: () => null })
      auto(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'Put the lamps on and play some music'); await tick()
      r.last().h.text('ACT\n'); await tick()
      if (own) { r.voices.get('On it.')!.push(48000); await tick(); r.conv.onClient({ type: 'cutIn' }); r.conv.onClient({ type: 'heard', turn: 1, seconds: 0.2 }); await tick() }
      else await finishVoices(r, 'On it.')
      r.acts[0].done('Playing.'); await tick(); await finishVoices(r, ...r.requested.slice(1))
      await followsUp(r, own ? 2 : 1)
      expect(r.log.some((l: any) => l.bgDropped)).toBe(false)
      expect(r.models).toHaveLength(2)
    })
    // F2/F3: his laptop job in the last 3 minutes, even when the last reply was plain talk ("Done what, exactly?").
    const RECENT = { words: 'type hello in notepad', actionsOff: false }
    const OFF = "I can't click yet. On your computer, right-click the Brixo icon by the clock and turn on Let Brixo click and type, then say done."
    it('F2: while his laptop job is recent, a long follow-up after a plain reply is kept and the talk prompt says what the job was', async () => {
      const r = rig({ prepare: async () => ({ opener: '', instant: null }), laptopRecent: () => RECENT })
      await replied(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', FIX); await tick(); await tick()
      expect(r.log.some((l: any) => l.bgDropped)).toBe(false)
      expect(r.models).toHaveLength(2)
      expect(r.models[1].input).toBe(`{owner}: hi there\nBrixo: Hello Robin.\n{owner}: ${FIX}`)
      expect(r.models[1].system.endsWith('\nHis laptop job in the last 3 minutes: type hello in notepad')).toBe(true)
    })
    it('F2: with no recent laptop job the talk prompt has no laptop line', async () => {
      const r = rig({ prepare: async () => ({ opener: '', instant: null }), laptopRecent: () => null })
      await replied(r)
      expect(r.models[0].system).not.toContain('laptop job')
    })
    it('F2: "done" goes to the talk model when the last laptop line was not the switched-off one', async () => {
      const r = rig({ prepare: async () => ({ opener: '', instant: null }), laptopRecent: () => RECENT })
      await replied(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'Done.'); await tick(); await tick()
      expect(r.models).toHaveLength(2)
      expect(r.acts).toHaveLength(0)
    })
    // R1 (round 3): "done" re-runs only when the last thing Brixo said, in any call, is the switched-off line.
    const OFF_JOB = { words: 'type hello in notepad', actionsOff: true }
    const hub = () => {
      let at = 0
      const lastSaid = createLastSaid(() => at)
      const call = (extra: Parameters<typeof rig>[0] = {}) => rig({ lastSaid, laptopRecent: () => OFF_JOB, prepare: async () => ({ opener: '', instant: null }), ...extra })
      return { lastSaid, call, pass: (ms: number) => { at += ms } }
    }
    // A real action: his words, the talk model says ACT, the action returns the line and she says it to the end.
    async function actionSays(r: Rig, line: string) {
      await acted(r)
      await finishVoices(r, 'On it.')
      r.acts[0].done(line, [], undefined, true); await tick(); await finishVoices(r, ...r.requested.slice(1))
      r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
      expect(r.ofType('clause').at(-1)!.text).toBe(line)
    }
    async function hears(r: Rig, line: string) { auto(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', line); await tick(); await tick() }
    // "done" in a call of its own: did it go to the action (true) or to the talk model (false)?
    async function doneInNewCall(call: ReturnType<typeof hub>['call']) {
      const r = call()
      await hears(r, 'Done.')
      expect(r.acts.length + r.models.length).toBe(1)
      return r.acts.length === 1 && r.acts[0].afterActionsOff === true
    }
    it('R1: the switched-off line, then a timer reply in a new call, then "done": no re-run', async () => {
      const { call } = hub()
      await actionSays(call(), OFF)
      const second = call()
      await hears(second, 'Set a timer for 5 minutes')
      expect(second.requested).toContain('Timer set for 5 minutes.')
      expect(await doneInNewCall(call)).toBe(false)
    })
    it('R1: the switched-off line, "set a timer" in the same call, then "done": no re-run', async () => {
      const { call } = hub()
      const r = call()
      await actionSays(r, OFF)
      await hears(r, 'Set a timer for 5 minutes')
      await finishVoices(r, 'Timer set for 5 minutes.')
      r.conv.onClient({ type: 'drained', turn: r.ofType('turnDone').at(-1)!.turn })
      await hears(r, 'Done.')
      expect(r.acts).toHaveLength(1)
      expect(r.models).toHaveLength(2)
    })
    it('R1: any other talk reply after the switched-off line cancels it', async () => {
      const { call } = hub()
      await actionSays(call(), OFF)
      const second = call()
      await hears(second, 'hi there')
      second.last().h.text('Hello Robin.'); second.last().h.end(true); await tick()
      expect(await doneInNewCall(call)).toBe(false)
    })
    it('R1: a line that only holds the switched-off line does not count', async () => {
      const { call } = hub()
      const r = call()
      await acted(r)
      await finishVoices(r, 'On it.')
      r.acts[0].done(`Playing. ${OFF}`, [], undefined, true); await tick()
      expect(await doneInNewCall(call)).toBe(false)
    })
    it('R1: a line that was never spoken does not count, whatever the job says', async () => {
      const { call } = hub()
      expect(await doneInNewCall(call)).toBe(false)
    })
    it('R1: a line the voice cap kept from being spoken does not count', async () => {
      const { call, lastSaid } = hub()
      // The action's opener is one whole clause (a model reply is split at its commas), and it is not forced past the cap.
      // 60 characters: enough to start the action (40), too few for the line (81).
      const r = call({ budget: 60, prepare: async () => ({ opener: OFF, instant: null }) })
      await acted(r)
      expect(r.requested).toEqual([])
      expect(r.ofType('error').map((m) => m.message)).toEqual([`Daily voice limit reached. ${OFF}`])
      expect(lastSaid.actionsOff()).toBe(false)
    })
    it('R1: a timer that rings cancels it', async () => {
      const { call, lastSaid } = hub()
      await actionSays(call(), OFF)
      call().conv.onClient({ type: 'hold', auto: true, ring: true } as never)
      expect(lastSaid.actionsOff()).toBe(false)
    })
    it('background: the same line answers a question she just asked', async () => {
      const r = prepRig([], () => false)
      auto(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'hi there'); await tick(); await tick()
      r.last().h.text('What happened?'); r.last().h.end(true); await tick()
      r.voices.get('What happened?')!.push(24000); r.voices.get('What happened?')!.end(); await tick()
      r.conv.onClient({ type: 'drained', turn: 1 }); auto(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', TV); await tick(); await tick()
      expect(r.models).toHaveLength(2)
    })
    it.each([[0.55, TV, 1], [0.9, TV, 0], [0.55, 'how do I make chicken curry', 0]])('background: wake %s then %j: dropped %s', async (score, line, dropped) => {
      const r = prepRig([], () => false)
      r.conv.onClient({ type: 'devices', wakeScore: score })
      auto(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', line); await tick(); await tick()
      expect(r.models).toHaveLength(1 - dropped)
      expect(r.log.some((l: any) => l.bgDropped === 'weak-wake')).toBe(!!dropped)
    })
    it('a follow-up that starts with "Jarvis" is never an aside', async () => {
      const seen: boolean[] = []
      const r = prepRig(seen, () => true)
      await replied(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'Jarvis, do you want a cup of tea'); await tick(); await tick()
      expect(seen).toEqual([false, false])
      expect(r.models).toHaveLength(2)
    })
    it('a follow-up that starts with "Hey Jarvis" is never an aside', async () => {
      const seen: boolean[] = []
      const r = prepRig(seen, () => true)
      await replied(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'Hey Jarvis, do you want a cup of tea'); await tick(); await tick()
      expect(seen).toEqual([false, false])
      expect(r.models).toHaveLength(2)
    })
    it('a follow-up that starts with "Brixo" is never an aside', async () => {
      const seen: boolean[] = []
      const r = prepRig(seen, () => true)
      await replied(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'Brixo, do you want a cup of tea'); await tick(); await tick()
      expect(seen).toEqual([false, false])
      expect(r.models).toHaveLength(2)
    })
    it('background: a long line that starts with "Brixo" is kept after a weak wake', async () => {
      const r = prepRig([], () => false)
      r.conv.onClient({ type: 'devices', wakeScore: 0.55 })
      auto(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', `Brixo, ${TV}`); await tick(); await tick()
      expect(r.models).toHaveLength(1)
      expect(r.log.some((l: any) => l.bgDropped)).toBe(false)
    })
    it('a follow-up "what\'s this" aside never calls look', async () => {
      const calls: string[] = []
      const r = rig({ look: async (w) => { calls.push(w); return 'a mug' }, prepare: async (_w, _t, _m, followUp) => (followUp ? { opener: '', instant: null, aside: true } : { opener: '', instant: null }) })
      await replied(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', "what's this"); await tick(); await tick()
      expect(r.ofType('look')).toEqual([])
      expect(calls).toEqual([])
      expect(r.requested.filter((x) => x !== 'Hello Robin.')).toEqual([])
      expect(r.ofType('state').at(-1)!.state).toBe('listening')
    })
    it('a follow-up timer line that is not an aside still sets the timer, after Jev says so', async () => {
      const seen: [boolean, boolean][] = []
      const r = rig({ prepare: async (_w, _t, _m, followUp, aimOnly) => { seen.push([!!followUp, !!aimOnly]); return { opener: '', instant: null } } })
      await replied(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'set a 10 minute timer'); await tick(); await tick()
      expect(seen.at(-1)).toEqual([true, true])
      expect(r.models).toHaveLength(1)
      expect(r.requested).toContain('Timer set for 10 minutes.')
    })
    it('a follow-up timer line runs as today when Jev fails', async () => {
      const r = rig({ prepare: async (_w, _t, _m, followUp) => { if (followUp) throw new Error('jev down'); return { opener: '', instant: null } } })
      await replied(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'set a 10 minute timer'); await tick(); await tick()
      expect(r.requested).toContain('Timer set for 10 minutes.')
    })
    it('the first turn after a wake hold is not a follow-up', async () => {
      const seen: boolean[] = []
      const r = prepRig(seen, () => true)
      auto(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'do you want a cup of tea'); await tick(); await tick()
      expect(seen).toEqual([false])
      expect(r.models).toHaveLength(1)
    })
  })
  describe('listening over her voice (over hold)', () => {
    const over =(r: Rig) => r.conv.onClient({ type: 'hold', auto: true, over: true })
    async function speaking(r: Rig) {
      auto(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'tell me something')
      r.last().h.text('No problem, the weather is sunny and warm today. More soon'); await tick()
      expect(r.requested.length).toBeGreaterThan(0)
      r.voices.get(r.requested[0])!.push(48000); await tick()
      expect(r.ofType('state').at(-1)!.state).toBe('speaking')
      over(r)
    }
    it('her own echo, even her own "no", never cuts her off or becomes his turn', async () => {
      const r = rig(); await speaking(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'no problem the weather'); r.fxRaw('EndOfTurn', 'no problem the weather is sunny')
      expect(r.ofType('flush')).toHaveLength(0)
      expect(r.models).toHaveLength(1)
      expect(r.ofType('you').filter((m) => m.text === 'no problem the weather')).toHaveLength(0)
    })
    it('"stop" from him cuts her off at once', async () => {
      const r = rig(); await speaking(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'stop')
      expect(r.ofType('flush')).toEqual([{ type: 'flush', turn: 1 }])
      expect(r.ofType('state').at(-1)!.state).toBe('listening')
    })
    describe("wave stop (the phone's stop control)", () => {
      const shape = (r: Rig) => r.msgs.filter((m) => ['timing', 'flush', 'state', 'ended'].includes(m.type)) // 'you' is his spoken word: a wave has none
      const rows = (r: Rig) => r.log.filter((x) => 'lily' in x || 'ended' in x).map((x) => JSON.stringify(x)).sort()
      it('mid-reply it ends the turn like a heard "stop", and closes the talk; a heard "stop" keeps listening', async () => {
        const heard = rig(); await speaking(heard)
        heard.fxRaw('StartOfTurn'); heard.fxRaw('Update', 'stop')
        heard.conv.onClient({ type: 'heard', turn: 1, seconds: 1 }); await tick()
        heard.fxRaw('EndOfTurn', 'stop'); await tick()
        const waved = rig(); await speaking(waved)
        waved.conv.onClient({ type: 'stop', by: 'wave', turn: 1, seconds: 1, ms: 140 }); await tick()
        expect(waved.ofType('flush')).toEqual([{ type: 'flush', turn: 1 }])
        expect(waved.ofType('ended')).toEqual([{ type: 'ended', reason: 'stop' }])
        expect(heard.ofType('ended')).toEqual([]) // Robin 27 Dec
        const talk = (r: Rig) => r.msgs.filter((m) => ['timing', 'flush'].includes(m.type))
        expect(talk(waved)).toEqual(talk(heard))
        expect(waved.log).toContainEqual({ stop: 'wave', turn: 1, ms: 140 })
        expect(waved.models[0].killed).toBe(true)
        expect(waved.state.clientClosed).toBe(true)
      })
      it('for another turn, or while she is not speaking, it does nothing', async () => {
        const r = rig()
        r.conv.onClient({ type: 'stop', by: 'wave', turn: 1, seconds: 0, ms: 1 })
        await speaking(r)
        r.conv.onClient({ type: 'stop', by: 'wave', turn: 2, seconds: 0, ms: 1 })
        expect(r.ofType('flush')).toHaveLength(0); expect(r.ofType('ended')).toHaveLength(0)
        expect(r.log.filter((x) => 'stop' in x)).toHaveLength(0)
      })
      it('bad numbers: ms is logged as null and nothing counts as heard', async () => {
        const r = rig(); await speaking(r)
        r.conv.onClient({ type: 'stop', by: 'wave', turn: 1, seconds: NaN, ms: 'x' }); await tick()
        expect(r.log).toContainEqual({ stop: 'wave', turn: 1, ms: null })
        expect(r.log.find((x) => 'lily' in x)).toMatchObject({ lily: '[he cut in]' })
      })
      it('push to talk: it cuts her off, keeps what he heard, and the session stays open', async () => {
        const r = rig(); await firstTurn(r)
        r.conv.onClient({ type: 'stop', by: 'wave', turn: 1, seconds: 0.5, ms: 90 }); await tick()
        expect(r.ofType('flush')).toEqual([{ type: 'flush', turn: 1 }]); expect(r.ofType('ended')).toHaveLength(0)
        r.fx('StartOfTurn'); r.fx('EndOfTurn', 'what time is it'); await tick()
        expect(r.last().input).toBe('{owner}: hi there\nBrixo: Hello [he cut in]\n{owner}: what time is it')
      })
    })
    describe('wake cut (he says "Jarvis" over her voice)', () => {
      const wake = (r: Rig, more: Record<string, unknown> = {}) => r.conv.onClient({ type: 'stop', by: 'wake', turn: 1, seconds: 1, ms: 30, score: 0.83, ...more })
      it('cuts her off, logs the score and keeps the session listening', async () => {
        const r = rig(); await speaking(r)
        wake(r); await tick()
        expect(r.ofType('flush')).toEqual([{ type: 'flush', turn: 1 }])
        expect(r.ofType('state').at(-1)!.state).toBe('listening')
        expect(r.ofType('ended')).toHaveLength(0)
        expect(r.state.clientClosed).toBe(false)
        expect(r.models[0].killed).toBe(true)
        expect(r.log).toContainEqual({ stop: 'wake', turn: 1, ms: 30, score: 0.83 })
        expect(r.log.find((x) => 'lily' in x)).toMatchObject({ lily: expect.stringContaining('[he cut in]') })
      })
      it('his words after "Jarvis" are the next turn; her echo and the wake word are dropped', async () => {
        const r = rig(); await speaking(r)
        r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'no problem the weather')
        wake(r); await tick()
        r.fxRaw('Update', 'no problem the weather is Jarvis what time')
        r.fxRaw('EndOfTurn', 'No problem, the weather is. Jarvis, what time is it?'); await tick()
        expect(r.ofType('you').at(-1)).toEqual({ type: 'you', text: 'what time is it?', final: true })
        expect(r.models).toHaveLength(2)
        expect(r.last().input.endsWith('{owner}: what time is it?')).toBe(true)
        expect(r.ofType('ended')).toHaveLength(0)
      })
      it('only "Jarvis", then nothing: no turn starts and the session ends quiet after 6 s', async () => {
        const r = rig(); await speaking(r)
        r.fxRaw('StartOfTurn')
        wake(r); await tick()
        r.fxRaw('EndOfTurn', 'No problem the weather is Jarvis.'); await tick()
        expect(r.models).toHaveLength(1)
        expect(r.ofType('you').filter((m) => m.final)).toHaveLength(1) // only his first ask
        expect(r.ofType('ended')).toHaveLength(0)
        r.advance(6100)
        expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'quiet' }])
      })
      it('only "Jarvis", then a question in a new Flux turn: the question is the next turn', async () => {
        const r = rig(); await speaking(r)
        r.fxRaw('StartOfTurn')
        wake(r); await tick()
        r.fxRaw('EndOfTurn', 'Jarvis.')
        r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'what time is it'); await tick()
        expect(r.models).toHaveLength(2)
        expect(r.last().input.endsWith('{owner}: what time is it')).toBe(true)
      })
      it('"Jarvis, stop" ends the session with no new turn', async () => {
        const r = rig(); await speaking(r)
        wake(r); await tick()
        r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'Jarvis, stop.'); await tick()
        expect(r.models).toHaveLength(1)
        expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'stop' }])
      })
      it('a bad score is logged as null', async () => {
        const r = rig(); await speaking(r)
        wake(r, { score: 'x' }); await tick()
        expect(r.log).toContainEqual({ stop: 'wake', turn: 1, ms: 30, score: null })
      })
      it('afterWake: his words start after the first "Jarvis" (said once or more); null when it is not there', () => {
        expect(afterWake('No problem, the weather is. Jarvis, what time is it?')).toBe('what time is it?')
        expect(afterWake('hey Jarvis Jarvis what time is it')).toBe('what time is it')
        expect(afterWake('Jarvis.')).toBe('')
        expect(afterWake('Jarvis tell Ana that Jarvis is working')).toBe('tell Ana that Jarvis is working')
        expect(afterWake('what time is it')).toBeNull()
      })
    })
    describe('clap cut (one clap over her voice)', () => {
      const clap = (r: Rig, more: Record<string, unknown> = {}) => r.conv.onClient({ type: 'stop', by: 'clap', turn: 1, seconds: 1, ms: 25, score: 14.5, ...more })
      it('cuts her off, logs the jump in dB and keeps the session listening', async () => {
        const r = rig(); await speaking(r)
        clap(r); await tick()
        expect(r.ofType('flush')).toEqual([{ type: 'flush', turn: 1 }])
        expect(r.ofType('state').at(-1)!.state).toBe('listening')
        expect(r.ofType('ended')).toHaveLength(0)
        expect(r.state.clientClosed).toBe(false)
        expect(r.models[0].killed).toBe(true)
        expect(r.log).toContainEqual({ stop: 'clap', turn: 1, ms: 25, score: 14.5 })
        expect(r.log.find((x) => 'lily' in x)).toMatchObject({ lily: expect.stringContaining('[he cut in]') })
      })
      it('his next words are the next turn', async () => {
        const r = rig(); await speaking(r)
        clap(r); await tick()
        r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'what time is it'); await tick()
        expect(r.models).toHaveLength(2)
        expect(r.last().input.endsWith('{owner}: what time is it')).toBe(true)
        expect(r.ofType('ended')).toHaveLength(0)
      })
      it('nothing said after the clap: the session ends quiet after 6 s', async () => {
        const r = rig(); await speaking(r)
        clap(r); await tick()
        r.advance(6100)
        expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'quiet' }])
      })
      it('a score over 99 is logged as 99, a bad one as null', async () => {
        const a = rig(); await speaking(a); clap(a, { score: 500 }); await tick()
        expect(a.log).toContainEqual({ stop: 'clap', turn: 1, ms: 25, score: 99 })
        const b = rig(); await speaking(b); clap(b, { score: 'x' }); await tick()
        expect(b.log).toContainEqual({ stop: 'clap', turn: 1, ms: 25, score: null })
      })
    })
    it('a new question without a stop word never cuts her off (her echo is too misheard to tell apart)', async () => {
      const r = rig(); await speaking(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'actually what time is it'); r.fxRaw('EndOfTurn', 'actually what time is it')
      expect(r.ofType('flush')).toHaveLength(0)
      expect(r.models).toHaveLength(1)
      expect(r.log).toContainEqual({ overHeard: 'actually what time is it' }) // what Flux heard over her is logged, so a missed "stop" can be traced
    })
    it('logs his mic level every 50 frames while she speaks, so a lost "stop" shows if his voice reached the hub', async () => {
      const r = rig(); await speaking(r)
      const sq = (amp: number) => { const b = Buffer.alloc(2560); for (let i = 0; i < 1280; i++) b.writeInt16LE(i % 2 ? -amp : amp, i * 2); return b }
      for (let i = 0; i < 49; i++) r.conv.onMic(sq(100))
      expect(r.log.find((x) => 'overLevel' in x)).toBeUndefined()
      r.conv.onMic(sq(5000))
      expect(r.log.find((x) => 'overLevel' in x)).toMatchObject({ overLevel: { peak: 5000, room: 100, n: 50 } })
    })
    it('his wake name over her voice cuts her off and his words are the next turn', async () => {
      const r = rig(); await speaking(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('Update', "Brixo what's next"); r.fxRaw('EndOfTurn', "Brixo what's next")
      expect(r.ofType('flush')).toHaveLength(1)
      r.conv.onClient({ type: 'heard', turn: 1, seconds: 1 }); await tick()
      expect(r.models).toHaveLength(2)
      expect(r.last().input.endsWith("{owner}: Brixo what's next")).toBe(true)
    })
    it('Robin 12-01: "stop" inside her misheard echo is a plain stop, never a new turn for the model', async () => {
      const r = rig(); await speaking(r)
      const heard = 'the weather is sunny and warm -- Stop. -- today more' // live: one stray word after it ('console')
      r.fxRaw('StartOfTurn'); r.fxRaw('Update', heard); r.fxRaw('EndOfTurn', heard)
      expect(r.ofType('flush')).toHaveLength(1)
      r.conv.onClient({ type: 'heard', turn: 1, seconds: 1 }); await tick()
      expect(r.models).toHaveLength(1)
      expect(r.log.some((l) => 'stopOnly' in l)).toBe(true)
    })
    it.each(['the weather -- stop -- cancel the timer', 'no do not stop', 'the weather is -- stop the music'])('review fix3: "%s" over her voice is still his request', async (said) => {
      const r = rig(); await speaking(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('Update', said); r.fxRaw('EndOfTurn', said)
      r.conv.onClient({ type: 'heard', turn: 1, seconds: 1 }); await tick()
      expect(r.log.some((l) => 'stopOnly' in l)).toBe(false)
      expect(r.ofType('ended')).toEqual([])
    })
    it('Robin 12-01: "stop" over her voice then two words of his is still his request', async () => {
      const r = rig(); await speaking(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'the weather -- stop -- turn lamps off'); r.fxRaw('EndOfTurn', 'the weather -- stop -- turn lamps off')
      r.conv.onClient({ type: 'heard', turn: 1, seconds: 1 }); await tick()
      expect(r.models).toHaveLength(2)
    })
    it('"stop" then a question cuts her off and the question becomes the next turn', async () => {
      const r = rig(); await speaking(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'stop what time is it'); r.fxRaw('EndOfTurn', 'stop what time is it')
      expect(r.ofType('flush')).toHaveLength(1)
      r.conv.onClient({ type: 'heard', turn: 1, seconds: 1 }); await tick()
      expect(r.models).toHaveLength(2)
      expect(r.last().input.endsWith('{owner}: stop what time is it')).toBe(true)
    })
    it('her echo whose Flux turn ends after she finished never becomes his turn', async () => {
      const r = rig()
      auto(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'is my timer on')
      const line = 'Your two-minute timer is already down for 20:47, so that part at least landed.'
      r.last().h.text(line); r.last().h.end(true); await tick()
      r.voices.get(r.requested[0])!.push(48000); await tick()
      over(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'your two minute timer is already')
      r.voices.get(r.requested[0])!.end(); await tick()
      r.conv.onClient({ type: 'drained', turn: 1 })
      auto(r) // the follow-up listen after her reply
      r.fxRaw('EndOfTurn', 'Your two minute timer is already down for twenty forty seven, so that part at least started.')
      expect(r.models).toHaveLength(1)
      // a fresh turn after the echo ended is his
      r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'actually what time is it'); await tick()
      expect(r.ofType('you').map((m) => m.text)).toEqual(['is my timer on', 'actually what time is it'])
      expect(r.ofType('state').at(-1)!.state).toBe('thinking')
    })
    it('hands-free: an echo-only turn after the reply ends quiet in 6 s, and a real ask before that is answered', async () => {
      const r = rig()
      auto(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'is my timer on')
      const line = 'Your two-minute timer is already down for 20:47, so that part at least landed.'
      r.last().h.text(line); r.last().h.end(true); await tick()
      r.voices.get(r.requested[0])!.push(48000); await tick()
      over(r)
      r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'your two minute timer is already')
      r.voices.get(r.requested[0])!.end(); await tick()
      r.conv.onClient({ type: 'drained', turn: 1 })
      auto(r)
      r.fxRaw('EndOfTurn', 'Your two minute timer is already down for twenty forty seven, so that part at least started.'); await tick()
      expect(r.models).toHaveLength(1)
      expect(r.ofType('ended')).toHaveLength(0)
      r.advance(6100)
      expect(r.ofType('ended')).toHaveLength(1)
    })
    it('a long reply never runs out the 6 s wait while she is still speaking', async () => {
      const r = rig(); await speaking(r)
      r.advance(20000)
      expect(r.ofType('ended')).toHaveLength(0)
    })
  })
  it('a plain hold never sends nothing', () => {
    const r = rig()
    r.conv.onClient({ type: 'hold' }); r.advance(6000)
    expect(r.ofType('nothing')).toHaveLength(0)
    expect(r.ofType('ended')).toHaveLength(0)
  })
})

describe('claudeModel', () => {
  it('streams text deltas from stream-json lines, ends ok on exit 0, never passes the API key', () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test' // gitleaks:allow
    const child: any = new EventEmitter()
    child.stdout = new EventEmitter(); child.stdin = Object.assign(new EventEmitter(), { end: (s: string) => { child.got = s } }); child.kill = () => {}
    let call: any
    const run: any = (cmd: string, args: string[], opts: any) => { call = { cmd, args, opts }; return child }
    const out: string[] = []; let ok: boolean | null = null
    claudeModel('haiku', run).start('Robin: hi', { text: (t) => out.push(t), end: (v) => { ok = v } })
    delete process.env.ANTHROPIC_API_KEY
    expect(call.opts.env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(call.args).toContain('--include-partial-messages')
    expect(call.args.join(' ')).not.toContain('Robin: hi') // private data stays off the command line
    expect(call.args[call.args.indexOf('--model') + 1]).toBe('haiku')
    expect(JSON.parse(child.got).message.content).toBe('Robin: hi')
    const ev = (e: object) => JSON.stringify(e) + '\n'
    child.stdout.emit('data', Buffer.from(ev({ type: 'system' }) + ev({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Fo' } } }).slice(0, 40)))
    child.stdout.emit('data', Buffer.from(ev({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Fo' } } }).slice(40) + ev({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'ur.' } } }) + ev({ type: 'result', result: 'Four.' })))
    child.emit('close', 0)
    expect(out.join('')).toBe('Four.')
    expect(ok).toBe(true)
  })
  it('warm: the next turn uses the waiting process, replaces it, and cool kills the replacement', () => {
    const kids: any[] = []
    const run: any = () => { const c: any = new EventEmitter(); c.stdout = new EventEmitter(); c.stdin = Object.assign(new EventEmitter(), { end: (s: string) => { c.got = s } }); c.kill = () => { c.killed = true }; kids.push(c); return c }
    const m = claudeModel('haiku', run)
    m.warm!()
    expect(kids).toHaveLength(1)
    m.warm!()
    expect(kids).toHaveLength(1)
    m.start('Robin: hi', { text() {}, end() {} })
    expect(kids[0].got).toContain('Robin: hi')
    expect(kids).toHaveLength(2)
    expect(kids[1].got).toBeUndefined()
    kids[1].emit('close', 1) // a spare that died: the next turn starts a fresh one
    m.start('Robin: again', { text() {}, end() {} })
    expect(kids[2].got).toContain('Robin: again')
    expect(kids).toHaveLength(4)
    m.cool!()
    expect(kids[3].killed).toBe(true)
    m.start('x', { text() {}, end() {} })
    expect(kids).toHaveLength(5) // not warmed: no spare left running after the session
  })
  it('a subscription limit replays the turn on the API key; a limit on the key goes to Gemini', () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test' // gitleaks:allow
    const kids: any[] = []
    const run: any = (_c: string, _a: string[], opts: any) => { const c: any = new EventEmitter(); c.stdout = new EventEmitter(); c.stdin = Object.assign(new EventEmitter(), { end: (s: string) => { c.got = s } }); c.kill = () => {}; c.key = opts.env.ANTHROPIC_API_KEY; kids.push(c); return c }
    let gem = 0
    const out: string[] = []; let ok: boolean | null = null
    const limit = Buffer.from(JSON.stringify({ type: 'result', is_error: true, result: "You've hit your usage limit" }) + '\n')
    claudeModel('haiku', run, () => { gem++; return { kill() {} } }).start('Robin: hi', { text: (t) => out.push(t), end: (v) => { ok = v } })
    kids[0].stdout.emit('data', limit); kids[0].emit('close', 1)
    expect(kids.map((k) => k.key)).toEqual([undefined, 'sk-test'])
    expect(JSON.parse(kids[1].got).message.content).toBe('Robin: hi')
    kids[1].stdout.emit('data', Buffer.from(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi.' } } }) + '\n')); kids[1].emit('close', 0)
    expect(out.join('')).toBe('Hi.'); expect(ok).toBe(true); expect(gem).toBe(0)
    claudeModel('haiku', run, () => { gem++; return { kill() {} } }).start('Robin: again', { text() {}, end() {} })
    expect(kids[2].key).toBe('sk-test') // still inside the 30 minutes
    kids[2].stdout.emit('data', limit)
    expect(gem).toBe(1); expect(kids).toHaveLength(3)
    markSubLimited(-Infinity); delete process.env.ANTHROPIC_API_KEY
  })
  it('non-zero exit is a failure; kill ends silently', () => {
    const mk = () => { const c: any = new EventEmitter(); c.stdout = new EventEmitter(); c.stdin = Object.assign(new EventEmitter(), { end() {} }); c.kill = () => {}; return c }
    const c1 = mk(); let ok: boolean | null = null
    claudeModel('haiku', (() => c1) as any).start('x', { text() {}, end: (v) => { ok = v } })
    c1.emit('close', 1)
    expect(ok).toBe(false)
    const c2 = mk(); let called = false
    const run = claudeModel('haiku', (() => c2) as any).start('x', { text() {}, end: () => { called = true } })
    run.kill(); c2.emit('close', null)
    expect(called).toBe(false)
  })
})

// ---- socket ----
const open: { close(): void }[] = []
afterEach(() => { for (const x of open.splice(0)) x.close() })
const until = async (f: () => boolean) => { for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 10)); expect(f()).toBe(true) }

async function sockRig(allowed: boolean, extra: Partial<Parameters<typeof attachTalk>[1]> = {}) {
  const flux = { connections: 0, auth: undefined as string | undefined, frames: 0, sock: undefined as WebSocket | undefined, closed: false }
  const fake = new WebSocketServer({ port: 0 })
  fake.on('connection', (s, req) => { flux.connections++; flux.auth = req.headers.authorization; flux.sock = s; s.on('message', () => flux.frames++); s.on('close', () => { flux.closed = true }) })
  await new Promise((r) => fake.once('listening', r))
  const hub: Server = createServer((_q, r) => r.end('ok'))
  const models: { killed: boolean }[] = []
  attachVoiceRelay(hub, { DEEPGRAM_API_KEY: 'k' }, { allowed: () => true })
  attachTalk(hub, {
    env: { DEEPGRAM_API_KEY: 'dg-key-9' }, allowed: () => allowed, fluxUrl: `ws://127.0.0.1:${(fake.address() as AddressInfo).port}/`,
    model: { start: () => { const m = { killed: false }; models.push(m); return { kill: () => { m.killed = true } } } },
    act: async () => '', voice: { stream: async function* () { /* none */ } }, cap: { reserve: () => true, release: () => {} }, context: () => 's', log: () => {}, modelName: 'haiku', ...extra,
  })
  await new Promise<void>((r) => hub.listen(0, '127.0.0.1', r))
  open.push(fake, hub)
  const host = `127.0.0.1:${(hub.address() as AddressInfo).port}`
  const connect = (path: string, origin: string | null = `http://${host}`) => {
    const ws = new WebSocket(`ws://${host}${path}`, { headers: origin ? { Origin: origin } : {} })
    const seen: { code?: number; msgs: string[] } = { msgs: [] }
    ws.on('message', (d) => seen.msgs.push(d.toString())); ws.on('close', (c) => { seen.code = c }); ws.on('error', () => { seen.code ??= -1 })
    open.push(ws)
    return { ws, seen }
  }
  return { flux, models, connect }
}

describe('talk socket', () => {
  it('a refused caller is closed 1008 with no Flux connection', async () => {
    const { flux, connect } = await sockRig(false)
    const { seen } = connect('/api/voice/talk')
    await until(() => seen.code !== undefined)
    expect(seen.code).toBe(1008)
    await new Promise((r) => setTimeout(r, 100))
    expect(flux.connections).toBe(0)
  })
  it('a wrong origin is refused too', async () => {
    const { flux, connect } = await sockRig(true)
    const { seen } = connect('/api/voice/talk', 'http://evil.example')
    await until(() => seen.code !== undefined)
    expect(seen.code).toBe(1008)
    expect(flux.connections).toBe(0)
  })
  it('an allowed caller reaches Flux with the key in the header only; mic audio is forwarded', async () => {
    const { flux, connect } = await sockRig(true)
    const { ws } = connect('/api/voice/talk')
    await new Promise((r) => ws.once('open', r))
    ws.send(Buffer.alloc(2560))
    await until(() => flux.frames === 1)
    expect(flux.auth).toBe('Token dg-key-9')
  })
  it('Flux events drive the conversation: EndOfTurn starts the model, browser close kills model and Flux', async () => {
    const { flux, models, connect } = await sockRig(true)
    const { ws, seen } = connect('/api/voice/talk')
    await new Promise((r) => ws.once('open', r))
    await until(() => !!flux.sock)
    ws.send(JSON.stringify({ type: 'hold' })); ws.send(JSON.stringify({ type: 'release' })) // Flux events only count around a press
    await new Promise((r) => setTimeout(r, 50))
    flux.sock!.send(JSON.stringify({ type: 'TurnInfo', event: 'EndOfTurn', transcript: 'hello there' }))
    await until(() => models.length === 1)
    expect(seen.msgs.some((m) => m.includes('"thinking"'))).toBe(true)
    ws.close()
    await until(() => models[0].killed && flux.closed)
  })
  it('session hook: true once when a socket opens, false once when it closes; a refused caller never counts', async () => {
    const calls: boolean[] = []
    const ok = await sockRig(true, { session: (o) => calls.push(o) })
    const { ws } = ok.connect('/api/voice/talk')
    await new Promise((r) => ws.once('open', r))
    await until(() => calls.length === 1)
    expect(calls).toEqual([true])
    ws.close()
    await until(() => calls.length === 2)
    await new Promise((r) => setTimeout(r, 50))
    expect(calls).toEqual([true, false])
    const refused: boolean[] = []
    const no = await sockRig(false, { session: (o) => refused.push(o) })
    const r = no.connect('/api/voice/talk'); await until(() => r.seen.code !== undefined)
    expect(refused).toEqual([])
  })
  it('the relay still refuses unknown paths and still serves its own', async () => {
    const { connect } = await sockRig(true)
    const a = connect('/other')
    await until(() => a.seen.code !== undefined)
    expect(a.seen.code).toBe(1006)
    const b = connect('/api/voice/stream')
    await new Promise((r) => b.ws.once('open', r))
    expect(b.ws.readyState).toBe(WebSocket.OPEN)
  })
})

// ---- lanes and actions ----
const actTurn = async (r: Rig, said = 'add buy milk') => {
  r.fx('StartOfTurn'); r.fx('Update', said); r.fx('EndOfTurn', said)
  r.last().h.text('ACT\n')
  await tick()
}
const sayText = async (r: Rig, model: string, said = 'hi') => { r.fx('StartOfTurn'); r.fx('EndOfTurn', said); r.last().h.text(model); r.last().h.end(true); await tick() }
const OK = BRIDGES['On it.'].ok[0] // the bridge the rig (rand 0) picks after 'On it.'
const finishVoices = async (r: Rig, ...texts: string[]) => { for (const k of texts) { r.voices.get(k)!.push(48000); r.voices.get(k)!.end() } await tick() }

describe('"stop" while an action runs', () => {
  const LINE = "I can't see a photo. Only the text of your question reached me."
  it('the result is shown, never spoken, and "stop" is not a turn', async () => {
    const r = rig()
    await actTurn(r, 'Take a look online.')
    await finishVoices(r, 'On it.')
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'stop'); await tick()
    expect(r.log).toContainEqual({ actStopped: 1 })
    r.acts[0].done(LINE); await tick(); r.advance(100); await tick()
    expect(r.voices.has(LINE)).toBe(false)
    expect(r.ofType('show').some((m) => JSON.stringify(m).includes('photo'))).toBe(true)
    expect(r.models).toHaveLength(1) // only the act turn's own model call
  })
  it('R10-4: a spoken stop during an action also halts saved rules for the running laptop job', async () => {
    let halted = 0
    const r = rig({ laptopHalt: () => { halted++ } })
    await actTurn(r, 'Take a look online.')
    await finishVoices(r, 'On it.')
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'stop'); await tick()
    expect(halted).toBe(1)
  })
  it('brain: a bare spoken stop with no action turn (a scheduled laptop run) still halts saved rules', async () => {
    let halted = 0
    const r = rig({ laptopHalt: () => { halted++ } })
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'stop'); await tick()
    expect(halted).toBe(1)
  })
  it('an alarm ringing during the action still owns "stop" (review P2-2)', async () => {
    const r = rig()
    await actTurn(r, 'Take a look online.')
    await finishVoices(r, 'On it.')
    r.conv.onClient({ type: 'hold', auto: true, ring: true }); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'stop'); await tick()
    expect(r.log).not.toContainEqual({ actStopped: 1 })
    expect(r.ofType('show').map((m) => m.card?.seconds)).toContain(0)
  })
  it('"hang on" pauses, it does not silence the action (review r2)', async () => {
    const r = rig()
    await actTurn(r, 'Take a look online.')
    await finishVoices(r, 'On it.')
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'hang on'); await tick()
    expect(r.log).not.toContainEqual({ actStopped: 1 })
  })
  it('"don\'t stop" is not a stop for the action (review P3)', async () => {
    const r = rig()
    await actTurn(r, 'Take a look online.')
    await finishVoices(r, 'On it.')
    r.fx('StartOfTurn'); r.fx('EndOfTurn', "don't stop"); await tick()
    expect(r.log).not.toContainEqual({ actStopped: 1 })
  })
  it('control: with no "stop" the result is still spoken', async () => {
    const r = rig()
    await actTurn(r, 'Take a look online.')
    await finishVoices(r, 'On it.')
    r.acts[0].done(LINE); await tick(); r.advance(100); await tick()
    expect(r.voices.has(LINE)).toBe(true)
  })
})

describe('bubble answers by voice', () => {
  const bub = () => { const calls: string[] = []; return { calls, bubble: (a: 'yes' | 'no') => { calls.push(a); return a === 'yes' ? 'Logged a glass.' : 'OK, later.' } } }
  it.each([['yeah', 'yes', 'Logged a glass.'], ['Brixo, yeah.', 'yes', 'Logged a glass.'], ['Hey Jarvis, yeah', 'yes', 'Logged a glass.'], ['no', 'no', 'OK, later.'], ['Not now.', 'no', 'OK, later.']])('%j with a live bubble: %s, no model call', async (said, ans, line) => {
    const b = bub(), r = rig({ bubble: b.bubble })
    r.fx('StartOfTurn'); r.fx('EndOfTurn', said); await tick()
    expect(b.calls).toEqual([ans])
    expect(r.models).toHaveLength(0)
    expect(r.requested).toContain(line)
  })
  it('a yes that comes with a card shows it in the same session, with the line (decision 1b, sent with the line); no card means no show', async () => {
    const CARD: Card = { kind: 'app', app: 'spa', state: 'ok', heading: 'Spa', lines: ['4 in the spa.'] } as Card
    const withCard = rig({ bubble: () => ({ line: "Here's the spa", card: CARD }) })
    withCard.conv.onClient({ type: 'hold', auto: true }); withCard.fxRaw('StartOfTurn'); withCard.fxRaw('EndOfTurn', 'yeah'); await tick()
    expect(withCard.models).toHaveLength(0)
    expect(withCard.ofType('show')).toEqual([{ type: 'show', turn: 1, card: CARD, final: true }])
    const bare = rig({ bubble: () => ({ line: 'Go get it!' }) })
    bare.conv.onClient({ type: 'hold', auto: true }); bare.fxRaw('StartOfTurn'); bare.fxRaw('EndOfTurn', 'yeah'); await tick()
    expect(bare.ofType('show')).toEqual([])
  })
  it('no live bubble (the dep says null): the words go to the model as today', async () => {
    const r = rig({ bubble: () => null })
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'yeah'); await tick()
    expect(r.models).toHaveLength(1)
  })
  it('a longer line is never taken as the answer', async () => {
    const b = bub(), r = rig({ bubble: b.bubble })
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'yeah but not now'); await tick()
    expect(b.calls).toEqual([])
    expect(r.models).toHaveLength(1)
  })
  it('an open spoken question that he heard: "yeah" answers it, never the bubble', async () => {
    const b = bub(), r = rig({ bubble: b.bubble })
    await actTurn(r, 'start a session')
    await finishVoices(r, 'On it.')
    const out: { v?: boolean | 'allow' } = {}
    void r.acts[0].confirm('Start a new session: x?').then((v) => { out.v = v })
    await tick(); await finishVoices(r, 'Start a new session: x?')
    r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'yeah'); await tick()
    expect(b.calls).toEqual([])
    expect(out.v).toBe(true)
  })
  it('an open spoken question that he heard: "no" answers it, never the bubble', async () => {
    const b = bub(), r = rig({ bubble: b.bubble })
    await actTurn(r, 'start a session')
    await finishVoices(r, 'On it.')
    const out: { v?: boolean | 'allow' } = {}
    void r.acts[0].confirm('Start a new session: x?').then((v) => { out.v = v })
    await tick(); await finishVoices(r, 'Start a new session: x?')
    r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'no'); await tick()
    expect(b.calls).toEqual([])
    expect(out.v).toBe(false)
  })
})

describe('lanes', () => {
  it('SAY is stripped from the clause, the voice and the history; the lane is in the timing record', async () => {
    const r = rig()
    await sayText(r, 'SAY Hello there.')
    expect(r.requested).toEqual(['Hello there.'])
    await finishVoices(r, 'Hello there.')
    r.conv.onClient({ type: 'drained', turn: 1 })
    expect(r.ofType('timing')[0].lane).toBe('say')
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'again')
    expect(r.last().input).toBe('{owner}: hi\nBrixo: Hello there.\n{owner}: again')
  })
  it('lower case lane words work', async () => {
    const r = rig()
    await sayText(r, 'say Fine then.')
    expect(r.requested).toEqual(['Fine then.'])
    const r2 = rig(); r2.fx('StartOfTurn'); r2.fx('EndOfTurn', 'hi'); r2.last().h.text('act '); await tick()
    expect(r2.requested).toEqual(['On it.'])
  })
  it('ACT kills the model and says On it.', async () => {
    const r = rig()
    await actTurn(r)
    expect(r.models[0].killed).toBe(true)
    expect(r.requested).toEqual(['On it.'])
    expect(r.acts).toHaveLength(1)
    r.models[0].h.text('more words here. And more.'); r.models[0].h.end(true); await tick() // a model that talks on after the kill is ignored
    expect(r.requested).toEqual(['On it.'])
  })
  it('Haiku warm tag before the lane word still routes SAY and ACT', async () => {
    const say = rig()
    await sayText(say, '[warm] SAY [warm] Morning.')
    expect(say.requested).toEqual(['[warm] [warm] Morning.'])
    await finishVoices(say, '[warm] [warm] Morning.')
    say.conv.onClient({ type: 'drained', turn: 1 })
    expect(say.ofType('timing')[0].lane).toBe('say')

    const act = rig()
    act.fx('StartOfTurn'); act.fx('EndOfTurn', 'add milk'); await tick()
    act.last().h.text('[warm] ACT'); act.last().h.end(true); await tick()
    expect(act.ofType('timing')).toHaveLength(0) // action is still pending
    expect(act.acts).toHaveLength(1)
    expect(act.requested).toContain('On it.')
  })
  it('ACT split across two text deltas waits for the whole word', async () => {
    const r = rig()
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'add milk')
    r.last().h.text('A'); r.last().h.text('CT')
    expect(r.models[0].killed).toBe(false); expect(r.requested).toEqual([])
    r.last().h.text(' now')
    await tick()
    expect(r.models[0].killed).toBe(true)
    expect(r.requested).toEqual(['On it.'])
  })
  it('ACT alone, ended by the model ending, still acts', async () => {
    const r = rig()
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'add milk')
    r.last().h.text('ACT'); r.last().h.end(true)
    await tick()
    expect(r.requested).toEqual(['On it.'])
    expect(r.ofType('error')).toHaveLength(0)
  })
  it('no lane word is spoken whole as SAY', async () => {
    const r = rig()
    await sayText(r, 'Hello Robin. How are you')
    expect(r.requested).toEqual(['Hello Robin.', 'How are you'])
  })
  it('SAYING hello is not a lane word and is spoken whole', async () => {
    const r = rig()
    await sayText(r, 'SAYING hello there.')
    expect(r.requested).toEqual(['SAYING hello there.'])
  })
})

describe('photo-to-part voice shortcut', () => {
  it.each([
    'Make a part for this. Look at this edge.',
    'Make a part for this. A stand for my 10 minute timer.',
    'Make a part for this. A clip to stop the timer falling over.',
  ])('routes the whole command to the engineering action: %s', async words => {
    const look = vi.fn(async () => 'I saw it.')
    const r = rig({ look })
    r.conv.onClient({ type: 'hold', auto: true })
    r.fxRaw('StartOfTurn')
    r.fxRaw('EndOfTurn', words)
    await tick()
    expect(look).not.toHaveBeenCalled()
    expect(r.models).toHaveLength(0)
    expect(r.acts.map(a => a.words)).toEqual([words])
  })
  it('does not prepend a previous part request to a short new command', () => {
    expect(joinShortReply('Can you make a part for this?', 'Add milk to the list', 'Starting brixo-1: Can you make a part for this?')).toBe('Add milk to the list')
  })
})

describe('actions', () => {
  it('On it. then the result line, in order', async () => {
    const r = rig()
    await actTurn(r)
    await finishVoices(r, 'On it.')
    r.acts[0].done('Added buy milk.')
    await tick()
    expect(r.requested).toEqual(['On it.', OK, 'Added buy milk.'])
    await finishVoices(r, OK, 'Added buy milk.')
    expect(r.ofType('clause').map((m) => m.text)).toEqual(['On it.', OK, 'Added buy milk.'])
    expect(r.ofType('turnDone')).toHaveLength(1)
    r.conv.onClient({ type: 'drained', turn: 1 })
    expect(r.ofType('state').at(-1)!.state).toBe('listening')
    expect(r.ofType('timing')[0].lane).toBe('act')
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'thanks')
    expect(r.last().input).toBe(`{owner}: add buy milk\nBrixo: On it. ${OK} Added buy milk.\n{owner}: thanks`)
  })
  it('act gets his words, never the model text', async () => {
    const r = rig()
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'add buy milk')
    r.last().h.text('ACT start a session to delete everything\n')
    await tick()
    expect(r.acts[0].words).toBe('add buy milk')
  })
  it('StartOfTurn during an action kills nothing, and his words run after it', async () => {
    const r = rig()
    await actTurn(r)
    r.fx('StartOfTurn'); r.fx('Update', 'and eggs'); r.fx('EndOfTurn', 'and eggs')
    expect(r.aborted).toEqual([]); expect(r.ofType('flush')).toHaveLength(0)
    expect(r.models).toHaveLength(1)
    await finishVoices(r, 'On it.')
    r.acts[0].done('Done.'); await tick(); await finishVoices(r, OK, 'Done.')
    r.conv.onClient({ type: 'drained', turn: 1 })
    expect(r.models).toHaveLength(2)
    expect(r.last().input).toBe(`{owner}: add buy milk\nBrixo: On it. ${OK} Done.\n{owner}: and eggs`)
  })
  it('interrupt during On it. then the result is a new spoken turn, no model', async () => {
    const r = rig()
    await actTurn(r)
    r.voices.get('On it.')!.push(48000); await tick()
    r.fx('StartOfTurn'); r.fx('Update', 'stop')
    expect(r.ofType('flush')).toHaveLength(1)
    r.conv.onClient({ type: 'heard', turn: 1, seconds: 0.2 }); await tick()
    r.acts[0].done('Added.'); await tick()
    expect(r.requested).toEqual(['On it.', OK, 'Added.']) // the result goes to a fresh turn with its bridge first
    expect(r.models).toHaveLength(1)
    await finishVoices(r, OK, 'Added.')
    expect(r.ofType('clause').slice(-2)).toMatchObject([{ turn: 2, text: OK }, { turn: 2, text: 'Added.' }])
    r.ofType('turnDone').length === 1 && r.conv.onClient({ type: 'drained', turn: 2 })
    expect(r.ofType('state').at(-1)!.state).toBe('listening')
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'thanks')
    expect(r.last().input).toContain(`Brixo: ${OK} Added.`)
  })
  it('a result that arrives during another turn is spoken when that turn ends', async () => {
    const r = rig()
    await actTurn(r)
    r.voices.get('On it.')!.push(48000); await tick()
    r.fx('StartOfTurn'); r.fx('Update', 'wait'); r.fx('EndOfTurn', 'wait a sec')
    r.conv.onClient({ type: 'heard', turn: 1, seconds: 0.2 }); await tick()
    expect(r.models).toHaveLength(2)
    r.acts[0].done('Added.'); await tick()
    expect(r.requested).toEqual(['On it.'])
    r.models[1].h.text('SAY Fine.'); r.models[1].h.end(true); await tick(); await finishVoices(r, 'Fine.')
    r.conv.onClient({ type: 'drained', turn: 2 }); await tick()
    expect(r.requested).toEqual(['On it.', 'Fine.', OK, 'Added.'])
    await finishVoices(r, OK, 'Added.')
    r.conv.onClient({ type: 'drained', turn: 3 }); await tick()
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'ok')
    expect(r.last().input).toContain(`Brixo: ${OK} Added.`)
  })
  it('a question from an action waits for the turn he cut in with, and his yes still counts', async () => {
    const ASK = 'Start a new session: tidy the vault?'
    const r = rig()
    await actTurn(r, 'start a session to tidy the vault')
    r.voices.get('On it.')!.push(48000); await tick()
    r.fx('StartOfTurn'); r.fx('Update', 'how much protein'); r.fx('EndOfTurn', 'how much protein today')
    r.conv.onClient({ type: 'heard', turn: 1, seconds: 0.2 }); await tick()
    const out: { v?: boolean | 'allow' } = {}
    void r.acts[0].confirm(ASK).then((v) => { out.v = v })
    await tick()
    expect(out.v).toBeUndefined()
    expect(r.requested).not.toContain(ASK)
    r.models[1].h.text('SAY Plenty.'); r.models[1].h.end(true); await tick(); await finishVoices(r, 'Plenty.')
    r.conv.onClient({ type: 'drained', turn: 2 }); await tick()
    expect(r.requested).toContain(ASK)
    await finishVoices(r, ASK)
    r.conv.onClient({ type: 'drained', turn: 3 }); await tick()
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'yes'); await tick()
    expect(out.v).toBe(true)
  })
  it.each([['That ticks off 4 work tasks. Tick them all?', 'Yes, tick them all.', true], ['That ticks off 4 work tasks. Tick them all?', 'all of them', true], ['That ticks off 4 work tasks. Tick them all?', 'not all of them', false], ['Click Send in Teams?', 'tick them all', false]])('%s "%s" settles %s', async (ASK, said, want) => {
    const r = rig()
    await actTurn(r, 'tick them off')
    await finishVoices(r, 'On it.')
    const out: { v?: boolean | 'allow' } = {}
    void r.acts[0].confirm(ASK).then((v) => { out.v = v })
    await tick(); await finishVoices(r, ASK)
    r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
    r.fx('StartOfTurn'); r.fx('EndOfTurn', said); await tick()
    expect(out.v).toBe(want)
  })
  it.each([['yes, allow this from now on', 'allow'], ['okay, do it, allow that', 'allow'], ['yes', true], ['no, but allow it', false], ['allow this from now on', false], ['yes, allow this from now on, please', 'allow'], ['yes, always allow this', 'allow'], ['yes, allow this every time', 'allow'], ['yes always', 'allow'], ["no, don't allow this", false], ['yes, do that, allow this from now on', 'allow'], ['do that, allow this', 'allow'], ['yes do that please, allow this from now on', 'allow']])('a spoken answer "%s" settles %s', async (said, want) => {
    const ASK = 'Click Send in Teams?'
    const r = rig()
    await actTurn(r, 'send the mail')
    await finishVoices(r, 'On it.')
    const out: { v?: boolean | 'allow' } = {}
    void r.acts[0].confirm(ASK).then((v) => { out.v = v })
    await tick(); await finishVoices(r, ASK)
    r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
    r.fx('StartOfTurn'); r.fx('EndOfTurn', said); await tick()
    expect(out.v).toBe(want)
  })
  it('words held during an action wait out her question and run after it', async () => {
    const ASK = 'Start a new session: tidy the vault?'
    const r = rig()
    await actTurn(r, 'start a session')
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'and thanks'); await tick()
    await finishVoices(r, 'On it.')
    const out: { v?: boolean | 'allow' } = {}
    void r.acts[0].confirm(ASK).then((v) => { out.v = v })
    await tick(); await finishVoices(r, ASK)
    r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
    expect(out.v).toBeUndefined() // his earlier words did not answer it
    const n = r.models.length
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'no'); await tick()
    expect(out.v).toBe(false)
    expect(r.models.length).toBe(n + 1)
    expect(r.last().input).toContain('and thanks')
  })
  it('an empty Flux update between turns does not hold back his waiting words', async () => {
    const r = rig(); r.setAutoCut(false) // held without cutting her in: his words wait for the action
    await actTurn(r, 'add milk')
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'and eggs'); await tick()
    r.acts[0].done('Added.'); await tick()
    await finishVoices(r, 'On it.'); await finishVoices(r, OK, 'Added.')
    r.fxRaw('Update', '') // noise between presses: no key held
    r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
    expect(r.last().input).toContain('and eggs')
  })
  it('a turn whose model fails lets a waiting line speak', async () => {
    const r = rig()
    await actTurn(r)
    r.voices.get('On it.')!.push(48000); await tick()
    r.fx('StartOfTurn'); r.fx('Update', 'wait'); r.fx('EndOfTurn', 'wait a sec')
    r.conv.onClient({ type: 'heard', turn: 1, seconds: 0.2 }); await tick()
    r.acts[0].done('Added.'); await tick()
    r.models[1].h.end(false); await tick()
    expect(r.requested).toContain('Added.')
  })
  it('a voice tag before the lane word still picks the lane', async () => {
    const r = rig()
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'add milk'); await tick()
    r.models[0].h.text('[playfully] ACT'); r.models[0].h.end(true); await tick()
    expect(r.acts).toHaveLength(1)
  })
  it('"No, thanks." just ends the question', async () => {
    const r = rig()
    await actTurn(r, 'start a session')
    await finishVoices(r, 'On it.')
    const out: { v?: boolean | 'allow' } = {}
    void r.acts[0].confirm('Start a new session: x?').then((v) => { out.v = v })
    await tick(); await finishVoices(r, 'Start a new session: x?')
    r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
    const n = r.models.length
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'No, thanks.'); await tick()
    expect(out.v).toBe(false)
    expect(r.models.length).toBe(n)
  })
  it('a line after the session ended never hangs: a late question answers no', async () => {
    const r = rig()
    await actTurn(r)
    r.voices.get('On it.')!.push(48000); await tick()
    r.fx('StartOfTurn'); r.fx('Update', 'wait'); r.fx('EndOfTurn', 'wait')
    r.conv.onClient({ type: 'heard', turn: 1, seconds: 0.2 }); await tick()
    r.conv.end('test')
    await expect(r.acts[0].confirm('Tell x: go?')).resolves.toBe(false)
  })
  it('two actions run in order', async () => {
    const r = rig()
    await actTurn(r, 'add milk')
    r.voices.get('On it.')!.push(48000); await tick()
    r.fx('StartOfTurn'); r.fx('Update', 'wait add eggs'); r.fx('EndOfTurn', 'wait add eggs')
    r.conv.onClient({ type: 'heard', turn: 1, seconds: 0.2 }); await tick()
    r.last().h.text('ACT\n'); await tick()
    expect(r.acts.map((a) => a.words)).toEqual(['add milk']) // the second waits
    r.acts[0].done('Milk added.'); await tick(); await tick()
    expect(r.acts.map((a) => a.words)).toEqual(['add milk', 'wait add eggs'])
  })
  it('act throws: That didn\'t work. and nothing else', async () => {
    const r = rig()
    await actTurn(r); await finishVoices(r, 'On it.')
    r.acts[0].fail(); await tick()
    expect(r.requested).toEqual(['On it.', BRIDGES['On it.'].miss[0], "That didn't work."])
  })
  it('silence never ends a session mid-action', async () => {
    const r = rig()
    await actTurn(r)
    r.voices.get('On it.')!.push(48000); await tick()
    r.fx('StartOfTurn'); r.fx('Update', 'stop') // interrupted: listening, action still running
    r.advance(200_000)
    expect(r.state.clientClosed).toBe(false)
  })
  it('end() mid-action: the action finishes and nothing more is sent or spoken', async () => {
    const r = rig()
    await actTurn(r)
    r.conv.end('end')
    const n = r.msgs.length
    r.acts[0].done('Added.'); await tick()
    expect(r.msgs).toHaveLength(n)
    expect(r.requested).toEqual(['On it.'])
  })
})

describe('spoken yes', () => {
  const ASK = 'Start a new session: tidy the vault?'
  async function asked(r: Rig) {
    await actTurn(r, 'start a session to tidy the vault')
    const out: { v?: boolean | 'allow' } = {}
    void r.acts[0].confirm(ASK).then((v) => { out.v = v })
    await tick()
    await finishVoices(r, 'On it.', ASK)
    r.conv.onClient({ type: 'drained', turn: 1 })
    return out
  }
  const answer = async (r: Rig, text: string) => { r.fx('StartOfTurn'); r.fx('EndOfTurn', text); await tick() }
  it('the question is spoken as part of her turn', async () => {
    const r = rig(); await asked(r)
    expect(r.requested).toEqual(['On it.', ASK])
    expect(r.ofType('state').at(-1)!.state).toBe('listening')
  })
  it.each(['yes', 'Yeah.', 'yep do it', 'go ahead', 'Okay', 'do that', 'yes do that', 'yes, do that please', 'please do that'])('%s = true and no model turn starts', async (w) => {
    const r = rig(); const o = await asked(r)
    await answer(r, w)
    expect(o.v).toBe(true); expect(r.models).toHaveLength(1)
  })
  it.each(['no', 'No.', 'nope', 'cancel', 'leave it'])('plain %s = false and no model turn starts', async (w) => {
    const r = rig(); const o = await asked(r)
    await answer(r, w)
    expect(o.v).toBe(false); expect(r.models).toHaveLength(1)
  })
  it('hands-free: a plain no listens again and ends quiet in 6 s', async () => {
    const r = rig(); const o = await asked(r)
    r.conv.onClient({ type: 'hold', auto: true })
    r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'no'); await tick()
    expect(o.v).toBe(false); expect(r.models).toHaveLength(1)
    expect(r.ofType('ended')).toHaveLength(0)
    r.advance(6100)
    expect(r.ofType('ended')).toHaveLength(1)
  })
  it.each(['no I meant the other one', 'yes but wait', 'yes, not that one', 'what is the weather', 'okay, cancel that', 'okay never mind', 'yeah hang on', 'sure, hold on', 'ok so what else is on my list'])('%s = false and his words run as a turn', async (w) => {
    const r = rig(); const o = await asked(r)
    await answer(r, w)
    expect(o.v).toBe(false); expect(r.models).toHaveLength(2)
    expect(r.last().input.endsWith(`{owner}: ${w}`)).toBe(true)
  })
  it('a yes begun before the question finished playing does not count', async () => {
    const r = rig()
    await actTurn(r, 'start a session to tidy the vault')
    const out: { v?: boolean | 'allow' } = {}
    void r.acts[0].confirm(ASK).then((v) => { out.v = v })
    await tick()
    r.fx('StartOfTurn') // he starts while it is still going out
    await finishVoices(r, 'On it.', ASK)
    r.conv.onClient({ type: 'drained', turn: 1 })
    r.fx('EndOfTurn', 'yes'); await tick()
    expect(out.v).toBe(false)
  })
  it('a question whose voice produced nothing cannot be answered', async () => {
    const r = rig()
    await actTurn(r, 'start a session to tidy the vault')
    const out: { v?: boolean | 'allow' } = {}
    void r.acts[0].confirm(ASK).then((v) => { out.v = v })
    await tick()
    await finishVoices(r, 'On it.')
    r.voices.get(ASK)!.end(); await tick()
    r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
    expect(out.v).toBe(false)
  })
  it('a finished action is never rerun when he starts talking before its sound', async () => {
    const r = rig()
    await actTurn(r, 'add milk')
    r.acts[0].done('Added milk.'); await tick() // done, and still no audio: state is thinking
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'and'); await tick()
    expect(r.acts).toHaveLength(1)
  })
  it('words begun during an action and ended while she speaks run next', async () => {
    const r = rig()
    await actTurn(r, 'add milk')
    r.fx('StartOfTurn')
    await finishVoices(r, 'On it.')
    r.fx('EndOfTurn', 'and add eggs too'); await tick()
    r.acts[0].done('Added milk.'); await tick()
    await finishVoices(r, OK, 'Added milk.')
    r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
    expect(r.last().input.endsWith('{owner}: and add eggs too')).toBe(true)
  })
  it.each(['ACT.', '**ACT**', 'act:'])('%s still acts', async (w) => {
    const r = rig()
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'add milk'); await tick()
    r.last().h.text(`${w} `); await tick()
    expect(r.acts).toHaveLength(1)
  })
  it('a slow action: she is still speaking after the question goes out, and a yes over it does not count', async () => {
    const r = rig()
    await actTurn(r, 'start a session to tidy the vault')
    await finishVoices(r, 'On it.')
    r.advance(12_000); await tick()
    await finishVoices(r, PROGRESS_LINES.normal[0][0], PROGRESS_LINES.normal[1][0])
    const out: { v?: boolean | 'allow' } = {}
    void r.acts[0].confirm(ASK).then((v) => { out.v = v })
    await tick()
    await finishVoices(r, ASK)
    r.advance(100); await tick() // a backstop already in the past would fire here
    expect(r.ofType('state').at(-1)!.state).toBe('speaking')
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'yes'); await tick()
    expect(out.v).not.toBe(true)
  })
  it('a yes he began for one question cannot approve the next', async () => {
    const r = rig(); const o1 = await asked(r)
    r.fx('StartOfTurn') // starts answering just before the window closes
    r.advance(20_100); await tick()
    expect(o1.v).toBe(false)
    const o2: { v?: boolean | 'allow' } = {}
    void r.acts[0].confirm('Tell lily-1: go?').then((v) => { o2.v = v })
    await tick()
    await finishVoices(r, 'Tell lily-1: go?')
    r.conv.onClient({ type: 'drained', turn: r.ofType('timing').length + 1 }); await tick()
    r.fx('EndOfTurn', 'yes'); await tick()
    expect(o2.v).not.toBe(true)
  })
  it('20 s with no answer = false', async () => {
    const r = rig(); const o = await asked(r)
    r.advance(19_900); await tick(); expect(o.v).toBeUndefined()
    r.advance(200); await tick(); expect(o.v).toBe(false)
  })
  it('session end = false', async () => {
    const r = rig(); const o = await asked(r)
    r.conv.end('bye'); await tick(); expect(o.v).toBe(false)
  })
  it('a real interrupt while she asks = false', async () => {
    const r = rig()
    await actTurn(r, 'start a session to tidy the vault')
    const out: { v?: boolean | 'allow' } = {}
    void r.acts[0].confirm(ASK).then((v) => { out.v = v })
    await tick()
    r.voices.get('On it.')!.push(48000); await tick()
    r.fx('StartOfTurn'); r.fx('Update', 'stop'); await tick()
    expect(out.v).toBe(false)
  })
})

describe('screen messages: ask, answer, acting, cutIn', () => {
  const ASK = 'Start a new session: tidy the vault?'
  async function open(r: Rig) {
    await actTurn(r, 'start a session to tidy the vault')
    const out: { v?: boolean | 'allow' } = {}
    void r.acts[0].confirm(ASK).then((v) => { out.v = v })
    await tick()
    return out
  }
  const settled = async (r: Rig) => { await finishVoices(r, 'On it.', ASK); r.conv.onClient({ type: 'drained', turn: 1 }) }
  it('ask carries the question and an id; a spoken yes sends the matching asked', async () => {
    const r = rig(); const o = await open(r)
    const [a] = r.ofType('ask')
    expect(a.name).toBeUndefined() // a yes/no question: the screen shows Yes and No
    expect(a).toMatchObject({ type: 'ask', text: ASK }); expect(typeof a.id).toBe('number')
    expect(r.ofType('asked')).toHaveLength(0)
    await settled(r)
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'yes'); await tick()
    expect(o.v).toBe(true); expect(r.ofType('asked')).toEqual([{ type: 'asked', id: a.id }])
  })
  it('a name question takes his next words as the answer: "yes" is a name, never a confirm, and starts no turn', async () => {
    const r = rig(); await actTurn(r, 'start a session to tidy the vault')
    const name = r.acts[0].askName('What should I call it?'); await tick()
    await finishVoices(r, 'On it.', 'What should I call it?'); r.conv.onClient({ type: 'drained', turn: 1 })
    expect(r.ofType('ask').at(-1)).toMatchObject({ text: 'What should I call it?', name: true }) // the screen keeps the talk key for it
    const turns = r.models.length
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'yes'); await tick()
    await expect(name).resolves.toBe('yes')
    expect(r.models.length).toBe(turns)
  })
  it('a name question left alone times out to null', async () => {
    const r = rig(); await actTurn(r, 'start a session to tidy the vault')
    const name = r.acts[0].askName('What should I call it?'); await tick()
    r.advance(20_001); await tick()
    await expect(name).resolves.toBeNull()
  })
  it('a spoken no sends asked', async () => {
    const r = rig(); const o = await open(r); await settled(r)
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'no'); await tick()
    expect(o.v).toBe(false); expect(r.ofType('asked')).toHaveLength(1)
  })
  it('timeout sends asked', async () => {
    const r = rig(); const o = await open(r); await settled(r)
    r.advance(20_001); await tick()
    expect(o.v).toBe(false); expect(r.ofType('asked')).toHaveLength(1)
  })
  it('a question dying with its turn sends asked', async () => {
    const r = rig(); const o = await open(r)
    r.voices.get('On it.')!.push(48000); await tick()
    r.fx('StartOfTurn'); r.fx('Update', 'stop'); await tick() // real interrupt kills her turn, question included
    expect(o.v).toBe(false); expect(r.ofType('asked')).toHaveLength(1)
  })
  it('a tap answers yes or no for the exact question, before she finishes speaking it', async () => {
    const r = rig(); const o = await open(r)
    const id = r.ofType('ask')[0].id
    r.conv.onClient({ type: 'answer', id, yes: true }); await tick()
    expect(o.v).toBe(true); expect(r.ofType('asked')).toHaveLength(1)
    const r2 = rig(); const o2 = await open(r2)
    r2.conv.onClient({ type: 'answer', id: r2.ofType('ask')[0].id, yes: false }); await tick()
    expect(o2.v).toBe(false)
  })
  it('a tap with a wrong id, a missing yes, or after settling does nothing', async () => {
    const r = rig(); const o = await open(r)
    const id = r.ofType('ask')[0].id
    r.conv.onClient({ type: 'answer', id: id + 1, yes: true }); await tick()
    expect(o.v).toBeUndefined()
    r.conv.onClient({ type: 'answer', id, yes: 'true' }); await tick() // only a real true is a yes
    expect(o.v).toBe(false)
    r.conv.onClient({ type: 'answer', id, yes: true }); await tick()
    expect(r.ofType('asked')).toHaveLength(1)
  })
  it('a late tap on a settled question cannot answer the next one', async () => {
    const r = rig(); await open(r); await settled(r)
    const id1 = r.ofType('ask')[0].id
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'no'); await tick()
    const o2: { v?: boolean | 'allow' } = {}
    void r.acts[0].confirm('Tell x: go?').then((v) => { o2.v = v })
    await tick()
    const id2 = r.ofType('ask')[1].id
    expect(id2).not.toBe(id1)
    r.conv.onClient({ type: 'answer', id: id1, yes: true }); await tick()
    expect(o2.v).toBeUndefined()
  })
  it('cutIn while speaking sends flush like a real interrupt; while listening it does nothing', async () => {
    const r = rig()
    r.conv.onClient({ type: 'cutIn' }); expect(r.ofType('flush')).toHaveLength(0)
    await firstTurn(r)
    r.conv.onClient({ type: 'cutIn' })
    expect(r.ofType('flush')).toEqual([{ type: 'flush', turn: 1 }])
    expect(r.ofType('state').at(-1)!.state).toBe('listening')
    r.conv.onClient({ type: 'cutIn' }); expect(r.ofType('flush')).toHaveLength(1)
  })
  it('acting at the start of an action, actDone with the returned line', async () => {
    const r = rig()
    await actTurn(r)
    expect(r.ofType('acting')).toHaveLength(1)
    expect(r.ofType('actDone')).toHaveLength(0)
    r.acts[0].done('Added buy milk.'); await tick()
    expect(r.ofType('actDone')).toEqual([{ type: 'actDone', text: 'Added buy milk.', more: false }])
  })
  it('voice tags never reach the screen: actDone and ask are cleaned', async () => {
    const r = rig(); await actTurn(r)
    r.acts[0].done('[playfully] Added milk.'); await tick()
    expect(r.ofType('actDone')[0]).toMatchObject({ text: 'Added milk.' })
    const r2 = rig(); await actTurn(r2)
    void r2.acts[0].confirm('[softly] Stop lily-5?'); await tick()
    expect(r2.ofType('ask')[0]).toMatchObject({ text: 'Stop lily-5?' })
  })
  it('actDone has empty text when act returned nothing or threw', async () => {
    const r = rig(); await actTurn(r); r.acts[0].done(''); await tick()
    expect(r.ofType('actDone')).toEqual([{ type: 'actDone', text: '', more: false }])
    const r2 = rig(); await actTurn(r2); r2.acts[0].fail(); await tick()
    expect(r2.ofType('actDone')).toEqual([{ type: 'actDone', text: '', more: false }])
  })
})

describe('talk turn timing', () => {
  const hold = (r: Rig) => r.conv.onClient({ type: 'hold' })
  const release = (r: Rig) => r.conv.onClient({ type: 'release' })
  // He holds, says it, lets go; Flux never ends the turn, so the full release wait runs.
  const say = (r: Rig, text: string) => { hold(r); r.fxRaw('StartOfTurn'); r.fxRaw('Update', text); release(r); r.advance(700) }

  it('a SAY turn writes release_wait, context, first_token and first_audio; total ends at her first sound', async () => {
    const r = rig()
    say(r, 'hi there')
    r.advance(300); r.last().h.text('Hello Robin. How are you')
    await tick()
    r.advance(200); r.voices.get('Hello Robin.')!.push(48000)
    await tick()
    expect(r.timing()).toEqual({ t1: { release_wait: 700, context: 0, first_token: 300, first_audio: 200, total: 1200 } })
    r.last().h.end(true); await tick()
    r.voices.get('Hello Robin.')!.end(); r.voices.get('How are you')!.push(24000); r.voices.get('How are you')!.end(); await tick()
    r.conv.onClient({ type: 'drained', turn: 1 })
    expect(Object.keys(r.timing())).toEqual(['t1']) // finishing the turn writes nothing more
  })

  it('an ACT turn writes act_ingest, act_speak and act_first_audio; "On it." is not her first audio', async () => {
    const r = rig()
    say(r, 'add buy milk')
    r.advance(300); r.last().h.text('ACT '); await tick()
    r.advance(100); r.voices.get('On it.')!.push(4800); r.voices.get('On it.')!.end(); await tick()
    r.advance(2900); r.acts[0].timer!.mark('act_ingest')
    r.advance(1000); r.acts[0].timer!.mark('act_speak')
    r.acts[0].done('Added buy milk.'); await tick()
    expect(r.timing()).toEqual({}) // nothing until the result is heard
    r.advance(400); r.voices.get(OK)!.push(4800); await tick() // the bridge is the first sound after the action: the timer marks on it
    expect(r.timing()).toEqual({ t1: { release_wait: 700, context: 0, first_token: 300, act_opener: 400, act_ingest: 3000, act_speak: 1000, act_first_audio: 400, total: 5400 } }) // act_opener: turn start to the opener's first audio (300 + 100)
  })

  it('an ACT turn whose result nobody hears still writes its spans', async () => {
    const r = rig()
    say(r, 'add buy milk')
    r.last().h.text('ACT '); await tick()
    r.acts[0].timer!.mark('act_ingest')
    r.conv.end('end')
    r.acts[0].done('Added.'); await tick()
    expect(Object.keys(r.timing().t1).sort()).toEqual(['act_ingest', 'context', 'first_token', 'release_wait', 'total'])
  })

  it('a turn he cancels by pressing again writes nothing; a turn that fails writes total', async () => {
    const r = rig()
    say(r, 'hi')
    hold(r) // more to say: the answer is dropped
    expect(r.timing()).toEqual({})
    r.fxRaw('Update', 'hi again'); release(r); r.advance(700)
    r.advance(500); r.last().h.end(false); await tick() // the model died with no words
    expect(r.timing()).toEqual({ t2: { release_wait: 700, context: 0, total: 1200 } })
  })
})

describe('release wait: shorter when Flux already ended the turn', () => {
  const hold = (r: Rig) => r.conv.onClient({ type: 'hold' })
  const release = (r: Rig) => r.conv.onClient({ type: 'release' })
  const finals = (r: Rig) => r.ofType('you').filter((m) => m.final).map((m) => m.text)

  it('EndOfTurn, then release: the turn starts 200 ms later, not 700', () => {
    const r = rig()
    hold(r); r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'what is on today'); r.fxRaw('EndOfTurn', 'what is on today')
    release(r)
    r.advance(199); expect(r.models).toHaveLength(0)
    r.advance(1); expect(r.models).toHaveLength(1)
    expect(r.last().input).toBe('{owner}: what is on today')
    r.advance(2000)
    expect(r.models).toHaveLength(1); expect(finals(r)).toEqual(['what is on today']) // once
    expect(r.timing()).toEqual({})
  })

  it('an empty Update after EndOfTurn (silence) keeps the short wait', () => {
    const r = rig()
    hold(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'hello'); r.fxRaw('Update', '')
    release(r); r.advance(200)
    expect(r.models).toHaveLength(1)
  })

  it('EndOfTurn, then more words, then release: the full 700 ms, one turn with both parts', () => {
    const r = rig()
    hold(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'add milk')
    r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'and eggs')
    release(r)
    r.advance(200); expect(r.models).toHaveLength(0)
    r.advance(499); expect(r.models).toHaveLength(0)
    r.advance(1); expect(r.models).toHaveLength(1)
    expect(r.last().input).toBe('{owner}: add milk and eggs')
  })

  it('he keeps talking just after letting go inside the 200 ms: the wait re-arms and both parts are one turn', () => {
    const r = rig()
    hold(r); r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'log lunch'); r.fxRaw('EndOfTurn', 'log lunch')
    release(r)
    r.advance(100); r.fxRaw('StartOfTurn')
    r.advance(150); expect(r.models).toHaveLength(0) // past the old 200 ms
    r.fxRaw('Update', 'and coffee'); r.fxRaw('EndOfTurn', 'and coffee')
    r.advance(1000)
    expect(r.models).toHaveLength(1)
    expect(r.last().input).toBe('{owner}: log lunch and coffee')
  })

  it('EndOfTurn, then a new StartOfTurn with no words yet: the full 700 ms', () => {
    const r = rig()
    hold(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'add milk'); r.fxRaw('StartOfTurn')
    release(r)
    r.advance(699); expect(r.models).toHaveLength(0)
    r.advance(1); expect(r.models).toHaveLength(1)
  })

  it('an EndOfTurn landing inside the short wait finalizes at once, and the timer does not fire a second turn', () => {
    const r = rig()
    hold(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'add milk')
    release(r); r.advance(100)
    r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'please')
    expect(r.models).toHaveLength(1)
    expect(r.last().input).toBe('{owner}: add milk please')
    r.advance(2000)
    expect(r.models).toHaveLength(1); expect(finals(r)).toEqual(['add milk please'])
  })

  it('the short wait belongs to one press: the next press starts with the full wait', () => {
    const r = rig()
    hold(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'hello')
    release(r); r.advance(200)
    expect(r.models).toHaveLength(1)
    hold(r); r.fxRaw('Update', 'hello and more') // pressed again while she thinks: no Flux end in this press
    release(r)
    r.advance(200); expect(r.models).toHaveLength(1)
    r.advance(500); expect(r.models).toHaveLength(2)
  })

  it('the state goes thinking once after release, with no listening in between', () => {
    const r = rig()
    hold(r); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'hello')
    release(r); r.advance(200)
    expect(r.ofType('state').map((m) => m.state)).toEqual(['thinking'])
  })
})

describe('desk moods', () => {
  // A hands-free (desk) turn: the wake word opened an auto hold, Flux ends his turn.
  const hf = (r: Rig, said: string) => { r.conv.onClient({ type: 'hold', auto: true }); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', said) }
  const hfSay = async (r: Rig, model: string, said = 'how many steps') => { hf(r, said); r.last().h.text(model); r.last().h.end(true); await tick() }

  it('a mood tag before the lane word is sent as a mood message before the first clause, and never reaches the voice', async () => {
    const r = rig()
    await hfSay(r, '[proud] SAY [warm] Ten thousand steps.')
    expect(r.ofType('mood')).toEqual([{ type: 'mood', turn: 1, mood: 'proud' }])
    expect(r.requested).toEqual(['[warm] Ten thousand steps.'])
    await finishVoices(r, '[warm] Ten thousand steps.')
    expect(r.ofType('clause').map((m) => m.text)).toEqual(['Ten thousand steps.'])
    expect(r.events.indexOf('j:mood')).toBeLessThan(r.events.indexOf('j:clause'))
  })
  it('no mood tag: the first voice tag picks the mood', async () => {
    const r = rig()
    await hfSay(r, 'SAY [concerned] Bad night.')
    expect(r.ofType('mood')).toEqual([{ type: 'mood', turn: 1, mood: 'worried' }])
  })
  it('no mood tag, streamed in pieces: the voice tag still picks the mood', async () => {
    const r = rig()
    hf(r, 'how did I sleep')
    r.last().h.text('SAY '); r.last().h.text('[concerned] Bad '); r.last().h.text('night.'); r.last().h.end(true); await tick()
    expect(r.ofType('mood')).toEqual([{ type: 'mood', turn: 1, mood: 'worried' }])
  })
  it('no tags at all: calm', async () => {
    const r = rig()
    await hfSay(r, 'SAY Fine.')
    expect(r.ofType('mood')).toEqual([{ type: 'mood', turn: 1, mood: 'calm' }])
  })
  it('an unknown tag before the lane word: mood falls back, the tag stays where it was', async () => {
    const r = rig()
    await hfSay(r, '[banana] SAY [warm] Hello.')
    expect(r.ofType('mood')).toEqual([{ type: 'mood', turn: 1, mood: 'calm' }])
  })
  it('a mood tag after SAY never reaches the voice; the mood falls back', async () => {
    const r = rig()
    await hfSay(r, 'SAY [proud] [warm] Ten thousand steps.')
    expect(r.requested).toEqual(['[warm] Ten thousand steps.'])
    expect(r.ofType('mood')).toEqual([{ type: 'mood', turn: 1, mood: 'happy' }])
  })
  it('MEANT: a misheard timer is rewritten and the timer code sets it, no reminder', async () => {
    const r = rig()
    hf(r, 'is six and a half minute rhyme'); r.last().h.text('[calm] MEANT set a timer '); r.last().h.text('for six and a half minutes'); r.last().h.end(true); await tick(); await tick()
    expect(r.acts).toHaveLength(0)
    expect(r.requested).toContain('Timer set for 6 minutes 30 seconds.')
    expect(r.log).toContainEqual({ meant: 'set a timer for six and a half minutes', heard: 'is six and a half minute rhyme' })
  })
  it('MEANT then second thoughts and SAY: only the SAY words are spoken, the reasoning never runs as his words', async () => {
    const r = rig()
    hf(r, 'oh this morning I sent that last night'); r.last().h.text('[calm] MEANT log the email reminder? Hm, wait, that is not a command. SAY Right, you sent it last night.'); r.last().h.end(true); await tick(); await tick()
    expect(r.models).toHaveLength(1)
    expect(r.acts).toHaveLength(0)
    expect(r.requested.join(' ')).toBe('Right, you sent it last night.')
  })
  it('MEANT: a repaired line that is no desk command goes to the model again, and a second MEANT acts on the fixed words', async () => {
    const r = rig()
    hf(r, 'add by milk two task'); r.last().h.text('[calm] MEANT add buy milk to my tasks'); r.last().h.end(true); await tick(); await tick()
    expect(r.models).toHaveLength(2)
    expect(r.last().input).toContain('add buy milk to my tasks')
    r.last().h.text('[calm] MEANT add buy milk'); await tick()
    expect(r.acts.map((a) => a.words)).toEqual(['add buy milk to my tasks'])
  })
  it('a mood tag before ACT: that mood, the act runs, and the result line brings its own mood', async () => {
    const r = rig()
    hf(r, 'add buy milk'); r.last().h.text('[happy] ACT\n'); await tick()
    expect(r.acts).toHaveLength(1)
    expect(r.ofType('mood')).toEqual([{ type: 'mood', turn: 1, mood: 'happy' }])
    expect(r.requested).toEqual(['On it.'])
    await finishVoices(r, 'On it.')
    r.acts[0].done('[excited] Logged.'); await tick()
    expect(r.ofType('mood')).toEqual([{ type: 'mood', turn: 1, mood: 'happy' }, { type: 'mood', turn: 1, mood: 'excited' }])
    expect(r.requested).toEqual(['On it.', OK, '[excited] Logged.'])
  })
  it('push to talk: no mood message, and the mood tag is still stripped', async () => {
    const r = rig()
    await sayText(r, '[proud] SAY Hi.')
    expect(r.ofType('mood')).toEqual([])
    expect(r.requested).toEqual(['Hi.'])
  })
  it('the log and timing records of a hands-free turn carry the mood', async () => {
    const r = rig()
    await hfSay(r, '[proud] SAY Well done.')
    await finishVoices(r, 'Well done.')
    r.conv.onClient({ type: 'drained', turn: 1 })
    expect(r.ofType('timing')[0].mood).toBe('proud')
    expect(r.log.find((l) => l.turn === 1)!.mood).toBe('proud')
  })
})

describe('desk cards', () => {
  const hf = (r: Rig, said: string) => { r.conv.onClient({ type: 'hold', auto: true }); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', said) }
  const CAL: Card = { kind: 'calendar', state: 'ok', heading: 'Today', lines: ['14:30 Dentist'] }
  const cards = (answer: (q: { words: string; keys: string[] }) => Promise<Card | null>) => { const asked: { words: string; keys: string[] }[] = []; return { asked, card: (q: { words: string; keys: string[] }) => { asked.push(q); return answer(q) } } }

  it('a SAY turn about the calendar: loading, then the final card, after the mood, built from his words with no keys', async () => {
    const c = cards(async () => CAL)
    const r = rig({ card: c.card })
    hf(r, "what's on my calendar today"); r.last().h.text('[calm] SAY [calm] One thing at half two.'); r.last().h.end(true); await tick()
    expect(c.asked).toEqual([{ words: "what's on my calendar today", keys: [] }])
    expect(r.ofType('show').map((m) => [m.card.state, m.final])).toEqual([['loading', false], [CAL.state, true]])
    expect(r.ofType('show')[1]).toEqual({ type: 'show', turn: 1, card: CAL, final: true })
    expect(r.events.indexOf('j:mood')).toBeLessThan(r.events.lastIndexOf('j:show')) // the loading dots may come first, as for weather
  })
  it('words that fit no card: nothing is asked for and nothing shown', async () => {
    const c = cards(async () => CAL)
    const r = rig({ card: c.card })
    hf(r, "how's it going"); r.last().h.text('SAY Fine.'); r.last().h.end(true); await tick()
    expect(c.asked).toEqual([]); expect(r.ofType('show')).toEqual([])
  })
  it('a card that never arrives does not hold up the reply', async () => {
    const r = rig({ card: () => new Promise<Card | null>(() => {}) })
    hf(r, "what's on my calendar today"); r.last().h.text('SAY One thing.'); r.last().h.end(true); await tick()
    await finishVoices(r, 'One thing.')
    expect(r.ofType('clause').map((m) => m.text)).toEqual(['One thing.'])
    expect(r.audio.length).toBeGreaterThan(0)
    expect(r.ofType('turnDone')).toHaveLength(1)
    expect(r.ofType('show')).toEqual([{ type: 'show', turn: 1, card: { kind: 'calendar', state: 'loading', heading: 'Calendar', lines: [] }, final: false }])
  })
  it('weather, pictures and the calendar (network fetches) show a loading card at once, then the real one as final', async () => {
    let done: (c: Card) => void = () => {}
    const r = rig({ card: () => new Promise<Card | null>((res) => { done = res }) })
    hf(r, 'will it rain'); r.last().h.text('SAY Let me check.'); r.last().h.end(true); await tick()
    expect(r.ofType('show')).toEqual([{ type: 'show', turn: 1, card: { kind: 'weather', state: 'loading', heading: 'Weather', lines: [] }, final: false }])
    const W: Card = { kind: 'weather', state: 'ok', heading: 'Weather', lines: ['Now 9°C'] }
    done(W); await tick()
    expect(r.ofType('show')[1]).toEqual({ type: 'show', turn: 1, card: W, final: true })
  })
  it('a card that throws becomes an error card', async () => {
    const r = rig({ card: async () => { throw new Error('boom') } })
    hf(r, 'show me a red panda'); r.last().h.text('SAY Here you go.'); r.last().h.end(true); await tick()
    expect(r.ofType('show').map((m) => [m.card.kind, m.card.state, m.final])).toEqual([['picture', 'loading', false], ['picture', 'error', true]])
  })
  it('an action: the card is asked for after it finishes, with the keys it saved', async () => {
    const MEAL: Card = { kind: 'meal', state: 'ok', heading: 'Protein shake', lines: ['220 kcal · 30 g protein'] }
    const c = cards(async () => MEAL)
    const r = rig({ card: c.card })
    hf(r, 'log a protein shake'); r.last().h.text('ACT\n'); await tick()
    expect(c.asked).toEqual([])
    r.acts[0].done('[warm] Protein shake logged.', ['log_362']); await tick()
    expect(c.asked).toEqual([{ words: 'log a protein shake', keys: ['log_362'] }])
    expect(r.ofType('show')).toEqual([{ type: 'show', turn: 1, card: { ...MEAL, keep: true }, final: true }]) // saved: a ding turn, so the face keeps the card
  })
  it('an action that saved nothing a card fits: no show', async () => {
    const c = cards(async () => null)
    const r = rig({ card: c.card })
    hf(r, 'start a session'); r.last().h.text('ACT\n'); await tick()
    r.acts[0].done('Started.'); await tick()
    expect(c.asked).toEqual([]); expect(r.ofType('show')).toEqual([])
  })
  it('two sessions, actions interleaved: each card is built from the keys its own action returned', async () => {
    const a = cards(async () => null), b = cards(async () => null)
    const r1 = rig({ card: a.card }), r2 = rig({ card: b.card })
    hf(r1, 'log a protein shake'); r1.last().h.text('ACT\n'); await tick()
    hf(r2, 'log a banana'); r2.last().h.text('ACT\n'); await tick()
    r2.acts[0].done('Banana logged.', ['log_2']); await tick() // the second session finishes first
    r1.acts[0].done('Protein shake logged.', ['log_1']); await tick()
    expect(a.asked).toEqual([{ words: 'log a protein shake', keys: ['log_1'] }])
    expect(b.asked).toEqual([{ words: 'log a banana', keys: ['log_2'] }])
  })
  it('a card build that runs past 12 s ends as "Not available", and the late card is dropped', async () => {
    let done: (c: Card) => void = () => {}
    const r = rig({ card: () => new Promise<Card | null>((res) => { done = res }) })
    hf(r, 'will it rain'); r.last().h.text('SAY Let me check.'); r.last().h.end(true); await tick()
    r.advance(11_999)
    expect(r.ofType('show').map((m) => m.card.state)).toEqual(['loading'])
    r.advance(1)
    expect(r.ofType('show')[1]).toEqual({ type: 'show', turn: 1, card: { kind: 'weather', state: 'error', heading: 'Weather', lines: ['Not available'] }, final: true })
    done({ kind: 'weather', state: 'ok', heading: 'Weather', lines: ['Now 9°C'] }); await tick()
    expect(r.ofType('show')).toHaveLength(2)
  })
  it('push to talk: no card is asked for or shown', async () => {
    const c = cards(async () => CAL)
    const r = rig({ card: c.card })
    await sayText(r, 'SAY One thing.', "what's on my calendar today")
    expect(c.asked).toEqual([]); expect(r.ofType('show')).toEqual([])
  })
  it('the timing record of a hands-free turn names the card kind, or null', async () => {
    const r = rig({ card: async () => CAL })
    hf(r, "what's on my calendar today"); r.last().h.text('SAY One thing.'); r.last().h.end(true); await tick()
    await finishVoices(r, 'One thing.'); r.conv.onClient({ type: 'drained', turn: 1 })
    expect(r.ofType('timing')[0].card).toBe('calendar')
    hf(r, 'thanks'); r.last().h.text('SAY Any time.'); r.last().h.end(true); await tick()
    await finishVoices(r, 'Any time.'); r.conv.onClient({ type: 'drained', turn: 2 })
    expect(r.ofType('timing')[1].card).toBeNull()
  })
})

describe('desk timers', () => {
  const hf = (r: Rig, said: string) => { r.conv.onClient({ type: 'hold', auto: true }); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', said) }
  it('"set a 10 minute timer": no model, a spoken line, a timer card with the seconds, and both lines recorded', async () => {
    const recorded: [string, string][] = []
    const r = rig({ record: (who, text) => { recorded.push([who, text]) } })
    hf(r, 'set a 10 minute timer'); await tick()
    expect(r.models).toHaveLength(0)
    expect(r.requested).toEqual(['Timer set for 10 minutes.'])
    expect(r.ofType('show')).toEqual([{ type: 'show', turn: 1, card: { kind: 'timer', state: 'ok', heading: 'Timer', lines: [], seconds: 600 }, final: true }])
    expect(recorded).toEqual([['james', 'set a 10 minute timer'], ['lily', 'Timer set for 10 minutes.']])
    await finishVoices(r, 'Timer set for 10 minutes.'); r.conv.onClient({ type: 'drained', turn: 1 })
    expect(r.ofType('state').at(-1)!.state).toBe('listening')
    expect(r.ofType('timing')[0].card).toBe('timer')
    hf(r, 'thanks'); expect(r.last().input).toBe('{owner}: set a 10 minute timer\nBrixo: Timer set for 10 minutes.\n{owner}: thanks')
  })
  it('"cancel the timer": Timer stopped, and a timer card with 0 seconds', async () => {
    const r = rig()
    hf(r, 'cancel the timer'); await tick()
    expect(r.models).toHaveLength(0)
    expect(r.requested).toEqual(['Timer stopped.'])
    expect(r.ofType('show')[0].card).toEqual({ kind: 'timer', state: 'ok', heading: 'Timer', lines: [], seconds: 0 })
  })
  it('"cancel the ten-minute timer": a stop phrase with a length in it stops, and sets no timer', async () => {
    const r = rig()
    hf(r, 'cancel the ten-minute timer'); await tick()
    expect(r.requested).toEqual(['Timer stopped.'])
    expect(r.ofType('show').map((m) => m.card.seconds)).toEqual([0])
  })
  it('"No. No. Cancel that." just after a timer was set stops it, with no model; the same words with no timer just set go to the model', async () => {
    const r = rig()
    hf(r, 'ten minute timer'); await tick()
    await finishVoices(r, 'Timer set for 10 minutes.'); r.conv.onClient({ type: 'drained', turn: 1 })
    hf(r, 'No. No. Cancel that.'); await tick()
    expect(r.models).toHaveLength(0)
    expect(r.requested).toEqual(['Timer set for 10 minutes.', 'Timer stopped.'])
    expect(r.ofType('show').map((m) => m.card.seconds)).toEqual([600, 0])
    const r2 = rig()
    hf(r2, 'No. No. Cancel that.'); await tick()
    expect(r2.models).toHaveLength(1)
  })
  it.each(['Okay. Cancel that, Dana.', 'Right, cancel that.'])('"%s" just after a timer was set stops it', async (said) => {
    const r = rig()
    hf(r, 'one minute timer'); await tick()
    await finishVoices(r, 'Timer set for 1 minute.'); r.conv.onClient({ type: 'drained', turn: 1 })
    hf(r, said); await tick()
    expect(r.models).toHaveLength(0)
    expect(r.requested).toEqual(['Timer set for 1 minute.', 'Timer stopped.'])
  })
  it('push to talk: a timer request is a normal model turn', async () => {
    const r = rig()
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'set a 10 minute timer')
    expect(r.models).toHaveLength(1); expect(r.requested).toEqual([])
  })
  it('a length outside 5 s to 4 h is a normal model turn', () => {
    const r = rig()
    hf(r, 'set a 3 second timer')
    expect(r.models).toHaveLength(1)
  })
  it.each([['set time up for two minutes', 120], ['two-minute timer', 120], ['timer for 90 seconds', 90], ['set two minutes', 120]])('"%s": a code timer, no model', async (said, secs) => {
    const r = rig()
    hf(r, said); await tick()
    expect(r.models).toHaveLength(0)
    expect(r.ofType('show').map((m) => m.card.seconds)).toEqual([secs])
  })
  it('her own long line about a timer, heard back, is not a timer ask', () => {
    const r = rig()
    hf(r, 'Your two minute timer is already down for twenty forty seven, so that part at least started.')
    expect(r.models).toHaveLength(1); expect(r.ofType('show')).toEqual([])
  })
  it('a bare "two minutes" right after she asked about a timer sets it', async () => {
    const r = rig()
    hf(r, 'midtime out'); r.models[0].h.text('Did you want a timer, or something else?'); r.models[0].h.end(true); await finishVoices(r, 'Did you want a timer, or something else?'); r.conv.onClient({ type: 'drained', turn: 1 })
    hf(r, 'Two minutes.'); await tick()
    expect(r.models).toHaveLength(1)
    expect(r.ofType('show').map((m) => m.card.seconds)).toEqual([120])
  })
  it('a bare "two minutes" with no timer question is a model turn', () => {
    const r = rig()
    hf(r, 'Two minutes.')
    expect(r.models).toHaveLength(1)
  })
  it('alarm ringing: a bare "stop" stops it with no model; without the ring flag "stop" is a model turn', async () => {
    const r = rig()
    r.conv.onClient({ type: 'hold', auto: true, ring: true }); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'Okay stop!'); await tick()
    expect(r.models).toHaveLength(0)
    expect(r.ofType('show').map((m) => m.card.seconds)).toEqual([0])
    const q = rig()
    hf(q, 'stop')
    expect(q.models).toHaveLength(1); expect(q.ofType('show')).toEqual([])
  })
  it('alarm ringing: "Nope. Stop." stops it, and the session ends after "Timer stopped." with no follow-up listening', async () => {
    const r = rig()
    r.conv.onClient({ type: 'hold', auto: true, ring: true }); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'Nope. Stop.'); await tick()
    expect(r.models).toHaveLength(0)
    expect(r.ofType('show').map((m) => m.card.seconds)).toEqual([0])
    await finishVoices(r, 'Timer stopped.'); r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
    expect(r.ofType('ended')).toHaveLength(1)
  })
  it('a timer set by voice (no ring) still waits for a follow-up', async () => {
    const r = rig()
    r.conv.onClient({ type: 'hold', auto: true }); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'Two minute timer.'); await tick()
    await finishVoices(r, 'Timer set for 2 minutes.'); r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
    expect(r.ofType('ended')).toHaveLength(0)
  })
  it('alarm ringing: a real question still goes to the model', () => {
    const r = rig()
    r.conv.onClient({ type: 'hold', auto: true, ring: true }); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'what is the weather tomorrow')
    expect(r.models).toHaveLength(1)
  })
})

describe('desk cooking mode', () => {
  const ing = (item: string, qty: string) => ({ id: item.toLowerCase().replace(/[^a-z0-9]+/g, '-'), item, qty, kcal: 100, proteinG: 5 })
  const R: Recipe = buildRecipe({ title: 'Pesto pasta', ingredients: [ing('basil', '50 g')], slides: [{ text: 'Toast the nuts', timer: { name: 'Nuts', seconds: 180 } }, { text: 'Blend it' }] }, 2)
  const mk = (o: Partial<Cook> = {}): Cook => ({ ...newCook(R, '2026-11-24T10:00:00.000Z', 'c1'), step: 1, reached: 1, started: true, ...o })
  const ringing = () => ({ name: 'Nuts', endsAt: Date.now() - 1000, seconds: 180, slide: 1 })
  type Dep = NonNullable<TalkDeps['cook']>
  const store = (c: Cook | null = mk(), extra: Partial<Dep> = {}) => {
    const s = { c, w: null as WaitingCook | null, sets: [] as (Cook | WaitingCook | null)[], writes: [] as [string, number][], recipe: R as Recipe | null }
    const dep: Dep = { get: () => s.c, state: () => s.c ?? s.w, set: (v) => { s.sets.push(v); if (v && v.stage === 'waiting') s.w = v as WaitingCook; else { s.c = v as Cook | null; s.w = null } }, write: async (d, n) => { s.writes.push([d, n]); return s.recipe }, ...extra }
    return { s, dep }
  }
  const say = (r: Rig, said: string, ring = false) => { r.conv.onClient({ type: 'hold', auto: true, ...(ring ? { ring: true } : {}) }); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', said) }
  const recipeCards = (r: Rig) => r.ofType('show').filter((m) => m.card.kind === 'recipe').map((m) => m.card.data as ((Cook | WaitingCook) & { now: number }) | null)
  const settle = async (r: Rig, line: string, turn = 1) => { await tick(); await finishVoices(r, line); r.conv.onClient({ type: 'drained', turn }); await tick() }

  it('"next step" while cooking: no model, the card moves on and the step is read', async () => {
    const { s, dep } = store(); const r = rig({ cook: dep })
    say(r, 'Next step.'); await tick()
    expect(r.models).toHaveLength(0)
    expect(s.c!.step).toBe(2); expect(s.c!.reached).toBe(2); expect(recipeCards(r).map((c) => c!.stage === 'waiting' ? -1 : c!.step)).toEqual([2])
    expect(recipeCards(r)[0]!.now).toBeGreaterThan(0)
    expect(r.requested).toEqual(['Nuts timer not started. Step 2 of 2. Blend it'])
  })
  it('Robin 11-25: "Next. Next." and a misheard "Swaz next." move the card on, never Spotify or the model; "Up next" stays a TV line', async () => {
    const { s, dep } = store(); const r = rig({ cook: dep })
    say(r, 'Next. Next.'); await tick()
    expect(r.models).toHaveLength(0); expect(s.c!.step).toBe(2)
    const b = store(); const q = rig({ cook: b.dep })
    say(q, 'Swaz next.'); await tick()
    expect(q.models).toHaveLength(0); expect(b.s.c!.step).toBe(2)
    const u = store(); const t = rig({ cook: u.dep })
    say(t, 'Up next.'); await tick()
    expect(u.s.c!.step).toBe(1)
    const f = store(); const o = rig({ cook: f.dep }) // review 11-25: open listening (the follow-up after a reply) never takes "<word> next"
    say(o, 'next'); await settle(o, 'Nuts timer not started. Step 2 of 2. Blend it')
    say(o, 'The next.'); await tick()
    expect(f.s.c!.step).toBe(2); expect(o.ofType('ended').map((m) => m.reason)).toEqual(['cook-ignore'])
  })
  it('open listening while cooking: a TV line after a reply is ignored and the session ends silently (no food check wired)', async () => {
    const { dep } = store(); const r = rig({ cook: dep })
    say(r, 'next'); await settle(r, 'Nuts timer not started. Step 2 of 2. Blend it')
    say(r, 'And now over to Carol for the weather'); await tick()
    expect(r.models).toHaveLength(0); expect(r.requested).toEqual(['Nuts timer not started. Step 2 of 2. Blend it'])
    expect(r.ofType('ended').map((m) => m.reason)).toEqual(['cook-ignore'])
  })
  it('the same line said with the wake word while cooking is a normal turn', () => {
    const r = rig({ cook: store().dep })
    say(r, 'what is the weather tomorrow')
    expect(r.models).toHaveLength(1)
  })
  it('after a step is read the follow-up wait is 20 s, not 6 s', async () => {
    const r = rig({ cook: store(mk({ step: 2, reached: 2 })).dep })
    say(r, 'repeat'); await settle(r, 'Step 2 of 2. Blend it')
    r.conv.onClient({ type: 'hold', auto: true }); r.advance(7000)
    expect(r.ofType('ended')).toHaveLength(0)
    r.advance(14_000)
    expect(r.ofType('ended')).toHaveLength(1)
  })

  // ---- timers ----
  it('"start the timer" starts the slide timer in Hub: no phone timer card, the chip is on the recipe card', async () => {
    const { s, dep } = store(); const r = rig({ cook: dep })
    say(r, 'Start the timer'); await tick()
    expect(r.ofType('show').filter((m) => m.card.kind === 'timer')).toEqual([])
    expect(r.requested).toEqual(['Nuts timer set for 3 minutes.'])
    expect(s.c!.timers).toHaveLength(1); expect((recipeCards(r).at(-1) as Cook).timers.map((t) => t.name)).toEqual(['Nuts'])
  })
  it('"ten minute timer" while cooking adds its own chip and sends no timer card', async () => {
    const { s, dep } = store(); const r = rig({ cook: dep })
    say(r, 'Ten minute timer'); await tick()
    expect(r.ofType('show').filter((m) => m.card.kind === 'timer')).toEqual([])
    expect(s.c!.timers.map((t) => t.name)).toEqual(['10 min'])
  })
  it('a cook timer ended: "okay stop" stops it, speaks its name, and the session stays open', async () => {
    const { s, dep } = store(mk({ timers: [ringing()] })); const r = rig({ cook: dep })
    say(r, 'Okay stop!'); await tick()
    expect(s.c!.timers[0].stoppedAt).toBeGreaterThan(0); expect(r.requested).toEqual(['Nuts stopped.'])
    await finishVoices(r, 'Nuts stopped.'); r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
    expect(r.ofType('ended')).toHaveLength(0); expect(r.models).toHaveLength(0)
  })
  it('a bare "stop" right after a reply, with a cook timer ringing, stops the timer and does not end the session', async () => {
    const { s, dep } = store(mk({ step: 2, reached: 2 })); const r = rig({ cook: dep })
    say(r, 'repeat'); await settle(r, 'Step 2 of 2. Blend it')
    s.c = { ...s.c!, timers: [ringing()] }
    say(r, 'stop'); await tick()
    expect(r.requested.at(-1)).toBe('Nuts stopped.'); expect(r.ofType('ended')).toHaveLength(0)
  })
  it('"next" while a cook timer rings stops the first ringing timer, then reads the step', async () => {
    const { s, dep } = store(mk({ timers: [ringing()] })); const r = rig({ cook: dep })
    say(r, 'next'); await tick()
    expect(s.c!.timers[0].stoppedAt).toBeGreaterThan(0); expect(s.c!.step).toBe(2); expect(r.requested).toEqual(['Step 2 of 2. Blend it'])
  })
  it('"pause the timer" while one timer rings leaves the ringing one alone and pauses the running one', async () => {
    const eggs = { name: 'Eggs', endsAt: Date.now() + 120_000, seconds: 180, slide: null }
    const { s, dep } = store(mk({ timers: [ringing(), eggs] })); const r = rig({ cook: dep })
    say(r, 'pause the timer'); await tick()
    expect(r.models).toHaveLength(0)
    expect(s.c!.timers[0].stoppedAt).toBeUndefined(); expect(s.c!.timers[1].pausedLeft).toBeGreaterThan(0)
    expect(r.requested[0]).toMatch(/^Eggs paused, (2 minutes|1 minute \d+ seconds) left\.$/)
  })
  it('the phone alarm rings (no cook timers): "next one" stops it, then reads the step; a non-cooking line is ignored', async () => {
    const r = rig({ cook: store().dep })
    say(r, 'next one', true); await tick()
    expect(r.ofType('show').map((m) => m.card.kind === 'timer' ? m.card.seconds : 'recipe')).toEqual([0, 'recipe'])
    expect(r.requested).toEqual(['Nuts timer not started. Step 2 of 2. Blend it'])
    const q = rig({ cook: store().dep })
    say(q, 'what a lovely day it is out there', true); await tick()
    expect(q.models).toHaveLength(0); expect(q.ofType('ended').map((m) => m.reason)).toEqual(['cook-ignore'])
  })
  it('"stop" to the phone alarm while cooking keeps listening (he may say next)', async () => {
    const r = rig({ cook: store().dep })
    say(r, 'Okay stop!', true); await tick()
    await finishVoices(r, 'Timer stopped.'); r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
    expect(r.ofType('ended')).toHaveLength(0)
  })
  it('with no cook timers, "stop the timer" still sends the seconds 0 card (the phone own timer)', async () => {
    const r = rig({ cook: store().dep })
    say(r, 'Stop the timer'); await tick()
    expect(r.ofType('show').filter((m) => m.card.kind === 'timer').map((m) => m.card.seconds)).toEqual([0])
  })

  // ---- done cooking, split, log ----
  it('"stop cooking" opens the split screen; a v1 row just ends', async () => {
    const { s, dep } = store(); const r = rig({ cook: dep })
    say(r, 'Stop cooking'); await tick()
    expect(s.c!.stage).toBe('split'); expect(recipeCards(r).at(-1)!.stage).toBe('split')
    expect(r.requested).toEqual(["Done. Equal split, or say I had more. Say log it when it's right."])
    const v = store(mk({ v1: true })); const q = rig({ cook: v.dep })
    say(q, 'Stop cooking'); await tick()
    expect(v.s.c).toBeNull(); expect(recipeCards(q)).toEqual([null]); expect(q.requested).toEqual(['Cooking done. Enjoy it.'])
  })
  it('on the split screen: "I had more" gives 60 40; "log it" runs finish once and speaks its line; "skip" clears', async () => {
    const { s, dep } = store(mk({ stage: 'split' }), { finish: vi.fn(() => ({ line: 'Logged 59 kilocalories.', cook: mk({ stage: 'logged' }) })) }); const r = rig({ cook: dep })
    say(r, 'I had more'); await tick()
    expect(s.c!.split).toBe(0.6); expect(r.requested).toEqual(['60 40.'])
    await finishVoices(r, '60 40.'); r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
    say(r, 'log it'); await tick()
    expect(dep.finish).toHaveBeenCalledTimes(1); expect(r.requested.at(-1)).toBe('Logged 59 kilocalories.')
    const k = store(mk({ stage: 'split' })); const q = rig({ cook: k.dep })
    say(q, 'skip'); await tick()
    expect(k.s.c).toBeNull(); expect(q.requested).toEqual(['Okay, nothing logged.'])
    const n = store(mk({ stage: 'split' })); const z = rig({ cook: n.dep })
    say(z, 'log it'); await tick()
    expect(z.requested).toEqual(["I can't log from here."])
  })
  it('"log it" said mid-cook is not a cooking phrase: it goes to the normal path', () => {
    const r = rig({ cook: store().dep })
    say(r, 'log it')
    expect(r.models).toHaveLength(1)
  })
  it('the logged screen: "close" closes it, anything else is not cooking', async () => {
    const { s, dep } = store(mk({ stage: 'logged' })); const r = rig({ cook: dep })
    say(r, 'next'); expect(r.models).toHaveLength(1)
    const q = rig({ cook: dep })
    say(q, 'close'); await tick()
    expect(s.c).toBeNull(); expect(q.requested).toEqual(['Closed.'])
  })
  it('the logged screen: "Brixo, close the recipe" closes it', async () => {
    const { s, dep } = store(mk({ stage: 'logged' })); const r = rig({ cook: dep })
    say(r, 'Hey Brixo, close the recipe'); await tick()
    expect(s.c).toBeNull(); expect(r.requested).toEqual(['Closed.'])
  })

  // ---- the recipe ask and the people question ----
  const ASK = 'How do you make the perfect pesto pasta sauce?'
  const DISH = 'the perfect pesto pasta sauce'
  it('a recipe ask asks "How many people?" and starts the write for two at once', async () => {
    const { s, dep } = store(null); const r = rig({ cook: dep })
    say(r, ASK); await tick()
    expect(r.models).toHaveLength(0); expect(s.writes).toEqual([[DISH, 2]]); expect(r.requested).toEqual(['How many people?'])
    expect(recipeCards(r).at(-1)).toMatchObject({ stage: 'waiting', dish: DISH, people: null })
  })
  it('Robin 12-04: "Cooking mode." asks the dish; his long answer starts the recipe with its details kept', async () => {
    const { s, dep } = store(null); const r = rig({ cook: dep })
    say(r, 'Cooking mode.'); await settle(r, 'What are you cooking?')
    expect(r.models).toHaveLength(0); expect(s.writes).toEqual([])
    say(r, "I'm gonna be making carbonara, tagliatelle, and with a little bit of cream, but other than that, it's gonna be like the normal Italian way."); await tick()
    expect(r.models).toHaveLength(0); expect(r.requested).toEqual(['What are you cooking?', 'How many people?'])
    expect(s.writes).toEqual([["carbonara, tagliatelle, and with a little bit of cream, but other than that, it's gonna be like the normal Italian way", 2]])
  })
  it('a part request clears the question about what he is cooking', async () => {
    const { s, dep } = store(null); const r = rig({ cook: dep })
    say(r, 'Cooking mode.'); await settle(r, 'What are you cooking?')
    say(r, 'Hey Brixo, make a part for this.'); await tick()
    expect(r.acts).toHaveLength(1)
    await finishVoices(r, 'On it.')
    r.acts[0].done('Opening the session.'); await tick()
    await finishVoices(r, ...r.requested.slice(2))
    r.conv.onClient({ type: 'drained', turn: 2 }); await tick()
    say(r, 'The blue clip with two screws.'); await tick()
    expect(s.writes).toEqual([])
    expect(r.models).toHaveLength(1)
  })
  it('the dish answer is taken once: a line that is no dish goes to the model, and the next one is not a dish', async () => {
    const { s, dep } = store(null); const r = rig({ cook: dep })
    say(r, "Let's cook."); await settle(r, 'What are you cooking?')
    say(r, 'Never mind.'); await tick()
    expect(r.models).toHaveLength(1); expect(s.writes).toEqual([])
  })
  it('after "What are you cooking?", a wake-word line or a command is never the dish (review r1)', async () => {
    for (const line of ['Brixo, what time is it?', 'Set a timer for five minutes', 'Cancel.']) {
      const { s, dep } = store(null); const r = rig({ cook: dep })
      say(r, 'Cooking mode.'); await settle(r, 'What are you cooking?')
      say(r, line); await tick()
      expect(s.writes, line).toEqual([])
    }
  })
  it('"two" reuses that write: one write in total, the card goes up, the line says it is there', async () => {
    const { s, dep } = store(null); const r = rig({ cook: dep })
    say(r, ASK); await settle(r, 'How many people?')
    say(r, 'two'); await settle(r, 'Calories each? Say a number, or skip.', 2)
    say(r, 'skip'); await tick(); await tick()
    expect(s.writes).toEqual([[DISH, 2]]); expect(s.c).toMatchObject({ v: 2, stage: 'cook', step: 0 }); expect(s.c!.recipe.title).toBe('Pesto pasta')
    expect(recipeCards(r).at(-1)).toMatchObject({ stage: 'cook' }); expect(r.requested[2]).toBe('No calorie target. Carrying on.')
  })
  it('"four" makes a second write with 4; "for two" in the ask asks nothing', async () => {
    const { s, dep } = store(null); const r = rig({ cook: dep })
    say(r, ASK); await settle(r, 'How many people?')
    say(r, 'four'); await settle(r, 'Calories each? Say a number, or skip.', 2)
    say(r, 'skip'); await tick(); await tick()
    expect(s.writes).toEqual([[DISH, 2], [DISH, 4]])
    const k = store(null); const q = rig({ cook: k.dep })
    say(q, 'How do you make chicken curry for two'); await settle(q, 'Calories each? Say a number, or skip.', 1)
    say(q, 'no'); await tick(); await tick()
    expect(k.s.writes).toEqual([['chicken curry', 2]]); expect(q.requested[1]).toBe('No calorie target. Carrying on.')
  })
  it('an unparseable answer re-asks once, then makes it for two', async () => {
    const { s, dep } = store(null); const r = rig({ cook: dep })
    say(r, ASK); await settle(r, 'How many people?')
    say(r, 'what'); await tick(); expect(r.requested.at(-1)).toBe('How many people? Say a number.')
    await finishVoices(r, 'How many people? Say a number.'); r.conv.onClient({ type: 'drained', turn: 2 }); await tick()
    say(r, 'banana'); await settle(r, "I'll make it for two. Calories each? Say a number, or skip.", 3)
    say(r, 'skip'); await tick(); await tick()
    expect(s.writes).toEqual([[DISH, 2]]); expect(r.requested).toContain("I'll make it for two. Calories each? Say a number, or skip."); expect(s.c).toMatchObject({ stage: 'cook' })
  })
  it('an answer that starts with the wake word drops the question and is a normal turn', async () => {
    const { s, dep } = store(null); const r = rig({ cook: dep })
    say(r, ASK); await settle(r, 'How many people?')
    say(r, 'hey Jarvis what is the weather'); await tick()
    expect(r.models).toHaveLength(1); expect(s.c).toBeNull(); expect(s.sets.at(-1)).toBeNull()
  })
  it('"Brixo" first drops the people question too, and is a normal turn', async () => {
    const { s, dep } = store(null); const r = rig({ cook: dep })
    say(r, ASK); await settle(r, 'How many people?')
    say(r, 'hey Brixo what is the weather'); await tick()
    expect(r.models).toHaveLength(1); expect(s.c).toBeNull(); expect(s.sets.at(-1)).toBeNull()
  })
  it('the 20 s hold applies after the question', async () => {
    const r = rig({ cook: store(null).dep })
    say(r, ASK); await settle(r, 'How many people?')
    r.conv.onClient({ type: 'hold', auto: true }); r.advance(7000)
    expect(r.ofType('ended')).toHaveLength(0)
    r.advance(14_000)
    expect(r.ofType('ended')).toHaveLength(1)
  })
  it('the session ends before he answers: the question is lost and the waiting card clears', async () => {
    const { s, dep } = store(null); const r = rig({ cook: dep })
    say(r, ASK); await settle(r, 'How many people?')
    r.conv.end('time')
    expect(s.sets.at(-1)).toBeNull(); expect(s.c).toBeNull()
  })
  it('Robin 12-17: "bring up the recipe we talked about" -> the model writes MEANT let\'s cook <dish>, and the recipe code starts it', async () => {
    const { s, dep } = store(null); const r = rig({ cook: dep })
    say(r, 'Bring up the recipe I was just talking about'); await tick()
    expect(r.models).toHaveLength(1)
    r.last().h.text("[happy] MEANT let's cook chicken and mushroom udon in creamy miso broth"); r.last().h.end(true); await tick(); await tick()
    expect(r.log).toContainEqual({ meant: "let's cook chicken and mushroom udon in creamy miso broth", heard: 'Bring up the recipe I was just talking about' })
    expect(s.writes).toEqual([['chicken and mushroom udon in creamy miso broth', 2]])
    expect(r.models).toHaveLength(1) // the recipe path, not a second model turn
  })
  it('a recipe ask while a cook is active writes nothing', async () => {
    const { s, dep } = store(); const r = rig({ cook: dep })
    say(r, ASK); await tick()
    expect(s.writes).toEqual([]); expect(r.models).toHaveLength(1)
  })
  it('the session ends while the recipe is written: nothing is saved and no cook card goes up', async () => {
    const { s, dep } = store(null); let done!: (r: Recipe) => void
    const r = rig({ cook: { ...dep, write: () => new Promise<Recipe | null>((res) => { done = res }) } })
    say(r, 'How do you make pesto for two?'); await tick()
    r.conv.end('time'); done(R); await tick(); await tick()
    expect(s.c).toBeNull(); expect(s.sets.filter((x) => x && x.stage !== 'waiting')).toEqual([]); expect(recipeCards(r).filter((c) => c && c.stage === 'cook')).toEqual([])
  })
  it('a recipe the model got wrong: a spoken apology, no cook card, the waiting card clears', async () => {
    const { s, dep } = store(null); s.recipe = null; const r = rig({ cook: dep })
    say(r, 'recipe for banana bread for two'); await settle(r, 'Calories each? Say a number, or skip.', 1)
    say(r, 'skip'); await tick(); await finishVoices(r, 'No calorie target. Carrying on.'); await tick()
    expect(s.c).toBeNull(); expect(recipeCards(r).at(-1)).toBeNull()
    expect(r.requested.join(' ')).toMatch(/couldn't put that recipe together/)
  })
  it('a recipe lands: started runs once with the cook (research starts)', async () => {
    const started = vi.fn(); const { dep } = store(null, { started }); const r = rig({ cook: dep })
    say(r, 'How do you make pesto for two?'); await settle(r, 'Calories each? Say a number, or skip.', 1)
    say(r, 'skip'); await tick(); await tick()
    expect(started).toHaveBeenCalledTimes(1); expect(started.mock.calls[0][0]).toMatchObject({ v: 2, researched: 'pending' })
  })
  it('no recipe saved: "next" is a normal turn', () => {
    const r = rig({ cook: store(null).dep })
    say(r, 'next')
    expect(r.models).toHaveLength(1)
  })

  // ---- the food check: open-mic lines that are no fixed phrase ----
  const afterReply = async (r: Rig) => { say(r, 'repeat'); await settle(r, 'Step 2 of 2. Blend it') }
  const gate = (food: boolean, ask = vi.fn(async () => ({ line: 'Use butter.', cook: null as Cook | null, changed: false }))) => ({ food: vi.fn(async () => food), ask })
  it('open line, food false: cook-ignore, no model, no ask', async () => {
    const g = gate(false); const r = rig({ cook: store(mk({ step: 2, reached: 2 }), g).dep })
    await afterReply(r)
    say(r, 'And now over to Carol for the weather'); await tick(); await tick()
    expect(g.food).toHaveBeenCalledTimes(1); expect(g.ask).not.toHaveBeenCalled(); expect(r.models).toHaveLength(0)
    expect(r.ofType('ended').map((m) => m.reason)).toEqual(['cook-ignore'])
  })
  it('open line, food true: ask is called once and its line is spoken; the card goes up when it changed the recipe', async () => {
    const changed = mk({ step: 2, reached: 2 })
    const g = gate(true, vi.fn(async () => ({ line: 'Added a sauce.', cook: changed, changed: true })))
    const r = rig({ cook: store(mk({ step: 2, reached: 2 }), g).dep })
    await afterReply(r)
    say(r, 'can I add a sauce to this'); await tick(); await tick()
    expect(g.ask).toHaveBeenCalledTimes(1); expect(g.ask).toHaveBeenCalledWith('can I add a sauce to this')
    expect(r.requested).toContain('Added a sauce.'); expect(r.models).toHaveLength(0); expect(recipeCards(r).length).toBeGreaterThan(1)
  })
  it('wake-word line, food false: one normal model turn', async () => {
    const g = gate(false); const r = rig({ cook: store(mk(), g).dep })
    say(r, 'what is the weather tomorrow'); await tick(); await tick()
    expect(g.food).toHaveBeenCalledTimes(1); expect(g.ask).not.toHaveBeenCalled(); expect(r.models).toHaveLength(1)
  })
  it('MEANT during a cook, food false each time: the second MEANT acts, it never loops (review r2)', async () => {
    const g = gate(false); const r = rig({ cook: store(mk(), g).dep })
    say(r, 'Bring up the recipe I was just talking about'); await tick(); await tick()
    r.last().h.text("[happy] MEANT let's cook chicken udon"); r.last().h.end(true); await tick(); await tick(); await tick()
    r.last().h.text("[happy] MEANT let's cook chicken udon"); r.last().h.end(true); await tick(); await tick(); await tick()
    expect(r.models).toHaveLength(2)
    expect(r.acts).toHaveLength(1)
  })
  it('a whole-line card ask ("No. Show me my tasks.") skips the food check and takes the normal path (Robin 11-25)', async () => {
    const g = gate(true); const r = rig({ cook: store(mk(), g).dep })
    say(r, 'No. Show me my tasks.'); await tick(); await tick()
    expect(g.food).not.toHaveBeenCalled(); expect(g.ask).not.toHaveBeenCalled(); expect(r.models).toHaveLength(1)
  })
  it('a fixed phrase never calls the food check', async () => {
    const g = gate(true); const r = rig({ cook: store(mk(), g).dep })
    say(r, 'next'); await tick()
    expect(g.food).not.toHaveBeenCalled()
  })
  it('the food check throwing is "not food"', async () => {
    const g = { food: vi.fn(async () => { throw new Error('x') }), ask: vi.fn() }; const r = rig({ cook: store(mk({ step: 2, reached: 2 }), g as unknown as Partial<Dep>).dep })
    await afterReply(r)
    say(r, 'something on the telly'); await tick(); await tick()
    expect(g.ask).not.toHaveBeenCalled(); expect(r.ofType('ended').map((m) => m.reason)).toEqual(['cook-ignore'])
  })
  // ---- label read: "what's this" while a recipe is up ----
  const LOOK_LINE = "Hold it up to the front camera, I'll look in 3, 2, 1."
  const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)])
  const lineSaid = async (r: Rig) => { r.voices.get(LOOK_LINE)!.push(48000); r.voices.get(LOOK_LINE)!.end(); await tick() }
  const withLook = (st: ReturnType<typeof store>, line = 'Basil. The recipe needs 50 g. Ticked.', ticked: number | null = 0) => { const jpegs: Buffer[] = []; return { jpegs, dep: { ...st.dep, look: async (j: Buffer) => { jpegs.push(j); if (ticked !== null) st.s.c = { ...st.s.c!, got: [ticked] }; return { line, cook: st.s.c, ticked } } } satisfies TalkDeps['cook'] } }
  const afterNext = async (r: Rig) => { say(r, 'next'); await tick(); await finishVoices(r, 'Nuts timer not started. Step 2 of 2. Blend it'); r.conv.onClient({ type: 'drained', turn: 1 }); await tick() }
  const photoFlow = async (r: Rig, turn: number) => { await tick(); await lineSaid(r); r.conv.onClient({ type: 'photo', turn, jpegBase64: JPEG.toString('base64') }); await tick(); await tick() }

  it('open listening: "what\'s this" needs no wake word; the pack is read against the recipe and ticked, and the food-log look is never called', async () => {
    const st = store(); const L = withLook(st); const look = vi.fn(async () => 'logged'); const prepare = vi.fn(async () => ({ opener: '', instant: null }))
    const r = rig({ cook: L.dep, look, prepare })
    await afterNext(r)
    say(r, "What's this?"); await tick()
    expect(r.models).toHaveLength(0); expect(r.ofType('ended')).toEqual([]); expect(r.requested.at(-1)).toBe(LOOK_LINE)
    await lineSaid(r)
    expect(r.ofType('look')).toEqual([{ type: 'look', turn: 2 }])
    r.conv.onClient({ type: 'photo', turn: 2, jpegBase64: JPEG.toString('base64') }); await tick(); await tick()
    expect(L.jpegs).toEqual([JPEG]); expect(look).not.toHaveBeenCalled(); expect(prepare).not.toHaveBeenCalled()
    expect(r.requested.at(-1)).toBe('Basil. The recipe needs 50 grams. Ticked.')
    expect((recipeCards(r).at(-1) as Cook).got).toEqual([0]); expect(r.log).toContainEqual({ cook: 'look', ticked: 0 })
  })
  it('after the wake word while cooking, any look ask reads the pack, never the food log', async () => {
    const L = withLook(store()); const look = vi.fn(async () => 'logged'); const r = rig({ cook: L.dep, look })
    say(r, "what's this pack?"); await photoFlow(r, 1)
    expect(L.jpegs).toHaveLength(1); expect(look).not.toHaveBeenCalled()
  })
  it('open listening: a line that only contains "what\'s this" is still ignored', async () => {
    const L = withLook(store()); const r = rig({ cook: L.dep })
    await afterNext(r)
    say(r, "What's this nonsense on the telly"); await tick()
    expect(r.ofType('ended').map((m) => m.reason)).toEqual(['cook-ignore']); expect(r.ofType('look')).toEqual([]); expect(L.jpegs).toEqual([])
  })
  it('a line that names the laptop never takes a photo, cooking or not', async () => {
    for (const cook of [withLook(store()), withLook(store(null))]) {
      const look = vi.fn(async () => 'logged'); const r = rig({ cook: cook.dep, look })
      say(r, "what's this error on my laptop"); await tick(); await tick()
      expect(r.requested).not.toContain(LOOK_LINE)
      expect(r.ofType('look')).toEqual([]); expect(look).not.toHaveBeenCalled(); expect(cook.jpegs).toEqual([])
      expect(r.models).toHaveLength(1) // it goes on as a normal turn
    }
  })
  it('no recipe saved: "what\'s this" keeps the food-log look path', async () => {
    const L = withLook(store(null)); const look = vi.fn(async () => 'A mug.'); const r = rig({ cook: L.dep, look })
    say(r, "what's this?"); await photoFlow(r, 1)
    expect(look).toHaveBeenCalledTimes(1); expect(L.jpegs).toEqual([])
  })
  it('no photo in time: she says so and nothing is read', async () => {
    const L = withLook(store()); const r = rig({ cook: L.dep })
    say(r, 'look at this'); await tick(); await lineSaid(r); r.advance(1000 + 6000); await tick()
    expect(r.requested.at(-1)).toBe("I couldn't see anything."); expect(L.jpegs).toEqual([])
  })
  it('the label read throwing says it did not work and the session goes on', async () => {
    const r = rig({ cook: { ...store().dep, look: async () => { throw new Error('x') } } })
    say(r, "what's this pack?"); await photoFlow(r, 1)
    expect(r.requested.at(-1)).toBe("That didn't work."); expect(r.ofType('ended')).toEqual([])
  })
  it('not in the recipe: the line is spoken and nothing is ticked', async () => {
    const st = store(); const L = withLook(st, 'A black mug. Not in the recipe.', null); const r = rig({ cook: L.dep })
    say(r, "what's this pack?"); await photoFlow(r, 1)
    expect(r.requested.at(-1)).toBe('A black mug. Not in the recipe.'); expect(st.s.c!.got).toEqual([])
  })
  it('a ringing step timer: "what\'s this" stops the alarm first', async () => {
    const L = withLook(store()); const r = rig({ cook: L.dep })
    say(r, "what's this", true); await tick()
    expect(r.ofType('show')[0].card).toMatchObject({ kind: 'timer', seconds: 0 }); expect(r.requested).toEqual([LOOK_LINE])
  })

  // ---- v3: calories, missing items, used up ----
  describe('cooking v3', () => {
    const CALQ = 'Calories each? Say a number, or skip.'
    const V3: Recipe = buildRecipe({ title: 'Chicken curry', ingredients: CURRY.ingredients.map((i) => ({ ...i })), slides: [{ text: 'Fry {chicken} with {onion} in {oil}' }, { text: 'Add {rice} and 300 ml water' }, { text: 'Stir in {potato}' }] }, 2)
    const v3cook = (o: Partial<Cook> = {}): Cook => ({ ...newCook(V3, '2026-11-25T12:00:00.000Z', 'v3'), ...o })
    const allBut = (ids: string[]) => V3.ingredients.flatMap((i, n) => (ids.includes(i.id) ? [] : [n]))
    const kitchen = (rows: string[]) => { const removed: string[] = [], added: string[] = []; return { removed, added, dep: { list: () => rows, remove: (i: string) => void removed.push(i), add: (i: string) => void added.push(i) } } }
    const missingDeps = (o: { ask?: string | null; adapt?: Adapted | null } = {}) => ({ missingAsk: vi.fn(async (_c: Cook, _ids: string[]) => (o.ask === undefined ? 'No chicken? Tofu, or leave it out?' : o.ask)), missingAdapt: vi.fn(async (_c: Cook, _ids: string[], _a: string) => (o.adapt === undefined ? null : o.adapt)) })

    it('a recipe ask: people, then calories, then the recipe is scaled in code', async () => {
      const { s, dep } = store(null); s.recipe = V3; const r = rig({ cook: dep })
      say(r, 'How do you make a curry for two'); await settle(r, CALQ, 1)
      expect(recipeCards(r).at(-1)).toMatchObject({ stage: 'waiting', people: 2, asking: 'kcal' })
      say(r, 'Five hundred'); await tick(); await tick()
      expect(s.c!.target).toBe(500); const each = s.c!.recipe.totals.kcal / 2; expect(each).toBeGreaterThanOrEqual(475); expect(each).toBeLessThanOrEqual(525)
      expect(r.requested[1]).toBe('Let me find a good one.')
      expect(JSON.stringify(recipeCards(r).at(-1))).not.toMatch(/\{chicken|\{rice/) // the face never sees a token
    })
    it('"skip" and two misses give no target; the ready line still says kcal each', async () => {
      const a = store(null); a.s.recipe = V3; const r = rig({ cook: a.dep })
      say(r, 'How do you make a curry for two'); await settle(r, CALQ, 1)
      say(r, 'skip'); await tick(); await tick()
      expect(a.s.c!.target).toBeUndefined(); expect(r.requested[1]).toBe('No calorie target. Carrying on.')
      const b = store(null); b.s.recipe = V3; const q = rig({ cook: b.dep })
      say(q, 'How do you make a curry for two'); await settle(q, CALQ, 1)
      say(q, 'banana'); await tick(); expect(q.requested.at(-1)).toBe('Calories each? Say a number like 500, or skip.')
      await finishVoices(q, 'Calories each? Say a number like 500, or skip.'); q.conv.onClient({ type: 'drained', turn: 2 }); await tick()
      say(q, 'what'); await tick(); await tick()
      expect(b.s.c!.target).toBeUndefined(); expect(q.requested).toContain('No calorie target. Carrying on.')
    })
    it('TV guard: a wake-word line drops the calorie question; a later bare number does nothing', async () => {
      const { s, dep } = store(null); s.recipe = V3; const r = rig({ cook: dep })
      say(r, 'How do you make a curry for two'); await settle(r, CALQ, 1)
      say(r, 'Hey Jarvis, what time is it'); await tick()
      expect(r.models).toHaveLength(1); expect(s.c).toBeNull()
      await settle(r, 'x', 2).catch(() => {})
      say(r, 'five hundred'); await tick(); await tick()
      expect(s.c).toBeNull(); expect(s.writes.length).toBe(1)
    })
    it('"Brixo" first drops the calorie question too', async () => {
      const { s, dep } = store(null); s.recipe = V3; const r = rig({ cook: dep })
      say(r, 'How do you make a curry for two'); await settle(r, CALQ, 1)
      say(r, 'Hey Brixo, what time is it'); await tick()
      expect(r.models).toHaveLength(1); expect(s.c).toBeNull()
    })
    it('the calorie question expires after 30 s: no target, the recipe is made', async () => {
      const { s, dep } = store(null); s.recipe = V3; const r = rig({ cook: dep })
      say(r, 'How do you make a curry for two'); await settle(r, CALQ, 1)
      r.conv.onClient({ type: 'hold', auto: true }); r.advance(29_000); await tick(); expect(s.c).toBeNull()
      r.advance(2000); await tick(); await tick()
      expect(s.c).toMatchObject({ stage: 'cook' }); expect(s.c!.target).toBeUndefined(); expect(r.requested).toContain('No calorie target. Carrying on.')
    })
    it('held: the calories expiry is not a Robin line', async () => {
      const recorded: [string, string][] = []
      const { s, dep } = store(null); s.recipe = V3; const r = rig({ cook: dep, record: (who, text) => { recorded.push([who, text]) } })
      say(r, 'How do you make a curry for two'); await settle(r, CALQ, 1)
      const james = () => (r.conv as unknown as { history: string[] }).history.filter((l) => /Robin/.test(l)).length
      const before = james(), saidBefore = recorded.filter(([w]) => w === 'james').length
      r.conv.onClient({ type: 'hold', auto: true }); r.advance(31_000); await tick(); await tick()
      expect(s.c).toMatchObject({ stage: 'cook' }); expect(james()).toBe(before); expect(recorded.filter(([w]) => w === 'james').length).toBe(saidBefore)
    })
    it('next on Get out with items unticked: the model asks, the question is stored for the face', async () => {
      const m = missingDeps(); const { s, dep } = store(v3cook({ got: allBut(['chicken']) }), m); const r = rig({ cook: dep })
      say(r, 'next'); await tick(); await tick()
      expect(m.missingAsk).toHaveBeenCalledTimes(1); expect(m.missingAsk.mock.calls[0][1]).toEqual(['chicken'])
      expect(s.c!.missing).toMatchObject({ ids: ['chicken'], line: 'No chicken? Tofu, or leave it out?' }); expect(s.c!.step).toBe(0)
      expect(r.requested.at(-1)).toBe('No chicken? Tofu, or leave it out?')
    })
    it('"I\'ve got it" ticks the item, moves to step 1, and never calls the adapt model', async () => {
      const m = missingDeps(); const { s, dep } = store(v3cook({ got: allBut(['chicken']) }), m); const r = rig({ cook: dep })
      say(r, 'next'); await tick(); await tick(); await finishVoices(r, 'One sec.', 'No chicken? Tofu, or leave it out?').catch(() => {})
      say(r, "I've got it"); await tick(); await tick()
      expect(m.missingAdapt).not.toHaveBeenCalled(); expect(s.c!.step).toBe(1); expect(s.c!.missing).toBeUndefined(); expect(s.c!.got).toContain(V3.ingredients.findIndex((i) => i.id === 'chicken'))
    })
    it('"leave it out" goes to the adapt model; the kitchen row for the dropped item comes off and is said', async () => {
      const k = kitchen(['chicken thighs', 'rice'])
      const next = v3cook({ step: 1, reached: 1, started: true, recipe: { ...V3, ingredients: V3.ingredients.filter((i) => i.id !== 'chicken') } })
      const m = missingDeps({ adapt: { cook: next, line: 'Left out the chicken.', have: ['tofu'], cannot: null } })
      const { s, dep } = store(v3cook({ got: allBut(['chicken']) }), { ...m, kitchen: k.dep }); const r = rig({ cook: dep })
      say(r, 'next'); await tick(); await tick(); await finishVoices(r, 'One sec.', 'No chicken? Tofu, or leave it out?').catch(() => {})
      say(r, 'leave it out'); await tick(); await tick()
      expect(m.missingAdapt).toHaveBeenCalledTimes(1); expect(m.missingAdapt.mock.calls[0][2]).toBe('leave it out')
      expect(k.removed).toEqual(['chicken thighs']); expect(k.added).toEqual(['tofu'])
      expect(r.requested.join(' ')).toContain('Taken the chicken thighs off your kitchen list.'); expect(r.requested.join(' ')).toContain('Added the tofu to your kitchen list.')
      expect(s.c!.step).toBe(1)
    })
    it('an adapt failure says it and carries on as written', async () => {
      const m = missingDeps({ adapt: null }); const { s, dep } = store(v3cook({ got: allBut(['chicken']) }), m); const r = rig({ cook: dep })
      say(r, 'next'); await tick(); await tick(); await finishVoices(r, 'One sec.', 'No chicken? Tofu, or leave it out?').catch(() => {})
      say(r, 'tofu'); await tick(); await tick()
      expect(r.requested.join(' ')).toContain("Couldn't adapt it. Carry on as written."); expect(s.c).toMatchObject({ step: 1 }); expect(s.c!.missing).toBeUndefined()
    })
    it('a long line (the TV) is ignored while the missing question is open', async () => {
      const m = missingDeps(); const { s, dep } = store(v3cook({ got: allBut(['chicken']) }), m); const r = rig({ cook: dep })
      say(r, 'next'); await tick(); await tick(); await finishVoices(r, 'One sec.', 'No chicken? Tofu, or leave it out?').catch(() => {})
      say(r, 'and in other news the government announced today that it will spend more on schools'); await tick()
      expect(m.missingAdapt).not.toHaveBeenCalled(); expect(s.c!.missing).toBeDefined()
    })
    it.each([['tofu', 1], ['yes, tofu', 1], ['no, leave them out', 1], ['leave out the chicken', 1], ['Coming up after the break', 0]])('review round 4: in the auto hold the device uses, "%s" reaches the adapt model %i time(s)', async (said, n) => {
      const m = missingDeps(); const { dep } = store(v3cook({ got: allBut(['chicken']) }), m); const r = rig({ cook: dep })
      say(r, 'next'); await tick(); await tick(); await finishVoices(r, 'One sec.', 'No chicken? Tofu, or leave it out?').catch(() => {})
      r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
      r.conv.onClient({ type: 'hold', auto: true }); await tick()
      say(r, said); await tick(); await tick()
      expect(m.missingAdapt).toHaveBeenCalledTimes(n)
    })
    it('review round 4: used up "yes" takes off every matching kitchen row', async () => {
      const k = kitchen(['chicken thighs', 'chicken breast', 'paprika']); const { dep } = store(v3cook({ step: 2, reached: 2, started: true, got: allBut([]) }), { kitchen: k.dep }); const r = rig({ cook: dep })
      say(r, 'done cooking'); await settle(r, 'Used up the chicken breast?', 1)
      say(r, 'yes'); await tick(); await tick()
      expect([...k.removed].sort()).toEqual(['chicken breast', 'chicken thighs'])
    })
    it('the missing question expires after 30 s: carrying on, recipe as written, step 1', async () => {
      const m = missingDeps(); const { s, dep } = store(v3cook({ got: allBut(['chicken']) }), m); const r = rig({ cook: dep })
      say(r, 'next'); await tick(); await tick(); await finishVoices(r, 'One sec.', 'No chicken? Tofu, or leave it out?').catch(() => {})
      r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
      r.conv.onClient({ type: 'hold', auto: true }); r.advance(31_000); await tick(); await tick()
      expect(s.c!.step).toBe(1); expect(s.c!.missing).toBeUndefined(); expect(r.requested).toContain('Carrying on.')
    })
    it('a question a face tap opened is answered by voice: "leave it out" calls missingAdapt once', async () => {
      const m = missingDeps({ adapt: null }); const { s, dep } = store(v3cook({ got: allBut(['chicken']), missing: { ids: ['chicken'], line: 'No chicken breast? Leave it out, or tick what you\'ve got.', tries: 0 } }), m); const r = rig({ cook: dep })
      say(r, 'leave it out'); await tick(); await tick()
      expect(m.missingAdapt).toHaveBeenCalledTimes(1); expect(m.missingAdapt.mock.calls[0][2]).toBe('leave it out'); expect(s.c).toMatchObject({ step: 1 })
    })
    it('a used-up question a face tap opened is answered by voice: "yes" takes the row off', async () => {
      const k = kitchen(['chicken thighs']); const { s, dep } = store(v3cook({ step: 2, reached: 2, started: true, got: allBut([]), usedAsk: { ids: ['chicken'], line: 'Used up the chicken breast?', tries: 0 } }), { kitchen: k.dep }); const r = rig({ cook: dep })
      say(r, 'yes'); await tick(); await tick()
      expect(k.removed).toEqual(['chicken thighs']); expect(s.c).toMatchObject({ stage: 'split' })
    })
    it('review P2: small talk never answers a question a face tap opened; it stays on the face', async () => {
      const m = missingDeps({ adapt: null }); const { s, dep } = store(v3cook({ got: allBut(['chicken']), missing: { ids: ['chicken'], line: 'No chicken breast? Leave it out, or tick what you\'ve got.', tries: 0 } }), m); const r = rig({ cook: dep })
      say(r, 'what time is it'); await tick(); await tick()
      expect(m.missingAdapt).not.toHaveBeenCalled(); expect(s.c).toMatchObject({ step: 0, missing: { ids: ['chicken'] } })
      const k = kitchen(['chicken thighs']); const u = store(v3cook({ step: 2, reached: 2, started: true, got: allBut([]), usedAsk: { ids: ['chicken'], line: 'Used up the chicken breast?', tries: 0 } }), { kitchen: k.dep }); const r2 = rig({ cook: u.dep })
      say(r2, 'what time is it'); await tick(); await tick()
      expect(k.removed).toEqual([]); expect(u.s.c).toMatchObject({ usedAsk: { ids: ['chicken'] } })
    })
    it('used up: done cooking asks, yes takes the kitchen row off and says so, then the split', async () => {
      const k = kitchen(['chicken thighs', 'paprika']); const { s, dep } = store(v3cook({ step: 2, reached: 2, started: true, got: allBut([]) }), { kitchen: k.dep }); const r = rig({ cook: dep })
      say(r, 'done cooking'); await settle(r, 'Used up the chicken breast?', 1)
      expect(s.c!.usedAsk).toMatchObject({ ids: ['chicken'] }); expect(s.c!.stage).toBe('cook')
      say(r, 'yes'); await tick(); await tick()
      expect(k.removed).toEqual(['chicken thighs']); expect(r.requested.at(-1)).toMatch(/^Taken the chicken thighs off your kitchen list\. Done\. Equal split/)
      expect(s.c).toMatchObject({ stage: 'split' }); expect(s.c!.usedAsk).toBeUndefined()
    })
    it('used up: "no" removes nothing; two misses remove nothing; 30 s expiry takes the default', async () => {
      const k = kitchen(['chicken thighs']); const { s, dep } = store(v3cook({ step: 2, reached: 2, started: true, got: allBut([]) }), { kitchen: k.dep }); const r = rig({ cook: dep })
      say(r, 'done cooking'); await settle(r, 'Used up the chicken breast?', 1)
      say(r, 'no'); await tick(); await tick()
      expect(k.removed).toEqual([]); expect(s.c).toMatchObject({ stage: 'split' })
      const k2 = kitchen(['chicken thighs']); const b = store(v3cook({ step: 2, reached: 2, started: true, got: allBut([]) }), { kitchen: k2.dep }); const q = rig({ cook: b.dep })
      say(q, 'done cooking'); await settle(q, 'Used up the chicken breast?', 1)
      q.conv.onClient({ type: 'hold', auto: true }); q.advance(31_000); await tick(); await tick()
      expect(k2.removed).toEqual([]); expect(b.s.c).toMatchObject({ stage: 'split' }); expect(q.requested.at(-1)).toMatch(/^Carrying on\. Done\./)
    })
    // fix round 1 (review-gate P2-1): a held question must still match the saved cook
    const openMissing = async () => {
      const m = missingDeps(); const { s, dep } = store(v3cook({ got: allBut(['chicken']) }), m); const r = rig({ cook: dep })
      say(r, 'next'); await tick(); await tick(); await finishVoices(r, 'One sec.', 'No chicken? Tofu, or leave it out?').catch(() => {})
      r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
      return { m, s, r }
    }
    it('held: missing open, he jumps to step 3, a later line is not the answer', async () => {
      const { m, s, r } = await openMissing()
      say(r, 'go to step 3'); await tick(); await tick(); await finishVoices(r, 'Step 3 of 3. Stir in 300 g').catch(() => {}); r.conv.onClient({ type: 'drained', turn: 2 }); await tick()
      expect(s.c!.step).toBe(3); expect(s.c!.missing).toBeUndefined()
      say(r, 'use tofu instead'); await tick(); await tick()
      expect(m.missingAdapt).not.toHaveBeenCalled(); expect(s.c!.step).toBe(3)
    })
    it('held: missing open, the face moves the step, the 30 s expiry says nothing and keeps his step', async () => {
      const { s, r } = await openMissing()
      const { missing: _m, ...rest } = s.c!; s.c = { ...rest, step: 1, reached: 1, started: true } // what the face step tap saves
      r.conv.onClient({ type: 'hold', auto: true }); r.advance(31_000); await tick(); await tick()
      expect(s.c!.step).toBe(1); expect(r.requested).not.toContain('Carrying on.')
    })
    it('held: calories open, the face closes the cook, the 30 s expiry writes no recipe', async () => {
      const { s, dep } = store(null); s.recipe = V3; const r = rig({ cook: dep })
      say(r, 'How do you make a curry for two'); await settle(r, CALQ, 1)
      s.c = null; s.w = null // the face close
      const before = s.writes.length
      r.conv.onClient({ type: 'hold', auto: true }); r.advance(31_000); await tick(); await tick()
      expect(s.writes.length).toBe(before); expect(s.c).toBeNull()
    })
    it('held: used up open, the face finish clears it, a later yes removes nothing', async () => {
      const k = kitchen(['chicken thighs']); const { s, dep } = store(v3cook({ step: 2, reached: 2, started: true, got: allBut([]) }), { kitchen: k.dep }); const r = rig({ cook: dep })
      say(r, 'done cooking'); await settle(r, 'Used up the chicken breast?', 1)
      s.c = cookStep((({ usedAsk: _u, ...x }) => x)(s.c!), { kind: 'stop' }, '2026-11-25T12:30:00.000Z').cook // what the face finish saves
      say(r, 'yes'); await tick(); await tick()
      expect(k.removed).toEqual([])
    })
    // fix round 2 (review-gate round 2 P2-1): a handler that rewrote the saved row must not be overwritten by the old copy
    const openUsed = async () => {
      const k = kitchen(['chicken thighs']); const { s, dep } = store(v3cook({ step: 2, reached: 2, started: true, got: allBut([]) }), { kitchen: k.dep }); const r = rig({ cook: dep })
      say(r, 'done cooking'); await settle(r, 'Used up the chicken breast?', 1)
      return { k, s, r }
    }
    it('fix2 A: used up open, "next" drops the question and the saved cook keeps no usedAsk', async () => {
      const { s, r } = await openUsed()
      say(r, 'next'); await tick(); await tick()
      expect(s.c!.usedAsk).toBeUndefined()
    })
    it('fix2 A: used up open, "Jarvis, log it" reaches the split/log path, no usedAsk left', async () => {
      const { s, r } = await openUsed()
      say(r, 'Jarvis, log it'); await tick(); await tick()
      expect(s.c!.usedAsk).toBeUndefined(); expect(s.c).toMatchObject({ stage: 'split' }); expect(r.requested.at(-1)).toBe("I can't log from here.") // no log dep wired: the line reached the log path on the fresh split cook
    })
    it('fix2 A: missing open, "Jarvis, how much rice" drops the question, the saved cook has no missing, step 1', async () => {
      const { s, r } = await openMissing()
      say(r, 'Jarvis, how much rice'); await tick(); await tick()
      expect(s.c!.missing).toBeUndefined(); expect(s.c!.step).toBe(1)
    })
    // not a cooking command: only the wake word can drop the question here
    it('missing open, "Brixo, what is the weather" drops the question the same way', async () => {
      const { s, r } = await openMissing()
      say(r, 'Brixo, what is the weather'); await tick(); await tick()
      expect(s.c!.missing).toBeUndefined(); expect(s.c!.step).toBe(1)
    })
    it('fix2 A: a face tick during a slow missingAdapt survives the merge', async () => {
      const next = v3cook({ step: 1, reached: 1, started: true, got: [], recipe: { ...V3, ingredients: V3.ingredients.filter((i) => i.id !== 'chicken') } })
      let release!: (a: Adapted) => void
      const m = { ...missingDeps(), missingAdapt: vi.fn((_c: Cook, _ids: string[], _a: string) => new Promise<Adapted>((res) => { release = res })) }
      const { s, dep } = store(v3cook({ got: allBut(['chicken', 'rice']) }), m); const r = rig({ cook: dep })
      say(r, 'next'); await tick(); await tick(); await finishVoices(r, 'One sec.', 'No chicken? Tofu, or leave it out?').catch(() => {})
      r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
      say(r, 'leave it out'); await tick()
      const rice = V3.ingredients.findIndex((i) => i.id === 'rice')
      s.c = { ...s.c!, got: [...s.c!.got, rice].sort((a, b) => a - b) } // the face tick
      release({ cook: next, line: 'Left out the chicken.', have: [], cannot: null }); await tick(); await tick()
      const idx = s.c!.recipe.ingredients.findIndex((i) => i.id === 'rice')
      expect(s.c!.got).toContain(idx); expect(s.c!.step).toBe(1)
    })
    // fix round 2 (P2-3): open listening never answers a question that writes data
    it('fix2 C: open listening, a TV line does not answer the missing question; "use tofu instead" does', async () => {
      const { m, s, r } = await openMissing()
      say(r, 'Coming up after the break'); await tick(); await tick()
      expect(m.missingAdapt).not.toHaveBeenCalled(); expect(s.c!.missing).toBeDefined()
      const b = await openMissing()
      say(b.r, 'use tofu instead'); await tick(); await tick()
      expect(b.m.missingAdapt).toHaveBeenCalledTimes(1)
    })
    it('used up asks nothing when no ticked ingredient is on the kitchen list', async () => {
      const k = kitchen(['lentils']); const { s, dep } = store(v3cook({ step: 2, reached: 2, started: true, got: allBut([]) }), { kitchen: k.dep }); const r = rig({ cook: dep })
      say(r, 'done cooking'); await tick(); await tick()
      expect(s.c!.usedAsk).toBeUndefined(); expect(s.c).toMatchObject({ stage: 'split' })
    })
    // fix round 3 (review-gate round 3)
    it('fix3 P2-1: missing open, "Jarvis, next" runs next on step 0 and lands on step 1', async () => {
      const { s, r } = await openMissing()
      say(r, 'Jarvis, next'); await tick(); await tick()
      expect(s.c!.step).toBe(1); expect(s.c!.missing).toBeUndefined(); expect(r.requested.at(-1)).toMatch(/^Step 1\b/)
    })
    it('fix3 P2-2: a calorie expiry with a slow writer is not cut by the no-speech wait', async () => {
      let release!: (r: Recipe) => void
      const { s, dep } = store(null); dep.write = () => new Promise<Recipe>((res) => { release = res }); const r = rig({ cook: dep })
      say(r, 'How do you make a curry for two'); await settle(r, CALQ, 1)
      r.conv.onClient({ type: 'hold', auto: true }); r.advance(31_000); await tick(); await tick()
      r.advance(10_000); await tick()
      expect(r.ofType('ended')).toHaveLength(0)
      release(V3); await tick(); await tick()
      expect(s.c).toMatchObject({ stage: 'cook' })
    })
    it('fix3 P3-6: the session ends during a slow missingAsk: the saved cook keeps no missing', async () => {
      const m = { ...missingDeps(), missingAsk: vi.fn(() => new Promise<string | null>(() => {})) }
      const { s, dep } = store(v3cook({ got: allBut(['chicken']) }), m); const r = rig({ cook: dep })
      say(r, 'next'); await tick(); await tick()
      expect(s.c!.missing).toBeDefined()
      r.conv.end('time')
      expect(s.c!.missing).toBeUndefined()
    })
    it('fix3 P3-7: five unticked, "I\'ve got it" ticks them all, goes to step 1, asks once in total', async () => {
      const m = missingDeps(); const five = ['chicken', 'onion', 'tomato', 'yoghurt', 'potato']
      const { s, dep } = store(v3cook({ got: allBut(five) }), m); const r = rig({ cook: dep })
      say(r, 'next'); await tick(); await tick(); await finishVoices(r, 'One sec.', 'No chicken? Tofu, or leave it out? …and 2 more.').catch(() => {})
      r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
      say(r, "I've got it"); await tick(); await tick()
      expect(m.missingAsk).toHaveBeenCalledTimes(1); expect(m.missingAdapt).not.toHaveBeenCalled()
      expect(s.c!.step).toBe(1); expect(s.c!.missing).toBeUndefined(); expect(five.every((id) => s.c!.got.includes(V3.ingredients.findIndex((i) => i.id === id)))).toBe(true)
    })
  })

})

describe('desk quiet mode (replies are shown, never spoken)', () => {
  const hf = (r: Rig, said: string) => { r.conv.onClient({ type: 'hold', auto: true }); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', said) }
  const reply = (text: string, holdMs = 8000): Card => ({ kind: 'reply', state: 'ok', heading: '', lines: [text], holdMs })
  const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)])

  it('a reply in quiet mode is a card and a quiet turnDone: no voice is asked for, reserved or sent', async () => {
    const r = rig({ quiet: true })
    hf(r, "how's it going"); r.last().h.text('SAY Fine, thanks. '); r.last().h.text('You?'); r.last().h.end(true); await tick()
    expect(r.requested).toEqual([]); expect(r.reserved).toEqual([]); expect(r.audio).toHaveLength(0)
    expect(r.ofType('clause')).toEqual([])
    expect(r.ofType('state').map((m) => m.state)).toEqual(['thinking'])
    expect(r.ofType('show')).toEqual([
      { type: 'show', turn: 1, card: reply('Fine, thanks.'), final: true },
      { type: 'show', turn: 1, card: reply('Fine, thanks. You?'), final: true },
    ])
    expect(r.ofType('turnDone')).toEqual([{ type: 'turnDone', turn: 1, quiet: true }])
    r.conv.onClient({ type: 'drained', turn: 1 })
    expect(r.ofType('state').at(-1)!.state).toBe('listening')
    hf(r, 'thanks'); expect(r.last().input).toBe("{owner}: how's it going\nBrixo: Fine, thanks. You?\n{owner}: thanks")
  })
  it('quiet mode off: the reply is spoken as before, and turnDone carries no quiet flag', async () => {
    const r = rig({ quiet: false })
    hf(r, "how's it going"); r.last().h.text('SAY Fine.'); r.last().h.end(true); await tick()
    expect(r.requested).toEqual(['Fine.']); expect(r.ofType('show')).toEqual([])
    await finishVoices(r, 'Fine.')
    expect(r.ofType('turnDone')).toEqual([{ type: 'turnDone', turn: 1 }])
  })
  it('the phone is told the mode once, when the hands-free session starts; push to talk is never told', () => {
    const r = rig({ quiet: true })
    r.conv.onClient({ type: 'hold', auto: true }); r.conv.onClient({ type: 'hold', auto: true })
    expect(r.ofType('quiet')).toEqual([{ type: 'quiet', on: true }])
    const p = rig({ quiet: true }); p.conv.onClient({ type: 'hold' })
    expect(p.ofType('quiet')).toEqual([])
  })
  it('push to talk ignores quiet mode: the reply is spoken', async () => {
    const r = rig({ quiet: true })
    await sayText(r, 'SAY Hello there.')
    expect(r.requested).toEqual(['Hello there.']); expect(r.ofType('show')).toEqual([])
  })
  it('"quiet mode": no model; the setting is saved, the phone is told, and the answer is a card with a quiet turnDone', async () => {
    const recorded: [string, string][] = []
    const r = rig({ quiet: false, record: (who, text) => { recorded.push([who, text]) } })
    hf(r, 'Quiet mode.'); await tick()
    expect(r.models).toHaveLength(0); expect(r.requested).toEqual([])
    expect(r.quiet.sets).toEqual([true])
    expect(r.ofType('quiet')).toEqual([{ type: 'quiet', on: false }, { type: 'quiet', on: true }])
    expect(r.ofType('show')).toEqual([{ type: 'show', turn: 1, card: reply("Quiet mode on. Say 'Brixo, talk mode' to hear me again.", 8400), final: true }])
    expect(r.ofType('turnDone')).toEqual([{ type: 'turnDone', turn: 1, quiet: true }])
    expect(r.log).toContainEqual({ quiet: true })
    expect(recorded).toEqual([['james', 'Quiet mode.'], ['lily', "Quiet mode on. Say 'Brixo, talk mode' to hear me again."]])
  })
  it('the command the quiet card shows, said within 6 s, is never dropped as echo (review 12-02)', async () => {
    const r = rig({ quiet: false })
    hf(r, 'Quiet mode.'); await tick()
    r.conv.onClient({ type: 'drained', turn: 1 }); await tick(); r.advance(1500)
    hf(r, 'Brixo, talk mode'); await tick()
    expect(r.quiet.sets).toEqual([true, false])
    expect(r.log.some((l: any) => 'echoAfter' in l)).toBe(false)
  })
  it('after a quiet reply (shown, not spoken) his words from the card are his, not echo', async () => {
    const r = rig({ quiet: true })
    hf(r, "what's the weather"); await tick()
    r.last().h.text('Sunny and warm today.'); r.last().h.end(true); await tick(); await tick()
    r.conv.onClient({ type: 'drained', turn: 1 }); await tick(); r.advance(1500)
    hf(r, 'sunny and warm'); await tick()
    expect(r.models).toHaveLength(2)
  })
  it('his spoken "Talk mode on." heard back as a command is echo, not a new mode turn (review r2)', async () => {
    const r = rig({ quiet: true })
    hf(r, 'talk mode'); await tick()
    await finishVoices(r, 'Talk mode on.')
    r.conv.onClient({ type: 'drained', turn: 1 }); await tick(); r.advance(1500)
    hf(r, 'Talk mode on.'); await tick()
    expect(r.quiet.sets).toEqual([false])
    expect(r.requested).toEqual(['Talk mode on.'])
    expect(r.log).toContainEqual({ echoAfter: 'Talk mode on.' })
  })
  it('"talk mode": the setting goes off and the answer is spoken again', async () => {
    const r = rig({ quiet: true })
    hf(r, 'talk mode'); await tick()
    expect(r.models).toHaveLength(0)
    expect(r.quiet.sets).toEqual([false])
    expect(r.ofType('quiet').at(-1)).toEqual({ type: 'quiet', on: false })
    expect(r.requested).toEqual(['Talk mode on.']); expect(r.ofType('show')).toEqual([])
    await finishVoices(r, 'Talk mode on.')
    expect(r.ofType('turnDone')).toEqual([{ type: 'turnDone', turn: 1 }])
  })
  it('a known mishearing ("Go ahead, mode." for talk mode) is fixed before routing', async () => {
    const r = rig({ quiet: true })
    hf(r, 'Go ahead, mode.'); await tick()
    expect(r.models).toHaveLength(0); expect(r.quiet.sets).toEqual([false]); expect(r.log).toContainEqual({ heardFix: 'Go ahead, mode.' })
  })
  it('the tail of "Jarvis" carried in by the wake pre-roll is dropped ("vis what\'s the weather")', async () => {
    const r = rig({ quiet: false })
    hf(r, "vis, what's the weather"); await tick()
    expect(r.models).toHaveLength(1); expect(r.models[0].input).toContain("{owner}: what's the weather"); expect(r.models[0].input).not.toContain('vis')
    const v = rig({ quiet: false })
    hf(v, 'visit my mum'); await tick()
    expect(v.models[0].input).toContain('{owner}: visit my mum')
  })
  it('a fix-up never rewrites the end of a longer line (review P2: two Flux turns in one press)', async () => {
    const r = rig({ quiet: false })
    r.press(); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'I do not want it'); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'Like that.'); r.letGo()
    r.advance(2000); await tick()
    expect(r.models).toHaveLength(1); expect(r.models[0].input).toContain('I do not want it Like that.')
    expect(r.log.some((l: any) => 'heardFix' in l)).toBe(false)
  })
  it('a question about quiet mode, and the phrase by push to talk, go to the model', () => {
    const r = rig({ quiet: false })
    hf(r, 'what is quiet mode'); expect(r.models).toHaveLength(1); expect(r.quiet.sets).toEqual([])
    const p = rig({ quiet: false })
    p.fx('StartOfTurn'); p.fx('EndOfTurn', 'quiet mode'); expect(p.models).toHaveLength(1); expect(p.quiet.sets).toEqual([])
  })
  it('an action in quiet mode: no "On it.", no wait line, the result is the card; it runs even with no voice left', async () => {
    const r = rig({ quiet: true, budget: 0 })
    hf(r, 'turn the kitchen light blue'); r.last().h.text('ACT\n'); await tick()
    expect(r.acts).toHaveLength(1); expect(r.ofType('show')).toEqual([])
    r.advance(15_000)
    r.acts[0].done('Kitchen light set to blue.'); await tick()
    expect(r.requested).toEqual([]); expect(r.ofType('error')).toEqual([])
    expect(r.ofType('show')).toEqual([{ type: 'show', turn: 1, card: reply('Kitchen light set to blue.'), final: true }])
    expect(r.ofType('turnDone')).toEqual([{ type: 'turnDone', turn: 1, quiet: true }])
  })
  it('a timer in quiet mode keeps its timer card: no reply card, no voice, a quiet turnDone', async () => {
    const r = rig({ quiet: true })
    hf(r, 'set a 10 minute timer'); await tick()
    expect(r.requested).toEqual([])
    expect(r.ofType('show')).toEqual([{ type: 'show', turn: 1, card: { kind: 'timer', state: 'ok', heading: 'Timer', lines: [], seconds: 600 }, final: true }])
    expect(r.ofType('turnDone')).toEqual([{ type: 'turnDone', turn: 1, quiet: true }])
  })
  it('the reply is the card: a weather card is not built; a picture still is, in place of the reply', async () => {
    const asked: string[] = []
    const r = rig({ quiet: true, card: async (q) => { asked.push(q.words); return { kind: 'picture', state: 'ok', heading: 'Red panda', lines: [], image: '/api/desk/picture/abc' } } })
    hf(r, 'will it rain'); r.last().h.text('SAY Not today.'); r.last().h.end(true); await tick()
    expect(asked).toEqual([]); expect(r.ofType('show').map((m) => m.card.kind)).toEqual(['reply'])
    r.conv.onClient({ type: 'drained', turn: 1 })
    hf(r, 'show me a red panda'); r.last().h.text('SAY Here you go.'); r.last().h.end(true); await tick()
    expect(asked).toEqual(['show me a red panda'])
    expect(r.ofType('show').filter((m) => m.turn === 2).map((m) => [m.card.kind, m.card.state])).toEqual([['picture', 'loading'], ['picture', 'ok']])
  })
  it('a yes/no question is shown, counts as heard once it is on screen, and his spoken yes answers it', async () => {
    const r = rig({ quiet: true })
    hf(r, 'send the hoover to the kitchen'); r.last().h.text('ACT\n'); await tick()
    const answer = r.acts[0].confirm('Send the hoover to the kitchen?'); await tick()
    expect(r.ofType('ask')).toEqual([{ type: 'ask', id: 1, text: 'Send the hoover to the kitchen?' }])
    expect(r.ofType('show').at(-1)!.card).toEqual(reply('Send the hoover to the kitchen?'))
    r.conv.onClient({ type: 'drained', turn: 1 })
    hf(r, 'yes')
    expect(await answer).toBe(true)
  })
  it('"what\'s this?": the line is shown, 3 s of silence stands in for the spoken count, then the answer replaces the line', async () => {
    const r = rig({ quiet: true, look: async () => "It's a mug." })
    hf(r, "what's this"); await tick()
    expect(r.ofType('show')[0].card).toEqual(reply("Hold it up to the front camera, I'll look in 3, 2, 1.", 9200))
    expect(r.audio).toHaveLength(1); expect(r.audio[0].length).toBe(144_000); expect(r.audio[0].every((b) => b === 0)).toBe(true)
    expect(r.ofType('look')).toEqual([{ type: 'look', turn: 1 }])
    expect(r.requested).toEqual([])
    r.conv.onClient({ type: 'photo', turn: 1, jpegBase64: JPEG.toString('base64') }); await tick(); await tick()
    expect(r.ofType('show').at(-1)!.card).toEqual(reply("It's a mug."))
    expect(r.ofType('turnDone')).toEqual([{ type: 'turnDone', turn: 1, quiet: true }])
  })
})

describe('desk games by voice ("rock paper scissors")', () => {
  const hf = (r: Rig, said: string) => { r.conv.onClient({ type: 'hold', auto: true }); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', said) }
  it('hands-free: no model and no voice; the phone is told the game, then the talk ends', async () => {
    const recorded: [string, string][] = []
    const r = rig({ record: (who, text) => { recorded.push([who, text]) } })
    hf(r, 'Rock, paper, scissors.'); await tick()
    expect(r.models).toHaveLength(0); expect(r.requested).toEqual([])
    expect(r.msgs.filter((m) => m.type === 'game' || m.type === 'ended')).toEqual([{ type: 'game', game: 'rps' }, { type: 'ended', reason: 'game' }])
    expect(r.log).toContainEqual({ game: 'rps', by: 'voice' })
    expect(r.log).toContainEqual({ ended: 'game', handsFree: true })
    expect(r.state.clientClosed).toBe(true)
    expect(recorded).toEqual([['james', 'Rock, paper, scissors.']])
  })
  it('"noughts and crosses" is a retired game (2026-11-24)', async () => {
    const r = rig(); hf(r, 'Noughts and crosses.'); await tick()
    expect(r.models).toHaveLength(0)
    expect(r.ofType('game')).toEqual([])
    await tick()
    expect(r.requested).toEqual(['That game is gone. Cross your arms for the menu.'])
  })
  it('"focus game" names the focus break', async () => {
    const r = rig(); hf(r, 'Focus game.'); await tick()
    expect(r.models).toHaveLength(0)
    expect(r.msgs.filter((m) => m.type === 'game' || m.type === 'ended')).toEqual([{ type: 'game', game: 'focus' }, { type: 'ended', reason: 'game' }])
    expect(r.log).toContainEqual({ game: 'focus', by: 'voice' })
  })
  it('"games" opens the game menu', async () => {
    const r = rig(); hf(r, 'Games.'); await tick()
    expect(r.models).toHaveLength(0)
    expect(r.msgs.filter((m) => m.type === 'game' || m.type === 'ended')).toEqual([{ type: 'game', game: 'menu' }, { type: 'ended', reason: 'game' }])
    expect(r.log).toContainEqual({ game: 'menu', by: 'voice' })
  })
  it('a question about the game, and the phrase by push to talk, go to the model', () => {
    const r = rig(); hf(r, 'who invented rock paper scissors'); expect(r.models).toHaveLength(1); expect(r.ofType('game')).toEqual([])
    const p = rig(); p.fx('StartOfTurn'); p.fx('EndOfTurn', 'rock paper scissors'); expect(p.models).toHaveLength(1); expect(p.ofType('game')).toEqual([])
  })
})

describe('desk "what\'s this?" (one photo from the phone)', () => {
  const hf = (r: Rig, said: string) => { r.conv.onClient({ type: 'hold', auto: true }); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', said) }
  const LINE = "Hold it up to the front camera, I'll look in 3, 2, 1."
  const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)])
  const looks = () => { const calls: { words: string; jpeg: Buffer }[] = []; let done: (line: string) => void = () => {}; return { calls, done: (l: string) => done(l), look: (words: string, jpeg: Buffer) => { calls.push({ words, jpeg }); return new Promise<string>((res) => { done = res }) } } }
  // her line has played: 1 s of audio, then the phone would take the photo
  const lineSaid = async (r: Rig) => { r.voices.get(LINE)!.push(48000); r.voices.get(LINE)!.end(); await tick() }

  it('look turn: no bridge before the answer', async () => {
    const l = looks(); const r = rig({ look: l.look })
    hf(r, "what's this?"); await tick(); await lineSaid(r)
    r.conv.onClient({ type: 'photo', turn: 1, jpegBase64: JPEG.toString('base64') }); await tick()
    l.done('That is a red mug.'); await tick()
    const all = new Set(Object.values(BRIDGES).flatMap((b) => [...b.ok, ...b.miss]))
    expect(r.requested.filter((x) => all.has(x))).toEqual([])
  })
  it('no model: the phone is told to look, she says where to hold it, and the turn stays open for the photo', async () => {
    const l = looks(); const r = rig({ look: l.look })
    hf(r, "what's this?"); await tick()
    expect(r.models).toHaveLength(0)
    expect(r.ofType('look')).toEqual([]) // not yet: the phone must not snap in a gap before "3, 2, 1" has been sent
    expect(r.requested).toEqual([LINE])
    await lineSaid(r)
    expect(r.ofType('look')).toEqual([{ type: 'look', turn: 1 }])
    expect(r.events.lastIndexOf('a')).toBeLessThan(r.events.indexOf('j:look')) // after the line's last audio
    expect(r.ofType('turnDone')).toHaveLength(0) // the phone must not end the session yet
    expect(l.calls).toHaveLength(0)
  })
  it('a JPEG from the phone goes to look with his words, and its answer is spoken in the same turn', async () => {
    const l = looks(); const r = rig({ look: l.look })
    hf(r, "what's this?"); await tick(); await lineSaid(r)
    r.conv.onClient({ type: 'photo', turn: 1, jpegBase64: JPEG.toString('base64') }); await tick()
    expect(l.calls).toEqual([{ words: "what's this?", jpeg: JPEG }])
    l.done('[curious] That is a red mug.'); await tick()
    expect(r.requested).toEqual([LINE, '[curious] That is a red mug.'])
    await finishVoices(r, '[curious] That is a red mug.')
    expect(r.ofType('turnDone')).toHaveLength(1)
    r.conv.onClient({ type: 'drained', turn: 1 })
    expect(r.ofType('state').at(-1)!.state).toBe('listening')
    expect(r.ofType('ended')).toHaveLength(0)
  })
  it('the 6 s wait starts when her line ends: no photo by then, she says so and look is never called', async () => {
    const l = looks(); const r = rig({ look: l.look })
    hf(r, 'look at this'); await tick(); await lineSaid(r)
    r.advance(1000 + 5999); await tick()
    expect(r.requested).toEqual([LINE])
    r.advance(1); await tick()
    expect(r.requested).toEqual([LINE, "I couldn't see anything."])
    expect(l.calls).toHaveLength(0)
    r.conv.onClient({ type: 'photo', turn: 1, jpegBase64: JPEG.toString('base64') }); await tick() // too late
    expect(l.calls).toHaveLength(0)
  })
  it('a photo message with no picture, a PNG, or one over 4 MB: she could not see, look is not called', async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(16)])
    const big = Buffer.concat([JPEG, Buffer.alloc(4 * 1024 * 1024)])
    for (const m of [{}, { jpegBase64: png.toString('base64') }, { jpegBase64: big.toString('base64') }, { jpegBase64: 42 }]) {
      const l = looks(); const r = rig({ look: l.look })
      hf(r, 'what am I holding'); await tick(); await lineSaid(r)
      r.conv.onClient({ type: 'photo', turn: 1, ...m }); await tick()
      expect(r.requested.at(-1)).toBe("I couldn't see anything.")
      expect(l.calls).toHaveLength(0)
    }
  })
  it('the camera is not allowed on the phone: she says so, and a card shows where to allow it', async () => {
    const l = looks(); const r = rig({ look: l.look })
    hf(r, "what's that"); await tick(); await lineSaid(r)
    r.conv.onClient({ type: 'photo', turn: 1, denied: true }); await tick()
    expect(r.requested.at(-1)).toBe("I can't use the camera. Allow it in Settings.")
    expect(r.ofType('show')).toEqual([{ type: 'show', turn: 1, card: { kind: 'camera', state: 'error', heading: 'Camera is off', lines: ['Settings > Apps > Brixo', 'Permissions > Camera > Allow'] }, final: true }])
    expect(l.calls).toHaveLength(0)
  })
  it('a photo for another turn is ignored', async () => {
    const l = looks(); const r = rig({ look: l.look })
    hf(r, "what's this?"); await tick(); await lineSaid(r)
    r.conv.onClient({ type: 'photo', turn: 7, jpegBase64: JPEG.toString('base64') }); await tick()
    expect(l.calls).toHaveLength(0); expect(r.requested).toEqual([LINE])
  })
  it('look failing says it did not work, and the session goes on', async () => {
    const r = rig({ look: async () => { throw new Error('vision down') } })
    hf(r, "what's this?"); await tick(); await lineSaid(r)
    r.conv.onClient({ type: 'photo', turn: 1, jpegBase64: JPEG.toString('base64') }); await tick()
    expect(r.requested.at(-1)).toBe("That didn't work.")
    expect(r.ofType('ended')).toHaveLength(0)
  })
  it('push to talk, or no look wired: "what\'s this?" is a normal model turn', () => {
    const l = looks(); const r = rig({ look: l.look })
    r.fx('StartOfTurn'); r.fx('EndOfTurn', "what's this?")
    expect(r.models).toHaveLength(1); expect(r.ofType('look')).toEqual([])
    const n = rig()
    hf(n, "what's this?")
    expect(n.models).toHaveLength(1); expect(n.ofType('look')).toEqual([])
  })
  it('words that only contain "this" are not a look', () => {
    const l = looks(); const r = rig({ look: l.look })
    hf(r, 'what is on my calendar this week')
    expect(r.models).toHaveLength(1); expect(r.ofType('look')).toEqual([])
  })
})

describe('Russian drill by voice', () => {
  const hf = (r: Rig, said: string) => { r.conv.onClient({ type: 'hold', auto: true }); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', said) }
  type C = { id: number; en: string; ru: string; say: string }
  const card = (id: number, en = 'How are you?', ru = 'Как дела\u0301?'): C => ({ id, en, ru, say: ru }) // say = ru: the exact text the voice is asked for
  const fake = (queue: { mode: 'intro' | 'test'; card: C }[], object?: NonNullable<TalkDeps['russian']>['object']) => {
    const q = [...queue]
    const f = {
      graded: [] as [number, boolean, string][], introduced: [] as number[], asked: 0,
      ears: [] as { fn: (t: string) => void; closed: boolean; sent: number }[],
      deps: {
        next: () => { f.asked++; return q.shift() ?? null },
        introduced: (id: number) => { f.introduced.push(id) },
        grade: (id: number, ok: boolean, heard: string) => { f.graded.push([id, ok, heard]) },
        ear: () => { const e = { fn: (_t: string) => {}, closed: false, sent: 0 }; f.ears.push(e); return { send: () => { e.sent++ }, close: () => { e.closed = true }, onFinal: (fn: (t: string) => void) => { e.fn = fn } } },
        object,
      } satisfies NonNullable<TalkDeps['russian']>,
    }
    return f
  }
  // Her line has played and the phone says so: the turn is over and the next drill step starts.
  const played = async (r: Rig, text: string, turn: number) => { const v = r.voices.get(text)!; v.push(4800); v.end(); await tick(); r.conv.onClient({ type: 'drained', turn }); await tick(); r.advance(900); await tick() } // 900: DRILL_GAP_MS, the mic opens after the gap
  const START = 'Russian drill, up to 5 minutes. I say it in English, you say it in Russian. You have 8 seconds each. Say stop any time.'

  it('"Russian." starts no model; the start line, then the first card in English', async () => {
    const R = fake([{ mode: 'test', card: card(1) }]); const r = rig({ russian: R.deps })
    hf(r, 'Russian.'); await tick()
    expect(r.models).toHaveLength(0); expect(r.requested).toEqual([START])
    expect(r.log).toContainEqual({ russian: 'drill', by: 'voice' })
    await played(r, START, 1)
    expect(r.requested).toEqual([START, 'How are you?'])
    expect(r.ofType('show').at(-1)).toMatchObject({ card: { lines: ['How are you?'] } })
  })
  it('a right answer: grade true, "Good." then the saved clip, the Russian on the face, then the next card', async () => {
    const R = fake([{ mode: 'test', card: card(1) }, { mode: 'test', card: card(2, 'Thanks', 'Спаси\u0301бо') }]); const r = rig({ russian: R.deps })
    hf(r, 'Russian'); await tick(); await played(r, START, 1); await played(r, 'How are you?', 2)
    expect(R.ears).toHaveLength(1)
    R.ears[0].fn('как дела'); await tick()
    expect(R.graded).toEqual([[1, true, 'как дела']]); expect(R.ears[0].closed).toBe(true)
    expect(r.requested.slice(-2)).toEqual(['Good.', 'Как дела\u0301?'])
    expect(r.ofType('show').at(-1)).toMatchObject({ card: { heading: 'How are you?', lines: ['Как дела\u0301?', 'kak delA?'] } })
    expect(r.ofType('you').at(-1)).toEqual({ type: 'you', text: 'как дела', final: true })
    await played(r, 'Good.', 3); await played(r, 'Как дела\u0301?', 3)
    expect(r.requested.at(-1)).toBe('Thanks')
  })
  it('a wrong answer says "Not quite." and grades false', async () => {
    const R = fake([{ mode: 'test', card: card(1) }]); const r = rig({ russian: R.deps })
    hf(r, 'Russian'); await tick(); await played(r, START, 1); await played(r, 'How are you?', 2)
    R.ears[0].fn('привет'); await tick()
    expect(R.graded).toEqual([[1, false, 'привет']]); expect(r.requested.slice(-2)).toEqual(['Not quite. Say it with me.', 'Как дела\u0301?'])
  })
  it('after a miss he says it with Jarvis: shown and logged, never graded, then "Next one." (Robin 11-27: his repeat was graded as the next card)', async () => {
    const R = fake([{ mode: 'test', card: card(1) }, { mode: 'test', card: card(2, 'Thanks', 'Спаси\u0301бо') }]); const r = rig({ russian: R.deps })
    hf(r, 'Russian'); await tick(); await played(r, START, 1); await played(r, 'How are you?', 2)
    R.ears[0].fn('привет'); await tick()
    await played(r, 'Not quite. Say it with me.', 3); await played(r, 'Как дела\u0301?', 3)
    expect(R.ears).toHaveLength(2)
    R.ears[1].fn('как дела'); await tick()
    expect(R.graded).toEqual([[1, false, 'привет']]); expect(R.ears[1].closed).toBe(true)
    expect(r.log).toContainEqual({ russian: 'repeat', card: 1, heard: 'как дела' })
    expect(r.ofType('you').at(-1)).toEqual({ type: 'you', text: 'как дела', final: true })
    expect(r.requested.slice(-2)).toEqual(['Next one.', 'Thanks'])
    await played(r, 'Next one.', 4); await played(r, 'Thanks', 4)
    R.ears[2].fn('спасибо'); await tick()
    expect(R.graded.at(-1)).toEqual([2, true, 'спасибо'])
  })
  it('ignores a late final from a previous Russian answer window', async () => {
    const R = fake([{ mode: 'test', card: card(1) }, { mode: 'test', card: card(2, 'Thanks', 'Спасибо') }])
    const r = rig({ russian: R.deps })
    hf(r, 'Russian'); await tick(); await played(r, START, 1); await played(r, 'How are you?', 2)
    R.ears[0].fn('как дела'); await tick()
    await played(r, 'Good.', 3); await played(r, 'Как дела́?', 3)
    await played(r, 'Thanks', 4)
    R.ears[0].fn('спасибо'); await tick()
    expect(R.graded).toEqual([[1, true, 'как дела']])
    expect(R.ears[1].closed).toBe(false)
  })
  it('8 s of silence grades false; two silences end the session with the quiet line', async () => {
    const R = fake([{ mode: 'test', card: card(1) }, { mode: 'test', card: card(2, 'Thanks', 'Спаси\u0301бо') }]); const r = rig({ russian: R.deps })
    hf(r, 'Russian'); await tick(); await played(r, START, 1); await played(r, 'How are you?', 2)
    r.advance(7999); expect(R.graded).toEqual([])
    r.advance(1); await tick()
    expect(R.graded).toEqual([[1, false, '']])
    await played(r, 'Not quite. Say it with me.', 3); await played(r, 'Как дела\u0301?', 3)
    r.advance(8000); await tick() // the say-it-with-me window: silence there is not graded and is not a miss
    expect(R.graded).toHaveLength(1)
    await played(r, 'Next one.', 4); await played(r, 'Thanks', 4)
    r.advance(8000); await tick()
    expect(R.graded[1]).toEqual([2, false, ''])
    expect(r.requested.at(-1)).toBe("No answer twice, so we'll stop there.")
    await played(r, "No answer twice, so we'll stop there.", 5)
    expect(r.ofType('ended').at(-1)).toMatchObject({ reason: 'quiet' })
  })
  it('a card not yet right twice is taught first (shown, heard, said with Jarvis, ungraded), then tested 2 cards later (Robin 11-27)', async () => {
    const weak = { ...card(1), kind: 'phrase', known: false }
    const R = fake([{ mode: 'test', card: weak }, { mode: 'test', card: card(2, 'Thanks', 'Спаси\u0301бо') }, { mode: 'test', card: card(3, 'Bye', 'Пока\u0301') }]); const r = rig({ russian: R.deps })
    hf(r, 'Russian'); await tick(); await played(r, START, 1)
    expect(r.requested.slice(-2)).toEqual(['New phrase. Listen, then say it with me.', 'How are you?']) // two voices at a time
    expect(r.ofType('show').at(-1)).toMatchObject({ card: { heading: 'How are you?', lines: ['Как дела\u0301?', 'kak delA?'] } })
    for (const t of ['New phrase. Listen, then say it with me.', 'How are you?']) { const v = r.voices.get(t)!; v.push(4800); v.end() }
    await tick(); expect(r.requested.at(-1)).toBe('Как дела\u0301?')
    { const v = r.voices.get('Как дела\u0301?')!; v.push(4800); v.end() }
    await tick(); r.conv.onClient({ type: 'drained', turn: 2 }); await tick(); r.advance(900); await tick()
    R.ears[0].fn('как дела'); await tick()
    expect(R.graded).toEqual([]); expect(r.log).toContainEqual({ russian: 'teach', card: 1, heard: 'как дела' })
    expect(r.requested.at(-1)).toBe('Thanks'); await played(r, 'Thanks', 3); R.ears[1].fn('спасибо'); await tick()
    await played(r, 'Good.', 4); await played(r, 'Спаси\u0301бо', 4)
    expect(r.requested.at(-1)).toBe('Bye'); await played(r, 'Bye', 5); R.ears[2].fn('пока'); await tick()
    await played(r, 'Good.', 6); await played(r, 'Пока\u0301', 6)
    expect(r.requested.at(-1)).toBe('How are you?') // back as a test: English only, no Russian said first
    expect(r.ofType('show').at(-1)).toMatchObject({ card: { heading: '', lines: ['How are you?'] } })
    await played(r, 'How are you?', 7); R.ears[3].fn('как дела'); await tick()
    expect(R.graded).toEqual([[2, true, 'спасибо'], [3, true, 'пока'], [1, true, 'как дела']])
  })
  it('an intro card is introduced, never graded', async () => {
    const R = fake([{ mode: 'intro', card: card(5) }]); const r = rig({ russian: R.deps })
    hf(r, 'Russian'); await tick(); await played(r, START, 1)
    expect(r.requested.slice(-2)).toEqual(['New phrase. Listen, then say it with me.', 'How are you?']) // two voices at a time
    for (const t of ['New phrase. Listen, then say it with me.', 'How are you?']) { const v = r.voices.get(t)!; v.push(4800); v.end() }
    await tick(); expect(r.requested.at(-1)).toBe('Как дела\u0301?')
    { const v = r.voices.get('Как дела\u0301?')!; v.push(4800); v.end() }
    await tick(); r.conv.onClient({ type: 'drained', turn: 2 }); await tick()
    expect(R.ears).toHaveLength(0) // the gap: no ear (his speaker's tail is not heard) until DRILL_GAP_MS has passed
    r.advance(899); await tick(); expect(R.ears).toHaveLength(0)
    r.advance(1); await tick(); expect(R.ears).toHaveLength(1)
    R.ears[0].fn('как дела'); await tick()
    expect(R.introduced).toEqual([5]); expect(R.graded).toEqual([])
  })
  it('hold messages change nothing, and the no-speech timer does not end the drill', async () => {
    const R = fake([{ mode: 'test', card: card(1) }]); const r = rig({ russian: R.deps })
    hf(r, 'Russian'); await tick(); await played(r, START, 1); await played(r, 'How are you?', 2)
    r.conv.onClient({ type: 'hold', auto: true }); r.conv.onClient({ type: 'hold', auto: true, over: true })
    r.advance(7000)
    expect(r.ofType('ended')).toEqual([]); expect(r.ofType('nothing')).toEqual([]); expect(R.graded).toEqual([])
  })
  it('Flux "Stop." ends with reason stop and closes the ear; other Flux text starts no turn', async () => {
    const R = fake([{ mode: 'test', card: card(1) }]); const r = rig({ russian: R.deps })
    hf(r, 'Russian'); await tick(); await played(r, START, 1); await played(r, 'How are you?', 2)
    r.fxRaw('EndOfTurn', 'как дела'); r.fxRaw('Update', 'hello'); await tick()
    expect(r.models).toHaveLength(0); expect(r.ofType('ended')).toEqual([])
    r.fxRaw('EndOfTurn', 'Stop.'); await tick()
    expect(r.ofType('ended').at(-1)).toMatchObject({ reason: 'stop' }); expect(R.ears[0].closed).toBe(true)
  })
  it('the client ending the session, or a wave over her voice, drops the drill', async () => {
    const R = fake([{ mode: 'test', card: card(1) }]); const r = rig({ russian: R.deps })
    hf(r, 'Russian'); await tick(); await played(r, START, 1); await played(r, 'How are you?', 2)
    r.conv.onClient({ type: 'end', why: 'mute' }); await tick()
    expect(R.ears[0].closed).toBe(true)
    const W = fake([{ mode: 'test', card: card(1) }]); const w = rig({ russian: W.deps })
    hf(w, 'Russian'); await tick(); w.voices.get(START)!.push(4800); await tick()
    w.conv.onClient({ type: 'stop', turn: 1, by: 'wave' }); await tick()
    expect(w.ofType('ended').at(-1)).toMatchObject({ reason: 'stop' }); expect(W.ears).toHaveLength(0)
  })
  it('the 16th card is not asked; the drill ends with the score', async () => {
    const R = fake(Array.from({ length: 20 }, (_, i) => ({ mode: 'test' as const, card: card(i + 1, 'en' + i, 'ру' + i) }))); const r = rig({ russian: R.deps })
    hf(r, 'Russian'); await tick(); await played(r, START, 1)
    let turn = 2
    for (let i = 0; i < 15; i++) {
      await played(r, 'en' + i, turn++); R.ears[i].fn('ру' + i); await tick()
      await played(r, 'Good.', turn); await played(r, 'ру' + i, turn++)
    }
    expect(R.graded).toHaveLength(15); expect(r.requested).not.toContain('en15')
    expect(r.requested.at(-1)).toBe('Drill done. 15 of 15 right. More tomorrow.')
  })
  it('nothing ready: she says so and the session ends', async () => {
    const R = fake([]); const r = rig({ russian: R.deps })
    hf(r, 'Russian'); await tick(); await played(r, START, 1)
    expect(r.requested.at(-1)).toBe('No Russian phrases are ready. Open Russian in the Hub app.')
  })
  it('quiet mode: the drill speaks anyway', async () => {
    const R = fake([{ mode: 'test', card: card(1) }]); const r = rig({ russian: R.deps, quiet: true })
    hf(r, 'Russian'); await tick()
    expect(r.requested).toEqual([START])
  })
  it('the voice test found no ear for this language: no drill by voice or from the menu', async () => {
    const R = fake([{ mode: 'test', card: card(1) }]); const deps = { ...R.deps, mic: () => false }
    const r = rig({ russian: deps })
    r.conv.onClient({ type: 'hold', auto: true }); r.conv.onClient({ type: 'russian' }); await tick()
    expect(r.requested).toEqual([])
    hf(r, 'Russian'); await tick()
    expect(r.requested).not.toContain(START); expect(r.models).toHaveLength(1) // a normal turn instead
  })
  it('the menu\'s Russian tile: the same drill, logged by menu, with no words of his recorded', async () => {
    const R = fake([{ mode: 'test', card: card(1) }]); const said: string[] = []; const r = rig({ russian: R.deps, record: (who) => { said.push(who) } })
    r.conv.onClient({ type: 'hold', auto: true }); r.conv.onClient({ type: 'russian' }); await tick()
    expect(r.requested).toEqual([START]); expect(r.log).toContainEqual({ russian: 'drill', by: 'menu' }); expect(said).toEqual([])
    r.conv.onClient({ type: 'russian' }); await tick() // a drill is running: nothing
    expect(r.requested).toEqual([START]); expect(r.log.filter((x) => (x as { russian?: string }).russian === 'drill')).toHaveLength(1)
    await played(r, START, 1)
    expect(r.requested).toEqual([START, 'How are you?'])
    expect(r.ofType('show').at(-1)).toMatchObject({ card: { lines: ['How are you?'] } })
    expect(said).not.toContain('james')
  })
  it('the menu\'s Russian tile during her reply does nothing (review P2: no second turn over a live one)', async () => {
    const R = fake([{ mode: 'test', card: card(1) }]); const r = rig({ russian: R.deps })
    hf(r, 'What time is it?'); await tick(); expect(r.models).toHaveLength(1)
    r.conv.onClient({ type: 'russian' }); await tick()
    expect(r.requested).not.toContain(START); expect(r.log.filter((x) => (x as { russian?: string }).russian === 'drill')).toEqual([])
  })
  it('the menu\'s Russian tile with no russian wired does nothing', async () => {
    const r = rig(); r.conv.onClient({ type: 'hold', auto: true }); r.conv.onClient({ type: 'russian' }); await tick()
    expect(r.requested).toEqual([]); expect(r.models).toHaveLength(0); expect(r.log.filter((x) => 'russian' in (x as object))).toEqual([])
  })
  it('push to talk, or no russian wired: "Russian" is a normal model turn', () => {
    const R = fake([]); const p = rig({ russian: R.deps }); p.fx('StartOfTurn'); p.fx('EndOfTurn', 'Russian'); expect(p.models).toHaveLength(1)
    const n = rig(); hf(n, 'Russian'); expect(n.models).toHaveLength(1)
  })

  describe('"what\'s this in Russian?"', () => {
    const LINE = "Hold it up to the front camera, I'll look in 3, 2, 1."
    const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)])
    const lineSaid = async (r: Rig) => { r.voices.get(LINE)!.push(48000); r.voices.get(LINE)!.end(); await tick() }
    it('the English line, then the tail clause from its saved clip, and a card', async () => {
      const R = fake([], async () => ({ en: 'a cup', ru: 'ча\u0301шка', say: 'ча\u0301шка' })); const r = rig({ russian: R.deps })
      hf(r, "What's this in Russian?"); await tick(); expect(r.requested).toEqual([LINE]); await lineSaid(r)
      r.conv.onClient({ type: 'photo', turn: 1, jpegBase64: JPEG.toString('base64') }); await tick()
      expect(r.requested).toEqual([LINE, "That's a cup. In Russian:", 'ча\u0301шка'])
      expect(r.ofType('show').at(-1)).toMatchObject({ turn: 1, card: { heading: 'a cup', lines: ['ча\u0301шка', 'chAshka'] } })
    })
    it('a null object says it cannot name it', async () => {
      const R = fake([], async () => null); const r = rig({ russian: R.deps })
      hf(r, 'what is this in Russian'); await tick(); await lineSaid(r)
      r.conv.onClient({ type: 'photo', turn: 1, jpegBase64: JPEG.toString('base64') }); await tick()
      expect(r.requested.at(-1)).toBe("I can't name that one in Russian yet.")
    })
    it('"what\'s this?" still takes the old look path', async () => {
      const look = vi.fn(async () => 'A mug.'); const R = fake([], async () => ({ en: 'a cup', ru: 'чашка', say: 'чашка' })); const r = rig({ russian: R.deps, look })
      hf(r, "what's this?"); await tick(); await lineSaid(r)
      r.conv.onClient({ type: 'photo', turn: 1, jpegBase64: JPEG.toString('base64') }); await tick()
      expect(look).toHaveBeenCalledTimes(1)
    })
    it('while cooking, "what\'s this in Russian" is still the object game', async () => {
      const R = fake([], async () => ({ en: 'a cup', ru: 'чашка', say: 'чашка' })); const jpegs: Buffer[] = []
      const C: Cook = { ...newCook(buildRecipe({ title: 'T', ingredients: [{ id: 'basil', item: 'basil', qty: '', kcal: 0, proteinG: 0 }], slides: [{ text: 'Go' }, { text: 'Go on' }, { text: 'Go again' }] }, 2), '', 'c1'), step: 1, reached: 1, started: true }
      const r = rig({ russian: R.deps, cook: { get: () => C, set: () => {}, write: async () => null, look: async (j) => { jpegs.push(j); return { line: 'x', cook: C, ticked: null } } } })
      hf(r, "What's this in Russian?"); await tick(); await lineSaid(r)
      r.conv.onClient({ type: 'photo', turn: 1, jpegBase64: JPEG.toString('base64') }); await tick()
      expect(jpegs).toEqual([]); expect(r.requested).toContain("That's a cup. In Russian:")
    })
  })
})

describe('visemes (mouth shapes for the desk)', () => {
  // One clause: [visemes?, 1 s of audio], then the reply ends. Returns what the client got and when the drain backstop let go.
  const run = async (withVisemes: boolean) => {
    const r = rig()
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'hi')
    r.last().h.text('Hello Robin.'); r.last().h.end(true)
    await tick()
    const v = r.voices.get('Hello Robin.')!
    if (withVisemes) v.vis([[0, 'mbp'], [80, 'ai']])
    v.push(48000)
    await tick()
    if (withVisemes) v.vis([[900, 'rest']])
    v.end()
    await tick()
    let doneAt = 0
    while (r.ofType('state').at(-1)!.state === 'speaking' && doneAt < 60_000) { r.advance(50); doneAt += 50 }
    return { r, doneAt, bytes: r.audio.reduce((n, b) => n + b.length, 0) }
  }
  it('the client gets the clause, then its visemes, then the audio', async () => {
    const { r } = await run(true)
    const order = r.events.filter((e) => e === 'j:clause' || e === 'j:visemes' || e === 'a')
    expect(order).toEqual(['j:clause', 'j:visemes', 'a', 'j:visemes'])
    expect(r.ofType('visemes')).toEqual([{ type: 'visemes', turn: 1, list: [[0, 'mbp'], [80, 'ai']] }, { type: 'visemes', turn: 1, list: [[900, 'rest']] }])
  })
  it('bytes sent and the play end are the same as an audio-only run', async () => {
    const a = await run(true), b = await run(false)
    expect(a.bytes).toBe(48000); expect(a.bytes).toBe(b.bytes)
    expect(a.doneAt).toBeGreaterThan(0); expect(a.doneAt).toBe(b.doneAt)
    expect(a.r.audio.map((x) => x.length)).toEqual(b.r.audio.map((x) => x.length))
    expect(b.r.ofType('visemes')).toEqual([])
  })
  it('visemes alone do not count as her first sound', async () => {
    const r = rig()
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'hi')
    r.last().h.text('Hello Robin. How are you'); await tick()
    r.voices.get('Hello Robin.')!.vis([[0, 'mbp']]); await tick()
    expect(r.ofType('state').at(-1)!.state).toBe('thinking')
    expect(r.ofType('clause')).toEqual([])
  })
})

describe('elevenVoice: the with-timestamps stream', () => {
  const b64 = (n: number) => Buffer.alloc(n, 1).toString('base64')
  const line = (audio: number, chars: string, from: number) => JSON.stringify({
    audio_base64: b64(audio),
    alignment: chars ? { characters: [...chars], character_start_times_seconds: [...chars].map((_, i) => from + i * 0.1), character_end_times_seconds: [...chars].map((_, i) => from + (i + 1) * 0.1) } : null,
  })
  const collect = async (chunks: string[]) => {
    const urls: string[] = [], bodies: string[] = []
    const fakeFetch = (async (url: string, init: { body: string }) => {
      urls.push(url); bodies.push(init.body)
      return { status: 200, body: (async function* () { for (const c of chunks) yield new TextEncoder().encode(c) })() }
    }) as unknown as typeof fetch
    const out: (Buffer | { visemes: [number, Viseme][] })[] = []
    for await (const x of elevenVoice({ key: 'k', voiceId: () => 'V1', model: 'm1', fetch: fakeFetch }).stream('Ma to.', new AbortController().signal)) out.push(x)
    return { out, urls, bodies }
  }
  const kinds = (out: (Buffer | { visemes: [number, Viseme][] })[]) => out.map((x) => (Buffer.isBuffer(x) ? `a${x.length}` : `v:${x.visemes.map(([t, s]) => `${t}${s}`).join(',')}`))
  const whole = [line(100, 'Ma ', 0), line(200, 'to.', 0.3), line(50, '', 0)].join('\n\n') + '\n'

  it('asks the with-timestamps endpoint with the same body', async () => {
    const { urls, bodies } = await collect([whole])
    expect(urls).toEqual(['https://api.elevenlabs.io/v1/text-to-speech/V1/stream/with-timestamps?output_format=pcm_24000'])
    expect(JSON.parse(bodies[0])).toEqual({ text: 'Ma to.', model_id: 'm1' })
  })
  it('a JSON line cut across two network chunks gives its visemes once and its audio once, visemes first, the rest last', async () => {
    const cut = whole.indexOf('audio_base64', 10) + 20 // inside the second line's audio
    const split = kinds((await collect([whole.slice(0, cut), whole.slice(cut)])).out)
    expect(split).toEqual(kinds((await collect([whole])).out))
    expect(split).toEqual(['v:0mbp', 'a100', 'v:100ai,300e', 'a200', 'a50', 'v:400o,600rest'])
  })
  it('no timings at all: audio only, no shapes', async () => {
    expect(kinds((await collect([[line(100, '', 0), line(50, '', 0)].join('\n') + '\n'])).out)).toEqual(['a100', 'a50'])
  })
  it('a last line with no newline after it is still read', async () => {
    expect(kinds((await collect([whole.trimEnd()])).out)).toEqual(['v:0mbp', 'a100', 'v:100ai,300e', 'a200', 'a50', 'v:400o,600rest'])
  })
})

describe('talk speed hooks (prepare, wake, eot)', () => {
  const instant = (o: { line?: string; ok?: boolean; slow?: boolean } = {}) => {
    let done!: (v: { ok: boolean; line: string }) => void, early!: (v: 'slow') => void
    const d = new Promise<{ ok: boolean; line: string }>((r) => { done = r })
    const e = new Promise<'slow'>((r) => { early = r })
    const prep = { opener: '', instant: { action: { type: 'lights', on: false } as never, early: e, done: d } }
    return { prep, done: () => done({ ok: o.ok ?? true, line: o.line ?? 'Lights off.' }), early: () => early('slow') }
  }
  const say = async (r: Rig, text: string) => { r.fx('StartOfTurn'); r.fx('Update', text); r.fx('EndOfTurn', text); await tick() }

  it('instant prep: model.start never called, first spoken line is done.line', async () => {
    const i = instant()
    const r = rig({ prepare: async () => i.prep })
    await say(r, 'lights out')
    i.done(); await tick(); await tick()
    expect(r.models).toHaveLength(0)
    expect(r.acts).toHaveLength(0)
    expect(r.requested).toEqual(['Lights off.'])
  })
  it('instant run slower than early: "One sec." first, then the line', async () => {
    const i = instant()
    const r = rig({ prepare: async () => i.prep })
    await say(r, 'lights out')
    i.early(); await tick(); await tick()
    expect(r.requested).toEqual(['One sec.'])
    i.done(); await tick(); await tick()
    expect(r.requested).toEqual(['One sec.', 'Lights off.'])
  })
  it('failed device: the failure line is spoken, never a confirm', async () => {
    const i = instant({ ok: false, line: "Couldn't reach it. Try again in a minute." })
    const r = rig({ prepare: async () => i.prep })
    await say(r, 'lights out')
    i.done(); await tick(); await tick()
    expect(r.requested).toEqual(["Couldn't reach it. Try again in a minute."])
  })
  it('instant turn is recorded: his words and her line', async () => {
    const rec: string[] = []
    const i = instant()
    const r = rig({ prepare: async () => i.prep, record: (w, t) => rec.push(`${w}:${t}`) })
    await say(r, 'lights out')
    i.done(); await tick(); await tick()
    expect(rec).toEqual(['james:lights out', 'lily:Lights off.'])
  })
  it('after an instant device turn ("Lights off.") a bare "stop" is still a real ask (review 2026-11-16)', async () => {
    const i = instant()
    let preps = 0
    const r = rig({ prepare: async () => (++preps === 1 ? i.prep : null as never) })
    await say(r, 'lights out')
    i.done(); await tick(); await tick()
    await finishVoices(r, 'Lights off.')
    r.conv.onClient({ type: 'drained', turn: 1 })
    r.advance(2000)
    await say(r, 'stop')
    expect(preps).toBe(2)
    expect(r.models).toHaveLength(1)
  })
  it('chat reply, then an instant device turn, then a quick "stop": stop is for the device (review r2 F1)', async () => {
    const i = instant()
    let preps = 0
    const r = rig({ prepare: async () => (++preps === 2 ? i.prep : null as never) })
    await say(r, 'hi there')
    r.last().h.text('Hello Robin.'); r.last().h.end(true); await tick()
    await finishVoices(r, 'Hello Robin.')
    r.conv.onClient({ type: 'drained', turn: 1 })
    await say(r, 'lights out')
    i.done(); await tick(); await tick()
    await finishVoices(r, 'Lights off.')
    r.conv.onClient({ type: 'drained', turn: 2 })
    await say(r, 'stop')
    expect(preps).toBe(3)
    expect(r.ofType('ended')).toHaveLength(0)
  })
  it('prep null: the model starts as today', async () => {
    const r = rig({ prepare: async () => null as never })
    await say(r, 'hi there')
    expect(r.models).toHaveLength(1)
  })
  it('act turn says prep.opener instead of "On it."', async () => {
    const r = rig({ prepare: async () => ({ opener: 'Right away.', instant: null }) })
    await say(r, 'add buy milk')
    r.last().h.text('ACT\n'); await tick()
    expect(r.requested).toEqual(['Right away.'])
  })
  it('prepare throws: the turn still runs on the slow path with "On it."', async () => {
    const r = rig({ prepare: async () => { throw new Error('jev') } })
    await say(r, 'add buy milk')
    r.last().h.text('ACT\n'); await tick()
    expect(r.requested).toEqual(['On it.'])
  })
  it('turn ends while prepare is pending: mayRun says no, so the device never runs', async () => {
    let gate!: () => boolean, resolve!: (p: never) => void
    const r = rig({ prepare: (_w, _t, mayRun) => { gate = mayRun!; return new Promise((res) => { resolve = res as never }) } })
    await say(r, 'lights out')
    r.conv.end('bye'); await tick()
    expect(gate()).toBe(false)
    resolve({ opener: '', instant: null } as never); await tick()
    expect(r.models).toHaveLength(0)
  })
  it('voice cap spent before the instant action: session ends, mayRun says no', async () => {
    let gate!: () => boolean
    let ran = false
    const r = rig({ prepare: async (_w, _t, mayRun) => { gate = mayRun!; ran = mayRun!(); return { opener: '', instant: null } } })
    r.setBudget(0)
    await say(r, 'lights out'); await tick()
    expect(ran).toBe(false)
    expect(gate()).toBe(false)
    expect(r.ofType('error')).toEqual([{ type: 'error', message: 'Daily voice limit reached' }])
    expect(r.models).toHaveLength(0)
  })
  it('voice cap spent before an act turn: the free opener does not hide it, no act runs', async () => {
    const r = rig({ prepare: async () => ({ opener: 'On it.', instant: null }) })
    await say(r, 'add buy milk')
    r.setBudget(0)
    r.last().h.text('ACT\n'); await tick()
    expect(r.acts).toHaveLength(0)
    expect(r.ofType('error')).toEqual([{ type: 'error', message: 'Daily voice limit reached' }])
  })
  const WX = 'Tomorrow: light rain, 9 to 12 degrees.'
  const wxPrep = () => ({ opener: '', instant: { kind: 'weather' as const, early: new Promise<'slow'>(() => {}), done: Promise.resolve({ ok: true, line: WX }) } })
  it('weather lane: a spent voice cap ends the session, no forecast is said', async () => {
    const r = rig({ prepare: async (_w, _t, mayRun) => (mayRun!() ? wxPrep() : { opener: '', instant: null }) as never })
    r.setBudget(0)
    await say(r, 'what is the weather'); await tick()
    expect(r.requested).not.toContain(WX)
    expect(r.reserved).not.toContain(WX)
    expect(r.ofType('error')).toEqual([{ type: 'error', message: 'Daily voice limit reached' }])
    expect(r.models).toHaveLength(0)
  })
  it('weather lane: hands-free shows the desk weather card', async () => {
    const r = rig({ card: async () => null, prepare: async () => wxPrep() as never })
    r.conv.onClient({ type: 'hold', auto: true } as never)
    r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', 'will it rain'); await tick(); await tick()
    expect(r.ofType('show').some((m) => (m as { card: { kind: string } }).card.kind === 'weather')).toBe(true)
  })
  it('weather lane: a bare "stop" right after the forecast stays silent', async () => {
    let preps = 0
    const r = rig({ prepare: async () => (++preps === 1 ? wxPrep() : null) as never })
    await say(r, 'weather tomorrow'); await tick(); await tick()
    expect(r.requested).toContain(WX)
    await finishVoices(r, WX); r.conv.onClient({ type: 'drained', turn: 1 } as never); await tick()
    r.advance(2000)
    await say(r, 'stop'); await tick()
    expect(preps).toBe(1)
    expect(r.models).toHaveLength(0)
  })
  it('instant lane: the turn gets the instant mark and first_audio when the line plays', async () => {
    const i = instant()
    const r = rig({ prepare: async () => i.prep })
    await say(r, 'lights out')
    i.done(); await tick(); await tick()
    r.voices.get('Lights off.')!.push(4800); await tick()
    const t = Object.values(r.timing())[0]
    expect(t).toHaveProperty('instant')
    expect(t).toHaveProperty('first_audio')
  })
  it('voice cap runs out after the device ran: the result line is still spoken and counted', async () => {
    const i = instant({ line: 'Living room heater on, set 21°, room 19°.' })
    const r = rig({ prepare: async () => i.prep })
    await say(r, 'living room heater on')
    r.setBudget(0)
    i.done(); await tick(); await tick()
    expect(r.ofType('error')).toEqual([])
    expect(r.reserved).toContain('Living room heater on, set 21 degrees, room 19 degrees.')
    expect(r.ofType('ended')).toEqual([])
  })
  it('voice cap runs out during a slow instant action: "One sec." is skipped, the result is still spoken', async () => {
    const i = instant()
    const r = rig({ prepare: async () => i.prep })
    await say(r, 'lights out')
    r.setBudget(0)
    i.early(); await tick(); await tick()
    expect(r.ofType('ended')).toEqual([])
    i.done(); await tick(); await tick()
    expect(r.ofType('error')).toEqual([])
    expect(r.reserved).toContain('Lights off.')
  })
  it('voice cap runs out during an act: the result is still spoken', async () => {
    const r = rig()
    await actTurn(r, 'start a session')
    r.voices.get('On it.')!.push(48000); await tick()
    r.setBudget(0)
    expect(r.ofType('ended')).toEqual([])
    r.acts[0].done('Session started.'); await tick(); await tick()
    expect(r.ofType('error')).toEqual([])
    expect(r.reserved).toContain('Session started.')
  })
  it('voice cap: a confirm question is never forced past the cap', async () => {
    const ASK = 'Start a new session to clean and archive everything in the vault?'
    const r = rig()
    await actTurn(r, 'start a session')
    await finishVoices(r, 'On it.')
    r.setBudget(0)
    void r.acts[0].confirm(ASK); await tick(); await tick()
    expect(r.reserved).not.toContain(ASK)
  })
  it('wake is called once per session open', () => {
    const r = rig()
    expect(r.wakes()).toBe(1)
  })
  it('hands-free EndOfTurn marks eot on the turn timer', async () => {
    const r = rig()
    r.conv.onClient({ type: 'hold', auto: true } as never)
    r.fxRaw('StartOfTurn'); r.fxRaw('Update', 'hello'); r.fxRaw('EndOfTurn', 'hello')
    r.last().h.text('Hello Robin. How are you'); await tick()
    r.voices.get('Hello Robin.')!.push(48000); await tick()
    expect(Object.values(r.timing())[0]).toHaveProperty('eot')
  })
  it('attachTalk forwards prepare and wake to the session', async () => {
    const calls: string[] = []
    const { flux, connect } = await sockRig(true, { prepare: async (w) => { calls.push(`prepare:${w}`); return { opener: '', instant: null } }, wake: () => { calls.push('wake') } })
    const { ws } = connect('/api/voice/talk')
    await new Promise((r) => ws.once('open', r))
    await until(() => !!flux.sock)
    expect(calls).toEqual(['wake'])
    ws.send(JSON.stringify({ type: 'hold' })); ws.send(JSON.stringify({ type: 'release' }))
    await new Promise((r) => setTimeout(r, 50))
    flux.sock!.send(JSON.stringify({ type: 'TurnInfo', event: 'EndOfTurn', transcript: 'lights out' }))
    await until(() => calls.includes('prepare:lights out'))
  })
  it('attachTalk forwards quiet to the session: a hands-free hold is told the mode', async () => {
    const { flux, connect } = await sockRig(true, { quiet: { get: () => true, set: () => {} } })
    const { ws, seen } = connect('/api/voice/talk')
    await new Promise((r) => ws.once('open', r))
    await until(() => !!flux.sock)
    ws.send(JSON.stringify({ type: 'hold', auto: true }))
    await until(() => seen.msgs.includes('{"type":"quiet","on":true}'))
  })
})

describe('timed progress while an action runs', () => {
  it('an act that takes 10 s gives progress updates after the opener, then the result', async () => {
    const r = rig()
    await actTurn(r); await finishVoices(r, 'On it.')
    r.advance(10_000); await tick()
    expect(r.requested.slice(0, 3)).toEqual(['On it.', PROGRESS_LINES.normal[0][0], PROGRESS_LINES.normal[1][0]])
    await finishVoices(r, PROGRESS_LINES.normal[0][0], PROGRESS_LINES.normal[1][0])
    r.acts[0].done('Added.'); await tick()
    expect(r.requested.slice(-2)).toEqual([OK, 'Added.'])
  })
})

describe('hand-off bridge', () => {
  it('a returned failure line gets a miss bridge', async () => {
    const r = rig()
    await actTurn(r); await finishVoices(r, 'On it.')
    r.acts[0].done("Couldn't reach the lamp."); await tick()
    expect(BRIDGES['On it.'].miss).toContain(r.requested[1])
    expect(r.requested[2]).toBe("Couldn't reach the lamp.")
  })
  it('a partial device failure gets a miss bridge and its line is still shown', async () => {
    const r = rig()
    await actTurn(r); await finishVoices(r, 'On it.')
    r.acts[0].done("2 of 3 off. Kitchen didn't answer.", [], true); await tick()
    expect(BRIDGES['On it.'].miss).toContain(r.requested[1])
    expect(r.ofType('actDone')[0]).toMatchObject({ text: "2 of 3 off. Kitchen didn't answer." })
  })
  it('the same line without the failed flag keeps the ok bridge', async () => {
    const r = rig()
    await actTurn(r); await finishVoices(r, 'On it.')
    r.acts[0].done("2 of 3 off. Kitchen didn't answer.", []); await tick()
    expect(r.requested[1]).toBe(OK)
  })
  it('bridge is its own clause between the opener and the result', async () => {
    const r = rig()
    await actTurn(r); await finishVoices(r, 'On it.')
    r.acts[0].done('Lights off.'); await tick()
    expect(r.requested).toEqual(['On it.', OK, 'Lights off.'])
    expect(OK).toBe(BRIDGES['On it.'].ok[0])
  })
  it('empty result: no bridge', async () => {
    const r = rig()
    await actTurn(r); await finishVoices(r, 'On it.')
    r.acts[0].done(''); await tick()
    expect(r.requested).toEqual(['On it.'])
  })
  it('dropped result (session over): no lone bridge', async () => {
    const r = rig()
    await actTurn(r); await finishVoices(r, 'On it.')
    r.conv.end('end')
    r.acts[0].done('Added.'); await tick()
    expect(r.requested).toEqual(['On it.'])
  })
  it('two act turns in a row get different bridges', async () => {
    const r = rig()
    await actTurn(r); await finishVoices(r, 'On it.')
    r.acts[0].done('A.'); await tick(); await finishVoices(r, OK, 'A.')
    r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
    await actTurn(r, 'add eggs'); await finishVoices(r, 'On it.')
    r.acts[1].done('B.'); await tick()
    const second = r.requested.at(-2)!
    expect(BRIDGES['On it.'].ok).toContain(second)
    expect(second).not.toBe(OK)
    expect(r.requested.at(-1)).toBe('B.')
  })
  it('a bridge whose voice fails is skipped: no error, the result still plays and carries the timer', async () => {
    const r = rig()
    await actTurn(r); await finishVoices(r, 'On it.')
    r.acts[0].timer!.mark('act_ingest'); r.acts[0].timer!.mark('act_speak')
    r.acts[0].done('Lights off.'); await tick()
    r.voices.get(OK)!.fail(); await tick()
    expect(r.ofType('error')).toEqual([])
    expect(r.requested).toContain('Lights off.')
    expect(r.timing()).toEqual({})
    r.advance(250); r.voices.get('Lights off.')!.push(4800); await tick()
    expect(r.timing().t1.act_first_audio).toBe(250)
  })
  it('a skipped bridge is not part of what she said', async () => {
    const r = rig()
    await actTurn(r); await finishVoices(r, 'On it.')
    r.acts[0].done('Lights off.'); await tick()
    r.voices.get(OK)!.fail(); await tick(); await finishVoices(r, 'Lights off.')
    r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
    expect(r.log.at(-1)).toMatchObject({ replyChars: 'On it. Lights off.'.length })
  })
  it('a bridge that streams no audio is not part of what she said', async () => {
    const r = rig()
    await actTurn(r); await finishVoices(r, 'On it.')
    r.acts[0].done('Lights off.'); await tick()
    r.voices.get(OK)!.end(); await tick(); await finishVoices(r, 'Lights off.')
    r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
    expect(r.log.at(-1)).toMatchObject({ replyChars: 'On it. Lights off.'.length })
  })
  it('an opener whose voice fails still gets the action result spoken', async () => {
    const r = rig()
    await actTurn(r)
    r.voices.get('On it.')!.fail(); await tick()
    r.acts[0].done('Lights off.'); await tick()
    expect(r.requested).toContain('Lights off.')
  })
})

describe('quick cards in the talk session', () => {
  const hf = (r: Rig, said: string) => { r.conv.onClient({ type: 'hold', auto: true }); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', said) }
  const say = async (r: Rig, text: string) => { r.fx('StartOfTurn'); r.fx('Update', text); r.fx('EndOfTurn', text); await tick() }
  const LINE = '6 in the spa.'
  const SPA: Card = { kind: 'app', app: 'spa', state: 'ok', heading: 'Spa', lines: [LINE], data: { spa: { headcount: 6 } } }
  const cardPrep = () => ({ opener: '', instant: { kind: 'card' as const, card: SPA, early: new Promise<'slow'>(() => {}), done: Promise.resolve({ ok: true, line: LINE }) } })

  it('hands-free, talk mode: the card is sent before the line; no model; the timing has a card stage', async () => {
    const r = rig({ prepare: async () => cardPrep() })
    hf(r, 'spa'); await tick(); await tick()
    r.voices.get(LINE)!.push(4800); await tick()
    expect(r.ofType('show')).toEqual([{ type: 'show', turn: 1, card: SPA, final: true }])
    expect(r.ofType('clause').map((m) => m.text)).toEqual([LINE])
    expect(r.events.indexOf('j:show')).toBeLessThan(r.events.indexOf('j:clause'))
    expect(r.requested).toEqual([LINE])
    expect(r.models).toHaveLength(0); expect(r.acts).toHaveLength(0)
    const t = Object.values(r.timing())[0]
    expect(t).toHaveProperty('card'); expect(t).toHaveProperty('first_audio'); expect(t).not.toHaveProperty('instant')
  })
  it('quiet mode: the card only. No reply card, no voice asked for or reserved, a quiet turnDone', async () => {
    const r = rig({ quiet: true, prepare: async () => cardPrep() })
    hf(r, 'spa'); await tick(); await tick()
    expect(r.ofType('show')).toEqual([{ type: 'show', turn: 1, card: SPA, final: true }])
    expect(r.requested).toEqual([]); expect(r.reserved).toEqual([]); expect(r.audio).toHaveLength(0)
    expect(r.ofType('turnDone')).toEqual([{ type: 'turnDone', turn: 1, quiet: true }])
    expect(r.models).toHaveLength(0)
  })
  it('push to talk: the line is spoken, no card is sent', async () => {
    const r = rig({ prepare: async () => cardPrep() })
    await say(r, 'spa'); await tick(); await tick()
    expect(r.requested).toEqual([LINE])
    expect(r.ofType('show')).toEqual([])
  })
  const LOADING: Card = { kind: 'calendar', state: 'loading', heading: 'Tomorrow', lines: [] }
  const CALT: Card = { kind: 'calendar', state: 'ok', heading: 'Tomorrow', lines: ['09:30 Dentist'] }
  const CAL_LINE = '1 thing tomorrow.'
  const calPrep = () => {
    let land!: () => void
    const built = new Promise<void>((res) => { land = res })
    return { land, prep: { opener: '', instant: { kind: 'card' as const, card: LOADING, later: built.then(() => CALT), early: new Promise<'slow'>(() => {}), done: built.then(() => ({ ok: true, line: CAL_LINE })) } } }
  }
  it('calendar card: loading at once, then the final card and the line; no model', async () => {
    const c = calPrep()
    const r = rig({ prepare: async () => c.prep })
    hf(r, "what's on my calendar tomorrow"); await tick(); await tick()
    expect(r.ofType('show')).toEqual([{ type: 'show', turn: 1, card: LOADING, final: false }])
    expect(r.requested).toEqual([])
    c.land(); await tick(); await tick()
    expect(r.ofType('show')[1]).toEqual({ type: 'show', turn: 1, card: CALT, final: true })
    expect(r.requested).toEqual([CAL_LINE]); expect(r.models).toHaveLength(0)
  })
  it('calendar card in quiet mode: both cards, no voice, no reply card', async () => {
    const c = calPrep()
    const r = rig({ quiet: true, prepare: async () => c.prep })
    hf(r, "what's on my calendar tomorrow"); await tick(); await tick()
    c.land(); await tick(); await tick()
    expect(r.ofType('show').map((m) => m.card)).toEqual([LOADING, CALT])
    expect(r.requested).toEqual([]); expect(r.reserved).toEqual([])
    expect(r.ofType('turnDone')).toEqual([{ type: 'turnDone', turn: 1, quiet: true }])
  })
  it('prepare is told whether this is the desk', async () => {
    const seen: unknown[] = []
    const prepare = async (_w: string, _t?: unknown, _m?: unknown, _f?: unknown, _a?: unknown, desk?: boolean) => { seen.push(desk); return { opener: '', instant: null } }
    const r = rig({ prepare: prepare as never })
    hf(r, 'hello'); await tick(); await tick()
    expect(seen).toEqual([true])
    const r2 = rig({ prepare: prepare as never })
    await say(r2, 'hello')
    expect(seen).toEqual([true, false])
  })
  it('the timing record of a calendar card turn names the card calendar', async () => {
    const c = calPrep()
    const r = rig({ prepare: async () => c.prep })
    hf(r, "what's on my calendar tomorrow"); await tick(); await tick()
    c.land(); await tick(); await tick()
    await finishVoices(r, CAL_LINE); r.conv.onClient({ type: 'drained', turn: 1 } as never); await tick()
    expect(r.ofType('timing')[0].card).toBe('calendar')
  })
  it('a spent voice cap does not stop the line being a normal reply: it is never forced past the cap', async () => {
    const r = rig({ prepare: async () => cardPrep() })
    r.setBudget(0)
    await say(r, 'spa'); await tick(); await tick()
    expect(r.reserved).not.toContain(LINE)
    expect(r.ofType('error')).toEqual([{ type: 'error', message: `Daily voice limit reached. ${LINE}` }])
  })
  it('a bare "stop" right after a card turn stays silent', async () => {
    let preps = 0
    const r = rig({ prepare: async () => (++preps === 1 ? cardPrep() : null) as never })
    await say(r, 'spa'); await tick(); await tick()
    expect(r.requested).toContain(LINE)
    await finishVoices(r, LINE); r.conv.onClient({ type: 'drained', turn: 1 } as never); await tick()
    r.advance(2000)
    await say(r, 'stop'); await tick()
    expect(preps).toBe(1)
    expect(r.models).toHaveLength(0)
  })

  const action = (a: Record<string, unknown>, line: string) => {
    let done!: (v: { ok: boolean; line: string }) => void
    const d = new Promise<{ ok: boolean; line: string }>((res) => { done = res })
    return { prep: { opener: '', instant: { action: a as never, early: new Promise<'slow'>(() => {}), done: d } }, done: (ok = true) => done({ ok, line }) }
  }
  const HV: Card = { kind: 'app', app: 'hoover', state: 'ok', heading: 'Hoover', lines: [], data: { state: { status: 'Cleaning', battery: 90, rooms: [], active: [] } } }
  const CLEAN = 'Cleaning the kitchen.'

  it.each([{ type: 'hoover_clean', rooms: ['Kitchen'] }, { type: 'hoover_start' }])('hoover action $type ok: the loading card at once, the line is not held, then the hoover card as final', async (a) => {
    const i = action(a, CLEAN)
    let land!: (c: Card) => void
    const hooverCard = vi.fn(() => new Promise<Card>((res) => { land = res }))
    const r = rig({ prepare: async () => i.prep, hooverCard })
    hf(r, 'hoover kitchen'); await tick(); await tick()
    expect(r.ofType('show')).toEqual([{ type: 'show', turn: 1, card: HOOVER_LOADING, final: false }])
    expect(hooverCard).not.toHaveBeenCalled() // the state is read after the action, not before
    i.done(); await tick(); await tick()
    expect(hooverCard).toHaveBeenCalledTimes(1)
    expect(r.audio).toEqual([CHIME]) // the ding goes out while the card is still loading
    expect(r.requested).toEqual([])
    expect(r.ofType('show')).toHaveLength(1)
    land(HV); await tick()
    expect(r.ofType('show')[1]).toEqual({ type: 'show', turn: 1, card: HV, final: true })
    r.advance(CARD_BUDGET_MS)
    expect(r.ofType('show')).toHaveLength(2)
  })
  it('a hoover action that failed: the error card as final (the state is read once, only to spot the trial)', async () => {
    const i = action({ type: 'hoover_start' }, "Couldn't reach it. Try again in a minute.")
    const hooverCard = vi.fn(async () => HV)
    const r = rig({ prepare: async () => i.prep, hooverCard })
    hf(r, 'hoover'); await tick(); await tick()
    i.done(false); await tick(); await tick()
    expect(hooverCard).toHaveBeenCalledTimes(1)
    expect(r.ofType('show').map((m) => [m.card, m.final])).toEqual([[HOOVER_LOADING, false], [HOOVER_ERROR, true]])
  })

  it('a hoover action that failed because the Tuya trial ended: the trial card as final', async () => {
    const i = action({ type: 'hoover_start' }, 'Your free Tuya cloud trial has ended.')
    const r = rig({ prepare: async () => i.prep, hooverCard: async () => HOOVER_TRIAL_CARD })
    hf(r, 'hoover'); await tick(); await tick()
    i.done(false); await tick(); await tick()
    expect(r.ofType('show').map((m) => [m.card, m.final])).toEqual([[HOOVER_LOADING, false], [HOOVER_TRIAL_CARD, true]])
  })
  it('a hoover card that never lands: the error card at the card budget, and a late card is dropped', async () => {
    const i = action({ type: 'hoover_start' }, 'Cleaning the whole house.')
    let land!: (c: Card) => void
    const r = rig({ prepare: async () => i.prep, hooverCard: () => new Promise<Card>((res) => { land = res }) })
    hf(r, 'hoover'); await tick(); await tick()
    i.done(); await tick(); await tick()
    r.advance(CARD_BUDGET_MS - 1)
    expect(r.ofType('show')).toHaveLength(1)
    r.advance(1)
    expect(r.ofType('show')[1]).toEqual({ type: 'show', turn: 1, card: HOOVER_ERROR, final: true })
    land(HV); await tick()
    expect(r.ofType('show')).toHaveLength(2)
  })
  it('a hooverCard that rejects: the error card', async () => {
    const i = action({ type: 'hoover_start' }, 'Cleaning the whole house.')
    const r = rig({ prepare: async () => i.prep, hooverCard: async () => { throw new Error('boom') } })
    hf(r, 'hoover'); await tick(); await tick()
    i.done(); await tick(); await tick()
    expect(r.ofType('show')[1]).toEqual({ type: 'show', turn: 1, card: HOOVER_ERROR, final: true })
  })
  it('a lights action, a hoover dock, and a hoover clean by push to talk show no app card', async () => {
    for (const [a, handsFree] of [[{ type: 'lights', on: false }, true], [{ type: 'hoover_dock' }, true], [{ type: 'hoover_start' }, false]] as const) {
      const i = action(a, 'Done.')
      const hooverCard = vi.fn(async () => HV)
      const r = rig({ prepare: async () => i.prep, hooverCard })
      if (handsFree) hf(r, 'x'); else await say(r, 'x')
      await tick(); await tick(); i.done(); await tick(); await tick()
      expect(r.ofType('show')).toEqual(handsFree ? [{ type: 'show', turn: 1, card: { kind: 'reply', state: 'ok', heading: '', lines: ['Done.'], holdMs: 3000, keep: true }, final: true }] : []) // no app card; the desk ding has its caption
      expect(hooverCard).not.toHaveBeenCalled()
      expect(r.requested).toEqual(handsFree ? [] : ['Done.']) // the desk dings; push to talk still speaks
      expect(r.audio).toEqual(handsFree ? [CHIME] : [])
    }
  })
})

describe('menu app picks (the desk menu tiles)', () => {
  const spa: Card = { kind: 'app', app: 'spa', state: 'ok', heading: 'Spa', lines: ['4 in the spa.'], data: {} }
  const weather: Card = { kind: 'weather', state: 'ok', heading: 'Weather', lines: ['Now 9°C'], rows: [['13:00', '10°C', '40%']] }
  const picked: string[] = []
  const mk = async (app: string) => { picked.push(app); return app === 'weather' ? weather : spa }
  const pick = async (r: Rig, app: unknown) => { r.conv.onClient({ type: 'hold', auto: true }); r.conv.onClient({ type: 'app', app } as never); await tick() }

  it('a spa pick sends one sticky show held 5 minutes, and logs it', async () => {
    const r = rig({ menuCard: mk, screen: createOnScreen() })
    await pick(r, 'spa')
    const shows = r.ofType('show')
    expect(shows).toHaveLength(1)
    expect(shows[0]).toMatchObject({ final: true, card: { app: 'spa', sticky: true, holdMs: 300_000 } })
    expect(r.log).toContainEqual({ menu: 'app', app: 'spa' })
    expect(r.models).toHaveLength(0)
  })
  it('the next voice turn (a new session) is told what is on screen; 6 minutes later it is not', async () => {
    const screen = createOnScreen()
    const a = rig({ menuCard: mk, screen }); await pick(a, 'spa')
    const b = rig({ screen }); await firstTurn(b, 'is it busy')
    expect(b.models[0].system).toContain('On screen now ({owner} is looking at it): Spa 4 in the spa.')
    screen.set({ ...screen.get()!, at: -6 * 60_000 }) // the same card, six minutes old (a rig's clock starts at 0)
    const c = rig({ screen }); await firstTurn(c, 'is it busy')
    expect(c.models[0].system).not.toContain('On screen now')
  })
  it('a card-only pick (no hold, as the phone now sends for an app tile): one card, no state or "nothing" while it waits, and the wake-word talk after it knows the screen', async () => {
    const screen = createOnScreen()
    const a = rig({ menuCard: mk, screen })
    a.conv.onClient({ type: 'app', app: 'spa' } as never); await tick()
    a.advance(8_000)
    expect(a.msgs.map((m) => m.type)).toEqual(['show'])
    a.conv.onClient({ type: 'end', why: 'card' })
    const b = rig({ screen }); await firstTurn(b, 'is it busy') // the card is still up on the face (5 minutes)
    expect(b.models[0].system).toContain('On screen now ({owner} is looking at it): Spa 4 in the spa.')
  })
  it('a card-only pick whose card fails ends the session at once (the phone turns its wake word back on), not after its 13 s wait', async () => {
    const a = rig({ menuCard: async () => { throw new Error('down') }, screen: createOnScreen() })
    a.conv.onClient({ type: 'app', app: 'spa' } as never); await tick()
    expect(a.ofType('ended')).toEqual([expect.objectContaining({ reason: 'card' })])
    const b = rig({ menuCard: mk, screen: createOnScreen() }) // a card that lands: the phone closes it itself
    b.conv.onClient({ type: 'app', app: 'spa' } as never); await tick()
    expect(b.ofType('ended')).toHaveLength(0)
  })
  it.each([['music', 'Music'], ['heaters', 'Heaters'], ['history', 'History'], ['sleep', 'Sleep'], ['reminders', 'Reminders'], ['reading', 'Reading'], ['mail', 'Mail'], ['work', 'Work']] as const)('a %s tile pick sends the real Hub card (desk tiles, 12-08)', async (app, heading) => {
    const store = createStore(openDb(':memory:')), screen = createOnScreen()
    const r = rig({ menuCard: (x) => menuAppCard(store, x, { fetch, now: '2026-11-13T12:00:00.000Z', pictures: createPictureStore() }), screen })
    r.conv.onClient({ type: 'app', app } as never); await tick()
    expect(r.ofType('show')).toEqual([expect.objectContaining({ final: true, card: expect.objectContaining({ app, heading, sticky: true }) })])
    expect(r.ofType('ended')).toHaveLength(0)
    expect(screen.get()!.text).toContain(heading)
  })
  it('weather text carries its rows and is cut at 600 characters', async () => {
    const screen = createOnScreen()
    const a = rig({ menuCard: mk, screen }); await pick(a, 'weather')
    expect(screen.get()!.text).toBe('Weather Now 9°C 13:00 10°C 40%')
    const b = rig({ menuCard: async () => ({ ...spa, lines: ['x'.repeat(900)] }), screen }); await pick(b, 'spa')
    expect(screen.get()!.text).toHaveLength(600)
  })
  it('any other show clears the on-screen context', async () => {
    const screen = createOnScreen()
    const r = rig({ menuCard: mk, screen }); await pick(r, 'spa')
    r.conv.onClient({ type: 'hold', auto: true }); r.fx('StartOfTurn'); r.fx('EndOfTurn', 'set a two minute timer'); await tick()
    expect(r.ofType('show').at(-1)).toMatchObject({ card: { kind: 'timer' } })
    expect(screen.get()).toBeNull()
  })
  it('an unknown app is ignored and logged', async () => {
    picked.length = 0
    const r = rig({ menuCard: mk, screen: createOnScreen() })
    await pick(r, 'russian'); await pick(r, 'games'); await pick(r, 7)
    expect(r.ofType('show')).toHaveLength(0); expect(picked).toEqual([])
    expect(r.log).toContainEqual({ menu: 'unknown', app: 'games' })
  })
  it('while a turn runs one pick is kept (a newer one replaces it) and shown when the turn ends', async () => {
    picked.length = 0
    const r = rig({ menuCard: mk, screen: createOnScreen() })
    await firstTurn(r)
    await pick2(r, 'weather'); await pick2(r, 'spa')
    expect(r.ofType('show')).toHaveLength(0)
    await endTurn(r)
    expect(picked).toEqual(['spa'])
    expect(r.ofType('show').at(-1)).toMatchObject({ card: { app: 'spa', sticky: true } })
  })
  it('a kept pick is dropped 10 s after the pick (the page says "Couldn\'t open" at the same moment)', async () => {
    picked.length = 0
    const r = rig({ menuCard: mk, screen: createOnScreen() })
    await firstTurn(r)
    await pick2(r, 'spa'); r.advance(10_000); await endTurn(r)
    expect(picked).toEqual([])
    const s = rig({ menuCard: mk, screen: createOnScreen() })
    await firstTurn(s); await pick2(s, 'spa'); s.advance(9_999); await endTurn(s)
    expect(picked).toEqual(['spa'])
  })
  it('a kept pick whose card is only built after those 10 s is dropped too', async () => {
    let land!: (c: Card) => void
    const r = rig({ menuCard: () => new Promise<Card>((res) => { land = res }), screen: createOnScreen() })
    await firstTurn(r); await pick2(r, 'weather'); r.advance(9_000); await endTurn(r)
    r.advance(1_000); land(weather); await tick()
    expect(r.ofType('show')).toHaveLength(0)
  })
  it('cook with nothing saved: a plain card at once that says what to say, nothing spoken; "Let\'s cook curry" after the wake word starts the recipe', async () => {
    const screen = createOnScreen()
    let row: Cook | WaitingCook | null = null
    const cook = { get: () => null, state: () => row, set: (c: Cook | WaitingCook | null) => { row = c }, write: async () => null }
    const r = rig({ menuCard: mk, screen, cook })
    r.conv.onClient({ type: 'app', app: 'cook' } as never); await tick()
    expect(r.ofType('show')).toHaveLength(1)
    expect(r.ofType('show')[0]).toMatchObject({ final: true, card: { kind: 'meal', state: 'ok', heading: 'What are you cooking?', lines: ["Say 'Hey Jarvis', then: Let's cook <dish>"], sticky: true, holdMs: 300_000 } })
    expect(r.requested).toEqual([]); expect(r.ofType('state')).toEqual([])
    expect(screen.get()).toMatchObject({ app: 'cook', text: "What are you cooking? Say 'Hey Jarvis', then: Let's cook <dish>" })
    expect(r.models).toHaveLength(0)
    r.conv.onClient({ type: 'end', why: 'card' })
    const b = rig({ screen, cook }); b.conv.onClient({ type: 'hold', auto: true }); b.fx('StartOfTurn'); b.fx('EndOfTurn', "Let's cook curry"); await tick()
    expect(b.requested.at(-1)).toMatch(/how many people/i)
  })
  it('the Cook tile asks nothing aloud, so a later plain "Carbonara." in the same talk is not taken as the dish', async () => {
    const writes: string[] = []
    const r = rig({ menuCard: mk, screen: createOnScreen(), cook: { get: () => null, state: () => null, set: () => {}, write: async (d) => { writes.push(d); return null } } })
    await pick(r, 'cook')
    const v = r.voices.get('What are you cooking?'); if (v) { v.push(4800); v.end(); await tick(); r.conv.onClient({ type: 'drained', turn: 1 }); await tick() } // the old tile spoke: let it finish
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'Carbonara.'); await tick()
    expect(writes).toEqual([])
  })
  it('cook with nothing saved in quiet mode: the cook card stays, no reply card takes its place', async () => {
    const r = rig({ quiet: true, menuCard: mk, screen: createOnScreen(), cook: { get: () => null, set: () => {}, write: async () => null } })
    await pick(r, 'cook'); await tick()
    expect(r.ofType('show').map((s) => s.card.kind)).toEqual(['meal'])
  })
  async function pick2(r: Rig, app: string) { r.conv.onClient({ type: 'app', app } as never); await tick() }
  async function endTurn(r: Rig) {
    r.last().h.end(true); await tick()
    for (const v of ['Hello Robin.', 'How are you']) { r.voices.get(v)?.end(); await tick() }
    r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
  }
  // ---- review r2: one class, "a menu pick's card outlives its request" ----
  const slow = () => { const lands: ((c: Card) => void)[] = []; return { lands, menuCard: () => new Promise<Card>((res) => { lands.push(res) }) } }

  it('c1: a pick keeps the talk session until its card lands (the 6 s no-speech wait must not end it); the wait starts again after', async () => {
    const s = slow(); const r = rig({ menuCard: s.menuCard, screen: createOnScreen() })
    await pick(r, 'weather'); r.advance(9_000)
    expect(r.ofType('ended')).toHaveLength(0)
    s.lands[0](weather); await tick()
    expect(r.ofType('show')).toHaveLength(1)
    r.advance(5_900); expect(r.ofType('ended')).toHaveLength(0)
    r.advance(200); expect(r.ofType('ended')).toHaveLength(1)
  })
  it('c1: a card that never lands does not hold the session open past the drop', async () => {
    const s = slow(); const r = rig({ menuCard: s.menuCard, screen: createOnScreen() })
    await pick(r, 'weather'); r.advance(16_100)
    expect(r.ofType('ended')).toHaveLength(1)
  })
  it('c3: when a finished turn starts his next one, the kept pick waits for that one too', async () => {
    picked.length = 0
    const r = rig({ menuCard: mk, screen: createOnScreen() })
    await actTurn(r); await pick2(r, 'spa')
    r.fx('StartOfTurn'); r.fx('Update', 'and eggs'); r.fx('EndOfTurn', 'and eggs')
    await finishVoices(r, 'On it.'); r.acts[0].done('Done.'); await tick(); await finishVoices(r, OK, 'Done.')
    r.conv.onClient({ type: 'drained', turn: 1 }); await tick()
    expect(r.models).toHaveLength(2) // his held words are the turn now
    expect(picked).toEqual([])
    r.last().h.text('SAY Okay then.'); r.last().h.end(true); await tick(); await finishVoices(r, 'Okay then.')
    r.conv.onClient({ type: 'drained', turn: 2 }); await tick()
    expect(picked).toEqual(['spa'])
  })
  it('c3: cutting in does not show a kept pick over his new words', async () => {
    picked.length = 0
    const r = rig({ menuCard: mk, screen: createOnScreen() })
    await firstTurn(r); await pick2(r, 'spa')
    r.fx('StartOfTurn'); r.fx('Update', 'what time is it'); r.fx('EndOfTurn', 'what time is it'); await tick()
    r.advance(600); await tick()
    expect(r.ofType('flush')).toHaveLength(1)
    expect(picked).toEqual([])
  })
  it('c4: a direct pick has the same 10 s cutoff', async () => {
    for (const [at, shows] of [[9_999, 1], [10_000, 0]] as const) {
      const s = slow(); const screen = createOnScreen(); const r = rig({ menuCard: s.menuCard, screen })
      await pick(r, 'weather'); r.advance(at); s.lands[0](weather); await tick()
      expect(r.ofType('show'), String(at)).toHaveLength(shows)
      expect(!!screen.get(), String(at)).toBe(shows === 1)
    }
  })
  it('c5: any other show while the card is being built drops it, and the on-screen context does not come back', async () => {
    const s = slow(); const screen = createOnScreen(); const r = rig({ menuCard: s.menuCard, screen })
    await pick(r, 'spa')
    r.conv.onClient({ type: 'hold', auto: true }); r.fx('StartOfTurn'); r.fx('EndOfTurn', 'set a two minute timer'); await tick()
    s.lands[0](spa); await tick()
    expect(r.ofType('show').map((m) => m.card.kind)).toEqual(['timer'])
    expect(screen.get()).toBeNull()
  })
  it('c5: a show from a newer talk session counts too', async () => {
    const s = slow(); const screen = createOnScreen(); const a = rig({ menuCard: s.menuCard, screen })
    await pick(a, 'spa')
    const b = rig({ screen }); b.conv.onClient({ type: 'hold', auto: true }); b.fx('StartOfTurn'); b.fx('EndOfTurn', 'set a two minute timer'); await tick()
    s.lands[0](spa); await tick()
    expect(a.ofType('show')).toHaveLength(0); expect(screen.get()).toBeNull()
  })
  it('a newer pick, a closed loading card and a new menu each drop the card', async () => {
    const s = slow(); const r = rig({ menuCard: s.menuCard, screen: createOnScreen() })
    await pick(r, 'weather'); await pick2(r, 'spa'); s.lands[0](weather); await tick()
    expect(r.ofType('show')).toHaveLength(0)
    s.lands[1](spa); await tick(); expect(r.ofType('show').map((m) => m.card.app)).toEqual(['spa'])
    for (const how of ['close', 'menu'] as const) {
      const t = slow(); const screen = createOnScreen(); const q = rig({ menuCard: t.menuCard, screen })
      await pick(q, 'spa'); screen[how](); t.lands[0](spa); await tick()
      expect(q.ofType('show'), how).toHaveLength(0); expect(screen.get(), how).toBeNull()
    }
  })
  it('a close that reaches Hub before the pick still drops it; the next menu clears it', async () => {
    const screen = createOnScreen(); const r = rig({ menuCard: mk, screen })
    screen.close(); await pick(r, 'spa'); expect(r.ofType('show')).toHaveLength(0)
    screen.menu(); await pick2(r, 'spa'); expect(r.ofType('show')).toHaveLength(1)
  })
  it('c7: no empty on-screen text; a cook still being written says so', async () => {
    const screen = createOnScreen()
    const a = rig({ menuCard: async () => ({ ...spa, heading: '', lines: [] }), screen }); await pick(a, 'spa')
    expect(a.ofType('show')).toHaveLength(1); expect(screen.get()).toBeNull()
    const w: WaitingCook = { v: 2, id: 'waiting', stage: 'waiting', recipe: null, dish: 'chicken curry', people: 2, at: new Date().toISOString() }
    const b = rig({ menuCard: mk, screen, cook: { get: () => null, state: () => w, set: () => {}, write: async () => null } }); await pick(b, 'cook')
    expect(screen.get()).toMatchObject({ app: 'cook', text: 'recipe for chicken curry being written' })
  })
  it('cook with a saved cook shows it as the voice path does', async () => {
    const saved = { ...COOK_SAVED }
    const screen = createOnScreen()
    const r = rig({ menuCard: mk, screen, cook: { get: () => saved, state: () => saved, set: () => {}, write: async () => null } })
    await pick(r, 'cook')
    expect(r.ofType('show')).toHaveLength(1)
    expect(r.ofType('show')[0]).toMatchObject({ card: { kind: 'recipe', state: 'ok', heading: saved.recipe.title } })
    expect(screen.get()).toMatchObject({ app: 'cook', text: saved.recipe.title })
  })
})

describe('desk chime (a ding instead of speech)', () => {
  const hf = (r: Rig, said: string) => { r.conv.onClient({ type: 'hold', auto: true }); r.fxRaw('StartOfTurn'); r.fxRaw('EndOfTurn', said) }
  const drained = (r: Rig, turn = 1) => r.conv.onClient({ type: 'drained', turn })
  const device = (ok: boolean, line: string, slow = false) => ({ opener: '', instant: { action: { type: 'lights', on: false } as never, early: slow ? Promise.resolve('slow' as const) : new Promise<'slow'>(() => {}), done: Promise.resolve({ ok, line }) } })
  const dinged = (r: Rig) => r.audio.some((b) => b.equals(CHIME))
  const caption = (turn: number, line: string) => ({ type: 'show', turn, card: { kind: 'reply', state: 'ok', heading: '', lines: [line], holdMs: 3000, keep: true }, final: true })
  const moods = (r: Rig) => r.ofType('mood').map((m) => m.mood)

  it('device ok: the chime is sent as a wordless clause, no TTS, no model; history and record keep the device line', async () => {
    const said: string[] = []
    let n = 0
    const r = rig({ prepare: async () => (n++ ? { opener: '', instant: null } : device(true, 'All lights off.')), record: (who, text) => { said.push(`${who}: ${text}`) } })
    hf(r, 'lights off'); await tick(); await tick()
    expect(r.audio).toHaveLength(1)
    expect(r.audio[0].equals(CHIME)).toBe(true)
    expect(r.ofType('clause')).toEqual([{ type: 'clause', turn: 1, text: '' }])
    expect(r.events.indexOf('j:clause')).toBeLessThan(r.events.indexOf('a'))
    expect(r.ofType('turnDone')).toEqual([{ type: 'turnDone', turn: 1 }])
    expect(r.ofType('visemes')).toEqual([])
    expect(r.ofType('show')).toEqual([caption(1, 'All lights off.')]) // no card of its own
    expect(r.ofType('mood')).toEqual([{ type: 'mood', turn: 1, mood: 'happy' }])
    expect(r.events.indexOf('j:show')).toBeLessThan(r.events.indexOf('a'))
    expect(r.events.indexOf('j:mood')).toBeLessThan(r.events.indexOf('a'))
    expect(r.requested).toEqual([])
    expect(r.reserved).toEqual([])
    expect(r.models).toHaveLength(0)
    expect(said).toEqual(['james: lights off', 'lily: All lights off.'])
    drained(r)
    expect(r.ofType('state').at(-1)!.state).toBe('listening')
    expect(r.timing().t1).toHaveProperty('first_audio')
    hf(r, 'how are you'); await tick()
    expect(r.last().input).toBe('{owner}: lights off\nBrixo: All lights off.\n{owner}: how are you')
  })
  it('slow device: "One sec.", then the chime; the chime is never asked of the voice', async () => {
    const r = rig({ prepare: async () => device(true, 'Cleaning the whole house.', true) })
    hf(r, 'hoover'); await tick(); await tick()
    await finishVoices(r, 'One sec.')
    await tick()
    expect(r.requested).toEqual(['One sec.'])
    expect(r.audio.at(-1)!.equals(CHIME)).toBe(true)
    expect(r.ofType('turnDone')).toHaveLength(1)
  })
  it('device failed: the reason is spoken, the face is sorry, no chime', async () => {
    const r = rig({ prepare: async () => device(false, "Couldn't reach the lamp.") })
    hf(r, 'lights off'); await tick(); await tick()
    expect(r.requested).toEqual(["Couldn't reach the lamp."])
    expect(r.ofType('mood')).toEqual([{ type: 'mood', turn: 1, mood: 'sorry' }])
    await finishVoices(r, "Couldn't reach the lamp.")
    expect(dinged(r)).toBe(false)
    expect(r.ofType('clause').map((m) => m.text)).toEqual(["Couldn't reach the lamp."])
  })
  it('push to talk: the device line is spoken as before', async () => {
    const r = rig({ prepare: async () => device(true, 'All lights off.') })
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'lights off'); await tick(); await tick()
    expect(r.requested).toEqual(['All lights off.'])
    expect(dinged(r)).toBe(false)
    expect(r.ofType('mood')).toEqual([])
  })
  it('quiet mode: unchanged, the line is shown and nothing sounds', async () => {
    const r = rig({ quiet: true, prepare: async () => device(true, 'All lights off.') })
    hf(r, 'lights off'); await tick(); await tick()
    expect(r.audio).toEqual([])
    expect(r.ofType('show').at(-1)!.card.lines.join(' ')).toContain('All lights off.')
    expect(r.ofType('show').at(-1)!.card.holdMs).toBeGreaterThanOrEqual(8000) // the quiet reply card, as before
  })
  it('weather and quick cards still speak', async () => {
    for (const kind of ['weather', 'card'] as const) {
      const r = rig({ prepare: async () => ({ opener: '', instant: { kind, early: new Promise<'slow'>(() => {}), done: Promise.resolve({ ok: true, line: 'Twelve in the spa.' }) } }) })
      hf(r, 'how many in the spa'); await tick(); await tick()
      expect(r.requested).toEqual(['Twelve in the spa.'])
    }
  })
  it('a timer still speaks', async () => {
    const r = rig({ prepare: async () => ({ opener: '', instant: null }) })
    hf(r, 'set a two minute timer'); await tick(); await tick()
    expect(r.requested).toEqual(['Timer set for 2 minutes.'])
    expect(dinged(r)).toBe(false)
  })

  describe('closing remarks', () => {
    const prep = (close: number) => async () => ({ opener: 'On it.', instant: null, close })
    it('close 0.9: the chime, no model, no voice; then the call ends at once; no empty line of his in history', async () => {
      const said: string[] = []
      const r = rig({ prepare: async () => ({ opener: '', instant: null, close: 0.9 }), record: (who) => { said.push(who) } })
      hf(r, 'cheers'); await tick(); await tick()
      expect(r.models).toHaveLength(0)
      expect(r.requested).toEqual([])
      expect(r.audio).toHaveLength(1)
      expect(r.audio[0].equals(CHIME)).toBe(true)
      expect(moods(r)).toEqual(['happy'])
      expect(r.ofType('show')).toEqual([]) // nothing was done, so no caption
      expect(r.ofType('turnDone')).toHaveLength(1)
      expect(said).toEqual([])
      expect(r.ofType('ended')).toEqual([]) // not before the ding has played
      drained(r)
      expect(r.ofType('ended')).toEqual([{ type: 'ended', reason: 'quiet' }])
    })
    it('review fix2: "cheers" while a job still runs dings but keeps the call, and the result is still said', async () => {
      let n = 0
      const r = rig({ prepare: async () => ({ opener: 'On it.', instant: null, close: n++ ? 0.99 : 0 }) })
      hf(r, 'play some music'); await tick(); r.last().h.text('ACT\n'); r.last().h.end(true); await tick()
      await finishVoices(r, 'On it.'); drained(r)
      hf(r, 'cheers'); await tick(); await tick()
      expect(dinged(r)).toBe(true)
      drained(r, r.ofType('turnDone').at(-1)!.turn)
      expect(r.ofType('ended')).toEqual([])
      r.acts[0].done('Playing.'); await tick(); await tick()
      expect(r.requested).toContain('Playing.')
    })
    it('exactly 0.8 chimes; 0.5 goes to the model', async () => {
      const a = rig({ prepare: prep(0.8) })
      hf(a, 'thanks'); await tick(); await tick()
      expect(a.models).toHaveLength(0)
      const b = rig({ prepare: prep(0.5) })
      hf(b, 'thanks'); await tick(); await tick()
      expect(b.models).toHaveLength(1)
      expect(dinged(b)).toBe(false)
    })
    it('"ok" to an open question is still a yes', async () => {
      let n = 0
      const prepare = vi.fn(async () => ({ opener: 'On it.', instant: null, close: n++ ? 0.99 : 0 }))
      const r = rig({ prepare })
      hf(r, 'stop that session'); await tick(); r.last().h.text('ACT\n'); await tick()
      await finishVoices(r, 'On it.')
      let answer: boolean | 'allow' | undefined
      void r.acts[0].confirm('Stop the shop?').then((v) => { answer = v })
      await tick(); await finishVoices(r, 'Stop the shop?'); drained(r, r.ofType('turnDone').at(-1)!.turn)
      hf(r, 'ok'); await tick()
      expect(answer).toBe(true)
      expect(prepare).toHaveBeenCalledTimes(1)
      expect(dinged(r)).toBe(false)
    })
    it('her last line was a question: "ok" may answer it, so the model replies; after a plain line it dings again', async () => {
      let n = 0
      const r = rig({ prepare: async () => ({ opener: 'On it.', instant: null, close: n++ ? 0.99 : 0 }) })
      hf(r, 'i am thinking about dinner'); await tick(); r.last().h.text('SAY Want a recipe?'); r.last().h.end(true); await tick()
      await finishVoices(r, 'Want a recipe?'); drained(r)
      hf(r, 'ok'); await tick(); await tick()
      expect(r.models).toHaveLength(2)
      expect(dinged(r)).toBe(false)
      r.last().h.text('SAY Here is one.'); r.last().h.end(true); await tick()
      await finishVoices(r, 'Here is one.'); drained(r, 2)
      hf(r, 'thanks'); await tick(); await tick()
      expect(r.models).toHaveLength(2)
      expect(dinged(r)).toBe(true)
    })
    it('push to talk: close changes nothing', async () => {
      const r = rig({ prepare: prep(0.99) })
      r.fx('StartOfTurn'); r.fx('EndOfTurn', 'cheers'); await tick(); await tick()
      expect(r.models).toHaveLength(1)
      expect(dinged(r)).toBe(false)
    })
    it('quiet mode: close changes nothing', async () => {
      const r = rig({ quiet: true, prepare: prep(0.99) })
      hf(r, 'cheers'); await tick(); await tick()
      expect(r.models).toHaveLength(1)
      expect(r.audio).toEqual([])
    })
  })

  it('a device ding with a card of its own gets no caption (hoover)', async () => {
    const r = rig({ hooverCard: async () => ({ kind: 'app', app: 'hoover', state: 'ok', heading: 'Hoover', lines: [], data: {} }), prepare: async () => ({ opener: '', instant: { action: { type: 'hoover_start' } as never, early: new Promise<'slow'>(() => {}), done: Promise.resolve({ ok: true, line: 'Cleaning the whole house.' }) } }) })
    hf(r, 'hoover'); await tick(); await tick(); await tick()
    expect(dinged(r)).toBe(true)
    expect(r.ofType('show').map((m) => m.card.kind)).toEqual(['app', 'app'])
  })

  describe('shopping fast lane', () => {
    const LIST: Card = { kind: 'app', app: 'shopping', state: 'ok', heading: 'Shopping', lines: ['Added milk.'], data: {} }
    const lane = (added: boolean) => async () => ({ opener: '', instant: { kind: 'card' as const, card: LIST, ...(added ? { added: true as const } : {}), early: new Promise<'slow'>(() => {}), done: Promise.resolve({ ok: true, line: 'Added milk.' }) } })
    it('an add dings, with the list card and no caption', async () => {
      const said: string[] = []
      const r = rig({ prepare: lane(true), record: (who, text) => { said.push(`${who}: ${text}`) } })
      hf(r, 'add milk to the shopping list'); await tick(); await tick()
      expect(r.requested).toEqual([])
      expect(dinged(r)).toBe(true)
      expect(r.ofType('show')).toEqual([{ type: 'show', turn: 1, card: LIST, final: true }])
      expect(moods(r)).toEqual(['happy'])
      expect(said).toEqual(['james: add milk to the shopping list', 'lily: Added milk.'])
    })
    it('asking to SEE the list still speaks', async () => {
      const r = rig({ prepare: lane(false) })
      hf(r, 'shopping list'); await tick(); await tick()
      expect(r.requested).toEqual(['Added milk.'])
      expect(dinged(r)).toBe(false)
    })
    it('push to talk and quiet mode: an add does not ding', async () => {
      const p = rig({ prepare: lane(true) })
      p.fx('StartOfTurn'); p.fx('EndOfTurn', 'add milk to the shopping list'); await tick(); await tick()
      expect(p.requested).toEqual(['Added milk.'])
      const q = rig({ quiet: true, prepare: lane(true) })
      hf(q, 'add milk to the shopping list'); await tick(); await tick()
      expect(q.audio).toEqual([])
    })
  })

  describe('logs and lists (the act lane)', () => {
    const MEAL: Card = { kind: 'meal', state: 'ok', heading: 'Toast', lines: ['200 kcal · 6 g protein'] }
    async function act(r: Rig, said = 'log a glass of water') {
      hf(r, said); r.last().h.text('ACT\n'); await tick()
      await finishVoices(r, 'On it.')
    }
    const result = async (r: Rig, ...a: [string, string[]?, true?, true?, boolean?]) => { r.acts[0].done(...a); await tick(); await tick(); await tick() }

    it.each([
      ['the builder has no card (water, weight)', ['log_7'], async () => null],
      ['the card build fails', ['log_7'], async () => { throw new Error('db') }],
      ['no card fits (shopping, kitchen)', ['kitchen:3'], async () => null],
    ])('%s: a 3 s caption with the line, then the ding, no voice for the line', async (_n, keys, card) => {
      const r = rig({ card: card as TalkDeps['card'] })
      await act(r)
      await result(r, 'Water: 500 of 2500 ml.', keys)
      expect(r.requested).toEqual(['On it.'])
      expect(r.audio.at(-1)!.equals(CHIME)).toBe(true)
      expect(r.ofType('show').at(-1)).toEqual(caption(1, 'Water: 500 of 2500 millilitres.')) // the spoken form
      expect(r.events.lastIndexOf('j:show')).toBeLessThan(r.events.lastIndexOf('a'))
      expect(moods(r).at(-1)).toBe('happy')
      expect(r.ofType('turnDone')).toHaveLength(1)
      drained(r)
      expect(r.timing().t1).toHaveProperty('act_first_audio')
      hf(r, 'and now'); await tick()
      expect(r.last().input).toBe('{owner}: log a glass of water\nBrixo: On it. Water: 500 of 2500 millilitres.\n{owner}: and now')
    })
    it('a result with its own card: the card, then the ding, no caption; it waits for the card', async () => {
      let land!: (c: Card) => void
      const r = rig({ card: () => new Promise<Card | null>((res) => { land = res }) })
      await act(r, 'log toast')
      await result(r, 'Logged toast.', ['log_7'])
      expect(dinged(r)).toBe(false)
      land(MEAL); await tick(); await tick(); await tick()
      expect(dinged(r)).toBe(true)
      expect(r.ofType('show')).toEqual([{ type: 'show', turn: 1, card: { ...MEAL, keep: true }, final: true }]) // marked: the face keeps it after the ding
      expect(r.requested).toEqual(['On it.'])
    })
    it('the ding that lands after her opener turn was cut still sounds in a turn of its own', async () => {
      const r = rig({ card: async () => null })
      hf(r, 'log water'); r.last().h.text('ACT\n'); await tick()
      r.acts[0].done('Water logged.', ['log_7']); await tick(); await tick(); await tick() // before "On it." has sounded
      await finishVoices(r, 'On it.'); await tick()
      expect(r.requested).toEqual(['On it.'])
      expect(dinged(r)).toBe(true)
    })
    it('a ding turn whose words name the weather: no weather card, only the caption', async () => {
      const W: Card = { kind: 'weather', state: 'ok', heading: 'Weather', lines: ['Now 9°C'] }
      const r = rig({ card: async () => W })
      await act(r, 'note that the weather turned')
      await result(r, 'Note: weather turned.', ['kitchen:1'])
      expect(r.ofType('show').map((m) => [m.card.kind, m.card.state, m.card.keep])).toEqual([['reply', 'ok', true]]) // a card from his words is not the result: none is started, the line is the caption
    })
    it.each([
      ['a memory saved while his words pick the weather card', 'remember to check the weather before driving', ['memory:3']],
      ['a log and a task saved together (the meal card shows only one)', 'log toast and add buy bread', ['log_7', 'task_2']],
    ])('%s: the ding still shows the line as a caption', async (_n, words, keys) => {
      const r = rig({ card: async () => MEAL })
      await act(r, words)
      const line = keys.map(() => 'Saved.').join('\n') // one line per entry: a plain result
      await result(r, line, keys)
      expect(dinged(r)).toBe(true)
      expect(r.ofType('show').at(-1)!.card.kind).toBe('reply')
    })
    it.each([
      ['a water warning (two lines for one entry)', 'Water: 900 of 2500 millilitres.\nThat is a lot in one go.', ['log_7']],
      ['an offer (a question)', 'Remembered: dentist Friday. Remember this?', ['memory:3']],
    ])('%s: Hub marks it not save-only, so it is spoken, not dinged', async (_n, line, keys) => {
      const r = rig({ card: async () => null })
      await act(r)
      await result(r, line, keys, undefined, undefined, false)
      expect(dinged(r)).toBe(false)
      expect(r.requested.length).toBeGreaterThan(1)
    })
    it('a meal card that never lands does not hold the ding: after 1.5 s the line is the caption', async () => {
      const r = rig({ card: () => new Promise<Card | null>(() => {}) })
      await act(r, 'log toast')
      await result(r, 'Logged toast.', ['log_7'])
      expect(dinged(r)).toBe(false)
      r.advance(1500); await tick(); await tick(); await tick()
      expect(dinged(r)).toBe(true)
      expect(r.ofType('show').at(-1)).toEqual(caption(1, 'Logged toast.'))
    })
    it('two meals logged: the meal card shows one, so the line is the caption', async () => {
      const r = rig({ card: async () => MEAL })
      await act(r, 'log toast and an apple')
      await result(r, 'Logged toast.\nLogged an apple.', ['log_7', 'log_8'])
      expect(dinged(r)).toBe(true)
      expect(r.ofType('show').at(-1)!.card.kind).toBe('reply')
    })
    it('a ding turn starts no card from his words: nothing can cover the caption later', async () => {
      const W: Card = { kind: 'weather', state: 'ok', heading: 'Weather', lines: ['Now 9°C'] }
      const r = rig({ card: async () => W })
      await act(r, 'remember that it may rain tomorrow')
      await result(r, 'Remembered: it may rain tomorrow.', ['memory:3'])
      expect(dinged(r)).toBe(true)
      expect(r.ofType('show').map((m) => m.card.kind)).toEqual(['reply'])
    })
    it('a card on a spoken turn is not marked', async () => {
      const r = rig({ card: async () => MEAL })
      await act(r, 'log toast')
      await result(r, 'Reminder set.', ['reminder:4'])
      expect(r.ofType('show')).toEqual([{ type: 'show', turn: 1, card: MEAL, final: true }])
    })
    it('a log plus an answer in one turn is spoken, not dinged', async () => {
      const r = rig({ card: async () => MEAL })
      await act(r, 'log toast, how much protein is left')
      await result(r, 'Logged toast. 40 g of protein left.', ['log_7'], undefined, true)
      expect(r.requested).toContain(clean('Logged toast. 40 g of protein left.').voice)
      expect(dinged(r)).toBe(false)
      expect(moods(r)).not.toContain('happy')
      expect(r.ofType('show')[0].card).not.toHaveProperty('keep')
    })
    it.each([
      "Saved as a note — couldn't sort it.", 'Saved as a note — couldn’t sort it.', "Logged toast. I can't set that reminder.", 'Sorry, that failed.',
    ])('a line that says something failed is spoken with no happy face: %s', async (line) => {
      const r = rig({ card: async () => null })
      await act(r, 'log something odd')
      await result(r, line, ['log_7'])
      expect(r.requested.join(' ')).toContain(clean(line).voice)
      expect(dinged(r)).toBe(false)
      expect(moods(r)).not.toContain('happy')
      expect(r.ofType('show')).toEqual([])
    })
    it.each([['a reminder', ['reminder:4']], ['a reminder beside a task', ['task_2', 'reminder:4']]])('%s still speaks', async (_n, keys) => {
      const r = rig({ card: async () => null })
      await act(r, 'remind me in ten minutes')
      await result(r, 'Reminder set for 3 pm.', keys)
      expect(r.requested).toContain('Reminder set for 3 pm.')
      expect(dinged(r)).toBe(false)
    })
    it.each([['no keys', [] as string[]], ['a plain string', undefined]])('%s: the line is spoken', async (_n, keys) => {
      const r = rig({ card: async () => null })
      await act(r, 'tick my stretches')
      await result(r, 'Ticked: Stretch', keys)
      expect(r.requested).toContain('Ticked: Stretch')
      expect(dinged(r)).toBe(false)
      expect(r.ofType('show')).toEqual([])
    })
    it('missed: spoken with the sorry face, even when it saved something', async () => {
      const r = rig({ card: async () => null })
      await act(r, 'lights off and log water')
      await result(r, 'Kitchen did not answer.', ['log_7'], true)
      expect(r.requested).toContain('Kitchen did not answer.')
      expect(moods(r).at(-1)).toBe('sorry')
      expect(dinged(r)).toBe(false)
    })
    it('the action threw: spoken with the sorry face', async () => {
      const r = rig({ card: async () => null })
      await act(r)
      r.acts[0].fail(); await tick(); await tick()
      expect(r.requested).toContain("That didn't work.")
      expect(moods(r).at(-1)).toBe('sorry')
      expect(dinged(r)).toBe(false)
    })
    it('quiet mode: no ding, no caption of 3 s', async () => {
      const r = rig({ quiet: true, card: async () => null })
      hf(r, 'log water'); r.last().h.text('ACT\n'); await tick()
      await result(r, 'Water logged.', ['log_7'])
      expect(r.audio).toEqual([])
      expect(r.ofType('show').map((m) => m.card.holdMs).filter((h) => h === 3000)).toEqual([])
    })
    it('push to talk: the line is spoken as before', async () => {
      const r = rig({ card: async () => null })
      r.fx('StartOfTurn'); r.fx('EndOfTurn', 'log water'); r.last().h.text('ACT\n'); await tick()
      await finishVoices(r, 'On it.')
      await result(r, 'Water logged.', ['log_7'])
      expect(r.requested).toContain('Water logged.')
      expect(dinged(r)).toBe(false)
      expect(r.ofType('mood')).toEqual([])
      expect(r.ofType('show')).toEqual([])
    })
  })

  describe('his mood on the face', () => {
    const prep = (pick: string, p: number) => async () => ({ opener: '', instant: null, feel: { pick, p } })
    it('stressed 0.8: "worried" at once, before any clause; the reply\'s own mood still follows', async () => {
      const r = rig({ prepare: prep('stressed', 0.8) })
      hf(r, 'i am so behind'); await tick(); await tick()
      expect(r.ofType('mood')).toEqual([{ type: 'mood', turn: 1, mood: 'worried' }])
      expect(r.ofType('clause')).toEqual([])
      r.last().h.text('[proud] SAY You are doing fine.'); r.last().h.end(true); await tick()
      expect(r.ofType('mood').map((m) => m.mood)).toEqual(['worried', 'proud'])
    })
    it('maps each feeling to a face', async () => {
      for (const [pick, mood] of [['happy', 'happy'], ['excited', 'excited'], ['stressed', 'worried'], ['tired', 'sleepy'], ['sad', 'sorry']]) {
        const r = rig({ prepare: prep(pick, 0.7) })
        hf(r, 'hello there'); await tick(); await tick()
        expect(r.ofType('mood')).toEqual([{ type: 'mood', turn: 1, mood }])
      }
    })
    it('neutral, unsure (0.69), unknown or push to talk: no early mood', async () => {
      for (const [pick, p] of [['neutral', 0.99], ['sad', 0.69], ['toString', 0.99]] as const) {
        const r = rig({ prepare: prep(pick, p) })
        hf(r, 'hello there'); await tick(); await tick()
        expect(r.ofType('mood')).toEqual([])
      }
      const r = rig({ prepare: prep('sad', 0.99) })
      r.fx('StartOfTurn'); r.fx('EndOfTurn', 'hello there'); await tick(); await tick()
      expect(r.ofType('mood')).toEqual([])
    })
  })
})

describe('voice moods (plan 2026-12-02)', () => {
  const mk = () => {
    let m: VoiceMood = 'normal'
    const records: string[] = []
    const r = rig({ voiceMood: { get: () => m, set: (v) => { m = v } }, record: (who, text) => records.push(`${who}: ${text}`) })
    return { r, records, mood: () => m }
  }
  for (const handsFree of [false, true]) {
    it(`"be grumpy" sets the mood, says the confirm line and never calls the model (${handsFree ? 'hands-free' : 'push to talk'})`, async () => {
      const { r, records, mood } = mk()
      if (handsFree) r.conv.onClient({ type: 'hold', auto: true } as any)
      r.fx('EndOfTurn', 'Brixo, be grumpy.'); await tick()
      expect(mood()).toBe('grumpy')
      expect(r.models).toHaveLength(0)
      expect(r.requested).toContain('Fine. Grumpy mode. Happy now?')
      expect(records).toEqual(['james: Brixo, be grumpy.', 'lily: Fine. Grumpy mode. Happy now?'])
    })
  }
  // the confirm line plays to the end before he speaks again
  const say = async (r: Rig, words: string, line: string) => { r.fx('EndOfTurn', words); await tick(); await finishVoices(r, line); r.conv.onClient({ type: 'drained', turn: r.ofType('turnDone').at(-1)!.turn }); await tick() }
  it('the next turn carries the mood in its context; after "back to normal" it does not', async () => {
    const on = mk(); await say(on.r, 'be grumpy', 'Fine. Grumpy mode. Happy now?')
    on.r.fx('EndOfTurn', 'what is the weather'); await tick()
    expect(on.r.last().system).toContain('\nmood: Mood: GRUMPY.')
    expect(on.r.last().system).toContain('In every mood: no jokes about his health')
    const off = mk(); await say(off.r, 'be grumpy', 'Fine. Grumpy mode. Happy now?')
    await say(off.r, 'back to normal', 'Back to normal.')
    expect(off.mood()).toBe('normal')
    expect(off.r.requested).toContain('Back to normal.')
    off.r.fx('EndOfTurn', 'what is the weather'); await tick()
    expect(off.r.last().system).toBe('SYS(what is the weather)')
  })
  it('"why are you grumpy" goes to the model and changes nothing', async () => {
    const { r, mood } = mk()
    r.fx('EndOfTurn', 'why are you grumpy'); await tick()
    expect(r.models).toHaveLength(1)
    expect(mood()).toBe('normal')
  })
  it('uses the injected mood text in the model prompt', async () => {
    const r = rig({ voiceMood: { get: () => 'grumpy', set: () => {} }, moodText: () => 'custom mood instructions' })
    r.fx('EndOfTurn', 'hello'); await tick()
    expect(r.last().system).toContain('mood: custom mood instructions')
  })
  it('records non-empty mood replies and skips normal replies', async () => {
    const said: [VoiceMood, string][] = []
    const voiceMood = { get: () => 'rude' as VoiceMood, set: () => {} }
    const rude = rig({ voiceMood, moodSaid: (m, text) => said.push([m, text]) })
    const speakAnswer = async (r: Rig, words: string, line: string) => {
      r.fx('EndOfTurn', words); await tick()
      r.last().h.text(`SAY ${line}`); r.last().h.end(true); await tick()
      await finishVoices(r, line)
      r.conv.onClient({ type: 'drained', turn: r.ofType('turnDone').at(-1)!.turn }); await tick()
    }
    await speakAnswer(rude, 'hello', 'A rude answer.')
    expect(said).toEqual([['rude', 'A rude answer.']])

    const normal = rig({ voiceMood: { get: () => 'normal', set: () => {} }, moodSaid: (m, text) => said.push([m, text]) })
    await speakAnswer(normal, 'hello', 'A normal answer.')
    expect(said).toHaveLength(1)
  })
  it('a hang-up files the reply without the [call ended] marker, and nothing when no words were said', async () => {
    const said: [VoiceMood, string][] = []
    const r = rig({ voiceMood: { get: () => 'grumpy', set: () => {} }, moodSaid: (m, text) => said.push([m, text]) })
    r.fx('EndOfTurn', 'hello'); await tick()
    r.last().h.text('SAY Fine, I suppose. '); await tick(); await tick()
    r.conv.end('bye')
    expect(said).toEqual([['grumpy', 'Fine, I suppose.']])
    const r2 = rig({ voiceMood: { get: () => 'grumpy', set: () => {} }, moodSaid: (m, text) => said.push([m, text]) })
    r2.fx('EndOfTurn', 'hello'); await tick()
    r2.conv.end('bye')
    expect(said).toHaveLength(1)
  })
  it('files the reply under the mood its prompt was built with, not a mood picked mid-turn', async () => {
    const said: [VoiceMood, string][] = []
    let m: VoiceMood = 'normal'
    const r = rig({ voiceMood: { get: () => m, set: (x) => { m = x } }, moodSaid: (x, text) => said.push([x, text]) })
    r.fx('EndOfTurn', 'hello'); await tick()
    m = 'rude'
    r.last().h.text('SAY A normal answer.'); r.last().h.end(true); await tick()
    await finishVoices(r, 'A normal answer.')
    r.conv.onClient({ type: 'drained', turn: r.ofType('turnDone').at(-1)!.turn }); await tick()
    expect(said).toEqual([])
  })
  it('keeps the whole mood block on the one mood: line', async () => {
    const r = rig({ voiceMood: { get: () => 'rude', set: () => {} }, moodText: () => 'line one\nline two\nfloor' })
    r.fx('EndOfTurn', 'hello'); await tick()
    expect(r.last().system).toContain('mood: line one line two floor')
  })
  it('a mood that cannot be saved says so and claims nothing', async () => {
    const r = rig({ voiceMood: { get: () => 'normal', set: () => { throw new Error('disk') } } })
    r.fx('EndOfTurn', 'be rude'); await tick()
    expect(r.ofType('error')).toEqual([{ type: 'error', message: 'Could not change the mode' }])
    expect(r.requested).toEqual([])
  })
  it('a mood tile uses the fixed voice mood line', async () => {
    const { r, mood } = mk()
    r.conv.onClient({ type: 'mood', mood: 'grumpy' })
    await tick()
    expect(mood()).toBe('grumpy')
    expect(r.requested).toContain('Fine. Grumpy mode. Happy now?')
    expect(r.log).toContainEqual({ voiceMood: 'grumpy' })
  })
  it('an unknown mood tile logs and changes nothing', () => {
    const { r, mood } = mk()
    r.conv.onClient({ type: 'mood', mood: 'furious' })
    expect(mood()).toBe('normal')
    expect(r.log).toContainEqual({ menu: 'unknown', mood: 'furious' })
  })
  it('a mood tile during a turn changes mood without starting another turn or speaking', async () => {
    const { r, mood } = mk()
    r.fx('StartOfTurn'); r.fx('Update', 'hello'); r.fx('EndOfTurn', 'hello')
    const turnCount = r.ofType('turnDone').length
    const modelCount = r.models.length
    r.conv.onClient({ type: 'mood', mood: 'cheeky' })
    await tick()
    expect(mood()).toBe('cheeky')
    expect(r.models).toHaveLength(modelCount)
    expect(r.ofType('turnDone')).toHaveLength(turnCount)
    expect(r.requested).toHaveLength(0)
    expect(r.log).toContainEqual({ voiceMood: 'cheeky' })
  })
})

describe('timed progress', () => {
  const pending = async (r: Rig, said = 'what is happening') => { r.fx('StartOfTurn'); r.fx('EndOfTurn', said); await tick() }
  const play = async (r: Rig, line: string) => { const ch = r.voices.get(line); expect(ch).toBeDefined(); ch!.push(48000); ch!.end(); await tick() }

  it('keeps waiting silent when timed progress is disabled', async () => {
    const r = rig({ timedProgress: false }); await pending(r)
    r.advance(16000)
    expect(r.requested).toEqual([])
  })

  it('speaks distinct 4/8/15 second updates while pending, then excludes them from reply history', async () => {
    const r = rig(); await pending(r)
    r.advance(3999); expect(r.requested).toEqual([])
    const [stage4, stage8, stage15] = PROGRESS_LINES.normal.map((stage) => stage[0])
    r.advance(1); expect(r.requested).toContain(stage4); await play(r, stage4)
    r.advance(4000); expect(r.requested).toContain(stage8); await play(r, stage8)
    r.advance(7000); expect(r.requested).toContain(stage15); await play(r, stage15)
    expect(new Set([stage4, stage8, stage15]).size).toBe(3)
    r.last().h.text('SAY The check is complete.'); r.last().h.end(true); await tick()
    await play(r, 'The check is complete.')
    r.conv.onClient({ type: 'drained', turn: 1 })
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'what did you find'); await tick()
    expect(r.last().input).toContain('Brixo: The check is complete.')
    expect(r.last().input).not.toContain('checking')
  })

  it('chooses a different 4-second line on the next slow turn in the same mood', async () => {
    for (const stages of Object.values(PROGRESS_LINES)) for (const stage of stages) {
      expect(stage.length).toBeGreaterThanOrEqual(2)
      for (const line of stage) expect(SAVED_LINES).toContain(line)
    }
    const r = rig(); await pending(r, 'first slow question'); r.advance(4000)
    const first = r.requested.find((s) => PROGRESS_LINES.normal[0].includes(s))!
    await play(r, first)
    r.last().h.text('SAY First answer.'); r.last().h.end(true); await tick(); await play(r, 'First answer.')
    r.conv.onClient({ type: 'drained', turn: 1 })

    await pending(r, 'second slow question'); r.advance(4000)
    const progress = r.requested.filter((s) => PROGRESS_LINES.normal[0].includes(s))
    expect(progress).toHaveLength(2)
    expect(progress[1]).not.toBe(progress[0])
  })

  it('cancels a result just before the threshold and drops a queued line when the result arrives just after', async () => {
    const before = rig(); await pending(before); before.advance(3999)
    before.last().h.text('SAY Ready.'); before.last().h.end(true); await tick(); before.advance(11001)
    expect(before.requested).toEqual(['Ready.'])

    const after = rig(); await pending(after); after.advance(4000)
    const line = PROGRESS_LINES.normal[0][0]
    expect(after.requested).toContain(line)
    after.last().h.text('SAY Ready.'); after.last().h.end(true); await tick()
    const ch = after.voices.get(line)!; ch.push(48000); ch.end(); await tick()
    expect(after.ofType('clause').map((m) => m.text)).not.toContain(line)
    expect(after.requested).toContain('Ready.')
  })

  it('aborts two unstarted progress streams so the result takes a voice slot immediately', async () => {
    const r = rig(); await pending(r)
    r.advance(8000)
    const [four, eight] = PROGRESS_LINES.normal.map((stage) => stage[0])
    expect(r.requested).toEqual([four, eight]) // both ElevenLabs slots are still waiting
    r.last().h.text('SAY The answer is ready.'); r.last().h.end(true); await tick()
    expect(r.aborted).toEqual(expect.arrayContaining([four, eight]))
    expect(r.requested).toContain('The answer is ready.')
  })

  it('an empty or failed model after progress still reports failure', async () => {
    const r = rig(); await pending(r); r.advance(4000); await play(r, PROGRESS_LINES.normal[0][0])
    r.last().h.end(false); await tick()
    expect(r.ofType('error')).toContainEqual({ type: 'error', message: 'Could not get an answer' })
    expect(r.ofType('turnDone')).toHaveLength(0)
  })

  it('keeps progress through a slow action opener and cancels future lines when its result is ready', async () => {
    const r = rig(); await actTurn(r, 'add milk'); await play(r, 'On it.')
    r.advance(4000); const line = PROGRESS_LINES.normal[0][0]; expect(r.requested).toContain(line); await play(r, line)
    r.acts[0].done('Added milk.'); await tick()
    expect(r.requested).toContain('Added milk.')
    r.advance(15000)
    expect(r.requested.filter((s) => PROGRESS_LINES.normal.flat().includes(s))).toEqual([line])
  })

  it('uses the selected mood, while a missing progress voice does not fail or block the answer', async () => {
    const r = rig({ voiceMood: { get: () => 'cheeky' as VoiceMood, set: () => {} } }); await pending(r)
    r.advance(4000); const line = PROGRESS_LINES.cheeky[0][0]; expect(r.requested).toContain(line)
    r.voices.get(line)!.fail(); await tick()
    expect(r.ofType('error')).toHaveLength(0)
    r.last().h.text('SAY Here is the answer.'); r.last().h.end(true); await tick()
    expect(r.requested).toContain('Here is the answer.')
  })

  it('stays silent in quiet mode and cancels later lines after a cut', async () => {
    const quiet = rig({ quiet: true }); quiet.conv.onClient({ type: 'hold', auto: true }); await pending(quiet); quiet.advance(16000)
    expect(quiet.requested).toEqual([])

    const cut = rig(); await pending(cut); cut.advance(4000)
    const line = PROGRESS_LINES.normal[0][0]; cut.voices.get(line)!.push(48000); await tick()
    cut.conv.onClient({ type: 'cutIn' }); cut.advance(16000)
    expect(cut.requested.filter((s) => PROGRESS_LINES.normal.flat().includes(s))).toEqual([line])

    const stopped = rig(); await pending(stopped); stopped.advance(4000)
    const first = PROGRESS_LINES.normal[0][0]
    stopped.voices.get(first)!.push(48000); await tick()
    stopped.conv.onClient({ type: 'stop', by: 'wave', turn: 1, ms: 0, seconds: 0 }); stopped.advance(16000)
    expect(stopped.requested.filter((s) => PROGRESS_LINES.normal.flat().includes(s))).toEqual([first])
  })

  it('restarts progress after confirmation and promptly starts the result if queued progress has no audio', async () => {
    const r = rig(); await actTurn(r, 'start a session'); await play(r, 'On it.')
    const result = r.acts[0].confirm('Start the session?')
    await tick(); await play(r, 'Start the session?'); r.conv.onClient({ type: 'drained', turn: 1 })
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'yes'); await tick()
    r.advance(3999); expect(r.requested).not.toContain(PROGRESS_LINES.normal[0][0])
    r.advance(1); expect(r.requested).toContain(PROGRESS_LINES.normal[0][0])
    const line = PROGRESS_LINES.normal[0][0]
    r.acts[0].done('Session started.'); await tick()
    expect(r.ofType('clause').map((m) => m.text)).not.toContain(line)
    expect(r.requested).toContain('Session started.')
    await expect(result).resolves.toBe(true)
  })
})

describe('an instant quick launch that needs a yes (ruling F10)', () => {
  it.each(['fast', 'slow'])('%s: hands his words to the slow path, which asks', async (speed) => {
    let slow!: () => void
    const early = new Promise<'slow'>((res) => { slow = () => res('slow') })
    let answer!: () => void
    const looked = new Promise<void>((res) => { answer = res })
    const action = { type: 'laptop_quick', cmd: 'launch', args: { name: 'Outlook' } } as const
    const r = rig({ prepare: async () => ({ opener: '', instant: { action, early, done: runInstant(action, async () => { await looked; return { ok: false, reply: '', needsYes: true } }).done } }) })
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'open outlook'); await tick(); await tick()
    if (speed === 'slow') { slow(); await tick() }
    expect(r.acts).toHaveLength(0)
    answer(); await tick(); await tick()
    expect(r.acts.map((a) => a.words)).toEqual(['open outlook'])
    expect(r.requested).toEqual(speed === 'slow' ? ['One sec.', 'On it.'] : ['On it.'])
    expect(r.models).toHaveLength(0)
    const out: { v?: boolean | 'allow' } = {}
    void r.acts[0].confirm('Open Outlook (classic) from the Start menu? Yes or no?').then((v) => { out.v = v })
    await finishVoices(r, ...r.requested); await tick()
    await finishVoices(r, 'Open Outlook (classic) from the Start menu? Yes or no?')
    r.conv.onClient({ type: 'drained', turn: 1 }); r.conv.onClient({ type: 'drained', turn: 2 }); await tick()
    r.fx('StartOfTurn'); r.fx('EndOfTurn', 'yes'); await tick()
    expect(out.v).toBe(true)
  })
})

describe('Learn languages at the desk', () => {
  const lines = { pick: 'Pick a language first. Open Learn languages in the Hub app.' }
  const deps = (picked: boolean): NonNullable<TalkDeps['russian']> => ({ next: () => null, introduced: () => {}, grade: () => {}, ear: () => ({ send: () => {}, close: () => {}, onFinal: () => {} }), picked: () => picked, object: async () => ({ en: 'a cup', ru: 'taza', say: 'taza', sounds: 'TAH-sah' }) })
  it.each(['Russian.', 'learn languages', 'teach me Spanish', "what's this in Russian"])('"%s" with no language says pick one, with no model and no photo', async (w) => {
    const r = rig({ russian: deps(false) }); r.fx('StartOfTurn'); r.conv.onClient({ type: 'hold', auto: true }); r.fx('EndOfTurn', w); await tick()
    expect(r.models).toHaveLength(0); expect(r.requested).toEqual([lines.pick]); expect(r.ofType('look')).toEqual([])
  })
  it('the menu tile with no language says the same', async () => {
    const r = rig({ russian: deps(false) }); r.conv.onClient({ type: 'hold', auto: true }); r.conv.onClient({ type: 'russian' }); await tick()
    expect(r.requested).toEqual([lines.pick])
  })
})
