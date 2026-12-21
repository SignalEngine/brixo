// Layout gate for the desk face, on the built page in a real browser. Brixo's face/scripts/sideways-gate.mjs, adapted to Hub.
//   node scripts/sideways-gate.mjs [dist dir] [--measure] [--shots <dir>]
// ONLY=cards,faces,extra,listening,app,cook,stop runs those row groups while fixing; it never prints SIDEWAYS-OK.
// PLAYWRIGHT=<path to a playwright index.mjs> when 'playwright' does not resolve from here (it is not a dependency of hub/web).
// Exit 1 on any failed row.
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'

const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright')
const args = process.argv.slice(2)
const shots = args.includes('--shots') ? args[args.indexOf('--shots') + 1] : null
const measure = args.includes('--measure')
const root = fileURLToPath(new URL('..', import.meta.url))
const dist = resolve(args[0] && !args[0].startsWith('--') ? args[0] : join(root, 'dist'))

// proxy {}: the dev proxy points at the live Hub; this gate must never reach it (the page's /api calls are stubbed too)
const server = await preview({ root, logLevel: 'error', build: { outDir: dist }, preview: { host: '127.0.0.1', port: 4391, proxy: {} } })
const base = `${server.resolvedUrls.local[0]}?desk=1`

// upright and sideways: a phone, a thin phone and a Fold's inner screen (plan A5, A6), and the larger Fold size (C6)
const SIZES = [['upright', 412, 915], ['upright-thin', 360, 904], ['upright-fold', 697, 837], ['sideways', 915, 412], ['thin', 904, 360], ['fold-in', 837, 697], ['fold', 1080, 900]]
const PICTURE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><rect width="320" height="200" fill="#c8562a"/></svg>')}`
const LONG = 'Quarterly planning with the whole team and the guests from '.padEnd(60, 'x')
const MENU = 300_000
// Every card kind the page draws (CARD_KINDS), with the longest content each one gets. App cards: water and the menu tiles, by their preview query below.
const OK = {
  calendar: { heading: 'Today', lines: ['14:30 Dentist', '16:00 Call with Sam', '19:00 Gym'] },
  meal: { heading: 'Protein shake', lines: ['220 kcal · 30 g protein', '1093 kcal left today', '74 g protein to go'] },
  tasks: { heading: 'Tasks', lines: ['Book the car service', 'Reply to the school', 'Order printer filament', 'Renew the passport', 'Plan Saturday'] },
  timer: { heading: 'Timer for the slow roast lamb shoulder', lines: [], seconds: 36_000 },
  reminder: { heading: 'Reminder', lines: ['Fri 13 Nov 15:00', 'Call the dentist'] },
  weather: { heading: 'Weather', lines: ['Now 9°C, light rain', 'Rain chance next 6 h: 70%'], rows: [['13:00', '10°C', '40%'], ['15:00', '10°C', '40%'], ['17:00', '9°C', '10%']] },
  picture: { heading: 'Red panda', lines: ['Species of mammal in Asia'], image: PICTURE },
  camera: { heading: 'Camera is off', lines: ['Settings > Apps > Hub Desk', 'Permissions > Camera > Allow'], state: 'error' },
  reply: { heading: '', lines: ['It is 9 degrees with light rain. '.repeat(8).slice(0, 240)] },
  menu: { heading: 'Opening Spa…', lines: [], state: 'loading' },
}
const CARDS = Object.entries(OK).flatMap(([kind, c]) => {
  const card = { kind, state: 'ok', ...c }
  const all = [[kind, card]]
  if (kind !== 'camera' && kind !== 'menu') {
    all.push([`${kind}-loading`, { kind, state: 'loading', heading: card.heading, lines: [] }])
    all.push([`${kind}-error`, { kind, state: 'error', heading: card.heading, lines: ['Not available'] }])
    all.push([`${kind}-long`, { ...card, heading: 'A heading that is far too long to fit on one line', lines: kind === 'reply' ? card.lines : Array.from({ length: 5 }, () => LONG) }])
    all.push([`${kind}-menuline`, { ...card, holdMs: MENU }])
  }
  return all
})
CARDS.push(['menu-failed', { kind: 'menu', state: 'error', heading: '', lines: ["Couldn't open Spa. Cross your arms to try again."] }])
// Every data-face and data-mood value, and the idle moves the page puts on as classes (daydream and the rest).
const FACES = ['idle', 'listening', 'thinking', 'talking', 'nothing', 'error', 'offline', 'muted', 'sleepy', 'happy', 'proud', 'excited', 'calm', 'curious', 'surprised', 'sorry', 'worried', 'dead']
const MOVES = ['daydream', 'sigh', 'doze', 'yawn', 'hum', 'greet', 'tickle', 'wink', 'perk', 'blink', 'turned', 'wakeup', 'sip']

