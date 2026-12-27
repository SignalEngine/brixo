import { useEffect, useRef, useState } from 'preact/hooks'
import { api, ApiError } from '../api'
import type { EngJob, Status } from '../engineerView'
import { Viewer3D } from './Viewer3D'

// The docked face's Engineer card. Hub sends only the job's number; this reads the job itself and never says it was looked at.
const POLL_MS = 3000, AFTER_TALK_MS = 30_000, DONE_MS = 300_000
const fileUrl = (id: number, what: string, query = '') => `/api/part-jobs/${id}/file/${what}${query}`

// ms until the card closes itself; null = it stays. A card left up would block the next call.
export function closeAfter(status: Status | null, talking: boolean): number | null {
  if (status === 'working' || status === 'finishing' || status === 'stopped' || status === 'laptop') return 0
  if (status === 'thinking' || status === 'picturing') return talking ? null : 0
  return talking ? null : status === 'done' ? DONE_MS : AFTER_TALK_MS
}

const Dots = () => <span class="desk-card-dots" aria-hidden="true"><i /><i /><i /></span>

// error: the HTTP status of the last failed read, 0 when nothing answered.
export function EngineerBody(p: { job: EngJob | null; error: number | null; fileName: string | null; canSave: boolean; saved: boolean; onSave: () => void }) {
  const j = p.job
  if (p.error === 403) return <section class="card desk-eng"><p>Only the owner's phone can see this.</p></section>
  if (!j) return (
    <section class="card desk-eng">
      {p.error === null ? <Dots /> : <><h3 class="eng-title">Couldn't open Engineer</h3><p>Check that your Hub is on.</p></>}
    </section>
  )
    const ask = j.questions[j.asking]?.ask
  return (
    <section class="card desk-eng" aria-label="Engineer">
      <h3 class="eng-title">{j.title}</h3>
      {j.say && <p class="desk-eng-say">{j.say}</p>}
      {j.status === 'question' && ask && <p class="desk-eng-ask">{ask}</p>}
      {(j.status === 'thinking' || j.status === 'picturing') && <><p>{j.status === 'thinking' ? 'Thinking of a question…' : 'Drawing my idea…'}</p><Dots /></>}
      {j.status === 'choose' && (j.picture ? <figure class="eng-art"><img src={fileUrl(j.id, 'idea', `?r=${j.rev}`)} alt="The idea" /></figure> : j.agreed && <p>{j.agreed}</p>)}
      {(j.status === 'design' || j.status === 'done') && <Viewer3D spin url={fileUrl(j.id, 'model', `?r=${j.files.join('|').length}-${encodeURIComponent(j.statusAt)}`)} picture={fileUrl(j.id, 'look', `?r=${j.rev}`)} label={`3D view of ${j.title}`} />}
      {j.status === 'design' && <p>Say yes to make the print file, or tell me what to change.</p>}
      {j.status === 'failed' && <><p class="eng-warn" role="alert">I got stuck</p>{j.problem && <p>{j.problem}</p>}<p class="muted">Say "Brixo, carry on" to try again.</p></>}
      {j.status === 'done' && (
        <>
          {p.saved ? <><p role="status">Saved in Downloads. Open it in your slicer app.</p>{p.fileName && <p class="muted">{p.fileName}</p>}</>
            // one button saves one file: a job with more has to go through the Engineer page
            : p.canSave && j.files.length === 1 ? <>
              <a class="key go" href={fileUrl(j.id, 'print', '?n=0')} download onClick={p.onSave}>Save print file</a>
              <p>Print file ready. {p.fileName ?? 'It'} goes to Downloads: open it in your slicer app to print it.</p>
            </> : <p>{j.files.length > 1 ? 'Print files ready. Open the Engineer page on your phone to save them.' : 'Print file ready. Open the Engineer page on your phone to save it.'}</p>}
        </>
      )}
    </section>
  )
}

// at: when the card was last sent. The same job keeps its card on screen, so a new `at` only reads the job again.
export function DeskEngineer(p: { job: number; at?: number; talking: boolean; onClose: () => void; onStatus: (s: Status) => void }) {
  const [job, setJob] = useState<EngJob | null>(null)
  const [error, setError] = useState<number | null>(null)
  const [fileName, setFileName] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [touched, setTouched] = useState(0)
  const lastStatus = useRef<Status | null>(null), lastSaved = useRef(false) // read when the card goes
  lastStatus.current = job?.status ?? null
  const tell = (how: 'saved' | 'unsaved') => void fetch(`/api/part-jobs/${p.job}/${how}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {}) // Hub away: its own tick sends the notice

  useEffect(() => {
    let off = false, timer: ReturnType<typeof setTimeout> | undefined
    const read = async () => {
      try {
        const j = await api.engJob(p.job, false)
        if (!off) { setJob(j); setError(null) }
      } catch (e) {
        const status = e instanceof ApiError ? e.status : 0
        if (!off) setError(status)
        if (status === 403 || status === 404) return
      }
      if (!off) timer = setTimeout(() => void read(), POLL_MS)
    }
    void read()
    return () => { off = true; clearTimeout(timer) }
  }, [p.job, p.at])
  useEffect(() => () => { if (lastStatus.current === 'done' && !lastSaved.current) tell('unsaved') }, [])
  useEffect(() => { if (job) p.onStatus(job.status) }, [job?.status])
  useEffect(() => { lastSaved.current = false; setSaved(false); setFileName(null) }, [job?.statusAt]) // a new print file is not saved yet
  // the saved file's name, as the phone gets it: asked of the file itself
  useEffect(() => {
    if (job?.status !== 'done' || job.files.length !== 1) return
    fetch(fileUrl(p.job, 'print', '?n=0'), { method: 'HEAD' }).then((r) => setFileName(r.ok ? /filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? null : null)).catch(() => {})
  }, [job?.statusAt])
  useEffect(() => {
    const ms = error === 404 ? 0 : closeAfter(job?.status ?? null, p.talking)
    if (ms === null) return
    const t = setTimeout(p.onClose, ms)
    return () => clearTimeout(t)
  }, [job?.status, error === 404, p.talking, touched])

  return (
    <div onPointerDown={() => setTouched((n) => n + 1)}>
      <EngineerBody job={job} error={error} fileName={fileName} saved={saved}
        canSave={typeof window !== 'undefined' && !!window.HubDesk?.canSave?.()}
        onSave={() => { lastSaved.current = true; setSaved(true); tell('saved') }} />
    </div>
  )
}
