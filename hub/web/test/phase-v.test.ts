import { afterEach, describe, it, expect, vi } from 'vitest'
import { importantTask } from '../src/focusActions'
import { importantTasks } from '../src/importantView'
import { emptyLive, foldDeepgram, liveText, spoken } from '../src/liveVoice'
import { receivedLabel } from '../src/mailView'
import { nextUp } from '../src/screen'
import type { Task, Today } from '../src/types'

const t = (over: Partial<Task> = {}): Task => ({ id: 1, title: 'x', side: 'work', lane: 'client', status: 'open', estMinutes: null, firstStep: null, ...over })
const today = (tasks: Task[], targets = { client: 240, own: 120 }, lanes = { client: 0, own: 0, life: 0, fun: 0 }) => ({ tasks, targets, lanes }) as unknown as Today

describe('nextUp with important tasks', () => {
  it('oldest important wins over lane balance and over a pinned task', () => {
    const tasks = [t({ id: 1, title: 'c', pinned: true }), t({ id: 5, title: 'late', lane: 'own', important: true }), t({ id: 3, title: 'early', lane: 'own', important: true })]
    expect(nextUp(today(tasks))).toMatchObject({ lane: 'own', task: { title: 'early' } })
  })
  it('never picks an important task from an off lane', () => {
    const tasks = [t({ id: 1, title: 'o', lane: 'own', important: true }), t({ id: 2, title: 'c' })]
    expect(nextUp(today(tasks, { client: 240, own: 0 }))).toMatchObject({ lane: 'client', task: { title: 'c' } })
  })
  it('a lane-less important task takes the lane furthest behind', () => {
    const tasks = [t({ id: 1, title: 'any', lane: null, important: true })]
    expect(nextUp(today(tasks, { client: 240, own: 120 }, { client: 100, own: 10, life: 0, fun: 0 }))).toMatchObject({ lane: 'own', task: { title: 'any' } })
  })
  it('without important tasks the old rule holds', () => {
    expect(nextUp(today([t({ id: 1, title: 'a' }), t({ id: 2, title: 'b', lane: 'own' })])).task?.title).toBe('a')
  })
})

describe('ImportantCard rows', () => {
  it('only open important tasks, oldest first; none = card hidden', () => {
    const rows = importantTasks([t({ id: 4, title: 'b', important: true }), t({ id: 2, title: 'plain' }), t({ id: 3, title: 'a', important: true }), t({ id: 9, title: 'gone', important: true, status: 'done' })])
    expect(rows.map((r) => r.title)).toEqual(['a', 'b'])
    expect(importantTasks([t({ id: 1 }), t({ id: 2, important: false })])).toEqual([])
  })
})

describe('Mark important menu action', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('PATCHes the flipped value, then reloads', async () => {
    const f = vi.fn(async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', f)
    const d = { load: vi.fn(async () => {}), fail: vi.fn() }
    await importantTask(t({ id: 7 }), d)
    await importantTask(t({ id: 7, important: true }), d)
    expect((f.mock.calls as unknown[][]).map((c) => [c[0], (c[1] as RequestInit).method, (c[1] as RequestInit).body])).toEqual([
      ['/api/tasks/7', 'PATCH', '{"important":true}'], ['/api/tasks/7', 'PATCH', '{"important":false}']])
    expect(d.load).toHaveBeenCalledTimes(2)
  })
})

describe('receivedLabel', () => {
  const now = Date.parse('2026-10-29T12:00:00Z')
  it('London HH:MM today, "Mon 14 Oct" otherwise', () => {
    expect(receivedLabel('2026-10-29T09:05:00Z', now)).toBe('09:05')
    expect(receivedLabel('2026-10-14T09:05:00Z', now)).toBe('Wed 14 Oct')
  })
})

const res = (transcript: string, o: { is_final?: boolean; speech_final?: boolean } = {}) =>
  JSON.stringify({ type: 'Results', is_final: false, speech_final: false, ...o, channel: { alternatives: [{ transcript }] } })

describe('foldDeepgram', () => {
  it('interim is replaced each message; finals append', () => {
    let s = emptyLive()
    s = foldDeepgram(s, res('hel'))
    s = foldDeepgram(s, res('hello wor'))
    expect(liveText(s)).toBe('hello wor')
    s = foldDeepgram(s, res('hello world', { is_final: true }))
    expect(s).toEqual({ finals: ['hello world'], interim: '' })
    s = foldDeepgram(s, res('and then'))
    expect(liveText(s)).toBe('hello world and then')
    s = foldDeepgram(s, res('and then more', { is_final: true, speech_final: true }))
    expect(s.finals).toEqual(['hello world', 'and then more'])
    expect(liveText(s, 'typed')).toBe('typed hello world and then more')
  })
  it('speech_final on a final does not double-add; empty finals add nothing', () => {
    let s = foldDeepgram(emptyLive(), res('once', { is_final: true, speech_final: true }))
    s = foldDeepgram(s, res('', { is_final: true, speech_final: true }))
    expect(s.finals).toEqual(['once'])
  })
  it('non-Results and garbage messages are ignored', () => {
    const s = foldDeepgram(emptyLive(), res('kept'))
    for (const m of [JSON.stringify({ type: 'Metadata' }), JSON.stringify({ type: 'UtteranceEnd' }), JSON.stringify({ type: 'SpeechStarted' }), 'not json', 'null']) {
      expect(foldDeepgram(s, m)).toEqual(s)
    }
  })
  it('an empty interim Results (silence) clears the interim line', () => {
    expect(foldDeepgram(foldDeepgram(emptyLive(), res('hm')), res(''))).toEqual(emptyLive())
  })
  it('spoken(): false until something was heard', () => {
    expect(spoken(emptyLive())).toBe(false)
    expect(spoken(foldDeepgram(emptyLive(), res('hi')))).toBe(true)
  })
})
