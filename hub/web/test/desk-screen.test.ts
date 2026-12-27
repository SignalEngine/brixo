import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Hooks mocked (same idea as books-card.test.ts): state and refs live in slots, effects are run by hand once, like a mount.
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
import { DeskScreen, PARTICLES, TAP_GAP_MS } from '../src/desk/DeskScreen'
import { MOUTH_DELAY_MS } from '../src/desk/mouth'
// Two taps inside TAP_GAP_MS: sleep (the app's mute). One tap is a poke, three the menu (Robin 2026-11-30).
const dbl = (v: VNode<any>, e?: object) => { v.props.onClick(e); v.props.onClick(e); vi.advanceTimersByTime(TAP_GAP_MS) }
import { VISEMES } from '../src/desk/demo'
import { Card as CardView } from '../src/desk/Card'
import { AppCard } from '../src/desk/AppCard'
import { ChatScreen } from '../src/chat/ChatScreen'
import { APP_FIXTURES } from '../src/desk/appFixtures'
import { GamePanel, StartDots } from '../src/desk/GamePanel'
import { TttPanel } from '../src/desk/TttPanel'
import { TTT_DEMO } from '../src/desk/ttt'
import { C4Panel } from '../src/desk/C4Panel'
import { C4_DEMO } from '../src/desk/c4'
import { MenuPanel } from '../src/desk/MenuPanel'
import { CookPanel } from '../src/desk/CookPanel'
import { cookStates, type CookView } from '../src/desk/cook'
import { EdgePanel } from '../src/desk/EdgePanel'
import { DotsPanel } from '../src/desk/DotsPanel'
import { CountdownPanel } from '../src/desk/CountdownPanel'
import { DEMO } from '../src/desk/game'
import { GAME_LINES } from '../src/desk/gameLines'
import { LOOKS, MOODS, type Card } from '../src/desk/faceState'
import { Director, TRIGGER_ONLY } from '../src/desk/emotion'
import type { DeskState } from '../src/desk/faceState'

type V = VNode<any>
const drawAll = (): V[] => { hk.idx = 0; hk.effects = []; return ((DeskScreen() as V).props.children as (V | null)[]).filter((x): x is V => !!x) }
// the face button. A card, when one is open, is drawn beside it (never inside it: no nested buttons).
const draw = (): V => drawAll()[0]
const refOf = (v: V): { current: unknown } => (v as any).ref ?? v.props.ref
function text(v: unknown): string {
  if (v == null || typeof v === 'boolean') return ''
  if (Array.isArray(v)) return v.map(text).join(' ')
  if (typeof v === 'object') return text((v as V).props?.children)
  return String(v)
}
const fire = (name: string, detail: unknown) => window.dispatchEvent(new CustomEvent(name, { detail }))

let setProperty: ReturnType<typeof vi.fn>
let setAttribute: ReturnType<typeof vi.fn>
let removeAttribute: ReturnType<typeof vi.fn>
let attrs: Set<string> // the attributes now on the root, for hasAttribute
let classList: { add: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn>; contains: (c: string) => boolean }
const find = (n: unknown, ok: (x: V) => boolean): V | null => {
  if (n == null || typeof n !== 'object') return null
  if (Array.isArray(n)) { for (const c of n) { const r = find(c, ok); if (r) return r } return null }
  return ok(n as V) ? (n as V) : find((n as V).props?.children, ok)
}
// A plain browser (the design gate): no HubDesk bridge, and an address to read.
const browser = (search: string, app = false) => vi.stubGlobal('window', Object.assign(new EventTarget(), { HubDesk: app ? hubDesk : undefined, matchMedia: () => ({ matches: true }), location: { search } }))
let hubDesk: { ready: ReturnType<typeof vi.fn>; toggleMute: ReturnType<typeof vi.fn>; retryCamera: ReturnType<typeof vi.fn>; stopGame: ReturnType<typeof vi.fn>; gameTap: ReturnType<typeof vi.fn> }
// matches: the one selector the face asks about (the calm idle face with no card), answered from what is drawn now
const matches = (sel: string) => {
  if (sel !== '[data-face="idle"]:not([data-mood]):not([data-card])') throw new Error(`unexpected selector ${sel}`)
  const p = draw().props
  return p['data-face'] === 'idle' && p['data-mood'] === undefined && p['data-card'] === undefined
}
function mount(): V {
  const v = draw()
  refOf(v).current = { style: { setProperty }, classList, setAttribute, removeAttribute, hasAttribute: (k: string) => attrs.has(k), matches }
  for (const f of hk.effects) f()
  return v
}

beforeEach(() => {
  hk.slots = []
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-13T12:00:00Z')) // midday in London: never sleepy unless a test moves the clock
  setProperty = vi.fn()
  attrs = new Set<string>()
  setAttribute = vi.fn((k: string) => { attrs.add(k) })
  removeAttribute = vi.fn((k: string) => { attrs.delete(k) })
  const on = new Set<string>() // the classes now on the root, for classList.contains
  classList = { add: vi.fn((c: string) => { on.add(c) }), remove: vi.fn((c: string) => { on.delete(c) }), contains: (c) => on.has(c) }
  hubDesk = { ready: vi.fn(), toggleMute: vi.fn(), retryCamera: vi.fn(), stopGame: vi.fn(), gameTap: vi.fn() }
  vi.stubGlobal('window', Object.assign(new EventTarget(), { HubDesk: hubDesk, matchMedia: () => ({ matches: true }) }))
  vi.stubGlobal('__BUILD__', 'abc1234 12:00')
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('DeskScreen', () => {
  it('starts idle, and asks the app for the current state on mount', () => {
    const v = mount()
    expect(v.type).toBe('button')
    expect(v.props['data-face']).toBe('idle')
    expect(v.props['aria-pressed']).toBe(false)
    expect(hubDesk.ready).toHaveBeenCalledTimes(1)
  })
  it.each([['waiting', 'idle'], ['listening', 'listening'], ['thinking', 'thinking'], ['speaking', 'talking'], ['nothing', 'nothing'], ['error', 'error'], ['offline', 'offline']] as const)('a desk event with app %s sets data-face %s', (app, face) => {
    mount()
    fire('desk', { app, muted: false } satisfies DeskState)
    expect(draw().props['data-face']).toBe(face)
  })
  it('muted: the muted face, and the button reads as pressed', () => {
    mount()
    fire('desk', { app: 'waiting', muted: true } satisfies DeskState)
    const v = draw()
    expect(v.props['data-face']).toBe('muted')
    expect(v.props['aria-pressed']).toBe(true)
  })
  it('waiting at 23:00 London is sleepy with no clock (idle = face only)', () => {
    vi.setSystemTime(new Date('2026-11-13T23:00:00Z'))
    const v = mount()
    expect(v.props['data-face']).toBe('sleepy')
    expect(text(v)).not.toContain('23:00')
  })
  it('a desk-level event sets --level on the root', () => {
    mount()
    fire('desk-level', 0.5)
    expect(setProperty).toHaveBeenCalledWith('--level', '0.5')
  })
  it('a double tap on the face asks the app to toggle mute (sleep); one tap does not', () => {
    const v = mount()
    v.props.onClick(); vi.advanceTimersByTime(TAP_GAP_MS)
    expect(hubDesk.toggleMute).not.toHaveBeenCalled()
    dbl(v)
    expect(hubDesk.toggleMute).toHaveBeenCalledTimes(1)
  })
  it('shows his words while thinking, the question while one is open, and "Hub offline" when offline', () => {
    mount()
    fire('desk', { app: 'thinking', muted: false, heard: "what's on my calendar" } satisfies DeskState)
    expect(text(draw())).toContain("what's on my calendar")
    fire('desk', { app: 'listening', muted: false, heard: 'old words', ask: 'Add it to Friday?' } satisfies DeskState)
    expect(text(draw())).toContain('Add it to Friday?')
    expect(text(draw())).not.toContain('old words')
    fire('desk', { app: 'offline', muted: false } satisfies DeskState)
    expect(text(draw())).toContain('Hub offline')
  })
  it('no mic icon in any state; muted still shows the orange caption and aria-pressed', () => {
    const find = (n: unknown, ok: (x: V) => boolean): V | null => {
      if (n == null || typeof n !== 'object') return null
      if (Array.isArray(n)) { for (const c of n) { const r = find(c, ok); if (r) return r } return null }
      return ok(n as V) ? (n as V) : find((n as V).props?.children, ok)
    }
    const icon = () => find(draw(), (x) => x.props?.class === 'desk-micdot')
    mount()
    for (const app of ['waiting', 'listening', 'thinking', 'speaking', 'nothing', 'error', 'offline'] as const) {
      fire('desk', { app, muted: false } satisfies DeskState)
      expect(icon(), app).toBeNull()
    }
    fire('desk', { app: 'waiting', muted: true } satisfies DeskState)
    expect(icon()).toBeNull()
    expect(draw().props['aria-pressed']).toBe(true)
    vi.setSystemTime(new Date('2026-11-13T23:00:00Z')); hk.slots = []; mount() // sleepy
    expect(icon()).toBeNull()
  })
  it('holds the state name in a polite live region; the build stamp is data-build only', () => {
    const v = mount()
    const find = (n: unknown, ok: (x: V) => boolean): V | null => {
      if (n == null || typeof n !== 'object') return null
      if (Array.isArray(n)) { for (const c of n) { const r = find(c, ok); if (r) return r } return null }
      return ok(n as V) ? (n as V) : find((n as V).props?.children, ok)
    }
    const live = find(v, (x) => x.props?.['aria-live'] === 'polite')
    expect(text(live)).toBe('Waiting')
    expect(v.props['data-build']).toBe('abc1234 12:00')
  })
})

describe('DeskScreen preview (?face=, for a browser with no app)', () => {
  it.each(['idle', 'listening', 'thinking', 'talking', 'nothing', 'error', 'offline', 'muted', 'sleepy'] as const)('?desk=1&face=%s starts on that face', (f) => {
    browser(`?desk=1&face=${f}`)
    const v = mount()
    expect(v.props['data-face']).toBe(f)
    expect(v.props['aria-pressed']).toBe(f === 'muted')
  })
  it('an unknown or missing face value starts idle', () => {
    browser('?desk=1&face=dancing'); expect(mount().props['data-face']).toBe('idle')
    hk.slots = []; browser('?desk=1'); expect(mount().props['data-face']).toBe('idle')
  })
  it('with the app present the param is ignored: the app owns the state', () => {
    browser('?desk=1&face=muted', true)
    const v = mount()
    expect(v.props['data-face']).toBe('idle')
    expect(v.props['aria-pressed']).toBe(false)
  })
  it('a desk event replaces the preview', () => {
    browser('?desk=1&face=sleepy')
    mount()
    fire('desk', { app: 'listening', muted: false } satisfies DeskState)
    expect(draw().props['data-face']).toBe('listening')
  })
})

describe('DeskScreen bare face', () => {
  it('idle shows no instruction and no visible build stamp; the stamp stays readable as data-build', () => {
    const v = mount()
    expect(find(v, (x) => x.props?.class === 'desk-cue')).toBeNull()
    expect(find(v, (x) => x.props?.class === 'desk-build')).toBeNull()
    expect(text(v)).not.toContain('Hey Jarvis')
    expect(text(v)).not.toContain('abc1234')
    expect(v.props['data-build']).toBe('abc1234 12:00')
  })
})

describe('DeskScreen idle faces are bare', () => {
  it('muted and night show the face only: no clock, no note, no mic icon', () => {
    mount()
    fire('desk', { app: 'waiting', muted: true } satisfies DeskState)
    let v = draw()
    expect(v.props['data-face']).toBe('muted')
    expect(text(v)).not.toMatch(/\d\d:\d\d|Muted/)
    for (const c of ['desk-note', 'desk-clock', 'desk-mic']) expect(find(v, (x) => x.props?.class === c), c).toBeNull()
    vi.setSystemTime(new Date('2026-11-13T23:00:00Z')); hk.slots = []; mount()
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState)
    v = draw()
    expect(v.props['data-face']).toBe('sleepy')
    expect(text(v)).not.toMatch(/\d\d:\d\d/)
  })
})

describe('DeskScreen tap feedback', () => {
  it('a tap marks the face at once, before the app answers, and the mark comes off 120 ms later', () => {
    const v = mount()
    v.props.onClick()
    expect(classList.add).toHaveBeenCalledWith('tap')
    vi.advanceTimersByTime(119)
    expect(classList.remove).not.toHaveBeenCalledWith('tap')
    vi.advanceTimersByTime(1)
    expect(classList.remove).toHaveBeenCalledWith('tap')
  })
  it('a tap in a plain browser (no app) still reacts and does not throw', () => {
    browser('?desk=1')
    const v = mount()
    v.props.onClick()
    expect(classList.add).toHaveBeenCalledWith('tap')
  })
})

describe('DeskScreen tap in a plain browser (no app): a local muted preview', () => {
  it('a double tap shows the muted face with its label, and one tap while asleep wakes him at once', () => {
    browser('?desk=1')
    dbl(mount())
    let v = draw()
    expect(v.props['data-face']).toBe('muted')
    expect(v.props['aria-pressed']).toBe(true)
    v.props.onClick()
    v = draw()
    expect(v.props['data-face']).toBe('idle')
    expect(v.props['aria-pressed']).toBe(false)
  })
  it('from a preview face: a double tap mutes, a tap returns to that face', () => {
    browser('?desk=1&face=listening')
    dbl(mount())
    expect(draw().props['data-face']).toBe('muted')
    draw().props.onClick()
    expect(draw().props['data-face']).toBe('listening')
  })
  it('from ?face=muted a tap unmutes', () => {
    browser('?desk=1&face=muted')
    mount().props.onClick()
    const v = draw()
    expect(v.props['data-face']).toBe('idle')
    expect(v.props['aria-pressed']).toBe(false)
  })
  it('with the app present a double tap only asks the app: the face waits for the app to say', () => {
    const v = mount()
    dbl(v)
    expect(hubDesk.toggleMute).toHaveBeenCalledTimes(1)
    expect(draw().props['data-face']).toBe('idle')
    expect(draw().props['aria-pressed']).toBe(false)
  })
})

describe('DeskScreen idle smile', () => {
  it('the face carries a smile curve beside the talking mouth', () => {
    const v = mount()
    const smile = find(v, (x) => x.props?.class === 'desk-smile')!
    expect(smile.type).toBe('svg')
    expect(smile.props['aria-hidden']).toBe('true')
    expect(smile.props.viewBox).toBe('0 0 32 12') // v2 face (face-design/SPEC.md): one morphing curve, 32 x 12 vmin
    expect(find(v, (x) => x.props?.class === 'desk-mouth')).not.toBeNull()
  })
  it('the idle smile has a gloss stroke on top, like the eyes', () => {
    const v = mount()
    expect(find(v, (x) => x.props?.class === 'desk-sgloss')?.type).toBe('path')
  })
  it('the gloss is a share of the curve and the "o" mouth has a spec dot, like the eyes', () => {
    const v = mount()
    expect(find(v, (x) => x.props?.class === 'desk-sgloss')?.props.pathLength).toBe(100)
    expect(find(v, (x) => x.props?.class === 'desk-tspec')?.type).toBe('circle')
  })
})


describe('DeskScreen moods (v2)', () => {
  const speak = () => fire('desk', { app: 'speaking', muted: false } satisfies DeskState)
  it('a mood from Hub shows while she talks', () => {
    mount()
    fire('desk-mood', { mood: 'proud' }); speak()
    const v = draw()
    expect(v.props['data-mood']).toBe('proud')
    expect(v.props['data-face']).toBe('talking')
  })
  it('after she stops, the bare idle face holds no CSS mood: the director plays it', () => {
    mount()
    fire('desk-mood', { mood: 'happy' }); speak()
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState)
    expect(draw().props['data-mood']).toBeUndefined()
    vi.advanceTimersByTime(4000)
    expect(draw().props['data-mood']).toBeUndefined()
  })
  it('with a card over the face the idle face holds no mood after she stops: the director plays it later (brain decision 11)', () => {
    mount()
    fire('desk-card', { kind: 'picture', state: 'ok', heading: 'Red panda', lines: ['x'], image: '/a' } satisfies Card)
    fire('desk-mood', { mood: 'happy' }); speak()
    expect(draw().props['data-mood']).toBe('happy')
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState)
    expect(draw().props['data-mood']).toBeUndefined()
  })
  it('muted, offline, listening and thinking faces carry no mood', () => {
    mount()
    fire('desk-mood', { mood: 'proud' }); speak()
    fire('desk', { app: 'speaking', muted: true } satisfies DeskState)
    expect(draw().props['data-mood']).toBeUndefined()
    for (const app of ['offline', 'listening', 'thinking', 'error'] as const) {
      fire('desk', { app, muted: false } satisfies DeskState)
      expect(draw().props['data-mood'], app).toBeUndefined()
    }
  })
  it('a mood that arrives while the face is thinking is drawn at once; the reply mood replaces it and speaking keeps it', () => {
    mount()
    const think = () => fire('desk', { app: 'thinking', muted: false } satisfies DeskState)
    think(); expect(draw().props['data-mood']).toBeUndefined()
    fire('desk-mood', { mood: 'worried' })
    expect(draw().props['data-face']).toBe('thinking'); expect(draw().props['data-mood']).toBe('worried')
    fire('desk-mood', { mood: 'proud' }); expect(draw().props['data-mood']).toBe('proud')
    speak(); expect(draw().props['data-face']).toBe('talking'); expect(draw().props['data-mood']).toBe('proud')
  })
  it('the next thinking does not show the last turn\'s mood, even inside the 4 s hold', () => {
    mount()
    const think = () => fire('desk', { app: 'thinking', muted: false } satisfies DeskState)
    think(); fire('desk-mood', { mood: 'worried' }); speak()
    fire('desk', { app: 'listening', muted: false } satisfies DeskState); think()
    expect(draw().props['data-mood']).toBeUndefined()
    fire('desk', { app: 'thinking', muted: false } satisfies DeskState) // a repeat of the same state
    fire('desk-mood', { mood: 'sleepy' }); fire('desk', { app: 'thinking', muted: false } satisfies DeskState)
    expect(draw().props['data-mood']).toBe('sleepy')
    fire('desk', { app: 'thinking', muted: true } satisfies DeskState)
    expect(draw().props['data-mood']).toBeUndefined()
  })
  it('an unknown mood is ignored', () => {
    mount()
    fire('desk-mood', { mood: 'banana' }); speak()
    expect(draw().props['data-mood']).toBeUndefined()
  })
  it('heard nothing uses the "really?" look, and the night face the sleepy look', () => {
    mount()
    fire('desk', { app: 'nothing', muted: false } satisfies DeskState)
    expect(draw().props['data-mood']).toBe('really')
    vi.setSystemTime(new Date('2026-11-13T23:00:00Z')); hk.slots = []
    expect(mount().props['data-mood']).toBe('sleepy')
  })
  it('waking from the night face sets data-wake once, then it comes off', () => {
    vi.setSystemTime(new Date('2026-11-13T23:00:00Z'))
    expect(mount().props['data-wake']).toBeUndefined() // asleep: no wake
    fire('desk', { app: 'listening', muted: false } satisfies DeskState)
    expect(draw().props['data-wake']).toBe('')
    vi.advanceTimersByTime(700)
    expect(draw().props['data-wake']).toBeUndefined()
  })
  it('every change of look flips data-flip (it restarts the reduced-motion fade)', () => {
    const a = mount().props['data-flip']
    fire('desk-mood', { mood: 'proud' }); speak()
    const b = draw().props['data-flip']
    expect(b).not.toBe(a)
    expect(draw().props['data-flip']).toBe(b) // no change of look: no flip
  })
  it('?face=proud in a plain browser: the idle face with that mood', () => {
    browser('?desk=1&face=proud')
    const v = mount()
    expect(v.props['data-face']).toBe('idle'); expect(v.props['data-mood']).toBe('proud')
  })
  it('the face breathes and has its glass plate', () => { expect(mount().props.class).toBe('desk breathing plate') })
})

describe('DeskScreen mouth shapes (v2)', () => {
  it('a desk-mouth event writes data-mouth and --jaw on the root, outside render, one buffer later', () => {
    mount()
    fire('desk-mouth', [0.1, 0.3, 0.6])
    expect(setAttribute).not.toHaveBeenCalledWith('data-mouth', 'wide') // the sound is not out yet
    vi.advanceTimersByTime(MOUTH_DELAY_MS)
    expect(setAttribute).toHaveBeenCalledWith('data-mouth', 'wide')
    expect(setProperty).toHaveBeenCalledWith('--jaw', '1.00')
  })
  it('a shape is held 70 ms: every 80 ms piece can change it', () => {
    mount()
    fire('desk-mouth', [0.2, 0.5, 0.2]); vi.advanceTimersByTime(MOUTH_DELAY_MS)
    vi.advanceTimersByTime(80); fire('desk-mouth', [0.1, 0.3, 0.6]); vi.advanceTimersByTime(MOUTH_DELAY_MS)
    vi.advanceTimersByTime(80); fire('desk-mouth', [0.01, 0.01, 0.01]); vi.advanceTimersByTime(MOUTH_DELAY_MS)
    expect(setAttribute.mock.calls.filter((c) => c[0] === 'data-mouth').map((c) => c[1])).toEqual(['open', 'wide', 'closed'])
  })
})

describe('DeskScreen idle loop (v2): one clock', () => {
  // motion allowed: the loop runs. Every idle move marks the root (a class, or a gaze variable).
  const moving = () => vi.stubGlobal('window', Object.assign(new EventTarget(), { HubDesk: hubDesk, matchMedia: () => ({ matches: false }) }))
  const MOVES = ['blink', 'blink2', 'perk', 'yawn']
  it('over 10 minutes of the idle face the clock makes no move of its own: the director has it', () => {
    moving(); mount()
    vi.advanceTimersByTime(10 * 60_000)
    expect(classList.add.mock.calls.filter((c) => [...MOVES, 'freeze'].includes(c[0]))).toEqual([])
    expect(setProperty.mock.calls.filter((c) => c[0] === '--gx')).toEqual([])
  })
  it('over 10 minutes of talking no two blinks start within 3 s of each other', () => {
    moving()
    const starts: number[] = []
    const t0 = Date.now()
    classList.add.mockImplementation((c: string) => { if (MOVES.includes(c)) starts.push(Date.now() - t0) })
    mount(); fire('desk', { app: 'speaking', muted: false } satisfies DeskState); draw()
    vi.advanceTimersByTime(10 * 60_000)
    const moves = starts
    expect(moves.length).toBeGreaterThan(60)
    for (let i = 1; i < moves.length; i++) expect(moves[i] - moves[i - 1], `move ${i} at ${moves[i]}`).toBeGreaterThanOrEqual(3000)
  })
  it('while a wave or salute is on the face (data-move held) the loop starts no move over it', () => {
    moving(); mount()
    attrs.add('data-move') // a gesture is playing and never ends here
    setAttribute.mockClear()
    vi.advanceTimersByTime(5 * 60_000)
    expect(classList.add.mock.calls.filter((c) => MOVES.includes(c[0]))).toEqual([])
    expect(setAttribute.mock.calls.filter((c) => c[0] === 'data-move')).toEqual([])
  })
  it('under reduced motion the loop makes no moves', () => {
    mount() // the default stub prefers reduced motion
    vi.advanceTimersByTime(5 * 60_000)
    expect(classList.add.mock.calls.filter((c) => MOVES.includes(c[0]))).toEqual([])
    expect(setProperty.mock.calls.filter((c) => c[0] === '--gx')).toEqual([])
  })
})

describe('DeskScreen day reactions (v2): the status poll', () => {
  type Ev = { key: string; mood: string; text: string }
  const status = (events: Ev[], cursor = 5) => ({ ok: true, json: async () => ({ cursor, nextMeeting: null, kcalLeft: null, proteinLeft: null, steps: null, events }) })
  const flush = () => vi.advanceTimersByTimeAsync(0)
  const words = () => text(find(draw(), (x) => x.props?.class === 'desk-words'))
  const STEPS: Ev = { key: 'steps:2026-11-13:1', mood: 'proud', text: 'Step goal hit' }

  it('the first poll only takes a cursor; later polls ask for what is new', async () => {
    const fetchFn = vi.fn(async (_url: string) => status([]))
    vi.stubGlobal('fetch', fetchFn)
    mount(); await flush()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(fetchFn.mock.calls[0][0]).toBe('/api/desk/status')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetchFn.mock.calls[1][0]).toBe('/api/desk/status?since=5')
  })
  it('a new event while waiting: its mood and its words for 3 s, then the plain face', async () => {
    let events: Ev[] = []
    vi.stubGlobal('fetch', vi.fn(async () => status(events)))
    mount(); await flush()
    events = [STEPS]
    await vi.advanceTimersByTimeAsync(60_000)
    expect(draw().props['data-mood']).toBe('proud')
    expect(words()).toBe('Step goal hit')
    await vi.advanceTimersByTimeAsync(2999)
    expect(draw().props['data-mood']).toBe('proud')
    await vi.advanceTimersByTimeAsync(1)
    expect(draw().props['data-mood']).toBeUndefined()
    expect(find(draw(), (x) => x.props?.class === 'desk-words')).toBeNull()
  })
  it('the same key on the next poll plays no second reaction', async () => {
    let events: Ev[] = []
    vi.stubGlobal('fetch', vi.fn(async () => status(events)))
    mount(); await flush()
    events = [STEPS]
    await vi.advanceTimersByTimeAsync(60_000); await vi.advanceTimersByTimeAsync(3000)
    await vi.advanceTimersByTimeAsync(57_000)
    expect(draw().props['data-mood']).toBeUndefined()
  })
  it('two events play one at a time, 3 s each', async () => {
    let events: Ev[] = []
    vi.stubGlobal('fetch', vi.fn(async () => status(events)))
    mount(); await flush()
    events = [STEPS, { key: 'level:7', mood: 'excited', text: 'Level 7' }]
    await vi.advanceTimersByTimeAsync(60_000)
    expect(draw().props['data-mood']).toBe('proud')
    await vi.advanceTimersByTimeAsync(3000)
    expect(draw().props['data-mood']).toBe('excited'); expect(words()).toBe('Level 7')
    await vi.advanceTimersByTimeAsync(3000)
    expect(draw().props['data-mood']).toBeUndefined()
  })
  it('no reaction while he is being answered, muted or at night: the event is dropped', async () => {
    let events: Ev[] = []
    vi.stubGlobal('fetch', vi.fn(async () => status(events)))
    mount(); await flush()
    fire('desk', { app: 'listening', muted: false } satisfies DeskState)
    events = [STEPS]
    await vi.advanceTimersByTimeAsync(60_000)
    expect(draw().props['data-mood']).toBeUndefined()
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(draw().props['data-mood']).toBeUndefined()
  })
  it('a failed poll (network, 403, bad body) changes nothing and the next poll still runs', async () => {
    const fetchFn = vi.fn<() => Promise<unknown>>().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ ok: false, json: async () => ({}) }).mockResolvedValue(status([]))
    vi.stubGlobal('fetch', fetchFn)
    mount(); await flush()
    await vi.advanceTimersByTimeAsync(120_000)
    expect((fetchFn.mock.calls as unknown[][]).filter((c) => String(c[0] ?? '/api/desk/status').startsWith('/api/desk/status')).length).toBe(3) // the look re-read (/api/settings) is a separate call
    expect(draw().props['data-face']).toBe('idle'); expect(draw().props['data-mood']).toBeUndefined()
  })
  it('a plain browser (no app) never polls', async () => {
    const fetchFn = vi.fn(async () => status([]))
    vi.stubGlobal('fetch', fetchFn)
    browser('?desk=1'); mount(); await vi.advanceTimersByTimeAsync(120_000)
    expect(fetchFn).not.toHaveBeenCalled()
  })
})

