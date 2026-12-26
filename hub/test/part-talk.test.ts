import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CHOOSE_Q } from '../src/partJobs.js'
import type { Turn } from '../src/partRunner.js'
import { PRINT_ENGINEER_URL } from '../src/project.js'
import { AT, ASK, GLB, setup } from './partFakes.js'

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })
const WORDS = 'design me a bud vase'
const reply = (say: string, agreed?: string): Turn => ({ status: 'talk', say, questions: [], files: [], ...(agreed ? { agreed } : {}) })
type S = ReturnType<typeof setup>
const asking = async (s: S) => { await s.jobs.start({ words: WORDS, at: AT }); return s.jobs.get(1)! }
const choosing = async (s: S) => { await asking(s); s.jobs.answer(1, 'star'); await s.jobs.answer(1, 'small').done }
const designing = async (s: S) => { await choosing(s); await s.jobs.makeHere(1).done }
const finished = async (s: S) => { await designing(s); await s.jobs.approve(1).done }
const reach = { question: asking, choose: choosing, design: designing, done: finished } as const
const talked = (s: S, say = 'Thicker base.', agreed: string | undefined = 'A thicker base.') => { s.scripts.talk = [reply(say, agreed)] }
// A design turn that writes a model file, and a print check that copies it: the print file says which design it came from.
const versioned = (s: S) => {
  let v = 0
  const make = async (dir: string): Promise<Turn> => { mkdirSync(join(dir, 'model'), { recursive: true }); writeFileSync(join(dir, 'model/part.py'), `v${++v}`); writeFileSync(join(dir, 'view.glb'), GLB); writeFileSync(join(dir, 'look.png'), `look v${v}`); return { status: 'design', say: `Design ${v}.`, questions: [], files: ['view.glb', 'look.png'] } }
  s.run.mockImplementation(async (dir, step) => (step === 'ask' ? ASK : make(dir)))
  s.finish.mockImplementation(async (dir) => { mkdirSync(join(dir, 'print-projects'), { recursive: true }); writeFileSync(join(dir, 'print-projects/a.3mf'), `PK ${readFileSync(join(dir, 'model/part.py'), 'utf8')}`); return { ok: true, files: ['print-projects/a.3mf'], fails: [] } })
}
const printed = (s: S) => readFileSync(s.jobs.fileOf(1, 'print')!.path, 'utf8')

describe('rev and status time', () => {
  it('every write moves rev and updated_at; status_at moves only with the status', async () => {
    const s = setup()
    await asking(s)
    const a = s.jobs.get(1)!
    s.jobs.answer(1, 'star')
    const b = s.jobs.get(1)!
    expect(b.rev).toBeGreaterThan(a.rev)
    expect(b.updatedAt > a.updatedAt).toBe(true)
    expect(b.statusAt).toBe(a.statusAt)
    await s.jobs.answer(1, 'small').done
    expect(s.jobs.get(1)!.statusAt > a.statusAt).toBe(true)
    talked(s)
    const before = s.jobs.get(1)!
    await s.jobs.chat(1, 'hm')
    expect(s.jobs.get(1)!.rev).toBeGreaterThan(before.rev)
    expect(s.jobs.get(1)!.updatedAt > before.updatedAt).toBe(true)
  })
})

