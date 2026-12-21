import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTalkClient } from '../src/talk/talkClient'
import type { TalkMsg } from '../src/talk/talkView'

// The talk page has no mouth: Hub's 'visemes' messages (for the desk robot) must pass through it without a trace.
afterEach(() => vi.unstubAllGlobals())

describe('talkClient: a visemes message', () => {
  it('reaches nobody, sends nothing and throws nothing; the next message still works', async () => {
    const node = () => ({ port: { postMessage: vi.fn(), onmessage: null }, connect: vi.fn(), gain: { value: 1 }, threshold: { value: 0 }, ratio: { value: 0 } })
    class Ctx { audioWorklet = { addModule: async () => {} }; destination = {}; createGain = node; createDynamicsCompressor = node; createMediaStreamSource = node; resume = async () => {}; close = async () => {} }
    const socks: { onopen?: () => void; onmessage?: (m: { data: unknown }) => void; send: ReturnType<typeof vi.fn>; readyState: number; close(): void }[] = []
    class Sock { readyState = 1; send = vi.fn(); close() {}; onopen?: () => void; onmessage?: (m: { data: unknown }) => void; constructor() { socks.push(this); queueMicrotask(() => this.onopen?.()) } }
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [], getAudioTracks: () => [] }), enumerateDevices: async () => [] } })
    vi.stubGlobal('AudioContext', Ctx); vi.stubGlobal('AudioWorkletNode', function () { return node() })
    vi.stubGlobal('WebSocket', Sock); vi.stubGlobal('location', { protocol: 'https:', host: 'hub' })
    vi.stubGlobal('document', { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' })
    const got: TalkMsg[] = []
    const c = createTalkClient({ onMessage: (m) => got.push(m), onLevel() {} })
    await c.start()
    expect(got).toEqual([{ type: 'ready' }])
    const sock = socks[0], sent = sock.send.mock.calls.length
    expect(() => sock.onmessage!({ data: JSON.stringify({ type: 'visemes', turn: 1, list: [[0, 'mbp'], [80, 'ai']] }) })).not.toThrow()
    expect(got).toEqual([{ type: 'ready' }])
    expect(sock.send.mock.calls.length).toBe(sent)
    sock.onmessage!({ data: JSON.stringify({ type: 'clause', turn: 1, text: 'Mum.' }) })
    expect(got.at(-1)).toEqual({ type: 'clause', turn: 1, text: 'Mum.' })
  })
})
