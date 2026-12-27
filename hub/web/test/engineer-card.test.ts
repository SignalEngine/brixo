import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import type { VNode } from 'preact'

// The viewer is the one piece with hooks that is tested here: its state and effect are played by hand.
const hooks = { states: [] as unknown[], at: 0, set: [] as unknown[][], effect: null as null | (() => unknown) }
vi.mock('preact/hooks', () => ({
  useState: (init: unknown) => { const i = hooks.at++; return [i in hooks.states ? hooks.states[i] : init, (v: unknown) => { (hooks.set[i] ??= []).push(v) }] },
  useRef: () => ({ current: {} }),
  useEffect: (fn: () => unknown) => { hooks.effect = fn },
}))

import { AnswersBody, COIN, CHECKING, FIRST_TIME, IDEA_ONLY, JobView, ListView, Loading, LOST, NEW_ONE, NO_AI, madeOn, PHOTO_HINT, SetupNote, TalkView, YOURS, type Actions } from '../src/cards/EngineerCard'
import { FAILED_3D, sizeText, Viewer3D } from '../src/cards/Viewer3D'
import { routeFor, type Ctx, type EngJob, type Ready, type Status } from '../src/engineerView'
import { CARD_FEATURE, cardsFor, tiles } from '../src/homeView'
import { landing } from '../src/landing'

type Node = any
const OPAQUE = ['SayBox', 'Viewer3D', 'BrixoFace', 'Sheet']
// Every element in the tree, with the card's own small components drawn out.
function all(v: Node, out: VNode<any>[] = []): VNode<any>[] {
  if (Array.isArray(v)) v.forEach((c) => all(c, out))
  else if (v && typeof v === 'object') {
    if (typeof v.type === 'function' && !OPAQUE.includes(v.type.name) && v.type.name !== 'k') all(v.type(v.props), out)
    else { out.push(v); all(v.props?.children, out) }
  }
  return out
}
const text = (v: Node): string => Array.isArray(v) ? v.map(text).join('') : typeof v === 'string' || typeof v === 'number' ? String(v)
  : v && typeof v === 'object' ? (typeof v.type === 'function' && !OPAQUE.includes(v.type.name) ? text(v.type(v.props)) : text(v.props?.children)) : ''
const named = (els: VNode<any>[], n: string) => els.filter((e) => typeof e.type === 'function' && (e.type as Function).name === n)
const button = (els: VNode<any>[], label: string) => els.find((e) => e.type === 'button' && (text(e.props.children).startsWith(label) || e.props['aria-label'] === label))
const links = (els: VNode<any>[]) => els.filter((e) => e.type === 'a').map((e) => [text(e.props.children), e.props.href])

const NOW = Date.parse('2026-12-24T12:00:00Z')
const READY: Ready = { ai: true, printEngineer: true, laptop: true, slicer: true, lock: true }
const CTX: Ctx = { alerts: true, now: NOW, app: 'browser' }
const job = (o: Partial<EngJob> = {}): EngJob => ({
  id: 7, at: '2026-12-24T11:00:00Z', updatedAt: '2026-12-24T11:58:00Z', title: 'Bud vase', words: 'a vase', status: 'question', resumeStatus: null, nextStep: null, say: 'Six ridges.',
  questions: [{ ask: 'What goes in it?', options: ['One stem', 'Flowers'] }], asking: 0, answers: [{ ask: 'How tall?', answer: '12 cm' }], files: [], problem: null, picture: null, pictures: 0, session: null,
  rev: 1, statusAt: '2026-12-24T11:58:00Z', talk: [], agreed: null, saved: false, savedAs: [], prev: false, ...o,
})
const actions = () => ({ open: vi.fn(), back: vi.fn(), talk: vi.fn(), run: vi.fn(async () => true), say: vi.fn(async () => true), talkSay: vi.fn(async () => true), start: vi.fn(async () => true), stop: vi.fn(), answers: vi.fn(), editing: vi.fn(), change: vi.fn() }) satisfies Actions
const view = (o: Partial<EngJob> = {}, p: Partial<Parameters<typeof JobView>[0]> = {}) => {
  const on = actions()
  const tree = JobView({ job: job(o), ready: READY, ctx: CTX, busy: false, stopAsk: null, changing: false, on, ...p })
  return { on, tree, els: all(tree), words: text(tree) }
}
const talk = (o: Partial<EngJob> = {}, pending: string | null = null) => {
  const on = actions()
  const tree = TalkView({ job: job(o), ready: READY, ctx: CTX, busy: false, pending, on })
  return { on, els: all(tree), words: text(tree) }
}
const list = (p: Partial<Parameters<typeof ListView>[0]> = {}) => {
  const on = actions()
  const tree = ListView({ jobs: [], ready: READY, busy: false, photo: null, pickPhoto: () => {}, dropPhoto: () => {}, stopAsk: null, on, ...p })
  return { on, els: all(tree), words: text(tree) }
}
const ALL: Status[] = ['thinking', 'question', 'picturing', 'choose', 'working', 'design', 'finishing', 'done', 'failed', 'stopped', 'laptop']

