// Jarvis's emotions: the director, ported from the lab Robin approved (hub/spec/emotion-lab/lab.html). Pure: no DOM, the clock and
// the random source are passed in. The poses and numbers are the lab's: change them there first.
import type { Mood } from './faceState'
import picks from '../../../spec/emotion-lab/picks.json'
import { YAWN_FROM, YAWN_TO } from './idle'

export const N = { top: 0, bot: 0, tilt: 0, wink: 0, es: 1, gx: 0, gy: 0, bo: 0, by: 0, bt: 0, ba: 0, sm: .55, mw: 1, sk: 0, op: 0, yaw: 0, pit: 0, rol: 0, glitch: 0 }
type Nums = typeof N
type Alt = '' | 'chev' | 'caret'
export type P = Nums & { alt: Alt }
export type Frame = P & { blink: number; squash?: number } // blink: 0 open .. 1 shut, added to both lids. squash: 0..1, the symbol eyes flattening
const KEYS = Object.keys(N) as (keyof Nums)[]
const HEAD: (keyof Nums)[] = ['yaw', 'pit', 'rol']

type Life = 'none' | 'nod2' | 'listen' | 'bounce' | 'wiggle' | 'browRaise' | 'sideShift' | 'sway' | 'tiltSwap' | 'drift' | 'slowBlink' | 'circle' | 'jitter' | 'tremble' | 'peek' | 'yawn' | 'sigh' | 'nodOff'
export type EmoId = 'greet' | 'listening' | 'giggle' | 'tickled' | 'smirk' | 'plotting' | 'proud' | 'curious' | 'thinking' | 'surprised' | 'unimpressed' | 'eyeroll' | 'glitch' | 'angry' | 'sulk' | 'sad' | 'yawn' | 'bored' | 'unfocused' | 'doze'
export const EMOTIONS: Record<EmoId, { pose: Partial<P>; life: Life }> = {
  greet: { pose: { sm: 1, bot: .4, pit: -.15, es: 1.04 }, life: 'nod2' },
  listening: { pose: { es: 1.12, bo: 1, by: .5, sm: .2, mw: .45, op: .16, rol: .15 }, life: 'listen' },
  giggle: { pose: { alt: 'caret', sm: 1, op: .25, mw: 1.1 }, life: 'bounce' },
  tickled: { pose: { alt: 'chev', sm: 1, op: .15 }, life: 'wiggle' },
  smirk: { pose: { sk: .7, sm: .35, mw: .85, wink: .3, bo: 1, ba: .6, by: .1 }, life: 'browRaise' },
  plotting: { pose: { gx: .5, top: .35, sk: .5, sm: .6, bo: 1, bt: .4 }, life: 'sideShift' },
  proud: { pose: { pit: -.4, top: .32, sm: .8 }, life: 'sway' },
  curious: { pose: { rol: .35, es: 1.1, bo: 1, ba: .8, sm: .1, mw: .5 }, life: 'tiltSwap' },
  thinking: { pose: { gx: -.6, gy: .6, sk: -.6, sm: .05, mw: .6, top: .12, yaw: -.25, pit: -.1 }, life: 'drift' },
  surprised: { pose: { es: 1.3, bo: 1, by: .9, sm: 0, mw: .45, op: .6, pit: -.1 }, life: 'none' },
  unimpressed: { pose: { top: .5, sm: 0, mw: .8 }, life: 'slowBlink' },
  eyeroll: { pose: { top: .2, sm: .1, sk: -.3 }, life: 'circle' },
  glitch: { pose: { glitch: 1 }, life: 'jitter' },
  angry: { pose: { tilt: .6, top: .3, bot: .18, bo: 1, bt: .6, by: -.3, sm: -.45, mw: .7 }, life: 'tremble' },
  sulk: { pose: { yaw: .7, gx: .8, top: .3, sm: -.3, mw: .6, rol: -.1 }, life: 'peek' },
  sad: { pose: { tilt: -.5, bo: 1, bt: -.5, sm: -.55, pit: .25, gy: -.4, top: .15 }, life: 'none' },
  yawn: { pose: { top: .65, op: .8, mw: .55, sm: 0, pit: -.2 }, life: 'yawn' },
  bored: { pose: { top: .35, sm: -.05, sk: .3, mw: .7, rol: .12, gx: -.3, gy: -.2 }, life: 'sigh' },
  unfocused: { pose: { gx: .55, gy: .45, top: .2, sm: .1, mw: .5, es: .95 }, life: 'drift' },
  doze: { pose: { top: .92, sm: .1, mw: .6, pit: .3 }, life: 'nodOff' },
}

