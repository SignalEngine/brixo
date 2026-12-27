// What the Engineer screen shows, from a job row. Pure: the server owns the state, this only words it.
export type Status = 'thinking' | 'question' | 'picturing' | 'choose' | 'working' | 'design' | 'finishing' | 'done' | 'failed' | 'stopped' | 'laptop'
export interface EngJob {
  id: number; at: string; updatedAt: string; statusAt: string; rev: number; title: string; words: string; status: Status; resumeStatus: Status | null; nextStep: string | null; say: string
  questions: { ask: string; options: string[] }[]; asking: number; answers: { ask: string; answer: string }[]; files: string[]; problem: string | null
  picture: string | null; pictures: number; session: string | null; talk: { who: 'you' | 'brixo'; text: string }[]; agreed: string | null; saved: boolean; savedAs: string[]; prev: boolean
}
export interface Ready { ai: boolean; printEngineer: boolean; laptop: boolean; slicer: boolean | null; lock: boolean | null }
// app: 'browser', or the Android app that can save ('new') or cannot ('old').
export interface Ctx { alerts: boolean; now: number; app: 'browser' | 'new' | 'old' }
export type Step = 'talk' | 'picture' | 'design' | 'file'
export type Act = 'here' | 'approve' | 'laptop' | 'brief' | 'change' | 'retry' | 'keep'
export interface Key { label: string; act: Act; note?: string }
export interface Screen {
  step: Step; heading: string | null; question: { ask: string; options: string[]; count: string | null } | null
  picture: 'idea' | 'look-dim' | null; model: boolean; keys: Key[]; files: { n: number; label: string }[]
  box: { hint: string; send: string } | null; wait: string[]; started: string | null; problem: string | null; note: string | null
  setup: 'slicer' | null; saved: string | null; fileNote: string | null; howTo: string[]
  talk: boolean; stop: boolean; answersNote: string | null; save: string
}

export const STEPS: { id: Step; label: string }[] = [{ id: 'talk', label: 'Questions' }, { id: 'picture', label: 'Picture' }, { id: 'design', label: 'Design' }, { id: 'file', label: 'File' }]
const STEP: Record<Exclude<Status, 'failed' | 'stopped'>, Step> = { thinking: 'talk', question: 'talk', picturing: 'picture', choose: 'picture', working: 'design', design: 'design', finishing: 'file', done: 'file', laptop: 'picture' }
export const stepOf = (status: Status, resume?: Status | null): Step => status === 'failed' || status === 'stopped' ? (resume && resume !== 'failed' && resume !== 'stopped' ? STEP[resume] : 'talk') : STEP[status]

export const WAITS: Status[] = ['thinking', 'picturing', 'working', 'finishing']
const WAITING: Status[] = ['question', 'choose', 'design']
const TALKABLE: Status[] = ['question', 'choose', 'design', 'done']
export const atWork = (s: Status) => WAITS.includes(s)
export const OLD_APP = 'This Brixo app is too old to save files. Install the new one from the page where you got Brixo.'
export const PLAN_KEY: Key = { act: 'brief', label: 'Save the plan as a text file', note: 'For any other AI. Send your photo with it.' }
// The print check stuck or was stopped: the design itself is whole, so it is shown and can be changed.
const unchecked = (j: EngJob) => (j.status === 'failed' || j.status === 'stopped') && j.resumeStatus === 'finishing'
// A change (or the first design) broke off half way and the design before it is still there.
const halfDone = (j: EngJob) => j.prev && ['failed', 'stopped', 'question'].includes(j.status) && ['design', 'change', 'repair'].includes(j.nextStep ?? '')
const RESTARTED = 'Brixo restarted half way.'
const DRAWINGS = 3

export const startedText = (at: string, now: number): string => {
  const min = Math.floor((now - Date.parse(at)) / 60_000)
  return min >= 1 ? `Started ${min} min ago` : 'Started just now'
}