describe('talk it through', () => {
  for (const [status, to] of Object.entries(reach))
    it(`${status}: a talk turn changes neither status nor answers, and keeps agreed`, async () => {
      const s = setup()
      await to(s)
      const before = s.jobs.get(1)!
      talked(s)
      const r = await s.jobs.chat(1, 'would it tip over?')
      expect(r.ok).toBe(true)
      const j = s.jobs.get(1)!
      expect([j.status, j.answers, j.agreed]).toEqual([before.status, before.answers, 'A thicker base.'])
      expect(j.talk).toEqual([{ who: 'you', text: 'would it tip over?' }, { who: 'brixo', text: 'Thicker base.' }])
      expect(readFileSync(join(s.root, '1', 'brief.md'), 'utf8')).toContain('would it tip over?')
    })

  it('a wrong status or a second turn at once is refused', async () => {
    const s = setup()
    await designing(s)
    let release!: (t: Turn) => void
    s.run.mockImplementationOnce(() => new Promise<Turn>((res) => { release = res }))
    const first = s.jobs.chat(1, 'one')
    expect((await s.jobs.chat(1, 'two')).refused).toBe(true)
    release(reply('ok'))
    await first
    const t = setup()
    t.run.mockImplementationOnce(() => new Promise<Turn>(() => {}))
    t.jobs.create({ words: WORDS, at: AT })
    expect((await t.jobs.chat(1, 'hi')).refused).toBe(true)
  })

  it('a late reply after the status changed keeps the words and drops agreed', async () => {
    const s = setup()
    await designing(s)
    let release!: (t: Turn) => void
    s.run.mockImplementationOnce(() => new Promise<Turn>((res) => { release = res }))
    const first = s.jobs.chat(1, 'thicker?')
    await s.jobs.approve(1).done
    release(reply('Sure.', 'A thicker base.'))
    await first
    expect(s.jobs.get(1)!.agreed).toBeNull()
    expect(s.jobs.get(1)!.talk.at(-1)).toEqual({ who: 'brixo', text: 'Sure.' })
  })

  it('a failed turn keeps his message, changes nothing else, and again does not add it twice', async () => {
    const s = setup()
    await designing(s)
    s.run.mockImplementationOnce(async () => ({ status: 'failed', say: '', questions: [], files: [] }))
    const r = await s.jobs.chat(1, 'thicker?')
    expect(r).toMatchObject({ ok: false, lost: true, reply: 'I lost my thread. Say that again?' })
    expect(s.jobs.get(1)!.status).toBe('design')
    talked(s)
    await s.jobs.chat(1, 'thicker?', true)
    expect(s.jobs.get(1)!.talk.map((m) => m.who)).toEqual(['you', 'brixo'])
  })

  it('keeps the newest 40', async () => {
    const s = setup()
    await designing(s)
    for (let i = 0; i < 25; i++) { talked(s, `r${i}`); await s.jobs.chat(1, `m${i}`) }
    expect(s.jobs.get(1)!.talk).toHaveLength(40)
    expect(s.jobs.get(1)!.talk.at(-1)!.text).toBe('r24')
  })
})

describe('use this', () => {
  const agree = async (s: S) => { talked(s); await s.jobs.chat(1, 'hm') }
  it('with nothing agreed is refused', async () => {
    const s = setup()
    await designing(s)
    expect(s.jobs.use(1).refused).toBe(true)
    expect(s.jobs.get(1)!.status).toBe('design')
  })
  it('question: adds the answer, keeps the old ones, drops the open questions and asks again', async () => {
    const s = setup()
    await asking(s)
    s.jobs.answer(1, 'star')
    await agree(s)
    s.scripts.ask = [{ status: 'question', say: '', questions: [{ ask: 'What colour?', options: ['Red', 'Blue'] }], files: [] }]
    const r = s.jobs.use(1)
    expect(r.job!.status).toBe('thinking')
    await r.done
    const j = s.jobs.get(1)!
    expect([j.status, j.asking, j.agreed]).toEqual(['question', 0, null])
    expect(j.questions.map((q) => q.ask)).toEqual(['What colour?'])
    expect(j.answers).toEqual([{ ask: 'What shape?', answer: 'star' }, { ask: 'Agreed while talking', answer: 'A thicker base.' }])
  })
  it('question with nothing left to ask goes on to the picture', async () => {
    const s = setup()
    await asking(s)
    await agree(s)
    s.scripts.ask = [{ status: 'design', say: '', questions: [], files: [] }]
    await s.jobs.use(1).done
    expect([s.jobs.get(1)!.status, s.draw.mock.calls.length]).toEqual(['choose', 1])
  })
  it('choose: draws again and returns a picturing row', async () => {
    const s = setup()
    await choosing(s)
    await agree(s)
    const r = s.jobs.use(1)
    expect([r.job!.status, r.job!.agreed]).toEqual(['picturing', null])
    await r.done
    expect(s.jobs.get(1)!.status).toBe('choose')
    expect(s.jobs.get(1)!.answers.at(-1)).toEqual({ ask: 'Change to the idea', answer: 'A thicker base.' })
    expect(s.draw).toHaveBeenCalledTimes(2)
  })
  for (const status of ['design', 'done'] as const)
    it(`${status}: changes the design`, async () => {
      const s = setup()
      await reach[status](s)
      await agree(s)
      const r = s.jobs.use(1)
      expect([r.job!.status, r.job!.agreed, r.job!.changeText]).toEqual(['working', null, 'A thicker base.'])
      await r.done
    })
})

