import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { AT, setup, tmp } from './partFakes.js'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fakeAi } from './fakes.js'
import { addTurn } from '../src/turns.js'

afterEach(() => vi.unstubAllEnvs())
const WORDS = 'design me something like a Christmas ornament'

const OWNER = (on: boolean): Record<string, string> => (on ? { 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' } : { 'tailscale-user-login': 'other@github', 'x-forwarded-for': '100.9.9.9' })

function rig(owner = true) {
  const s = setup()
  const app = createApi(s.store.db, { ai: fakeAi(), partJobs: s.jobs, rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } })
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { ...OWNER(owner), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })
  return { ...s, app, call }
}
const toDesign = async (r: ReturnType<typeof rig>) => {
  await r.jobs.start({ words: WORDS, at: AT })
  r.jobs.answer(1, 'star'); await r.jobs.answer(1, 'small').done
  await r.jobs.makeHere(1).done
}

describe('the desk asks for a call', () => {
  const desk = () => {
    const s = setup({ canCall: () => true, ping: async (job, text) => void pings.push({ job: job.id, text }) })
    const pings: { job: number; text: string }[] = []
    const asked = vi.fn()
    const app = createApi(s.store.db, { ai: fakeAi(), partJobs: s.jobs, deskAsked: asked, rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } })
    const call = (method: string, path: string, body?: unknown) => app.request(path, { method, headers: { ...OWNER(true), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })
    const get = async (path: string) => (await call('GET', path)).json()
    return { ...s, pings, asked, call, get }
  }
  const due = async (r: ReturnType<typeof desk>) => {
    await r.jobs.start({ words: WORDS, at: AT })
    r.jobs.answer(1, 'star'); await r.jobs.answer(1, 'small').done
    await r.jobs.makeHere(1).done
    await vi.waitFor(() => expect(r.row(1).call_at).toBeTruthy())
  }
  it('says whether a job is at work and which call is due; only desk=1 counts as the page asking', async () => {
    const r = desk()
    expect(await r.get('/api/part-jobs/call')).toEqual({ busy: false, call: null })
    expect(r.asked).not.toHaveBeenCalled()
    await due(r)
    expect(await r.get('/api/part-jobs/call?desk=1')).toEqual({ busy: false, call: { id: 1, at: r.row(1).call_at } })
    expect(r.asked).toHaveBeenCalledTimes(1)
  })
  it('the feature off closes it', async () => {
    vi.stubEnv('HUB_FEATURES', 'work')
    expect((await desk().call('GET', '/api/part-jobs/call?desk=1')).status).toBe(404)
  })
  it('an answer in the app is recorded and drops the call; a refused one is not', async () => {
    const r = desk()
    await due(r)
    const answered = vi.spyOn(r.jobs, 'answered')
    expect((await r.call('POST', '/api/part-jobs/1/use', {})).status).toBe(409)
    expect(answered).not.toHaveBeenCalled()
    expect((await r.call('POST', '/api/part-jobs/1/approve', {})).status).toBe(200)
    expect(answered).toHaveBeenCalledWith(1)
  })
  it('a done card closed unsaved sends the notice once; after Save it sends none', async () => {
    const r = desk()
    await due(r)
    r.store.db.prepare("UPDATE part_jobs SET status = 'done', unsaved_since = ? WHERE id = 1").run(AT)
    expect((await r.call('POST', '/api/part-jobs/1/unsaved', {})).status).toBe(204)
    expect((await r.call('POST', '/api/part-jobs/1/unsaved', {})).status).toBe(204)
    expect(r.pings).toHaveLength(1)
    r.store.db.prepare('UPDATE part_jobs SET unsaved_since = ? WHERE id = 1').run(AT)
    await r.call('POST', '/api/part-jobs/1/saved', {})
    await r.call('POST', '/api/part-jobs/1/unsaved', {})
    expect(r.pings).toHaveLength(1)
  })
})

