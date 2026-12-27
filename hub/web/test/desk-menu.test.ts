import { readFileSync } from 'node:fs'
import type { VNode } from 'preact'
import { describe, expect, it, vi } from 'vitest'
import { MenuPanel } from '../src/desk/MenuPanel'
import { c4View } from '../src/desk/c4'
import { gameView } from '../src/desk/game'
import { isMenu, menuAlive, menuDemo, menuHint, menuMood, menuText, menuView, MENU_HOLD_MS, MENU_NOW, MENU_SIX, MENU_GAMES_NOW, MENU_MOODS_NOW, MENU_APPS, MENU_OLD, MENU_FOUR, MENU_EIGHT, MENU_PREVIEWS, MENU_TILES, menuCols, menuTiles, previewMenu, type MenuView } from '../src/desk/menu'
import { tttView } from '../src/desk/ttt'
import { ICON } from '../src/tileIcons'
import { RUSSIAN, setPageLang } from '../src/learnView'

setPageLang(RUSSIAN) // these are the Russian learner's words; with no language known the page says Learn languages

const ev = (state: string, more: Record<string, unknown> = {}) => ({ game: 'menu', state, cur: -1, fill: 0, tall: true, at: 1, ...more })
const view = (state: string, more = {}) => menuView(null, ev(state, more), 1000) as MenuView
const pv = (name: string) => previewMenu(`?game=menu&state=${name}`, false)!
const six = (v: MenuView): MenuView => ({ ...v, tiles: MENU_SIX }) // the one grid of the build before the app tiles: the tile mechanics are checked on it
const rpsReady = { game: 'rps', state: 'ready', round: 1, james: 0, jarvis: 0, n: 0, at: 1 }
const tttReady = { game: 'ttt', state: 'ready', board: '.........', cur: -1, fill: 0, n: 0, at: 1 }
const c4Ready = { game: 'c4', state: 'ready', board: '.'.repeat(42), cur: -1, fill: 0, n: 0, g: 1, left: 300000, at: 1 }

describe('menuView: one picture from one menu event', () => {
  const m = view('open')
  it('junk leaves the picture as it is', () => {
    for (const junk of [null, 'x', {}, tttReady, ev('dance'), ev('picked', { pick: 'northwind' })]) expect(menuView(m, junk, 5)).toBe(m)
  })
  it('off takes a menu picture off and leaves a game\'s', () => {
    expect(menuView(m, ev('off'), 5)).toBeNull()
    for (const g of [gameView(null, rpsReady, 5)!, tttView(null, tttReady, 5)!, c4View(null, c4Ready, 5)!]) expect(menuView(g, ev('off'), 5)).toBe(g)
  })
  it('cur only in open and only 0-5 (6 tiles); fill 0 with no cursor; pick is the tile; tall false only when the event says so; why only in cancelled', () => {
    expect(view('open', { cur: 2, fill: 1000 })).toMatchObject({ cur: 2, fill: 1000 })
    expect(view('open', { cur: 6, fill: 1000 })).toMatchObject({ cur: -1, fill: 0 })
    expect(view('picked', { cur: 1, fill: 1000, pick: 'focus' })).toMatchObject({ cur: -1, fill: 0, pick: 2 })
    expect(view('open', { fill: 1000 }).fill).toBe(0)
    expect(view('open').tall).toBe(true); expect(view('open', { tall: false }).tall).toBe(false); expect(view('open', { tall: 'no' }).tall).toBe(true)
    expect(view('cancelled', { why: 'hand' }).why).toBe('hand'); expect(view('open', { why: 'hand' }).why).toBeNull()
  })
  it('the whole picture', () => {
    expect(menuView(null, ev('open', { cur: 2, fill: 1000 }), 77)).toEqual({ game: 'menu', state: 'open', cur: 2, fill: 1000, pick: -1, tall: true, tiles: MENU_OLD, top: 0, strip: null, why: null, at: 77 })
  })
  it('a hint ("Lower your fists") is a picture of its own, and never takes a game\'s place', () => {
    const h = view('hint')
    expect(h).toMatchObject({ game: 'menu', state: 'hint', cur: -1, pick: -1 }); expect(menuHint(h)).toBe(true); expect(menuHint(m)).toBe(false); expect(menuHint(null)).toBe(false)
    const g = c4View(null, c4Ready, 5)!
    expect(menuView(g, ev('hint'), 5)).toBe(g)
  })
})

