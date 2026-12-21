import { describe, expect, it } from 'vitest'
import { DEMO, GAME_HOLD_MS, GAME_PREVIEWS, gameAlive, gameMood, gameText, gameView, lineMoment, matchText, previewGame, startDots, withLine, type GameView } from '../src/desk/game'
import { GAME_LINES } from '../src/desk/gameLines'

const ev = (state: string, more: Record<string, unknown> = {}) => ({ game: 'rps', state, round: 1, james: 0, jarvis: 0, n: 0, at: 1, ...more })
const view = (state: string, more: Record<string, unknown> = {}) => gameView(null, ev(state, more), 1000)!
const pv = (name: string) => previewGame(`?game=rps&state=${name}`, false)!

describe('gameView', () => {
  const prev = view('ready')
  it('junk leaves the picture as it is', () => {
    for (const junk of [null, 'x', {}, { game: 'northwind', state: 'ready' }, { game: 'rps', state: 'dance' }]) expect(gameView(prev, junk, 5)).toBe(prev)
  })
  it('off is no game', () => { expect(gameView(prev, ev('off', { why: 'done' }), 5)).toBeNull() })
  it('the pick is never in the picture before reveal: not at the 3rd pump, not at shoot', () => {
    expect(view('count', { n: 3, pick: 'scissors' }).pick).toBeNull()
    expect(view('shoot', { pick: 'scissors' }).pick).toBeNull()
    expect(view('again', { n: 1, pick: 'scissors' }).pick).toBeNull()
    expect(view('reveal', { pick: 'scissors', his: 'rock', winner: 'james', james: 1 }).pick).toBe('scissors')
  })
  it('low: the fist or the throw was below the picture, on the ready and again pictures only; every view starts with no line', () => {
    expect(view('ready', { low: true }).low).toBe(true)
    expect(view('again', { n: 1, low: true }).low).toBe(true)
    expect(view('count', { n: 1, low: true }).low).toBe(false)
    expect(view('ready', { low: 'yes' }).low).toBe(false)
    for (const s of ['ready', 'count', 'shoot', 'again']) expect(view(s, { n: 1 }).line).toBeNull()
  })
  it('count 0 is the ready picture; a bad n is 0', () => {
    expect(view('count', { n: 0 }).state).toBe('ready')
    expect(view('count', { n: 9 }).state).toBe('ready')
    expect(view('count', { n: 2 })).toMatchObject({ state: 'count', n: 2 })
  })
  it('a reveal without both hands or a winner, and a match without a winner, cannot be drawn', () => {
    expect(gameView(prev, ev('reveal', { pick: 'rock', winner: 'draw' }), 5)).toBe(prev)
    expect(gameView(prev, ev('reveal', { his: 'rock', winner: 'draw' }), 5)).toBe(prev)
    expect(gameView(prev, ev('reveal', { his: 'rock', pick: 'rock' }), 5)).toBe(prev)
    expect(gameView(prev, ev('match', { winner: 'draw' }), 5)).toBe(prev)
  })
  it('a full reveal gives every field; bad numbers are made safe', () => {
    expect(gameView(null, ev('reveal', { round: 2, james: 1, jarvis: 1, pick: 'rock', his: 'paper', winner: 'james' }), 77))
      .toEqual({ state: 'reveal', n: 0, round: 2, james: 1, jarvis: 1, pick: 'rock', his: 'paper', winner: 'james', why: null, voice: false, low: false, line: null, at: 77 })
    expect(view('ready', { round: 0, james: 7 })).toMatchObject({ round: 1, james: 0 })
  })
  it('cancelled keeps why; other states do not', () => {
    expect(view('cancelled', { why: 'hand' }).why).toBe('hand')
    expect(view('ready', { why: 'hand' }).why).toBeNull()
  })
  it('a voice start is known from the ready event', () => {
    expect(view('ready', { by: 'voice' }).voice).toBe(true)
    expect(view('ready', { by: 'menu' }).voice).toBe(true)
    expect(view('ready', { by: 'pumps' }).voice).toBe(false)
    expect(view('ready').voice).toBe(false)
  })
  it('again carries the misses in a row; the start dots carry 1 or 2', () => {
    expect(view('again', { n: 2 }).n).toBe(2)
    expect(view('dots1', { round: 0, n: 1 })).toMatchObject({ state: 'dots1', n: 1 })
    expect(startDots(view('dots2', { round: 0, n: 2 }))).toBe(2)
    expect(startDots(view('ready'))).toBe(0)
    expect(startDots(null)).toBe(0)
  })
})

