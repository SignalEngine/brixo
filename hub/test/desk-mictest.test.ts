import { mkdtempSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openDb } from '../src/db.js'
import { createDeskApi } from '../src/deskApi.js'
import type { FluxHeard } from '../src/micFlux.js'
import { createStore } from '../src/store.js'

const NOW = '2026-11-16T12:00:00.000Z'
const wav = readFileSync('test/fixtures/mictest/three-stops.wav')
const b64 = wav.toString('base64')
// the same clip with 4 s of silence before the cue: the least of Brixo's own voice
const quietWav = (() => { const q = Buffer.from(wav); const d = q.indexOf('data') + 8; q.fill(0, d, d + 32000 * 4); return q.toString('base64') })()
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
const SET = (id: string, source = 'COMM') => ({ id, label: id, source, addr: null })
type Opt = { allowed?: boolean; flux?: ((pcm: Buffer) => Promise<FluxHeard>) | null; dir?: string; now?: string }
function mk(o: Opt = {}) {
  const dir = o.dir ?? mkdtempSync(join(tmpdir(), 'mictest-')); if (!o.dir) dirs.push(dir)
  const flux = o.flux === null ? undefined : o.flux ?? (async () => ({ stopsMs: [4100, 8600, 13100], transcript: 'stop', timeSource: 'window' as const }))
  const app = createDeskApi(createStore(openDb(':memory:')), { allowed: () => o.allowed ?? true, now: () => o.now ?? NOW, micTest: { dir, flux } })
  const post = async (path: string, body: unknown) => { const r = await app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) } }
  const start = (setups: unknown[], placement = 'in') => post('/api/desk/mictest/start', { placement, build: 'abc', setups })
  const clip = (run: string, setup: string, part: number, extra: object = {}) => post(`/api/desk/mictest/${run}/clip`, { setup, part, applied: { a: 1 }, wavBase64: b64, ...(part === 2 ? { cuesMs: [4000] } : {}), ...extra })
  return { dir, app, post, start, clip }
}

