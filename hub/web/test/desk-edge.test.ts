import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  EDGE, EDGE_HOLD_MS, EDGE_PREVIEWS, edgeAlive, edgeCanStart, edgeFrame, edgeMood, edgeShape, edgeSpot, edgeStart, edgeText, edgeView, isEdge, newRun, newStair, previewEdge, runOf,
  stairScore, stairStep, type EdgeRun, type EdgeView, type Stair,
} from '../src/desk/edge'
import { EdgeBoard } from '../src/desk/EdgePanel'
import { sceneAlive, sceneDots, sceneHold, sceneMood, sceneOf } from '../src/desk/c4'
import { menuView } from '../src/desk/menu'

const mulberry32 = (a: number) => () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const run = (s: Stair, answers: boolean[]) => answers.reduce((st, ok) => stairStep(st, ok), s)

describe('stairStep: the staircase', () => {
  it('a perfect player goes 30, 15, 8, 4, 2, 1, 1', () => {
    let s = newStair()
    const seen = [s.level]
    for (let i = 0; i < 6; i++) { s = stairStep(s, true); seen.push(s.level) }
    expect(seen).toEqual([30, 15, 8, 4, 2, 1, 1])
    expect(s.points).toEqual([]) // a clamped step is not a reversal
  })
  it('a wrong first round goes 30 to 60 with no reversal', () => {
    const s = stairStep(newStair(), false)
    expect(s).toMatchObject({ level: 60, wrongs: 1, opening: true, points: [], dir: 1 })
    expect(stairStep(s, false).level).toBe(60) // the ceiling
  })
  it('the opening ends at the 2nd wrong; then 3 right go down by 0.8 and 1 wrong goes up by 1.25', () => {
    let s = run(newStair(), [true, false, false]) // 30 15 30 60
    expect(s).toMatchObject({ level: 60, opening: false })
    s = run(s, [true, true, true])
    expect(s.level).toBe(48)
    expect(stairStep(s, false).level).toBe(60)
  })
  it('a reversal in rounds 1-4 is a point but not counted; later ones count', () => {
    const s = run(newStair(), [true, false]) // 30 15 30: reversal at 15, round 2
    expect(s.points).toEqual([15])
    expect(s.counted).toBe(0)
    const t = run(newStair(), [true, true, true, true, false]) // 30 15 8 4 2 4: the reversal is in round 5
    expect(t.points).toEqual([2])
    expect(t.counted).toBe(1)
  })
  it('the T = 4 player ends at round 14 with the points the plan traced', () => {
    let s = newStair()
    while (!s.done) s = stairStep(s, s.level >= 4)
    expect(s.round).toBe(14)
    expect(s.points).toEqual([2, 4, 2, 4, 3, 4])
    expect(stairScore(s)).toBe(3.25)
  })
  it('fewer than 4 points: the score is the level', () => {
    const s = run(newStair(), [true, true])
    expect(stairScore(s)).toBe(s.level)
  })
  it('ends at 20 rounds', () => {
    let s = newStair()
    for (let i = 0; i < 20; i++) s = stairStep(s, true)
    expect(s.done).toBe(true)
    expect(s.round).toBe(20)
  })
})

describe('the simulated player (the external check)', () => {
  const sim = (T: number, seed: number) => {
    const rand = mulberry32(seed)
    let s = newStair()
    while (!s.done) s = stairStep(s, s.level >= T ? true : rand() < 0.5 && rand() < 0.125)
    return stairScore(s)
  }
  it('scores within 25% of T in at least 90 of 100 seeded games, for T = 4, 8, 15', () => {
    const got = [4, 8, 15].map((T) => { let n = 0; for (let seed = 1; seed <= 100; seed++) if (Math.abs(sim(T, seed) - T) <= 0.25 * T) n++; return n })
    console.log(`edge sim: T4 ${got[0]}/100, T8 ${got[1]}/100, T15 ${got[2]}/100`)
    for (const n of got) expect(n).toBeGreaterThanOrEqual(90)
  })
})

