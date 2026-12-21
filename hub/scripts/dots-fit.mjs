// Design fit of Join the Dots (Task 10 of the plan): every state at 412x915, 915x412 and 375x812 must sit inside the screen, with no clipped
// text, circles of at least 44 px, 48 px touch targets and no overlap; the menu too (5 tiles; 4 and 6 for older apps; 8 = the full grid; also at the Fold's inner screen, 904x1085). Usage: PLAYWRIGHT=/path/to/playwright node hub/scripts/dots-fit.mjs [base url]
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT)
const BASE = process.argv[2] ?? 'http://127.0.0.1:4392'
// the 17 states of DOTS_PREVIEWS (hub/web/src/desk/dots.ts), in the same order; a test keeps the two lists equal
const STATES = ['ready', 'readybest', 'practice', 'practicewrong', 'count', 'armed', 'playing', 'wrong', 'nudge', 'lifted', 'done', 'donecap', 'over', 'overbest', 'overcap', 'cancelled', 'cancelledcamera']
const MENU = { open: 5, picked4: 5, open4: 4, oldopen: 6, open8: 8 }
const SIZES = [[412, 915], [915, 412], [375, 812]]
const MENU_SIZES = [...SIZES, [904, 1085]] // the Fold's inner screen: near square (brain amendment 6, 2026-11-24)
const CIRCLES = { practice: 8, practicewrong: 8, armed: 1, playing: 25, wrong: 25, nudge: 25, lifted: 25 }
const check = ([circles]) => {
  const box = (el) => el.getBoundingClientRect()
  const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  const bad = []
  const W = window.innerWidth, H = window.innerHeight, S = 0.5
  const root = document.querySelector('.desk-dots')
  if (!root) return ['no .desk-dots']
  const shown = (el) => { const c = getComputedStyle(el); return c.visibility !== 'hidden' && c.display !== 'none' && box(el).width > 0 && box(el).height > 0 }
  for (const el of root.querySelectorAll('*')) {
    if (el.classList.contains('sr') || el.closest('svg') || !shown(el)) continue
    const r = box(el)
    if (r.left < -S || r.top < -S || r.right > W + S || r.bottom > H + S) bad.push('outside: ' + el.tagName + '.' + (el.getAttribute('class') ?? '') + ' ' + [r.left, r.top, r.right, r.bottom].map((v) => v.toFixed(1)).join(','))
  }
  const texts = [...root.querySelectorAll('.desk-game-big, .desk-game-line, .desk-game-sub, .desk-dots-status, .desk-dots-hint')]
  for (const el of texts) if (el.scrollWidth > el.clientWidth) bad.push('clipped text: ' + el.textContent)
  const stop = root.querySelector('.desk-ttt-stop')
  const flow = [...texts, ...(stop ? [stop] : [])].filter(shown)
  flow.forEach((a, i) => flow.forEach((b, j) => { if (j > i && hit(box(a), box(b))) bad.push('overlap: ' + (a.textContent || 'Stop') + ' / ' + (b.textContent || 'Stop')) }))
  const phase = root.dataset.phase
  if (['practice', 'armed', 'playing'].includes(phase)) {
    const gu = Math.min(Math.min(W, H) / 100, (0.885 * H) / 100)
    const want = W > H ? { w: W - 46 * gu, h: H - 4 * gu } : { w: W - 4 * gu, h: H - 24 * gu }
    const bd = root.querySelector('.desk-dots-board'), br = box(bd)
    if (Math.abs(br.width - want.w) > 1 || Math.abs(br.height - want.h) > 1) bad.push('board ' + br.width.toFixed(1) + 'x' + br.height.toFixed(1) + ' want ' + want.w.toFixed(1) + 'x' + want.h.toFixed(1))
    const dots = [...root.querySelectorAll('.desk-dots-dot circle')]
    const label = root.dataset.phase + ' circles: ' + dots.length
    if (dots.length !== circles) bad.push(label + ' want ' + circles)
    const keep = [...root.querySelectorAll('.desk-dots-status, .desk-dots-hint')].filter(shown), others = stop ? [stop, ...keep] : keep
    dots.forEach((c, i) => {
      const r = box(c)
      if (r.width < 43.5 || r.height < 43.5) bad.push('small circle ' + i + ': ' + r.width.toFixed(1) + 'x' + r.height.toFixed(1))
      if (r.left < br.left - S || r.top < br.top - S || r.right > br.right + S || r.bottom > br.bottom + S) bad.push('circle ' + i + ' outside the board')
      for (const o of others) if (hit(r, box(o))) bad.push('circle ' + i + ' hits ' + (o.textContent || 'Stop'))
      // circles, not their square boxes: centres at least 2 r + the layout's gap (0.4 r) apart, less 0.5 px of rounding
      dots.forEach((d, j) => { if (j > i) { const q = box(d), rad = r.width / 2; if (Math.hypot(r.left + rad - (q.left + q.width / 2), r.top + rad - (q.top + q.height / 2)) < 2.4 * rad - 0.5) bad.push('circles ' + i + ' and ' + j + ' overlap') } })
    })
  }
  if (['over', 'overbest', 'overcap'].includes(new URLSearchParams(location.search).get('state'))) {
    const ag = root.querySelector('.desk-dots-again'), r = ag && box(ag)
    if (!r || r.width < 47.5 || r.height < 47.5) bad.push('Again button under 48 px')
    else {
      if (stop && hit(r, box(stop))) bad.push('Again hits Stop')
      for (const t of texts) if (hit(r, box(t))) bad.push('Again hits ' + t.textContent)
    }
  }
  if (phase === 'ready') {
    const go = root.querySelector('.desk-dots-go'), r = go && box(go)
    if (!r || r.width < 47.5 || r.height < 47.5) bad.push('start button under 48 px')
    else {
      if (stop && hit(r, box(stop))) bad.push('start hits Stop')
      for (const t of texts) if (hit(r, box(t))) bad.push('start hits ' + t.textContent)
    }
  }
  return bad
}
const checkMenu = async ([want]) => {
  await Promise.all([...document.querySelectorAll('.desk-menu-tile')].flatMap((t) => t.getAnimations()).map((a) => a.finished)) // the picked tile's pulse (scale 1.06) must be over
  const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  const bad = [], W = window.innerWidth, H = window.innerHeight, S = 0.5
  const tiles = [...document.querySelectorAll('.desk-menu-tile')]
  if (tiles.length !== want) bad.push('tiles: ' + tiles.length)
  if (want === 4 && tiles.length === 4) {
    const q = tiles.map((t) => t.getBoundingClientRect()), same = (a, b) => Math.abs(a - b) <= 0.5
    if (!(same(q[0].top, q[1].top) && same(q[2].top, q[3].top) && same(q[0].left, q[2].left) && same(q[1].left, q[3].left))) bad.push('not 2 by 2')
  }
  const q = tiles.map((t) => t.getBoundingClientRect())
  if (want === 5 && tiles.length === 5 && q[4].width < 1.9 * q[0].width) bad.push('last tile is not two wide')
  if (want === 8 && tiles.length === 8) {
    const rows = new Set(q.map((r) => Math.round(r.top))).size, cols = new Set(q.map((r) => Math.round(r.left))).size, tall = H >= W
    if (!(rows === (tall ? 4 : 2) && cols === (tall ? 2 : 4))) bad.push('not ' + (tall ? '2 by 4' : '4 by 2'))
  }
  const stop = document.querySelector('.desk-menu .desk-ttt-stop')
  if (stop) q.forEach((r, i) => { if (hit(r, stop.getBoundingClientRect())) bad.push('tile ' + i + ' under Stop') })
  tiles.forEach((t, i) => {
    const r = t.getBoundingClientRect()
    if (t.scrollHeight > t.clientHeight + 1) bad.push('tile ' + i + ' content taller than the tile (' + t.scrollHeight + ' > ' + t.clientHeight + ')')
    if (r.left < -S || r.top < -S || r.right > W + S || r.bottom > H + S) bad.push('tile ' + i + ' outside')
    if (r.width < 47.5 || r.height < 47.5) bad.push('tile ' + i + ' under 48 px')
    tiles.forEach((o, j) => { if (j > i && hit(r, o.getBoundingClientRect())) bad.push('tiles ' + i + ' and ' + j + ' overlap') })
  })
  for (const n of document.querySelectorAll('.desk-menu-name')) if (n.scrollWidth > n.clientWidth) bad.push('clipped name: ' + n.textContent)
  for (const n of document.querySelectorAll('.desk-menu-text .desk-game-line, .desk-menu-top')) if (n.scrollWidth > n.clientWidth) bad.push('clipped: ' + n.textContent)
  return bad
}
const b = await chromium.launch()
let ok = 0, total = 0
const run = async (p, url, sel, fn, arg, label) => {
  await p.goto(BASE + url, { waitUntil: 'load' })
  let bad
  try {
    await p.waitForSelector(sel, { timeout: 5000 })
    await p.evaluate((s) => Promise.all(document.querySelector(s).getAnimations().map((a) => a.finished)), sel) // the panel's entry animation must be over
    bad = await p.evaluate(fn, arg)
  } catch (e) { bad = ['error: ' + e.message.split('\n')[0]] }
  total++
  if (bad.length === 0) ok++
  console.log(label + ': ' + (bad.length ? 'FAIL ' + bad.join('; ') : 'ok'))
}
for (const [w, h] of SIZES) {
  const p = await b.newPage({ viewport: { width: w, height: h } })
  for (const s of STATES) await run(p, '/?desk=1&game=dots&state=' + s, '.desk-dots', check, [CIRCLES[s] ?? 0], w + 'x' + h + ' ' + s)
  await p.close()
}
for (const [w, h] of MENU_SIZES) {
  const p = await b.newPage({ viewport: { width: w, height: h } })
  for (const [s, n] of Object.entries(MENU)) await run(p, '/?desk=1&game=menu&state=' + s, '.desk-menu', checkMenu, [n], w + 'x' + h + ' menu ' + s)
  await p.close()
}
await b.close()
if (ok === total && total === 71) { console.log('PASS ' + ok + '/' + total); process.exit(0) }
console.log('FAIL ' + ok + '/' + total)
process.exit(1)
