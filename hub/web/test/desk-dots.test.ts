import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  DOTS, DOTS_HOLD_MS, DOTS_PREVIEWS, dotsAlive, dotsBegin, dotsClock, dotsInk, dotsMood, dotsSecs, dotsText, dotsView, isDots, previewDots, runDotsDemo, dotsBox, dotsDown, dotsGeom, dotsLabel, dotsLayout, dotsMove, dotsPointer, dotsTick, dotsUp, enterT, newDots, newInput, segDist,
  type DotsInput, type DotsResult, type DotsView, type DotsLayout, type DotsPointer, type DotsRun, type DotsStep, type Pt,
} from '../src/desk/dots'

import { sceneAlive, sceneDots, sceneHold, sceneMood, sceneOf } from '../src/desk/c4'
import { DotsBoard } from '../src/desk/DotsPanel'
import { menuView } from '../src/desk/menu'

const SCREENS: [number, number][] = [[412, 915], [915, 412], [375, 812]]

describe('dots: labels, box, geometry', () => {
  it('dotsLabel', () => {
    expect(Array.from({ length: 25 }, (_, i) => dotsLabel(i)).join(' ')).toBe('1 A 2 B 3 C 4 D 5 E 6 F 7 G 8 H 9 I 10 J 11 K 12 L 13')
  })
  it('dotsBox and dotsGeom', () => {
    const a = dotsBox(375, 812)
    expect(a).toEqual({ w: 360, h: 722 })
    expect(dotsGeom(a.w, a.h).r).toBe(23)
    const b = dotsBox(412, 915)
    expect(b.w).toBeCloseTo(395.52, 2); expect(b.h).toBeCloseTo(816.12, 2)
    expect(dotsGeom(b.w, b.h).r).toBe(26)
    const c = dotsBox(915, 412)
    expect(c.w).toBeCloseTo(747.27, 1); expect(c.h).toBeCloseTo(397.41, 1)
    expect(dotsGeom(c.w, c.h).r).toBe(25)
  })
})

// Fairness: every number is a literal here, not read from DOTS.
function unfair(lay: DotsLayout | null): string | null {
  if (!lay) return 'null layout'
  const { pts, g } = lay, r = g.r, n = pts.length, e = 1e-6
  if (n !== lay.n) return 'count'
  if (2 * r < 44) return 'circle under 44 px'
  for (const p of pts) if (p.x < r + 2 - e || p.x > g.w - r - 2 + e || p.y < r + 2 - e || p.y > g.h - r - 2 + e) return 'inside the board'
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) < 2.4 * r - e) return 'gap 2.4 r'
  for (let k = 0; k < n; k++) for (let j = 0; j < n - 1; j++) if (k !== j && k !== j + 1 && segDist(pts[k], pts[j], pts[j + 1]) < 1.35 * r - e) return 'margin 1.35 r'
  let len = 0
  for (let j = 0; j < n - 1; j++) { const d = Math.hypot(pts[j + 1].x - pts[j].x, pts[j + 1].y - pts[j].y); if (d < 0.8 * g.cell - e) return 'step 0.8 cell'; len += d }
  if (n === 25 && (len / g.cell < 38 - e || len / g.cell > 42 + e)) return 'path 38 to 42 cells'
  return null
}

describe('dots: layout fairness (external check)', () => {
  it('1000 seeds on each of 3 screens are all fair', () => {
    const failures: string[] = [], ok: number[] = [], tries: number[] = []
    for (const [vw, vh] of SCREENS) {
      const { w, h } = dotsBox(vw, vh)
      let good = 0
      for (let seed = 1; seed <= 1000; seed++) {
        const lay = dotsLayout(w, h, 25, seed), bad = unfair(lay)
        if (bad) failures.push(`${vw}x${vh} seed ${seed}: ${bad}`)
        else { good++; tries.push(lay!.tries) }
      }
      ok.push(good)
    }
    console.log(`dots fair: 412x915 ${ok[0]}/1000, 915x412 ${ok[1]}/1000, 375x812 ${ok[2]}/1000 (tries avg ${(tries.reduce((a, b) => a + b, 0) / tries.length).toFixed(2)}, max ${Math.max(...tries)})`)
    expect(failures.slice(0, 5)).toEqual([])
    expect(failures).toEqual([])
  }, 120_000)
  it('practice layouts of 8 keep the gap and the margin', () => {
    const failures: string[] = []
    for (const [vw, vh] of SCREENS) {
      const { w, h } = dotsBox(vw, vh)
      for (let seed = 1; seed <= 1000; seed++) {
        const lay = dotsLayout(w, h, 8, seed), bad = unfair(lay)
        if (bad) failures.push(`${vw}x${vh} seed ${seed}: ${bad}`)
      }
    }
    expect(failures.slice(0, 5)).toEqual([])
  }, 120_000)
  it('same seed same layout, other seed other layout, a tiny board none', () => {
    const { w, h } = dotsBox(412, 915)
    expect(dotsLayout(w, h, 25, 5)).toEqual(dotsLayout(w, h, 25, 5))
    expect(dotsLayout(w, h, 25, 1)!.pts).not.toEqual(dotsLayout(w, h, 25, 2)!.pts)
    expect(dotsLayout(120, 120, 25, 1)).toBeNull()
  })
})

