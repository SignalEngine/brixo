import { readFileSync } from 'node:fs'
import type { VNode } from 'preact'
import { describe, expect, it } from 'vitest'
import { gameView } from '../src/desk/game'
import { TttPanel } from '../src/desk/TttPanel'
import { isTtt, pictureAlive, pictureDots, pictureHold, pictureMood, pictureOf, previewTtt, tttLineEnds, tttMood, tttText, tttView, TTT_DEMO, TTT_PREVIEWS, type TttView } from '../src/desk/ttt'

const ev = (state: string, more: Record<string, unknown> = {}) => ({ game: 'ttt', state, board: '.........', cur: -1, fill: 0, n: 0, at: 1, ...more })
const view = (state: string, more = {}) => tttView(null, ev(state, more), 1000) as TttView
const pv = (name: string) => previewTtt(`?game=ttt&state=${name}`, false)!
const rpsReady = { game: 'rps', state: 'ready', round: 1, james: 0, jarvis: 0, n: 0, at: 1 }
const rps = gameView(null, rpsReady, 5)!

describe('tttView: one noughts and crosses event is one whole picture', () => {
  it('junk leaves the picture as it is', () => {
    const prev = view('ready')
    for (const junk of [null, 'x', {}, { game: 'rps', state: 'ready' }, ev('dance'), ev('turn', { board: 'XXX' })]) expect(tttView(prev, junk, 5)).toBe(prev)
  })
  it('off is no game, and never takes a rock paper scissors picture off', () => {
    expect(tttView(view('ready'), ev('off'), 5)).toBeNull()
    expect(tttView(rps, ev('off'), 5)).toBe(rps)
  })
  it('the board is nine marks', () => { expect(view('turn', { board: 'O...X....' }).board).toEqual(['O', null, null, null, 'X', null, null, null, null]) })
  it('the cursor is only in the turn picture; a taken square never fills', () => {
    expect(view('turn', { board: 'O...X....', cur: 2, fill: 1000 })).toMatchObject({ cur: 2, fill: 1000 })
    expect(view('turn', { board: 'O...X....', cur: 4, fill: 1000 })).toMatchObject({ cur: 4, fill: 0 })
    expect(view('think', { cur: 2, fill: 1000 })).toMatchObject({ cur: -1, fill: 0 })
    expect(view('turn', { cur: 9 }).cur).toBe(-1)
    expect(view('turn', { cur: 2, fill: 99999 }).fill).toBe(0)
  })
  it('last is the square just marked', () => {
    expect(view('turn', { board: 'O...X....', cell: 0 }).last).toBe(0)
    expect(view('turn', { board: 'O...X....', cell: 1 }).last).toBe(-1)
  })
  it('move is only in the think picture', () => {
    expect(view('think', { board: '....X....', cell: 4, move: 0 }).move).toBe(0)
    expect(view('turn', { move: 0 }).move).toBe(-1)
  })
  it('a result needs a winner, and a line unless it is a draw', () => {
    const prev = view('ready')
    expect(tttView(prev, ev('result', { board: 'XXOXO.O..' }), 5)).toBe(prev)
    expect(tttView(prev, ev('result', { board: 'XXOXO.O..', winner: 'jarvis' }), 5)).toBe(prev)
    expect(view('result', { board: 'XXOXO.O..', winner: 'jarvis', line: [2, 4, 6] })).toMatchObject({ winner: 'jarvis', line: [2, 4, 6] })
    expect(view('result', { board: 'XOXXOOOXX', winner: 'draw' })).toMatchObject({ winner: 'draw', line: null })
  })
  it('a full picture, field by field', () => {
    expect(tttView(null, ev('turn', { board: 'O...X....', cur: 2, fill: 1000, cell: 0 }), 77)).toEqual(
      { game: 'ttt', state: 'turn', board: ['O', null, null, null, 'X', null, null, null, null], cur: 2, fill: 1000, last: 0, move: -1, winner: null, line: null, why: null, at: 77 })
  })
  it('cancelled keeps why', () => {
    expect(view('cancelled', { why: 'hand' }).why).toBe('hand')
    expect(view('turn', { why: 'hand' }).why).toBeNull()
  })
})

