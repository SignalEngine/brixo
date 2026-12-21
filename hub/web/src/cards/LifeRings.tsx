import { useState } from 'preact/hooks'
import { api } from '../api'
import { NO_TARGET, burnLine, foodHero, proteinLine } from '../healthWords'
import { shrink } from '../photo'
import type { Alcohol, Body, FuelWeek, KcalTarget, Workout } from '../types'
import { Sheet } from '../ui/Sheet'
import { Ring } from './Ring'

export { foodHero, proteinLine }

const n = new Intl.NumberFormat('en-GB').format // same grouping as the evening note

export function kcalSentence(kcal: number, target: number | null, steps?: { bonus: number; today: number }, protein?: { eaten: number; target: number } | null): string {
  const eaten = Math.round(kcal)
  if (target === null) return NO_TARGET
  const extra = steps && steps.bonus >= 10 ? ` (includes +${n(steps.bonus)} for ${steps.today} steps)` : ''
  const p = protein ? ` · Protein ${protein.eaten}/${protein.target} g` : ''
  if (eaten > target) return `${n(eaten - target)} over today's ${n(target)}${extra}${p}.`
  return `${n(eaten)} kcal so far — ${n(target - eaten)} left of ${n(target)}${extra}${p}.`
}

export const weekLine = (w: FuelWeek): string | null =>
  w.days === 0 || w.avgKcal === null ? null : `Last 7 days: avg ${n(w.avgKcal)} kcal · ${w.avgProtein ?? 0} g protein (${w.days} ${w.days === 1 ? 'day' : 'days'})`

export const WEIGH_HINT = 'Weigh in on 2 mornings to see a chart'

const CW = 320, CH = 120, PAD_X = 8, TOP = 22, BOTTOM = 112
const dayNum = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000
const signed = (x: number) => { const r = Math.round(Math.abs(x) * 10) / 10; return r === 0 ? '0.0' : `${x < 0 ? '−' : '+'}${r.toFixed(1)}` }

// Dots are the morning weigh-ins, the line is the smoothed trend; x is days, so a gap in weighing is a gap on the chart.
export function weightChart(weights: FuelWeek['weights'], trend: FuelWeek['trend'], unit = 'kg', title = 'Morning weight, last 4 weeks') {
  if (weights.length < 2) return null
  const kgs = weights.map((p) => p.kg).concat(trend.map((p) => p.kg))
  const lo = Math.min(...kgs) - 0.5, hi = Math.max(...kgs) + 0.5
  const d0 = dayNum(weights[0].day), span = Math.max(1, dayNum(weights[weights.length - 1].day) - d0)
  const pt = (p: { day: string; kg: number }) => ({ x: PAD_X + ((dayNum(p.day) - d0) / span) * (CW - 2 * PAD_X), y: BOTTOM - ((p.kg - lo) / (hi - lo)) * (BOTTOM - TOP) })
  const first = weights[0].kg, last = weights[weights.length - 1].kg
  const change = trend.length ? trend[trend.length - 1].kg - trend[0].kg : last - first
  const dir = signed(change)
  return {
    width: CW, height: CH,
    dots: weights.map(pt),
    line: trend.map(pt).map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(' '),
    first: first.toFixed(1), last: `${last.toFixed(1)} ${unit}`,
    caption: `${title} · ${dir} ${unit}`,
    aria: `${title.split(',')[0]} from ${first.toFixed(1)} ${unit} to ${last.toFixed(1)} ${unit}, ${dir === '0.0' ? 'no change' : `${change < 0 ? 'down' : 'up'} ${dir.slice(1)} ${unit}`}`,
  }
}

export function Chart(p: { c: NonNullable<ReturnType<typeof weightChart>> }) {
  const { c } = p
  return (
    <figure class="food-weight">
      <svg viewBox={`0 0 ${c.width} ${c.height}`} role="img" aria-label={c.aria}>
        <polyline points={c.line} fill="none" stroke="var(--own)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />
        {c.dots.map((d) => <circle key={d.x} cx={d.x} cy={d.y} r="3" fill="var(--muted)" />)}
        <text x="0" y="12" class="food-weight-label">{c.first}</text>
        <text x={c.width} y="12" text-anchor="end" class="food-weight-label">{c.last}</text>
      </svg>
      <figcaption class="food-sub">{c.caption}</figcaption>
    </figure>
  )
}

function WeightChart(p: { fw: FuelWeek }) {
  const c = weightChart(p.fw.weights, p.fw.trend)
  return c ? <Chart c={c} /> : <p class="food-sub">{WEIGH_HINT}</p>
}