type Enter = 'snap' | 'quick' | 'smooth' | 'slow' | 'glitch'
type Exit = 'slow' | 'veryslow' | 'blink' | 'lookaway'
export type Pick = { hold: number; enter: Enter; exit: Exit; then: 'rest' | EmoId; keep: boolean }
export const PICKS = picks.emotions as Record<EmoId, Pick>
const TAU_IN: Record<Enter, number> = { snap: 0, quick: .05, smooth: .13, slow: .33, glitch: 0 }
const TAU_OUT: Record<Exit, number> = { slow: .5, veryslow: 1, blink: .3, lookaway: .4 }
const EXIT_S: Record<Exit, number> = { slow: 1.5, veryslow: 3, blink: .9, lookaway: 1.4 }
const GLITCH_ENTER_S = .4
const CHAIN_MAX = 4
// Leaving symbol eyes (^^, > <): the lids are not drawn under them, so the symbols squash flat instead. One frame shows them flat; then
// they drop over shut lids, which stay shut a moment and open on normal eyes.
const SHUT_S = .08, OPEN_S = .09, FLAT = .08 // FLAT: the symbols' height when fully squashed
const DOZE_AWAY_S = 600, STARE_AWAY_S = 120, STARE_BLOCK_S = 8
const HABITS = ['nod', 'smirk', 'hum', 'glance'] as const

const ss = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x))
const bell = (t: number, a: number, b: number) => (t < a || t > b ? 0 : Math.sin(Math.PI * (t - a) / (b - a)))
function lifeOff(kind: Life, t: number, o: Nums) {
  switch (kind) {
    case 'nod2': o.pit += .22 * bell(t, .15, .55) + .18 * bell(t, .6, 1); break
    case 'listen': o.pit += .08 * bell(t % 1.6, 0, .5); o.op += .06 * Math.sin(t * 5) * Math.sin(t * 1.3); break
    case 'bounce': o.pit += -.09 * Math.abs(Math.sin(t * 14)); break
    case 'wiggle': o.rol += .28 * Math.sin(t * 25) * Math.max(0, 1 - t * 1.4); break
    case 'browRaise': o.by += .35 * Math.max(0, Math.sin(t * 2.2)); break
    case 'sideShift': o.gx += Math.sin(t * 1.7) > 0 ? .5 : -.6; break
    case 'sway': o.rol += .12 * Math.sin(t * 2.2); break
    case 'tiltSwap': o.rol += -.7 * ss((t - 1.4) / .5); o.ba *= t > 1.4 ? -1 : 1; break
    case 'drift': o.gx += .12 * Math.sin(t * .9); o.gy += .08 * Math.sin(t * 1.3); break
    case 'slowBlink': o.top += .45 * bell(t % 2.6, 1.6, 2.4); break
    case 'circle': { const a = Math.PI / 2 + t * Math.PI * 1.6; o.gx += .8 * Math.cos(a); o.gy += .7 * Math.sin(a) - .2; break }
    case 'jitter': { const k = Math.floor(t * 12); o.gx += ((k * 7919) % 7 - 3) * .08; o.gy += ((k * 104729) % 5 - 2) * .07; break }
    case 'tremble': o.gx += .025 * Math.sin(t * 55); break
    case 'peek': { const b = bell(t, 1.6, 2.6); o.gx -= 1.4 * b; o.yaw -= .25 * b; break }
    case 'yawn': o.op *= bell(t, 0, 2.2) * 1.1; o.top += .2 * bell(t, .3, 2); break
    case 'sigh': o.pit += .18 * bell(t, 1, 2.4); o.top += .15 * bell(t, 1, 2.4); break
    case 'nodOff': { const c = t % 3.4; o.pit += c < 2.9 ? .35 * ss(c / 2.9) : -.1; o.top += c < 2.9 ? .05 : -.5; break }
  }
}
const posed = (id: EmoId): Nums => { const { alt: _, ...pose } = EMOTIONS[id].pose; return { ...N, ...pose } }

export type Phase = 'enter' | 'hold' | 'exit'
export type Ctx = { here: boolean; awayMs: number; rand: () => number }
// t0 and hold in seconds on the director's clock. sustain: the hold does not end until release(). link: 1 for a played emotion, +1 for each "then".
type Act = { id: EmoId; phase: Phase; t0: number; hold: number; sustain: boolean; link: number }

