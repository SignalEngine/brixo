import { afterEach, describe, expect, it } from 'vitest'
import { Conversation, type TalkDeps } from '../src/conversation.js'
import { engineerTalk, ingestText } from '../src/ingest.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { VOICE_DESIGN_Q, VOICE_IDEA_Q, type PartJobsDeps } from '../src/partJobs.js'
import type { EngineerIo } from '../src/partCall.js'
import { createOnScreen, type ScreenHolder } from '../src/onScreen.js'
import { ASK, setup } from './partFakes.js'

// The docked phone's Engineer talk, from the tile and from a call. All fakes: no AI, voice or speech.
const sleep = (ms = 5) => new Promise((r) => setTimeout(r, ms))
const open: Conversation[] = []
afterEach(() => { for (const c of open.splice(0)) c.end('end') })

function world(over: Partial<PartJobsDeps> = {}) {
  const pings: { job: number; text: string }[] = []
  const can = { call: true }
  const s = setup({ now: () => new Date().toISOString(), canCall: () => can.call, callable: () => can.call, ping: async (job, text) => void pings.push({ job: job.id, text }), ...over })
  const store = createStore(s.store?.db ?? openDb(':memory:'))
  store.setSetting('desk_last_seen', new Date().toISOString())
  return { ...s, store, pings, can }
}
type World = ReturnType<typeof world>

function rig(w: World, act?: TalkDeps['act'], screen?: ScreenHolder) {
  const msgs: Record<string, any>[] = []
  const recorded: { who: string; text: string }[] = []
  const acts: string[] = [], models: string[] = []
  const timers: { at: number; fn: () => void; off: boolean }[] = []
  let now = 1_000_000
  const clock = { now: () => now, after: (ms: number, fn: () => void) => { const t = { at: now + ms, fn, off: false }; timers.push(t); return () => { t.off = true } } }
  const advance = (ms: number) => { const end = now + ms; for (;;) { const t = timers.filter((x) => !x.off && x.at <= end).sort((a, b) => a.at - b.at)[0]; if (!t) break; t.off = true; now = t.at; t.fn() } now = end }
  const deps: TalkDeps = {
    screen,
    flux: { send: () => {}, close: () => {} },
    client: { json: (m) => void msgs.push(m as Record<string, any>), audio: () => {}, close: () => {} },
    model: { start: (i) => { models.push(String(i).slice(-120)); return { kill: () => {} } } },
    voice: { async *stream() { yield Buffer.alloc(480) } },
    cap: { reserve: () => true, release: () => {}, force: () => {} },
    context: (h) => h, clock, log: () => {}, modelName: 'haiku', rand: () => 0,
    record: (who, text) => void recorded.push({ who: who === 'lily' ? 'brixo' : 'you', text }),
    act: act ?? (async (words) => { acts.push(words); return 'Done.' }),
    engineer: (io: EngineerIo) => engineerTalk(w.store, { partJobs: w.jobs, allowStack: true }, io),
  }
  const conv = new Conversation(deps)
  open.push(conv)
  let seen = 0, played = 0
  const lines: string[] = []
  const ended = () => msgs.find((m) => m.type === 'ended')
  // As the phone does: the mic is held over his voice, a cut line is answered with what was heard, and a finished line is played, then the mic held again.
  // play false: the Hub works but his voice has not finished. Runs until nothing new has come for a while.
  const flushed = new Set<number>()
  const run = async (play = true) => {
    for (let idle = 0; idle < 16;) {
      await sleep(4)
      const before = seen
      for (; seen < msgs.length; seen++) {
        const m = msgs[seen]!
        if (m.type === 'clause') lines.push(m.text)
        if (ended()) continue
        if (m.type === 'state' && m.state === 'speaking') conv.onClient({ type: 'hold', auto: true, over: true })
        if (m.type === 'flush') { flushed.add(m.turn); conv.onClient({ type: 'heard', turn: m.turn, seconds: 0.5 }) }
      }
      const done = play && !ended() ? msgs.filter((m) => m.type === 'turnDone' && !flushed.has(m.turn))[played] : undefined
      if (done) { played++; conv.onClient({ type: 'drained', turn: done.turn }); if (!ended()) conv.onClient({ type: 'hold', auto: true }) }
      idle = done || seen > before ? 0 : idle + 1
    }
  }
  const flux = (event: string, transcript = '') => conv.onFlux({ type: 'TurnInfo', event, transcript })
  const said = () => lines.splice(0).join(' ')
  const tile = async (call = false) => { conv.onClient({ type: 'hold', auto: true }); conv.onClient({ type: 'engineer', ...(call ? { call: true } : {}) }); await run() }
  const start = async (call = false) => { conv.onClient({ type: 'hold', auto: true }); conv.onClient({ type: 'engineer', ...(call ? { call: true } : {}) }); await run(false) } // he is still speaking his first line
  const say = async (text: string, play = true) => { flux('StartOfTurn'); flux('Update', text); flux('EndOfTurn', text); await run(play) }
  const cards = () => msgs.filter((m) => m.type === 'show' && m.card.app === 'engineer').map((m) => m.card)
  return { conv, msgs, recorded, acts, models, flux, start, run, said, tile, say, cards, ended, advance, drop: () => conv.end('closed', false) }
}