describe('part-jobs routes', () => {
  it('a caller who is not the owner gets 403 on every route and nothing runs', async () => {
    const r = rig(false)
    for (const [m, p, b] of [['GET', '/api/part-jobs'], ['GET', '/api/part-jobs/ready'], ['POST', '/api/part-jobs', { text: WORDS }], ['GET', '/api/part-jobs/1'], ['POST', '/api/part-jobs/1/answer', { text: 'x' }], ['POST', '/api/part-jobs/1/approve'], ['GET', '/api/part-jobs/1/file/look'], ['POST', '/api/part-jobs/1/talk', { text: 'x' }], ['POST', '/api/part-jobs/1/use'], ['POST', '/api/part-jobs/1/idea', { text: 'x' }], ['POST', '/api/part-jobs/1/answers/0', { text: 'x' }], ['POST', '/api/part-jobs/1/keep'], ['GET', '/api/part-jobs/1/file/brief'], ['GET', '/api/part-jobs/call?desk=1'], ['POST', '/api/part-jobs/1/saved'], ['POST', '/api/part-jobs/1/unsaved']] as const)
      expect((await r.call(m, p, b)).status, `${m} ${p}`).toBe(403)
    expect(r.run).not.toHaveBeenCalled()
  })
  it('no job engine = 503', async () => {
    const app = createApi(openDb(':memory:'), { ai: fakeAi(), rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } })
    expect((await app.request('/api/part-jobs', { headers: OWNER(true) })).status).toBe(503)
    // The call routes have their own gate line: without it they would fail with a 500.
    for (const [method, p] of [['GET', '/api/part-jobs/call?desk=1'], ['POST', '/api/part-jobs/1/saved'], ['POST', '/api/part-jobs/1/unsaved']] as const)
      expect((await app.request(p, { method, headers: { ...OWNER(true), 'content-type': 'application/json' }, ...(method === 'POST' ? { body: '{}' } : {}) })).status, p).toBe(503)
  })
  it('the engineer extra off = the route is closed', async () => {
    vi.stubEnv('HUB_FEATURES', 'work')
    const r = rig()
    expect((await r.call('GET', '/api/part-jobs')).status).not.toBe(200)
  })
  it('POST makes a thinking job at once (202); the first question arrives later', async () => {
    const r = rig()
    const res = await r.call('POST', '/api/part-jobs', { text: WORDS })
    expect(res.status).toBe(202)
    const j = (await res.json()).job
    expect(j).toMatchObject({ id: 1, status: 'thinking' })
    await vi.waitFor(() => expect(r.row(1).status).toBe('question'))
    const got = await (await r.call('GET', '/api/part-jobs/1')).json()
    expect(got.job).toMatchObject({ status: 'question', waiting: 'What shape?' })
  })
  it('bad text is 400, a missing id is 404, a photo that was not sent by the owner is 400', async () => {
    const r = rig()
    expect((await r.call('POST', '/api/part-jobs', { text: '' })).status).toBe(400)
    expect((await r.call('POST', '/api/part-jobs', { text: 'x'.repeat(1001) })).status).toBe(400)
    r.store.db.prepare("INSERT INTO lily_turns (at, source, who, text, media) VALUES (?, 'telegram', 'james', '', ?)").run('2026-12-24T09:00:00.000Z', JSON.stringify([{ kind: 'photo', path: '/data/photos/fwd.jpg', foreign: true }]))
    expect((await r.call('POST', '/api/part-jobs', { text: WORDS, photo: '/data/photos/fwd.jpg' })).status).toBe(400) // forwarded: someone else's photo
    expect((await r.call('POST', '/api/part-jobs', { text: WORDS, photo: '/etc/passwd' })).status).toBe(400)
    expect((await r.call('GET', '/api/part-jobs/99')).status).toBe(404)
    expect((await r.call('POST', '/api/part-jobs/99/answer', { text: 'x' })).status).toBe(404)
    expect(r.store.db.prepare('SELECT COUNT(*) AS n FROM part_jobs').get()).toEqual({ n: 0 })
  })
  it('an owner-sent photo is accepted', async () => {
    const r = rig()
    addTurn(r.store.db, { at: AT, source: 'app', who: 'james', text: 'photo', media: [{ kind: 'photo', path: '/data/photos/a.jpg' }] as never })
    expect((await r.call('POST', '/api/part-jobs', { text: WORDS, photo: '/data/photos/a.jpg' })).status).toBe(202)
  })
  it('a wrong-state action is 409 with the plain state; answer works while a question waits', async () => {
    const r = rig()
    await r.jobs.start({ words: WORDS, at: AT })
    const no = await r.call('POST', '/api/part-jobs/1/approve', {})
    expect(no.status).toBe(409)
    expect((await no.json()).reply).toBe("I can't do that right now. It's waiting for your answer.")
    expect((await r.call('POST', '/api/part-jobs/1/answer', {})).status).toBe(400) // no text
    const ok = await r.call('POST', '/api/part-jobs/1/answer', { text: 'star' })
    expect(ok.status).toBe(200)
    expect((await ok.json()).reply).toBe('How big? Small or Big.')
  })
  it('no route shows the folder path', async () => {
    const r = rig()
    await toDesign(r)
    for (const p of ['/api/part-jobs', '/api/part-jobs/1']) {
      const text = await (await r.call('GET', p)).text()
      expect(text).not.toContain(r.root)
      expect(text).not.toMatch(/"dir"/)
    }
  })
  it('file route: only the four names, mapped by code; ../ cannot leave; print needs an integer n', async () => {
    const r = rig()
    await toDesign(r)
    expect((await r.call('GET', '/api/part-jobs/1/file/look')).status).toBe(200)
    expect((await r.call('GET', '/api/part-jobs/1/file/model')).headers.get('content-type')).toContain('model')
    for (const bad of ['brief.md', '..%2Fbrief.md', 'photo', 'view.glb']) expect((await r.call('GET', `/api/part-jobs/1/file/${bad}`)).status, bad).toBe(404)
    expect((await r.call('GET', '/api/part-jobs/1/file/print')).status).toBe(404) // not finished yet
    await r.jobs.approve(1).done
    const p = await r.call('GET', '/api/part-jobs/1/file/print?n=0')
    expect(p.status).toBe(200)
    expect(p.headers.get('content-disposition')).toBe(`attachment; filename="${r.jobs.get(1)!.savedAs[0]}"`) // the same name as the copy on this computer
    for (const n of ['1', '-1', '1.5', 'abc', '../x']) expect((await r.call('GET', `/api/part-jobs/1/file/print?n=${encodeURIComponent(n)}`)).status, n).toBe(404)
  })
  it('ready reports what this computer has', async () => {
    const r = rig()
    expect(await (await r.call('GET', '/api/part-jobs/ready')).json()).toEqual({ ai: true, printEngineer: true, laptop: false, slicer: null, lock: null })
  })
})
describe('part-jobs routes for the tile', () => {
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString('base64')
  it('with no session control a paired caller gets 200 from every route but /laptop', async () => {
    const r = rig()
    await toDesign(r)
    r.scripts.talk = [{ status: 'talk', say: 'Sure.', questions: [], files: [], agreed: 'Taller.' }]
    for (const [m, p, b] of [['GET', '/api/part-jobs'], ['GET', '/api/part-jobs/ready'], ['GET', '/api/part-jobs/1'], ['GET', '/api/part-jobs/1/file/brief'], ['POST', '/api/part-jobs/1/talk', { text: 'taller?' }], ['POST', '/api/part-jobs/1/use', {}], ['POST', '/api/part-jobs/1/answers/0', { text: 'ball' }]] as const) {
      expect((await r.call(m, p, b)).status, `${m} ${p}`).toBeLessThan(300)
      await new Promise((res) => setTimeout(res, 20))
    }
    expect(((await (await r.call('GET', '/api/part-jobs')).json()) as { done: number }).done).toBe(0)
  })
  it('a lost talk turn is 502, a bad answer number 400, a wrong status 409', async () => {
    const r = rig()
    await toDesign(r)
    r.scripts.talk = [{ status: 'failed', say: '', questions: [], files: [] }]
    const lost = await r.call('POST', '/api/part-jobs/1/talk', { text: 'hm' })
    expect([lost.status, ((await lost.json()) as { error: string }).error]).toEqual([502, 'I lost my thread. Say that again?'])
    expect((await r.call('POST', '/api/part-jobs/1/answers/9', { text: 'x' })).status).toBe(400)
    expect((await r.call('POST', '/api/part-jobs/1/use', {})).status).toBe(409)
    expect((await r.call('POST', '/api/part-jobs/1/idea', { text: 'x' })).status).toBe(409)
  })
  it('the brief downloads as brief.txt', async () => {
    const r = rig()
    await toDesign(r)
    const res = await r.call('GET', '/api/part-jobs/1/file/brief')
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="brief.txt"')
    expect(await res.text()).toContain(WORDS)
  })
  it('a photo alone starts a job and lands in its folder; a non-JPEG or two photos are 400', async () => {
    const s = setup()
    const photosDir = tmp()
    const app = createApi(s.store.db, { ai: fakeAi(), partJobs: s.jobs, photosDir, rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } })
    const post = (body: unknown) => app.request('/api/part-jobs', { method: 'POST', headers: { ...OWNER(true), 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const ok = await post({ jpeg: JPEG })
    expect(ok.status).toBe(202)
    expect([s.row(1).words, s.row(1).photo]).toEqual(['Make a part from this photo.', 'photo.jpg'])
    expect(readFileSync(join(s.root, '1', 'photo.jpg')).toString('base64')).toBe(JPEG)
    expect((await post({ jpeg: Buffer.from('nope').toString('base64') })).status).toBe(400)
    expect((await post({ jpeg: JPEG, photo: 'data/photos/x.jpg' })).status).toBe(400)
    expect((await post({})).status).toBe(400)
  })
  it('the engineer switched off has none of the new routes', async () => {
    vi.stubEnv('HUB_FEATURES', 'none')
    const r = rig()
    for (const [m, p] of [['POST', '/api/part-jobs/1/talk'], ['POST', '/api/part-jobs/1/use'], ['GET', '/api/part-jobs/1/file/brief']] as const)
      expect((await r.call(m, p, m === 'POST' ? {} : undefined)).status, p).toBe(404)
  })
})

describe('a tap for an earlier screen', () => {
  const at = async (r: ReturnType<typeof rig>) => { const j = (await (await r.call('GET', '/api/part-jobs/1')).json()).job; return { statusAt: j.statusAt, asking: j.asking } }
  it('the question moved on: 409 with the job as it is now, nothing is saved', async () => {
    const r = rig()
    await r.jobs.start({ words: WORDS, at: AT })
    const seen = await at(r)
    r.jobs.answer(1, 'star')
    const res = await r.call('POST', '/api/part-jobs/1/answer', { text: 'Star', seen })
    expect(res.status).toBe(409)
    expect((await res.json()).reply).toMatch(/moved on/)
    expect(r.jobs.get(1)!.answers).toHaveLength(1)
    expect((await r.call('POST', '/api/part-jobs/1/answer', { text: 'small', seen: await at(r) })).status).toBe(200)
  })
  it('a design made again elsewhere is not approved by an old tap; stop always works', async () => {
    const r = rig()
    await toDesign(r)
    const seen = await at(r)
    await r.jobs.change(1, 'taller').done
    for (const name of ['approve', 'keep', 'laptop']) expect((await r.call('POST', `/api/part-jobs/1/${name}`, { seen })).status, name).toBe(409)
    expect((await r.call('POST', '/api/part-jobs/1/change', { text: 'x', seen })).status).toBe(409)
    expect((await r.call('POST', '/api/part-jobs/1/answers/0', { text: 'x', seen })).status).toBe(409)
    expect(r.jobs.get(1)!.status).toBe('design')
    r.run.mockImplementationOnce(() => new Promise(() => {})) // a design still being made
    r.jobs.change(1, 'wider')
    expect((await r.call('POST', '/api/part-jobs/1/stop', { seen })).status).toBe(200)
  })
  it('"Use this" is for the words on the screen, not newer ones', async () => {
    const r = rig()
    await toDesign(r)
    r.store.db.prepare("UPDATE part_jobs SET agreed = 'a new idea' WHERE id = 1").run()
    const seen = await at(r)
    expect((await r.call('POST', '/api/part-jobs/1/use', { seen: { ...seen, agreed: 'an old idea' } })).status).toBe(409)
    expect((await r.call('POST', '/api/part-jobs/1/use', { seen: { ...seen, agreed: 'a new idea' } })).status).toBe(200)
  })
})
