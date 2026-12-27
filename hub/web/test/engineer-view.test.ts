import { describe, it, expect } from 'vitest'
import { jobRow, mergeJob, mergeList, screenOf, stepOf, tileText, waitingJob, type EngJob, type Ready, type Status } from '../src/engineerView'

const NOW = Date.parse('2026-12-24T12:00:00Z')
const READY: Ready = { ai: true, printEngineer: true, laptop: true, slicer: true, lock: true }
const job = (o: Partial<EngJob> = {}): EngJob => ({
  id: 1, at: '2026-12-24T11:00:00Z', updatedAt: '2026-12-24T11:58:00Z', title: 'Bud vase', words: 'a vase', status: 'question', resumeStatus: null, nextStep: null, say: 'Six ridges.',
  questions: [{ ask: 'What will you put in it?', options: ['One stem', 'Flowers'] }], asking: 0, answers: [], files: [], problem: null, picture: null, pictures: 0, session: null,
  rev: 1, statusAt: '2026-12-24T11:58:00Z', talk: [], agreed: null, saved: false, savedAs: [], prev: false, ...o,
})
const view = (o: Partial<EngJob> = {}, c: Partial<Parameters<typeof screenOf>[2]> = {}, ready: Partial<Ready> = {}) => screenOf(job(o), { ...READY, ...ready }, { alerts: true, now: NOW, app: 'browser', ...c })
const labels = (s: ReturnType<typeof view>) => s.keys.map((k) => k.label)
const ALL: Status[] = ['thinking', 'question', 'picturing', 'choose', 'working', 'design', 'finishing', 'done', 'failed', 'stopped', 'laptop']

describe('steps', () => {
  it('each status has its step; failed and stopped keep the step they were in', () => {
    expect((['thinking', 'question', 'picturing', 'choose', 'working', 'design', 'finishing', 'done', 'laptop'] as Status[]).map((s) => stepOf(s))).toEqual(['talk', 'talk', 'picture', 'picture', 'design', 'design', 'file', 'file', 'picture'])
    expect([stepOf('failed', 'finishing'), stepOf('stopped', 'working'), stepOf('failed', null)]).toEqual(['file', 'design', 'talk'])
  })
})

describe('screenOf: no status is a dead end', () => {
  it.each(ALL)('%s draws a key, a wait text or answers to tap', (status) => {
    const s = view({ status, resumeStatus: 'working' })
    expect(s.keys.length + s.wait.length + (s.question?.options.length ?? 0)).toBeGreaterThan(0)
  })
  it('talk is offered in question, choose, design and done only', () => {
    expect(ALL.filter((status) => view({ status }).talk)).toEqual(['question', 'choose', 'design', 'done'])
  })
  it('a job at work can be stopped', () => {
    expect(ALL.filter((status) => view({ status }).stop)).toEqual(['thinking', 'picturing', 'working', 'finishing'])
  })
})

describe('question', () => {
  it('asks, counts when there is more than one, and takes his own words', () => {
    expect(view().question).toEqual({ ask: 'What will you put in it?', options: ['One stem', 'Flowers'], count: null })
    expect(view({ asking: 1, questions: [{ ask: 'a', options: [] }, { ask: 'b', options: [] }] }).question?.count).toBe('Question 2 of 2')
    expect(view().box).toEqual({ hint: 'Or say it your way', send: 'Send' })
  })
})

