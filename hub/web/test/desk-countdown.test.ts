import { sceneAlive, sceneDots, sceneHold, sceneMood, sceneOf } from '../src/desk/c4'
import { readFileSync } from 'node:fs'
import { CountdownBoard } from '../src/desk/CountdownPanel'
import { describe, expect, it, beforeAll } from 'vitest'
import { CD, CD_BAD, cdFinishAsk, cdKeepGoing, cdApply, cdBegin, cdDaily, cdDo, cdDoneKey, cdFinish, cdTapOp, cdTapTile, cdTick, cdUndo, newCd, type CdGame, type CdRun, CD_HOLD_MS, CD_PREVIEWS, cdAlive, cdGame, cdMood, cdText, cdView, isCountdown, previewCd, runCdDemo, type CdView, cdDeal, cdEndless, cdLine, cdMix, cdPoints, cdReplay, cdSolve, londonDay, type CdBoard, type CdSolve } from '../src/desk/countdown'

function brute(nums: number[], target: number) {
  let off = Infinity, ops = Infinity, sum = Infinity, value = Infinity
  const see = (v: number, o: number, s: number) => { const d = Math.abs(v - target); if (d < off || (d === off && (o < ops || (o === ops && (s < sum || (s === sum && v < value)))))) { off = d; ops = o; sum = s; value = v } }
  for (const v of nums) see(v, 0, 0)
  const go = (xs: number[], n: number, o: number, s: number) => {
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const x = xs[i], y = xs[j], hi = x > y ? x : y, lo = x > y ? y : x
      xs[j] = xs[n - 1] // y is out: the last tile takes its place
      for (let k = 0; k < 4; k++) {
        const c = k === 0 ? hi + lo : k === 1 ? hi * lo : k === 2 ? (hi > lo ? hi - lo : 0) : hi % lo === 0 ? hi / lo : 0
        if (c === 0) continue
        see(c, o + 1, s + c)
        if (n > 2) { xs[i] = c; go(xs, n - 1, o + 1, s + c) }
      }
      xs[i] = x; xs[j] = y
    }
  }
  go([...nums], nums.length, 0, 0)
  return { off, ops, sum, value }
}


const TV_BOARDS = [
  { nums: [75, 50, 8, 7, 3, 2], target: 812, src: 'Wikipedia, Countdown (game show), numbers round example', ops: 3,
    steps: [{ a: 50, op: 'add', b: 8, c: 58 }, { a: 7, op: 'mul', b: 2, c: 14 }, { a: 58, op: 'mul', b: 14, c: 812 }] },
  { nums: [100, 75, 50, 25, 6, 3], target: 952, src: 'Robin Martin, Countdown 1997', ops: 5,
    steps: [{ a: 100, op: 'add', b: 6, c: 106 }, { a: 106, op: 'mul', b: 3, c: 318 }, { a: 318, op: 'mul', b: 75, c: 23850 }, { a: 23850, op: 'sub', b: 50, c: 23800 }, { a: 23800, op: 'div', b: 25, c: 952 }] },
] as const

describe('Countdown rules', () => {
  it('cdPoints is the TV table', () => {
    expect([0, 1, 5, 6, 10, 11, 500].map(cdPoints)).toEqual([10, 7, 7, 5, 5, 0, 0])
  })
  it('cdApply obeys whole numbers above zero', () => {
    expect(cdApply(50, 'add', 8)).toEqual({ ok: true, c: 58 })
    expect(cdApply(7, 'mul', 2)).toEqual({ ok: true, c: 14 })
    expect(cdApply(8, 'sub', 3)).toEqual({ ok: true, c: 5 })
    expect(cdApply(3, 'sub', 8)).toEqual({ ok: false, why: 'neg' })
    expect(cdApply(5, 'sub', 5)).toEqual({ ok: false, why: 'neg' })
    expect(cdApply(75, 'div', 25)).toEqual({ ok: true, c: 3 })
    expect(cdApply(75, 'div', 7)).toEqual({ ok: false, why: 'frac' })
    expect(cdApply(3, 'div', 75)).toEqual({ ok: false, why: 'frac' })
    expect(cdApply(9, 'div', 1)).toEqual({ ok: true, c: 9 })
  })
  it('cdReplay plays the TV solutions and refuses bad steps', () => {
    for (const b of TV_BOARDS) { const end = cdReplay(b.nums, b.steps); expect(end, b.src).not.toBeNull(); expect(end).toContain(b.target) }
    const n = [75, 50, 8, 7, 3, 2]
    expect(cdReplay(n, [{ a: 99, op: 'add', b: 8, c: 107 }])).toBeNull()
    expect(cdReplay(n, [{ a: 8, op: 'add', b: 8, c: 16 }])).toBeNull()
    expect(cdReplay(n, [{ a: 50, op: 'add', b: 8, c: 59 }])).toBeNull()
    expect(cdReplay(n, [{ a: 75, op: 'div', b: 7, c: 10 }])).toBeNull()
  })
  it('londonDay is the London date in days since 1970', () => {
    expect(londonDay(Date.UTC(2026, 10, 24, 12))).toBe(20781)
    expect(londonDay(Date.UTC(2026, 10, 24, 23, 30))).toBe(20781)
    expect(londonDay(Date.UTC(2026, 5, 30, 23, 30))).toBe(londonDay(Date.UTC(2026, 5, 30, 12)) + 1)
  })
})