describe('DeskScreen cards (v2)', () => {
  const CAL: Card = { kind: 'calendar', state: 'ok', heading: 'Today', lines: ['14:30 Dentist'] }
  const LOADING: Card = { kind: 'weather', state: 'loading', heading: 'Weather', lines: [] }
  // the open card; a card that has closed and is fading out is `leaving()`
  const card = () => drawAll().find((x) => x.type === CardView && !x.props.leaving) ?? null
  const leaving = () => drawAll().find((x) => x.type === CardView && x.props.leaving) ?? null
  const speak = () => fire('desk', { app: 'speaking', muted: false } satisfies DeskState)
  const wait = () => fire('desk', { app: 'waiting', muted: false } satisfies DeskState)

  it('a desk-card event opens the card beside the face, and marks the face so it shrinks', () => {
    mount()
    expect(card()).toBeNull(); expect(draw().props['data-card']).toBeUndefined()
    speak(); fire('desk-card', CAL)
    expect(card()!.props.card).toEqual(CAL)
    expect(draw().props['data-card']).toBe('')
    expect(draw().type).toBe('button')
  })
  it('it stays while she talks and 8 s after, then the face comes back', () => {
    mount(); speak(); fire('desk-card', CAL)
    vi.advanceTimersByTime(20_000)
    expect(card()).not.toBeNull()
    wait()
    vi.advanceTimersByTime(7999); expect(card()).not.toBeNull()
    vi.advanceTimersByTime(1); expect(card()).toBeNull()
    expect(draw().props['data-card']).toBeUndefined()
  })
  it('a tap on the card closes it and does not touch mute', () => {
    mount(); speak(); fire('desk-card', CAL)
    card()!.props.onClose()
    expect(card()).toBeNull()
    expect(hubDesk.toggleMute).not.toHaveBeenCalled()
  })
  it('closing a card keeps it on screen for the 200 ms fade, then removes it; the face grows back at once', () => {
    mount(); speak(); fire('desk-card', CAL)
    expect(leaving()).toBeNull()
    card()!.props.onClose()
    expect(leaving()!.props.card).toEqual(CAL)
    expect(draw().props['data-card']).toBeUndefined()
    vi.advanceTimersByTime(199); expect(leaving()).not.toBeNull()
    vi.advanceTimersByTime(1); expect(leaving()).toBeNull()
  })
  it('a new card during the fade replaces the fading one', () => {
    mount(); speak(); fire('desk-card', CAL)
    card()!.props.onClose(); expect(leaving()).not.toBeNull()
    fire('desk-card', LOADING)
    expect(leaving()).toBeNull(); expect(card()!.props.card).toEqual(LOADING)
  })
  it('the loading dots fade for 200 ms when the answer (or "Took too long") replaces them', () => {
    const OK: Card = { kind: 'weather', state: 'ok', heading: 'Weather', lines: ['Now 9°C'] }
    mount(); speak(); fire('desk-card', LOADING)
    expect(card()!.props.dotsLeaving).toBe(false)
    fire('desk-card', OK)
    expect(card()!.props.dotsLeaving).toBe(true)
    vi.advanceTimersByTime(200); expect(card()!.props.dotsLeaving).toBe(false)
    hk.slots = []; mount(); speak(); fire('desk-card', { ...LOADING }) // a new object, as every event brings: the first one's 13 s timer is still armed
    vi.advanceTimersByTime(13_000); expect(card()!.props.dotsLeaving).toBe(true)
    vi.advanceTimersByTime(200); expect(card()!.props.dotsLeaving).toBe(false)
    hk.slots = []; mount(); speak(); fire('desk-card', CAL); fire('desk-card', OK)
    expect(card()!.props.dotsLeaving).toBe(false) // no dots were showing
  })
  it('Escape closes the card', () => {
    mount(); speak(); fire('desk-card', CAL)
    window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
    expect(card()).toBeNull()
  })
  it('a wake, a mute, offline and an error each close an open card', () => {
    for (const next of [{ app: 'listening', muted: false }, { app: 'waiting', muted: true }, { app: 'offline', muted: false }, { app: 'error', muted: false }] as DeskState[]) {
      hk.slots = []; mount(); speak(); fire('desk-card', CAL)
      expect(card()).not.toBeNull()
      fire('desk', next)
      expect(card(), JSON.stringify(next)).toBeNull()
    }
  })
  it('a card still loading after 13 s turns into "Took too long" (Hub gives a card 12 s, the phone waits 13)', () => {
    mount(); speak(); fire('desk-card', LOADING)
    vi.advanceTimersByTime(12_999)
    expect(card()!.props.card.state).toBe('loading')
    vi.advanceTimersByTime(1)
    expect(card()!.props.card).toMatchObject({ kind: 'weather', state: 'error', lines: ['Took too long'] })
  })
  it('a hoover app card still loading after 13 s keeps app and data and turns to the hoover error', () => {
    const HL = { ...APP_FIXTURES.hoover.empty, state: 'loading' } as Card
    mount(); speak(); fire('desk-card', HL)
    vi.advanceTimersByTime(13_000)
    const app = drawAll().find((x) => x.type === AppCard && !x.props.leaving)!
    expect(app.props.card).toMatchObject({ kind: 'app', app: 'hoover', state: 'error' })
    expect(app.props.card.data).toEqual(HL.data)
  })
  it('loading dots ignore the 8 s hold: her voice ends, the dots stay until "Took too long" at 13 s', () => {
    mount(); speak(); fire('desk-card', LOADING)
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState)
    vi.advanceTimersByTime(12_000)
    expect(card()!.props.card.state).toBe('loading')
    vi.advanceTimersByTime(1000)
    expect(card()!.props.card.lines).toEqual(['Took too long'])
  })
  it('the real card arriving in time replaces the loading one, and no timeout fires later', () => {
    const OK: Card = { kind: 'weather', state: 'ok', heading: 'Weather', lines: ['Now 9°C'] }
    mount(); speak(); fire('desk-card', LOADING)
    vi.advanceTimersByTime(2000); fire('desk-card', OK)
    vi.advanceTimersByTime(7000)
    expect(card()!.props.card).toEqual(OK)
  })
  it('a picture that fails to load becomes the error state', () => {
    mount(); speak(); fire('desk-card', { kind: 'picture', state: 'ok', heading: 'Red panda', lines: ['Species of mammal'], image: '/api/desk/picture/abc' } satisfies Card)
    card()!.props.onImageError()
    expect(card()!.props.card).toMatchObject({ state: 'error', lines: ["Picture didn't load"] })
    expect(card()!.props.card.image).toBeUndefined()
  })
  it('a yes/no question stays readable above the card; other captions are hidden', () => {
    mount()
    fire('desk', { app: 'speaking', muted: false, ask: 'Add it to Friday?' } satisfies DeskState); fire('desk-card', CAL)
    expect(text(find(draw(), (x) => x.props?.class === 'desk-askline'))).toBe('Add it to Friday?')
    fire('desk', { app: 'speaking', muted: false } satisfies DeskState)
    expect(find(draw(), (x) => x.props?.class === 'desk-askline')).toBeNull()
  })
  it('?card=weather&cardState=error in a plain browser shows that card and keeps it', () => {
    browser('?desk=1&card=weather&cardState=error')
    mount()
    expect(card()!.props.card).toMatchObject({ kind: 'weather', state: 'error' })
    vi.advanceTimersByTime(60_000)
    expect(card()).not.toBeNull()
    card()!.props.onClose(); expect(card()).toBeNull()
  })
  it('with the app present ?card= is ignored', () => {
    browser('?desk=1&card=weather', true)
    mount(); expect(card()).toBeNull()
  })
  const REPLY: Card = { kind: 'reply', state: 'ok', heading: '', lines: ['It clears by lunchtime, so no umbrella this afternoon.'], holdMs: 12_000 }
  const think = () => fire('desk', { app: 'thinking', muted: false } satisfies DeskState)
  const listen = () => fire('desk', { app: 'listening', muted: false } satisfies DeskState)
  it('quiet mode: the reply card stays through the follow-up listening and for its own hold, then closes', () => {
    mount(); think(); fire('desk-card', REPLY)
    listen() // nothing was spoken: thinking goes straight to listening
    expect(card()!.props.card).toEqual(REPLY)
    wait() // the session ended quietly
    vi.advanceTimersByTime(11_999); expect(card()).not.toBeNull()
    vi.advanceTimersByTime(1); expect(card()).toBeNull()
  })
  it('quiet mode: a new wake closes an old reply card', () => {
    mount(); think(); fire('desk-card', REPLY); listen(); wait()
    listen() // waiting -> listening: he said "Jarvis" again
    expect(card()).toBeNull()
  })
  it('thinking -> listening keeps only a reply card: any other card still closes', () => {
    mount(); think(); fire('desk-card', CAL); listen()
    expect(card()).toBeNull()
  })
  it('quiet mode keeps any result card through thinking -> listening, for its usual hold (review r1 P1)', () => {
    mount(); fire('desk', { app: 'thinking', muted: false, quiet: true } satisfies DeskState); fire('desk-card', CAL)
    fire('desk', { app: 'listening', muted: false, quiet: true } satisfies DeskState)
    expect(card()!.props.card).toEqual(CAL)
    vi.advanceTimersByTime(8000); expect(card()).toBeNull()
  })
  it('a cut-in (speaking -> listening) closes a reply card too', () => {
    mount(); speak(); fire('desk-card', REPLY); listen()
    expect(card()).toBeNull()
  })
  it('a reply card with no holdMs, or a silly one, gets the usual 8 s', () => {
    for (const holdMs of [undefined, 500, 999_999]) {
      hk.slots = []; mount(); think(); fire('desk-card', { ...REPLY, holdMs } as Card)
      vi.advanceTimersByTime(7999); expect(card(), String(holdMs)).not.toBeNull()
      vi.advanceTimersByTime(1); expect(card(), String(holdMs)).toBeNull()
    }
  })
})

describe('DeskScreen timer (v2)', () => {
  const chip = () => find(draw(), (x) => x.props?.class === 'desk-timer')
  const card = () => drawAll().find((x) => x.type === CardView && !x.props.leaving) ?? null
  it('a running timer shows a M:SS chip while no card is open, ticking each second', () => {
    mount()
    fire('desk', { app: 'waiting', muted: false, timerEndsAt: Date.now() + 125_000 } satisfies DeskState)
    expect(text(chip())).toBe('2:05')
    vi.advanceTimersByTime(5000)
    expect(text(chip())).toBe('2:00')
  })
  it('no chip with no timer, after it ends, or while a card is open', () => {
    mount(); expect(chip()).toBeNull()
    fire('desk', { app: 'speaking', muted: false, timerEndsAt: Date.now() + 10_000 } satisfies DeskState)
    fire('desk-card', { kind: 'timer', state: 'ok', heading: 'Timer', lines: [], seconds: 10 } satisfies Card)
    expect(chip()).toBeNull()
    expect(card()!.props.endsAt).toBe(Date.now() + 10_000)
    card()!.props.onClose()
    expect(text(chip())).toBe('0:10')
    vi.advanceTimersByTime(10_000)
    expect(chip()).toBeNull()
  })
  it('a timer replaced by a longer one keeps redrawing each second after the first one would have ended', () => {
    mount()
    const slot = hk.slots.findIndex((v) => v === 0) // the redraw counter: the only state that starts at 0
    expect(hk.slots.filter((v) => v === 0)).toHaveLength(1)
    fire('desk', { app: 'waiting', muted: false, timerEndsAt: Date.now() + 10_000 } satisfies DeskState)
    vi.advanceTimersByTime(2000)
    fire('desk', { app: 'waiting', muted: false, timerEndsAt: Date.now() + 300_000 } satisfies DeskState)
    vi.advanceTimersByTime(9000) // 11 s in: the first timer's end has passed
    const before = hk.slots[slot] as number
    vi.advanceTimersByTime(3000)
    expect((hk.slots[slot] as number) - before).toBe(3)
    expect(text(chip())).toBe('4:48')
  })
  it('"Time\'s up" from the app: an excited face first, then the card after 2.5 s with a surprised face for 3 s; it stays until tapped', () => {
    mount()
    fire('desk-card', { kind: 'timer', state: 'ok', heading: "Time's up", lines: [], sticky: true, mood: 'surprised' } satisfies Card)
    expect(draw().props['data-mood']).toBe('excited')
    expect(card()).toBeNull()
    vi.advanceTimersByTime(2500)
    expect(card()).not.toBeNull()
    expect(draw().props['data-mood']).toBe('surprised')
    vi.advanceTimersByTime(60_000)
    expect(card()).not.toBeNull()
    expect(draw().props['data-mood']).toBeUndefined()
    card()!.props.onClose(); expect(card()).toBeNull()
  })
})

describe('DeskScreen demo (?demo=1, plain browser only)', () => {
  const card = () => drawAll().find((x) => x.type === CardView && !x.props.leaving) ?? null
  it('plays wake, thinking, a happy spoken reply with mouth shapes, a calendar card (loading, then ok), then a proud reaction', () => {
    browser('?desk=1&demo=1')
    mount()
    const seen: string[] = []
    const note = () => { const v = draw(); const k = `${v.props['data-face']}/${v.props['data-mood'] ?? '-'}/${card()?.props.card.state ?? '-'}`; if (seen.at(-1) !== k) seen.push(k) }
    for (let t = 0; t < 22_000; t += 100) { vi.advanceTimersByTime(100); note() }
    expect(seen).toEqual(['listening/-/-', 'thinking/-/-', 'talking/happy/loading', 'talking/happy/ok', 'idle/-/ok', 'idle/-/-', 'idle/proud/-', 'idle/-/-'])
    expect(setAttribute.mock.calls.filter((c) => c[0] === 'data-mouth').length).toBeGreaterThan(5)
  })
  it('with the app present ?demo=1 does nothing', () => {
    browser('?desk=1&demo=1', true)
    mount(); vi.advanceTimersByTime(5000)
    expect(draw().props['data-face']).toBe('idle')
  })
})

describe('DeskScreen camera (v2): the phone noticed him', () => {
  const card = () => drawAll().find((x) => x.type === CardView && !x.props.leaving) ?? null
  const words = () => text(find(draw(), (x) => x.props?.class === 'desk-words'))
  const gx = () => setProperty.mock.calls.filter((c) => c[0] === '--gx').map((c) => c[1])

  it('seen at night: the sleepy face wakes, until 60 s after he was last seen', () => {
    vi.setSystemTime(new Date('2026-11-13T23:00:00Z'))
    mount()
    expect(draw().props['data-face']).toBe('sleepy')
    fire('desk-seen', { x: 0 })
    expect(draw().props['data-face']).toBe('idle')
    vi.advanceTimersByTime(30_000); fire('desk-seen', { x: 0 })
    vi.advanceTimersByTime(60_000)
    expect(draw().props['data-face']).toBe('idle')
    vi.advanceTimersByTime(1)
    expect(draw().props['data-face']).toBe('sleepy')
  })
  it('the eyes follow him: 10 vmin for the full width, and only when he has moved more than 0.15', () => {
    mount()
    fire('desk-seen', { x: 1 }); fire('desk-seen', { x: 0.9 }); fire('desk-seen', { x: 0.84 }); fire('desk-seen', { x: -0.5 })
    expect(gx()).toEqual(['10.0', '8.4', '-5.0'])
  })
  it('the eyes do not follow while she is answering', () => {
    mount()
    fire('desk', { app: 'speaking', muted: false } satisfies DeskState)
    setProperty.mockClear()
    fire('desk-seen', { x: 1 })
    expect(gx()).toEqual([])
  })
  it('away: the idle face rests (the sleepy look) with no words, until he is seen again', () => {
    mount()
    fire('desk-away', {})
    expect(draw().props['data-face']).toBe('idle')
    expect(draw().props['data-mood']).toBe('sleepy')
    expect(find(draw(), (x) => x.props?.class === 'desk-words')).toBeNull()
    fire('desk-seen', { x: 0 })
    expect(draw().props['data-mood']).toBeUndefined()
    expect(find(draw(), (x) => x.props?.class === 'desk-words')).toBeNull()
  })
  it('dim (10 min nobody): the sleepy look; a wake (movement) ends it, and after the story he waves, excited', () => {
    const moves = () => setAttribute.mock.calls.filter((c) => c[0] === 'data-move').map((c) => c[1])
    mount()
    fire('desk-dim', { on: true })
    expect(draw().props['data-mood']).toBe('sleepy')
    setAttribute.mockClear()
    fire('desk-wake', {})
    expect(draw().props['data-mood']).toBeUndefined()
    fire('desk-seen', { x: 0 })
    vi.advanceTimersByTime(4499); expect(moves()).not.toContain('wave')
    vi.advanceTimersByTime(1); expect(moves()).toContain('wave')
    expect(draw().props['data-mood']).toBe('excited')
  })
  it('a wake while muted does not wave', () => {
    const moves = () => setAttribute.mock.calls.filter((c) => c[0] === 'data-move').map((c) => c[1])
    mount()
    fire('desk', { app: 'waiting', muted: true } satisfies DeskState)
    fire('desk-dim', { on: true }); fire('desk-wake', {})
    vi.advanceTimersByTime(2000)
    expect(moves()).not.toContain('wave')
  })
  it('away never changes the muted face, and a wake shows the listening face as usual', () => {
    mount()
    fire('desk-away', {})
    fire('desk', { app: 'waiting', muted: true } satisfies DeskState)
    expect(draw().props['data-face']).toBe('muted'); expect(draw().props['data-mood']).toBeUndefined()
    fire('desk', { app: 'listening', muted: false } satisfies DeskState)
    expect(draw().props['data-face']).toBe('listening'); expect(draw().props['data-mood']).toBeUndefined()
  })
  it('"Time\'s up" stays while he stays in view, and closes when he comes back after being away', () => {
    mount()
    fire('desk-card', { kind: 'timer', state: 'ok', heading: "Time's up", lines: [], sticky: true, mood: 'surprised' } satisfies Card)
    vi.advanceTimersByTime(2500)
    fire('desk-seen', { x: 0.2 }); fire('desk-seen', { x: 0.2 }); fire('desk-seen', { x: 0.3 })
    expect(card()).not.toBeNull()
    fire('desk-away', {})
    expect(card()).not.toBeNull()
    fire('desk-seen', { x: 0.2 })
    expect(card()).toBeNull()
  })
  it('an away from before the timer went off still counts: he comes back to "Time\'s up" and it closes', () => {
    mount()
    fire('desk-seen', { x: 0 }); fire('desk-away', {})
    fire('desk-card', { kind: 'timer', state: 'ok', heading: "Time's up", lines: [], sticky: true, mood: 'surprised' } satisfies Card)
    vi.advanceTimersByTime(2500)
    expect(card()).not.toBeNull()
    fire('desk-seen', { x: 0.2 })
    expect(card()).toBeNull()
  })
  it('a photo flash marks the face for 150 ms', () => {
    mount()
    fire('desk-flash', {})
    expect(classList.add).toHaveBeenCalledWith('flash')
    vi.advanceTimersByTime(149); expect(classList.remove).not.toHaveBeenCalledWith('flash')
    vi.advanceTimersByTime(1); expect(classList.remove).toHaveBeenCalledWith('flash')
  })
  it('"Camera is off": the card stays, with a Retry button beside it that asks the app and closes the card', () => {
    const OFF: Card = { kind: 'camera', state: 'error', heading: 'Camera is off', lines: ['Settings > Apps > Brixo', 'Permissions > Camera > Allow'] }
    mount()
    fire('desk', { app: 'speaking', muted: false } satisfies DeskState); fire('desk-card', OFF)
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState)
    vi.advanceTimersByTime(60_000)
    expect(card()!.props.card).toEqual(OFF)
    const retry = drawAll().find((x) => x.props?.class === 'desk-retry')!
    expect(retry.type).toBe('button'); expect(text(retry)).toBe('Retry')
    retry.props.onClick()
    expect(hubDesk.retryCamera).toHaveBeenCalledTimes(1)
    expect(card()).toBeNull()
  })
  it('no Retry button on any other card', () => {
    mount()
    fire('desk-card', { kind: 'tasks', state: 'ok', heading: 'Tasks', lines: ['one'] } satisfies Card)
    expect(drawAll().find((x) => x.props?.class === 'desk-retry')).toBeUndefined()
  })
})

describe('DeskScreen greet (2026-11-14): he comes back to the camera', () => {
  let play: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    play = vi.spyOn(Director.prototype, 'play')
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ owner: 'Robin' }) }))) // the owner's name arrives with the status poll
  })
  const greets = () => play.mock.calls.filter((c: unknown[]) => c[0] === 'greet').length
  it('the caption says "Hi, Robin" with the director\'s greet, for 2.5 s, then the hint comes back', async () => {
    const words = () => text(find(draw(), (x) => x.props?.class === 'desk-words'))
    mount()
    await vi.advanceTimersByTimeAsync(0)
    fire('desk-away', {}); fire('desk-seen', { x: 0 })
    vi.advanceTimersByTime(300)
    expect(words()).toBe('Hi, Robin')
    expect(draw().props['data-says']).toBe('')
    vi.advanceTimersByTime(2499); expect(words()).toBe('Hi, Robin')
    vi.advanceTimersByTime(1)
    expect(find(draw(), (x) => x.props?.class === 'desk-words')).toBeNull()
  })
  it('no owner name saved: the caption is just "Hi"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ owner: '' }) })))
    mount()
    await vi.advanceTimersByTimeAsync(0)
    fire('desk-away', {}); fire('desk-seen', { x: 0 })
    vi.advanceTimersByTime(300)
    expect(text(find(draw(), (x) => x.props?.class === 'desk-words'))).toBe('Hi')
  })
  it('plays once on away then seen, 300 ms later by day, and never as a CSS class (also under reduced motion: the default stub)', () => {
    mount()
    fire('desk-away', {}); fire('desk-seen', { x: 0 })
    vi.advanceTimersByTime(299); expect(greets()).toBe(0)
    vi.advanceTimersByTime(1); expect(greets()).toBe(1)
    fire('desk-seen', { x: 0 }); vi.advanceTimersByTime(5000)
    expect(greets()).toBe(1)
    expect(classList.add).not.toHaveBeenCalledWith('greet')
  })
  // face ID (2026-11-16): the app sends who on desk-seen when anyone is enrolled
  it('face ID: a known face is greeted by name, at once when the seen already knows', () => {
    const words = () => text(find(draw(), (x) => x.props?.class === 'desk-words'))
    mount()
    fire('desk-away', {}); fire('desk-seen', { x: 0, who: 'Ana' })
    vi.advanceTimersByTime(300)
    expect(words()).toBe('Hi, Ana'); expect(greets()).toBe(1)
  })
  it('face ID: not known yet waits for desk-who, then greets by name', () => {
    const words = () => text(find(draw(), (x) => x.props?.class === 'desk-words'))
    mount()
    fire('desk-away', {}); fire('desk-seen', { x: 0, who: null })
    vi.advanceTimersByTime(2000); expect(greets()).toBe(0)
    fire('desk-who', { name: 'Robin', score: 0.6, tries: 3 })
    vi.advanceTimersByTime(300)
    expect(words()).toBe('Hi, Robin'); expect(greets()).toBe(1)
    fire('desk-who', { name: 'Robin', score: 0.6, tries: 1 }); vi.advanceTimersByTime(5000)
    expect(greets()).toBe(1) // one greet a visit
  })
  it('face ID: a stranger is not greeted (seen says false, or desk-who says name null)', () => {
    mount()
    fire('desk-away', {}); fire('desk-seen', { x: 0, who: false })
    vi.advanceTimersByTime(5000); expect(greets()).toBe(0)
    fire('desk-away', {}); fire('desk-seen', { x: 0, who: null }); fire('desk-who', { name: null, score: 0.1, tries: 4 })
    vi.advanceTimersByTime(5000); expect(greets()).toBe(0)
  })
  it('face ID: a who after he left again does not greet; off falls back to the plain greet', async () => {
    const words = () => text(find(draw(), (x) => x.props?.class === 'desk-words'))
    mount()
    await vi.advanceTimersByTimeAsync(0)
    fire('desk-away', {}); fire('desk-seen', { x: 0, who: null }); fire('desk-away', {})
    fire('desk-who', { name: 'Robin', score: 0.6, tries: 2 }); vi.advanceTimersByTime(5000)
    expect(greets()).toBe(0)
    fire('desk-seen', { x: 0, who: null }); fire('desk-who', { off: true })
    vi.advanceTimersByTime(300); expect(words()).toBe('Hi, Robin')
  })
  // presence log (2026-11-22): what the face did about a person goes to Hub, so a missing greet can be checked
  it('presence log: a seen at most every 30 s, the greet or why not, and away', () => {
    const fetchFn = vi.fn(async () => ({ ok: true })); vi.stubGlobal('fetch', fetchFn)
    const posts = () => (fetchFn.mock.calls as unknown as [string, { body: string }?][]).filter((c) => c[0] === '/api/desk/presence').map((c) => JSON.parse(c[1]!.body))
    mount()
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState)
    fire('desk-away', {}); fire('desk-seen', { x: 0, score: 0.93, who: 'Ana' })
    fire('desk-seen', { x: 0, score: 0.9, who: 'Ana' }); vi.advanceTimersByTime(29_000); fire('desk-seen', { x: 0, score: 0.9, who: 'Ana' })
    expect(posts()).toEqual([{ kind: 'away' }, { kind: 'seen', who: 'Ana', id: true, score: 0.93 }, { kind: 'greet', said: 'Hi, Ana', why: null }])
    vi.advanceTimersByTime(1000); fire('desk-seen', { x: 0, score: 0.88, who: 'Ana' })
    expect(posts().slice(3)).toEqual([{ kind: 'seen', who: 'Ana', id: true, score: 0.88 }])
    fire('desk', { app: 'listening', muted: false } satisfies DeskState); fire('desk-away', {}); fire('desk-seen', { x: 0, who: 'Ana' })
    expect(posts().slice(4)).toEqual([{ kind: 'away' }, { kind: 'greet', said: null, why: 'listening' }]) // seen 0 s after the last logged one: not logged
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState); fire('desk-away', {}); fire('desk-seen', { x: 0, who: false })
    expect(posts().slice(6)).toEqual([{ kind: 'away' }, { kind: 'greet', said: null, why: 'stranger' }])
  })
  it('presence log: nothing from a plain browser (a preview or the demo)', () => {
    const fetchFn = vi.fn(async () => ({ ok: true })); vi.stubGlobal('fetch', fetchFn)
    browser(''); mount()
    fire('desk-away', {}); fire('desk-seen', { x: 0 }); vi.advanceTimersByTime(5000)
    expect(fetchFn.mock.calls.filter((c) => (c as unknown[])[0] === '/api/desk/presence')).toEqual([])
  })
  it('not on seen then seen', () => {
    mount()
    fire('desk-seen', { x: 0 }); fire('desk-seen', { x: 0.5 })
    vi.advanceTimersByTime(5000)
    expect(greets()).toBe(0)
  })
  it('not when a card is open', () => {
    mount()
    fire('desk-card', { kind: 'calendar', state: 'ok', heading: 'Today', lines: ['14:30 Dentist'] })
    expect(draw().props['data-card']).toBe('')
    fire('desk-away', {}); fire('desk-seen', { x: 0 })
    vi.advanceTimersByTime(5000)
    expect(greets()).toBe(0)
  })
  it('not when muted, and not in a turn', () => {
    mount()
    fire('desk', { app: 'waiting', muted: true })
    fire('desk-away', {}); fire('desk-seen', { x: 0 })
    fire('desk', { app: 'thinking', muted: false })
    fire('desk-away', {}); fire('desk-seen', { x: 0 })
    vi.advanceTimersByTime(5000)
    expect(greets()).toBe(0)
  })
  it('at night it waits for the wake-up story (4500 ms, then the usual 300 ms)', () => {
    vi.setSystemTime(new Date('2026-11-13T23:00:00Z'))
    mount()
    fire('desk-away', {}); fire('desk-seen', { x: 0 }); draw() // the app redraws at once: the face is awake when the greet runs
    vi.advanceTimersByTime(4799); expect(greets()).toBe(0)
    vi.advanceTimersByTime(1); expect(greets()).toBe(1)
  })
})

describe('DeskScreen demo move (?move=, 2026-11-14)', () => {
  const page = (search: string) => vi.stubGlobal('window', Object.assign(new EventTarget(), { HubDesk: undefined, matchMedia: () => ({ matches: false }), location: { search } }))
  const added = () => classList.add.mock.calls.map((c) => c[0])
  it('?move=salute at 23:00 London shows the awake face, not the sleepy one', () => {
    vi.setSystemTime(new Date('2026-11-13T23:00:00Z')); page('?desk=1&move=salute')
    expect(mount().props['data-face']).toBe('idle')
  })
  it('?move=hum adds the hum class within 4.5 s and again every 4 s; the random clock is off', () => {
    page('?desk=1&move=hum'); mount()
    vi.advanceTimersByTime(4500); expect(added()).toEqual(['hum'])
    vi.advanceTimersByTime(2000); expect(classList.remove).toHaveBeenCalledWith('hum')
    vi.advanceTimersByTime(60_000)
    expect(added().length).toBeGreaterThan(10)
    expect(new Set(added())).toEqual(new Set(['hum']))
    expect(setProperty.mock.calls.filter((c) => c[0] === '--gx')).toEqual([])
  })
  it('?move=hum marks the root data-motion="scene" for the 2400 ms hum, then clears it', () => {
    page('?desk=1&move=hum'); mount()
    vi.advanceTimersByTime(4000); expect(setAttribute).toHaveBeenCalledWith('data-motion', 'scene')
    vi.advanceTimersByTime(2399); expect(removeAttribute).not.toHaveBeenCalledWith('data-motion')
    vi.advanceTimersByTime(1); expect(removeAttribute).toHaveBeenCalledWith('data-motion')
  })
  it('?move=blink2 (400 ms) sets no scene mark', () => {
    page('?desk=1&move=blink2'); mount()
    vi.advanceTimersByTime(4000); expect(added()).toEqual(['blink2'])
    expect(setAttribute).not.toHaveBeenCalledWith('data-motion', 'scene')
  })
  it('?move=doze closes for 2560 ms, then the doze-snap class opens the eyes for 240 ms', () => {
    page('?desk=1&move=doze'); mount()
    vi.advanceTimersByTime(4000); expect(added()).toEqual(['doze'])
    vi.advanceTimersByTime(2559); expect(classList.remove).not.toHaveBeenCalledWith('doze')
    vi.advanceTimersByTime(1); expect(classList.remove).toHaveBeenCalledWith('doze'); expect(added()).toEqual(['doze', 'doze-snap'])
    expect(setAttribute).toHaveBeenCalledWith('data-motion', 'scene') // the slow close is a declared scene
    expect(removeAttribute).not.toHaveBeenCalledWith('data-motion')
    vi.advanceTimersByTime(240); expect(classList.remove).toHaveBeenCalledWith('doze-snap')
    expect(removeAttribute).toHaveBeenCalledWith('data-motion')
  })
  it('?move=greet is gone: ?emo=greet replaces it', () => {
    const play = vi.spyOn(Director.prototype, 'play')
    page('?desk=1&move=greet'); mount()
    vi.advanceTimersByTime(8000)
    expect(added()).not.toContain('greet')
    expect(play).not.toHaveBeenCalled()
  })
  it('an unknown move value leaves the random clock on', () => {
    page('?desk=1&move=toString'); mount()
    fire('desk', { app: 'speaking', muted: false } satisfies DeskState); draw() // the clock blinks her while she talks
    vi.advanceTimersByTime(60_000)
    expect(added()).not.toContain('toString')
    expect(added().length + setProperty.mock.calls.filter((c) => c[0] === '--gx').length).toBeGreaterThan(3)
  })
})

describe('DeskScreen visemes (mouth shapes from the letters, 2026-11-14)', () => {
  const speak = () => fire('desk', { app: 'speaking', muted: false } satisfies DeskState)
  const mouths = () => setAttribute.mock.calls.filter((c) => c[0] === 'data-mouth').map((c) => c[1])
  const band = (b: [number, number, number] = [0.1, 0.3, 0.6]) => { fire('desk-mouth', b); vi.advanceTimersByTime(MOUTH_DELAY_MS) }
  it('a desk-viseme sets data-mouth at once: no 100 ms wait', () => {
    mount(); speak()
    fire('desk-viseme', 'o')
    expect(mouths()).toEqual(['o'])
    fire('desk-viseme', 'mbp')
    expect(mouths()).toEqual(['o', 'mbp'])
  })
  it('rest closes the mouth', () => {
    mount(); speak()
    fire('desk-viseme', 'ai'); fire('desk-viseme', 'rest')
    expect(mouths()).toEqual(['ai', 'closed'])
  })
  it('in viseme mode a band event moves the jaw but never the shape', () => {
    mount(); speak()
    fire('desk-viseme', 'o'); band()
    expect(mouths()).toEqual(['o'])
    expect(setProperty).toHaveBeenCalledWith('--jaw', '1.00')
  })
  it('a band event sent just before the first viseme does not overwrite it', () => {
    mount(); speak()
    fire('desk-mouth', [0.1, 0.3, 0.6]); fire('desk-viseme', 'o'); vi.advanceTimersByTime(MOUTH_DELAY_MS)
    expect(mouths()).toEqual(['o'])
  })
  it('500 ms with no viseme keeps the viseme shape; 1500 ms with none goes back to the band mouth', () => {
    mount(); speak()
    fire('desk-viseme', 'ai')
    vi.advanceTimersByTime(500 - MOUTH_DELAY_MS); band()
    expect(mouths()).toEqual(['ai'])
    vi.advanceTimersByTime(999 - MOUTH_DELAY_MS); band() // lands at 1499 ms
    expect(mouths()).toEqual(['ai'])
    vi.advanceTimersByTime(1); band()
    expect(mouths()).toEqual(['ai', 'wide'])
  })
  it('each viseme restarts the 1500 ms safety', () => {
    mount(); speak()
    fire('desk-viseme', 'ai'); vi.advanceTimersByTime(1400); fire('desk-viseme', 'o'); vi.advanceTimersByTime(1400 - MOUTH_DELAY_MS); band()
    expect(mouths()).toEqual(['ai', 'o'])
  })
  it('leaving talking ends viseme mode: the next reply starts on the band mouth', () => {
    mount(); speak()
    fire('desk-viseme', 'o')
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState); speak()
    band()
    expect(mouths()).toEqual(['o', 'wide'])
  })
  it('a viseme while she is not talking, or an unknown shape, does nothing', () => {
    mount()
    fire('desk-viseme', 'o'); speak(); fire('desk-viseme', 'zz'); fire('desk-viseme', 7); band()
    expect(mouths()).toEqual(['wide'])
  })
  it('the listener is removed on unmount', () => {
    const v = draw()
    refOf(v).current = { style: { setProperty }, classList, setAttribute, removeAttribute, hasAttribute: (k: string) => attrs.has(k), matches }
    const ends = hk.effects.map((f) => f())
    speak(); fire('desk-viseme', 'o'); expect(mouths()).toEqual(['o'])
    for (const end of ends) if (typeof end === 'function') end()
    fire('desk-viseme', 'ai')
    expect(mouths()).toEqual(['o'])
  })
})