// A fake clock: one call is one display frame.
const FR = 1000 / 60
function rig(o?: { dt?: number; fixed?: number; auto?: boolean; rand?: () => number }) {
  const dt = o?.dt ?? FR
  const r = newRun({ fixed: o?.fixed, auto: o?.auto, rand: o?.rand ?? mulberry32(7) })
  let t = 1000
  const frame = () => { t += dt; return edgeFrame(r, t) }
  const calibrate = () => { for (let i = 0; i < 31; i++) frame() }
  const count = (phase: string, stop = 4000) => { let n = 0; for (let i = 0; i < stop && r.phase === phase; i++) { frame(); if (r.phase === phase) n++ } return n }
  const late = (ms: number) => { t += ms; return edgeFrame(r, t) }
  return { r, frame, calibrate, count, late, now: () => t }
}
const answer = (x: ReturnType<typeof rig>, right: boolean) => {
  while (x.r.phase !== 'shape') x.frame()
  edgeShape(x.r, right ? x.r.shape : x.r.shape === 'car' ? 'truck' : 'car')
  return edgeSpot(x.r, x.r.spot, x.now())
}

describe('the round machine on a fake 60 Hz clock', () => {
  it('a flash shown longer than asked (a late frame) is not scored: same level, same round (review P1)', () => {
    const x = rig({ fixed: 1 }); x.calibrate(); edgeStart(x.r, x.now())   // a 1-frame flash, no practice
    while (x.r.phase !== 'flash') x.frame()
    const lvl = x.r.stair.level, round = x.r.stair.round
    x.late(100); while (x.r.phase === 'flash') x.frame()   // one 100 ms frame: shown > asked
    const row = answer(x, true)!
    expect(row.shown).toBeGreaterThan(row.frames)
    expect(x.r.stair).toMatchObject({ level: lvl, round })
    while (x.r.phase !== 'flash') x.frame(); while (x.r.phase === 'flash') x.frame()
    const ok = answer(x, true)!                             // on time: scored as before
    expect(ok.shown).toBe(ok.frames); expect(x.r.stair.round).toBe(round + 1)
  })
  it('a 1-frame flash 7 ms late (rounds to 1 frame) is still not scored (review r2 F1)', () => {
    const x = rig({ fixed: 1 }); x.calibrate(); edgeStart(x.r, x.now())
    while (x.r.phase !== 'flash') x.frame()
    const round = x.r.stair.round
    x.late(24)                                              // 24 ms for a 16.67 ms flash
    const row = answer(x, true)!
    expect(row.shown).toBe(row.frames); expect(x.r.stair.round).toBe(round)
  })
  it.each([[18, false], [17.6, true]])('a 1-frame flash masked after %s ms: scored %s (1 ms of clock noise allowed; review r3 F1)', (ms, scored) => {
    const x = rig({ fixed: 1 }); x.calibrate(); edgeStart(x.r, x.now())
    while (x.r.phase !== 'flash') x.frame()
    const round = x.r.stair.round
    x.late(ms)                                              // the mask frame lands ms after the flash frame
    answer(x, true)
    expect(x.r.stair.round).toBe(scored ? round + 1 : round)
  })
  it('late flashes every round: the game stops at 40 rounds with no score (review r2 F2)', () => {
    const x = rig(); x.calibrate(); edgeStart(x.r, x.now())
    let over = null, quit = false
    for (let i = 0; i < 60 && !quit && !over; i++) {
      while (x.r.phase !== 'flash') x.frame()
      x.late(i === 0 ? 0 : 200); while (x.r.phase === 'flash') x.frame()   // round 1 on time, then all late
      answer(x, true)
      while (x.r.phase === 'right' || x.r.phase === 'wrong') { const f = x.frame(); if (f.over) over = f.over; if (f.quit) quit = true }
    }
    expect(quit).toBe(true); expect(over).toBeNull(); expect(x.r.result).toBeNull(); expect(x.r.rows.length).toBe(40)
  })
  it('30 deltas enable the start, and draw is true once', () => {
    const x = rig()
    let draws = 0
    for (let i = 0; i < 40; i++) if (x.frame().draw) draws++
    expect(draws).toBe(1)
    expect(edgeCanStart(x.r)).toBe(true)
    const y = rig()
    for (let i = 0; i < 20; i++) y.frame()
    expect(edgeCanStart(y.r)).toBe(false)
    expect(edgeStart(y.r, y.now())).toBe(false)
  })
  it.each([1, 2, 5, 30])('level %i flashes exactly that many frames, then a mask of 15', (n) => {
    const x = rig({ fixed: n })
    x.calibrate()
    expect(edgeStart(x.r, x.now())).toBe(true)
    expect(x.count('fix')).toBe(x.r.fixMs === 1000 ? 59 : 35) // 1 s at the start: the frame that switches is the first flash frame
    const flash = 1 + x.count('flash')
    expect(flash).toBe(n)
    expect(x.r.shown).toBe(n)
    expect(1 + x.count('mask')).toBe(15)
    expect(x.r.phase).toBe('shape')
  })
  it('the first rounds fix for 1 s, later ones for 0.6 s', () => {
    const x = rig()
    x.calibrate(); edgeStart(x.r, x.now())
    expect(x.r.fixMs).toBe(1000)
    for (let i = 0; i < 5; i++) { answer(x, true); while (x.r.phase !== 'fix' && x.r.phase !== 'done') x.frame() }
    expect(x.r.fixMs).toBe(600)
  })
  it('a dropped frame inside a 5-frame flash still ends it 5 frame-times after it began', () => {
    const x = rig({ fixed: 5 })
    x.calibrate(); edgeStart(x.r, x.now())
    while (x.r.phase === 'fix') x.frame()
    const began = x.now()
    expect(x.r.phase).toBe('flash')
    x.frame() // 1
    const r = x.r
    // one 33.3 ms delta
    edgeFrame(r, x.now() + 2 * FR) // frames 2 and 3 in one callback
    let t = x.now() + 2 * FR
    while (r.phase === 'flash') { t += FR; edgeFrame(r, t) }
    expect(r.phase).toBe('mask')
    expect(r.shown).toBe(5)
    expect(t - began).toBeCloseTo(5 * FR, 3)
  })
  it('8.33 ms deltas give k = 2 and level 3 = 6 frames; 11.1 ms deltas give k = 2', () => {
    const a = rig({ dt: 1000 / 120, fixed: 3 })
    a.calibrate(); edgeStart(a.r, a.now())
    expect(a.r.k).toBe(2)
    while (a.r.phase === 'fix') a.frame()
    expect(1 + a.count('flash')).toBe(6)
    const b = rig({ dt: 11.1, fixed: 3 })
    b.calibrate(); edgeStart(b.r, b.now())
    expect(b.r.k).toBe(2)
  })
  it('a wrong shape or a wrong spot is wrong; both right is right; 700 ms later the next fix', () => {
    const x = rig()
    x.calibrate(); edgeStart(x.r, x.now())
    let row = answer(x, true)
    expect(row).toMatchObject({ ok: true, practice: true })
    expect(x.r.phase).toBe('right')
    for (let i = 0; i < 42; i++) x.frame()
    expect(x.r.phase).toBe('fix')
    while (x.r.phase !== 'shape') x.frame()
    edgeShape(x.r, x.r.shape)
    row = edgeSpot(x.r, (x.r.spot + 1) % 8, x.now())
    expect(row?.ok).toBe(false)
    expect(x.r.phase).toBe('wrong')
    expect(edgeShape(x.r, 'car')).toBe(false) // only in the shape phase
    expect(edgeSpot(x.r, 0, x.now())).toBeNull()
  })
  it('the two practice rounds flash 90 frames and are not counted; then the staircase starts at 30', () => {
    const x = rig()
    x.calibrate(); edgeStart(x.r, x.now())
    expect(x.r.lvl).toBe(90)
    const a = answer(x, true)!
    expect(a).toMatchObject({ practice: true, r: 1, lvl: 90, frames: 90 })
    expect(x.r.stair.round).toBe(0)
    while (x.r.phase !== 'fix') x.frame()
    const b = answer(x, false)!
    expect(b.practice).toBe(true)
    expect(x.r.stair).toMatchObject({ round: 0, level: 30 })
    while (x.r.phase !== 'fix') x.frame()
    expect(x.r.lvl).toBe(30)
    expect(x.r.practice).toBe(false)
    expect(answer(x, true)).toMatchObject({ r: 1, lvl: 30, next: 15 })
  })
  it('over is returned exactly once; the rows hold every round', () => {
    const x = rig({ fixed: 1, rand: mulberry32(3) })
    x.calibrate(); edgeStart(x.r, x.now())
    let overs = 0
    let result = null as unknown
    for (let i = 0; i < 100_000 && x.r.phase !== 'done'; i++) {
      if (x.r.phase === 'shape') answer(x, true)
      const s = x.frame()
      if (s.over) { overs++; result = s.over }
    }
    for (let i = 0; i < 200; i++) if (x.frame().over) overs++
    expect(overs).toBe(1)
    expect(x.r.rows).toHaveLength(20)
    expect(result).toMatchObject({ rounds: 20, frameMs: 16.67 })
    expect(x.r.rows.every((w) => w.shown === 1 && w.frames === 1)).toBe(true)
  })
  it('thumbs-up again starts by itself 1 s after the first frame, with no practice', () => {
    const x = rig({ auto: true })
    for (let i = 0; i < 30; i++) x.frame()
    expect(x.r.phase).toBe('ready')
    for (let i = 0; i < 40; i++) x.frame()
    expect(x.r.phase).toBe('fix')
    expect(x.r.practice).toBe(false)
  })
  it('the staircase never leaves its bounds', () => {
    let s = newStair()
    for (let i = 0; i < 40 && !s.done; i++) { s = stairStep(s, i % 3 === 0); expect(s.level).toBeGreaterThanOrEqual(EDGE.MIN); expect(s.level).toBeLessThanOrEqual(EDGE.MAX) }
  })
})