describe('menuAlive / MENU_HOLD_MS / menuMood', () => {
  it('open 65 s, picked 2 s, cancelled 2.5 s, the hint 1.5 s; a preview stays', () => {
    expect(MENU_HOLD_MS).toEqual({ open: 65_000, picked: 2000, cancelled: 2500, hint: 1500 })
    for (const [s, ms] of Object.entries(MENU_HOLD_MS)) {
      const v = view(s, s === 'picked' ? { pick: 'rps' } : {})
      expect(menuAlive(v, 1000 + ms - 1)).toBe(true); expect(menuAlive(v, 1000 + ms)).toBe(false)
    }
    expect(menuAlive(pv('open'), 1e12)).toBe(true)
  })
  it('curious while he chooses, the plain face otherwise', () => {
    expect(menuMood(view('open'))).toBe('curious'); expect(menuMood(view('picked', { pick: 'rps' }))).toBeUndefined(); expect(menuMood(view('cancelled'))).toBeUndefined(); expect(menuMood(view('hint'))).toBeUndefined()
  })
})

describe('menuText: the panel\'s words', () => {
  it('open: point, then hold', () => {
    expect(menuText(pv('open')).lines).toEqual(['Point to pick']); expect(menuText(pv('cur1')).lines).toEqual(['Hold to pick']); expect(menuText(pv('open')).top).toBe('Menu'); expect(menuText(six(pv('open'))).say.startsWith('Menu: ')).toBe(true)
  })
  it('a menu the hands did not open says to tap; arms and fists keep "Point to pick", through the later events that carry no by', () => {
    const say = (by?: string) => menuText(view('open', by ? { by } : {}))
    for (const by of ['arms', 'fists']) { expect(say(by).lines).toEqual(['Point to pick']); expect(say(by).say).toContain('Point at one and hold, tap it, or say its name.') }
    for (const by of ['voice', 'back', undefined]) { expect(say(by).lines).toEqual(['Tap to pick']); expect(say(by).say).toContain('. Tap one, or say its name.'); expect(say(by).say).not.toContain('Point') }
    const ev = (more: object = {}) => ({ game: 'menu', state: 'open', cur: -1, fill: 0, tall: true, tiles: [...MENU_GAMES_NOW], at: 1, ...more })
    const arms = menuView(null, ev({ by: 'arms' }), 1) as MenuView
    expect(menuText(menuView(arms, ev(), 2) as MenuView).lines).toEqual(['Point to pick']) // the Games swap
    expect(menuText(menuView(arms, ev({ by: 'voice' }), 2) as MenuView).lines).toEqual(['Tap to pick']) // a new menu says its own
  })
  it('picked: the game\'s full name', () => {
    expect(['picked0', 'picked1', 'picked2', 'picked3', 'picked4', 'picked5'].map((n) => menuText(six(pv(n))).lines)).toEqual([['Rock paper scissors'], ['Connect 4'], ['Edge Spot'], ['Join the Dots'], ['Countdown'], ['Russian practice']])
  })
  it('cancelled: why', () => {
    expect(menuText(pv('cancelled')).lines).toEqual(['No game picked', "Can't see your hand"])
    expect(menuText(pv('cancelledidle')).lines).toEqual(['No game picked', 'No pick for a while'])
    expect(menuText(pv('cancelledcamera')).lines).toEqual(['No game picked', 'My camera is off'])
    expect(menuText(view('cancelled', { why: 'zzz' })).lines).toEqual(['No game picked'])
  })
  it('the hint', () => { expect(menuText(view('hint')).lines).toEqual(['Lower your fists']) })
  it('every line is at most 20 characters, every tile name 10, every full name 20', () => {
    for (const n of MENU_PREVIEWS) for (const l of menuText(pv(n)).lines) expect(l.length, l).toBeLessThanOrEqual(20)
    for (const t of MENU_TILES) { expect(t.name.length, t.name).toBeLessThanOrEqual(10); expect(t.full.length, t.full).toBeLessThanOrEqual(20) }
  })
})