// The union of everything of the face that is drawn: eyes, brows, glyphs, cheeks, mouth, particles. The soft glows are left out.
const inPage = () => {
  const seen = (el) => { for (let e = el; e && e !== document.body; e = e.parentElement) { const s = getComputedStyle(e); if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity < 0.05) return false } return true }
  const union = (sel) => [...document.querySelectorAll(sel)].filter(seen).map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0)
    .reduce((a, r) => a ? { l: Math.min(a.l, r.left), t: Math.min(a.t, r.top), r: Math.max(a.r, r.right), b: Math.max(a.b, r.bottom) } : { l: r.left, t: r.top, r: r.right, b: r.bottom }, null)
  const card = document.querySelector('.desk-card:not([data-leaving])')
  const over = !card ? [] : [card, ...card.querySelectorAll('*')].filter((e) => {
    const s = getComputedStyle(e)
    return !/auto|scroll/.test(s.overflowY) && !e.classList.contains('sr') && e.clientHeight > 0 && e.scrollHeight > e.clientHeight + 1
  }).map((e) => `${e.className} ${e.scrollHeight}>${e.clientHeight}`)
  // a long card scrolls: its last part must be reachable, never cut off for good
  if (card) {
    card.scrollTop = card.scrollHeight
    const b = card.getBoundingClientRect().bottom, last = [...card.children].filter((e) => !e.classList.contains('sr') && getComputedStyle(e).position !== 'absolute').pop()
    if (last && last.getBoundingClientRect().bottom > b + 1) over.push(`${last.className} below the card, even scrolled to the end`)
    card.scrollTop = 0
  }
  const rect = (e) => { const r = e?.getBoundingClientRect(); return r && r.width > 0 && r.height > 0 && seen(e) ? { l: r.left, t: r.top, r: r.right, b: r.bottom } : null }
  return {
    face: union('.desk-ball, .desk-brow path, .desk-glyph path, .desk-blush, .desk-mouth svg path, .desk-mouth svg rect, .desk-p'),
    eyes: union('.desk-ball'),
    anyEyes: [...document.querySelectorAll('.desk-ball, .desk-glyph path')].some((e) => { const r = e.getBoundingClientRect(); return seen(e) && r.width + r.height > 0 }), // balls, or symbol eyes; the hum "-" is a flat line, 0 tall
    upper: union('.desk-ball, .desk-brow path'),
    mouth: union('.desk-mouth, .desk-mouth *'),
    card: rect(card), over,
    talk: rect(document.querySelector('.desk-talk')), // the svg itself: a 0 x 0 svg draws nothing, though its rect still reports a box
    ask: rect(document.querySelector('.desk-askline')), words: rect(document.querySelector('.desk-words')),
    bubble: rect(document.querySelector('.desk-bubble')),
    stop: rect(document.querySelector('.desk-stoplisten')),
    others: Object.fromEntries(['.desk-menuline', '.desk-retry', '.desk-quiet', '.desk-timer', '.desk-hint'].map((s) => [s, rect(document.querySelector(s))]).filter(([, r]) => r)),
  }
}
const hit = (a, b) => !!a && !!b && a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5
const send = (page, name, detail) => page.evaluate(([n, d]) => window.dispatchEvent(new CustomEvent(n, { detail: d })), [name, detail])
const px = (r) => r ? `${r.l.toFixed(0)},${r.t.toFixed(0)}..${r.r.toFixed(0)},${r.b.toFixed(0)}` : 'none'

