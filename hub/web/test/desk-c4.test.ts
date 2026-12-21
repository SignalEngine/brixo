import type { VNode } from 'preact'
import { describe, expect, it } from 'vitest'
import { C4Panel } from '../src/desk/C4Panel'
import { c4Left, c4LineEnds, c4Mood, c4Text, c4Ticks, c4View, C4_DEMO, C4_LOW_MS, C4_PREVIEWS, isC4, previewC4, sceneAlive, sceneDots, sceneHold, sceneMood, sceneOf, type C4View, type Disc } from '../src/desk/c4'
import { gameView } from '../src/desk/game'
import { isTtt, tttView } from '../src/desk/ttt'
import { isMenu, menuView } from '../src/desk/menu'

const B0 = '.'.repeat(42)
const put = (cells: Record<number, 'X' | 'O'>) => [...B0].map((c, i) => cells[i] ?? c).join('')
const ev = (state: string, more: Record<string, unknown> = {}) => ({ game: 'c4', state, board: B0, cur: -1, fill: 0, n: 0, g: 1, left: 300000, at: 1, ...more })
const view = (state: string, more = {}) => c4View(null, ev(state, more), 1000) as C4View
const pv = (name: string) => previewC4(`?game=c4&state=${name}`, false)!
const rpsReady = { game: 'rps', state: 'ready', round: 1, james: 0, jarvis: 0, n: 0, at: 1 }
const tttReady = { game: 'ttt', state: 'ready', board: '.........', cur: -1, fill: 0, n: 0, at: 1 }
const rps = gameView(null, rpsReady, 5)!
const ttt = tttView(null, tttReady, 5)!
const WIN = { winner: 'james', line: [38, 39, 40, 41] }
// no disc above an empty cell in its column
const gravity = (b: (Disc | string)[]) => [0, 1, 2, 3, 4, 5, 6].every((c) => [0, 1, 2, 3, 4].every((r) => { const up = b[r * 7 + c], down = b[(r + 1) * 7 + c]; return !up || up === '.' || (!!down && down !== '.') }))