const START = { words: 'a hook for the kitchen', at: new Date().toISOString() }
const toDesign = async (w: World) => {
  const r = await w.jobs.start({ ...START, at: new Date().toISOString() })
  w.jobs.answer(r.job!.id, 'star')
  await w.jobs.answer(r.job!.id, 'small').done
  await w.jobs.makeHere(r.job!.id).done
  return r.job!.id
}
// A job whose finished design is due as a call.
const dueDesign = async (w: World) => { const id = await toDesign(w); await sleep(60); return id }
const status = (w: World, id: number) => w.jobs.get(id)!.status

describe('the tile', () => {
  it('asks what to make, puts the card up, says Got it, then asks the first question', async () => {
    const w = world(), r = rig(w)
    await r.tile()
    expect(r.said()).toBe('What shall we make?')
    await r.say('a hook for the kitchen')
    const line = r.said()
    expect(line).toContain("Got it. A quick question or two, then I'll show you.")
    expect(line).toContain('What shape?')
    expect(r.cards()[0]).toMatchObject({ app: 'engineer', sticky: true, data: { job: 1 } })
    expect(r.recorded.map((x) => x.text)).toEqual(expect.arrayContaining(['What shall we make?', 'a hook for the kitchen']))
    expect(r.acts).toEqual([])
  })
  it('a stop word or silence at "what shall we make" leaves it', async () => {
    const w = world(), r = rig(w)
    await r.tile(); r.said()
    await r.say('never mind')
    expect(r.said()).toBe('Okay, left that.')
    expect(w.jobs.current(new Date().toISOString())).toBeNull()
  })
  // Seen in the first real run: the question took over 6 s, the phone had the mic open, and the talk closed with nothing asked and nobody told.
  const slow = () => {
    const w = world()
    let go = () => {}
    const gate = new Promise<void>((r) => { go = r }), real = w.run.getMockImplementation()!
    w.run.mockImplementation(async (dir, step, signal) => { if (step === 'ask') await gate; return real(dir, step, signal) })
    return { w, go: () => go() }
  }
  it('a first question that takes 60 s is still asked in the same talk', async () => {
    const { w, go } = slow(), r = rig(w)
    await r.tile(); await r.say('a hook for the kitchen'); r.said()
    r.advance(60_000); await r.run()
    expect(r.ended()).toBeUndefined()
    go(); await r.run()
    expect(r.said()).toContain('What shape?')
    expect(w.pings).toEqual([])
  })
  it('the talk closes before the question: one phone notice, or none when he left on purpose', async () => {
    for (const [why, n] of [['wait', 1], ['undock', 1], ['closed', 1], ['menu', 0], ['button', 0], ['mute', 0]] as const) {
      const { w, go } = slow(), r = rig(w)
      await r.tile(); await r.say('a hook for the kitchen')
      if (why === 'wait') r.advance(200_000)
      else if (why === 'closed') r.drop()
      else r.conv.onClient({ type: 'end', why })
      expect(r.conv['over'], why).toBe(true)
      go(); await r.run()
      expect(w.pings, why).toHaveLength(n)
    }
  })
  it('job at work: says so and ends; without a call possible it says the phone', async () => {
    const w = world()
    const id = w.jobs.create(START).id
    const r = rig(w)
    await r.tile()
    expect(r.said()).toBe("I'm still working on it. I'll call you when it's ready.")
    w.can.call = false
    const r2 = rig(w)
    await r2.tile()
    expect(r2.said()).toBe("I'm still working on it. I'll send it to your phone.")
    expect(status(w, id)).toBe('thinking')
  })
  it('older design waiting: carry on says its question again; new asks what to make', async () => {
    const w = world()
    const id = await toDesign(w)
    const r = rig(w)
    await r.tile()
    expect(r.said()).toBe('You have a design waiting. Carry on with it, or make something new?')
    expect(r.cards()[0]).toMatchObject({ data: { job: id } })
    await r.say('carry on')
    expect(r.said()).toContain(VOICE_DESIGN_Q)
    const r2 = rig(w)
    await r2.tile(); r2.said()
    await r2.say('something new')
    expect(r2.said()).toBe('What shall we make?')
  })
  it('older design waiting: other words are asked once more, then left, and never reach the design', async () => {
    const w = world()
    const id = await toDesign(w)
    const before = w.row(id)
    const r = rig(w)
    await r.tile(); r.said()
    await r.say('make it blue')
    expect(r.said()).toBe('Carry on, or something new?')
    await r.say('make it blue')
    expect(r.said()).toBe('Okay, left that.')
    expect(w.row(id)).toMatchObject({ status: 'design', answers: before.answers })
  })
  it('a finished design from today: shows it and asks what next', async () => {
    const w = world()
    const id = await toDesign(w)
    await w.jobs.approve(id).done
    const r = rig(w)
    await r.tile()
    expect(r.said()).toBe('Your last print file is here if you need it. What shall we make next?')
    expect(r.cards()[0]).toMatchObject({ data: { job: id } })
  })
  it('a question that gets silence sends the phone notice once', async () => {
    const w = world()
    const id = await toDesign(w)
    w.pings.length = 0
    const r = rig(w)
    await r.tile()
    await r.say('carry on')
    r.advance(60_000); await r.run()
    expect(r.ended()).toBeTruthy()
    expect(w.pings).toEqual([{ job: id, text: expect.stringContaining('design is ready') }])
  })
  it('"stop" at a question keeps the job and sends nothing', async () => {
    const w = world()
    const id = await toDesign(w)
    w.pings.length = 0
    const r = rig(w)
    await r.tile()
    await r.say('carry on')
    await r.say('stop')
    r.advance(60_000); await r.run()
    expect(w.pings).toEqual([])
    expect(status(w, id)).toBe('design')
  })
  it('is ignored during a drill; the tap drops room talk held for his name', async () => {
    const w = world(), r = rig(w)
    const inside = r.conv as unknown as { drill: unknown; nameGate: unknown }
    inside.nameGate = { heard: [], nameless: false }
    inside.drill = {}
    await r.tile()
    expect(r.said()).toBe('')
    expect(inside.nameGate).toBeNull()
    inside.drill = null
  })
  // New app against an old Hub: a message type it does not know does nothing.
  it('a message the Hub does not know says and sends nothing', async () => {
    const w = world(), r = rig(w)
    r.conv.onClient({ type: 'hold', auto: true })
    await r.run()
    const before = r.msgs.length
    r.conv.onClient({ type: 'not-a-message' }); await r.run()
    expect(r.msgs.length).toBe(before)
    expect(r.said()).toBe('')
  })
  it('is ignored during a turn or an open question', async () => {
    const w = world(), r = rig(w)
    await r.tile()
    r.conv.onClient({ type: 'engineer' }); await r.run()
    expect(r.said()).toBe('What shall we make?')
  })
})

