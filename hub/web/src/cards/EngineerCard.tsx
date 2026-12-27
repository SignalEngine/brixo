import type { Ref, VNode } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { api, ApiError } from '../api'
import { botName } from '../botName'
import { jobRow, mergeJob, mergeList, PLAN_KEY, routeFor, screenOf, STEPS, waitingJob, atWork, type Ctx, type EngJob, type Key, type Ready, type Screen } from '../engineerView'
import { shrink } from '../photo'
import { BrixoFace } from '../ui/BrixoFace'
import { Sheet } from '../ui/Sheet'
import { useDictation } from '../voice/useDictation'
import { Viewer3D } from './Viewer3D'

export const NOT_OWNER = "Only the owner's phone can do this."
export const NOT_LOADED = "Couldn't open your designs."
export const NOT_SENT = "That didn't go through. Try again."
export const NO_AI = 'This computer needs Claude Code signed in first.'
export const LOST = 'I lost my thread. Say that again?'
export const FIRST_TIME = 'Tell me an idea and get a file you can 3D print. I ask a few questions and show you a picture first. It takes about 10 minutes, and you can leave while I work.'
export const COIN = 'Must it fit somewhere? Take a photo of the place with a coin or a ruler in it.'
export const PHOTO_HINT = 'What is it for?'
export const IDEA_ONLY = 'This picture is only to agree on the look. The real design comes next.'
export const TALK_FIRST = 'Ask me anything. When we settle on something, you get a Use this button. Nothing changes before you tap it.'
export const NEW_ONE = 'Make something new'
export const YOURS = 'Your designs'
export const madeOn = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
const pictureOf = (j: EngJob): 'look' | 'idea' | null => ['design', 'finishing', 'done'].includes(j.status) ? 'look' : j.picture ? 'idea' : null
export const CHECKING = 'Checking this computer…'
const AFTER = "It downloads about 800 MB and takes 5 to 20 minutes. This message goes away within a minute after that. If the computer says 'command not found', check each letter and try again. It needs Ubuntu 24.04 or newer, or Debian 13 or newer. If this message is still here after 2 minutes, close Brixo and open it again."
export const SETUP = {
  slicer: 'One thing is missing: OrcaSlicer and its helpers, the free programs that make the file for your printer. You can start now, I only need them at the last step. To add them:',
  printEngineer: 'The designer is missing: free programs that draw the parts and make the print file. To add it:',
  lock: 'The designer may only work behind a safety lock, and this computer does not allow that lock yet. To allow it:',
}
const TOUCH_MS = 15_000
export const POLL_WORK_MS = 3_000, POLL_REST_MS = 15_000
export const STOP_ASK_MS = 4_000
const fileUrl = (id: number, what: string, query = '') => `/api/part-jobs/${id}/file/${what}${query}`

// The page's `?tile=engineer&job=<n>` link: App hands the number over before the card mounts.
let asked: number | null = null
export const openEngineerJob = (id: number) => { asked = id }

export function ctxNow(now = Date.now()): Ctx {
  const hd = typeof window !== 'undefined' ? window.HubDesk : undefined
  return { alerts: !!hd?.hasAlerts?.(), now, app: !hd ? 'browser' : hd.canSave?.() ? 'new' : 'old' }
}

export interface Actions {
  open: (id: number) => void
  back: () => void
  talk: (on: boolean) => void
  run: (id: number, name: string, body?: Record<string, unknown>) => Promise<boolean>
  say: (job: EngJob, text: string, spoke: boolean) => Promise<boolean>
  talkSay: (job: EngJob, text: string, spoke: boolean, again?: boolean) => Promise<boolean>
  start: (text: string, jpeg: string | null) => Promise<boolean>
  stop: (id: number) => void
  answers: (on: boolean) => void
  editing: (n: number | null) => void
  change: () => void
}