describe('old designs', () => {
  it('sit under their own heading, each with its picture and date', () => {
    const { els, words } = list({ jobs: [job({ id: 9, status: 'done', files: ['print-projects/plate-001.3mf'], picture: 'x' }), job({ id: 8, picture: 'x' }), job({ id: 7 })] })
    expect(words).toContain(YOURS); expect(words).toContain(madeOn(job().at))
    expect(els.filter((e) => e.type === 'img').map((e) => e.props.src.split('?')[0])).toEqual(['/api/part-jobs/9/file/look', '/api/part-jobs/8/file/idea'])
    expect(list().words).not.toContain(YOURS)
  })
})
describe('the job view', () => {
  it.each(ALL)('%s draws something to do or a wait, and a Back key', (status) => {
    const { els, on } = view({ status, resumeStatus: 'working' })
    const fresh = button(els, NEW_ONE)!
    fresh.props.onClick(); expect(on.back).toHaveBeenCalledOnce()
    const keys = els.filter((e) => e !== fresh && (e.type === 'button' && /key|eng-option/.test(e.props.class)) || (e.type === 'a' && /key/.test(e.props.class)))
    const wait = els.filter((e) => e.props.role === 'status')
    expect(keys.length + wait.length).toBeGreaterThan(0)
    expect(button(els, 'Back')).toBeTruthy()
  })
  it('the step bar is an ordered list that marks one step', () => {
    const { els } = view({ status: 'design' })
    expect(els.filter((e) => e.type === 'ol' && e.props.class === 'eng-steps')).toHaveLength(1)
    expect(els.filter((e) => e.type === 'li' && e.props['aria-current'] === 'step').map((e) => text(e.props.children))).toEqual(['Design'])
  })
  it('an option answers with one tap', () => {
    const { els, on } = view()
    button(els, 'One stem')!.props.onClick()
    expect(on.run).toHaveBeenCalledWith(7, 'answer', { text: 'One stem' })
  })
  it('the box answers, changes the picture, or changes the design', () => {
    expect((['question', 'choose', 'design', 'done'] as Status[]).map(routeFor)).toEqual(['answer', 'idea', 'change', 'change'])
    const box = (o: Partial<EngJob>, changing = false) => named(view(o, { changing }).els, 'SayBox')[0]?.props
    expect(box({ status: 'question' })).toMatchObject({ send: 'Send', hint: 'Or say it your way' })
    expect(box({ status: 'choose' })).toMatchObject({ send: 'Draw again', hint: 'Change the picture' })
    expect(box({ status: 'design' })).toMatchObject({ send: 'Design again', hint: 'Say what to change' })
    expect(box({ status: 'done' })).toBeUndefined()
    expect(box({ status: 'done' }, true)).toMatchObject({ send: 'Design again' })
    expect(box({ status: 'working' })).toBeUndefined()
  })
  it('choose with a picture: it says it is only an idea; the main key makes it; without the laptop the plan is a file', () => {
    const { els, words, on } = view({ status: 'choose', picture: 'idea.png', pictures: 1 }, { ready: { ...READY, laptop: false } })
    expect(words).toContain(IDEA_ONLY)
    const make = button(els, 'Yes, make it')!
    expect(make.props.class).toBe('key go')
    make.props.onClick()
    expect(on.run).toHaveBeenCalledWith(7, 'here')
    expect(links(els)).toEqual([['Save the plan as a text file', '/api/part-jobs/7/file/brief']])
  })
  it('design: the 3D view, and the go back key only with a last design, under the box', () => {
    const { els, on } = view({ status: 'design', prev: true })
    expect(named(els, 'Viewer3D')[0].props.url).toContain('/api/part-jobs/7/file/model')
    expect(named(els, 'Viewer3D')[0].props.spin).toBeUndefined() // only the desk card turns the model by itself
    const back = els.find((e) => e.props.class === 'textbtn')!
    back.props.onClick()
    expect(on.run).toHaveBeenCalledWith(7, 'keep')
    expect(els.indexOf(back)).toBeGreaterThan(els.indexOf(named(els, 'SayBox')[0]))
    expect(view({ status: 'design' }).els.some((e) => e.props.class === 'textbtn')).toBe(false)
  })
  it('done: one link per file, the checks chip, and Change it opens the box', () => {
    const { els, words, on } = view({ status: 'done', files: ['a.3mf', 'b.3mf'] })
    expect(links(els).map((l) => l[1])).toEqual(['/api/part-jobs/7/file/print?n=0', '/api/part-jobs/7/file/print?n=1'])
    expect(words).toContain('Checks passed')
    button(els, 'Change it')!.props.onClick()
    expect(on.change).toHaveBeenCalled()
  })
  it('an app too old to save gets the words, not a dead link', () => {
    const { els, words } = view({ status: 'done', files: ['a.3mf'] }, { ctx: { ...CTX, app: 'old' } })
    expect(links(els)).toEqual([])
    expect(words).toContain('too old to save files')
  })
  it('Stop asks once more in the same key', () => {
    const first = view({ status: 'working' })
    button(first.els, 'Stop')!.props.onClick()
    expect(first.on.stop).toHaveBeenCalledWith(7)
    expect(button(view({ status: 'working' }, { stopAsk: 7 }).els, 'Stop it?')).toBeTruthy()
  })
  it('talk and answers keys', () => {
    const { els, on } = view()
    button(els, 'Talk it through')!.props.onClick()
    button(els, 'Your answers (1)')!.props.onClick()
    expect(on.talk).toHaveBeenCalledWith(true)
    expect(on.answers).toHaveBeenCalledWith(true)
    expect(button(view({ status: 'working' }).els, 'Talk it through')).toBeUndefined()
    expect(button(view({ answers: [] }).els, 'Your answers (0)')!.props.disabled).toBe(true)
    expect(button(els, 'Your answers (1)')!.props.disabled).toBe(false)
  })
})