const ev = (state: string, more: Record<string, unknown> = {}) => ({ game: 'edge', state, g: 1, at: 1, ...more })
const view = (state: string, more = {}) => edgeView(null, ev(state, more), 1000) as EdgeView
const pv = (name: string) => previewEdge('?game=edge&state=' + name, false)!

describe('edgeView: one picture from one event', () => {
  it('junk leaves the picture; off takes only an Edge picture off; a round event draws nothing', () => {
    const m = view('play')
    for (const junk of [null, 'x', {}, { game: 'ttt' }, ev('dance'), ev('over'), ev('over', { ms: 60_001 }), ev('round', { r: 1 })]) expect(edgeView(m, junk, 5)).toBe(m)
    expect(edgeView(m, ev('off'), 5)).toBeNull()
    const other = menuView(null, { game: 'menu', state: 'open', cur: -1, fill: 0, tall: true, at: 1 }, 1)
    expect(edgeView(other, ev('off'), 5)).toBe(other)
  })
  it('the whole play, over and cancelled pictures', () => {
    expect(edgeView(null, ev('play', { best: 142, by: 'menu' }), 77)).toEqual({ game: 'edge', state: 'play', g: 1, best: 142, ms: 0, isNew: false, fms: 0, why: null, by: 'menu', at: 77, stage: 1, from: 30, nstage: 1, intro: false })
    expect(view('over', { ms: 58, best: 58, new: true, fms: 16.67, rounds: 14 })).toMatchObject({ state: 'over', ms: 58, best: 58, isNew: true, fms: 16.67 })
    expect(view('cancelled', { why: 'idle' })).toMatchObject({ state: 'cancelled', why: 'idle' })
    expect(view('play', { why: 'idle' }).why).toBeNull()
    expect(view('play', { g: -3, best: 99_999, fms: 'x', by: 'pumps' })).toMatchObject({ g: 0, best: 0, fms: 0, by: null })
  })
  it('hold times and alive', () => {
    expect(EDGE_HOLD_MS).toEqual({ play: 35_000, over: 12_000, cancelled: 3000 })
    const v = view('over', { ms: 5 })
    expect(edgeAlive(v, 1000 + 11_999)).toBe(true)
    expect(edgeAlive(v, 1000 + 12_000)).toBe(false)
    expect(edgeAlive(pv('flash'), 1e12)).toBe(true)
    expect(edgeMood(view('play'))).toBe('calm')
    expect(edgeMood(view('cancelled'))).toBeUndefined()
  })
  it('sceneOf routes an edge event and keeps it through another game\'s junk', () => {
    const s = sceneOf(null, ev('play'), 5)
    expect(isEdge(s)).toBe(true)
    expect(sceneOf(s, { game: 'ttt', state: 'dance' }, 6)).toBe(s)
    expect(sceneOf(s, { game: 'ttt', state: 'off' }, 6)).toBe(s)
    expect(sceneOf(s, ev('off'), 6)).toBeNull()
    expect(sceneDots(s)).toBe(0)
    expect(sceneHold(s)).toBe(35_000)
    expect(sceneAlive(s, 6)).toBe(true)
    expect(sceneAlive(s, 5 + 35_000)).toBe(false)
    expect(sceneMood(s!)).toBe('calm')
  })
})