describe('waits', () => {
  it('says what happens, how he hears of it, and since when', () => {
    expect(view({ status: 'thinking' }).wait).toEqual(['Thinking of the right questions. Usually under a minute.', "You can leave, I'll send a notice to this phone."])
    expect(view({ status: 'picturing' }, { alerts: false }).wait).toEqual(['Drawing the idea. About a minute.', 'You can leave. Come back here to see it.'])
    expect(view({ status: 'working' }).wait).toEqual(['Making the design. Usually 2 to 10 minutes.', "You can leave, I'll send a notice to this phone.", 'Keep the computer that runs Brixo on.'])
    expect(view({ status: 'finishing' }).wait).toEqual(['Checking that the file will print. Your printer has not started.', 'Usually 1 to 10 minutes.', "You can leave, I'll send a notice to this phone."])
    expect(view({ status: 'working' }).started).toBe('Started 2 min ago')
    expect(view({ status: 'working', statusAt: '2026-12-24T11:59:30Z' }).started).toBe('Started just now')
  })
  it('a change keeps the old picture on screen', () => {
    const s = view({ status: 'working', prev: true })
    expect([s.heading, s.picture]).toEqual(['Changing it…', 'look-dim'])
  })
  it('the answers cannot be changed during a wait', () => {
    expect(view({ status: 'working' }).answersNote).toBe('You can change these when this step is done.')
    expect(view({ status: 'choose' }).answersNote).toBeNull()
    expect(['question', 'choose', 'design', 'done'].map((status) => view({ status: status as Status }).save)).toEqual(['Save', 'Change it and draw again', 'Change it and design again', 'Change it and design again'])
  })
})

describe('choose', () => {
  it('asks, with the laptop key when there is one', () => {
    const s = view({ status: 'choose', picture: 'idea.png', pictures: 1 })
    expect([s.heading, s.picture, labels(s), s.box]).toEqual(['Is this the idea?', 'idea', ['Yes, make it', 'Carry on at the laptop'], { hint: 'Change the picture', send: 'Draw again' }])
    expect(s.keys[0]!.note).toBe("Takes a few minutes. You can leave, I'll send a notice to this phone.")
    expect(s.keys[1]!.note).toBe('Opens a Claude session there. You can bring it back.')
    expect(s.note).toBe('You can change the picture 2 more times.')
  })
  it('without one, the plan as text is the second key', () => {
    const s = view({ status: 'choose' }, {}, { laptop: false })
    expect([s.heading, s.picture, s.keys[1]]).toEqual(['Shall I make it?', null, { act: 'brief', label: 'Save the plan as a text file', note: 'For any other AI. Send your photo with it.' }])
    expect(s.note).toBeNull()
  })
  it('the count of drawings left', () => {
    expect(view({ status: 'choose', picture: 'idea.png', pictures: 2 }).note).toBe('You can change the picture 1 more time.')
    expect(view({ status: 'choose', picture: 'idea.png', pictures: 3 }).note).toBe("I've tried three pictures. I'll use your words from here.")
  })
})

describe('design and done', () => {
  it('design: the model, the file key and the change box', () => {
    const s = view({ status: 'design' })
    expect([s.heading, s.model, labels(s), s.box]).toEqual(['Six ridges.', true, ['Looks right, make the file'], { hint: 'Say what to change', send: 'Design again' }])
    expect(labels(view({ status: 'design', prev: true }))).toEqual(['Looks right, make the file', 'Go back to the last design'])
  })
  const done = { status: 'done' as Status, files: ['a.3mf'], saved: true, savedAs: ['Bud vase 1.3mf'] }
  it('one file: the key, where it already is, and how to print', () => {
    const s = view(done)
    expect([s.heading, s.files, labels(s)]).toEqual(['Ready to print', [{ n: 0, label: 'Get the print file' }], ['Change it']])
    expect(s.saved).toBe('“Bud vase 1.3mf” is in Brixo designs, in your home folder.')
    expect(s.fileNote).toBeNull()
    expect(s.howTo).toEqual([
      'On the computer that runs Brixo, open your home folder, then Brixo designs. Another computer? Tap Get the print file, then pick Quick Share, Drive or your email.',
      'Open the file in OrcaSlicer or Bambu Studio. Both are free. OrcaSlicer is already on the computer that runs Brixo.',
      'Pick your printer. Press Slice, which turns the shape into printer steps. Then press Print.',
    ])
  })
  it('a copy that failed says nothing of another computer', () => {
    const s = view({ ...done, saved: false, savedAs: [] })
    expect(s.saved).toBeNull()
    expect(s.howTo.join(' ')).not.toContain('Another computer')
    expect(s.howTo).toHaveLength(2)
  })
  it('several files are numbered and all needed', () => {
    const s = view({ ...done, files: ['a.3mf', 'b.3mf'] })
    expect(s.files.map((f) => f.label)).toEqual(['File 1 of 2', 'File 2 of 2'])
    expect(s.note).toBe('You need all of them.')
  })
  it('the Android app saves; an old one says so', () => {
    expect(view(done, { app: 'new' }).fileNote).toBe('Only needed for another computer. There, look in Downloads.')
    expect(view({ ...done, saved: false }, { app: 'new' }).fileNote).toBe('Saves it, then lets you send it to your computer. There, look in Downloads.')
    const old = view(done, { app: 'old' })
    expect([old.files, old.fileNote]).toEqual([[], 'This Brixo app is too old to save files. Install the new one from the page where you got Brixo.'])
    expect(old.saved).not.toBeNull()
    expect(labels(view({ status: 'choose' }, { app: 'old' }, { laptop: false }))).toEqual(['Yes, make it'])
  })
})