describe('talk it through', () => {
  it('Use this, and in design and done it says that it designs again', () => {
    for (const [status, label] of [['question', 'Use this'], ['choose', 'Use this'], ['design', 'Use this and design again'], ['done', 'Use this and design again']] as const) {
      const { els, on } = talk({ status, agreed: 'Make it taller.' })
      const key = els.find((e) => e.type === 'button' && e.props.class === 'key go')!
      expect(text(key.props.children)).toBe(label)
      key.props.onClick()
      expect(on.run).toHaveBeenCalledWith(7, 'use')
    }
    expect(talk().els.some((e) => e.props.class === 'key go')).toBe(false)
  })
  it('a message with no reply shows the lost line; Try again does not add it twice', () => {
    const { els, words, on } = talk({ talk: [{ who: 'you', text: 'thinner?' }] })
    expect(words).toContain(LOST)
    button(els, 'Try again')!.props.onClick()
    expect(on.talkSay).toHaveBeenCalledWith(expect.anything(), 'thinner?', false, true)
  })
  it('the picture is above the messages, so the newest words are by the box; Brixo\'s bubble has its own class, not the face\'s', () => {
    const { els } = talk({ status: 'choose', picture: 'idea.png', talk: [{ who: 'you', text: 'flat?' }, { who: 'brixo', text: 'Flat prints best.' }] })
    const at = (c: string) => els.findIndex((e) => e.props.class === c)
    expect(at('eng-art')).toBeGreaterThan(-1)
    expect(at('eng-art')).toBeLessThan(at('eng-bubble you'))
    expect(at('eng-bubble them')).toBeGreaterThan(at('eng-bubble you'))
  })
  it('a pending message is shown once, with Thinking', () => {
    for (const stored of [[], [{ who: 'you' as const, text: 'thinner?' }]]) {
      const { els, words } = talk({ talk: stored }, 'thinner?')
      expect(els.filter((e) => e.props.class === 'eng-bubble you')).toHaveLength(1)
      expect(words).toContain('Thinking…')
      expect(words).not.toContain(LOST)
    }
  })
  it('Back to steps', () => {
    const { els, on } = talk()
    button(els, 'Back to steps')!.props.onClick()
    expect(on.talk).toHaveBeenCalledWith(false)
  })
})