describe('DeskScreen ?move=talk (the viseme recording aid)', () => {
  const page = (search: string, reduced = false) => vi.stubGlobal('window', Object.assign(new EventTarget(), { HubDesk: undefined, matchMedia: () => ({ matches: reduced }), location: { search } }))
  const mouths = () => setAttribute.mock.calls.filter((c) => c[0] === 'data-mouth').map((c) => c[1])
  // what the page writes: rest is the closed mouth, and a shape that repeats (m, then b) is written once
  const want = VISEMES.map(([, s]) => (s === 'rest' ? 'closed' : s)).filter((s, i, a) => s !== a[i - 1])
  it('the demo list is the fixture sentence: lips shut on M and b, fv on f and v, and it ends on a rest at 2560 ms', () => {
    expect(VISEMES[0]).toEqual([0, 'mbp']); expect(VISEMES.at(-1)).toEqual([2560, 'rest'])
    expect(VISEMES.filter(([, s]) => s === 'mbp').map(([t]) => t)).toEqual([0, 160, 320, 1360, 1760])
    expect(VISEMES.filter(([, s]) => s === 'fv').map(([t]) => t)).toEqual([880, 1040])
  })
  it('every 4 s: talking face, a declared scene for 2560 ms, every shape of the list in order, then idle', () => {
    page('?desk=1&move=talk'); mount()
    vi.advanceTimersByTime(3999); expect(draw().props['data-face']).toBe('idle')
    vi.advanceTimersByTime(1); expect(draw().props['data-face']).toBe('talking')
    expect(setAttribute).toHaveBeenCalledWith('data-motion', 'scene')
    vi.advanceTimersByTime(1); expect(mouths()).toEqual(['mbp']) // fake timers run a 0 ms timer 1 ms later
    vi.advanceTimersByTime(2558); expect(removeAttribute).not.toHaveBeenCalledWith('data-motion')
    expect(setProperty.mock.calls.filter((c) => c[0] === '--jaw').length).toBeGreaterThan(40) // a jaw value every 40 ms
    vi.advanceTimersByTime(1)
    expect(mouths()).toEqual(want)
    expect(removeAttribute).toHaveBeenCalledWith('data-motion')
    expect(draw().props['data-face']).toBe('idle')
    vi.advanceTimersByTime(4000 - 2560 + 2560)
    expect(mouths()).toEqual([...want, ...want])
  })
  it('plays under reduced motion too', () => {
    page('?desk=1&move=talk', true); mount()
    vi.advanceTimersByTime(4000 + 2560)
    expect(mouths()).toEqual(want)
  })
  it('?demo=1 shows the same shapes while she speaks', () => {
    browser('?desk=1&demo=1'); mount()
    vi.advanceTimersByTime(2500 + 2560)
    expect(mouths()).toEqual(want)
  })
})

describe('DeskScreen timer show (2026-11-14): she watches the timer, counts the last 10 s, celebrates at 0', () => {
  const TIMES_UP = { kind: 'timer', state: 'ok', heading: "Time's up", lines: [], sticky: true, mood: 'surprised' } satisfies Card
  const card = () => drawAll().find((x) => x.type === CardView && !x.props.leaving) ?? null
  const chip = () => find(draw(), (x) => x.props?.class === 'desk-timer')
  const digits = () => find(draw(), (x) => x.props?.class === 'desk-digits')!
  const added = () => classList.add.mock.calls.map((c) => c[0])
  const removed = () => classList.remove.mock.calls.map((c) => c[0])
  const gazes = () => setProperty.mock.calls.filter((c) => c[0] === '--gx' || c[0] === '--gy').map((c) => `${c[0]}:${c[1]}`)
  const moves = () => setAttribute.mock.calls.filter((c) => c[0] === 'data-move')
  const start = (ms: number, o: Partial<DeskState> = {}) => { fire('desk', { app: 'waiting', muted: false, timerEndsAt: Date.now() + ms, ...o } satisfies DeskState); draw() }

  it('a running timer adds desk--timer, the eyes look up at it, and the big timer keeps the burn-in shift', () => {
    mount(); expect(added()).not.toContain('desk--timer')
    start(60_000)
    expect(added()).toContain('desk--timer')
    expect(added()).not.toContain('desk--countdown')
    expect(gazes().slice(-2)).toEqual(['--gx:0.0', '--gy:-6.0'])
    expect(chip()!.props.style.transform).toMatch(/^translate\(calc\(-50% \+ -?1vmin\), -?1vmin\)$/)
    expect(text(chip())).toBe('1:00')
  })
  it('the last 10 s add desk--countdown; the digits are keyed on the second and the tick mark flips each second', () => {
    mount(); start(15_000)
    vi.advanceTimersByTime(4000); draw() // 11 s left
    expect(added()).not.toContain('desk--countdown')
    expect(digits().key == null).toBe(true)
    expect(draw().props['data-tick']).toBeUndefined()
    vi.advanceTimersByTime(1000); draw() // 10 s left
    expect(added()).toContain('desk--countdown')
    expect([digits().key, draw().props['data-tick'], text(chip())]).toEqual([10, 0, '0:10'])
    vi.advanceTimersByTime(1000)
    expect([digits().key, draw().props['data-tick'], text(chip())]).toEqual([9, 1, '0:09'])
  })
  it('the redraw is lined up with the timer\'s end, not with when it started', () => {
    mount(); start(10_400)
    expect(text(chip())).toBe('0:11')
    vi.advanceTimersByTime(399); expect(text(chip())).toBe('0:11')
    vi.advanceTimersByTime(1) // 10.000 s left: the redraw lands here
    expect(added()).not.toContain('desk--countdown')
    draw(); expect(added()).toContain('desk--countdown')
  })
  it('reaching 0 plays excited (the look, data-move, a declared scene) and takes desk--timer off', () => {
    mount(); start(5000)
    vi.advanceTimersByTime(4999); expect(draw().props['data-mood']).toBeUndefined()
    vi.advanceTimersByTime(1)
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState); fire('desk-card', TIMES_UP) // the app ends it
    expect(draw().props['data-mood']).toBe('excited')
    expect(moves()).toEqual([['data-move', 'excited']])
    expect(setAttribute).toHaveBeenCalledWith('data-motion', 'scene')
    expect(removed()).toEqual(expect.arrayContaining(['desk--timer', 'desk--countdown']))
    expect(chip()).toBeNull()
    vi.advanceTimersByTime(1599); expect(removeAttribute).not.toHaveBeenCalledWith('data-move')
    vi.advanceTimersByTime(1); expect(removeAttribute).toHaveBeenCalledWith('data-move'); expect(removeAttribute).not.toHaveBeenCalledWith('data-motion')
    vi.advanceTimersByTime(900); expect(removeAttribute).toHaveBeenCalledWith('data-motion') // the scene lasts as long as the confetti: 2500 ms
    vi.advanceTimersByTime(500); expect(draw().props['data-mood']).toBe('surprised') // "Time's up" came at 2.5 s with its own look
  })
  it('reaching 0 keeps the party class for 2.5 s, with no confetti anywhere (removed 2026-11-30)', () => {
    mount(); start(5000)
    expect(find(draw(), (x) => String(x.props?.class).includes('confetti'))).toBeNull()
    expect(find(draw(), (x) => x.props?.href === '#desk-s-bit' || x.props?.id === 'desk-s-bit')).toBeNull()
    expect(PARTICLES.map(([c]) => c)).not.toContain('confetti')
    vi.advanceTimersByTime(4999); expect(added()).not.toContain('party')
    vi.advanceTimersByTime(1); fire('desk', { app: 'waiting', muted: false } satisfies DeskState); fire('desk-card', TIMES_UP)
    expect(added()).toContain('party')
    vi.advanceTimersByTime(2499); expect(removed()).not.toContain('party')
    vi.advanceTimersByTime(1); expect(removed()).toContain('party')
    const css = readFileSync(new URL('../src/desk/desk.css', import.meta.url), 'utf8')
    expect(css).not.toContain('desk-p-confetti')
    expect(css).not.toMatch(/\.desk-p\.confetti/)
  })
  it('a timer cancelled early plays nothing', () => {
    mount(); start(60_000)
    vi.advanceTimersByTime(5000)
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState); draw()
    expect(removed()).toContain('desk--timer')
    vi.advanceTimersByTime(60_000)
    expect(moves()).toEqual([])
    expect(draw().props['data-mood']).toBeUndefined()
  })
  it('no desk--timer while a card is open; it comes when the card closes', () => {
    mount()
    fire('desk', { app: 'waiting', muted: false, timerEndsAt: Date.now() + 60_000 } satisfies DeskState)
    fire('desk-card', { kind: 'timer', state: 'ok', heading: 'Timer', lines: [], seconds: 60 } satisfies Card)
    draw(); expect(added()).not.toContain('desk--timer')
    card()!.props.onClose(); draw()
    expect(added()).toContain('desk--timer')
  })
  it('not on the muted face or the night face: the small chip stays, and the end plays nothing', () => {
    mount(); start(5000, { muted: true })
    expect(added()).not.toContain('desk--timer')
    expect(text(chip())).toBe('0:05'); expect(chip()!.props.style).toBeUndefined()
    vi.advanceTimersByTime(5000); draw()
    expect(moves()).toEqual([])
    vi.setSystemTime(new Date('2026-11-13T23:00:00Z')); hk.slots = []; mount(); start(5000)
    expect(draw().props['data-face']).toBe('sleepy')
    expect(added()).not.toContain('desk--timer')
    vi.advanceTimersByTime(5000); draw()
    expect(moves()).toEqual([])
  })
  it('while the timer runs a desk-seen does not move the gaze; when it ends the eyes go back to him', () => {
    mount(); start(30_000)
    const n = gazes().length
    fire('desk-seen', { x: 1 }); draw()
    expect(gazes().length).toBe(n)
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState); draw() // cancelled
    expect(gazes().slice(-2)).toEqual(['--gx:10.0', '--gy:0.0'])
  })
  it('every 18 to 22 s the eyes go back to him for 900 ms, then up to the timer again', () => {
    mount(); start(120_000)
    fire('desk-seen', { x: -1 }); draw()
    vi.advanceTimersByTime(17_999); expect(gazes()).not.toContain('--gx:-10.0')
    vi.advanceTimersByTime(4001)
    expect(gazes().filter((g) => g === '--gx:-10.0')).toHaveLength(1)
    vi.advanceTimersByTime(900)
    expect(gazes().slice(-2)).toEqual(['--gx:0.0', '--gy:-6.0'])
  })
  it('"Time\'s up" is held back 2.5 s while the face celebrates', () => {
    mount(); start(5000)
    vi.advanceTimersByTime(5000)
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState); fire('desk-card', TIMES_UP)
    expect(card()).toBeNull()
    expect(draw().props['data-mood']).toBe('excited')
    vi.advanceTimersByTime(2499); expect(card()).toBeNull()
    vi.advanceTimersByTime(1)
    expect(card()).not.toBeNull()
    expect(draw().props['data-mood']).toBe('surprised')
    vi.advanceTimersByTime(60_000); expect(card()).not.toBeNull() // still sticky
  })
  it('the app ending the timer a moment before the page does counts as the end: one celebration, the card 2.5 s after it', () => {
    mount(); start(5000)
    vi.advanceTimersByTime(4800)
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState); fire('desk-card', TIMES_UP)
    expect(draw().props['data-mood']).toBe('excited')
    expect(card()).toBeNull()
    vi.advanceTimersByTime(2499); expect(card()).toBeNull()
    vi.advanceTimersByTime(1); expect(card()).not.toBeNull()
    vi.advanceTimersByTime(5000); expect(moves()).toHaveLength(1)
  })
  it('he comes back during the 2.5 s celebration: the held-back "Time\'s up" never shows', () => {
    mount(); fire('desk-seen', { x: 0 }); fire('desk-away', {}); start(5000)
    vi.advanceTimersByTime(5000)
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState); fire('desk-card', TIMES_UP)
    vi.advanceTimersByTime(1000); fire('desk-seen', { x: 0 })
    vi.advanceTimersByTime(2000); expect(card()).toBeNull()
    vi.advanceTimersByTime(60_000); expect(card()).toBeNull()
  })
  it('no sassy look ever comes by itself, with a timer or without one (retired: the director has the idle face)', () => {
    const LOOKS = ['unimpressed', 'eyeroll', 'smug', 'sideeye', 'suspicious']
    const sassed = () => { let hit = false; for (let i = 0; i < 600; i++) { vi.advanceTimersByTime(500); if (LOOKS.includes(String(draw().props['data-mood']))) hit = true } return hit }
    vi.stubGlobal('window', Object.assign(new EventTarget(), { HubDesk: hubDesk, matchMedia: () => ({ matches: false }) }))
    vi.spyOn(Math, 'random').mockReturnValue(0.01)
    mount(); start(20 * 60_000)
    expect(sassed()).toBe(false)
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState); draw() // cancelled
    expect(sassed()).toBe(false)
  })
  it('with no celebration (muted) "Time\'s up" comes at once', () => {
    mount(); start(5000, { muted: true })
    vi.advanceTimersByTime(5000)
    fire('desk', { app: 'waiting', muted: true } satisfies DeskState); fire('desk-card', TIMES_UP)
    expect(card()).not.toBeNull()
  })
})

describe('DeskScreen water sip (2026-11-14)', () => {
  type Ev = { key: string; mood: string; text: string }
  const moving = () => vi.stubGlobal('window', Object.assign(new EventTarget(), { HubDesk: hubDesk, matchMedia: () => ({ matches: false }) }))
  let ml = 1500, events: Ev[] = []
  // goal 2000: at 12:00 London 571 ml is due, so 1500 is not thirsty and 0 is
  const poll = () => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ cursor: 5, events, water: { ml, goal: 2000 } }) })))
  const adv = (ms: number) => vi.advanceTimersByTimeAsync(ms)
  const sips = () => classList.add.mock.calls.filter((c) => c[0] === 'sip').length
  const words = () => text(find(draw(), (x) => x.props?.class === 'desk-words'))
  beforeEach(() => { ml = 1500; events = [] })
  afterEach(() => { vi.restoreAllMocks() })

  it('ml rising between two polls plays one sip at the next calm idle slot, as a scene, with no caption', async () => {
    moving(); poll(); mount(); await adv(0)
    await adv(59_000); expect(sips()).toBe(0) // the first poll only stored the value
    ml = 1800; await adv(1000) // the second poll, at 60 s
    fire('desk-seen', {}); draw() // he is there to see it
    await adv(12_000) // the next idle slot: at most 6 s after the last move ends
    expect(sips()).toBe(1)
    expect(words()).toBe('')
    expect(classList.add).toHaveBeenCalledWith('sip-drink')
    expect(setAttribute).toHaveBeenCalledWith('data-motion', 'scene')
    await adv(5 * 60_000); expect(sips()).toBe(1)
  })
  it('the same ml, or a drop, plays nothing', async () => {
    moving(); poll(); mount(); await adv(0)
    await adv(60_000); ml = 300; await adv(60_000)
    await adv(60_000)
    expect(sips()).toBe(0)
  })
  it('a date change only stores the value: a higher number on a new day is not a drink', async () => {
    vi.setSystemTime(new Date('2026-11-13T23:59:30Z'))
    moving(); ml = 2300; poll(); mount(); await adv(0) // over the goal: never thirsty, so the only sip here is a logged drink
    fire('desk-seen', {}); expect(draw().props['data-face']).toBe('idle') // he is there: the night face is awake
    ml = 2500; await adv(60_000) // the second poll, at 00:00:30
    fire('desk-seen', {}); draw()
    await adv(15_000); expect(sips()).toBe(0)
    ml = 2800; await adv(45_000) // the third poll: the same day as the second
    fire('desk-seen', {}); draw()
    await adv(15_000); expect(sips()).toBe(1)
  })
  it('no sip when "Water goal hit" arrives in the same poll: the proud reaction has the moment', async () => {
    moving(); poll(); mount(); await adv(0)
    ml = 2000; events = [{ key: 'water:2026-11-13', mood: 'proud', text: 'Water goal hit' }]
    await adv(60_000)
    expect(draw().props['data-mood']).toBe('proud')
    await adv(3000); draw()
    await adv(30_000); expect(sips()).toBe(0)
  })
  it('a queued sip waits for a calm idle face, and is dropped after 90 s', async () => {
    moving(); poll(); mount(); await adv(0)
    fire('desk', { app: 'thinking', muted: false } satisfies DeskState); draw()
    ml = 1800; await adv(60_000)
    await adv(30_000); expect(sips()).toBe(0) // she is busy
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState); fire('desk-seen', {}); draw()
    await adv(12_000); expect(sips()).toBe(1) // 42 s after the log: still wanted
    fire('desk', { app: 'thinking', muted: false } satisfies DeskState); draw()
    ml = 2100; await adv(18_000) // the poll at 120 s
    await adv(91_000)
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState); fire('desk-seen', {}); draw()
    await adv(30_000); expect(sips()).toBe(1) // 91 s after the log: dropped
  })
  it('under reduced motion (the idle loop is off) a 60 s check plays the sip', async () => {
    poll(); mount(); await adv(0) // the default stub prefers reduced motion
    ml = 1800; await adv(60_000); expect(sips()).toBe(0)
    fire('desk-seen', {}); draw()
    await adv(60_000); expect(sips()).toBe(1)
    await adv(10 * 60_000); expect(sips()).toBe(1)
  })
  it('thirsty and seen: no random sip and no "drink?" any more (the water bubble asks)', async () => {
    moving(); ml = 0; poll(); vi.spyOn(Math, 'random').mockReturnValue(0.01); mount(); await adv(0)
    fire('desk-seen', {}); draw()
    await adv(25 * 60_000)
    expect(sips()).toBe(0)
    expect(words()).toBe('')
  })
  it('under reduced motion the 60 s check does not nudge a thirsty desk either', async () => {
    ml = 0; poll(); mount(); await adv(0)
    fire('desk-seen', {}); draw()
    await adv(5 * 60_000)
    expect(sips()).toBe(0); expect(words()).toBe('')
  })
})

describe('DeskScreen demo moves for the sip, excited and the timer (?move=, 2026-11-14)', () => {
  const page = (search: string) => vi.stubGlobal('window', Object.assign(new EventTarget(), { HubDesk: undefined, matchMedia: () => ({ matches: false }), location: { search } }))
  const added = () => classList.add.mock.calls.map((c) => c[0])
  const chip = () => find(draw(), (x) => x.props?.class === 'desk-timer')
  it('?move=sip plays the sip every 4 s as a scene, with no caption', () => {
    page('?desk=1&move=sip'); mount()
    vi.advanceTimersByTime(4000)
    expect(added()).toEqual(['sip'])
    expect(setAttribute).toHaveBeenCalledWith('data-motion', 'scene')
    expect(find(draw(), (x) => x.props?.class === 'desk-words')).toBeNull()
    vi.advanceTimersByTime(600); expect(added()).toEqual(['sip', 'sip-drink'])
    vi.advanceTimersByTime(900); expect(classList.remove).toHaveBeenCalledWith('sip-drink')
    vi.advanceTimersByTime(700); expect(classList.remove).toHaveBeenCalledWith('sip'); expect(removeAttribute).toHaveBeenCalledWith('data-motion')
    vi.advanceTimersByTime(1800); expect(added().filter((c) => c === 'sip')).toHaveLength(2)
  })
  it('?move=excited shows the excited look with data-move every 4 s', () => {
    page('?desk=1&move=excited'); mount()
    vi.advanceTimersByTime(4000)
    expect(draw().props['data-mood']).toBe('excited')
    expect(setAttribute).toHaveBeenCalledWith('data-move', 'excited')
    expect(setAttribute).toHaveBeenCalledWith('data-motion', 'scene')
    expect(added()).toEqual(['snap', 'joy']) // the excited look's own bursts. No party class: confetti is for a timer's end only
  })
  it('?move=timer runs a 12 s timer as a scene, celebrates at 0, and starts again every 16 s', () => {
    page('?desk=1&move=timer'); mount()
    vi.advanceTimersByTime(0); draw()
    expect(text(chip())).toBe('0:12')
    expect(added()).toEqual(['desk--timer'])
    expect(setAttribute).toHaveBeenCalledWith('data-motion', 'scene')
    vi.advanceTimersByTime(12_000)
    expect(draw().props['data-mood']).toBe('excited')
    expect(added()).toContain('party')
    vi.advanceTimersByTime(4000); draw()
    expect(text(chip())).toBe('0:12')
    expect(added().filter((c) => c === 'desk--timer')).toHaveLength(2)
  })
})

describe('DeskScreen K-VRC face (plan 2026-11-15)', () => {
  const page = (search: string) => vi.stubGlobal('window', Object.assign(new EventTarget(), { HubDesk: undefined, matchMedia: () => ({ matches: false }), location: { search } }))
  const adds = (c: string) => classList.add.mock.calls.filter((x) => x[0] === c).length
  const removes = (c: string) => classList.remove.mock.calls.filter((x) => x[0] === c).length
  const say = (mood: string) => { fire('desk-mood', { mood }); fire('desk', { app: 'speaking', muted: false } satisfies DeskState); return draw() }
  const all = (n: unknown, ok: (x: V) => boolean, out: V[] = []): V[] => {
    if (n == null || typeof n !== 'object') return out
    if (Array.isArray(n)) { for (const c of n) all(c, ok, out); return out }
    if (ok(n as V)) out.push(n as V)
    return all((n as V).props?.children, ok, out)
  }
  const gx = () => setProperty.mock.calls.filter((c) => c[0] === '--gx').length
  afterEach(() => { vi.restoreAllMocks() })

  it('a mood change adds snap, and takes it off 320 ms later', () => {
    mount()
    expect(say('happy').props['data-mood']).toBe('happy')
    expect(adds('snap')).toBe(1)
    vi.advanceTimersByTime(319); expect(removes('snap')).toBe(0)
    vi.advanceTimersByTime(1); expect(removes('snap')).toBe(1)
  })
  it('a second mood inside 320 ms restarts snap (off, reflow, on) on one timer: off 320 ms after the second (review 2026-11-15)', () => {
    mount(); say('happy'); vi.advanceTimersByTime(200); say('proud')
    expect(removes('snap')).toBe(1) // taken off first, or the browser keeps the running animation
    expect(adds('snap')).toBe(2)
    vi.advanceTimersByTime(319); expect(removes('snap')).toBe(1)
    vi.advanceTimersByTime(1); expect(removes('snap')).toBe(2)
  })
  it('the first render has no snap, also when it opens on a mood', () => {
    browser('?desk=1&face=happy')
    expect(mount().props['data-mood']).toBe('happy')
    draw()
    expect(adds('snap')).toBe(0)
  })
  it('the move back to calm adds no snap, and falling asleep adds none', () => {
    mount(); say('happy')
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState)
    vi.advanceTimersByTime(4000)
    expect(draw().props['data-mood']).toBeUndefined()
    expect(adds('snap')).toBe(1) // the one from happy
    fire('desk-away', {})
    expect(draw().props['data-mood']).toBe('sleepy')
    expect(adds('snap')).toBe(1)
  })
  it('excited adds joy for 1200 ms', () => {
    mount(); say('excited')
    expect(adds('joy')).toBe(1)
    vi.advanceTimersByTime(1199); expect(removes('joy')).toBe(0)
    vi.advanceTimersByTime(1); expect(removes('joy')).toBe(1)
  })
  it('a new mood during the joy burst takes joy off at once; other moods add no joy', () => {
    mount(); say('excited'); vi.advanceTimersByTime(300)
    say('happy')
    expect(removes('joy')).toBe(1)
    expect(adds('joy')).toBe(1)
    vi.advanceTimersByTime(5000); expect(removes('joy')).toBe(1) // the old timer was cleared
  })
  it('dead shows the dead mood and adds ko for 1500 ms', () => {
    mount()
    expect(say('dead').props['data-mood']).toBe('dead')
    expect(adds('ko')).toBe(1); expect(adds('snap')).toBe(1); expect(adds('joy')).toBe(0)
    vi.advanceTimersByTime(1499); expect(removes('ko')).toBe(0)
    vi.advanceTimersByTime(1); expect(removes('ko')).toBe(1)
    expect(draw().props['data-mood']).toBe('dead') // after the burst the mood stays, with normal eyes
  })
  it('a new mood during the ko burst takes ko off at once', () => {
    mount(); say('dead'); vi.advanceTimersByTime(300); say('happy')
    expect(removes('ko')).toBe(1)
  })
  it('each eye has the three symbol paths after g-off, and the smile is the curve plus the gloss, no teeth (Robin 2026-11-16)', () => {
    const v = mount()
    const eyes = all(v, (x) => typeof x.type === 'function' && (x.props.side === 'l' || x.props.side === 'r'))
    expect(eyes).toHaveLength(2)
    for (const e of eyes) {
      const glyph = find((e.type as (p: unknown) => V)(e.props), (x) => x.props?.class === 'desk-glyph')!
      const paths = (glyph.props.children as V[]).map((p) => [p.props.class, p.props.d])
      expect(paths.slice(1)).toEqual([['g-off', 'M2 4 L12 14 M12 4 L2 14'], ['g-joy', 'M2 12 L7 4 L12 12'], ['g-hum', 'M2 10 L12 10'], ['g-dead', 'M2 4 L12 14 M12 4 L2 14']])
    }
    const smile = (find(v, (x) => x.props?.class === 'desk-smile')!.props.children as V[]).map((p) => p.props.class)
    expect(smile).toEqual([undefined, 'desk-sgloss'])
  })
  it.each(['sass-smug', 'sass-eyeroll', 'tickle', 'annoyed', 'glitch', 'angry'])('?move=%s is gone with the old code: ?emo= replaces it (brain decision 12)', (name) => {
    page(`?desk=1&move=${name}`); mount()
    for (let t = 0; t < 14_000; t += 250) {
      vi.advanceTimersByTime(250)
      expect(['sideeye', 'unimpressed', 'smug', 'eyeroll', 'angry']).not.toContain(draw().props['data-mood'])
    }
    expect(setAttribute.mock.calls.filter((c) => c[0] === 'data-move').map((c) => c[1])).not.toContain(name)
    for (const c of ['freeze', 'tickle', 'turned', 'chev', 'glitch']) expect(adds(c), c).toBe(0)
  })
  it('the idle clock never starts a freeze: ten minutes at the draw that used to pick a sass look', () => {
    vi.stubGlobal('window', Object.assign(new EventTarget(), { HubDesk: hubDesk, matchMedia: () => ({ matches: false }) }))
    vi.spyOn(Math, 'random').mockReturnValue(0.01)
    mount()
    for (let t = 0; t < 10 * 60_000; t += 500) { vi.advanceTimersByTime(500); draw() }
    expect(adds('freeze')).toBe(0)
    expect(draw().props['data-mood']).toBeUndefined()
  })
  it('?move=dead shows the dead mood for 2 s every 4 s, as a scene', () => {
    page('?desk=1&move=dead'); mount()
    vi.advanceTimersByTime(4000)
    expect(draw().props['data-mood']).toBe('dead')
    expect(adds('ko')).toBe(1)
    expect(setAttribute).toHaveBeenCalledWith('data-motion', 'scene')
    vi.advanceTimersByTime(1999); expect(draw().props['data-mood']).toBe('dead')
    vi.advanceTimersByTime(1); expect(draw().props['data-mood']).toBeUndefined()
    expect(removeAttribute).toHaveBeenCalledWith('data-motion')
    vi.advanceTimersByTime(2000); expect(draw().props['data-mood']).toBe('dead')
  })
})