describe('c4View: one picture from one event', () => {
  it('junk leaves the picture as it is', () => {
    const prev = view('ready')
    for (const e of [null, 'x', {}, { game: 'ttt', state: 'ready' }, ev('dance'), ev('turn', { board: 'XXX' }), ev('turn', { board: '.........' })]) expect(c4View(prev, e, 5)).toBe(prev)
  })
  it('off is no game, and never takes another game\'s picture off', () => {
    expect(c4View(view('ready'), ev('off'), 5)).toBeNull()
    expect(c4View(rps, ev('off'), 5)).toBe(rps)
    expect(c4View(ttt, ev('off'), 5)).toBe(ttt)
  })
  it('the board is 42 discs, row 0 at the top', () => {
    const b = view('turn', { board: put({ 38: 'X', 31: 'O' }) }).board
    expect(b).toHaveLength(42); expect(b[38]).toBe('X'); expect(b[31]).toBe('O'); expect(b.filter((d) => d === null)).toHaveLength(40)
  })
  it('the cursor is only in the turn picture; a full column never fills', () => {
    expect(view('turn', { cur: 5, fill: 1000 })).toMatchObject({ cur: 5, fill: 1000 })
    expect(view('turn', { board: put({ 3: 'O' }), cur: 3, fill: 1000 })).toMatchObject({ cur: 3, fill: 0 })
    expect(view('think', { cur: 5, fill: 1000 })).toMatchObject({ cur: -1, fill: 0 })
    expect(view('turn', { cur: 7 }).cur).toBe(-1)
    expect(view('turn', { cur: 5, fill: 99999 }).fill).toBe(0)
  })
  it('last is the top disc of the column just played', () => {
    const board = put({ 38: 'X', 31: 'O' })
    expect(view('turn', { board, col: 3 }).last).toBe(31)
    expect(view('turn', { board, col: 4 }).last).toBe(-1)
    expect(view('turn', { board }).last).toBe(-1)
  })
  it('move is only in the think picture', () => {
    expect(view('think', { move: 4 }).move).toBe(4)
    expect(view('turn', { move: 4 }).move).toBe(-1)
  })
  it('a result needs a winner, and a line of four unless it is a draw', () => {
    const prev = view('ready')
    expect(c4View(prev, ev('result'), 5)).toBe(prev)
    expect(c4View(prev, ev('result', { winner: 'james' }), 5)).toBe(prev)
    expect(c4View(prev, ev('result', { winner: 'james', line: [38, 39, 40] }), 5)).toBe(prev)
    expect(view('result', WIN)).toMatchObject({ winner: 'james', line: [38, 39, 40, 41] })
    expect(view('result', { winner: 'draw' })).toMatchObject({ winner: 'draw', line: null })
  })
  it('the time left comes with the picture; over has none', () => {
    expect(view('turn', { left: 123456 }).left).toBe(123456)
    expect(view('turn', { left: -5 }).left).toBe(0)
    expect(view('turn', { left: 999999 }).left).toBe(0)
    expect(view('over', { left: 5000 }).left).toBe(0)
  })
  it('g is the game of the break', () => {
    expect(view('ready', { g: 2 }).g).toBe(2)
    expect(view('ready', { g: undefined }).g).toBe(1)
    expect(view('ready', { g: 0 }).g).toBe(1)
  })
  it('a full picture, field by field', () => {
    const board = put({ 38: 'X', 31: 'O' })
    expect(c4View(null, ev('turn', { board, cur: 5, fill: 1000, col: 3, left: 280000 }), 77)).toEqual({ game: 'c4', state: 'turn', board: [...board].map((c) => (c === '.' ? null : c)), cur: 5, fill: 1000,
      last: 31, move: -1, winner: null, line: null, why: null, g: 1, left: 280000, lock: 0, warn: false, at: 77 })
  })
  it('lock is the seconds before a next game, in a result picture only: 0 to 3', () => {
    expect(view('result', { ...WIN, lock: 3 }).lock).toBe(3)
    expect(view('result', { ...WIN, lock: 0 }).lock).toBe(0)
    expect(view('result', WIN).lock).toBe(0)
    expect(view('result', { ...WIN, lock: 4 }).lock).toBe(0)
    expect(view('result', { ...WIN, lock: 1.5 }).lock).toBe(0)
    expect(view('turn', { lock: 3 }).lock).toBe(0)
  })
  it('warn is only in a turn picture, and only when true', () => {
    expect(view('turn', { warn: true }).warn).toBe(true)
    expect(view('turn').warn).toBe(false)
    expect(view('turn', { warn: 1 }).warn).toBe(false)
    expect(view('think', { warn: true }).warn).toBe(false)
  })
  it('cancelled keeps why', () => {
    expect(view('cancelled', { why: 'hand' }).why).toBe('hand')
    expect(view('turn', { why: 'hand' }).why).toBeNull()
  })
})

