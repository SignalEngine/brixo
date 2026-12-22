import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// G2: DeskScreen drives the face from the emotion director. Same hook mock as desk-screen.test.ts.
const hk = vi.hoisted(() => ({ slots: [] as unknown[], idx: 0, effects: [] as (() => unknown)[] }))
vi.mock('preact/hooks', () => ({
  useState: (init: unknown) => {
    const i = hk.idx++
    if (!(i in hk.slots)) hk.slots[i] = typeof init === 'function' ? (init as () => unknown)() : init
    return [hk.slots[i], (v: unknown) => { hk.slots[i] = typeof v === 'function' ? (v as (o: unknown) => unknown)(hk.slots[i]) : v }]
  },
  useRef: (init: unknown) => { const i = hk.idx++; if (!(i in hk.slots)) hk.slots[i] = { current: init ?? null }; return hk.slots[i] },
  useEffect: (f: () => unknown) => { hk.effects.push(f) },
}))

import type { VNode } from 'preact'
import { DeskScreen, TAP_GAP_MS } from '../src/desk/DeskScreen'
import { ChatScreen } from '../src/chat/ChatScreen'
import { Director, PICKS, TRIGGER_ONLY, type EmoId } from '../src/desk/emotion'

type V = VNode<any>
const draw = (): V => { hk.idx = 0; hk.effects = []; return ((DeskScreen() as V).props.children as (V | null)[]).filter((x): x is V => !!x)[0] }
const style = () => {
  const vars = new Map<string, string>()
  return { vars, setProperty: (k: string, v: string) => { vars.set(k, v) }, removeProperty: (k: string) => { vars.delete(k) } }
}
type El = { rootStyle: ReturnType<typeof style>; eye: ReturnType<typeof style>; brow: ReturnType<typeof style>; attrs: Set<string>; classes: Set<string> }
let el: El
let play: ReturnType<typeof vi.spyOn>
const played = (): string[] => play.mock.calls.map((c: unknown[]) => c[0] as string)

// A render, then enough time for the loop to see it (it re-checks a stopped face every 200 ms).
const tick = (ms = 250) => { draw(); vi.advanceTimersByTime(ms); draw() }
const fire = (name: string, detail: unknown = {}) => window.dispatchEvent(new CustomEvent(name, { detail }))
const desk = (app: string, extra: object = {}) => fire('desk', { app, muted: false, ...extra })

function mount(search?: string, reduced = false) {
  const hubDesk = search === undefined ? { ready: vi.fn(), toggleMute: vi.fn(), retryCamera: vi.fn(), stopGame: vi.fn(), gameTap: vi.fn() } : undefined
  vi.stubGlobal('window', Object.assign(new EventTarget(), {
    HubDesk: hubDesk, location: { search: search ?? '' }, innerWidth: 400, innerHeight: 800,
    matchMedia: () => ({ matches: reduced }),
    requestAnimationFrame: (f: () => void) => setTimeout(f, 16), cancelAnimationFrame: (t: ReturnType<typeof setTimeout>) => clearTimeout(t),
  }))
  const v = draw()
  const brow = { style: el.brow }
  const eye = { style: el.eye, querySelector: (s: string) => (s === '.desk-brow' ? brow : null) }
  ;((v as any).ref ?? v.props.ref).current = {
    style: el.rootStyle,
    classList: { add: (c: string) => { el.classes.add(c) }, remove: (c: string) => { el.classes.delete(c) }, contains: (c: string) => el.classes.has(c) },
    setAttribute: (k: string) => { el.attrs.add(k) }, removeAttribute: (k: string) => { el.attrs.delete(k) }, hasAttribute: (k: string) => el.attrs.has(k),
    matches: () => true, querySelector: (s: string) => (s === '.desk-eye.r' ? eye : null),
  }
  for (const f of hk.effects) f()
}
function swipe() {
  const p = draw().props
  p.onPointerDown({ clientX: 100, clientY: 100, isPrimary: true })
  p.onPointerUp({ clientX: 300, clientY: 100, isPrimary: true })
}
const driving = () => el.rootStyle.vars.has('--lt')

