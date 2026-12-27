import { useEffect, useRef, useState } from 'preact/hooks'
import { api } from '../api'
import { DailyList } from '../cards/DailyCard'
import { HeaterCard } from '../cards/HeaterCard'
import { HistoryPage } from '../cards/HistoryPage'
import { HooverView } from '../cards/HooverCard'
import { sleepLength, type HealthRow } from '../healthWords'
import { Chart, FoodHero, WAIST_HINT, WEIGH_HINT, fibreLine, waistChart, weekLine, weightChart } from '../cards/LifeRings'
import { EditSheet } from '../cards/EditSheet'
import { Meals } from '../cards/Meals'
import { couldntOpen } from './lines'
import type { EditTarget } from '../screen'
import type { LogEntry, Today } from '../types'
import { LightsCard } from '../cards/LightsCard'
import { NO_NIGHT, NightHead, RecoveryCard } from '../cards/RecoveryCard'
import { ShoppingView } from '../cards/ShoppingCard'
import { SpaCard } from '../cards/SpaCard'
import { SpotifyCard } from '../cards/SpotifyCard'
import { TaskList } from '../cards/TaskList'
import { WaterView } from '../cards/WaterCard'
import { BooksCard } from '../cards/BooksCard'
import { DeskEngineer } from '../cards/DeskEngineer'
import type { Status } from '../engineerView'
import { LaneBars } from '../cards/LaneBars'
import { MailCard } from '../cards/MailCard'
import { Upcoming } from '../cards/Upcoming'
import { focusBlock } from '../fun'
import { Clock } from '../Work'
import { EMPTY_DAILIES, dailyCardState } from '../lifeView'
import { WAITING, isWaiting } from '../recoveryView'
import type { DailyToday, HooverState } from '../types'
import type { Card } from './faceState'

const noop = () => {}
const TAPPABLE = new Set(['reading', 'health', 'water', 'engineer'])
const NO_ITEMS: never[] = [] // one array: Upcoming reads the month again when it changes
const W = 400 // the app components are laid out at this width, then scaled to the frame: no restyle, scale only
const WIDE = 720 // the Health card's two columns on a wide screen

// Health, under the server rows: the phone's own charts and meals, from the phone's own endpoint.
function HealthMore(p: { onTouch: () => void }) {
  const [t, setT] = useState<Today | null>(null)
  const [bad, setBad] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [editing, setEditing] = useState<EditTarget | null>(null)
  const load = () => api.today('life').then((x) => { setT(x); setBad(false) }).catch(() => setBad(true))
  useEffect(() => { void load() }, [])
  if (!t) return bad ? <p class="notice err" role="alert">{couldntOpen('Health')}</p> : null
  const weight = t.fuelWeek ? weightChart(t.fuelWeek.weights, t.fuelWeek.trend) : null
  const waist = t.body ? waistChart(t.body.waist) : null
  const fibre = t.body ? fibreLine(t.body.fibre) : null
  const week = t.fuelWeek ? weekLine(t.fuelWeek) : null
  const remove = (l: LogEntry) => { p.onTouch(); setErr(null); api.removeLog(l.id).catch(() => setErr('Could not remove that — try again')).then(load) }
  return (
    <div class="desk-health-more">
      {t.fuelWeek && (weight ? <Chart c={weight} /> : <p class="food-sub">{WEIGH_HINT}</p>)}
      {t.body && (waist ? <Chart c={waist} /> : <p class="food-sub">{WAIST_HINT}</p>)}
      {fibre && <p class="food-sub">{fibre}</p>}
      {week && <p class="food-sub">{week}</p>}
      {err && <p class="notice err" role="alert">{err}</p>}
      <Meals meals={t.logs.filter((l) => l.kind === 'meal')} kcal={t.kcalToday} onRemove={remove} onEdit={(l) => setEditing({ kind: 'log', log: l })} />
      {editing && <EditSheet portal target={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load() }} />}
    </div>
  )
}

