import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VNode } from 'preact'

// Hooks played by hand: state in slots, effects run when their deps change, with their cleanups.
const hk = vi.hoisted(() => ({ slots: [] as any[], i: 0, pending: [] as { i: number; f: () => unknown; deps?: unknown[] }[] }))
vi.mock('preact/hooks', () => ({
  useState: (init: any) => { const i = hk.i++; if (!(i in hk.slots)) hk.slots[i] = typeof init === 'function' ? init() : init; return [hk.slots[i], (v: any) => { hk.slots[i] = typeof v === 'function' ? v(hk.slots[i]) : v }] },
  useRef: (init: any) => { const i = hk.i++; if (!(i in hk.slots)) hk.slots[i] = { current: init ?? null }; return hk.slots[i] },
  useEffect: (f: () => unknown, deps?: unknown[]) => { hk.pending.push({ i: hk.i++, f, deps }) },
}))
const api = vi.hoisted(() => ({ engJob: vi.fn() }))
vi.mock('../src/api', () => ({ api, ApiError: class extends Error { constructor(path: string, readonly status: number) { super(`${path} ${status}`) } } }))

import { ApiError } from '../src/api'
import { closeAfter, DeskEngineer, EngineerBody } from '../src/cards/DeskEngineer'
import { spin, TURN_MS } from '../src/cards/viewerScene'
import type { EngJob } from '../src/engineerView'

const job = (o: Partial<EngJob> = {}): EngJob => ({
  id: 7, at: '2026-12-24T11:00:00Z', updatedAt: '2026-12-24T11:58:00Z', statusAt: '2026-12-24T11:58:00Z', rev: 1, title: 'Zebra hook', words: 'a hook', status: 'question',
  resumeStatus: null, nextStep: null, say: 'A hook, 8 cm wide.', questions: [{ ask: 'How wide is the door?', options: [] }], asking: 0, answers: [], files: [], problem: null,
  picture: null, pictures: 0, session: null, talk: [], agreed: null, saved: false, savedAs: [], prev: false, ...o,
})
type N = any
const all = (v: N, out: VNode<any>[] = []): VNode<any>[] => {
  if (Array.isArray(v)) v.forEach((c) => all(c, out))
  else if (v && typeof v === 'object') { if (typeof v.type === 'function' && v.type.name !== 'Viewer3D') all(v.type(v.props), out); else { out.push(v); all(v.props?.children, out) } }
  return out
}
const text = (v: N): string => Array.isArray(v) ? v.map(text).join(' ') : typeof v === 'string' || typeof v === 'number' ? String(v)
  : v && typeof v === 'object' ? (typeof v.type === 'function' ? (v.type.name === 'Viewer3D' ? '' : text(v.type(v.props))) : text(v.props?.children)) : ''
const body = (o: Partial<EngJob> | null, more: Partial<Parameters<typeof EngineerBody>[0]> = {}) => {
  const tree = EngineerBody({ job: o === null ? null : job(o), error: null, fileName: null, canSave: true, saved: false, onSave: vi.fn(), ...more })
  return { words: text(tree), els: all(tree) }
}