beforeEach(() => {
  hk.slots = []
  el = { rootStyle: style(), eye: style(), brow: style(), attrs: new Set(), classes: new Set() }
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-13T12:00:00Z'))
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
  play = vi.spyOn(Director.prototype, 'play')
  vi.stubGlobal('__BUILD__', 'abc1234 12:00')
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('the director drives the idle face', () => {
  it('writes the vars inline: root, right eye and its brow, with CSS easing off', () => {
    mount(); tick()
    for (const k of ['--lt', '--lb', '--lr', '--es', '--mx', '--my', '--bo', '--by', '--br', '--tilt', '--lift', '--mox', '--sd', '--sf']) expect(el.rootStyle.vars.has(k), k).toBe(true)
    expect(el.rootStyle.vars.get('--t')).toBe('0ms')
    expect(el.eye.vars.has('--lt')).toBe(true)
    expect(el.brow.vars.has('--by')).toBe(true)
  })
  it('the resting mouth is never frozen', () => {
    mount(); tick()
    const a = el.rootStyle.vars.get('--sd')
    tick(3000)
    expect(el.rootStyle.vars.get('--sd')).not.toBe(a)
  })
  it.each(['thinking', 'speaking', 'error', 'offline'])('app %s: every inline var goes', (app) => {
    mount(); tick(); expect(driving()).toBe(true)
    desk(app); tick()
    expect(el.rootStyle.vars.has('--lt')).toBe(false)
    expect(el.rootStyle.vars.has('--t')).toBe(false)
    expect(el.eye.vars.size).toBe(0)
    expect(el.brow.vars.size).toBe(0)
  })
  it('muted, and the night face: no vars', () => {
    mount(); tick()
    fire('desk', { app: 'waiting', muted: true }); tick()
    expect(driving()).toBe(false)
    desk('waiting'); tick(); expect(driving()).toBe(true)
    vi.setSystemTime(new Date('2026-11-13T23:00:00Z')); fire('desk-flash'); vi.advanceTimersByTime(60_000); tick()
    expect(draw().props['data-face']).toBe('sleepy')
    expect(driving()).toBe(false)
  })
  it('a card opening clears the inline vars, and closing it starts again', () => {
    mount(); tick(); expect(driving()).toBe(true)
    fire('desk-card', { kind: 'weather', state: 'ok', heading: 'Today', lines: ['12 degrees'] }); tick()
    expect(el.rootStyle.vars.has('--lt')).toBe(false)
    vi.advanceTimersByTime(9000); tick()
    expect(driving()).toBe(true)
  })
  it('a running timer show clears them', () => {
    mount(); tick()
    desk('waiting', { timerEndsAt: Date.now() + 60_000 }); tick()
    expect(driving()).toBe(false)
  })
  it.each(['data-move', 'data-motion'])('%s on the face (a wave, a sip, the wake-up story) pauses it', (attr) => {
    mount(); tick()
    el.attrs.add(attr); tick(50)
    expect(driving()).toBe(false)
    el.attrs.delete(attr); tick()
    expect(driving()).toBe(true)
  })
  it('resumes from rest: a half-finished emotion is dropped', () => {
    mount(); tick()
    swipe(); tick(100)
    const current = vi.spyOn(Director.prototype, 'current')
    el.attrs.add('data-move'); tick(50); el.attrs.delete('data-move'); tick()
    expect(current.mock.results.at(-1)?.value).toEqual({ id: null, phase: null })
  })
})

describe('swipes', () => {
  it('one swipe plays tickled, and the CSS tickle act is gone', () => {
    mount(); tick(); swipe()
    expect(played()).toEqual(['tickled'])
    expect(el.attrs.has('data-move')).toBe(false)
    tick(100)
    expect(el.classes.has('chev')).toBe(true) // the lab's > < eyes
  })
  it.each([['tickled', 'chev'], ['giggle', 'joy']] as const)('%s: the .%s class stays on until --sqy has reached the flat line, then goes with the squash', (id, cls) => {
    mount(); tick()
    if (id === 'tickled') swipe()
    else { // a swipe stands in as the trigger: the director is told to play giggle instead
      play.mockRestore()
      const real = Director.prototype.play
      vi.spyOn(Director.prototype, 'play').mockImplementation(function (this: Director, _: EmoId, now: number, sustain?: boolean) { return real.call(this, 'giggle', now, sustain) })
      swipe()
    }
    const seen: [boolean, string | undefined][] = []
    for (let i = 0; i < Math.ceil(Director.chainMs(id) / 16) + 60; i++) { draw(); vi.advanceTimersByTime(16); seen.push([el.classes.has(cls), el.rootStyle.vars.get('--sqy')]) }
    const on = seen.findIndex(([c]) => c), off = seen.findIndex(([c], i) => i > on && !c)
    expect(on).toBeGreaterThanOrEqual(0); expect(off).toBeGreaterThan(on)
    expect(seen[off - 1]).toEqual([true, '0.08'])
    expect(seen[off][1]).toBe('1')
  })
  it('a swipe while tickled plays only counts; once it has ended, the next tickles again', () => {
    mount(); tick(); swipe(); tick(100); swipe()
    expect(played()).toEqual(['tickled'])
    vi.advanceTimersByTime(Director.chainMs('tickled') + 5000); tick(); swipe()
    expect(played()).toEqual(['tickled', 'tickled'])
  })
  it('three swipes play angry, glitch first; the cooldown is the whole chain plus 10 s', () => {
    mount(); tick()
    swipe(); tick(300); swipe(); tick(300); swipe()
    const at = Date.now()
    expect(played()).toEqual(['tickled', 'angry'])
    tick(100)
    expect(el.classes.has('glitch')).toBe(true)
    expect(el.attrs.has('data-glitch')).toBe(true)
    tick(800)
    expect(el.classes.has('glitch')).toBe(false)
    expect(el.attrs.has('data-glitch')).toBe(false)
    const cool = Director.chainMs('angry') + 10_000
    vi.setSystemTime(at + cool - 100); swipe()
    expect(played()).toEqual(['tickled', 'angry'])
    vi.setSystemTime(at + cool + 100); swipe()
    expect(played()).toEqual(['tickled', 'angry', 'tickled'])
  })
  it('a card cuts a glitch: the class and the attribute go with the vars', () => {
    mount(); tick()
    swipe(); swipe(); swipe(); tick(100)
    fire('desk-card', { kind: 'weather', state: 'ok', heading: 'Today', lines: ['12 degrees'] }); tick()
    expect(el.classes.has('glitch')).toBe(false)
    expect(el.attrs.has('data-glitch')).toBe(false)
  })
})

describe('listening', () => {
  it('plays listening, holds as long as the face listens, then exits per its pick', () => {
    mount(); tick()
    const frame = vi.spyOn(Director.prototype, 'frame')
    const now = () => (frame.mock.contexts.at(-1) as Director).current() // the instance that draws
    desk('listening'); tick()
    expect(played()).toEqual(['listening'])
    expect(play.mock.calls[0][2]).toBe(true)
    tick((PICKS.listening.hold + 6) * 1000)
    expect(now()).toEqual({ id: 'listening', phase: 'hold' })
    expect(played()).toEqual(['listening'])
    desk('waiting'); tick()
    expect(now()).toEqual({ id: 'listening', phase: 'exit' })
  })
})

describe('here and away', () => {
  it('away then back plays greet, once', () => {
    mount(); tick()
    fire('desk-seen'); tick()
    expect(played()).not.toContain('greet')
    tick(61_000)
    fire('desk-seen'); tick(500)
    expect(played().filter((id) => id === 'greet')).toHaveLength(1)
  })
  it('with no camera at all he is here: random emotions play, never a trigger-only one, 25-60 s apart', () => {
    vi.mocked(Math.random).mockRestore()
    let seed = 7
    vi.spyOn(Math, 'random').mockImplementation(() => (seed = (seed * 48271) % 2147483647) / 2147483647)
    mount()
    const at: number[] = []
    for (let i = 0; i < 1200; i++) { const n = play.mock.calls.length; tick(500); if (play.mock.calls.length > n) at.push(i * 500) }
    expect(at.length).toBeGreaterThan(5)
    for (const id of played()) expect(TRIGGER_ONLY).not.toContain(id)
    for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1] - Director.chainMs(played()[i - 1] as EmoId)).toBeGreaterThanOrEqual(24_000)
  })
  it('nobody seen for over a minute: no random emotions', () => {
    mount(); fire('desk-seen'); tick(61_000)
    play.mockClear()
    for (let i = 0; i < 400; i++) tick(500)
    expect(played()).toEqual([])
  })
})

