import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CopyPanel } from '../src/desk/CopyPanel'
import { copyAlive, copyMood, copyText, copyView, COPY_HOLD_MS, COPY_PREVIEWS, isCopy, previewCopy, type CopyView } from '../src/desk/copy'
import { sceneAlive, sceneDots, sceneHold, sceneMood, sceneOf } from '../src/desk/c4'
import { menuView } from '../src/desk/menu'

const ev = (state: string, more: Record<string, unknown> = {}) => ({ game: 'copy', state, len: 3, at: 1, ...more })
const view = (state: string, more = {}) => copyView(null, ev(state, more), 1000) as CopyView
const pv = (name: string) => previewCopy(`?game=copy&state=${name}`, false)!
type Node = { type: unknown; props: Record<string, any> } // eslint-disable-line @typescript-eslint/no-explicit-any
const walk = (n: unknown, out: Node[] = []): Node[] => {
  if (Array.isArray(n)) n.forEach((c) => walk(c, out))
  else if (n && typeof n === 'object') {
    const v = n as Node
    if (typeof v.type === 'function') return walk((v.type as (p: unknown) => unknown)(v.props), out) // a function component: what it draws
    out.push(v); walk(v.props?.children, out)
  }
  return out
}
const panel = (name: string) => CopyPanel({ view: pv(name), onStop: () => {}, onMenu: () => {} }) as unknown as Node

describe('copyView: one picture from one event', () => {
  it('junk leaves the picture as it is; off takes a Copy Me picture off and leaves another game\'s', () => {
    const m = view('turn')
    for (const junk of [null, 'x', {}, { game: 'ttt' }, ev('dance'), ev('show'), ev('miss'), ev('miss', { ph: 'seq' })]) expect(copyView(m, junk, 5)).toBe(m)
    expect(copyView(m, ev('off'), 5)).toBeNull()
    const other = menuView(null, { game: 'menu', state: 'open', cur: -1, fill: 0, tall: true, at: 1 }, 1)
    expect(copyView(other, ev('off'), 5)).toBe(other)
  })
  it('the whole picture', () => {
    expect(copyView(null, ev('turn', { n: 1, read: 'rock', down: true }), 77)).toEqual({ game: 'copy', state: 'turn', len: 3, n: 1, i: null, seq: [], read: 'rock', exp: null, down: true, dim: false, steady: false, ph: null, left: 0, span: 0, best: 0, isNew: false, intro: false, why: null, at: 77 })
    expect(view('show', { seq: ['rock', 'paper'], i: 1 })).toMatchObject({ i: 1, seq: ['rock', 'paper'] })
    expect(view('over', { span: 4, best: 5, new: false })).toMatchObject({ span: 4, best: 5, isNew: false })
    expect(view('miss', { ph: 'read', read: 'rock', exp: 'paper', left: 1, seq: ['paper'] })).toMatchObject({ read: 'rock', exp: 'paper', left: 1 })
  })
  it('a shape the page does not know is dropped (point is not in the game)', () => {
    expect(view('turn', { read: 'point' }).read).toBeNull()
    expect(view('show', { seq: ['rock', 'point', 'paper'], i: 0 }).seq).toEqual(['rock', 'paper'])
  })
})

describe('copyText: every line at most 20 characters', () => {
  it.each(COPY_PREVIEWS)('%s', (n) => {
    const t = copyText(pv(n))
    for (const l of [t.big, t.small, ...t.lines]) expect(l.length, `${n}: ${l}`).toBeLessThanOrEqual(20)
  })
  it('the words of the plan', () => {
    expect(copyText(pv('ready'))).toMatchObject({ big: 'Watch me', lines: ['Copy in order'] })
    expect(copyText(pv('ready2')).big).toBe('Ready')
    expect(copyText(pv('turn')).big).toBe('Your turn')
    expect(copyText(pv('steady')).lines).toEqual(['Hold it steady']); expect(copyText(pv('turn2')).lines).toEqual(['Hand down'])
    expect(copyText(pv('won')).big).toBe('5 shapes next')
    expect(copyText(pv('miss')).big).toBe('Missed. 1 try left'); expect(copyText(pv('miss2')).big).toBe('Missed'); expect(copyText(pv('missnew')).big).toBe('New shapes')
    expect(copyText(pv('over'))).toMatchObject({ big: '5 shapes', lines: ['Best 5', 'New best'], small: 'Thumbs up: again' })
    expect(copyText(pv('overbest')).lines).toEqual(['Best 6']); expect(copyText(pv('over0')).big).toBe('0 shapes')
    expect(copyText(view('over', { span: 1, best: 1 })).big).toBe('1 shape')
    expect(copyText(pv('over')).say).toBe('You got 5. Best 5. New best.')
  })
})