describe('pictureOf: one desk-game event, whichever game it is from', () => {
  it('a ttt event goes to tttView, an rps event to gameView', () => {
    expect(isTtt(pictureOf(null, ev('ready'), 5))).toBe(true)
    expect(pictureOf(null, rpsReady, 5)).toEqual(rps)
  })
  it('an rps off or junk never takes noughts and crosses off; an rps picture replaces it', () => {
    const t = view('ready')
    expect(pictureOf(t, { game: 'rps', state: 'off', round: 1, james: 0, jarvis: 0, n: 0, at: 1 }, 5)).toBe(t)
    expect(pictureOf(t, 'x', 5)).toBe(t)
    expect(pictureOf(t, rpsReady, 5)).not.toHaveProperty('game')
  })
})

describe('pictureAlive / pictureHold / pictureDots / pictureMood', () => {
  it('each picture stays its hold with no newer event; "Game stopped" holds 4 s; the result has no page timer', () => {
    const at = (state: string, more = {}) => tttView(null, ev(state, more), 0) as TttView
    expect(pictureAlive(at('ready'), 64_999)).toBe(true); expect(pictureAlive(at('ready'), 65_000)).toBe(false)
    expect(pictureAlive(at('think'), 2999)).toBe(true); expect(pictureAlive(at('think'), 3000)).toBe(false)
    expect(pictureAlive(at('cancelled'), 3999)).toBe(true); expect(pictureAlive(at('cancelled'), 4000)).toBe(false)
    expect(pictureAlive(at('result', { board: 'XOXXOOOXX', winner: 'draw' }), 3_600_000)).toBe(true)
    expect(pictureAlive(pv('ready'), 1e9)).toBe(true)
    expect(pictureAlive(null, 5)).toBe(false)
    expect(pictureHold(null)).toBe(Infinity); expect(pictureHold(view('think'))).toBe(3000)
  })
  it('only rock paper scissors has start dots', () => {
    expect(pictureDots(view('ready'))).toBe(0)
    expect(pictureDots(gameView(null, { game: 'rps', state: 'dots2', round: 0, james: 0, jarvis: 0, n: 2, at: 1 }, 5))).toBe(2)
  })
  it('the face: calm on his go and when Jarvis wins, surprised when he loses, curious at a draw; open eyes only', () => {
    expect(tttMood(pv('jarviswins'))).toBe('calm'); expect(tttMood(pv('youwin'))).toBe('surprised'); expect(tttMood(pv('draw'))).toBe('curious')
    expect(tttMood(view('ready'))).toBe('calm'); expect(tttMood(view('turn'))).toBe('calm')
    expect(tttMood(view('think'))).toBeUndefined(); expect(tttMood(view('cancelled'))).toBeUndefined()
    expect(pictureMood(rps)).toBeUndefined()
    for (const name of TTT_PREVIEWS) expect(['unimpressed', 'sleepy', 'dead', 'smug', 'sideeye', 'excited', 'eyeroll', 'really']).not.toContain(pictureMood(pv(name)))
  })
})

describe('tttText: the words on the panel', () => {
  it('ready', () => { expect(tttText(view('ready'))).toMatchObject({ top: 'Your go', lines: ['Point to play'], sub: "You're X" }) })
  it('his go: no cursor, a free square, a taken square; a screen reader hears where Jarvis went', () => {
    expect(tttText(view('turn', { board: 'O...X....' })).lines).toEqual(['Point to play'])
    expect(tttText(view('turn', { board: 'O...X....', cur: 2, fill: 1000 })).lines).toEqual(['Hold to place'])
    expect(tttText(view('turn', { board: 'O...X....', cur: 4 })).lines).toEqual(['Taken, move on'])
    expect(tttText(view('turn', { board: 'O...X....', cell: 0 })).say).toBe('Brixo took top left. Your go.')
  })
  it("Jarvis's go has no line under the board", () => { expect(tttText(view('think', { board: '....X....', cell: 4, move: 0 }))).toMatchObject({ top: "Brixo's go", lines: [] }) })
  it('the result says who won and how to play again', () => {
    expect(tttText(pv('youwin')).top).toBe('You win!'); expect(tttText(pv('jarviswins')).top).toBe('Brixo wins'); expect(tttText(pv('draw')).top).toBe('Draw')
    for (const name of ['youwin', 'jarviswins', 'draw']) expect(tttText(pv(name)).lines).toEqual(['Good game'])
  })
  it('a stopped game says why, when there is a why to say', () => {
    expect(tttText(view('cancelled', { why: 'hand' })).lines).toEqual(["Can't see your hand"])
    expect(tttText(view('cancelled', { why: 'idle' })).lines).toEqual(['No move for a while'])
    expect(tttText(view('cancelled', { why: 'camera' })).lines).toEqual(['My camera is off'])
    expect(tttText(view('cancelled', { why: 'tap' }))).toMatchObject({ top: 'Game stopped', lines: [] })
  })
  it('every line is at most 20 characters and every status line at most 12', () => {
    for (const v of [...TTT_PREVIEWS.map(pv), view('cancelled', { why: 'tap' })]) {
      const t = tttText(v)
      expect(t.top.length).toBeLessThanOrEqual(12)
      for (const l of [...t.lines, t.sub]) expect(l.length).toBeLessThanOrEqual(20)
    }
  })
})

