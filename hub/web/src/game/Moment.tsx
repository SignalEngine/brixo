import { useEffect, useRef, useState } from 'preact/hooks'
import confetti from 'canvas-confetti'
import { cssColor, cssVar, reducedMotion } from '../useNow'
import { Emblem, EMBLEM } from './emblems'
import { STAT_NAME } from './gains'
import { buzz, play, type SfxName } from './sfx'
import type { MomentData } from './juice'

const SOUND: Record<MomentData['kind'], SfxName> = { level: 'level', achievement: 'achievement', title: 'achievement', rank: 'rank', record: 'stat', quest: 'quest' }
const SOUND_AT: Record<MomentData['kind'], number> = { level: 420, achievement: 940, title: 480, rank: 1780, record: 480, quest: 480 }
const EYEBROW: Record<MomentData['kind'], string> = { level: 'Level up', rank: 'Rank up', achievement: 'Achievement', record: 'New record', quest: 'Quest done', title: 'New title' }
const LADDER = ['E', 'D', 'C', 'B', 'A', 'S']
const GOLD = 'var(--warn)'
const EASE = 'cubic-bezier(.2,.8,.2,1)'
const WEDGE = ['50% -40%', '140% 0%', '140% 100%', '50% 140%', '-40% 100%', '-40% 0%']

type Variant = 'a' | 'b' | 'c' | 'd'
const variantOf = (k: MomentData['kind']): Variant => (k === 'level' ? 'a' : k === 'rank' ? 'c' : k === 'achievement' ? 'b' : 'd')

// ---- timeline plumbing: every animation, timer and frame is tracked so skip and close can stop them ----
interface Stage { anims: Animation[]; timers: number[]; raf: number; playing: boolean; onSkip: (() => void) | null; snd: { t: number; fn: () => void } | null }
const newStage = (): Stage => ({ anims: [], timers: [], raf: 0, playing: false, onSkip: null, snd: null })
const an = (s: Stage, el: Element | null, kf: Keyframe[], o: KeyframeAnimationOptions) => { if (el) s.anims.push(el.animate(kf, { fill: 'both', easing: EASE, ...o })) }
const later = (s: Stage, ms: number, fn: () => void) => { s.timers.push(window.setTimeout(fn, ms)) }
const rise = (s: Stage, el: Element | null, delay: number) => an(s, el, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { delay, duration: 360 })
const stop = (s: Stage) => { s.anims.forEach((a) => a.cancel()); s.anims = []; s.timers.forEach(clearTimeout); s.timers = []; cancelAnimationFrame(s.raf); if (s.snd) clearTimeout(s.snd.t); s.snd = null; s.playing = false; s.onSkip = null }
function skip(s: Stage, root: HTMLElement) {
  s.timers.forEach(clearTimeout); s.timers = []
  // Cancel, not finish(): the markup is already the end state, and a finish() during an animation's delay left the rank screen unpainted in Chrome.
  s.anims = s.anims.filter((a) => { if (a.effect?.getTiming().iterations === Infinity) return true; a.cancel(); return false })
  s.onSkip?.(); s.playing = false
  if (s.snd) { clearTimeout(s.snd.t); s.snd.fn(); s.snd = null } // skipped before the impact: the sound still plays
  root.querySelector<HTMLElement>('.nice')?.focus({ preventScroll: true })
}