describe('gameAlive', () => {
  const at = (state: string, more = {}) => gameView(null, ev(state, more), 0)
  it('each picture has a hold; the match picture has none (the phone takes it off)', () => {
    expect(gameAlive(null, 0)).toBe(false)
    expect(gameAlive(at('ready'), 24_999)).toBe(true); expect(gameAlive(at('ready'), 25_000)).toBe(false)
    expect(gameAlive(at('cancelled', { why: 'hand' }), 2499)).toBe(true); expect(gameAlive(at('cancelled', { why: 'hand' }), 2500)).toBe(false)
    expect(gameAlive(at('dots1', { n: 1 }), 1199)).toBe(true); expect(gameAlive(at('dots1', { n: 1 }), 1200)).toBe(false)
    expect(gameAlive(at('match', { winner: 'james', james: 2 }), 3_600_000)).toBe(true)
    expect(GAME_HOLD_MS.match).toBe(Infinity)
    expect(gameAlive({ ...at('cancelled', { why: 'hand' })!, sticky: true }, 1e9)).toBe(true)
  })
})

describe('gameMood (open eyes only: never unimpressed, sleepy, dead, smug, sideeye or excited)', () => {
  it('each moment has its look', () => {
    const reveal = (winner: string) => view('reveal', { pick: 'rock', his: 'rock', winner })
    expect(gameMood(reveal('jarvis'))).toBe('calm')
    expect(gameMood(reveal('james'))).toBe('surprised')
    expect(gameMood(reveal('draw'))).toBe('curious')
    expect(gameMood(view('match', { winner: 'jarvis', jarvis: 2 }))).toBe('calm')
    expect(gameMood(view('match', { winner: 'james', james: 2 }))).toBe('surprised')
    expect(gameMood(view('again', { n: 1 }))).toBe('curious')
    for (const s of ['ready', 'shoot', 'cancelled']) expect(gameMood(view(s, { why: 'hand' }))).toBeUndefined()
    expect(gameMood(view('count', { n: 1 }))).toBeUndefined()
  })
  it('no preview ever gives a flat-eyed or symbol-eyed look', () => {
    for (const name of GAME_PREVIEWS) expect(['unimpressed', 'sleepy', 'dead', 'smug', 'sideeye', 'excited', 'eyeroll', 'really']).not.toContain(gameMood(pv(name)))
  })
})