export function screenOf(j: EngJob, ready: Ready, c: Ctx): Screen {
  const leave = c.alerts ? "You can leave, I'll send a notice to this phone." : 'You can leave. Come back here to see it.'
  const old = c.app === 'old'
  const s: Screen = {
    step: stepOf(j.status, j.resumeStatus), heading: null, question: null, picture: null, model: false, keys: [], files: [], box: null, wait: [], started: null, problem: null, note: null,
    setup: null, saved: null, fileNote: null, howTo: [], talk: TALKABLE.includes(j.status), stop: atWork(j.status),
    answersNote: atWork(j.status) ? 'You can change these when this step is done.' : null,
    save: j.status === 'question' ? 'Save' : j.status === 'choose' ? 'Change it and draw again' : 'Change it and design again',
  }
  const keep: Key = { act: 'keep', label: 'Keep the last design' }
  const changeIt = () => { s.model = true; s.box = { hint: 'Say what to change', send: 'Design again' } }
  if (atWork(j.status)) s.started = startedText(j.statusAt, c.now)
  switch (j.status) {
    case 'thinking': s.wait = ['Thinking of the right questions. Usually under a minute.', leave]; break
    case 'question': {
      const q = j.questions[j.asking]
      if (q) s.question = { ask: q.ask, options: q.options, count: j.questions.length > 1 ? `Question ${j.asking + 1} of ${j.questions.length}` : null }
      s.box = { hint: 'Or say it your way', send: 'Send' }
      if (halfDone(j)) s.keys = [keep]
      break
    }
    case 'picturing': s.wait = ['Drawing the idea. About a minute.', leave]; break
    case 'choose':
      s.heading = j.picture ? 'Is this the idea?' : 'Shall I make it?'
      s.problem = j.problem
      s.picture = j.picture ? 'idea' : null
      if (j.picture) s.note = j.pictures >= DRAWINGS ? "I've tried three pictures. I'll use your words from here." : `You can change the picture ${DRAWINGS - j.pictures} more time${DRAWINGS - j.pictures === 1 ? '' : 's'}.`
      s.keys = [{ act: 'here', label: 'Yes, make it', note: `Takes a few minutes. ${leave}` }]
      if (ready.laptop) s.keys.push({ act: 'laptop', label: 'Carry on at the laptop', note: 'Opens a Claude session there. You can bring it back.' })
      else if (!old) s.keys.push(PLAN_KEY)
      else s.note = OLD_APP
      s.box = { hint: 'Change the picture', send: 'Draw again' }
      break
    case 'working':
      if (j.prev) { s.heading = 'Changing it…'; s.picture = 'look-dim' }
      s.wait = ['Making the design. Usually 2 to 10 minutes.', leave, 'Keep the computer that runs Brixo on.']
      break
    case 'design':
      s.heading = j.say || null
      s.problem = j.problem
      s.model = true
      s.keys = [{ act: 'approve', label: 'Looks right, make the file' }]
      if (j.prev) s.keys.push({ act: 'keep', label: 'Go back to the last design' })
      s.box = { hint: 'Say what to change', send: 'Design again' }
      break
    case 'finishing': s.wait = ['Checking that the file will print. Your printer has not started.', 'Usually 1 to 10 minutes.', leave]; break
    case 'done': {
      s.heading = 'Ready to print'
      s.model = true
      const n = j.files.length
      if (!old) s.files = j.files.map((_, i) => ({ n: i, label: n > 1 ? `File ${i + 1} of ${n}` : 'Get the print file' }))
      if (n > 1) s.note = 'You need all of them.'
      if (j.saved && j.savedAs.length) s.saved = `${j.savedAs.map((n) => `“${n}”`).join(' and ')} ${j.savedAs.length > 1 ? 'are' : 'is'} in Brixo designs, in your home folder.`
      s.fileNote = old ? OLD_APP : c.app === 'browser' ? null
        : j.saved ? 'Only needed for another computer. There, look in Downloads.' : 'Saves it, then lets you send it to your computer. There, look in Downloads.'
      s.howTo = [
        ...(j.saved ? ['On the computer that runs Brixo, open your home folder, then Brixo designs. Another computer? Tap Get the print file, then pick Quick Share, Drive or your email.'] : []),
        `Open the file in OrcaSlicer or Bambu Studio. Both are free.${ready.slicer && j.saved ? ' OrcaSlicer is already on the computer that runs Brixo.' : ''}`,
        'Pick your printer. Press Slice, which turns the shape into printer steps. Then press Print.',
      ]
      s.keys = [{ act: 'change', label: 'Change it' }]
      break
    }
    case 'failed': {
      const orca = /^This computer needs OrcaSlicer/.test(j.problem ?? '')
      s.problem = j.problem
      if (orca && ready.slicer === false) s.setup = 'slicer'
      else if (orca && ready.slicer) s.heading = 'OrcaSlicer is there now.'
      s.keys = [{ act: 'retry', label: 'Try again' }]
      if (halfDone(j)) s.keys.push(keep)
      if (unchecked(j) && !orca) changeIt()
      if (!orca) { if (old) s.note = OLD_APP; else s.keys.push(PLAN_KEY) }
      break
    }
    case 'stopped': s.heading = 'You stopped it. Nothing is lost.'; s.keys = [{ act: 'retry', label: 'Carry on' }, ...(halfDone(j) ? [keep] : [])]; if (unchecked(j)) changeIt(); break
    case 'laptop':
      s.heading = `It's open on your computer in a new Claude session${j.session ? ` called ${j.session}` : ''}. I'll leave you to it.`
      s.keys = [{ act: 'here', label: 'Bring it back' }]
  }
  return s
}