describe('an idea change and answer edits', () => {
  it('"a hook for my desk" as an idea change draws again and opens no session', async () => {
    const startSession = vi.fn()
    const s = setup({ startSession })
    await choosing(s)
    await s.jobs.changeIdea(1, 'a hook for my desk').done
    expect(startSession).not.toHaveBeenCalled()
    expect(s.draw).toHaveBeenCalledTimes(2)
  })
  it('question: replaces the answer and stays', async () => {
    const s = setup()
    await asking(s)
    s.jobs.answer(1, 'star')
    s.jobs.editAnswer(1, 0, 'ball')
    expect([s.jobs.get(1)!.status, s.jobs.get(1)!.answers]).toEqual(['question', [{ ask: 'What shape?', answer: 'ball' }]])
  })
  it('choose: replaces and redraws without an extra line', async () => {
    const s = setup()
    await choosing(s)
    await s.jobs.editAnswer(1, 0, 'ball').done
    expect(s.jobs.get(1)!.answers.map((a) => a.answer)).toEqual(['ball', 'small'])
    expect(s.draw).toHaveBeenCalledTimes(2)
  })
  for (const status of ['design', 'done'] as const)
    it(`${status}: replaces and changes the design`, async () => {
      const s = setup()
      await reach[status](s)
      const r = s.jobs.editAnswer(1, 1, 'big')
      expect([r.job!.status, r.job!.changeText]).toEqual(['working', 'Change How big? to: big'])
      await r.done
    })
  it('wrong status is refused, n outside the list is bad', async () => {
    const s = setup()
    await choosing(s)
    expect(s.jobs.editAnswer(1, 5, 'x').bad).toBe(true)
    s.jobs.makeHere(1)
    expect(s.jobs.editAnswer(1, 0, 'x').refused).toBe(true)
  })
})

describe('keep the last design', () => {
  const broken: Turn = { status: 'failed', say: '', questions: [], files: [], problem: 'No.' }
  it('a failed change, keep, approve gives the OLD design file', async () => {
    const s = setup()
    versioned(s)
    await designing(s)
    s.run.mockImplementationOnce(async (dir) => { writeFileSync(join(dir, 'model/part.py'), 'broken'); return broken })
    await s.jobs.change(1, 'taller').done
    expect(s.jobs.get(1)!.status).toBe('failed')
    expect(readFileSync(s.jobs.fileOf(1, 'look')!.path, 'utf8')).toBe('look v1')
    expect(s.jobs.keepLast(1).job!.status).toBe('design')
    expect(s.jobs.get(1)!.prev).toBe(false)
    await s.jobs.approve(1).done
    expect(printed(s)).toBe('PK v1')
  })
  it('go back swaps the two designs, and back again', async () => {
    const s = setup()
    versioned(s)
    await designing(s)
    await s.jobs.change(1, 'taller').done
    expect(s.jobs.get(1)!.prev).toBe(true)
    s.jobs.keepLast(1)
    expect(s.jobs.get(1)!.say).toBe('Design 1.')
    s.jobs.keepLast(1)
    expect(s.jobs.get(1)!.say).toBe('Design 2.')
    s.jobs.keepLast(1)
    await s.jobs.approve(1).done
    expect(printed(s)).toBe('PK v1')
  })
  it('is refused with no last design', async () => {
    const s = setup()
    await designing(s)
    expect(s.jobs.keepLast(1).refused).toBe(true)
  })
})