export const WAIST_HINT = "Measure once a week, same time, at the belly button. Or say 'waist 80 cm' to Brixo"
export const waistChart = (w: Body['waist']) => weightChart(w.map((p) => ({ day: p.day, kg: p.cm })), [], 'cm', 'Waist, last 12 weeks')

// Chips and lines from the body block. Each is null/empty when its data is missing, never "0 of 0".
export function stepChip(s: Body['steps']): string | null {
  if (!s) return null
  if (s.today >= s.floor) return `Steps ${n(s.today)} · goal met`
  return s.today <= 0 ? `Step goal ${n(s.floor)}` : `Steps ${n(s.today)} of ${n(s.floor)}`
}
export const liftChips = (l: Body['lifts']): string[] => (l ? [`Lifts ${l.done} of ${l.target} this week`, l.rampToday ? 'Morning 20+20 done' : 'Morning 20+20 to do'] : [])
export function fibreLine(f: Body['fibre']): string | null {
  const meals = `${f.unknown} ${f.unknown === 1 ? 'meal' : 'meals'} unknown`
  if (f.eaten <= 0) return f.unknown > 0 ? `Fibre: ${meals}` : null
  return `Fibre ${Math.round(f.eaten)} of ${f.target} g${f.unknown > 0 ? ` · ${meals}` : ''}`
}
const dm = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' })
export function photoSub(p: Body['photo']): string {
  if (!p.last || p.due) return 'Due now'
  return `Next on ${dm.format(new Date(Date.parse(`${p.last}T00:00:00Z`) + 28 * 86_400_000))}`
}

// Typed waist entry, same metric log Lily writes from "waist 80 cm" (app parity).
function WaistLog() {
  const [cm, setCm] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const save = async (e: Event) => {
    e.preventDefault()
    const v = Number(cm)
    if (!(v >= 40 && v <= 250)) { setMsg('Type your waist in cm, for example 80.'); return }
    try { await api.addLog({ kind: 'metric', name: 'waist', value: v, unit: 'cm', side: 'life' }); setCm(''); setMsg(`Saved ${v} cm.`) } catch { setMsg("Couldn't save that. Try again.") }
  }
  return (
    <form class="waist-log" onSubmit={save}>
      <label for="waist-cm">Waist (cm)</label>
      <input id="waist-cm" type="number" inputMode="decimal" step="0.5" min="40" max="250" value={cm} onInput={(e) => setCm((e.currentTarget as HTMLInputElement).value)} />
      <button type="submit" class="chipbtn">Save</button>
      {msg && <p class="food-sub" role="status">{msg}</p>}
    </form>
  )
}

export const savedOn = (day: string) => `Saved ${dm.format(new Date(Date.parse(`${day}T00:00:00Z`)))}.`

function ProgressPhoto(p: { photo: Body['photo'] }) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [pics, setPics] = useState<{ day: string; url: string }[] | null>(null)
  const [last, setLast] = useState(p.photo.last)
  const [added, setAdded] = useState(0)
  const count = p.photo.count + added
  const sub = photoSub({ last, due: p.photo.due && last === p.photo.last, count })
  const snap = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement
    const f = input.files?.[0]
    input.value = ''
    if (!f) return
    setBusy(true); setMsg(null)
    try { const { day } = await api.progressPhoto(await shrink(f)); setLast(day); setAdded((a) => a + 1); setMsg(savedOn(day)) } catch { setMsg("Couldn't save that photo. Try again.") } finally { setBusy(false) }
  }
  const compare = async () => { try { setPics(await api.progressPhotos()) } catch { setMsg("Couldn't load your photos.") } }
  const remove = async (url: string) => {
    try { await api.removeProgressPhoto(url); setAdded((a) => a - 1); setPics((xs) => (xs ?? []).filter((x) => x.url !== url)) } catch { setMsg("Couldn't delete that photo.") }
  }
  const shown = pics && (pics.length < 2 ? pics : [pics[0], pics[pics.length - 1]])
  return (
    <>
      <label class="food-row">
        <span>Progress photo <small class="food-sub">{busy ? 'Saving…' : sub} · private, only you see these</small></span>
        <input class="sr" type="file" accept="image/*" capture="user" onChange={snap} disabled={busy} />
      </label>
      {count > 0 && <button type="button" class="food-row" onClick={compare}>{count > 1 ? 'Compare' : 'Your photo'} <span aria-hidden="true">›</span></button>}
      {msg && <p class="food-sub" role="status">{msg}</p>}
      {pics && (
        <Sheet title="Progress photos" onClose={() => setPics(null)}>
          {pics.length < 2 && <p class="notice">Take a second photo to compare.</p>}
          <div class="progress-pair">
            {shown!.map((x) => <figure key={x.url}><img src={x.url} alt={`Progress photo from ${x.day}`} /><figcaption class="food-sub">{x.day} <button type="button" class="chipbtn" onClick={() => remove(x.url)}>Delete</button></figcaption></figure>)}
          </div>
        </Sheet>
      )}
    </>
  )
}