// ---- Task 2: hit test, pointer rules, clock
type Row = DotsStep['rows'][number]
type Join = Extract<Row, { k: 'join' | 'error' }>
function stroke(run: DotsRun, pts: Pt[], t0: number, o: { down?: boolean; stepPx?: number; ms?: number } = {}) {
  const rows: Row[] = [], stepPx = o.stepPx ?? 10, ms = o.ms ?? 8
  let over: DotsStep['over'] = null, t = t0
  const take = (s: DotsStep) => { rows.push(...s.rows); if (s.over) over = s.over }
  if (o.down !== false) take(dotsDown(run, pts[0].x, pts[0].y, t))
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / stepPx))
    for (let k = 1; k <= n; k++) { t += ms; take(dotsMove(run, a.x + ((b.x - a.x) * k) / n, a.y + ((b.y - a.y) * k) / n, t)) }
  }
  return { rows, over: over as DotsResult | null, t }
}
const BOX = dotsBox(412, 915)
const fresh = (seed: number, practice = false, box = BOX) => { const run = newDots({ seed }); dotsBegin(run, box.w, box.h, practice); return run }
const manual = (pts: Pt[]): DotsRun => { const run = newDots(); run.lay = { n: pts.length, seed: 1, g: { w: 400, h: 200, cell: 60, r: 23 }, pts, len: 0, tries: 1 }; run.phase = 'armed'; return run }
const kinds = (rows: Row[]) => rows.map((x) => x.k)

describe('dots: enterT', () => {
  const c = { x: 100, y: 0 }
  it('the first crossing, inside, short, away, zero length', () => {
    expect(enterT({ x: 100, y: 5 }, { x: 300, y: 5 }, c, 23)).toBe(0)
    expect(enterT({ x: 0, y: 0 }, { x: 200, y: 0 }, c, 23)).toBeCloseTo(77 / 200, 9)
    expect(enterT({ x: 0, y: 0 }, { x: 50, y: 0 }, c, 23)).toBeNull()
    expect(enterT({ x: 0, y: 0 }, { x: -50, y: 0 }, c, 23)).toBeNull()
    expect(enterT({ x: 0, y: 0 }, { x: 0, y: 0 }, c, 23)).toBeNull()
  })
})

