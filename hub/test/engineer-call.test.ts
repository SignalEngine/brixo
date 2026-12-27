import { describe, expect, it, vi } from 'vitest'
import { CHOOSE_Q, DESIGN_Q, KEPT, NO_PICTURE_Q, VOICE_DESIGN_Q, VOICE_IDEA_Q, type PartJobsDeps } from '../src/partJobs.js'
import { createCallGate } from '../src/partCall.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { setup } from './partFakes.js'

// "He calls you back": who may be called, and that exactly one of a call and a phone notice reaches the owner. All fakes.
const START = { words: 'a hook for the kitchen', at: '2026-12-27T12:00:00.000Z' }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function world(over: Partial<PartJobsDeps> = {}) {
  let clock = Date.parse('2026-12-27T12:00:00.000Z')
  const at = { ms: () => clock, iso: () => new Date(clock).toISOString(), pass: (ms: number) => { clock += ms } }
  const pings: { job: number; text: string }[] = []
  const can = { call: true }
  const s = setup({ now: at.iso, canCall: () => can.call, callable: () => can.call, ping: async (job, text) => void pings.push({ job: job.id, text }), ...over })
  return { ...s, at, pings, can }
}
type World = ReturnType<typeof world>
const toDesign = async (s: World) => {
  const r = await s.jobs.start(START)
  s.jobs.answer(r.job!.id, 'star')
  await s.jobs.answer(r.job!.id, 'small').done
  await s.jobs.makeHere(r.job!.id).done
  return r.job!.id
}
const toDone = async (s: World) => { const id = await toDesign(s); await s.jobs.approve(id).done; return id }

describe('who may be called', () => {
  const gate = (o: { iso?: string; seen?: string; quiet?: boolean; cooking?: boolean; bubbles?: string } = {}) => {
    const store = createStore(openDb(':memory:'))
    let now = o.iso ?? '2026-12-27T12:00:00.000Z'
    store.setSetting('desk_last_seen', o.seen ?? now)
    if (o.quiet) store.setSetting('desk_quiet', 'on')
    const g = createCallGate({ store, now: () => now, cooking: () => !!o.cooking })
    return { g, at: (iso: string) => { now = iso; store.setSetting('desk_last_seen', iso) } }
  }
  const job = (answeredAt: string | null = null) => ({ answeredAt })
  it('needs the desk, no quiet mode, no cooking, and a page that asked in the last 90 s', () => {
    const ok = gate(); ok.g.asked()
    expect([ok.g.callable(), ok.g.canCall(job())]).toEqual([true, true])
    for (const o of [{ seen: '2026-12-27T11:00:00.000Z' }, { quiet: true }, { cooking: true }]) { const x = gate(o); x.g.asked(); expect(x.g.canCall(job())).toBe(false) }
    expect(gate().g.canCall(job())).toBe(false) // the page never asked
    ok.at('2026-12-27T12:01:30.000Z'); expect(ok.g.callable()).toBe(true)
    ok.at('2026-12-27T12:01:31.000Z'); expect(ok.g.callable()).toBe(false)
  })
  it('calls from 07:00 to 22:00 London, or within 15 minutes of an answer', () => {
    const at = (iso: string, answered: string | null) => { const x = gate({ iso }); x.g.asked(); return x.g.canCall(job(answered)) }
    expect(at('2026-12-27T07:00:00.000Z', null)).toBe(true)
    expect(at('2026-12-27T06:59:00.000Z', null)).toBe(false)
    expect(at('2026-12-27T22:00:00.000Z', null)).toBe(false)
    expect(at('2026-12-27T23:00:00.000Z', '2026-12-27T22:55:00.000Z')).toBe(true)
    expect(at('2026-12-27T23:00:00.000Z', '2026-12-27T22:20:00.000Z')).toBe(false)
  })
})