// ---- the text box: words or speech, and Send. Nothing is sent by speech alone. ----
function SayBox(p: { hint: string; send: string; onSend: (text: string, spoke: boolean) => Promise<boolean>; photo?: boolean; busy?: boolean }) {
  const [text, setText] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const spoke = useRef(false)
  const { recording, stopping, toggle } = useDictation({ getBase: () => text, setText, setMsg, onWords: (w) => { spoke.current = true; setText(w) } })
  const can = !!text.trim() || !!p.photo
  const submit = async (e: Event) => {
    e.preventDefault()
    if (!can || p.busy || recording || stopping) return
    if (await p.onSend(text.trim(), spoke.current)) { setText(''); spoke.current = false }
  }
  return (
    <form class="eng-box" onSubmit={submit}>
      <div class="eng-pill">
        <input type="text" value={text} readOnly={recording} placeholder={p.hint} aria-label={p.hint} autocomplete="off" maxLength={1000} onInput={(e) => setText(e.currentTarget.value)} />
        {can && <button type="submit" class="key-sm" disabled={p.busy || recording || stopping}>{p.send}</button>}
        <button type="button" class="eng-mic" aria-pressed={recording} aria-label={recording ? 'Stop listening' : 'Speak'} disabled={stopping} onClick={toggle}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
        </button>
      </div>
      {recording && <p class="listening" role="status"><span class="led blink" aria-hidden="true" />Listening. Tap the microphone when you are done.</p>}
      {msg && <p class="notice err" role="status">{msg}</p>}
    </form>
  )
}

export function SetupNote(p: { kind: keyof typeof SETUP }) {
  return (
    <section class="card eng-setup">
      <p>{SETUP[p.kind]}</p>
      <ol>
        <li>On the computer that runs Brixo, open a terminal (Ctrl+Alt+T).</li>
        <li>Type this and press Enter: <code class="pc-cmd">hub install engineer</code></li>
        <li>Wait until it says: The designer is ready.</li>
      </ol>
      <p>{AFTER}</p>
    </section>
  )
}

function Camera(p: { onPick: (file: File) => void }) {
  return (
    <div class="eng-camera">
      <label class="key iconkey" aria-label="Take or choose a photo">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
        <input class="sr" type="file" accept="image/*" capture="environment" onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) p.onPick(f) }} />
      </label>
      <p class="muted">{COIN}</p>
    </div>
  )
}

export function ListView(p: { jobs: EngJob[]; ready: Ready | null; busy: boolean; photo: string | null; pickPhoto: (file: File) => void; dropPhoto: () => void; stopAsk: number | null; on: Actions }) {
  const press = (j: EngJob, act: 'open' | 'stop' | 'here' | 'retry') => act === 'open' ? p.on.open(j.id) : act === 'stop' ? p.on.stop(j.id) : void p.on.run(j.id, act)
  return (
    <div class="eng">
      {p.ready && !p.ready.ai && <p class="notice" role="alert">{NO_AI}</p>}
      {p.ready && !p.ready.printEngineer && <SetupNote kind="printEngineer" />}
      {p.ready?.printEngineer && p.ready.slicer === false && p.ready.lock !== false && <SetupNote kind="slicer" />}
      {p.ready?.printEngineer && p.ready.ai && p.ready.lock === false && <SetupNote kind="lock" />}
      <section class="card eng-new">
        <h3>What shall we make?</h3>
        {!p.jobs.length && <p>{FIRST_TIME}</p>}
        <Camera onPick={p.pickPhoto} />
        {p.photo && (
          <div class="eng-thumb">
            <img src={`data:image/jpeg;base64,${p.photo}`} alt="Your photo" />
            <button type="button" class="key-sm" onClick={p.dropPhoto}>Remove photo</button>
          </div>
        )}
        <SayBox hint={p.photo ? PHOTO_HINT : 'Say your idea'} send="Send" photo={!!p.photo} busy={p.busy} onSend={(t) => p.on.start(t, p.photo)} />
      </section>
      {p.ready?.printEngineer && p.ready.slicer === null && <p class="muted" role="status">{CHECKING}</p>}
      {!!p.jobs.length && <h3>{YOURS}</h3>}
      {p.jobs.map((j) => {
        const r = jobRow(j), pic = pictureOf(j)
        return (
          <section class="card eng-row" key={j.id}>
            <button type="button" class="eng-open" onClick={() => p.on.open(j.id)}>
              {pic && <span class={`eng-pic ${pic}`}><img src={fileUrl(j.id, pic, `?r=${j.rev}`)} alt="" loading="lazy" /></span>}
              <span>
                <strong>{r.title}</strong>
                <span class={r.warn ? 'eng-warn' : 'muted'}>{r.text}</span>
                <span class="muted">{madeOn(j.at)}</span>
              </span>
            </button>
            {r.key && <button type="button" class="key-sm" disabled={p.busy} onClick={() => press(j, r.key!.act)}>{r.key.act === 'stop' && p.stopAsk === j.id ? 'Stop it?' : r.key.label}</button>}
          </section>
        )
      })}
    </div>
  )
}

