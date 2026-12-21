import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import { createBot } from '../src/bot.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { fakeAi } from './fakes.js'

const CHAT = 4242
let uid = 1
const setup = (bytes: Buffer, getFileFails = false) => {
  const store = createStore(openDb(':memory:'))
  const docsRoot = mkdtempSync(join(tmpdir(), 'hub-bot-docs-'))
  const seen: string[] = []
  const ai = fakeAi({ understandDoc: async (text, name, caption) => { seen.push(`${name}|${caption ?? ''}|${text.slice(0, 20)}`); return 'A letter about tax.' } })
  const bot = createBot('123:TEST', CHAT, { store, ai, transcribe: async () => '', fetchFile: async () => bytes, docsRoot, videosDir: docsRoot } as never)
  bot.botInfo = { id: 1, is_bot: true, first_name: 'Hub', username: 'hub_bot' } as never
  const calls: { method: string; payload: any }[] = []
  bot.api.config.use(async (_p, method, payload: any) => {
    calls.push({ method, payload })
    if (method === 'getFile') return getFileFails ? ({ ok: false, error_code: 400, description: 'Bad Request: file is too big' } as never) : ({ ok: true, result: { file_id: 'f', file_unique_id: 'u1', file_path: 'p/x' } } as never)
    return { ok: true, result: { message_id: 1, date: 0, chat: { id: CHAT, type: 'private' }, text: '' } } as never
  })
  const send = (document: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    bot.handleUpdate({ update_id: uid++, message: { message_id: uid, date: 0, chat: { id: CHAT, type: 'private' }, from: { id: CHAT, is_bot: false, first_name: 'J' }, document, ...extra } } as never)
  const replies = () => calls.filter((c) => c.method === 'sendMessage').map((c) => c.payload.text as string)
  return { store, send, replies, docsRoot, seen, calls }
}
const PDF = readFileSync(join(__dirname, 'fixtures/letter.pdf'))

describe('bot: documents', () => {
  it('a pdf is saved under data/docs, read, summarised and noted', async () => {
    const t = setup(PDF)
    await t.send({ file_id: 'd1', file_unique_id: 'u-d1', file_name: 'Tax.PDF', mime_type: 'application/pdf' })
    expect(t.replies()).toEqual(['A letter about tax.'])
    expect(readdirSync(join(t.docsRoot, 'data/docs'))).toHaveLength(1)
    expect(t.seen[0]).toBe('Tax.PDF||Council tax reminder')
    expect(t.store.db.prepare("SELECT name, photo_path FROM logs").all()).toEqual([{ name: 'document', photo_path: expect.stringMatching(/^data\/docs\/tg-\d+-[0-9a-f]{8}\.pdf$/) }])
  })
  it('a caption goes with the document', async () => {
    const t = setup(PDF)
    await t.send({ file_id: 'd1', file_unique_id: 'u-d1', file_name: 'a.pdf' }, { caption: 'when is it due?' })
    expect(t.seen[0]).toContain('|when is it due?|')
  })
  it('a type Lily cannot read gets the refusal and nothing is saved or downloaded', async () => {
    const t = setup(PDF)
    await t.send({ file_id: 'd2', file_unique_id: 'u-d2', file_name: 'run.exe', mime_type: 'application/octet-stream' })
    expect(t.replies()).toEqual(['Only PDF, Word and text files can be read'])
    expect(t.calls.some((c) => c.method === 'getFile')).toBe(false)
  })
  it('wrong bytes under a good name are refused and not kept', async () => {
    const t = setup(Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2]))
    await t.send({ file_id: 'd3', file_unique_id: 'u-d3', file_name: 'x.docx' })
    expect(t.replies()).toEqual(['Only PDF, Word and text files can be read'])
    expect(() => readdirSync(join(t.docsRoot, 'data/docs'))).toThrow()
  })
  it('a file Telegram will not hand over says so', async () => {
    const t = setup(PDF, true)
    await t.send({ file_id: 'd4', file_unique_id: 'u-d4', file_name: 'big.pdf' })
    expect(t.replies()).toEqual(["Telegram won't let me fetch files over 20 MB, so I didn't get that one. Send a smaller one."])
  })
  it('a video document still goes the video way', async () => {
    const t = setup(PDF)
    await t.send({ file_id: 'd5', file_unique_id: 'u-d5', file_name: 'Trip.MOV', mime_type: 'video/quicktime' })
    expect(t.seen).toEqual([])
    expect(t.replies()).toEqual(['Saved the video.'])
  })
})