describe('Countdown deal', () => {
  it('deals legal boards', () => {
    const larges = new Set<number>()
    for (let s = 1; s <= 2000; s++) {
      const b = cdDeal(s)
      expect(b.nums).toHaveLength(6)
      expect([...b.nums].sort((x, y) => y - x)).toEqual(b.nums)
      const big = b.nums.filter((x) => (CD.LARGE as readonly number[]).includes(x))
      expect(big).toHaveLength(b.large); expect(new Set(big).size).toBe(big.length)
      const small = b.nums.filter((x) => x <= 10), count = new Map<number, number>()
      for (const x of small) count.set(x, (count.get(x) ?? 0) + 1)
      expect(small).toHaveLength(6 - b.large); for (const c of count.values()) expect(c).toBeLessThanOrEqual(2)
      expect(b.target).toBeGreaterThanOrEqual(101); expect(b.target).toBeLessThanOrEqual(999)
      larges.add(b.large)
    }
    expect([...larges].sort()).toEqual([0, 1, 2, 3, 4])
    expect(cdDeal(5, 2).large).toBe(2)
    expect(cdDeal(9)).toEqual(cdDeal(9)); expect(cdDeal(1)).not.toEqual(cdDeal(2))
  })
  it('the seed 7 board is pinned', () => { expect(cdDeal(7)).toEqual({ nums: [10, 9, 8, 6, 4, 1], target: 230, large: 0 }) })
})

describe('Countdown solver', () => {
  const boards: CdBoard[] = [], sols: CdSolve[] = [], ms: number[] = []
  beforeAll(() => { for (let s = 1; s <= 2000; s++) { const b = cdDeal(s); boards.push(b); const t = performance.now(); sols.push(cdSolve(b.nums, b.target)); ms.push(performance.now() - t) } }, 300_000)
  it('agrees with the independent brute force (external check)', () => {
    const fails: string[] = []
    let exact = 0
    boards.forEach((b, i) => {
      const s = sols[i], r = brute(b.nums, b.target)
      if (s.off === 0) exact++
      if (s.off !== r.off || s.ops !== r.ops || s.sum !== r.sum || s.value !== r.value) fails.push('seed ' + (i + 1) + ': solver ' + [s.off, s.ops, s.sum, s.value].join('/') + ' brute ' + [r.off, r.ops, r.sum, r.value].join('/'))
    })
    const worst = Math.max(...ms), avg = ms.reduce((x, y) => x + y, 0) / ms.length
    // eslint-disable-next-line no-console
    console.log('countdown solver: ' + (2000 - fails.length) + '/2000 agree (exact ' + exact + ', nearest ' + (2000 - exact) + '); replay ' + (replayOk(boards, sols)) + '/2000; solve avg ' + avg.toFixed(1) + ' ms, worst ' + worst.toFixed(1) + ' ms (seed ' + (ms.indexOf(worst) + 1) + ')')
    expect(fails.slice(0, 5)).toEqual([])
    expect(worst).toBeLessThan(200)
  }, 300_000)
  it('every shortest solution replays (external check)', () => {
    boards.forEach((b, i) => {
      const s = sols[i]
      expect(cdReplay(b.nums, s.steps), 'seed ' + (i + 1)).not.toBeNull()
      expect(s.steps.length).toBe(s.ops)
      if (s.ops > 0) expect(s.steps[s.steps.length - 1].c).toBe(s.value)
      expect(s.steps.reduce((x, y) => x + y.c, 0)).toBe(s.sum)
    })
  })
  it('solves the published boards exactly', () => {
    const a = cdSolve(TV_BOARDS[0].nums, TV_BOARDS[0].target); expect(a.off).toBe(0); expect(a.ops).toBe(3)
    const b = cdSolve(TV_BOARDS[1].nums, TV_BOARDS[1].target); expect(b.off).toBe(0); expect(b.ops).toBeLessThanOrEqual(5)
  })
  it('edge boards', () => {
    expect(cdSolve([5], 101)).toEqual({ value: 5, off: 96, ops: 0, sum: 0, steps: [], ways: 0 })
    const a = cdSolve([100, 4], 104); expect(a.ops).toBe(1); expect(a.steps).toEqual([{ a: 100, op: 'add', b: 4, c: 104 }]); expect(a.ways).toBe(1)
    expect(cdSolve([3, 3], 6).ways).toBe(1)
    expect(cdLine({ a: 50, op: 'add', b: 8, c: 58 })).toBe('50 + 8 = 58')
  })
  it('cdEndless is solvable and repeatable', () => {
    for (let s = 1; s <= 200; s++) { const g = cdEndless(s); expect(g).not.toBeNull(); expect(g!.sol.off).toBe(0); expect(cdEndless(s)).toEqual(g) }
    expect(cdMix(1, 0)).toBe(cdMix(1, 0))
  })
})
function replayOk(boards: CdBoard[], sols: CdSolve[]): number { let n = 0; boards.forEach((b, i) => { if (cdReplay(b.nums, sols[i].steps)) n++ }); return n }