// ---- C: pixel swarm. Swarm 1 builds the emblem, swarm 2 the rank letter, both sampled from an offscreen canvas ----
const C_END = 2400, C_BURST = 1780, C_SCAN0 = 1800, C_SCAN = 400
function rng(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 } }
interface Pt { x: number; y: number; sx: number; sy: number; d: number; dur: number }
function setupSwarm(cv: HTMLCanvasElement, stat: keyof typeof EMBLEM, rank: string, color: string) {
  const W = cv.clientWidth, H = cv.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1)
  cv.width = W * dpr; cv.height = H * dpr
  const ctx = cv.getContext('2d')!; ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  const G = 6, cx = W / 2, ey = H * 0.2, ly = H * 0.46, r = rng(7), pts: Pt[] = []
  const off = document.createElement('canvas'); off.width = W; off.height = H
  const o = off.getContext('2d', { willReadFrequently: true })!
  const sample = (base: number, spread: number, oy: number, dur0: number, durR: number) => {
    const px = o.getImageData(0, 0, W, H).data
    for (let y = G / 2; y < H; y += G) for (let x = G / 2; x < W; x += G) {
      if (px[((y | 0) * W + (x | 0)) * 4 + 3] > 140) {
        const a = r() * 6.283, R = Math.max(W, H) * (0.6 + r() * 0.5)
        pts.push({ x, y, sx: cx + Math.cos(a) * R, sy: oy + Math.sin(a) * R, d: base + r() * spread + Math.hypot(x - cx, y - oy) * 0.5, dur: dur0 + r() * durR })
      }
    }
    o.clearRect(0, 0, W, H)
  }
  const e = EMBLEM[stat], sc = 7
  o.setTransform(sc, 0, 0, sc, cx - 12 * sc, ey - 12 * sc)
  o.lineWidth = 2; o.lineCap = 'round'; o.lineJoin = 'round'; o.strokeStyle = o.fillStyle = cssVar('--black', cv)
  o.stroke(new Path2D(e.s)); if (e.f) o.fill(new Path2D(e.f))
  o.setTransform(1, 0, 0, 1, 0, 0)
  sample(0, 220, ey, 500, 220)
  o.font = '900 130px Figtree, sans-serif'; o.textAlign = 'center'; o.textBaseline = 'middle'; o.fillStyle = cssVar('--black', cv); o.fillText(rank, cx, ly)
  sample(1050, 140, ly, 420, 180)
  const sparks = Array.from({ length: 70 }, () => { const a = r() * 6.283, v = 140 + r() * 300; return { vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120, life: 600 + r() * 500, white: r() < 0.35 } })
  return { ctx, W, H, G, cx, cy: ly, top: ey - 90, bot: ly + 75, pts, sparks, color, ink: cssVar('--ink', cv) }
}
type Swarm = ReturnType<typeof setupSwarm>
const backOut = (x: number) => { const c1 = 1.4, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2) }
function drawSwarm(g: Swarm, t: number) {
  const { ctx, W, H, G, pts, sparks, color, ink, cx, cy, top, bot } = g, sz = G - 1
  ctx.clearRect(0, 0, W, H)
  const scanY = t >= C_SCAN0 && t < C_SCAN0 + C_SCAN ? top + (t - C_SCAN0) / C_SCAN * (bot - top) : -1e4
  for (const p of pts) {
    const q = Math.min(1, Math.max(0, (t - p.d) / p.dur))
    if (q <= 0) continue
    const e = backOut(q), x = p.sx + (p.x - p.sx) * e, y = p.sy + (p.y - p.sy) * e
    const hot = (q >= 1 && t - (p.d + p.dur) < 110) || Math.abs(p.y - scanY) < 12
    const s = q < 1 ? 2 + 3 * q : sz
    ctx.globalAlpha = q < 1 ? 0.3 + 0.6 * q : 1
    ctx.fillStyle = hot ? ink : color
    ctx.fillRect(x - s / 2, y - s / 2, s, s)
  }
  const dt = t - C_BURST
  if (dt > 0 && t < C_END) for (const s of sparks) {
    if (dt > s.life) continue
    const k = dt / 1000
    ctx.globalAlpha = 1 - dt / s.life; ctx.fillStyle = s.white ? ink : color
    ctx.fillRect(cx + s.vx * k - 2, cy + s.vy * k + 300 * k * k - 2, 4, 4)
  }
  ctx.globalAlpha = 1
}