// ---- the list ----
export interface Row { title: string; text: string; warn: boolean; key: { label: string; act: 'open' | 'stop' | 'here' | 'retry' } | null }
const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1)
// 'design' is the row's title until the first turn names the job: his own words say more.
const titleOf = (j: EngJob) => j.title && j.title !== 'design' ? j.title : j.words.length > 40 ? `${j.words.slice(0, 39).trimEnd()}…` : j.words
export function jobRow(j: EngJob): Row {
  const row = (text: string, key: Row['key'] = null, warn = false): Row => ({ title: titleOf(j), text, warn, key })
  const look = { label: 'Look', act: 'open' as const }
  const stop = { label: 'Stop', act: 'stop' as const }
  switch (j.status) {
    case 'thinking': return row('Thinking of the right questions.', stop)
    case 'question': { const q = j.questions[j.asking]; return row(q ? `Brixo asked: ${lower(q.ask)}` : 'Brixo asked you a question.', { label: 'Answer', act: 'open' }) }
    case 'picturing': return row('Drawing the idea. I will tell you when it is ready.', stop)
    case 'choose': return row(j.picture ? 'The picture is ready. Is this the idea?' : 'Shall I make it?', look)
    case 'working': return row('Drawing the design. I will tell you when it is ready.', stop)
    case 'design': return row('The design is ready to look at.', look)
    case 'finishing': return row('Checking it prints. I will tell you when it is ready.', stop)
    case 'done': return row('Ready to print.', look)
    case 'stopped': return row('You stopped it. Nothing is lost.', { label: 'Carry on', act: 'retry' })
    case 'laptop': return row(`On your laptop now, with the brief${j.picture ? ' and the picture' : ''}. Brixo has stopped asking.`, { label: 'Bring back', act: 'here' })
    case 'failed':
      return j.problem === RESTARTED ? row('Your computer restarted. Nothing is lost.', { label: 'Carry on', act: 'retry' }, true)
        : row(j.problem ?? 'I got stuck.', unchecked(j) ? { label: 'Look', act: 'open' } : { label: 'Try again', act: 'retry' }, true)
  }
}

// ---- the Life tile ----
const DAY_MS = 86_400_000
const newest = (jobs: EngJob[], of: (j: EngJob) => boolean) => jobs.filter(of).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
// His newest design, finished in the last day: the tile says so.
const freshFile = (jobs: EngJob[], now: number): EngJob | null => { const j = newest(jobs, () => true); return j?.status === 'done' && now - Date.parse(j.statusAt) < DAY_MS ? j : null }

export function tileText(jobs: EngJob[], done: number, now: number): { big: string; small: string } {
  const turn = newest(jobs, (j) => WAITING.includes(j.status))
  if (turn) return { big: 'Your turn', small: jobRow(turn).title }
  const work = newest(jobs, (j) => atWork(j.status))
  if (work) return { big: 'Working', small: jobRow(work).title }
  const stuck = newest(jobs, (j) => j.status === 'failed' && now - Date.parse(j.statusAt) < DAY_MS)
  if (stuck) return { big: 'Stuck', small: jobRow(stuck).title }
  const file = freshFile(jobs, now)
  if (file) return { big: 'File ready', small: jobRow(file).title }
  return done ? { big: String(done), small: done === 1 ? 'design made' : 'designs made' } : { big: '–', small: 'new design' }
}
// The tile opens the job itself only when exactly one waits for him, since less than a day. Finished and forgotten ones stay in the list: he comes back to make the next.
export const waitingJob = (jobs: EngJob[], now: number): EngJob | null => { const w = jobs.filter((j) => WAITING.includes(j.status)); return w.length === 1 && now - Date.parse(w[0]!.statusAt) < DAY_MS ? w[0]! : null }

// An older reply never replaces a newer row.
export const mergeJob = (have: EngJob | null | undefined, next: EngJob): EngJob => have && have.id === next.id && have.rev >= next.rev ? have : next
export const mergeList = (have: EngJob[], next: EngJob[]): EngJob[] => next.map((n) => mergeJob(have.find((h) => h.id === n.id), n))

// Where the job view's text box goes: a question is answered, the picture is changed, anything later is a design change.
export const routeFor = (status: Status) => status === 'question' ? 'answer' : status === 'choose' ? 'idea' : 'change'
