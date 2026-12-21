import { useEffect, useState } from 'preact/hooks'
import { api } from '../api'
import { monthCells, type CalItem } from '../calendar'
import { TAP_FAILED, couldntOpen } from '../desk/lines'
import { dayHhmm, isoDay } from '../time'
import type { ReminderItem } from '../types'
import { MoreMenu } from '../ui/MoreMenu'

const HEADS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const noon = (day: string) => new Date(`${day}T12:00:00Z`)
const dayLabel = (day: string) => noon(day).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })
const monthLabel = (month: string) => noon(`${month}-01`).toLocaleDateString('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' })
const shift = (month: string, n: number) => { const d = noon(`${month}-01`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7) }
const count = (n: number) => `${n} reminder${n === 1 ? '' : 's'}`

// `items` (today's few) only signals "reminders changed": a reload after Edit/Remove/add gives a new array, so the month is fetched again.
// The month holds both sides; each page shows only its own (side), as its today list does.
export function Upcoming(p: { side: 'work' | 'life'; items: ReminderItem[]; onEdit: (r: ReminderItem) => void; onDrop: (r: ReminderItem) => void; desk?: boolean }) {
  const today = isoDay(new Date().toISOString())
  const [month, setMonth] = useState(today.slice(0, 7))
  const [picked, setPicked] = useState(today)
  const [rows, setRows] = useState<CalItem[]>([])
  const [failed, setFailed] = useState(false)
  const [dropped, setDropped] = useState(0) // desk: a Done reads the month again
  const [tapFailed, setTapFailed] = useState(false)
  useEffect(() => {
    let live = true
    api.remindersMonth(month).then((r) => { if (live) { setRows(r); setFailed(false) } }).catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [month, p.items, dropped])
  const done = (id: number) => { setTapFailed(false); api.dropReminder(id).then(() => setDropped((n) => n + 1)).catch(() => setTapFailed(true)) }
  const go = (n: number) => { const m = shift(month, n); setMonth(m); setPicked(m === today.slice(0, 7) ? today : `${m}-01`) }
  const cells = monthCells(month, rows.filter((r) => r.side === p.side), today)
  const list = cells.find((c) => c.day === picked)?.items ?? []
  if (p.desk && failed) return <p class="notice err" role="alert">{couldntOpen('Reminders')}</p>
  return (
    <>
      <div class="cal card" role="group" aria-label="Reminders calendar">
        <div class="cal-head">
          <button type="button" aria-label="Previous month" onClick={() => go(-1)}>‹</button>
          <h3>{monthLabel(month)}</h3>
          <button type="button" aria-label="Next month" onClick={() => go(1)}>›</button>
        </div>
        <div class="cal-grid">
          {HEADS.map((h) => <span key={h} class="cal-wd" aria-hidden="true">{h}</span>)}
          {cells.map((c) => (
            <button type="button" key={c.day} class={`cal-day${c.inMonth ? '' : ' out'}${c.day === today ? ' today' : ''}${c.day === picked ? ' picked' : ''}`}
              aria-label={`${dayLabel(c.day)}, ${count(c.items.length)}`} aria-pressed={c.day === picked} onClick={() => setPicked(c.day)}>
              <span>{+c.day.slice(8)}</span>
              <span class="cal-dots" aria-hidden="true">
                {c.items.slice(0, 3).map((r, i) => <i key={i} class={r.side} />)}
                {c.items.length > 3 && <b>+</b>}
              </span>
            </button>
          ))}
        </div>
        {failed && <p class="notice err" role="alert">Could not load this month.</p>}
      </div>
      <div class="list">
        <h3>{dayLabel(picked)}</h3>
        {tapFailed && <p class="notice err" role="alert">{TAP_FAILED}</p>}
        {!list.length && <p class="notice">Nothing on this day.</p>}
        {list.map((r) => (
          <div class="row up" key={`${r.id}-${r.dueAt}`}>
            <span class="macro">{dayHhmm(r.dueAt)}</span>
            <span class="grow"><span class="clip3">{r.text}</span>{r.repeat && <span class="macro">{r.repeat}</span>}{r.belowWater && <span class="macro">Only if behind on water</span>}</span>
            {!p.desk ? <MoreMenu name={r.text} actions={[{ label: 'Edit', run: () => p.onEdit(r) }, { label: 'Remove', run: () => p.onDrop(r) }]} />
              : r.kind === 'ping' && !r.repeat && Date.parse(r.dueAt) <= Date.now() && <button class="key-sm" type="button" aria-label={`Done: ${r.text}`} onClick={() => done(r.id)}>Done</button>}
          </div>
        ))}
        {p.desk && <p class="notice">To add one, say 'Hey Jarvis, remind me…'</p>}
      </div>
    </>
  )
}