function bandOf() {
  const W: number[] = []
  for (let i = 1; i <= 2000; i++) { const sd = cdMix(i, 0), b = cdDeal(sd, 1 + (sd & 1)), r = cdSolve(b.nums, b.target); if (r.off === 0) W.push(r.ways) }
  W.sort((x, y) => x - y)
  const P = (q: number) => W[Math.floor(q * (W.length - 1))]
  return { solvable: W.length, P }
}
describe('Countdown daily band', () => {
  it('the band is the measured middle half', () => {
    const { solvable, P } = bandOf()
    // eslint-disable-next-line no-console
    console.log('countdown band: solvable ' + solvable + ' of 2000, ways p10 ' + P(0.1) + ', p25 ' + P(0.25) + ', p50 ' + P(0.5) + ', p75 ' + P(0.75) + ', p90 ' + P(0.9) + ' -> band ' + P(0.25) + '..' + P(0.75))
    expect(CD.DAILY_WAYS_MIN).toBe(P(0.25)); expect(CD.DAILY_WAYS_MAX).toBe(P(0.75))
    expect(solvable).toBeGreaterThanOrEqual(1000); expect(P(0.25)).toBeLessThan(P(0.75))
  }, 300_000)
  it('365 dates each have an exact board inside the band (external check)', () => {
    const fails: string[] = [], seen = new Set<string>(), opsN = [0, 0, 0, 0, 0, 0]
    let tries = 0, maxTries = 0
    for (let day = 20781; day < 20781 + 365; day++) {
      const g = cdDaily(day)
      if (!g) { fails.push('day ' + day + ': no board'); continue }
      if (g.sol.off !== 0) fails.push('day ' + day + ': not exact')
      if (g.sol.ways < CD.DAILY_WAYS_MIN || g.sol.ways > CD.DAILY_WAYS_MAX) fails.push('day ' + day + ': ways outside band')
      if (g.board.large !== 1 && g.board.large !== 2) fails.push('day ' + day + ': large ' + g.board.large)
      if (!cdReplay(g.board.nums, g.sol.steps)?.includes(g.board.target)) fails.push('day ' + day + ': replay')
      seen.add(g.board.nums.join('/') + '/' + g.board.target); tries += g.tries; maxTries = Math.max(maxTries, g.tries); opsN[g.sol.ops]++
    }
    // eslint-disable-next-line no-console
    console.log('countdown daily: ' + (365 - fails.length) + '/365 in band, tries avg ' + (tries / 365).toFixed(2) + ', max ' + maxTries + '; ops 1:' + opsN[1] + ' 2:' + opsN[2] + ' 3:' + opsN[3] + ' 4:' + opsN[4] + ' 5:' + opsN[5])
    expect(fails.slice(0, 5)).toEqual([]); expect(seen.size).toBeGreaterThanOrEqual(360); expect(maxTries).toBeLessThanOrEqual(100)
  }, 300_000)
  it('the same day gives the same board', () => {
    const g = cdDaily(20781)!
    expect(cdDaily(20781)).toEqual(g)
    // eslint-disable-next-line no-console
    console.log('daily 20781: ' + g.board.nums.join('/') + ' -> ' + g.board.target)
    expect(g.board).toEqual({ nums: [100, 10, 6, 4, 3, 1], target: 661, large: 1 })
  })
})

