import { afterEach, describe, it, expect, vi } from 'vitest'
import { breakTask, pinTask } from '../src/focusActions'
import { nextUp } from '../src/screen'
import type { Task, Today } from '../src/types'

const mockFetch = (body: unknown, status = 200) => {
  const f = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))
  vi.stubGlobal('fetch', f)
  return f
}
afterEach(() => vi.unstubAllGlobals())
const t = (over: Partial<Task> = {}): Task => ({ id: 1, title: 'x', side: 'work', lane: 'client', status: 'open', estMinutes: null, firstStep: null, ...over })
const deps = () => ({ load: vi.fn(async () => {}), fail: vi.fn() })

describe('pin (the app side of the morning reply)', () => {
  it('POSTs /pin, then reloads', async () => {
    const f = mockFetch({ id: 1 })
    const d = deps()
    await pinTask(t(), d)
    expect(f).toHaveBeenCalledWith('/api/tasks/1/pin', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect(d.load).toHaveBeenCalledOnce()
    expect(d.fail).not.toHaveBeenCalled()
  })

  it('a pinned task POSTs /unpin', async () => {
    const f = mockFetch({ id: 1 })
    await pinTask(t({ pinned: true }), deps())
    expect((f.mock.calls as unknown[][])[0][0]).toBe('/api/tasks/1/unpin')
  })

  it('the 409 shows as the server\'s one-line message', async () => {
    mockFetch({ error: 'Already 3 pinned today — unpin one first' }, 409)
    const d = deps()
    await pinTask(t(), d)
    expect(d.fail).toHaveBeenCalledWith('Already 3 pinned today — unpin one first')
    expect(d.load).not.toHaveBeenCalled()
  })

  it('an unreadable failure falls back to a plain line', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    const d = deps()
    await pinTask(t(), d)
    expect(d.fail).toHaveBeenCalledWith('Could not pin that task')
  })
})

describe('break into steps', () => {
  it('calls the route and reloads', async () => {
    const f = mockFetch([{ id: 2 }, { id: 3 }, { id: 4 }], 201)
    const d = deps()
    await breakTask(t(), d)
    expect(f).toHaveBeenCalledWith('/api/tasks/1/breakdown', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect(d.load).toHaveBeenCalledOnce()
  })

  it('a 502 shows the server message inline and does not reload', async () => {
    mockFetch({ error: "Couldn't break that down right now." }, 502)
    const d = deps()
    await breakTask(t(), d)
    expect(d.fail).toHaveBeenCalledWith("Couldn't break that down right now.")
    expect(d.load).not.toHaveBeenCalled()
  })
})

describe('nextUp skips an off lane', () => {
  it('target 0 is never picked, no NaN ordering', () => {
    const today = { lanes: { client: 0, own: 0, life: 0 }, targets: { client: 0, own: 120 }, tasks: [t({ id: 1, title: 'c', lane: 'client' }), t({ id: 2, title: 'o', lane: 'own' })] } as unknown as Today
    expect(nextUp(today)).toMatchObject({ lane: 'own', task: { title: 'o' } })
  })
})

describe('nextUp prefers the pinned task in the lane', () => {
  const today = (tasks: Task[]) => ({ lanes: { client: 0, own: 0, life: 0 }, targets: { client: 240, own: 120 }, tasks }) as unknown as Today
  it('pinned beats list order; none pinned is unchanged', () => {
    expect(nextUp(today([t({ id: 1, title: 'first' }), t({ id: 2, title: 'pinned', pinned: true })])).task?.title).toBe('pinned')
    expect(nextUp(today([t({ id: 1, title: 'first' }), t({ id: 2, title: 'second' })])).task?.title).toBe('first')
  })
})
