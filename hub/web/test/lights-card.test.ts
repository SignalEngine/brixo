import { readFileSync } from 'node:fs'
import { describe, it, expect, vi } from 'vitest'
import type { VNode } from 'preact'
import { LightsView } from '../src/cards/LightsCard'
import { LIFE_PAGES, TILE_IDS, tiles } from '../src/homeView'
import { lampDot, stepBrightness, stepVolume, SWATCHES } from '../src/lightsView'
import type { LightsData, SpotifyStatus } from '../src/types'

const fx = <T = LightsData>(name: string): T => JSON.parse(readFileSync(new URL(`./fixtures/lights-${name}.json`, import.meta.url), 'utf8'))
type Node = VNode<any> | string | number | null | false | undefined | Node[]
function find(v: Node, hit: (n: VNode<any>) => boolean, out: VNode<any>[] = []): VNode<any>[] {
  if (Array.isArray(v)) v.forEach((c) => find(c, hit, out))
  else if (v && typeof v === 'object') { if (hit(v)) out.push(v); find(v.props?.children, hit, out) }
  return out
}
const text = (v: Node): string => (Array.isArray(v) ? v.map(text).join('') : typeof v === 'string' || typeof v === 'number' ? String(v) : v && typeof v === 'object' ? text(v.props?.children) : '')
const has = (n: VNode<any>, c: string) => String(n.props?.class ?? '').split(' ').includes(c)
const view = (data: LightsData | null, o: Partial<Parameters<typeof LightsView>[0]> = {}) => {
  const press = vi.fn(), onOpen = vi.fn(), allOff = vi.fn(), retry = vi.fn()
  const v = LightsView({ data, failed: false, error: '', busy: [], open: null, onOpen, press, allOff, retry, ...o }) as VNode<any>
  const rows = find(v, (n) => has(n, 'lt-row'))
  const row = (name: string) => rows.find((r) => text(find(r, (n) => has(n, 'lt-name'))).replace(/offline$/, '') === name)!
  return { v, press, onOpen, allOff, retry, rows, row, all: text(v), buttons: find(v, (n) => n.type === 'button'), sw: (name: string) => find(row(name), (n) => has(n, 'switch'))[0] }
}
const OK = fx('ok')

