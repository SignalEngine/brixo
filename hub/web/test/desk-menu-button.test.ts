import { describe, expect, it, vi } from 'vitest'
import { previewCd, newCd } from '../src/desk/countdown'
import { CountdownBoard } from '../src/desk/CountdownPanel'
import { previewDots, newDots } from '../src/desk/dots'
import { DotsBoard } from '../src/desk/DotsPanel'
import { previewEdge, newRun } from '../src/desk/edge'
import { EdgeBoard } from '../src/desk/EdgePanel'
import { previewCopy, COPY_PREVIEWS } from '../src/desk/copy'
import { CopyPanel } from '../src/desk/CopyPanel'
import { previewC4, C4_PREVIEWS } from '../src/desk/c4'
import { C4Panel } from '../src/desk/C4Panel'
import { previewTtt, TTT_PREVIEWS } from '../src/desk/ttt'
import { TttPanel } from '../src/desk/TttPanel'
import { previewGame, GAME_PREVIEWS } from '../src/desk/game'
import { GamePanel } from '../src/desk/GamePanel'
import { CD_PREVIEWS } from '../src/desk/countdown'
import { DOTS_PREVIEWS } from '../src/desk/dots'
import { EDGE_PREVIEWS } from '../src/desk/edge'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Node = { type: unknown; props: Record<string, any> }
const walk = (n: unknown, out: Node[] = []): Node[] => {
  if (Array.isArray(n)) n.forEach((c) => walk(c, out))
  else if (n && typeof n === 'object') {
    const v = n as Node
    if (typeof v.type === 'function') return walk((v.type as (p: unknown) => unknown)(v.props), out)
    out.push(v); walk(v.props?.children, out)
  }
  return out
}
const q = (game: string, name: string) => `?desk=1&game=${game}&state=${name}`
const noop = () => {}
const ALL: [string, readonly string[], (name: string, onMenu: () => void) => unknown][] = [
  ['countdown', CD_PREVIEWS, (n, onMenu) => { const v = previewCd(q('countdown', n), false)!; return CountdownBoard({ view: v, run: v.pv ?? newCd(), onMenu, onStart: noop }) }],
  ['dots', DOTS_PREVIEWS, (n, onMenu) => { const v = previewDots(q('dots', n), false)!; return DotsBoard({ view: v, run: v.pv ?? newDots(), onMenu, onStart: noop }) }],
  ['edge', EDGE_PREVIEWS, (n, onMenu) => { const v = previewEdge(q('edge', n), false)!; return EdgeBoard({ view: v, run: v.pv ?? newRun(), onMenu, onStart: noop, onShape: noop, onSpot: noop }) }],
  ['copy', COPY_PREVIEWS, (n, onMenu) => CopyPanel({ view: previewCopy(q('copy', n), false)!, onStop: noop, onMenu })],
  ['c4', C4_PREVIEWS, (n, onMenu) => C4Panel({ view: previewC4(q('c4', n), false)!, now: 0, onCol: noop, onMenu })],
  ['ttt', TTT_PREVIEWS, (n, onMenu) => TttPanel({ view: previewTtt(q('ttt', n), false)!, onCell: noop, onMenu })],
  ['rps', GAME_PREVIEWS.filter((n) => !n.startsWith('dots')), (n, onMenu) => GamePanel({ view: previewGame(q('rps', n), false)!, onStop: noop, onMenu })],
]

describe('every game screen (play, result, cancelled) has a Menu button, never Stop', () => {
  it.each(ALL)('%s', (_game, names, draw) => {
    expect(names.length).toBeGreaterThan(0)
    for (const name of names) {
      const onMenu = vi.fn(), stopPropagation = vi.fn()
      const buttons = walk(draw(name, onMenu)).filter((x) => x.type === 'button')
      expect(buttons.filter((x) => x.props['aria-label'] === 'Stop the game'), name).toHaveLength(0)
      const menu = buttons.filter((x) => x.props['aria-label'] === 'Open the menu')
      expect(menu, name).toHaveLength(1); expect(menu[0].props.children).toBe('Menu')
      menu[0].props.onClick({ stopPropagation })
      expect([onMenu.mock.calls.length, stopPropagation.mock.calls.length], name).toEqual([1, 1])
    }
  })
})