describe('sceneOf: one desk-game event, whichever game it is from', () => {
  it('a c4 event goes to c4View, any other to pictureOf', () => {
    expect(isC4(sceneOf(null, ev('ready'), 5))).toBe(true)
    expect(sceneOf(null, rpsReady, 5)).toEqual(rps)
    expect(isTtt(sceneOf(null, tttReady, 5) as never)).toBe(true)
  })
  it('another game\'s off or junk never takes connect 4 off; its picture replaces it', () => {
    const c = view('ready')
    expect(sceneOf(c, { ...rpsReady, state: 'off' }, 5)).toBe(c)
    expect(sceneOf(c, { ...tttReady, state: 'off' }, 5)).toBe(c)
    expect(sceneOf(c, 'x', 5)).toBe(c)
    const n = sceneOf(c, rpsReady, 5)
    expect(n).not.toBe(c); expect(n).not.toBeNull(); expect(n).not.toHaveProperty('game')
  })
  it('the menu: its picture replaces a game\'s, a game\'s picture replaces it, another game\'s off leaves it', () => {
    const m = menuView(null, { game: 'menu', state: 'open', cur: -1, fill: 0, tall: true, at: 1 }, 5)!
    expect(isMenu(sceneOf(rps, { game: 'menu', state: 'open', cur: -1, fill: 0, tall: true, at: 1 }, 5))).toBe(true)
    expect(isC4(sceneOf(m, ev('ready'), 5))).toBe(true); expect(sceneOf(m, rpsReady, 5)).toEqual(rps); expect(isTtt(sceneOf(m, tttReady, 5) as never)).toBe(true)
    expect(sceneOf(m, { ...rpsReady, state: 'off' }, 5)).toBe(m); expect(sceneOf(m, { ...tttReady, state: 'off' }, 5)).toBe(m); expect(sceneOf(m, ev('off'), 5)).toBe(m)
    expect(sceneOf(m, { game: 'menu', state: 'off', at: 1 }, 5)).toBeNull()
    expect(sceneAlive(m, 5 + 64_999)).toBe(true); expect(sceneAlive(m, 5 + 65_000)).toBe(false); expect(sceneHold(m)).toBe(65_000); expect(sceneDots(m)).toBe(0); expect(sceneMood(m)).toBe('curious')
  })
  it('a c4 off does not take a ttt picture off', () => { expect(sceneOf(ttt, ev('off'), 5)).toBe(ttt) })
})

describe('sceneAlive / sceneHold / sceneDots / sceneMood / c4Left / c4Ticks', () => {
  const at0 = (state: string, more = {}) => c4View(null, ev(state, more), 0) as C4View
  it.each([['ready', 65_000], ['turn', 65_000], ['think', 3000], ['result', 35_000], ['over', 4000], ['cancelled', 4000]] as const)('%s stays %i ms with no newer event', (state, ms) => {
    const v = at0(state, state === 'result' ? WIN : {})
    expect(sceneAlive(v, ms - 1)).toBe(true); expect(sceneAlive(v, ms)).toBe(false)
  })
  it('a preview stays; no picture is not alive; the holds', () => {
    expect(sceneAlive(pv('turn'), 1e9)).toBe(true); expect(sceneAlive(null, 0)).toBe(false)
    expect(sceneHold(null)).toBe(Infinity); expect(sceneHold(view('think'))).toBe(3000); expect(sceneHold(rps)).toBe(25_000)
  })
  it('connect 4 has no start dots of its own', () => {
    expect(sceneDots(view('ready'))).toBe(0)
    expect(sceneDots(gameView(null, { game: 'rps', state: 'dots2', round: 0, james: 0, jarvis: 0, n: 2, at: 1 }, 5))).toBe(2)
  })
  it('the moods: open eyes only', () => {
    expect(c4Mood(view('result', { winner: 'jarvis', line: [14, 21, 28, 35] }))).toBe('calm')
    expect(c4Mood(view('result', WIN))).toBe('surprised')
    expect(c4Mood(view('result', { winner: 'draw' }))).toBe('curious')
    for (const s of ['ready', 'turn', 'over']) expect(c4Mood(view(s))).toBe('calm')
    for (const s of ['think', 'cancelled']) expect(c4Mood(view(s))).toBeUndefined()
    expect(sceneMood(rps)).toBeUndefined(); expect(sceneMood(view('ready'))).toBe('calm')
    for (const n of C4_PREVIEWS) expect(['unimpressed', 'sleepy', 'dead', 'smug', 'sideeye', 'excited', 'eyeroll', 'really']).not.toContain(c4Mood(pv(n)))
  })
  it('c4Left: the time left now; a preview stands still', () => {
    const v = view('turn', { left: 300000 }) // made at 1000
    expect(c4Left(v, 1000)).toBe(300000); expect(c4Left(v, 61_000)).toBe(240000); expect(c4Left(v, 400_000)).toBe(0)
    expect(c4Left(pv('low'), 1e9)).toBe(25000)
  })
  it('c4Ticks: only while a live connect 4 board shows', () => {
    expect(c4Ticks(view('turn'), 2000)).toBe(true); expect(c4Ticks(view('over'), 2000)).toBe(false)
    expect(c4Ticks(rps, 6)).toBe(false); expect(c4Ticks(null, 0)).toBe(false); expect(c4Ticks(view('turn'), 70_000)).toBe(false)
  })
})