// ---- his board
const TV: CdGame = { board: { nums: [75, 50, 8, 7, 3, 2], target: 812, large: 2 }, sol: cdSolve([75, 50, 8, 7, 3, 2], 812), seed: 0, tries: 1 }
const fresh = (): CdRun => { const r = newCd({ game: TV }); cdBegin(r, 1000, 12); return r }
const tap = (r: CdRun, i: number, op: 'add' | 'sub' | 'mul' | 'div', j: number, now = 2000) => { if (r.pick !== i) cdTapTile(r, i, now); cdTapOp(r, op, now); return cdTapTile(r, j, now) }
describe('Countdown his board', () => {
  it('cdBegin', () => {
    const r = newCd({ game: TV }), a = cdBegin(r, 1000, 12)
    expect(a.rows).toEqual([{ k: 'start', seed: 0, nums: [75, 50, 8, 7, 3, 2], target: 812, ops: 3, ways: TV.sol.ways, solve: 12, tries: 1 }])
    expect(r.phase).toBe('playing'); expect(r.left).toBe(45)
    const n = newCd(), b = cdBegin(n, 1000, 0)
    expect(b.rows).toEqual([{ k: 'start', fail: true }]); expect(n.phase).toBe('ready')
  })
  it('a step', () => {
    const r = fresh(), a = tap(r, 1, 'add', 2)
    expect(r.slots).toEqual([75, 58, null, 7, 3, 2]); expect(r.pick).toBe(1); expect(r.op).toBeNull()
    expect(a.rows).toEqual([{ k: 'step', a: 50, op: 'add', b: 8, c: 58, n: 1, t: 1000 }])
    expect(r.best).toMatchObject({ value: 58, off: 754 })
  })
  it('taps pick, move and unpick', () => {
    const r = fresh()
    cdTapTile(r, 1, 2000); expect(r.pick).toBe(1)
    cdTapTile(r, 1, 2000); expect(r.pick).toBe(-1)
    cdTapTile(r, 1, 2000); cdTapTile(r, 2, 2000); expect(r.pick).toBe(2)
    const x = newCd({ game: TV }); cdBegin(x, 0, 0)
    const a = cdTapOp(x, 'add', 5); expect(x.bad).toBe(CD_BAD.first); expect(a.rows).toEqual([])
    cdTapTile(x, 0, 6); cdTapOp(x, 'add', 6); expect(x.op).toBe('add'); cdTapOp(x, 'add', 6); expect(x.op).toBeNull()
    x.slots[3] = null; const before = JSON.stringify(x); cdTapTile(x, 3, 7); expect(JSON.stringify(x)).toBe(before)
  })
  it('a refused step', () => {
    const r = fresh(), a = tap(r, 0, 'div', 3)
    expect(a.rows).toEqual([{ k: 'bad', a: 75, op: 'div', b: 7, why: 'frac', t: 1000 }])
    expect(r.bad).toBe('Not a whole number'); expect(r.slots).toEqual([75, 50, 8, 7, 3, 2]); expect(r.pick).toBe(0); expect(r.op).toBeNull()
    const b = tap(r, 4, 'sub', 0); expect(b.rows[0]).toMatchObject({ k: 'bad', why: 'neg' }); expect(r.bad).toBe('Tap the bigger first')
    cdTick(r, 2000 + 1500); expect(r.bad).toBe('')
  })
  it('undo keeps the closest number', () => {
    const r = fresh(); tap(r, 1, 'add', 2)
    const a = cdUndo(r, 3000)
    expect(r.slots).toEqual([75, 50, 8, 7, 3, 2]); expect(r.pick).toBe(-1); expect(a.rows).toEqual([{ k: 'undo', n: 0, t: 2000 }]); expect(r.best?.value).toBe(58)
    expect(cdUndo(r, 3000).rows).toEqual([])
  })
  it('exact ends the board, result goes once after 1.2 s', () => {
    const r = fresh(); tap(r, 1, 'add', 2); tap(r, 3, 'mul', 5); tap(r, 1, 'mul', 3)
    expect(r.phase).toBe('done'); expect(r.result).toEqual({ off: 0, n: 3, value: 812, ms: 1000 })
    expect(cdTick(r, r.doneAt + 1199).over).toBeNull()
    expect(cdTick(r, r.doneAt + 1200).over).toEqual(r.result); expect(cdTick(r, r.doneAt + 1300).over).toBeNull()
  })
  it('time up with a near miss; the closest survives undo; no step is no answer', () => {
    const r = fresh(); tap(r, 0, 'add', 1); tap(r, 0, 'sub', 2); tap(r, 0, 'mul', 3); tap(r, 4, 'mul', 5); tap(r, 0, 'sub', 4)
    expect(r.best?.value).toBe(813)
    cdTick(r, r.t0 + 45_000); expect(r.left).toBe(0); cdTick(r, r.t0 + 105_000); expect(r.phase).toBe('done'); expect(r.result).toEqual({ off: 1, n: 5, value: 813, ms: 45000 })
    const q = fresh(); tap(q, 0, 'add', 1); tap(q, 0, 'sub', 2); tap(q, 0, 'mul', 3); tap(q, 4, 'mul', 5); tap(q, 0, 'sub', 4)
    cdUndo(q, 3000); cdUndo(q, 3000); cdUndo(q, 3000); cdTick(q, q.t0 + 45_000); cdFinishAsk(q, q.t0 + 45_000); expect(q.result).toMatchObject({ off: 1, n: 5 })
    const z = fresh(); cdTick(z, z.t0 + 45_000); cdFinishAsk(z, z.t0 + 45_000); expect(z.result).toEqual({ off: 0, n: 0, ms: 45000, value: 0 })
  })
  it('the Done key needs a number and scores the closest', () => {
    const r = fresh(); expect(cdDoneKey(r, 3000).draw).toBe(false); expect(r.phase).toBe('playing')
    tap(r, 1, 'add', 2); const a = cdDoneKey(r, 4000)
    expect(a.draw).toBe(true); expect(r.phase).toBe('done'); expect(r.result).toEqual({ off: 754, n: 1, value: 58, ms: 3000 })
  })
  it('the clock counts down once a second', () => {
    const r = fresh()
    expect(cdTick(r, r.t0 + 999).draw).toBe(false); expect(r.left).toBe(45)
    expect(cdTick(r, r.t0 + 1001).draw).toBe(true); expect(r.left).toBe(44); expect(cdTick(r, r.t0 + 1500).draw).toBe(false)
  })
  it('after done nothing moves', () => {
    const r = fresh(); cdFinish(r, 5000)
    const s0 = JSON.stringify(r)
    expect(tap(r, 1, 'add', 2).rows).toEqual([]); expect(cdUndo(r, 5000).rows).toEqual([]); expect(cdDoneKey(r, 5000).draw).toBe(false); expect(JSON.stringify(r)).toBe(s0)
  })
  it('the cap', () => {
    const g: CdGame = { board: { nums: [75, 50, 8, 7, 3, 2], target: 101, large: 2 }, sol: cdSolve([75, 50, 8, 7, 3, 2], 101), seed: 0, tries: 1 }
    const r = newCd({ game: g }); cdBegin(r, 0, 0); cdDo(r, 0, 'mul', 1, 10); cdFinish(r, 20); expect(r.result?.off).toBe(3649)
    const q = newCd({ game: g }); cdBegin(q, 0, 0); cdDo(q, 0, 'mul', 1, 10); q.best!.off = 500_000; cdFinish(q, 20); expect(q.result?.off).toBe(99999)
  })
})

