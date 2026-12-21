import { describe, it, expect, vi } from 'vitest'

// No DOM in this repo: hooks are stubbed and the vnode tree is walked, calling function components.
const state: unknown[] = []
vi.mock('preact/hooks', () => ({
  useState: (init: unknown) => { const i = state.length; state.push(typeof init === 'function' ? (init as () => unknown)() : init); return [state[i], (v: unknown) => { state[i] = v }] },
  useRef: () => ({ current: null }),
  useEffect: () => {},
}))
vi.mock('../src/api', () => ({ api: { bookNap: vi.fn() }, ApiError: class extends Error { constructor(public path: string, public status: number, public detail: string | null) { super(path) } } }))

import { h } from 'preact'
import type { VNode } from 'preact'
import { RecoveryCard } from '../src/cards/RecoveryCard'
import type { NightSummary, Today } from '../src/types'

function text(v: unknown): string {
  if (v == null || typeof v === 'boolean') return ''
  if (Array.isArray(v)) return v.map(text).join(' ')
  if (typeof v !== 'object') return String(v)
  const n = v as VNode<any>
  if (typeof n.type === 'function') return text((n.type as (p: unknown) => unknown)(n.props))
  return text(n.props?.children)
}
const render = (today: Partial<Today>) => { state.length = 0; return text(h(RecoveryCard as any, { today, reload: async () => {} })) }

const night: NightSummary = {
  day: '2026-10-29', asleep_min: 432, bed: '23:40', wake: '07:05', deep_min: 65, rem_min: 90, light_min: 260, awake_min: 25,
  hr_low: 55, hrv_avg: 42, spo2_min: 88, spo2_below90_min: 6, resp_avg: 15, skin_temp_delta: 0.2, rhr: 58,
  usual: { rhr: 56, hrv_avg: 45, skin_temp_delta: null }, flags: [], building: null,
}

describe('RecoveryCard', () => {
  it('waiting state: no night, watch not sending sleep', () => {
    const t = render({ night: null, healthStatus: { lastData: null, types: [] } })
    expect(t).toContain('Waiting for your watch')
    expect(t).toContain('Fix watch sync')
  })
  it('full night: headline, hours note, stage rows, body rows, flags, footer, stress', () => {
    const t = render({ night: { ...night, flags: ['HRV lower than usual'] }, healthStatus: { lastData: 'x', types: ['sleep'] }, dayShape: 'Good night', stress: { avg: 30, now: null } })
    for (const s of ['7h 12m', 'asleep · 23:40 to 07:05', 'Most adults do best on 7 to 9 hours.', 'Good night', 'Deep', '1h 5m · 14%', 'Stages from the watch are a rough guide.',
      'Resting heart rate', '58 bpm · usual 56', 'HRV', 'Breathing', 'Blood oxygen', '88% · 6 min under 90%', 'Skin temperature', 'HRV lower than usual', 'not medical advice', 'Stress today 30 avg']) expect(t).toContain(s)
    expect(t).not.toContain('Learning your usual')
  })
  it('blood oxygen copy names the doctor and adds no verdict', () => {
    const t = render({ night, healthStatus: { lastData: 'x', types: ['sleep'] } })
    expect(t).toContain('Questions about this are for your doctor.')
    expect(t).not.toMatch(/\b(normal oxygen|healthy|dangerous|worry|safe)\b/i)
  })
  it('no stages from the watch: no stage rows or note, the rest stays', () => {
    const t = render({ night: { ...night, deep_min: null, rem_min: null, light_min: null, awake_min: null }, healthStatus: { lastData: 'x', types: ['sleep'] } })
    expect(t).not.toContain('Stages from the watch'); expect(t).not.toContain('Roughly 15 to 25%')
    expect(t).toContain('Resting heart rate'); expect(t).toContain('not medical advice')
  })
  it('charts and history render only with night detail', () => {
    const base = { night, healthStatus: { lastData: 'x', types: ['sleep'] } }
    expect(render(base)).not.toContain('Heart rate overnight')
    const d = { start: '2026-10-29T00:15:00.000Z', end: '2026-10-29T05:34:00.000Z', stages: [], hr: [{ time: '2026-10-29T03:00:00.000Z', value: 50 }], history: [{ day: '2026-10-29', asleep_min: 300 }] }
    const t = render({ ...base, nightDetail: d })
    expect(t).toContain('Heart rate overnight'); expect(t).toContain('Last 14 nights'); expect(t).toContain('One night so far. More bars appear as you wear the watch.')
  })
  it('nap key shows on a short night before 13:30 London, not on a good one', () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-29T10:00:00Z'))
    try {
      expect(render({ night: { ...night, asleep_min: 300 }, healthStatus: { lastData: 'x', types: ['sleep'] } })).toContain('Book a nap')
      expect(render({ night, healthStatus: { lastData: 'x', types: ['sleep'] } })).not.toContain('Book a nap')
    } finally { vi.useRealTimers() }
  })
})