function Head(p: { job: EngJob; sub?: string; talkKey: string | null; onBack: () => void; onTalk: () => void }) {
  return (
    <div class="eng-head">
      <button type="button" class="eng-back" aria-label="Back" onClick={p.onBack}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
      </button>
      <h2>{jobRow(p.job).title}{p.sub && <span class="muted">{p.sub}</span>}</h2>
      {p.talkKey && <button type="button" class="key-sm" onClick={p.onTalk}>{p.talkKey}</button>}
    </div>
  )
}

export function StepBar(p: { step: Screen['step'] }) {
  const at = STEPS.findIndex((s) => s.id === p.step)
  return (
    <ol class="eng-steps">
      {STEPS.map((s, i) => <li key={s.id} class={i <= at ? 'on' : ''} aria-current={i === at ? 'step' : undefined}>{s.label}</li>)}
    </ol>
  )
}

// The idea picture, the last design while a change is made, or the 3D view.
function Art(p: { job: EngJob; s: Screen }) {
  const { job, s } = p
  const url = fileUrl(job.id, 'model', `?r=${job.files.join('|').length}-${encodeURIComponent(job.statusAt)}`)
  if (s.model) return <Viewer3D key={url} url={url} picture={fileUrl(job.id, 'look', `?r=${job.rev}`)} label={`3D view of ${jobRow(job).title}`} />
  if (!s.picture) return null
  const idea = s.picture === 'idea'
  return (
    <figure class={`eng-art${idea ? '' : ' dim'}`}>
      <img src={fileUrl(job.id, idea ? 'idea' : 'look', `?r=${job.rev}`)} alt={idea ? 'The idea' : 'The last design'} />
      {idea && <span class="eng-chip">Idea only</span>}
    </figure>
  )
}

function MainKey(p: { job: EngJob; k: Key; main: boolean; busy: boolean; on: Actions }) {
  const { k, job } = p
  const cls = p.main ? 'key go' : 'key'
  const press = () => k.act === 'change' ? p.on.change() : void p.on.run(job.id, k.act)
  return (
    <div class="eng-key">
      {k.act === 'brief'
        ? <a class={cls} href={fileUrl(job.id, 'brief')} download="brief.txt">{k.label}</a>
        : <button type="button" class={cls} disabled={p.busy} onClick={press}>{k.label}</button>}
      {k.note && <p class="muted">{k.note}</p>}
    </div>
  )
}