// He waves or salutes at the phone's camera (plan 2026-11-15): the app sends desk-gesture, the face answers with the same move.
describe('DeskScreen answers a wave and a salute (desk-gesture, 2026-11-15)', () => {
  const moves = () => setAttribute.mock.calls.filter((c) => c[0] === 'data-move').map((c) => c[1])
  const seen = () => { mount(); fire('desk-seen', { x: 0 }); draw() } // he is there: the calm waiting face
  it('a salute while waiting: data-move="salute" with the proud look, as a scene, for exactly 1600 ms', () => {
    seen()
    expect(draw().props['data-mood']).toBeUndefined()
    fire('desk-gesture', { kind: 'salute' })
    expect(moves()).toEqual(['salute'])
    expect(draw().props['data-mood']).toBe('proud')
    expect(setAttribute).toHaveBeenCalledWith('data-motion', 'scene')
    vi.advanceTimersByTime(1599); expect(removeAttribute).not.toHaveBeenCalledWith('data-move')
    vi.advanceTimersByTime(1); expect(removeAttribute).toHaveBeenCalledWith('data-move'); expect(removeAttribute).toHaveBeenCalledWith('data-motion')
    vi.advanceTimersByTime(1400); expect(draw().props['data-mood']).toBeUndefined() // the proud look lasts its 3 s
  })
  it('a wave while waiting: data-move="wave" with the excited look', () => {
    seen()
    fire('desk-gesture', { kind: 'wave' })
    expect(moves()).toEqual(['wave'])
    expect(draw().props['data-mood']).toBe('excited')
  })
  it('desk-hands and desk-camera are posted to Hub as they came', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) }))
    vi.stubGlobal('fetch', fetchFn)
    mount()
    const clip = { brow: 0.3, fired: null, frames: [[0, 0.5]] }
    fire('desk-hands', clip); fire('desk-camera', { frames: 60, faces: 1 })
    const posts = fetchFn.mock.calls.filter((c) => (c as unknown[])[1]) as unknown as [string, { body: string }][]
    expect(posts.map(([u, o]) => [u, JSON.parse(o.body)])).toEqual([['/api/desk/hands', clip], ['/api/desk/camera', { frames: 60, faces: 1 }]])
  })
  it('the salute hand is its own particle and symbol; the wave keeps its hand', () => {
    const v = mount()
    const p = find(v, (x) => x.props?.class === 'desk-p salute')
    expect(p).not.toBeNull()
    expect(find(p, (x) => x.props?.href === '#desk-s-salute')).not.toBeNull()
    expect(find(find(v, (x) => x.props?.class === 'desk-p hand'), (x) => x.props?.href === '#desk-s-hand')).not.toBeNull()
  })
  const PICTURE = { kind: 'picture', state: 'ok', heading: 'Red panda', lines: ['Species of mammal'], image: '/api/desk/picture/abc' } satisfies Card
  it.each<[string, () => void]>([
    ['a card is open', () => fire('desk-card', PICTURE)],
    ['the microphone is muted', () => fire('desk', { app: 'waiting', muted: true } satisfies DeskState)],
    ['she is listening', () => fire('desk', { app: 'listening', muted: false } satisfies DeskState)],
    ['a timer is showing', () => fire('desk', { app: 'waiting', muted: false, timerEndsAt: Date.now() + 60_000 } satisfies DeskState)],
    ['the screen is dimmed', () => fire('desk-dim', { on: true })],
    ['a mood is showing', () => fire('desk-react', { mood: 'happy', text: '' })],
  ])('no move while %s', (_name, block) => {
    seen(); block(); draw()
    fire('desk-gesture', { kind: 'salute' }); fire('desk-gesture', { kind: 'wave' })
    vi.advanceTimersByTime(2000)
    expect(moves()).toEqual([])
  })
  it.each<[string, DeskState]>([
    ['a turn', { app: 'listening', muted: false }],
    ['a mute', { app: 'waiting', muted: true }],
  ])('%s starting mid-salute cuts the salute short', (_name, next) => {
    seen()
    fire('desk-gesture', { kind: 'salute' })
    vi.advanceTimersByTime(200)
    removeAttribute.mockClear()
    fire('desk', next)
    expect(removeAttribute).toHaveBeenCalledWith('data-move')
  })
  it('a move already playing is not cut: a wave, then a salute 200 ms later, is the wave only', () => {
    seen()
    fire('desk-gesture', { kind: 'wave' })
    vi.advanceTimersByTime(200) // nothing has drawn since: only data-move on the root says a move is playing
    fire('desk-gesture', { kind: 'salute' })
    expect(moves()).toEqual(['wave'])
  })
  it('the wave after a wake and a real wave never overlap', () => {
    seen()
    fire('desk-dim', { on: true }); fire('desk-wake', {}); draw()
    vi.advanceTimersByTime(4500); expect(moves()).toEqual(['wakeup', 'wave'])
    fire('desk-gesture', { kind: 'wave' })
    expect(moves()).toEqual(['wakeup', 'wave'])
  })
  it('a gesture inside the wake-up story waits: only the story and the wake wave play', () => {
    seen()
    fire('desk-dim', { on: true }); fire('desk-wake', {}); draw()
    vi.advanceTimersByTime(300)
    fire('desk-gesture', { kind: 'salute' })
    vi.advanceTimersByTime(4200)
    expect(moves()).toEqual(['wakeup', 'wave'])
  })
  it('a gesture during the back-again greet (queued or playing) does nothing', () => {
    seen()
    fire('desk-away', {}); fire('desk-seen', { x: 0 }); draw()
    fire('desk-gesture', { kind: 'wave' }) // greet queued (300 ms)
    vi.advanceTimersByTime(800); draw()
    fire('desk-gesture', { kind: 'salute' }) // greet playing
    expect(moves()).toEqual([])
  })
  it.each([['a scene (sip, excited)', () => attrs.add('data-motion')], ['a move', () => attrs.add('data-move')]])('no move while %s is on the face', (_n, on) => {
    seen(); on()
    fire('desk-gesture', { kind: 'salute' })
    expect(moves()).toEqual([])
  })
  it('once the move and its look are over, the next gesture plays', () => {
    seen()
    fire('desk-gesture', { kind: 'wave' })
    vi.advanceTimersByTime(3001); draw()
    fire('desk-gesture', { kind: 'salute' })
    expect(moves()).toEqual(['wave', 'salute'])
  })
  it.each([[{ kind: 'nope' }], [{}], [null], [{ kind: 'excited' }]])('an unknown gesture %j does nothing', (detail) => {
    seen()
    fire('desk-gesture', detail)
    expect(moves()).toEqual([])
  })
  it('?move=salute plays the salute every 4 s (the recording aid)', () => {
    vi.stubGlobal('window', Object.assign(new EventTarget(), { HubDesk: undefined, matchMedia: () => ({ matches: false }), location: { search: '?desk=1&move=salute' } }))
    mount()
    vi.advanceTimersByTime(4000)
    expect(moves()).toEqual(['salute'])
    expect(draw().props['data-mood']).toBe('proud')
  })
})

describe('DeskScreen quiet badge (2026-11-16): quiet mode is on', () => {
  const badge = () => find(draw(), (x) => x.props?.class === 'desk-quiet')
  it('shows the mode and the way out while the app says quiet mode is on, and not otherwise', () => {
    mount(); expect(badge()).toBeNull()
    fire('desk', { app: 'waiting', muted: false, quiet: true } satisfies DeskState)
    expect(text(badge())).toBe('quiet · say "talk mode"')
    fire('desk', { app: 'thinking', muted: false, quiet: true } satisfies DeskState); expect(badge()).not.toBeNull()
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState); expect(badge()).toBeNull()
  })
  it('the muted, offline and night faces stay bare', () => {
    mount()
    fire('desk', { app: 'waiting', muted: true, quiet: true } satisfies DeskState); expect(badge()).toBeNull()
    fire('desk', { app: 'offline', muted: false, quiet: true } satisfies DeskState); expect(badge()).toBeNull()
    vi.setSystemTime(new Date('2026-11-13T23:30:00Z')); hk.slots = []; mount()
    fire('desk', { app: 'waiting', muted: false, quiet: true } satisfies DeskState); expect(badge()).toBeNull()
  })
  it('?quiet=1 in a plain browser previews it; with the app present the address is ignored', () => {
    browser('?desk=1&quiet=1'); mount(); expect(text(badge())).toBe('quiet · say "talk mode"')
    hk.slots = []; browser('?desk=1&quiet=1', true); mount(); expect(badge()).toBeNull()
  })
})

describe('DeskScreen clap hint (2026-11-16): a clap that was not loud enough', () => {
  const hint = () => find(draw(), (x) => x.props?.class === 'desk-hint')
  const badge = () => find(draw(), (x) => x.props?.class === 'desk-quiet')
  it('the hint from the app is drawn with its text, and goes when the app clears it', () => {
    mount(); expect(hint()).toBeNull()
    fire('desk', { app: 'speaking', muted: false, hint: 'Clap louder, or say Jarvis' } satisfies DeskState)
    expect(text(hint())).toBe('Clap louder, or say Jarvis')
    fire('desk', { app: 'speaking', muted: false } satisfies DeskState); expect(hint()).toBeNull()
  })
  it('the hint takes the place of the quiet badge while it shows', () => {
    mount()
    fire('desk', { app: 'speaking', muted: false, quiet: true, hint: 'Clap louder, or say Jarvis' } satisfies DeskState)
    expect(hint()).not.toBeNull(); expect(badge()).toBeNull()
    fire('desk', { app: 'speaking', muted: false, quiet: true } satisfies DeskState)
    expect(hint()).toBeNull(); expect(badge()).not.toBeNull()
  })
})

// Rock paper scissors (plan 2026-11-17): the phone runs the game and sends one whole picture per change (desk-game); the face only draws it.
describe('DeskScreen plays rock paper scissors (desk-game, 2026-11-17)', () => {
  const ev = (state: string, more = {}) => ({ game: 'rps', state, round: 1, james: 0, jarvis: 0, n: 0, at: 1, ...more })
  const panel = () => drawAll().find((x) => x.type === GamePanel) ?? null
  const startDots = () => drawAll().find((x) => x.type === StartDots) ?? null
  const seen = () => { mount(); fire('desk-seen', { x: 0 }); draw() }
  const moves = () => setAttribute.mock.calls.filter((c) => c[0] === 'data-move').map((c) => c[1])
  const gamePosts = (fetchFn: ReturnType<typeof vi.fn>) => (fetchFn.mock.calls as unknown as [string, { body: string }?][]).filter((c) => c[0] === '/api/desk/game').map((c) => JSON.parse(c[1]!.body))
  const PICTURE = { kind: 'picture', state: 'ok', heading: 'Red panda', lines: ['Species of mammal'], image: '/api/desk/picture/abc' } satisfies Card

  it('a game event shows the panel, with the face small as for a card, and is posted to Hub', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', fetchFn)
    seen()
    fire('desk-game', ev('ready', { by: 'voice' }))
    const root = draw()
    expect(root.props['data-game']).toBe('ready'); expect(root.props['data-card']).toBe('')
    expect(panel()!.props.view).toMatchObject({ state: 'ready', voice: true })
    expect(gamePosts(fetchFn)).toEqual([ev('ready', { by: 'voice' })])
  })
  it('the pick is not on screen at the 3rd pump, nor at shoot; it is at the reveal', () => {
    seen()
    fire('desk-game', ev('count', { n: 3, pick: 'scissors' })); expect(panel()!.props.view.pick).toBeNull()
    fire('desk-game', ev('shoot', { pick: 'scissors' })); expect(panel()!.props.view).toMatchObject({ state: 'shoot', pick: null })
    fire('desk-game', ev('reveal', { pick: 'scissors', his: 'rock', winner: 'james', james: 1 })); expect(panel()!.props.view.pick).toBe('scissors')
  })
  it('the face is calm when Jarvis wins, surprised when he loses, curious at a draw or a hand he did not catch', () => {
    seen()
    const reveal = (winner: string) => { fire('desk-game', ev('reveal', { pick: 'rock', his: 'rock', winner })); return draw().props['data-mood'] }
    expect(reveal('jarvis')).toBe('calm'); expect(reveal('james')).toBe('surprised'); expect(reveal('draw')).toBe('curious')
    fire('desk-game', ev('again', { n: 1 })); expect(draw().props['data-mood']).toBe('curious')
    fire('desk-game', ev('ready')); expect(draw().props['data-mood']).toBeUndefined()
  })
  it('the match result is a panel with the score and both lines, no caption under a full face, and no page timer takes it off', () => {
    seen()
    fire('desk-game', ev('match', { winner: 'jarvis', james: 1, jarvis: 2, round: 3 }))
    const root = draw()
    expect(root.props['data-game']).toBe('match'); expect(root.props['data-card']).toBe(''); expect(root.props['data-mood']).toBe('calm'); expect(root.props['data-says']).toBeUndefined()
    expect(panel()!.props.view).toMatchObject({ state: 'match', winner: 'jarvis', james: 1, jarvis: 2 })
    expect(text(root)).not.toContain('Jarvis wins')
    vi.advanceTimersByTime(60_000); expect(panel()).not.toBeNull() // the phone holds it 6 s and sends off
    fire('desk-game', ev('off', { why: 'done' }))
    expect(panel()).toBeNull(); expect(draw().props['data-mood']).toBeUndefined(); expect(draw().props['data-card']).toBeUndefined()
  })
  it('off takes the game off', () => {
    seen()
    fire('desk-game', ev('ready')); fire('desk-game', ev('off', { why: 'tap' }))
    expect(panel()).toBeNull(); expect(draw().props['data-game']).toBeUndefined()
  })
  // Jarvis's lines: the page's player is a fake Audio element, so what would be played is read off it
  const sound = () => { const played: string[] = []; const el = { src: '', playbackRate: 1, defaultPlaybackRate: 1, play: vi.fn(async () => { played.push(el.src) }), pause: vi.fn() }; const make = vi.fn(function () { return el }); vi.stubGlobal('Audio', make); return { played, el, make } }
  const reveal = (winner = 'james') => fire('desk-game', ev('reveal', { pick: 'rock', his: 'paper', winner, james: 1 }))
  it("a round's result is said once, at his voice's speed, and shown as the result line", () => {
    const { played, el } = sound(); seen()
    reveal()
    expect(played).toHaveLength(1); expect(played[0]).toMatch(/^\/api\/desk\/game-line\/win\d$/); expect(el.playbackRate).toBe(1.15)
    expect(GAME_LINES.win).toContain(panel()!.props.view.line.text)
  })
  it('the same moment twice says two different lines', () => {
    const { played } = sound(); seen()
    reveal(); reveal()
    expect(played).toHaveLength(2); expect(played[0]).not.toBe(played[1])
  })
  it('a match and a missed throw have lines too', () => {
    const { played } = sound(); seen()
    fire('desk-game', ev('match', { winner: 'jarvis', james: 1, jarvis: 2 })); expect(played[0]).toMatch(/matchlose\d$/)
    fire('desk-game', ev('again', { n: 1 })); expect(played[1]).toMatch(/again\d$/)
  })
  it('quiet mode: the words show, nothing is played', () => {
    const { make } = sound(); seen()
    fire('desk', { app: 'waiting', muted: false, quiet: true } satisfies DeskState)
    reveal()
    expect(make).not.toHaveBeenCalled(); expect(panel()!.props.view.line).not.toBeNull()
  })
  it.each([['a talk', { app: 'listening', muted: false }], ['a mute', { app: 'waiting', muted: true }]])('%s: nothing is played, and a playing line is cut', (_n, d) => {
    const { played, el } = sound(); seen()
    reveal(); expect(played).toHaveLength(1)
    const before = el.pause.mock.calls.length
    fire('desk', d as DeskState); expect(el.pause.mock.calls.length).toBeGreaterThan(before)
    reveal(); expect(played).toHaveLength(1)
  })
  it('off and Stop cut the line', () => {
    const { el } = sound(); seen()
    reveal(); let n = el.pause.mock.calls.length
    fire('desk-game', ev('off', { why: 'done' })); expect(el.pause.mock.calls.length).toBeGreaterThan(n)
    reveal(); n = el.pause.mock.calls.length
    panel()!.props.onStop(); expect(el.pause.mock.calls.length).toBeGreaterThan(n)
  })
  it('a plain browser shows the line and plays nothing', () => {
    const { make } = sound(); browser('?desk=1'); seen()
    reveal()
    expect(make).not.toHaveBeenCalled(); expect(panel()!.props.view.line).not.toBeNull()
  })
  it('a talk or a mute takes the face at once', () => {
    seen()
    fire('desk-game', ev('ready')); expect(panel()).not.toBeNull()
    fire('desk', { app: 'listening', muted: false } satisfies DeskState); expect(panel()).toBeNull()
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState); fire('desk-game', ev('ready')); expect(panel()).not.toBeNull()
    fire('desk', { app: 'waiting', muted: true } satisfies DeskState); expect(panel()).toBeNull()
  })
  it('a game event that comes before the waiting state is kept, and drawn as soon as he is waiting', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', fetchFn)
    seen()
    fire('desk', { app: 'listening', muted: false } satisfies DeskState)
    fire('desk-game', ev('ready', { by: 'voice' }))
    expect(panel()).toBeNull(); expect(gamePosts(fetchFn)).toHaveLength(1) // not drawn, still logged
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState)
    expect(panel()!.props.view.state).toBe('ready')
  })
  it('no wave back during a game', () => {
    seen()
    fire('desk-game', ev('ready')); draw()
    fire('desk-gesture', { kind: 'wave' }); vi.advanceTimersByTime(2000)
    expect(moves()).toEqual([])
  })
  it('a game closes an open card', () => {
    seen()
    fire('desk-card', PICTURE); draw()
    fire('desk-game', ev('ready'))
    expect(drawAll().find((x) => x.type === CardView && !x.props.leaving)).toBeUndefined()
    expect(panel()).not.toBeNull()
  })
  it('a phone that goes quiet: the picture comes off by itself', () => {
    seen()
    fire('desk-game', ev('ready')); expect(panel()).not.toBeNull()
    vi.advanceTimersByTime(25_001); expect(panel()).toBeNull()
  })
  it('Escape, or a tap on the panel, stops the game on the phone', () => {
    seen()
    fire('desk-game', ev('ready'))
    window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
    expect(hubDesk.stopGame).toHaveBeenCalledTimes(1); expect(panel()).toBeNull()
    fire('desk-game', ev('ready'))
    panel()!.props.onStop()
    expect(hubDesk.stopGame).toHaveBeenCalledTimes(2); expect(panel()).toBeNull()
    fire('desk-gesture', { kind: 'wave' }); expect(moves()).toEqual(['wave']) // the game is over for the face too
  })
  it('a running timer stays small in the corner during a game', () => {
    seen()
    fire('desk', { app: 'waiting', muted: false, timerEndsAt: Date.now() + 60_000 } satisfies DeskState); draw()
    expect(classList.add).toHaveBeenCalledWith('desk--timer')
    fire('desk-game', ev('ready')); draw()
    expect(classList.remove).toHaveBeenCalledWith('desk--timer')
  })
  it('?game=rps&state=shoot previews in a plain browser, and stays', () => {
    browser('?desk=1&game=rps&state=shoot')
    mount()
    expect(draw().props['data-game']).toBe('shoot')
    vi.advanceTimersByTime(60_000)
    expect(panel()!.props.view).toMatchObject({ state: 'shoot', pick: null })
  })
  it('a game wakes the night face', () => {
    vi.setSystemTime(new Date('2026-11-13T23:30:00Z'))
    expect(mount().props['data-face']).toBe('sleepy')
    fire('desk-game', ev('ready'))
    expect(draw().props['data-face']).toBe('idle'); expect(panel()).not.toBeNull()
  })
  it('start pumps 1 and 2: a dot row for 1.2 s, and nothing else on the face changes', () => {
    seen()
    fire('desk-game', ev('dots1', { round: 0, n: 1 }))
    expect(startDots()!.props.n).toBe(1); expect(panel()).toBeNull()
    const root = draw(); expect(root.props['data-card']).toBeUndefined(); expect(root.props['data-game']).toBeUndefined(); expect(root.props['data-mood']).toBeUndefined()
    fire('desk-game', ev('dots2', { round: 0, n: 2 })); expect(startDots()!.props.n).toBe(2)
    fire('desk-gesture', { kind: 'wave' }); expect(moves()).toEqual(['wave']) // not a game: a wave is still waved back
    vi.advanceTimersByTime(1201); expect(startDots()).toBeNull()
  })
  it('at night the start dots still show, and the night face stays asleep', () => {
    vi.setSystemTime(new Date('2026-11-13T23:30:00Z'))
    mount()
    fire('desk-game', ev('dots1', { round: 0, n: 1 }))
    expect(startDots()!.props.n).toBe(1); expect(draw().props['data-face']).toBe('sleepy')
  })
  it('the start dots give way to the ready picture', () => {
    seen()
    fire('desk-game', ev('dots2', { round: 0, n: 2 })); fire('desk-game', ev('ready', { by: 'pumps' }))
    expect(startDots()).toBeNull(); expect(panel()!.props.view.state).toBe('ready')
  })
  it('?game=rps&demo=1 plays one scripted match in a plain browser and posts nothing to Hub', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', fetchFn)
    browser('?desk=1&game=rps&demo=1')
    mount()
    const seenStates = new Set<string>()
    const end = DEMO[DEMO.length - 1][0]
    for (let t = 0; t <= end; t += 50) { const p = panel(); if (p) seenStates.add(p.props.view.state); else if (startDots()) seenStates.add('dots'); vi.advanceTimersByTime(50) }
    expect([...seenStates].sort()).toEqual(['count', 'dots', 'match', 'ready', 'reveal', 'shoot'])
    expect(panel()).toBeNull(); expect(draw().props['data-face']).toBe('idle')
    expect(gamePosts(fetchFn)).toEqual([])
  })
})

describe('DeskScreen plays noughts and crosses (desk-game, 2026-11-17)', () => {
  const ev = (state: string, more = {}) => ({ game: 'ttt', state, board: '.........', cur: -1, fill: 0, n: 0, at: 1, ...more })
  const panel = () => drawAll().find((x) => x.type === TttPanel) ?? null
  const seen = () => { mount(); fire('desk-seen', { x: 0 }); draw() }
  const moves = () => setAttribute.mock.calls.filter((c) => c[0] === 'data-move').map((c) => c[1])
  const gamePosts = (fetchFn: ReturnType<typeof vi.fn>) => (fetchFn.mock.calls as unknown as [string, { body: string }?][]).filter((c) => c[0] === '/api/desk/game').map((c) => JSON.parse(c[1]!.body))
  const WON = { board: 'XXOXO.O..', cell: 6, winner: 'jarvis', line: [2, 4, 6] }
  const gazes = () => { const of = (k: string) => setProperty.mock.calls.filter((c) => c[0] === k).at(-1)?.[1]; return [of('--gx'), of('--gy')] }

  it('a ttt event shows the board panel, with the face small as for a card, and is posted to Hub', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', fetchFn)
    seen()
    fire('desk-game', ev('ready', { by: 'cross' }))
    const root = draw()
    expect(root.props['data-game']).toBe('ready'); expect(root.props['data-card']).toBe('')
    expect(panel()!.props.view).toMatchObject({ game: 'ttt', state: 'ready' })
    expect(gamePosts(fetchFn)).toEqual([ev('ready', { by: 'cross' })])
    expect(drawAll().find((x) => x.type === GamePanel)).toBeUndefined()
  })
  it('a tap on a square goes to the phone and draws nothing by itself', () => {
    seen()
    fire('desk-game', ev('ready'))
    panel()!.props.onCell(3)
    expect(hubDesk.gameTap).toHaveBeenCalledWith(3)
    expect(panel()!.props.view.board).toEqual(Array(9).fill(null))
  })
  it('Stop, or Escape, stops the game on the phone', () => {
    seen()
    fire('desk-game', ev('ready'))
    panel()!.props.onMenu() // the Menu button: this app has no toMenu, so it stops
    expect(hubDesk.stopGame).toHaveBeenCalledTimes(1); expect(panel()).toBeNull()
    fire('desk-game', ev('ready'))
    window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
    expect(hubDesk.stopGame).toHaveBeenCalledTimes(2); expect(panel()).toBeNull()
  })
  it('while Jarvis thinks his eyes go to his square, then back', () => {
    seen()
    fire('desk-game', ev('think', { board: '....X....', cell: 4, move: 0 }))
    expect(setProperty).toHaveBeenCalledWith('--gx', '-6.0'); expect(setProperty).toHaveBeenCalledWith('--gy', '4.0')
    fire('desk-game', ev('turn', { board: 'O...X....', cell: 0 })); expect(gazes()).toEqual(['0.0', '0.0'])
    fire('desk-game', ev('think', { board: 'O...X.X..', cell: 6, move: 8 })); expect(gazes()).toEqual(['6.0', '8.0'])
  })
  it('during a game the camera does not take the eyes back; when the game ends they go back to him', () => {
    seen()
    fire('desk-game', ev('turn', { board: 'O...X....', cur: 2, fill: 1000 })); expect(gazes()).toEqual(['6.0', '0.0'])
    fire('desk-seen', { x: -1 }); expect(gazes()).toEqual(['6.0', '0.0'])
    fire('desk-game', ev('off', { why: 'tap' })); expect(gazes()).toEqual(['-10.0', '0.0'])
  })
  it('on his go the eyes follow the column his cursor is in', () => {
    seen()
    fire('desk-game', ev('turn', { board: 'O...X....', cur: 2, fill: 1000 })); expect(gazes()).toEqual(['6.0', '0.0'])
    fire('desk-game', ev('turn', { board: 'O...X....', cur: 3, fill: 1000 })); expect(gazes()).toEqual(['-6.0', '0.0'])
    fire('desk-game', ev('turn', { board: 'O...X....', cur: 7, fill: 1000 })); expect(gazes()).toEqual(['0.0', '0.0'])
    fire('desk-game', ev('turn', { board: 'O...X....', cur: 2, fill: 1000 })); fire('desk-game', ev('turn', { board: 'O...X....' })); expect(gazes()).toEqual(['0.0', '0.0'])
  })
  it("the face is calm on his go and when Jarvis wins, surprised when he loses, curious at a draw; the plain face on Jarvis's go", () => {
    seen()
    const mood = (state: string, more = {}) => { fire('desk-game', ev(state, more)); return draw().props['data-mood'] }
    expect(mood('ready')).toBe('calm'); expect(mood('turn', { board: 'O...X....' })).toBe('calm')
    expect(mood('think', { board: '....X....', cell: 4, move: 0 })).toBeUndefined()
    expect(mood('result', WON)).toBe('calm')
    expect(mood('result', { board: 'XOXOX.X.O', cell: 2, winner: 'james', line: [2, 4, 6] })).toBe('surprised')
    expect(mood('result', { board: 'XOXXOOOXX', cell: 8, winner: 'draw' })).toBe('curious')
  })
  it('the result has no page timer; off takes it off', () => {
    seen()
    fire('desk-game', ev('result', WON))
    vi.advanceTimersByTime(60_000); expect(panel()!.props.view).toMatchObject({ state: 'result', winner: 'jarvis' })
    fire('desk-game', ev('off', { why: 'done' }))
    expect(panel()).toBeNull(); expect(draw().props['data-card']).toBeUndefined()
  })
  it('a rock paper scissors off does not take the board off', () => {
    seen()
    fire('desk-game', ev('ready')); fire('desk-game', { game: 'rps', state: 'off', round: 1, james: 0, jarvis: 0, n: 0, why: 'busy', at: 1 })
    expect(panel()).not.toBeNull()
  })
  it('the start dot of a held X gives way to the board', () => {
    seen()
    fire('desk-game', { game: 'rps', state: 'dots1', round: 0, james: 0, jarvis: 0, n: 1, at: 1 })
    expect(drawAll().find((x) => x.type === StartDots)!.props.n).toBe(1); expect(panel()).toBeNull()
    fire('desk-game', ev('ready', { by: 'cross' }))
    expect(drawAll().find((x) => x.type === StartDots)).toBeUndefined(); expect(panel()!.props.view.state).toBe('ready')
  })
  it('a talk or a mute takes the face at once', () => {
    seen()
    fire('desk-game', ev('ready')); expect(panel()).not.toBeNull()
    fire('desk', { app: 'listening', muted: false } satisfies DeskState); expect(panel()).toBeNull()
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState); fire('desk-game', ev('ready')); expect(panel()).not.toBeNull()
    fire('desk', { app: 'waiting', muted: true } satisfies DeskState); expect(panel()).toBeNull()
  })
  it('an event that comes before the waiting state is kept, and drawn as soon as he is waiting', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', fetchFn)
    seen()
    fire('desk', { app: 'listening', muted: false } satisfies DeskState)
    fire('desk-game', ev('ready', { by: 'voice' }))
    expect(panel()).toBeNull(); expect(gamePosts(fetchFn)).toHaveLength(1)
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState)
    expect(panel()!.props.view.state).toBe('ready')
  })
  it('no wave back during the game', () => {
    seen()
    fire('desk-game', ev('ready')); draw()
    fire('desk-gesture', { kind: 'wave' }); vi.advanceTimersByTime(2000)
    expect(moves()).toEqual([])
  })
  it('the game wakes the night face', () => {
    vi.setSystemTime(new Date('2026-11-13T23:30:00Z'))
    expect(mount().props['data-face']).toBe('sleepy')
    fire('desk-game', ev('ready'))
    expect(draw().props['data-face']).toBe('idle'); expect(panel()).not.toBeNull()
  })
  it('a running timer stays small in the corner', () => {
    seen()
    fire('desk', { app: 'waiting', muted: false, timerEndsAt: Date.now() + 60_000 } satisfies DeskState); draw()
    expect(classList.add).toHaveBeenCalledWith('desk--timer')
    fire('desk-game', ev('ready')); draw()
    expect(classList.remove).toHaveBeenCalledWith('desk--timer')
  })
  it('a phone that goes quiet on his go: the board comes off after 65 s', () => {
    seen()
    fire('desk-game', ev('ready')); vi.advanceTimersByTime(64_000); expect(panel()).not.toBeNull()
    vi.advanceTimersByTime(1001); expect(panel()).toBeNull()
  })
  it('"Game stopped" holds 4 s', () => {
    seen()
    fire('desk-game', ev('cancelled', { why: 'hand' })); vi.advanceTimersByTime(3900); expect(panel()!.props.view.state).toBe('cancelled')
    vi.advanceTimersByTime(101); expect(panel()).toBeNull()
  })
  it('?game=ttt&state=jarviswins previews in a plain browser, and stays', () => {
    browser('?desk=1&game=ttt&state=jarviswins')
    mount()
    expect(draw().props['data-game']).toBe('result')
    vi.advanceTimersByTime(60_000)
    expect(panel()!.props.view).toMatchObject({ state: 'result', winner: 'jarvis' })
  })
  it('?game=ttt&demo=1 plays one scripted game and posts nothing to Hub', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', fetchFn)
    browser('?desk=1&game=ttt&demo=1')
    mount()
    const seenStates = new Set<string>()
    const end = TTT_DEMO[TTT_DEMO.length - 1][0]
    for (let t = 0; t <= end; t += 50) { const p = panel(); if (p) seenStates.add(p.props.view.state); vi.advanceTimersByTime(50) }
    expect([...seenStates].sort()).toEqual(['ready', 'result', 'think', 'turn'])
    expect(panel()).toBeNull()
    expect(gamePosts(fetchFn)).toEqual([])
  })
})

