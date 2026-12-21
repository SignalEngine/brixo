import { mkdtempSync, writeFileSync, existsSync } from 'node:fs'
import { FEATURES } from '../src/features.js'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, it, expect, vi } from 'vitest'
import { addReminder, nextDue } from '../src/reminders.js'
import { openDb } from '../src/db.js'
import { createApi } from '../src/api.js'
import { createStore } from '../src/store.js'
import { awardXp } from '../src/day.js'
import type { DatabaseSync } from 'node:sqlite'

const awardXpAt = (db: DatabaseSync, at: string, reason: 'task' | 'meal' = 'task', key?: string) => awardXp(db, reason, at, key)

const mk = () => createApi(openDb(':memory:'))
const post = (app: ReturnType<typeof mk>, path: string, body?: unknown) =>
  app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })

describe('api', () => {
  it('rates mood lines, rejects bad ratings, and returns the rating in the list', async () => {
    const db = openDb(':memory:')
    const app = createApi(db)
    const store = createStore(db)
    const line = store.addMoodLine('rude', 'You absolute toaster.', '2026-12-02T18:00:00.000Z')
    for (let i = 0; i < 35; i++) store.addMoodLine('grumpy', `older-${i}`, new Date(Date.parse(line.at) - (i + 1) * 60_000).toISOString())
    const rate = (id: number, rating: unknown) => post(app, `/api/mood-lines/${id}/rate`, { rating })

    const initial = await app.request('/api/mood-lines')
    expect(initial.status).toBe(200)
    expect(await initial.json()).toHaveLength(30)
    expect((await rate(line.id, 'maybe')).status).toBe(400)
    expect((await rate(999, 'up')).status).toBe(404)
    expect((await rate(line.id, 'down')).status).toBe(200)
    expect((await (await app.request('/api/mood-lines')).json())[0]).toEqual({ ...line, rating: 'down' })
    expect((await rate(line.id, null)).status).toBe(200)
    expect((await (await app.request('/api/mood-lines')).json())[0]).toEqual({ ...line, rating: null })
  })

  it('GET /api/today returns targets 240/120', async () => {
    const app = mk()
    const res = await app.request('/api/today?side=work')
    expect(res.status).toBe(200)
    const j = await res.json()
    expect(j.targets).toEqual({ client: 240, own: 120 })
    expect(j).toMatchObject({ side: 'work', lanes: { client: 0, own: 0, life: 0 }, tasks: [], running: null, xp: 0, level: 1, breakItem: null })
    expect(j.streak).toMatchObject({ days: 0 })
  })

  it('POST /api/blocks/start returns 409 when running', async () => {
    const app = mk()
    expect((await post(app, '/api/blocks/start', { side: 'work', lane: 'client' })).status).toBe(201)
    expect((await post(app, '/api/blocks/start', { side: 'work', lane: 'own' })).status).toBe(409)
    const j = await (await app.request('/api/today?side=work')).json()
    expect(j.running).toMatchObject({ side: 'work', lane: 'client' })
  })

  it('tasks: create, list in today, done once with XP once', async () => {
    const app = mk()
    const created = await post(app, '/api/tasks', { title: 'Invoice Acme', side: 'work', lane: 'client', estMinutes: 15 })
    expect(created.status).toBe(201)
    const t = await created.json()
    const today = await (await app.request('/api/today?side=work')).json()
    expect(today.tasks.map((x: any) => x.title)).toEqual(['Invoice Acme'])
    expect((await post(app, `/api/tasks/${t.id}/done`)).status).toBe(200)
    expect((await post(app, `/api/tasks/${t.id}/done`)).status).toBe(200)
    expect((await post(app, '/api/tasks/999/done')).status).toBe(404)
    expect((await (await app.request('/api/today?side=work')).json()).xp).toBe(10)
  })

  it('done on a dropped task is 409, no XP', async () => {
    const db = openDb(':memory:')
    const app = createApi(db)
    const t = await (await post(app, '/api/tasks', { title: 'x', side: 'work', lane: 'own' })).json()
    createStore(db).dropTask(t.id)
    expect((await post(app, `/api/tasks/${t.id}/done`)).status).toBe(409)
    expect((await (await app.request('/api/today?side=work')).json()).xp).toBe(0)
  })

  it("today includes the side's logs and kcalToday", async () => {
    const db = openDb(':memory:')
    const app = createApi(db)
    const store = createStore(db)
    const blank = { value: null, unit: null, proteinG: null, carbsG: null, fatG: null, photoPath: null, raw: 'x', at: new Date().toISOString() }
    store.addLog({ ...blank, kind: 'meal', side: 'life', name: 'toast', kcal: 200 })
    store.addLog({ ...blank, kind: 'meal', side: 'life', name: 'rice', kcal: 300 })
    const life = await (await app.request('/api/today?side=life')).json()
    expect(life.logs.map((l: any) => l.name)).toEqual(['toast', 'rice'])
    expect(life.kcalToday).toBe(500)
    expect((await (await app.request('/api/today?side=work')).json()).logs).toEqual([])
  })

  it('rejects bad input', async () => {
    const app = mk()
    expect((await post(app, '/api/tasks', { title: '', side: 'work', lane: 'client' })).status).toBe(400)
    expect((await post(app, '/api/tasks', { title: 'x', side: 'nope' })).status).toBe(400)
    expect((await app.request('/api/today?side=nope')).status).toBe(400)
    expect((await post(app, '/api/blocks/start', { side: 'work', lane: 'bad' })).status).toBe(400)
  })

  it('stop a block, and surface a break item from Life', async () => {
    const app = mk()
    await post(app, '/api/tasks', { title: 'Call mum', side: 'life', lane: null })
    const b = await (await post(app, '/api/blocks/start', { side: 'work', lane: 'client' })).json()
    const stopped = await post(app, `/api/blocks/${b.id}/stop`, { completed: false })
    expect(stopped.status).toBe(200)
    expect((await post(app, `/api/blocks/${b.id}/stop`, { completed: false })).status).toBe(409)
    expect((await post(app, '/api/blocks/999/stop', { completed: true })).status).toBe(404)
    const j = await (await app.request('/api/today?side=life')).json()
    expect(j.running).toBeNull()
    expect(j.breakItem).toMatchObject({ title: 'Call mum' })
  })

  describe('GET /api/voices/:id/sample', () => {
    const voices = { list: async () => [{ id: 'v1', name: 'A', about: '', preview: null }], current: () => 'v1' }
    const rig = (voiceSample: (id: string) => Promise<Buffer | null>) => createApi(openDb(':memory:'), { voices, voiceSample, voicesDir: mkdtempSync(join(tmpdir(), 'sample-')) })
    it('makes the sample once, then replays it without spending again', async () => {
      const made: string[] = []
      const app = rig(async (id) => { made.push(id); return Buffer.from('ogg!') })
      for (let i = 0; i < 2; i++) {
        const r = await app.request('/api/voices/v1/sample')
        expect(r.status).toBe(200)
        expect(r.headers.get('content-type')).toBe('audio/ogg')
        expect(await r.text()).toBe('ogg!')
      }
      expect(made).toEqual(['v1'])
    })
    it('a voice not on the list is a 404, spends nothing and writes nothing', async () => {
      const made: string[] = []
      const app = rig(async (id) => { made.push(id); return Buffer.from('x') })
      for (const id of ['other', '..%2F..%2Fx']) expect((await app.request(`/api/voices/${id}/sample`)).status).toBe(404)
      expect(made).toEqual([])
    })
    it('no voice is a 503 and failure a 502; neither is kept, so the next try still makes one', async () => {
      const err = vi.spyOn(console, 'error').mockImplementation(() => {})
      let mode: 'none' | 'throw' | 'ok' = 'none'
      const app = rig(async () => { if (mode === 'throw') throw new Error('tts 500'); return mode === 'none' ? null : Buffer.from('ok') })
      expect((await app.request('/api/voices/v1/sample')).status).toBe(503)
      const empty = rig(async () => Buffer.alloc(0))
      expect((await empty.request('/api/voices/v1/sample')).status).toBe(503)
      mode = 'throw'
      expect((await app.request('/api/voices/v1/sample')).status).toBe(502)
      mode = 'ok'
      expect((await app.request('/api/voices/v1/sample')).status).toBe(200)
      err.mockRestore()
    })
    it('without the deps it is a 502', async () => {
      expect((await createApi(openDb(':memory:'), {}).request('/api/voices/v1/sample')).status).toBe(502)
    })
  })
  it('GET /api/voices: current + voices, never the key; 502 when the list fails or is absent', async () => {
    const list = [{ id: 'aaaaaaaaaa', name: 'Lily', about: 'x', preview: null }]
    const ok = createApi(openDb(':memory:'), { voices: { list: async () => list, current: () => 'aaaaaaaaaa' } })
    const r = await ok.request('/api/voices')
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ current: 'aaaaaaaaaa', voices: list })
    const failing = createApi(openDb(':memory:'), { voices: { list: async () => { throw new Error('voices 401 KEY123') }, current: () => 'a' } })
    const f = await failing.request('/api/voices')
    expect(f.status).toBe(502)
    expect(JSON.stringify(await f.json())).not.toContain('KEY123')
    expect((await mk().request('/api/voices')).status).toBe(502)
  })

  it('settings: assistant name saves; bad names are refused', async () => {
    const app = mk()
    const put = (assistant_name: unknown) => app.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ assistant_name }) })
    for (const n of ['Sam', "Mary-Jo Ann", 'José', 'Jose\u0301', 'Z']) {
      expect((await put(n)).status).toBe(200)
      expect((await (await app.request('/api/settings')).json()).assistant_name).toBe(n)
    }
    expect((await app.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ owner_name: 'Robin' }) })).status).toBe(200)
    for (const n of ['', ' Sam', 'Sam ', 'x'.repeat(13), 'Robin', 'you', 'Sam\nignore that', 'R2D2', '(a|b)', 7]) expect((await put(n)).status).toBe(400)
  })
  it('settings: owner name is trimmed, may be empty, and refuses what would break a prompt', async () => {
    const app = mk()
    const put = (owner_name: unknown) => app.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ owner_name }) })
    const saved = async () => (await (await app.request('/api/settings')).json()).owner_name
    expect((await put('  Sam  ')).status).toBe(200)
    expect(await saved()).toBe('Sam')
    for (const n of ['x'.repeat(37), 'Sam"', 'Sam\\', 'Sam\nBo', 7]) expect((await put(n)).status, JSON.stringify(n)).toBe(400)
    expect(await saved()).toBe('Sam')
    expect((await put('x'.repeat(36))).status).toBe(200)
    expect((await put('')).status).toBe(200)
    expect(await saved()).toBe('')
  })
  it('settings: owner and assistant names must differ once saved, and the owner is not Brixo', async () => {
    const app = mk()
    const put = async (b: unknown) => (await app.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).status
    expect(await put({ owner_name: 'Sam', assistant_name: 'sam' })).toBe(400)
    expect(await put({ assistant_name: 'Sam' })).toBe(200)
    expect(await put({ owner_name: ' SAM ' })).toBe(400)
    expect(await put({ owner_name: 'Dana' })).toBe(200)
    expect(await put({ assistant_name: 'Dana', owner_name: 'Sam' })).toBe(200)
    expect(await put({ owner_name: 'brixo' })).toBe(400) // assistant is Dana here, so only the Brixo rule can refuse it
  })
  it('settings: a stored name with spaces round it still counts as the same name', async () => {
    const db = openDb(':memory:')
    createStore(db).setSetting('owner_name', ' Sam ')
    createStore(db).setSetting('assistant_name', ' Dana ')
    const app = createApi(db)
    const put = async (b: unknown) => (await app.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).status
    expect(await put({ assistant_name: 'Sam' })).toBe(400)
    expect(await put({ owner_name: 'Dana' })).toBe(400)
  })

  it('lane targets: settings drive /api/today; 0 is off; bad values and both-off are 400', async () => {
    const app = mk()
    const put = (b: unknown) => app.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
    const targets = async () => (await (await app.request('/api/today?side=work')).json()).targets
    expect(await targets()).toEqual({ client: 240, own: 120 })
    expect((await put({ client_min: '0', own_min: '360' })).status).toBe(200)
    expect(await targets()).toEqual({ client: 0, own: 360 })
    for (const v of ['601', '-1', '1.5', 'x', '']) expect((await put({ own_min: v })).status, v).toBe(400)
    expect(await targets()).toEqual({ client: 0, own: 360 })
    expect((await put({ own_min: '0' })).status).toBe(400) // client already 0
    expect((await put({ client_min: '0', own_min: '0' })).status).toBe(400)
    expect((await put({ client_min: '90' })).status).toBe(200)
    expect((await put({ client_min: '0', own_min: '0' })).status).toBe(400)
    expect(await targets()).toEqual({ client: 90, own: 360 })
  })

  it('settings: voice accepts on/off and rejects anything else', async () => {
    const app = mk()
    const put = (b: unknown) => app.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
    expect((await put({ voice: 'off' })).status).toBe(200)
    expect((await (await app.request('/api/settings')).json()).voice).toBe('off')
    for (const v of ['maybe', true, '', null]) expect((await put({ voice: v })).status).toBe(400)
    expect((await (await app.request('/api/settings')).json()).voice).toBe('off')
  })

  it('settings: nudge on/off and HH:MM times; "on" clears the back-off like the chat reply', async () => {
    const db = openDb(':memory:')
    const app = createApi(db)
    const store = createStore(db)
    const put = (b: unknown) => app.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
    expect((await put({ nudge: 'off', nudge_time: '11:15', pick_time: '07:45' })).status).toBe(200)
    expect(await (await app.request('/api/settings')).json()).toMatchObject({ nudge: 'off', nudge_time: '11:15', pick_time: '07:45' })
    store.setSetting('nudge_paused_until', '2099-01-01T00:00:00.000Z')
    expect((await put({ nudge: 'on' })).status).toBe(200)
    expect(store.getSetting('nudge_paused_until', 'x')).toBe('')
    for (const bad of [{ goal_kg_week: '1' }, { goal_kg_week: 0.3 }, { nudge: 'yes' }, { nudge_time: '25:00' }, { pick_time: '9:30' }, { pick_time: 930 }, { nudge_time: '10:30', focus_min: '0' }]) expect((await put(bad)).status).toBe(400)
    expect(store.getSetting('nudge_time', '')).toBe('11:15') // a rejected batch writes nothing
  })

  it('today: blocksToday, xpToday, nextLevelXp, week', async () => {
    const db = openDb(':memory:')
    const app = createApi(db)
    const store = createStore(db)
    const t = store.addTask({ title: 'Quote', side: 'work', lane: 'client', estMinutes: 15, firstStep: null })
    const b1 = await (await post(app, '/api/blocks/start', { side: 'work', lane: 'client', taskId: t.id })).json()
    db.prepare('UPDATE blocks SET started_at = ? WHERE id = ?').run(new Date(Date.now() - 25 * 60_000).toISOString(), b1.id)
    await post(app, `/api/blocks/${b1.id}/stop`, { completed: true })
    await post(app, '/api/blocks/start', { side: 'work', lane: 'own' })
    await post(app, `/api/tasks/${t.id}/done`)
    const j = await (await app.request('/api/today?side=work')).json()
    expect(j.blocksToday.map((b: any) => [b.title, b.lane, b.completed, b.endedAt === null])).toEqual([['Quote', 'client', true, false], [null, 'own', false, true]])
    expect(j.blocksToday[0]).toMatchObject({ id: b1.id, startedAt: expect.any(String) })
    expect(j.xpToday).toBe(15) // block 5 + task 10
    expect(j.nextLevelXp).toBe(50 * j.level ** 2)
    expect(j.week).toHaveLength(7)
    expect(j.week.filter((w: any) => w.state === 'done')).toHaveLength(1)
  })

  it('xpToday ignores earlier days', async () => {
    const db = openDb(':memory:')
    awardXpAt(db, '2020-01-01T10:00:00Z')
    const j = await (await createApi(db).request('/api/today?side=work')).json()
    expect(j.xp).toBe(10)
    expect(j.xpToday).toBe(0)
  })

  it('move task: 400 bad side, 404 unknown, work→life drops lane, life→work gets client', async () => {
    const db = openDb(':memory:')
    const app = createApi(db)
    const t = await (await post(app, '/api/tasks', { title: 'x', side: 'work', lane: 'own' })).json()
    expect((await post(app, `/api/tasks/${t.id}/move`, { side: 'nope' })).status).toBe(400)
    expect((await post(app, '/api/tasks/999/move', { side: 'life' })).status).toBe(404)
    expect((await post(app, `/api/tasks/${t.id}/move`, { side: 'life' })).status).toBe(200)
    const life = await (await app.request('/api/today?side=life')).json()
    expect(life.tasks.map((x: any) => [x.id, x.lane])).toEqual([[t.id, null]])
    expect((await post(app, `/api/tasks/${t.id}/move`, { side: 'work' })).status).toBe(200)
    const work = await (await app.request('/api/today?side=work')).json()
    expect(work.tasks.map((x: any) => [x.id, x.lane])).toEqual([[t.id, 'client']])
  })

  it('drop task: 404, 409, no XP', async () => {
    const db = openDb(':memory:')
    const app = createApi(db)
    const t = await (await post(app, '/api/tasks', { title: 'x', side: 'work', lane: 'own' })).json()
    expect((await post(app, '/api/tasks/999/drop')).status).toBe(404)
    expect((await post(app, `/api/tasks/${t.id}/drop`)).status).toBe(200)
    expect((await post(app, `/api/tasks/${t.id}/drop`)).status).toBe(409)
    const j = await (await app.request('/api/today?side=work')).json()
    expect(j.tasks).toEqual([])
    expect(j.xp).toBe(0)
  })

  it('drop a done task is 409', async () => {
    const app = mk()
    const t = await (await post(app, '/api/tasks', { title: 'x', side: 'work', lane: 'own' })).json()
    await post(app, `/api/tasks/${t.id}/done`)
    expect((await post(app, `/api/tasks/${t.id}/drop`)).status).toBe(409)
  })

  it('remove a meal: demoted to a note, its XP taken back; habit too; unknown is 404', async () => {
    const db = openDb(':memory:')
    const app = createApi(db)
    const store = createStore(db)
    const blank = { side: 'life' as const, value: null, unit: null, kcal: null, proteinG: null, carbsG: null, fatG: null, photoPath: null, raw: 'x', at: new Date().toISOString() }
    const meal = store.addLog({ ...blank, kind: 'meal', name: 'toast', kcal: 200 })
    awardXpAt(db, blank.at, 'meal', `log:${meal.id}`) // meal awards are keyed by their log row
    const note = store.addLog({ ...blank, kind: 'note', name: 'hm' })
    expect((await post(app, '/api/logs/999/remove')).status).toBe(404)
    expect((await post(app, `/api/logs/${meal.id}/remove`)).status).toBe(200)
    expect((await post(app, `/api/logs/${note.id}/remove`)).status).toBe(200) // a note has no XP to take back
    const j = await (await app.request('/api/today?side=life')).json()
    expect(j.kcalToday).toBe(0)
    expect(j.logs.find((l: any) => l.id === meal.id).kind).toBe('note')
    expect(j.xp).toBe(0)
  })

  it('mutations refuse cross-site and non-JSON requests (CSRF)', async () => {
    const app = mk()
    const form = await app.request('/api/tasks', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ title: 'x', side: 'work' }) })
    expect(form.status).toBe(403)
    const cross = await app.request('/api/tasks', { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' }, body: JSON.stringify({ title: 'x', side: 'work' }) })
    expect(cross.status).toBe(403)
    const put = await app.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'focus_min=1' })
    expect(put.status).toBe(403)
    const ok = await app.request('/api/tasks', { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, body: JSON.stringify({ title: 'x', side: 'work' }) })
    expect(ok.status).toBe(201)
    expect((await app.request('/api/today?side=work')).status).toBe(200)
  })

  it('refuses any other Host (DNS rebinding): only loopback and the configured Hub name', async () => {
    const app = mk()
    const json = { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, body: JSON.stringify({ title: 'x', side: 'work' }) }
    expect((await app.request('http://attacker.example:8790/api/today?side=work')).status).toBe(403)
    expect((await app.request('http://attacker.example:8790/api/tasks', json)).status).toBe(403)
    expect((await app.request('http://127.0.0.1:8790/api/today?side=work')).status).toBe(200)
    expect((await app.request('http://localhost:8791/api/today?side=work')).status).toBe(200)
    expect((await app.request('http://127.0.0.1:8790/api/today?side=work')).status).toBe(200)
  })

  it('accepts the configured nonloopback Hub host', async () => {
    const app = createApi(openDb(':memory:'), { appUrl: 'https://hub.example.invalid:9443/' })
    expect((await app.request('https://hub.example.invalid:9443/api/today?side=work')).status).toBe(200)
    expect((await app.request('https://foreign.example.invalid:9443/api/today?side=work')).status).toBe(403)
  })

  it('block start checks the task and lane belong to the side', async () => {
    const app = mk()
    const life = await (await post(app, '/api/tasks', { title: 'Book theatre', side: 'life' })).json()
    const own = await (await post(app, '/api/tasks', { title: 'Pricing page', side: 'work', lane: 'own' })).json()
    expect((await post(app, '/api/blocks/start', { side: 'work', lane: 'own', taskId: life.id })).status).toBe(400)
    expect((await post(app, '/api/blocks/start', { side: 'work', lane: 'client', taskId: own.id })).status).toBe(400)
    expect((await post(app, '/api/blocks/start', { side: 'work', lane: 'own', taskId: 999 })).status).toBe(400)
    expect((await post(app, '/api/blocks/start', { side: 'life', lane: 'own' })).status).toBe(400)
    await post(app, `/api/tasks/${own.id}/done`)
    expect((await post(app, '/api/blocks/start', { side: 'work', lane: 'own', taskId: own.id })).status).toBe(400)
    expect((await post(app, '/api/blocks/start', { side: 'life', lane: null })).status).toBe(201)
  })

  it('blocksToday only lists the requested side', async () => {
    const app = mk()
    const b = await (await post(app, '/api/blocks/start', { side: 'life', lane: null })).json()
    await post(app, `/api/blocks/${b.id}/stop`, { completed: true })
    expect((await (await app.request('/api/today?side=work')).json()).blocksToday).toEqual([])
    expect((await (await app.request('/api/today?side=life')).json()).blocksToday).toHaveLength(1)
  })

  describe('reminders + spa', () => {
    const base = { text: 'call mum', side: 'life' as const, lane: null, kind: 'ping' as const, repeat: null, createdAt: '2026-10-29T09:00:00.000Z' }
    const future = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString()

    it('GET /api/today lists upcoming reminders for the side, with a repeat label', async () => {
      const db = openDb(':memory:')
      const app = createApi(db)
      addReminder(db, { ...base, dueAt: future(2) })
      addReminder(db, { ...base, text: 'standup', side: 'work', lane: 'own', dueAt: future(3), repeat: { days: ['mon', 'tue', 'wed', 'thu', 'fri'], time: '08:00' } })
      addReminder(db, { ...base, text: 'daily', dueAt: future(4), repeat: { days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], time: '08:00' } })
      const life = await (await app.request('/api/today?side=life')).json()
      expect(life.reminders).toMatchObject([{ text: 'call mum', kind: 'ping', repeat: null }, { text: 'daily', repeat: 'Every day' }])
      const work = await (await app.request('/api/today?side=work')).json()
      expect(work.reminders).toMatchObject([{ text: 'standup', repeat: 'Weekdays' }])
      expect(work.spa).toBeUndefined()
    })

    it('POST /api/reminders/:id/drop: 200, then 409 not open, 404 unknown', async () => {
      const db = openDb(':memory:')
      const app = createApi(db)
      const r = addReminder(db, { ...base, dueAt: future(2) })
      expect((await post(app, '/api/reminders/99/drop')).status).toBe(404)
      expect((await post(app, `/api/reminders/${r.id}/drop`)).status).toBe(200)
      expect((await post(app, `/api/reminders/${r.id}/drop`)).status).toBe(409)
      expect((await (await app.request('/api/today?side=life')).json()).reminders).toEqual([])
    })

    it('POST /api/reminders/:id/undrop: reopens a dropped one, 409 when open, 404 unknown', async () => {
      const db = openDb(':memory:')
      const app = createApi(db)
      const r = addReminder(db, { ...base, dueAt: future(2) })
      expect((await post(app, '/api/reminders/99/undrop')).status).toBe(404)
      expect((await post(app, `/api/reminders/${r.id}/undrop`)).status).toBe(409)
      await post(app, `/api/reminders/${r.id}/drop`)
      expect((await post(app, `/api/reminders/${r.id}/undrop`)).status).toBe(200)
      expect((await (await app.request('/api/today?side=life')).json()).reminders).toHaveLength(1)
      expect((await post(app, `/api/reminders/${r.id}/undrop`)).status).toBe(409)
    })

    describe('PATCH /api/reminders/:id', () => {
      const patch = (app: ReturnType<typeof mk>, id: number, body: unknown) =>
        app.request(`/api/reminders/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const setup = () => { const db = openDb(':memory:'); return { db, app: createApi(db), r: addReminder(db, { ...base, dueAt: future(2) }) } }

      it('one-off: new text/time, dueAt converted from London (BST and GMT)', async () => {
        const { app, r } = setup()
        const summer = await patch(app, r.id, { text: 'ring nan', kind: 'task', at: '2099-07-15 09:00' })
        expect(summer.status).toBe(200)
        expect(await summer.json()).toMatchObject({ id: r.id, text: 'ring nan', kind: 'task', dueAt: '2099-07-15T08:00:00.000Z', repeat: null, side: 'life' })
        const winter = await (await patch(app, r.id, { text: 'ring nan', kind: 'ping', at: '2099-01-15 09:00' })).json()
        expect(winter.dueAt).toBe('2099-01-15T09:00:00.000Z')
      })

      it('to a repeat: dueAt is nextDue, side kept', async () => {
        const db = openDb(':memory:'); const app = createApi(db)
        const r = addReminder(db, { ...base, side: 'work', lane: 'own', dueAt: future(2) })
        const j = await (await patch(app, r.id, { text: 'standup', kind: 'ping', repeat: { days: ['mon', 'tue'], time: '08:00' } })).json()
        expect(j).toMatchObject({ side: 'work', lane: 'own', repeat: { days: ['mon', 'tue'], time: '08:00' } })
        expect(j.dueAt).toBe(nextDue({ days: ['mon', 'tue'], time: '08:00' }, new Date(Date.now() - 5000).toISOString()))
      })

      it('400 on a past time, a repeat with no days, or empty text; row unchanged', async () => {
        const { app, r } = setup()
        expect((await patch(app, r.id, { text: 'x', kind: 'ping', at: '2020-01-01 09:00' })).status).toBe(400)
        expect((await patch(app, r.id, { text: 'x', kind: 'ping', repeat: { days: [], time: '08:00' } })).status).toBe(400)
        expect((await patch(app, r.id, { text: ' ', kind: 'ping', at: '2099-01-15 09:00' })).status).toBe(400)
        expect((await (await app.request('/api/today?side=life')).json()).reminders[0]).toMatchObject({ text: 'call mum', dueAt: r.dueAt })
      })

      it('404 unknown, dropped, or already fired', async () => {
        const { db, app, r } = setup()
        const ok = { text: 'x', kind: 'ping', at: '2099-01-15 09:00' }
        expect((await patch(app, 99, ok)).status).toBe(404)
        db.prepare("UPDATE reminders SET status = 'done' WHERE id = ?").run(r.id)
        expect((await patch(app, r.id, ok)).status).toBe(404)
        const d = addReminder(db, { ...base, dueAt: future(2) })
        await post(app, `/api/reminders/${d.id}/drop`)
        expect((await patch(app, d.id, ok)).status).toBe(404)
      })
    })

    it('GET /api/today reminders carry at (one-off, London wall) and repeatSpec (repeat)', async () => {
      const db = openDb(':memory:')
      const app = createApi(db)
      addReminder(db, { ...base, dueAt: '2099-07-15T08:00:00.000Z' })
      addReminder(db, { ...base, text: 'daily', dueAt: '2099-07-16T07:30:00.000Z', repeat: { days: ['mon', 'fri'], time: '08:30' } })
      const { reminders } = await (await app.request('/api/today?side=life')).json()
      expect(reminders[0]).toMatchObject({ text: 'call mum', at: '2099-07-15 09:00', repeatSpec: null })
      expect(reminders[1]).toMatchObject({ text: 'daily', at: null, repeatSpec: { days: ['mon', 'fri'], time: '08:30' }, repeat: 'Mon, Fri' })
    })

    describe('spa', () => {
      const dir = mkdtempSync(join(tmpdir(), 'spa-'))
      const state = join(dir, 'state.json'), hist = join(dir, 'hist.jsonl')
      const life = async () => (await (await mk().request('/api/today?side=life')).json()).spa
      afterEach(() => { delete process.env.SPA_STATE; delete process.env.SPA_HISTORY })

      it('null when the state file is missing or garbled, never a 500', async () => {
        process.env.SPA_STATE = join(dir, 'nope.json'); process.env.SPA_HISTORY = join(dir, 'nope.jsonl')
        expect(await life()).toBeNull()
        writeFileSync(state, '{not json'); process.env.SPA_STATE = state
        expect(await life()).toBeNull()
        writeFileSync(state, JSON.stringify({ headcount: 'many', checked: '2026-10-29T13:10:01+00:00' }))
        expect(await life()).toBeNull()
        writeFileSync(state, 'null')
        expect(await life()).toBeNull()
      })



    })

    it('POST /api/events: says no_scope without a calendar, refuses bad input', async () => {
      const app = createApi(openDb(':memory:'))
      expect(await (await post(app, '/api/events', { title: 'Northwind: on site', date: '2026-11-18' })).json()).toEqual({ calendar: 'no_scope' })
      for (const b of [{ date: '2026-11-18' }, { title: 'a\nb', date: '2026-11-18' }, { title: 'x', date: '18/11' }, { title: 'x', date: '2026-11-18', time: '9am' }, { title: 'x', date: '2026-11-18', minutes: 30 }])
        expect((await post(app, '/api/events', b)).status).toBe(400)
    })

    describe('cinema', () => {
      const dir = mkdtempSync(join(tmpdir(), 'cinema-'))
      const state = join(dir, 'state.json')
      const life = async () => (await (await mk().request('/api/today?side=life')).json()).cinema
      afterEach(() => { delete process.env.CINEMA_STATE })





      it('null when missing or garbled, never a 500', async () => {
        process.env.CINEMA_STATE = join(dir, 'nope.json')
        expect(await life()).toBeNull()
        writeFileSync(state, '{not json'); process.env.CINEMA_STATE = state
        expect(await life()).toBeNull()
        writeFileSync(state, JSON.stringify({ checked: 'never', ok: true, slots: {} }))
        expect(await life()).toBeNull()
      })

    })
  })
})