const browser = await chromium.launch()
const fails = []
let rows = 0
const fail = (row, why) => fails.push(`${row}: ${why}`)
const open = async (w, h, query = '', app = false, style = 'full') => {
  const page = await browser.newPage({ viewport: { width: w, height: h }, reducedMotion: 'no-preference' })
  await page.clock.setSystemTime(new Date('2026-12-08T14:00:00')) // daytime: the night face does not take the idle one
  // app: the phone app's bridge, as far as the page needs it here
  if (app) await page.addInitScript(() => { window.HubDesk = { ready() {}, toggleMute() {}, faceStyle: () => 'full' } })
  await page.route('**/api/**', (r) => r.fulfill({ json: {} }))
  await page.goto(base + query)
  await page.waitForSelector('.desk-eyes', { state: 'attached' })
  if (style !== 'full') await send(page, 'desk-style', style) // the phone's Face style setting
  await page.addStyleTag({ content: '.desk *, .desk ~ * { transition-duration: 0s !important }' }) // layout is read at rest
  await page.waitForTimeout(400)
  return page
}
const shot = async (page, name) => { if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: join(shots, `${name}.png`) }) } }

// the faces and moves that draw the open mouth: it has to be on the screen
const OPEN_MOUTH = ['talking', 'curious', 'surprised', 'yawn']
const STYLES = ['full', 'eyes'] // the phone's Face style: eyes-only runs the face rows (no card), either way up
const mouthDraws = (row, style, what, m) => { if (style === 'full' && OPEN_MOUTH.includes(what) && !m.talk) fail(row, 'open mouth not drawn') }
// The checks every row gets.
const judge = (row, size, w, h, style, m) => {
  rows++
  if (style === 'eyes' && m.mouth) fail(row, `mouth drawn in eyes-only (${px(m.mouth)})`)
  if (style === 'eyes' && !m.anyEyes) fail(row, 'no eyes drawn in eyes-only') // the eyes must still be there
  if (m.over.length) fail(row, `card overflow: ${m.over.join('; ')}`)
  // eyes and brows never leave the screen at the top or the sides (A5, A7)
  if (m.upper && (m.upper.t < -0.5 || m.upper.l < -0.5 || m.upper.r > w + 0.5)) fail(row, `eyes or brows cut off by the screen edge: ${px(m.upper)}`)
  // with no card, the highest brow stays 4vmin inside the top (A8)
  if (!m.card && m.upper && m.upper.t < 0.04 * Math.min(w, h) - 1) fail(row, `eyes or brows within 4vmin of the top: ${px(m.upper)}`)
  if (size.startsWith('upright')) { // the face sits above the card
    if (m.card && (!m.face || hit(m.face, m.card) || m.face.t < 0 || m.face.l < 0 || m.face.r > w)) fail(row, `upright face ${px(m.face)} not clear above the card ${px(m.card)}`)
    return
  }
  if (m.card) {
    if (!m.face) fail(row, 'no face drawn')
    if (hit(m.face, m.card)) fail(row, `OVERLAP face ${px(m.face)} card ${px(m.card)}`)
    if (m.face && (m.face.r > w / 2 || m.face.l < 0 || m.face.t < 0)) fail(row, `face not inside the left half: ${px(m.face)} (half ${w / 2})`)
    if (m.card.l < w / 2 - 1) fail(row, `card not in the right half: ${px(m.card)}`)
  }
}

const only = process.env.ONLY?.split(',')
const notes = new Set() // the Stop key over something the plan does not name: printed, not failed
const group = (name) => !only || only.includes(name)