describe('c4Text: the panel\'s words', () => {
  it('ready', () => {
    expect(c4Text(view('ready')).lines).toEqual(['5 min break', 'Point to play'])
    expect(c4Text(view('ready', { g: 2 })).lines).toEqual(['New game', 'Point to play'])
  })
  it('his go', () => {
    expect(c4Text(view('turn')).lines).toEqual(['Your go', 'Point to play'])
    expect(c4Text(view('turn', { cur: 5, fill: 1000 })).lines).toEqual(['Your go', 'Hold to drop'])
    expect(c4Text(view('turn', { board: put({ 3: 'O' }), cur: 3 })).lines).toEqual(['Your go', 'Full, move on'])
    expect(c4Text(view('turn', { board: put({ 38: 'O' }), col: 3 })).say).toBe('Brixo played column 4. Your go.')
  })
  it('his go, 5 s before a stop: "Still there?" is the status', () => {
    expect(c4Text(view('turn', { warn: true })).lines).toEqual(['Still there?', 'Point to play'])
    expect(c4Text(view('turn', { warn: true, cur: 5, fill: 1000 })).lines).toEqual(['Still there?', 'Hold to drop'])
  })
  it('Jarvis\'s go', () => { expect(c4Text(view('think')).lines).toEqual(['My go']) })
  it('a result', () => {
    expect(c4Text(view('result', WIN)).lines).toEqual(['You win!', 'Play again? Point'])
    expect(c4Text(view('result', { winner: 'jarvis', line: [14, 21, 28, 35] })).lines).toEqual(['Brixo wins', 'Play again? Point'])
    expect(c4Text(view('result', { winner: 'draw' })).lines).toEqual(['Draw', 'Play again? Point'])
  })
  it('a result while it is locked counts down; the words for a screen reader stay the same', () => {
    expect(c4Text(view('result', { ...WIN, lock: 3 })).lines).toEqual(['You win!', 'Play again in 3'])
    expect(c4Text(view('result', { ...WIN, lock: 2 })).lines).toEqual(['You win!', 'Play again in 2'])
    expect(c4Text(view('result', { winner: 'draw', lock: 1 })).lines).toEqual(['Draw', 'Play again in 1'])
    expect(c4Text(view('result', { ...WIN, lock: 0 })).lines).toEqual(['You win!', 'Play again? Point'])
    expect(c4Text(view('result', { ...WIN, lock: 3 })).say).toBe(c4Text(view('result', WIN)).say)
  })
  it('over', () => { expect(c4Text(view('over'))).toMatchObject({ lines: [], big: 'Back to work' }) })
  it('cancelled', () => {
    expect(c4Text(view('cancelled', { why: 'hand' })).lines).toEqual(['Game stopped', "Can't see your hand"])
    expect(c4Text(view('cancelled', { why: 'idle' })).lines).toEqual(['Game stopped', 'No move for a while'])
    expect(c4Text(view('cancelled', { why: 'camera' })).lines).toEqual(['Game stopped', 'My camera is off'])
    expect(c4Text(view('cancelled', { why: 'tap' })).lines).toEqual(['Game stopped'])
  })
  it('every line is at most 20 characters, at most two lines, and the big line at most 12', () => {
    for (const v of [...C4_PREVIEWS.map(pv), view('cancelled', { why: 'tap' }), view('ready', { g: 2 }), view('turn', { warn: true }), view('result', { winner: 'jarvis', line: [14, 21, 28, 35], lock: 3 })]) {
      const t = c4Text(v)
      expect(t.lines.length).toBeLessThanOrEqual(2); expect(t.big.length).toBeLessThanOrEqual(12)
      for (const l of t.lines) expect(l.length, l).toBeLessThanOrEqual(20)
    }
  })
})

