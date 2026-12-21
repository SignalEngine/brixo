import { describe, it, expect, vi, beforeEach } from 'vitest'

// CharacterSheet with hooks mocked (same idea as books-card.test.ts): read the callbacks it hands PortraitHeader and GearRows and check they hit the API.
const hk = vi.hoisted(() => ({ slots: [] as unknown[], idx: 0 }))
vi.mock('preact/hooks', () => ({
  useState: (init: unknown) => {
    const i = hk.idx++
    if (!(i in hk.slots)) hk.slots[i] = typeof init === 'function' ? (init as () => unknown)() : init
    return [hk.slots[i], (v: unknown) => { hk.slots[i] = v }]
  },
  useEffect: () => {},
}))
const api = vi.hoisted(() => ({ gameGear: vi.fn(async () => ({})), gameTitle: vi.fn(async () => ({})), portraitRedraw: vi.fn(async () => ({})), capturePhoto: vi.fn(async () => ({ reply: 'Got your look. Drawing your portrait now.' })), gameRest: vi.fn(), questPick: vi.fn() }))
vi.mock('../src/api', () => ({ api }))
vi.mock('../src/photo', () => ({ shrink: async () => 'b64' }))

import type { VNode } from 'preact'
import { CharacterSheet } from '../src/game/CharacterSheet'
import { GearRows, PortraitHeader } from '../src/game/Portrait'

const kids = (v: unknown, out: VNode<any>[] = []): VNode<any>[] => {
  if (Array.isArray(v)) v.forEach((x) => kids(x, out))
  else if (v && typeof v === 'object') { out.push(v as VNode<any>); kids((v as VNode<any>).props?.children, out) }
  return out
}
const sheet = () => {
  hk.idx = 0
  const onChanged = vi.fn()
  const g = { level: 1, xp: 0, nextLevelXp: 50, gold: 0, stats: [], class: { name: 'Bard', stats: ['SPIRIT', 'CHARISMA'] }, buffs: [], restedLeft: 0, quests: [], achievements: [], records: [], season: null, treats: [], portrait: { url: null, state: 'none' }, look: true, gear: [], title: 'Bard', titles: ['Bard'] }
  const tree = kids(CharacterSheet({ game: g as never, onClose() {}, onStreak() {}, onShop() {}, onChanged }))
  return { tree, onChanged }
}
beforeEach(() => vi.clearAllMocks())

describe('CharacterSheet wiring', () => {
  it('title chip, gear chip and Redraw each call their endpoint and then refresh the sheet', async () => {
    const { tree, onChanged } = sheet()
    const head = tree.find((n) => n.type === PortraitHeader)!.props, gear = tree.find((n) => n.type === GearRows)!.props
    head.onPick('Veteran'); await vi.waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))
    expect(api.gameTitle).toHaveBeenCalledWith('Veteran')
    gear.onEquip('hand', 'Iron Bracers'); await vi.waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2))
    expect(api.gameGear).toHaveBeenCalledWith('hand', 'Iron Bracers')
    gear.onEquip('hand', null); await vi.waitFor(() => expect(api.gameGear).toHaveBeenLastCalledWith('hand', null))
    head.onRedraw(); await vi.waitFor(() => expect(api.portraitRedraw).toHaveBeenCalledTimes(1))
  })
  it('a selfie from the sheet is sent as a "my look" photo and the reply is shown under the portrait', async () => {
    const { tree, onChanged } = sheet()
    tree.find((n) => n.type === PortraitHeader)!.props.onSelfie(new File(['x'], 'me.jpg'))
    await vi.waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(api.capturePhoto).toHaveBeenCalledWith('b64', 'my look')
    expect(sheet().tree.find((n) => n.type === PortraitHeader)!.props.note).toBe('Got your look. Drawing your portrait now.')
  })
})
