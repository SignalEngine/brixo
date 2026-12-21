import { hm } from './healthWords'
import type { NightDetail, NightSummary, SleepRegularity, SleepStageName } from './types'

const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' })
const dow = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short' })
export const clockOf = (iso: string): string => clock.format(new Date(iso))

export const HOURS_NOTE = 'Most adults do best on 7 to 9 hours.'
export const HISTORY_ONE = 'One night so far. More bars appear as you wear the watch.'
export const GOAL_MIN = 420

export type StageKey = 'awake' | 'rem' | 'light' | 'deep'
// Timeline rows, top to bottom.
export const STAGE_ORDER: StageKey[] = ['awake', 'rem', 'light', 'deep']
export const STAGE_NAME: Record<StageKey, string> = { awake: 'Awake', rem: 'REM', light: 'Light', deep: 'Deep' }
// One visible phrase beside each name, so nothing needs a tap to make sense. Meaning only, never a verdict.
export const STAGE_HINT: Record<StageKey, string> = { deep: 'body repair', rem: 'dreaming, memory and mood', light: 'most of the night', awake: 'brief wake-ups' }
export const STAGE_COPY: Record<StageKey, string> = {
  deep: "Your body's repair time. Most of it comes early in the night. Roughly 15 to 25% of sleep for most adults.",
  rem: 'Dreaming sleep, which helps memory and mood. More of it comes towards morning. Roughly 20 to 25% of sleep for most adults.',
  light: 'The bulk of the night, and normal. Roughly half of sleep for most adults.',
  awake: 'Short wake-ups. Everyone has them and rarely remembers them.',
}
export const BODY_COPY = {
  rhr: "Your heart rate at rest. Below your usual generally means you've recovered. A few beats above can follow stress, alcohol, a late meal or getting ill.",
  hrv: "Heart rate variability: how much the gap between heartbeats changes. Above your own usual generally means more recovered. Compare it with your own numbers, not other people's.",
  resp: 'Breaths per minute while asleep. Most adults sit around 12 to 20.',
  spo2: 'The lowest oxygen reading overnight. Watch readings are rough. Questions about this are for your doctor.',
  skin: 'Compared with your normal. A rise can come before a cold, or just mean a warm room.',
}

// 319 -> "5h 19m"; under an hour -> "45m".
export { hm }

const isKey = (s: SleepStageName): s is StageKey => (STAGE_ORDER as string[]).includes(s)
const ms = (iso: string) => Date.parse(iso)

// ---- stage rows ----

export interface StageRow { key: StageKey; name: string; hint: string; min: number; share: number; text: string }

// Null when the watch sent no named stages. Share = percent of the whole night, awake included.
export function stageRows(n: NightSummary): StageRow[] | null {
  if (n.deep_min === null || n.rem_min === null || n.light_min === null || n.awake_min === null) return null
  if (n.deep_min + n.rem_min + n.light_min === 0) return null // only a generic "sleeping" stage: nothing to break down
  const m: Record<StageKey, number> = { deep: n.deep_min, rem: n.rem_min, light: n.light_min, awake: n.awake_min }
  const total = n.asleep_min + m.awake // asleep_min includes generic "sleeping" time the four rows don't name
  return (['deep', 'rem', 'light', 'awake'] as StageKey[]).map((key) => ({
    key, name: STAGE_NAME[key], hint: STAGE_HINT[key], min: m[key], share: total > 0 ? Math.round((m[key] / total) * 100) : 0, text: STAGE_COPY[key],
  }))
}

// ---- time axis ----

export interface Tick { x: number; label: string; edge: boolean }
const xOfTime = (d: NightDetail, t: number, w: number) => ((t - ms(d.start)) / (ms(d.end) - ms(d.start))) * w

// Bed, wake and whole hours between them (London offsets are whole hours, so UTC hours are London hours).
export function axisTicks(d: NightDetail, w: number): Tick[] {
  const a = ms(d.start); const b = ms(d.end)
  const ticks: Tick[] = [{ x: 0, label: clockOf(d.start), edge: true }, { x: w, label: clockOf(d.end), edge: true }]
  let last = -w
  const gap = w * 0.18 // edge labels are about 28 of 268 wide and hug the ends; a centred hour label needs to clear them
  for (let t = Math.ceil(a / 3_600_000) * 3_600_000; t < b; t += 3_600_000) {
    const x = xOfTime(d, t, w)
    if (x > gap && x < w - gap && x - last >= w * 0.11) { ticks.push({ x, label: clockOf(new Date(t).toISOString()), edge: false }); last = x }
  }
  return ticks.sort((p, q) => p.x - q.x)
}