describe('DeskScreen plays connect 4 (the focus break, desk-game, 2026-11-17)', () => {
  const B0 = '.'.repeat(42)
  const ev = (state: string, more = {}) => ({ game: 'c4', state, board: B0, cur: -1, fill: 0, n: 0, g: 1, left: 300000, at: 1, ...more })
  const panel = () => drawAll().find((x) => x.type === C4Panel) ?? null
  const seen = () => { mount(); fire('desk-seen', { x: 0 }); draw() }
  const moves = () => setAttribute.mock.calls.filter((c) => c[0] === 'data-move').map((c) => c[1])
  const gamePosts = (fetchFn: ReturnType<typeof vi.fn>) => (fetchFn.mock.calls as unknown as [string, { body: string }?][]).filter((c) => c[0] === '/api/desk/game').map((c) => JSON.parse(c[1]!.body))
  const gazes = () => { const of = (k: string) => setProperty.mock.calls.filter((c) => c[0] === k).at(-1)?.[1]; return [of('--gx'), of('--gy')] }
  const WON = { board: B0.slice(0, 38) + 'XXXX', col: 6, winner: 'james', line: [38, 39, 40, 41] }
  const src = readFileSync(new URL('../src/desk/DeskScreen.tsx', import.meta.url), 'utf8')

  it('a c4 event shows the board panel, with the face small as for a card, and is posted to Hub', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', fetchFn)
    seen()
    fire('desk-game', ev('ready', { by: 'thumbs' }))
    const root = draw()
    expect(root.props['data-game']).toBe('ready'); expect(root.props['data-card']).toBe('')
    expect(panel()!.props.view).toMatchObject({ game: 'c4', state: 'ready', left: 300000 })
    expect(gamePosts(fetchFn)).toEqual([ev('ready', { by: 'thumbs' })])
    expect(drawAll().find((x) => x.type === GamePanel)).toBeUndefined(); expect(drawAll().find((x) => x.type === TttPanel)).toBeUndefined()
  })
  it('a tap on a column goes to the phone and draws nothing by itself', () => {
    seen()
    fire('desk-game', ev('ready'))
    panel()!.props.onCol(4)
    expect(hubDesk.gameTap).toHaveBeenCalledWith(4)
    expect(panel()!.props.view.board).toEqual(Array(42).fill(null))
  })
  it('Stop, or Escape, stops the break on the phone', () => {
    seen()
    fire('desk-game', ev('ready'))
    panel()!.props.onMenu() // the Menu button: this app has no toMenu, so it stops
    expect(hubDesk.stopGame).toHaveBeenCalledTimes(1); expect(panel()).toBeNull()
    fire('desk-game', ev('ready'))
    window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
    expect(hubDesk.stopGame).toHaveBeenCalledTimes(2); expect(panel()).toBeNull()
  })
  it('on his go the eyes follow his column; while Jarvis thinks they go to his column, then back', () => {
    seen()
    fire('desk-game', ev('turn', { cur: 6, fill: 1000 })); expect(gazes()).toEqual(['6.0', '0.0'])
    fire('desk-game', ev('turn', { cur: 0, fill: 1000 })); expect(gazes()).toEqual(['-6.0', '0.0'])
    fire('desk-game', ev('turn', { cur: 3, fill: 1000 })); expect(gazes()).toEqual(['0.0', '0.0'])
    fire('desk-game', ev('think', { board: B0.slice(0, 38) + 'X...', col: 3, move: 0 })); expect(gazes()).toEqual(['-6.0', '6.0'])
    fire('desk-game', ev('think', { board: B0.slice(0, 38) + 'X...', col: 3, move: 5 })); expect(gazes()).toEqual(['4.0', '6.0'])
    fire('desk-game', ev('turn')); expect(gazes()).toEqual(['0.0', '0.0'])
  })
  it('during the break the camera does not take the eyes back; when it ends they go back to him', () => {
    seen()
    fire('desk-game', ev('turn', { cur: 6, fill: 1000 })); expect(gazes()).toEqual(['6.0', '0.0'])
    fire('desk-seen', { x: -1 }); expect(gazes()).toEqual(['6.0', '0.0'])
    fire('desk-game', ev('off', { why: 'tap' })); expect(gazes()).toEqual(['-10.0', '0.0'])
  })
  it("the face is calm on his go, on a Jarvis win and at Back to work; surprised when he loses; curious at a draw; plain on Jarvis's go", () => {
    seen()
    const mood = (state: string, more = {}) => { fire('desk-game', ev(state, more)); return draw().props['data-mood'] }
    expect(mood('ready')).toBe('calm'); expect(mood('turn')).toBe('calm')
    expect(mood('think', { board: B0.slice(0, 38) + 'X...', col: 3, move: 0 })).toBeUndefined()
    expect(mood('result', WON)).toBe('surprised')
    expect(mood('result', { board: B0.slice(0, 14) + 'O......O......O......O......', col: 0, winner: 'jarvis', line: [14, 21, 28, 35] })).toBe('calm')
    expect(mood('result', { winner: 'draw' })).toBe('curious')
    expect(mood('over', { left: 0, why: 'time' })).toBe('calm')
  })
  it('the clock goes down with the page\'s clock', () => {
    seen()
    fire('desk-game', ev('ready'))
    vi.advanceTimersByTime(5000)
    const p = panel()!
    expect(p.props.now - p.props.view.at).toBe(5000)
  })
  it('the corner clock is redrawn once a second', () => {
    expect(src).toContain('setInterval(() => { if (c4Ticks(gameNow, Date.now()) && inGame()) redraw((n) => n + 1) }, 1000)')
    expect(src).toContain('clearInterval(c4Tick)')
  })
  it('"Back to work" shows for 4 s; off takes it off', () => {
    seen()
    fire('desk-game', ev('over', { left: 0, why: 'time' }))
    expect(draw().props['data-game']).toBe('over'); expect(panel()!.props.view.state).toBe('over')
    vi.advanceTimersByTime(3900); expect(panel()!.props.view.state).toBe('over')
    vi.advanceTimersByTime(101); expect(panel()).toBeNull()
    fire('desk-game', ev('over', { left: 0, why: 'time' })); fire('desk-game', ev('off', { why: 'time' }))
    expect(panel()).toBeNull(); expect(draw().props['data-card']).toBeUndefined()
  })
  it('a result stays up to 35 s with no event', () => {
    seen()
    fire('desk-game', ev('result', WON))
    vi.advanceTimersByTime(34_000); expect(panel()!.props.view).toMatchObject({ state: 'result', winner: 'james' })
    vi.advanceTimersByTime(1001); expect(panel()).toBeNull()
  })
  it('another game\'s off does not take the board off', () => {
    seen()
    fire('desk-game', ev('ready'))
    fire('desk-game', { game: 'rps', state: 'off', round: 1, james: 0, jarvis: 0, n: 0, why: 'busy', at: 1 })
    fire('desk-game', { game: 'ttt', state: 'off', board: '.........', cur: -1, fill: 0, n: 0, why: 'busy', at: 1 })
    expect(panel()).not.toBeNull()
  })
  it('the start dot of the thumbs gives way to the board', () => {
    seen()
    fire('desk-game', { game: 'rps', state: 'dots1', round: 0, james: 0, jarvis: 0, n: 1, at: 1 })
    expect(drawAll().find((x) => x.type === StartDots)!.props.n).toBe(1); expect(panel()).toBeNull()
    fire('desk-game', ev('ready', { by: 'thumbs' }))
    expect(drawAll().find((x) => x.type === StartDots)).toBeUndefined(); expect(panel()!.props.view.state).toBe('ready')
  })
  it('a talk or a mute takes the face at once', () => {
    seen()
    fire('desk-game', ev('ready')); expect(panel()).not.toBeNull()
    fire('desk', { app: 'listening', muted: false } satisfies DeskState); expect(panel()).toBeNull()
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState); fire('desk-game', ev('ready')); expect(panel()).not.toBeNull()
    fire('desk', { app: 'waiting', muted: true } satisfies DeskState); expect(panel()).toBeNull()
  })
  it('an event that comes before the waiting state is kept, and drawn as soon as he is waiting', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', fetchFn)
    seen()
    fire('desk', { app: 'listening', muted: false } satisfies DeskState)
    fire('desk-game', ev('ready', { by: 'voice' }))
    expect(panel()).toBeNull(); expect(gamePosts(fetchFn)).toHaveLength(1)
    fire('desk', { app: 'waiting', muted: false } satisfies DeskState)
    expect(panel()!.props.view.state).toBe('ready')
  })
  it('no wave back during the break', () => {
    seen()
    fire('desk-game', ev('ready')); draw()
    fire('desk-gesture', { kind: 'wave' }); vi.advanceTimersByTime(2000)
    expect(moves()).toEqual([])
  })
  it('the break wakes the night face', () => {
    vi.setSystemTime(new Date('2026-11-13T23:30:00Z'))
    expect(mount().props['data-face']).toBe('sleepy')
    fire('desk-game', ev('ready'))
    expect(draw().props['data-face']).toBe('idle'); expect(panel()).not.toBeNull()
  })
  it('a running kitchen timer stays small in the corner', () => {
    seen()
    fire('desk', { app: 'waiting', muted: false, timerEndsAt: Date.now() + 60_000 } satisfies DeskState); draw()
    expect(classList.add).toHaveBeenCalledWith('desk--timer')
    fire('desk-game', ev('ready')); draw()
    expect(classList.remove).toHaveBeenCalledWith('desk--timer')
  })
  it('a phone that goes quiet on his go: the board comes off after 65 s', () => {
    seen()
    fire('desk-game', ev('ready')); vi.advanceTimersByTime(64_000); expect(panel()).not.toBeNull()
    vi.advanceTimersByTime(1001); expect(panel()).toBeNull()
  })
  it('?game=c4&state=youwin previews in a plain browser, and stays', () => {
    browser('?desk=1&game=c4&state=youwin')
    mount()
    expect(draw().props['data-game']).toBe('result')
    vi.advanceTimersByTime(60_000)
    expect(panel()!.props.view).toMatchObject({ state: 'result', winner: 'james' })
  })
  it('?game=c4&state=over previews Back to work', () => {
    browser('?desk=1&game=c4&state=over')
    mount()
    expect(draw().props['data-game']).toBe('over')
  })
  it('?game=c4&demo=1 plays one scripted game, ends with Back to work, and posts nothing to Hub', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', fetchFn)
    browser('?desk=1&game=c4&demo=1')
    mount()
    const seenStates = new Set<string>()
    const end = C4_DEMO[C4_DEMO.length - 1][0]
    for (let t = 0; t <= end; t += 50) { const p = panel(); if (p) seenStates.add(p.props.view.state); vi.advanceTimersByTime(50) }
    expect([...seenStates].sort()).toEqual(['over', 'ready', 'result', 'think', 'turn'])
    expect(panel()).toBeNull()
    expect(gamePosts(fetchFn)).toEqual([])
  })
})

describe('DeskScreen shows the game menu (desk-game, 2026-11-17)', () => {
  const B0 = '.'.repeat(42)
  const ev = (state: string, more = {}) => ({ game: 'menu', state, cur: -1, fill: 0, tall: true, at: 1, ...more })
  const panel = () => drawAll().find((x) => x.type === MenuPanel) ?? null
  const seen = () => { mount(); fire('desk-seen', { x: 0 }); draw() }
  const moves = () => setAttribute.mock.calls.filter((c) => c[0] === 'data-move').map((c) => c[1])
  const gamePosts = (fetchFn: ReturnType<typeof vi.fn>) => (fetchFn.mock.calls as unknown as [string, { body: string }?][]).filter((c) => c[0] === '/api/desk/game').map((c) => JSON.parse(c[1]!.body))
  const gazes = () => { const of = (k: string) => setProperty.mock.calls.filter((c) => c[0] === k).at(-1)?.[1]; return [of('--gx'), of('--gy')] }
  const c4Ready = { game: 'c4', state: 'ready', board: B0, cur: -1, fill: 0, n: 0, g: 1, left: 300000, by: 'menu', at: 2 }
  const tttReady = { game: 'ttt', state: 'ready', board: '.........', cur: -1, fill: 0, n: 0, by: 'menu', at: 2 }
  const rpsReady = { game: 'rps', state: 'ready', round: 1, james: 0, jarvis: 0, n: 0, by: 'menu', at: 2 }
  const hint = () => drawAll().find((x) => typeof x.props?.class === 'string' && x.props.class.split(' ').includes('desk-menu-hint')) ?? null

  it('a menu event shows MenuPanel, with the face small as for a card, and is posted to Hub', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', fetchFn)
    seen()
    fire('desk-game', ev('open', { by: 'fists' }))
    const root = draw()
    expect(root.props['data-game']).toBe('open'); expect(root.props['data-card']).toBe('')
    expect(panel()!.props.view).toMatchObject({ game: 'menu', state: 'open', cur: -1 })
    expect(gamePosts(fetchFn)).toEqual([ev('open', { by: 'fists' })])
  })
  it('a tap on a tile goes to the phone and draws nothing by itself', () => {
    seen()
    fire('desk-game', ev('open'))
    panel()!.props.onPick(2)
    expect(hubDesk.gameTap).toHaveBeenCalledWith(2)
    expect(panel()!.props.view).toMatchObject({ state: 'open', pick: -1 })
  })
  it('the eyes follow the cursor through the phone\'s four-tile list: 2 across, 2 down', () => {
    Object.assign(hubDesk, { edgeOver: vi.fn(), dotsOver: vi.fn() }) // an app that has both games, so all four tiles draw
    seen()
    fire('desk-game', ev('open', { cur: 3, fill: 1000, tall: false, tiles: ['rps', 'focus', 'edge', 'dots'] }))
    expect(gazes()).toEqual(['3.0', '2.0'])
  })
  it('the eyes follow the cursor through the five-tile list: 3 across sideways, tile 4 is the last tile, two wide', () => {
    Object.assign(hubDesk, { edgeOver: vi.fn(), dotsOver: vi.fn(), countdownOver: vi.fn() })
    seen()
    fire('desk-game', ev('open', { cur: 4, fill: 1000, tall: false, tiles: ['rps', 'focus', 'edge', 'dots', 'countdown'] }))
    expect(gazes()).toEqual(['0.0', '2.0'])
  })
  it('Stop, or Escape, closes the menu on the phone', () => {
    seen()
    fire('desk-game', ev('open'))
    panel()!.props.onStop()
    expect(hubDesk.stopGame).toHaveBeenCalledTimes(1); expect(panel()).toBeNull()
    fire('desk-game', ev('open'))
    window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
    expect(hubDesk.stopGame).toHaveBeenCalledTimes(2); expect(panel()).toBeNull()
  })
  it('the eyes go to the tile his cursor is on: across and down the grid (2 across upright, 3 across sideways)', () => {
    seen()
    fire('desk-game', ev('open', { cur: 0, fill: 1000 })); expect(gazes()).toEqual(['-3.0', '-2.0'])
    fire('desk-game', ev('open', { cur: 2, fill: 1000 })); expect(gazes()).toEqual(['-3.0', '2.0'])
    fire('desk-game', ev('open', { cur: 1, fill: 1000 })); expect(gazes()).toEqual(['3.0', '-2.0'])
    fire('desk-game', ev('open', { cur: 0, fill: 1000, tall: false })); expect(gazes()).toEqual(['-6.0', '-2.0'])
    fire('desk-game', ev('open', { tall: false })); expect(gazes()).toEqual(['0.0', '0.0'])
  })
  it('the face is curious while he chooses and plain on the pick', () => {
    seen()
    fire('desk-game', ev('open')); expect(draw().props['data-mood']).toBe('curious')
    fire('desk-game', ev('picked', { pick: 'rps', via: 'tap' })); expect(draw().props['data-mood']).toBeUndefined()
  })
  it('the game he picked takes the menu\'s place', () => {
    seen()
    const pick = () => { fire('desk-game', ev('open')); fire('desk-game', ev('picked', { pick: 'focus', via: 'tap' })); expect(panel()!.props.view.pick).toBe(2) }
    pick(); fire('desk-game', c4Ready)
    expect(drawAll().find((x) => x.type === C4Panel)).toBeDefined(); expect(panel()).toBeNull()
    fire('desk-game', { ...c4Ready, state: 'off', why: 'tap' })
    pick(); fire('desk-game', tttReady)
    expect(drawAll().find((x) => x.type === TttPanel)).toBeDefined(); expect(panel()).toBeNull()
    fire('desk-game', { ...tttReady, state: 'off', why: 'tap' })
    pick(); fire('desk-game', rpsReady)
    expect(drawAll().find((x) => x.type === GamePanel)!.props.view.voice).toBe(true); expect(panel()).toBeNull()
  })
  it('a menu off takes the menu off; another game\'s off does not', () => {
    seen()
    fire('desk-game', ev('open'))
    fire('desk-game', { ...rpsReady, state: 'off', why: 'tap' }); fire('desk-game', { ...tttReady, state: 'off', why: 'tap' }); fire('desk-game', { ...c4Ready, state: 'off', why: 'tap' })
    expect(panel()).not.toBeNull()
    fire('desk-game', ev('off', { why: 'tap' }))
    expect(panel()).toBeNull(); expect(draw().props['data-card']).toBeUndefined()
  })
  it('the start dots give way to the menu', () => {
    seen()
    fire('desk-game', { game: 'rps', state: 'dots1', round: 0, james: 0, jarvis: 0, n: 1, at: 1 })
    expect(drawAll().find((x) => x.type === StartDots)!.props.n).toBe(1); expect(panel()).toBeNull()
    fire('desk-game', ev('open', { by: 'fists' }))
    expect(drawAll().find((x) => x.type === StartDots)).toBeUndefined(); expect(panel()!.props.view.state).toBe('open')
  })
  it('"No game picked" shows for 2.5 s', () => {
    seen()
    fire('desk-game', ev('cancelled', { why: 'hand' }))
    vi.advanceTimersByTime(2400); expect(panel()!.props.view.state).toBe('cancelled')
    vi.advanceTimersByTime(101); expect(panel()).toBeNull()
  })
  it('fists held too high: "Lower your fists" where the dots go for 1.5 s, no panel, the face stays as it is', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', fetchFn)
    seen()
    fire('desk-game', ev('hint'))
    const root = draw()
    expect(panel()).toBeNull(); expect(root.props['data-game']).toBeUndefined(); expect(root.props['data-card']).toBeUndefined(); expect(root.props['data-mood']).toBeUndefined()
    expect(hint()!.props.children).toBe('Lower your fists'); expect(hint()!.props.class).toBe('desk-game-start desk-menu-hint')
    expect(gamePosts(fetchFn)).toEqual([ev('hint')])
    vi.advanceTimersByTime(1400); expect(hint()).not.toBeNull()
    vi.advanceTimersByTime(102); expect(hint()).toBeNull()
    fire('desk-game', ev('hint')); fire('desk-game', { game: 'rps', state: 'dots1', round: 0, james: 0, jarvis: 0, n: 1, at: 1 })
    expect(hint()).toBeNull(); expect(drawAll().find((x) => x.type === StartDots)!.props.n).toBe(1) // he lowered them: the dots take the line's place
  })
  it('a wave still gets its answer while the hint shows', () => {
    seen()
    fire('desk-game', ev('hint')); draw()
    fire('desk-gesture', { kind: 'wave' }); vi.advanceTimersByTime(2000)
    expect(moves()).not.toEqual([])
  })
  it('no wave back while the menu shows', () => {
    seen()
    fire('desk-game', ev('open')); draw()
    fire('desk-gesture', { kind: 'wave' }); vi.advanceTimersByTime(2000)
    expect(moves()).toEqual([])
  })
  it('the menu wakes the night face', () => {
    vi.setSystemTime(new Date('2026-11-13T23:30:00Z'))
    expect(mount().props['data-face']).toBe('sleepy')
    fire('desk-game', ev('open'))
    expect(draw().props['data-face']).toBe('idle'); expect(panel()).not.toBeNull()
  })
  it('?game=menu&state=cur1 previews in a plain browser, and stays', () => {
    browser('?desk=1&game=menu&state=cur1')
    mount()
    expect(draw().props['data-game']).toBe('open')
    vi.advanceTimersByTime(120_000)
    expect(panel()!.props.view).toMatchObject({ state: 'open', cur: 1 })
  })
  it('?game=menu&demo=1 plays the start, the pick and the game, and posts nothing to Hub', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', fetchFn)
    browser('?desk=1&game=menu&demo=1')
    mount()
    vi.advanceTimersByTime(1000); expect(panel()).not.toBeNull()
    vi.advanceTimersByTime(3200); expect(panel()).not.toBeNull() // the Games grid
    vi.advanceTimersByTime(2200); expect(panel()).toBeNull(); expect(drawAll().find((x) => x.type === C4Panel)).toBeDefined()
    vi.advanceTimersByTime(3100); expect(panel()).toBeNull(); expect(drawAll().find((x) => x.type === C4Panel)).toBeUndefined()
    expect(gamePosts(fetchFn)).toEqual([])
  })
})

describe('DeskScreen Edge Spot (desk-game, 2026-11-23)', () => {
  const ev = (state: string, more = {}) => ({ game: 'edge', state, g: 1, best: 0, by: 'menu', at: 1, ...more })
  const panel = () => drawAll().find((x) => x.type === EdgePanel) ?? null
  const seen = () => { mount(); fire('desk-seen', { x: 0 }); draw() }
  const posts = (fetchFn: ReturnType<typeof vi.fn>) => (fetchFn.mock.calls as unknown as [string, { body: string }?][]).filter((c) => c[0] === '/api/desk/game').map((c) => JSON.parse(c[1]!.body))
  const edgeBridge = () => hubDesk as typeof hubDesk & { edgeRound: ReturnType<typeof vi.fn>; edgeOver: ReturnType<typeof vi.fn> }
  beforeEach(() => { Object.assign(hubDesk, { edgeRound: vi.fn(), edgeOver: vi.fn() }) })

  it('a play event with a stage and a start flash reaches the panel; so does the next stage of an over event', () => {
    seen()
    fire('desk-game', ev('play', { stage: 2, from: 7, intro: true }))
    expect(panel()!.props.view).toMatchObject({ stage: 2, from: 7, intro: true })
    fire('desk-game', ev('over', { ms: 83, best: 83, new: true, stage: 2, nstage: 3, fms: 16.67, rounds: 14 }))
    expect(panel()!.props.view).toMatchObject({ state: 'over', stage: 2, nstage: 3 })
  })
  it('a play event shows EdgePanel with the face small as for a card, and is posted to Hub', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', fetchFn)
    seen()
    fire('desk-game', ev('play'))
    const root = draw()
    expect(root.props['data-game']).toBe('play'); expect(root.props['data-card']).toBe('')
    expect(panel()!.props.view).toMatchObject({ game: 'edge', state: 'play', g: 1 })
    expect(posts(fetchFn)).toEqual([ev('play')])
  })
  it('a touch goes to the phone and starts its 30 s again; with no touch the picture is gone at 35 s', () => {
    seen()
    fire('desk-game', ev('play'))
    vi.advanceTimersByTime(30_000)
    panel()!.props.onTap()
    expect(hubDesk.gameTap).toHaveBeenCalledWith(0)
    vi.advanceTimersByTime(30_000); expect(panel()).not.toBeNull()
    vi.advanceTimersByTime(5100); expect(panel()).toBeNull()
  })
  it('a round goes to the phone and is posted to Hub as a round row', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', fetchFn)
    seen()
    fire('desk-game', ev('play', { g: 3 }))
    const row = { r: 3, lvl: 8, frames: 8, shown: 8, shape: 'car', spot: 5, said: 'car', tap: 5, ok: true, next: 4, rev: 0 }
    panel()!.props.onRound(row)
    expect(edgeBridge().edgeRound).toHaveBeenCalledWith(true)
    const sent = posts(fetchFn).at(-1)
    expect(sent).toMatchObject({ game: 'edge', state: 'round', g: 3, ...row })
    expect(typeof sent.at).toBe('number')
  })
  it('the result goes to the phone with the game number', () => {
    seen()
    fire('desk-game', ev('play', { g: 4 }))
    panel()!.props.onOver({ ms: 58, frameMs: 16.67, rounds: 14, ticks: 3.5 })
    expect(edgeBridge().edgeOver).toHaveBeenCalledWith(4, 58, 16.67, 14)
  })
  it('an over event keeps the panel as the result; off removes it', () => {
    seen()
    fire('desk-game', ev('play'))
    fire('desk-game', ev('over', { ms: 58, best: 58, new: true, fms: 16.67, rounds: 14 }))
    expect(panel()!.props.view).toMatchObject({ state: 'over', ms: 58 })
    fire('desk-game', ev('off', { why: 'tap' }))
    expect(panel()).toBeNull(); expect(draw().props['data-card']).toBeUndefined()
  })
  it('a new play with another g gives the panel a new key', () => {
    seen()
    fire('desk-game', ev('play', { g: 1 })); const a = panel()!.key
    fire('desk-game', ev('play', { g: 2 })); const b = panel()!.key
    expect(a).not.toEqual(b)
  })
  it('Stop, or Escape, stops the game on the phone', () => {
    seen()
    fire('desk-game', ev('play'))
    panel()!.props.onStop()
    expect(hubDesk.stopGame).toHaveBeenCalledTimes(1); expect(panel()).toBeNull()
    fire('desk-game', ev('play'))
    window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
    expect(hubDesk.stopGame).toHaveBeenCalledTimes(2); expect(panel()).toBeNull()
  })
  it('a muted state takes the picture off', () => {
    seen()
    fire('desk-game', ev('play')); expect(panel()).not.toBeNull()
    fire('desk', { app: 'waiting', muted: true } satisfies DeskState)
    expect(panel()).toBeNull()
  })
  it('?game=edge&state=flash previews in a plain browser and stays; with the app the address is ignored', () => {
    browser('?desk=1&game=edge&state=flash')
    mount()
    vi.advanceTimersByTime(120_000)
    expect(panel()!.props.view.pv.phase).toBe('flash')
    expect(panel()!.props.fixed).toBe(0)
    browser('?desk=1&game=edge&state=flash', true)
    hk.slots = []; mount()
    expect(panel()).toBeNull()
  })
  it('?game=edge&demo=1 shows the panel and posts nothing; level= fixes the flash', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', fetchFn)
    browser('?desk=1&game=edge&demo=1&level=5')
    mount()
    vi.advanceTimersByTime(10)
    expect(panel()).not.toBeNull()
    expect(panel()!.props.fixed).toBe(5)
    expect(posts(fetchFn)).toEqual([])
  })
  it('no blink while the Edge Spot panel shows (nothing may cost a frame during the flash)', () => {
    expect(readFileSync(new URL('../src/desk/DeskScreen.tsx', import.meta.url), 'utf8')).toContain("took = isEdge(gameNow) ? 0 : doMove('blink')")
  })
})

describe('DeskScreen Join the Dots (desk-game, 2026-11-23)', () => {
  const ev = (state: string, more = {}) => ({ game: 'dots', state, g: 1, best: 0, by: 'menu', at: 1, ...more })
  const panel = () => drawAll().find((x) => x.type === DotsPanel) ?? null
  const seen = () => { mount(); fire('desk-seen', { x: 0 }); draw() }
  const posts = (fetchFn: ReturnType<typeof vi.fn>) => (fetchFn.mock.calls as unknown as [string, { body: string }?][]).filter((c) => c[0] === '/api/desk/game').map((c) => JSON.parse(c[1]!.body))
  const dotsBridge = () => hubDesk as typeof hubDesk & { dotsRound: ReturnType<typeof vi.fn>; dotsOver: ReturnType<typeof vi.fn> }
  beforeEach(() => { Object.assign(hubDesk, { dotsRound: vi.fn(), dotsOver: vi.fn() }) })

  it('a play event shows DotsPanel with the face small as for a card, and is posted to Hub', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', fetchFn)
    seen()
    fire('desk-game', ev('play'))
    const root = draw()
    expect(root.props['data-game']).toBe('play'); expect(root.props['data-card']).toBe('')
    expect(panel()!.props.view).toMatchObject({ game: 'dots', state: 'play', g: 1 })
    expect(posts(fetchFn)).toEqual([ev('play')])
  })
  it('a touch goes to the phone and starts its 30 s again; with no touch the picture is gone at 35 s', () => {
    seen()
    fire('desk-game', ev('play'))
    vi.advanceTimersByTime(30_000)
    panel()!.props.onTap()
    expect(hubDesk.gameTap).toHaveBeenCalledWith(0)
    vi.advanceTimersByTime(30_000); expect(panel()).not.toBeNull()
    vi.advanceTimersByTime(5100); expect(panel()).toBeNull()
  })
  it('a join, an error and a start row: the bridge and Hub', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', fetchFn)
    seen()
    fire('desk-game', ev('play', { g: 3 }))
    const join = { k: 'join', i: 3, want: 3, t: 4210, x: 120, y: 340, d: 24, r: 25 }
    panel()!.props.onRound(join)
    expect(dotsBridge().dotsRound).toHaveBeenLastCalledWith(true)
    expect(posts(fetchFn).at(-1)).toMatchObject({ game: 'dots', state: 'round', g: 3, ...join })
    expect(typeof posts(fetchFn).at(-1).at).toBe('number')
    panel()!.props.onRound({ ...join, k: 'error' })
    expect(dotsBridge().dotsRound).toHaveBeenLastCalledWith(false)
    const calls = dotsBridge().dotsRound.mock.calls.length
    panel()!.props.onRound({ k: 'start', r: 25, seed: 7, w: 396, h: 816, n: 25 })
    expect(dotsBridge().dotsRound.mock.calls.length).toBe(calls)
    expect(posts(fetchFn).at(-1)).toMatchObject({ game: 'dots', state: 'round', k: 'start', seed: 7 })
  })
  it('the Again button on the result asks the phone for a new game: gameTap(1)', () => {
    seen()
    fire('desk-game', ev('over', { ms: 47312, errors: 1, n: 25, best: 47312, new: true }))
    panel()!.props.onAgain()
    expect(hubDesk.gameTap).toHaveBeenCalledWith(1)
  })
  it('the result goes to the phone with the game number', () => {
    seen()
    fire('desk-game', ev('play', { g: 4 }))
    panel()!.props.onOver({ ms: 47312, errors: 1, n: 25 })
    expect(dotsBridge().dotsOver).toHaveBeenCalledWith(4, 47312, 1, 25)
  })
  it('an over event keeps the panel as the result; off removes it', () => {
    seen()
    fire('desk-game', ev('play'))
    fire('desk-game', ev('over', { ms: 47312, errors: 1, n: 25, best: 47312, new: true }))
    expect(panel()!.props.view).toMatchObject({ state: 'over', ms: 47312 })
    fire('desk-game', ev('off', { why: 'tap' }))
    expect(panel()).toBeNull(); expect(draw().props['data-card']).toBeUndefined()
  })
  it('a new play with another g gives the panel a new key', () => {
    seen()
    fire('desk-game', ev('play', { g: 1 })); const a = panel()!.key
    fire('desk-game', ev('play', { g: 2 })); const b = panel()!.key
    expect(a).not.toEqual(b)
  })
  it('Stop, or Escape, stops the game on the phone', () => {
    seen()
    fire('desk-game', ev('play'))
    panel()!.props.onStop()
    expect(hubDesk.stopGame).toHaveBeenCalledTimes(1); expect(panel()).toBeNull()
    fire('desk-game', ev('play'))
    window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
    expect(hubDesk.stopGame).toHaveBeenCalledTimes(2); expect(panel()).toBeNull()
  })
  it('a muted state takes the picture off', () => {
    seen()
    fire('desk-game', ev('play')); expect(panel()).not.toBeNull()
    fire('desk', { app: 'waiting', muted: true } satisfies DeskState)
    expect(panel()).toBeNull()
  })
  it('?game=dots&state=playing previews in a plain browser and stays; with the app the address is ignored', () => {
    browser('?desk=1&game=dots&state=playing')
    mount()
    vi.advanceTimersByTime(120_000)
    expect(panel()!.props.view.pv.phase).toBe('playing')
    browser('?desk=1&game=dots&state=playing', true)
    hk.slots = []; mount()
    expect(panel()).toBeNull()
  })
  it('?game=dots&demo=1&seed=7 shows the panel, posts nothing, and stands in for the phone at the result', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', fetchFn)
    browser('?desk=1&game=dots&demo=1&seed=7')
    mount()
    vi.advanceTimersByTime(10)
    expect(panel()).not.toBeNull()
    expect(panel()!.props.seed).toBe(7)
    expect(posts(fetchFn)).toEqual([])
    panel()!.props.onOver({ ms: 47300, errors: 1, n: 25 })
    vi.advanceTimersByTime(1)
    expect(panel()!.props.view).toMatchObject({ state: 'over', ms: 47300, isNew: true })
    expect(posts(fetchFn)).toEqual([])
  })
  it('no blink under the board; the Edge Spot line is untouched', () => {
    const src = readFileSync(new URL('../src/desk/DeskScreen.tsx', import.meta.url), 'utf8')
    expect(src).toContain("took = isEdge(gameNow) ? 0 : doMove('blink')")
    expect(src).toContain('if (inGame() && isDots(gameNow)) took = 0')
  })
})

