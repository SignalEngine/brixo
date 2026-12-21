// Grinder sparks on one fixed canvas. No shadowBlur (it lagged on the phone).
// Colours come from the tokens at draw time (canvas cannot read var()): the glow is --accent, the hot core fades from --ink to --accent.
import { cssVar, rgbOf } from '../useNow'
type P = { x: number; y: number; px: number; py: number; vx: number; vy: number; t: number; L: number; w: number; b: number }

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches
let cv: HTMLCanvasElement | null = null
let ctx: CanvasRenderingContext2D
let ps: P[] = []
let raf = 0
let W = 0
let H = 0

function size() {
  if (!cv) {
    cv = document.createElement('canvas')
    cv.setAttribute('aria-hidden', 'true')
    cv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:40'
    document.body.appendChild(cv)
    ctx = cv.getContext('2d')!
  }
  const dpr = devicePixelRatio || 1
  W = innerWidth; H = innerHeight
  cv.width = W * dpr; cv.height = H * dpr
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
}

const centre = (el: Element): [number, number] => {
  const r = el.getBoundingClientRect()
  return [r.left + r.width / 2, r.top + r.height / 2]
}

// A grinder throws a cone: angle + spread in radians, speed in px/frame.
function spray(x: number, y: number, n: number, ang: number, spread: number, speed: number, life: number) {
  for (let i = 0; i < n; i++) {
    const a = ang + (Math.random() - .5) * spread
    const v = speed * (.45 + Math.random() * .8)
    ps.push({ x, y, px: x, py: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t: 0, L: life * (.5 + Math.random()), w: .8 + Math.random() * 1.6, b: 0 })
  }
  if (ps.length > 400) ps.splice(0, ps.length - 400)
  if (!raf) raf = requestAnimationFrame(tick)
}

function tick() {
  ctx.clearRect(0, 0, W, H)
  const white = document.documentElement.dataset.body === 'white' // additive light vanishes on a light page
  ctx.globalCompositeOperation = white ? 'source-over' : 'lighter'
  const [ar, ag, ab] = rgbOf(cssVar('--accent')), [ir, ig, ib] = rgbOf(cssVar('--ink'))
  ps = ps.filter((p) => p.t < p.L)
  const floor = H - 70
  for (const p of ps) {
    p.px = p.x; p.py = p.y; p.vy += .22; p.vx *= .985; p.x += p.vx; p.y += p.vy; p.t++
    if (p.y > floor && p.vy > 0 && p.b < 2) { p.y = floor; p.vy *= -.35; p.vx *= .6; p.b++ }
    const k = p.t / p.L
    const hot = 1 - k
    const k2 = Math.min(1, Math.max(0, (hot - .25) / .75)) // 1 = hot core (ink), 0 = cooled (accent)
    const mix = (a: number, b: number) => Math.round(a + (b - a) * k2)
    const x0 = p.px - p.vx * 1.5
    const y0 = p.py - p.vy * 1.5
    const w = p.w * (1 - k * .6)
    ctx.lineCap = 'round'
    ctx.strokeStyle = `rgba(${ar},${ag},${ab},${hot * .35})`; ctx.lineWidth = w * 4
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(p.x, p.y); ctx.stroke()
    ctx.strokeStyle = `rgba(${mix(ar, ir)},${mix(ag, ig)},${mix(ab, ib)},${Math.min(1, hot * 1.4)})`; ctx.lineWidth = w
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(p.x, p.y); ctx.stroke()
  }
  raf = ps.length ? requestAnimationFrame(tick) : 0
}

const pulse = (el: Element, c: string) => { el.classList.remove(c); void (el as HTMLElement).offsetWidth; el.classList.add(c) }

// Ticked task: spray up-right from the checkbox.
export function sparkTick(el: Element) {
  pulse(el, 'burst')
  if (calm()) return
  size()
  const [x, y] = centre(el)
  spray(x, y, 26, -Math.PI / 4, 1.1, 6, 40)
}

// Page opened: four slow, short sparks from the hero art. Skipped under reduced motion.
export function sparkOpen(el: Element) {
  if (calm()) return
  size()
  const [x, y] = centre(el)
  spray(x, y, 4, -Math.PI / 2, 1.6, 2.2, 28)
}

// Block done: the emitter runs once clockwise round the clock rim in 900 ms.
export function sparkRim(svg: Element) {
  if (calm()) return
  size()
  const r = svg.getBoundingClientRect()
  const cx = r.left + r.width / 2
  const cy = r.top + r.height / 2
  const R = r.width / 2 * (84 / 90)
  const t0 = performance.now()
  const run = (now: number) => {
    const f = Math.min(1, (now - t0) / 900)
    const th = -Math.PI / 2 + f * Math.PI * 2
    spray(cx + Math.cos(th) * R, cy + Math.sin(th) * R, 5, th + Math.PI / 2, .5, 7, 38)
    if (f < 1) requestAnimationFrame(run)
  }
  requestAnimationFrame(run)
}

// Card glow flash + LED burst. No particles, so it is also the reduced-motion version.
export function glowFlash(card: Element) {
  pulse(card, 'flash')
  const led = card.querySelector('.led')
  if (led) pulse(led, 'burst')
}
