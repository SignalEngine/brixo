// The real RussianCard container on a tiny hook runtime (no DOM library here), with a fake mic, recorder, audio and API.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { VNode } from 'preact'

const rt = vi.hoisted(() => ({ slots: [] as any[], i: 0, effects: [] as (() => void)[], dirty: false }))
vi.mock('preact/hooks', () => {
  const useRef = (v: unknown) => (rt.slots[rt.i++] ??= { current: v })
  const useState = (v: any) => {
    const k = rt.i++
    const s = (rt.slots[k] ??= { v: typeof v === 'function' ? v() : v })
    return [s.v, (n: any) => { const next = typeof n === 'function' ? n(s.v) : n; if (next !== s.v) { s.v = next; rt.dirty = true } }]
  }
  const useEffect = (fn: () => void | (() => void), deps?: unknown[]) => {
    const s = (rt.slots[rt.i++] ??= {})
    if (!deps || !s.deps || deps.some((d, j) => d !== s.deps[j])) { s.deps = deps; rt.effects.push(() => { s.clean?.(); s.clean = fn() }) }
  }
  return { useRef, useState, useEffect }
})
const api = vi.hoisted(() => ({ russian: vi.fn(), russianCards: vi.fn(), russianChat: vi.fn(), russianCheck: vi.fn(), russianReview: vi.fn(), russianIntro: vi.fn(), russianPractice: vi.fn(), russianLater: vi.fn(), russianNudge: vi.fn(), russianStory: vi.fn(), russianPicture: vi.fn(), russianHide: vi.fn() }))
vi.mock('../src/api', () => ({ api, ApiError: class extends Error { status = 0 } }))
const sfx = vi.hoisted(() => vi.fn())
vi.mock('../src/game/sfx', () => ({ play: sfx }))

let level = 0, tracks: { readyState: string; onended: null; stop(): void }[] = [], audios: { paused: boolean }[] = [], contexts: string[] = [], blocked = false, micCalls = 0, clips = 0
let doc: { visibilityState: string; hide(): void }
function stubBrowser() {
  level = 0; tracks = []; audios = []; contexts = []; blocked = false; micCalls = 0; clips = 0
  const on: (() => void)[] = []
  doc = { visibilityState: 'visible', hide() { this.visibilityState = 'hidden'; on.forEach((f) => f()) } }
  vi.stubGlobal('document', Object.assign(doc, { addEventListener: (_: string, f: () => void) => on.push(f), removeEventListener: () => {}, querySelector: () => null }))
  vi.stubGlobal('window', { setInterval: (f: () => void, ms: number) => setInterval(f, ms), setTimeout: (f: () => void, ms: number) => setTimeout(f, ms), addEventListener: () => {}, removeEventListener: () => {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } }
  vi.stubGlobal('localStorage', mem()); vi.stubGlobal('sessionStorage', mem())
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => { micCalls++; if (blocked) throw new Error('denied'); const t = { readyState: 'live', onended: null, stop() { this.readyState = 'ended' } }; tracks.push(t); return { getTracks: () => [t] } } } })
  vi.stubGlobal('MediaRecorder', class { static isTypeSupported = () => true; state = 'inactive'; ondataavailable: any; onstop: any; onerror: any; start() { this.state = 'recording' } stop() { this.state = 'inactive'; this.ondataavailable?.({ data: 'x' }); clips++; this.onstop?.() } })
  vi.stubGlobal('AudioContext', class { state = 'running'; resume = async () => {}; close = async () => { this.state = 'closed'; contexts.push('closed') }; createAnalyser() { return { fftSize: 0, getFloatTimeDomainData: (b: Float32Array) => b.fill(level) } } createMediaStreamSource() { return { connect() {} } } })
  vi.stubGlobal('Audio', class { paused = true; playbackRate = 1; preservesPitch = true; constructor() { audios.push(this) } play = async () => { this.paused = false }; pause() { this.paused = true } })
  vi.stubGlobal('FileReader', class { result = ''; onload: any; onerror: any; readAsDataURL() { this.result = 'data:a;base64,QUJD'; queueMicrotask(() => this.onload()) } })
}