export function JobView(p: { job: EngJob; ready: Ready; ctx: Ctx; busy: boolean; stopAsk: number | null; changing: boolean; on: Actions }) {
  const { job, on } = p
  const s = screenOf(job, p.ready, p.ctx)
  // "Go back to the last design" is a small text key under the box, not a main key.
  const small = s.keys.find((k) => k.act === 'keep' && job.status === 'design')
  const keys = s.keys.filter((k) => k !== small)
  const box = s.box ?? (job.status === 'done' && p.changing ? { hint: 'Say what to change', send: 'Design again' } : null)
  return (
    <div class="eng">
      <Head job={job} talkKey={s.talk ? 'Talk it through' : null} onBack={on.back} onTalk={() => on.talk(true)} />
      <StepBar step={s.step} />
      {/* Always there, so nothing jumps when the first answer is in. */}
      <button type="button" class="eng-answers" disabled={!job.answers.length} onClick={() => on.answers(true)}>{`Your answers (${job.answers.length})`}<span aria-hidden="true">›</span></button>
      {s.question && <BrixoFace size="page" decor />}
      <div class="eng-step" key={`${job.status}-${job.asking}`}>
        {s.question && (
          <>
            {s.question.count && <p class="muted eng-count">{s.question.count}</p>}
            <h3 class="eng-ask">{s.question.ask}</h3>
            {s.question.options.map((o) => (
              <button type="button" class="eng-option" key={o} disabled={p.busy} onClick={() => void on.run(job.id, 'answer', { text: o })}>{o}<span aria-hidden="true">›</span></button>
            ))}
          </>
        )}
        {job.status !== 'done' && <Art job={job} s={s} />}
        {s.picture === 'idea' && <p class="muted">{IDEA_ONLY}</p>}
        {job.status === 'done' && <span class="eng-chip flow">Checks passed</span>}
        {s.heading && <h3 class="eng-title">{s.heading}</h3>}
        {s.problem && <p class="eng-warn" role="alert">{s.problem}</p>}
        {s.setup && <SetupNote kind={s.setup} />}
        {!!s.wait.length && (
          <div class="eng-wait" role="status">
            <span class="led blink" aria-hidden="true" />
            {s.wait.map((w) => <p key={w}>{w}</p>)}
            {s.started && <p class="muted">{s.started}</p>}
          </div>
        )}
        {s.note && <p class="muted">{s.note}</p>}
        {s.saved && <p>{s.saved}</p>}
        {s.files.map((f) => <a class="key go" key={f.n} href={fileUrl(job.id, 'print', `?n=${f.n}`)} download>{f.label}</a>)}
        {s.fileNote && <p class="muted">{s.fileNote}</p>}
        {job.status === 'done' && <Art job={job} s={s} />}
        {!!s.howTo.length && (
          <section class="eng-how">
            <h4>How to print it</h4>
            <ol>{s.howTo.map((t) => <li key={t}>{t}</li>)}</ol>
          </section>
        )}
        {keys.map((k, i) => <MainKey key={k.act} job={job} k={k} main={i === 0 && job.status !== 'done' && k.act !== 'keep' && k.act !== PLAN_KEY.act} busy={p.busy} on={on} />)}
        {s.stop && <button type="button" class="key" disabled={p.busy} onClick={() => on.stop(job.id)}>{p.stopAsk === job.id ? 'Stop it?' : 'Stop'}</button>}
      </div>
      {box && <SayBox key={job.status} hint={box.hint} send={box.send} busy={p.busy} onSend={(t, spoke) => on.say(job, t, spoke)} />}
      {small && <button type="button" class="textbtn" disabled={p.busy} onClick={() => void on.run(job.id, small.act)}>{small.label}</button>}
      <button type="button" class="key" onClick={on.back}>{NEW_ONE}</button>
    </div>
  )
}

