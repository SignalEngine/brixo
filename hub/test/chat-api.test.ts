import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { AI_DOWN } from '../src/ingest.js'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, expect, vi } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { localDay } from '../src/day.js'
import { addTurn, chatTurns } from '../src/turns.js'
import { fakeAi } from './fakes.js'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])
const PDF = readFileSync(join(__dirname, 'fixtures/letter.pdf'))
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])
const b64 = (b: Buffer) => b.toString('base64')
// an hour ago, not a fixed date: addTurn prunes turns older than KEEP_DAYS (30) before the real-time turn a request adds
const AT = new Date(Date.now() - 3_600_000).toISOString()

const setup = (ai = fakeAi({ actions: [{ type: 'note', text: 'a note' }], understandPhoto: async () => ({ isFood: false, meal: null, description: 'a letter' }), understandDoc: async () => 'A tax letter.' })) => {
  const root = mkdtempSync(join(tmpdir(), 'chat-api-'))
  const photosDir = join(root, 'data/photos')
  const db = openDb(':memory:')
  const app = createApi(db, { ai, rootPeer: () => true, photosDir, docsRoot: root, stackCallers: undefined })
  const req = (path: string, method = 'GET', body?: unknown) => app.request(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const send = (b: unknown) => req('/api/chat/send', 'POST', b)
  const turns = async () => (await (await req('/api/chat')).json()) as any[]
  const docsDir = join(root, 'data/docs')
  return { root, db, app, req, send, turns, docsDir, photosDir }
}

describe('GET /api/chat', () => {
  it('lists turns oldest first with media as urls, keys, and undoable as a boolean; no path anywhere', async () => {
    const t = setup()
    const p = join(t.root, 'data/photos/a.jpg'); mkdirSync(join(t.root, 'data/photos'), { recursive: true }); writeFileSync(p, JPEG)
    addTurn(t.db, { at: AT, source: 'app', who: 'james', text: 'look', media: [{ kind: 'photo', path: 'data/photos/a.jpg', name: 'a.jpg' }] })
    addTurn(t.db, { at: AT, source: 'app', who: 'lily', text: 'Saved the photo.', keys: [{ text: 'Do it', data: 'p:1' }], entryKeys: ['log_1'] })
    const res = await t.req('/api/chat')
    const raw = await res.text()
    expect(raw).not.toContain('data/photos')
    expect(raw).not.toContain(t.root)
    expect(raw).not.toContain('entry_keys')
    const j = JSON.parse(raw)
    expect(j.map((x: any) => x.text)).toEqual(['look', 'Saved the photo.'])
    expect(j[0].media).toEqual([{ kind: 'photo', name: 'a.jpg', url: `/api/chat/media/${j[0].id}/0` }])
    expect(j[1].undoable).toBe(true)
    expect(j[0].undoable).toBe(false)
    expect(j[1].keys).toEqual([{ text: 'Do it', data: 'p:1' }])
  })
  it('pages with before and limit', async () => {
    const t = setup()
    for (let i = 0; i < 5; i++) addTurn(t.db, { at: AT, source: 'app', who: 'james', text: `m${i}` })
    const page = (await (await t.req('/api/chat?limit=2')).json()) as any[]
    expect(page.map((x) => x.text)).toEqual(['m3', 'm4'])
    expect((await (await t.req(`/api/chat?before=${page[0].id}&limit=2`)).json() as any[]).map((x) => x.text)).toEqual(['m1', 'm2'])
  })
})

describe('GET /api/chat/media/:turnId/:i (gate 3)', () => {
  const withFiles = () => {
    const t = setup()
    const f = (n: string, b: Buffer | string) => { writeFileSync(join(t.root, n), b); return n }
    writeFileSync(join(t.root, 'secret.txt'), 'SECRET')
    const id = addTurn(t.db, { at: AT, source: 'app', who: 'james', text: 'files', media: [
      { kind: 'photo', path: f('a.jpg', JPEG), name: 'a.jpg' }, { kind: 'doc', path: f('page.html', '<script>alert(1)</script>'), name: 'page.html' },
      { kind: 'doc', path: f('l.pdf', PDF), name: 'l.pdf' }, { kind: 'photo', path: 'gone.jpg', name: 'gone.jpg' },
    ] })!
    return { ...t, id }
  }
  it('serves one byte range as 206, and a range past the end as 416', async () => {
    const t = withFiles()
    const get = (range: string) => t.app.request(`/api/chat/media/${t.id}/0`, { headers: { range } })
    const a = await get('bytes=1-2')
    expect(a.status).toBe(206)
    expect(Buffer.from(await a.arrayBuffer())).toEqual(JPEG.subarray(1, 3))
    expect(a.headers.get('content-range')).toBe(`bytes 1-2/${JPEG.length}`)
    expect(a.headers.get('content-length')).toBe('2')
    expect(Buffer.from(await (await get('bytes=2-')).arrayBuffer())).toEqual(JPEG.subarray(2))
    expect(Buffer.from(await (await get('bytes=-1')).arrayBuffer())).toEqual(JPEG.subarray(-1))
    expect((await get(`bytes=${JPEG.length}-`)).status).toBe(416)
    expect((await get('bytes=1-2,4-5')).status).toBe(200)
  })
  it('serves an image and a pdf inline, with nosniff', async () => {
    const t = withFiles()
    for (const [i, type] of [[0, 'image/jpeg'], [2, 'application/pdf']] as const) {
      const r = await t.req(`/api/chat/media/${t.id}/${i}`)
      expect(r.status).toBe(200)
      expect(r.headers.get('content-type')).toBe(type)
      expect(r.headers.get('x-content-type-options')).toBe('nosniff')
      expect(r.headers.get('content-disposition') ?? '').not.toContain('attachment')
    }
    expect(Buffer.from(await (await t.req(`/api/chat/media/${t.id}/0`)).arrayBuffer())).toEqual(JPEG)
  })
  it('an html doc is an attachment of octet-stream, never rendered', async () => {
    const t = withFiles()
    const r = await t.req(`/api/chat/media/${t.id}/1`)
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('application/octet-stream')
    expect(r.headers.get('content-disposition')).toMatch(/^attachment/)
    expect(r.headers.get('x-content-type-options')).toBe('nosniff')
  })
  it('traversal, non-numbers, bad index, other turns and missing files are 404', async () => {
    const t = withFiles()
    for (const p of [`/api/chat/media/${t.id}/..%2fsecret.txt`, `/api/chat/media/${t.id}/../secret.txt`, `/api/chat/media/..%2f${t.id}/0`, '/api/chat/media/abc/0', `/api/chat/media/${t.id}/9`, `/api/chat/media/${t.id}/-1`, `/api/chat/media/${t.id}/1.5`, '/api/chat/media/9999/0', `/api/chat/media/${t.id}/3`, `/api/chat/media/${t.id}/0?path=/etc/passwd`.replace('?path=/etc/passwd', '/x')]) {
      expect((await t.req(p)).status, p).toBe(404)
    }
  })
})

describe('POST /api/chat/send', () => {
  it('text: 202 with his turn id as soon as it is recorded, while the model never answers (gate 5b)', async () => {
    const t = setup(fakeAi({ understand: () => new Promise(() => {}) }))
    const r = await t.send({ text: 'hello' })
    expect(r.status).toBe(202)
    const { turnId } = await r.json()
    const turns = await t.turns()
    expect(turns).toHaveLength(1)
    expect(turns[0]).toMatchObject({ id: turnId, who: 'james', source: 'app', text: 'hello' })
  })
  it('when the model rejects, his turn stays and her fallback line appears (ingest already catches the model)', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = setup(fakeAi({ understand: async () => { throw new Error('model down') } }))
    expect((await t.send({ text: 'hello' })).status).toBe(202)
    await vi.waitFor(async () => expect((await t.turns()).map((x) => x.text)).toEqual(['hello', AI_DOWN]))
    err.mockRestore()
  })
  it('when the ingest itself throws, her failure turn appears, his stays and the error is logged', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = setup(fakeAi({ understand: async () => { throw new Error('model down') } }))
    t.db.exec('DROP TABLE logs') // the fallback note then throws
    expect((await t.send({ text: 'hello' })).status).toBe(202)
    await vi.waitFor(async () => expect((await t.turns()).map((x) => x.text)).toEqual(['hello', "That didn't work. Your message is saved, try again."]))
    expect(err).toHaveBeenCalled()
    err.mockRestore()
  })
  it('numbers typed in the chat answer today\'s Pick 3 without the model, once', async () => {
    const t = setup()
    const s = createStore(t.db)
    const a = s.addTask({ title: 'Ring the vet', side: 'life', lane: null, estMinutes: null, firstStep: null })
    const day = localDay(new Date().toISOString())
    s.setSetting('pick_list', JSON.stringify({ day, keys: [`task_${a.id}`, 'pick3'] }))
    expect((await t.send({ text: '1' })).status).toBe(202)
    const turns = await t.turns()
    expect(turns.map((x) => x.text)).toEqual(['1', 'Today: Ring the vet'])
    expect(turns[1].source).toBe('app')
    expect(s.pinnedOn(day).map((x) => x.id)).toEqual([a.id])
    expect(s.getSetting('pick_list', '')).toBe('null')
  })
  it('numbers with no list today go to her as usual', async () => {
    const t = setup()
    createStore(t.db).setSetting('pick_list', JSON.stringify({ day: '2020-01-01', keys: ['task_1', 'pick3'] }))
    expect((await t.send({ text: '1' })).status).toBe(202)
    await vi.waitFor(async () => expect((await t.turns()).length).toBeGreaterThan(1))
    expect((await t.turns())[1].text).not.toContain('Today:')
  })
  it('undo gives a session key back when this caller may not stop it', async () => {
    const t = setup()
    const id = addTurn(t.db, { at: AT, source: 'app', who: 'lily', text: 'Starting', entryKeys: ['session:1'] })!
    expect((await t.req('/api/chat/undo', 'POST', { turnId: id })).status).toBe(502)
    expect((await t.turns()).find((x) => x.id === id).undoable).toBe(true)
  })
  it('her reply is recorded with undo keys and the note is removable via /api/chat/undo, once', async () => {
    const t = setup()
    await t.send({ text: 'hello' })
    await vi.waitFor(async () => expect(await t.turns()).toHaveLength(2))
    const reply = (await t.turns())[1]
    expect(reply).toMatchObject({ who: 'lily', undoable: true })
    expect(t.db.prepare("SELECT COUNT(*) n FROM logs WHERE kind = 'note'").get()).toEqual({ n: 1 })
    const u = await t.req('/api/chat/undo', 'POST', { turnId: reply.id })
    expect(u.status).toBe(200)
    expect((await u.json()).removed).toBe(1)
    expect(t.db.prepare("SELECT COUNT(*) n FROM logs WHERE kind = 'note'").get()).toEqual({ n: 0 })
    expect((await t.req('/api/chat/undo', 'POST', { turnId: reply.id })).status).toBe(404)
    expect((await t.turns())[1].undoable).toBe(false)
    expect((await t.req('/api/chat/undo', 'POST', { turnId: 1 })).status).toBe(404)
  })
  it('photos: up to 5 as one album with the text as caption', async () => {
    const seen: (string | undefined)[] = []
    const t = setup(fakeAi({ actions: [{ type: 'note', text: 'x' }], understandPhoto: async (_j, c) => { seen.push(c); return { isFood: false, meal: null, description: 'd' } } }))
    const r = await t.send({ jpegs: [b64(JPEG), b64(JPEG)], text: 'my letter' })
    expect(r.status).toBe(202)
    await vi.waitFor(() => expect(seen).toEqual(['my letter', 'my letter']))
    const first = (await t.turns())[0]
    expect(first.media).toHaveLength(2)
    expect(first.media[0].kind).toBe('photo')
    expect(readdirSync(t.photosDir)).toHaveLength(2)
  })
  it('a pdf: saved under data/docs, summarised, his turn is recorded before the text is read', async () => {
    const t = setup()
    const r = await t.send({ doc: { name: 'Tax Letter.pdf', base64: b64(PDF) }, text: 'when is it due?' })
    expect(r.status).toBe(202)
    const files = readdirSync(t.docsDir)
    expect(files).toHaveLength(1)
    expect(files[0]).toMatch(/^app-\d+-[0-9a-f]{8}\.pdf$/)
    await vi.waitFor(async () => expect((await t.turns()).some((x) => x.text.startsWith('A tax letter.'))).toBe(true))
    expect((await t.turns())[0].media).toEqual([{ kind: 'doc', name: 'Tax Letter.pdf', url: expect.stringMatching(/^\/api\/chat\/media\/\d+\/0$/) }])
  })
  it.each([
    ['nothing', {}], ['empty text', { text: '   ' }], ['text and non-array jpegs', { text: 'x', jpegs: 'a' }], ['6 photos', { jpegs: Array(6).fill(b64(JPEG)) }], ['png as jpeg', { jpegs: [b64(PNG)] }],
    ['photos and a doc', { jpegs: [b64(JPEG)], doc: { name: 'a.pdf', base64: b64(PDF) } }], ['docx name with png bytes', { doc: { name: 'a.docx', base64: b64(PNG) } }],
    ['exe', { doc: { name: 'a.exe', base64: b64(Buffer.from('MZ')) } }], ['doc without name', { doc: { base64: b64(PDF) } }],
  ])('refuses %s with 400 and writes nothing (gate 6)', async (_n, body) => {
    const t = setup()
    const r = await t.send(body)
    expect(r.status).toBe(400)
    expect(existsSync(t.docsDir)).toBe(false)
    expect(existsSync(t.photosDir)).toBe(false)
    expect(await t.turns()).toEqual([])
  })
  it('a wrong document type says what Lily can read', async () => {
    const t = setup()
    expect(await (await t.send({ doc: { name: 'a.exe', base64: b64(Buffer.from('MZ')) } })).json()).toEqual({ error: 'Only PDF, Word and text files can be read' })
  })
  it('over 20 MB is 413 and nothing is written', async () => {
    const t = setup()
    const r = await t.send({ doc: { name: 'big.txt', base64: b64(Buffer.alloc(20 * 1024 * 1024 + 1, 97)) } })
    expect(r.status).toBe(413)
    expect(existsSync(t.docsDir)).toBe(false)
  })
  it('a body over 28 MB is 413', async () => {
    const t = setup()
    const r = await t.app.request('/api/chat/send', { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': String(29 * 1024 * 1024) }, body: JSON.stringify({ text: 'x'.repeat(29 * 1024 * 1024) }) })
    expect(r.status).toBe(413)
  })
  it('without an ai it is 503', async () => {
    const app = createApi(openDb(':memory:'))
    expect((await app.request('/api/chat/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'x' }) })).status).toBe(503)
  })
})

describe('lilyUnseen and seen', () => {
  it('counts her non-voice turns after the seen id', async () => {
    const t = setup()
    const a = addTurn(t.db, { at: AT, source: 'push', who: 'lily', text: 'one' })!
    addTurn(t.db, { at: AT, source: 'talk', who: 'lily', text: 'voice' })
    addTurn(t.db, { at: AT, source: 'app', who: 'james', text: 'mine' })
    const b = addTurn(t.db, { at: AT, source: 'app', who: 'lily', text: 'two' })!
    const unseen = async () => (await (await t.req('/api/today?side=life')).json()).lilyUnseen
    expect(await unseen()).toBe(2)
    expect((await t.req('/api/chat/seen', 'POST', { id: a })).status).toBe(200)
    expect(await unseen()).toBe(1)
    await t.req('/api/chat/seen', 'POST', { id: b })
    expect(await unseen()).toBe(0)
    await t.req('/api/chat/seen', 'POST', { id: a }) // an older id does not bring it back
    expect(await unseen()).toBe(0)
    expect((await t.req('/api/chat/seen', 'POST', { id: 'x' })).status).toBe(400)
    expect(chatTurns(t.db)).toHaveLength(4)
  })
})

describe('seen timing', () => {
  it('the first poll that carries the reply writes one `seen` row on the same turn; later polls write none', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date(AT))
    try {
      const t = setup()
      expect((await t.send({ text: 'a thought' })).status).toBe(202)
      await vi.runAllTimersAsync()
      const rows = () => t.db.prepare("SELECT turn, path, ms FROM turn_timing WHERE stage = 'seen'").all() as { turn: string; path: string; ms: number }[]
      expect(rows()).toEqual([])
      vi.advanceTimersByTime(450)
      expect((await t.turns()).at(-1).who).toBe('lily')
      const saved = t.db.prepare("SELECT turn FROM turn_timing WHERE stage = 'reply_saved'").get() as { turn: string }
      expect(rows()).toEqual([{ turn: saved.turn, path: 'app', ms: 450 }])
      vi.advanceTimersByTime(700)
      await t.turns()
      expect(rows()).toHaveLength(1)
    } finally { vi.useRealTimers() }
  })

  it('a poll that does not carry the reply (an older page) does not count as seen', async () => {
    const t = setup()
    for (let i = 0; i < 3; i++) addTurn(t.db, { at: AT, source: 'app', who: 'james', text: `m${i}` })
    await t.send({ text: 'a thought' })
    await vi.waitFor(async () => expect((await (await t.req('/api/chat?before=2')).json() as any[]).length).toBe(1))
    await vi.waitFor(() => expect(t.db.prepare("SELECT 1 FROM turn_timing WHERE stage = 'reply_saved'").get()).toBeTruthy())
    await t.req('/api/chat?before=2')
    expect(t.db.prepare("SELECT 1 FROM turn_timing WHERE stage = 'seen'").get()).toBeUndefined()
    await t.turns()
    expect(t.db.prepare("SELECT 1 FROM turn_timing WHERE stage = 'seen'").get()).toBeTruthy()
  })
})

describe('replies to the Pick that rides the morning message', () => {
  const hub = () => {
    const ai = fakeAi({ actions: [{ type: 'note', text: 'a note' }] })
    const t = setup(ai), store = createStore(t.db)
    const ids = ['A', 'B', 'C', 'D'].map((title) => store.addTask({ title, side: 'work', lane: 'own', estMinutes: null, firstStep: null }).id)
    store.setSetting('pick_list', JSON.stringify({ day: localDay(new Date().toISOString()), keys: [...ids.map((id) => `task_${id}`), 'pick3'] }))
    return { ...t, ai, store }
  }
  const last = async (t: ReturnType<typeof hub>) => (await t.turns()).at(-1)!.text as string
  it.each([['1 3 4', 'Today: A, C, D'], ['2', 'Today: B']])('"%s" answers the pick without the model', async (text, reply) => {
    const t = hub()
    expect((await t.send({ text })).status).toBe(202)
    expect(await last(t)).toBe(reply)
    expect(t.ai.inputs).toEqual([])
  })
  it.each(['82.5', 'weight 82.5 kg'])('"%s" is not a pick: it goes on as before and the list stays open', async (text) => {
    const t = hub()
    expect((await t.send({ text })).status).toBe(202)
    await vi.waitFor(() => expect(t.ai.inputs).toHaveLength(1))
    expect(t.store.getSetting('pick_list', '')).toContain('pick3')
    expect(t.store.pinnedOn(localDay(new Date().toISOString()))).toEqual([])
  })
})