describe('after a reply', () => {
  const reply = (mood: string) => { desk('speaking'); fire('desk-mood', { mood }); tick(); desk('waiting'); tick() }
  it.each([['happy', 'greet'], ['excited', 'giggle'], ['proud', 'proud'], ['thinking', 'thinking'], ['curious', 'curious'], ['surprised', 'surprised'], ['sorry', 'sad'], ['worried', 'sad'], ['sleepy', 'yawn'], ['dead', 'glitch']])('%s plays %s, and the CSS mood is not held', (mood, id) => {
    mount(); tick(); reply(mood)
    expect(played()).toEqual([id])
    expect(draw().props['data-mood']).toBeUndefined()
  })
  it('calm plays nothing', () => {
    mount(); tick(); reply('calm')
    expect(played()).toEqual([])
    expect(draw().props['data-mood']).toBeUndefined()
  })
  it.each([['happy', 'greet'], ['sorry', 'sad']])('%s: the phone listens for a follow-up first (speaking, listening, waiting), then %s plays (review-gate P1)', (mood, id) => {
    mount(); tick()
    desk('speaking'); fire('desk-mood', { mood }); tick()
    desk('listening'); for (let i = 0; i < 24; i++) tick(250) // the 6 s follow-up listen
    desk('waiting'); tick()
    expect(played()).toEqual(['listening', id])
  })
  it('a follow-up he speaks is a new turn: the old reply mood is dropped', () => {
    mount(); tick()
    desk('speaking'); fire('desk-mood', { mood: 'happy' }); tick()
    desk('listening'); tick(); desk('thinking'); tick(); desk('waiting'); tick()
    expect(played()).toEqual(['listening'])
  })
  it('the talking face keeps the CSS mood', () => {
    mount(); tick(); desk('speaking'); fire('desk-mood', { mood: 'proud' }); tick()
    expect(draw().props['data-mood']).toBe('proud')
    expect(played()).toEqual([])
  })
})