describe('a finished step', () => {
  it('writes a call and keeps the phone quiet; with no call possible the notice is as before', async () => {
    const s = world()
    const id = await toDesign(s)
    expect(s.row(id).call_at).toBeTruthy()
    expect(s.row(id).call_text).toContain('design is ready')
    expect(s.sent.at(-1)).toMatchObject({ quiet: true, job: id })
    const t = world()
    t.can.call = false
    const other = await toDesign(t)
    expect(t.row(other).call_at).toBeNull()
    expect(t.sent.at(-1)).toMatchObject({ quiet: false })
  })
  it('makes no call while he is looking at the job page', async () => {
    const s = world({ lookMs: 20 })
    const r = await s.jobs.start(START)
    s.jobs.answer(r.job!.id, 'star')
    await s.jobs.answer(r.job!.id, 'small').done
    s.jobs.looked(r.job!.id, 'choose')
    await sleep(40)
    expect(s.row(r.job!.id).call_at).toBeNull()
  })
  it('makes no call when he has already answered before the notice fires', async () => {
    const s = world({ lookMs: 20 })
    const id = (await s.jobs.start(START)).job!.id
    s.jobs.answer(id, 'star')
    const drawn = s.jobs.answer(id, 'small')
    await drawn.done
    s.jobs.answer(id, 'yes')
    await sleep(40)
    expect(s.row(id).status).not.toBe('choose')
    expect(s.sent.filter((n) => /picture is ready/.test(n.text)).map((n) => n.quiet)).toEqual([false])
  })
  it('a new step, a stop and a retry clear the call', async () => {
    const s = world()
    const id = await toDesign(s)
    s.can.call = false
    s.jobs.change(id, 'make it taller')
    expect(s.row(id).call_at).toBeNull()
    expect(s.row(id).call_text).toBeNull()
  })
  it('a job failed by a restart says so', async () => {
    const s = world()
    const id = (await s.jobs.start(START)).job!.id
    s.store.db.prepare("UPDATE part_jobs SET status = 'working' WHERE id = ?").run(id)
    s.jobs.recover()
    await sleep(0)
    expect(s.sent.map((n) => n.text)).toEqual([expect.stringContaining('I got stuck on your')])
  })
})

describe('taking a call', () => {
  it('only one of two pages wins', async () => {
    const s = world()
    const id = await toDesign(s)
    expect(s.jobs.callDue()).toEqual({ id, at: s.row(id).call_at })
    expect(s.jobs.takeCall()?.id).toBe(id)
    expect(s.jobs.takeCall()).toBeNull()
    expect(s.row(id)).toMatchObject({ call_at: null })
    expect(s.row(id).call_taken_at).toBeTruthy()
    expect(s.row(id).call_text).toContain('design is ready')
  })
  it('a take that lost the row to another writer gets nothing', async () => {
    const s = world()
    const id = await toDesign(s)
    const prepare = s.store.db.prepare.bind(s.store.db)
    const spy = vi.spyOn(s.store.db, 'prepare').mockImplementation((sql: string) => {
      if (/^UPDATE part_jobs SET call_at = NULL, call_taken_at/.test(sql)) prepare('UPDATE part_jobs SET call_at = NULL, call_text = NULL WHERE id = ?').run(id) // the time-out got there first
      return prepare(sql)
    })
    expect(s.jobs.takeCall()).toBeNull()
    spy.mockRestore()
  })
  it('not taken in 2 minutes: the phone gets the notice once, and the call is gone', async () => {
    const s = world()
    const id = await toDesign(s)
    const text = s.row(id).call_text
    s.at.pass(119_000); await s.jobs.sweepCalls()
    expect(s.pings).toEqual([])
    s.at.pass(1_000); await s.jobs.sweepCalls(); await s.jobs.sweepCalls()
    expect(s.pings).toEqual([{ job: id, text }])
    expect(s.jobs.callDue()).toBeNull()
    expect(s.jobs.takeCall()).toBeNull()
  })
  it('a call older than 2 minutes is never spoken, even before the tick', async () => {
    const s = world()
    await toDesign(s)
    s.at.pass(120_000)
    expect(s.jobs.callDue()).toBeNull()
    expect(s.jobs.takeCall()).toBeNull()
  })
  it('a taken call that got no answer pings once', async () => {
    const s = world()
    const id = await toDesign(s)
    s.jobs.takeCall()
    await s.jobs.endCall(id, 'missed'); await s.jobs.endCall(id, 'missed')
    expect(s.pings).toHaveLength(1)
  })
  it('a heard call and a "stop" send nothing', async () => {
    for (const how of ['heard', 'stop'] as const) {
      const s = world()
      const id = await toDesign(s)
      s.jobs.takeCall()
      await s.jobs.endCall(id, how)
      s.at.pass(600_000); await s.jobs.sweepCalls()
      expect(s.pings).toEqual([])
    }
  })
  it('an accepted answer clears the call and is remembered', async () => {
    const s = world()
    const id = await toDesign(s)
    s.jobs.takeCall()
    s.jobs.answered(id)
    expect(s.row(id)).toMatchObject({ call_at: null, call_text: null, call_taken_at: null, answered_at: s.at.iso() })
  })
  it('a taken call left open by a restart pings after 3 minutes, once; an open talk is left alone', async () => {
    const s = world()
    const id = await toDesign(s)
    s.jobs.takeCall()
    s.at.pass(181_000); await s.jobs.sweepCalls()
    expect(s.pings).toEqual([]) // this process has the talk open
    const after = (await import('../src/partJobs.js')).createPartJobs({ store: s.store, run: s.run, draw: s.draw, now: s.at.iso, notify: async () => {}, root: s.root, ping: async (job, text) => void s.pings.push({ job: job.id, text }) })
    await after.sweepCalls(); await after.sweepCalls()
    expect(s.pings).toEqual([{ job: id, text: expect.stringContaining('design is ready') }])
  })
})