describe('no way back is lost', () => {
  const FAILS = { ok: false, files: [], fails: ['FAIL overhang'], problem: 'FAIL overhang' }
  it('a print check that fails twice: the design is still shown, and can be changed by tap or by words', async () => {
    const s = setup()
    await designing(s)
    s.finish.mockImplementation(async () => FAILS)
    await s.jobs.approve(1).done
    await s.jobs.approve(1).done
    expect(s.jobs.get(1)).toMatchObject({ status: 'failed', resumeStatus: 'finishing' })
    expect([s.jobs.fileOf(1, 'model'), s.jobs.fileOf(1, 'look')].every(Boolean)).toBe(true)
    const r = s.jobs.answer(1, 'make the base thicker')
    await r.done
    expect([s.steps.at(-1), s.jobs.get(1)!.status, s.jobs.get(1)!.changeText]).toEqual(['change', 'design', 'make the base thicker'])
  })
  it('a print check that is stuck: "on the laptop" and "make it here" are no changes to the design', async () => {
    const startSession = vi.fn(() => ({ reply: 'Started brixo-7.' }))
    for (const [words, status] of [['on the laptop', 'laptop'], ['make it here', 'finishing']] as const) {
      const s = setup({ startSession })
      await designing(s)
      s.finish.mockImplementation(async () => FAILS)
      await s.jobs.approve(1).done
      await s.jobs.approve(1).done
      const before = s.steps.length
      expect(s.jobs.fixedReply(s.jobs.get(1)!, words)).toBe(true)
      const r = s.jobs.answer(1, words)
      expect(s.jobs.get(1)!.status).toBe(status)
      await r.done
      expect(s.steps.length).toBe(before)
    }
  })
  it('another failure is no design to change', async () => {
    const s = setup({ scripts: { design: [{ status: 'failed', say: '', questions: [], files: [], problem: 'x' }] } })
    await designing(s)
    expect(s.jobs.get(1)!.status).toBe('failed')
    expect(s.jobs.change(1, 'taller').refused).toBe(true)
  })
  it('a change he stopped, or that asked something, gives the last design back', async () => {
    for (const how of ['stop', 'ask'] as const) {
      const s = setup()
      await finished(s)
      if (how === 'stop') { s.run.mockImplementationOnce(() => new Promise(() => {})); s.jobs.change(1, 'oops'); s.jobs.stop(1) }
      else { s.scripts.change = [{ ...ASK, title: undefined }]; await s.jobs.change(1, 'oops').done; expect(s.jobs.get(1)!.status).toBe('question') }
      expect(s.jobs.keepLast(1).ok).toBe(true)
      expect(s.jobs.get(1)!.status).toBe('design')
      expect(s.jobs.fileOf(1, 'model')).not.toBeNull()
    }
  })
  it('the first questions have no last design to go back to', async () => {
    const s = setup()
    await s.jobs.start({ words: 'a vase', at: AT })
    expect(s.jobs.keepLast(1).refused).toBe(true)
  })
  it('a repair keeps the design he approved', async () => {
    const s = setup({ scripts: { repair: [{ status: 'failed', say: '', questions: [], files: [], problem: 'x' }] } })
    await designing(s)
    s.finish.mockImplementationOnce(async () => FAILS)
    await s.jobs.approve(1).done
    expect(s.jobs.get(1)).toMatchObject({ status: 'failed', nextStep: 'repair', prev: true })
    expect(s.jobs.keepLast(1).job!.status).toBe('design')
  })
  it('back from the laptop: the design is as he left it, with no new AI turn', async () => {
    const s = setup({ startSession: vi.fn(() => ({ reply: 'Started brixo-5.' })) })
    await designing(s)
    const before = s.steps.length
    s.jobs.toLaptop(1)
    s.jobs.makeHere(1)
    expect([s.jobs.get(1)!.status, s.steps.length]).toEqual(['design', before])
  })
  it('the late end of a stopped drawing does not touch the drawing that replaced it', async () => {
    const s = setup()
    await s.jobs.start({ words: 'a vase', at: AT })
    s.jobs.answer(1, 'Star')
    const ends: ((v: 'ok' | 'failed') => void)[] = [], outs: string[] = []
    s.draw.mockImplementation(((_p: string, _r: string[], out: string) => new Promise((res) => { outs.push(out); ends.push(res) })) as never)
    const first = s.jobs.answer(1, 'Small')
    await vi.waitFor(() => expect(outs).toHaveLength(1))
    s.jobs.stop(1)
    const second = s.jobs.retry(1)
    await vi.waitFor(() => expect(outs).toHaveLength(2)) // each drawing first checks the lock
    writeFileSync(outs[0]!, 'old'); ends[0]!('ok'); await first.done
    expect([s.jobs.get(1)!.status, s.jobs.get(1)!.picture]).toEqual(['picturing', null])
    writeFileSync(outs[1]!, 'new'); ends[1]!('ok'); await second.done
    expect(s.jobs.get(1)!.status).toBe('choose')
    expect(readFileSync(join(s.root, '1', 'idea.png'), 'utf8')).toBe('new')
  })
})