describe('DeskScreen: Menu on a game panel (2026-11-27)', () => {
  const ev = { game: 'countdown', state: 'play', g: 1, daily: true, day: 20781, seed: 0, done: -1, streak: 0, run: 0, best: 0, by: 'menu', at: 1 }
  const panel = () => drawAll().find((x) => x.type === CountdownPanel) ?? null
  const start = () => { mount(); fire('desk-seen', { x: 0 }); draw(); fire('desk-game', ev) }
  it('asks the app for the menu and does not also stop it', () => {
    const toMenu = vi.fn(); Object.assign(hubDesk, { toMenu, canMenu: () => true }); start()
    panel()!.props.onMenu()
    expect(toMenu).toHaveBeenCalledTimes(1); expect(hubDesk.stopGame).not.toHaveBeenCalled()
  })
  it('an app with no toMenu stops the game, as Stop did', () => {
    start(); panel()!.props.onMenu()
    expect(hubDesk.stopGame).toHaveBeenCalledTimes(1); expect(panel()).toBeNull()
  })
  it('a late result goes to the phone as late', () => {
    const countdownOver = vi.fn(), countdownOverLate = vi.fn(); Object.assign(hubDesk, { countdownOver, countdownOverLate, countdownRound: vi.fn() }); start()
    panel()!.props.onOver({ off: 0, n: 3, ms: 72_000, value: 812, late: true })
    expect(countdownOverLate).toHaveBeenCalledWith(1, 0, 3, 72_000); expect(countdownOver).not.toHaveBeenCalled() // its own bridge name, never an overload (review P1)
  })
})

describe('DeskScreen Countdown (desk-game, 2026-11-24)', () => {
  const ev = (state: string, more = {}) => ({ game: 'countdown', state, g: 1, daily: true, day: 20781, seed: 0, done: -1, streak: 2, run: 0, best: 41, by: 'menu', at: 1, ...more })
  const panel = () => drawAll().find((x) => x.type === CountdownPanel) ?? null
  const seen = () => { mount(); fire('desk-seen', { x: 0 }); draw() }
  const posts = (fetchFn: ReturnType<typeof vi.fn>) => (fetchFn.mock.calls as unknown as [string, { body: string }?][]).filter((c) => c[0] === '/api/desk/game').map((c) => JSON.parse(c[1]!.body))
  const bridge = () => hubDesk as typeof hubDesk & { countdownRound: ReturnType<typeof vi.fn>; countdownOver: ReturnType<typeof vi.fn> }
  beforeEach(() => { Object.assign(hubDesk, { countdownRound: vi.fn(), countdownOver: vi.fn() }) })

  it('a play event shows CountdownPanel with the face small, and is posted to Hub', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', fetchFn)
    seen()
    fire('desk-game', ev('play'))
    const root = draw()
    expect(root.props['data-game']).toBe('play'); expect(root.props['data-card']).toBe('')
    expect(panel()!.props.view).toMatchObject({ game: 'countdown', state: 'play', g: 1 })
    expect(posts(fetchFn)).toEqual([ev('play')])
  })
  it('a touch goes to the phone and starts the hold again; with no touch the picture is gone at 65 s (phone idle 60 s + 5)', () => {
    seen()
    fire('desk-game', ev('play'))
    vi.advanceTimersByTime(30_000)
    panel()!.props.onTap()
    expect(hubDesk.gameTap).toHaveBeenCalledWith(0)
    vi.advanceTimersByTime(60_000); expect(panel()).not.toBeNull()
    vi.advanceTimersByTime(5100); expect(panel()).toBeNull()
  })
  it('a step, a refused step, an undo and a start row: the bridge and Hub', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', fetchFn)
    seen()
    fire('desk-game', ev('play', { g: 3 }))
    const step = { k: 'step', a: 50, op: 'add', b: 8, c: 58, n: 1, t: 4210 }
    panel()!.props.onRound(step)
    expect(bridge().countdownRound).toHaveBeenLastCalledWith(true)
    expect(posts(fetchFn).at(-1)).toMatchObject({ game: 'countdown', state: 'round', g: 3, ...step })
    expect(typeof posts(fetchFn).at(-1).at).toBe('number')
    panel()!.props.onRound({ k: 'bad', a: 75, op: 'div', b: 7, why: 'frac', t: 5000 })
    expect(bridge().countdownRound).toHaveBeenLastCalledWith(false)
    const calls = bridge().countdownRound.mock.calls.length
    panel()!.props.onRound({ k: 'undo', n: 0, t: 6000 }); panel()!.props.onRound({ k: 'start', seed: 7, nums: [75, 50, 8, 7, 3, 2], target: 812, ops: 3, ways: 4, solve: 12, tries: 1 })
    expect(bridge().countdownRound.mock.calls.length).toBe(calls)
    expect(posts(fetchFn).slice(-2)).toMatchObject([{ k: 'undo', n: 0 }, { k: 'start', seed: 7 }])
  })
  it('the result goes to the phone with the game number', () => {
    seen()
    fire('desk-game', ev('play', { g: 4 }))
    panel()!.props.onOver({ off: 0, n: 3, ms: 21500, value: 812 })
    expect(bridge().countdownOver).toHaveBeenCalledWith(4, 0, 3, 21500)
  })
  it('an over event keeps the panel 60 s, a touch keeps it longer; off removes it; the result button is gameTap(1)', () => {
    seen()
    fire('desk-game', ev('play'))
    fire('desk-game', ev('over', { score: 10, off: 0, steps: 3, ms: 21500, streak: 3, run: 10, new: false }))
    expect(panel()!.props.view).toMatchObject({ state: 'over', score: 10 })
    vi.advanceTimersByTime(60_000); expect(panel()).not.toBeNull()
    panel()!.props.onTap()
    vi.advanceTimersByTime(60_000); expect(panel()).not.toBeNull()
    vi.advanceTimersByTime(5100); expect(panel()).toBeNull()
    fire('desk-game', ev('over', { score: 10, off: 0, steps: 3, ms: 21500 }))
    panel()!.props.onAgain(); expect(hubDesk.gameTap).toHaveBeenCalledWith(1)
    fire('desk-game', ev('off', { why: 'tap' }))
    expect(panel()).toBeNull(); expect(draw().props['data-card']).toBeUndefined()
  })
  it('a new play with another g gives the panel a new key', () => {
    seen()
    fire('desk-game', ev('play', { g: 1 })); const a = panel()!.key
    fire('desk-game', ev('play', { g: 2 })); const b = panel()!.key
    expect(a).not.toEqual(b)
  })
  it('Stop, or Escape, stops the game on the phone', () => {
    seen()
    fire('desk-game', ev('play'))
    panel()!.props.onStop()
    expect(hubDesk.stopGame).toHaveBeenCalledTimes(1); expect(panel()).toBeNull()
    fire('desk-game', ev('play'))
    window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
    expect(hubDesk.stopGame).toHaveBeenCalledTimes(2); expect(panel()).toBeNull()
  })
  it('a muted state takes the picture off', () => {
    seen()
    fire('desk-game', ev('play')); expect(panel()).not.toBeNull()
    fire('desk', { app: 'waiting', muted: true } satisfies DeskState)
    expect(panel()).toBeNull()
  })
  it('?game=countdown&state=step previews in a plain browser and stays; with the app the address is ignored', () => {
    browser('?desk=1&game=countdown&state=step')
    mount()
    vi.advanceTimersByTime(120_000)
    expect(panel()!.props.view.pv.steps).toHaveLength(1)
    browser('?desk=1&game=countdown&state=step', true)
    hk.slots = []; mount()
    expect(panel()).toBeNull()
  })
  it('?game=countdown&demo=1&seed=7 shows the panel, posts nothing, and stands in for the phone at the result', () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', fetchFn)
    browser('?desk=1&game=countdown&demo=1&seed=7')
    mount()
    vi.advanceTimersByTime(10)
    expect(panel()).not.toBeNull()
    expect(panel()!.props.view).toMatchObject({ seed: 7, daily: false })
    expect(posts(fetchFn)).toEqual([])
    panel()!.props.onOver({ off: 3, n: 2, ms: 45000, value: 815 })
    vi.advanceTimersByTime(1)
    expect(panel()!.props.view).toMatchObject({ state: 'over', score: 7, off: 3, run: 7, isNew: true })
    expect(posts(fetchFn)).toEqual([])
  })
  it('?game=countdown&demo=1&daily=1&day=20781 is the daily; an exact result starts a streak', () => {
    browser('?desk=1&game=countdown&demo=1&daily=1&day=20781')
    mount()
    vi.advanceTimersByTime(10)
    expect(panel()!.props.view).toMatchObject({ daily: true, day: 20781 })
    panel()!.props.onOver({ off: 0, n: 3, ms: 9000, value: 1 })
    vi.advanceTimersByTime(1)
    expect(panel()!.props.view.streak).toBe(1)
  })
  it('no blink under the board; the Edge Spot and Join the Dots lines are untouched', () => {
    const src = readFileSync(new URL('../src/desk/DeskScreen.tsx', import.meta.url), 'utf8')
    expect(src).toContain("took = isEdge(gameNow) ? 0 : doMove('blink')")
    expect(src).toContain('if (inGame() && isDots(gameNow)) took = 0')
    expect(src).toContain('else if (inGame() && isCountdown(gameNow)) took = 0')
  })
})

describe('DeskScreen app cards (quick cards)', () => {
  const CAL: Card = { kind: 'calendar', state: 'ok', heading: 'Today', lines: ['14:30 Dentist'] }
  const SPA = APP_FIXTURES.spa.ok, HABITS = APP_FIXTURES.habits.ok
  const st = (app: DeskState['app'], o: Partial<DeskState> = {}) => fire('desk', { app, muted: false, ...o } satisfies DeskState)
  const appCard = () => drawAll().find((x) => x.type === AppCard && !x.props.leaving) ?? null
  const plain = () => drawAll().find((x) => x.type === CardView && !x.props.leaving) ?? null

  it('an app card is drawn by AppCard, not the plain card, and marks the face data-card="app"; a calendar card still marks it ""', () => {
    mount(); st('speaking'); fire('desk-card', SPA)
    expect(appCard()!.props.card).toEqual(SPA); expect(plain()).toBeNull()
    expect(draw().props['data-card']).toBe('app')
    fire('desk-card', CAL)
    expect(appCard()).toBeNull(); expect(plain()!.props.card).toEqual(CAL)
    expect(draw().props['data-card']).toBe('')
  })
  it('an app card with an app the face does not know is dropped', () => {
    mount(); st('speaking'); fire('desk-card', { ...SPA, app: 'banana' }); fire('desk-card', { kind: 'app', state: 'ok', heading: 'x', lines: [] })
    expect(drawAll()).toHaveLength(1); expect(draw().props['data-card']).toBeUndefined()
  })
  it('speaking -> listening (the follow-up wait after his spoken line): the app card stays, and closes 8 s after she stopped', () => {
    mount(); st('speaking'); fire('desk-card', SPA)
    vi.advanceTimersByTime(3000); st('listening')
    expect(appCard()).not.toBeNull()
    vi.advanceTimersByTime(7999); expect(appCard()).not.toBeNull()
    vi.advanceTimersByTime(1); expect(appCard()).toBeNull()
  })
  const CAPTION = { kind: 'reply', state: 'ok', heading: '', lines: ['Water: 500 ml.'], holdMs: 3000, keep: true }
  it('speaking -> listening (right after the ding): the 3 s caption stays, and closes 3 s after the ding', () => {
    mount(); st('speaking'); fire('desk-card', CAPTION); vi.advanceTimersByTime(300); st('listening')
    vi.advanceTimersByTime(2900); expect(plain()).not.toBeNull()
    vi.advanceTimersByTime(200); expect(plain()).toBeNull()
  })
  it('a card Hub marked (a ding turn) stays through speaking -> listening for the 8 s reply hold', () => {
    mount(); st('speaking'); fire('desk-card', { ...CAL, keep: true }); vi.advanceTimersByTime(300); st('listening')
    vi.advanceTimersByTime(7999); expect(plain()).not.toBeNull()
    vi.advanceTimersByTime(1); expect(plain()).toBeNull()
  })
  it('the same card unmarked closes at once, as before', () => {
    mount(); st('speaking'); fire('desk-card', CAL); vi.advanceTimersByTime(300); st('listening')
    expect(plain()).toBeNull()
  })
  it('a marked card still goes on a new wake, a mute, offline and an error', () => {
    for (const next of ([['waiting', 'listening'], ['offline'], ['error']] as const)) {
      hk.slots = []; mount(); st('speaking'); fire('desk-card', { ...CAL, keep: true }); for (const a of next) st(a)
      expect(plain()).toBeNull()
    }
  })
  it('a new wake, a mute, offline and an error each close the caption', () => {
    for (const next of ([['waiting', 'listening'], ['offline'], ['error']] as const)) {
      hk.slots = []; mount(); st('speaking'); fire('desk-card', CAPTION); for (const a of next) st(a)
      expect(plain()).toBeNull()
    }
  })
  it('speaking -> listening still closes a calendar card at once', () => {
    mount(); st('speaking'); fire('desk-card', CAL); st('listening')
    expect(plain()).toBeNull()
  })
  it('a new wake (waiting -> listening), a mute, offline and an error each close an app card', () => {
    mount(); st('speaking'); fire('desk-card', SPA); st('waiting'); st('listening')
    expect(appCard()).toBeNull()
    for (const d of [{ app: 'speaking', muted: true }, { app: 'offline', muted: false }, { app: 'error', muted: false }] as DeskState[]) {
      st('waiting'); st('speaking'); fire('desk-card', SPA); expect(appCard()).not.toBeNull()
      fire('desk', d); expect(appCard()).toBeNull()
    }
  })
  it('quiet mode (thinking -> listening, nothing spoken): the app card stays for its hold', () => {
    mount(); st('thinking', { quiet: true }); fire('desk-card', SPA); st('listening', { quiet: true })
    expect(appCard()).not.toBeNull()
    vi.advanceTimersByTime(7999); expect(appCard()).not.toBeNull()
    vi.advanceTimersByTime(1); expect(appCard()).toBeNull()
  })
  it('the checklist (holdMs 20 s), nothing spoken: open at 19.9 s, closed at 20 s', () => {
    mount(); fire('desk-card', HABITS)
    vi.advanceTimersByTime(19_900); expect(appCard()).not.toBeNull()
    vi.advanceTimersByTime(100); expect(appCard()).toBeNull()
  })
  it('the checklist after a spoken line: it stays 20 s after she stopped, not 8', () => {
    mount(); st('speaking'); fire('desk-card', HABITS)
    vi.advanceTimersByTime(2000); st('listening')
    vi.advanceTimersByTime(19_999); expect(appCard()).not.toBeNull()
    vi.advanceTimersByTime(1); expect(appCard()).toBeNull()
  })
  it('a touch at 15 s starts the hold again: still open at 34 s, closed at 35 s', () => {
    mount(); fire('desk-card', HABITS)
    vi.advanceTimersByTime(15_000); appCard()!.props.onTouch()
    vi.advanceTimersByTime(19_000); expect(appCard()).not.toBeNull()
    vi.advanceTimersByTime(1000); expect(appCard()).toBeNull()
  })
  it('onClose closes it and does not touch mute', () => {
    mount(); st('speaking'); fire('desk-card', SPA)
    appCard()!.props.onClose()
    expect(appCard()).toBeNull(); expect(hubDesk.toggleMute).not.toHaveBeenCalled()
  })
  it('an app card makes the eyes look down at it; a calendar card does not', () => {
    const gy = () => setProperty.mock.calls.filter((c) => c[0] === '--gy').map((c) => c[1])
    mount(); st('speaking'); fire('desk-card', CAL)
    expect(gy()).not.toContain('3.0')
    fire('desk-card', SPA)
    expect(gy().at(-1)).toBe('3.0')
  })
  it('?card=app&app=tasks in a plain browser shows that app card and keeps it', () => {
    browser('?desk=1&card=app&app=tasks&cardState=long'); mount()
    vi.advanceTimersByTime(60_000)
    expect(appCard()!.props.card.app).toBe('tasks'); expect(draw().props['data-card']).toBe('app')
  })
})

describe('DeskScreen: an app tile in the menu (2026-11-27)', () => {
  const APPS = ['games', 'weather', 'cook', 'spa', 'health', 'hoover', 'tasks', 'shopping', 'water', 'russian']
  const ev = (state: string, more = {}) => ({ game: 'menu', state, cur: -1, fill: 0, tall: true, tiles: APPS, top: 0, at: 1, ...more })
  const plain = () => drawAll().find((x) => x.type === CardView && !x.props.leaving) ?? null
  const app = () => drawAll().find((x) => x.type === AppCard && !x.props.leaving) ?? null
  const menuLine = () => drawAll().find((x) => x.props?.class === 'desk-menuline') ?? null
  const desk = (a: DeskState['app']) => fire('desk', { app: a, muted: false } satisfies DeskState)
  const spa: Card = { ...APP_FIXTURES.spa.ok, sticky: true, holdMs: 300_000 }
  const pick = (name: string) => { mount(); fire('desk-seen', { x: 0 }); desk('waiting'); fire('desk-game', ev('open')); draw(); fire('desk-game', ev('picked', { pick: name, via: 'point' })) }

  it('says "Opening Spa…" at once, the menu is gone, and listening does not close it', () => {
    pick('spa')
    expect(plain()!.props.card).toMatchObject({ kind: 'menu', state: 'loading', heading: 'Opening Spa…' })
    expect(drawAll().find((x) => x.type === MenuPanel)).toBeUndefined()
    desk('listening'); desk('waiting')
    expect(plain()!.props.card.heading).toBe('Opening Spa…')
  })
  it('a pick while he is thinking says it opens when he finishes', () => {
    mount(); fire('desk-seen', { x: 0 }); desk('thinking'); fire('desk-game', ev('picked', { pick: 'water', via: 'tap' }))
    expect(plain()!.props.card.heading).toBe('Water opens when I finish.')
  })
  it('no card in 10 s: it says it could not open', () => {
    const timers = vi.spyOn(globalThis, 'setTimeout')
    pick('weather'); vi.advanceTimersByTime(9900); expect(plain()!.props.card.state).toBe('loading')
    timers.mockClear()
    vi.advanceTimersByTime(200)
    expect(plain()!.props.card).toMatchObject({ kind: 'menu', state: 'error', lines: ["Couldn't open Weather. Cross your arms to try again."] })
    expect(timers.mock.calls.map((c) => c[1])).toContain(8000) // nothing else redraws the face on time: the failure card asks for its own end
    vi.advanceTimersByTime(8000); expect(plain()).toBeNull()
  })
  it('Hub\'s card stays 5 minutes, through a talk, with the line under it; not in the "Time\'s up" look', () => {
    pick('spa'); desk('listening')
    fire('desk-card', spa)
    expect(app()!.props.card.sticky).toBe(false)
    expect(text(menuLine()!.props.children[0])).toBe('Ask me about this.')
    desk('waiting'); expect(text(menuLine()!.props.children[0])).toBe('Say Brixo to ask.')
    desk('listening'); desk('thinking'); desk('speaking'); desk('listening'); desk('waiting'); expect(app()).not.toBeNull()
    vi.advanceTimersByTime(299_000); expect(app()).not.toBeNull()
    vi.advanceTimersByTime(1200); expect(app()).toBeNull(); expect(menuLine()).toBeNull()
    vi.advanceTimersByTime(20_000); expect(plain()).toBeNull() // the 10 s "could not open" never lands on a card that arrived
  })
  it('a tap on the water card starts its 5 minutes again; a tap on another menu card does not', () => {
    for (const [name, kept] of [['water', true], ['tasks', false]] as const) {
      pick(name); fire('desk-card', { ...spa, app: name, heading: name }); desk('waiting')
      vi.advanceTimersByTime(240_000); app()!.props.onTouch()
      vi.advanceTimersByTime(61_000); expect(app() !== null, name).toBe(kept)
      vi.advanceTimersByTime(240_000); expect(app(), name).toBeNull()
    }
  })
  it('opening the menu again, or any other card, closes it', () => {
    pick('spa'); fire('desk-card', spa); desk('waiting')
    fire('desk-game', ev('open', { by: 'arms' })); expect(app()).toBeNull()
    pick('spa'); fire('desk-card', spa); fire('desk-card', { kind: 'timer', state: 'ok', heading: 'Timer', lines: [], seconds: 60 })
    expect(app()).toBeNull(); expect(menuLine()).toBeNull()
  })
  it('an ordinary card is still closed by a new talk; mute closes a menu card', () => {
    mount(); fire('desk-card', { kind: 'tasks', state: 'ok', heading: 'Tasks', lines: ['a'] }); desk('listening'); expect(plain()).toBeNull()
    fire('desk-card', spa); fire('desk', { app: 'waiting', muted: true } satisfies DeskState); expect(app()).toBeNull()
  })
  it('Cook: the saved recipe is the answer, and the "Opening Cook…" card goes', () => {
    pick('cook'); expect(plain()!.props.card.heading).toBe('Opening Cook…')
    fire('desk-card', { kind: 'recipe', state: 'empty', heading: '', lines: [], data: null })
    expect(plain()).toBeNull()
  })
  const closedPosts = (f: ReturnType<typeof vi.fn>) => (f.mock.calls as unknown as [string, { body: string }?][]).filter((c) => c[0] === '/api/desk/game').map((c) => JSON.parse(c[1]!.body)).filter((b) => b.state === 'closed')
  const web = () => { const f = vi.fn(async () => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', f); return f }
  it('c2: a loading card he closed stays closed: Hub is told once, and a late card is dropped', () => {
    const f = web(); pick('spa')
    plain()!.props.onClose(); expect(plain()).toBeNull()
    expect(closedPosts(f)).toEqual([{ game: 'menu', state: 'closed', cur: -1, fill: 0, at: Date.now() }])
    fire('desk-card', spa); expect(app()).toBeNull(); expect(menuLine()).toBeNull()
    vi.advanceTimersByTime(20_000); expect(plain()).toBeNull()
  })
  it('c2: Escape closes it the same way', () => {
    const f = web(); pick('spa')
    window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
    fire('desk-card', spa); expect(app()).toBeNull(); expect(closedPosts(f)).toHaveLength(1)
  })
  it('c2: after "Couldn\'t open" a late card is dropped, and so is one from before a new menu; the next pick takes cards again', () => {
    pick('spa'); vi.advanceTimersByTime(10_000)
    fire('desk-card', spa); expect(app()).toBeNull(); expect(plain()!.props.card.state).toBe('error')
    pick('spa'); fire('desk-game', ev('open', { by: 'arms' })); fire('desk-card', spa)
    expect(app()).toBeNull(); expect(drawAll().find((x) => x.type === MenuPanel)).toBeDefined()
    pick('spa'); fire('desk-card', spa); expect(app()).not.toBeNull()
  })
  it('r2: another card taking the "Opening…" card\'s place ends that pick: Hub is told, and the late menu card is dropped', () => {
    const f = web(); pick('weather')
    fire('desk-card', { kind: 'timer', state: 'ok', heading: "Time's up", lines: [], seconds: 0 })
    expect(closedPosts(f)).toHaveLength(1)
    fire('desk-card', spa); expect(app()).toBeNull()
    pick('spa'); fire('desk-card', spa); expect(app()).not.toBeNull() // the next pick takes cards again
  })
  it('closing an ordinary card tells Hub nothing', () => {
    const f = web(); mount(); fire('desk-card', { kind: 'tasks', state: 'ok', heading: 'Tasks', lines: ['a'] }); plain()!.props.onClose()
    expect(closedPosts(f)).toEqual([])
  })
  it('c6: muted, a pick says so at once and never "Couldn\'t open"', () => {
    mount(); fire('desk', { app: 'waiting', muted: true } satisfies DeskState); fire('desk-game', ev('picked', { pick: 'spa', via: 'tap' }))
    expect(plain()!.props.card).toMatchObject({ kind: 'menu', state: 'error', lines: ['Brixo is muted'] })
    fire('desk-card', spa); expect(app()).toBeNull()
    for (let i = 0; i < 12; i++) { vi.advanceTimersByTime(1000); expect(plain()?.props.card.lines ?? ['Brixo is muted']).toEqual(['Brixo is muted']) } // no later "Couldn't open"
    expect(plain()).toBeNull()
  })
  // ---- the way back: a Menu button on the screen, and the Android back gesture ('desk-back') ----
  const menuBtn = (v: unknown) => find(v, (x) => x.props?.['aria-label'] === 'Open the menu')
  const cookPanel = () => drawAll().find((x) => x.type === CookPanel) ?? null
  const withMenu = () => { const toMenu = vi.fn(); Object.assign(hubDesk, { toMenu, canMenu: () => true }); return toMenu }
  const back = () => fire('desk-back', undefined)
  const recipe = { kind: 'recipe', state: 'empty', heading: '', lines: [], data: { v: 2, id: 'w', stage: 'waiting', recipe: null, dish: 'pasta', people: null, at: '', now: 0 } }
  const screens: [string, () => void][] = [
    ...(['spa', 'health', 'hoover', 'tasks', 'shopping', 'water'] as const).map((a): [string, () => void] => [a, () => { pick(a); fire('desk-card', { ...APP_FIXTURES[a].ok, sticky: true, holdMs: 300_000 }) }]),
    ['weather', () => { pick('weather'); fire('desk-card', { kind: 'weather', state: 'ok', heading: 'Weather', lines: ['Now 9°C'], sticky: true, holdMs: 300_000 }) }],
    ['cook with no recipe saved', () => { pick('cook'); fire('desk-card', { kind: 'meal', state: 'ok', heading: 'What are we cooking?', lines: [], sticky: true, holdMs: 300_000 }) }],
  ]
  it.each(screens)('the %s card has a Menu button in the line under it: one tap asks for the menu once and closes the card', (_name, open) => {
    const toMenu = withMenu(); open()
    const b = menuBtn(menuLine())!
    expect(b.props.children).toBe('Menu')
    b.props.onClick({ stopPropagation: vi.fn() })
    expect(toMenu).toHaveBeenCalledTimes(1); expect(hubDesk.stopGame).not.toHaveBeenCalled()
    expect(app()).toBeNull(); expect(plain()).toBeNull()
  })
  it.each(screens)('back on the %s card does the same', (_name, open) => {
    const toMenu = withMenu(); open(); draw(); back()
    expect(toMenu).toHaveBeenCalledTimes(1); expect(app()).toBeNull(); expect(plain()).toBeNull()
  })
  it('the cook panel gets the same way back, as a button and as back', () => {
    const toMenu = withMenu(); pick('cook'); fire('desk-card', recipe)
    cookPanel()!.props.onMenu(); expect(toMenu).toHaveBeenCalledTimes(1)
    draw(); back(); expect(toMenu).toHaveBeenCalledTimes(2); expect(hubDesk.stopGame).not.toHaveBeenCalled()
  })
  it('back on a game asks for the menu once', () => {
    const toMenu = withMenu(); mount(); fire('desk-seen', { x: 0 }); draw()
    fire('desk-game', { game: 'countdown', state: 'play', g: 1, daily: true, day: 20781, seed: 0, done: -1, streak: 0, run: 0, best: 0, by: 'menu', at: 1 })
    draw(); back()
    expect(toMenu).toHaveBeenCalledTimes(1); expect(hubDesk.stopGame).not.toHaveBeenCalled()
  })
  it('back with the menu open closes it, and does not ask for it again', () => {
    const toMenu = withMenu(); mount(); fire('desk-seen', { x: 0 }); desk('waiting'); fire('desk-game', ev('open'))
    expect(drawAll().find((x) => x.type === MenuPanel)).toBeDefined()
    back()
    expect(hubDesk.stopGame).toHaveBeenCalledTimes(1); expect(toMenu).not.toHaveBeenCalled()
    expect(drawAll().find((x) => x.type === MenuPanel)).toBeUndefined()
  })
  it('back on the idle face does nothing', () => {
    const toMenu = withMenu(); mount(); draw(); back()
    expect(toMenu).not.toHaveBeenCalled(); expect(hubDesk.stopGame).not.toHaveBeenCalled(); expect(hubDesk.toggleMute).not.toHaveBeenCalled()
  })
  it('an app with no toMenu: back on a card closes it, and does nothing else', () => {
    pick('spa'); fire('desk-card', spa); draw(); back()
    expect(app()).toBeNull(); expect(hubDesk.stopGame).not.toHaveBeenCalled()
  })
  it('back on the "Opening…" card tells Hub that pick is closed', () => {
    const f = web(), toMenu = withMenu(); pick('spa'); draw(); back()
    expect(toMenu).toHaveBeenCalledTimes(1); expect(closedPosts(f)).toHaveLength(1); expect(plain()).toBeNull()
  })
  it('a card nobody picked from the menu has no Menu line', () => {
    mount(); desk('speaking'); fire('desk-card', { kind: 'tasks', state: 'ok', heading: 'Tasks', lines: ['a'] })
    expect(menuLine()).toBeNull()
  })

  // every card that came from a menu tile has the button, answered or not
  const unanswered: [string, () => void][] = [
    ['Opening…', () => pick('spa')],
    ["Couldn't open", () => { pick('spa'); vi.advanceTimersByTime(10_000) }],
  ]
  it.each(unanswered)('the %s card has the Menu button too (no "ask" words under it), and a tap closes the card', (_name, open) => {
    const toMenu = withMenu(); web(); open()
    expect(plain()!.props.card.kind).toBe('menu')
    expect(text(menuLine()!.props.children[0])).toBe('')
    menuBtn(menuLine())!.props.onClick({ stopPropagation: vi.fn() })
    expect(toMenu).toHaveBeenCalledTimes(1); expect(plain()).toBeNull(); expect(menuLine()).toBeNull()
  })
  // ---- the phone cannot open the menu (camera off: muted, or no camera; or an app with no toMenu): nothing offers it ----
  const closeBtn = (v: unknown) => find(v, (x) => x.props?.['aria-label'] === 'Close the card')
  const camera = (on: boolean) => { const toMenu = vi.fn(), canMenu = vi.fn(() => on); Object.assign(hubDesk, { toMenu, canMenu }); return { toMenu, canMenu } }
  const legacy = () => { const toMenu = vi.fn(); Object.assign(hubDesk, { toMenu }); return { toMenu } } // an app from before canMenu: its toMenu would not end a talk, and does nothing with the camera off
  const cannot: [string, () => { toMenu?: ReturnType<typeof vi.fn> }][] = [['the camera off', () => camera(false)], ['an app with no toMenu', () => ({})], ['an app with toMenu but no canMenu', legacy]]
  const muted = () => { mount(); fire('desk', { app: 'waiting', muted: true } satisfies DeskState); fire('desk-game', ev('picked', { pick: 'spa', via: 'tap' })) }
  describe.each(cannot)('with %s', (_why, set) => {
    it.each([...unanswered, ['answered', () => { pick('spa'); fire('desk-card', spa) }], ['Jarvis is muted', muted]] as [string, () => void][])('the %s card has Close, never Menu; it closes the card as a tap does', (_name, open) => {
      const { toMenu } = set(); web(); open()
      expect(menuBtn(menuLine())).toBeNull()
      const b = closeBtn(menuLine())!; expect(b.props.children).toBe('Close')
      b.props.onClick({ stopPropagation: vi.fn() })
      expect(app()).toBeNull(); expect(plain()).toBeNull(); expect(menuLine()).toBeNull()
      expect(hubDesk.stopGame).not.toHaveBeenCalled(); if (toMenu) expect(toMenu).not.toHaveBeenCalled()
    })
    it.each([['the Hide button', () => cookPanel()!.props.onHide!()], ['back', () => back()]] as [string, () => void][])('the cook panel has Hide, never Menu; %s takes it off, to the face and its mute button', (_how, press) => {
      const { toMenu } = set(); mount(); fire('desk-card', recipe)
      expect(cookPanel()!.props.onMenu).toBeUndefined(); expect(cookPanel()!.props.onHide).toBeTypeOf('function')
      press()
      expect(cookPanel()).toBeNull()
      dbl(draw(), { stopPropagation: vi.fn() }); expect(hubDesk.toggleMute).toHaveBeenCalledTimes(1)
      expect(hubDesk.stopGame).not.toHaveBeenCalled(); if (toMenu) expect(toMenu).not.toHaveBeenCalled()
    })
    it('back closes a card that is up, and does nothing else', () => {
      const { toMenu } = set(); pick('spa'); fire('desk-card', spa); draw(); back()
      expect(app()).toBeNull(); expect(hubDesk.stopGame).not.toHaveBeenCalled(); if (toMenu) expect(toMenu).not.toHaveBeenCalled()
    })
  })
  // ---- a hidden recipe keeps running and comes back on the next cook event ----
  const cookAt = (over: Record<string, unknown> = {}) => ({ ...(cookStates(Date.now()).step as CookView), ...over })
  const recipeCard = (data: unknown) => ({ kind: 'recipe', state: 'ok', heading: '', lines: [], data })
  // Hub's once-a-minute status read, which carries the saved cook each time (the app only)
  const status = (cook: () => unknown) => vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () => (String(url).startsWith('/api/desk/status') ? { cursor: 1, events: [], water: null, cook: cook() } : {}) })))
  const hidden = (cook: unknown) => { camera(false); mount(); fire('desk-card', recipeCard(cook)); cookPanel()!.props.onHide!(); expect(cookPanel()).toBeNull() }
  it('the same recipe read again (new clock, end times a few ms out) leaves it hidden; a new step brings it back', async () => {
    let saved = cookAt()
    status(() => ({ ...saved, now: Date.now() + 7 })); hidden(saved)
    await vi.advanceTimersByTimeAsync(60_000); expect(cookPanel()).toBeNull()
    saved = { ...saved, step: 2, reached: 2 }
    await vi.advanceTimersByTimeAsync(60_000); expect(cookPanel()!.props.cook).toMatchObject({ step: 2 })
  })
  it('the status read builds the same cook with keys in another order: it stays hidden', async () => {
    const saved = cookAt(), flip = (v: unknown): unknown => (Array.isArray(v) ? v.map(flip) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, flip(x)])) : v)
    status(() => flip({ ...saved, now: Date.now() })); hidden(saved)
    await vi.advanceTimersByTimeAsync(60_000); expect(cookPanel()).toBeNull()
  })
  it('a recipe card from Hub (a spoken step, or asking for the recipe) brings it back, even with nothing changed', () => {
    const c = cookAt(); hidden(c); fire('desk-card', recipeCard(c)); expect(cookPanel()).not.toBeNull()
  })
  it('a cook timer reaching its end brings it back', () => {
    hidden(cookAt({ timers: [{ name: 'Rice', endsAt: Date.now() + 5000, seconds: 5, slide: null }] }))
    vi.advanceTimersByTime(4000); expect(cookPanel()).toBeNull()
    vi.advanceTimersByTime(2000); expect(cookPanel()).not.toBeNull()
  })
  it('a new cook timer brings it back', async () => {
    const saved = cookAt()
    status(() => ({ ...saved, now: Date.now(), timers: [{ name: 'Rice', endsAt: Date.now() + 600_000, seconds: 600, slide: null }] })); hidden(saved)
    await vi.advanceTimersByTimeAsync(60_000); expect(cookPanel()).not.toBeNull()
  })
  it('once back it stays: reading the recipe as it was when he hid it does not hide it again', async () => {
    const first = cookAt(); let saved = first
    status(() => ({ ...saved, now: Date.now() })); hidden(first)
    saved = { ...first, step: 2, reached: 2 }; await vi.advanceTimersByTimeAsync(60_000); expect(cookPanel()).not.toBeNull()
    saved = first; await vi.advanceTimersByTimeAsync(60_000); expect(cookPanel()!.props.cook).toMatchObject({ step: first.step }) // read, not a recipe card: nothing clears the mark but the change itself
  })
  it('back with a card over the recipe closes the card first, then hides the recipe', () => {
    camera(false); mount(); fire('desk-card', recipeCard(cookAt())); fire('desk-card', { kind: 'tasks', state: 'ok', heading: 'Tasks', lines: ['a'] })
    draw(); back(); expect(plain()).toBeNull(); expect(cookPanel()).not.toBeNull()
    back(); expect(cookPanel()).toBeNull()
  })
  it('with the menu to go to there is no Hide', () => {
    camera(true); mount(); fire('desk-card', recipeCard(cookAt()))
    expect(cookPanel()!.props.onHide).toBeUndefined(); expect(cookPanel()!.props.onMenu).toBeTypeOf('function')
  })

  it('the camera is asked on every draw and every back, not once', () => {
    let on = true; const toMenu = vi.fn(); Object.assign(hubDesk, { toMenu, canMenu: () => on })
    pick('spa'); fire('desk-card', spa); expect(menuBtn(menuLine())).not.toBeNull()
    on = false; expect(menuBtn(menuLine())).toBeNull(); expect(closeBtn(menuLine())).not.toBeNull()
    draw(); on = true; back(); expect(toMenu).toHaveBeenCalledTimes(1) // drawn while off, on again at the press
    pick('spa'); fire('desk-card', spa); draw(); on = false; back(); expect(toMenu).toHaveBeenCalledTimes(1) // drawn while on, off at the press
  })
  it('a game\'s Menu with the camera off stops the game, as on an old app', () => {
    const { toMenu } = camera(false); mount(); fire('desk-seen', { x: 0 }); draw()
    fire('desk-game', { game: 'countdown', state: 'play', g: 1, daily: true, day: 20781, seed: 0, done: -1, streak: 0, run: 0, best: 0, by: 'menu', at: 1 })
    drawAll().find((x) => x.type === CountdownPanel)!.props.onMenu()
    expect(toMenu).not.toHaveBeenCalled(); expect(hubDesk.stopGame).toHaveBeenCalledTimes(1)
  })
  it('Menu during a talk: one ask to the phone; the talk ends and the menu it opens is drawn', () => {
    const { toMenu } = camera(true); pick('spa'); fire('desk-card', spa); desk('listening')
    menuBtn(menuLine())!.props.onClick({ stopPropagation: vi.fn() })
    expect(toMenu).toHaveBeenCalledTimes(1); expect(app()).toBeNull()
    desk('waiting'); fire('desk-game', ev('open', { by: 'back' })) // what the phone sends: the talk ended, then the menu
    expect(drawAll().find((x) => x.type === MenuPanel)).toBeDefined()
    expect(hubDesk.stopGame).not.toHaveBeenCalled()
  })
  it('a plain browser keeps the button on a menu card and the cook panel', () => {
    browser('?desk=1&card=app&app=spa&menu=1'); mount(); expect(menuBtn(menuLine())).not.toBeNull()
    hk.slots = []; browser('?desk=1&cook=step'); mount(); expect(cookPanel()!.props.onMenu).toBeTypeOf('function')
  })

  it('the page and Hub keep the same 5 minutes', () => {
    expect(readFileSync(new URL('../../src/deskCards.ts', import.meta.url), 'utf8')).toContain('export const MENU_CARD_MS = 300_000')
  })
})

