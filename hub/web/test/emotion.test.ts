import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Director, EMOTIONS, N, PICKS, TRIGGER_ONLY, idlePick, toVars, type EmoId, type Frame } from '../src/desk/emotion'

const FRAME = 1000 / 60
const picked = JSON.parse(readFileSync(new URL('../../spec/emotion-lab/picks.json', import.meta.url), 'utf8'))
const ids = Object.keys(picked.emotions) as EmoId[]
const EXIT_S: Record<string, number> = { slow: 1.5, veryslow: 3, blink: .9, lookaway: 1.4 }
const KEYS = Object.keys(N) as (keyof typeof N)[]
const chainOf = (id: EmoId): EmoId[] => { const out = [id]; let t = picked.emotions[id].then; while (t !== 'rest' && out.length < 4) { out.push(t); t = picked.emotions[t].then } return out }

type Step = { at: number; id: string | null; phase: string | null; p: Frame }
// play one emotion and step the fake clock at 60 fps until its chain is over
function run(id: EmoId, ms = Director.chainMs(id) + 500, here = true, rand = () => .5): Step[] {
  const d = new Director(), out: Step[] = []
  d.frame(0, { here, awayMs: 0, rand })
  d.play(id, 0)
  for (let i = 0; i * FRAME <= ms; i++) { const at = i * FRAME; const p = d.frame(at, { here, awayMs: 0, rand }); out.push({ at, ...d.current(), p }) }
  return out
}
// [id, phase, first ms, last ms] for each run of the same id and phase
function spans(steps: Step[]) {
  const out: { id: string | null; phase: string | null; from: number; to: number }[] = []
  for (const s of steps) { const l = out.at(-1); if (l && l.id === s.id && l.phase === s.phase) l.to = s.at + FRAME; else out.push({ id: s.id, phase: s.phase, from: s.at, to: s.at + FRAME }) }
  return out
}

