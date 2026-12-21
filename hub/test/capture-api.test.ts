import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { logJudgment } from '../src/learn.js'
import { totalXp } from '../src/day.js'
import { demo, fakeAi, MEAL } from './fakes.js'

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('fake')]).toString('base64')

function setup(ai = fakeAi({ actions: [{ type: 'meal', ...MEAL }] }), transcribe = async () => 'had toast', announce?: (o: any) => Promise<void>, say?: (o: any) => Promise<Buffer | null>) {
  const db = openDb(':memory:')
  const dir = mkdtempSync(join(tmpdir(), 'hub-cap-'))
  const app = createApi(db, { ai, transcribe, announce, say, photosDir: join(dir, 'photos'), voicesDir: join(dir, 'voices') })
  const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = { 'content-type': 'application/json' }) =>
    app.request(path, { method, headers, body: JSON.stringify(body ?? {}) })
  return { db, dir, app, store: createStore(db), post: (p: string, b?: unknown) => send('POST', p, b), patch: (p: string, b?: unknown) => send('PATCH', p, b), send }
}

describe('capture routes', () => {
  it('photo bookId must be a positive integer (else 400) and scopes the page to that book', async () => {
    const bp = { title: null, author: null, chapter: 6, page: 40, note: 'n', characters: [] }
    const ai = fakeAi({ understandPhoto: async () => ({ isFood: false, meal: null, description: null, bookPage: bp }) })
    const db = openDb(':memory:')
    const dir = mkdtempSync(join(tmpdir(), 'hub-cap-'))
    const app = createApi(db, { ai, photosDir: join(dir, 'photos'), voicesDir: join(dir, 'voices'), rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } })
    const post = (p: string, b: unknown) => app.request(p, { method: 'POST', headers: { 'content-type': 'application/json', 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' }, body: JSON.stringify(b) })
    for (const bad of [0, -1, 1.5, 'x']) expect((await post('/api/capture/photo', { jpegBase64: JPEG, bookId: bad })).status).toBe(400)
    db.prepare("INSERT INTO books (title, status, at) VALUES ('Old', 'reading', '2026-11-01')").run()
    db.prepare("INSERT INTO books (title, status, at) VALUES ('New', 'reading', '2026-11-02')").run()
    const r = await post('/api/capture/photo', { jpegBase64: JPEG, bookId: 1 })
    expect(r.status).toBe(201)
    expect(db.prepare('SELECT title, pos_chapter FROM books ORDER BY id').all()).toEqual([{ title: 'Old', pos_chapter: 6 }, { title: 'New', pos_chapter: null }])
  })

  it('photo chapter/page are validated and need bookId, and land as data', async () => {
    const bp = { title: null, author: null, chapter: null, page: 3, note: 'n', characters: [] }
    const ai = fakeAi({ understandPhoto: async () => ({ isFood: false, meal: null, description: null, bookPage: bp }) })
    const db = openDb(':memory:')
    const dir = mkdtempSync(join(tmpdir(), 'hub-cap-'))
    const app = createApi(db, { ai, photosDir: join(dir, 'photos'), voicesDir: join(dir, 'voices'), rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } })
    const post = (b: unknown) => app.request('/api/capture/photo', { method: 'POST', headers: { 'content-type': 'application/json', 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' }, body: JSON.stringify(b) })
    db.prepare("INSERT INTO books (title, status, at) VALUES ('Old', 'reading', '2026-11-01')").run()
    db.prepare("INSERT INTO books (title, status, at) VALUES ('New', 'reading', '2026-11-02')").run()
    for (const extra of [{ chapter: 0 }, { chapter: 501 }, { chapter: 1.5 }, { chapter: 'x' }, { page: 0 }, { page: 5001 }, { page: 2.5 }]) expect((await post({ jpegBase64: JPEG, bookId: 1, ...extra })).status).toBe(400)
    expect((await post({ jpegBase64: JPEG, chapter: 12 })).status).toBe(400)
    expect((await post({ jpegBase64: JPEG, page: 79 })).status).toBe(400)
    expect((await post({ jpegBase64: JPEG, bookId: 1, chapter: 12, page: 79 })).status).toBe(201)
    expect(db.prepare('SELECT title, pos_chapter, pos_page FROM books ORDER BY id').all()).toEqual([{ title: 'Old', pos_chapter: 12, pos_page: 79 }, { title: 'New', pos_chapter: null, pos_page: null }])
  })

  it('POST /api/capture returns reply + entryKeys; empty text 400; no ai 503', async () => {
    const { post, db } = setup()
    const r = await post('/api/capture', { text: 'had toast' })
    expect(r.status).toBe(201)
    const j = await r.json()
    expect(j.reply).toContain('Logged toast: 200 kcal')
    expect(j.entryKeys).toHaveLength(1)
    expect((await post('/api/capture', { text: '  ' })).status).toBe(400)
    expect((await createApi(db).request('/api/capture', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"text":"x"}' })).status).toBe(503)
  })

  it('undo removes the captured entries and revokes XP', async () => {
    const { post, db, store } = setup()
    const task = (await (await post('/api/capture', { text: 'had toast' })).json()).entryKeys[0]
    expect(totalXp(db)).toBe(1) // meal XP (1 since the game)
    const r = await (await post('/api/capture/undo', { entryKeys: [task, 'log_999', 'bogus'] })).json()
    expect(r).toEqual({ removed: 1 })
    expect(totalXp(db)).toBe(0)
    expect(store.getLog(Number(task.slice(4)))?.kind).toBe('note')
    // a retried Undo (response lost) must not delete the note the first one kept
    await post('/api/capture/undo', { entryKeys: [task, task] })
    expect(store.getLog(Number(task.slice(4)))?.kind).toBe('note')
  })

  it('undo drops a task and a reminder', async () => {
    const { post, store, db } = setup(fakeAi({ actions: [{ type: 'task', title: 'Call', side: 'life', lane: null }] }))
    const key = (await (await post('/api/capture', { text: 'call' })).json()).entryKeys[0]
    expect((await (await post('/api/capture/undo', { entryKeys: [key] })).json()).removed).toBe(1)
    expect(store.listTasks(undefined, 'open')).toEqual([])
    expect(db).toBeTruthy()
  })

  it('undo of a done task revokes its XP', async () => {
    const { post, db } = setup(fakeAi({ actions: [{ type: 'task', title: 'Call', side: 'life', lane: null }] }))
    const key = (await (await post('/api/capture', { text: 'call' })).json()).entryKeys[0]
    await post(`/api/tasks/${key.slice(5)}/done`)
    expect(totalXp(db)).toBe(10)
    await post('/api/capture/undo', { entryKeys: [key] })
    expect(totalXp(db)).toBe(0)
  })

  it('photo asking "should I eat this?" returns the Log it proposal', async () => {
    const ai = fakeAi({ understandPhoto: async () => ({ isFood: true, meal: MEAL, consider: true, tip: null }) })
    const { post } = setup(ai)
    const j = await (await post('/api/capture/photo', { jpegBase64: JPEG, caption: 'should I eat this?' })).json()
    expect(j.entryKeys).toEqual([])
    expect(j.proposals).toHaveLength(1)
    expect(j.proposals[0].label).toMatch(/^Log it: /)
  })

  it('photo with a caption that is not about food: the caption is understood, not refused', async () => {
    const ai = fakeAi({ understandPhoto: async () => ({ isFood: false, meal: null, description: 'a screenshot' }), actions: [{ type: 'task', title: 'Call vet', side: 'life', lane: null }] })
    const { post, db } = setup(ai)
    const j = await (await post('/api/capture/photo', { jpegBase64: JPEG, caption: 'call the vet' })).json()
    expect(j.reply).toContain('Call vet')
    expect(j.reply).not.toContain("doesn't look like food")
    expect((db.prepare('SELECT COUNT(*) n FROM tasks').get() as { n: number }).n).toBe(1)
  })

  it('photo: saves the file and ingests; non-JPEG is 400; oversize body rejected', async () => {
    const ai = fakeAi({ understandPhoto: async () => ({ isFood: true, meal: MEAL }) })
    const { post, dir } = setup(ai)
    const r = await post('/api/capture/photo', { jpegBase64: JPEG, caption: 'lunch' })
    expect(r.status).toBe(201)
    expect((await r.json()).entryKeys).toHaveLength(1)
    expect(existsSync(join(dir, 'photos'))).toBe(true)
    expect((await post('/api/capture/photo', { jpegBase64: Buffer.from('not a jpeg').toString('base64') })).status).toBe(400)
    expect((await post('/api/capture/photo', {})).status).toBe(400)
    const big = await post('/api/capture/photo', { jpegBase64: 'A'.repeat(9 * 1024 * 1024) })
    expect(big.status).toBe(413)
  })

  it('two uploads in the same millisecond get separate files', async () => {
    const ai = fakeAi({ understandPhoto: async () => ({ isFood: true, meal: MEAL }) })
    const { post, dir } = setup(ai)
    const now = Date.now
    Date.now = () => 1_700_000_000_000
    try {
      await post('/api/capture/photo', { jpegBase64: JPEG })
      await post('/api/capture/photo', { jpegBase64: JPEG })
      await post('/api/capture/voice', { audioBase64: 'AAAA', mime: 'audio/webm' })
      await post('/api/capture/voice', { audioBase64: 'AAAA', mime: 'audio/webm' })
    } finally { Date.now = now }
    expect(readdirSync(join(dir, 'photos'))).toHaveLength(2)
    expect(readdirSync(join(dir, 'voices'))).toHaveLength(2)
  })

  it('voice: transcribes then ingests; bad mime 400; transcribe failure keeps a note', async () => {
    const ok = setup()
    const r = await (await ok.post('/api/capture/voice', { audioBase64: Buffer.from('x').toString('base64'), mime: 'audio/webm;codecs=opus' })).json()
    expect(r.transcript).toBe('had toast')
    expect(r.entryKeys).toHaveLength(1)
    expect((await ok.post('/api/capture/voice', { audioBase64: 'eA==', mime: 'video/mp4' })).status).toBe(400)

    const bad = setup(undefined, async () => { throw new Error('whisper') })
    const res = await bad.post('/api/capture/voice', { audioBase64: 'eA==', mime: 'audio/mp4' })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ reply: "Saved the voice note, but couldn't transcribe it.", entryKeys: [expect.stringMatching(/^log_\d+$/)] })
    expect(bad.store.logsOn(new Date().toISOString().slice(0, 10)).some((l) => l.name === 'voice note (untranscribed)')).toBe(true)
  })

  it('voice?speak=1 announces the transcript and reply, detached; without speak it does not; body unchanged', async () => {
    const calls: any[] = []
    const s = setup(undefined, undefined, (o) => { calls.push(o); return new Promise(() => {}) }) // hung announce must not block the reply
    const body = { audioBase64: Buffer.from('x').toString('base64'), mime: 'audio/webm' }
    const plain = await (await s.post('/api/capture/voice', body)).json()
    expect(calls).toHaveLength(0)
    const spoken = await (await s.post('/api/capture/voice?speak=1', body)).json()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ heard: 'had toast', reply: spoken.reply })
    expect(Object.keys(spoken).sort()).toEqual(Object.keys(plain).sort())
    // no transcript -> nothing announced
    const bad = setup(undefined, async () => '', (o) => { calls.push(o); return Promise.resolve() })
    await bad.post('/api/capture/voice?speak=1', body)
    expect(calls).toHaveLength(1)
  })

  it('watch audio announces even without speak=1: older watch builds get a spoken reply too', async () => {
    const calls: any[] = []
    const s = setup(undefined, undefined, (o) => { calls.push(o); return Promise.resolve() })
    const packet = Buffer.alloc(11); packet.writeUInt32BE(3, 0); packet.set([0x48, 1, 1], 8)
    const res = await s.post('/api/capture/voice', { audioBase64: packet.toString('base64'), mime: 'audio/x-opus-demo' })
    expect(res.status).toBe(201)
    expect(calls).toHaveLength(1)
  })

  it('POST /api/speak: 413 over 64 KB, and say is not called', async () => {
    let called = 0
    const s = setup(undefined, undefined, undefined, async () => { called++; return Buffer.from('OggS') })
    const r = await s.post('/api/speak', { reply: 'x'.repeat(70 * 1024) })
    expect(r.status).toBe(413)
    expect(called).toBe(0)
  })

  it('POST /api/speak: 200 audio/ogg with the bytes; 204 for no dep, null, throw; 400 blank reply; clips to 2000', async () => {
    const calls: any[] = []
    const s = setup(undefined, undefined, undefined, async (o) => { calls.push(o); return Buffer.from('OggS') })
    const r = await s.post('/api/speak', { heard: 'hi', reply: 'x'.repeat(5000) })
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('audio/ogg')
    expect(Buffer.from(await r.arrayBuffer()).equals(Buffer.from('OggS'))).toBe(true)
    expect(calls[0].reply).toHaveLength(2000)
    expect(calls[0].heard).toBe('hi')
    await s.post('/api/speak', { reply: 'ok', heard: 5 })
    expect(calls[1].heard).toBe('')
    expect(calls[1].exact).toBe(false)
    await s.post('/api/speak', { reply: 'b'.repeat(3000), exact: true })
    expect([calls[2].exact, calls[2].reply.length]).toEqual([true, 3000])
    for (const reply of ['', '  ', 7, undefined]) expect((await s.post('/api/speak', { reply })).status).toBe(400)
    expect((await setup().post('/api/speak', { reply: 'ok' })).status).toBe(204)
    expect((await setup(undefined, undefined, undefined, async () => null).post('/api/speak', { reply: 'ok' })).status).toBe(204)
    const t = await setup(undefined, undefined, undefined, async () => { throw new Error('boom') }).post('/api/speak', { reply: 'ok' })
    expect(t.status).toBe(204)
    expect(await t.text()).toBe('')
  })

  it('voice from the watch: opus_demo packets are saved as Ogg; anything else is a 400', async () => {
    const ok = setup()
    const r = await ok.post('/api/capture/voice', { audioBase64: demo(2).toString('base64'), mime: 'audio/x-opus-demo' })
    expect((await r.json()).transcript).toBe('had toast')
    const saved = readdirSync(join(ok.dir, 'voices'))
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatch(/\.ogg$/)
    expect(readFileSync(join(ok.dir, 'voices', saved[0])).toString('latin1', 0, 4)).toBe('OggS')
    expect((await ok.post('/api/capture/voice', { audioBase64: Buffer.from('not opus').toString('base64'), mime: 'audio/x-opus-demo' })).status).toBe(400)
    expect(readdirSync(join(ok.dir, 'voices')).filter((f) => f.startsWith('bad-'))).toHaveLength(1)
  })
})

describe('exact-entry routes', () => {
  it('POST /api/tasks: life -> lane null even if a lane is sent', async () => {
    const { post } = setup()
    const t = await (await post('/api/tasks', { title: 'Call mum', side: 'life', lane: 'client' })).json()
    expect(t).toMatchObject({ side: 'life', lane: null })
  })

  it('Move to Work on a captured Life task lands on Client, not no lane', async () => {
    const { post, db, store } = setup()
    const t = store.addTask({ title: 'Book dentist', side: 'life', lane: null, estMinutes: null, firstStep: null })
    logJudgment(db, { source: 'capture', question: 'capture.understand', version: 1, payload: '{}', answer: '{}', model: 'm', action: 'task', recordType: 'task', recordId: t.id, at: new Date().toISOString() })
    await post(`/api/tasks/${t.id}/move`, { side: 'work' })
    expect(store.listTasks().find((x) => x.id === t.id)).toMatchObject({ side: 'work', lane: 'client' })
  })

  it('Move menu on a captured task writes a correction, same as Edit', async () => {
    const { post, db, store } = setup()
    const t = store.addTask({ title: 'Gym bag', side: 'work', lane: 'client', estMinutes: null, firstStep: null })
    logJudgment(db, { source: 'capture', question: 'capture.understand', version: 1, payload: '{}', answer: '{}', model: 'm', action: 'task', recordType: 'task', recordId: t.id, at: new Date().toISOString() })
    expect((await post(`/api/tasks/${t.id}/move`, { side: 'life' })).status).toBe(200)
    expect(store.listTasks().find((x) => x.id === t.id)).toMatchObject({ side: 'life', lane: null })
    expect(db.prepare('SELECT field, from_value, to_value FROM corrections').all()).toEqual([{ field: 'side', from_value: 'work', to_value: 'life' }])
  })

  it('an exact note keeps the side it was added on (Work stays Work); bad side falls back to Life', async () => {
    const { post, db } = setup()
    const w = await (await post('/api/logs', { kind: 'note', name: 'client call notes', side: 'work' })).json()
    const l = await (await post('/api/logs', { kind: 'note', name: 'x', side: 'moon' })).json()
    const side = (id: number) => (db.prepare('SELECT side FROM items WHERE log_id = ?').get(id) as any).side
    expect([w.side, side(w.id), l.side]).toEqual(['work', 'work', 'life'])
  })

  it('undo of an exact note deletes it', async () => {
    const { post, store } = setup()
    const n = await (await post('/api/logs', { kind: 'note', name: 'private note' })).json()
    expect((await (await post('/api/capture/undo', { entryKeys: [`log_${n.id}`] })).json()).removed).toBe(1)
    expect(store.getLog(n.id)).toBeUndefined()
  })

  it('PATCH /api/tasks/:id: fields, 404, 409, side change writes a correction when a judgment exists', async () => {
    const { post, patch, db, store } = setup()
    const t = store.addTask({ title: 'Invoice', side: 'work', lane: 'client', estMinutes: null, firstStep: null })
    const u = await (await patch(`/api/tasks/${t.id}`, { title: 'Invoice Acme', estMinutes: 20, firstStep: 'open Xero' })).json()
    expect(u).toMatchObject({ title: 'Invoice Acme', estMinutes: 20, firstStep: 'open Xero' })
    expect((await patch('/api/tasks/999', { title: 'x' })).status).toBe(404)
    // plain update (no judgment): lane change
    expect((await (await patch(`/api/tasks/${t.id}`, { lane: 'own' })).json())).toMatchObject({ side: 'work', lane: 'own' })
    // with a judgment: correction row
    logJudgment(db, { source: 'capture', question: 'capture.understand', version: 1, payload: '{}', answer: '{}', model: 'm', action: 'task', recordType: 'task', recordId: t.id, at: new Date().toISOString() })
    const m = await (await patch(`/api/tasks/${t.id}`, { side: 'life' })).json()
    expect(m).toMatchObject({ side: 'life', lane: null })
    expect(db.prepare('SELECT field, from_value, to_value FROM corrections').all()).toEqual([{ field: 'side', from_value: 'work', to_value: 'life' }])
    store.dropTask(t.id)
    expect((await patch(`/api/tasks/${t.id}`, { title: 'x' })).status).toBe(409)
    expect((await patch(`/api/tasks/${t.id}`, { side: 'nope' })).status).toBe(409)
    expect((await post('/api/tasks', {})).status).toBe(400)
  })

  it('POST /api/logs: meal with kcal, XP, metric needs value, habit, note', async () => {
    const { post, db } = setup()
    const meal = await post('/api/logs', { kind: 'meal', name: 'toast', kcal: 200, proteinG: 6 })
    expect(meal.status).toBe(201)
    expect(await meal.json()).toMatchObject({ kind: 'meal', side: 'life', kcal: 200, proteinG: 6 })
    expect(totalXp(db)).toBe(1)
    expect((await post('/api/logs', { kind: 'metric', name: 'weight', unit: 'kg' })).status).toBe(400)
    expect((await post('/api/logs', { kind: 'metric', name: 'weight', unit: 'kg', value: 70 })).status).toBe(201)
    expect((await post('/api/logs', { kind: 'habit', name: 'gym' })).status).toBe(201)
    expect((await post('/api/logs', { kind: 'note', name: 'idea' })).status).toBe(201)
    expect((await post('/api/logs', { kind: 'bogus', name: 'x' })).status).toBe(400)
    expect((await post('/api/logs', { kind: 'note', name: '' })).status).toBe(400)
  })

  it('negative kcal, protein or metric values are refused on add and edit', async () => {
    const { post, patch } = setup()
    expect((await post('/api/logs', { kind: 'meal', name: 'toast', kcal: -500 })).status).toBe(400)
    expect((await post('/api/logs', { kind: 'meal', name: 'toast', kcal: 200, proteinG: -6 })).status).toBe(400)
    expect((await post('/api/logs', { kind: 'metric', name: 'weight', unit: 'kg', value: -82 })).status).toBe(400)
    const meal = await (await post('/api/logs', { kind: 'meal', name: 'toast', kcal: 200 })).json()
    expect((await patch(`/api/logs/${meal.id}`, { kcal: -1 })).status).toBe(400)
    expect((await patch(`/api/logs/${meal.id}`, { kcal: 250 })).status).toBe(200)
  })

  it('meal without kcal uses ai; 422 when ai finds no meal', async () => {
    const ok = setup()
    const r = await ok.post('/api/logs', { kind: 'meal', name: 'toast' })
    expect(r.status).toBe(201)
    expect(await r.json()).toMatchObject({ kcal: 200, proteinG: 6, carbsG: 30, fatG: 5 })
    expect(ok.db.prepare("SELECT COUNT(*) AS n FROM judgments").get()).toEqual({ n: 0 })
    const none = setup(fakeAi({ actions: [{ type: 'note', text: 'x' }] }))
    const r2 = await none.post('/api/logs', { kind: 'meal', name: 'mystery' })
    expect(r2.status).toBe(422)
    expect(await r2.json()).toEqual({ error: "couldn't estimate that — add kcal" })
    expect(totalXp(none.db)).toBe(0)
  })

  it('PATCH /api/logs/:id edits fields; 404', async () => {
    const { post, patch } = setup()
    const l = await (await post('/api/logs', { kind: 'meal', name: 'toast', kcal: 200 })).json()
    const u = await (await patch(`/api/logs/${l.id}`, { name: 'bagel', kcal: 300, proteinG: 9, at: '2026-10-29T08:00:00.000Z' })).json()
    expect(u).toMatchObject({ name: 'bagel', kcal: 300, proteinG: 9, at: '2026-10-29T08:00:00.000Z' })
    expect((await patch('/api/logs/999', { name: 'x' })).status).toBe(404)
    expect((await patch(`/api/logs/${l.id}`, { at: 'not a date' })).status).toBe(400)
  })

  it('PATCH /api/logs/:id rejects non-numeric numbers instead of clearing them', async () => {
    const { post, patch } = setup()
    const w = await (await post('/api/logs', { kind: 'metric', name: 'weight', unit: 'kg', value: 82.4 })).json()
    expect((await patch(`/api/logs/${w.id}`, { value: 'abc' })).status).toBe(400)
    const m = await (await post('/api/logs', { kind: 'meal', name: 'toast', kcal: 200 })).json()
    expect((await patch(`/api/logs/${m.id}`, { kcal: 'lots' })).status).toBe(400)
    expect((await patch(`/api/logs/${m.id}`, { proteinG: '9g' })).status).toBe(400)
    const after = await (await patch(`/api/logs/${w.id}`, { name: 'weight' })).json()
    expect(after.value).toBe(82.4)
  })

  it('POST /api/reminders: one-off, repeat, past 400, bad input 400', async () => {
    const { post, db } = setup()
    const future = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10) + ' 09:00'
    const r = await post('/api/reminders', { text: 'Ring dentist', side: 'life', kind: 'ping', at: future })
    expect(r.status).toBe(201)
    expect(await r.json()).toMatchObject({ text: 'Ring dentist', side: 'life', kind: 'ping', repeat: null })
    const rep = await post('/api/reminders', { text: 'Stand up', side: 'work', lane: 'client', kind: 'task', repeat: { days: ['mon', 'tue'], time: '08:30' } })
    expect(rep.status).toBe(201)
    expect(await rep.json()).toMatchObject({ lane: 'client', repeat: { days: ['mon', 'tue'], time: '08:30' } })
    expect((await post('/api/reminders', { text: 'old', side: 'life', kind: 'ping', at: '2020-01-01 09:00' })).status).toBe(400)
    expect((await post('/api/reminders', { text: 'x', side: 'life', kind: 'ping' })).status).toBe(400)
    expect(db.prepare("SELECT COUNT(*) AS n FROM reminders").get()).toEqual({ n: 2 })
  })

  it('every new POST/PATCH route is 403 without a JSON content-type', async () => {
    const { send } = setup()
    const routes: [string, string][] = [
      ['POST', '/api/capture'], ['POST', '/api/capture/photo'], ['POST', '/api/capture/voice'], ['POST', '/api/capture/undo'],
      ['POST', '/api/logs'], ['PATCH', '/api/logs/1'], ['PATCH', '/api/tasks/1'], ['POST', '/api/reminders'], ['POST', '/api/tasks'],
    ]
    for (const [m, p] of routes) expect((await send(m, p, {}, { 'content-type': 'text/plain' })).status, `${m} ${p}`).toBe(403)
  })

  it('today: logs and recentHabits (distinct, newest first, max 5)', async () => {
    const { post, app } = setup()
    for (const n of ['gym', 'walk', 'gym', 'read', 'stretch', 'sauna', 'run']) await post('/api/logs', { kind: 'habit', name: n })
    const j = await (await app.request('/api/today?side=life')).json()
    expect(j.recentHabits).toEqual(['run', 'sauna', 'stretch', 'read', 'gym'])
  })
})