describe('the file on this computer', () => {
  it('copies into the designs folder, replaces only its own older copy', async () => {
    const s = setup()
    await finished(s)
    const dir = join(s.root, 'designs')
    expect(readdirSync(dir)).toEqual(['Christmas ornament 1.3mf'])
    expect([s.jobs.get(1)!.saved, s.jobs.get(1)!.savedAs]).toEqual([true, ['Christmas ornament 1.3mf']])
    writeFileSync(join(dir, 'mine.3mf'), 'mine')
    s.finish.mockImplementationOnce(async (d) => { for (const n of ['a', 'b']) writeFileSync(join(d, `print-projects/${n}.3mf`), `PK ${n}`); return { ok: true, files: ['print-projects/a.3mf', 'print-projects/b.3mf'], fails: [] } })
    await s.jobs.change(1, 'two parts').done
    await s.jobs.approve(1).done
    expect(readdirSync(dir).sort()).toEqual(['Christmas ornament 1 file 1 of 2.3mf', 'Christmas ornament 1 file 2 of 2.3mf', 'mine.3mf'])
  })
  it('never writes over a file it did not make; its own copy gets another name', async () => {
    const s = setup()
    const dir = join(s.root, 'designs')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'Christmas ornament 1.3mf'), 'his own')
    await finished(s)
    expect(readFileSync(join(dir, 'Christmas ornament 1.3mf'), 'utf8')).toBe('his own')
    expect([s.jobs.get(1)!.status, s.jobs.get(1)!.savedAs]).toEqual(['done', ['Christmas ornament 1 version 2.3mf']])
  })
  it('a copy he changed in his slicer is kept when a new one is made', async () => {
    const s = setup()
    await finished(s)
    const dir = join(s.root, 'designs')
    writeFileSync(join(dir, 'Christmas ornament 1.3mf'), 'PK with his settings')
    await s.jobs.change(1, 'taller').done
    await s.jobs.approve(1).done
    expect(readFileSync(join(dir, 'Christmas ornament 1.3mf'), 'utf8')).toBe('PK with his settings')
    expect(s.jobs.get(1)!.savedAs).toEqual(['Christmas ornament 1 version 2.3mf'])
  })
  it('drops path characters from the title', async () => {
    const s = setup({ scripts: { ask: [{ ...ASK, title: '../a/b: vase_2' }] } })
    await finished(s)
    expect(readdirSync(join(s.root, 'designs'))).toEqual(['ab vase_2 1.3mf'])
  })
})

