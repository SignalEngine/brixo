import { describe, it, expect } from 'vitest'
import { mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { createBot } from '../src/bot.js'
import type { Action, Ai } from '../src/ai.js'
import { fakeAi } from './fakes.js'

const CHAT = 4242
let uid = 1
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export const setup = (over: { ai?: Partial<Ai> & { actions?: Action[] | ((i: any) => Action[]) }; fetchFile?: (url: string) => Promise<Buffer>; getFileFails?: (id: string) => boolean; stack?: any } = {}) => {
  const store = createStore(openDb(':memory:'))
  const photoCalls: string[] = []
  const ai = fakeAi({
    actions: (i) => [{ type: 'habit', name: i.message }],
    understandPhoto: async (_j, caption) => { photoCalls.push(caption ?? ''); return { isFood: false, meal: null, description: `desc${photoCalls.length}` } },
    ...over.ai,
  })
  const photosDir = mkdtempSync(join(tmpdir(), 'hub-alb-photos-'))
  const videosDir = mkdtempSync(join(tmpdir(), 'hub-alb-videos-'))
  const bot = createBot('123:TEST', CHAT, {
    store, ai, transcribe: async () => '', fetchFile: over.fetchFile ?? (async () => Buffer.from([1, 2, 3])), photosDir, videosDir, voicesDir: photosDir, albumMs: 5, stack: over.stack,
  } as any)
  bot.botInfo = { id: 1, is_bot: true, first_name: 'Hub', username: 'hub_bot' } as any
  const calls: { method: string; payload: any }[] = []
  bot.api.config.use(async (_prev, method, payload: any) => {
    calls.push({ method, payload })
    if (method === 'getFile') {
      if (over.getFileFails?.(payload.file_id)) return { ok: false, error_code: 400, description: 'Bad Request: file is too big' } as any
      return { ok: true, result: { file_id: payload.file_id, file_unique_id: `u-${payload.file_id}`, file_path: `p/${payload.file_id}` } } as any
    }
    return { ok: true, result: { message_id: 1, date: 0, chat: { id: CHAT, type: 'private' }, text: '' } } as any
  })
  const send = (message: Record<string, unknown>) =>
    bot.handleUpdate({ update_id: uid++, message: { message_id: uid, date: 0, chat: { id: CHAT, type: 'private' }, from: { id: CHAT, is_bot: false, first_name: 'J' }, ...message } } as any)
  const replies = () => calls.filter((c) => c.method === 'sendMessage').map((c) => c.payload.text as string)
  return { store, send, calls, replies, photosDir, videosDir, photoCalls }
}
const ph = (id: string, extra: Record<string, unknown> = {}) => ({ photo: [{ file_id: id, file_unique_id: `u-${id}`, width: 10, height: 10 }], ...extra })

describe('bot: albums', () => {
  it('two photos in one group, caption on the second: one understand-per-photo pass, one reply, both files on disk', async () => {
    const t = setup()
    await t.send(ph('a', { media_group_id: 'g1' }))
    await t.send(ph('b', { media_group_id: 'g1', caption: 'did legs' }))
    expect(t.replies()).toHaveLength(0) // still inside the window
    await sleep(60)
    expect(t.replies()).toEqual(['Habit: did legs'])
    expect(t.photoCalls).toEqual(['did legs', 'did legs'])
    expect(existsSync(join(t.photosDir, 'u-a.jpg')) && existsSync(join(t.photosDir, 'u-b.jpg'))).toBe(true)
    expect(t.store.db.prepare("SELECT COUNT(*) n FROM logs WHERE name = 'photo'").get()).toEqual({ n: 2 })
    expect(t.store.db.prepare('SELECT COUNT(*) n FROM captures').get()).toEqual({ n: 1 })
  })

  it('caption on the first photo works too; two groups stay separate', async () => {
    const t = setup()
    await t.send(ph('a', { media_group_id: 'g1', caption: 'one' }))
    await t.send(ph('b', { media_group_id: 'g2', caption: 'two' }))
    await t.send(ph('c', { media_group_id: 'g1' }))
    await sleep(60)
    expect(t.replies().sort()).toEqual(['Habit: one', 'Habit: two'])
    expect(t.store.db.prepare("SELECT COUNT(*) n FROM logs WHERE name = 'photo'").get()).toEqual({ n: 3 })
  })

  it('a photo with no group goes through at once', async () => {
    const t = setup()
    await t.send(ph('a'))
    expect(t.replies()).toEqual(['Saved the photo: desc1'])
  })

  it('a failure while processing an album replies once and keeps the files', async () => {
    const t = setup({ ai: { actions: () => { throw new Error('boom') }, understandPhoto: async () => ({ isFood: false, meal: null }) } })
    // ingestText failing is caught inside ingest (note). Force a real throw from the store instead.
    t.store.addLog = () => { throw new Error('db down') }
    await t.send(ph('a', { media_group_id: 'g1', caption: 'x' }))
    await t.send(ph('b', { media_group_id: 'g1' }))
    await sleep(60)
    expect(t.replies()).toEqual(["Couldn't read those, they're saved."])
    expect(existsSync(join(t.photosDir, 'u-a.jpg')) && existsSync(join(t.photosDir, 'u-b.jpg'))).toBe(true)
  })
})

describe('bot: albums with a slow download', () => {
  it('a piece still downloading holds the group: one reply, both pieces in it', async () => {
    let slow = false
    const t = setup({ fetchFile: async () => { if (slow) await sleep(40); return Buffer.from([1]) } })
    await t.send(ph('a', { media_group_id: 'g1', caption: 'did legs' }))
    slow = true // longer than albumMs: the first piece's window must not run out during this download
    await t.send(ph('b', { media_group_id: 'g1' }))
    await sleep(60)
    expect(t.replies()).toEqual(['Habit: did legs'])
    expect(t.photoCalls).toHaveLength(2)
  })
})

const TOO_BIG = "Telegram won't let me fetch videos over 20 MB, so I didn't get that one. Send a shorter clip."
const vid = (id: string, extra: Record<string, unknown> = {}) => ({ video: { file_id: id, file_unique_id: `u-${id}`, width: 1, height: 1, duration: 1, file_name: 'clip.mp4' }, ...extra })

describe('bot: videos', () => {
  it('a video is saved to videosDir and noted; no AI looks at it', async () => {
    const t = setup()
    await t.send(vid('v1'))
    expect(t.replies()).toEqual(['Saved the video.'])
    expect(existsSync(join(t.videosDir, 'u-v1.mp4'))).toBe(true)
    expect(t.store.db.prepare("SELECT name, photo_path FROM logs").all()).toEqual([{ name: 'video', photo_path: 'data/videos/u-v1.mp4' }])
    expect(t.store.db.prepare('SELECT text, summary FROM items').all()).toEqual([{ text: 'video', summary: null }])
    expect(t.photoCalls).toHaveLength(0)
  })

  it('a video document takes its extension from file_name; a document Lily cannot read gets the refusal', async () => {
    const t = setup()
    await t.send({ document: { file_id: 'd1', file_unique_id: 'u-d1', file_name: 'Trip.MOV', mime_type: 'video/quicktime' } })
    expect(existsSync(join(t.videosDir, 'u-d1.mov'))).toBe(true)
    await t.send({ document: { file_id: 'd2', file_unique_id: 'u-d2', file_name: 'a.exe', mime_type: 'application/octet-stream' } })
    expect(t.replies()).toEqual(['Saved the video.', 'Only PDF, Word and text files can be read'])
  })

  it('a video caption is routed once through the text path', async () => {
    const t = setup()
    await t.send(vid('v1', { caption: 'did legs' }))
    expect(t.replies()).toEqual(['Habit: did legs'])
    expect(t.store.db.prepare("SELECT COUNT(*) n FROM logs WHERE name = 'video'").get()).toEqual({ n: 1 })
  })

  it('download refused (over 20 MB): says so, saves no video note, routes a caption if there is one', async () => {
    const t = setup({ getFileFails: () => true })
    await t.send(vid('big'))
    expect(t.replies()).toEqual([TOO_BIG])
    expect(t.store.db.prepare('SELECT COUNT(*) n FROM logs').get()).toEqual({ n: 0 })
    await t.send(vid('big2', { caption: 'did legs' }))
    expect(t.replies()).toEqual([TOO_BIG, TOO_BIG, 'Habit: did legs'])
    expect(t.store.db.prepare("SELECT COUNT(*) n FROM logs WHERE name = 'video'").get()).toEqual({ n: 0 })
  })

  it('a mixed album (photo + video + caption): one reply, caption routed once, both noted', async () => {
    const t = setup()
    await t.send(vid('v1', { media_group_id: 'g' }))
    await t.send(ph('p1', { media_group_id: 'g', caption: 'did legs' }))
    await sleep(60)
    expect(t.replies()).toEqual(['Habit: did legs'])
    expect(t.store.db.prepare("SELECT name FROM logs WHERE kind = 'note' ORDER BY id").all()).toEqual([{ name: 'video' }, { name: 'photo' }])
    expect(t.store.db.prepare('SELECT COUNT(*) n FROM captures').get()).toEqual({ n: 1 })
  })
})

describe('bot_outbox', () => {
  // Real wiring: no api stub; the lowest layer (fetch) is faked, so the outbox transformer in createBot is what sees each call.
  const withFetch = async (reply: () => unknown, run: (bot: ReturnType<typeof createBot>, store: ReturnType<typeof setup>['store']) => Promise<void>) => {
    const store = createStore(openDb(':memory:'))
    const apiFetch = (async () => new Response(JSON.stringify(reply()), { headers: { 'content-type': 'application/json' } })) as any
    await run(createBot('123:TEST', CHAT, { store, ai: fakeAi(), transcribe: async () => '', apiFetch } as any), store)
  }
  const OK = { ok: true, result: { message_id: 1, date: 0, chat: { id: CHAT, type: 'private' } } }
  const texts = (store: any) => (store.db.prepare('SELECT method, text FROM bot_outbox ORDER BY id').all() as any[])

  it('a sent message is stored (text, else caption, clipped to 4000); other methods are not', async () => {
    await withFetch(() => OK, async (bot, store) => {
      await bot.api.sendMessage(CHAT, 'hello')
      await bot.api.sendMessage(CHAT, 'x'.repeat(4000))
      await bot.api.sendDocument(CHAT, 'file-id', { caption: 'pic' })
      await bot.api.getMe().catch(() => {})
      expect(texts(store).map((r) => [r.method, r.text.length])).toEqual([['sendMessage', 5], ['sendMessage', 4000], ['sendDocument', 3]])
    })
  })
  it('a refused send is not stored', async () => {
    await withFetch(() => ({ ok: false, error_code: 400, description: 'bad' }), async (bot, store) => {
      await expect(bot.api.sendMessage(CHAT, 'nope')).rejects.toThrow()
      expect(texts(store)).toEqual([])
    })
  })
  it('rows older than 30 days are deleted on the next send', async () => {
    await withFetch(() => OK, async (bot, store) => {
      store.db.prepare("INSERT INTO bot_outbox (at, method, text) VALUES ('2020-01-01T00:00:00.000Z', 'sendMessage', 'old')").run()
      await bot.api.sendMessage(CHAT, 'new')
      expect(texts(store).map((r) => r.text)).toEqual(['new'])
    })
  })
  it('a failed insert does not stop the send', async () => {
    await withFetch(() => OK, async (bot, store) => {
      store.db.exec('DROP TABLE bot_outbox')
      const m = await bot.api.sendMessage(CHAT, 'still sent')
      expect(m.message_id).toBe(1)
    })
  })
})