describe('mic test routes', () => {
  it('403 on all routes when not allowed, and nothing is written', async () => {
    const r = mk({ allowed: false })
    expect((await r.start([SET('comm')])).status).toBe(403)
    expect((await r.clip('20261116-120000-abcd', 'comm', 1)).status).toBe(403)
    expect((await r.post('/api/desk/mictest/20261116-120000-abcd/finish', {})).status).toBe(403)
    expect(readdirSync(r.dir)).toEqual([])
  })
  it('happy path: files on disk, ranked result, pick', async () => {
    const r = mk()
    const { body: { run } } = await r.start([SET('comm'), SET('raw', 'RAW'), SET('recog', 'RECOG')])
    for (const s of ['comm', 'raw', 'recog']) { expect((await r.clip(run, s, 1)).status).toBe(200); expect((await r.clip(run, s, 2)).status).toBe(200) }
    const f = await r.post(`/api/desk/mictest/${run}/finish`, {})
    expect(f.status).toBe(200)
    expect(f.body.rows.map((x: any) => x.rank)).toEqual([1, 2, 3])
    expect(f.body.rows[0].part2.stops).toBe(1)
    expect(f.body.pick).toBe('comm') // all tie: the first in the given order is the default
    expect(readdirSync(join(r.dir, run)).sort()).toEqual(['comm.part1.json', 'comm.part1.wav', 'comm.part2.json', 'comm.part2.wav', 'raw.part1.json', 'raw.part1.wav', 'raw.part2.json', 'raw.part2.wav', 'recog.part1.json', 'recog.part1.wav', 'recog.part2.json', 'recog.part2.wav', 'result.json', 'rows.jsonl', 'run.json'])
    expect(readFileSync(join(r.dir, run, 'rows.jsonl'), 'utf8').trim().split('\n')).toHaveLength(3)
  })
  it('an external mic is accepted, graded and ranked first; a USB one is picked, a Bluetooth one never', async () => {
    for (const [kind, want] of [['usb', 'ext-usb-jabra'], ['bt', 'comm']] as const) {
      const r = mk()
      const id = `ext-${kind}-jabra`
      const ext = { id, label: 'Jabra', source: 'COMM', addr: `${kind}-jabra` }
      const { body: { run } } = await r.start([SET('comm'), ext])
      await r.clip(run, 'comm', 1); await r.clip(run, 'comm', 2)
      await r.clip(run, id, 1); await r.clip(run, id, 2, { wavBase64: quietWav })
      const f = await r.post(`/api/desk/mictest/${run}/finish`, {})
      expect(f.body.rows.map((x: any) => [x.id, x.rank, x.part2.stops])).toEqual([[id, 1, 1], ['comm', 2, 1]])
      expect(f.body.pick).toBe(want)
    }
  })
  it('finish waits for a flux promise that resolves later', async () => {
    const r = mk({ flux: () => new Promise((res) => setTimeout(() => res({ stopsMs: [4100], transcript: 'stop', timeSource: 'window' }), 150)) })
    const { body: { run } } = await r.start([SET('comm')])
    await r.clip(run, 'comm', 2)
    expect((await r.post(`/api/desk/mictest/${run}/finish`, {})).body.rows[0].part2.stops).toBe(1)
  })
  it('a rejecting flux gives failed "flux"', async () => {
    const r = mk({ flux: () => Promise.reject(new Error('flux')) })
    const { body: { run } } = await r.start([SET('comm')])
    await r.clip(run, 'comm', 2)
    const row = (await r.post(`/api/desk/mictest/${run}/finish`, {})).body.rows[0]
    expect(row.failed).toBe('flux'); expect(row.rank).toBeNull(); expect(row.part2).toBeNull()
  })
  it('a failed "open" marker gives a row with no rank', async () => {
    const r = mk()
    const { body: { run } } = await r.start([SET('comm'), SET('raw', 'RAW')])
    await r.clip(run, 'comm', 2)
    expect((await r.clip(run, 'raw', 1, { failed: 'open', wavBase64: undefined })).status).toBe(200)
    const rows = (await r.post(`/api/desk/mictest/${run}/finish`, {})).body.rows
    expect(rows.find((x: any) => x.id === 'raw')).toMatchObject({ failed: 'open', rank: null })
  })
  it('a Part 1 failure fails the row even when Part 2 heard every stop (review r1)', async () => {
    const r = mk()
    const { body: { run } } = await r.start([SET('comm'), SET('raw', 'RAW')])
    await r.clip(run, 'comm', 1); await r.clip(run, 'comm', 2)
    await r.clip(run, 'raw', 1, { failed: 'open', wavBase64: undefined }); await r.clip(run, 'raw', 2)
    const rows = (await r.post(`/api/desk/mictest/${run}/finish`, {})).body.rows
    expect(rows.find((x: any) => x.id === 'raw')).toMatchObject({ failed: 'open', rank: null, safe: false })
  })
  it('digital silence before the first cue is the best echo, not missing (review r1)', async () => {
    const r = mk()
    const { body: { run } } = await r.start([SET('comm')])
    await r.clip(run, 'comm', 1); await r.clip(run, 'comm', 2, { wavBase64: quietWav })
    const row = (await r.post(`/api/desk/mictest/${run}/finish`, {})).body.rows[0]
    expect(row.part2.echoDbfs).toBe(-120); expect(row.failed).toBeNull()
  })
  it('rejects bad input', async () => {
    const r = mk()
    const { body: { run } } = await r.start([SET('comm')])
    expect((await r.clip(run, 'comm', 1, { wavBase64: 'bm9wZQ==' })).status).toBe(400)
    expect((await r.clip(run, 'comm', 2, { cuesMs: undefined })).status).toBe(400)
    expect((await r.clip(run, 'comm', 2, { cuesMs: [2000] })).status).toBe(400)
    expect((await r.clip(run, 'comm', 2, { cuesMs: [14000] })).status).toBe(400)
    expect((await r.clip(run, 'comm', 2, { cuesMs: [4000, 8500, 13000] })).status).toBe(400) // one STOP a row
    for (const part of [3, 4, 5]) expect((await r.clip(run, 'comm', part)).status).toBe(400)
    for (const placement of ['out', 'known', 'clap']) expect((await r.start([SET('comm')], placement)).status).toBe(400)
    expect((await r.clip(run, 'nope', 1)).status).toBe(400)
    expect((await r.clip(run, 'comm', 1, { wavBase64: 'A'.repeat(1_400_001) })).status).toBe(413)
    expect((await r.post('/api/desk/mictest/..%2f..%2fx/finish', {})).status).toBe(404)
    expect((await r.clip('20261116-120000-abcd', 'comm', 1)).status).toBe(404)
    expect((await r.post('/api/desk/mictest/start', { placement: 'in', build: 'x', setups: [SET('comm'), SET('comm')] })).status).toBe(400)
    expect((await r.post('/api/desk/mictest/start', { placement: 'in', build: 'x', setups: [SET('Bad Id')] })).status).toBe(400)
    expect((await r.post('/api/desk/mictest/start', { placement: 'in', build: 'x', setups: [{ ...SET('a'), source: 'NOPE' }] })).status).toBe(400)
  })
  it('no flux dep: start is 503', async () => { expect((await mk({ flux: null }).start([SET('comm')])).status).toBe(503) })
  it('a second finish returns the same body; a fresh app on the same dir answers 409 for an unfinished run', async () => {
    const r = mk()
    const { body: { run } } = await r.start([SET('comm')])
    await r.clip(run, 'comm', 2)
    const a = await r.post(`/api/desk/mictest/${run}/finish`, {}), b = await r.post(`/api/desk/mictest/${run}/finish`, {})
    expect(b.body).toEqual(a.body)
    const { body: { run: run2 } } = await r.start([SET('comm')])
    const fresh = mk({ dir: r.dir })
    expect((await fresh.post(`/api/desk/mictest/${run2}/finish`, {})).status).toBe(409)
    expect((await fresh.post(`/api/desk/mictest/${run}/finish`, {})).status).toBe(200)
  })
  const REF = Buffer.from([1, 0, 2, 0, 3, 0])
  const refd = { refBase64: REF.toString('base64'), refRate: 24000 }
  it('the played reference is saved beside the wav for part 2 only', async () => {
    const r = mk()
    const { body: { run } } = await r.start([SET('comm')])
    expect((await r.clip(run, 'comm', 1, refd)).status).toBe(200)
    expect((await r.clip(run, 'comm', 2, refd)).status).toBe(200)
    expect(readdirSync(join(r.dir, run)).filter((n) => n.endsWith('.pcm'))).toEqual(['comm.part2.ref.pcm'])
    expect(readFileSync(join(r.dir, run, 'comm.part2.ref.pcm')).equals(REF)).toBe(true)
  })
  it('a too-big reference is 413 and a bad one is 400, and neither writes anything', async () => {
    const r = mk()
    const { body: { run } } = await r.start([SET('comm')])
    const send = async (extra: object) => (await r.clip(run, 'comm', 2, extra)).status
    expect(await send({ ...refd, refBase64: 'A'.repeat(1_300_001) })).toBe(413)
    for (const bad of [{ refBase64: Buffer.from([1, 2, 3]).toString('base64') }, { refBase64: 5 }, { refBase64: '' }, { refBase64: '!!not base64!!' }, { refRate: 12345 }, { refRate: undefined }, { refRate: '24000' }])
      expect(await send({ ...refd, ...bad })).toBe(400)
    expect(readdirSync(join(r.dir, run))).toEqual(['run.json'])
  })
  it('the largest reference the phone sends (960,000 bytes) is taken', async () => {
    const r = mk()
    const { body: { run } } = await r.start([SET('comm')])
    expect((await r.clip(run, 'comm', 2, { refBase64: Buffer.alloc(960_000).toString('base64'), refRate: 24000 })).status).toBe(200)
  })
  it('no reference (an old build) is still fine', async () => {
    const r = mk()
    const { body: { run } } = await r.start([SET('comm')])
    expect((await r.clip(run, 'comm', 2)).status).toBe(200)
    expect(readdirSync(join(r.dir, run)).some((n) => n.endsWith('.pcm'))).toBe(false)
  })
  it('refRate goes into the take json beside a saved reference, for part 2 only', async () => {
    const r = mk()
    const { body: { run } } = await r.start([SET('comm')])
    await r.clip(run, 'comm', 1, refd); await r.clip(run, 'comm', 2, refd)
    const json = (n: string) => JSON.parse(readFileSync(join(r.dir, run, n), 'utf8'))
    expect(json('comm.part2.json').refRate).toBe(24000)
    expect('refRate' in json('comm.part1.json')).toBe(false)
  })
  it('a take sent again with no reference (or as failed) removes the old reference; a refused one keeps it', async () => {
    const r = mk()
    const { body: { run } } = await r.start([SET('comm')])
    const file = join(r.dir, run, 'comm.part2.ref.pcm')
    const send = (extra: object) => r.clip(run, 'comm', 2, extra)
    for (const again of [{}, { failed: 'read', wavBase64: undefined }]) {
      await send(refd); expect(existsSync(file)).toBe(true)
      await send({ wavBase64: 'bm9wZQ==' }); expect(existsSync(file)).toBe(true)
      await send(again); expect(existsSync(file)).toBe(false)
    }
  })
})