// An app card: the Hub app's own component for this card, drawn from the data Hub sent, or fetching for itself (Music, Heaters, History). Taps: the daily rows, the tasks tabs, water's +Glass, and the Music and Heaters controls.
export function AppCard(p: { card: Card; at?: number; leaving?: boolean; talking?: boolean; onClose: () => void; onTouch: () => void; onStatus?: (s: Status) => void }) {
  const { card } = p, data = card.data ?? {}
  const fit = useRef<HTMLDivElement>(null)
  const wide = card.app === 'health' && typeof window !== 'undefined' && (window.innerWidth > window.innerHeight ? window.innerWidth / 2 : window.innerWidth) > 1.6 * window.innerHeight // two columns only when the card's frame is wide: sideways it is the right half
  const w = wide ? WIDE : W
  const [transform, setTransform] = useState(() => `scale(${((typeof window === 'undefined' ? W : window.innerWidth || W) * 0.92) / w})`)
  const [cut, setCut] = useState(false) // too tall even at the smallest fit (a short sideways screen): it scrolls too, never cut off
  const controls = card.app === 'music' || card.app === 'heaters' || card.app === 'reminders'
  const page = card.app === 'tasks' || controls || card.app === 'history' || card.app === 'reading' || card.app === 'health' || card.app === 'mail' || card.app === 'work' || card.app === 'engineer' || (card.app === 'sleep' && !!data.today) // a Hub page: its height is not known when it opens
  const scrolls = page || cut // a page is fitted to the width and scrolls; zoom (not a transform) so the scroll height is the drawn height
  const [zoom, setZoom] = useState(((typeof window === 'undefined' ? W : window.innerWidth || W) * 0.92) / W)
  useEffect(() => {
    const refit = () => {
      const el = fit.current, frame = el?.parentElement
      if (!el || !frame) return
      const availW = frame.clientWidth * 0.92, availH = frame.clientHeight * 0.92, kw = availW / w
      if (page) { setZoom(Math.min(kw, availH / (card.app === 'engineer' ? 345 : 240))); return } // at least ~240 app px of height in view (Engineer: its whole card, 345): the tabs and four rows on a short landscape frame
      const fits = availH / el.scrollHeight
      if (fits < 0.55 * kw) { setZoom(0.55 * kw); setCut(true); return } // shrink a tall card to fit, to 55% of the width fit at most; past that it scrolls at that size
      const k = Math.min(kw, fits)
      setTransform(`translateX(${(availW - w * k) / 2}px) scale(${k})`)
    }
    refit()
    if (typeof window === 'undefined') return
    window.addEventListener('resize', refit) // turning the phone moves the card between full width and the right half: fit it again
    return () => window.removeEventListener('resize', refit)
  }, [p.card])
  // The checklist: a row tap toggles, as in the app (the same endpoint). The row changes at once; a failed save puts it back. No sparks on the desk.
  // The tasks card: undone first as it opens, then no row moves while it is up (a tick only changes its mark).
  const [rows, setRows] = useState<DailyToday[]>(() => card.app === 'tasks' ? [...(data.dailies ?? [])].sort((a: DailyToday, b: DailyToday) => Number(a.done) - Number(b.done)) : data.dailies ?? [])
  const [err, setErr] = useState<string | null>(null)
  // Tasks: Morning (the dailies) first while any is left, else Work.
  const [tab, setTab] = useState<'morning' | 'work'>(() => (data.dailies ?? []).some((d: DailyToday) => !d.done) || !(data.tasks ?? []).length ? 'morning' : 'work')
  const setDone = (id: number, done: boolean) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, done } : r)))
  const tick = async (d: DailyToday) => {
    p.onTouch(); setErr(null)
    setDone(d.id, !d.done)
    try { setDone(d.id, (await api.tickDaily(d.id)).done) } catch { setDone(d.id, d.done); setErr('Could not save that tick') }
  }
  // Water: one +Glass, the app's own write, and Undo last. The card redraws from the answer.
  const [saved, setWater] = useState<typeof data.water>(undefined) // the POST's answer, once there is one
  const water = saved ?? data.water
  const [adding, setAdding] = useState(false)
  const [added, setAdded] = useState<boolean | null>(null) // the line under the key: saved, not saved, or none
  const glass: number = water?.glass ?? 300
  const lastId: number | null = water?.lastId ?? null
  const [undoErr, setUndoErr] = useState(false)
  const undo = async () => {
    if (adding || lastId === null) return
    p.onTouch(); setAdding(true); setUndoErr(false); setAdded(null)
    try { await api.removeLog(lastId); setWater((await api.today('life')).water) } catch { setUndoErr(true) }
    setAdding(false)
  }
  const addGlass = async () => {
    if (adding) return
    p.onTouch(); setAdding(true); setAdded(null)
    try { setWater(await api.waterAdd(glass)); setAdded(true) } catch { setAdded(false) }
    setAdding(false)
  }
  // The hoover: the state is read once more, 5 s after an ok card lands. A failed read leaves the card as it is.
  const [hv, setHv] = useState<HooverState | null>(data.state ?? null)
  useEffect(() => {
    if (card.app !== 'hoover' || card.state !== 'ok') return
    const t = setTimeout(() => { api.hooverState().then(setHv).catch(() => {}) }, 5000)
    return () => clearTimeout(t)
  }, [p.card])

  // A desk sheet draws on the body (Sheet portal), so its taps never reach the card's onClick: a tap on its scrim still restarts the card's hold.
  useEffect(() => {
    if (!TAPPABLE.has(card.app ?? '')) return
    const on = (e: Event) => { if ((e.target as Element).closest?.('.scrim')) p.onTouch() }
    document.addEventListener('pointerdown', on)
    return () => document.removeEventListener('pointerdown', on)
  }, [p.card])

  let body
  switch (card.app) {
    case 'spa': body = data.spa ? <SpaCard spa={data.spa} readOnly /> : <div class="card">No spa reading yet.</div>; break
    case 'kcal': body = <div class="card food"><FoodHero kcal={data.kcal} target={data.target} /></div>; break
    case 'health': {
      const rows = data.rows as HealthRow[], first = rows.filter((r) => r.label === 'Protein' || r.label === 'Steps') // with Food, the left column
      const row = (r: HealthRow) => (
        <div class="desk-health-row" key={r.label}>
          <span class="desk-health-label">{r.label}</span>
          <div class="desk-health-value">
            <p>{r.value}</p>
            {r.frac === undefined ? null : <div class="food-bar" role="img" aria-label={`Protein: ${r.value}`}><i style={{ width: `${Math.min(1, r.frac) * 100}%` }} /></div>}
            {r.sub ? <p class="food-sub">{r.sub}</p> : null}
          </div>
        </div>
      )
      body = (
        <section class="card food desk-health" aria-label="Health" data-wide={wide ? '' : undefined}>
          <h3>Health</h3>
          <div class="desk-health-col">
            <div class="desk-health-row"><span class="desk-health-label">Food</span><div class="desk-health-value"><FoodHero kcal={data.kcal} target={data.target} /></div></div>
            {first.map(row)}
          </div>
          <div class="desk-health-col">{rows.filter((r) => !first.includes(r)).map(row)}</div>
          <HealthMore onTouch={p.onTouch} />
        </section>
      )
      break
    }
    case 'tasks': {
      const tasks = data.tasks ?? [], daily = dailyCardState(rows, data.total ?? 0), left = rows.filter((d) => !d.done).length
      const tabs = [['morning', 'Morning', `${left} left`], ['work', 'Work', tasks.length]] as const
      body = (
        <>
          <div class="desk-tabs"><div class="segc" role="radiogroup" aria-label="Tasks">
            {tabs.map(([id, label, n]) => <button key={id} type="button" role="radio" aria-checked={tab === id} onClick={() => { p.onTouch(); setTab(id) }}>{label} · {n}</button>)}
          </div></div>
          <div class="desk-tab-body" key={tab}>{tab === 'morning'
            ? daily.kind === 'list' ? <DailyList dailies={rows} allDone={daily.allDone} err={err} onTick={tick} /> : <div class="list"><p class="muted">{daily.kind === 'empty' ? EMPTY_DAILIES : 'No morning tasks today'}</p></div>
            : tasks.length ? <TaskList tasks={tasks} grouped doneIds={new Set()} readOnly onToggle={noop} onDrop={noop} onMove={noop} onEdit={noop} /> : <div class="list"><p class="muted">No work tasks</p></div>}</div>
        </>
      )
      break
    }
    case 'hoover': body = <HooverView state={hv} busy={false} failed={card.state === 'error' ? (data.why === 'trial' ? 'trial' : true) : false} press={noop} />; break
    case 'music': body = <div><SpotifyCard desk /><LightsCard desk /></div>; break
    case 'heaters': body = <HeaterCard desk />; break
    case 'history': body = <HistoryPage desk />; break
    case 'reminders': body = <Upcoming side="life" items={NO_ITEMS} onEdit={noop} onDrop={noop} desk />; break
    case 'reading': body = <BooksCard desk />; break
    case 'mail': body = <MailCard side="life" desk />; break
    case 'engineer': body = <DeskEngineer job={Number(data.job)} at={p.at} talking={!!p.talking} onClose={p.onClose} onStatus={(s) => p.onStatus?.(s)} />; break
    case 'work': { // read only; no break state (only the phone app knows when one started), so ended stays null
      const running = focusBlock(data.today.running)
      const clock: any = { today: data.today, running, ended: null, focusMin: data.focusMin, pick: null, onPick: noop, desk: true }
      body = (
        <div>
          <Clock {...clock} />
          <LaneBars lanes={data.today.lanes} targets={data.today.targets}
            live={running ? { lane: running.lane as 'client' | 'own', min: Math.floor((Date.now() - Date.parse(running.startedAt)) / 60_000) } : undefined} />
        </div>
      )
      break
    }
    case 'sleep': body = data.today && data.night ? <RecoveryCard today={data.today} reload={async () => {}} desk /> : (
      <section class="card recovery" aria-label="Last night">
        {data.night ? <NightHead night={data.night} napMin={data.napMin} dayShape={data.dayShape} /> : <><h3>Last night</h3><p class="notice">{data.napMin ? `${sleepLength(data.napMin)} nap` : isWaiting(data.healthStatus) ? WAITING : NO_NIGHT}</p></>}
      </section>
    ); break
    case 'shopping': body = <ShoppingView items={data.items} readOnly />; break
    case 'water': body = (
      <section class="card water" aria-label="Water">
        <WaterView w={water} risen />
        <div class="water-keys"><button class="key key-lead" type="button" disabled={adding} aria-label={`Add ${glass} millilitres`} onClick={() => void addGlass()}>+Glass · {glass} ml</button></div>
        {lastId !== null && <button class="water-undo" type="button" disabled={adding} onClick={() => void undo()}>Undo last</button>}
        {undoErr ? <p class="notice err" role="status">Could not undo that — try again</p> : added === false ? <p class="notice err" role="status">Not saved, tap again</p> : null}
        {saved?.warn ? <p class="notice" role="status">{saved.warn}</p> : null}
      </section>
    ); break
    case 'habits': {
      const state = dailyCardState(rows, data.total)
      body = state.kind === 'list' ? <DailyList dailies={rows} allDone={state.allDone} err={err} onTick={tick} />
        : <div class="list"><h3>Daily</h3><p class="muted">{state.kind === 'empty' ? EMPTY_DAILIES : 'No dailies today'}</p></div>
    }
  }
  return (
    <div class="desk-card desk-app" data-kind="app" data-app={card.app} data-state={card.state} data-scroll={scrolls && card.app !== 'tasks' ? '' : undefined} data-leaving={p.leaving ? '' : undefined} tabIndex={-1}
      onClick={(e) => {
        const at = e.target as Element
        if (at.closest('.row.daily, .desk-tabs, .water-keys')) return
        if (controls && at.closest('button, input, label')) return p.onTouch() // a control keeps the card up and restarts its hold
        if (TAPPABLE.has(card.app ?? '') && at.closest('button, input, label, select, textarea, a, canvas, [role=radio], [role=menuitem]')) return p.onTouch() // same for these cards; sheet taps are on the body (portal), the pointerdown listener restarts the hold
        e.stopPropagation(); p.onClose()
      }}
      onTouchStart={scrolls ? p.onTouch : undefined}>
      <div class="desk-app-fit" ref={fit} style={scrolls ? { zoom, ...(wide ? { width: `${w}px` } : {}) } : { transform, ...(wide ? { width: `${w}px` } : {}) }} inert={card.app !== 'habits' && card.app !== 'water' && !scrolls}>{body}</div>
    </div>
  )
}