// ---- timeline ----

export interface TimelinePath { path: string; rowY: Record<StageKey, number>; segments: { stage: StageKey; x: number; w: number; y: number }[] }

// A stepped line: one row per stage, horizontal while in the stage, vertical at each change. Other stages (sleeping/unknown) leave a gap.
export function timelinePath(d: NightDetail, w: number, h: number): TimelinePath {
  const rowH = h / STAGE_ORDER.length
  const rowY = Object.fromEntries(STAGE_ORDER.map((k, i) => [k, rowH * i + rowH / 2])) as Record<StageKey, number>
  const segments: TimelinePath['segments'] = []
  let path = ''; let lastEnd: string | null = null
  for (const s of [...d.stages].sort((p, q) => ms(p.start) - ms(q.start))) {
    if (!isKey(s.stage)) continue
    const x1 = xOfTime(d, ms(s.start), w); const x2 = xOfTime(d, ms(s.end), w); const y = rowY[s.stage]
    path += lastEnd === s.start ? ` V${r(y)} H${r(x2)}` : `${path ? ' ' : ''}M${r(x1)} ${r(y)} H${r(x2)}`
    lastEnd = s.end
    segments.push({ stage: s.stage, x: x1, w: x2 - x1, y })
  }
  return { path, rowY, segments }
}
const r = (n: number) => Math.round(n * 10) / 10

// ---- heart rate ----

export interface HrPath { path: string; low: { x: number; y: number; value: number; time: string; label: string }; lo: number; hi: number }

// Null with no samples. The low point is labelled "Low 42 at 04:15".
export function hrPath(d: NightDetail, w: number, h: number): HrPath | null {
  if (d.hr.length === 0) return null
  const vals = d.hr.map((p) => p.value)
  const lo = Math.min(...vals); const hi = Math.max(...vals)
  const pad = 6
  const yOf = (v: number) => (hi === lo ? h / 2 : pad + (1 - (v - lo) / (hi - lo)) * (h - pad * 2))
  // Each sample sits in the middle of its 5-minute bucket.
  const mid = (p: { time: string }) => Math.min(ms(p.time) + 150_000, ms(d.end))
  const pts = d.hr.map((p) => ({ x: xOfTime(d, mid(p), w), y: yOf(p.value), p }))
  // More than two buckets apart means the watch has no readings there: leave a gap, not a line.
  const path = pts.map((q, i) => `${i && ms(q.p.time) - ms(pts[i - 1].p.time) <= 600_000 ? 'L' : 'M'}${r(q.x)} ${r(q.y)}`).join(' ')
  const low = pts.reduce((m, q) => (q.p.value < m.p.value ? q : m))
  const time = clockOf(new Date(mid(low.p)).toISOString())
  const shown = Math.round(low.p.value)
  return { path, low: { x: low.x, y: low.y, value: low.p.value, time, label: `Low ${shown} at ${time}` }, lo, hi }
}

// ---- scrub ----

export interface Scrub { frac: number; text: string }

// x in 0..w across the night. Outside it -> null. Parts with no data are left out of the readout.
export function scrubAt(d: NightDetail, x: number, w: number): Scrub | null {
  if (!(w > 0) || !Number.isFinite(x) || x < 0 || x > w) return null
  const frac = x / w
  const t = ms(d.start) + frac * (ms(d.end) - ms(d.start))
  const parts = [clockOf(new Date(t).toISOString())]
  const st = d.stages.find((s) => isKey(s.stage) && ms(s.start) <= t && t < ms(s.end))
  if (st && isKey(st.stage)) parts.push(STAGE_NAME[st.stage])
  const hr = d.hr.find((p) => ms(p.time) <= t && t < ms(p.time) + 300_000)
  if (hr) parts.push(`${Math.round(hr.value)} bpm`)
  return { frac, text: parts.join(' · ') }
}

// ---- last 14 nights ----

export interface HistoryBars { enough: boolean; goalFrac: number; bars: { day: string; label: string; min: number; frac: number }[] }