describe('tttLineEnds: the win line runs a little past its end squares', () => {
  it.each([[[0, 1, 2], [0.2, 0.5, 2.8, 0.5]], [[0, 3, 6], [0.5, 0.2, 0.5, 2.8]], [[0, 4, 8], [0.2, 0.2, 2.8, 2.8]], [[2, 4, 6], [2.8, 0.2, 0.2, 2.8]]])('%j', (line, want) => {
    tttLineEnds(line).forEach((n, i) => expect(n).toBeCloseTo(want[i]))
  })
})

describe('previewTtt: ?game=ttt&state=<name> in a plain browser', () => {
  it('every state has a preview, and each stays', () => {
    expect(TTT_PREVIEWS).toEqual(['ready', 'turn', 'turntaken', 'turnnone', 'think', 'youwin', 'jarviswins', 'draw', 'cancelled', 'cancelledidle', 'cancelledcamera'])
    for (const name of TTT_PREVIEWS) expect(pv(name).sticky).toBe(true)
  })
  it('?game=ttt alone is ready; an unknown state, the other game, the app and the demo give none', () => {
    expect(previewTtt('?game=ttt', false)?.state).toBe('ready')
    expect(previewTtt('?game=ttt&state=nope', false)).toBeNull()
    expect(previewTtt('?game=rps', false)).toBeNull()
    expect(previewTtt('?game=ttt&state=ready', true)).toBeNull()
    expect(previewTtt('?game=ttt&demo=1', false)).toBeNull()
  })
  it("each preview's winning line is three equal marks on its board", () => {
    for (const v of TTT_PREVIEWS.map(pv)) if (v.line) { const m = v.line.map((c) => v.board[c]); expect(m[0]).not.toBeNull(); expect(m).toEqual([m[0], m[0], m[0]]) }
  })
})