type Node = any
const expand = (v: Node): Node => Array.isArray(v) ? v.map(expand) : v && typeof v === 'object' ? (typeof v.type === 'function' ? expand(v.type(v.props)) : { ...v, props: { ...v.props, children: expand(v.props?.children) } }) : v
const text = (v: Node): string => Array.isArray(v) ? v.map(text).join('') : typeof v === 'string' || typeof v === 'number' ? String(v) : v && typeof v === 'object' ? text(v.props?.children) : ''
const buttons = (v: Node, out: VNode<any>[] = []) => { if (Array.isArray(v)) v.forEach((c) => buttons(c, out)); else if (v && typeof v === 'object') { if (v.type === 'button') out.push(v); buttons(v.props?.children, out) } return out }

const W = (state: 'ok' | 'miss', t = 'дела́') => ({ text: t, state, sounds: 'delA' })
const card = (id: number) => ({ id, kind: 'phrase', en: 'How are you?', ru: 'дела́', sounds: 'delA', note: null, audio: true, mem: null, memBusy: null })
const state = (id: number, mode = 'test') => ({ deck: 300, gate: true, progress: { due: 3, newLeft: 0, streak: 1, recall: null, doneToday: 0 }, credit: 'c', next: { mode, card: card(id) }, practice: { count: 0, card: null, recent: false }, nudge: 'on' })

let tree: Node
async function mount() {
  vi.resetModules()
  rt.slots = []; rt.effects = []; rt.dirty = false
  const { RUSSIAN, setPageLang } = await import('../src/learnView')
  setPageLang(RUSSIAN)
  const { RussianCard, RussianView } = await import('../src/cards/RussianCard')
  const render = () => {
    do {
      rt.dirty = false; rt.i = 0
      const root = RussianCard() as VNode<any>
      tree = expand(RussianView((root.props.children as VNode<any>).props as any))
      rt.effects.splice(0).forEach((f) => f())
    } while (rt.dirty)
  }
  render()
  rerender = render
  await run(0)
}
let rerender = () => {}
/** Time passes in small steps, with a render after each, like a live page. */
async function run(ms: number) { for (let t = 0; ; t += 50) { await vi.advanceTimersByTimeAsync(t < ms ? 50 : 0); if (rt.dirty) rerender(); if (t >= ms) break } }
const keys = () => buttons(tree).map((b) => text(b.props.children))
const tap = async (label: string) => { const b = buttons(tree).find((x) => text(x.props.children) === label); if (!b) throw new Error('no key ' + label + ' in ' + keys().join(' | ')); b.props.onClick(); await run(0) }
const say = async (gap = 1000) => { level = 0.2; await run(800); level = 0; await run(gap) }
const seen = () => text(tree)
const released = () => tracks.every((t) => t.readyState === 'ended') && contexts.length === tracks.length
const answers = (...list: ('ok' | 'miss')[]) => { let i = 0; api.russianCheck.mockImplementation(async () => ({ heard: 'h' + i, words: [W(list[i++] ?? 'ok')] })) }