describe('after an engineer talk', () => {
  it('the talk is an ordinary one again: "stop" during an action stops the action, not the talk', async () => {
    const w = world()
    const r = rig(w, () => new Promise<never>(() => {}))
    await r.tile()
    await r.say('leave it')
    await r.say('turn the lamp on')
    await r.say('stop')
    expect(r.ended()).toBeUndefined()
  })
})

describe('spoken with no tile, in the talk', () => {
  it('the talk hands the action the card send, and tells it when a question got silence', async () => {
    const w = world()
    let why: string | null = 'unset'
    const r = rig(w, async (_w, _c, _p, _l, _t, _a, askName, part) => {
      part!.show(7)
      await askName!('What shape?')
      why = part!.why()
      return 'Kept.'
    })
    r.conv.onClient({ type: 'hold', auto: true })
    await r.say('design me a part for this')
    expect(r.cards().at(-1)).toMatchObject({ app: 'engineer', data: { job: 7 }, sticky: true })
    r.advance(60_000); await r.run()
    expect(why).toBe('silence')
  })
  it('a talk that closed before the question counts as silence', async () => {
    const w = world()
    let why: string | null = 'unset', go = () => {}
    const gate = new Promise<void>((r) => { go = r })
    const r = rig(w, async (_w, _c, _p, _l, _t, _a, askName, part) => { await gate; await askName!('What shape?'); why = part!.why(); return 'Kept.' })
    r.conv.onClient({ type: 'hold', auto: true })
    await r.say('design me a part for this')
    r.drop(); go(); await r.run()
    expect(why).toBe('silence')
  })
})

describe('the full voice path', () => {
  it('make, answer, idea, yes, call, yes, done call', async () => {
    const w = world(), r = rig(w)
    await r.tile()
    await r.say('a hook for the kitchen')
    await r.say('star')
    await r.say('small')
    expect(r.said()).toContain(VOICE_IDEA_Q)
    await r.say('yes')
    expect(r.said()).toContain("I'm on it. I'll call you when it's ready, in a minute or two.")
    await sleep(100)
    expect(status(w, 1)).toBe('design')
    const call = rig(w)
    await call.tile(true)
    expect(call.said()).toBe(`Your design is ready. Take a look. ${VOICE_DESIGN_Q}`)
    await call.say('yes')
    expect(call.said()).toContain("Thanks. I'm making the print file now. I'll call you when it's ready, in a few minutes.")
    expect(call.ended()).toBeTruthy()
    await sleep(100)
    expect(status(w, 1)).toBe('done')
    const last = rig(w)
    await last.tile(true)
    expect(last.said()).toBe('Your print file is ready. Tap Save to keep it on this phone.')
    expect(last.ended()).toMatchObject({ reason: 'quiet' })
    expect(w.row(1)).toMatchObject({ call_at: null, call_taken_at: null })
    expect(w.pings).toEqual([])
  })
})