describe('the answers sheet', () => {
  const sheet = (status: Status, editing: number | null = null) => {
    const on = actions()
    return { on, els: all(AnswersBody({ job: job({ status }), save: 'Save', note: null, editing, busy: false, on })) }
  }
  it('lines can be tapped only where an edit is allowed', () => {
    for (const status of ALL) expect(sheet(status).els.some((e) => e.type === 'button')).toBe(['question', 'choose', 'design', 'done'].includes(status))
  })
  it('an edited line goes to its own route', async () => {
    const { els, on } = sheet('design', 0)
    expect(await named(els, 'SayBox')[0].props.onSend('15 cm')).toBe(true)
    expect(on.run).toHaveBeenCalledWith(7, 'answers/0', { text: '15 cm' })
    expect(on.answers).toHaveBeenCalledWith(false) // new work starts: the sheet must not cover it
    const q = sheet('question', 0)
    await named(q.els, 'SayBox')[0].props.onSend('15 cm')
    expect(q.on.editing).toHaveBeenCalledWith(null)
    expect(q.on.answers).not.toHaveBeenCalled()
  })
})

describe('the list', () => {
  it('first time says what happens; with jobs it does not; the coin line is beside the camera', () => {
    expect(list().words).toContain(FIRST_TIME)
    expect(list().words).toContain(COIN)
    expect(list({ jobs: [job()] }).words).not.toContain(FIRST_TIME)
  })
  it('a photo alone can be sent', () => {
    const { els, on } = list({ photo: 'abcd' })
    const box = named(els, 'SayBox')[0].props
    expect(box).toMatchObject({ hint: PHOTO_HINT, photo: true, send: 'Send' })
    box.onSend('')
    expect(on.start).toHaveBeenCalledWith('', 'abcd')
    expect(button(els, 'Remove photo')).toBeTruthy()
  })
  it('says what is missing', () => {
    expect(list({ ready: { ...READY, ai: false } }).words).toContain(NO_AI)
    expect(list({ ready: { ...READY, slicer: null } }).words).toContain(CHECKING)
    expect(list({ ready: { ...READY, slicer: false } }).words).toContain('OrcaSlicer and its helpers')
    expect(list({ ready: { ...READY, lock: false } }).words).toContain('safety lock')
    expect(list({ ready: READY }).words).not.toContain('safety lock')
    expect(list({ ready: { ...READY, slicer: false, lock: false } }).words).toContain('safety lock') // the same command adds both
    expect(list({ ready: { ...READY, printEngineer: false } }).words).toContain('The designer is missing')
    expect(list().els.some((e) => e.props.class === 'card eng-setup')).toBe(false)
  })
  it('a setup note is three numbered steps with the one command and no Copy key', () => {
    for (const kind of ['slicer', 'printEngineer'] as const) {
      const els = all(SetupNote({ kind }))
      expect(els.filter((e) => e.type === 'li')).toHaveLength(3)
      expect(els.filter((e) => e.type === 'code').map((e) => text(e.props.children))).toEqual(['hub install engineer'])
      const words = text(SetupNote({ kind }))
      expect(words).not.toContain('{url}')
      expect(words).toContain('close Brixo and open it again.')
      expect(els.some((e) => e.type === 'button')).toBe(false)
    }
  })
  it('a job row opens the job', () => {
    const { els, on } = list({ jobs: [job()] })
    els.find((e) => e.props.class === 'eng-open')!.props.onClick()
    expect(on.open).toHaveBeenCalledWith(7)
  })
  it('a failed first load offers Retry', () => {
    const retry = vi.fn()
    button(all(Loading({ failed: 'No.', retry })), 'Retry')!.props.onClick()
    expect(retry).toHaveBeenCalled()
    expect(all(Loading({ failed: '', retry })).some((e) => e.type === 'button')).toBe(false)
  })
})

