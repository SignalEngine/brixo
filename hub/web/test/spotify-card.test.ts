import { readFileSync } from 'node:fs'
import { describe, it, expect, vi, afterEach } from 'vitest'
import type { VNode } from 'preact'
import { refresher, SpotifyView } from '../src/cards/SpotifyCard'
import { LIFE_PAGES, TILE_IDS, tiles } from '../src/homeView'
import { landing } from '../src/landing'
import type { SpotifyStatus } from '../src/types'

const fx = <T = SpotifyStatus>(name: string): T => JSON.parse(readFileSync(new URL(`./fixtures/spotify-${name}.json`, import.meta.url), 'utf8'))
type Node = VNode<any> | string | number | null | false | undefined | Node[]
function find(v: Node, hit: (n: VNode<any>) => boolean, out: VNode<any>[] = []): VNode<any>[] {
  if (Array.isArray(v)) v.forEach((c) => find(c, hit, out))
  else if (v && typeof v === 'object') { if (hit(v)) out.push(v); find(v.props?.children, hit, out) }
  return out
}
const text = (v: Node): string => (Array.isArray(v) ? v.map(text).join('') : typeof v === 'string' || typeof v === 'number' ? String(v) : v && typeof v === 'object' ? text(v.props?.children) : '')
const view = (status: SpotifyStatus | null, o: Partial<Parameters<typeof SpotifyView>[0]> = {}) => {
  const press = vi.fn(), onQuery = vi.fn(), retry = vi.fn()
  const v = SpotifyView({ status, failed: false, busy: false, error: '', query: '', onQuery, press, retry, ...o }) as VNode<any>
  const buttons = find(v, (n) => n.type === 'button')
  return { v, press, onQuery, retry, buttons, all: text(v), byLabel: (l: string) => buttons.find((b) => b.props['aria-label'] === l), cls: (c: string) => find(v, (n) => String(n.props?.class ?? '').split(' ').includes(c)) }
}

