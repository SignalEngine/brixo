import { describe, it, expect } from 'vitest'
import { BODY_COPY, STAGE_COPY, axisTicks, bodyRows, historyBars, historyLabel, hm, hrLabel, hrPath, scrubAt, stageRows, timelineLabel, timelinePath } from '../src/sleepView'
import type { NightDetail, NightSummary } from '../src/types'

const Z = (hhmm: string) => `2026-10-29T${hhmm}:00.000Z` // late October is GMT: London = UTC
const detail = (over: Partial<NightDetail> = {}): NightDetail => ({
  start: Z('00:15'), end: Z('05:34'),
  stages: [
    { stage: 'light', start: Z('00:15'), end: Z('02:00') }, // 105
    { stage: 'deep', start: Z('02:00'), end: Z('02:56') }, // 56
    { stage: 'rem', start: Z('02:56'), end: Z('04:16') }, // 80
    { stage: 'light', start: Z('04:16'), end: Z('05:30') }, // 74
    { stage: 'awake', start: Z('05:30'), end: Z('05:34') }, // 4
  ],
  hr: [{ time: Z('00:15'), value: 60 }, { time: Z('03:10'), value: 44 }, { time: Z('04:15'), value: 42 }],
  history: [{ day: '2026-10-28', asleep_min: 400 }, { day: '2026-10-29', asleep_min: 319 }],
  ...over,
})
const night = (o: Partial<NightSummary> = {}): NightSummary => ({
  day: '2026-10-29', asleep_min: 315, bed: '00:15', wake: '05:34', deep_min: 56, rem_min: 80, light_min: 179, awake_min: 4,
  hr_low: 42, hrv_avg: 48, spo2_min: 91, spo2_below90_min: 0, resp_avg: 15.4, skin_temp_delta: 0.3, rhr: 52,
  usual: { rhr: 55, hrv_avg: 44, skin_temp_delta: null }, flags: [], building: null, ...o,
})

describe('hm', () => {
  it('formats', () => { expect(hm(319)).toBe('5h 19m'); expect(hm(60)).toBe('1h 0m'); expect(hm(45)).toBe('45m'); expect(hm(0)).toBe('0m'); expect(hm(-3)).toBe('0m') })
})

describe('stageRows', () => {
  it('minutes and share of the night, deep first', () => {
    const r = stageRows(night())!
    expect(r.map((x) => [x.key, x.min, x.share])).toEqual([['deep', 56, 18], ['rem', 80, 25], ['light', 179, 56], ['awake', 4, 1]])
    expect(r[0].text).toBe(STAGE_COPY.deep)
  })
  it('0 minutes awake is a row with 0%', () => { expect(stageRows(night({ awake_min: 0 }))!.at(-1)).toMatchObject({ key: 'awake', min: 0, share: 0 }) })
  it('null without stages', () => { expect(stageRows(night({ deep_min: null, rem_min: null, light_min: null, awake_min: null }))).toBeNull() })
  it('only a generic sleeping stage is no breakdown', () => { expect(stageRows(night({ deep_min: 0, rem_min: 0, light_min: 0, awake_min: 0 }))).toBeNull() })
  it('share counts generic sleeping time as part of the night', () => {
    expect(stageRows(night({ asleep_min: 415, deep_min: 60, rem_min: 100, light_min: 100, awake_min: 0 }))![0].share).toBe(14)
  })
})

describe('timelinePath', () => {
  it('steps between four rows and spans the width', () => {
    const t = timelinePath(detail(), 319, 80)
    expect(t.rowY).toEqual({ awake: 10, rem: 30, light: 50, deep: 70 })
    expect(t.path.startsWith('M0 50 H105')).toBe(true)
    expect(t.path).toContain('V70 H161') // deep 02:00-02:56 = x 105..161
    expect(t.segments.at(-1)!.x + t.segments.at(-1)!.w).toBeCloseTo(319)
  })
  it('a gap (sleeping/unknown) starts a new subpath; no stages -> empty', () => {
    const d = detail({ stages: [{ stage: 'light', start: Z('00:15'), end: Z('01:00') }, { stage: 'sleeping', start: Z('01:00'), end: Z('02:00') }, { stage: 'deep', start: Z('02:00'), end: Z('03:00') }] })
    expect(timelinePath(d, 319, 80).path.match(/M/g)).toHaveLength(2)
    expect(timelinePath(detail({ stages: [] }), 319, 80).path).toBe('')
  })
})

describe('axisTicks', () => {
  it('bed, wake and whole hours between', () => {
    const t = axisTicks(detail(), 319)
    expect(t[0]).toMatchObject({ label: '00:15', edge: true }); expect(t.at(-1)).toMatchObject({ label: '05:34', edge: true })
    expect(t.filter((x) => !x.edge).map((x) => x.label)).toEqual(['02:00', '03:00', '04:00'])
  })
  it.each([['a short night', {}], ['a 12-hour night', { start: '2026-10-28T20:00:00.000Z', end: '2026-10-29T08:00:00.000Z' }]])('labels never overlap on %s: edges hug the ends, hours are centred, each about 28 wide', (_n, over) => {
    const t = axisTicks(detail(over), 268)
    const box = (x: { x: number; edge: boolean }) => (x.edge ? (x.x === 0 ? [0, 28] : [240, 268]) : [x.x - 14, x.x + 14])
    t.slice(1).forEach((x, i) => expect(box(x)[0]).toBeGreaterThanOrEqual(box(t[i])[1]))
  })
  it('drops an hour crowding bed or wake', () => { expect(axisTicks(detail({ start: Z('00:55') }), 319).map((x) => x.label)).not.toContain('01:00') })
})