// Hub's app cards: two hands next to the card (above it upright, left of it sideways), pointing at it, clear of the eyes and the question line
const handsAt = async (p, row, size, w, h, m) => {
  const hands = await p.$$eval('.desk-p.pointl, .desk-p.pointr', (els) => els.map((e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, turn: getComputedStyle(e).rotate } }).filter((r) => r.r > r.l && r.b > r.t))
  if (hands.length !== 2) return fail(row, `subject missing: ${hands.length} hands, not 2`)
  if (!m.card) return fail(row, 'card did not render')
  const up = size.startsWith('upright'), near = 0.08 * Math.min(w, h)
  for (const r of hands) {
    const gap = up ? m.card.t - r.b : m.card.l - r.r
    if (gap < -0.5 || gap > near) fail(row, `hand ${px(r)} not next to the card ${px(m.card)}: gap ${gap.toFixed(0)}, 0..${near.toFixed(0)} wanted`)
    if (r.turn !== (up ? '180deg' : '90deg')) fail(row, `hand turned ${r.turn}, not at the card`)
    if (r.l < -0.5 || r.t < -0.5 || r.r > w + 0.5 || r.b > h + 0.5) fail(row, `hand off the screen: ${px(r)}`)
    if (hit(r, m.eyes)) fail(row, `hand ${px(r)} over the eyes ${px(m.eyes)}`)
    if (hit(r, m.mouth)) fail(row, `hand ${px(r)} over the mouth ${px(m.mouth)}`)
    if (hit(r, m.ask)) fail(row, `hand ${px(r)} over the question line ${px(m.ask)}`)
  }
}

