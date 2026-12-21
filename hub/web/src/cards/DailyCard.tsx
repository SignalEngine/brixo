import type { ComponentChildren } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { ApiError, api } from '../api'
import { ALL_DONE, EMPTY_DAILIES, WEEKDAYS, dailyCardState, movedPosition, streakText, toggleDay, todayRing } from '../lifeView'
import type { Daily, DailyToday, FunStatus } from '../types'
import { Check } from '../ui/Check'
import { MoreMenu } from '../ui/MoreMenu'
import { Sheet } from '../ui/Sheet'
import { sparkTick } from '../ui/sparks'
import { reactToTask } from '../ui/BrixoFace'

const errText = (e: unknown) => (e instanceof ApiError && e.detail ? e.detail : 'Could not save — try again')

// Everyday tick list. The ⋯ on the heading opens the editor: rename, weekdays, order, remove, add.
function DailiesSheet(p: { onClose: () => void; onChanged: () => void }) {
  const [list, setList] = useState<Daily[] | null>(null)
  const [title, setTitle] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const load = () => api.allDailies().then(setList).catch(() => setErr("Couldn't load your dailies."))
  useEffect(() => { void load() }, [])
  const run = async (job: () => Promise<unknown>) => {
    setErr(null)
    try { await job(); await load(); p.onChanged() } catch (e) { setErr(errText(e)) }
  }
  return (
    <Sheet title="Edit dailies" onClose={p.onClose}>
      {err && <p class="notice err" role="alert">{err}</p>}
      {list?.map((d, i) => (
        <div class="field daily-edit" key={`${d.id}:${d.title}`}>
          <input type="text" value={d.title} aria-label={`Name of daily ${i + 1}`} autocomplete="off"
            onBlur={(e) => { const t = e.currentTarget.value.trim(); if (t && t !== d.title) void run(() => api.editDaily(d.id, { title: t })) }} />
          <div class="chips" role="group" aria-label={`Days for ${d.title}`}>
            {WEEKDAYS.map((w) => (
              <button key={w.id} type="button" class="chipbtn" aria-pressed={d.days.includes(w.id)} aria-label={w.label}
                onClick={() => void run(() => api.editDaily(d.id, { days: toggleDay(d.days, w.id) }))}>{w.letter}</button>
            ))}
          </div>
          <div class="sheet-actions">
            <button class="key" type="button" aria-label={`Move ${d.title} up`} disabled={movedPosition(i, -1, list.length) === null} onClick={() => void run(() => api.editDaily(d.id, { position: i - 1 }))}>Up</button>
            <button class="key" type="button" aria-label={`Move ${d.title} down`} disabled={movedPosition(i, 1, list.length) === null} onClick={() => void run(() => api.editDaily(d.id, { position: i + 1 }))}>Down</button>
            <button class="textbtn danger" type="button" aria-label={`Remove ${d.title}`} onClick={() => void run(() => api.removeDaily(d.id))}>Remove</button>
          </div>
        </div>
      ))}
      <form class="exact" onSubmit={(e) => { e.preventDefault(); const t = title.trim(); if (t) void run(async () => { await api.addDaily(t); setTitle('') }) }}>
        <label class="field"><span>Add a daily</span><input type="text" value={title} autocomplete="off" onInput={(e) => setTitle(e.currentTarget.value)} /></label>
        <button class="key go" type="submit" disabled={!title.trim()}>Add</button>
      </form>
    </Sheet>
  )
}

const ring = (r: number, part: number, color: string) => {
  const c = 2 * Math.PI * r
  return (
    <>
      <circle r={r} cx="50" cy="50" fill="none" stroke="var(--track)" stroke-width="12" />
      {part > 0 && <circle r={r} cx="50" cy="50" fill="none" stroke={color} stroke-width="12" stroke-linecap="round" stroke-dasharray={`${c * part} ${c}`} transform="rotate(-90 50 50)" />}
    </>
  )
}

