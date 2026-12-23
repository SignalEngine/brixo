import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error plain .mjs script, no types
import { PRESETS, presetBlock, ratio, run } from '../scripts/contrast.mjs'

const hk = vi.hoisted(() => ({ slots: [] as unknown[], refs: [] as { current: unknown }[], idx: 0, ridx: 0, effects: [] as (() => unknown)[] }))
vi.mock('preact/hooks', () => ({
  useState: (init: unknown) => {
    const i = hk.idx++
    if (!(i in hk.slots)) hk.slots[i] = typeof init === 'function' ? (init as () => unknown)() : init
    return [hk.slots[i], (v: unknown) => { hk.slots[i] = typeof v === 'function' ? (v as (o: unknown) => unknown)(hk.slots[i]) : v }]
  },
  useRef: (init: unknown) => { const i = hk.ridx++; return (hk.refs[i] ??= { current: init }) },
  useEffect: (fn: () => unknown) => { hk.effects.push(fn) },
  useLayoutEffect: () => {},
}))
vi.mock('../src/api', () => ({
  api: { settings: vi.fn(), saveSettings: vi.fn(async () => ({})), moodLines: vi.fn(() => new Promise(() => {})) },
  ApiError: class extends Error { constructor(public path: string, public status: number, public detail: string | null) { super(path) } },
}))

import { api } from '../src/api'
import { applyAccent, applyBody, lockDeskBody, putLook, readAccent, readBody, syncLook } from '../src/look'
import { createSaver } from '../src/settings/saver'

const CSS = readFileSync(new URL('../src/desk/desk.css', import.meta.url), 'utf8')
const rule = (sel: string) => { const m = CSS.split('\n').find((l) => l.startsWith(sel + ' {') || l.startsWith(sel + '{')); if (!m) throw new Error(`no rule ${sel}`); return m }

describe('D1 players and alerts keep their own roles', () => {
  const rows = run() as { preset: string; body: string; name: string; min: number; ratio: number }[]
  it('every preset x body has all three role pairs and all three on the screen, and all pass', () => {
    for (const p of PRESETS) for (const b of ['black', 'white']) {
      const mine = rows.filter((r) => r.preset === p && r.body === b).map((r) => r.name)
      for (const n of ['p1 vs p2 (players)', 'alert vs p1 (alert beside the accent)', 'alert vs p2 (alert beside player two)', 'p1 on screen', 'p2 on screen', 'alert on screen']) expect(mine, `${p} ${b}`).toContain(n)
    }
    expect(rows.filter((r) => /^(p1|p2|alert)\b/.test(r.name) && r.ratio < r.min).map((r) => `${r.preset} ${r.body} ${r.name} ${r.ratio.toFixed(2)}`)).toEqual([])
  })
  it('negative control: the old collapse (player 2 = the accent) would fail', () => {
    for (const p of PRESETS) expect(ratio(presetBlock(p, 'black')['lcd-fg'], presetBlock(p, 'black')['lcd-fg'])).toBeLessThan(1.5)
  })
  it('white preset: player 2 uses the approved violet', () => {
    expect(presetBlock('white', 'black').p2).toBe('#9a5d9c')
  })
  it('C4: X cells take --p1, O cells --p2, so a board with both shows two colours', () => {
    expect(rule('.desk-c4-col')).toContain('color: var(--p1)')
    expect(rule(".desk-c4-cell[data-disc='o']")).toContain('color: var(--p2)')
    expect(rule('.desk-c4-line')).toContain('color: var(--p1)') // the win bar is the winner's colour (review r2 F2)
  })
  it('RPS, noughts and crosses and every warning cue use the fixed roles', () => {
    expect(rule('.desk-game-hand, .desk-game-fist')).toContain('var(--p1)')
    expect(rule('.desk-game-jarvis .desk-game-hand')).toContain('var(--p2)')
    expect(rule('.desk-ttt-cell')).toContain('color: var(--p1)')
    expect(rule(".desk-ttt-cell[data-mark='o']")).toContain('var(--p2)')
    expect(CSS).toMatch(/\.desk-(ttt|c4)-line\[data-who='jarvis'\]/) // Jarvis's win line is --p2
    for (const sel of ['.desk--countdown .desk-timer', '.desk-c4-timer[data-low]', '.desk-cd-clock[data-low]', '.desk-cook-chip[data-amber]', '.desk-cook-chip[data-amber] .desk-cook-chip-time', '.desk-cook-old', '.desk-cook-err', ".desk-cd[data-state='over'][data-exact] .desk-game-big", '.desk-cd[data-exact] .desk-cd-target', ".desk-cd[data-phase='done'][data-exact] .desk-cd-status", ".desk-edge[data-phase='wrong'] .desk-edge-star", '.desk-cd[data-bad] .desk-cd-status', '.desk-dots[data-wrong] .desk-dots-status']) expect(rule(sel), sel).toContain('var(--alert)')
    expect(CSS).toMatch(/@keyframes desk-cook-nudge \{ 50% \{ border-color: var\(--alert\); color: var\(--alert\); \} \}/)
  })
})