describe('failed, stopped, laptop', () => {
  it('failed: the reason, Try again, and the plan as text', () => {
    const s = view({ status: 'failed', resumeStatus: 'working', problem: 'It broke.' })
    expect([s.problem, labels(s), s.stop, s.talk]).toEqual(['It broke.', ['Try again', 'Save the plan as a text file'], false, false])
  })
  it('a failed change can keep the last design', () => {
    expect(labels(view({ status: 'failed', resumeStatus: 'working', nextStep: 'change', prev: true, problem: 'x' }))).toEqual(['Try again', 'Keep the last design', 'Save the plan as a text file'])
  })
  it('a print check that failed or was stopped shows the design and a box to change it', () => {
    for (const status of ['failed', 'stopped'] as const) {
      const s = view({ status, resumeStatus: 'finishing', problem: 'Too thin.' })
      expect([s.model, s.box?.send]).toEqual([true, 'Design again'])
    }
    expect(view({ status: 'failed', resumeStatus: 'working', problem: 'x' }).box).toBeNull()
  })
  it('a change that was stopped, or that asks something, can keep the last design; a first question cannot', () => {
    const half = { nextStep: 'change', prev: true }
    expect(labels(view({ status: 'stopped', resumeStatus: 'working', ...half }))).toEqual(['Carry on', 'Keep the last design'])
    expect(labels(view({ status: 'question', ...half }))).toEqual(['Keep the last design'])
    expect(labels(view({ status: 'question', nextStep: 'picture' }))).toEqual([])
  })
  it('a laptop start that failed later says why', () => {
    for (const status of ['choose', 'design'] as const) expect(view({ status, problem: 'The session did not start.' }).problem).toBe('The session did not start.')
  })
  it('OrcaSlicer missing: the setup row, no plan key; there again: says so', () => {
    const p = { status: 'failed' as Status, resumeStatus: 'finishing' as Status, problem: 'This computer needs OrcaSlicer and its helpers to make the print file.' }
    const gone = view(p, {}, { slicer: false })
    expect([gone.setup, labels(gone)]).toEqual(['slicer', ['Try again']])
    const back = view(p)
    expect([back.setup, back.heading, labels(back)]).toEqual([null, 'OrcaSlicer is there now.', ['Try again']])
  })
  it('stopped carries on; laptop names the session and can come back', () => {
    expect(labels(view({ status: 'stopped', resumeStatus: 'working' }))).toEqual(['Carry on'])
    expect(view({ status: 'stopped', resumeStatus: 'working' }).heading).toBe('You stopped it. Nothing is lost.')
    const s = view({ status: 'laptop', session: 'bud-vase' })
    expect([s.heading, labels(s)]).toEqual(["It's open on your computer in a new Claude session called bud-vase. I'll leave you to it.", ['Bring it back']])
    expect(view({ status: 'laptop' }).heading).toBe("It's open on your computer in a new Claude session. I'll leave you to it.")
  })
})

