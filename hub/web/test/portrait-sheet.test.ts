import { describe, it, expect, vi } from 'vitest'
import type { VNode } from 'preact'
import { TopRow, LevelRing } from '../src/cards/TopRow'
import { GearRows, PortraitHeader, HINT_NO_LOOK, LINE_DRAWING, LINE_WAITING } from '../src/game/Portrait'
import type { GameSheet } from '../src/game/sheet'

// Function components here have no hooks, so the tree can be expanded by calling them.
type Node = { type: unknown; props: Record<string, any> }
function walk(v: unknown, out: Node[] = []): Node[] {
  if (v == null || typeof v !== 'object') return out
  if (Array.isArray(v)) { v.forEach((x) => walk(x, out)); return out }
  const n = v as VNode<any>
  out.push(n as unknown as Node)
  if (typeof n.type === 'function') walk((n.type as (p: unknown) => unknown)(n.props), out)
  else walk((n.props as { children?: unknown })?.children, out)
  return out
}
const text = (v: unknown): string => v == null || typeof v === 'boolean' ? '' : Array.isArray(v) ? v.map(text).join('') : typeof v !== 'object' ? String(v) : text((v as VNode<any>).props?.children)
const find = (v: unknown, f: (n: Node) => boolean) => walk(v).filter(f)
const buttons = (v: unknown) => find(v, (n) => n.type === 'button')

const game = (over: Partial<GameSheet> = {}): GameSheet => ({
  level: 7, xp: 400, nextLevelXp: 450, gold: 10, stats: [], class: { name: 'Bard', stats: ['SPIRIT', 'CHARISMA'] }, buffs: [], restedLeft: 0, quests: [], achievements: [], records: [], season: null, treats: [],
  portrait: { url: null, state: 'none' }, look: false,
  gear: [{ slot: 'head', item: null, owned: [] }, { slot: 'body', item: null, owned: [] }, { slot: 'hand', item: 'Iron Bracers', owned: ['Ink-stained Gloves', 'Iron Bracers'] }, { slot: 'back', item: null, owned: [] }],
  title: 'Bard', titles: ['Bard', 'Veteran'], ...over,
} as GameSheet)

describe('level ring', () => {
  it('with a portrait: the picture inside the track and the level in a badge, no "Lv"', () => {
    const t = walk(LevelRing({ game: game({ portrait: { url: '/api/game/portrait/aaaaaaaaaaaa.jpg', state: 'ready' } }) }))
    expect(find(t, (n) => n.type === 'img')[0].props.src).toBe('/api/game/portrait/aaaaaaaaaaaa.jpg')
    expect(text(find(t, (n) => n.props?.class === 'lv-badge')[0])).toBe('7')
    expect(find(t, (n) => n.props?.class === 'lv-cap')).toHaveLength(0)
    expect(find(t, (n) => n.type === 'svg')[0].props.width).toBe('48')
  })
  it('without: "Lv" above the number', () => {
    const t = walk(LevelRing({ game: game() }))
    expect(text(find(t, (n) => n.props?.class === 'lv-cap')[0])).toBe('Lv'); expect(text(find(t, (n) => n.props?.class === 'lv-num')[0])).toBe('7')
    expect(find(t, (n) => n.type === 'img')).toHaveLength(0)
  })
  it('the button label gains ", portrait" only when there is one', () => {
    const label = (g: GameSheet) => find(TopRow({ level: 7, days: 3, game: g, onLevel() {}, onStress() {}, onSettings() {} }), (n) => n.type === 'button' && n.props.class === 'level lvl')[0].props['aria-label']
    expect(label(game())).toBe('Level 7, 3 day streak. Open details')
    expect(label(game({ portrait: { url: '/x.jpg', state: 'ready' } }))).toBe('Level 7, 3 day streak, portrait. Open details')
  })
})