describe('c4LineEnds: the win bar in the board\'s 7 x 7 box', () => {
  it.each([[[38, 39, 40, 41], [3.5, 6.5, 6.5, 6.5]], [[16, 23, 30, 37], [2.5, 3.5, 2.5, 6.5]], [[3, 11, 19, 27], [3.5, 1.5, 6.5, 4.5]], [[6, 12, 18, 24], [6.5, 1.5, 3.5, 4.5]]])('%j', (line, ends) => {
    c4LineEnds(line).forEach((n, i) => expect(n).toBeCloseTo(ends[i]))
  })
})

describe('previewC4: ?game=c4&state=<name> in a plain browser', () => {
  it('the states, each sticky', () => {
    expect(C4_PREVIEWS).toEqual(['ready', 'turn', 'turnfull', 'turnnone', 'think', 'youwin', 'jarviswins', 'draw', 'low', 'over', 'cancelled', 'cancelledidle', 'cancelledcamera'])
    for (const n of C4_PREVIEWS) expect(pv(n).sticky).toBe(true)
  })
  it('?game=c4 alone is ready; an unknown state, another game, the app and the demo give none', () => {
    expect(previewC4('?game=c4', false)?.state).toBe('ready')
    expect(previewC4('?game=c4&state=nope', false)).toBeNull(); expect(previewC4('?game=ttt', false)).toBeNull()
    expect(previewC4('?game=c4&state=turn', true)).toBeNull(); expect(previewC4('?game=c4&demo=1', false)).toBeNull()
  })
  it('every board is a real board', () => {
    for (const n of C4_PREVIEWS) {
      const v = pv(n)
      expect(gravity(v.board), n).toBe(true)
      if (v.line) { expect(v.line).toHaveLength(4); expect(v.board[v.line[0]]).not.toBeNull(); expect(new Set(v.line.map((c) => v.board[c])).size, n).toBe(1) }
    }
    expect(pv('draw').board).not.toContain(null)
    expect([0, 1, 2, 3, 4, 5].every((r) => pv('turnfull').board[r * 7 + 3])).toBe(true)
    expect(pv('low').left).toBeLessThanOrEqual(C4_LOW_MS)
  })
})