describe('the print file nobody saved', () => {
  const taken = async () => { const s = world(); const id = await toDone(s); expect(s.jobs.takeCall()?.id).toBe(id); await s.jobs.endCall(id, 'heard'); return { s, id } }
  it('the card closing without Save pings once', async () => {
    const { s, id } = await taken()
    await s.jobs.unsaved(id); await s.jobs.unsaved(id)
    expect(s.pings).toEqual([{ job: id, text: 'Your Christmas ornament print file is ready.' }])
  })
  it('a tap on Save sends nothing', async () => {
    const { s, id } = await taken()
    s.jobs.saved(id)
    await s.jobs.unsaved(id)
    s.at.pass(600_000); await s.jobs.sweepCalls()
    expect(s.pings).toEqual([])
  })
  it('no report 6 minutes after the call: the tick sends it', async () => {
    const { s } = await taken()
    s.at.pass(359_000); await s.jobs.sweepCalls()
    expect(s.pings).toEqual([])
    s.at.pass(1_000); await s.jobs.sweepCalls(); await s.jobs.sweepCalls()
    expect(s.pings).toHaveLength(1)
  })
  it('a done line that was cut off pings once, not again for the unsaved card', async () => {
    const s = world()
    const id = await toDone(s)
    s.jobs.takeCall()
    await s.jobs.endCall(id, 'missed')
    await s.jobs.unsaved(id)
    s.at.pass(600_000); await s.jobs.sweepCalls()
    expect(s.pings).toHaveLength(1)
  })
})

describe('what the desk is told', () => {
  it('making while a job is at work, waiting for 2 hours after it stops to ask', async () => {
    const s = world()
    expect(s.jobs.deskDesign()).toBeNull()
    const id = (await s.jobs.start(START)).job!.id
    expect([s.jobs.deskDesign(), s.jobs.busy()]).toEqual(['waiting', false])
    s.at.pass(2 * 3_600_000 + 1000)
    expect(s.jobs.deskDesign()).toBeNull()
    s.store.db.prepare("UPDATE part_jobs SET status = 'working' WHERE id = ?").run(id)
    expect([s.jobs.deskDesign(), s.jobs.busy()]).toEqual(['making', true])
  })
})

describe('a call due counts as making', () => {
  it('so the desk page keeps asking until it is taken', async () => {
    const s = world()
    const id = await toDesign(s)
    await vi.waitFor(() => expect(s.row(id).call_at).toBeTruthy())
    expect([s.jobs.deskDesign(), s.jobs.busy()]).toEqual(['making', false])
    s.jobs.takeCall()
    expect(s.jobs.deskDesign()).toBe('waiting')
  })
})

