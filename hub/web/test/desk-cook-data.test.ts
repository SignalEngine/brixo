import { describe, expect, it } from 'vitest'
import { alarmJson, alarmSig, cookSig, cookStates, demoOp, previewCook, ringing, running, shares, textSize, timerNext, toLocal, type CookView } from '../src/desk/cook'

const L = 1_000_000
const S = cookStates(L) as Record<string, CookView>

describe('toLocal', () => {
  it('shifts every end time by the clock difference between Hub and the phone', () => {
    const hub = { ...S.done1, now: 5_000_000, timers: [{ name: 'Rice', endsAt: 5_000_000 + 60_000, seconds: 720, slide: 2 }, { name: 'Onion', endsAt: 5_000_000 - 1000, seconds: 300, slide: 4, stoppedAt: 5_000_000 - 500 }] }
    const c = toLocal(hub, L) as CookView
    expect(c.now).toBe(L); expect(c.timers.map((t) => t.endsAt)).toEqual([L + 60_000, L - 1000]); expect(c.timers[1].stoppedAt).toBe(L - 500)
  })
  it('a waiting stub passes; the v1 shape and junk are null', () => {
    expect(toLocal(S.step && { ...(cookStates(L).waiting as object) }, L)).toMatchObject({ stage: 'waiting' })
    expect(toLocal({ recipe: { steps: [] } })).toBeNull(); expect(toLocal(null)).toBeNull()
  })
})

describe('timers', () => {
  it('running and ringing, soonest first; timerNext skips the slides done during the timer', () => {
    expect(running(S.chips3, L).map((t) => t.name)).toEqual(['Rice', 'Onion', 'Curry']); expect(ringing(S.done2, L).map((t) => t.name)).toEqual(['Rice', 'Onion'])
    expect(timerNext(S.done1, S.done1.timers[0])).toBe('Add the chicken and brown it on all sides.')
    expect(timerNext(S.done1, { name: '10 min', endsAt: 0, seconds: 600, slide: null })).toBeNull()
  })
  it('textSize', () => { expect(textSize('x'.repeat(90))).toBe('big'); expect(textSize('x'.repeat(91))).toBe('long') })
})

describe('shares', () => {
  it('2 people at 50, 60 and 70 %', () => {
    expect(shares(S.split)).toMatchObject({ you: { kcal: 984, proteinG: 52 }, her: { kcal: 984, proteinG: 52 } })
    expect(shares(S.split60)).toMatchObject({ you: { kcal: 1181, proteinG: 62 }, her: { kcal: 787, proteinG: 42 } })
    expect(shares({ ...S.split, split: 0.7 })).toMatchObject({ you: { kcal: 1378, proteinG: 73 }, her: { kcal: 590, proteinG: 31 } })
  })
  it('1 person: all his, no options; 4 people at 1.5 / 4: 738 / 39 and 410 / 22 each', () => {
    expect(shares({ ...S.split, recipe: { ...S.split.recipe, people: 1 }, split: 1 })).toMatchObject({ you: { kcal: 1968 }, her: null, options: [] })
    const four = shares({ ...S.split, recipe: { ...S.split.recipe, people: 4 }, split: 1.5 / 4 })
    expect(four.you).toEqual({ kcal: 738, proteinG: 39 }); expect(four.her).toEqual({ kcal: 410, proteinG: 22 }); expect(four.options.map((o) => o.label)).toEqual(['You 25%', 'You 38%'])
  })
})

describe('the app alarm message', () => {
  it('2 running and 1 ringing', () => {
    const c = { ...S.chips3, timers: [...S.chips3.timers.slice(0, 2), { name: 'Pasta', endsAt: L - 100, seconds: 60, slide: null }] }
    expect(JSON.parse(alarmJson(c, L))).toEqual({ run: [{ name: 'Rice', inMs: 48_000 }, { name: 'Onion', inMs: 190_000 }], ring: 1 })
    expect(alarmSig(c, L)).toBe('Rice:' + (L + 48_000) + ',Onion:' + (L + 190_000) + '|1')
  })
  it('no cook or no timers: an empty list, and the same signature', () => {
    expect(alarmJson(null, L)).toBe('{"run":[],"ring":0}'); expect(alarmJson(S.step, L)).toBe('{"run":[],"ring":0}'); expect(alarmSig(null, L)).toBe(alarmSig(S.step, L))
  })
})

describe('demoOp walks the whole cook', () => {
  it('start, 2 timers, both end, stop both, finish, split 60/40, log; log twice changes nothing', () => {
    let c: CookView | null = { ...S.demo, now: L }
    const op = (o: Parameters<typeof demoOp>[1], arg: Parameters<typeof demoOp>[2], t: number) => { c = demoOp(c!, o, arg, t, true); return c! }
    op('step', { i: 2 }, L); op('timer', { i: 2 }, L)
    expect(c!.timers).toHaveLength(1); expect(c!.timers[0].endsAt).toBe(L + 12_000) // fast: 720 s lasts 12 s
    op('step', { i: 4 }, L + 1000); op('timer', { i: 4 }, L + 1000)
    expect(running(c!, L + 2000)).toHaveLength(2); expect(ringing(c!, L + 20_000)).toHaveLength(2)
    op('timerStop', { name: 'Rice' }, L + 20_000); op('timerStop', { name: 'Onion' }, L + 20_000)
    expect(ringing(c!, L + 20_000)).toHaveLength(0)
    op('step', { i: 11 }, L + 21_000); expect(op('finish', {}, L + 22_000).stage).toBe('split')
    expect(op('split', { v: 0.9 }, L + 23_000).split).toBe(0.5); expect(op('split', { v: 0.6 }, L + 23_000).split).toBe(0.6)
    expect(op('log', {}, L + 24_000)).toMatchObject({ stage: 'logged', logged: { kcal: 1181, proteinG: 62 } })
    expect(op('log', {}, L + 25_000).stage).toBe('logged')
    expect(demoOp(c!, 'stop', {}, L, true)).toBeNull()
  })
  it('a timer on the wrong slide does nothing; a running timer is not restarted; skip only at the split; v1 finish ends', () => {
    expect(demoOp({ ...S.step }, 'timer', { i: 2 }, L, false)!.timers).toEqual([])
    const r = demoOp({ ...S.step, step: 2, reached: 2 }, 'timer', { i: 2 }, L, false)!
    expect(demoOp(r, 'timer', { i: 2 }, L + 5000, false)!.timers[0].endsAt).toBe(L + 720_000)
    expect(demoOp(S.step, 'skip', {}, L, false)).not.toBeNull(); expect(demoOp(S.split, 'skip', {}, L, false)).toBeNull(); expect(demoOp(S.v1, 'finish', {}, L, false)).toBeNull()
  })
  it('previewCook: a known key, else the step state, nothing without a key', () => {
    expect(previewCook('split')).toMatchObject({ stage: 'split' }); expect(previewCook('1')).toMatchObject({ step: 1 }); expect(previewCook(null)).toBeNull()
  })
})

describe('cookSig', () => {
  it('does not depend on key order: the voice card and the status read build the same cook with keys in different orders', () => {
    const c = { ...S.step, timers: [{ name: 'Rice', endsAt: L + 60_000, seconds: 720, slide: 2 }] } as CookView
    const flip = (v: unknown): unknown => (Array.isArray(v) ? v.map(flip) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, flip(x)])) : v)
    expect(cookSig(flip(c) as CookView, L)).toBe(cookSig(c, L))
    expect(cookSig({ ...c, step: c.step + 1 }, L)).not.toBe(cookSig(c, L)) // a real change still counts
  })
})