describe('other moves wait for a director emotion (review-gate P2)', () => {
  it('control: a wave on the resting face is waved back', () => {
    mount(); tick()
    fire('desk-gesture', { kind: 'wave' })
    expect(el.attrs.has('data-move')).toBe(true)
  })
  it('a wave at the camera during the angry chain does not take the face', () => {
    mount(); tick(); swipe(); tick(100); swipe(); tick(100); swipe(); tick(100)
    expect(played()).toContain('angry')
    fire('desk-gesture', { kind: 'wave' })
    expect(el.attrs.has('data-move')).toBe(false)
  })
})

describe('taps (Robin 2026-11-30): 1 = a poke, 2 = sleep, 3 = the menu', () => {
  const taps = (n: number) => { for (let i = 0; i < n; i++) draw().props.onClick({ detail: 1 }); vi.advanceTimersByTime(TAP_GAP_MS); draw() }
  const app = () => (window as unknown as { HubDesk: Record<string, ReturnType<typeof vi.fn>> }).HubDesk
  it('one tap: a poke from the four, only once the group has closed, and never the same twice running', () => {
    mount(); tick()
    draw().props.onClick({ detail: 1 }); vi.advanceTimersByTime(TAP_GAP_MS - 1)
    expect(played()).toEqual([])
    vi.advanceTimersByTime(1)
    expect(played()).toHaveLength(1)
    for (let i = 0; i < 2; i++) { tick(4000); taps(1) }
    const p = played()
    for (const id of p) expect(['giggle', 'surprised', 'eyeroll', 'tickled']).toContain(id)
    expect(p[1]).not.toBe(p[0]); expect(p[2]).not.toBe(p[1])
    expect(app().toggleMute).not.toHaveBeenCalled()
  })
  it('four single taps inside 10 s: he has had enough (angry)', () => {
    mount(); tick()
    for (let i = 0; i < 4; i++) { taps(1); tick(1500) }
    expect(played().at(-1)).toBe('angry')
  })
  it('a swipe inside a tap group ends it: tickled stays, no poke after it', () => {
    mount(); tick()
    draw().props.onClick({ detail: 1 }); vi.advanceTimersByTime(150); swipe(); vi.advanceTimersByTime(TAP_GAP_MS); draw()
    expect(played()).toEqual(['tickled'])
  })
  it('two taps: sleep (the app mutes), no poke', () => {
    mount(); tick(); taps(2)
    expect(app().toggleMute).toHaveBeenCalledTimes(1); expect(played()).toEqual([])
  })
  it('asleep, one tap wakes him at once, with no wait for the group', () => {
    mount(); tick(); desk('waiting', { muted: true }); tick()
    draw().props.onClick({ detail: 1 })
    expect(app().toggleMute).toHaveBeenCalledTimes(1)
  })
  it('three taps: the menu, when the phone can open it; not a poke or a mute', () => {
    mount(); tick(); Object.assign(app(), { toMenu: vi.fn(), canMenu: vi.fn(() => true) })
    taps(3)
    expect(app().toMenu).toHaveBeenCalledTimes(1); expect(app().toggleMute).not.toHaveBeenCalled(); expect(played()).toEqual([])
  })
  it('three taps when the phone cannot open the menu (canMenu false): undock', () => {
    mount(); tick(); Object.assign(app(), { toMenu: vi.fn(), canMenu: vi.fn(() => false), dock: vi.fn() })
    taps(3)
    expect(app().dock).toHaveBeenCalledTimes(1); expect(app().dock).toHaveBeenCalledWith(false)
    expect(app().toMenu).not.toHaveBeenCalled(); expect(app().toggleMute).not.toHaveBeenCalled()
  })
})

