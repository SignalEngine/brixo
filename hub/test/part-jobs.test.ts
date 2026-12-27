import { existsSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { LIMIT_MS, NO_LOCK, TOO_LONG, type Step, type Turn } from '../src/partRunner.js'
import { CHOOSE_Q, DESIGN_Q, KEPT, NO_PICTURE_Q, VOICE_IDEA_Q, codexOnlyDraw } from '../src/partJobs.js'
import { AT, ASK, GLB, SHAPE, setup, tmp } from './partFakes.js'

const LATER = '2026-12-24T11:00:00.000Z' // the fake clock runs a few seconds past AT

// Every state change is one UPDATE ... WHERE status = ?, so a second tap changes nothing. All AI, pictures and print checks are fakes.
const START = { words: 'design me something like a Christmas ornament', at: AT }
const toChoose = async (s: ReturnType<typeof setup>) => {
  const r = await s.jobs.start(START)
  s.jobs.answer(r.job!.id, 'star')
  const last = s.jobs.answer(r.job!.id, 'small')
  await last.done
  return r.job!.id
}
const toDesign = async (s: ReturnType<typeof setup>) => {
  const id = await toChoose(s)
  await s.jobs.makeHere(id).done
  return id
}

it('old designs stay in the list: the 21st is still there', () => {
  const s = setup(), add = s.store.db.prepare("INSERT INTO part_jobs (at, updated_at, title, words, status, dir) VALUES ('2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', ?, 'x', 'done', 'x')")
  for (let i = 1; i <= 30; i++) add.run(`Part ${i}`)
  expect(s.jobs.list().map((j) => j.title).at(-1)).toBe('Part 1')
})
describe('the first question', () => {
  it('saves the job before any AI runs, then waits on question 1', async () => {
    const s = setup()
    s.run.mockImplementationOnce(async () => { expect(s.store.db.prepare('SELECT status FROM part_jobs').all()).toEqual([{ status: 'thinking' }]); return ASK })
    const r = await s.jobs.start(START)
    expect(r.reply).toBe('What shape? Star, Ball or Snowflake.')
    expect(s.row(1)).toMatchObject({ status: 'question', title: 'Christmas ornament', waiting: 'What shape?', words: START.words })
    expect(existsSync(join(s.root, '1', 'brief.md'))).toBe(true)
    expect(readFileSync(join(s.root, '1', 'brief.md'), 'utf8')).toContain('Christmas ornament')
  })
  it('a question with no question mark gets one', async () => {
    const s = setup({ scripts: { ask: [{ ...ASK, questions: [{ ask: 'Pick a shape', options: ['Star', 'Ball'] }] }] } })
    expect((await s.jobs.start(START)).reply).toBe('Pick a shape? Star or Ball.')
  })
  it('a failed first turn keeps the job; "carry on" tries again', async () => {
    const s = setup({ scripts: { ask: [{ status: 'failed', say: '', questions: [], files: [], problem: 'The AI did not finish.' }] } })
    const r = await s.jobs.start(START)
    expect(r.ok).toBe(false)
    expect(r.reply).toBe("I couldn't think of my first question. I've kept the job. Say carry on to try again.")
    expect(s.row(1)).toMatchObject({ status: 'failed', resume_status: 'thinking' })
    const again = s.jobs.take('carry on', LATER, '')!
    await again.done
    expect(s.row(1).status).toBe('question')
  })
  it('a computer that refuses the safety lock says so, with the fix', async () => {
    const s = setup({ scripts: { ask: [{ status: 'failed', say: '', questions: [], files: [], problem: NO_LOCK }] } })
    expect((await s.jobs.start(START)).reply).toBe(`I've saved the idea. ${NO_LOCK}`)
    expect(s.row(1)).toMatchObject({ status: 'failed', resume_status: 'thinking' })
  })
  it('missing Print Engineer or Claude Code is saved as a failed job with the plain line', async () => {
    const s = setup({ ready: () => ({ ai: true, printEngineer: false }) })
    const r = await s.jobs.start(START)
    expect(r.reply).toBe("I've saved the idea, but this computer still needs Print Engineer. Ask your setup AI to add it.")
    expect(s.row(1)).toMatchObject({ status: 'failed', resume_status: 'thinking' })
    expect(s.run).not.toHaveBeenCalled()
    const t = setup({ ready: () => ({ ai: false, printEngineer: true }) })
    expect((await t.jobs.start(START)).reply).toContain('still needs Claude Code')
  })
})

describe('questions, picture and choice', () => {
  it('voice asks one by one; silence keeps the job and says KEPT', async () => {
    const s = setup()
    const asked: string[] = []
    const out = await s.jobs.talk(await s.jobs.start(START, true), async (q) => { asked.push(q); return null })
    expect(out).toBe(KEPT)
    expect(asked).toEqual(['What shape? Star, Ball or Snowflake.'])
    expect(s.row(1).status).toBe('question')
  })
  it('voice: two answers, a picture, then the here-or-laptop question; "here" starts the design', async () => {
    const s = setup()
    const asked: string[] = []
    const say = ['star', 'small', 'make it here']
    const out = await s.jobs.talk(await s.jobs.start(START, true), async (q) => { asked.push(q); return say.shift() ?? null })
    expect(asked).toEqual(['What shape? Star, Ball or Snowflake.', 'How big? Small or Big.', VOICE_IDEA_Q])
    expect(out).toBe("I'm on it. I'll tell you when there's something to look at.")
    expect(s.row(1).picture).toBe('idea.png')
    expect(s.row(1).status).toBe('working')
  })
  it('voice with no picture engine asks the question at once', async () => {
    const s = setup({ canDraw: () => false })
    const asked: string[] = []
    const say = ['star', 'small', 'stop']
    expect(await s.jobs.talk(await s.jobs.start(START, true), async (q) => { asked.push(q); return say.shift() ?? null })).toBe(KEPT)
    expect(asked[2]).toBe(NO_PICTURE_Q)
    expect(s.draw).not.toHaveBeenCalled()
    expect(s.row(1).status).toBe('choose')
  })
  it('text: the reply is question 1, the last answer starts the picture, the picture arrives by notice with the question', async () => {
    const s = setup()
    const r = await s.jobs.start(START)
    expect(s.jobs.answer(1, 'star').reply).toBe('How big? Small or Big.')
    const last = s.jobs.answer(1, 'small')
    expect(last.reply).toBe("Got it. I'm drawing the idea now.")
    await last.done
    expect(s.notes).toEqual([{ text: `Your Christmas ornament picture is ready. Is this the idea? ${CHOOSE_Q}`, file: join(s.root, '1', 'sent', '1.png') }])
    expect(s.row(r.job!.id)).toMatchObject({ status: 'choose', waiting: CHOOSE_Q, pictures: 1 })
  })
  it('a picture that fails never blocks: the question comes without it', async () => {
    const s = setup({ draw: async () => 'failed' })
    await toChoose(s)
    expect(s.notes[0]!.text).toContain(CHOOSE_Q)
    expect(s.notes[0]!.file).toBeUndefined()
    expect(s.row(1).status).toBe('choose')
  })
  it('"no" while a question waits is an answer; only a stop word keeps the job', async () => {
    const s = setup()
    await s.jobs.start(START)
    expect(s.jobs.answer(1, 'no').reply).toBe('How big? Small or Big.')
    expect(s.jobs.answer(1, 'stop').kept).toBe(true)
    expect(s.row(1).status).toBe('question')
  })
  it('choice: laptop words, here words, a plain no, and a change to the idea (stays in choose, draws again)', async () => {
    const s = setup({ startSession: () => { throw new Error('no session') } })
    const id = await toChoose(s)
    expect(s.jobs.answer(id, 'no').kept).toBe(true)
    const redraw = s.jobs.answer(id, 'add a blue ribbon')
    await redraw.done
    expect(s.row(id)).toMatchObject({ status: 'choose', pictures: 2 })
    expect(JSON.parse(s.row(id).answers).at(-1)).toEqual({ ask: 'Change to the idea', answer: 'add a blue ribbon' })
    // a late picture is sent only while he is still choosing
    expect(s.notes.at(-1)!.text).toBe('Your Christmas ornament picture is ready. Is this the idea?')
    expect(s.jobs.answer(id, 'on the laptop').ok).toBe(false) // work extra not allowed here: startSession throws, back to choose
    expect(s.row(id).status).toBe('choose')
  })
  it('at most 3 pictures a job; the 4th change is saved without drawing', async () => {
    const s = setup()
    const id = await toChoose(s)
    for (const w of ['one', 'two']) await s.jobs.answer(id, w).done
    expect(s.row(id).pictures).toBe(3)
    const r = s.jobs.answer(id, 'three')
    expect(r.reply).toContain("won't draw a new picture")
    expect(s.draw).toHaveBeenCalledTimes(3)
  })
})

describe('design, approval, finish', () => {
  it('"here" runs one design turn; two taps run one turn', async () => {
    const s = setup()
    const id = await toChoose(s)
    const a = s.jobs.makeHere(id), b = s.jobs.makeHere(id)
    expect(a.ok).toBe(true)
    expect(b).toMatchObject({ ok: false, refused: true, reply: "I can't do that right now. It's designing." })
    await a.done
    expect(s.steps.filter((x) => x === 'design')).toHaveLength(1)
    expect(s.row(id)).toMatchObject({ status: 'design', waiting: DESIGN_Q })
    expect(s.notes.at(-1)).toEqual({ text: `Your Christmas ornament design is ready. Tap to turn it. ${DESIGN_Q}`, file: join(s.root, '1', 'sent', '2.png') })
  })
  it('approval is the only way to finishing', async () => {
    const s = setup()
    const id = await toChoose(s)
    expect(s.jobs.approve(id).refused).toBe(true)
    await s.jobs.answer(id, 'looks good').done // in choose that is a yes to the idea: it starts the design, it does not approve one
    expect(s.row(id).status).toBe('design')
    expect(s.finish).not.toHaveBeenCalled()
    const ok = s.jobs.answer(id, 'looks right')
    expect(s.row(id)).toMatchObject({ status: 'finishing', approved: 1 })
    await ok.done
    expect(s.row(id)).toMatchObject({ status: 'done' })
    expect(JSON.parse(s.row(id).files)).toEqual(['print-projects/a.3mf'])
    expect(s.notes.at(-1)!.text).toBe('Your Christmas ornament print file is ready.')
    expect(s.steps).not.toContain('repair') // no AI turn after approval unless the check fails
  })
  it('a change asks for another design turn and needs approval again', async () => {
    const s = setup()
    const id = await toDesign(s)
    const c = s.jobs.answer(id, 'make it taller')
    expect(s.row(id)).toMatchObject({ status: 'working', change_text: 'make it taller' })
    await c.done
    expect(s.steps.slice(-1)).toEqual(['change'])
    expect(s.row(id).status).toBe('design')
    expect(s.finish).not.toHaveBeenCalled()
  })
  it.each([
    ['exit 1', { ok: false, files: [], fails: ['FAIL wall too thin'], problem: 'wall too thin' }],
    ['no 3MF', { ok: false, files: [], fails: [], problem: 'The print check made no print file.' }],
    ['a bad zip', { ok: false, files: [], fails: [], problem: 'The print check did not pass.' }],
  ])('a failed finish (%s) is never done: one repair turn, then approval again', async (_n, bad) => {
    const s = setup()
    const id = await toDesign(s)
    s.finish.mockResolvedValueOnce(bad)
    await s.jobs.approve(id).done
    expect(s.steps.filter((x) => x === 'repair')).toHaveLength(1)
    expect(s.row(id)).toMatchObject({ status: 'design', repaired: 1, approved: 0 })
    expect(s.notes.at(-1)!.text).toBe(`I had to change it so it prints well. Your Christmas ornament design is ready. Tap to turn it. ${DESIGN_Q}`)
    // the second failure after the repair is final
    s.finish.mockResolvedValueOnce(bad)
    await s.jobs.approve(id).done
    expect(s.row(id)).toMatchObject({ status: 'failed', resume_status: 'finishing' })
    expect(s.steps.filter((x) => x === 'repair')).toHaveLength(1)
    expect(s.notes.at(-1)!.text).toBe('I got stuck on your Christmas ornament. Tap to see why.')
  })
  it('the repair turn gets the FAIL lines in the brief', async () => {
    const s = setup()
    const id = await toDesign(s)
    s.finish.mockResolvedValueOnce({ ok: false, files: [], fails: ['FAIL wall too thin'], problem: 'x' })
    await s.jobs.approve(id).done
    expect(readFileSync(join(s.root, String(id), 'brief.md'), 'utf8')).toContain('FAIL wall too thin')
  })
  it('a print check that runs out of time keeps the design and offers another try', async () => {
    const s = setup()
    const id = await toDesign(s)
    s.finish.mockResolvedValueOnce({ ok: false, files: [], fails: [], problem: TOO_LONG })
    await s.jobs.approve(id).done
    expect(s.row(id)).toMatchObject({ status: 'failed', resume_status: 'finishing', repaired: 0, problem: TOO_LONG }); expect(s.steps).not.toContain('repair')
    await s.jobs.retry(id).done
    expect(s.row(id).status).toBe('done')
    expect(LIMIT_MS.finish).toBeGreaterThanOrEqual(LIMIT_MS.design) // a dense vase took over 5 minutes on a busy computer
  })
  it('OrcaSlicer missing fails at once, with no repair turn', async () => {
    const s = setup()
    const id = await toDesign(s)
    s.finish.mockResolvedValueOnce({ ok: false, files: [], fails: [], problem: 'This computer needs OrcaSlicer and its helpers to make the print file.' })
    await s.jobs.approve(id).done
    expect(s.row(id)).toMatchObject({ status: 'failed', resume_status: 'finishing' })
    expect(s.steps).not.toContain('repair')
  })
  it('a broken mesh is a real fault, even when its message names OrcaSlicer', async () => {
    const s = setup()
    const id = await toDesign(s)
    const problem = 'FAIL vase.stl slice_gate.py exit 1: FAIL: mesh is not watertight/manifold. OrcaSlicer will slice a broken mesh WITHOUT complaint'
    s.finish.mockResolvedValueOnce({ ok: false, files: [], fails: [problem], problem })
    await s.jobs.approve(id).done
    expect(s.steps).toContain('repair')
  })
  it('a refused lock is not a fault of the design: no repair turn, and Retry runs the print check again', async () => {
    const s = setup()
    const id = await toDesign(s)
    s.finish.mockResolvedValueOnce({ ok: false, files: [], fails: [], problem: NO_LOCK })
    await s.jobs.approve(id).done
    expect(s.row(id)).toMatchObject({ status: 'failed', resume_status: 'finishing', repaired: 0 }); expect(s.steps).not.toContain('repair')
    await s.jobs.retry(id).done
    expect(s.row(id).status).toBe('done')
  })
  it('no lock: the photo does not go to the picture AI either', async () => {
    const s = setup({ lock: async () => false })
    const id = await toChoose(s)
    expect(s.draw).not.toHaveBeenCalled(); expect(s.row(id)).toMatchObject({ status: 'choose', picture: null })
  })
  it('Stop while the lock is being checked: the photo stays here', async () => {
    let answer = (_: boolean): void => {}
    const s = setup({ lock: () => new Promise<boolean>((r) => { answer = r }) })
    await s.jobs.start({ words: 'a vase', at: AT }); s.jobs.answer(1, 'Star')
    const drawing = s.jobs.answer(1, 'Small')
    expect(s.row(1).status).toBe('picturing')
    s.jobs.stop(1); answer(true); await drawing.done
    expect(s.draw).not.toHaveBeenCalled(); expect(s.row(1).status).toBe('stopped')
  })
  it('a design turn that says "failed" gives a stuck notice, no design state', async () => {
    const s = setup({ scripts: { design: [{ status: 'failed', say: '', questions: [], files: [], problem: 'I could not make the preview of the design.' }] } })
    const id = await toChoose(s)
    await s.jobs.makeHere(id).done
    expect(s.row(id)).toMatchObject({ status: 'failed', resume_status: 'working' })
    expect(s.notes.at(-1)!.text).toBe('I got stuck on your Christmas ornament. Tap to see why.')
    const again = s.jobs.retry(id)
    await again.done
    expect(s.row(id).status).toBe('design')
  })
})

describe('states, words, restart', () => {
  it('wrong-state calls say the plain state and change nothing', async () => {
    const s = setup()
    const r = await s.jobs.start(START)
    for (const [call, state] of [[() => s.jobs.approve(1), 'waiting for your answer'], [() => s.jobs.makeHere(1), 'waiting for your answer'], [() => s.jobs.change(1, 'x'), 'waiting for your answer'], [() => s.jobs.retry(1), 'waiting for your answer'], [() => s.jobs.stop(1), 'waiting for your answer']] as const) {
      const x = call()
      expect(x).toMatchObject({ ok: false, reply: `I can't do that right now. It's ${state}.` })
    }
    expect(s.row(r.job!.id).status).toBe('question')
  })
  it('stop only works while the job is busy, kills the turn, and retry goes on', async () => {
    const s = setup()
    s.run.mockImplementation(async (_d: string, step: Step, signal?: AbortSignal) => (step === 'ask' ? ASK : new Promise<Turn>((_r, rej) => signal?.addEventListener('abort', () => rej(new Error('aborted'))))))
    await s.jobs.start(START)
    s.jobs.answer(1, 'a')
    await s.jobs.answer(1, 'b').done
    const w = s.jobs.makeHere(1)
    expect(s.jobs.stop(1)).toMatchObject({ ok: true })
    await w.done
    expect(s.row(1).status).toBe('stopped')
    expect(s.notes.some((n) => n.text.startsWith('I got stuck'))).toBe(false)
    expect(s.jobs.retry(1).ok).toBe(true)
    expect(s.row(1).status).toBe('working')
  })
  it('a yes belongs to the job only when its waiting text is in Brixo\'s newest turn', async () => {
    const s = setup()
    await toChoose(s)
    expect(s.jobs.take('yes', LATER, 'Do you want me to open the heating?')).toBeNull()
    expect(s.jobs.take('yes', LATER, `Got it. ${CHOOSE_Q}`)).toMatchObject({ ok: true })
    expect(s.row(1).status).toBe('working')
  })
  it('"carry on" says the waiting question again, by code', async () => {
    const s = setup()
    await s.jobs.start(START)
    expect(s.jobs.take('Carry on', LATER, '')!.reply).toBe('What shape? Star, Ball or Snowflake.')
    expect(s.jobs.take('go ahead and carry on please now', LATER, '')).toBeNull()
  })
  it('a yes said before the question came does not answer it', async () => {
    const s = setup()
    await toChoose(s)
    s.store.db.prepare('UPDATE part_jobs SET updated_at = ?').run(LATER)
    const said = s.row(1).waiting!
    expect(s.jobs.take('yes', new Date(Date.parse(LATER) - 3000).toISOString(), said)).toBeNull()
    expect(s.jobs.take('yes', LATER, said)).not.toBeNull()
  })
  it('current: the newest job that moved in 24 hours', async () => {
    const s = setup()
    await s.jobs.start(START)
    expect(s.jobs.current(LATER)?.id).toBe(1)
    expect(s.jobs.current(new Date(Date.parse(LATER) + 25 * 3600_000).toISOString())).toBeNull()
  })
  it('restart: half-way jobs become failed with the problem line; nothing restarts; retry works', async () => {
    const s = setup()
    await toChoose(s)
    s.store.db.prepare("UPDATE part_jobs SET status = 'working' WHERE id = 1").run()
    s.run.mockClear()
    expect(s.jobs.recover()).toBe(1)
    expect(s.row(1)).toMatchObject({ status: 'failed', resume_status: 'working', problem: 'Brixo restarted half way.' })
    expect(s.run).not.toHaveBeenCalled()
    await s.jobs.retry(1).done
    expect(s.row(1).status).toBe('design')
  })
  it('laptop is refused when the work extra is off, and the job stays in choose', async () => {
    vi.stubEnv('HUB_FEATURES', 'engineer')
    const s = setup({ startSession: () => { throw new Error('must not run') } })
    const id = await toChoose(s)
    expect(s.jobs.toLaptop(id)).toMatchObject({ ok: false, reply: "I can't open a session on this computer. The brief is saved with the job." })
    expect(s.row(id).status).toBe('choose')
    vi.unstubAllEnvs()
  })
  it('laptop hand-off: names the brief and photo, sets status laptop; a failed launch goes back to choose', async () => {
    const calls: any[] = []
    const s = setup({ startSession: (o) => { calls.push(o); return { reply: 'Starting brixo-7 …', launch: Promise.resolve() } } })
    const id = await toChoose(s)
    const r = s.jobs.toLaptop(id)
    expect(r.reply).toBe("It's open on your laptop. I'll leave you to it.")
    expect(s.row(id)).toMatchObject({ status: 'laptop', session: 'brixo-7' })
    expect(calls[0].text).toContain(`${join(s.root, '1')}/brief.md`)
    expect(calls[0].photos).toEqual([join(s.root, '1', 'idea.png')])
    expect(s.jobs.makeHere(id).ok).toBe(true) // allowed from laptop
    const t = setup({ startSession: () => ({ reply: 'No room for a new session.' }) })
    const tid = await toChoose(t)
    expect(t.jobs.toLaptop(tid).ok).toBe(false)
    expect(t.row(tid)).toMatchObject({ status: 'choose' })
  })
  it('SHAPE sanity: title defaults to "design" when the AI gives none', async () => {
    const s = setup({ scripts: { ask: [{ status: 'question', say: '', questions: [SHAPE, SHAPE], files: [] }] } })
    await s.jobs.start(START)
    expect(s.row(1).title).toBe('design')
  })
})

describe('pictures use the Codex engine only', () => {
  it('a failing Codex never reaches a paid engine: no api row is ever kept', async () => {
    const s = setup()
    const codex = vi.fn(async () => 'failed' as const)
    const res = await codexOnlyDraw(s.store.db, codex)('a prompt', [], join(s.root, 'x.png'), AT)
    expect(res).toBe('failed')
    expect(codex).toHaveBeenCalledTimes(1)
    expect(s.store.db.prepare("SELECT COUNT(*) AS n FROM art_images WHERE engine = 'api' AND ok = 1").get()).toEqual({ n: 0 })
  })
})

// The word rules match his WHOLE answer: a change that only holds one of the words must stay a change.
describe('a change is never taken for a choice', () => {
  it.each(['make it taller', 'make it bigger please', 'a hook for my desk', 'it has to hold my laptop', 'put a flat side here at the back', "it doesn't look right", 'it looks good but make it thinner'])('choose: "%s" starts no design and opens no session', async (words) => {
    const s = setup()
    const id = await toChoose(s)
    await s.jobs.answer(id, words).done
    expect(s.row(id).status).toBe('choose')
    expect(JSON.parse(s.row(id).answers).at(-1).answer).toBe(words)
  })
  it.each(['here', 'make it here', 'yes, make it here please', 'you do it', 'make it', 'yes', 'looks good'])('choose: "%s" makes it here', async (words) => {
    const s = setup()
    const id = await toChoose(s)
    s.jobs.answer(id, words)
    expect(s.row(id).status).toBe('working')
  })
  it.each(['laptop', 'on the laptop', "let's carry on at my laptop", 'at my desk', 'open a session please', 'the computer'])('choose: "%s" goes to the laptop', async (words) => {
    const s = setup({ startSession: undefined })
    const id = await toChoose(s)
    expect(s.jobs.answer(id, words).reply).toContain("can't open a session")
  })
  it.each(["it doesn't look right", 'looks good but make it thinner', 'make the file name shorter on the base'])('design: "%s" is a change, not an approval', async (words) => {
    const s = setup()
    const id = await toDesign(s)
    s.jobs.answer(id, words)
    expect(s.row(id)).toMatchObject({ status: 'working', change_text: words, approved: 0 })
  })
  it.each(['looks good', 'yes, that looks great', 'Looks right, make the file.', 'make the print file please'])('design: "%s" approves', async (words) => {
    const s = setup()
    const id = await toDesign(s)
    s.jobs.answer(id, words)
    expect(s.row(id)).toMatchObject({ status: 'finishing', approved: 1 })
  })
})

describe('stop, then try again at once', () => {
  it('the stopped turn that ends late does not fail the new one', async () => {
    const s = setup()
    const id = await toChoose(s)
    const ends: ((t: Turn) => void)[] = []
    s.run.mockImplementation(() => new Promise<Turn>((res) => ends.push(res)))
    const first = s.jobs.makeHere(id)
    s.jobs.stop(id)
    const second = s.jobs.retry(id)
    ends[0]!({ status: 'failed', say: '', questions: [], files: [], problem: 'Stopped.' })
    await first.done
    expect(s.row(id).status).toBe('working')
    s.jobs.stop(id) // the new turn can still be stopped
    expect(s.run.mock.calls[1]![2]!.aborted).toBe(true)
    ends[1]!({ status: 'failed', say: '', questions: [], files: [], problem: 'Stopped.' })
    await second.done
    expect(s.row(id).status).toBe('stopped')
  })
  it('the stopped print check that ends late starts no repair', async () => {
    const s = setup()
    const id = await toDesign(s)
    const ends: ((t: { ok: boolean; files: string[]; fails: string[]; problem?: string }) => void)[] = []
    s.finish.mockImplementation(() => new Promise((res) => ends.push(res)))
    const first = s.jobs.approve(id)
    s.jobs.stop(id)
    s.jobs.retry(id)
    ends[0]!({ ok: false, files: [], fails: [], problem: 'Stopped.' })
    await first.done
    expect(s.row(id).status).toBe('finishing')
    expect(s.steps).not.toContain('repair')
  })
})

describe('review round 1: the job is never locked, lost or misread', () => {
  it('a question asked again with the same words can still be answered', async () => {
    const s = setup({ scripts: { design: [{ status: 'question', say: '', questions: [SHAPE, SHAPE], files: [] }] } })
    const id = await toChoose(s)
    await s.jobs.makeHere(id).done
    expect(s.jobs.take('carry on', LATER, '')!.reply).toBe('What shape? Star, Ball or Snowflake.')
    expect(s.jobs.answer(id, 'ball').reply).toBe('What shape? Star, Ball or Snowflake.') // one answer closes one question
    expect(s.row(id).status).toBe('question')
    await s.jobs.answer(id, 'snowflake').done
    expect(s.row(id).status).toBe('design')
  })
  it('a repair that got stuck still has the reasons when he says carry on', async () => {
    const s = setup({ scripts: { repair: [{ status: 'failed', say: '', questions: [], files: [], problem: 'The AI took too long.' }] } })
    const id = await toDesign(s)
    s.finish.mockResolvedValueOnce({ ok: false, files: [], fails: ['FAIL wall too thin'], problem: 'x' })
    await s.jobs.approve(id).done
    expect(s.row(id).status).toBe('failed')
    s.run.mockImplementationOnce(async (dir) => { expect(readFileSync(join(dir, 'brief.md'), 'utf8')).toContain('FAIL wall too thin'); return { status: 'design', say: '', questions: [], files: ['view.glb', 'look.png'] } })
    await s.jobs.take('carry on', LATER, '')!.done
    expect(s.row(id)).toMatchObject({ status: 'design', fails: '[]' })
    await s.jobs.answer(id, 'make it taller').done // old reasons do not follow a new change
    expect(readFileSync(join(s.root, String(id), 'brief.md'), 'utf8')).not.toContain('FAIL')
  })
  it.each([
    ['refused', () => ({ reply: 'No room for a new session.' })],
    ['a late failure', () => ({ reply: 'Starting brixo-7', launch: Promise.reject(new Error('x')) })],
  ])('laptop hand-off %s: a finished design stays a finished design', async (_n, startSession) => {
    const s = setup({ startSession })
    const id = await toDesign(s)
    await s.jobs.toLaptop(id).done
    expect(s.row(id)).toMatchObject({ status: 'design', waiting: DESIGN_Q })
    expect(s.jobs.approve(id).ok).toBe(true)
  })
  it('laptop hand-off refused from a stuck job: it is still stuck and can be tried again', async () => {
    const s = setup({ startSession: () => ({ reply: 'No room.' }), scripts: { design: [{ status: 'failed', say: '', questions: [], files: [], problem: 'x' }] } })
    const id = await toChoose(s)
    await s.jobs.makeHere(id).done
    s.jobs.toLaptop(id)
    expect(s.row(id)).toMatchObject({ status: 'failed', resume_status: 'working', problem: 'x' })
    await s.jobs.retry(id).done
    expect(s.row(id).status).toBe('design')
  })
  it('design: "on the laptop" opens a session, "carry on" repeats the question, neither is a change', async () => {
    const s = setup({ startSession: () => ({ reply: 'Starting brixo-7' }) })
    const id = await toDesign(s)
    expect(s.jobs.answer(id, 'carry on').reply).toBe(DESIGN_Q)
    expect(s.row(id).status).toBe('design')
    s.jobs.answer(id, 'on the laptop')
    expect(s.row(id)).toMatchObject({ status: 'laptop', change_text: null })
  })
  it('an approved design whose print check could not run comes back from the laptop as it was', async () => {
    const s = setup({ startSession: () => ({ reply: 'Starting brixo-7' }) })
    const id = await toDesign(s)
    s.finish.mockResolvedValueOnce({ ok: false, files: [], fails: [], problem: 'This computer needs OrcaSlicer and its helpers to make the print file.' })
    await s.jobs.approve(id).done
    s.jobs.answer(id, 'on the laptop')
    expect(s.row(id).status).toBe('laptop')
    const turns = s.steps.length
    expect(s.jobs.makeHere(id).reply).toBe(DESIGN_Q)
    expect(s.row(id)).toMatchObject({ status: 'design', approved: 0, resume_status: null })
    expect(s.steps).toHaveLength(turns)
    expect(s.jobs.approve(id).ok).toBe(true)
  })
  it('a design that failed the print check twice gets a new repair turn after the laptop', async () => {
    const s = setup({ startSession: () => ({ reply: 'Starting brixo-7' }) })
    const id = await toDesign(s)
    const bad = { ok: false, files: [], fails: ['FAIL wall too thin'], problem: 'FAIL wall too thin' }
    s.finish.mockResolvedValueOnce(bad).mockResolvedValueOnce(bad).mockResolvedValueOnce(bad)
    await s.jobs.approve(id).done
    await s.jobs.approve(id).done
    expect(s.row(id)).toMatchObject({ status: 'failed', resume_status: 'finishing', repaired: 1 })
    s.jobs.answer(id, 'on the laptop')
    s.jobs.makeHere(id)
    const repairs = () => s.steps.filter((x) => x === 'repair').length
    expect(repairs()).toBe(1)
    await s.jobs.approve(id).done
    expect(repairs()).toBe(2)
  })
  it('stuck: "carry on" as an answer tries again', async () => {
    const s = setup({ scripts: { design: [{ status: 'failed', say: '', questions: [], files: [], problem: 'x' }] } })
    const id = await toChoose(s)
    await s.jobs.makeHere(id).done
    await s.jobs.answer(id, 'carry on').done
    expect(s.row(id).status).toBe('design')
  })
  it('a missing idea picture is "no file", not a broken path', async () => {
    const s = setup()
    const id = await toChoose(s)
    expect(s.jobs.fileOf(id, 'idea')).toMatchObject({ type: 'image/png' })
    rmSync(join(s.root, String(id), 'idea.png'))
    expect(s.jobs.fileOf(id, 'idea')).toBeNull()
  })
})

describe('a job folder the AI has tampered with', () => {
  it('links it leaves never make the Hub write somewhere else', async () => {
    const s = setup(), id = await toChoose(s), dir = join(s.root, String(id)), out = tmp(), victim = join(out, 'victim')
    writeFileSync(victim, 'ORIGINAL')
    const names = ['brief.md', 'saved.json', 'sent', 'prev-new']
    s.run.mockImplementation(async () => {
      writeFileSync(join(dir, 'view.glb'), GLB); writeFileSync(join(dir, 'look.png'), 'x')
      for (const n of names) { rmSync(join(dir, n), { recursive: true, force: true }); symlinkSync(n.includes('.') ? victim : out, join(dir, n)) }
      return { status: 'design', say: 'ok', questions: [], files: ['view.glb', 'look.png'] }
    })
    await s.jobs.makeHere(id).done
    await s.jobs.change(id, 'taller').done
    await s.jobs.approve(id).done
    expect(s.row(id).status).toBe('done')
    expect(readFileSync(victim, 'utf8')).toBe('ORIGINAL')
    expect(readdirSync(out)).toEqual(['victim'])
  })
  it('keep the last one takes back only files of the job, and words without a link', async () => {
    const s = setup(), id = await toDesign(s), dir = join(s.root, String(id))
    await s.jobs.change(id, 'taller').done
    writeFileSync(join(dir, 'prev/job.json'), JSON.stringify({ say: 'See https://bad.example/x now', files: JSON.stringify(['view.glb', '../../../etc/hostname']) }))
    expect(s.jobs.keepLast(id).ok).toBe(true)
    expect(s.row(id)).toMatchObject({ say: 'See now', files: '["view.glb"]' })
  })
})