// Two rings: dailies done (outer) and Fun used (inner, only with a Fun allowance). The numbers sit beside it in text.
function RingCard(p: { dailies: DailyToday[]; fun?: FunStatus }) {
  const r = todayRing(p.dailies, p.fun)
  return (
    <section class="card ringrow" aria-label="Today at a glance">
      <svg class="todayring" width="96" height="96" viewBox="0 0 100 100" aria-hidden="true">
        {ring(40, r.dailyPart, 'var(--own)')}
        {r.funPart !== null && ring(24, r.funPart, 'var(--work)')}
      </svg>
      <div>
        <b class="ringnum">{r.done} of {r.total}</b> dailies
        {r.funText && <><br /><span class="muted">{r.funText}</span></>}
        {r.streak && <><br /><span class="muted">{r.streak.title} {streakText(r.streak.days)}</span></>}
      </div>
    </section>
  )
}

// The tick list itself. The app passes its ⋯ menu and edit sheet; the desk card passes neither.
export function DailyList(p: { dailies: DailyToday[]; allDone: boolean; err: string | null; onTick: (d: DailyToday, el: HTMLElement) => void; menu?: ComponentChildren; children?: ComponentChildren }) {
  return (
    <div class="list">
      <div class="heading"><h3>Daily</h3>{p.menu}</div>
      {p.allDone && <p class="sentence">{ALL_DONE}</p>}
      {p.dailies.map((d) => (
        // The whole row ticks (the box alone was hard to hit); the box keeps its own click and the keyboard focus.
        <div class={`row tap daily ${d.done ? 'done' : ''}`} key={d.id}
          onClick={(e) => { if (!(e.target as Element).closest('.chkwrap')) p.onTick(d, e.currentTarget.querySelector('.chk') as HTMLElement) }}>
          <div class="grow"><span>{d.title}</span></div>
          <Check checked={d.done} label={`Mark done: ${d.title}`} onToggle={(el) => p.onTick(d, el)} />
        </div>
      ))}
      {p.err && <p class="notice err" role="alert">{p.err}</p>}
      {p.children}
    </div>
  )
}

export function DailyCard(p: { dailies: DailyToday[]; total: number; fun?: FunStatus; reload: () => Promise<void> }) {
  const [editing, setEditing] = useState(false)
  // A tick shows at once (2026-11-10: it waited for save + reload, and other taps meanwhile were dropped). Each daily saves on its own.
  const [shown, setShown] = useState<Record<number, boolean>>({})
  const [err, setErr] = useState<string | null>(null)
  const dailies = p.dailies.map((d) => (d.id in shown ? { ...d, done: shown[d.id] } : d))
  const state = dailyCardState(dailies, p.total)
  const tick = async (d: DailyToday, el: HTMLElement) => {
    const done = !d.done
    setShown((s) => ({ ...s, [d.id]: done })); setErr(null)
    if (done) { sparkTick(el); reactToTask() }
    try { await api.tickDaily(d.id); await p.reload() } catch { setErr('Could not save that tick') }
    setShown((s) => { const { [d.id]: _, ...rest } = s; return rest })
  }
  const sheet = editing && <DailiesSheet onClose={() => setEditing(false)} onChanged={() => void p.reload()} />
  if (state.kind === 'hidden') return <>{sheet}</>
  if (state.kind === 'empty') {
    return (
      <div class="list">
        <h3>Daily</h3>
        <p class="muted">{EMPTY_DAILIES}</p>
        <button class="key" type="button" onClick={() => setEditing(true)}>Add dailies</button>
        {sheet}
      </div>
    )
  }
  return (
    <>
      <RingCard dailies={dailies} fun={p.fun} />
      <DailyList dailies={dailies} allDone={state.allDone} err={err} onTick={(d, el) => void tick(d, el)} menu={<MoreMenu name="dailies" actions={[{ label: 'Edit dailies', run: () => setEditing(true) }]} />}>
        {sheet}
      </DailyList>
    </>
  )
}