describe('D7 colour variables', () => {
  const TOK = readFileSync(new URL('../src/tokens.css', import.meta.url), 'utf8')
  it('--teal is defined on :root, so start dots and the menu line see it', () => {
    const i = TOK.indexOf('--teal: var(--bezel)')
    expect(i).toBeGreaterThan(TOK.indexOf(':root, [data-body] {'))
    expect(i).toBeLessThan(TOK.indexOf("[data-accent='teal'][data-body='black']"))
  })
  it('the face brightness no longer shares the colour name --dim', () => {
    expect(CSS).not.toMatch(/--dim: [.\d]+;/)
    expect(CSS).toContain('opacity: var(--face-dim)')
  })
  it('rank-up paints its colour in background-color', () => {
    const app = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8')
    expect(app).toMatch(/\.moment\.c \{ background-color: var\(--screen\);/)
  })
})

describe('D2 one writer for the look', () => {
  const store = new Map<string, string>()
  const root = { dataset: {} as Record<string, string>, style: {} as Record<string, string> }
  beforeEach(() => {
    store.clear(); root.dataset = {}; root.style = {}; vi.clearAllMocks()
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } })
    vi.stubGlobal('document', { documentElement: root, querySelector: () => null })
  })
  const flush = () => new Promise((r) => setTimeout(r, 0))
  it('saving another setting never sends accent or body', async () => {
    const s: any = { focus_min: '20', accent: 'teal', body: 'black' }
    const put = vi.fn(async () => s)
    const saver = createSaver({ loaded: s, put, get: async () => s, onView() {}, onSaved() {}, onLateFail() {} })
    saver.change('focus_min', '25'); await flush()
    expect((put.mock.calls[0] as unknown[])[0]).toEqual({ focus_min: '25' })
  })
  it('a late GET after a local change is ignored', async () => {
    let reply!: (v: { accent?: unknown; body?: unknown }) => void
    const p = syncLook(() => new Promise((r) => { reply = r }))
    applyAccent('blue'); applyBody('white')
    reply({ accent: 'teal', body: 'black' })
    await p
    expect(root.dataset.accent).toBe('blue'); expect(readBody()).toBe('white')
  })
  it('the seeding PUT is skipped when a local change came first', async () => {
    let reply!: (v: { accent?: unknown; body?: unknown }) => void
    const p = syncLook(() => new Promise((r) => { reply = r }))
    applyAccent('blue')
    reply({})
    await p; await flush()
    expect(api.saveSettings).not.toHaveBeenCalled()
  })
  it('unset on the server, nothing changed here: the local pair goes up once', async () => {
    await syncLook(async () => ({})); await flush()
    expect(api.saveSettings).toHaveBeenCalledTimes(1)
    expect(api.saveSettings).toHaveBeenCalledWith({ accent: 'teal', body: 'black' }, expect.anything())
  })
  it('a valid server look is applied; an unknown one is ignored; a failed GET keeps the local look and sends nothing', async () => {
    await syncLook(async () => ({ accent: 'pink', body: 'white' }))
    expect(root.dataset.accent).toBe('pink'); expect(readBody()).toBe('white')
    await syncLook(async () => ({ accent: 'orange', body: 'grey' }))
    expect(readAccent()).toBe('pink')
    await syncLook(async () => { throw new Error('down') }); await flush()
    expect(readAccent()).toBe('pink'); expect(api.saveSettings).not.toHaveBeenCalled()
  })
  it('rapid Blue then Purple: the last PUT is Purple, with both fields', async () => {
    const sent: unknown[] = []
    let release!: () => void
    vi.mocked(api.saveSettings).mockImplementation((async (b: unknown) => { sent.push(b); if (sent.length === 1) await new Promise<void>((r) => { release = r }) }) as never)
    applyAccent('blue'); const a = putLook()
    applyAccent('purple'); const b = putLook()
    await flush(); expect(sent).toHaveLength(1)
    release(); await Promise.all([a, b])
    expect(sent).toEqual([{ accent: 'blue', body: 'black' }, { accent: 'purple', body: 'black' }])
  })
  it('three quick changes while one PUT is out send only the latest pending pair', async () => {
    const sent: any[] = []
    let release!: () => void
    vi.mocked(api.saveSettings).mockImplementation((async (b: unknown) => { sent.push(b); if (sent.length === 1) await new Promise<void>((r) => { release = r }) }) as never)
    applyAccent('blue'); const a = putLook()
    applyAccent('red'); putLook(); applyAccent('lime'); const c = putLook()
    release(); await Promise.all([a, c])
    expect(sent.map((s) => s.accent)).toEqual(['blue', 'lime'])
  })
  it('a failed PUT keeps the local look and rejects once, with no retry', async () => {
    vi.mocked(api.saveSettings).mockRejectedValueOnce(new Error('x'))
    applyAccent('red')
    await expect(putLook()).rejects.toThrow('x')
    expect(readAccent()).toBe('red'); expect(api.saveSettings).toHaveBeenCalledTimes(1)
  })
  it('blocked storage: a pick still saves what the page shows, not the default (review r2 F3)', async () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } })
    applyAccent('blue'); applyBody('white')
    await putLook()
    expect(api.saveSettings).toHaveBeenLastCalledWith({ accent: 'blue', body: 'white' }, expect.anything())
  })
})