describe('G1: the picks are law', () => {
  it('the 20 lab emotions, with picks.json as saved', () => {
    expect(Object.keys(EMOTIONS).sort()).toEqual([...ids].sort())
    expect(ids).toHaveLength(20)
    expect(PICKS).toEqual(picked.emotions)
  })
  it('poses and lives are the lab\'s numbers', () => {
    const lab = readFileSync(new URL('../../spec/emotion-lab/lab.html', import.meta.url), 'utf8')
    const rows = [...lab.matchAll(/\{id:'(\w+)',name:[^\n]*?pose:(\{[^}]*\}),life:'(\w+)'/g)]
    expect(rows).toHaveLength(20)
    for (const [, id, pose, life] of rows) expect(EMOTIONS[id as EmoId], id).toEqual({ pose: new Function(`return (${pose})`)(), life })
    const n = lab.match(/const N=(\{[^}]*\});/)![1]
    expect(N).toEqual(new Function(`return (${n})`)())
  })
  it.each(ids)('%s: the hold and the exit last what picks.json says, within one frame', (id) => {
    const got = spans(run(id)).filter((s) => s.id !== null)
    const chain = chainOf(id)
    for (const link of chain) {
      const pick = picked.emotions[link]
      const hold = got.find((s) => s.id === link && s.phase === 'hold')!, exit = got.find((s) => s.id === link && s.phase === 'exit')!
      expect(Math.abs(hold.to - hold.from - pick.hold * 1000), `${link} hold`).toBeLessThanOrEqual(FRAME + .001)
      expect(Math.abs(exit.to - exit.from - EXIT_S[pick.exit] * 1000), `${link} exit`).toBeLessThanOrEqual(FRAME + .001)
    }
  })
  it('enter glitch: 0.4 s of glitch first, then the emotion, once', () => {
    const steps = run('angry'), s = spans(steps)
    expect(s[0]).toMatchObject({ id: 'angry', phase: 'enter' })
    expect(Math.abs(s[0].to - s[0].from - 400)).toBeLessThanOrEqual(FRAME + .001)
    expect(s.filter((x) => x.phase === 'enter')).toHaveLength(1)
    expect(steps[1].p.glitch).toBeGreaterThan(.9)
  })
  it.each<[EmoId, string[]]>([['angry', ['angry', 'sulk', 'doze']], ['yawn', ['yawn', 'doze']]])('the chain from %s runs in order, then rest', (id, want) => {
    const steps = run(id, Director.chainMs(id) + 1000)
    const order = spans(steps).filter((s) => s.phase === 'hold').map((s) => s.id)
    expect(order).toEqual(want)
    expect(steps.at(-1)!.id).toBeNull()
  })
  // brain decision 4: an exit with a "then" blends into the next pose; only the last link goes to rest
  it.each(ids.filter((id) => picked.emotions[id].then !== 'rest'))('the chain from %s never shows the rest face between links', (id) => {
    const steps = run(id), last = chainOf(id).at(-1)
    const first = steps.findIndex((s) => s.id === id && s.phase === 'exit'), end = steps.findIndex((s) => s.id === last && s.phase === 'hold')
    expect(first).toBeGreaterThan(0); expect(end).toBeGreaterThan(first)
    const restSm = (at: number) => .5 + .28 * Math.sin(at / 1000 * .45) + .1 * Math.sin(at / 1000 * 1.13) // the breathing smile
    expect(steps.slice(first, end).filter((s) => Math.abs(s.p.sm - restSm(s.at)) <= .05 && s.p.top < .05).map((s) => `${s.id} ${Math.round(s.at)}`)).toEqual([])
  })
  it.each(ids.filter((id) => picked.emotions[id].then !== 'rest'))('the exit of %s heads for the next pose, never past it toward rest', (id) => {
    const next = picked.emotions[id].then as EmoId, steps = run(id)
    const exit = steps.filter((s) => s.id === id && s.phase === 'exit'), start = exit[0].p
    const of = (e: EmoId, k: keyof typeof N) => ({ ...N, ...EMOTIONS[e].pose })[k] as number
    for (const k of ['top', 'sm', 'mw', 'tilt', 'bot', 'bo'] as const) {
      const span = [start[k], of(id, k), of(next, k)], lo = Math.min(...span) - .01, hi = Math.max(...span) + .01
      for (const s of exit) { expect(s.p[k], `${k} at ${Math.round(s.at)}`).toBeGreaterThanOrEqual(lo); expect(s.p[k], `${k} at ${Math.round(s.at)}`).toBeLessThanOrEqual(hi) }
    }
  })
  it('a chained link starts from the face as it is: no snap at the join', () => {
    const steps = run('angry')
    for (let i = 1; i < steps.length; i++) {
      if (steps[i].id === steps[i - 1].id || steps[i - 1].id === null || steps[i].id === null) continue
      for (const k of KEYS) expect(Math.abs(steps[i].p[k] - steps[i - 1].p[k]), `${steps[i].id} ${k}`).toBeLessThanOrEqual(.12)
    }
  })
  // brain decision 2: alt eyes (^^ and > <) leave behind shut lids, never in one open frame
  describe.each(['giggle', 'tickled'] as const)('%s leaves its symbol eyes behind shut lids', (id) => {
    const shut = (f: Frame) => Math.min(1, f.top + f.blink)
    it.each([1000 / 60, 40, 50])('at a %d ms frame', (dt) => {
      const d = new Director(), ctx = { here: true, awayMs: 0, rand: () => .5 }, out: { at: number; p: Frame; phase: string | null }[] = []
      d.frame(0, ctx); d.play(id, 0)
      for (let at = 0; at <= Director.chainMs(id) + 500; at += dt) { const p = d.frame(at, ctx); out.push({ at, p, phase: d.current().phase }) }
      const exit = out.findIndex((s) => s.phase === 'exit'), drop = out.findIndex((s, i) => i >= exit && s.p.alt === '')
      expect(drop).toBeGreaterThan(exit) // the symbol eyes stay while the lids close
      expect(shut(out[drop].p)).toBeGreaterThanOrEqual(.99)
      for (const s of out.slice(drop)) if (s.at - out[drop].at <= 80 + .001) expect(shut(s.p), `${Math.round(s.at - out[drop].at)} ms after the drop`).toBeGreaterThanOrEqual(.9)
      const after = out.slice(exit, exit + Math.ceil(600 / dt))
      expect(after.filter((s, i) => s.p.blink > .5 && !(i > 0 && after[i - 1].p.blink > .5))).toHaveLength(1) // one blink, not two
      expect(after.at(-1)!.p.blink).toBe(0) // and the eyes open again
    })
  })
  // brain decision 2 = B: the symbols squash to a flat line (--sqy 1 -> .08, 80 ms, ease-in) before they are swapped out
  describe.each(['giggle', 'tickled'] as const)('%s squashes its symbol eyes flat before it drops them', (id) => {
    const sqy = (f: Frame) => Number(toVars(f)['--sqy'])
    it.each([1000 / 60, 40, 50])('at a %d ms frame', (dt) => {
      const d = new Director(), ctx = { here: true, awayMs: 0, rand: () => .5 }, out: { at: number; p: Frame; phase: string | null }[] = []
      d.frame(0, ctx); d.play(id, 0)
      for (let at = 0; at <= Director.chainMs(id) + 500; at += dt) { const p = d.frame(at, ctx); out.push({ at, p, phase: d.current().phase }) }
      const exit = out.findIndex((s) => s.phase === 'exit'), drop = out.findIndex((s, i) => i >= exit && s.p.alt === '')
      for (const s of out.slice(0, exit)) expect(sqy(s.p), `hold ${Math.round(s.at)}`).toBe(1)
      const squash = out.slice(exit, drop).map((s) => sqy(s.p))
      expect(squash).toEqual([...squash].sort((a, b) => b - a)) // only ever flatter
      expect(squash.at(-1)).toBe(.08) // one painted frame is the flat line, with the symbols still on
      expect(squash.filter((v) => v === .08)).toHaveLength(1)
      expect(out[drop - 1].at - out[exit].at).toBeLessThanOrEqual(80 + dt + .001)
      for (const s of out.slice(drop)) expect(sqy(s.p), `after the drop ${Math.round(s.at)}`).toBe(1)
    })
  })
  it('the squash eases in over the 80 ms', () => {
    const d = new Director(), ctx = { here: true, awayMs: 0, rand: () => .5 }
    d.frame(0, ctx); d.play('tickled', 0)
    let at = 0
    while (d.current().phase !== 'exit') d.frame(at += 1, ctx)
    const t0 = at, got = [20, 40, 60].map((ms) => { while (at < t0 + ms) d.frame(at += 1, ctx); return Number(toVars(d.frame(at, ctx))['--sqy']) })
    expect(got[0]).toBeCloseTo(1 - .92 * .0625, 1); expect(got[1]).toBeCloseTo(1 - .92 * .25, 1); expect(got[2]).toBeCloseTo(1 - .92 * .5625, 1)
  })
  it('symbol eyes that start in the middle of a blink are not squashed', () => {
    const d = new Director(), ctx = { here: true, awayMs: 0, rand: () => .5 }
    let at = 0, p = d.frame(at, ctx)
    while (p.blink < .5) p = d.frame(at += FRAME, ctx)
    d.play('giggle', at)
    for (let i = 0; i < 30; i++) expect(toVars(d.frame(at += FRAME, ctx))['--sqy']).toBe('1')
  })
  it('chainMs is the whole chain: pre-glitch, holds and exits', () => {
    expect(Director.chainMs('angry')).toBe(400 + 2500 + 3000 + 4000 + 3000 + 6000 + 900)
    expect(Director.chainMs('tickled')).toBe(1900 + 900)
    const s = spans(run('angry', Director.chainMs('angry') + 500)).filter((x) => x.id !== null)
    expect(Math.abs(s.at(-1)!.to - Director.chainMs('angry'))).toBeLessThanOrEqual(FRAME + .001)
  })
  it.each(ids)('%s: no param jumps more than 0.12 between frames of an exit (a blink aside)', (id) => {
    for (const here of [true, false]) {
      const steps = run(id, undefined, here)
      for (let i = 1; i < steps.length; i++) {
        if (steps[i].phase !== 'exit') continue
        for (const k of KEYS) expect(Math.abs(steps[i].p[k] - steps[i - 1].p[k]), `${steps[i].id} ${k} at ${Math.round(steps[i].at)} ms`).toBeLessThanOrEqual(.12)
      }
    }
  })
  it('exit blink blinks as the exit starts', () => {
    const steps = run('tickled')
    const i = steps.findIndex((s) => s.phase === 'exit')
    expect(Math.max(...steps.slice(i, i + 12).map((s) => s.p.blink))).toBeGreaterThan(.9)
  })
  it('exit lookaway looks to the other side on the way out', () => {
    const exit = run('thinking').filter((s) => s.phase === 'exit' && s.id === 'thinking')
    expect(Math.max(...exit.map((s) => s.p.gx))).toBeGreaterThan(.1) // thinking looks left (-.6)
  })
  it('release: a sustained emotion holds past its pick, then exits; released early it still holds its pick', () => {
    for (const [releaseAt, want] of [[9000, 9000], [500, 3000]]) {
      const d = new Director(), ctx = { here: true, awayMs: 0, rand: () => .5 }
      d.frame(0, ctx); d.play('listening', 0, true)
      let at = 0
      for (; d.current().phase !== 'exit' && at < 20_000; at += FRAME) { if (at >= releaseAt) d.release(); d.frame(at, ctx) }
      expect(Math.abs(at - FRAME - want)).toBeLessThanOrEqual(FRAME + .001)
    }
  })
  it('play cancels the running emotion with no exit', () => {
    const d = new Director(), ctx = { here: true, awayMs: 0, rand: () => .5 }
    d.frame(0, ctx); d.play('sulk', 0); d.frame(1000, ctx); d.play('tickled', 1000)
    expect(d.current()).toEqual({ id: 'tickled', phase: 'hold' })
  })
})