describe('previewMenu: ?game=menu&state=<name> in a plain browser', () => {
  it('every name gives a sticky view', () => {
    expect(MENU_PREVIEWS).toEqual(['open', 'cur0', 'cur1', 'cur2', 'cur3', 'cur4', 'cur5', 'picked0', 'picked1', 'picked2', 'picked3', 'picked4', 'picked5', 'cancelled', 'cancelledidle', 'cancelledcamera', 'hint', 'oldopen', 'games', 'scrolled', 'more', 'upstrip', 'six', 'open4', 'open8'])
    for (const n of MENU_PREVIEWS) { const v = pv(n); expect(isMenu(v)).toBe(true); expect(v.sticky).toBe(true) }
  })
  it('?game=menu alone is open; an unknown state, another game, the app and demo=1 give null; the third argument sets tall', () => {
    expect(previewMenu('?game=menu', false)!.state).toBe('open')
    expect(previewMenu('?game=menu&state=zzz', false)).toBeNull(); expect(previewMenu('?game=c4&state=open', false)).toBeNull()
    expect(previewMenu('?game=menu&state=open', true)).toBeNull(); expect(previewMenu('?game=menu&demo=1', false)).toBeNull()
    expect(previewMenu('?game=menu', false, true)!.tall).toBe(true); expect(previewMenu('?game=menu', false, false)!.tall).toBe(false)
  })
})

describe('menuDemo: the start as the phone sends it', () => {
  const d = menuDemo(true)
  it('the states in order, the times rising, the pick 300 ms before the game', () => {
    expect(d.map(([, e]) => e.state)).toEqual(['dots1', 'dots2', 'open', 'open', 'open', 'open', 'open', 'picked', 'ready', 'off'])
    for (let i = 1; i < d.length; i++) expect(d[i][0]).toBeGreaterThan(d[i - 1][0])
    expect(d[8][0] - d[7][0]).toBe(300)
  })
  it('every menu step is drawable by menuView, the connect 4 steps by c4View', () => {
    for (const [, e] of d.filter(([, e]) => e.game === 'menu')) expect(isMenu(menuView(null, e, 5))).toBe(true)
    expect(c4View(null, d[8][1], 5)).not.toBeNull(); expect(c4View(c4View(null, d[8][1], 5), d[9][1], 5)).toBeNull()
  })
})

type V = VNode<any>
const find = (n: unknown, ok: (x: V) => boolean): V | null => {
  if (n == null || typeof n !== 'object') return null
  if (Array.isArray(n)) { for (const c of n) { const r = find(c, ok); if (r) return r } return null }
  return ok(n as V) ? (n as V) : find((n as V).props?.children, ok)
}
const all = (n: unknown, ok: (x: V) => boolean, out: V[] = []): V[] => {
  if (n == null || typeof n !== 'object') return out
  if (Array.isArray(n)) { for (const c of n) all(c, ok, out); return out }
  if (ok(n as V)) out.push(n as V)
  return all((n as V).props?.children, ok, out)
}
function text(v: unknown): string {
  if (v == null || typeof v === 'boolean') return ''
  if (Array.isArray(v)) return v.map(text).join(' ')
  if (typeof v === 'object') return text((v as V).props?.children)
  return String(v)
}
const cls = (c: string) => (x: V) => typeof x.props?.class === 'string' && x.props.class.split(' ').includes(c)
const panel = (name: string, tall = true, onPick = (_: number) => {}, onStop = () => {}) => { const v = previewMenu(`?game=menu&state=${name}`, false, tall)!; return MenuPanel({ view: /^(oldopen|open4|open8|cancelled)/.test(name) ? v : six(v), onPick, onStop }) as V }
const tiles = (p: V) => all(p, cls('desk-menu-tile'))
const lines = (p: V) => all(p, cls('desk-game-line')).map(text)
const TILED = MENU_PREVIEWS.filter((n) => !n.startsWith('cancelled') && n !== 'hint' && n !== 'oldopen' && n !== 'open4' && n !== 'open8' && n !== 'games' && n !== 'scrolled' && n !== 'more' && n !== 'upstrip')