const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' })

// Eaten against burnt, both ways: by evening most of the day's food is in and the burn isn't.
export function burnSentences(kcal: number, b: KcalTarget['burn']): string[] {
  const eaten = Math.round(kcal)
  const vs = (burnt: number) => (eaten === burnt ? 'the same as' : eaten > burnt ? `${n(eaten - burnt)} more than` : `${n(burnt - eaten)} less than`)
  const counted = [
    ...(b.watchKcal !== null ? [`${n(b.watchKcal)} kcal from moving, by the watch`] : b.hrUpTo ? [`${b.activeMin} active min from heart rate, read up to ${clock.format(new Date(b.hrUpTo))}`] : []),
    ...(b.gymMin ? [`gym ${b.gymMin} min, about ${n(b.gymKcal)} kcal${b.gymWhat ? ` (${b.gymWhat})` : ''}`] : []),
  ]
  return [
    `${burnLine(b)}, ${n(b.byMidnight)} by midnight.`,
    `You've eaten ${vs(b.soFar)} you've burnt so far, and ${vs(b.byMidnight)} you'll burn by midnight.`,
    ...(counted.length ? [`Counted: ${counted.join(' · ')}.`] : []),
    'Rough: regular weigh-ins are what correct this.',
  ]
}

export const alcoholSentence = (a: Alcohol | undefined): string | null => (a && a.week > 0 ? `Alcohol: ${a.week} of ${a.limit} units this week` : null)

const mon = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short' })
export const goalLabel = (kg: number): string => (kg === 0 ? 'stay the same weight' : `lose ${kg} kg a week`)

export const fittedLabel = (t: KcalTarget): string =>
  t.source === 'fitted' && t.fittedDay ? `${t.held ? 'kept from' : 'self-corrected on'} ${mon.format(new Date(`${t.fittedDay}T12:00:00Z`))}` : 'estimate'

// Shown only while the range is wider than ±200 kcal.
export const rangeLabel = (t: KcalTarget): string | null =>
  t.source === 'fitted' && t.range && (t.range[1] - t.range[0]) / 2 > 200 ? `about ${t.range[0]}–${t.range[1]}` : null

function TargetSheet(p: { t: KcalTarget; kcal: number; onClose: () => void }) {
  const { t } = p
  return (
    <Sheet title="Your calorie target" onClose={p.onClose}>
      <dl class="facts">
        <div><dt>Goal</dt><dd>{goalLabel(t.goalKgWeek)}</dd></div>
        <div><dt>Target</dt><dd>{t.target} kcal</dd></div>
        {t.dayShift !== 0 && <div><dt>{t.dayShift > 0 ? 'Gym day' : 'Rest day'}</dt><dd>{t.dayShift > 0 ? '+' : '−'}{Math.abs(t.dayShift)} kcal{t.shiftWhy ? `: ${t.shiftWhy}` : ''} (same weekly total)</dd></div>}
        <div><dt>Burn estimate</dt><dd>{t.tdee} kcal · {fittedLabel(t)}{rangeLabel(t) ? ` · ${rangeLabel(t)}` : ''}</dd></div>
        <div><dt>Resting burn</dt><dd>{t.bmr} kcal</dd></div>
        <div><dt>Morning weigh-ins, last 4 weeks</dt><dd>{t.weighIns}</dd></div>
        <div><dt>Days logged, last 4 weeks</dt><dd>{t.loggedDays}</dd></div>
      </dl>
      {burnSentences(p.kcal, t.burn).map((s) => <p class="sentence left" key={s}>{s}</p>)}
      <p class="notice">Change the goal in ⚙ Settings. {t.held ? 'You asked to keep this burn estimate, so the weekly correction is off. A Claude session can turn it back on.' : 'Corrects itself every week once there are 10+ morning weigh-ins over 2+ weeks and 14+ logged days in 4 weeks.'}</p>
    </Sheet>
  )
}