describe('what the desk card shows', () => {
  it('question: the title, the say line, the question', () => {
    const { words } = body({})
    for (const w of ['Zebra hook', 'A hook, 8 cm wide.', 'How wide is the door?']) expect(words).toContain(w)
  })
  it('thinking and picturing: what he is doing, with the waiting dots', () => {
    for (const [status, line] of [['thinking', 'Thinking of a question…'], ['picturing', 'Drawing my idea…']] as const) {
      const { words, els } = body({ status })
      expect(words).toContain(line)
      expect(els.some((e) => e.props.class === 'desk-card-dots')).toBe(true)
    }
  })
  it('choose: the idea picture, or the agreed words when there is none', () => {
    expect(body({ status: 'choose', picture: 'idea.png' }).els.find((e) => e.type === 'img')!.props.src).toBe('/api/part-jobs/7/file/idea?r=1')
    const bare = body({ status: 'choose', agreed: 'A wide hook for a door.' })
    expect(bare.words).toContain('A wide hook for a door.')
    expect(bare.els.some((e) => e.type === 'img')).toBe(false)
  })
  it('design: the model, turning', () => {
    const v = body({ status: 'design', files: ['view.glb'] }).els.find((e) => (e.type as Function).name === 'Viewer3D')!
    expect(v.props.spin).toBe(true)
    expect(v.props.url).toContain('/api/part-jobs/7/file/model')
  })
  it('stuck: the reason and how to try again', () => {
    const { words } = body({ status: 'failed', problem: 'The check did not pass.' })
    for (const w of ['I got stuck', 'The check did not pass.', 'Say "Brixo, carry on" to try again.']) expect(words).toContain(w)
  })
  it('not the owner, and no Hub', () => {
    expect(body(null, { error: 403 }).words).toContain("Only the owner's phone can see this.")
    const gone = body(null, { error: 0 }).words
    expect(gone).toContain("Couldn't open Engineer")
    expect(gone).toContain('Check that your Hub is on.')
  })
  it('done: the turning model, one Save link to the print file and the file name', () => {
    const onSave = vi.fn()
    const { words, els } = body({ status: 'done', files: ['a.3mf'] }, { fileName: 'Zebra hook 7.3mf', onSave })
    const links = els.filter((e) => e.type === 'a')
    expect(links).toHaveLength(1)
    expect([text(links[0]), links[0].props.href]).toEqual(['Save print file', '/api/part-jobs/7/file/print?n=0'])
    for (const w of ['Print file ready', 'Zebra hook 7.3mf']) expect(words).toContain(w)
    expect(words).toContain('goes to Downloads: open it in your slicer app to print it.')
    expect(els.find((e) => (e.type as Function).name === 'Viewer3D')!.props.spin).toBe(true)
    links[0].props.onClick(); expect(onSave).toHaveBeenCalledTimes(1)
  })
  it('done, after the tap', () => {
    expect(body({ status: 'done', files: ['a.3mf'] }, { saved: true }).words).toContain('Saved in Downloads. Open it in your slicer app.')
  })
  it('done in an app that cannot save, or with more than one file: no button, the Engineer page', () => {
    for (const [files, canSave] of [[['a.3mf'], false], [['a.3mf', 'b.3mf'], true]] as const) {
      const { words, els } = body({ status: 'done', files: [...files] }, { canSave })
      expect(els.some((e) => e.type === 'a')).toBe(false)
      expect(words).toContain(`Open the Engineer page on your phone to save ${files.length > 1 ? 'them' : 'it'}.`)
    }
  })
  it('no buttons but Save', () => {
    for (const status of ['question', 'choose', 'design', 'failed', 'done'] as const) expect(body({ status }).els.some((e) => e.type === 'button')).toBe(false)
  })
})

describe('when the card closes itself', () => {
  it('at once while he works, only after the talk otherwise', () => {
    for (const s of ['working', 'finishing', 'stopped', 'laptop'] as const) expect(closeAfter(s, true)).toBe(0)
    for (const s of ['thinking', 'picturing'] as const) { expect(closeAfter(s, true)).toBeNull(); expect(closeAfter(s, false)).toBe(0) }
    for (const s of ['question', 'choose', 'design', 'failed', null] as const) { expect(closeAfter(s, true)).toBeNull(); expect(closeAfter(s, false)).toBe(30_000) }
    expect(closeAfter('done', false)).toBe(300_000)
  })
})