describe('setup checks', () => {
  it('slicer is unknown first, then known; one notice when it appears', async () => {
    let have = false
    const s = setup({ slicer: async () => have })
    const tick = async () => { s.jobs.readiness(); await new Promise((r) => setImmediate(r)) }
    expect(s.jobs.readiness().slicer).toBeNull()
    await new Promise((r) => setImmediate(r))
    expect(s.jobs.readiness().slicer).toBe(false)
    have = true
    for (let i = 0; i < 61; i++) s.now()
    await tick(); await tick()
    expect(s.jobs.readiness().slicer).toBe(true)
    expect(s.notes.map((n) => n.text)).toEqual(['The designer is ready. You can go on with your design.'])
  })
  it('says the designer is ready when Print Engineer arrives', async () => {
    let printEngineer = false
    const s = setup({ ready: () => ({ ai: true, printEngineer }), slicer: async () => true })
    s.jobs.readiness(); await new Promise((r) => setImmediate(r))
    printEngineer = true
    s.jobs.readiness()
    expect(s.notes.map((n) => n.text)).toEqual(['The designer is ready. You can go on with your design.'])
  })
  it('Print Engineer first, OrcaSlicer minutes later: one notice, after both', async () => {
    let printEngineer = false, slicer = false
    const s = setup({ ready: () => ({ ai: true, printEngineer }), slicer: async () => slicer })
    const minute = async () => { for (let i = 0; i < 61; i++) s.now(); s.jobs.readiness(); await new Promise((r) => setImmediate(r)) }
    await minute()
    printEngineer = true
    await minute(); await minute()
    expect(s.notes).toEqual([])
    slicer = true
    await minute(); await minute()
    expect(s.notes.map((n) => n.text)).toEqual(['The designer is ready. You can go on with your design.'])
  })
  it('laptop is true only with work on and a way to start a session', () => {
    expect(setup({ startSession: vi.fn() }).jobs.readiness().laptop).toBe(true)
    expect(setup().jobs.readiness().laptop).toBe(false)
    expect(setup({ startSession: vi.fn(), hasLaptopFolder: () => false }).jobs.readiness().laptop).toBe(false)
  })
})

describe('notices', () => {
  it('a question from the tile is told, with the question as the alert and the job id', async () => {
    const s = setup()
    s.jobs.create({ words: WORDS, at: AT })
    await s.jobs.thinkAndTell(1)
    expect(s.sent).toEqual([{ text: 'What shape? Star, Ball or Snowflake.', job: 1, alert: 'What shape?', quiet: false }])
  })
  it('no picture can be drawn: he is still asked how to go on', async () => {
    const s = setup({ canDraw: () => false, scripts: { ask: [{ ...ASK, status: 'design', questions: [] }] } })
    s.jobs.create({ words: WORDS, at: AT })
    await s.jobs.thinkAndTell(1)
    expect(s.jobs.get(1)!.status).toBe('choose')
    expect(s.sent).toEqual([{ text: CHOOSE_Q, job: 1, alert: CHOOSE_Q, quiet: false }])
  })
  it('a newer picture does not replace the one in an older message', async () => {
    const s = setup()
    let n = 0
    s.draw.mockImplementation(async (_p: string, _r: string[], out: string) => { writeFileSync(out, `pic ${++n}`); return 'ok' as const })
    await designing(s)
    await s.jobs.change(1, 'taller').done
    const files = s.notes.flatMap((x) => x.file ?? [])
    expect(new Set(files).size).toBe(files.length)
    expect(files.length).toBe(3)
    expect(readFileSync(files[0]!, 'utf8')).toBe('pic 1')
    s.jobs.keepLast(1)
    expect(files.every((f) => existsSync(f))).toBe(true)
  })
  it('the exact texts; the chat line still carries the waiting question', async () => {
    const s = setup()
    await finished(s)
    expect(s.sent.map((n) => n.alert)).toEqual(['Your Christmas ornament picture is ready. Is this the idea?', 'Your Christmas ornament design is ready. Tap to turn it.', 'Your Christmas ornament print file is ready.'])
    expect(s.sent[0]!.text).toContain(CHOOSE_Q)
  })
  it('a touched page that saw the new status within 8 s gets no phone alert', async () => {
    vi.useFakeTimers()
    for (const [look, quiet] of [[true, true], [false, false]] as const) {
      const s = setup({ lookMs: 8000 })
      s.jobs.create({ words: WORDS, at: AT })
      await s.jobs.thinkAndTell(1)
      expect(s.sent).toEqual([])
      if (look) s.jobs.looked(1, 'question')
      await vi.advanceTimersByTimeAsync(8000)
      expect(s.sent[0]!.quiet).toBe(quiet)
    }
  })
  it('a look at the OLD status does not count', async () => {
    vi.useFakeTimers()
    const s = setup({ lookMs: 8000 })
    s.jobs.create({ words: WORDS, at: AT })
    await s.jobs.thinkAndTell(1)
    s.jobs.looked(1, 'thinking')
    await vi.advanceTimersByTimeAsync(8000)
    expect(s.sent[0]!.quiet).toBe(false)
  })
})

