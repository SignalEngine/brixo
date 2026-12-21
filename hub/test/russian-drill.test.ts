import { afterEach, describe, expect, it } from 'vitest'
import { WebSocketServer } from 'ws'
import { gameAsk } from '../src/deskGames.js'
import { ruAsk, ruCard, ruEar, russianAsk } from '../src/russianDrill.js'
import { translit } from '../src/russian.js'

let wss: WebSocketServer | null = null
afterEach(() => { wss?.close(); wss = null })
function server(onConn: (ws: import('ws').WebSocket) => void): Promise<string> {
  return new Promise((res) => { wss = new WebSocketServer({ port: 0 }, () => res(`ws://127.0.0.1:${(wss!.address() as { port: number }).port}`)); wss.on('connection', onConn) })
}
const results = (t: string, o: { speech_final?: boolean } = {}) => JSON.stringify({ type: 'Results', is_final: true, speech_final: !!o.speech_final, channel: { alternatives: [{ transcript: t }] } })
const heard = (url: string, send?: (b: Buffer) => void) => new Promise<{ text: string[]; ear: ReturnType<typeof ruEar> }>((done) => {
  const ear = ruEar('k', { url }); const text: string[] = []
  ear.onFinal((t) => { text.push(t); setTimeout(() => done({ text, ear }), 80) }) // wait: a second call would show up in text
  send?.(Buffer.alloc(10))
  ear.send(Buffer.alloc(10))
})

describe('ruEar', () => {
  it('joins finals and fires once on speech_final', async () => {
    const url = await server((ws) => { ws.once('message', () => { ws.send(results('как')); ws.send(results('дела', { speech_final: true })); ws.send(results('лишнее', { speech_final: true })) }) })
    expect((await heard(url)).text).toEqual(['как дела'])
  })
  it('UtteranceEnd fires with what was heard', async () => {
    const url = await server((ws) => { ws.once('message', () => { ws.send(results('привет')); ws.send(JSON.stringify({ type: 'UtteranceEnd' })) }) })
    expect((await heard(url)).text).toEqual(['привет'])
  })
  it('a close before any speech gives an empty string, once', async () => {
    const url = await server((ws) => { ws.once('message', () => ws.close()) })
    expect((await heard(url)).text).toEqual([''])
  })
  it('UtteranceEnd with nothing heard does not fire', async () => {
    const url = await server((ws) => { ws.once('message', () => { ws.send(JSON.stringify({ type: 'UtteranceEnd' })); ws.send(results('', { speech_final: true })) ; setTimeout(() => ws.send(results('да', { speech_final: true })), 30) }) })
    expect((await heard(url)).text).toEqual(['да'])
  })
  it('an unreachable server gives an empty string and reports the error', async () => {
    const errs: Error[] = []
    const t = await new Promise<string>((res) => { const e = ruEar('k', { url: 'ws://127.0.0.1:1', onError: (x) => errs.push(x) }); e.onFinal(res) })
    expect(t).toBe(''); expect(errs.length).toBeGreaterThan(0)
  })
})

describe('russianAsk', () => {
  it.each(['Russian.', 'Jarvis, Russian', "Hey Jarvis, let's do some Russian practice", 'start my Russian drill please', 'play Russian', 'Um, Russian cards'])('"%s" starts the drill', (w) => { expect(russianAsk(w)).toBe('drill') })
  it.each(["What's this in Russian?", 'how do you say that in Russian', 'Jarvis, what is this called in Russian', 'this in Russian'])('"%s" names the held object', (w) => { expect(russianAsk(w)).toBe('object') })
  it.each(['is Russian hard', 'what is the Russian for cup', 'Russian salad recipe', '', "what's this?", 'how do you say cup in Russian'])('"%s" is for the model', (w) => { expect(russianAsk(w)).toBeNull() })
  it('Russian is no game ask', () => { expect(gameAsk('russian')).toBeNull() })
  it('ruCard: English heading, the Russian, its sounds-like, and the picture when there is one', () => {
    expect(ruCard('ча\u0301шка', 'a cup', '/api/russian/pic/9-1.jpg')).toMatchObject({ kind: 'reply', heading: 'a cup', lines: ['ча\u0301шка', translit('ча\u0301шка')], image: '/api/russian/pic/9-1.jpg', holdMs: 30000 })
    expect(ruCard('чашка', 'a cup')).not.toHaveProperty('image')
    expect(ruAsk('a cup', '/p.jpg')).toMatchObject({ heading: '', lines: ['a cup'], image: '/p.jpg' })
  })
})