describe('the retired idle life', () => {
  it('ten minutes of the idle face: no old move, sass look or CSS blink', () => {
    vi.mocked(Math.random).mockRestore()
    let seed = 11
    vi.spyOn(Math, 'random').mockImplementation(() => (seed = (seed * 48271) % 2147483647) / 2147483647)
    mount()
    const seenClasses = new Set<string>()
    for (let i = 0; i < 2400; i++) {
      tick(250)
      for (const c of el.classes) seenClasses.add(c)
      expect(draw().props['data-mood']).toBeUndefined()
      expect(el.attrs.has('data-motion')).toBe(false)
    }
    for (const c of ['blink', 'blink2', 'perk', 'yawn', 'wink', 'hum', 'daydream', 'sigh', 'doze', 'freeze']) expect(seenClasses, c).not.toContain(c)
  })
})

describe('?emo= and ?away=1 (plain browser)', () => {
  it('?emo=<id> plays it on load', () => {
    mount('?desk=1&emo=smirk'); tick()
    expect(played()).toEqual(['smirk'])
  })
  it('an unknown id plays nothing', () => {
    mount('?desk=1&emo=nope'); tick()
    expect(played()).toEqual([])
  })
  it('?away=1: no random emotions', () => {
    mount('?desk=1&away=1')
    for (let i = 0; i < 400; i++) tick(500)
    expect(played()).toEqual([])
  })
})

describe('the loop and its mark on the root', () => {
  const frames = () => vi.spyOn(window as unknown as { requestAnimationFrame: (f: () => void) => unknown }, 'requestAnimationFrame')
  it('data-emo is on the root exactly while the director writes the face', () => {
    mount(); tick()
    expect(el.attrs.has('data-emo')).toBe(true)
    desk('thinking'); tick(); expect(el.attrs.has('data-emo')).toBe(false)
    desk('waiting'); tick(); expect(el.attrs.has('data-emo')).toBe(true)
  })
  it.each([['thinking', {}], ['speaking', {}], ['error', {}], ['waiting', { muted: true }]])('app %s %j: no frame is asked for', (app, extra) => {
    mount(); const raf = frames(); tick(1000)
    expect(raf.mock.calls.length).toBeGreaterThan(30)
    desk(app as string, extra); tick()
    raf.mockClear(); vi.advanceTimersByTime(3000)
    expect(raf).not.toHaveBeenCalled()
  })
  it('reduced motion: the face is still driven (brain decision 7)', () => {
    mount(undefined, true); tick()
    expect(driving()).toBe(true)
    const a = el.rootStyle.vars.get('--sd'); tick(3000)
    expect(el.rootStyle.vars.get('--sd')).not.toBe(a)
  })
})