describe('dots: hit test (external check)', () => {
  it('200 seeds: straight strokes in order give 0 errors and 25 of 25', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const run = fresh(seed), r = run.lay!.g.r
      const s = stroke(run, run.lay!.pts, 1000)
      expect([seed, run.errors, run.joined, run.phase, s.over?.n]).toEqual([seed, 0, 25, 'done', 25])
      const joins = s.rows.filter((x) => x.k === 'join') as Join[]
      expect(joins).toHaveLength(25)
      expect(joins.every((j) => j.d <= r)).toBe(true)
      expect(run.ink).toHaveLength(24)
    }
  })
  it('a wrong core: one error, the line goes back, nothing more until he is back on circle 5', () => {
    const run = fresh(1), P = run.lay!.pts, r = run.lay!.g.r
    stroke(run, P.slice(0, 5), 0)
    expect(run.joined).toBe(5)
    const wrong = P.map((_, k) => k).filter((k) => k >= 6)
    const k1 = wrong.find((k) => segDist(P[5], P[4], P[k]) > r + 2)!
    const k2 = wrong.find((k) => k !== k1 && segDist(P[4], P[k1], P[k]) > r + 2)!
    const k3 = wrong.find((k) => k !== k1 && k !== k2 && segDist(P[4], P[k2], P[k]) > r + 2)!
    expect([k1, k2, k3].every((k) => k !== undefined)).toBe(true)
    const s1 = stroke(run, [P[4], P[k1]], 100, { down: false })
    const errs = s1.rows.filter((x) => x.k === 'error') as Join[]
    expect(errs).toHaveLength(1)
    expect(errs[0].d).toBeGreaterThan(r)
    expect(run).toMatchObject({ errors: 1, live: false, tail: [], joined: 5 })
    expect(run.wrongI).toBeGreaterThanOrEqual(6)
    const s2 = stroke(run, [P[k1], P[k2], P[k3]], 200, { down: false })
    expect(kinds(s2.rows)).toEqual([])
    expect(run.errors).toBe(1)
    stroke(run, [P[k3], P[4]], 300, { down: false })
    expect(run.live).toBe(true)
    stroke(run, [P[4], P[5]], 400, { down: false })
    expect(run.joined).toBe(6)
    expect(run.errors).toBe(1)
  })
  it('a hovering pen (buttons 0) joins nothing', () => {
    const run = fresh(2), inp = newInput(), P = run.lay!.pts
    for (const p of P) expect(dotsPointer(inp, 'move', { id: 1, type: 'pen', button: -1, buttons: 0, t: 1 })).toBeNull()
    expect(run.joined).toBe(0); expect(run.phase).toBe('armed')
  })
  it('a lift then a down on the next circle: no join, a nudge for 1200 ms', () => {
    const run = fresh(3), P = run.lay!.pts
    stroke(run, P.slice(0, 3), 0)
    dotsUp(run)
    const s = dotsDown(run, P[3].x, P[3].y, 1000)
    expect(s.rows).toEqual([]); expect(run.joined).toBe(3); expect(run.nudge).toBe(true)
    dotsTick(run, 2199); expect(run.nudge).toBe(true)
    dotsTick(run, 2200); expect(run.nudge).toBe(false)
  })
  it('a lift mid-way takes the stretch off with no error; a new stroke from the last circle goes on', () => {
    const run = fresh(4), P = run.lay!.pts
    stroke(run, [...P.slice(0, 3), { x: (P[2].x + P[3].x) / 2, y: (P[2].y + P[3].y) / 2 }], 0)
    expect(run.live).toBe(true); expect(run.tail.length).toBeGreaterThan(2)
    expect(dotsUp(run)).toBe(true)
    expect(run).toMatchObject({ tail: [], live: false, errors: 0, joined: 3 })
    stroke(run, [P[2], P[3]], 5000)
    expect(run.joined).toBe(4)
  })
  it('one long sample pair from circle 1 to circle 2 joins circle 2', () => {
    const run = fresh(5), P = run.lay!.pts
    dotsDown(run, P[0].x, P[0].y, 0)
    dotsMove(run, P[1].x, P[1].y, 50)
    expect(run.joined).toBe(2)
  })
  it('on one segment: the next circle then a wrong core gives join then error; a wrong core first gives error only', () => {
    const a = manual([{ x: 50, y: 100 }, { x: 150, y: 100 }, { x: 150, y: 180 }, { x: 250, y: 100 }])
    dotsDown(a, 50, 100, 0)
    expect(kinds(dotsMove(a, 300, 100, 100).rows)).toEqual(['join', 'error'])
    const b = manual([{ x: 50, y: 100 }, { x: 250, y: 100 }, { x: 150, y: 100 }, { x: 150, y: 20 }])
    dotsDown(b, 50, 100, 0)
    expect(kinds(dotsMove(b, 300, 100, 100).rows)).toEqual(['error'])
  })
  it('armed: sliding into circle 1 joins it and starts the clock at that sample; a down outside gives a nudge', () => {
    const run = fresh(6), P = run.lay!.pts
    dotsDown(run, P[0].x + 90, P[0].y, 10)
    expect(run.nudge).toBe(true); expect(run.joined).toBe(0)
    dotsMove(run, P[0].x, P[0].y, 77)
    expect(run).toMatchObject({ phase: 'playing', t0: 77, joined: 1 })
  })
  it('the clock: result ms is the last join minus the first, the cap at 300 s, sec steps once a second', () => {
    const run = fresh(7), P = run.lay!.pts
    const s = stroke(run, P, 1000)
    const last = s.rows.filter((x) => x.k === 'join').at(-1) as Join
    expect(run.result!.ms).toBe(last.t)
    expect(run.t0).toBe(1000)
    const c = fresh(8), Q = c.lay!.pts
    dotsDown(c, Q[0].x, Q[0].y, 0)
    expect(dotsMove(c, Q[0].x + 1, Q[0].y, 300_000).over).toEqual({ ms: 300_000, errors: 0, n: 1 })
    expect(c.phase).toBe('done')
    const d = fresh(9), R = d.lay!.pts
    dotsDown(d, R[0].x, R[0].y, 0)
    expect(dotsTick(d, 300_000).over).toEqual({ ms: 300_000, errors: 0, n: 1 })
    const e = fresh(10), S = e.lay!.pts
    dotsDown(e, S[0].x, S[0].y, 0)
    expect([999, 1000, 1500, 2000].map((t) => dotsTick(e, t).draw)).toEqual([false, true, false, true])
    expect(e.sec).toBe(2)
  })
  it('practice: 8 joins end in count, rows are practice, begin after 4000 ms; a new begin resets', () => {
    const run = fresh(11, true), P = run.lay!.pts
    expect(P).toHaveLength(8); expect(run.phase).toBe('practice')
    const s = stroke(run, P, 0)
    expect(run.phase).toBe('count'); expect(s.over).toBeNull()
    expect(s.rows.every((x) => x.k === 'start' || x.practice === true)).toBe(true)
    expect(dotsTick(run, run.countAt + 3999).begin).toBe(false)
    expect(dotsTick(run, run.countAt + 4000).begin).toBe(true)
    run.errors = 2
    dotsBegin(run, BOX.w, BOX.h, false)
    expect(run).toMatchObject({ errors: 0, t0: null, phase: 'armed', joined: 0 })
    expect(run.lay!.n).toBe(25)
  })
  it('a board with no fair layout: fail row, the phase stays', () => {
    const run = newDots({ seed: 1 })
    expect(dotsBegin(run, 120, 120, false)).toMatchObject({ k: 'start', fail: true })
    expect(run.phase).toBe('ready')
  })
  it('a seed with no fair layout falls back to the next seed and the start row logs the seed used', () => {
    const { w, h } = BOX, old = DOTS.ATTEMPTS
    try {
      ;(DOTS as { ATTEMPTS: number }).ATTEMPTS = 1
      let seed = 1
      const bad = (s: number) => dotsLayout(w, h, 25, s) === null
      while (!(bad(seed) && [1, 2, 3, 4, 5].some((k) => !bad(seed + k)))) seed++
      expect(seed).toBeLessThan(500)
      const run = newDots({ seed })
      const row = dotsBegin(run, w, h, false)
      expect(row).toMatchObject({ k: 'start', n: 25 })
      expect((row as { seed: number }).seed).toBeGreaterThan(seed)
      expect((row as { seed: number }).seed).toBeLessThanOrEqual(seed + 5)
      expect(run.lay!.seed).toBe((row as { seed: number }).seed)
      expect(run.lay).toEqual(dotsLayout(Math.floor(w), Math.floor(h), 25, (row as { seed: number }).seed)) // dotsBegin works in whole px (review P2)
      expect((row as { fail?: true }).fail).toBeUndefined()
    } finally { (DOTS as { ATTEMPTS: number }).ATTEMPTS = old }
  })
})

