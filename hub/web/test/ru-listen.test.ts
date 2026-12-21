import { describe, it, expect, vi, afterEach } from 'vitest'
import { segment, tryQueue } from '../src/ruMic'

const MS = 50
const q = (ms: number, level = 0.003) => Array<number>(ms / MS).fill(level)
const s = (ms: number) => q(ms, 0.2)

describe('segment', () => {
  it('silence only: no try', () => expect(segment(q(5000), MS).tries).toEqual([]))
  it('one 600 ms burst then silence: one try, ending after 700 ms of quiet', () => {
    expect(segment([...q(1000), ...s(600), ...q(2000)], MS).tries).toEqual([{ start: 1000, end: 2300 }])
  })
  it('5 bursts with 1 s gaps: 5 tries', () => {
    expect(segment([...q(500), ...Array.from({ length: 5 }, () => [...s(800), ...q(1000)]).flat()], MS).tries).toHaveLength(5)
  })
  it('8 s of continuous speech: one try, cut at 6 s', () => {
    const t = segment([...q(500), ...s(8000), ...q(1500)], MS).tries
    expect(t).toEqual([{ start: 500, end: 6500 }])
  })
  it('a 100 ms click: no try', () => expect(segment([...q(1000), ...s(100), ...q(1000)], MS).tries).toEqual([]))
  it('15 s with no try start: quiet, counted from the last start', () => {
    expect(segment(q(14950), MS).quiet).toBeNull()
    expect(segment(q(15000), MS).quiet).toBe(15000)
    expect(segment([...q(10000), ...s(600), ...q(20000)], MS).quiet).toBe(25150) // a start counts once 150 ms of sound has passed
  })
  it('speech from the first frame still gives a try', () => expect(segment([...s(800), ...q(1500)], MS).tries).toEqual([{ start: 0, end: 1500 }]))
  it('steady room noise raises the threshold to 3 times the floor', () => {
    expect(segment([...q(3000, 0.015), ...q(600, 0.04), ...q(2000, 0.015)], MS).tries).toEqual([])
  })
})

describe('tryQueue', () => {
  afterEach(() => vi.useRealTimers())
  const slow = (done: number[]) => async (n: number, live: () => boolean) => { await new Promise((r) => setTimeout(r, 2000)); if (live()) done.push(n) }
  it('2 s checks with 5 quick tries: 5 results in order, none dropped, one at a time', async () => {
    vi.useFakeTimers()
    const done: number[] = []; let active = 0, most = 0
    const run = slow(done)
    const k = tryQueue<number>(async (n, live) => { most = Math.max(most, ++active); await run(n, live); active-- })
    for (let n = 1; n <= 5; n++) { k.push(n); await vi.advanceTimersByTimeAsync(100) }
    await vi.advanceTimersByTimeAsync(10_000)
    expect(done).toEqual([1, 2, 3, 4, 5]); expect(most).toBe(1)
  })
  it('holds at most 5 waiting tries; clear drops the waiting and the running one, and a new try runs at once', async () => {
    vi.useFakeTimers()
    const done: number[] = []
    const k = tryQueue<number>(slow(done))
    for (let n = 1; n <= 8; n++) k.push(n)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(done).toEqual([1, 2, 3, 4, 5, 6])
    k.push(9); k.push(10); k.clear(); k.push(11)
    await vi.advanceTimersByTimeAsync(2000)
    expect(done).toEqual([1, 2, 3, 4, 5, 6, 11])
  })
})