// Cheeky, not cute (plan vault/Plans/jarvis-face-cheeky-2026-11-30.md): the wake-up story, the swipe, the glitch and the angry look.
describe('cheeky: wake-up story, swipe, glitch, angry (2026-11-30)', () => {
  const css = readFileSync(new URL('../src/desk/desk.css', import.meta.url), 'utf8')
  const NIGHT = new Date('2026-11-13T23:00:00Z')
  const motion = (search?: string) => vi.stubGlobal('window', Object.assign(new EventTarget(), { HubDesk: search ? undefined : hubDesk, matchMedia: () => ({ matches: false }), location: { search: search ?? '' }, innerWidth: 400, innerHeight: 900 }))
  const calm = () => vi.stubGlobal('window', Object.assign(new EventTarget(), { HubDesk: hubDesk, matchMedia: () => ({ matches: true }), location: { search: '' }, innerWidth: 400, innerHeight: 900 }))
  let play: ReturnType<typeof vi.spyOn>
  beforeEach(() => { motion(); vi.spyOn(Math, 'random').mockReturnValue(0); play = vi.spyOn(Director.prototype, 'play') }) // 0: the idle clock only blinks
  const played = () => play.mock.calls.map((c: unknown[]) => c[0] as string) // what a swipe asked the director for
  afterEach(() => { vi.restoreAllMocks() })
  const on = (c: string) => classList.contains(c)
  const moves = () => setAttribute.mock.calls.filter((c) => c[0] === 'data-move').map((c) => c[1])
  const gx = () => setProperty.mock.calls.filter((c) => c[0] === '--gx').map((c) => c[1]).at(-1)
  const added = () => classList.add.mock.calls.map((c) => c[0] as string)
  const mood = () => draw().props['data-mood']
  const asleep = () => { vi.setSystemTime(NIGHT); mount() }
  // 12 vmin of a 400 x 900 screen is 48 px
  const swipe = (dx = 100, ms = 150, click = true) => {
    const v = draw()
    v.props.onPointerDown({ clientX: 100, clientY: 400, isPrimary: true })
    vi.advanceTimersByTime(ms)
    v.props.onPointerUp({ clientX: 100 + dx, clientY: 400, isPrimary: true })
    if (click) v.props.onClick({ detail: 1 })
    draw()
  }
  const to = (t0: number, t: number) => { vi.advanceTimersByTime(t0 + t - Date.now()); draw() }

  it('the night face waking plays the beats in order, at the plan times', () => {
    asleep()
    const t0 = Date.now()
    fire('desk-seen', { x: 0.5 }); draw()
    expect(moves()).toEqual(['wakeup'])
    expect(on('wakeup')).toBe(true); expect(on('wk-open')).toBe(true); expect(on('yawn')).toBe(false)
    to(t0, 599); expect(on('yawn')).toBe(false)
    to(t0, 600); expect(on('wk-open')).toBe(false); expect(on('yawn')).toBe(true)
    to(t0, 2099); expect(on('blink2')).toBe(false)
    to(t0, 2100); expect(on('yawn')).toBe(false); expect(on('blink2')).toBe(true)
    to(t0, 2499); expect(gx()).not.toBe('-10.0')
    to(t0, 2500); expect(gx()).toBe('-10.0'); expect(on('wk-left')).toBe(false) // the eyes lead
    to(t0, 2650); expect(on('wk-left')).toBe(true)
    to(t0, 3300); expect(gx()).toBe('10.0'); expect(on('wk-left')).toBe(true)
    to(t0, 3450); expect(on('wk-left')).toBe(false); expect(on('wk-right')).toBe(true)
    to(t0, 4100); expect(gx()).toBe('5.0'); expect(on('perk')).toBe(false) // snaps to his side
    to(t0, 4250); expect(on('wk-right')).toBe(false); expect(on('perk')).toBe(true)
    to(t0, 4499); expect(removeAttribute).not.toHaveBeenCalledWith('data-move')
    to(t0, 4500); expect(on('perk')).toBe(false); expect(on('wakeup')).toBe(false); expect(removeAttribute).toHaveBeenCalledWith('data-move')
  })
  it('the clock ending the night (nobody there) plays the story, then plain idle: no wave, no greet', () => {
    vi.setSystemTime(new Date('2026-11-13T07:29:59Z')); mount()
    expect(draw().props['data-face']).toBe('sleepy')
    vi.setSystemTime(new Date('2026-11-13T07:30:01Z')); vi.advanceTimersByTime(60_000); draw()
    expect(moves()).toEqual(['wakeup'])
    vi.advanceTimersByTime(6000)
    expect(moves()).toEqual(['wakeup']); expect(added()).not.toContain('greet')
  })
  it('he is back at night: the greet runs after the story, by name, never inside it', () => {
    mount(); fire('desk-away', {}); vi.setSystemTime(NIGHT); fire('desk', { app: 'waiting', muted: false }); vi.advanceTimersByTime(60_000); draw()
    const play = vi.spyOn(Director.prototype, 'play')
    const greeted = () => play.mock.calls.map((c) => c[0])
    const t0 = Date.now()
    fire('desk-seen', { x: 0, who: null }); draw()
    to(t0, 1000); fire('desk-who', { name: 'Robin' })
    to(t0, 4799); expect(greeted()).not.toContain('greet')
    to(t0, 4800); expect(greeted()).toContain('greet')
    expect(text(draw())).toContain('Hi, Robin')
  })
  it('the night face with no face ID: seen after away greets after the story', () => {
    mount(); fire('desk-away', {}); vi.setSystemTime(NIGHT); fire('desk', { app: 'waiting', muted: false }); vi.advanceTimersByTime(60_000); draw()
    const play = vi.spyOn(Director.prototype, 'play')
    const greeted = () => play.mock.calls.map((c) => c[0])
    const t0 = Date.now()
    fire('desk-seen', { x: 0 }); draw()
    to(t0, 4799); expect(greeted()).not.toContain('greet')
    to(t0, 4800); expect(greeted()).toContain('greet')
  })
  it('a movement wake (dimmed phone) tells the story first, then waves when the camera saw him', () => {
    mount(); fire('desk-dim', { on: true }); draw()
    const t0 = Date.now()
    fire('desk-wake', {}); draw()
    expect(moves()).toEqual(['wakeup'])
    to(t0, 1000); fire('desk-seen', { x: 0 })
    to(t0, 4499); expect(moves()).toEqual(['wakeup'])
    to(t0, 4500); expect(moves()).toEqual(['wakeup', 'wave'])
  })
  it('a movement wake with nobody seen ends in plain idle', () => {
    mount(); fire('desk-dim', { on: true }); draw(); fire('desk-wake', {}); draw()
    vi.advanceTimersByTime(8000)
    expect(moves()).toEqual(['wakeup'])
  })
  it('both wake triggers at once tell the story once', () => {
    asleep(); fire('desk-dim', { on: true }); draw()
    fire('desk-wake', {}); fire('desk-seen', { x: 0 }); draw()
    vi.advanceTimersByTime(4500)
    expect(moves()).toEqual(['wakeup', 'wave'])
  })
  it.each<[string, () => void]>([
    ['muted', () => fire('desk', { app: 'waiting', muted: true } satisfies DeskState)],
    ['a card is open', () => fire('desk-card', { kind: 'picture', state: 'ok', heading: 'Red panda', lines: ['x'], image: '/a' } satisfies Card)],
  ])('no story while %s', (_n, block) => {
    mount(); block(); draw()
    fire('desk-dim', { on: true }); fire('desk-wake', {}); draw()
    vi.advanceTimersByTime(6000)
    expect(moves()).not.toContain('wakeup')
  })
  it('nothing else starts inside the story: no gesture, no idle move, no sass, no swipe', () => {
    mount(); fire('desk-seen', { x: 0 }); fire('desk-dim', { on: true }); draw(); fire('desk-wake', {}); draw()
    const t0 = Date.now()
    fire('desk-gesture', { kind: 'salute' })
    swipe()
    to(t0, 4499)
    expect(moves()).toEqual(['wakeup']); expect(added()).not.toContain('freeze'); expect(played()).toEqual([])
  })
  it('a turn cuts the story short: its later beats do not land on the listening face', () => {
    asleep(); fire('desk-seen', { x: 0 }); draw()
    vi.advanceTimersByTime(1000)
    fire('desk', { app: 'listening', muted: false } satisfies DeskState); draw()
    expect(on('wakeup')).toBe(false); expect(on('yawn')).toBe(false)
    classList.add.mockClear()
    vi.advanceTimersByTime(4000)
    expect(added().filter((c) => ['wk-left', 'wk-right', 'perk'].includes(c))).toEqual([])
  })
  it('reduced motion skips only 2500-4100: it still ends on him', () => {
    calm(); asleep(); const t0 = Date.now(); fire('desk-seen', { x: 0.5 }); draw()
    to(t0, 4099); expect(gx()).toBeUndefined(); expect(added()).not.toContain('perk')
    to(t0, 4100); expect(gx()).toBe('5.0')
    to(t0, 4250); expect(on('perk')).toBe(true)
  })
  it('first seen after the snap (4100 ms): the eyes still go to him', () => {
    asleep(); fire('desk-dim', { on: true }); draw(); const t0 = Date.now(); fire('desk-wake', {}); draw()
    to(t0, 4300); fire('desk-seen', { x: -0.8 })
    expect(gx()).toBe('-8.0')
  })
  it('reduced motion: no looks', () => {
    calm(); asleep(); fire('desk-seen', { x: 0 }); draw()
    vi.advanceTimersByTime(4500)
    expect(added()).not.toContain('wk-left'); expect(added()).not.toContain('wk-right')
    expect(removeAttribute).toHaveBeenCalledWith('data-move')
  })

  it('a swipe does not mute the microphone', () => {
    mount(); swipe()
    expect(hubDesk.toggleMute).not.toHaveBeenCalled()
  })
  it('two short taps still mute, also straight after a swipe, and the keyboard mutes at once after a swipe with no click', () => {
    mount(); swipe(2, 80); swipe(2, 80); vi.advanceTimersByTime(TAP_GAP_MS)
    expect(hubDesk.toggleMute).toHaveBeenCalledTimes(1)
    swipe(); swipe(0, 80); swipe(0, 80); vi.advanceTimersByTime(TAP_GAP_MS)
    expect(hubDesk.toggleMute).toHaveBeenCalledTimes(2)
    swipe(100, 150, false); draw().props.onClick({ detail: 0 })
    expect(hubDesk.toggleMute).toHaveBeenCalledTimes(3)
  })
  it.each([[47, 150, false], [48, 150, true], [-200, 600, true], [200, 601, false]])('travel %i px in %i ms: a swipe %s', (dx, ms, is) => {
    mount(); swipe(dx, ms)
    vi.advanceTimersByTime(TAP_GAP_MS) // not a swipe: a tap, so a poke
    expect(played()).toHaveLength(1); if (is) expect(played()).toEqual(['tickled'])
    expect(hubDesk.toggleMute).not.toHaveBeenCalled()
  })
  it('a cancelled pointer is no swipe', () => {
    mount(); const v = draw()
    v.props.onPointerDown({ clientX: 100, clientY: 400, isPrimary: true }); v.props.onPointerCancel({}); v.props.onPointerUp({ clientX: 300, clientY: 400, isPrimary: true })
    expect(played()).toEqual([])
  })
  it('one swipe asks the director for tickled, with no CSS act of its own', () => {
    mount(); swipe()
    expect(played()).toEqual(['tickled']); expect(moves()).toEqual([]); expect(on('chev')).toBe(false)
  })
  it('the chevrons go at once when chev comes off (no 150 ms fade ghosting inside the reopening eyes); the error face keeps its fade', () => {
    const css = readFileSync(new URL('../src/desk/desk.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.desk:not\(\[data-face='error'\]\) \.g-err \{ transition: none; \}/)
    expect(css).toMatch(/\.desk-glyph path \{[^}]*transition: opacity 150ms linear;/)
  })
  it('a swipe while tickled is asked for only counts: one play, not two', () => {
    mount(); swipe(); vi.advanceTimersByTime(400); swipe()
    expect(played()).toEqual(['tickled'])
  })
  it.each(['data-move', 'data-motion'])('a swipe is ignored while another move holds %s (its own clean-up would cut the tickle short)', (a) => {
    mount(); attrs.add(a); swipe(); swipe(); swipe()
    expect(played()).toEqual([])
  })
  it('3 swipes in 5 s ask the director for angry', () => {
    mount(); swipe(); swipe(); swipe()
    expect(played()).toEqual(['tickled', 'angry']); expect(moves()).toEqual([])
  })
  it('swipes in the cool-down (the angry chain + 10 s) do nothing (and do not mute); after it he is tickled again', () => {
    mount(); swipe(); swipe(); swipe()
    const t0 = Date.now(), cool = Director.chainMs('angry') + 10_000
    to(t0, 5000); swipe(); to(t0, cool - 1000); swipe(100, 150)
    expect(played()).toEqual(['tickled', 'angry'])
    expect(hubDesk.toggleMute).not.toHaveBeenCalled()
    to(t0, cool + 100); swipe()
    expect(played()).toEqual(['tickled', 'angry', 'tickled'])
  })
  it('three swipes drop a reply mood still held', () => {
    mount(); fire('desk-card', { kind: 'picture', state: 'ok', heading: 'Red panda', lines: ['x'], image: '/a' } satisfies Card)
    fire('desk', { app: 'speaking', muted: false } satisfies DeskState); fire('desk-mood', { mood: 'happy' }); fire('desk', { app: 'waiting', muted: false } satisfies DeskState); draw()
    vi.advanceTimersByTime(20_000); draw()
    swipe(); swipe(); swipe()
    expect(played().at(-1)).toBe('angry'); expect(mood()).toBeUndefined()
  })
  it.each<[string, () => void]>([
    ['a card is open', () => fire('desk-card', { kind: 'picture', state: 'ok', heading: 'Red panda', lines: ['x'], image: '/a' } satisfies Card)],
    ['a game is on', () => fire('desk-game', DEMO[2][1])],
    ['he is thinking', () => fire('desk', { app: 'thinking', muted: false } satisfies DeskState)],
    ['he is speaking', () => fire('desk', { app: 'speaking', muted: false } satisfies DeskState)],
    ['muted', () => fire('desk', { app: 'waiting', muted: true } satisfies DeskState)],
    ['he is listening (only the idle face takes a swipe)', () => fire('desk', { app: 'listening', muted: false } satisfies DeskState)],
  ])('swipes are ignored while %s, and still do not mute', (_n, block) => {
    mount(); block(); draw()
    setAttribute.mockClear()
    swipe(); swipe(); swipe()
    expect(played()).toEqual([]); expect(moves()).toEqual([]); expect(added().filter((c) => c === 'chev' || c === 'glitch')).toEqual([])
    expect(hubDesk.toggleMute).not.toHaveBeenCalled()
  })
  it('a turn cuts the ?move=wakeup act short', () => {
    motion('?desk=1&move=wakeup'); mount(); vi.advanceTimersByTime(6400); draw()
    fire('desk', { app: 'listening', muted: false } satisfies DeskState); draw()
    expect(on('wakeup')).toBe(false); expect(removeAttribute).toHaveBeenCalledWith('data-move')
  })

  it.each([['wakeup', 6000, 'wakeup']])('?move=%s plays every %i ms as a scene', (name, every, move) => {
    motion(`?desk=1&move=${name}`); mount()
    vi.advanceTimersByTime(every - 1); expect(moves()).toEqual([])
    vi.advanceTimersByTime(1); expect(moves()).toEqual([move])
    expect(setAttribute).toHaveBeenCalledWith('data-motion', 'scene')
    vi.advanceTimersByTime(every); expect(moves()).toEqual([move, move])
  })
  it('angry is the director\'s alone: no CSS look, never in the random pool (brain decision 12)', () => {
    expect(LOOKS).toEqual(['really']); expect(MOODS as readonly string[]).not.toContain('angry')
    expect(TRIGGER_ONLY).toContain('angry')
  })
  it('the CSS beats: head follows left and right in 400 ms; glitch steps with a red and cyan split; the face takes touch swipes itself', () => {
    expect(css).toContain('.desk.wk-left .desk-head { transform: translateX(calc(-4 * var(--u))) rotate(-4deg); transition: transform 400ms ease-in-out; }')
    expect(css).toContain('.desk.wk-right .desk-head { transform: translateX(calc(4 * var(--u))) rotate(4deg); transition: transform 400ms ease-in-out; }')
    expect(css).toMatch(/\.desk\.glitch \.desk-eyes \{ animation: desk-glitch 350ms steps\(1, end\) both; \}/)
    // the split is on the lit eye only: on the whole eye box it outlines the black lids as red and cyan boxes (seen in a real browser)
    expect(css).toMatch(/\.desk\.glitch \.desk-ball \{ filter: drop-shadow\([^;]*var\(--bad\)\) drop-shadow\([^;]*var\(--blue\)\); \}/)
    expect(css).not.toMatch(/\.desk-eyes \{[^}]*filter:\s*drop-shadow/)
    expect(css).toMatch(/\.desk \{[^}]*touch-action: none;/)
  })
  it('every new animation and head move has a reduced-motion rule', () => {
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce) {\n  .desk { --bob'))
    expect(reduced).toContain('.desk.glitch .desk-eyes { animation: none !important; }')
    expect(reduced).toContain('.desk.glitch .desk-ball { filter: none; }')
    expect(reduced).toContain('.desk.wk-open .desk-eye-in { animation: none !important; }')
    expect(reduced).toContain('.desk:is(.wk-left, .wk-right) .desk-head { transition: none; }')
  })
})

describe('DeskScreen speech bubble (2026-12-01)', () => {
  type B = { id: number; kind: string; text: string; action: boolean; beep?: boolean }
  const WATER: B = { id: 7, kind: 'water', text: 'Time for some water?', action: true }
  let bubble: B | null, posts: { url: string; body: unknown }[], answer: { ok: boolean; status?: number; line?: string; card?: unknown }, pollCard: unknown, beeps: number, store: Map<string, string>, memory: { id: number; text: string; at: string } | null
  const moving = () => vi.stubGlobal('window', Object.assign(new EventTarget(), { HubDesk: hubDesk, matchMedia: () => ({ matches: false }), AudioContext: class { constructor() { beeps++ } currentTime = 0; destination = {}; createOscillator() { return { type: '', frequency: { setValueAtTime() {} }, connect() {}, start() {}, stop() {} } } createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {} } } } }))
  const poll = () => vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    if (init?.method === 'POST') { posts.push({ url, body: init.body ? JSON.parse(init.body) : null }); return url.endsWith('/answer') ? { ok: answer.ok, status: answer.status ?? 200, json: async () => ({ ok: answer.ok, line: answer.line, card: answer.card }) } : { ok: true, status: 204, json: async () => ({}) } }
    return { ok: true, json: async () => ({ cursor: 5, events: [], water: null, bubble, memory, card: pollCard }) }
  }))
  const adv = (ms: number) => vi.advanceTimersByTimeAsync(ms)
  const card = () => drawAll().find((x) => x.type === AppCard && !x.props.leaving) ?? null
  const el = () => drawAll().find((v) => v.props?.class?.split(' ').includes('desk-bubble')) ?? null
  const buttons = () => { const e = el(); const out: V[] = []; const walk = (n: unknown) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) return void n.forEach(walk); const v = n as V; if (v.type === 'button') out.push(v); walk(v.props?.children) }; walk(e); return out }
  beforeEach(() => {
    bubble = WATER; memory = null; pollCard = null; posts = []; beeps = 0; answer = { ok: true, line: 'Logged a glass' }; store = new Map()
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) })
    moving(); poll()
  })
  afterEach(() => { vi.restoreAllMocks() })

  it('path C 3d: while the chat is open no bubble is drawn, shown or beeped', async () => {
    Object.assign(window, { innerWidth: 400, innerHeight: 800 })
    mount(); drawAll()[0].props.onPointerDown({ isPrimary: true, clientX: 200, clientY: 700 }); drawAll()[0].props.onPointerUp({ isPrimary: true, clientX: 200, clientY: 500 })
    expect(drawAll().find((k) => k.type === ChatScreen)).toBeDefined()
    await adv(0)
    expect(el()).toBeNull()
    expect(posts.filter((p) => p.url.endsWith('/shown'))).toHaveLength(0)
    expect(beeps).toBe(0)
  })

  it('a bubble from the poll is drawn with its words, Yes, Not now and the hint; shown is posted once, and it beeps once', async () => {
    mount(); await adv(0)
    expect(el()).not.toBeNull()
    expect(text(el())).toContain('Time for some water?')
    expect(buttons().map((b) => text(b))).toEqual(['Yes', 'Not now'])
    expect(text(el())).toContain('or say: Brixo, yeah')
    expect(posts.filter((p) => p.url === '/api/desk/bubble/7/shown')).toHaveLength(1)
    expect(beeps).toBe(1)
    await adv(60_000); await adv(60_000) // the same bubble on the next polls
    expect(posts.filter((p) => p.url.endsWith('/shown'))).toHaveLength(1)
    expect(beeps).toBe(1)
  })
  it('review r4: a stranger seen, or face ID deciding stranger, hides the bubble at once; a seen report says whether face ID is on', async () => {
    const leaving = () => el()?.props['data-leaving'] === '' // the leave animation plays, then it is gone
    mount(); await adv(0); expect(el()).not.toBeNull()
    fire('desk-seen', { x: 0.5, score: 0.9 }); await adv(0)
    expect(posts.filter((p) => p.url === '/api/desk/presence').map((p) => (p.body as { id?: unknown }).id)).toEqual([false]) // no who from the app = face ID off
    expect(el()).not.toBeNull()
    fire('desk-who', { name: null, score: 0.2, tries: 3 }); await adv(0)
    expect(leaving()).toBe(true)
    bubble = { ...WATER, id: 8 }; await adv(130_000); expect(leaving()).toBe(false) // after the 2-min hold
    fire('desk-seen', { x: 0.5, score: 0.9, who: false }); await adv(0)
    expect(leaving()).toBe(true)
  })
  it('review r5: a status reply asked for before a stranger was seen does not bring a bubble back', async () => {
    mount(); await adv(0); expect(el()).not.toBeNull()
    let release: (v: unknown) => void = () => {}
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string }) => {
      if (init?.method === 'POST') return { ok: true, status: 200, json: async () => ({}) }
      await new Promise((r) => { release = r }) // held until after the stranger
      return { ok: true, json: async () => ({ cursor: 6, events: [], water: null, bubble: { ...WATER, id: 8 }, memory: null, card: null }) }
    }))
    await adv(60_000) // the next poll starts and waits
    fire('desk-seen', { x: 0.5, score: 0.9, who: false }); await adv(0)
    release(null); await adv(0)
    expect(el() === null || el()?.props['data-leaving'] === '').toBe(true)
  })
  it('review r6: a face still being identified hides the bubble, and a poll in the next 2 min (it may beat the POST to Hub) shows none', async () => {
    mount(); await adv(0); expect(el()).not.toBeNull()
    fire('desk-seen', { x: 0.5, score: 0.9, who: null }); await adv(0)
    expect(el() === null || el()?.props['data-leaving'] === '').toBe(true)
    bubble = { ...WATER, id: 8 }; await adv(60_000)
    expect(el() === null || el()?.props['data-leaving'] === '').toBe(true)
    await adv(70_000); expect(el()?.props['data-leaving']).toBeUndefined()
  })
  it('a reload with the same bubble does not beep again (the id is in storage)', async () => {
    mount(); await adv(0); drawAll(); expect(beeps).toBe(1)
    hk.slots = []; mount(); await adv(0); drawAll()
    expect(beeps).toBe(1)
  })
  it('bubble_beep off (the status says beep:false): drawn and shown, no beep', async () => {
    bubble = { ...WATER, beep: false }
    mount(); await adv(0)
    expect(el()).not.toBeNull(); expect(beeps).toBe(0)
    expect(posts.filter((p) => p.url.endsWith('/shown'))).toHaveLength(1)
  })
  it('a note is silent, and the question it covered does not beep again when it returns', async () => {
    mount(); await adv(0); drawAll(); expect(beeps).toBe(1)
    bubble = { id: 8, kind: 'note', text: 'Your week is written up.', action: false }
    await adv(60_000); drawAll(); expect(text(el())).toContain('written up'); expect(beeps).toBe(1)
    bubble = WATER
    await adv(60_000); drawAll(); expect(text(el())).toContain('Time for some water?'); expect(beeps).toBe(1)
  })
  it('a bubble with no action (a comment) has no buttons and no hint', async () => {
    bubble = { id: 9, kind: 'comment', text: 'Quiet one today.', action: false }
    mount(); await adv(0)
    expect(text(el())).toContain('Quiet one today.')
    expect(buttons()).toHaveLength(0)
    expect(text(el())).not.toContain('Brixo')
  })
  it('Yes posts the answer, shows the result line for 8 s, then the bubble is gone', async () => {
    mount(); await adv(0)
    buttons()[0].props.onClick({ stopPropagation() {} }); await adv(0)
    expect(posts.find((p) => p.url === '/api/desk/bubble/7/answer')?.body).toEqual({ answer: 'yes' })
    expect(text(el())).toContain('Logged a glass')
    expect(buttons()).toHaveLength(0)
    bubble = null // Hub has it answered now
    await adv(7_900); expect(text(el())).toContain('Logged a glass')
    await adv(200); drawAll() // 8 s: the line is over and the fade starts
    await adv(400); expect(el()).toBeNull() // the 300 ms fade is done
  })
  it('Yes with a card: the result line shows 8 s, then the card is opened with desk-card (decision 1a)', async () => {
    const SPA = { kind: 'app', app: 'spa', state: 'ok', heading: 'Spa', lines: ['4 in the spa.'] }
    const seen: unknown[] = []; (window as unknown as EventTarget).addEventListener('desk-card', (e) => seen.push((e as CustomEvent).detail))
    answer = { ok: true, line: 'Spa it is', card: SPA }
    mount(); await adv(0)
    buttons()[0].props.onClick({ stopPropagation() {} }); await adv(0)
    expect(seen).toEqual([]) // not while the line is up
    await adv(7_900); expect(seen).toEqual([])
    await adv(200); expect(seen).toEqual([SPA])
    expect(card()?.props.card).toEqual(SPA); expect(draw().props['data-card']).toBe('app') // the card is really open, no talk session
  })
  it('a card in the status poll (an app tap) opens once, with desk-card (decision 1c)', async () => {
    const SPA = { kind: 'app', app: 'spa', state: 'ok', heading: 'Spa', lines: ['4 in the spa.'] }
    const seen: unknown[] = []; (window as unknown as EventTarget).addEventListener('desk-card', (e) => seen.push((e as CustomEvent).detail))
    bubble = null; pollCard = SPA
    mount(); await adv(0)
    expect(seen).toEqual([SPA]); expect(card()?.props.card).toEqual(SPA); expect(draw().props['data-card']).toBe('app')
    pollCard = null; await adv(60_000); expect(seen).toEqual([SPA])
  })
  it('Not now posts no and shows the line it gets back', async () => {
    answer = { ok: true, line: 'OK, later.' }
    mount(); await adv(0)
    buttons()[1].props.onClick({ stopPropagation() {} }); await adv(0)
    expect(posts.find((p) => p.url.endsWith('/answer'))?.body).toEqual({ answer: 'no' })
    expect(text(el())).toContain('OK, later.')
  })
  it('a tap on a bubble button does not reach the face (no mute tap)', async () => {
    mount(); await adv(0)
    const stop = vi.fn()
    buttons()[0].props.onClick({ stopPropagation: stop })
    expect(stop).toHaveBeenCalled()
    expect(hubDesk.toggleMute).not.toHaveBeenCalled()
  })
  it('an answer Hub refuses (409 already answered / 410 expired) clears the bubble with no line', async () => {
    answer = { ok: false, status: 410 }
    mount(); await adv(0)
    buttons()[0].props.onClick({ stopPropagation() {} }); await adv(0); drawAll(); await adv(400)
    expect(el()).toBeNull()
  })
  it('a card on screen hides the bubble, and posts no shown; it shows when the card is gone', async () => {
    mount(); fire('desk', { app: 'waiting', muted: false } satisfies DeskState); fire('desk-card', { kind: 'picture', state: 'ok', heading: 'Red panda', lines: ['x'], image: '/a' } satisfies Card)
    await adv(0)
    expect(el()).toBeNull()
    expect(posts.filter((p) => p.url.endsWith('/shown'))).toHaveLength(0)
    expect(beeps).toBe(0)
    window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' })) // the card is closed
    expect(el()).not.toBeNull()
    expect(posts.filter((p) => p.url.endsWith('/shown'))).toHaveLength(1)
    expect(beeps).toBe(1)
  })
  it('the water bubble opens with the sip, once', async () => {
    mount(); fire('desk-seen', {}); await adv(0); drawAll()
    await adv(8_000)
    expect(classList.add.mock.calls.filter((c) => c[0] === 'sip')).toHaveLength(1)
    await adv(60_000)
    expect(classList.add.mock.calls.filter((c) => c[0] === 'sip')).toHaveLength(1)
  })
  it('no old robot names in anything the bubble draws', async () => {
    mount(); await adv(0)
    expect(text(el())).not.toMatch(/jarvis|lily/i)
  })
  const badge = () => drawAll().find((v) => v.props?.class?.split(' ').includes('desk-memory')) ?? null
  it('a memory just saved shows "Memory updated" for 8 s, with no beep, and never again for the same one', async () => {
    bubble = null; memory = { id: 7, text: 'Sam is my cousin', at: '2026-12-01T12:00:00.000Z' }
    mount(); await adv(0)
    expect(text(badge())).toBe('Memory updated'); expect(beeps).toBe(0)
    await adv(7_900); expect(badge()).not.toBeNull()
    await adv(200); drawAll(); expect(badge()).toBeNull()
    await adv(60_000); expect(badge()).toBeNull() // the next poll may still carry it: it was shown once
  })
  it('the server keeps a memory for 90 s: a later poll and a reload with the same id stay quiet', async () => {
    bubble = null; memory = { id: 7, text: 'Sam is my cousin', at: '2026-12-01T12:00:00.000Z' }
    mount(); await adv(0); expect(badge()).not.toBeNull(); expect(store.get('desk-memory-id')).toBe('7')
    await adv(8_100); drawAll(); expect(badge()).toBeNull()
    mount(); await adv(0); expect(badge()).toBeNull() // a reload: the id is in storage
  })
  it('a new memory shows the badge again', async () => {
    bubble = null; memory = { id: 1, text: 'A', at: '2026-12-01T12:00:00.000Z' }
    mount(); await adv(0); await adv(8_100); drawAll()
    memory = { id: 2, text: 'B', at: '2026-12-01T12:00:30.000Z' }
    await adv(52_000); expect(badge()).not.toBeNull()
  })
})