describe('rest', () => {
  const rest = (secs: number, here: boolean, awayFrom = 0, rand = () => .5) => {
    const d = new Director(), out: Frame[] = []
    for (let i = 0; i <= secs * 60; i++) out.push(d.frame(i * FRAME, { here, awayMs: here ? 0 : awayFrom + i * FRAME, rand }))
    return out
  }
  const range = (f: Frame[], k: keyof typeof N) => Math.max(...f.map((x) => x[k])) - Math.min(...f.map((x) => x[k]))
  it('the smile is never frozen while he is here', () => {
    const f = rest(20, true)
    for (let s = 2; s < 20; s += 2) expect(range(f.slice((s - 2) * 60, s * 60), 'sm'), `second ${s}`).toBeGreaterThan(.02)
  })
  it.each([[0, 'nod'], [.3, 'smirk'], [.55, 'hum'], [.9, 'glance']] as const)('habit at rand %s: %s plays', (r, name) => {
    const f = rest(14, true, 0, () => r)
    const peak = { nod: () => Math.max(...f.map((x) => x.pit)) > .1, smirk: () => Math.max(...f.map((x) => x.sk)) > .3, hum: () => Math.min(...f.map((x) => x.mw)) < .7, glance: () => Math.max(...f.map((x) => Math.abs(x.yaw))) > .1 }
    expect(peak[name]()).toBe(true)
  })
  it('away under 2 min: only looking around', () => {
    const f = rest(20, false, 30_000)
    expect(Math.max(...f.slice(300).map((x) => x.top))).toBeLessThan(.2)
    expect(Math.max(...f.map((x) => Math.abs(x.gx)))).toBeGreaterThan(.4)
  })
  it('away over 2 min: stare takes every other 8 s', () => {
    const f = rest(32, false, 120_000) // 120 s = 8 s block 15 (odd: stare)
    expect(f[6 * 60].top).toBeGreaterThan(.18)
    expect(f[14 * 60].top).toBeLessThan(.1)
  })
  it('away 10 min: he dozes', () => {
    const f = rest(5, false, 601_000)
    expect(f.at(-1)!.top).toBeGreaterThan(.8)
  })
})