describe('LightsView', () => {
  it('loading', () => expect(view(null).all).toContain('Checking the lights…'))
  it('load failure: the line and a Try again key', () => {
    const { all, buttons, retry } = view(null, { failed: true })
    expect(all).toContain("Couldn't reach the lights. Try again.")
    buttons.find((b) => text(b) === 'Try again')!.props.onClick()
    expect(retry).toHaveBeenCalled()
  })
  it('empty list', () => expect(view(fx('empty')).all).toContain('No lamps found in Govee.'))
  it('not configured', () => { const { all, buttons } = view(fx('not-configured')); expect(all).toContain("Govee isn't connected yet."); expect(buttons).toHaveLength(0) })
  it('one row per lamp: dot, name, 10-segment meter and a switch named after the lamp', () => {
    const { rows, row, sw } = view(OK)
    expect(rows).toHaveLength(5)
    const r = row('Floor Lamp')
    expect(find(r, (n) => has(n, 'lt-dot'))[0].props.style).toEqual({ background: '#0000ff' })
    const segs = find(find(r, (n) => has(n, 'lt-meter'))[0], (n) => has(n, 'hv-seg'))
    expect(segs).toHaveLength(10)
    expect(segs.filter((s) => has(s, 'hv-lit'))).toHaveLength(8)
    expect(sw('Floor Lamp').props).toMatchObject({ role: 'switch', 'aria-checked': true, 'aria-label': 'Floor Lamp', disabled: false })
    expect(sw('Wall light').props['aria-checked']).toBe(false)
  })
  it('the dot: white tint in white mode, a hollow ring when off', () => {
    const { row } = view(OK)
    const dot = (name: string) => find(row(name), (n) => has(n, 'lt-dot'))[0]
    expect(dot('bedroom lamp').props.style).toEqual({ background: '#ffd9a8' })
    expect(has(dot('Wall light'), 'lt-hollow')).toBe(true)
    expect(dot('Wall light').props.style).toBeUndefined()
    expect(lampDot({ ...OK.lamps[1], kelvin: 6500 })).toBe('#dcebff')
  })
  it('a lamp with no brightness has no meter', () => {
    const data = { ...OK, lamps: [{ ...OK.lamps[0], can: { ...OK.lamps[0].can, brightness: false } }] }
    expect(find(view(data).v, (n) => has(n, 'lt-meter'))).toHaveLength(0)
  })
  it('the switch flips the lamp', () => {
    const { sw, press } = view(OK)
    sw('Floor Lamp').props.onClick(); sw('Wall light').props.onClick()
    expect(press.mock.calls).toEqual([[OK.lamps[0], { on: false }], [OK.lamps[2], { on: true }]])
  })
  it('the name is a button that opens its row; only the open row is marked open', () => {
    const closed = view(OK)
    const name = find(closed.row('bedroom lamp'), (n) => has(n, 'lt-name'))[0]
    expect(name.type).toBe('button')
    expect(name.props['aria-expanded']).toBe(false)
    name.props.onClick()
    expect(closed.onOpen).toHaveBeenCalledWith('AA:02')
    const open = view(OK, { open: 'AA:02' })
    expect(open.rows.filter((r) => has(r, 'open'))).toHaveLength(1)
    const again = find(open.row('bedroom lamp'), (n) => has(n, 'lt-name'))[0]
    expect(again.props['aria-expanded']).toBe(true)
    again.props.onClick()
    expect(open.onOpen).toHaveBeenCalledWith(null)
  })
  it('the open row: brightness in steps of 10, twelve named swatches, Warm and Cool', () => {
    const { row, press } = view(OK, { open: 'AA:01' })
    const bs = find(row('Floor Lamp'), (n) => n.type === 'button')
    const by = (l: string) => bs.find((b) => b.props['aria-label'] === l || text(b) === l)!
    by('Floor Lamp dimmer').props.onClick(); by('Floor Lamp brighter').props.onClick()
    const sws = bs.filter((b) => has(b, 'lt-swatch'))
    expect(sws.map((b) => b.props['aria-label'])).toEqual(SWATCHES.map(([n]) => n))
    expect(sws).toHaveLength(12)
    by('red').props.onClick(); by('Warm').props.onClick(); by('Cool').props.onClick()
    expect(press.mock.calls.map((c) => c[1])).toEqual([{ brightness: 70 }, { brightness: 90 }, { colour: 'red' }, { colour: 'warm' }, { colour: 'cool' }])
    expect(sws.filter((b) => has(b, 'lt-picked')).map((b) => b.props['aria-label'])).toEqual(['blue']) // the read-back colour has the ring
  })
  it('white mode picks no swatch', () => {
    const sws = find(view(OK, { open: 'AA:02' }).row('bedroom lamp'), (n) => has(n, 'lt-swatch'))
    expect(sws.filter((b) => has(b, 'lt-picked'))).toHaveLength(0)
  })
  it('an offline lamp: muted row, switch disabled', () => {
    const { row, sw } = view(fx('offline'))
    expect(has(row('Rope Light'), 'lt-offline')).toBe(true)
    expect(text(find(row('Rope Light'), (n) => has(n, 'lt-why')))).toBe('offline')
    expect(sw('Rope Light').props.disabled).toBe(true)
    expect(sw('Floor Lamp').props.disabled).toBe(false)
  })
  it('busy is per row', () => {
    const { sw } = view(OK, { busy: ['AA:01'] })
    expect(sw('Floor Lamp').props.disabled).toBe(true)
    expect(sw('bedroom lamp').props.disabled).toBe(false)
  })
  it('All off at the bottom', () => {
    const { buttons, allOff } = view(OK)
    const last = buttons.at(-1)!
    expect(text(last)).toBe('All off')
    last.props.onClick()
    expect(allOff).toHaveBeenCalled()
    expect(view(OK, { busy: ['all'] }).buttons.every((b) => has(b, 'lt-name') || b.props.disabled)).toBe(true)
  })
  it.each(['error-lamp', 'error-partial-off'])('%s shows the server line as an error notice', (name) => {
    const line = fx<{ error: string }>(name).error
    const [n] = find(view(OK, { error: line }).v, (x) => has(x, 'err'))
    expect(n.props.class).toBe('notice err')
    expect(text(n)).toBe(line)
  })
  it('every control has a name', () => { for (const b of view(OK, { open: 'AA:01' }).buttons) expect(b.props['aria-label'] || text(b)).toBeTruthy() })
})

describe('steps', () => {
  it('brightness stays within 1 to 100', () => { expect(stepBrightness(5, -1)).toBe(1); expect(stepBrightness(100, 1)).toBe(100); expect(stepBrightness(45, 1)).toBe(60); expect(stepBrightness(null, 1)).toBe(60) })
  it('volume stays within 0 to 100', () => { expect(stepVolume(5, -1)).toBe(0); expect(stepVolume(95, 1)).toBe(100); expect(stepVolume(40, 1)).toBe(50) })
})

describe('lights on the Music & lights tile', () => {
  const today = { reminders: [], tasks: [], logs: [], kcalToday: 0 } as never
  const paused = { connected: true, playing: false, device: null, track: null } as const
  const tile = (lights: LightsData | null | undefined, music: SpotifyStatus | null = paused) => { const t = tiles(today, 'life', { now: 0, music, lights }).find((x) => x.id === 'music')!; return [t.label, t.big, t.small] }
  it('is a card on the music page, not a tile', () => { expect(TILE_IDS.life).not.toContain('lights'); expect(TILE_IDS.life).toHaveLength(13); expect(LIFE_PAGES.music).toEqual(['music', 'lights']) })
  it('lamps data in: the small line counts the lamps that are on', () => {
    expect(tile(OK)).toEqual(['Music & lights', '–', '3 lamps on'])
    expect(tile({ ...OK, lamps: OK.lamps.slice(0, 1) })[2]).toBe('1 lamp on')
    expect(tile(fx('all-off'))[2]).toBe('0 lamps on')
    expect(tile(OK, null)).toEqual(['Music & lights', '–', '3 lamps on'])
  })
  it('no lamps data: no lamps line', () => { for (const l of [fx('not-configured'), null, undefined]) expect(tile(l)).toEqual(['Music & lights', '–', 'paused']) })
})