describe('SpotifyView', () => {
  it('loading', () => expect(view(null).all).toContain('Checking Spotify…'))
  it('load failure: the line and a Try again key', () => {
    const { all, buttons, retry } = view(null, { failed: true })
    expect(all).toContain("Couldn't reach Spotify. Try again.")
    buttons.find((b) => text(b) === 'Try again')!.props.onClick()
    expect(retry).toHaveBeenCalled()
  })
  it('not connected: the line and a Connect link to the login route, no other control', () => {
    const { v, all, buttons } = view(fx('not-connected'))
    expect(all).toContain("Spotify isn't connected yet.")
    const [a] = find(v, (n) => n.type === 'a')
    expect(a.props).toMatchObject({ class: 'key go', href: '/api/spotify/login' })
    expect(text(a)).toBe('Connect Spotify')
    expect(buttons).toHaveLength(0)
  })
  it('refresh revoked: back to Connect with the signed-out line', () => {
    const { v, all } = view(fx('signed-out'))
    expect(all).toContain('Spotify signed out — connect again.')
    expect(find(v, (n) => n.type === 'a')[0].props.href).toBe('/api/spotify/login')
  })
  it('playing: title, artist and device in a polite live LCD; the equaliser runs', () => {
    const { all, cls } = view(fx('playing'))
    const [lcd] = cls('hv-display')
    expect(lcd.props['aria-live']).toBe('polite')
    expect(text(cls('sp-title'))).toBe('So What')
    expect(text(cls('sp-artist'))).toBe('Miles Davis')
    expect(text(cls('hv-line'))).toBe('Galaxy Fold')
    expect(cls('sp-on')).toHaveLength(1)
    expect(cls('sp-eq')[0].props['aria-hidden']).toBe('true')
    expect(find(cls('sp-eq')[0], (n) => n.type === 'i')).toHaveLength(3)
    expect(all).not.toContain('Open Spotify on a device first.')
  })
  it('the title block is keyed on the track id, so a new track fades in', () => {
    expect(view(fx('playing')).cls('sp-now')[0].key).toBe('4vLYewWIvqHfKtJDk8c8tq')
    expect(view(fx('playing-next')).cls('sp-now')[0].key).toBe('1YQWosTIljIvxAgHWTp7KP')
  })
  it('paused: the equaliser is still and the middle key says Play', () => {
    const { cls, byLabel, press } = view(fx('paused'))
    expect(cls('sp-on')).toHaveLength(0)
    expect(byLabel('Pause')).toBeUndefined()
    byLabel('Play')!.props.onClick()
    expect(press).toHaveBeenCalledWith({ cmd: 'play' })
  })
  it('transport keys: Previous, Pause, Next, each with an icon and no emoji', () => {
    const { byLabel, press, cls } = view(fx('playing'))
    for (const l of ['Previous', 'Pause', 'Next']) byLabel(l)!.props.onClick()
    expect(press.mock.calls).toEqual([[{ cmd: 'previous' }], [{ cmd: 'pause' }], [{ cmd: 'next' }]])
    const keys = find(cls('sp-keys')[0], (n) => n.type === 'button')
    expect(keys).toHaveLength(3)
    for (const k of keys) { expect(find(k, (n) => typeof n.type === 'function' && 'name' in n.props)).toHaveLength(1); expect(text(k)).toBe('') } // one icon component, no text or emoji
  })
  it('volume: steps of 10 with the level in the labels and a 10-segment meter', () => {
    const { byLabel, press, cls } = view(fx('playing'))
    byLabel('Volume down, now 40%')!.props.onClick(); byLabel('Volume up, now 40%')!.props.onClick()
    expect(press.mock.calls).toEqual([[{ cmd: 'volume', volume: 30 }], [{ cmd: 'volume', volume: 50 }]])
    const segs = find(cls('sp-vol')[0], (n) => String(n.props?.class).includes('hv-seg'))
    expect(segs).toHaveLength(10)
    expect(segs.filter((s) => String(s.props.class).includes('hv-lit'))).toHaveLength(4)
  })
  it('a device that cannot set volume: no volume keys, the line instead', () => {
    const { all, buttons } = view(fx('no-volume'))
    expect(all).toContain('Volume is set on the device.')
    expect(buttons.filter((b) => String(b.props['aria-label']).startsWith('Volume'))).toHaveLength(0)
  })
  it('nothing playing', () => {
    const { all, byLabel } = view(fx('nothing-playing'))
    expect(all).toContain('Nothing playing.')
    expect(byLabel('Play')!.props.disabled).toBe(false)
  })
  it('no device: every key disabled and the line that says what to do', () => {
    const { all, buttons } = view(fx('no-device'))
    expect(all).toContain('Open Spotify on a device first.')
    expect(buttons.length).toBeGreaterThanOrEqual(4)
    for (const b of buttons) expect(b.props.disabled, text(b) || b.props['aria-label']).toBe(true)
  })
  it('busy: every key disabled', () => { for (const b of view(fx('playing'), { busy: true, query: 'jazz' }).buttons) expect(b.props.disabled).toBe(true) })
  it('search: a labelled input; Enter or the Play key sends play with the query', () => {
    const { v, press, buttons } = view(fx('playing'), { query: '  some jazz ' })
    const [label] = find(v, (n) => n.type === 'label')
    expect(text(label)).toBe('Play something')
    expect(find(label, (n) => n.type === 'input')).toHaveLength(1)
    const play = buttons.find((b) => text(b) === 'Play')!
    expect(play.props.type).toBe('submit')
    const preventDefault = vi.fn()
    find(v, (n) => n.type === 'form')[0].props.onSubmit({ preventDefault })
    expect(preventDefault).toHaveBeenCalled()
    expect(press).toHaveBeenCalledWith({ cmd: 'play', query: 'some jazz' })
  })
  it('search: an empty box sends nothing', () => {
    const { v, press, buttons } = view(fx('playing'), { query: '  ' })
    expect(buttons.find((b) => text(b) === 'Play')!.props.disabled).toBe(true)
    find(v, (n) => n.type === 'form')[0].props.onSubmit({ preventDefault: () => {} })
    expect(press).not.toHaveBeenCalled()
  })
  it.each(['error-403', 'error-429', 'error-not-found'])('%s shows the server line as an error notice', (name) => {
    const line = fx<{ error: string }>(name).error
    const [n] = view(fx('playing'), { error: line }).cls('err')
    expect(n.props.class).toBe('notice err')
    expect(text(n)).toBe(line)
  })
  it('every control has a name', () => {
    for (const s of ['playing', 'paused', 'no-device', 'no-volume', 'nothing-playing', 'long-title']) for (const b of view(fx(s)).buttons) expect(b.props['aria-label'] || text(b), s).toBeTruthy()
  })
})