describe('TTT_DEMO: one scripted game, as the phone sends it', () => {
  const states = TTT_DEMO.map(([, e]) => e.state)
  it('every step is a drawable event, in rising time order', () => {
    let prev: ReturnType<typeof tttView> = null, last = -1
    for (const [ms, e] of TTT_DEMO) {
      expect(ms).toBeGreaterThan(last); last = ms
      const next = tttView(prev, e, ms)
      if (e.state === 'off') expect(next).toBeNull(); else { expect(next).not.toBeNull(); expect(next).not.toBe(prev) }
      prev = next
    }
  })
  it('it opens ready, turn, think, turn; he wins once on the diagonal; the result holds 6 s, then off', () => {
    expect(states.slice(0, 4)).toEqual(['ready', 'turn', 'think', 'turn'])
    const results = TTT_DEMO.filter(([, e]) => e.state === 'result')
    expect(results).toHaveLength(1)
    expect(results[0][1]).toMatchObject({ winner: 'james', line: [2, 4, 6] })
    expect(states.slice(-2)).toEqual(['result', 'off'])
    expect(TTT_DEMO.at(-1)![0] - TTT_DEMO.at(-2)![0]).toBe(6000)
  })
  it('every think is 600 ms before the next turn', () => {
    TTT_DEMO.forEach(([ms, e], i) => { if (e.state === 'think') { expect(TTT_DEMO[i + 1][1].state).toBe('turn'); expect(TTT_DEMO[i + 1][0] - ms).toBe(600) } })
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
const panel = (name: string, onCell = (_: number) => {}, onMenu = () => {}) => TttPanel({ view: pv(name), onCell, onMenu }) as V
const cells = (p: V) => all(p, cls('desk-ttt-cell'))

describe('TttPanel: the board in the card\'s place', () => {
  it.each(TTT_PREVIEWS)('%s: a div, not a button, with its state, nine square buttons and Menu', (name) => {
    const p = panel(name)
    expect(p.type).toBe('div'); expect(p.props.class).toBe('desk-game desk-ttt'); expect(p.props['data-state']).toBe(pv(name).state)
    expect(cells(p)).toHaveLength(9)
    for (const c of cells(p)) expect(c.type).toBe('button')
    const stops = all(p, cls('desk-ttt-stop'))
    expect(stops).toHaveLength(1); expect(text(stops[0])).toBe('Menu'); expect(stops[0].props['aria-label']).toBe('Open the menu')
    const sr = all(p, cls('sr'))
    expect(sr).toHaveLength(1); expect(sr[0].props['aria-live']).toBe('polite')
    for (const b of all(p, (x) => x.type === 'button')) expect(find(b.props.children, (x) => x.type === 'button')).toBeNull()
  })
  it('the marks: X and O by symbol, labelled for a screen reader', () => {
    const c = cells(panel('turn'))
    expect(c[0].props['data-mark']).toBe('o'); expect(find(c[0], (x) => x.type === 'use')!.props.href).toBe('#desk-s-o'); expect(c[0].props['aria-label']).toBe('top left: O')
    expect(find(c[4], (x) => x.type === 'use')!.props.href).toBe('#desk-s-x'); expect(c[4].props['aria-label']).toBe('the middle: X')
    expect(c[1].props['data-mark']).toBeUndefined(); expect(find(c[1], (x) => x.type === 'use')).toBeNull(); expect(c[1].props['aria-label']).toBe('top middle: empty')
  })
  it('the cursor ring is on his square and fills only on a free one', () => {
    const ringed = (name: string) => cells(panel(name)).map((c, i) => (find(c, cls('desk-ttt-ring')) ? i : -1)).filter((i) => i >= 0)
    const turn = cells(panel('turn'))
    expect(ringed('turn')).toEqual([2]); expect(find(turn[2], cls('desk-ttt-ring'))!.props.style).toBe('--fill:1000ms'); expect(turn[2].props['data-fill']).toBe('')
    expect(ringed('turntaken')).toEqual([4]); expect(cells(panel('turntaken'))[4].props['data-fill']).toBeUndefined()
    expect(ringed('turnnone')).toEqual([]); expect(ringed('think')).toEqual([])
  })
  it('a mark that just landed pops', () => { expect(cells(panel('turnnone')).map((c) => c.props['data-new'])).toEqual(['', ...Array(8).fill(undefined)]) })
  it('the win line is drawn through the three squares in the winner\'s colour; a draw has none', () => {
    const p = panel('jarviswins'), line = find(p, cls('desk-ttt-line'))!
    expect(line.props['data-who']).toBe('jarvis')
    const l = find(line, (x) => x.type === 'line')!
    expect(l.props.x1).toBeCloseTo(2.8); expect(l.props.y2).toBeCloseTo(2.8)
    expect(cells(p).map((c, i) => (c.props['data-win'] === '' ? i : -1)).filter((i) => i >= 0)).toEqual([2, 4, 6])
    expect(p.props['data-win']).toBe('')
    expect(find(panel('draw'), cls('desk-ttt-line'))).toBeNull(); expect(panel('draw').props['data-win']).toBeUndefined()
  })
  it('the words: status on top, what to do under the board', () => {
    const words = (name: string) => { const p = panel(name); return { top: text(find(p, cls('desk-ttt-top'))), lines: all(p, cls('desk-game-line')).map(text), sub: text(find(p, cls('desk-game-sub'))) } }
    expect(words('ready')).toEqual({ top: 'Your go', lines: ['Point to play'], sub: "You're X" })
    expect(words('youwin')).toMatchObject({ top: 'You win!', lines: ['Good game'] })
    expect(words('cancelled')).toMatchObject({ top: 'Game stopped', lines: ["Can't see your hand"] })
  })
  it('a tap on a square goes to onCell with its number; Menu goes to onMenu; neither reaches the face', () => {
    const got: number[] = []; let stops = 0, stopped = 0
    const p = panel('turn', (i) => { got.push(i) }, () => { stops++ })
    cells(p)[5].props.onClick({ stopPropagation: () => { stopped++ } })
    expect(got).toEqual([5]); expect(stopped).toBe(1)
    find(p, cls('desk-ttt-stop'))!.props.onClick({ stopPropagation: () => { stopped++ } })
    expect(stops).toBe(1); expect(stopped).toBe(2)
  })
  it('the X and O symbols are in the page', () => {
    const src = readFileSync(new URL('../src/desk/DeskScreen.tsx', import.meta.url), 'utf8')
    expect(src).toContain('id="desk-s-x"'); expect(src).toContain('id="desk-s-o"')
  })
})