describe('the 3D view', () => {
  const draw = () => { hooks.at = 0; hooks.set = []; return all(Viewer3D({ url: '/nothing.glb', picture: '/look.png', label: 'the vase' })) }
  it('a model that does not load is reported to the view', async () => {
    hooks.states = []
    draw()
    hooks.effect!()
    await vi.waitFor(() => expect(hooks.set[1]).toContain(true))
  })
  it('then the picture stands in, and says so', () => {
    hooks.states = [null, true, false]
    const els = draw()
    expect(els.find((e) => e.type === 'img')!.props.src).toBe('/look.png')
    expect(els.some((e) => e.type === 'canvas')).toBe(false)
    expect(text(els[0])).toContain(FAILED_3D)
  })
  it('has a labelled canvas and keys to reset and zoom', () => {
    hooks.states = []
    const els = draw()
    expect(els.find((e) => e.type === 'canvas')!.props).toMatchObject({ 'aria-label': 'the vase', tabIndex: 0 })
    for (const label of ['Reset view', 'Zoom in', 'Zoom out']) expect(button(els, label)).toBeTruthy()
  })
  it('gives the size in millimetres, width x depth x height', () => {
    expect(sizeText({ x: 0.06, y: 0.12, z: 0.05 })).toBe('60 × 50 × 120 mm')
  })
  it('three.js is not in the chunk the page loads first', async () => {
    const { build } = await import('vite')
    const made = await build({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', build: { write: false } })
    const chunks = [made].flat().flatMap((o) => 'output' in o ? o.output : []).filter((c) => c.type === 'chunk')
    const first = new Set(chunks.filter((c) => c.isEntry).map((c) => c.fileName))
    for (const name of first) for (const dep of chunks.find((c) => c.fileName === name)!.imports) first.add(dep)
    const code = (inFirst: boolean) => chunks.filter((c) => first.has(c.fileName) === inFirst).map((c) => c.code).join('')
    expect(first.size).toBeGreaterThan(0)
    expect(code(false)).toContain('WebGLRenderer') // positive control: the library is in the build at all
    expect(code(true)).not.toContain('WebGLRenderer')
  }, 120_000)
})

describe('with the engineer feature off', () => {
  it('there is no tile and no card', () => {
    const today = { water: null, night: null, logs: [], reminders: [], kcalToday: 0, tasks: [], blocks: [], cinema: null, spa: null } as any
    const ids = (features: string[]) => tiles(today, 'life', { now: NOW, features }).map((t) => t.id)
    expect(CARD_FEATURE.engineer).toBe('engineer')
    expect(cardsFor(['engineer'], ['health'])).toEqual([])
    expect(cardsFor(['engineer'], ['engineer'])).toEqual(['engineer'])
    expect(ids(['engineer'])).toContain('engineer')
    expect(ids([])).not.toContain('engineer')
  })
  it('the home page asks for no designs', () => {
    expect(readFileSync(new URL('../src/Home.tsx', import.meta.url), 'utf8')).toContain("on('engineer')) api.engList()")
  })
  it('a notice link opens its design', () => {
    expect(landing('?tile=engineer&job=12', ['engineer'])).toMatchObject({ tile: 'engineer', job: 12 })
    expect(landing('?tile=engineer&job=x', ['engineer'])).not.toHaveProperty('job')
  })
})