// The small face in the corner of the cook screens (8 Dec): the app-card shrink, with its own data-card value.
describe('the face while cooking', () => {
  const card = (cook: string) => { hk.slots = []; browser(`?desk=1&cook=${cook}`); mount(); return draw().props['data-card'] }
  it.each(['waiting', 'getout', 'missingask', 'step', 'paused', 'usedask', 'split', 'logged'])('%s: data-card="cook"', (key) => expect(card(key)).toBe('cook'))
  it('not on the ringing screen: it stays as it was', () => { vi.setSystemTime(new Date('2030-01-01T12:00:00Z')); expect(card('done1')).toBeUndefined() }) // after every fixture timer's end
  it('no cook, no corner face', () => { hk.slots = []; browser('?desk=1'); mount(); expect(draw().props['data-card']).toBeUndefined() })
})

// Press and hold the face to talk (8 Dec). The bridge's talk() is the app's; holdMs/holdSlop are the phone's own long-press time and touch slop.
describe('press and hold the face to talk', () => {
  let talk: ReturnType<typeof vi.fn>
  const bridge = () => hubDesk as unknown as Record<string, unknown>
  beforeEach(() => {
    talk = vi.fn()
    Object.assign(hubDesk, { talk, holdMs: () => 700, holdSlop: () => 16 })
    Object.assign(window, { innerWidth: 400, innerHeight: 800 }) // with no size every release reads as a swipe
  })
  const at = (x = 100, y = 100, isPrimary = true) => ({ isPrimary, clientX: x, clientY: y })
  const down = (e = at()) => draw().props.onPointerDown(e)
  const move = (x: number) => draw().props.onPointerMove?.(at(x))
  const release = (x = 100) => { draw().props.onPointerUp(at(x)); draw().props.onClick({ detail: 1 }) }
  const desk = (app: DeskState['app'], extra: object = {}) => { fire('desk', { app, muted: false, ...extra }); drawAll() }
  const held = (ms = 5000) => { down(); vi.advanceTimersByTime(ms) }
  const unseen = () => drawAll().find((v) => v.type === 'button' && v.props.class === 'sr')

  it('a hold calls talk once, after the phone\'s long-press time', () => {
    mount(); desk('waiting')
    down(); vi.advanceTimersByTime(699); expect(talk).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1); expect(talk).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(5000); expect(talk).toHaveBeenCalledOnce()
  })

  // path C 3d fix 1: the typing swipe and the talk hold, and what the chat owns while it is open
  const chat = () => drawAll().find((k) => k.type === ChatScreen)
  const lowSwipe = () => { down(at(200, 700)); draw().props.onPointerUp(at(200, 500)) }

  it('a hold that fired, then a low upward release inside the swipe time: no chat, no tickle', () => {
    Object.assign(hubDesk, { holdMs: () => 300 })
    mount(); desk('waiting')
    down(at(200, 700)); vi.advanceTimersByTime(300); expect(talk).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(200); draw().props.onPointerUp(at(200, 500))
    expect(chat()).toBeUndefined()
  })

  it('Talk in the chat while the face cannot talk (muted): the chat stays open and talk is not called', () => {
    mount(); desk('waiting'); lowSwipe(); expect(chat()).toBeDefined()
    desk('waiting', { muted: true })
    chat()!.props.onTalk()
    expect(chat()).toBeDefined(); expect(talk).not.toHaveBeenCalled()
  })

  it('Talk in the chat when the face can talk: closes the chat and calls talk', () => {
    mount(); desk('waiting'); lowSwipe()
    chat()!.props.onTalk()
    expect(chat()).toBeUndefined(); expect(talk).toHaveBeenCalledOnce()
  })

  it('a card that arrives while the chat is open waits, and shows after the chat closes', () => {
    mount(); desk('waiting'); lowSwipe(); expect(chat()).toBeDefined()
    fire('desk-card', { kind: 'weather', state: 'ok', heading: 'Today', lines: ['12 degrees'] })
    expect(drawAll().find((x) => x.type === CardView && !x.props.leaving)).toBeUndefined()
    chat()!.props.onClose()
    expect(chat()).toBeUndefined()
    expect(drawAll().find((x) => x.type === CardView && !x.props.leaving)).toBeDefined()
  })

  it('a day reaction that arrives while the chat is open waits, and plays after the chat closes', () => {
    mount(); desk('waiting'); lowSwipe()
    fire('desk-react', { mood: 'proud', text: '' })
    expect(draw().props['data-mood']).not.toBe('proud')
    chat()!.props.onClose()
    expect(draw().props['data-mood']).toBe('proud')
  })

  it('a newer card held during the chat beats a Time\'s up still waiting on its party', () => {
    mount(); desk('waiting')
    fire('desk-card', { kind: 'timer', state: 'ok', heading: "Time's up", lines: [], sticky: true, mood: 'surprised' } satisfies Card)
    fire('desk-card', { kind: 'timer', state: 'ok', heading: "Time's up", lines: [], sticky: true, mood: 'surprised' } satisfies Card)
    lowSwipe(); expect(chat()).toBeDefined()
    fire('desk-card', { kind: 'weather', state: 'ok', heading: 'Today', lines: ['12 degrees'] })
    vi.advanceTimersByTime(5000)
    chat()!.props.onClose()
    const shown = drawAll().filter((x) => x.type === CardView && !x.props.leaving)
    expect(shown.map((x) => x.props.card.heading)).toEqual(['Today'])
  })

  it('the phone back gesture with a photo sheet open closes the photo (an Escape to the sheet), not the chat', () => {
    mount(); desk('waiting'); lowSwipe(); expect(chat()).toBeDefined()
    const sent: string[] = []
    vi.stubGlobal('document', { querySelector: (q: string) => (q === '.sheet[role="dialog"]' ? {} : null), dispatchEvent: (e: Event & { key?: string }) => { sent.push(`${e.type}:${e.key}`); return true } })
    fire('desk-back', {})
    expect(chat()).toBeDefined(); expect(sent).toEqual(['keydown:Escape'])
  })

  it('Escape while a photo sheet is open inside the chat leaves the chat open', () => {
    mount(); desk('waiting'); lowSwipe(); expect(chat()).toBeDefined()
    vi.stubGlobal('document', { querySelector: (q: string) => (q === '.sheet[role="dialog"]' ? {} : null) }) // the photo Sheet in the DOM
    window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' })) // afterEach unstubs document
    expect(chat()).toBeDefined()
  })

  it('Escape with the chat open closes only the chat', () => {
    mount(); desk('waiting'); lowSwipe(); expect(chat()).toBeDefined()
    window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
    expect(chat()).toBeUndefined()
  })

  it('the release of a hold is not a tap', () => {
    mount(); desk('waiting')
    held(700); expect(talk).toHaveBeenCalledOnce()
    release(); down(); release() // one real tap right after: were the first release a tap too, the pair would mute
    vi.advanceTimersByTime(2000)
    expect(hubDesk.toggleMute).not.toHaveBeenCalled()
  })

  it('a hold that starts inside the double-tap window drops the pending taps', () => {
    Object.assign(hubDesk, { holdMs: () => 300 }) // shorter than TAP_GAP_MS
    mount(); desk('waiting')
    down(); release(); down(); release() // a double tap still being counted
    held(300); expect(talk).toHaveBeenCalledOnce()
    release(); vi.advanceTimersByTime(2000)
    expect(hubDesk.toggleMute).not.toHaveBeenCalled()
  })

  it('an app with no holdMs or holdSlop: 500 ms and 24 px', () => {
    delete bridge().holdMs; delete bridge().holdSlop
    mount(); desk('waiting')
    down(); move(124); vi.advanceTimersByTime(499); expect(talk).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1); expect(talk).toHaveBeenCalledOnce()
    release(124)
    down(); move(125); vi.advanceTimersByTime(1000)
    expect(talk).toHaveBeenCalledOnce()
  })

  it('moving past the phone\'s slop, or a cancelled pointer, ends the hold', () => {
    mount(); desk('waiting')
    down(); move(117); vi.advanceTimersByTime(1000); release(117)
    down(); draw().props.onPointerCancel(at()); vi.advanceTimersByTime(1000)
    expect(talk).not.toHaveBeenCalled()
  })

  it('shorter presses are taps as before: two mute, none talks', () => {
    mount(); desk('waiting')
    held(200); release()
    held(200); release()
    vi.advanceTimersByTime(2000)
    expect(talk).not.toHaveBeenCalled()
    expect(hubDesk.toggleMute).toHaveBeenCalledOnce()
  })

  it('a second finger starts no hold and does not end one', () => {
    mount(); desk('waiting')
    down(at(100, 100, false)); vi.advanceTimersByTime(1000); expect(talk).not.toHaveBeenCalled()
    down(); draw().props.onPointerMove?.(at(300, 100, false)); down(at(300, 100, false)); vi.advanceTimersByTime(700)
    expect(talk).toHaveBeenCalledOnce()
  })

  it('no hold while muted: the release wakes him, as a tap does today', () => {
    mount(); desk('waiting', { muted: true })
    held(); release()
    expect(talk).not.toHaveBeenCalled()
    expect(hubDesk.toggleMute).toHaveBeenCalledOnce()
  })

  it.each(['listening', 'thinking', 'speaking', 'offline'] as const)('no hold while %s', (app) => {
    mount(); desk(app); held()
    expect(talk).not.toHaveBeenCalled()
    expect(unseen()).toBeUndefined()
  })

  it('no hold on the night face', () => {
    vi.setSystemTime(new Date('2026-11-13T23:30:00Z'))
    mount(); desk('waiting')
    expect(draw().props['data-face']).toBe('sleepy')
    held()
    expect(talk).not.toHaveBeenCalled()
  })

  it('no hold with a card open', () => {
    mount(); desk('waiting')
    fire('desk-card', { kind: 'picture', state: 'ok', heading: 'Red panda', lines: ['x'], image: '/a' } satisfies Card)
    expect(draw().props['data-card']).toBe('')
    held()
    expect(talk).not.toHaveBeenCalled()
  })

  it('no hold with a game on the screen', () => {
    mount(); desk('waiting')
    fire('desk-game', { game: 'rps', state: 'ready', round: 1, james: 0, jarvis: 0, n: 0, at: Date.now() })
    expect(draw().props['data-game']).toBeDefined()
    held()
    expect(talk).not.toHaveBeenCalled()
  })

  it.each([['a step', 'step', 0], ['a ringing timer', 'done1', 1]] as const)('no hold on the cook screen: %s', (_name, key, rings) => {
    mount(); desk('waiting')
    const view = cookStates(rings ? Date.now() - 86_400_000 : Date.now())[key] // a day old: every timer has ended
    fire('desk-card', { kind: 'recipe', data: view })
    expect(drawAll().some((v) => v.type === CookPanel)).toBe(true)
    expect(draw().props['data-card']).toBe(rings ? undefined : 'cook')
    held()
    expect(talk).not.toHaveBeenCalled()
    expect(unseen()).toBeUndefined()
  })

  it('checks the face again when the time is up: listening started during the hold', () => {
    mount(); desk('waiting')
    down(); desk('listening'); vi.advanceTimersByTime(1000)
    expect(talk).not.toHaveBeenCalled()
  })

  it('gives screen readers and keyboards an unseen talk button', () => {
    mount(); desk('waiting')
    const b = unseen()!
    expect(b.props.children).toBe('Talk to Brixo')
    b.props.onClick()
    expect(talk).toHaveBeenCalledOnce()
    expect(hubDesk.toggleMute).not.toHaveBeenCalled()
  })

  it('with no talk bridge (a plain browser or an older app): no hold and no button', () => {
    delete bridge().talk
    mount(); desk('waiting'); held()
    expect(unseen()).toBeUndefined()
    expect(talk).not.toHaveBeenCalled()
    release(); down(); release(); vi.advanceTimersByTime(TAP_GAP_MS)
    expect(hubDesk.toggleMute).toHaveBeenCalledOnce()
  })

  describe('the first-use hint', () => {
    const HINT = 'Hold my face until the chime, then talk'
    let store: Map<string, string>
    beforeEach(() => {
      store = new Map()
      vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) })
    })
    const shown = () => JSON.stringify(draw().props.children).includes(HINT)

    it('shows on the bare face until the first hold, then never again', () => {
      mount(); desk('waiting')
      expect(shown()).toBe(true)
      held(); release()
      expect(store.get('hubDeskHoldUsed')).toBe('1')
      desk('listening'); desk('waiting')
      expect(shown()).toBe(false)
      hk.slots = []; mount(); desk('waiting') // a reload
      expect(shown()).toBe(false)
    })

    it('a tap does not clear it', () => {
      mount(); desk('waiting')
      down(); release(); vi.advanceTimersByTime(TAP_GAP_MS)
      expect(shown()).toBe(true)
    })

    it('the unseen talk button clears it too', () => {
      mount(); desk('waiting')
      unseen()!.props.onClick()
      expect(talk).toHaveBeenCalledOnce()
      expect(shown()).toBe(false)
    })

    it('another caption or the app\'s own hint line wins', () => {
      mount(); desk('waiting', { ask: 'Log it?' })
      expect(shown()).toBe(false)
      desk('waiting', { hint: 'Clap louder, or say Jarvis' })
      expect(shown()).toBe(false)
      desk('waiting')
      expect(shown()).toBe(true)
    })

    it('not off the bare face', () => {
      mount(); desk('listening')
      expect(shown()).toBe(false)
    })

    it('with no talk bridge: no hint', () => {
      delete bridge().talk
      mount(); desk('waiting')
      expect(shown()).toBe(false)
    })

    it('storage that throws never blocks the talk', () => {
      vi.stubGlobal('localStorage', { getItem: () => { throw new Error('no storage') }, setItem: () => { throw new Error('no storage') } })
      mount(); desk('waiting'); held()
      expect(talk).toHaveBeenCalledOnce()
    })
  })
})

describe('DeskScreen: the Stop key (2026-12-09)', () => {
  const key = () => drawAll().find((x) => x.props.class === 'desk-stoplisten')
  const desk = (app: DeskState['app'], muted = false) => fire('desk', { app, muted })
  const on = () => key()!.props['data-on'] === '' && key()!.props.inert === false
  const off = () => key()!.props['data-on'] === undefined && key()!.props.inert === true
  const withKey = () => { const stopTalk = vi.fn(); browser('', true); Object.assign(hubDesk, { stopTalk }); mount(); return stopTalk }

  it('shows while he listens, thinks or talks, muted or not, and nowhere else', () => {
    withKey()
    expect(off()).toBe(true)
    for (const app of ['listening', 'thinking', 'speaking'] as const) for (const muted of [false, true]) {
      desk(app, muted); expect(on(), `${app} ${muted}`).toBe(true)
      expect(key()!.props.children).toBe('Stop')
      expect(key()!.props['aria-label']).toBe('Stop talking')
    }
    for (const app of ['waiting', 'offline', 'nothing', 'error'] as const) for (const muted of [false, true]) {
      desk(app, muted); expect(off(), `${app} ${muted}`).toBe(true)
    }
  })
  it('is hidden under a game panel and the game menu', () => {
    withKey()
    for (const view of [{ game: 'rps', state: 'ready', by: 'voice', round: 1, james: 0, jarvis: 0, n: 0 }, { game: 'menu', state: 'open', by: 'voice', cur: -1, fill: 0, tiles: ['rps'] }]) {
      fire('desk-game', { ...view, at: Date.now() })
      expect(drawAll().some((x) => x.type === (view.game === 'menu' ? MenuPanel : GamePanel)), view.game).toBe(true)
      expect(off(), view.game).toBe(true)
    }
  })
  it('is hidden on the ringing-timer screen, which has its own Stop; a recipe step keeps it', () => {
    withKey()
    for (const [name, at, shown] of [['step', Date.now(), true], ['done1', Date.now() - 86_400_000, false], ['done2', Date.now() - 86_400_000, false]] as const) {
      fire('desk-card', { kind: 'recipe', data: cookStates(at)[name] }); desk('speaking')
      expect(drawAll().some((v) => v.type === CookPanel), name).toBe(true)
      expect(on(), name).toBe(shown)
    }
  })
  it('a tap tells the app to stop, not to mute, and hides the key at once', () => {
    const stopTalk = withKey()
    desk('speaking'); key()!.props.onClick()
    expect(stopTalk).toHaveBeenCalledOnce()
    expect(hubDesk.toggleMute).not.toHaveBeenCalled()
    expect(off()).toBe(true)
  })
  it('after a tap the next state change brings the rule back', () => {
    withKey()
    desk('speaking'); key()!.props.onClick()
    desk('speaking'); expect(off()).toBe(true) // a repeat of the same state is no change
    desk('listening'); expect(on()).toBe(true)
  })
  it('a tap that does nothing: the key is back after 3 s', () => {
    withKey()
    desk('thinking'); key()!.props.onClick()
    vi.advanceTimersByTime(2999); expect(off()).toBe(true)
    vi.advanceTimersByTime(1); expect(on()).toBe(true)
  })
  it('an older timer does not cut a newer tap short', () => {
    withKey()
    desk('thinking'); key()!.props.onClick()
    vi.advanceTimersByTime(2000); desk('speaking'); key()!.props.onClick()
    vi.advanceTimersByTime(2000); expect(off()).toBe(true)
  })
  it('an app with no stopTalk (an old APK) draws no key', () => {
    mount(); desk('speaking')
    expect(key()).toBeUndefined()
  })
})

describe('DeskScreen: face style (the phone\'s setting)', () => {
  const withApp = (extra: object) => { browser('', true); Object.assign(hubDesk, extra) }
  it('is full with no bridge, and with an app from before the setting', () => {
    browser('', false); expect(mount().props['data-style']).toBe('full')
    hk.slots = []; withApp({})
    expect(mount().props['data-style']).toBe('full')
  })
  it('reads faceStyle() on load, then follows desk-style; any other value is full', () => {
    withApp({ faceStyle: () => 'eyes' })
    expect(mount().props['data-style']).toBe('eyes')
    fire('desk-style', 'full'); expect(draw().props['data-style']).toBe('full')
    fire('desk-style', 'eyes'); expect(draw().props['data-style']).toBe('eyes')
    fire('desk-style', 'mouthless'); expect(draw().props['data-style']).toBe('full')
  })
})

describe('DeskScreen and Engineer (2026-12-27)', () => {
  const line = () => find(draw(), (x) => x.props?.class === 'desk-quiet desk-eng-line')
  const card = () => find(drawAll(), (x) => x.type === AppCard)
  const ENG: Card = { kind: 'app', app: 'engineer', state: 'ok', heading: 'Engineer', lines: [], sticky: true, data: { job: 7 } }
  const json = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body })
  let design: string | null, answer: { status: number; body: unknown }, call: ReturnType<typeof vi.fn>, asked: () => number
  const bridge = (has = true) => {
    design = null; answer = { status: 200, body: { busy: false, call: null } }; call = vi.fn(() => true)
    const fetchFn = vi.fn(async (url: string) => String(url).startsWith('/api/part-jobs/call') ? json(answer.body, answer.status)
      : String(url).startsWith('/api/desk/status') ? json({ cursor: 1, events: [], water: null, design }) : json({}))
    vi.stubGlobal('fetch', fetchFn)
    asked = () => fetchFn.mock.calls.filter((c) => c[0] === '/api/part-jobs/call?desk=1').length
    if (has) Object.assign(hubDesk, { engineerCall: call })
  }
  const talk = (...apps: DeskState['app'][]) => { for (const app of apps) fire('desk', { app, muted: false } satisfies DeskState) }
  const run = (ms: number) => vi.advanceTimersByTimeAsync(ms)
  const due = (id = 3, at = 'a') => ({ busy: false, call: { id, at } })

  it('the face says what the designer is doing, and gives way to quiet mode', async () => {
    bridge(); design = 'making'; mount(); await run(0)
    expect(text(line())).toBe('making your design')
    design = 'waiting'; await run(60_000)
    expect(text(line())).toBe('design waiting · Engineer')
    fire('desk', { app: 'waiting', muted: false, quiet: true } satisfies DeskState)
    expect(line()).toBeNull()
    fire('desk', { app: 'thinking', muted: false } satisfies DeskState)
    expect(line()).toBeNull()
  })
  it('asks for a call only with a bridge that can take one', async () => {
    bridge(false); design = 'making'; mount(); await run(30_000); talk('listening', 'waiting'); await run(0)
    expect(asked()).toBe(0)
  })
  it('asks every 5 s while a design is being made, and once when a talk ends', async () => {
    bridge(); mount(); await run(20_000)
    expect(asked()).toBe(0)
    talk('listening', 'speaking', 'waiting'); await run(0)
    expect(asked()).toBe(1)
    await run(20_000)
    expect(asked()).toBe(1)
    design = 'making'; await run(60_000)
    expect(asked()).toBeGreaterThan(5)
  })
  it('takes a due call once when the face is idle', async () => {
    bridge(); design = 'making'; answer.body = due(); mount(); await run(20_000)
    expect(call).toHaveBeenCalledTimes(1)
    answer.body = due(3, 'b'); await run(5000)
    expect(call).toHaveBeenCalledTimes(2)
  })
  it('a refused call is tried again at the next ask', async () => {
    bridge(); design = 'making'; answer.body = due(); call.mockReturnValueOnce(false); mount(); await run(20_000)
    expect(call).toHaveBeenCalledTimes(2)
  })
  it('a busy face waits: talking, muted, a card, a stranger, a face not yet known', async () => {
    bridge(); design = 'making'; answer.body = due(); mount()
    talk('listening'); await run(10_000); expect(call).not.toHaveBeenCalled()
    fire('desk', { app: 'waiting', muted: true } satisfies DeskState); await run(10_000); expect(call).not.toHaveBeenCalled()
    talk('waiting'); fire('desk-card', { kind: 'calendar', state: 'ok', heading: 'Today', lines: ['x'], holdMs: 30_000 }); draw(); await run(10_000); expect(call).not.toHaveBeenCalled()
    await run(30_000); draw(); call.mockClear()
    answer.body = due(4); fire('desk-seen', { x: 0, who: null }); await run(10_000); expect(call).not.toHaveBeenCalled()
    fire('desk-who', { name: 'Robin' }); await run(5000); expect(call).toHaveBeenCalledTimes(1)
    answer.body = due(5); fire('desk-seen', { x: 0, who: false }); await run(115_000); expect(call).toHaveBeenCalledTimes(1)
    await run(10_000); expect(call).toHaveBeenCalledTimes(2)
  })
  it('403 stops the asking until the page loads again', async () => {
    bridge(); design = 'making'; answer = { status: 403, body: {} }; mount(); await run(60_000)
    expect(asked()).toBe(1)
  })
  it('a Hub error: asks again after 30 s', async () => {
    bridge(); design = 'making'; answer = { status: 502, body: {} }; mount(); await run(5000)
    expect(asked()).toBe(1)
    await run(25_000); expect(asked()).toBe(1)
    await run(10_000); expect(asked()).toBe(2)
  })
  it('the card stays through the listening of its talk, and a new talk closes it', () => {
    bridge(); mount()
    talk('listening', 'thinking'); fire('desk-card', ENG); talk('listening')
    expect(card()!.props.leaving).toBe(false)
    talk('speaking', 'listening', 'thinking', 'waiting')
    expect(card()!.props.leaving).toBe(false)
    expect(card()!.props.talking).toBe(false)
    talk('listening')
    expect(card()?.props.leaving ?? true).toBe(true)
  })
  it('a done card gives way to a due call for another job', async () => {
    bridge(); design = 'making'; mount(); talk('listening'); fire('desk-card', ENG); talk('speaking', 'waiting')
    card()!.props.onStatus('done'); answer.body = due(); await run(5000)
    expect(call).toHaveBeenCalledTimes(1)
    expect(card()?.props.leaving ?? true).toBe(true)
  })
})