// ---- timelines: each returns the ms until the moment has played ----
type Q = (sel: string) => HTMLElement | null
const confettiOpts = { zIndex: 60, disableForReducedMotion: true } as const
const RUN: Record<Variant, (s: Stage, root: HTMLElement, t: string) => number> = {
  a(s, root, t) {
    const q: Q = (c) => root.querySelector(c)
    an(s, q('.old'), [{ opacity: 1, transform: 'none' }, { opacity: 1, transform: 'translate(-3px,2px) scale(1.02)', offset: .25 }, { opacity: 1, transform: 'translate(4px,-2px) scale(1.04)', offset: .5 }, { opacity: 1, transform: 'translate(-4px,-3px) scale(1.06)', offset: .75 }, { opacity: 1, transform: 'translate(3px,3px) scale(1.08)', offset: .97 }, { opacity: 0, transform: 'scale(1.08)' }], { duration: 380, easing: 'linear' })
    root.querySelectorAll('.shard').forEach((el, i) => {
      const a = (i + 0.5) / 6 * 6.283 - 1.571
      an(s, el, [{ opacity: 1, transform: 'scale(1.08)' }, { opacity: 0, transform: `translate(${Math.cos(a) * 150}px,${Math.sin(a) * 150}px) rotate(${i % 2 ? 50 : -45}deg) scale(.7)` }], { delay: 370, duration: 520, easing: 'cubic-bezier(.1,.7,.3,1)' })
    })
    an(s, q('.flash'), [{ opacity: 0 }, { opacity: .85, offset: .25 }, { opacity: 0 }], { delay: 380, duration: 340, easing: 'ease-out' })
    an(s, q('.new'), [{ opacity: 0, transform: 'scale(3.2)' }, { opacity: 1, transform: 'scale(.92)', offset: .55 }, { opacity: 1, transform: 'scale(1)' }], { delay: 400, duration: 420, easing: 'cubic-bezier(.3,0,.2,1)' })
    an(s, q('.inner'), [{ transform: 'none' }, { transform: 'translate(-10px,6px)' }, { transform: 'translate(9px,-7px)' }, { transform: 'translate(-6px,-4px)' }, { transform: 'translate(5px,4px)' }, { transform: 'translate(-2px,1px)' }, { transform: 'none' }], { delay: 600, duration: 300, easing: 'linear' })
    an(s, q('.shock'), [{ opacity: .9, transform: 'scale(.2)' }, { opacity: 0, transform: 'scale(2.6)' }], { delay: 620, duration: 650, easing: 'ease-out' })
    an(s, q('.rays'), [{ opacity: 0, transform: 'scale(.5)' }, { opacity: 1, transform: 'scale(1)' }], { delay: 450, duration: 700 })
    an(s, q('.rays i'), [{ transform: 'rotate(0)' }, { transform: 'rotate(360deg)' }], { duration: 24000, iterations: Infinity, easing: 'linear' })
    rise(s, q('.lvtag'), 700); rise(s, q('.eyebrow'), 760); rise(s, q('.title'), 830); rise(s, q('.line'), 900); rise(s, q('.chips'), 1000)
    root.querySelectorAll('.chip').forEach((el, i) => an(s, el, [{ transform: 'scale(.4)', opacity: 0 }, { transform: 'scale(1.15)', opacity: 1, offset: .6 }, { transform: 'none', opacity: 1 }], { delay: 1080 + i * 160, duration: 360 }))
    rise(s, q('.nice'), 1500)
    later(s, 420, () => void confetti({ ...confettiOpts, particleCount: 140, spread: 120, startVelocity: 44, origin: { y: .3 }, colors: [t, cssVar('--ink', root), t], scalar: .9, ticks: 180 }))
    later(s, 1250, () => void confetti({ ...confettiOpts, particleCount: 40, spread: 70, startVelocity: 30, origin: { y: .72 }, colors: [t, cssVar('--ink', root)], shapes: ['circle'], scalar: .7, ticks: 120 }))
    return 1860
  },
  b(s, root, t) {
    const q: Q = (c) => root.querySelector(c)
    an(s, q('.drop'), [{ transform: 'translateY(-170%) rotate(-10deg)' }, { transform: 'translateY(5%) rotate(2deg)', offset: .72 }, { transform: 'none' }], { duration: 520, easing: 'cubic-bezier(.3,.9,.4,1.1)' })
    an(s, q('.wob'), [{ transform: 'none' }, { transform: 'rotate(-3deg) scale(1.02)' }, { transform: 'rotate(3deg) scale(1.03)' }, { transform: 'rotate(-4deg) scale(1.04)' }, { transform: 'rotate(5deg) scale(1.05)' }, { transform: 'rotate(-5deg) scale(1.06)' }, { transform: 'none' }], { delay: 540, duration: 400, easing: 'linear' })
    an(s, q('.aura'), [{ opacity: 0, transform: 'scale(.3)' }, { opacity: 1, transform: 'scale(1.15)', offset: .8 }, { opacity: .75, transform: 'scale(1)' }], { delay: 520, duration: 700 })
    an(s, q('.flip'), [{ transform: 'rotateY(0) scale(1.05)' }, { transform: 'rotateY(90deg) scale(1.18)', offset: .45 }, { transform: 'rotateY(180deg) scale(1)' }], { delay: 940, duration: 480, easing: 'cubic-bezier(.4,0,.2,1)' })
    an(s, q('.front .big'), [{ transform: 'scale(.5)' }, { transform: 'scale(1.12)', offset: .6 }, { transform: 'none' }], { delay: 1180, duration: 360 })
    an(s, q('.beams'), [{ opacity: 0, transform: 'scale(.4)' }, { opacity: 1, transform: 'scale(1)' }], { delay: 1120, duration: 600 })
    an(s, q('.beams i'), [{ transform: 'rotate(0)' }, { transform: 'rotate(360deg)' }], { duration: 18000, iterations: Infinity, easing: 'linear' })
    an(s, q('.shine'), [{ transform: 'translateX(-120%)' }, { transform: 'translateX(120%)' }], { delay: 1360, duration: 600, easing: 'ease-in-out' })
    rise(s, q('.eyebrow'), 1260); rise(s, q('.title'), 1330); rise(s, q('.line'), 1400); rise(s, q('.chips'), 1480); rise(s, q('.nice'), 1720)
    later(s, 1150, () => {
      const c = [t, cssVar('--ink', root), t]
      void confetti({ ...confettiOpts, particleCount: 70, spread: 360, startVelocity: 26, origin: { y: .31 }, colors: c, shapes: ['star'], scalar: 1.1, ticks: 160 })
      void confetti({ ...confettiOpts, particleCount: 50, angle: 60, spread: 55, origin: { x: 0, y: .6 }, colors: c, shapes: ['square'] })
      void confetti({ ...confettiOpts, particleCount: 50, angle: 120, spread: 55, origin: { x: 1, y: .6 }, colors: c, shapes: ['square'] })
    })
    return 2080
  },
  c(s, root) {
    const q: Q = (c) => root.querySelector(c), g = (root as HTMLElement & { _g?: Swarm })._g!
    let start = performance.now()
    const frame = (now: number) => { const tt = now - start; drawSwarm(g, Math.min(tt, C_END)); if (tt < C_END) s.raf = requestAnimationFrame(frame) }
    s.raf = requestAnimationFrame(frame)
    s.onSkip = () => { start = performance.now() - C_END }
    an(s, q('.halo'), [{ opacity: 0, transform: 'scale(.6)' }, { opacity: 1, transform: 'scale(1.2)', offset: .4 }, { opacity: .8, transform: 'scale(1)' }], { delay: 820, duration: 700 })
    root.querySelectorAll('.eyebrow .ch').forEach((el, i) => an(s, el, [{ opacity: 0 }, { opacity: 1 }], { delay: 1820 + i * 40, duration: 60, easing: 'linear' }))
    rise(s, q('.title'), 1950); rise(s, q('.line'), 2010); rise(s, q('.ladder'), 2070)
    an(s, q('.ladder .now'), [{ transform: 'scale(.4)', opacity: .2 }, { transform: 'scale(1.35)', opacity: 1, offset: .5 }, { transform: 'none', opacity: 1 }], { delay: 2180, duration: 320, easing: 'steps(4)' })
    rise(s, q('.nice'), 2240)
    return 2600
  },
  d(s, root) {
    const q: Q = (c) => root.querySelector(c)
    an(s, q('.tcard'), [{ opacity: 0, transform: 'rotateX(-95deg) scale(.9)' }, { opacity: 1, transform: 'rotateX(14deg) scale(1.02)', offset: .65 }, { opacity: 1, transform: 'none' }], { duration: 560, easing: 'cubic-bezier(.3,.7,.3,1)' })
    an(s, q('.ic .em'), [{ transform: 'scale(.3) rotate(-20deg)', opacity: 0 }, { transform: 'scale(1.25) rotate(6deg)', opacity: 1, offset: .6 }, { transform: 'none', opacity: 1 }], { delay: 460, duration: 320 })
    an(s, q('.shine'), [{ transform: 'translateX(-120%)' }, { transform: 'translateX(120%)' }], { delay: 560, duration: 440, easing: 'ease-in-out' })
    rise(s, q('.chips'), 620); rise(s, q('.nice'), 740)
    return 1100
  },
}