describe('previews and words', () => {
  it('has the 22 states in order; with the app, another game or demo=1 there is no preview', () => {
    expect(EDGE_PREVIEWS).toEqual(['ready', 'readybest', 'wait', 'fix', 'flash', 'flash2', 'mask', 'shape', 'spot', 'right', 'wrong', 'done', 'over', 'overbest', 'cancelled', 'cancelledcamera', 'ready2', 'ready3', 'flash3', 'flash7', 'practice', 'overdown'])
    expect(previewEdge('?game=edge', true)).toBeNull()
    expect(previewEdge('?game=copy', false)).toBeNull()
    expect(previewEdge('?game=edge&demo=1', false)).toBeNull()
    expect(previewEdge('?game=edge&state=nope', false)).toBeNull()
    expect(previewEdge('?game=edge', false)?.pv?.phase).toBe('ready')
  })
  it('every line is at most 20 characters, in every preview and for every wrong spot', () => {
    for (const name of EDGE_PREVIEWS) {
      const v = pv(name)
      const t = edgeText(v, v.pv ?? newRun())
      for (const l of [t.big, t.small, ...t.lines]) expect(l.length, name + ': ' + l).toBeLessThanOrEqual(20)
    }
    for (let spot = 0; spot < 8; spot++) {
      const v = pv('wrong')
      const t = edgeText(v, { ...v.pv!, spot, said: 'car', shape: 'car' })
      expect(t.lines[0].length).toBeLessThanOrEqual(20)
    }
  })
  it('the table\'s words', () => {
    const t = (name: string) => { const v = pv(name); return edgeText(v, v.pv ?? newRun()) }
    expect(t('ready')).toMatchObject({ big: 'Edge Spot', lines: ['Level 1 of 3', 'Look at the dot', 'Tap car or truck', 'Tap where star was', '20 rounds'], small: '' })
    expect(t('readybest').small).toBe('Best 142 ms')
    expect(t('fix')).toEqual({ big: '', lines: [], small: '', say: '' })
    expect(t('flash')).toEqual({ big: '', lines: [], small: '', say: '' })
    expect(t('mask').small).toBe('')
    expect(t('shape')).toMatchObject({ lines: ['Car or truck?'], say: 'Car or truck?', small: 'Round 8 of 20' })
    expect(t('spot').lines).toEqual(['Where was the star?'])
    expect(t('right')).toMatchObject({ big: 'Right', say: 'Right.', small: 'Round 7 of 20' })
    expect(t('wrong')).toMatchObject({ big: 'Wrong', lines: ['Star: bottom right'], small: 'Round 7 of 20' })
    expect(t('done').big).toBe('58 ms')
    expect(t('over')).toMatchObject({ big: '58 ms', lines: ['Shortest flash seen', 'Level 1: new best', 'Level 2 next'], small: 'Thumbs up: again', say: 'Your score: 58 milliseconds at level 1. Best 58. New best. Level 2 next.' })
    expect(t('overbest').lines).toEqual(['Shortest flash seen', 'Level 1 best 58 ms'])
    expect(t('cancelled')).toMatchObject({ big: 'Game stopped', lines: ['No tap for a while'] })
    expect(t('cancelledcamera').lines).toEqual(['My camera is off'])
  })
  it('wrong names the part: the shape first, else the star; the one-time lines', () => {
    const base = pv('wrong').pv!
    const w = (o: Partial<EdgeRun>) => edgeText(pv('wrong'), { ...base, ...o })
    expect(w({ shape: 'truck', said: 'car' }).lines).toEqual(['Shape was truck'])
    expect(w({ shape: 'truck', said: 'truck', spot: 0 }).lines).toEqual(['Star was top'])
    expect(w({ stair: { ...newStair(), round: 5 } }).lines.at(-1)).toBe('Flash gets shorter')
    expect(w({ practice: true, prac: 2, num: 2 })).toMatchObject({ small: 'Practice 2 of 2' })
    expect(w({ practice: true, prac: 2, num: 2 }).lines).toContain('Now it counts')
    expect(w({ practice: true, prac: 1, num: 1 }).lines).not.toContain('Now it counts')
    expect(edgeText(pv('ready'), { ...pv('ready').pv!, auto: true }).big).toBe('Starting')
  })
})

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
const board = (name: string, h: Partial<Parameters<typeof EdgeBoard>[0]> = {}) => {
  const v = pv(name)
  return EdgeBoard({ view: v, run: v.pv ?? newRun(), onMenu: () => {}, onStart: () => {}, onShape: () => {}, onSpot: () => {}, ...h }) as unknown as Node
}
const uses = (n: Node) => walk(n).filter((x) => x.type === 'use').map((x) => x.props.href)
const ofClass = (n: Node, cls: string) => walk(n).filter((x) => String(x.props?.class ?? '').split(' ').includes(cls))