describe('sheet header', () => {
  const head = (g: GameSheet, open = false, cb: Partial<Parameters<typeof PortraitHeader>[0]> = {}) => PortraitHeader({ game: g, titleOpen: open, busy: false, onTitle() {}, onPick() {}, onRedraw() {}, onSelfie() {}, ...cb })
  it('no look: the hint, an orange placeholder, no Redraw key', () => {
    const t = head(game())
    expect(text(t)).toContain(HINT_NO_LOOK); expect(text(t)).not.toContain('Redraw portrait'); expect(find(t, (n) => n.type === 'img')).toHaveLength(0)
    expect(text(t)).toContain('Add your look')
    const input = find(t, (n) => n.type === 'input')[0]
    expect(input.props).toMatchObject({ type: 'file', accept: 'image/*', capture: 'user' })
    const onSelfie = vi.fn(), f = new File(['x'], 'me.jpg'), el = { files: [f], value: 'C:/me.jpg' }
    find(head(game(), false, { onSelfie }), (n) => n.type === 'input')[0].props.onChange({ currentTarget: el })
    expect(onSelfie).toHaveBeenCalledWith(f); expect(el.value).toBe('')
  })
  it('drawing, waiting and ready lines', () => {
    expect(text(head(game({ look: true, portrait: { url: null, state: 'drawing' } })))).toContain(LINE_DRAWING)
    expect(text(head(game({ look: true, portrait: { url: '/x.jpg', state: 'waiting' } })))).toContain("New portrait waiting for tomorrow's drawing allowance")
    expect(LINE_WAITING).toBe("New portrait waiting for tomorrow's drawing allowance")
    const ready = head(game({ look: true, portrait: { url: '/x.jpg', state: 'ready' } }))
    expect(text(ready)).toContain('Level 7 · Bard'); expect(text(ready)).toContain('Redraw portrait'); expect(text(ready)).not.toContain('Drawing'); expect(find(ready, (n) => n.type === 'img')[0].props.src).toBe('/x.jpg')
  })
  it('no title control when the class name is the only title', () => {
    expect(buttons(head(game({ look: true, titles: ['Bard'] }))).some((b) => b.props.class === 'cs-title')).toBe(false)
  })
  it('the title line opens title chips; a chip calls onPick; Redraw calls onRedraw', () => {
    const onPick = vi.fn(), onRedraw = vi.fn(), onTitle = vi.fn()
    expect(find(head(game()), (n) => n.props?.role === 'group')).toHaveLength(0)
    const t = head(game({ look: true }), true, { onPick, onRedraw, onTitle })
    const bs = buttons(t)
    bs.find((b) => text(b) === 'Veteran')!.props.onClick(); expect(onPick).toHaveBeenCalledWith('Veteran')
    expect(bs.find((b) => text(b) === 'Bard' && b.props['aria-pressed'] === true)).toBeTruthy()
    const tb = bs.find((b) => b.props.class === 'cs-title')!
    expect(text(tb)).toBe('Choose a title') // the class name is already in the heading
    tb.props.onClick(); expect(onTitle).toHaveBeenCalled()
    bs.find((b) => text(b) === 'Redraw portrait')!.props.onClick(); expect(onRedraw).toHaveBeenCalled()
  })
})

describe('gear rows', () => {
  it('with no gear at all, one line says when the first piece comes', () => {
    const t = GearRows({ game: game({ gear: (['head', 'body', 'hand', 'back'] as const).map((slot) => ({ slot, item: null, owned: [] })) }), onEquip() {} })
    expect(text(t)).toContain("Nothing yet. Your first piece, a Traveller's Cloak, comes at level 5."); expect(buttons(t)).toHaveLength(0)
  })
  it('only slots with owned gear get a row; chips equip, None clears', () => {
    const onEquip = vi.fn(), t = GearRows({ game: game(), onEquip })
    const s = text(t)
    expect(s).toContain('Hand'); for (const l of ['Head', 'Body', 'Back']) expect(s).not.toContain(l)
    expect(s).not.toContain('Nothing yet')
    const bs = buttons(t)
    expect(bs.find((b) => text(b) === 'Iron Bracers')!.props['aria-pressed']).toBe(true)
    bs.find((b) => text(b) === 'Ink-stained Gloves')!.props.onClick(); expect(onEquip).toHaveBeenCalledWith('hand', 'Ink-stained Gloves')
    bs.find((b) => text(b) === 'None')!.props.onClick(); expect(onEquip).toHaveBeenLastCalledWith('hand', null)
  })
})