describe('Copy Me in the scene: hold times, mood, no start dots', () => {
  it('sceneOf routes a copy event and keeps it through another game\'s junk', () => {
    const c = sceneOf(null, ev('ready', { intro: true }), 10)!
    expect(isCopy(c)).toBe(true)
    expect(sceneOf(c, { game: 'rps', state: 'dance' }, 11)).toBe(c)
    expect(sceneDots(c)).toBe(0)
  })
  it('alive for its hold; a preview stays', () => {
    for (const [s, ms] of Object.entries(COPY_HOLD_MS)) {
      const v = view(s, s === 'show' ? { seq: ['rock'], i: 0 } : s === 'miss' ? { ph: 'read' } : {})
      expect(copyAlive(v, 1000 + ms - 1)).toBe(true); expect(copyAlive(v, 1000 + ms)).toBe(false); expect(sceneHold(v)).toBe(ms); expect(sceneAlive(v, 1000 + ms)).toBe(false)
    }
    expect(copyAlive(pv('turn'), 1e12)).toBe(true)
  })
  it('calm while he plays, the plain face on a miss or a stop', () => {
    expect(copyMood(pv('turn'))).toBe('calm'); expect(sceneMood(pv('over'))).toBe('calm'); expect(copyMood(pv('miss'))).toBeUndefined(); expect(copyMood(pv('cancelled'))).toBeUndefined()
  })
})

describe('CopyPanel', () => {
  it.each(COPY_PREVIEWS)('%s: a div with its state, a line for a screen reader and Menu', (n) => {
    const p = panel(n)
    expect(p.props.class).toBe('desk-game desk-copy'); expect(p.props['data-state']).toBe(pv(n).state)
    expect(walk(p).filter((x) => x.type === 'button').length).toBe(1)
  })
  it('the show draws one big shape and the dots; the gap draws an empty box', () => {
    const show = walk(panel('show')); const uses = show.filter((x) => x.type === 'use').map((x) => x.props.href)
    expect(uses).toEqual(['#desk-s-paper']); expect(show.filter((x) => x.type === 'i').length).toBe(4)
    expect(walk(panel('showgap')).filter((x) => x.type === 'use').length).toBe(0)
  })
  it('your turn: the dots fill as he copies, the held shape shows small', () => {
    const t = walk(panel('turn2')); const dots = t.filter((x) => x.type === 'i')
    expect(dots.map((d) => d.props['data-on'])).toEqual(['', '', undefined, undefined])
    expect(t.filter((x) => x.type === 'use').map((x) => x.props.href)).toEqual(['#desk-s-paper'])
  })
  it('the dots dim over the last 3 s', () => { expect(walk(panel('dim')).find((x) => x.props?.class === 'desk-game-dots desk-copy-dots')!.props['data-dim']).toBe('') })
  it('the first miss screen shows the shape read and the shape expected', () => {
    expect(walk(panel('miss')).filter((x) => x.type === 'use').map((x) => x.props.href)).toEqual(['#desk-s-rock', '#desk-s-scissors'])
  })
})

describe('Copy Me on the desk page (static checks)', () => {
  const src = readFileSync(new URL('../src/desk/DeskScreen.tsx', import.meta.url), 'utf8')
  it('draws the panel, has the tile\'s hand icon, and previews the game', () => {
    expect(src).toContain('<CopyPanel'); expect(src).toContain('id="desk-s-copy"'); expect(src).toContain('previewCopy(search, hasApp)')
    expect(previewCopy('?game=copy&state=turn', true)).toBeNull(); expect(previewCopy('?game=menu', false)).toBeNull()
  })
})
