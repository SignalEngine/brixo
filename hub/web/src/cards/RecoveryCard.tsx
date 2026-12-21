import { useState } from 'preact/hooks'
import { ApiError, api } from '../api'
import { napLine } from '../healthWords'
import { FOOTER, HOW_TO_FIX, WAITING, baselineNote, isWaiting, napKeyVisible, stressLine } from '../recoveryView'
import { HOURS_NOTE, bodyRows, hm, regularityLines, stageRows } from '../sleepView'
import type { Scrub } from '../sleepView'
import { ExplainRow, HeartLine, NightBars, SleepTimeline, StageRows } from './SleepCharts'
import type { NightSummary, Today } from '../types'
import { Key } from '../ui/Key'
import { Sheet } from '../ui/Sheet'

export const NO_NIGHT = 'No night in yet. It shows here after the watch syncs.'

// The top of the card: how long he slept, the nap and the day shape. Also the desk's sleep card.
export function NightHead(p: { night: NightSummary; napMin?: number; dayShape?: string | null }) {
  const n = p.night
  return (
    <>
      <h3>Last night</h3>
      <p class="big">{hm(n.asleep_min)}</p>
      <p class="sentence">{`asleep · ${n.bed} to ${n.wake}`}</p>
      {!!p.napMin && <p class="sentence">{napLine(n.asleep_min, p.napMin)}</p>}
      <p class="notice">{HOURS_NOTE}</p>
      {p.dayShape && <p class="sentence">{p.dayShape}</p>}
    </>
  )
}

export function RecoveryCard(p: { today: Today; reload: () => Promise<void>; desk?: boolean }) {
  const [fix, setFix] = useState(false)
  const [booked, setBooked] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null) // one explanation open at a time
  const [scrub, setScrub] = useState<Scrub | null>(null)
  const n = p.today.night ?? null
  if (!n) {
    return (
      <section class="card recovery" aria-label="Last night">
        <h3>Last night</h3>
        <p class="notice">{isWaiting(p.today.healthStatus) ? WAITING : NO_NIGHT}</p>
        {!p.desk && <button class="textbtn" type="button" onClick={() => setFix(true)}>Fix watch sync</button>}
        {fix && (
          <Sheet title="Fix watch sync" onClose={() => setFix(false)}>
            {HOW_TO_FIX.map((s) => <p key={s}>{s}</p>)}
          </Sheet>
        )}
      </section>
    )
  }
  const d = p.today.nightDetail ?? null
  const stages = stageRows(n)
  const body = bodyRows(n)
  const toggle = (id: string) => setOpen(open === id ? null : id)
  const note = baselineNote(n)
  const stress = stressLine(p.today.stress)
  const book = async () => {
    try { await api.bookNap(); setBooked(true); setErr(null); await p.reload() } catch (e) { setErr(e instanceof ApiError && e.status !== 400 ? e.detail ?? 'Could not book the nap' : 'Too late for a nap today') }
  }
  return (
    <section class="card recovery" aria-label="Last night">
      <NightHead night={n} napMin={p.today.napMin} dayShape={p.today.dayShape} />
      {d && stages && (
        <>
          {!p.desk && <p class="scrubread" aria-live="off">{scrub ? scrub.text : 'Touch the chart to read the night.'}</p>}
          <SleepTimeline d={d} scrub={scrub} onScrub={setScrub} />
        </>
      )}
      {stages && <StageRows still={p.desk} rows={stages} open={open} onToggle={toggle} />}
      {d && d.hr.length > 0 && (
        <>
          <h4>Heart rate overnight</h4>
          {!stages && !p.desk && <p class="scrubread" aria-live="off">{scrub ? scrub.text : 'Touch the chart to read the night.'}</p>}
          <HeartLine d={d} scrub={scrub} onScrub={setScrub} />
        </>
      )}
      {body.length > 0 && (
        <div class="xrows">
          {body.map((r) => (
            <ExplainRow still={p.desk} key={r.key} id={r.key} open={open === r.key} onToggle={() => toggle(r.key)} text={r.text}
              head={<span class="xline"><span class="xname">{r.label}<small class="xhint">{r.hint}</small></span><span class="xval">{`${r.value}${r.usual ? ` · ${r.usual}` : ''}`}</span></span>} />
          ))}
        </div>
      )}
      {d && d.history.length > 0 && (
        <>
          <h4>Last 14 nights</h4>
          <NightBars d={d} />
        </>
      )}
      {regularityLines(p.today.sleepRegularity).map((l) => <p class="sentence" key={l}>{l}</p>)}
      {note && <p class="notice">{note}</p>}
      {n.flags.length > 0 && (
        <ul class="flags">{n.flags.map((f) => <li class="row hot" key={f}>{f}</li>)}</ul>
      )}
      {booked ? <p class="notice">Nap reminder set for 13:30.</p> : !p.desk && !p.today.napMin && napKeyVisible(n, Date.now()) && <Key onClick={book}>Book a nap</Key>}
      {err && <p class="notice" role="status">{err}</p>}
      <p class="notice">{FOOTER}</p>
      {stress && <p class="notice">{stress}</p>}
    </section>
  )
}
