import { describe, it, expect, vi } from 'vitest'
import { queueOrderSave } from '../src/orderSave'

const gate = () => { let go!: () => void; const p = new Promise<void>((r) => { go = r }); return { p, go } }
const tick = () => new Promise((r) => setTimeout(r, 0))

describe('queueOrderSave', () => {
  it('two quick moves: the second request carries the final order and goes out after the first resolves', async () => {
    const g = gate(); const sent: number[][] = []
    const send = vi.fn((ids: number[]) => { sent.push(ids); return sent.length === 1 ? g.p : Promise.resolve() })
    queueOrderSave(send, [1, 2, 3], () => {})
    queueOrderSave(send, [2, 1, 3], () => {})
    queueOrderSave(send, [3, 2, 1], () => {})
    await tick()
    expect(sent).toEqual([[1, 2, 3]]) // second not sent while the first is in flight
    g.go(); await tick(); await tick()
    expect(sent).toEqual([[1, 2, 3], [3, 2, 1]]) // coalesced to the latest
  })
  it('a failed save reloads the confirmed order and drops the queued move', async () => {
    const g = gate(); const sent: number[][] = []; const onFail = vi.fn()
    const send = (ids: number[]) => { sent.push(ids); return g.p.then(() => { throw new Error('x') }) }
    queueOrderSave(send, [1, 2], onFail)
    queueOrderSave(send, [2, 1], onFail)
    g.go(); await tick(); await tick()
    expect(onFail).toHaveBeenCalledTimes(1)
    expect(sent).toEqual([[1, 2]])
    // and the queue is usable again
    const ok = vi.fn(() => Promise.resolve())
    queueOrderSave(ok, [5], () => {}); await tick()
    expect(ok).toHaveBeenCalledWith([5])
  })
})