describe('MenuPanel: the tiles in the card\'s place', () => {
  it.each(TILED)('%s: a div with its state, six tile buttons, Close and a line for a screen reader', (name) => {
    for (const tall of [true, false]) {
      const p = panel(name, tall)
      expect(p.type).toBe('div'); expect(p.props.class).toBe('desk-game desk-menu'); expect(p.props['data-state']).toBe(pv(name).state)
      expect(p.props['data-tall']).toBe(tall ? '' : undefined)
      expect(tiles(p)).toHaveLength(6); expect(p.props['data-n']).toBe(6); for (const t of tiles(p)) expect(t.type).toBe('button')
      const stop = all(p, cls('desk-ttt-stop')); expect(stop).toHaveLength(1); expect(text(stop[0])).toBe('Close'); expect(stop[0].props['aria-label']).toBe('Close the menu')
      const sr = all(p, cls('sr')); expect(sr).toHaveLength(1); expect(sr[0].props['aria-live']).toBe('polite')
      for (const b of all(p, (x) => x.type === 'button')) expect(all(b.props.children, (x) => x.type === 'button')).toHaveLength(0)
    }
  })
  it('the tiles: full names for a screen reader, short names to read, one icon each', () => {
    const t = tiles(panel('open'))
    expect(t.map((x) => x.props['aria-label'])).toEqual(['Rock paper scissors', 'Connect 4', 'Edge Spot', 'Join the Dots', 'Countdown', 'Russian practice'])
    expect(t.map((x) => text(find(x, cls('desk-menu-name'))))).toEqual(['Rock paper', 'Connect 4', 'Edge Spot', 'Join Dots', 'Countdown', 'Russian'])
    expect(t.map((x) => find(x, (y) => y.type === 'use')!.props.href)).toEqual(['#desk-s-rock', '#desk-s-discs', '#desk-s-edge', '#desk-s-dots', '#desk-s-countdown', '#desk-s-russian'])
  })
  it('the ring is on the tile under his finger only, and fills in the time the phone gives', () => {
    const t = tiles(panel('cur1'))
    expect(t.map((x) => all(x, cls('desk-menu-ring')).length)).toEqual([0, 1, 0, 0, 0, 0])
    expect(find(t[1], cls('desk-menu-ring'))!.props.style).toBe('--fill:1500ms')
    expect(t[1].props['data-cur']).toBe(''); expect(t[1].props['data-fill']).toBe(''); expect(t[0].props['data-cur']).toBeUndefined()
    const o = tiles(panel('open'))
    expect(o.flatMap((x) => all(x, cls('desk-menu-ring')))).toHaveLength(0); expect(o.map((x) => x.props['data-cur'])).toEqual([undefined, undefined, undefined, undefined, undefined, undefined])
  })
  it('picked: that tile is marked, the others dim, the line is the game\'s name', () => {
    const p = panel('picked1'), t = tiles(p)
    expect(t[1].props['data-picked']).toBe(''); expect(t[0].props['data-dim']).toBe(''); expect(t[2].props['data-dim']).toBe(''); expect(t[1].props['data-dim']).toBeUndefined()
    expect(lines(p)).toEqual(['Connect 4'])
  })
  it('cancelled: no button, two lines', () => {
    const p = panel('cancelled')
    expect(p.props['data-state']).toBe('cancelled'); expect(all(p, (x) => x.type === 'button')).toHaveLength(0)
    expect(lines(p)).toEqual(['No game picked', "Can't see your hand"])
  })
  it('a tap on a tile goes to onPick and no further; Stop goes to onStop', () => {
    const onPick = vi.fn(), onStop = vi.fn(), stopPropagation = vi.fn()
    const p = panel('open', true, onPick, onStop)
    tiles(p)[2].props.onClick({ stopPropagation })
    expect(onPick).toHaveBeenCalledWith(2); expect(stopPropagation).toHaveBeenCalledTimes(1)
    find(p, cls('desk-ttt-stop'))!.props.onClick({ stopPropagation })
    expect(onStop).toHaveBeenCalledTimes(1); expect(stopPropagation).toHaveBeenCalledTimes(2)
  })
  it('the two menu icons are drawn in DeskScreen', () => {
    const src = readFileSync(new URL('../src/desk/DeskScreen.tsx', import.meta.url), 'utf8')
    expect(src).toContain('id="desk-s-grid"'); expect(src).toContain('id="desk-s-discs"')
  })
})

