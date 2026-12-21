import { readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocketServer } from 'ws'
import { FLUX_FILE_URL, fluxFile } from '../src/micFlux.js'
import { CUES_MS, matchStops, readWav } from '../src/micGrade.js'

const pace = () => new Promise<void>((r) => setTimeout(r, 0))
const pcm = readWav(readFileSync('test/fixtures/mictest/three-stops.wav'))!.pcm
const servers: WebSocketServer[] = []
afterEach(() => { for (const s of servers.splice(0)) s.close() })

type Script = (send: (m: object) => void, bytes: number, prev: number) => void
// A fake Flux: counts bytes, lets the script react to each piece, closes on CloseStream.
async function fake(script: Script, o: { closeAt?: number } = {}) {
  const st = { bytes: 0, auth: undefined as string | undefined, url: '' }
  const wss = new WebSocketServer({ port: 0 }); servers.push(wss)
  wss.on('connection', (s, req) => {
    st.auth = req.headers.authorization; st.url = req.url ?? ''
    const send = (m: object) => s.send(JSON.stringify(m))
    s.on('message', (d, isBinary) => {
      if (!isBinary) { s.close(); return }
      const prev = st.bytes; st.bytes += (d as Buffer).length
      script(send, st.bytes, prev)
      if (o.closeAt && st.bytes >= o.closeAt) s.close()
    })
  })
  await new Promise((r) => wss.once('listening', r))
  return { st, url: `ws://127.0.0.1:${(wss.address() as AddressInfo).port}/x` }
}
const info = (event: string, transcript: string, end?: number) => ({ type: 'TurnInfo', event, transcript, ...(end === undefined ? {} : { audio_window_end: end }) })
// Says `lines` the first time the audio passes each second mark.
const at = (marks: [number, object][]): Script => (send, bytes, prev) => { for (const [s, m] of marks) if (prev < s * 32000 && bytes >= s * 32000) send(m) }
const run = async (script: Script, buf = pcm, extra = {}) => { const f = await fake(script); return { f, r: await fluxFile(buf, { key: 'k-secret', url: f.url, pace, settleMs: 200, ...extra }) } }

describe('fluxFile', () => {
  it('counts three stops on the fixture, with Flux time', async () => {
    const { f, r } = await run(at([[3.9, info('StartOfTurn', '')], [4.0, info('Update', 'stop', 4.1)], [8.4, info('StartOfTurn', '')], [8.5, info('Update', 'stop', 8.6)], [12.9, info('StartOfTurn', '')], [13.0, info('Update', 'stop', 13.1)]]))
    expect(r.stopsMs).toEqual([4100, 8600, 13100]); expect(r.timeSource).toBe('window')
    expect(matchStops(r.stopsMs, CUES_MS).heard).toBe(3)
    expect(f.st.bytes).toBe(pcm.length + 64000)
    expect(f.st.auth).toBe('Token k-secret')
    expect(f.st.url).toContain('x')
  })
  it('an error close after the upload is a Flux failure, not zero stops (review r1)', async () => {
    const wss = new WebSocketServer({ port: 0 }); servers.push(wss)
    wss.on('connection', (s) => s.on('message', (_d, isBinary) => { if (!isBinary) s.close(1011, 'boom') }))
    await new Promise((r) => wss.once('listening', r))
    await expect(fluxFile(pcm, { key: 'k', url: `ws://127.0.0.1:${(wss.address() as AddressInfo).port}/x`, pace, settleMs: 200 })).rejects.toThrow('flux')
  })
  it('a Flux Error message then a normal close is a failure (review r3)', async () => {
    const wss = new WebSocketServer({ port: 0 }); servers.push(wss)
    wss.on('connection', (s) => s.on('message', (_d, isBinary) => { if (!isBinary) { s.send(JSON.stringify({ type: 'Error', description: 'x' })); s.close(1000) } }))
    await new Promise((r) => wss.once('listening', r))
    await expect(fluxFile(pcm, { key: 'k', url: `ws://127.0.0.1:${(wss.address() as AddressInfo).port}/x`, pace, settleMs: 200 })).rejects.toThrow('flux')
  })
  it('the URL carries both key terms', () => { expect(FLUX_FILE_URL).toContain('keyterm=Jarvis'); expect(FLUX_FILE_URL).toContain('keyterm=stop') })
  const turn = (...t: [string, string][]): Script => { let i = 0; return (send, _b, prev) => { if (prev === 0) for (const [e, tr] of t) { send(info(e, tr, 1 + i++)) } } }
  it('stop, stop., EndOfTurn Stop. counts once', async () => { expect((await run(turn(['StartOfTurn', ''], ['Update', 'stop'], ['Update', 'stop.'], ['EndOfTurn', 'Stop.']))).r.stopsMs.length).toBe(1) })
  it('stop stop counts twice', async () => { expect((await run(turn(['StartOfTurn', ''], ['Update', 'stop stop']))).r.stopsMs.length).toBe(2) })
  it('stopped and nonstop are not stop', async () => { expect((await run(turn(['StartOfTurn', ''], ['Update', 'stopped nonstop']))).r.stopsMs.length).toBe(0) })
  it('stop, top, stop counts once', async () => { expect((await run(turn(['StartOfTurn', ''], ['Update', 'stop'], ['Update', 'top'], ['Update', 'stop']))).r.stopsMs.length).toBe(1) })
  it('a second turn counts again', async () => { expect((await run(turn(['StartOfTurn', ''], ['EndOfTurn', 'stop'], ['StartOfTurn', ''], ['EndOfTurn', 'stop']))).r.stopsMs.length).toBe(2) })
  it('other message types are ignored', async () => { expect((await run((send, _b, prev) => { if (prev === 0) { send({ type: 'Connected' }); send({ type: 'Other', transcript: 'stop' }) } })).r.stopsMs).toEqual([]) })
  it('no audio_window_end: falls back to audio sent so far', async () => {
    const { r } = await run(at([[4.0, info('Update', 'stop')]]))
    expect(r.timeSource).toBe('sent'); expect(r.stopsMs[0]).toBeGreaterThanOrEqual(4000); expect(r.stopsMs[0]).toBeLessThan(4400)
  })
  it('keeps the transcript, cut to 300 characters', async () => {
    const { r } = await run(turn(['StartOfTurn', ''], ['EndOfTurn', 'hello there'], ['StartOfTurn', ''], ['Update', 'x'.repeat(400)]))
    expect(r.transcript.startsWith('hello there x')).toBe(true); expect(r.transcript.length).toBe(300)
  })
  it('a server that closes early rejects "flux", with no key in the message', async () => {
    const f = await fake(() => {}, { closeAt: 10000 })
    const e = await fluxFile(pcm, { key: 'k-secret', url: f.url, pace, settleMs: 200 }).catch((x: Error) => x)
    expect((e as Error).message).toBe('flux')
  })
  it('an unreachable server rejects "flux"', async () => {
    await expect(fluxFile(pcm, { key: 'k', url: 'ws://127.0.0.1:1/', pace })).rejects.toThrow('flux')
  })
  it('the file call uses the same Flux URL as live talk', () => { expect(readFileSync('src/conversation.ts', 'utf8')).toContain(FLUX_FILE_URL) })
})