describe('D3 / D4 the dock', () => {
  const root = { dataset: {} as Record<string, string>, style: {} as Record<string, string> }
  beforeEach(() => {
    root.dataset = { body: 'white' }; root.style = { background: '#e8e7e2' }
    vi.stubGlobal('localStorage', { getItem: (k: string) => (k === 'hub.body' ? 'white' : null), setItem: () => {} })
    vi.stubGlobal('document', { documentElement: root, querySelector: () => null })
  })
  it('the root takes the black body on the desk and gives the saved body back', () => {
    const restore = lockDeskBody()
    expect(root.dataset.body).toBe('black'); expect(root.style.background).toBe(''); expect(root.style.colorScheme).toBe('dark')
    restore()
    expect(root.dataset.body).toBe('white')
  })
  it('a sibling panel (no data-body of its own) resolves the black-body --fg: the black block is what html matches', () => {
    const TOK = readFileSync(new URL('../src/tokens.css', import.meta.url), 'utf8')
    expect(TOK).toContain(":root, [data-body='black']")
  })
  it('desk entry reads the look (and the dock poll does too)', () => {
    const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8')
    expect(main).toMatch(/if \(desk\) \{ lockDeskBody\(\); void syncDeskLook\(\)/)
    expect(readFileSync(new URL('../src/desk/DeskScreen.tsx', import.meta.url), 'utf8')).toMatch(/60_000\) \{ lookAt = Date\.now\(\); void syncDeskLook\(\)/)
  })
})

describe('D5 storage guards', () => {
  it('readBody and readAccent fall back when localStorage throws', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('SecurityError') }, setItem: () => { throw new Error('SecurityError') } })
    vi.stubGlobal('document', { documentElement: { dataset: {}, style: {} }, querySelector: () => null })
    expect(readBody()).toBe('black'); expect(readAccent()).toBe('teal')
    expect(() => applyBody('white')).not.toThrow()
  })
})