describe('hrPath', () => {
  it('labels the low point', () => {
    const p = hrPath(detail(), 319, 60)!
    expect(p.low.label).toBe('Low 42 at 04:17') // bucket 04:15 is drawn at its middle, 04:17:30
    expect(p.path.startsWith('M')).toBe(true); expect(p.lo).toBe(42); expect(p.hi).toBe(60)
    expect(p.low.y).toBeGreaterThan(p.path.length ? 0 : 1)
  })
  it('the last bucket stays on the chart', () => {
    const p = hrPath(detail({ start: Z('01:00'), end: Z('01:05'), hr: [{ time: Z('01:05'), value: 50 }] }), 268, 60)!
    expect(p.low.x).toBeLessThanOrEqual(268)
  })
  it('leaves a gap where the watch has no readings', () => {
    const hr = [{ time: Z('01:00'), value: 50 }, { time: Z('01:05'), value: 52 }, { time: Z('03:00'), value: 48 }]
    expect(hrPath(detail({ hr }), 268, 60)!.path.match(/M/g)).toHaveLength(2)
  })
  it('null without samples; flat line sits mid-height', () => {
    expect(hrPath(detail({ hr: [] }), 319, 60)).toBeNull()
    expect(hrPath(detail({ hr: [{ time: Z('01:00'), value: 50 }] }), 319, 60)!.low.y).toBe(30)
  })
})

describe('scrubAt', () => {
  it('time, stage, bpm', () => {
    const x = (319 * (3 * 60 + 12 - 15)) / 319 // 03:12 -> 177 min after bed
    expect(scrubAt(detail(), x, 319)!.text).toBe('03:12 · REM · 44 bpm')
  })
  it('leaves out what has no data', () => {
    expect(scrubAt(detail({ hr: [] }), 130, 319)!.text).toBe('02:25 · Deep')
    expect(scrubAt(detail({ stages: [], hr: [] }), 130, 319)!.text).toBe('02:25')
  })
  it('outside the night or bad input -> null', () => {
    for (const x of [-1, 320, NaN]) expect(scrubAt(detail(), x, 319)).toBeNull()
    expect(scrubAt(detail(), 0, 0)).toBeNull()
    expect(scrubAt(detail(), 0, 319)!.text.startsWith('00:15')).toBe(true)
  })
})

describe('historyBars', () => {
  it('bars scale to 10h, goal at 7h; under 2 nights is not enough', () => {
    const b = historyBars(detail())
    expect(b.enough).toBe(true); expect(b.goalFrac).toBeCloseTo(0.7); expect(b.bars[0]).toMatchObject({ day: '2026-10-28', label: 'Wed', min: 400 })
    expect(historyBars(detail({ history: [{ day: '2026-10-29', asleep_min: 319 }] })).enough).toBe(false)
    expect(historyBars(detail({ history: [] })).enough).toBe(false)
  })
  it('a night over 10h rescales so the bar still fits', () => { expect(historyBars(detail({ history: [{ day: '2026-10-28', asleep_min: 720 }, { day: '2026-10-29', asleep_min: 360 }] })).bars[0].frac).toBe(1) })
})

describe('bodyRows', () => {
  it('values, usual when known, copy; no verdict words on blood oxygen', () => {
    const r = bodyRows(night({ spo2_min: 88, spo2_below90_min: 6 }))
    expect(r.map((x) => x.key)).toEqual(['rhr', 'hrv', 'resp', 'spo2', 'skin'])
    expect(r[0]).toMatchObject({ value: '52 bpm', usual: 'usual 55' })
    expect(r[1]).toMatchObject({ value: '48 ms', usual: 'usual 44' })
    expect(r[2].value).toBe('15 breaths a minute')
    expect(r[3]).toMatchObject({ value: '88% · 6 min under 90%', usual: null, text: BODY_COPY.spo2 })
    expect(r[3].text).toContain('doctor'); expect(r[3].text).not.toMatch(/\b(normal|healthy|good|bad|safe|fine|concern\w*|worry\w*|danger\w*)\b/i)
    expect(r[4].value).toBe('+0.3 °C')
  })
  it('skips rows with no data; zero spo2 minutes adds nothing', () => {
    const r = bodyRows(night({ rhr: null, hrv_avg: null, resp_avg: null, skin_temp_delta: null }))
    expect(r.map((x) => x.key)).toEqual(['spo2']); expect(r[0].value).toBe('91%')
    expect(bodyRows(night({ skin_temp_delta: -0.4 })).at(-1)!.value).toBe('−0.4 °C')
  })
})

describe('aria labels', () => {
  it('state the numbers', () => {
    expect(timelineLabel(detail())).toBe('Sleep timeline, 00:15 to 05:34: deep 56 minutes, REM 80, light 179, awake 4.')
    expect(hrLabel(hrPath(detail(), 319, 60)!, detail())).toContain('low 42 at 04:17')
    expect(historyLabel(historyBars(detail()))).toContain('Wed 6h 40m')
  })
})