describe('the voice talk', () => {
  const asks = (answers: (string | null)[]) => { const said: string[] = []; return { said, ask: async (q: string) => { said.push(q); return answers.shift() ?? null } } }
  it('asks the idea question by voice, shows the card first, and promises the call', async () => {
    const s = world()
    const shown: number[] = []
    const a = asks(['star', 'small', 'yes'])
    const out = await s.jobs.talk(await s.jobs.start(START, true), a.ask, { show: (id) => void shown.push(id) })
    expect(a.said.at(-1)).toBe(VOICE_IDEA_Q)
    expect(shown).toEqual([1, 1, 1])
    expect(out).toBe("I'm on it. I'll call you when it's ready, in a minute or two.")
    expect(s.row(1).answered_at).toBeTruthy()
  })
  it('says so when there is no picture', async () => {
    const s = world({ canDraw: () => false })
    const a = asks(['star', 'small', 'stop'])
    expect(await s.jobs.talk(await s.jobs.start(START, true), a.ask)).toBe(KEPT)
    expect(a.said.at(-1)).toBe(NO_PICTURE_Q)
  })
  it('asks the design question by voice; yes promises the print file in a few minutes', async () => {
    const s = world()
    const id = await toDesign(s)
    const a = asks(['yes'])
    const out = await s.jobs.talk({ ok: true, reply: DESIGN_Q, job: s.jobs.get(id) }, a.ask)
    expect(a.said).toEqual([VOICE_DESIGN_Q])
    expect(out).toBe("Thanks. I'm making the print file now. I'll call you when it's ready, in a few minutes.")
  })
  it('keeps the old reply when no call can come', async () => {
    const s = world()
    const id = await toDesign(s)
    s.can.call = false
    expect(await s.jobs.talk({ ok: true, reply: DESIGN_Q, job: s.jobs.get(id) }, async () => 'yes')).toBe("Thanks. I'm making the print file now.")
  })
  it('a change is promised the same way as "here"', async () => {
    const s = world()
    const id = await toDesign(s)
    expect(await s.jobs.talk({ ok: true, reply: DESIGN_Q, job: s.jobs.get(id) }, async () => 'make it taller')).toBe("I'm on it. I'll call you when it's ready, in a minute or two.")
  })
  it('silence reports itself once; "stop" does not', async () => {
    const s = world()
    const silent = vi.fn()
    await s.jobs.talk(await s.jobs.start(START, true), async () => null, { silent })
    expect(silent).toHaveBeenCalledTimes(1)
    const t = world()
    const quiet = vi.fn()
    await t.jobs.talk(await t.jobs.start(START, true), async () => 'stop', { silent: quiet })
    expect(quiet).not.toHaveBeenCalled()
  })
  it('a step that ends inside the talk makes no call, only the chat line', async () => {
    const s = world()
    const out = await s.jobs.talk(await s.jobs.start(START, true), asks(['star', 'small', null]).ask)
    expect(out).toBe(KEPT)
    await sleep(10)
    expect(s.row(1).call_at).toBeNull()
    expect(s.sent.every((n) => n.quiet)).toBe(true)
  })
  it('silence sends the phone the job notice', async () => {
    const s = world()
    const id = (await s.jobs.start(START, true)).job!.id
    await s.jobs.unanswered(id)
    expect(s.pings).toEqual([{ job: id, text: 'What shape?' }])
  })
  it('a bare "yes" later matches each new spoken question', async () => {
    const s = world()
    const id = await toDesign(s)
    s.at.pass(2000)
    expect(s.jobs.take('yes', new Date(s.at.ms()).toISOString(), `Your design is ready. Take a look. ${VOICE_DESIGN_Q}`)?.job?.id).toBe(id)
    for (const line of [VOICE_IDEA_Q, NO_PICTURE_Q, CHOOSE_Q]) {
      const t = world()
      const j = (await t.jobs.start(START)).job!.id
      t.jobs.answer(j, 'star'); await t.jobs.answer(j, 'small').done
      t.at.pass(1000)
      expect(t.jobs.take('yes', t.at.iso(), line)?.job?.id, line).toBe(j)
    }
  })
})
