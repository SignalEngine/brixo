import { readFileSync } from 'node:fs'
import { describe, it, expect, vi } from 'vitest'

// Hooks mocked, components expanded by hand (same method as books-card.test.ts).
vi.mock('preact/hooks', () => ({
  useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, () => {}],
  useRef: (init: unknown) => ({ current: init }),
  useEffect: () => {},
}))
vi.mock('../src/api', () => ({ api: { addLog: vi.fn(), progressPhoto: vi.fn(), progressPhotos: vi.fn(), removeProgressPhoto: vi.fn(), setEnergy: vi.fn(), undoEnergy: vi.fn() }, ApiError: class extends Error {} }))

import type { VNode } from 'preact'
import { LifeRings, FoodHero } from '../src/cards/LifeRings'
import { NextCard } from '../src/cards/NextCard'
import { QuestCard } from '../src/cards/QuestCard'
import type { NextCard as Card } from '../src/homeView'
import type { GameQuest, GameSheet } from '../src/game/sheet'
import type { Body, FuelWeek, KcalTarget } from '../src/types'

type V = VNode<any>
const expand = (n: V): unknown => (typeof n.type === 'function' ? (n.type as (p: unknown) => unknown)(n.props) : n.props?.children)
function findAll(v: unknown, pred: (n: V) => boolean, out: V[] = []): V[] {
  if (v == null || typeof v !== 'object') return out
  if (Array.isArray(v)) { for (const c of v) findAll(c, pred, out); return out }
  const n = v as V
  if (pred(n)) out.push(n)
  return findAll(expand(n), pred, out)
}
function text(v: unknown): string {
  if (v == null || typeof v === 'boolean') return ''
  if (Array.isArray(v)) return v.map(text).join(' ')
  if (typeof v !== 'object') return String(v)
  return text(expand(v as V))
}
const cls = (n: V) => String(n.props?.class ?? '')
const hasClass = (c: string) => (n: V) => typeof n.type === 'string' && cls(n).split(' ').includes(c)
const bars = (v: unknown) => findAll(v, (n) => n.props?.role === 'progressbar')
// Document order of the host elements, so "key is outside the bezel" is a DOM-order fact.
function order(v: unknown, out: string[] = []): string[] {
  if (v == null || typeof v !== 'object') return out
  if (Array.isArray(v)) { for (const c of v) order(c, out); return out }
  const n = v as V
  if (typeof n.type === 'string') out.push(cls(n).split(' ')[0] || n.type)
  return order(expand(n), out)
}

const quest = (id: number, o: Partial<GameQuest>): GameQuest => ({ id, day: '2026-12-18', slot: 0, title: `Quest ${id}`, kind: 'x', target: 'x', stat: 'body' as never, xp: 5, gold: 0, status: 'picked', weekly: 0, progress: { have: 1, need: 4 }, ...o })
const sheet = (qs: GameQuest[]) => ({ quests: qs }) as unknown as GameSheet

describe('L3 quests as rings', () => {
  it('two picked quests are two rings with the right aria-valuenow; offered rows keep Take it', () => {
    const v = QuestCard({ game: sheet([quest(1, { progress: { have: 1, need: 4 } }), quest(2, { progress: { have: 9, need: 6 } }), quest(3, { status: 'offered' })]), onChanged: () => {} })
    const b = bars(v)
    expect(b).toHaveLength(2)
    expect(b.map((n) => n.props['aria-valuenow'])).toEqual([1, 6])
    expect(b.map((n) => n.props['aria-valuemax'])).toEqual([4, 6])
    expect(findAll(v, (n) => n.type === 'circle')).toHaveLength(4) // track + fill per ring
    expect(text(v)).toContain('Quests')
    expect(findAll(v, (n) => String(n.props?.['aria-label'] ?? '').startsWith('Take it')).length).toBe(1)
  })
})

const card = (o: Partial<Card>): Card => ({ tile: 'focus', head: 'Own projects', line: '20:00', timer: true, quiet: false, progress: 0.3, lane: null, action: { kind: 'start' }, label: 'Start 20 min', undoText: '', ...o })
const nextProps = (c: Card, onStart = vi.fn()) => ({ card: c, stamp: {}, side: 'work' as const, onOpen: () => {}, reload: async () => {}, onStart, onDone: () => {} })