// ---- overtime (2026-11-27)
describe('Countdown overtime', () => {
  const asked = () => { const r = fresh(); tap(r, 1, 'add', 2); cdTick(r, r.t0 + 45_000); return r }
  it('45 s with no exact hit asks "Keep going?" and scores nothing yet', () => {
    const r = asked()
    expect(r.phase).toBe('ask'); expect(r.result).toBeNull(); expect(r.left).toBe(0)
    expect(cdTick(r, r.t0 + 50_000).over).toBeNull()
    expect(tap(r, 3, 'mul', 5).rows).toEqual([]) // the board waits for the answer
  })
  it('Keep going: no clock, a hit at 70 s finishes late', () => {
    const r = asked(); cdKeepGoing(r, r.t0 + 47_000)
    expect(r.phase).toBe('over')
    cdTick(r, r.t0 + 69_000); expect(r.phase).toBe('over'); expect(r.used).toBe(69)
    cdDo(r, 3, 'mul', 5, r.t0 + 70_000); cdDo(r, 1, 'mul', 3, r.t0 + 70_000)
    expect(r.phase).toBe('done'); expect(r.result).toEqual({ off: 0, n: 3, value: 812, ms: 70_000, late: true })
    expect(cdTick(r, r.doneAt + 1200).over).toEqual(r.result)
  })
  it('Done in overtime is late; the time is capped at 30 minutes', () => {
    const r = asked(); cdKeepGoing(r, r.t0 + 46_000); cdDoneKey(r, r.t0 + 3_000_000)
    expect(r.result).toMatchObject({ off: 754, ms: 1_800_000, late: true })
  })
  it('Finish, or 60 s with no answer, is the result as before: not late, 45 s', () => {
    const a = asked(); cdFinishAsk(a, a.t0 + 50_000)
    expect(a.phase).toBe('done'); expect(a.result).toEqual({ off: 754, n: 1, value: 58, ms: 45_000 })
    const b = asked(); cdTick(b, b.t0 + 45_000 + 59_999); expect(b.phase).toBe('ask')
    cdTick(b, b.t0 + 45_000 + 60_000); expect(b.phase).toBe('done'); expect(b.result).toEqual({ off: 754, n: 1, value: 58, ms: 45_000 })
    const c = fresh(); cdKeepGoing(c, 5000); cdFinishAsk(c, 5000); expect(c.phase).toBe('playing') // only from the question
  })
  it('the deadlines hold at the tap, not only at the next tick (review P2)', () => {
    const r = fresh(); tap(r, 1, 'add', 2); tap(r, 3, 'mul', 5); cdTick(r, r.t0 + 44_750)
    cdDo(r, 1, 'mul', 3, r.t0 + 45_001) // the exact step, between two ticks, after 45 s
    expect(r.phase).toBe('ask'); expect(r.result).toBeNull()
    const a = asked(); cdKeepGoing(a, a.t0 + 45_000 + 60_001) // the answer came after its 60 s
    expect(a.phase).toBe('done'); expect(a.result).toEqual({ off: 754, n: 1, value: 58, ms: 45_000 })
  })
  it('overtime ends by itself at 30 minutes', () => {
    const r = asked(); cdKeepGoing(r, r.t0 + 46_000)
    cdTick(r, r.t0 + 1_799_999); expect(r.phase).toBe('over')
    cdTick(r, r.t0 + 1_800_000); expect(r.phase).toBe('done'); expect(r.result).toMatchObject({ ms: 1_800_000, late: true })
  })
  it('a hit inside 45 s is not late', () => {
    const r = fresh(); tap(r, 1, 'add', 2); tap(r, 3, 'mul', 5); tap(r, 1, 'mul', 3)
    expect(r.result).not.toHaveProperty('late')
  })
  it('the phone picture takes late and 30 minutes; the result line says overtime', () => {
    const v = cdView(null, { ...evOver, score: 10, off: 0, ms: 72_000, late: true }, 1) as CdView
    expect(v).toMatchObject({ state: 'over', ms: 72_000, late: true })
    expect(cdView('x', { ...evOver, ms: 1_800_000 }, 1)).toMatchObject({ ms: 1_800_000 })
    expect(cdView('x', { ...evOver, ms: 1_800_001 }, 1)).toBe('x')
    expect(cdText(v, newCd({ game: TV })).lines).toEqual(['Target 812 · 10 pts', 'Overtime hit (1:12)'])
    expect(cdText({ ...v, score: 7, off: 3 }, newCd({ game: TV })).lines).not.toContain('Overtime hit (1:12)')
  })
  it('the question has two buttons; overtime shows the time used, not the clock', () => {
    const calls: string[] = [], r = asked(), v = { ...pv('playing'), pv: r }
    const q = CountdownBoard({ view: v, run: r, onMenu: () => {}, onStart: () => {}, onKeepGoing: () => calls.push('keep'), onFinish: () => calls.push('finish') }) as unknown as Node
    expect(q.props['data-phase']).toBe('ask'); expect(txt(ofClass(q, 'desk-cd-ask')[0])).toContain('Keep going?'); expect(ofClass(q, 'desk-cd-clock')).toHaveLength(0)
    const ev = { stopPropagation: () => {} }
    expect(ofClass(q, 'desk-cd-keep').map(txt)).toEqual(['Keep going']); expect(ofClass(q, 'desk-cd-finish').map(txt)).toEqual(['Finish'])
    ofClass(q, 'desk-cd-keep')[0].props.onClick(ev); ofClass(q, 'desk-cd-finish')[0].props.onClick(ev); expect(calls).toEqual(['keep', 'finish'])
    cdKeepGoing(r, r.t0 + 47_000); cdTick(r, r.t0 + 72_000)
    const o = CountdownBoard({ view: v, run: r, onMenu: () => {}, onStart: () => {} }) as unknown as Node
    expect(o.props['data-phase']).toBe('over'); expect(ofClass(o, 'desk-cd-ask')).toHaveLength(0); expect(ofClass(o, 'desk-cd-clock')).toHaveLength(0)
    expect(txt(ofClass(o, 'desk-cd-used')[0])).toBe('1:12'); expect(tiles(o).length).toBeGreaterThan(0); expect(ofClass(o, 'desk-cd-done')).toHaveLength(1)
  })
  it('previews of the question and overtime', () => {
    expect(pv('ask').pv?.phase).toBe('ask'); expect(pv('overtime').pv?.phase).toBe('over'); expect(pv('overlate')).toMatchObject({ state: 'over', late: true, score: 10 })
  })
})