describe('a call talk', () => {
  const called = async (screen?: ScreenHolder) => { const w = world(); const id = await dueDesign(w); w.pings.length = 0; const r = rig(w, undefined, screen); await r.tile(true); r.said(); return { w, id, r } }
  const changes = (w: World, id: number) => w.row(id).answers
  it('with no call due he says nothing and ends', async () => {
    const w = world(), r = rig(w)
    await r.tile(true)
    expect(r.said()).toBe('')
    expect(r.ended()).toMatchObject({ reason: 'quiet' })
  })
  it('owner gone from the desk: the call is left for the time-out', async () => {
    const w = world()
    const id = await dueDesign(w)
    w.store.setSetting('desk_last_seen', '2020-01-01T00:00:00.000Z')
    const r = rig(w)
    await r.tile(true)
    expect(r.said()).toBe('')
    expect(w.row(id).call_at).not.toBeNull()
  })
  it('free words change nothing without a yes', async () => {
    const { w, id, r } = await called()
    const before = changes(w, id)
    await r.say('make it taller')
    expect(r.said()).toBe('Did you say: "make it taller"?')
    await r.say('no, turn the heating on')
    expect(r.said()).toBe('OK, nothing changed. Say my name to change it.')
    expect(r.ended()).toBeTruthy()
    expect(status(w, id)).toBe('design')
    expect(changes(w, id)).toBe(before)
    expect(r.acts).toEqual([])
    expect(w.pings).toEqual([{ job: id, text: expect.any(String) }])
  })
  it('a yes to the read-back uses the words, and no second read-back follows', async () => {
    const { w, id, r } = await called()
    await r.say('make it taller')
    r.said()
    await r.say('yes')
    expect(r.said()).not.toContain('Did you say')
    expect(status(w, id)).not.toBe('stopped')
    expect(w.row(id).answered_at).not.toBeNull()
    expect(w.pings).toEqual([])
  })
  it('silence at the read-back: no line, one notice', async () => {
    const { w, id, r } = await called()
    await r.say('make it taller'); r.said()
    r.advance(60_000); await r.run()
    expect(r.said()).toBe('')
    expect(w.pings).toEqual([{ job: id, text: expect.any(String) }])
  })
  it('no answer at all: ends silently, one notice', async () => {
    const { w, id, r } = await called()
    r.advance(60_000); await r.run()
    expect(r.said()).toBe('')
    expect(r.ended()).toBeTruthy()
    expect(w.pings).toEqual([{ job: id, text: expect.any(String) }])
  })
  it('"stop" keeps the job and sends no notice', async () => {
    const { w, id, r } = await called()
    await r.say('stop')
    expect(r.ended()).toMatchObject({ reason: 'stop' })
    expect(status(w, id)).toBe('design')
    expect(w.row(id).call_taken_at).toBeNull()
    expect(w.pings).toEqual([])
  })
  it('words said while he speaks the call line run nothing', async () => {
    const w = world(); const id = await dueDesign(w)
    const r = rig(w)
    r.conv.onClient({ type: 'hold', auto: true }); r.conv.onClient({ type: 'engineer', call: true })
    for (let i = 0; i < 10; i++) await sleep()
    r.conv.onClient({ type: 'hold', auto: true, over: true })
    r.conv.onFlux({ type: 'TurnInfo', event: 'StartOfTurn', transcript: '' })
    r.conv.onFlux({ type: 'TurnInfo', event: 'EndOfTurn', transcript: 'turn the heating on' })
    await r.run()
    expect(r.acts).toEqual([])
    expect(r.said()).toContain(VOICE_DESIGN_Q)
    expect(status(w, id)).toBe('design')
  })
  it('a done line cut off sends one notice', async () => {
    const w = world(); const id = await toDesign(w)
    await w.jobs.approve(id).done; await sleep(60)
    w.pings.length = 0
    const r = rig(w)
    r.conv.onClient({ type: 'hold', auto: true }); r.conv.onClient({ type: 'engineer', call: true })
    for (let i = 0; i < 10; i++) await sleep()
    r.drop()
    await sleep(20)
    expect(w.pings).toEqual([{ job: id, text: expect.stringContaining('print file is ready') }])
  })
  it('the show message carries only the job number', async () => {
    const { r } = await called()
    expect(JSON.stringify(r.msgs.filter((m) => m.type === 'show'))).not.toContain('Christmas')
  })
  // The screen record is what the next "Brixo" is told is on the face: the card empties it, so no title gets in.
  it('the screen record holds nothing about the job', async () => {
    const screen = createOnScreen()
    screen.set({ app: 'weather', at: 0, text: 'rain at noon' })
    const { r } = await called(screen)
    expect(r.cards().length).toBeGreaterThan(0)
    expect(screen.get()).toBeNull()
  })
})