describe('the card on the face', () => {
  let cleanups = new Map<number, unknown>(), deps = new Map<number, unknown[] | undefined>()
  const onClose = vi.fn(), onStatus = vi.fn()
  let fetched: ReturnType<typeof vi.fn>
  const draw = (talking = true) => {
    hk.i = 0; hk.pending = []
    const tree = DeskEngineer({ job: 7, talking, onClose, onStatus }) as VNode<any>
    for (const e of hk.pending) {
      const old = deps.get(e.i)
      if (deps.has(e.i) && e.deps && old && e.deps.every((d, n) => Object.is(d, old[n]))) continue
      ;(cleanups.get(e.i) as (() => void) | undefined)?.()
      deps.set(e.i, e.deps); cleanups.set(e.i, e.f())
    }
    return tree
  }
  const unmount = () => { for (const c of cleanups.values()) (c as (() => void) | undefined)?.() }
  const tick = async (ms = 0) => { await vi.advanceTimersByTimeAsync(ms) }
  const posts = () => fetched.mock.calls.filter((c) => c[1]?.method === 'POST')
  beforeEach(() => {
    vi.useFakeTimers(); hk.slots = []; cleanups = new Map(); deps = new Map(); onClose.mockReset(); onStatus.mockReset(); api.engJob.mockReset()
    fetched = vi.fn(async () => ({ ok: true, headers: new Headers({ 'content-disposition': 'attachment; filename="Zebra hook 7.3mf"' }) }))
    vi.stubGlobal('fetch', fetched)
    vi.stubGlobal('window', { HubDesk: { canSave: () => true } })
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it('reads the job every 3 s and never says it was looked at', async () => {
    api.engJob.mockResolvedValue(job())
    draw(); await tick(6000)
    expect(api.engJob.mock.calls).toEqual([[7, false], [7, false], [7, false]])
    unmount(); await tick(6000)
    expect(api.engJob).toHaveBeenCalledTimes(3)
  })
  it('403: says so and stops asking', async () => {
    api.engJob.mockRejectedValue(new ApiError('x', 403, null))
    draw(); await tick(9000)
    expect(api.engJob).toHaveBeenCalledTimes(1)
    expect(text(draw())).toContain("Only the owner's phone can see this.")
    expect(onClose).not.toHaveBeenCalled()
  })
  it('404: closes', async () => {
    api.engJob.mockRejectedValue(new ApiError('x', 404, null))
    draw(); await tick(); draw(); await tick()
    expect(onClose).toHaveBeenCalled()
  })
  it('closes 30 s after the talk ends; a touch starts the 30 s again', async () => {
    api.engJob.mockResolvedValue(job())
    draw(true); await tick(60_000); draw(true)
    expect(onClose).not.toHaveBeenCalled()
    draw(false); await tick(20_000)
    const tree = draw(false) as VNode<any>
    tree.props.onPointerDown(); draw(false); await tick(20_000)
    expect(onClose).not.toHaveBeenCalled()
    await tick(10_000)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('tells the face the status', async () => {
    api.engJob.mockResolvedValue(job({ status: 'done', files: ['a.3mf'] }))
    draw(); await tick(); draw()
    expect(onStatus).toHaveBeenLastCalledWith('done')
  })
  it('a done card that closes without a tap on Save says so once', async () => {
    api.engJob.mockResolvedValue(job({ status: 'done', files: ['a.3mf'] }))
    draw(); await tick(); draw(); await tick()
    expect(text(draw())).toContain('Zebra hook 7.3mf')
    expect(posts()).toEqual([])
    unmount()
    expect(posts().map((c) => [c[0], c[1].body, c[1].headers['content-type']])).toEqual([['/api/part-jobs/7/unsaved', '{}', 'application/json']])
  })
  it('a tap on Save is reported, and then nothing when it closes', async () => {
    api.engJob.mockResolvedValue(job({ status: 'done', files: ['a.3mf'] }))
    draw(); await tick(); draw(); await tick()
    all(draw()).find((e) => e.type === 'a')!.props.onClick()
    draw(); unmount()
    expect(posts().map((c) => c[0])).toEqual(['/api/part-jobs/7/saved'])
  })
  it('a card that was not done reports nothing', async () => {
    api.engJob.mockResolvedValue(job())
    draw(); await tick(); draw(); unmount()
    expect(posts()).toEqual([])
  })
})

describe('the model turns on the desk', () => {
  let frames: ((t: number) => void)[], cancelled: boolean
  const play = (ms: number, hz = 60) => { for (let t = 0; t <= ms; t += 1000 / hz) frames.splice(0).forEach((f) => f(t)) }
  const env = (reduced: boolean, hidden = false) => {
    frames = []; cancelled = false
    vi.stubGlobal('window', { matchMedia: () => ({ matches: reduced }) })
    vi.stubGlobal('document', { hidden })
    vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => { if (!cancelled) frames.push(f); return 1 })
    vi.stubGlobal('cancelAnimationFrame', () => { cancelled = true; frames = [] })
  }
  afterEach(() => { vi.unstubAllGlobals() })
  it('one turn in 20 s, at most 30 draws a second', () => {
    for (const hz of [60, 144]) {
      env(false)
      const steps: number[] = []
      spin((r) => steps.push(r)); play(TURN_MS, hz)
      expect(steps.reduce((a, b) => a + b, 0)).toBeCloseTo(2 * Math.PI, 1)
      expect(steps.length).toBeLessThanOrEqual(30 * TURN_MS / 1000)
    }
  })
  it('stops for good', () => {
    env(false); let n = 0
    const stop = spin(() => { n++ }); play(1000); stop(); const was = n; play(1000)
    expect(n).toBe(was)
    expect(was).toBeGreaterThan(0)
  })
  it('does not turn a hidden page, and never starts with reduced motion', () => {
    let n = 0
    env(false, true); spin(() => { n++ }); play(1000)
    env(true); spin(() => { n++ }); expect(frames).toEqual([]); play(1000)
    expect(n).toBe(0)
  })
})