// The big calorie line: what is left of today's target, or how far over. Also the desk's kcal card.
export function FoodHero(p: { kcal: number; target: KcalTarget | null }) {
  const hero = foodHero(p.kcal, p.target?.target ?? null, p.target?.steps ? { bonus: p.target.stepsBonus, today: p.target.steps.today } : undefined)
  return hero ? (
    <div class="food-hero">
      <p class={`food-num${hero.word === 'over' ? ' over' : ''}`}><b>{hero.num}</b> kcal {hero.word}</p>
      <p class="food-sub">{hero.sub}</p>
    </div>
  ) : <p class="sentence left">{NO_TARGET}</p>
}

// Today's rings: only the ones with something to show. Fibre waits for a first logged gram; Steps needs the step floor.
export function fuelRings(p: { protein?: { eaten: number; target: number } | null; body?: Body }): { name: string; text: string; have: number; need: number }[] {
  const f = p.body?.fibre, st = p.body?.steps
  return [
    ...(p.protein ? [{ name: 'Protein', text: `${p.protein.eaten} of ${p.protein.target} g`, have: p.protein.eaten, need: p.protein.target }] : []),
    ...(f && f.eaten > 0 ? [{ name: 'Fibre', text: `${Math.round(f.eaten)} of ${f.target} g`, have: f.eaten, need: f.target }] : []),
    ...(st ? [{ name: 'Steps', text: `${n(st.today)} of ${n(st.floor)}`, have: st.today, need: st.floor }] : []),
  ]
}

export function LifeRings(p: { kcal: number; target: KcalTarget | null; sleepH: number | null; alcohol?: Alcohol; workouts?: Workout[]; protein?: { eaten: number; target: number } | null; fuelWeek?: FuelWeek; body?: Body }) {
  const [open, setOpen] = useState(false)
  const rings = fuelRings(p)
  const stepsRing = rings.some((r) => r.name === 'Steps')
  const week = p.fuelWeek ? weekLine(p.fuelWeek) : null
  const chips = [
    ...(p.sleepH === null ? [] : [`${p.sleepH} h sleep`]),
    ...(p.workouts ?? []).map((w) => `${w.title} ${w.min} min`),
    ...(p.alcohol && p.alcohol.week > 0 ? [`${p.alcohol.week} of ${p.alcohol.limit} units`] : []),
    ...(p.body ? [stepsRing ? null : stepChip(p.body.steps), ...liftChips(p.body.lifts)].filter((c): c is string => !!c) : []),
  ]
  const fibreRing = rings.some((r) => r.name === 'Fibre')
  const fibre = p.body ? fibreLine(fibreRing ? { ...p.body.fibre, eaten: 0 } : p.body.fibre) : null // with a ring the grams are in it; the "meals unknown" note stays
  const waist = p.body ? waistChart(p.body.waist) : null
  const tgt = p.target?.target ?? null
  const barFrac = tgt ? Math.min(1, Math.max(0, p.kcal / tgt)) : null
  const overBar = tgt !== null && p.kcal > tgt
  return (
    <div class="food fuel">
      <div class="fuel-bezel">
        <div class="fuel-screen">
          <span class="fuel-label">Today</span>
          <FoodHero kcal={p.kcal} target={p.target} />
          {barFrac !== null && <div class={`fuel-bar${overBar ? ' over' : ''}`} aria-hidden="true"><i style={{ width: `${(overBar ? 1 : barFrac) * 100}%` }} /></div>}
        </div>
      </div>
      {rings.length > 0 && (
        <div class="card fuel-rings">
          {rings.map((r) => (
            <div class="ring-cell" key={r.name}>
              <Ring have={r.have} need={r.need} label={`${r.name}: ${r.text}`} />
              <b class="ring-title">{r.name}</b>
              <span class="ring-val">{r.text}</span>
            </div>
          ))}
        </div>
      )}
      {fibre && <p class="food-sub fuel-note">{fibre}</p>}
      {chips.length > 0 && <ul class="food-chips">{chips.map((c) => <li key={c}>{c}</li>)}</ul>}
      {p.fuelWeek && (
        <section class="card fuel-weight">
          {week && <p class="food-sub">{week}</p>}
          <WeightChart fw={p.fuelWeek} />
        </section>
      )}
      {p.body && (
        <section class="card fuel-waist">
          {waist ? <Chart c={waist} /> : <p class="food-sub">{WAIST_HINT}</p>}
          <WaistLog />
        </section>
      )}
      {(p.body || p.target) && (
        <section class="card fuel-rows">
          {p.body && <ProgressPhoto photo={p.body.photo} />}
          {p.target && <button type="button" class="food-row" onClick={() => setOpen(true)}>How the target is set <span aria-hidden="true">›</span></button>}
        </section>
      )}
      {open && p.target && <TargetSheet t={p.target} kcal={p.kcal} onClose={() => setOpen(false)} />}
    </div>
  )
}