describe('dots: pointer rules', () => {
  const P = (o: Partial<DotsPointer>): DotsPointer => ({ id: 1, type: 'touch', button: 0, buttons: 1, t: 1000, ...o })
  const pen = (o: Partial<DotsPointer> = {}) => P({ type: 'pen', id: 9, ...o })
  it('pen swaps a finger; a finger never swaps a pen; palm window; buttons', () => {
    const i1: DotsInput = newInput()
    expect(dotsPointer(i1, 'down', P({ id: 1 }))).toBe('down')
    expect(dotsPointer(i1, 'down', pen())).toBe('swap')
    expect(dotsPointer(i1, 'down', P({ id: 2 }))).toBeNull()
    const i2 = newInput()
    dotsPointer(i2, 'move', pen({ buttons: 0, t: 1000 }))
    expect(dotsPointer(i2, 'down', P({ id: 3, t: 1300 }))).toBeNull()
    expect(dotsPointer(i2, 'down', P({ id: 3, t: 1600 }))).toBe('down')
    expect(dotsPointer(newInput(), 'move', pen({ buttons: 0 }))).toBeNull()
    expect(dotsPointer(newInput(), 'down', P({ button: 2 }))).toBeNull()
    const i3 = newInput()
    dotsPointer(i3, 'down', P({ id: 1 }))
    expect(dotsPointer(i3, 'up', P({ id: 2 }))).toBeNull()
    expect(dotsPointer(i3, 'move', P({ id: 1 }))).toBe('move')
    expect(dotsPointer(i3, 'up', P({ id: 1, buttons: 0 }))).toBe('up')
    expect(i3.active).toBeNull()
  })
})

