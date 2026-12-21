import { describe, expect, it, vi } from 'vitest'
import type { VNode } from 'preact'
import { Card as CardView, clock } from '../src/desk/Card'
import { previewCard } from '../src/desk/cardPreview'
import type { Card } from '../src/desk/faceState'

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
const draw = (card: Card, o: { endsAt?: number; now?: number; onClose?: () => void; onImageError?: () => void; leaving?: boolean; dotsLeaving?: boolean } = {}) =>
  CardView({ card, endsAt: o.endsAt, now: o.now ?? 0, onClose: o.onClose ?? (() => {}), onImageError: o.onImageError ?? (() => {}), leaving: o.leaving, dotsLeaving: o.dotsLeaving }) as V
const cls = (c: string) => (x: V) => x.props?.class === c
const KINDS = ['calendar', 'meal', 'tasks', 'timer', 'reminder', 'weather', 'picture'] as const

describe('Card', () => {
  it.each(KINDS)('%s: a button with one heading and at most 5 lines', (kind) => {
    const v = draw({ kind, state: 'ok', heading: 'Heading', lines: Array.from({ length: 9 }, (_, i) => `line ${i}`) })
    expect(v.type).toBe('button'); expect(v.props.class).toBe('desk-card')
    expect(v.props['aria-label']).toBeUndefined() // the card's own text is what a screen reader reads
    expect(v.props['data-kind']).toBe(kind); expect(v.props['data-state']).toBe('ok')
    expect(all(v, cls('desk-card-heading'))).toHaveLength(1)
    expect(all(v, cls('desk-card-line')).length).toBeLessThanOrEqual(5)
  })
  it('a 9-line card draws 5', () => {
    expect(all(draw({ kind: 'tasks', state: 'ok', heading: 'Tasks', lines: Array.from({ length: 9 }, (_, i) => `t${i}`) }), cls('desk-card-line')).map(text)).toEqual(['t0', 't1', 't2', 't3', 't4'])
  })
  it('loading: the heading and three dots', () => {
    const v = draw({ kind: 'weather', state: 'loading', heading: 'Weather', lines: [] })
    expect(text(find(v, cls('desk-card-heading')))).toBe('Weather')
    expect(all(find(v, cls('desk-card-dots')), (x) => x.type === 'i')).toHaveLength(3)
    expect(text(find(v, (x) => x.props?.class === 'sr'))).toBe('Loading')
  })
  it.each([['empty', 'Nothing else today'], ['error', 'Calendar not connected']] as const)('%s: one quiet line', (state, line) => {
    const v = draw({ kind: 'calendar', state, heading: 'Today', lines: [line] })
    expect(all(v, cls('desk-card-note')).map(text)).toEqual([line])
    expect(all(v, cls('desk-card-line'))).toHaveLength(0)
  })
  it('a closing card is marked data-leaving (the CSS fades it); an open one is not', () => {
    const c: Card = { kind: 'tasks', state: 'ok', heading: 'Tasks', lines: ['one'] }
    expect(draw(c, { leaving: true }).props['data-leaving']).toBe('')
    expect(draw(c).props['data-leaving']).toBeUndefined()
  })
  it('dots on their way out are drawn beside the new lines, marked data-leaving, and no longer say Loading', () => {
    const v = draw({ kind: 'weather', state: 'ok', heading: 'Weather', lines: ['Now 9°C'] }, { dotsLeaving: true })
    const dots = find(v, cls('desk-card-dots'))!
    expect(dots.props['data-leaving']).toBe(''); expect(dots.props['aria-hidden']).toBe('true')
    expect(find(dots, (x) => x.props?.class === 'sr')).toBeNull()
    expect(all(v, cls('desk-card-line')).map(text)).toEqual(['Now 9°C'])
    expect(find(draw({ kind: 'weather', state: 'ok', heading: 'Weather', lines: ['Now 9°C'] }), cls('desk-card-dots'))).toBeNull()
    expect(find(draw({ kind: 'weather', state: 'loading', heading: 'Weather', lines: [] }), cls('desk-card-dots'))!.props['data-leaving']).toBeUndefined()
  })
  it('a tap closes it', () => {
    const onClose = vi.fn()
    draw({ kind: 'tasks', state: 'ok', heading: 'Tasks', lines: ['one'] }, { onClose }).props.onClick({ stopPropagation: () => {} })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('weather: up to 3 rows of time, temperature and rain, each in its own column', () => {
    const v = draw({ kind: 'weather', state: 'ok', heading: 'Weather', lines: ['Now 9°C, light rain'], rows: [['13:00', '10°C', '40%'], ['15:00', '10°C', '40%'], ['17:00', '9°C', '10%'], ['19:00', '8°C', '5%']] })
    const rows = all(v, cls('desk-card-row'))
    expect(rows).toHaveLength(3)
    expect(all(rows[0], (x) => x.type === 'span' && x.props?.class === undefined).map(text)).toEqual(['13:00', '10°C', '40%'])
  })
  it('picture: the image from Hub with the title as its alt text; a load error is reported', () => {
    const onImageError = vi.fn()
    const v = draw({ kind: 'picture', state: 'ok', heading: 'Red panda', lines: ['Species of mammal in Asia'], image: '/api/desk/picture/abc' }, { onImageError })
    const img = find(v, (x) => x.type === 'img')!
    expect(img.props.src).toBe('/api/desk/picture/abc'); expect(img.props.alt).toBe('Red panda')
    img.props.onError(); expect(onImageError).toHaveBeenCalledTimes(1)
  })
  it('timer: a big countdown from the phone\'s end time; hours when it is an hour or more', () => {
    expect(text(find(draw({ kind: 'timer', state: 'ok', heading: 'Timer', lines: [], seconds: 600 }, { endsAt: 600_000, now: 0 }), cls('desk-card-count')))).toBe('10:00')
    expect(text(find(draw({ kind: 'timer', state: 'ok', heading: 'Timer', lines: [] }, { endsAt: 3_725_000, now: 0 }), cls('desk-card-count')))).toBe('1:02:05')
    expect(text(find(draw({ kind: 'timer', state: 'ok', heading: 'Timer', lines: [], seconds: 0 }, { now: 0 }), cls('desk-card-count')))).toBe('0:00')
  })
  it('"Time\'s up" (sticky) shows the words, not a count', () => {
    const v = draw({ kind: 'timer', state: 'ok', heading: "Time's up", lines: [], sticky: true }, { now: 0 })
    expect(find(v, cls('desk-card-count'))).toBeNull()
    expect(text(find(v, cls('desk-card-heading')))).toBe("Time's up")
  })
  it('clock', () => { expect([clock(0), clock(999), clock(1000), clock(65_000), clock(3_600_000)]).toEqual(['0:00', '0:01', '0:01', '1:05', '1:00:00']) })
})

it('"Camera is off": both lines of the Settings path are shown', () => {
  const v = draw({ kind: 'camera', state: 'error', heading: 'Camera is off', lines: ['Settings > Apps > Brixo', 'Permissions > Camera > Allow'] })
  expect(all(v, cls('desk-card-note')).map(text)).toEqual(['Settings > Apps > Brixo', 'Permissions > Camera > Allow'])
})

describe('previewCard (?card=<kind>&cardState=<state>, plain browser only)', () => {
  it.each(KINDS)('%s has an ok fixture', (kind) => { expect(previewCard(`?desk=1&card=${kind}`, false)).toMatchObject({ kind, state: 'ok' }) })
  it.each(['loading', 'empty', 'error'] as const)('state %s', (state) => { expect(previewCard(`?card=weather&cardState=${state}`, false)).toMatchObject({ kind: 'weather', state }) })
  it('long: 5 lines of 60 characters, to prove the clip', () => {
    const c = previewCard('?card=calendar&cardState=long', false)!
    expect(c.lines).toHaveLength(5); for (const l of c.lines) expect(l).toHaveLength(60)
  })
  it('the picture is an inline image: no network', () => { expect(previewCard('?card=picture', false)!.image).toMatch(/^data:image\/svg\+xml/) })
  it('unknown kind, no param, or the app present: none', () => {
    expect(previewCard('?card=banana', false)).toBeNull(); expect(previewCard('?desk=1', false)).toBeNull(); expect(previewCard('?card=weather', true)).toBeNull()
  })
})

it('the reply card (quiet mode): its text is one line element; the preview has a fixture', () => {
  const v = draw({ kind: 'reply', state: 'ok', heading: '', lines: ['Yes, at half two.'], holdMs: 8000 })
  expect(v.props['data-kind']).toBe('reply')
  expect(all(v, cls('desk-card-line')).map(text)).toEqual(['Yes, at half two.'])
  expect(previewCard('?desk=1&card=reply', false)).toMatchObject({ kind: 'reply', state: 'ok', heading: '' })
  expect(previewCard('?desk=1&card=reply', false)!.lines).toHaveLength(1)
})

describe('previewCard: app cards', () => {
  it('?card=app&app=tasks&cardState=long is the long tasks fixture', () => {
    const c = previewCard('?desk=1&card=app&app=tasks&cardState=long', false)!
    expect(c.kind).toBe('app'); expect(c.app).toBe('tasks'); expect(c.data.tasks).toHaveLength(12)
  })
  it('the app defaults to spa and the state to ok; empty picks the empty fixture', () => {
    expect(previewCard('?desk=1&card=app', false)).toMatchObject({ kind: 'app', app: 'spa', state: 'ok' })
    expect(previewCard('?desk=1&card=app&app=shopping&cardState=empty', false)!.data.items).toEqual([])
  })
  it('hoover has loading and error too', () => {
    expect(previewCard('?desk=1&card=app&app=hoover&cardState=loading', false)).toMatchObject({ kind: 'app', app: 'hoover', state: 'loading', data: { state: null } })
    expect(previewCard('?desk=1&card=app&app=hoover&cardState=error', false)).toMatchObject({ kind: 'app', app: 'hoover', state: 'error' })
  })
  it('an unknown app is no card', () => { expect(previewCard('?desk=1&card=app&app=banana', false)).toBeNull() })
  it('with the app present it is ignored', () => { expect(previewCard('?desk=1&card=app&app=tasks', true)).toBeNull() })
})