// frac = share of the chart height. Scale tops out at 10h, or the longest night if longer.
export function historyBars(d: NightDetail): HistoryBars {
  const top = Math.max(600, ...d.history.map((n) => n.asleep_min))
  return {
    enough: d.history.length >= 2, goalFrac: GOAL_MIN / top,
    bars: d.history.map((n) => ({ day: n.day, label: dow.format(new Date(`${n.day}T12:00:00Z`)), min: n.asleep_min, frac: n.asleep_min / top })),
  }
}

// ---- body rows ----

export interface BodyRow { key: 'rhr' | 'hrv' | 'resp' | 'spo2' | 'skin'; label: string; hint: string; value: string; usual: string | null; text: string }

// Each row only when its data exists. No verdicts: values and the user's own usual.
export function bodyRows(n: NightSummary): BodyRow[] {
  const rows: BodyRow[] = []
  if (n.rhr !== null) rows.push({ key: 'rhr', label: 'Resting heart rate', hint: 'how hard your heart works at rest', value: `${Math.round(n.rhr)} bpm`, usual: n.usual.rhr !== null ? `usual ${Math.round(n.usual.rhr)}` : null, text: BODY_COPY.rhr })
  if (n.hrv_avg !== null) rows.push({ key: 'hrv', label: 'HRV', hint: 'heart rate variability, a recovery signal', value: `${Math.round(n.hrv_avg)} ms`, usual: n.usual.hrv_avg !== null ? `usual ${Math.round(n.usual.hrv_avg)}` : null, text: BODY_COPY.hrv })
  if (n.resp_avg !== null) rows.push({ key: 'resp', label: 'Breathing', hint: 'while asleep', value: `${Math.round(n.resp_avg)} breaths a minute`, usual: null, text: BODY_COPY.resp })
  if (n.spo2_min !== null) rows.push({ key: 'spo2', label: 'Blood oxygen', hint: 'lowest reading overnight', value: `${Math.round(n.spo2_min)}%${n.spo2_min_at ? ` at ${n.spo2_min_at}` : ''}${n.spo2_below90_min ? ` · ${n.spo2_below90_min} min under 90%` : ''}`, usual: null, text: BODY_COPY.spo2 })
  if (n.skin_temp_delta !== null) rows.push({ key: 'skin', label: 'Skin temperature', hint: 'compared with your normal', value: `${n.skin_temp_delta >= 0 ? '+' : '−'}${Math.abs(n.skin_temp_delta)} °C`, usual: null, text: BODY_COPY.skin })
  return rows
}

// ---- aria labels (state the numbers) ----

const stageMin = (d: NightDetail, k: StageKey) => Math.round(d.stages.filter((s) => s.stage === k).reduce((t, s) => t + (ms(s.end) - ms(s.start)) / 60_000, 0))

export const timelineLabel = (d: NightDetail): string =>
  `Sleep timeline, ${clockOf(d.start)} to ${clockOf(d.end)}: deep ${stageMin(d, 'deep')} minutes, REM ${stageMin(d, 'rem')}, light ${stageMin(d, 'light')}, awake ${stageMin(d, 'awake')}.`

export const hrLabel = (p: HrPath, d: NightDetail): string =>
  `Heart rate overnight, ${clockOf(d.start)} to ${clockOf(d.end)}: ${p.low.label.toLowerCase()}, highest ${Math.round(p.hi)}.`

export const historyLabel = (b: HistoryBars): string =>
  `Hours asleep, last ${b.bars.length} nights: ${b.bars.map((x) => `${x.label} ${hm(x.min)}`).join(', ')}. Goal line at 7 hours.`

// Spread of bedtime and wake-up over the nights recorded in the last 14 days, and one piece of advice. Empty under 5 nights.
export function regularityLines(r: SleepRegularity | null | undefined): string[] {
  if (!r) return []
  return [
    `Last ${r.nights} nights: bedtime varies ±${r.bedSpreadMin} min, wake-up ±${r.wakeSpreadMin} min.`,
    r.bedSpreadMin <= 30 && r.wakeSpreadMin <= 30 ? `Your times are steady. Keep waking at ${r.wakeAt}.` : `Steady times help you fall asleep. Try waking at ${r.wakeAt} every day, weekends too.`,
  ]
}