describe('moods pause the director (brain decision 9)', () => {
  it('a day reaction: its CSS mood has the face alone, then the director comes back', () => {
    mount(); tick()
    fire('desk-react', { mood: 'proud', text: 'Goal hit' }); tick()
    expect(draw().props['data-mood']).toBe('proud')
    expect(driving()).toBe(false)
    expect(el.attrs.has('data-emo')).toBe(false)
    tick(3500); tick()
    expect(draw().props['data-mood']).toBeUndefined()
    expect(driving()).toBe(true)
  })
  it('?face=<mood> preview: never driven', () => {
    mount('?desk=1&face=happy'); tick(); tick(2000)
    expect(draw().props['data-mood']).toBe('happy')
    expect(driving()).toBe(false)
  })
  it('the away face is not a mood: the director keeps it', () => {
    mount(); tick(); fire('desk-away'); tick()
    expect(draw().props['data-mood']).toBe('sleepy')
    expect(driving()).toBe(true)
  })
})

describe('who blinks (brain decision 3)', () => {
  const blinks = (ms: number) => { let n = 0, was = false; for (let t = 0; t < ms; t += 100) { vi.advanceTimersByTime(100); draw(); const on = el.classes.has('blink') || el.classes.has('blink2'); if (on && !was) n++; was = on } return n }
  it('director off on the idle face (a timer): the clock blinks', () => {
    mount(); desk('waiting', { timerEndsAt: Date.now() + 120_000 }); tick(2000)
    expect(driving()).toBe(false)
    expect(blinks(30_000)).toBeGreaterThanOrEqual(3)
  })
  it('director on: the clock never blinks', () => {
    mount(); tick(2000)
    expect(driving()).toBe(true)
    expect(blinks(30_000)).toBe(0)
  })
})

describe('a reply that ends under a cover (brain decision 11)', () => {
  // she speaks, then a 'proud' reply ends while a timer show has the face
  const underTimer = (coverMs: number) => {
    mount(); tick(); desk('speaking'); fire('desk-mood', { mood: 'proud' }); tick()
    desk('waiting', { timerEndsAt: Date.now() + coverMs }); tick()
    expect(driving()).toBe(false)
    expect(draw().props['data-mood']).toBeUndefined()
  }
  it('the cover ends within 10 s: its emotion plays then', () => {
    underTimer(5000); expect(played()).toEqual([])
    tick(5200); tick()
    expect(played()).toEqual(['proud'])
  })
  it('the cover ends later than 10 s: dropped', () => {
    underTimer(12_000)
    tick(12_200); tick(); tick()
    expect(driving()).toBe(true)
    expect(played()).not.toContain('proud')
  })
  it('a new turn drops it', () => {
    underTimer(5000)
    desk('thinking'); tick(); desk('waiting'); tick()
    expect(played()).toEqual([])
  })
})