describe('idlePick', () => {
  const NOON = 12 * 60, EVENING = 21 * 60
  const draws = (min: number) => {
    let seed = 1
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const got: EmoId[] = []
    for (let i = 0; i < 10_000; i++) got.push(idlePick(rand, min, got.at(-1)))
    return got
  }
  const POOL = ['bored', 'curious', 'eyeroll', 'giggle', 'plotting', 'proud', 'smirk', 'thinking', 'unfocused', 'unimpressed']
  it('never repeats and never returns a trigger-only id (10k draws)', () => {
    for (const min of [NOON, EVENING]) {
      const got = draws(min)
      expect(got.some((id, i) => id === got[i - 1])).toBe(false)
      expect(got.filter((id) => TRIGGER_ONLY.includes(id))).toEqual([])
    }
    expect([...TRIGGER_ONLY].sort()).toEqual(['angry', 'doze', 'glitch', 'greet', 'listening', 'sad', 'sulk', 'surprised', 'tickled'])
  })
  it('yawn only in the evening window', () => {
    expect([...new Set(draws(NOON))].sort()).toEqual(POOL)
    expect([...new Set(draws(EVENING))].sort()).toEqual([...POOL, 'yawn'].sort())
  })
})

describe('toVars', () => {
  const v = (over: Partial<Frame>) => toVars({ ...N, alt: '', blink: 0, ...over })
  const SHAPE = /^path\("M( ?-?[\d.]+){2}( C( -?[\d.]+){6}){4}"\)$/
  it('rest', () => {
    expect(v({})).toMatchObject({ '--lt': '0', 'r:--lt': '0', '--lb': '0', '--lr': '0', '--es': '1', '--mx': '0', '--my': '0', '--bo': '0', '--by': '0', 'rbrow:--by': '0', '--br': '0', '--tilt': '0deg', '--lift': '0', '--mox': '0', '--sf': '0', '--t': '0ms' })
  })
  it('lids, gaze, brows and head map as the plan says', () => {
    const o = v({ top: .5, wink: .3, bot: .4, tilt: .6, gx: .5, gy: .5, yaw: .5, by: .5, bt: .5, ba: .6, rol: .25, pit: .5, bo: 1, es: 1.12 })
    expect(o).toMatchObject({ '--lt': '13.5', 'r:--lt': '21.6', '--lb': '10.8', '--lr': '10.8', '--es': '1.12', '--mx': '4.5', '--my': '-2', '--mox': '3', '--bo': '1', '--by': '-3', 'rbrow:--by': '-5.4', '--br': '11', '--tilt': '-3deg', '--lift': '2' })
  })
  it('the lid never passes 27 and the blink closes both', () => {
    expect(v({ top: .9, wink: .5, blink: 1 })).toMatchObject({ '--lt': '27', 'r:--lt': '27' })
  })
  it('the mouth: one command structure open and closed; open fills and drops the lower edge', () => {
    const shut = v({ sm: 1 }), open = v({ sm: 1, op: .5 })
    expect(shut['--sd']).toMatch(SHAPE); expect(open['--sd']).toMatch(SHAPE)
    expect(shut['--sf']).toBe('0'); expect(open['--sf']).toBe('1')
    const nums = (s: string) => s.match(/-?[\d.]+/g)!.map(Number)
    // M x y, then C x1 y1 x2 y2 x y: the middle of the upper curve is the end of the first C, of the lower the end of the third
    expect(nums(shut['--sd']).slice(0, 2)).toEqual([5, 6])
    expect(nums(shut['--sd'])[7]).toBe(10); expect(nums(shut['--sd'])[19]).toBe(10)
    expect(nums(open['--sd'])[19]).toBeCloseTo(13.5)
  })
})