// ---- Task 3: the phone's picture on the page
const pvw = (name: string, vw = 412, vh = 915): DotsView => previewDots('?game=dots&state=' + name, false, vw, vh)!
describe('dots: the phone picture', () => {
  const play = { game: 'dots', state: 'play', g: 3, best: 47300, by: 'again' }
  it('junk leaves the picture; off removes only a dots picture; a round draws nothing', () => {
    const v = dotsView(null, play, 5) as DotsView
    expect(v).toEqual({ game: 'dots', state: 'play', g: 3, best: 47300, ms: 0, errors: 0, n: 0, isNew: false, why: null, by: 'again', at: 5 })
    for (const junk of [{ game: 'dots', state: 'over' }, { game: 'dots', state: 'over', ms: 300_001, errors: 0, n: 25 }, { game: 'dots', state: 'over', ms: 5, errors: 0, n: 26 },
      { game: 'dots', state: 'over', ms: 5, errors: 1000, n: 5 }, { game: 'dots', state: 'dance' }, { game: 'dots', state: 'round', k: 'join' }, null, 7, { game: 'rps' }]) expect(dotsView(v, junk, 9)).toBe(v)
    expect(dotsView(v, { game: 'dots', state: 'off' }, 9)).toBeNull()
    expect(dotsView('other', { game: 'dots', state: 'off' }, 9)).toBe('other')
  })
  it('the whole play, over and cancelled pictures', () => {
    expect(dotsView(null, { game: 'dots', state: 'over', g: 2, ms: 47312, errors: 1, n: 25, best: 47312, new: true, by: 'menu' }, 7)).toEqual({ game: 'dots', state: 'over', g: 2, best: 47312, ms: 47312, errors: 1, n: 25, isNew: true, why: null, by: 'menu', at: 7 })
    expect(dotsView(null, { game: 'dots', state: 'cancelled', g: 2, why: 'idle', ms: 99 }, 7)).toMatchObject({ state: 'cancelled', why: 'idle', ms: 0, n: 0, isNew: false })
    expect(dotsView(null, { game: 'dots', state: 'play', g: -1, best: 300_001, by: 'pumps' }, 1)).toMatchObject({ g: 0, best: 0, by: null })
  })
  it('hold times, sticky, mood', () => {
    expect(DOTS_HOLD_MS).toEqual({ play: 35_000, over: 12_000, cancelled: 3000 })
    const v = dotsView(null, play, 0) as DotsView
    expect(dotsAlive(v, 34_999)).toBe(true); expect(dotsAlive(v, 35_000)).toBe(false)
    expect(dotsAlive({ ...v, sticky: true }, 1e12)).toBe(true)
    expect(dotsMood(v)).toBe('calm'); expect(dotsMood({ ...v, state: 'cancelled' })).toBeUndefined()
  })
  it('the scene routes dots events and keeps them through another game', () => {
    const v = sceneOf(null, play, 100)!
    expect(isDots(v)).toBe(true)
    expect(sceneOf(v, { game: 'rps', state: 'junk' }, 200)).toBe(v)
    expect(sceneOf(v, { game: 'ttt', state: 'off' }, 200)).toBe(v)
    expect(sceneOf(v, { game: 'dots', state: 'round', k: 'join' }, 200)).toBe(v)
    expect(sceneOf(v, { game: 'dots', state: 'off' }, 200)).toBeNull()
    expect(sceneOf(menuView(null, { game: 'menu', state: 'open', cur: 0, fill: 0, at: 1 }, 1), play, 2)).toMatchObject({ game: 'dots' })
    expect(sceneDots(v)).toBe(0); expect(sceneHold(v)).toBe(35_000); expect(sceneMood(v)).toBe('calm')
    expect(sceneAlive(v, 100 + 34_000)).toBe(true)
  })
  it('previews: the 17 names, the null cases, the app, the demo', () => {
    expect([...DOTS_PREVIEWS]).toEqual(['ready', 'readybest', 'practice', 'practicewrong', 'count', 'armed', 'playing', 'wrong', 'nudge', 'lifted', 'done', 'donecap', 'over', 'overbest', 'overcap', 'cancelled', 'cancelledcamera'])
    expect(previewDots('?game=dots', true, 375, 812)).toBeNull()
    expect(previewDots('?game=edge', false, 375, 812)).toBeNull()
    expect(previewDots('?game=dots&demo=1', false, 375, 812)).toBeNull()
    expect(previewDots('?game=dots&state=nope', false, 375, 812)).toBeNull()
    expect(previewDots('?game=dots', false, 40, 40)).toBeNull()
    expect(previewDots('?game=dots', false, 375, 812)!.pv!.phase).toBe('ready')
    expect(previewDots('?game=dots', false)!.pv!.phase).toBe('ready')
    for (const n of DOTS_PREVIEWS) expect(previewDots('?game=dots&state=' + n, false, 375, 812)).toMatchObject({ game: 'dots', sticky: true, g: 1, by: 'menu', at: 0 })
  })
  it('every text at most 20 characters on both screens', () => {
    for (const [vw, vh] of [[375, 812], [915, 412]]) for (const n of DOTS_PREVIEWS) {
      const v = pvw(n, vw, vh), t = dotsText(v, v.pv ?? ({} as never))
      for (const s of [t.big, ...t.lines, t.small, t.status, t.hint]) expect([n, s.length <= 20]).toEqual([n, true])
    }
    const v = pvw('lifted'), run = { ...v.pv!, joined: 24, wrongI: 20 }
    const t = dotsText(v, run)
    expect(t).toMatchObject({ status: 'Not that one', hint: 'Go back to L' }); expect(t.hint.length).toBeLessThanOrEqual(20)
    expect(dotsText(v, { ...run, wrongI: -1, nudge: true }).status).toBe('Draw from L')
  })
  it("the table's words for each preview", () => {
    const tx = (n: string) => { const v = pvw(n); return dotsText(v, v.pv ?? ({} as never)) }
    expect(tx('ready')).toMatchObject({ big: 'Join the Dots', lines: ['One line: 1-A-2-B-3…', 'Pen or finger', 'Wrong dot costs time', 'About 2 min', 'Tap 1 to start'], small: '' })
    expect(tx('ready').say).toBe('Join the Dots. Draw one line through the dots in order: 1, A, 2, B, 3, C and so on. Practice comes first. Tap 1 to start.')
    expect(tx('readybest').small).toBe('Best 47.3 s')
    expect(tx('practice')).toMatchObject({ status: 'Practice', hint: '1-A-2-B-3-C-4-D', say: 'Practice. Draw from 1 to A to 2 to B, up to D.' })
    expect(tx('practicewrong')).toMatchObject({ status: 'Not that one', hint: 'Go back to 1' })
    expect(tx('count')).toMatchObject({ big: 'Now it counts', lines: ['1 to 13 and A to L', 'Clock starts at 1', 'No hints this time'] })
    expect(tx('armed')).toMatchObject({ status: 'Touch 1', hint: 'Clock starts', say: 'Touch 1 to start the clock.' })
    expect(tx('playing')).toMatchObject({ status: '0:23', hint: '', say: '' })
    expect(tx('wrong')).toMatchObject({ status: 'Not that one', hint: 'Go back to 5', say: 'Not that one.' })
    expect(tx('nudge')).toMatchObject({ status: 'Draw from 5', hint: '' })
    expect(tx('lifted')).toMatchObject({ status: '0:23' })
    expect(tx('done')).toMatchObject({ big: '47.3 s', lines: ['1 error'], say: '' })
    expect(tx('donecap')).toMatchObject({ big: "Time's up", lines: ['17 of 25 joined'] })
    expect(tx('over')).toMatchObject({ big: '47.3 s', lines: ['1 error', 'Best 47.3 s', 'New best'], small: 'Thumbs up: again', say: 'Your time: 47.3 seconds. 1 error. Best 47.3 seconds. New best.' })
    expect(tx('overbest')).toMatchObject({ big: '52.1 s', lines: ['No errors', 'Best 47.3 s'] })
    expect(tx('overcap')).toMatchObject({ big: "Time's up", lines: ['17 of 25 joined', 'Best 47.3 s'], say: "Time's up. 17 of 25 joined." })
    expect(tx('cancelled')).toMatchObject({ big: 'Game stopped', lines: ['No touch for a while'], say: 'Game stopped.' })
    expect(tx('cancelledcamera').lines).toEqual(['My camera is off'])
    const run = pvw('lifted').pv!
    expect(dotsText(pvw('armed'), { ...run, phase: 'armed', joined: 0, nudge: true }).status).toBe('Start at 1')
    expect(dotsText(pvw('over'), {} as never).lines).toContain('New best')
    expect(dotsText({ ...pvw('over'), errors: 3 }, {} as never).lines[0]).toBe('3 errors')
  })
  it('seconds, clock, ink, demo', () => {
    expect(dotsSecs(47312)).toBe('47.3 s'); expect(dotsClock(83)).toBe('1:23'); expect(dotsClock(5)).toBe('0:05')
    expect(dotsInk([[1, 2, 3.26, 4]])).toBe('M1.0 2.0 L3.3 4.0'); expect(dotsInk([])).toBe('')
    expect(dotsInk([[1, 2, 3, 4], [3, 4, 5, 6]])).toBe('M1.0 2.0 L3.0 4.0 M3.0 4.0 L5.0 6.0')
    const got: unknown[] = []
    ;(globalThis as { window?: unknown }).window = { dispatchEvent: (e: { detail: unknown }) => got.push(e.detail) }
    ;(globalThis as { CustomEvent?: unknown }).CustomEvent ??= class { detail: unknown; constructor(_: string, o: { detail: unknown }) { this.detail = o.detail } }
    runDotsDemo((fn) => fn())
    delete (globalThis as { window?: unknown }).window
    expect(got).toEqual([{ game: 'dots', state: 'play', g: 1, best: 0, by: 'menu', at: 0 }])
  })
})