describe('EdgeBoard', () => {
  it('the dot screen has no words on it (no "Round N of 20" under the dot)', () => {
    const f = board('fix')
    for (const c of ['desk-game-sub', 'desk-game-big', 'desk-game-line']) expect(ofClass(f, c)).toHaveLength(0)
  })
  it('the root: class, state and phase', () => {
    for (const name of EDGE_PREVIEWS) {
      const b = board(name)
      expect(b.props.class).toBe('desk-game desk-edge')
      expect(b.props['data-state']).toBe(pv(name).state)
      expect(b.props['data-phase']).toBe(pv(name).pv?.phase ?? pv(name).state)
    }
  })
  it('flash draws the car and the star at its spot; flash2 the truck at spot 6', () => {
    const f = board('flash')
    expect(uses(f)).toContain('#desk-s-car')
    expect(ofClass(f, 'desk-edge-star')[0].props.style).toBe('left:76.87%;top:23.13%')
    const g = board('flash2')
    expect(uses(g)).toContain('#desk-s-truck')
    expect(ofClass(g, 'desk-edge-star')[0].props.style).toBe('left:12%;top:50%')
  })
  it('mask has 9 mask drawings; the layers are not drawn from the answers on', () => {
    expect(ofClass(board('mask'), 'desk-edge-mask')).toHaveLength(9)
    expect(ofClass(board('shape'), 'desk-edge-star')).toHaveLength(0)
    expect(ofClass(board('wrong'), 'desk-edge-star')).toHaveLength(1)
  })
  it('shape has two pick buttons, Car then Truck', () => {
    expect(ofClass(board('shape'), 'desk-edge-pick').map((b) => b.props['aria-label'])).toEqual(['Car', 'Truck'])
  })
  it('spot has 8 spot buttons with the 8 names, in order', () => {
    expect(ofClass(board('spot'), 'desk-edge-spot').map((b) => b.props['aria-label'])).toEqual(['Top', 'Top right', 'Right', 'Bottom right', 'Bottom', 'Bottom left', 'Left', 'Top left'])
  })
  it('wait has the Start button disabled, ready enabled; cancelled has no button', () => {
    expect(ofClass(board('wait'), 'desk-edge-go')[0].props.disabled).toBe(true)
    expect(ofClass(board('ready'), 'desk-edge-go')[0].props.disabled).toBe(false)
    expect(walk(board('cancelled')).filter((x) => x.type === 'button').map((x) => x.props['aria-label'])).toEqual(['Open the menu'])
    expect(ofClass(board('over'), 'desk-edge-go')).toHaveLength(0)
  })
  it('each handler is called with its value and stops propagation', () => {
    const calls: unknown[] = []
    const stopped = { n: 0 }
    const e = { stopPropagation: () => { stopped.n++ } }
    const h = { onMenu: () => calls.push('menu'), onStart: () => calls.push('start'), onShape: (s: string) => calls.push(s), onSpot: (i: number) => calls.push(i) }
    ofClass(board('ready', h), 'desk-edge-go')[0].props.onClick(e)
    ofClass(board('shape', h), 'desk-edge-pick')[1].props.onClick(e)
    ofClass(board('spot', h), 'desk-edge-spot')[5].props.onClick(e)
    ofClass(board('spot', h), 'desk-ttt-stop')[0].props.onClick(e)
    expect(calls).toEqual(['start', 'truck', 5, 'menu'])
    expect(stopped.n).toBe(4)
  })
  it('DeskScreen draws the four symbols', () => {
    const src = readFileSync(new URL('../src/desk/DeskScreen.tsx', import.meta.url), 'utf8')
    for (const id of ['desk-s-car', 'desk-s-truck', 'desk-s-mask', 'desk-s-edge']) expect(src).toContain('id="' + id + '"')
  })
})

