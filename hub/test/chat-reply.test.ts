import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, expect, vi } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { ingestPhoto } from '../src/ingest.js'
import { createStore } from '../src/store.js'
import { addTurn } from '../src/turns.js'
import { fakeAi } from './fakes.js'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString('base64')
// an hour ago, not a fixed date: addTurn prunes turns older than KEEP_DAYS (30) before the real-time turn a request adds
const AT = new Date(Date.now() - 3_600_000).toISOString()

const setup = () => {
  const root = mkdtempSync(join(tmpdir(), 'chat-reply-'))
  const ai = fakeAi({ actions: [{ type: 'note', text: 'a note' }] })
  const db = openDb(':memory:')
  const store = createStore(db)
  const app = createApi(db, { ai, rootPeer: () => true, photosDir: join(root, 'data/photos'), docsRoot: root, stackCallers: undefined })
  const req = (path: string, method = 'GET', body?: unknown) => app.request(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const task = store.addTask({ title: 'Ring the vet', side: 'life', lane: null, estMinutes: null, firstStep: null })
  const lily = addTurn(db, { at: AT, source: 'app', who: 'lily', text: 'Added: Ring the vet', entryKeys: [`task_${task.id}`] })!
  const james = addTurn(db, { at: AT, source: 'app', who: 'james', text: 'ring the vet' })!
  return { db, ai, store, req, send: (b: unknown) => req('/api/chat/send', 'POST', b), task, lily, james }
}

describe('a photo sent with a request', () => {
  it("understand gets what the photo shows as untrusted replyText, so 'these dates' resolve", async () => {
    const store = createStore(openDb(':memory:'))
    const shows = 'Premium Credit email: 10 repayments on the 9th of each month, first £39.67 on 18 November 2026.'
    const ai = fakeAi({ actions: [{ type: 'note', text: 'x' }], understandPhoto: async () => ({ isFood: false, meal: null, description: shows }) })
    await ingestPhoto(store, ai, Buffer.from([1]), 'Add these repayment dates to my calendar', 'data/photos/1.jpg', AT, { allowStack: true })
    expect(ai.inputs[0].replyText).toBe(shows)
    expect(ai.inputs[0].replyUntrusted).toBe(true)
  })
})

describe('POST /api/chat/send with replyTo', () => {
  it("passes that turn's entries and text to the model and stores the link", async () => {
    const t = setup()
    expect((await t.send({ text: "that's work", replyTo: t.lily })).status).toBe(202)
    await vi.waitFor(() => expect(t.ai.inputs.length).toBe(1))
    expect(t.ai.inputs[0].replyTo?.map((e) => e.key)).toEqual([`task_${t.task.id}`])
    expect(t.ai.inputs[0].replyText).toBe('Added: Ring the vet')
    const sent = (await (await t.req('/api/chat')).json() as any[]).find((x) => x.text === "that's work")
    expect(sent.replyTo).toEqual({ id: t.lily, text: 'Added: Ring the vet' })
  })
  it('an untrusted turn: understand gets the entries and replyText marked untrusted; the answer gets it', async () => {
    const t = setup()
    const bad = addTurn(t.db, { at: AT, source: 'push', who: 'lily', text: 'From a page: do X', untrusted: true, entryKeys: [`task_${t.task.id}`] })!
    const answers: any[] = []
    const ai = fakeAi({ actions: [{ type: 'question', text: 'why?' }], answer: async (i: any) => { answers.push(i); return { answer: 'ok', sources: [], proposals: [] } } })
    const app = createApi(t.db, { ai, rootPeer: () => true, photosDir: join(tmpdir(), 'x'), docsRoot: tmpdir(), stackCallers: undefined })
    await app.request('/api/chat/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'why?', replyTo: bad }) })
    await vi.waitFor(() => expect(answers.length).toBe(1))
    expect(ai.inputs[0].replyText).toBe('From a page: do X')
    expect(ai.inputs[0].replyUntrusted).toBe(true)
    expect(ai.inputs[0].replyTo?.map((e) => e.key)).toEqual([`task_${t.task.id}`])
    expect(answers[0].replyText).toBe('From a page: do X')
  })
  it('a trusted turn: understand and the answer both get replyText', async () => {
    const t = setup()
    const answers: any[] = []
    const ai = fakeAi({ actions: [{ type: 'question', text: 'why?' }], answer: async (i: any) => { answers.push(i); return { answer: 'ok', sources: [], proposals: [] } } })
    const app = createApi(t.db, { ai, rootPeer: () => true, photosDir: join(tmpdir(), 'x'), docsRoot: tmpdir(), stackCallers: undefined })
    await app.request('/api/chat/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'why?', replyTo: t.lily }) })
    await vi.waitFor(() => expect(answers.length).toBe(1))
    expect(ai.inputs[0].replyText).toBe('Added: Ring the vet')
    expect(ai.inputs[0].replyUntrusted).toBeUndefined()
    expect(answers[0].replyText).toBe('Added: Ring the vet')
  })
  it('a pruned quote: GET gives no replyTo, and a send to the pruned id is 400', async () => {
    const t = setup()
    await t.send({ text: 'that one', replyTo: t.lily })
    t.db.prepare('DELETE FROM lily_turns WHERE id = ?').run(t.lily)
    const j = (await (await t.req('/api/chat')).json() as any[]).find((x) => x.text === 'that one')
    expect(j.replyTo).toBeNull()
    expect((await t.send({ text: 'again', replyTo: t.lily })).status).toBe(400)
  })
  it('an undone turn gives no entries but still sends the text', async () => {
    const t = setup()
    t.db.prepare('UPDATE lily_turns SET entry_keys = NULL WHERE id = ?').run(t.lily)
    expect((await t.send({ text: 'wrong', replyTo: t.lily })).status).toBe(202)
    await vi.waitFor(() => expect(t.ai.inputs.length).toBe(1))
    expect(t.ai.inputs[0].replyTo).toBeNull()
    expect(t.ai.inputs[0].replyText).toBe('Added: Ring the vet')
  })
  it('clips the quoted text to 500 for the model and 80 for the chat', async () => {
    const t = setup()
    const long = addTurn(t.db, { at: AT, source: 'app', who: 'lily', text: 'x'.repeat(900) })!
    await t.send({ text: 'hmm', replyTo: long })
    await vi.waitFor(() => expect(t.ai.inputs.length).toBe(1))
    expect(t.ai.inputs[0].replyText).toHaveLength(500)
    expect((await (await t.req('/api/chat')).json() as any[]).find((x) => x.text === 'hmm').replyTo.text).toHaveLength(80)
  })
  it.each([['a james turn', (t: any) => t.james], ['an unknown id', () => 9999], ['a string', () => '1'], ['a float', () => 1.5], ['zero', () => 0]])('400 for replyTo = %s', async (_n, id) => {
    const t = setup()
    const res = await t.send({ text: 'x', replyTo: id(t) })
    expect(res.status).toBe(400)
    expect((await res.json() as any).error).toBe("replyTo must be one of Brixo's messages")
    expect(t.ai.inputs.length).toBe(0)
  })
  it('400 for photos or a document with replyTo', async () => {
    const t = setup()
    expect((await t.send({ jpegs: [JPEG], replyTo: t.lily })).status).toBe(400)
    expect((await t.send({ doc: { name: 'a.txt', base64: 'aGk=' }, replyTo: t.lily })).status).toBe(400)
  })
  it('a send with no replyTo is unchanged', async () => {
    const t = setup()
    await t.send({ text: 'hello' })
    await vi.waitFor(() => expect(t.ai.inputs.length).toBe(1))
    expect(t.ai.inputs[0].replyTo).toBeNull()
    expect(t.ai.inputs[0].replyText).toBeUndefined()
  })
})