beforeEach(() => {
  vi.useFakeTimers(); stubBrowser()
  Object.values(api).forEach((f) => f.mockReset()); sfx.mockReset()
  api.russian.mockResolvedValue(state(7)); api.russianCards.mockResolvedValue([]); api.russianChat.mockResolvedValue({ scripts: [] })
  for (const f of [api.russianReview, api.russianIntro, api.russianLater, api.russianPractice]) f.mockResolvedValue(state(8))
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('hands-free card', () => {
  it('ONE tap, five tries: five checks, five dots, the card moves on, the mic is released', async () => {
    answers()
    await mount(); await tap('Say it in Russian')
    expect(keys()).toContain('Listening… tap to stop')
    for (let n = 1; n <= 4; n++) { await say(); expect(seen()).toContain(n + ' of 5 in a row'); expect(tracks[0].readyState).toBe('live') }
    await say()
    expect(seen()).toContain('5 of 5 in a row'); expect(released()).toBe(true) // released at the fifth dot, before the card moves
    await run(600)
    expect(api.russianCheck).toHaveBeenCalledTimes(5)
    expect(api.russianReview.mock.calls).toEqual([[7, 'good', 'h0', true]])
    expect(micCalls).toBe(1); expect(released()).toBe(true); expect(seen()).toContain('0 of 5 in a row')
    expect(sfx.mock.calls.map((c) => c[0])).toEqual(['ru-right', 'ru-right', 'ru-right', 'ru-right', 'ru-row']) // game sounds: a dot each, the fifth is the row sound
  })
  it('slow checks: quick tries queue and all count, with Checking… beside the dots', async () => {
    let i = 0, active = 0, most = 0
    api.russianCheck.mockImplementation(async () => { most = Math.max(most, ++active); await new Promise((r) => setTimeout(r, 2000)); active--; i++; return { heard: 'h', words: [W('ok')] } })
    await mount(); await tap('Say it in Russian')
    for (let n = 0; n < 5; n++) await say(800)
    expect(seen()).toContain('Checking…')
    await run(12_000)
    expect(api.russianCheck).toHaveBeenCalledTimes(5); expect(most).toBe(1); expect(api.russianReview).toHaveBeenCalledTimes(1); expect(released()).toBe(true)
  })
  it('a miss keeps the dots, adds none, and holds 1.5 s before the next queued right try fills one', async () => {
    let i = 0
    // The miss is slow and the check after it is fast, so only the hold keeps the next dot back.
    api.russianCheck.mockImplementation(async () => { const n = i++; await new Promise((r) => setTimeout(r, n === 1 ? 4000 : 100)); return { heard: 'h', words: [W(n === 1 ? 'miss' : 'ok')] } })
    await mount(); await tap('Say it in Russian'); await say(); await say(); await say()
    for (let t = 0; t < 200 && !seen().includes('No dot.'); t++) await run(50)
    expect(seen()).toContain('No dot. Say “дела́” again.'); expect(seen()).toContain('1 of 5 in a row')
    await run(1400); expect(seen()).toContain('No dot.'); expect(seen()).toContain('1 of 5 in a row')
    await run(400); expect(seen()).toContain('2 of 5 in a row')
    expect(sfx.mock.calls.map((c) => c[0])).toEqual(['ru-right', 'ru-miss', 'ru-right'])
  })
  it('15 s of quiet stops and releases; dots stay; a new tap goes on from them', async () => {
    answers()
    await mount(); await tap('Say it in Russian'); await say(); await say()
    await run(15_000)
    expect(seen()).toContain('Stopped listening. Tap the mic to go on.'); expect(seen()).toContain('2 of 5 in a row'); expect(released()).toBe(true); expect(keys()).toContain('Again')
    await tap('Again'); await say(); expect(seen()).toContain('3 of 5 in a row')
  })
  it('an empty clip says so and keeps the dots', async () => {
    let i = 0
    api.russianCheck.mockImplementation(async () => ({ heard: '', words: i++ === 1 ? [] : [W('ok')] }))
    await mount(); await tap('Say it in Russian'); await say(); await say()
    expect(seen()).toContain("Didn't catch that. Say it again."); expect(seen()).toContain('1 of 5 in a row'); expect(keys()).toContain('Listening… tap to stop')
  })
  it.each([
    ['the mic key', async () => tap('Listening… tap to stop')],
    ['Too hard', async () => tap('Too hard')],
    ['Show answer', async () => tap('Show answer')],
    ['the page going hidden', async () => { doc.hide(); await run(0) }],
    ['leaving the card (unmount)', async () => { rt.slots.forEach((s) => s?.clean?.()); await run(0) }],
  ])('%s stops listening and releases the mic', async (_, act) => {
    await mount(); await tap('Say it in Russian'); expect(tracks[0].readyState).toBe('live')
    await act()
    expect(released()).toBe(true)
    await say(); expect(api.russianCheck).not.toHaveBeenCalled()
  })
  it('a failed check stops the session with today\'s line and drops the queue', async () => {
    api.russianCheck.mockImplementation(async () => { await new Promise((r) => setTimeout(r, 3000)); throw new Error('502') })
    await mount(); await tap('Say it in Russian'); await say(); await say(); await run(8000)
    expect(seen()).toContain("Couldn't check that. Try again."); expect(released()).toBe(true); expect(api.russianCheck).toHaveBeenCalledTimes(1)
    expect(seen()).not.toContain('Checking…') // review-gate P3: the catch path clears it
  })
  it('a late result for a card he left is dropped', async () => {
    api.russianCheck.mockImplementation(async () => { await new Promise((r) => setTimeout(r, 3000)); return { heard: 'h', words: [W('ok')] } })
    await mount(); await tap('Say it in Russian'); await say(); await tap('Too hard'); await run(5000)
    expect(seen()).toContain('0 of 5 in a row'); expect(api.russianReview).not.toHaveBeenCalled()
  })
  it('tapping the mic while the card audio plays stops it first', async () => {
    await mount(); await tap('Show answer'); expect(audios.at(-1)!.paused).toBe(false); expect(micCalls).toBe(0)
    await tap('Say it in Russian'); expect(audios.every((a) => a.paused)).toBe(true); expect(keys()).toContain('Listening… tap to stop')
  })
  it('no card audio plays into the open mic; a Play tap stops listening first', async () => {
    answers('ok', 'ok'); await mount(); await tap('Say it in Russian'); await say(); await run(1000)
    expect(seen()).toContain('1 of 5 in a row'); expect(audios).toHaveLength(0) // review-gate P2: the auto-play after a right try is skipped while listening
    await tap('Play slowly'); expect(audios).toHaveLength(1); expect(released()).toBe(true); expect(keys()).not.toContain('Listening… tap to stop')
  })
  it('Show answer then Next card: one review, grade again', async () => {
    await mount(); await tap('Show answer'); expect(api.russianReview).not.toHaveBeenCalled(); await tap('Next card')
    expect(api.russianReview.mock.calls).toEqual([[7, 'again', undefined, false]])
  })
  it('Show answer then 5 right in the drill: the card moves on, still one review, grade again', async () => {
    answers()
    await mount(); await tap('Show answer'); await tap('Say it in Russian')
    for (let n = 0; n < 5; n++) await say()
    await run(600)
    expect(api.russianReview.mock.calls).toEqual([[7, 'again', undefined, true]]); expect(released()).toBe(true)
  })
  it('after Show answer, It heard me wrong turns that miss into a dot and the grade stays again', async () => {
    answers('ok', 'ok', 'miss')
    await mount(); await tap('Show answer'); await tap('Say it in Russian'); await say(); await say(); await say()
    expect(seen()).toContain('2 of 5 in a row'); await tap('It heard me wrong')
    expect(seen()).toContain('3 of 5 in a row'); expect(keys()).not.toContain('It heard me wrong'); expect(keys()).toContain('Listening… tap to stop')
    await tap('Next card'); expect(api.russianReview.mock.calls).toEqual([[7, 'again', undefined, false]])
  })
  it('a blocked mic after Show answer says to tap Missed or Got it, and Got it passes the card', async () => {
    blocked = true
    await mount(); await tap('Show answer'); await tap('Say it in Russian')
    expect(seen()).toContain('For now, tap Missed or Got it.'); await tap('Got it'); expect(api.russianReview.mock.calls).toEqual([[7, 'good']])
  })
  it('at the daily limit the answer side self-grades (Missed / Got it) and shows the limit line', async () => {
    localStorage.setItem('ru-drill-' + new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' }), '[1,2,3,4,5,6,7001,8001,9001,10001]')
    await mount(); await tap('Show answer')
    expect(seen()).toContain('Mic drill done for today (10 cards).'); expect(buttons(tree).find((b) => text(b.props.children) === 'Got it')!.props.class).toBe('key go')
  })
  it('without AudioContext the mic is tap on, tap off as before', async () => {
    vi.stubGlobal('AudioContext', undefined); answers()
    await mount(); await tap('Say it in Russian'); expect(keys()).toContain('Stop · 6 s'); expect(seen()).not.toContain('Tap once')
    await tap('Stop · 6 s'); expect(api.russianCheck).toHaveBeenCalledTimes(1); expect(keys()).toContain('Say it again'); expect(tracks[0].readyState).toBe('ended')
  })
})
describe('chat practice key', () => {
  const CHAT = 'Chat practice · about 1 min', EXTRA = 'Extra: a quick chat?'
  const one = { scripts: [{ name: 'a', lines: [] }] }
  const finished = { ...state(7), next: null }
  it('no playable script: no key and no Extra line, on a card or on the Done screen', async () => {
    await mount(); expect(keys()).not.toContain(CHAT)
    api.russian.mockResolvedValue(finished)
    await mount(); expect(seen()).toContain('Done for today.'); expect(keys()).not.toContain(CHAT); expect(seen()).not.toContain(EXTRA)
  })
  it('on a card: the key without the Extra line', async () => {
    api.russianChat.mockResolvedValue(one)
    await mount(); expect(keys()).toContain(CHAT); expect(seen()).not.toContain(EXTRA)
  })
  it('on Done for today: the Extra line and the same key', async () => {
    api.russian.mockResolvedValue(finished); api.russianChat.mockResolvedValue(one)
    await mount(); expect(seen()).toContain('Done for today.'); expect(seen()).toContain(EXTRA); expect(keys()).toContain(CHAT)
  })
  it('while the cards are loading: no Extra line', async () => {
    api.russian.mockReturnValue(new Promise(() => {})); api.russianChat.mockResolvedValue(one)
    await mount(); expect(seen()).toContain('Loading your cards'); expect(seen()).not.toContain(EXTRA)
  })
  it('on another end screen (Practice done.): the key without the Extra line', async () => {
    api.russianChat.mockResolvedValue(one)
    api.russian.mockResolvedValue({ ...finished, practice: { count: 1, card: card(9), recent: true } })
    api.russianPractice.mockResolvedValue({ ...finished, practice: { count: 1, card: card(9), recent: true } })
    answers(); await mount(); await tap('Practise 1 cards (about 2 min)'); await tap('Say it in Russian'); await say()
    await tap('Next card'); await run(1000)
    expect(seen()).toContain('Practice done.'); expect(seen()).not.toContain(EXTRA); expect(keys()).toContain(CHAT)
  })
})

describe('New picture', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
  it('a new tap clears the earlier "did not save" notice', async () => {
    vi.useFakeTimers(); stubBrowser()
    const NOTICE = "That didn't save. Tap again."
    const s = state(7, 'intro')
    const withMem = { ...s, next: { mode: 'intro', card: { ...card(7), mem: { keyword: 'k', story: 'A KAY.', pic: null, capped: false, canRepicture: true } } } }
    api.russian.mockReset().mockResolvedValue(withMem); api.russianCards.mockReset().mockResolvedValue([]); api.russianChat.mockReset().mockResolvedValue({ scripts: [] })
    api.russianPicture.mockReset().mockRejectedValueOnce(new Error('down')).mockReturnValue(new Promise(() => {})) // the second tap never answers: only the tap itself can clear it
    await mount()
    await tap('New picture'); await run(100); expect(seen()).toContain(NOTICE)
    await tap('New picture'); await run(100); expect(seen()).not.toContain(NOTICE)
    expect(api.russianPicture).toHaveBeenCalledTimes(2)
  })
})