// ---- the phone's picture
const evPlay = { game: 'countdown', state: 'play', g: 3, daily: true, day: 20781, seed: 0, done: -1, streak: 2, run: 0, best: 41, by: 'menu', at: 5 }
const evOver = { game: 'countdown', state: 'over', g: 3, daily: false, day: 20781, seed: 4242, score: 7, off: 3, steps: 2, ms: 45000, streak: 2, run: 17, best: 41, new: false, by: 'again', at: 9 }
describe('Countdown picture', () => {
  it('junk leaves the picture, off removes only a countdown picture, round draws nothing', () => {
    const v = cdView(null, evPlay, 100) as CdView
    expect(isCountdown(v)).toBe(true)
    for (const bad of [null, 5, {}, { game: 'x' }, { game: 'countdown' }, { game: 'countdown', state: 'dance' }, { ...evOver, score: 6 }, { ...evOver, steps: 6 }, { ...evOver, off: -1 }, { game: 'countdown', state: 'over' }, { game: 'countdown', state: 'round', k: 'step' }]) expect(cdView(v, bad, 200)).toBe(v)
    expect(cdView(v, { game: 'countdown', state: 'off' }, 200)).toBeNull()
    expect(cdView('other', { game: 'countdown', state: 'off' }, 200)).toBe('other')
    expect(cdView(null, { game: 'countdown', state: 'round' }, 1)).toBeNull()
  })
  it('reads whole pictures', () => {
    expect(cdView(null, evPlay, 100)).toEqual({ game: 'countdown', state: 'play', g: 3, daily: true, day: 20781, seed: 0, done: -1, score: 0, off: 0, steps: 0, ms: 0, streak: 2, run: 0, best: 41, isNew: false, why: null, by: 'menu', at: 100 })
    expect(cdView(null, evOver, 100)).toMatchObject({ state: 'over', daily: false, seed: 4242, score: 7, off: 3, steps: 2, ms: 45000, run: 17, isNew: false, by: 'again' })
    expect(cdView(null, { ...evPlay, state: 'cancelled', why: 'idle', score: 7 }, 1)).toMatchObject({ state: 'cancelled', why: 'idle', score: 0 })
    expect(cdView(null, { ...evPlay, done: 10, by: 'pumps', daily: 'yes', streak: -4 }, 1)).toMatchObject({ done: 10, by: null, daily: false, streak: 0 })
    expect(cdView(null, { ...evOver, new: true }, 1)).toMatchObject({ isNew: true })
  })
  it('hold times, sticky, mood', () => {
    expect(CD_HOLD_MS).toEqual({ play: 65000, over: 65000, cancelled: 3000 })
    const v = cdView(null, evPlay, 0) as CdView
    expect(cdAlive(v, 64_999)).toBe(true); expect(cdAlive(v, 65_000)).toBe(false); expect(cdAlive({ ...v, sticky: true }, 1e12)).toBe(true)
    expect(cdMood(v)).toBe('calm'); expect(cdMood({ ...v, state: 'cancelled' })).toBeUndefined()
  })
  it('sceneOf routes it and keeps it', () => {
    const v = sceneOf(null, evPlay, 10)
    expect(isCountdown(v)).toBe(true)
    expect(sceneOf(v, { game: 'dots', state: 'off' }, 20)).toBe(v); expect(sceneOf(v, { game: 'c4', junk: 1 }, 20)).toBe(v)
    expect(sceneOf(v, { game: 'countdown', state: 'off' }, 20)).toBeNull()
    expect(sceneDots(v)).toBe(0); expect(sceneHold(v)).toBe(65000); expect(sceneAlive(v, 30)).toBe(true); expect(sceneMood(v!)).toBe('calm')
  })
  it('previews', () => {
    expect([...CD_PREVIEWS]).toEqual(['ready', 'readystreak', 'readydone', 'playing', 'picked', 'opped', 'step', 'bad', 'low', 'big', 'exact', 'timeup', 'ask', 'overtime', 'over', 'overlate', 'overdaily', 'overmiss', 'overnone', 'cancelled', 'cancelledcamera'])
    expect(previewCd('?desk=1&game=countdown', true)).toBeNull(); expect(previewCd('?desk=1&game=dots', false)).toBeNull()
    expect(previewCd('?desk=1&game=countdown&demo=1', false)).toBeNull(); expect(previewCd('?desk=1&game=countdown&state=nope', false)).toBeNull()
    const a = previewCd('?desk=1&game=countdown', false)!, b = previewCd('?desk=1&game=countdown&seed=5', false)!
    expect(a.pv?.phase).toBe('ready'); expect(a.pv?.game?.board).toEqual(TV.board); expect(b.pv?.game?.board).not.toEqual(TV.board)
  })
  it('every word is at most 20 characters (but the muted thumbs-up line, 21: amendment 8)', () => {
    for (const q of ['', '&seed=5']) for (const name of CD_PREVIEWS) {
      const v = previewCd('?desk=1&game=countdown&state=' + name + q, false)!, t = cdText(v, v.pv ?? newCd())
      for (const w of [t.big, t.mode, ...t.lines, t.small, t.best, t.again, t.status, t.hint]) expect(w.length, name + ' ' + w).toBeLessThanOrEqual(20)
      expect(t.thumbs.length).toBeLessThanOrEqual(21)
    }
    const v = { ...(previewCd('?desk=1&game=countdown&state=over', false) as CdView), run: 123456, best: 234567 }
    expect(cdText(v, v.pv!)).toMatchObject({ small: 'This run: 123456', best: 'Best run: 234567' })
  })
  it('the words of each state on the TV board', () => {
    const T = (n: string) => { const v = previewCd('?desk=1&game=countdown&state=' + n, false)!; return cdText(v, v.pv!) }
    expect(T('ready')).toMatchObject({ big: 'Countdown', mode: "Today's board", lines: ['Reach the target', 'Tap 2 numbers + sign', 'Exact 10, near 5-7', '45 seconds a board'], small: '' })
    expect(T('readystreak').small).toBe('Daily streak 3')
    expect(T('readydone')).toMatchObject({ mode: 'Daily done today', lines: ['You scored 10', 'Endless boards now'], small: 'Best run: 41' })
    expect(T('playing')).toMatchObject({ status: 'Closest counts', hint: 'Tap a number' })
    expect(T('picked').hint).toBe('Tap a sign'); expect(T('opped').hint).toBe('Tap a number')
    expect(T('step').status).toBe('Closest: 58'); expect(T('bad').status).toBe('Not a whole number'); expect(T('bad').hint).toBe('')
    expect(T('exact').status).toBe('Exact!'); expect(T('timeup').status).toBe("Time's up")
    expect(T('over')).toMatchObject({ big: 'Exact!', lines: ['Target 812 · 10 pts'], small: 'This run: 27', best: 'Best run: 41', again: 'Next board', thumbs: 'Thumbs up: next board' })
    expect(T('overdaily')).toMatchObject({ small: 'Daily streak 4', best: '', again: 'Play endless' })
    expect(T('overmiss')).toMatchObject({ big: '754 away', lines: ['Target 812 · 0 pts', 'Within 10 scores'], small: 'This run: 17', best: 'New best run' })
    expect(T('overnone')).toMatchObject({ big: 'No answer', lines: ['Target 812 · 0 pts'] })
    expect(T('cancelled')).toMatchObject({ big: 'Game stopped', lines: ['No touch for a while'] })
    expect(T('cancelledcamera').lines).toEqual(['My camera is off'])
  })
  it('cdGame', () => {
    const d = cdView(null, evPlay, 1) as CdView, e = cdView(null, evOver, 1) as CdView
    expect(cdGame(d)).toEqual(cdDaily(20781)); expect(cdGame(e)).toEqual(cdEndless(4242)); expect(cdGame({ ...d, state: 'cancelled' })).toBeNull()
    expect(cdGame(previewCd('?desk=1&game=countdown&state=step', false)!)).toEqual(TV)
  })
})