describe('L2 bezel lead card', () => {
  it('Start key renders after the bezel, outside it, and calls onStart', () => {
    const onStart = vi.fn()
    const v = NextCard(nextProps(card({}), onStart)) as unknown
    const o = order(v)
    expect(o).toContain('next-screen')
    expect(o.indexOf('next')).toBeLessThan(o.indexOf('next-key'))
    const bezel = findAll(v, hasClass('next'))[0]
    expect(findAll(bezel, hasClass('next-key'))).toHaveLength(0)
    const key = findAll(v, hasClass('next-key'))[0]
    ;(key.props.onClick as (e: unknown) => void)({ currentTarget: {} })
    expect(onStart).toHaveBeenCalledTimes(1)
  })
  it('energy keys sit inside the bezel and no Start key renders with them', () => {
    const v = NextCard(nextProps(card({ action: { kind: 'energy' }, label: '', timer: false, progress: null }))) as unknown
    const bezel = findAll(v, hasClass('next'))[0]
    expect(findAll(bezel, hasClass('next-keys'))).toHaveLength(1)
    expect(findAll(bezel, (n) => n.type === 'button' && cls(n) === 'key')).toHaveLength(3)
    expect(findAll(v, hasClass('next-key'))).toHaveLength(0)
    expect(text(bezel)).toContain('Energy?')
  })
  it('the quiet nudge has no bezel wrapper', () => {
    const v = NextCard(nextProps(card({ quiet: true, head: null, timer: false, progress: null, action: null, label: '' }))) as unknown
    expect(findAll(v, hasClass('next-screen'))).toHaveLength(0)
    expect(findAll(v, hasClass('quiet'))).toHaveLength(1)
    expect(findAll(NextCard(nextProps(card({}))) as unknown, hasClass('next-screen'))).toHaveLength(1) // the loud card does have one
  })
  it('a client-lane Start key carries the lane class', () => {
    const v = NextCard(nextProps(card({ lane: 'client' }))) as unknown
    expect(findAll(v, hasClass('next-key'))[0].props.class).toContain('lane-client')
  })
})

const target = (o: Partial<KcalTarget> = {}): KcalTarget => ({ target: 1875, tdee: 2400, bmr: 1800, source: 'fitted', goalKgWeek: 0.5, fittedDay: '2026-12-10', weighIns: 12, loggedDays: 20, range: null, dayShift: 0, stepsBonus: 0, steps: null, burn: { soFar: 1200, byMidnight: 2300, stepsToday: 4000, activeMin: 30, gymMin: 0, gymKcal: 0, gymWhat: null, hrUpTo: null, watchKcal: null }, ...o })
const body = (o: Partial<Body> = {}): Body => ({ steps: { today: 2140, floor: 6000 }, lifts: { done: 1, target: 3, rampToday: false }, fibre: { eaten: 11, target: 30, unknown: 1 }, waist: [{ day: '2026-12-01', cm: 92 }, { day: '2026-12-08', cm: 90 }], photo: { last: null, due: true, count: 0 }, ...o })
const fw: FuelWeek = { avgKcal: 1910, avgProtein: 120, days: 7, weights: [{ day: '2026-11-20', kg: 67.1 }, { day: '2026-12-17', kg: 64.2 }], trend: [{ day: '2026-11-20', kg: 67 }, { day: '2026-12-17', kg: 64.3 }] }
const fuel = (o: object = {}) => LifeRings({ kcal: 635, target: target(), sleepH: 7.2, workouts: [{ title: 'Push', min: 50 } as never], protein: { eaten: 62, target: 128 }, fuelWeek: fw, body: body(), ...o }) as unknown