describe('menuTiles: no Edge Spot tile for an app from before it', () => {
  const g = globalThis as unknown as { window?: unknown }
  const had = g.window
  const set = (w: unknown) => { g.window = w }
  const done = () => { if (had === undefined) delete g.window; else g.window = had }
  it('an old app has 4 tiles and no edge; with edgeOver 5; with no app 5', () => {
    try {
      set({ HubDesk: { ready() {}, toggleMute() {} } })
      expect(menuTiles()).toHaveLength(4)
      expect(menuTiles().some((t) => t.game === 'edge')).toBe(false)
      expect(menuText(six(pv('open'))).say).not.toContain('edge spot')
      set({ HubDesk: { ready() {}, toggleMute() {}, edgeOver() {} } })
      expect(menuTiles()).toHaveLength(5)
      expect(menuText(six(pv('open'))).say).toContain('edge spot')
      set({})
      expect(menuTiles()).toHaveLength(6)
    } finally { done() }
  })
  it('DeskScreen draws the tile icon', () => {
    expect(readFileSync(new URL('../src/desk/DeskScreen.tsx', import.meta.url), 'utf8')).toContain('id="desk-s-edge"')
  })
})

describe('menuTiles: no Join the Dots tile for an app from before it', () => {
  const g = globalThis as unknown as { window?: unknown }
  const had = g.window
  const done = () => { if (had === undefined) delete g.window; else g.window = had }
  it('with edgeOver and dotsOver 6 tiles; with edgeOver only 5 and no dots', () => {
    try {
      g.window = { HubDesk: { ready() {}, toggleMute() {}, edgeOver() {}, dotsOver() {} } }
      expect(menuTiles()).toHaveLength(6)
      expect(menuText(six(pv('open'))).say).toContain('join the dots')
      g.window = { HubDesk: { ready() {}, toggleMute() {}, edgeOver() {} } }
      expect(menuTiles()).toHaveLength(5)
      expect(menuTiles().some((t) => t.game === 'dots')).toBe(false)
      expect(menuText(six(pv('open'))).say).not.toContain('join the dots')
    } finally { done() }
  })
  it('DeskScreen draws the tile icon', () => {
    expect(readFileSync(new URL('../src/desk/DeskScreen.tsx', import.meta.url), 'utf8')).toContain('id="desk-s-dots"')
  })
})

describe('the phone\'s tile list (2026-11-24)', () => {
  const NOW = ['rps', 'focus', 'edge', 'dots']
  it('menuView follows the list: cur and pick count through it', () => {
    expect(view('open', { tiles: NOW, cur: 3, fill: 1000 }).cur).toBe(3)
    expect(view('open', { tiles: NOW, cur: 4, fill: 1000 }).cur).toBe(-1)
    expect(view('picked', { tiles: NOW, pick: 'dots' }).pick).toBe(3)
    expect(menuView(view('open', { tiles: NOW }), ev('picked', { tiles: NOW, pick: 'ttt' }), 5)).toMatchObject({ state: 'open' })
  })
  it('a missing, unknown, empty or too long list is an old app\'s six', () => {
    for (const tiles of [undefined, ['northwind'], [], 'x', Array(19).fill('rps')]) expect(view('open', { tiles }).tiles).toEqual(MENU_OLD)
    expect(view('open', { tiles: Array(18).fill('spa') }).tiles).toHaveLength(18)
    expect(view('open', { tiles: NOW }).tiles).toEqual(NOW); expect(MENU_SIX).toEqual([...NOW, 'countdown', 'russian'])
  })
  it('menuCols: upright 2; wide 2 for four tiles, 3 for six', () => {
    expect(menuCols(view('open', { tall: true, tiles: NOW }))).toBe(2); expect(menuCols(view('open', { tall: true }))).toBe(2)
    expect(menuCols(view('open', { tall: false, tiles: NOW }))).toBe(2); expect(menuCols(view('open', { tall: false }))).toBe(3)
  })
  it('the old six still draw, and the new menu names neither removed game', () => {
    const o = panel('oldopen', false)
    expect(tiles(o)).toHaveLength(6); expect(o.props['data-n']).toBe(6)
    const n = panel('open')
    const said = text(all(n, cls('sr'))) + ' ' + tiles(n).map((x) => x.props['aria-label']).join(' ')
    expect(said).not.toContain('Noughts'); expect(said).not.toContain('Copy Me')
  })
})

