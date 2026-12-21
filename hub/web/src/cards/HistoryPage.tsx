import type { ComponentChildren } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { api } from '../api'
import { couldntOpen } from '../desk/lines'
import {
  NOTHING, addDays, bookRow, booksHead, canGoForward, changeText, dayKey, dayLabel, focusRow, foodEmpty, foodLine, foodPct, foodTargetText, healthEmpty, healthRows,
  kgText, mealKcal, shiftWeek, weekDays, workEmpty, workHead, type HistoryDay,
} from '../historyView'
import { hhmm, isoDay } from '../time'

function HCard(p: { title: string; head?: string | null; children: ComponentChildren }) {
  return (
    <section class="card hcard" aria-label={p.title}>
      <h3 class="card-title hcard-head"><span>{p.title}</span>{p.head && <span class="hcard-total">{p.head}</span>}</h3>
      {p.children}
    </section>
  )
}
const Empty = () => <p class="muted hcard-empty">{NOTHING}</p>

// One past day as a journal: the same five cards in the same order, whatever the day holds.
export function HistoryPage(p: { desk?: boolean }) {
  const today = isoDay(new Date().toISOString())
  const [end, setEnd] = useState(today)
  const [picked, setPicked] = useState(addDays(today, -1))
  const [data, setData] = useState<HistoryDay | null>(null)
  const [failedDay, setFailedDay] = useState<string | null>(null)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let live = true
    setData(null); setFailedDay(null)
    api.history(picked).then((d) => { if (live) setData(d) }).catch(() => { if (live) setFailedDay(picked) })
    return () => { live = false }
  }, [picked, tries])
  const move = (dir: -1 | 1) => { const n = shiftWeek(end, picked, dir, today); setEnd(n.end); setPicked(n.picked) }
  // only the picked day's answer: the last day's data is still in state for one render after a tap
  const d = data?.day === picked ? data : null
  const failed = failedDay === picked
  const body = (ready: (d: HistoryDay) => ComponentChildren): ComponentChildren =>
    d ? ready(d) : failed ? <p class="muted hcard-empty">Couldn't load this day</p> : <p class="muted hcard-empty">Loading…</p>
  if (p.desk && failed) return <p class="notice">{couldntOpen('History')}</p>
  return (
    <>
      {p.desk ? <h2 class="hweek-title">{dayLabel(picked)}</h2> : <div class="hweek">
        <div class="hweek-nav">
          <button class="key-sm" type="button" aria-label="Previous week" onClick={() => move(-1)}>‹</button>
          <h2 class="hweek-title" aria-live="polite">{dayLabel(picked)}</h2>
          <button class="key-sm" type="button" aria-label="Next week" disabled={!canGoForward(end, today)} onClick={() => move(1)}>›</button>
        </div>
        <div class="hdays" role="group" aria-label="Pick a day">
          {weekDays(end).map((day) => {
            const k = dayKey(day)
            return (
              <button key={day} class="hday" type="button" aria-pressed={day === picked} aria-label={dayLabel(day)} onClick={() => setPicked(day)}>
                <span class="hday-wd">{k.weekday}</span><span class="hday-n">{k.date}</span>
              </button>
            )
          })}
        </div>
        {failed && <button class="key-sm" type="button" onClick={() => setTries(tries + 1)}>Try again</button>}
      </div>}
      <HCard title="Food">{body((h) => foodEmpty(h.food) ? <Empty /> : (
        <>
          <p class="hcard-big">{foodLine(h.food)}</p>
          {foodPct(h.food) !== null && (
            <div class="hbar" role="progressbar" aria-label="Calories against target" aria-valuemin={0} aria-valuemax={100} aria-valuenow={foodPct(h.food)!}>
              <i style={{ width: `${foodPct(h.food)}%` }} />
            </div>
          )}
          {foodTargetText(h.food) && <p class="muted">{foodTargetText(h.food)}</p>}
          {h.food.meals.map((m, i) => (
            <div class="hrow" key={i}><span class="macro">{hhmm(m.at)}</span><span class="hrow-main">{m.name}</span><span class="hrow-val">{mealKcal(m)}</span></div>
          ))}
        </>
      ))}</HCard>
      <HCard title="Weight">{body((h) => h.weight.kg === null ? <Empty /> : (
        <>
          <p class="hcard-big">{kgText(h.weight.kg)}</p>
          {changeText(h.weight.weekChangeKg) && <p class="muted">{changeText(h.weight.weekChangeKg)}</p>}
        </>
      ))}</HCard>
      <HCard title="Health">{body((h) => healthEmpty(h.health) ? <Empty /> : (
        <>{healthRows(h.health).map((r) => <div class="hrow" key={r.label}><span class="hrow-main">{r.label}</span><span class="hrow-val">{r.value}</span></div>)}</>
      ))}</HCard>
      <HCard title="Books" head={d ? booksHead(d.books) : null}>{body((h) => h.books.length === 0 ? <Empty /> : (
        <>{h.books.map((b) => {
          const r = bookRow(b)
          return <div class="hrow" key={b.bookId}><span class="hrow-main">{r.title}</span><span class="hrow-val">{r.detail}{r.chip && <span class="hchip">{r.chip}</span>}</span></div>
        })}</>
      ))}</HCard>
      <HCard title="Work" head={d ? workHead(d.work) : null}>{body((h) => workEmpty(h.work) ? <Empty /> : (
        <>
          <div class="hrow"><span class="hrow-main">Focus blocks</span><span class="hrow-val">{focusRow(h.work)}</span></div>
          {h.work.done.map((t, i) => <div class="hrow" key={i}><span class="hrow-main"><span aria-hidden="true">✓ </span>{t.title}</span></div>)}
        </>
      ))}</HCard>
    </>
  )
}