export class Director {
  private start: number | null = null
  private T = 0
  private act: Act | null = null
  private cur: Nums = { ...N }
  private alt: Alt = ''
  private tau = .25
  private blinkAmt = 0
  private blinkT: number | null = null
  private nextBlink = 3.5
  private shut: { t0: number; flat: boolean; drop: number | null } | null = null
  private sacc = { gx: 0, gy: 0, next: 1 }
  private habit = { kind: '' as '' | typeof HABITS[number], t0: 0, next: 4 }

  private seconds(now: number) { this.start ??= now; return (now - this.start) / 1000 }

  // How long play(id) runs to its rest: the pre-glitch, every hold and exit down the "then" chain.
  static chainMs(id: EmoId): number {
    let s = 0
    for (let at: Pick['then'] = id, link = 1; at !== 'rest' && link <= CHAIN_MAX; at = PICKS[at].then, link++) {
      const p: Pick = PICKS[at]
      s += (p.enter === 'glitch' && at !== 'glitch' ? GLITCH_ENTER_S : 0) + p.hold + EXIT_S[p.exit]
    }
    return Math.round(s * 1000)
  }

  play(id: EmoId, now: number, sustain = false) {
    const t = this.seconds(now)
    if (PICKS[id].enter === 'glitch' && id !== 'glitch') this.glitchIn(id, t, sustain, 1)
    else this.begin(id, t, sustain, 1)
  }
  // A sustained emotion may end: at once if it has had its picked hold, else when it has.
  release() {
    const a = this.act
    if (a?.sustain) { a.sustain = false; a.hold = Math.max(a.hold, a.phase === 'hold' ? this.T - a.t0 : 0) }
  }
  current(): { id: EmoId | null; phase: Phase | null } { return { id: this.act?.id ?? null, phase: this.act?.phase ?? null } }

  // "Glitch first": the glitch pose, then the emotion with no second glitch.
  private glitchIn(id: EmoId, t: number, sustain: boolean, link: number) {
    this.act = { id, phase: 'enter', t0: t, hold: PICKS[id].hold, sustain, link }
    this.tau = 0; this.alt = ''; this.unshut()
    Object.assign(this.cur, posed('glitch'))
  }
  private begin(id: EmoId, t: number, sustain: boolean, link: number) {
    this.act = { id, phase: 'hold', t0: t, hold: PICKS[id].hold, sustain, link }
    this.tau = TAU_IN[PICKS[id].enter]
    this.alt = EMOTIONS[id].pose.alt ?? ''; this.unshut()
    if (this.tau === 0 && link === 1) Object.assign(this.cur, posed(id)) // a chained link starts from the face as it is
  }
  private unshut() { if (this.shut) { this.shut = null; this.blinkAmt = 0 } }
  // The emotion this one blends into on its way out; null: rest.
  private nextLink(a: Act): EmoId | null { const next = PICKS[a.id].then; return next === 'rest' || a.link >= CHAIN_MAX ? null : next }
  // Move the envelope up to T. Each step starts on the last one's planned end, so the lengths do not drift with the frame rate.
  private advance(T: number) {
    for (let a = this.act; a; a = this.act) {
      const pick = PICKS[a.id]
      if (a.phase === 'enter' && T >= a.t0 + GLITCH_ENTER_S - 1e-9) this.begin(a.id, a.t0 + GLITCH_ENTER_S, a.sustain, a.link)
      else if (a.phase === 'hold' && !a.sustain && T >= a.t0 + a.hold - 1e-9) {
        a.phase = 'exit'; a.t0 += a.hold
        this.tau = TAU_OUT[pick.exit]
        if (this.alt) { this.shut = { t0: a.t0, flat: false, drop: null }; this.blinkT = null } // blinking() drops the symbols once shut
        else if (pick.exit === 'blink') this.blinkT = a.t0
      } else if (a.phase === 'exit' && T >= a.t0 + EXIT_S[pick.exit] - 1e-9) {
        const end = a.t0 + EXIT_S[pick.exit], next = this.nextLink(a)
        if (!next) this.act = null
        else if (PICKS[next].enter === 'glitch' && next !== 'glitch') this.glitchIn(next, end, false, a.link + 1)
        else this.begin(next, end, false, a.link + 1)
      } else break
    }
  }
  private rest(ctx: Ctx, T: number): Nums {
    const o: Nums = { ...N }
    if (ctx.here) {
      o.sm = .5 + .28 * Math.sin(T * .45) + .1 * Math.sin(T * 1.13) // breathing smile: never fixed
      if (T > this.habit.next) this.habit = { kind: HABITS[Math.floor(ctx.rand() * HABITS.length)], t0: T, next: T + 4 + ctx.rand() * 4 }
      const t = T - this.habit.t0
      switch (this.habit.kind) {
        case 'nod': o.pit += .18 * bell(t, 0, .4) + .14 * bell(t, .45, .85); o.sm += .2 * bell(t, 0, 1.2); break
        case 'smirk': { const b = Math.min(1, bell(t, 0, 2.2) * 1.6); o.sk += .6 * b; o.wink += .2 * b; break }
        case 'hum': { const b = Math.min(1, bell(t, 0, 3) * 2); o.op += .12 * b; o.mw -= .45 * b; o.sm -= .3 * b; o.rol += .1 * b * Math.sin(t * 3); o.top += .15 * b; break }
        case 'glance': { const b = Math.min(1, bell(t, 0, 2.4) * 2.2), side = this.habit.t0 % 2 > 1 ? 1 : -1; o.gx += .8 * b * side; o.yaw += .15 * b * side; break }
      }
      return o
    }
    const away = ctx.awayMs / 1000
    if (away >= DOZE_AWAY_S) { Object.assign(o, posed('doze')); lifeOff('nodOff', away - DOZE_AWAY_S, o) }
    else if (away >= STARE_AWAY_S && Math.floor(away / STARE_BLOCK_S) % 2 === 1) { Object.assign(o, { gx: .5, gy: .35, top: .22, sm: .08, mw: .5 }); lifeOff('drift', away, o) }
    else {
      if (T > this.sacc.next) { const side = ctx.rand() < .5 ? -1 : 1; this.sacc = { gx: side * (.6 + ctx.rand() * .4), gy: (ctx.rand() - .5) * .5, next: T + 1.2 + ctx.rand() * 1.6 } }
      o.gx += this.sacc.gx; o.gy += this.sacc.gy; o.yaw += this.sacc.gx * .45; o.sm = .25
    }
    return o
  }