describe('list rows and the tile', () => {
  it('rows', () => {
    const row = (o: Partial<EngJob>) => { const r = jobRow(job(o)); return [r.text, r.key?.label ?? null, r.warn] }
    expect(row({})).toEqual(['Brixo asked: what will you put in it?', 'Answer', false])
    expect(row({ status: 'working' })).toEqual(['Drawing the design. I will tell you when it is ready.', 'Stop', false])
    expect(row({ status: 'laptop', picture: 'idea.png' })).toEqual(['On your laptop now, with the brief and the picture. Brixo has stopped asking.', 'Bring back', false])
    expect(row({ status: 'failed', resumeStatus: 'finishing', problem: 'Too thin.' })).toEqual(['Too thin.', 'Look', true])
    expect(row({ status: 'failed', resumeStatus: 'working', problem: 'Brixo restarted half way.' })).toEqual(['Your computer restarted. Nothing is lost.', 'Carry on', true])
    expect(row({ status: 'stopped' })).toEqual(['You stopped it. Nothing is lost.', 'Carry on', false])
    for (const status of ALL) expect(jobRow(job({ status })).text).toBeTruthy()
  })
  it('the tile: a job that waits, then one at work, then a fresh failure, else the count', () => {
    const t = (jobs: EngJob[], done = 0) => { const x = tileText(jobs, done, NOW); return `${x.big}|${x.small}` }
    expect(t([job({ status: 'working', title: 'Hook', updatedAt: '2026-12-24T11:59:00Z' }), job({ id: 2, status: 'design' })])).toBe('Your turn|Bud vase')
    expect(t([job({ status: 'failed' }), job({ id: 2, status: 'finishing', title: 'Hook' })])).toBe('Working|Hook')
    expect(t([job({ status: 'failed' })])).toBe('Stuck|Bud vase')
    expect(t([job({ status: 'failed', statusAt: '2026-12-22T11:00:00Z' }), job({ id: 2, status: 'stopped' }), job({ id: 3, status: 'laptop' })], 1)).toBe('1|design made')
    expect([t([], 2), t([])]).toEqual(['2|designs made', '–|new design'])
  })
  it('exactly one waiting job opens straight away', () => {
    expect(waitingJob([job(), job({ id: 2, status: 'done' })], NOW)?.id).toBe(1)
    expect(waitingJob([job(), job({ id: 2, status: 'choose' })], NOW)).toBeNull()
  })
  it('a new print file opens straight away for a day, unless something newer goes on', () => {
    const file = job({ status: 'done' }), old = job({ status: 'done', statusAt: '2026-12-22T11:00:00Z' }), newer = job({ id: 2, status: 'working', updatedAt: '2026-12-24T11:59:00Z' })
    expect([waitingJob([file], NOW)?.id, waitingJob([old], NOW), waitingJob([file, newer], NOW), waitingJob([], NOW)]).toEqual([1, null, null, null])
    expect(tileText([file], 1, NOW)).toEqual({ big: 'File ready', small: 'Bud vase' })
    expect(tileText([old], 1, NOW).big).toBe('1')
  })
})

describe('a stale read never replaces a newer row', () => {
  it('higher rev wins, equal keeps what it has', () => {
    const have = job({ rev: 5, say: 'new' })
    expect(mergeJob(have, job({ rev: 4, say: 'old' }))).toBe(have)
    expect(mergeJob(have, job({ rev: 5, say: 'same' }))).toBe(have)
    expect(mergeJob(have, job({ rev: 6, say: 'newer' })).say).toBe('newer')
    expect(mergeJob(null, have)).toBe(have)
    expect(mergeList([have], [job({ rev: 4, say: 'old' }), job({ id: 2 })]).map((j) => [j.id, j.say])).toEqual([[1, 'new'], [2, 'Six ridges.']])
  })
})

describe('the title before the first turn has named the job', () => {
  it('shows his own words, shortened, never the bare word design', () => {
    expect(jobRow(job({ title: 'design', words: 'A bud vase' })).title).toBe('A bud vase')
    expect(jobRow(job({ title: 'design', words: 'w'.repeat(60) })).title).toBe(`${'w'.repeat(39)}…`)
    expect(jobRow(job({ title: 'Bud vase' })).title).toBe('Bud vase')
  })
})