describe('one greet, with the face-ID check (brain decision 10)', () => {
  const see = (who?: unknown) => fire('desk-seen', who === undefined ? { x: 0 } : { x: 0, who })
  const back = (who?: unknown, mounted = false) => { if (!mounted) mount(); tick(); see(who); tick(61_000); play.mockClear(); see(who); tick(500); tick() }
  const greets = () => played().filter((id) => id === 'greet').length
  // the whole drawn tree as text, for the caption
  const screen = () => { hk.idx = 0; hk.effects = []; return JSON.stringify(DeskScreen(), (k, v) => (k === '__v' || k === '__' || k === '__o' || k === 'ref' ? undefined : v)) }
  it.each([[undefined, 'Hi, Robin'], ['Sam', 'Hi, Sam']])('who %j: the director greets once, captioned %s, with no old CSS hop', async (who, text) => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ owner: 'Robin' }) }))) // the owner's name arrives with the status poll
    mount(); await vi.advanceTimersByTimeAsync(0)
    back(who, true)
    expect(greets()).toBe(1)
    expect(el.classes.has('greet')).toBe(false)
    expect(screen()).toContain(text)
  })
  it('a stranger: no greet', () => { back(false); expect(greets()).toBe(0) })
  it('not known yet: it waits for desk-who', () => {
    back(null); expect(greets()).toBe(0)
    fire('desk-who', { name: 'Robin' }); tick(500)
    expect(greets()).toBe(1)
  })
  it('not known yet, then a stranger: no greet', () => {
    back(null); fire('desk-who', { name: null }); tick(500); tick(2000)
    expect(greets()).toBe(0)
  })
  it('he is listening: dropped, not queued', () => {
    mount(); tick(); see('Robin'); tick(61_000); play.mockClear()
    desk('listening'); tick(); see('Robin'); tick(500); desk('waiting'); tick(2000); tick()
    expect(greets()).toBe(0)
  })
  it('a card is up: dropped, not queued', () => {
    mount(); tick(); see('Robin'); tick(61_000); play.mockClear()
    fire('desk-card', { kind: 'picture', state: 'ok', heading: 'Red panda', lines: ['x'], image: '/a' }); tick(); see('Robin'); tick(500)
    for (let i = 0; i < 40; i++) tick(500)
    expect(greets()).toBe(0)
  })
  it('the face is covered (a timer): dropped, not queued', () => {
    mount(); tick(); see('Robin'); tick(61_000); play.mockClear()
    desk('waiting', { timerEndsAt: Date.now() + 3000 }); tick(); see('Robin'); tick(500); tick(4000); tick()
    expect(driving()).toBe(true)
    expect(greets()).toBe(0)
  })
  it('woken by a movement: the wake story and wave are the greeting', () => {
    mount(); tick(); see('Robin'); tick(61_000); play.mockClear()
    fire('desk-wake'); see('Robin'); tick(500); tick(8000); tick()
    expect(greets()).toBe(0)
  })
})

describe('a swipe up from the bottom quarter opens the typing box (path C 3d)', () => {
  const kids = () => { hk.idx = 0; hk.effects = []; return ((DeskScreen() as V).props.children as (V | null)[]).filter((x): x is V => !!x) }
  const chat = () => kids().find((k) => k.type === ChatScreen)
  const drag = (y0: number, y1: number) => { const p = draw().props; p.onPointerDown({ clientX: 200, clientY: y0, isPrimary: true }); p.onPointerUp({ clientX: 200, clientY: y1, isPrimary: true }) }
  it('a low swipe opens the chat and does not tickle', () => {
    mount(); tick()
    expect(chat()).toBeUndefined()
    drag(700, 500)
    expect(chat()).toBeDefined()
    expect(played()).toEqual([])
  })
  it('a high swipe tickles as before and opens no chat', () => {
    mount(); tick()
    drag(300, 100)
    expect(chat()).toBeUndefined()
    expect(played()).toEqual(['tickled'])
  })
  it('Back closes the chat first', () => {
    mount(); tick(); drag(700, 500)
    expect(chat()).toBeDefined()
    fire('desk-back')
    expect(chat()).toBeUndefined()
  })
  it('the chat has Undock on an app that can dock, and none on one that cannot', () => {
    mount(); tick(); drag(700, 500)
    expect(chat()!.props.onUndock).toBeUndefined()
    const dock = vi.fn(); (window as any).HubDesk.dock = dock
    chat()!.props.onUndock()
    expect(dock).toHaveBeenCalledWith(false)
  })
  it('the chat Talk key closes it and starts the bridge talk', () => {
    mount(); tick(); drag(700, 500)
    const talk = vi.fn(); (window as any).HubDesk.talk = talk
    chat()!.props.onTalk()
    expect(talk).toHaveBeenCalledOnce()
    expect(chat()).toBeUndefined()
  })
  it('the face does nothing behind the chat: no tickle from a second swipe', () => {
    mount(); tick(); drag(700, 500); drag(300, 100)
    expect(played()).toEqual([])
  })
})