// ---- the board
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
const pv = (name: string, q = '') => previewCd('?desk=1&game=countdown&state=' + name + q, false)!
const board = (name: string, h: Partial<Parameters<typeof CountdownBoard>[0]> = {}, q = '') => { const v = pv(name, q); return CountdownBoard({ view: v, run: v.pv ?? newCd(), onMenu: () => {}, onStart: () => {}, ...h }) as unknown as Node }
const ofClass = (n: Node, cls: string) => walk(n).filter((x) => String(x.props?.class ?? '').split(' ').includes(cls))
const txt = (n: Node): string => (typeof n.props.children === 'string' || typeof n.props.children === 'number' ? String(n.props.children) : walk(n.props.children).map((x) => (typeof x.props?.children === 'string' || typeof x.props?.children === 'number' ? String(x.props.children) : '')).join(''))
const tiles = (n: Node) => ofClass(n, 'desk-cd-tile')
describe('CountdownBoard', () => {
  it('the root', () => {
    for (const name of CD_PREVIEWS) { const b = board(name), v = pv(name); expect(b.props.class).toBe('desk-game desk-cd'); expect(b.props['data-state']).toBe(v.state); expect(b.props['data-phase']).toBe(v.state === 'play' ? v.pv!.phase : v.state) }
  })
  it('playing: tiles, signs, Undo disabled, no Done, clock, target', () => {
    const b = board('playing')
    expect(tiles(b).map(txt)).toEqual(['75', '50', '8', '7', '3', '2'])
    expect(ofClass(b, 'desk-cd-op').map(txt)).toEqual(['+', '−', '×', '÷'])
    expect(ofClass(b, 'desk-cd-undo')[0].props.disabled).toBe(true); expect(ofClass(b, 'desk-cd-done')).toHaveLength(0)
    expect([ofClass(b, 'desk-cd-clock')[0].props.children].flat().join('')).toBe('45 s'); expect(txt(ofClass(b, 'desk-cd-target')[0])).toBe('812')
  })
  it('picked and opped', () => {
    expect(tiles(board('picked')).map((x) => x.props['data-on'] !== undefined)).toEqual([false, true, false, false, false, false])
    const o = board('opped'); expect(ofClass(o, 'desk-cd-op').map((x) => x.props['data-on'] !== undefined)).toEqual([true, false, false, false])
  })
  it('step: five tiles, the new one pops and is picked; Undo and Done show', () => {
    const b = board('step'), t = tiles(b)
    expect(t.filter((x) => x.props['data-empty'] !== undefined)).toHaveLength(1)
    expect(txt(t[1])).toBe('58'); expect(t[1].props['data-new']).toBe(''); expect(t[1].props['data-on']).toBe('')
    expect(ofClass(b, 'desk-cd-undo')[0].props.disabled).toBe(false); expect(ofClass(b, 'desk-cd-done')).toHaveLength(1); expect(b.props['data-steps']).toBe(1)
  })
  it('bad, low, big, exact, timeup', () => {
    const bad = board('bad'); expect(bad.props['data-bad']).toBe(''); expect(txt(ofClass(bad, 'desk-cd-status')[0])).toBe('Not a whole number')
    expect(ofClass(board('low'), 'desk-cd-clock')[0].props['data-low']).toBe('')
    const big = tiles(board('big')).find((x) => txt(x) === '30000')!; expect(big.props['data-len']).toBe('5')
    const ex = board('exact'); expect(ex.props['data-exact']).toBe(''); expect(ex.props['data-phase']).toBe('done'); expect(txt(ofClass(ex, 'desk-cd-status')[0])).toBe('Exact!')
    const tu = board('timeup'); expect(tu.props['data-exact']).toBeUndefined(); expect(txt(ofClass(tu, 'desk-cd-status')[0])).toBe("Time's up")
  })
  it('ready: Start only; the mode line', () => {
    const b = board('ready'), go = ofClass(b, 'desk-cd-go')
    expect(go).toHaveLength(1); expect(go[0].props.children).toBe('Start'); expect(tiles(b)).toHaveLength(0)
    expect(ofClass(b, 'desk-cd-mode')).toHaveLength(1)
  })
  it('over: his steps beside Jarvis\'s', () => {
    const b = board('over'), ways = ofClass(b, 'desk-cd-way')
    expect(ways).toHaveLength(2)
    const steps = (who: string) => ofClass(b, 'desk-cd-way').find((x) => x.props['data-who'] === who)!, lines = (w: Node) => ofClass(w, 'desk-cd-step').map(txt)
    expect(lines(steps('you'))).toEqual(['50 + 8 = 58', '7 × 2 = 14', '58 × 14 = 812'])
    expect(lines(steps('jarvis'))).toEqual(TV.sol.steps.map(cdLine))
    expect(txt(ofClass(b, 'desk-cd-again')[0])).toBe('Next board'); expect(b.props['data-score']).toBe(10)
    expect(txt(ofClass(b, 'desk-cd-thumbs')[0])).toBe('Thumbs up: next board')
  })
  it('overnone says No steps; a reloaded over page has only Jarvis', () => {
    expect(ofClass(board('overnone'), 'desk-cd-step').map(txt)).toContain('No steps')
    const v = pv('over'), b = CountdownBoard({ view: { ...v, pv: undefined }, run: newCd({ game: TV }), onMenu: () => {}, onStart: () => {} }) as unknown as Node
    expect(ofClass(b, 'desk-cd-way').map((x) => x.props['data-who'])).toEqual(['jarvis'])
  })
  it('a long step line is marked', () => {
    const v = pv('over'), r = newCd({ game: TV }); r.best = { value: 1, off: 1, steps: [{ a: 10000, op: 'add', b: 10000, c: 20000 }, { a: 100000, op: 'mul', b: 100000, c: 1e10 }] }
    const b = CountdownBoard({ view: v, run: r, onMenu: () => {}, onStart: () => {} }) as unknown as Node
    const st = ofClass(b, 'desk-cd-step'); expect(st.map((x) => x.props['data-long'])).toEqual(st.map((x) => (txt(x).length > 20 ? '' : undefined))); expect(st.some((x) => x.props['data-long'] === '')).toBe(true)
  })
  it('cancelled has only Menu; the others have it too', () => {
    expect(walk(board('cancelled')).filter((x) => x.type === 'button').map((x) => x.props['aria-label'])).toEqual(['Open the menu'])
    expect(walk(board('ready')).filter((x) => x.props['aria-label'] === 'Open the menu')).toHaveLength(1)
  })
  it('every handler stops propagation and calls through', () => {
    const calls: string[] = []
    const v = pv('step'), b = CountdownBoard({ view: v, run: v.pv!, onMenu: () => calls.push('menu'), onStart: () => calls.push('start'), onAgain: () => calls.push('again'), onTile: (i) => calls.push('tile' + i), onOp: (o) => calls.push(o), onUndo: () => calls.push('undo'), onDone: () => calls.push('done') }) as unknown as Node
    const ev = { stopPropagation: () => calls.push('~') }
    tiles(b)[0].props.onClick(ev); ofClass(b, 'desk-cd-op')[2].props.onClick(ev); ofClass(b, 'desk-cd-undo')[0].props.onClick(ev); ofClass(b, 'desk-cd-done')[0].props.onClick(ev)
    walk(b).find((x) => x.props['aria-label'] === 'Open the menu')!.props.onClick(ev)
    ofClass(board('ready', { onStart: () => calls.push('start') }), 'desk-cd-go')[0].props.onClick(ev)
    const o = board('over', { onAgain: () => calls.push('again') }); ofClass(o, 'desk-cd-again')[0].props.onClick(ev)
    expect(calls).toEqual(['~', 'tile0', '~', 'mul', '~', 'undo', '~', 'done', '~', 'menu', '~', 'start', '~', 'again'])
  })
  it('DeskScreen has the countdown icon', () => { expect(readFileSync(new URL('../src/desk/DeskScreen.tsx', import.meta.url), 'utf8')).toContain('id="desk-s-countdown"') })
})