  frame(now: number, ctx: Ctx): Frame {
    const T = this.seconds(now), dt = Math.max(0, Math.min(.05, T - this.T))
    this.T = T
    this.advance(T)
    const a = this.act
    let o: Nums
    if (!a) o = this.rest(ctx, T)
    else if (a.phase === 'enter') { o = posed('glitch'); lifeOff('jitter', T - a.t0, o) }
    else if (a.phase === 'hold') { o = posed(a.id); lifeOff(EMOTIONS[a.id].life, T - a.t0, o) }
    else { // the way out, by smoothstep: from the pose into the next one in the chain; only the last link goes to rest
      const exit = PICKS[a.id].exit, next = this.nextLink(a), from = posed(a.id), to = next ? posed(next) : this.rest(ctx, T), k = ss((T - a.t0) / EXIT_S[exit])
      if (exit === 'lookaway') from.gx = from.gx > 0 ? -.7 : .7
      o = { ...N }
      for (const key of KEYS) o[key] = from[key] * (1 - k) + to[key] * k
    }
    if (ctx.here && !a) { // micro-saccades
      if (T > this.sacc.next) this.sacc = { gx: (ctx.rand() - .5) * .25, gy: (ctx.rand() - .5) * .2, next: T + 1.5 + ctx.rand() * 2 }
      o.gx += this.sacc.gx; o.gy += this.sacc.gy
    }
    o.pit += .025 * Math.sin(T * 1.6) // breathing
    // smoothing, the head slower than the eyes: the eyes lead
    const k = this.tau <= 0 ? 1 : 1 - Math.exp(-dt / this.tau), kh = 1 - Math.exp(-dt / Math.max(.18, this.tau * 1.4))
    for (const key of KEYS) this.cur[key] += (o[key] - this.cur[key]) * (HEAD.includes(key) ? kh : k)
    if (this.tau <= 0) this.tau = .08
    this.blinking(T, ctx.rand)
    const squash = this.shut && this.shut.drop === null ? (this.shut.flat ? 1 : this.blinkAmt ** 2) : 0 // ease-in
    return { ...this.cur, alt: this.alt, blink: this.blinkAmt, squash }
  }
  private blinking(T: number, rand: () => number) {
    const shut = this.shut
    if (shut) {
      if (shut.drop === null) {
        if (shut.flat) { this.alt = ''; shut.drop = T }
        else if (T - shut.t0 >= SHUT_S - 1e-9) shut.flat = true // this frame is painted flat, the next one drops
      }
      this.blinkAmt = shut.drop === null ? Math.min(1, (T - shut.t0) / SHUT_S) : Math.min(1, Math.max(0, 1 - (T - shut.drop - SHUT_S) / OPEN_S))
      if (shut.drop !== null && this.blinkAmt === 0) { this.shut = null; this.nextBlink = T + 2.5 + rand() * 2.5 }
      return
    }
    if (this.blinkT === null && T > this.nextBlink && !this.alt && this.cur.top <= .8) this.blinkT = T
    if (this.blinkT === null) return
    const bt = (T - this.blinkT) / .2
    this.blinkAmt = bt < .4 ? bt / .4 : bt < .55 ? 1 : bt < 1 ? 1 - (bt - .55) / .45 : 0
    if (bt >= 1) { this.blinkT = null; this.blinkAmt = 0; this.nextBlink = T + 2.5 + rand() * 2.5; if (rand() < .15) this.nextBlink = T + .25 } // now and then twice
  }
}