describe('music tile', () => {
  const today = { reminders: [], tasks: [], logs: [], kcalToday: 0 } as never
  const tile = (music: SpotifyStatus | null | undefined) => { const t = tiles(today, 'life', { now: 0, music }).find((x) => x.id === 'music')!; return [t.label, t.big, t.small] }
  it('is a Life tile; its page holds Spotify then the lamps', () => { expect(TILE_IDS.life).toContain('music'); expect(LIFE_PAGES.music).toEqual(['music', 'lights']) })
  it('not connected', () => expect(tile(fx('not-connected'))).toEqual(['Music & lights', '–', 'not connected']))
  it('idle', () => expect(tile(fx('paused'))).toEqual(['Music & lights', '–', 'paused']))
  it('playing: the track, clipped to 18', () => {
    expect(tile(fx('playing'))).toEqual(['Music & lights', 'Playing', 'So What'])
    expect(tile(fx('long-title'))[2]).toBe('Symphony No. 9 in…')
  })
  it('error and not answered yet', () => { expect(tile(null)).toEqual(['Music & lights', '–', "can't check"]); expect(tile(undefined)).toEqual(['Music & lights', '–', 'checking']) })
})

describe('landing (?tile=)', () => {
  it.each([['ok', 'Spotify connected.'], ['denied', 'Spotify connect was cancelled.'], ['expired', 'That link expired — tap Connect again.']])('spotify=%s', (word, line) => {
    expect(landing(`?tile=music&spotify=${word}`)).toEqual({ tile: 'music', text: line })
  })
  it('lights opens the music page (the lamps are a card on it), with no line', () => { expect(landing('?tile=lights')).toEqual({ tile: 'music', text: null }); expect(landing('?tile=lights&spotify=ok')).toEqual({ tile: 'music', text: null }) })
  it('a Life tile with no result opens with no line', () => expect(landing('?tile=water&spotify=ok')).toEqual({ tile: 'water', text: null }))
  it('anything else opens nothing', () => { for (const q of ['', '?lily=1', '?tile=focus', '?tile=__proto__', '?tile=', '?spotify=ok']) expect(landing(q), q).toBeNull() })
  it('round=1 asks for a short round, only on the Russian tile', () => {
    expect(landing('?tile=russian&round=1')).toEqual({ tile: 'russian', text: null, round: true })
    expect(landing('?tile=russian')).toEqual({ tile: 'russian', text: null })
    expect(landing('?tile=russian&round=0')).toEqual({ tile: 'russian', text: null })
    expect(landing('?tile=music&round=1')).toEqual({ tile: 'music', text: null })
  })
  it('an unknown result word shows no line', () => expect(landing('?tile=music&spotify=<b>x</b>')).toEqual({ tile: 'music', text: null }))
})

describe('refresher (the Lights refresh rule)', () => {
  const setup = () => {
    vi.useFakeTimers()
    const doc = { visibilityState: 'visible', listeners: [] as (() => void)[], addEventListener(_: string, f: () => void) { this.listeners.push(f) }, removeEventListener(_: string, f: () => void) { this.listeners = this.listeners.filter((x) => x !== f) } }
    vi.stubGlobal('document', doc)
    const refetch = vi.fn()
    return { doc, refetch, r: refresher(refetch) }
  }
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
  it('refetches 600 ms after an action, once for a burst', () => {
    const { refetch, r } = setup()
    r.after(); vi.advanceTimersByTime(300); r.after(); vi.advanceTimersByTime(599)
    expect(refetch).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(refetch).toHaveBeenCalledTimes(1)
    r.stop()
  })
  it('polls every 10 s while visible, not while hidden', () => {
    const { doc, refetch, r } = setup()
    vi.advanceTimersByTime(20_000)
    expect(refetch).toHaveBeenCalledTimes(2)
    doc.visibilityState = 'hidden'
    vi.advanceTimersByTime(30_000)
    expect(refetch).toHaveBeenCalledTimes(2)
    r.stop()
  })
  it('refetches when he comes back to the page', () => {
    const { doc, refetch, r } = setup()
    doc.visibilityState = 'hidden'; doc.listeners.forEach((f) => f())
    expect(refetch).not.toHaveBeenCalled()
    doc.visibilityState = 'visible'; doc.listeners.forEach((f) => f())
    expect(refetch).toHaveBeenCalledTimes(1)
    r.stop()
  })
  it('stop ends the poll, the pending read-back and the listener', () => {
    const { doc, refetch, r } = setup()
    r.after(); r.stop()
    vi.advanceTimersByTime(60_000)
    expect(doc.listeners).toHaveLength(0)
    expect(refetch).not.toHaveBeenCalled()
  })
})