describe('the brief to take away', () => {
  it('holds what he wants and every answer, no path and no session name', async () => {
    const s = setup()
    await designing(s)
    s.store.db.prepare("UPDATE part_jobs SET session = 'brixo-7' WHERE id = 1").run()
    await s.jobs.change(1, 'taller').done
    const t = s.jobs.briefText(1)!
    for (const part of [WORDS, 'What shape?', 'star', 'taller', PRINT_ENGINEER_URL]) expect(t).toContain(part)
    expect(t).not.toContain(s.root)
    expect(t).not.toContain('brixo-7')
    expect(existsSync(join(s.root, '1', 'brief.md'))).toBe(true)
  })
})

describe('a step that breaks', () => {
  const boom = async (): Promise<never> => { throw new Error('disk full') }
  it('the copy before a repair fails: the job says so, the Hub lives, the design stays', async () => {
    const s = setup()
    await designing(s)
    s.finish.mockImplementationOnce(async (dir) => { execFileSync('mkfifo', [join(dir, 'pipe')]); return { ok: false, files: [], fails: ['FAIL wall'], problem: 'x' } })
    await s.jobs.approve(1).done
    expect(s.jobs.get(1)).toMatchObject({ status: 'failed', resumeStatus: 'finishing' })
    expect(s.jobs.get(1)!.problem).toMatch(/went wrong/)
    expect(s.notes.at(-1)!.text).toMatch(/stuck/)
    rmSync(join(s.row(1).dir, 'pipe'))
    await s.jobs.retry(1).done
    expect(s.jobs.get(1)!.status).toBe('done')
  })
  it('no detached step rejects, even when the notice breaks too', async () => {
    const s = setup({ notify: boom })
    await designing(s)
    await expect(s.jobs.approve(1).done).resolves.toBeUndefined()
    await expect(s.jobs.change(1, 'taller').done).resolves.toBeUndefined()
  })
  it('a copy that fails half way keeps the older copy', async () => {
    const s = setup()
    versioned(s)
    await designing(s)
    await s.jobs.change(1, 'taller').done
    execFileSync('mkfifo', [join(s.row(1).dir, 'pipe')])
    expect(() => s.jobs.change(1, 'wider')).toThrow()
    expect(s.jobs.get(1)!.status).toBe('design')
    rmSync(join(s.row(1).dir, 'pipe'))
    s.jobs.keepLast(1)
    expect(s.jobs.get(1)!.say).toBe('Design 1.')
  })
  it('laptop from a broken change and back: the good copy is not replaced by the broken one', async () => {
    const s = setup({ startSession: () => ({ ok: true, reply: 'brixo-7 is open', launch: Promise.resolve() }) as never })
    vi.stubEnv('HUB_FEATURES', 'work,engineer')
    versioned(s)
    await designing(s)
    s.run.mockImplementationOnce(async (dir) => { writeFileSync(join(dir, 'model/part.py'), 'broken'); return { status: 'failed', say: '', questions: [], files: [], problem: 'No.' } })
    await s.jobs.change(1, 'taller').done
    expect(s.jobs.toLaptop(1).ok).toBe(true)
    await s.jobs.makeHere(1).done
    vi.unstubAllEnvs()
    expect(readFileSync(join(s.row(1).dir, 'prev/model/part.py'), 'utf8')).toBe('v1')
  })
  it('a picture asked for in words that cannot be drawn is told', async () => {
    const s = setup()
    await choosing(s)
    s.draw.mockImplementationOnce(async () => 'failed' as never)
    await s.jobs.choice(1, 'make it blue').done
    expect(s.notes.at(-1)!.text).toMatch(/couldn't draw the picture this time/)
  })
})