for (const [size, w, h] of SIZES) {
    const page = await open(w, h)
    for (const [name, card] of group('cards') ? CARDS : []) {
      await send(page, 'desk-card', card)
      await page.waitForTimeout(450)
      const m = await page.evaluate(inPage)
      const row = `${size} card:${name}`
      if (!m.card) fail(row, 'card did not render')
      judge(row, size, w, h, 'full', m)
      for (const [sel, r] of Object.entries(m.others)) if (!size.startsWith('upright') && hit(m.face, r)) fail(row, `${sel} ${px(r)} over the face ${px(m.face)}`)
      await shot(page, `${size}-card-${name}`)
    }
    await page.close()
    // every face and mood, with a card and without
    for (const [face, style] of group('faces') ? FACES.flatMap((f) => STYLES.map((st) => [f, st])) : []) {
      for (const withCard of style === 'eyes' ? [false] : [false, true]) {
        const p = await open(w, h, `&face=${face}${withCard ? '&card=weather' : ''}`, false, style)
        await p.waitForTimeout(500)
        const row = `${size} ${style === 'eyes' ? 'eyes ' : ''}face:${face}${withCard ? '+card' : ''}`
        let m = await p.evaluate(inPage), box = m.face
        if (face === 'idle') {
          for (const move of [...MOVES, 'gaze-a', 'gaze-b']) {
            await p.evaluate((c) => {
              const d = document.querySelector('.desk')
              if (c.startsWith('gaze')) { d.style.setProperty('--gx', c === 'gaze-a' ? '5' : '-5'); d.style.setProperty('--gy', c === 'gaze-a' ? '3' : '-6') } else d.classList.add(c)
            }, move)
            for (let i = 0; i < 5; i++) {
              await p.waitForTimeout(220)
              const now = await p.evaluate(inPage)
              judge(`${row} ${move}`, size, w, h, style, now)
              if (i) mouthDraws(`${row} ${move}`, style, move, now)
              if (now.face) box = box ? { l: Math.min(box.l, now.face.l), t: Math.min(box.t, now.face.t), r: Math.max(box.r, now.face.r), b: Math.max(box.b, now.face.b) } : now.face
            }
            await p.evaluate((c) => { const d = document.querySelector('.desk'); d.classList.remove(c); d.style.removeProperty('--gx'); d.style.removeProperty('--gy') }, move)
          }
        }
        judge(row, size, w, h, style, m)
        mouthDraws(row, style, face, m)
        const want = ['idle', 'listening', 'thinking', 'talking', 'nothing', 'error', 'offline', 'muted', 'sleepy'].includes(face) ? ['data-face', face] : ['data-mood', face]
        const got = await p.getAttribute('.desk', want[0])
        if (got !== want[1]) fail(row, `subject missing: ${want[0]}=${got}`)
        // with no card the big face stays on the screen
        if (!withCard && m.face && m.eyes) {
          if (m.eyes.l < 0 || m.eyes.r > w || m.eyes.t < 0 || m.eyes.b > h) fail(row, `eyes off the screen: ${px(m.eyes)}`)
        }
        if (!withCard && hit(m.words, m.mouth ?? m.eyes)) fail(row, `caption ${px(m.words)} over the ${m.mouth ? 'mouth' : 'eyes'}`)
        if (measure && face === 'idle') console.log(`MEASURE ${row}: face with all moves ${px(box)} eyes ${px(m.eyes)} card ${px(m.card)}`)
        if (!measure) await shot(p, `${size}-${style}-face-${face}${withCard ? '-card' : ''}`)
        await p.close()
      }
    }
    // a game panel, a speech bubble (with and without a card), a yes/no question over a card, and listening in the app
    for (const [name, query] of group('extra') ? [['game', '&game=rps&state=youwin'], ['bubble', '&bubble=comment'], ['bubble-card', '&bubble=comment&card=weather'], ['timer-show', '&card=timer']] : []) {
      const p = await open(w, h, query)
      await p.waitForTimeout(500)
      const m = await p.evaluate(inPage), row = `${size} ${name}`
      if (name === 'game') rows++
      else judge(row, size, w, h, 'full', m)
      const subject = { game: '.desk-game', bubble: '.desk-bubble', 'bubble-card': '.desk-card', 'timer-show': '.desk-card' }[name]
      if (!await p.$(subject)) fail(row, `subject missing: ${subject}`)
      if (name === 'bubble-card' && !size.startsWith('upright') && m.bubble && m.bubble.r > w / 2) fail(row, `bubble crosses into the card half: ${px(m.bubble)}`)
      await shot(p, `${size}-${name}`)
      await p.close()
    }
    for (const [name, card, query = ''] of group('listening') ? [['listening', null], ['listening-timer', null, '&card=timer'], ['listening-card', CARDS[0][1]], ['listening-menuline', { ...CARDS[0][1], holdMs: MENU }], ['ask-card', CARDS[0][1]]] : []) {
      const p = await open(w, h, query, true)
      await send(p, 'desk', { app: 'listening', muted: false, ...(name === 'ask-card' ? { ask: 'Shall I add milk to the shopping list?' } : {}) })
      if (card) await send(p, 'desk-card', card) // after the state: a new listening closes the card on screen
      await p.waitForTimeout(600)
      const m = await p.evaluate(inPage), row = `${size} ${name}`
      judge(row, size, w, h, 'full', m)
      if (card && !m.card) fail(row, 'card did not render')
      if (name === 'ask-card' && !m.ask) fail(row, 'subject missing: the question line')
      if (m.ask && m.card && hit(m.ask, m.card)) fail(row, `question line ${px(m.ask)} under the card ${px(m.card)}`)
      if (hit(m.ask, m.face)) fail(row, `question line ${px(m.ask)} over the face ${px(m.face)}`)
      await shot(p, `${size}-${name}`)
      await p.close()
    }
    // Hub's own: the water and tile app cards (with their pointing hands) and the small cooking face in the corner of the recipe
    // water, and the 8 menu tiles from appFixtures (six of those fetch their own data: here the stubbed /api answers {}); &menu=1 is how a tile opens
    const TILES = ['music', 'heaters', 'reminders', 'sleep', 'reading', 'mail', 'work', 'history']
    for (const app of group('app') ? ['water', ...TILES] : []) {
      for (const [state, query] of [['ok', ''], ['long', ''], ['menuline', '&menu=1']]) {
        const p = await open(w, h, `&card=app&app=${app}&cardState=${state}${query}`)
        await p.waitForTimeout(500)
        const m = await p.evaluate(inPage), row = `${size} ${app}-card:${state}`
        if (!await p.$(`.desk-app[data-app="${app}"]`)) fail(row, `subject missing: the ${app} card`)
        if (query && !m.others['.desk-menuline']) fail(row, 'subject missing: the menu line')
        judge(row, size, w, h, 'full', m)
        await handsAt(p, row, size, w, h, m)
        if (query && !size.startsWith('upright') && hit(m.face, m.others['.desk-menuline'])) fail(row, `menu line over the face ${px(m.face)}`)
        await shot(p, `${size}-${app}-${state}`)
        await p.close()
      }
    }
    // The Stop key in every talk state: at least 48 px, on the screen, clear of the card, the bubble, the question line, the caption and the eyes.
    // Opened as a preview, then given the app's bridge: previews of a bubble or a recipe only draw without one.
    const ask = 'Shall I add milk to the shopping list?'
    const water = { kind: 'app', app: 'water', state: 'ok', heading: 'Water', lines: ['1.2 litres so far.'], data: { water: { ml: 1200, goal: 2000, base: 2000, extras: [], heatC: null, glass: 300, byNow: 1000, lastId: null } } } // sent after the state: a new talk closes an open card
    for (const [name, o] of group('stop') ? [
      ['bare', {}], ['words', { desk: { heard: 'what is on my calendar for the rest of the week please', ask } }], ['card', { card: CARDS[0][1] }],
      ['card-menuline', { card: { ...CARDS[0][1], holdMs: MENU } }], ['ask-card', { card: CARDS[0][1], desk: { ask } }], ['app-card', { card: water }],
      ['bubble', { query: '&bubble=comment' }], ['badges', { desk: { quiet: true, timerEndsAt: Date.parse('2026-12-08T15:00:00') } }], ['hint', { desk: { hint: 'Clap twice to talk' } }],
      ...['ingredients', 'slides', 'getout', 'tips', 'missingask', 'adapting', 'usedask', 'paused', 'step', 'long', 'group', 'chips3', 'updated', 'done1', 'done2', 'last', 'split', 'split60', 'logged', 'v1', 'waiting', 'waitingq'].map((c) => [`cook-${c}`, { query: `&cook=${c}` }]),
    ] : []) {
      for (const app of ['listening', 'thinking', 'speaking']) {
        const p = await open(w, h, o.query ?? '')
        await p.evaluate(() => { window.HubDesk = { ready() {}, toggleMute() {}, stopTalk() {} } })
        await send(p, 'desk', { app, muted: false, ...o.desk })
        if (o.card) await send(p, 'desk-card', o.card)
        await p.waitForTimeout(500)
        const m = await p.evaluate(inPage), row = `${size} stop:${name}:${app}`, k = m.stop
        rows++
        const subject = o.card ? m.card : name === 'bubble' ? m.bubble : name.startsWith('cook') ? await p.$('.desk-cook') : true
        if (!subject) fail(row, 'subject missing: what the key must clear')
        if (name === 'cook-done1' || name === 'cook-done2') { // the ringing screen has its own Stop: the key is not there
          if (k) fail(row, `the Stop key shows on the timer-done screen: ${px(k)}`)
          if (!(await p.$('.desk-cook-done'))) fail(row, 'subject missing: the timer-done screen')
          await p.close(); continue
        }
        if (!k) fail(row, 'subject missing: the Stop key')
        else {
          if (k.r - k.l < 47.5 || k.b - k.t < 47.5) fail(row, `key under 48 px: ${px(k)}`)
          if (k.l < 0 || k.t < 0 || k.r > w || k.b > h) fail(row, `key off the screen: ${px(k)}`)
          for (const [what, r] of [['card', m.card], ['bubble', m.bubble], ['ask line', m.ask], ['caption', m.words], ['eyes or brows', m.upper]]) if (hit(k, r)) fail(row, `key ${px(k)} over the ${what} ${px(r)}`)
          // what is written or tappable on the recipe: a button by its box, words by their letters (a line's block is as wide as the screen)
          const parts = await p.$$eval('.desk-cook *', (els) => els.filter((e) => !e.closest('.sr') && e.checkVisibility({ opacityProperty: true, visibilityProperty: true })).flatMap((e) => {
            const boxes = e.tagName === 'BUTTON' ? [e.getBoundingClientRect()] : [...e.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).flatMap((n) => { const g = document.createRange(); g.selectNodeContents(n); const own = e.getBoundingClientRect(); return [...g.getClientRects()].map((r) => ({ left: Math.max(r.left, own.left), top: r.top, right: Math.min(r.right, own.right), bottom: r.bottom })) }) // clipped to its element: cut-off words are not on screen
            return boxes.map((r) => ({ l: r.left, t: r.top, r: r.right, b: r.bottom, name: String(e.className) || e.tagName }))
          }).filter((r) => r.r > r.l && r.b > r.t))
          for (const r of parts) if (hit(k, r)) fail(row, `key ${px(k)} over the recipe's ${r.name} ${px(r)}`)
          // the recipe: the key sits at the top, in the hint's place, off Back, Menu, the dots, the step text and the small face
          if (name.startsWith('cook')) {
            const c = await p.evaluate(() => {
              const all = (q) => [...document.querySelectorAll(q)].filter((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true })).map((e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom } }).filter((r) => r.r > r.l && r.b > r.t)
              return { Back: all('.desk-cook-back'), Menu: all('.desk-cook-dotrow .desk-ttt-stop:not(.desk-cook-back)'), dots: all('.desk-cook-dots i'), 'step text': all('.desk-cook-text'), 'small face': all('.desk-eye, .desk-mouth'), hint: all('.desk-cook-live') }
            })
            if (name === 'cook-step') for (const what of ['Back', 'Menu', 'dots', 'step text', 'small face']) if (!c[what].length) fail(row, `subject missing: ${what}`)
            if (c.hint.length) fail(row, 'the voice hint still shows beside the key')
            if (k.b > h / 3 || k.l < w / 2 - 1) fail(row, `key not at the top right: ${px(k)}`)
            for (const [what, rs] of Object.entries(c)) if (what !== 'hint') for (const r of rs) if (hit(k, r)) fail(row, `key ${px(k)} over ${what} ${px(r)}`)
          }
          // the corner badges start right of the key (they are there in the badges and hint rows: positive control)
          const badge = name === 'badges' ? '.desk-quiet' : name === 'hint' ? '.desk-hint' : null
          if (badge && !m.others[badge]) fail(row, `subject missing: ${badge}`)
          if (badge && m.others[badge]) {
            if (hit(k, m.others[badge])) fail(row, `key ${px(k)} over ${badge} ${px(m.others[badge])}`)
            if (m.others[badge].l < k.r) fail(row, `${badge} starts left of the key's right edge: ${px(m.others[badge])} vs ${px(k)}`)
            if (m.others[badge].r > w) fail(row, `${badge} runs off the screen: ${px(m.others[badge])}`)
            if (m.others['.desk-timer'] && hit(m.others[badge], m.others['.desk-timer'])) fail(row, `${badge} over the timer badge: ${px(m.others[badge])} vs ${px(m.others['.desk-timer'])}`)
          }
          for (const [what, r] of [...Object.entries(m.others), ['mouth', m.mouth]]) if (!badge && hit(k, r)) notes.add(`${row}: key ${px(k)} over ${what} ${px(r)}`)
        }
        await shot(p, `${size}-stop-${name}-${app}`)
        await p.close()
      }
    }
    for (const state of group('cook') ? ['step', 'getout', 'paused', 'chips3', 'split', 'waiting'] : []) {
      const p = await open(w, h, `&cook=${state}`)
      await p.waitForTimeout(500)
      const row = `${size} cook:${state}`, m = await p.evaluate(inPage)
      rows++
      if (await p.getAttribute('.desk', 'data-card') !== 'cook' || !await p.$('.desk-cook')) fail(row, 'subject missing: the cooking face')
      const scale = await p.$eval('.desk-stage', (e) => getComputedStyle(e).scale)
      if (scale !== '0.2') fail(row, `corner face scale ${scale}, not 0.2`)
      if (!m.face || m.face.l < 0 || m.face.t < 0 || m.face.r > w + 0.5) fail(row, `corner face off the screen: ${px(m.face)}`)
      // what is written or tappable on the recipe: elements with their own text, and buttons
      const parts = await p.$$eval('.desk-cook *', (els) => els.filter((e) => (e.tagName === 'BUTTON' || [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) && !e.closest('.sr') && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
        .map((e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, name: String(e.className) || e.tagName } }).filter((r) => r.r > r.l && r.b > r.t))
      for (const r of parts) if (hit(m.face, r)) fail(row, `OVERLAP corner face ${px(m.face)} ${r.name} ${px(r)}`)
      await shot(p, `${size}-cook-${state}`)
      await p.close()
    }
}
await browser.close()
await server.close()
for (const n of notes) console.log(`NOTE ${n}`)
const unique = [...new Set(fails)]
for (const f of unique) console.log(`FAIL ${f}`)
console.log(unique.length ? `SIDEWAYS-FAIL ${unique.length} failed checks over ${rows} rows` : only ? `SIDEWAYS-PARTIAL ${only} ${rows} rows, no fails` : `SIDEWAYS-OK ${rows} rows`)
process.exit(unique.length ? 1 : 0)