describe('L5 Fuel rebuilt as B', () => {
  it('has the bezel hero, a three-ring row and separate slabs', () => {
    const v = fuel()
    expect(findAll(v, hasClass('fuel-bezel'))).toHaveLength(1)
    expect(findAll(findAll(v, hasClass('fuel-bezel'))[0], hasClass('food-hero'))).toHaveLength(1)
    const row = findAll(v, hasClass('fuel-rings'))[0]
    expect(bars(row).map((n) => String(n.props['aria-label']).split(':')[0])).toEqual(['Protein', 'Fibre', 'Steps'])
    for (const c of ['fuel-weight', 'fuel-waist', 'fuel-rows']) expect(findAll(v, hasClass(c)), c).toHaveLength(1)
    expect(findAll(v, hasClass('card food'))).toHaveLength(0)
  })
  it('keeps every old piece', () => {
    expect(findAll(fuel(), hasClass('fuel-bezel'))).toHaveLength(1)
    const t = text(fuel())
    for (const piece of ['kcal', '62 of 128 g', '11 of 30 g', '1 meal unknown', 'Last 7 days', 'Morning weight', 'Waist (cm)', 'Progress photo', 'How the target is set', '7.2 h sleep', 'Push 50 min', 'Lifts 1 of 3']) expect(t, piece).toContain(piece)
  })
  it('the Steps ring replaces the step chip, and no Steps ring means the chip stays', () => {
    const chipsOf = (v: unknown) => text(findAll(v, hasClass('food-chips')))
    expect(chipsOf(fuel())).not.toMatch(/Steps|Step goal/)
    expect(chipsOf(fuel())).toContain('Lifts 1 of 3')
    const none = fuel({ body: body({ steps: null }) })
    expect(bars(none).map((n) => String(n.props['aria-label']).split(':')[0])).toEqual(['Protein', 'Fibre'])
  })
  it('no fibre ring while nothing is eaten; the fibre line stays as text', () => {
    const v = fuel({ body: body({ fibre: { eaten: 0, target: 30, unknown: 2 } }) })
    expect(bars(v).map((n) => String(n.props['aria-label']).split(':')[0])).toEqual(['Protein', 'Steps'])
    expect(text(v)).toContain('2 meals unknown')
  })
  it('hero bar: fraction eaten/target, full and bad when over, none without a target', () => {
    const w = (v: unknown) => findAll(v, hasClass('fuel-bar'))[0]
    expect(findAll(w(fuel()), (n) => n.type === 'i')[0].props.style.width).toBe(`${(635 / 1875) * 100}%`)
    const over = w(fuel({ kcal: 2000 }))
    expect(cls(over)).toContain('over')
    expect(findAll(over, (n) => n.type === 'i')[0].props.style.width).toBe('100%')
    expect(findAll(fuel({ target: null }), hasClass('fuel-bar'))).toHaveLength(0)
  })
  it('no rings and no body: no ring slab; the desk hero is unchanged', () => {
    expect(findAll(fuel({ protein: null, body: undefined }), hasClass('fuel-bezel'))).toHaveLength(1)
    expect(findAll(fuel({ protein: null, body: undefined }), hasClass('fuel-rings'))).toHaveLength(0)
    const hero = FoodHero({ kcal: 635, target: target() }) as V
    expect(cls(hero)).toBe('food-hero')
    expect(JSON.stringify(hero, (k, v) => (typeof v === 'function' ? undefined : v))).not.toMatch(/fuel/)
  })
})

const CSS = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8')
const rules = (sel: string) => [...CSS.matchAll(/(^|\n)([^\n{}@/][^{}]*)\{([^}]*)\}/g)].filter((m) => m[2].split(',').some((s) => s.trim() === sel)).map((m) => m[3])
describe('L1/L4 flat slabs and three columns (CSS as text)', () => {
  it('.card and .tile rules draw no outline', () => {
    for (const sel of ['.card', '.tile']) for (const r of rules(sel)) expect(r, sel).not.toMatch(/box-shadow:[^;]*(--edge|--key-shadow|--card-shadow)/)
    expect(rules('.tile').length).toBeGreaterThan(0)
  })
  it('.tile base rule has no --edge border', () => {
    for (const r of rules('.tile')) expect(r).not.toMatch(/--edge|--key-shadow(?!-down)/)
    expect(rules('.tile').some((r) => /box-shadow:\s*none/.test(r))).toBe(true)
    expect(CSS).not.toMatch(/\.tile\s*\{[^}]*--edge/)
  })
  it('.home-grid has 3 columns', () => {
    expect(rules('.home-grid')[0]).toMatch(/grid-template-columns:\s*repeat\(3/)
  })
  it('a lone tile on the last row spans all 3 columns', () => {
    expect(CSS).toMatch(/\.home-grid \.tile:last-child:nth-child\(3n\+1\)\s*\{\s*grid-column:\s*1 \/ -1/)
  })
  it('.tile-big uses the clamp', () => {
    expect(CSS).toMatch(/\.tile-big\s*\{[^}]*clamp\(18px, 5\.6vw, 22px\)/)
  })
})

describe('list slabs are borderless too (Fuel lower cards)', () => {
  const css = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8')
  it('.list draws no --edge outline', () => {
    const rule = css.match(/^\.list \{[^}]*\}/m)?.[0] ?? ''
    expect(rule).toContain('box-shadow: none')
  })
})

describe('a pressed tile stays borderless (review r1 P3)', () => {
  const css = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8')
  it('.tile:active draws no outline', () => {
    for (const r of css.match(/^\.tile:active \{[^}]*\}/gm) ?? []) expect(r).not.toMatch(/key-shadow/)
  })
})