describe('gameText', () => {
  it('ready after a pump start: what to do, and which score side is whose', () => {
    expect(gameText(view('ready', { by: 'pumps' }))).toMatchObject({ top: 'You · Brixo', big: '', lines: ['Pump 3 times', 'Fist side-on'], score: '', after: [], sub: 'First to 2' })
  })
  it('ready after a voice start asks for his hand first', () => {
    expect(gameText(view('ready', { by: 'voice' }))).toMatchObject({ top: 'You · Brixo', lines: ['Show me your hand', 'Pump 3 times'], sub: 'Fist side-on' })
  })
  it('the count says rock, paper, scissors under the round and the score', () => {
    expect([1, 2, 3].map((n) => gameText(view('count', { n })).big)).toEqual(['Rock…', 'Paper…', 'Scissors…'])
    expect(gameText(view('count', { n: 1, round: 2, james: 1 })).top).toBe('Round 2 · 1–0')
  })
  it('shoot, and Jarvis\'s hand is not said before the reveal', () => {
    const t = gameText(view('shoot', { pick: 'scissors' }))
    expect(t.big).toBe('Shoot!'); expect(t.say).not.toMatch(/scissors/i)
  })
  it('reveal: the result word and the score big, You first', () => {
    expect(gameText(view('reveal', { pick: 'rock', his: 'paper', winner: 'james', james: 1 }))).toMatchObject({ lines: ['You win'], score: '1 – 0', say: 'You played paper, Brixo played rock. You win. You 1, Brixo 0.' })
    expect(gameText(view('reveal', { pick: 'rock', his: 'scissors', winner: 'jarvis', jarvis: 1 })).lines).toEqual(['Brixo wins'])
    expect(gameText(view('reveal', { pick: 'rock', his: 'rock', winner: 'draw' })).lines).toEqual(['Draw'])
  })
  it('again: go again, fingers up; after 2 misses in a row, hold still', () => {
    expect(gameText(view('again', { n: 1 })).lines).toEqual(["Didn't catch that", 'Go again', 'Fingers up'])
    expect(gameText(view('again', { n: 2 })).lines).toEqual(["Didn't catch that", 'Go again', 'Fingers up, still'])
  })
  it('match: who won, the score, and how to play again', () => {
    expect(gameText(view('match', { winner: 'james', james: 2, jarvis: 1 }))).toMatchObject({ top: '', lines: ['You win!'], score: '2 – 1', after: ['Play again: pump 3x'], say: 'You win 2–1' })
    expect(gameText(view('match', { winner: 'jarvis', jarvis: 2 }))).toMatchObject({ lines: ['Brixo wins'], score: '0 – 2', say: 'Brixo wins 2–0' })
  })
  it('cancelled says why', () => {
    expect(gameText(view('cancelled', { why: 'hand' })).lines).toEqual(['Game stopped', "Can't see your hand"])
    expect(gameText(view('cancelled', { why: 'idle' })).lines).toEqual(['Game stopped', 'No pumps for a while'])
    expect(gameText(view('cancelled', { why: 'camera' })).lines).toEqual(['Game stopped', 'My camera is off'])
    expect(gameText(view('cancelled', { why: 'tap' })).lines).toEqual(['Game stopped'])
  })
  it('every line on screen is at most 20 characters (read from 1 m at 8 units)', () => {
    const views = [...GAME_PREVIEWS.map(pv), view('cancelled', { why: 'idle' }), view('cancelled', { why: 'camera' }), view('reveal', { round: 99, james: 1, jarvis: 1, pick: 'rock', his: 'rock', winner: 'draw' }), view('count', { n: 3, round: 99, james: 1, jarvis: 1 })]
    for (const v of views) {
      const t = gameText(v)
      for (const s of [t.top, t.big, ...t.lines, t.score, ...t.after, t.sub]) expect(s.length, `${v.state}: "${s}"`).toBeLessThanOrEqual(20)
    }
    for (const s of Object.values(GAME_LINES).flat()) expect(s.length, s).toBeLessThanOrEqual(20)
  })
  it('lineMoment and withLine: a result, a match and a missed throw get a line', () => {
    const r = (winner: string) => view('reveal', { pick: 'rock', his: 'paper', winner, james: 1 })
    expect(['james', 'jarvis', 'draw'].map((w) => lineMoment(r(w)))).toEqual(['win', 'lose', 'draw'])
    expect([lineMoment(view('match', { winner: 'james' })), lineMoment(view('match', { winner: 'jarvis' }))]).toEqual(['matchwin', 'matchlose'])
    expect(lineMoment(view('again', { n: 1 }))).toBe('again'); expect(lineMoment(view('ready'))).toBeNull()
    expect(withLine(r('james'), () => ({ moment: 'win', i: 1, text: 'Well played.' })).line!.text).toBe('Well played.')
    const ready = view('ready'), pick = () => ({ moment: 'win' as const, i: 0, text: 'x' })
    expect(withLine(ready, pick)).toBe(ready); expect(withLine(null, pick)).toBeNull()
    const ttt = { game: 'ttt' }; expect(withLine(ttt, pick)).toBe(ttt)
  })
  it('with a line the result line is the line; low says "Lift your hand"', () => {
    const line = { moment: 'win' as const, i: 0, text: 'Oh, you got me.' }
    expect(gameText({ ...view('reveal', { pick: 'rock', his: 'paper', winner: 'james', james: 1 }), line }).lines).toEqual(['Oh, you got me.'])
    expect(gameText(view('ready', { low: true })).lines).toEqual(['Pump 3 times', 'Lift your hand'])
    expect(gameText(view('again', { n: 1, low: true })).lines[2]).toBe('Lift your hand')
  })
  it('matchText is for a screen reader: the winner and the score, higher number first', () => {
    expect(matchText({ james: 2, jarvis: 1, winner: 'james' } as GameView)).toBe('You win 2–1')
    expect(matchText({ james: 0, jarvis: 2, winner: 'jarvis' } as GameView)).toBe('Brixo wins 2–0')
  })
})

describe('previewGame', () => {
  it('every preview name gives a sticky picture', () => {
    expect(GAME_PREVIEWS).toEqual(expect.arrayContaining(['ready', 'readyvoice', 'readylow', 'againlow', 'count1', 'count2', 'count3', 'shoot', 'youwin', 'jarviswins', 'draw', 'again', 'again2', 'matchyou', 'matchjarvis', 'cancelled', 'dots1', 'dots2']))
    for (const name of GAME_PREVIEWS) expect(pv(name).sticky, name).toBe(true)
  })
  it('?game=rps alone is ready; an unknown state, another game, the app, or the demo give none', () => {
    expect(previewGame('?game=rps', false)!.state).toBe('ready')
    expect(previewGame('?game=rps&state=nope', false)).toBeNull()
    expect(previewGame('?game=northwind', false)).toBeNull()
    expect(previewGame('?game=rps&state=shoot', true)).toBeNull()
    expect(previewGame('?game=rps&demo=1', false)).toBeNull()
  })
})