// What she feels after a reply (Hub's mood) as an emotion; calm plays none.
export const AFTER_REPLY: Partial<Record<Mood, EmoId>> = { happy: 'greet', excited: 'giggle', proud: 'proud', thinking: 'thinking', curious: 'curious', surprised: 'surprised', sorry: 'sad', worried: 'sad', sleepy: 'yawn', dead: 'glitch' }

// The random emotion while he is here. The others only come from something that happened.
const IDLE_POOL: EmoId[] = ['giggle', 'smirk', 'plotting', 'proud', 'curious', 'thinking', 'unimpressed', 'eyeroll', 'bored', 'unfocused']
export const TRIGGER_ONLY: EmoId[] = ['greet', 'listening', 'tickled', 'glitch', 'angry', 'sulk', 'surprised', 'sad', 'doze']
export function idlePick(rand: () => number, londonMin: number, prev?: EmoId): EmoId {
  const pool = [...IDLE_POOL, ...(londonMin >= YAWN_FROM && londonMin < YAWN_TO ? ['yawn' as const] : [])].filter((id) => id !== prev)
  return pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))]
}
export const idleGapMs = (rand: () => number) => 25_000 + rand() * 35_000 // after the last one's chain ends

// The vars the face is drawn from (desk.css, units u). Plain keys go on .desk; "r:" on the right eye; "rbrow:" on the right eye's brow.
const num = (v: number) => String(Math.round(v * 1000) / 1000 || 0)
export function toVars(p: Frame): Record<string, string> {
  const lid = (extra: number) => num(Math.min(27, (p.top + extra + p.blink) * 27))
  return {
    '--lt': lid(0), 'r:--lt': lid(p.wink), '--lb': num(p.bot * 27), '--lr': num(p.tilt * 18), '--es': num(p.es),
    '--mx': num(p.gx * 6 + p.yaw * 3), '--my': num(-p.gy * 4),
    '--bo': num(p.bo), '--by': num(-p.by * 6), 'rbrow:--by': num(-p.by * 6 - p.ba * 4), '--br': num(p.bt * 22),
    '--tilt': `${num(-p.rol * 12)}deg`, '--lift': num(p.pit * 4), '--mox': num(p.yaw * 6),
    '--sqy': num(1 - (1 - FLAT) * (p.squash || 0)),
    '--sd': `path("${mouthPath(p)}")`, '--sf': p.op > .02 ? '1' : '0',
    '--t': '0ms', // CSS must not ease between two frames
  }
}
// The mouth in the 32 x 12 box: four curves, always, so CSS never flips the shape. Open: the way back runs lower; shut: along the same line.
function mouthPath(p: Nums): string {
  const w = 11 * p.mw, drop = p.op > .02 ? p.op * 7 : 0
  const y = (u: number, k: number) => 6 + (p.sm * 4 + k) * (1 - u * u) - p.sk * 2 * u
  const slope = (u: number, k: number) => -(p.sm * 4 + k) * 2 * u - p.sk * 2
  const seg = (a: number, b: number, k: number) => { // a parabola is exactly one cubic
    const h = (b - a) / 3
    return `C ${num(16 + (a + h) * w)} ${num(y(a, k) + h * slope(a, k))} ${num(16 + (b - h) * w)} ${num(y(b, k) - h * slope(b, k))} ${num(16 + b * w)} ${num(y(b, k))}`
  }
  return `M ${num(16 - w)} ${num(y(-1, 0))} ${seg(-1, 0, 0)} ${seg(0, 1, 0)} ${seg(1, 0, drop)} ${seg(0, -1, drop)}`
}