// ---- Task 4: the board
type Node = { type: unknown; props: Record<string, any> } // eslint-disable-line @typescript-eslint/no-explicit-any
const walk = (n: unknown, out: Node[] = []): Node[] => {
  if (Array.isArray(n)) n.forEach((c) => walk(c, out))
  else if (n && typeof n === 'object') {
    const v = n as Node
    if (typeof v.type === 'function') return walk((v.type as (p: unknown) => unknown)(v.props), out)
    out.push(v); walk(v.props?.children, out)
  }
  return out
}
const board = (name: string, h: Partial<Parameters<typeof DotsBoard>[0]> = {}) => {
  const v = pvw(name)
  return DotsBoard({ view: v, run: v.pv ?? newDots(), onMenu: () => {}, onStart: () => {}, ...h }) as unknown as Node
}
const ofClass = (n: Node, cls: string) => walk(n).filter((x) => String(x.props?.class ?? '').split(' ').includes(cls))
const text = (n: Node): string => walk(n.props.children).filter((x) => typeof x.props?.children === 'string').map((x) => x.props.children).join('|')
const dots = (n: Node) => ofClass(n, 'desk-dots-dot')
const label = (d: Node) => walk(d).find((x) => x.type === 'text')!.props.children

describe('DotsBoard', () => {
  it('the root: class, state and phase', () => {
    for (const name of DOTS_PREVIEWS) {
      const b = board(name), v = pvw(name)
      expect(b.props.class).toBe('desk-game desk-dots')
      expect(b.props['data-state']).toBe(v.state)
      expect(b.props['data-phase']).toBe(v.state === 'play' ? v.pv!.phase : v.state)
    }
  })
  it('practice: 8 circles 1 A 2 B 3 C 4 D, 3 on, the third anchored', () => {
    const d = dots(board('practice'))
    expect(d.map(label)).toEqual(['1', 'A', '2', 'B', '3', 'C', '4', 'D'])
    expect(d.filter((x) => x.props['data-on'] !== undefined)).toHaveLength(3)
    expect(d.map((x) => x.props['data-anchor'] !== undefined)).toEqual([false, false, true, false, false, false, false, false])
  })
  it('armed: one circle', () => { expect(dots(board('armed')).map(label)).toEqual(['1']) })
  it('playing: 25 circles, 9 on, no anchor, a tail, ink starts with M', () => {
    const b = board('playing'), d = dots(b)
    expect(d).toHaveLength(25)
    expect(d.filter((x) => x.props['data-on'] !== undefined)).toHaveLength(9)
    expect(d.some((x) => x.props['data-anchor'] !== undefined)).toBe(false)
    expect(ofClass(b, 'desk-dots-tail')[0].props.points).not.toBe('')
    expect(ofClass(b, 'desk-dots-ink')[0].props.d.startsWith('M')).toBe(true)
  })
  it('lifted: the anchor is circle 8 only', () => {
    expect(dots(board('lifted')).flatMap((x, i) => (x.props['data-anchor'] !== undefined ? [i] : []))).toEqual([8])
  })
  it('wrong: circle 15 and the root, with the words', () => {
    const b = board('wrong')
    expect(dots(b).flatMap((x, i) => (x.props['data-wrong'] !== undefined ? [i] : []))).toEqual([15])
    expect(b.props['data-wrong']).toBe('')
    expect(ofClass(b, 'desk-dots-status')[0].props.children).toBe('Not that one')
    expect(ofClass(b, 'desk-dots-hint')[0].props.children).toBe('Go back to 5')
    expect(ofClass(board('nudge'), 'desk-dots-status')[0].props.children).toBe('Draw from 5')
  })
  it('ready: the start button and a board with no svg', () => {
    const b = board('ready'), go = ofClass(b, 'desk-dots-go')
    expect(go).toHaveLength(1); expect(go[0].props.children).toBe('1'); expect(go[0].props['aria-label']).toBe('Start')
    expect(ofClass(b, 'desk-dots-board')).toHaveLength(1)
    expect(walk(b).some((x) => x.type === 'svg')).toBe(false)
  })
  it('count and done have no status span; over has no board', () => {
    for (const n of ['count', 'done']) expect(ofClass(board(n), 'desk-dots-status')).toHaveLength(0)
    const o = board('over')
    expect(ofClass(o, 'desk-dots-board')).toHaveLength(0)
    expect(o.props['data-ms']).toBe(47300); expect(o.props['data-errors']).toBe(1)
  })
  it('over has the Again button (48 px class), whose click stops propagation and calls onAgain; no other state has it', () => {
    const calls: string[] = []
    const b = board('over', { onAgain: () => calls.push('again') })
    const a = ofClass(b, 'desk-dots-again')
    expect(a).toHaveLength(1); expect(a[0].props['aria-label']).toBe('Again'); expect(a[0].props.children).toBe('Again')
    a[0].props.onClick({ stopPropagation: () => calls.push('stop-prop') })
    expect(calls).toEqual(['stop-prop', 'again'])
    for (const n of DOTS_PREVIEWS) if (!['over', 'overbest', 'overcap'].includes(n)) expect(ofClass(board(n), 'desk-dots-again'), n).toHaveLength(0)
    for (const n of ['over', 'overbest', 'overcap']) expect(ofClass(board(n), 'desk-dots-again'), n).toHaveLength(1)
  })
  it('cancelled has only Menu; the others have it too', () => {
    expect(walk(board('cancelled')).filter((x) => x.type === 'button').map((x) => x.props['aria-label'])).toEqual(['Open the menu'])
    expect(walk(board('playing')).filter((x) => x.type === 'button')).toHaveLength(1)
  })
  it('start and stop handlers stop propagation; the board carries the four pointer handlers', () => {
    const calls: string[] = []
    const b = board('ready', { onStart: () => calls.push('start'), onMenu: () => calls.push('menu') })
    const ev = { stopPropagation: () => calls.push('stop-prop') }
    ofClass(b, 'desk-dots-go')[0].props.onClick(ev)
    walk(b).find((x) => x.props['aria-label'] === 'Open the menu')!.props.onClick(ev)
    expect(calls).toEqual(['stop-prop', 'start', 'stop-prop', 'menu'])
    const fn = () => {}, p = board('playing', { onDown: fn, onMove: fn, onUp: fn, onRootDown: fn })
    const bd = ofClass(p, 'desk-dots-board')[0].props
    expect([bd.onPointerDown, bd.onPointerMove, bd.onPointerUp, bd.onPointerCancel]).toEqual([fn, fn, fn, fn])
    expect(p.props.onPointerDown).toBe(fn)
  })
  it('DeskScreen has the dots icon', () => { expect(readFileSync(new URL('../src/desk/DeskScreen.tsx', import.meta.url), 'utf8')).toContain('id="desk-s-dots"') })
})

describe('dots-fit.mjs', () => {
  it('its STATES list equals DOTS_PREVIEWS', () => {
    const src = readFileSync(new URL('../../scripts/dots-fit.mjs', import.meta.url), 'utf8')
    const m = /const STATES = \[([^\]]*)\]/.exec(src)!
    expect(m[1].split(',').map((s) => s.trim().replace(/'/g, ''))).toEqual([...DOTS_PREVIEWS])
  })
})

describe('dots: the start row replays the layout (review P2)', () => {
  it('seed + w + h from the row rebuild the same circles, for a fractional board', () => {
    const run = newDots({ seed: 7 })
    const row = dotsBegin(run, 395.52, 816.12, false) as { seed: number; w: number; h: number; n: number }
    expect(dotsLayout(row.w, row.h, row.n, row.seed)!.pts).toEqual(run.lay!.pts)
  })
})
