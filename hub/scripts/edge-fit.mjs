// Design fit of Edge Spot (Task 9 of the plan): every state at 412x915, 915x412 and 375x812 must sit inside the screen, with no clipped text,
// 48 px touch targets and no overlap. Usage: PLAYWRIGHT=/path/to/playwright node hub/scripts/edge-fit.mjs [base url]
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT)
const BASE = process.argv[2] ?? 'http://127.0.0.1:4179'
// the 22 states of EDGE_PREVIEWS (hub/web/src/desk/edge.ts), in the same order; a test keeps the two lists equal
const STATES = ['ready', 'readybest', 'wait', 'fix', 'flash', 'flash2', 'mask', 'shape', 'spot', 'right', 'wrong', 'done', 'over', 'overbest', 'cancelled', 'cancelledcamera', 'ready2', 'ready3', 'flash3', 'flash7', 'practice', 'overdown']
const SIZES = [[412, 915], [915, 412], [375, 812]]
const check = () => {
  const bad = []
  const W = window.innerWidth, H = window.innerHeight, S = 0.5
  const root = document.querySelector('.desk-edge')
  if (!root) return ['no .desk-edge']
  const box = (el) => el.getBoundingClientRect()
  const shown = (el) => { const c = getComputedStyle(el); return c.visibility !== 'hidden' && c.display !== 'none' && box(el).width > 0 && box(el).height > 0 }
  for (const el of root.querySelectorAll('*')) {
    if (el.classList.contains('sr') || !shown(el)) continue
    const r = box(el)
    if (r.left < -S || r.top < -S || r.right > W + S || r.bottom > H + S) bad.push('outside: ' + el.tagName + '.' + (el.getAttribute('class') ?? '') + ' ' + [r.left, r.top, r.right, r.bottom].map((v) => v.toFixed(1)).join(','))
  }
  for (const el of root.querySelectorAll('.desk-game-big, .desk-game-line, .desk-game-sub')) if (el.scrollWidth > el.clientWidth) bad.push('clipped text: ' + el.textContent)
  const stop = root.querySelector('.desk-ttt-stop')
  const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  const state = root.dataset.phase
  if (state === 'spot') {
    const spots = [...root.querySelectorAll('.desk-edge-spot')]
    if (spots.length !== 8) bad.push('spots: ' + spots.length)
    spots.forEach((s, i) => {
      const r = box(s)
      if (r.width < 47.5 || r.height < 47.5) bad.push('small spot ' + i + ': ' + r.width.toFixed(1) + 'x' + r.height.toFixed(1))
      if (stop && hit(r, box(stop))) bad.push('spot ' + i + ' hits Stop')
      spots.forEach((o, j) => { if (j > i && hit(r, box(o))) bad.push('spots ' + i + ' and ' + j + ' overlap') })
    })
  }
  if (state === 'flash') {
    const star = root.querySelector('.desk-edge-star'), r = star && box(star)
    if (!r || r.left < 0 || r.top < 0 || r.right > W || r.bottom > H) bad.push('star outside the screen')
    const want = { flash3: 3, flash7: 7 }[new URLSearchParams(location.search).get('state')] ?? 0
    const ds = [...root.querySelectorAll('.desk-edge-decoy')].filter(shown)
    if (ds.length !== want) bad.push('decoys: ' + ds.length + ' want ' + want)
    ds.forEach((d, i) => {
      const q = box(d)
      if (q.left < 0 || q.top < 0 || q.right > W || q.bottom > H) bad.push('decoy ' + i + ' outside the screen')
      if (r && hit(q, r)) bad.push('decoy ' + i + ' hits the star')
      ds.forEach((o, j) => { if (j > i && hit(q, box(o))) bad.push('decoys ' + i + ' and ' + j + ' overlap') })
    })
  }
  if (state === 'shape') {
    const picks = [...root.querySelectorAll('.desk-edge-pick')]
    if (picks.length !== 2) bad.push('picks: ' + picks.length)
    for (const p of picks) { const r = box(p); if (r.width < 47.5 || r.height < 47.5) bad.push('small pick'); if (stop && hit(r, box(stop))) bad.push('pick hits Stop') }
  }
  return bad
}
const b = await chromium.launch()
let ok = 0, total = 0
for (const [w, h] of SIZES) {
  const p = await b.newPage({ viewport: { width: w, height: h } })
  for (const s of STATES) {
    await p.goto(BASE + '/?desk=1&game=edge&state=' + s, { waitUntil: 'load' })
    let bad
    try {
      await p.waitForSelector('.desk-edge', { timeout: 5000 })
      await p.evaluate(() => Promise.all(document.querySelector('.desk-edge').getAnimations().map((a) => a.finished))) // the panel's 180 ms entry animation must be over
      bad = await p.evaluate(check)
    } catch (e) { bad = ['error: ' + e.message.split('\n')[0]] }
    total++
    if (bad.length === 0) ok++
    console.log(w + 'x' + h + ' ' + s + ': ' + (bad.length ? 'FAIL ' + bad.join('; ') : 'ok'))
  }
  await p.close()
}
await b.close()
if (ok === total && total === 66) { console.log('PASS ' + ok + '/' + total); process.exit(0) }
console.log('FAIL ' + ok + '/' + total)
process.exit(1)