describe('DEMO (?game=rps&demo=1: one scripted match at the real timings)', () => {
  it('every step is a drawable event, in time order, from the start dots to off', () => {
    let v: GameView | null = null
    const states: string[] = []
    let last = -1
    for (const [ms, e] of DEMO) {
      expect(ms).toBeGreaterThan(last); last = ms
      const next = gameView(v, e, ms)
      if (e.state !== 'off') { expect(next, JSON.stringify(e)).not.toBe(v); expect(next).not.toBeNull() }
      v = next; states.push(String(e.state))
    }
    expect(states.slice(0, 7)).toEqual(['dots1', 'dots2', 'ready', 'count', 'count', 'count', 'shoot'])
    expect(states.filter((s) => s === 'reveal')).toHaveLength(3)
    expect(states.slice(-2)).toEqual(['match', 'off'])
    expect(v).toBeNull()
  })
  it('the match picture holds 6 s, as on the phone', () => {
    const match = DEMO.find(([, e]) => e.state === 'match')![0], off = DEMO.find(([, e]) => e.state === 'off')![0]
    expect(off - match).toBe(6000)
  })
})

// ---- the panel (GamePanel.tsx) ----
import { readFileSync } from 'node:fs'
import type { VNode } from 'preact'
import { GamePanel, StartDots } from '../src/desk/GamePanel'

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
// function components (Slot) are drawn too, so the tree is plain elements
const flat = (n: unknown): unknown => {
  if (n == null || typeof n !== 'object') return n
  if (Array.isArray(n)) return n.map(flat)
  const v = n as V
  if (typeof v.type === 'function') return flat((v.type as (p: unknown) => unknown)(v.props))
  return { ...v, props: { ...v.props, children: flat(v.props?.children) } }
}
const panel = (name: string, onStop: () => void = () => {}) => flat(GamePanel({ view: pv(name), onStop, onMenu: onStop })) as V
const uses = (v: unknown) => all(v, (x) => x.type === 'use').map((u) => u.props.href)
const lines = (v: V) => all(v, cls('desk-game-line')).map(text)
const PANELS = GAME_PREVIEWS.filter((n) => !n.startsWith('dots'))