describe('the Russian tile (2026-11-27)', () => {
  it('is last of six; picked is tile 5; an app that sends no russian gets no tile', () => {
    expect(MENU_SIX.at(-1)).toBe('russian'); expect(MENU_SIX).toHaveLength(6)
    expect(view('picked', { tiles: [...MENU_SIX], pick: 'russian' }).pick).toBe(5)
    const o = view('open', { tiles: MENU_SIX.slice(0, 5) })
    expect(menuTiles(o.tiles).map((t) => t.game)).not.toContain('russian')
    expect(menuTiles(view('open').tiles).map((t) => t.game)).not.toContain('russian')
    const p6 = panel('open'); expect(p6.props['data-n']).toBe(6); expect(tiles(p6).at(-1)!.props['aria-label']).toBe('Russian practice')
  })
  it('DeskScreen draws the Russian icon', () => { expect(readFileSync(new URL('../src/desk/DeskScreen.tsx', import.meta.url), 'utf8')).toContain('id="desk-s-russian"') })
})

describe('five tiles and a grid of eight (2026-11-24)', () => {
  const FIVE = ['rps', 'focus', 'edge', 'dots', 'countdown']
  const g = globalThis as unknown as { window?: unknown }
  const had = g.window
  const done = () => { if (had === undefined) delete g.window; else g.window = had }
  it('menuView with the five: cur 4 kept, cur 5 gone, pick countdown is 4; a list of eight is kept', () => {
    expect(view('open', { tiles: FIVE, cur: 4, fill: 1000 }).cur).toBe(4)
    expect(view('open', { tiles: FIVE, cur: 5, fill: 1000 }).cur).toBe(-1)
    expect(view('picked', { tiles: FIVE, pick: 'countdown' }).pick).toBe(4)
    expect(view('open', { tiles: [...FIVE, 'russian', 'rps', 'focus'] }).tiles).toEqual(MENU_EIGHT)
  })
  it('menuCols: wide 3 for 5 and 6, 4 for 7 and 8; tall 2', () => {
    const t = (n: number, tall: boolean) => menuCols(view('open', { tall, tiles: MENU_EIGHT.slice(0, n) }))
    expect([t(5, false), t(6, false), t(7, false), t(8, false), t(8, true), t(4, false)]).toEqual([3, 3, 4, 4, 2, 2])
  })
  it('open8 has 8 tiles; open4 has 4 and no Countdown', () => {
    const p8 = panel('open8'), p4 = panel('open4')
    expect(tiles(p8)).toHaveLength(8); expect(p8.props['data-n']).toBe(8)
    expect(tiles(p4)).toHaveLength(4); expect(tiles(p4).map((x) => x.props['aria-label'])).not.toContain('Countdown')
    expect(MENU_FOUR).toHaveLength(4)
  })
  it('an app without countdownOver has no Countdown tile; with it, five', () => {
    try {
      g.window = { HubDesk: { ready() {}, toggleMute() {}, edgeOver() {}, dotsOver() {} } }
      expect(menuTiles(MENU_SIX)).toHaveLength(5); expect(menuTiles(MENU_SIX).some((t) => t.game === 'countdown')).toBe(false)
      expect(menuText(six(pv('open'))).say).not.toContain('countdown')
      g.window = { HubDesk: { ready() {}, toggleMute() {}, edgeOver() {}, dotsOver() {}, countdownOver() {} } }
      expect(menuTiles(MENU_SIX)).toHaveLength(6); expect(menuText(six(pv('open'))).say).toContain('countdown')
    } finally { done() }
  })
  it('DeskScreen draws the Countdown icon', () => { expect(readFileSync(new URL('../src/desk/DeskScreen.tsx', import.meta.url), 'utf8')).toContain('id="desk-s-countdown"') })
})