// ---- markup: always the END state, so skip and reduced motion show the same thing ----
const Chips = (p: { chips: string[] }) => (p.chips.length > 0 ? <div class="chips">{p.chips.map((c) => <span key={c} class="chip">{c}</span>)}</div> : null)

// The full-screen dark moment. One at a time; Juice owns the queue.
export function Moment(p: { m: MomentData; onClose: () => void }) {
  const { m } = p, v = variantOf(m.kind)
  const root = useRef<HTMLDivElement>(null)
  const ok = useRef<HTMLButtonElement>(null)
  const close = useRef(p.onClose)
  close.current = p.onClose
  const [st] = useState(newStage)
  const color = m.kind === 'level' || !m.stat ? GOLD : EMBLEM[m.stat].dark
  const from = m.level && m.level > 1 ? String(m.level - 1) : null

  useEffect(() => {
    const el = root.current!
    ok.current?.focus()
    const fire = () => { play(SOUND[m.kind]); if (m.kind === 'level') buzz([30, 40, 80]) }
    const reduced = reducedMotion()
    if (v === 'c') {
      const g = setupSwarm(el.querySelector('.px') as HTMLCanvasElement, m.stat!, m.rank ?? '', cssColor(color, el))
      ;(el as HTMLElement & { _g?: Swarm })._g = g
      drawSwarm(g, C_END) // the end state; the loop below runs only when motion is allowed
    }
    if (reduced) {
      fire()
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250 })
    } else {
      st.playing = true
      const end = RUN[v](st, el, cssColor(color, el))
      later(st, end, () => { st.playing = false })
      st.snd = { t: window.setTimeout(() => { st.snd = null; fire() }, SOUND_AT[m.kind]), fn: fire }
    }
    // Capture + stop: the moment sits over any open sheet, so its Escape must not reach the sheet's handler too.
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close.current() } }
    document.addEventListener('keydown', esc, true)
    return () => { document.removeEventListener('keydown', esc, true); stop(st) }
  }, [])

  // First tap while it plays = skip to the end state; a tap after that closes.
  const tap = (e: PointerEvent) => {
    if ((e.target as Element).closest('button')) return
    if (st.playing) skip(st, root.current!)
    else close.current()
  }
  const name = m.stat ? STAT_NAME[m.stat] : ''
  const eyebrow = EYEBROW[m.kind]
  return (
    <div ref={root} class={`moment ${v}`} data-body="black" style={{ '--t': color }} role="dialog" aria-modal="true" aria-labelledby="moment-title" onPointerDown={tap}>
      {v === 'a' && <>
        <div class="inner">
          <div class="rays"><i /></div><div class="shock" /><div class="lvtag">Character level</div>
          <div class="glyph" aria-hidden="true">
            {from && <div class="old">{from}</div>}
            {from && WEDGE.map((w, i) => <div key={i} class="shard" style={{ clipPath: `polygon(50% 50%, ${w}, ${WEDGE[(i + 1) % 6]})` }}>{from}</div>)}
            <div class="new">{m.level}</div>
          </div>
          <div class="info">
            <div class="eyebrow">{eyebrow}</div>
            <h2 id="moment-title" class="title">{m.title}</h2>
            {m.line && <p class="line">{m.line}</p>}
            <Chips chips={m.chips} />
            <button ref={ok} class="nice" type="button" onClick={() => close.current()}>Nice</button>
          </div>
        </div>
        <div class="flash" />
      </>}
      {v === 'b' && <>
        <div class="beams"><i /></div><div class="aura" />
        <div class="stagecard" aria-hidden="true"><div class="drop"><div class="wob"><div class="flip">
          <div class="face back">?</div>
          <div class="face front">
            <div class="top"><span>{name}</span><span>+15 gold</span></div>
            <div class="big">{m.stat && <Emblem stat={m.stat} size={104} color={color} />}</div>
            <div class="bot">{m.title}</div><div class="shine" />
          </div>
        </div></div></div></div>
        <div class="info">
          <div class="eyebrow">{eyebrow}</div>
          <h2 id="moment-title" class="title">{m.title}</h2>
          {m.line && <p class="line">{m.line}</p>}
          <Chips chips={m.chips} />
          <button ref={ok} class="nice" type="button" onClick={() => close.current()}>Nice</button>
        </div>
      </>}
      {v === 'c' && <>
        <div class="halo" /><canvas class="px" aria-hidden="true" />
        <div class="info">
          <div class="eyebrow" aria-hidden="true">{[...eyebrow.toUpperCase()].map((ch, i) => <span key={i} class="ch">{ch === ' ' ? ' ' : ch}</span>)}</div>
          <h2 id="moment-title" class="title">{m.title}</h2>
          {m.line && <p class="line">{m.line}</p>}
          <div class="ladder" aria-hidden="true">{LADDER.map((r, i) => <b key={r} class={r === m.rank ? 'now' : i < LADDER.indexOf(m.rank ?? '') ? 'on' : ''}>{r}</b>)}</div>
          <Chips chips={m.chips} />
          <button ref={ok} class="nice" type="button" onClick={() => close.current()}>Nice</button>
        </div>
      </>}
      {v === 'd' && (
        <div class="stack">
          <div class="tcard">
            {m.stat && <div class="ic"><Emblem stat={m.stat} size={40} color={color} /></div>}
            <div class="tx"><div class="eyebrow">{eyebrow}</div><h2 id="moment-title" class="tt">{m.title}</h2>{m.line && <p class="line">{m.line}</p>}</div>
            <div class="shine" />
          </div>
          <Chips chips={m.chips} />
          <button ref={ok} class="nice" type="button" onClick={() => close.current()}>Nice</button>
        </div>
      )}
    </div>
  )
}