describe('D6 the chat close timer is owned by its chat', () => {
  beforeEach(() => { hk.slots = []; hk.refs = []; hk.idx = 0; hk.ridx = 0; hk.effects = []; vi.useFakeTimers() })
  it('unmount before 300 ms: onClose is not called; while closing, the header face cannot open Talk', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }), addEventListener() {}, removeEventListener() {}, visualViewport: null })
    vi.stubGlobal('document', { documentElement: { dataset: {} }, querySelector: () => null })
    const { ChatScreen } = await import('../src/chat/ChatScreen')
    const el = () => ({ animate: () => ({}), getBoundingClientRect: () => ({ width: 10, height: 10, left: 0, top: 0 }), style: {} as Record<string, string> })
    const onClose = vi.fn(), onTalk = vi.fn()
    const draw = () => { hk.idx = 0; hk.ridx = 0; hk.effects = []; return (ChatScreen as any)({ onClose, onTalk, talking: false }) }
    draw(); hk.refs[0].current = el(); hk.refs[1].current = el(); hk.refs[2].current = el()
    const tree = draw()
    const find = (v: any, match: (node: any) => boolean): any => {
      if (Array.isArray(v)) {
        for (const child of v) {
          const result = find(child, match)
          if (result) return result
        }
      } else if (v && typeof v === 'object') {
        return match(v) ? v : find(v.props?.children, match)
      }
    }
    const closeBtn = find(tree, (v) => v.props?.class === 'textbtn' && v.props.onClick)
    const face = find(tree, (v) => v.props?.size === 'talk' && v.props.onTalk)
    closeBtn.props.onClick()
    face.props.onTalk(); expect(onTalk).not.toHaveBeenCalled()
    const cleanups = hk.effects.map((e) => { try { return e() } catch { return undefined } }).filter((c): c is () => void => typeof c === 'function')
    cleanups.forEach((c) => c())
    vi.advanceTimersByTime(400)
    expect(onClose).not.toHaveBeenCalled()
    vi.useRealTimers()
  })
})

describe('win lines take the winner colour (review r2 F2)', () => {
  const css = readFileSync(new URL('../src/desk/desk.css', import.meta.url), 'utf8')
  it.each(['ttt', 'c4'])('%s line: his = --p1, Jarvis = --p2, never --alert', (g) => {
    expect(css).toMatch(new RegExp(`\\.desk-${g}-line \\{[^}]*color: var\\(--p1\\)`))
    expect(css).toMatch(new RegExp(`\\.desk-${g}-line\\[data-who='jarvis'\\] \\{ color: var\\(--p2\\)`))
    expect(css).not.toMatch(new RegExp(`\\.desk-${g}-line \\{[^}]*--alert`))
  })
})

describe('face shading keeps a clear centre (Robin 18 Dec: grey face)', () => {
  const css = readFileSync(new URL('../src/desk/desk.css', import.meta.url), 'utf8')
  it('no gradient paints the same shade from its middle stop to its edge', () => {
    expect(css).not.toMatch(/var\(--shadow\) \d+%, var\(--shadow\)/)
    expect(css).toMatch(/at 50% 45%, transparent 55%/)
    expect(css).toMatch(/at 50% 50%, transparent 60%/)
  })
})