export function TalkView(p: { job: EngJob; ready: Ready; ctx: Ctx; busy: boolean; pending: string | null; end?: Ref<HTMLDivElement>; on: Actions }) {
  const { job, on } = p
  const s = screenOf(job, p.ready, p.ctx)
  const last = job.talk.at(-1)
  const said = p.pending !== null && !(last?.who === 'you' && last.text === p.pending) ? [...job.talk, { who: 'you' as const, text: p.pending }] : job.talk
  const lost = p.pending === null && last?.who === 'you' ? last.text : null
  const made = job.status === 'design' || job.status === 'done'
  return (
    <div class="eng">
      <Head job={job} sub="Talking it through" talkKey="Back to steps" onBack={on.back} onTalk={() => on.talk(false)} />
      <p class="muted">{TALK_FIRST}</p>
      <div class="eng-talk">
        <Art job={job} s={s} />
        {said.map((m, i) => <p class={`eng-bubble ${m.who === 'you' ? 'you' : 'them'}`} key={i}>{m.text}</p>)}
        {p.pending !== null && <p class="eng-bubble them" role="status"><span class="led blink" aria-hidden="true" /> Thinking…</p>}
        {lost !== null && (
          <div class="eng-lost">
            <p class="eng-bubble them" role="alert">{LOST}</p>
            <button type="button" class="key-sm" disabled={p.busy} onClick={() => void on.talkSay(job, lost, false, true)}>Try again</button>
          </div>
        )}
        {job.agreed && (
          <section class="card eng-agreed">
            <p>{job.agreed}</p>
            <button type="button" class="key go" disabled={p.busy} onClick={() => void on.run(job.id, 'use')}>{made ? 'Use this and design again' : 'Use this'}</button>
          </section>
        )}
      </div>
      <SayBox hint={made ? 'Say what to change' : `Message ${botName()}`} send="Send" busy={p.busy || p.pending !== null} onSend={(t, spoke) => on.talkSay(job, t, spoke)} />
      <div class="eng-end" ref={p.end} />
    </div>
  )
}

export function AnswersBody(p: { job: EngJob; save: string; note: string | null; editing: number | null; busy: boolean; on: Actions }) {
  const open = ['question', 'choose', 'design', 'done'].includes(p.job.status)
  return (
    <>
      {p.note && <p class="muted">{p.note}</p>}
      {p.job.answers.map((a, i) => (
        <div class="eng-answer" key={i}>
          {open
            ? <button type="button" class="eng-option" onClick={() => p.on.editing(p.editing === i ? null : i)}><span><span class="muted">{a.ask}</span>{a.answer}</span><span aria-hidden="true">›</span></button>
            : <p><span class="muted">{a.ask}</span>{a.answer}</p>}
          {open && p.editing === i && <SayBox hint={a.ask} send={p.save} busy={p.busy} onSend={async (t) => {
            const ok = await p.on.run(p.job.id, `answers/${i}`, { text: t })
            if (ok) p.job.status === 'question' ? p.on.editing(null) : p.on.answers(false) // later on it starts new work: show that
            return ok
          }} />}
        </div>
      ))}
    </>
  )
}