describe('the app tiles (2026-11-27)', () => {
  const APPS = ['mood', 'games', 'cook', 'engineer', 'russian', 'weather', 'water', 'heaters', 'hoover', 'reminders', 'shopping', 'lifehub']
  const raw = (name: string, tall = true, onPick = (_: number) => {}) => MenuPanel({ view: previewMenu(`?game=menu&state=${name}`, false, tall)!, onPick, onStop: () => {} }) as V
  const strips = (p: V) => all(p, cls('desk-menu-strip')).map((s) => [s.props['data-dir'], s.props['data-on'] === '', s.props['data-cur'] === ''])
  it('the lists: the face menu order; the games grid ends with Back; Hub knows the same app tiles', () => {
    expect(MENU_NOW).toEqual(APPS)
    expect(MENU_GAMES_NOW).toEqual(['rps', 'focus', 'edge', 'dots', 'countdown', 'back'])
    const hub = readFileSync(new URL('../../src/deskCards.ts', import.meta.url), 'utf8')
    expect(hub).toContain(`export const MENU_APPS = [${MENU_APPS.map((a) => `'${a}'`).join(', ')}] as const`)
    expect(MENU_APPS.filter((a) => !MENU_NOW.includes(a))).toEqual(['health', 'sleep', 'tasks', 'mail', 'work', 'reading', 'music', 'history', 'spa'])
    expect(MENU_TILES.some((t) => t.game === 'shopping')).toBe(true)
    const kotlin = readFileSync(new URL('../../../desk-app/app/src/main/java/app/hub/desk/GameMenu.kt', import.meta.url), 'utf8')
    expect(kotlin).toContain(`val APPS = listOf(${APPS.map((a) => `"${a}"`).join(', ')})`)
    expect(MENU_MOODS_NOW).toEqual(['cheeky', 'grumpy', 'rude', 'normal', 'back'])
    expect(kotlin).toContain(`val MOODS = listOf(${MENU_MOODS_NOW.map((a) => `"${a}"`).join(', ')})`)
  })
  it('the open preview renders twelve tile names ending with Life Hub', () => {
    expect(all(raw('open'), cls('desk-menu-name')).map(text)).toEqual([
      'Mood', 'Games', 'Cook', 'Engineer', 'Russian', 'Weather', 'Water', 'Heaters', 'Hoover', 'Reminders', 'Shopping', 'Life Hub',
    ])
  })
  it('Life Hub has a named tile with a line icon', () => {
    expect(MENU_TILES.find((tile) => tile.game === 'lifehub')).toMatchObject({
      name: 'Life Hub', path: expect.stringMatching(/^M/),
    })
  })
  it('menuView keeps top and the strip; a picture with no top (an older app) is at the top', () => {
    const v = view('open', { tiles: APPS, top: 1, strip: 'up', fill: 700 })
    expect(v).toMatchObject({ top: 1, strip: 'up', cur: -1, fill: 700 })
    expect(view('open', { tiles: APPS })).toMatchObject({ top: 0, strip: null })
    expect(view('open', { tiles: APPS, top: 99, strip: 'left' })).toMatchObject({ top: 0, strip: null })
    expect(view('open', { tiles: APPS, cur: 9, fill: 1000 }).cur).toBe(9)
  })
  it('twelve tiles upright scroll: both strips are always there, shown only where there are rows; the ring is on the strip under the finger', () => {
    const p = raw('open')
    expect(tiles(p)).toHaveLength(12); expect(p.props['data-n']).toBe(8); expect(p.props['data-scroll']).toBe('')
    expect(strips(p)).toEqual([['up', false, false], ['down', true, false]])
    expect(strips(raw('scrolled'))).toEqual([['up', true, false], ['down', false, false]])
    const m = raw('more'); expect(strips(m)[1]).toEqual(['down', true, true]); expect(all(m, (x) => x.type === 'i')[0].props.style).toBe('--fill:700ms')
    expect(raw('upstrip') && strips(raw('upstrip'))[0]).toEqual(['up', true, true])
  })
  it('the games grid and an older app do not scroll', () => {
    for (const n of ['games', 'six', 'oldopen', 'open8']) { const p = raw(n); expect(all(p, cls('desk-menu-strip'))).toHaveLength(0); expect(p.props['data-scroll']).toBeUndefined() }
  })
  it('every tile on both grids has an icon; weather, shopping and back are line icons', () => {
    for (const g of [...MENU_NOW, ...MENU_GAMES_NOW, ...MENU_MOODS_NOW]) { const t = MENU_TILES.find((x) => x.game === g)!; expect(!!(t.icon || t.path), g).toBe(true) }
    for (const g of ['weather', 'shopping', 'back']) expect(MENU_TILES.find((x) => x.game === g)!.path).toMatch(/^M/)
  })
  it('the mood grid has its five named line-icon tiles', () => {
    expect(MENU_MOODS_NOW).toEqual(['cheeky', 'grumpy', 'rude', 'normal', 'back'])
    expect(MENU_MOODS_NOW.map((g) => MENU_TILES.find((t) => t.game === g)!.name)).toEqual(['Cheeky', 'Grumpy', 'Rude', 'Normal', 'Back'])
    expect(MENU_MOODS_NOW.slice(0, -1).every((g) => !!MENU_TILES.find((t) => t.game === g)!.path)).toBe(true)
  })
  it('c8: an app with a tile filtered out still sends the index in the phone\'s list, rings that tile, and lays out by the phone\'s count', () => {
    const g = globalThis as unknown as { window?: unknown }, had = g.window
    try {
      g.window = { HubDesk: { ready() {}, toggleMute() {}, edgeOver() {}, dotsOver() {} } } // no Countdown: Back is 5th on the face, 6th for the phone
      const onPick = vi.fn()
      const view = { ...previewMenu('?game=menu&state=games', false, true)!, cur: 5, fill: 1000 }
      const t = tiles(MenuPanel({ view, onPick, onStop: () => {} }) as V)
      expect(t).toHaveLength(5); expect(t.map((x) => x.props['data-cur'])).toEqual([undefined, undefined, undefined, undefined, ''])
      t[4].props.onClick({ stopPropagation() {} }); expect(onPick).toHaveBeenCalledWith(5)
      const wide = MenuPanel({ view: { ...previewMenu('?game=menu&state=open', false, false)!, tiles: [...MENU_GAMES_NOW, 'spa', 'water', 'cook'], top: 1 }, onPick, onStop: () => {} }) as V
      expect(all(wide, cls('desk-menu-strip'))).toHaveLength(2) // 9 in the phone's list, 8 drawn: three rows, so it scrolls as the phone does
    } finally { if (had === undefined) delete g.window; else g.window = had }
  })
  it('a tap sends the index in the whole list; the Hub tiles use the Hub app\'s icons', () => {
    const onPick = vi.fn()
    const t = tiles(raw('scrolled', true, onPick))
    t[9].props.onClick({ stopPropagation() {} }); expect(onPick).toHaveBeenCalledWith(9)
    const legacy = tiles(MenuPanel({ view: view('open', { tiles: ['spa', 'health'] }), onPick, onStop: () => {} }) as V)
    expect(find(legacy[0], (y) => y.type === 'path')!.props.d).toBe(ICON.spa)
    expect(find(legacy[1], (y) => y.type === 'path')!.props.d).toMatch(/^M12 20s-7/) // desk-only heart: the tile says Health, and the Hub app's moon read as sleep only (design-gate 11-27); the Hub app keeps its moon
  })
})