describe('edge-fit.mjs', () => {
  it('lists the same 22 states as EDGE_PREVIEWS, in order', () => {
    const src = readFileSync(new URL('../../scripts/edge-fit.mjs', import.meta.url), 'utf8')
    const list = /const STATES = \[([^\]]*)\]/.exec(src)![1].split(',').map((s) => s.trim().replace(/'/g, ''))
    expect(list).toEqual(EDGE_PREVIEWS)
  })
})

// ---- Levels and fake stars (2026-11-24)
function roundsOf(x: ReturnType<typeof rig>, n: number) {
  const out: { shape: string; spot: number; decoys: number[] }[] = []
  for (let i = 0; i < n && x.r.phase === 'fix'; i++) {
    out.push({ shape: x.r.shape, spot: x.r.spot, decoys: [...x.r.decoys] })
    answer(x, true)
    while (x.r.phase !== 'fix' && x.r.phase !== 'done') x.frame()
  }
  return out
}
describe('stages and fake stars', () => {
  const play = (seed: number, stage: number) => { const x = rig({ rand: mulberry32(seed) }); x.r.stage = stage; x.calibrate(); edgeStart(x.r, x.now()); return roundsOf(x, 20) }
  it('stage 2 and 3: 3 or 7 distinct, sorted fake stars, never on the star (seeds 1-200)', () => {
    for (const stage of [2, 3]) for (let seed = 1; seed <= 200; seed++) for (const r of play(seed, stage)) {
      expect(r.decoys).toHaveLength(stage === 2 ? 3 : 7)
      expect(r.decoys).not.toContain(r.spot)
      expect([...new Set(r.decoys)].sort((a, b) => a - b)).toEqual(r.decoys)
      for (const d of r.decoys) { expect(d).toBeGreaterThanOrEqual(0); expect(d).toBeLessThanOrEqual(7) }
    }
  })
  it('stage 1 never has a fake star', () => { for (let seed = 1; seed <= 200; seed++) for (const r of play(seed, 1)) expect(r.decoys).toEqual([]) })
  it('stage 2: each of the 8 spots is a fake star in 25% to 50% of rounds', () => {
    const hits = Array(8).fill(0); let n = 0
    for (let seed = 1; seed <= 200; seed++) for (const r of play(seed, 2)) { n++; for (const d of r.decoys) hits[d]++ }
    for (const h of hits) { expect(h / n).toBeGreaterThanOrEqual(0.25); expect(h / n).toBeLessThanOrEqual(0.5) }
  })
  it('stage 1 draws the same shapes and spots as before fake stars existed', () => {
    const x = rig({ rand: mulberry32(3) }); x.calibrate(); edgeStart(x.r, x.now())
    expect(roundsOf(x, 5).map((r) => [r.shape, r.spot])).toEqual([['truck', 0], ['car', 0], ['truck', 3], ['car', 1], ['car', 4]])
  })
  it('newRun: from sets the start flash; a bad from or stage falls back', () => {
    expect(newRun({ from: 7 }).stair.level).toBe(7)
    for (const from of [0, 61, 2.5]) expect(newRun({ from }).stair.level).toBe(30)
    expect(newRun({ stage: 3 }).stage).toBe(3)
    for (const stage of [4, 0, 1.5]) expect(newRun({ stage }).stage).toBe(1)
  })
  it('a row carries stage and nd', () => {
    const x = rig({ rand: mulberry32(5) }); x.r.stage = 2; x.calibrate(); edgeStart(x.r, x.now())
    const row = answer(x, true)!
    expect(row).toMatchObject({ stage: 2, nd: 3 })
  })
  it('runOf: again starts by itself, except at a new level (intro); stage and from pass through; a preview keeps its run', () => {
    const v = (more: Record<string, unknown>) => view('play', more)
    expect(runOf(v({ by: 'again' }), 0).auto).toBe(true)
    expect(runOf(v({ by: 'again', intro: true }), 0).auto).toBe(false)
    expect(runOf(v({ by: 'menu' }), 0).auto).toBe(false)
    expect(runOf(v({ stage: 2, from: 7 }), 0)).toMatchObject({ stage: 2, stair: { level: 7 } })
    const p = pv('flash3'); expect(runOf(p, 0)).toBe(p.pv)
  })
  // The same simulated player as above, from three starts: one above T, one at 30, one below.
  const simFrom = (T: number, start: number, seed: number) => {
    const rand = mulberry32(seed)
    let s = newStair(start)
    while (!s.done) s = stairStep(s, s.level >= T ? true : rand() < 0.5 && rand() < 0.125)
    return stairScore(s)
  }
  it('the staircase finds T from a start of 2T, 30 and T/2 (at least 90 of 100 seeded games each)', () => {
    const got: number[] = []
    const label: string[] = []
    for (const T of [4, 8, 15]) for (const start of [2 * T, 30, Math.max(1, T / 2)]) {
      let n = 0
      for (let seed = 1; seed <= 100; seed++) if (Math.abs(simFrom(T, start, seed) - T) <= 0.25 * T) n++
      got.push(n); label.push('T' + T + ' from ' + start + ' ' + n + '/100')
    }
    process.stdout.write('edge sim v2: ' + label.join(', ') + '\n')
    for (const n of got) expect(n).toBeGreaterThanOrEqual(90)
  })
})

describe('stages: the picture, the words and the board', () => {
  it('edgeView: stage, from, intro and nstage, with their fallbacks', () => {
    expect(view('play', { stage: 2, from: 7, intro: true })).toMatchObject({ stage: 2, from: 7, intro: true })
    expect(view('play', { stage: 9, from: 0 })).toMatchObject({ stage: 1, from: 30, intro: false })
    expect(view('over', { ms: 83, stage: 2, nstage: 3 })).toMatchObject({ stage: 2, nstage: 3 })
    expect(view('over', { ms: 83, stage: 2 })).toMatchObject({ stage: 2, nstage: 2 })
    expect(view('play', { stage: 2, nstage: 3 }).nstage).toBe(2)
  })
  it('the new words, each line at most 20 characters', () => {
    const t = (name: string) => { const v = pv(name); return edgeText(v, v.pv ?? newRun()) }
    expect(t('ready2')).toMatchObject({ lines: ['Level 2 of 3', 'Look at the dot', 'Tap car or truck', 'Tap where star was', '3 tilted = fakes'], small: 'Best 67 ms' })
    expect(t('ready3').lines).toContain('7 tilted = fakes')
    expect(t('practice')).toMatchObject({ big: 'Right', lines: ['Fakes are tilted'], small: 'Practice 1 of 2' })
    expect(t('overdown').lines).toEqual(['Shortest flash seen', 'Level 2 best 117 ms', 'Back to level 1'])
    const long = view('over', { ms: 100, best: 60000, stage: 2 })
    expect(edgeText(long, newRun()).lines[1]).toBe('Best 60000 ms')
    for (const name of EDGE_PREVIEWS) { const x = t(name); for (const l of [x.big, x.small, ...x.lines]) expect(l.length, name + ': ' + l).toBeLessThanOrEqual(20) }
  })
  it('EdgeBoard draws the fake stars: flash3 three, flash7 seven, flash none', () => {
    const d3 = ofClass(board('flash3'), 'desk-edge-decoy')
    expect(d3.map((x) => x.props.style)).toEqual(['left:50%;top:12%', 'left:50%;top:88%', 'left:12%;top:50%'])
    for (const d of d3) expect(uses(d)).toEqual(['#desk-s-star'])
    const d7 = ofClass(board('flash7'), 'desk-edge-decoy')
    expect(d7).toHaveLength(7)
    expect(d7.map((x) => x.props.style)).not.toContain('left:12%;top:50%')
    expect(ofClass(board('flash'), 'desk-edge-decoy')).toHaveLength(0)
  })
})