describe('GamePanel', () => {
  it.each(PANELS)('%s: a panel with its state on it, a Menu button, read by a screen reader from its own text', (name) => {
    const v = panel(name)
    expect(v.type).toBe('div'); expect(v.props.class).toBe('desk-game desk-rps'); expect(v.props['data-state']).toBe(pv(name).state)
    expect(v.props['aria-label']).toBeUndefined()
    const sr = all(v, cls('sr')); expect(sr).toHaveLength(1); expect(sr[0].props['aria-live']).toBe('polite')
  })
  it('ready: the pumping fist, what to do, and three empty count dots (his pumps are live)', () => {
    const v = panel('ready')
    expect(uses(find(v, cls('desk-game-fist')))).toEqual(['#desk-s-rock'])
    expect(text(find(v, cls('desk-game-top')))).toBe('You · Brixo')
    expect(lines(v)).toEqual(['Pump 3 times', 'Fist side-on']); expect(text(find(v, cls('desk-game-sub')))).toBe('First to 2')
    const dots = all(find(v, cls('desk-game-dots')), (x) => x.type === 'i')
    expect(dots).toHaveLength(3); expect(dots.filter((d) => d.props['data-on'] === '')).toHaveLength(0)
    expect(find(v, cls('desk-game-big'))).toBeNull()
  })
  it('ready after a voice start: show me your hand', () => {
    const v = panel('readyvoice')
    expect(lines(v)).toEqual(['Show me your hand', 'Pump 3 times']); expect(text(find(v, cls('desk-game-sub')))).toBe('Fist side-on')
  })
  it('count: the word, and a dot for each pump', () => {
    const v = panel('count2')
    expect(text(find(v, cls('desk-game-big')))).toBe('Paper…')
    expect(all(find(v, cls('desk-game-dots')), (x) => x.type === 'i').map((d) => d.props['data-on'])).toEqual(['', '', undefined])
    expect(find(v, cls('desk-game-hands'))).toBeNull()
  })
  it('no hand of Jarvis is on screen at the 3rd pump, and at shoot his side is a closed, shaking fist', () => {
    expect(uses(panel('count3'))).toEqual([])
    const v = panel('shoot')
    expect(text(find(v, cls('desk-game-big')))).toBe('Shoot!')
    const you = find(v, cls('desk-game-you'))!, jarvis = find(v, cls('desk-game-jarvis'))!
    expect(uses(you)).toEqual(['#desk-s-q']); expect(you.props['data-wait']).toBe('')
    expect(uses(jarvis)).toEqual(['#desk-s-rock']); expect(jarvis.props['data-fist']).toBe('')
    expect(uses(v)).not.toContain('#desk-s-scissors')
  })
  it('reveal: both hands, the loser dim, the result word and the score big; no side labels', () => {
    const v = panel('jarviswins')
    const you = find(v, cls('desk-game-you'))!, jarvis = find(v, cls('desk-game-jarvis'))!
    expect(uses(you)).toEqual(['#desk-s-paper']); expect(you.props['data-dim']).toBe('')
    expect(uses(jarvis)).toEqual(['#desk-s-scissors']); expect(jarvis.props['data-dim']).toBeUndefined(); expect(jarvis.props['data-fist']).toBeUndefined()
    expect(lines(v)).toEqual(['Ha! Got you.']); expect(text(find(v, cls('desk-game-score')))).toBe('0 – 1')
    expect(text(find(v, cls('desk-game-hands'))).trim()).toBe('')
    expect(find(panel('youwin'), cls('desk-game-jarvis'))!.props['data-dim']).toBe('')
    const draw = panel('draw'); expect(all(draw, (x) => x.props?.['data-dim'] === '')).toHaveLength(0)
  })
  it("again and cancelled say what happened and what to do", () => {
    expect(lines(panel('again'))).toEqual(["Didn't catch that.", 'Go again', 'Fingers up'])
    expect(lines(panel('again2'))).toEqual(["Didn't catch that.", 'Go again', 'Fingers up, still'])
    expect(lines(panel('againlow'))[2]).toBe('Lift your hand'); expect(lines(panel('readylow'))).toEqual(['Pump 3 times', 'Lift your hand'])
    expect(lines(panel('cancelled'))).toEqual(['Game stopped', "Can't see your hand"])
  })
  it('match: the panel with who won, the score and how to play again, in that order; no hands', () => {
    const v = panel('matchyou')
    expect(lines(v)).toEqual(['You win. Well done.', 'Play again: pump 3x']); expect(text(find(v, cls('desk-game-score')))).toBe('2 – 1')
    const order = all(v, (x) => cls('desk-game-line')(x) || cls('desk-game-score')(x)).map(text)
    expect(order).toEqual(['You win. Well done.', '2 – 1', 'Play again: pump 3x'])
    expect(find(v, cls('desk-game-hands'))).toBeNull()
    expect(lines(panel('matchjarvis'))[0]).toBe('I win. Naturally.')
  })
  it('a tap on the panel stops the game and does not reach the face under it', () => {
    let stops = 0, stopped = 0
    panel('ready', () => { stops++ }).props.onClick({ stopPropagation: () => { stopped++ } })
    expect([stops, stopped]).toEqual([1, 1])
  })
  it('every picture has the Menu corner of the other games; it calls out once and the tap goes no further', () => {
    for (const name of PANELS) {
      let stops = 0, stopped = 0
      const b = find(panel(name, () => { stops++ }), cls('desk-ttt-stop'))!
      expect(b.type).toBe('button'); expect(b.props.type).toBe('button'); expect(b.props['aria-label']).toBe('Open the menu'); expect(text(b)).toBe('Menu')
      b.props.onClick({ stopPropagation: () => { stopped++ } })
      expect([stops, stopped], name).toEqual([1, 1])
    }
  })
  it('the start dots: 1 or 2 dots and nothing else', () => {
    for (const n of [1, 2] as const) { const v = StartDots({ n }) as V; expect(v.props.class).toBe('desk-game-start'); expect(v.props['aria-hidden']).toBe('true'); expect(all(v, (x) => x.type === 'i')).toHaveLength(n) }
  })
  it('the hand symbols and the "?" are in the page', () => {
    const src = readFileSync(new URL('../src/desk/DeskScreen.tsx', import.meta.url), 'utf8')
    for (const id of ['rock', 'paper', 'scissors', 'q']) expect(src).toContain(`id="desk-s-${id}"`)
  })
})