export function EngineerCard() {
  const [ready, setReady] = useState<Ready | null>(null)
  const [jobs, setJobs] = useState<EngJob[] | null>(null)
  const [open, setOpen] = useState<number | null>(null)
  const [talk, setTalk] = useState(false)
  const [answers, setAnswers] = useState(false)
  const [editing, setEditing] = useState<number | null>(null)
  const [changing, setChanging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState('')
  const [err, setErr] = useState('')
  const [photo, setPhoto] = useState<string | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const [stopAsk, setStopAsk] = useState<number | null>(null)
  const [, tick] = useState(0)
  const touched = useRef(Date.now())
  const audio = useRef<HTMLAudioElement | null>(null)
  const inTalk = useRef(false)
  const alive = useRef(true)

  const why = (e: unknown, plain: string) => e instanceof ApiError && e.status === 403 ? NOT_OWNER : plain
  const hush = () => { if (audio.current) { audio.current.pause(); URL.revokeObjectURL(audio.current.src) } audio.current = null }
  const put = (job: EngJob | null) => { if (job) setJobs((cur) => !cur ? cur : cur.some((c) => c.id === job.id) ? cur.map((c) => c.id === job.id ? mergeJob(c, job) : c) : [job, ...cur]) }
  const loadReady = () => api.engReady().then(setReady).catch((e) => setFailed((f) => f || why(e, NOT_LOADED)))
  const loadList = () => api.engList().then((r) => { setJobs((cur) => mergeList(cur ?? [], r.jobs)); return r.jobs })
  const load = () => {
    setFailed('')
    void loadReady()
    loadList().then((all) => {
      const id = asked ?? waitingJob(all, Date.now())?.id ?? null
      asked = null
      if (id === null) return
      if (all.some((j) => j.id === id)) return setOpen(id)
      // An older one than the list holds: a notice link still opens it.
      return api.engJob(id, true).then((j) => { put(j); setOpen(id) }, () => {})
    }).catch((e) => setFailed(why(e, NOT_LOADED)))
  }
  useEffect(() => {
    alive.current = true
    load()
    return () => { alive.current = false; inTalk.current = false; hush() }
  }, [])

  const job = jobs?.find((j) => j.id === open) ?? null

  // He is looking only when he did something on the page in the last 15 s.
  useEffect(() => {
    const touch = () => { touched.current = Date.now() }
    touch()
    const events = ['pointerdown', 'keydown', 'scroll', 'input'] as const
    for (const e of events) window.addEventListener(e, touch, { capture: true, passive: true })
    return () => { for (const e of events) window.removeEventListener(e, touch, { capture: true }) }
  }, [open])

  // The open job (or the list) is read again; a failed refresh keeps what is on screen.
  const working = job ? atWork(job.status) : !!jobs?.some((j) => atWork(j.status))
  useEffect(() => {
    const t = setInterval(() => {
      if (document.hidden) return
      tick((n) => n + 1)
      if (open === null) void loadList().catch(() => {})
      else void api.engJob(open, Date.now() - touched.current < TOUCH_MS).then(put).catch(() => {})
    }, working ? POLL_WORK_MS : POLL_REST_MS)
    return () => clearInterval(t)
  }, [open, working])

  // The setup rows go away by themselves.
  const slicerUnknown = !!ready?.printEngineer && ready.slicer === null // without Print Engineer the check cannot know
  const missing = !!ready && (ready.slicer === false || ready.lock === false || !ready.printEngineer || !ready.ai)
  useEffect(() => {
    if (!slicerUnknown && !missing) return
    const t = setInterval(() => { if (!document.hidden) void loadReady() }, slicerUnknown ? POLL_WORK_MS : POLL_REST_MS)
    return () => clearInterval(t)
  }, [slicerUnknown, missing])

  useEffect(() => {
    if (stopAsk === null) return
    const t = setTimeout(() => setStopAsk(null), STOP_ASK_MS)
    return () => clearTimeout(t)
  }, [stopAsk])

  // The newest message, and what was agreed, are always in view.
  const talkEnd = useRef<HTMLDivElement>(null)
  const said = talk && job ? `${job.talk.length} ${job.agreed ?? ''} ${pending ?? ''}` : null
  useEffect(() => { if (said !== null && (job?.talk.length || pending)) talkEnd.current?.scrollIntoView({ block: 'end' }) }, [said])

  const go = (id: number | null) => { hush(); inTalk.current = false; setOpen(id); setTalk(false); setAnswers(false); setEditing(null); setChanging(false); setErr(''); setStopAsk(null); window.scrollTo(0, 0) }

  const run: Actions['run'] = async (id, name, body) => {
    setBusy(true); setErr('')
    try {
      // What this screen showed: the Hub refuses a tap that was meant for an earlier question or step.
      const on = jobs?.find((j) => j.id === id)
      const seen = on && { statusAt: on.statusAt, asking: on.asking, ...(name === 'use' ? { agreed: on.agreed } : {}) }
      const r = await api.engPost(`/${id}/${name}`, { ...body, seen })
      put(r.job)
      if (r.tell) setErr(r.reply)
      if (r.job) { setChanging(false); if (name === 'use') { hush(); inTalk.current = false; setTalk(false) } }
      return true
    } catch (e) {
      setErr(why(e, e instanceof ApiError && e.detail ? e.detail : NOT_SENT))
      void api.engJob(id, true).then(put).catch(() => {})
      return false
    } finally { setBusy(false) }
  }

  const talkSay: Actions['talkSay'] = async (j, text, spoke, again) => {
    setPending(text); setErr('')
    try {
      const r = await api.engPost(`/${j.id}/talk`, again ? { text, again: true } : { text })
      put(r.job)
      // Read aloud only what answers his voice, and only while he is still in the talk.
      if (spoke && r.reply && inTalk.current) void api.speak(text, r.reply, true).then((blob) => {
        if (!blob || !inTalk.current || !alive.current) return
        hush()
        audio.current = new Audio(URL.createObjectURL(blob))
        void audio.current.play().catch(() => {})
      }).catch(() => {})
      return true
    } catch (e) {
      const lost = e instanceof ApiError && e.status === 502 // the talk view shows the lost line itself
      if (!lost) setErr(why(e, e instanceof ApiError && e.detail ? e.detail : NOT_SENT))
      await api.engJob(j.id, true).then(put).catch(() => {})
      return lost
    } finally { setPending(null) }
  }

  const on: Actions = {
    open: go,
    back: () => { go(null); void loadList().catch(() => {}) },
    talk: (v) => { hush(); inTalk.current = v; setTalk(v); setErr('') },
    run,
    say: (j, text) => run(j.id, routeFor(j.status), { text }),
    talkSay,
    start: async (text, jpeg) => {
      setBusy(true); setErr('')
      try {
        const r = await api.engPost('', { ...(text ? { text } : {}), ...(jpeg ? { jpeg } : {}) })
        put(r.job)
        setPhoto(null)
        if (r.job) go(r.job.id)
        return true
      } catch (e) {
        setErr(why(e, e instanceof ApiError && e.detail ? e.detail : NOT_SENT))
        return false
      } finally { setBusy(false) }
    },
    stop: (id) => { if (stopAsk !== id) return setStopAsk(id); setStopAsk(null); void run(id, 'stop') },
    answers: (v) => { setAnswers(v); setEditing(null) },
    editing: setEditing,
    change: () => setChanging(true),
  }

  if (!jobs || (open !== null && !ready)) return <Loading failed={failed} retry={load} />
  const ctx = ctxNow()
  const s = job && ready ? screenOf(job, ready, ctx) : null
  let body: VNode
  if (!job || !ready) {
    body = <ListView jobs={jobs} ready={ready} busy={busy} photo={photo} stopAsk={stopAsk} on={on}
      pickPhoto={(f) => void shrink(f).then(setPhoto).catch(() => setErr("I couldn't read that photo. Try another."))} dropPhoto={() => setPhoto(null)} />
  } else if (talk && s!.talk) {
    body = <TalkView job={job} ready={ready} ctx={ctx} busy={busy} pending={pending} end={talkEnd} on={on} />
  } else {
    body = <JobView job={job} ready={ready} ctx={ctx} busy={busy} stopAsk={stopAsk} changing={changing} on={on} />
  }
  return (
    <>
      {err && <p class="notice err" role="alert">{err}</p>}
      {body}
      {answers && job && s && !!job.answers.length && (
        <Sheet title="Your answers" onClose={() => on.answers(false)}>
          <AnswersBody job={job} save={s.save} note={s.answersNote} editing={editing} busy={busy} on={on} />
          {err && <p class="notice err" role="alert">{err}</p>}
        </Sheet>
      )}
    </>
  )
}

export function Loading(p: { failed: string; retry: () => void }) {
  if (!p.failed) return <p class="muted" role="status">Opening your designs…</p>
  return (
    <div class="eng">
      <p class="notice" role="alert">{p.failed}</p>
      <button type="button" class="key" onClick={p.retry}>Retry</button>
    </div>
  )
}