describe('spoken with no tile', () => {
  it('puts the card up before each question and a silence sends the notice', async () => {
    const w = world()
    const shown: number[] = []
    let why: 'silence' | 'stop' | null = null
    const ai = { understand: async () => [{ type: 'part_design', text: 'a hook for the kitchen' }] } as never
    const got = await ingestText(w.store, ai, 'design me a hook', new Date().toISOString(), null, { partJobs: w.jobs, allowStack: true, source: 'talk', nameStack: async () => { why = 'silence'; return null }, part: { show: (id) => void shown.push(id), why: () => why } })
    await sleep(20)
    expect(got.reply).toContain('kept')
    expect(shown).toEqual([1])
    expect(w.pings).toHaveLength(1)
  })
})

// The review of 27 Dec: while an Engineer talk runs, one place owns the mic.
describe('the mic during an Engineer talk', () => {
  const gated = () => { let go = () => {}; const gate = new Promise<void>((r) => { go = r }); return { go: () => go(), w: world({ run: (async () => { await gate; return ASK }) as never }) } }
  const calling = async (status: 'design' | 'done' = 'design') => {
    const w = world(), id = await toDesign(w)
    if (status === 'done') await w.jobs.approve(id).done
    await sleep(60); w.pings.length = 0
    return { w, id, r: rig(w) }
  }
  const failedCall = async () => {
    const c = await calling()
    c.w.store.db.prepare("UPDATE part_jobs SET status = 'failed', problem = 'x', resume_status = 'working', call_at = ?, call_text = 'x' WHERE id = ?").run(new Date().toISOString(), c.id)
    return c
  }
  const quiet = (r: ReturnType<typeof rig>) => { expect(r.models).toEqual([]); expect(r.acts).toEqual([]) }

  it('a question ready while "Got it" still plays is asked after it, and its answer goes to the job', async () => {
    const w = world(), r = rig(w)
    await r.tile(); r.said()
    await r.say('a hook for the kitchen', false)
    expect(r.said()).not.toContain('What shape?')
    await r.run()
    expect(r.said()).toContain('What shape?')
    await r.say('star')
    expect(w.jobs.get(1)!.answers[0]).toMatchObject({ answer: 'star' })
    quiet(r)
  })
  it('words while he works out the question run nothing; "stop" there ends it with no notice', async () => {
    const { w, go } = gated(), r = rig(w)
    await r.tile(); await r.say('a hook for the kitchen')
    await r.say('turn the heating on')
    await r.say('Brixo, what is the weather')
    quiet(r)
    expect(r.ended()).toBeUndefined()
    await r.say('stop'); go(); await r.run()
    expect(r.ended()).toMatchObject({ reason: 'stop' })
    expect(w.pings).toEqual([])
  })
  it('several print files: he does not say "Tap Save", the card has no Save button then', async () => {
    const { w, id, r } = await calling('done')
    w.store.db.prepare("UPDATE part_jobs SET files = '[\"a.3mf\",\"b.3mf\"]' WHERE id = ?").run(id)
    await r.start(true); await r.run()
    expect(r.said()).toBe('Your print files are ready. Open the Engineer page on your phone to save them.')
  })
  it('room words over the done line: it plays to its end, nothing runs, no notice', async () => {
    for (const words of ['wait, turn the heating on', 'no, not that one', 'Brixo turn the heating on']) {
      const { w, r } = await calling('done')
      await r.start(true); await r.say(words, false); await r.run()
      quiet(r)
      expect(r.said(), words).toBe('Your print file is ready. Tap Save to keep it on this phone.')
      expect(r.ended(), words).toMatchObject({ reason: 'quiet' })
      expect(w.pings, words).toEqual([])
    }
  })
  it('"stop" over the done line, also when the line ends before Flux ends his turn: no notice', async () => {
    const a = await calling('done')
    await a.r.start(true); await a.r.say('Your print file is ready. Stop.', false)
    expect(a.r.ended()).toMatchObject({ reason: 'stop' })
    const b = await calling('done')
    await b.r.start(true); b.r.flux('StartOfTurn'); b.r.flux('Update', 'stop'); await b.r.run()
    await sleep(30)
    expect(b.r.ended()).toBeTruthy()
    expect([...a.w.pings, ...b.w.pings]).toEqual([])
  })
  it('"stop" begun over a question and ended after it still counts', async () => {
    const { w, r, id } = await calling()
    await r.start(true); r.flux('StartOfTurn'); r.flux('Update', 'stop'); await r.run()
    r.flux('EndOfTurn', 'stop'); await r.run()
    expect(r.ended()).toMatchObject({ reason: 'stop' })
    expect(w.pings).toEqual([]); expect(status(w, id)).toBe('design')
  })
  it('room talk that starts "no" or "wait" over a question changes nothing: the question can still be answered', async () => {
    for (const words of ['no, the other one', 'wait, where are my keys', 'stop by the shop on the way']) {
      const { w, id, r } = await calling()
      await r.start(true); await r.say(words, false); await r.run()
      expect(r.ended(), words).toBeUndefined()
      await r.say('yes')
      expect(status(w, id), words).toBe('finishing' === status(w, id) ? 'finishing' : 'done')
      quiet(r)
    }
  })
  it('after an accepted answer the rest of the call still takes only answers', async () => {
    const w = world(), s = await w.jobs.start({ ...START }), id = s.job!.id
    w.store.db.prepare("UPDATE part_jobs SET call_at = ?, call_text = 'x' WHERE id = ?").run(new Date().toISOString(), id); w.pings.length = 0
    const r = rig(w)
    await r.tile(true); await r.say('star'); await r.say('yes', false) // "How big?" is now being said
    await r.say('turn the heating on', false); await r.run()
    quiet(r)
    expect(w.jobs.get(id)!.answers).toHaveLength(1)
    r.drop(); await r.run()
    expect(w.pings).toHaveLength(1) // the line was lost at an open question
  })
  it('half a line from before the tap is never sent or joined', async () => {
    for (const call of [false, true]) {
      const { w, r } = call ? await calling() : { w: world(), r: undefined as never }
      const x = r ?? rig(w)
      x.conv.onClient({ type: 'hold', auto: true })
      x.flux('StartOfTurn'); x.flux('Update', 'turn the heating on and'); x.flux('EndOfTurn', 'turn the heating on and')
      x.flux('StartOfTurn'); x.flux('Update', 'the lights')
      x.conv.onClient({ type: 'engineer', ...(call ? { call: true } : {}) }); await x.run()
      x.flux('EndOfTurn', 'the lights off'); x.advance(3000); await x.run()
      quiet(x)
      if (!call) { await x.say('a hook for the kitchen'); expect(w.row(1).words).toBe('a hook for the kitchen') }
    }
  })
  it('a stuck call: yes and carry on try again, no keeps it; the call is closed each time', async () => {
    for (const [words, moved] of [['yes', true], ['carry on', true], ['no', false]] as const) {
      const { w, id, r } = await failedCall()
      w.run.mockClear()
      await r.tile(true); r.said(); await r.say(words); await sleep(60)
      expect(r.said(), words).not.toContain("can't do that")
      expect(w.run.mock.calls.length > 0, words).toBe(moved)
      expect(w.row(id).call_taken_at, words).toBeNull()
      expect(r.ended(), words).toBeTruthy()
    }
  })
  it('an answer made of the words of his question counts, however fast', async () => {
    const w = world(), id = await toDesign(w), r = rig(w)
    await r.tile(); await r.say('carry on'); r.said()
    r.advance(1000); await r.say('make the print file')
    expect(['finishing', 'done']).toContain(status(w, id))
    const w2 = world({ run: (async () => ({ ...ASK, questions: [{ ask: 'How should it close?', options: ['Hinged, snaps shut', 'Two halves', 'You pick'] }] })) as never }), r2 = rig(w2)
    await r2.tile(); await r2.say('a clip'); expect(r2.said()).toContain('How should it close?')
    await r2.say('Hinged, snaps shut')
    expect(w2.jobs.get(1)!.answers[0]).toMatchObject({ answer: 'Hinged, snaps shut' })
  })
  it('his own last words back at once are his echo; the answer after them counts', async () => {
    const { w, id, r } = await calling()
    await r.tile(true); r.said()
    await r.say('me what to change')
    expect(r.said()).toBe('')
    r.advance(3000); await r.say('yes')
    expect(status(w, id)).not.toBe('design')
  })
  it('the choice with no new picture is asked again, and yes starts the design', async () => {
    const w = world({ canDraw: () => false }), id = (await w.jobs.start({ ...START })).job!.id
    w.jobs.answer(id, 'star'); await w.jobs.answer(id, 'small').done; await sleep(60)
    w.store.db.prepare("UPDATE part_jobs SET call_at = ?, call_text = 'x' WHERE id = ?").run(new Date().toISOString(), id); w.pings.length = 0
    const r = rig(w)
    await r.tile(true); await r.say('make it taller'); r.said(); await r.say('yes')
    expect(r.said()).toContain("Noted. I've saved that change")
    expect(r.ended()).toBeUndefined()
    await r.say('yes')
    expect(r.said()).toContain("I'm on it.")
    expect(r.ended()).toBeTruthy()
  })
  it('a long answer is not cut off, and a pause in it is waited for', async () => {
    const w = world(), r = rig(w)
    await r.tile()
    r.flux('StartOfTurn'); r.flux('Update', 'a hook that'); r.advance(11_000); r.flux('Update', 'a hook that goes over'); r.advance(11_000)
    r.flux('EndOfTurn', 'a hook that goes over the'); r.advance(1000)
    await r.say('kitchen door')
    expect(w.row(1).words).toBe('a hook that goes over the kitchen door')
  })
  it('"wait" at a question gives him time, it is not the answer', async () => {
    const w = world(), r = rig(w)
    await r.tile(); await r.say('wait')
    expect(r.ended()).toBeUndefined()
    await r.say('a hook'); expect(w.row(1).words).toBe('a hook')
  })
  it('spoken with no tile: a question without "?" waits as long as one with it', async () => {
    let got: string | null = 'unset'
    const r = rig(world(), async (_w, _c, _p, _l, _t, _a, askName) => { got = await askName!('Is this it? Say yes, or say laptop.'); return 'Kept.' })
    r.conv.onClient({ type: 'hold', auto: true }); await r.say('design me a part for this')
    r.advance(9000); expect(r.ended()).toBeUndefined()
    await r.say('say laptop'); expect(got).toBe('say laptop')
  })
  it('the record holds his words only once accepted', async () => {
    const no = await calling()
    await no.r.tile(true); await no.r.say('my own business'); await no.r.say('no')
    expect(JSON.stringify(no.r.recorded.filter((x) => x.who === 'you'))).not.toContain('business')
    const yes = await calling()
    await yes.r.tile(true); await yes.r.say('make it taller'); await yes.r.say('yes')
    expect(yes.r.recorded).toContainEqual({ who: 'you', text: 'make it taller' })
  })
  it('quiet mode or cooking since the call came due: it is left for the time-out', async () => {
    const { w, id, r } = await calling('done')
    w.can.call = false
    await r.tile(true)
    expect(r.said()).toBe(''); expect(w.row(id).call_at).not.toBeNull()
  })
  it('his name over a call question stops the voice, and the answer after it counts', async () => {
    const { w, id, r } = await calling()
    await r.start(true)
    const turn = r.msgs.filter((m) => m.type === 'clause').at(-1)!.turn
    r.conv.onClient({ type: 'stop', by: 'wake', turn, seconds: 0.5 })
    r.flux('Update', 'Your design is ready Brixo yes'); r.flux('EndOfTurn', 'Your design is ready Brixo yes'); await r.run()
    expect(status(w, id)).not.toBe('design'); quiet(r)
  })
  it('a wave over a call line stops it with no notice', async () => {
    const { w, r } = await calling('done')
    await r.start(true)
    r.conv.onClient({ type: 'stop', by: 'wave', turn: r.msgs.filter((m) => m.type === 'clause').at(-1)!.turn, seconds: 0.5 }); await r.run()
    expect(r.ended()).toMatchObject({ reason: 'stop' }); expect(w.pings).toEqual([])
  })
  // The second review, 27 Dec.
  it('a room line that only ends in "quiet" or "enough" ends nothing', async () => {
    for (const words of ['Kids, quiet!', "That's quite enough. Quiet.", 'Come on. Stop.']) {
      const { w, r } = await calling('done')
      await r.start(true); await r.say(words, false); await r.run()
      expect(r.ended(), words).toMatchObject({ reason: 'quiet' })
      const { w: w2, go } = gated(), r2 = rig(w2)
      await r2.tile(); await r2.say('a hook for the kitchen'); await r2.say(words); r2.said()
      expect(r2.ended(), words).toBeUndefined()
      go(); await r2.run()
      expect(r2.said(), words).toContain('?')
      expect([...w.pings, ...w2.pings]).toEqual([])
    }
  })
  it('"Stop by the shop" over a tile line does not end the talk at "Stop"', async () => {
    const r = rig(world())
    await r.start(); r.flux('StartOfTurn'); r.flux('Update', 'Stop'); r.flux('Update', 'Stop by the shop'); r.flux('EndOfTurn', 'Stop by the shop'); await r.run()
    expect(r.ended()).toBeUndefined()
  })
  it('he goes away and the first question then fails: one notice; none when he left on purpose', async () => {
    for (const [why, n] of [['undock', 1], ['closed', 1], ['menu', 0]] as const) {
      let fail = () => {}
      const gate = new Promise<void>((_, no) => { fail = () => no(new Error('no answer')) })
      const w = world({ run: (async () => { await gate; return ASK }) as never }), r = rig(w)
      await r.tile(); await r.say('a hook for the kitchen')
      if (why === 'closed') r.drop(); else r.conv.onClient({ type: 'end', why })
      fail(); await r.run(); await sleep(60)
      expect(w.row(1).status, why).toBe('failed')
      expect(w.pings, why).toHaveLength(n)
    }
  })
  it('"stop" after a pause in his answer stops, it is not part of the answer', async () => {
    const w = world(), r = rig(w)
    await r.tile(); r.flux('StartOfTurn'); r.flux('EndOfTurn', 'a hook for the'); await r.say('stop')
    expect(r.ended()).toMatchObject({ reason: 'stop' })
    expect(w.row(1)).toBeUndefined()
  })
  it('a slow action keeps its result, but the room is not answered in the long wait', async () => {
    let done = () => {}
    const gate = new Promise<void>((r) => { done = r }), acts: string[] = []
    const r = rig(world(), async (words) => { acts.push(words); await gate; return 'The heating is on.' })
    r.conv.onClient({ type: 'hold', auto: true }); await r.say('design me a part for this')
    r.conv.onClient({ type: 'stop', by: 'wake', turn: r.msgs.filter((m) => m.type === 'clause').at(-1)!.turn, seconds: 0.5 }); await r.run() // his name over "On it.": listening, the action still runs
    r.models.length = 0
    r.advance(20_000); await r.say('my sister is coming over on Sunday with the kids')
    expect(r.models).toEqual([]); expect(acts).toHaveLength(1); expect(r.ended()).toBeUndefined()
    done(); await r.run()
    expect(r.said()).toContain('The heating is on.')
  })
  it('his name still works in the long wait of a slow action', async () => {
    const r = rig(world(), () => new Promise(() => {}))
    r.conv.onClient({ type: 'hold', auto: true }); await r.say('design me a part for this')
    r.conv.onClient({ type: 'stop', by: 'wake', turn: r.msgs.filter((m) => m.type === 'clause').at(-1)!.turn, seconds: 0.5 }); await r.run() // his name over "On it.": listening, the action still runs
    r.models.length = 0
    r.advance(20_000); await r.say('Brixo, what is the weather like in Rome')
    expect(r.models).toHaveLength(1)
  })
  // The third review, 27 Dec.
  const longWait = async () => {
    const r = rig(world(), () => new Promise(() => {}))
    r.conv.onClient({ type: 'hold', auto: true }); await r.say('design me a part for this')
    r.conv.onClient({ type: 'stop', by: 'wake', turn: r.msgs.filter((m) => m.type === 'clause').at(-1)!.turn, seconds: 0.5 }); await r.run()
    r.models.length = 0
    return r
  }
  it('a sentence he began just before the normal wait ran out is answered', async () => {
    const r = await longWait()
    r.flux('StartOfTurn'); r.advance(20_000); expect(r.conv['owed']).toBe(true)
    r.flux('Update', 'what is the weather'); r.flux('EndOfTurn', 'what is the weather like in Rome'); await r.run()
    expect(r.models).toHaveLength(1)
    const room = await longWait() // the same words begun after it: the room
    room.advance(20_000); await room.say('what is the weather like in Rome')
    expect(room.models).toEqual([])
  })
  it('words begun in an Engineer talk do not pass the long wait after it', async () => {
    const r = await longWait() // his last line began in the normal wait
    r.conv['eng'] = { q: null, text: '', upd: '', raw: '', heard: '', stopping: false } as any
    r.flux('StartOfTurn') // the talk owns the mic
    r.conv['eng'] = null; r.conv['owed'] = true
    r.flux('Update', 'what is the weather'); r.flux('EndOfTurn', 'what is the weather like in Rome'); await r.run()
    expect(r.models).toEqual([])
  })
  it('"thanks" to a ringing alarm is heard in the long wait', async () => {
    for (const ringing of [true, false]) {
      const r = await longWait()
      r.advance(20_000); r.conv['ringing'] = ringing
      r.flux('StartOfTurn'); r.flux('EndOfTurn', 'thanks')
      expect(r.conv['owed'], String(ringing)).toBe(!ringing)
    }
  })
  it('a question that got no voice does not make the next action think he is gone', async () => {
    const whys: unknown[] = []; let asked = 0
    const r = rig(world(), async (_w, _c, _p, _l, _t, _a, askName, eng) => {
      if (!asked++) { await askName!('Is this it?'); return 'Kept.' }
      whys.push(eng!.why()); return 'Done.'
    })
    const voice = (r.conv as any).d.voice
    ;(r.conv as any).d.voice = { async *stream(t: string) { if (/\?/.test(t)) throw new Error('voice'); yield Buffer.alloc(480) } }
    r.conv.onClient({ type: 'hold', auto: true }); await r.say('design me a part for this')
    expect(r.conv['timedOut']).toBe(true)
    ;(r.conv as any).d.voice = voice
    await r.say('design me a part for this')
    expect(whys).toEqual([null])
  })
  it('words from before his name cut the voice are not in the answer', async () => {
    const { w, id, r } = await calling()
    await r.start(true); r.flux('StartOfTurn'); r.flux('Update', 'turn the lights off')
    r.conv.onClient({ type: 'stop', by: 'wake', turn: r.msgs.filter((m) => m.type === 'clause').at(-1)!.turn, seconds: 0.5 })
    r.flux('EndOfTurn', 'turn the lights off yes'); await r.run()
    expect(status(w, id)).not.toBe('design')
  })
  it('a second tile tap while he thinks changes nothing', async () => {
    const { w, go } = gated(), r = rig(w)
    await r.tile(); await r.say('a hook for the kitchen'); await r.tile(); go(); await r.run(); r.said()
    await r.say('star')
    expect(w.jobs.get(1)!.answers[0]).toMatchObject({ answer: 'star' })
  })
  it('his voice fails on a question: one notice', async () => {
    const w = world(), r = rig(w)
    await r.tile()
    ;(r.conv as any).d.voice = { async *stream(t: string) { if (/\?/.test(t)) throw new Error('voice'); yield Buffer.alloc(480) } }
    await r.say('a hook for the kitchen'); await sleep(60); await r.run()
    expect(w.pings).toHaveLength(1)
  })
})