describe('C4_DEMO: one scripted game, as the phone sends it', () => {
  const states = C4_DEMO.map(([, e]) => e.state)
  it('every step is a drawable event, in rising time order, on a real board', () => {
    let last = -1, prev: ReturnType<typeof c4View> = null
    for (const [ms, e] of C4_DEMO) {
      expect(ms).toBeGreaterThan(last); last = ms
      expect(gravity([...(e.board as string)])).toBe(true)
      const next = c4View(prev, e, ms)
      if (e.state === 'off') expect(next).toBeNull(); else { expect(next).not.toBeNull(); expect(next).not.toBe(prev) }
      prev = next
    }
  })
  it('ready, his go, Jarvis\'s go; one result: he wins along the bottom', () => {
    expect(states.slice(0, 4)).toEqual(['ready', 'turn', 'think', 'turn'])
    const results = C4_DEMO.filter(([, e]) => e.state === 'result')
    expect(results).toHaveLength(4)
    for (const [, e] of results) {
      expect(e).toMatchObject({ winner: 'james', line: [38, 39, 40, 41] })
      for (const c of [38, 39, 40, 41]) expect((e.board as string)[c]).toBe('X')
    }
  })
  it('the ready picture has its 2 s: no turn picture before then', () => {
    expect(C4_DEMO[0]).toMatchObject([0, { state: 'ready' }])
    expect(C4_DEMO[1][0]).toBe(2000)
  })
  it('the result goes out again each second with lock 3, 2, 1, 0; only the first says how his disc was placed', () => {
    const results = C4_DEMO.filter(([, e]) => e.state === 'result')
    expect(results.map(([, e]) => e.lock)).toEqual([3, 2, 1, 0])
    expect(results.map(([ms]) => ms - results[0][0])).toEqual([0, 1000, 2000, 3000])
    expect(results.map(([, e]) => e.via)).toEqual(['point', undefined, undefined, undefined])
  })
  it('it ends result, Back to work, off: 4 s apart', () => {
    expect(states.slice(-3)).toEqual(['result', 'over', 'off'])
    const first = C4_DEMO.find(([, e]) => e.state === 'result')![0]
    expect(C4_DEMO.at(-1)![0] - C4_DEMO.at(-2)![0]).toBe(4000); expect(C4_DEMO.at(-2)![0] - first).toBe(4000)
  })
  it('every think is 600 ms before the next turn', () => {
    C4_DEMO.forEach(([ms, e], i) => { if (e.state === 'think') { expect(C4_DEMO[i + 1][1].state).toBe('turn'); expect(C4_DEMO[i + 1][0] - ms).toBe(600) } })
  })
  it('36 s of the break are left at the start and none at Back to work', () => {
    expect(C4_DEMO[0][1].left).toBe(36000)
    expect(C4_DEMO.find(([, e]) => e.state === 'over')![1].left).toBe(0)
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
const panel = (name: string, onCol = (_: number) => {}, onMenu = () => {}, now = 0) => C4Panel({ view: pv(name), now, onCol, onMenu }) as V
const colsOf = (p: V) => all(p, cls('desk-c4-col'))
const cellsOf = (col: V) => all(col, cls('desk-c4-cell'))
const lines = (p: V) => all(p, cls('desk-game-line')).map(text)
const timer = (p: V) => find(p, cls('desk-c4-timer'))!

describe('C4Panel: the board in the card\'s place', () => {
  it.each(C4_PREVIEWS.filter((n) => n !== 'over'))('%s: a div with its state, seven column buttons of six cells, the clock and Menu', (name) => {
    const p = panel(name)
    expect(p.type).toBe('div'); expect(p.props.class).toBe('desk-game desk-c4'); expect(p.props['data-state']).toBe(pv(name).state)
    expect(colsOf(p)).toHaveLength(7)
    for (const c of colsOf(p)) { expect(c.type).toBe('button'); expect(cellsOf(c)).toHaveLength(6); expect(all(c, cls('desk-c4-slot'))).toHaveLength(1) }
    const stops = all(p, cls('desk-ttt-stop'))
    expect(stops).toHaveLength(1); expect(text(stops[0])).toBe('Menu'); expect(stops[0].props['aria-label']).toBe('Open the menu')
    expect(all(p, cls('desk-c4-timer'))).toHaveLength(1)
    const sr = all(p, cls('sr'))
    expect(sr).toHaveLength(1); expect(sr[0].props['aria-live']).toBe('polite')
    for (const b of all(p, (x) => x.type === 'button')) expect(find(b.props.children, (x) => x.type === 'button')).toBeNull()
  })
  it('the discs: X and O by data-disc; columns are labelled for a screen reader', () => {
    const c = colsOf(panel('turn'))
    expect(cellsOf(c[3]).map((x) => x.props['data-disc'])).toEqual([undefined, undefined, undefined, undefined, 'o', 'x'])
    expect(c[3].props['aria-label']).toBe('Column 4: 2 of 6'); expect(c[0].props['aria-label']).toBe('Column 1: 0 of 6')
    expect(colsOf(panel('turnfull'))[3].props['aria-label']).toBe('Column 4: full')
  })
  it('the cursor ring is above his column and fills only when the column has room', () => {
    const ringCols = (p: V) => colsOf(p).map((c, i) => (find(c, cls('desk-c4-ring')) ? i : -1)).filter((i) => i >= 0)
    const t = panel('turn')
    expect(ringCols(t)).toEqual([5]); expect(find(t, cls('desk-c4-ring'))!.props.style).toBe('--fill:1000ms')
    expect(colsOf(t)[5].props['data-cur']).toBe(''); expect(colsOf(t)[5].props['data-fill']).toBe('')
    const f = panel('turnfull')
    expect(ringCols(f)).toEqual([3]); expect(colsOf(f)[3].props['data-cur']).toBe(''); expect(colsOf(f)[3].props['data-fill']).toBeUndefined()
    for (const n of ['turnnone', 'think']) { expect(ringCols(panel(n))).toEqual([]); expect(colsOf(panel(n)).every((c) => c.props['data-cur'] === undefined)).toBe(true) }
  })
  it('a disc that just dropped falls its rows', () => {
    const fresh = (p: V) => colsOf(p).flatMap((c, ci) => cellsOf(c).map((x, r) => ({ ci, r, x })).filter(({ x }) => x.props['data-new'] === '')).map(({ ci, r, x }) => [ci, r, x.props.style])
    expect(fresh(panel('turnnone'))).toEqual([[2, 5, '--fall:6']])
    expect(fresh(panel('jarviswins'))).toEqual([[2, 2, '--fall:3']])
  })
  it('the win bar joins the four discs in the winner\'s colour; a draw has none', () => {
    const y = panel('youwin'), bar = find(y, cls('desk-c4-line'))!
    expect(bar.props['data-who']).toBe('james')
    const l = find(bar, (x) => x.type === 'line')!
    expect(l.props.x1).toBeCloseTo(3.5); expect(l.props.y1).toBeCloseTo(6.5); expect(l.props.x2).toBeCloseTo(6.5)
    expect(colsOf(y).flatMap((c, ci) => cellsOf(c).map((x, r) => (x.props['data-win'] === '' ? [ci, r] : null)).filter(Boolean))).toEqual([[3, 5], [4, 5], [5, 5], [6, 5]])
    expect(y.props['data-win']).toBe('')
    expect(find(panel('jarviswins'), cls('desk-c4-line'))!.props['data-who']).toBe('jarvis')
    const d = panel('draw')
    expect(find(d, cls('desk-c4-line'))).toBeNull(); expect(d.props['data-win']).toBeUndefined()
  })
  it('the clock: m:ss, standing still in a preview, teal in the last 30 s', () => {
    expect(text(timer(panel('turn')))).toBe('4:32'); expect(timer(panel('turn')).props['data-low']).toBeUndefined()
    expect(text(timer(panel('low')))).toBe('0:25'); expect(timer(panel('low')).props['data-low']).toBe('')
    expect(text(timer(panel('ready')))).toBe('5:00')
    const live = c4View(null, ev('turn', { left: 300000 }), 1000) as C4View
    const at = (now: number) => timer(C4Panel({ view: live, now, onCol: () => {}, onMenu: () => {} }) as V)
    expect(text(at(61_000))).toBe('4:00')
    expect(text(at(271_500))).toBe('0:30'); expect(at(271_500).props['data-low']).toBe('')
    expect(text(at(400_000))).toBe('0:00')
  })
  it('the words: the status, then what to do', () => {
    expect(lines(panel('ready'))).toEqual(['5 min break', 'Point to play'])
    expect(lines(panel('turn'))).toEqual(['Your go', 'Hold to drop'])
    expect(lines(panel('youwin'))).toEqual(['You win!', 'Play again? Point'])
    expect(lines(panel('think'))).toEqual(['My go'])
    expect(lines(panel('cancelled'))).toEqual(['Game stopped', "Can't see your hand"])
  })
  it('"Back to work" is the whole panel: no board, no clock, only Menu', () => {
    const p = panel('over')
    expect(p.type).toBe('div'); expect(p.props.class).toBe('desk-game desk-c4'); expect(p.props['data-state']).toBe('over')
    expect(text(find(p, cls('desk-c4-over')))).toBe('Back to work')
    expect(colsOf(p)).toHaveLength(0); expect(all(p, cls('desk-c4-timer'))).toHaveLength(0); expect(all(p, (x) => x.type === 'button')).toHaveLength(1)
    expect(all(p, cls('sr'))).toHaveLength(1)
  })
  it('a tap on a column goes to onCol with its number; Menu goes to onMenu; neither reaches the face', () => {
    const got: number[] = []; let stops = 0, stopped = 0
    const p = panel('turn', (c) => { got.push(c) }, () => { stops++ })
    colsOf(p)[4].props.onClick({ stopPropagation: () => { stopped++ } })
    expect(got).toEqual([4]); expect(stopped).toBe(1)
    find(p, cls('desk-ttt-stop'))!.props.onClick({ stopPropagation: () => { stopped++ } })
    expect(stops).toBe(1); expect(stopped).toBe(2)
  })
})
