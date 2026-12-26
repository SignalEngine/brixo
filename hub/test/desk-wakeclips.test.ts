import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openDb } from '../src/db.js'
import { createDeskApi } from '../src/deskApi.js'
import { clipNamesFor, WAKE_CLIP_CMDS, WAKE_CLIP_NAMES } from '../src/deskWakeClips.js'
import { createStore } from '../src/store.js'

const NOW = '2026-11-17T14:15:02.000Z'
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

// A canonical 44-byte-header WAV: 16-bit mono, samples alternate +amp / -amp, so peak = rms = amp.
function wav(samples: number, amp = 1000, rate = 16000): Buffer {
  const b = Buffer.alloc(44 + samples * 2)
  b.write('RIFF', 0, 'ascii'); b.writeUInt32LE(36 + samples * 2, 4); b.write('WAVE', 8, 'ascii'); b.write('fmt ', 12, 'ascii')
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36, 'ascii'); b.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++) b.writeInt16LE(i % 2 ? -amp : amp, 44 + i * 2)
  return b
}
const b64 = (b: Buffer) => b.toString('base64')
const SHORT = b64(wav(32000))
const RUNON = b64(wav(56000, 700))
const TALK = b64(wav(960000, 500))
const MIC = { mode: 0, routed: { type: 15, addr: 'bottom', name: 'Fold' } }
const CMD = b64(wav(40000, 800)) // a 2.5 s command
const bodyFor = (name: string) => name === 'talk.wav' ? TALK : name.startsWith('run-on-') ? RUNON : name.startsWith('cmd-') ? CMD : SHORT
// Step 5's prompts, pinned here and in TeachTest.kt: the phone sends the one it showed and Hub checks it against its own copy.
const CMDS = ["what's the weather like", 'how many people are in the spa', 'add milk to the shopping list', 'how many calories do I have left', 'start a ten minute timer', 'play noughts and crosses', 'play rock paper scissors', 'start the hoover', 'hoover the kitchen', 'turn on all the lights', 'lights out', 'what tasks do I have left today', 'quiet mode', 'talk mode', 'how did I sleep', 'tell me about my day', 'will it rain tomorrow', 'no, cancel that', 'done stretching', "what's on my calendar tomorrow"]
const textFor = (name: string) => name.startsWith('cmd-') ? { text: CMDS[Number(name.slice(4, 6)) - 1] } : {}

function mk(o: { allowed?: boolean; dir?: string; audioCap?: number; onWake?: (wav: Buffer, score: number, from: string) => void } = {}) {
  const dir = o.dir ?? mkdtempSync(join(tmpdir(), 'wakeclips-')); if (!o.dir) dirs.push(dir)
  const app = createDeskApi(createStore(openDb(':memory:')), { allowed: () => o.allowed ?? true, now: () => NOW, wakeClips: { dir, audioDir: join(dir, 'audio'), audioCapBytes: o.audioCap, onWake: o.onWake } })
  const post = async (path: string, body: unknown) => { const r = await app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) } }
  const start = (speaker: unknown = 'me') => post('/api/desk/wakeclips/start', { build: 'abc1234 14:10', speaker })
  const clip = (run: string, name: unknown, extra: object = {}) => post(`/api/desk/wakeclips/${run}/clip`, { name, wavBase64: bodyFor(String(name)), level: 'ok', retakes: 0, routed: 15, ...textFor(String(name)), ...extra })
  const finish = (run: string, body: unknown = { mic: MIC }) => post(`/api/desk/wakeclips/${run}/finish`, body)
  const begin = async () => (await start()).body.run as string
  const manifest = (run: string) => JSON.parse(readFileSync(join(dir, run, 'manifest.json'), 'utf8'))
  const audio = join(dir, 'audio')
  return { dir, audio, app, post, start, clip, finish, begin, manifest }
}
const GHOST = '20261117-141502-abcd-me'

describe('desk wakeclips (Teach Jarvis)', () => {
  it('403 on all three routes when not allowed, and nothing is written', async () => {
    const t = mk({ allowed: false })
    expect((await t.start()).status).toBe(403)
    expect((await t.clip(GHOST, 'jarvis-01.wav')).status).toBe(403)
    expect((await t.finish(GHOST)).status).toBe(403)
    expect(readdirSync(t.dir)).toEqual([])
  })

  it('a full run: 81 WAVs land as exactly 81 files + manifest.json', async () => {
    const t = mk()
    const s = await t.start()
    expect(s.status).toBe(200)
    const run = s.body.run as string
    expect(run).toMatch(/^20261117-141502-[0-9a-f]{4}-me$/)
    expect(WAKE_CLIP_NAMES).toHaveLength(81)
    for (const n of WAKE_CLIP_NAMES) expect((await t.clip(run, n)).status).toBe(200)
    expect(await t.finish(run)).toEqual({ status: 200, body: { ok: true, run, clips: 81 } })
    const files = readdirSync(join(t.dir, run)).sort()
    expect(files).toHaveLength(82)
    expect(files).toEqual([...WAKE_CLIP_NAMES, 'manifest.json'].sort())
    expect(statSync(join(t.dir, run, 'jarvis-01.wav')).size).toBe(64044)
    expect(statSync(join(t.dir, run, 'talk.wav')).size).toBe(1920044)
    expect(statSync(join(t.dir, run, 'hey-10.wav')).size).toBe(64044)
    expect(statSync(join(t.dir, run, 'run-on-01.wav')).size).toBe(112044)
    expect(statSync(join(t.dir, run, 'run-on-10.wav')).size).toBe(112044)
    expect(statSync(join(t.dir, run, 'cmd-20.wav')).size).toBe(80044)
    const m = t.manifest(run)
    expect(m).toMatchObject({ run, speaker: 'me', build: 'abc1234 14:10', startedAt: NOW, finishedAt: NOW })
    expect(m.mic).toEqual(MIC)
    expect(m.clips.map((c: { name: string }) => c.name)).toEqual(WAKE_CLIP_NAMES)
    expect(m.clips[0]).toEqual({ name: 'jarvis-01.wav', peak: 1000, rms: 1000, level: 'ok', retakes: 0, routed: 15, at: NOW })
    expect(m.clips[40]).toMatchObject({ name: 'talk.wav', peak: 500, rms: 500 })
    expect(m.clips[41].name).toBe('hey-01.wav')
    expect(m.clips[51]).toMatchObject({ name: 'run-on-01.wav', peak: 700, rms: 700 })
    expect(m.clips[60].name).toBe('run-on-10.wav')
    expect(m.clips[61]).toEqual({ name: 'cmd-01.wav', peak: 800, rms: 800, level: 'ok', retakes: 0, routed: 15, at: NOW, text: "what's the weather like" })
    expect(m.clips[80]).toMatchObject({ name: 'cmd-20.wav', text: "what's on my calendar tomorrow" })
    expect('text' in m.clips[0]).toBe(false)
  }, 60_000)

  it('bad names are refused and write nothing', async () => {
    const t = mk()
    const run = await t.begin()
    for (const n of ['jarvis-00.wav', 'jarvis-41.wav', 'jarvis-1.wav', 'hey-00.wav', 'hey-11.wav', 'run-on-00.wav', 'run-on-11.wav', 'run-on-1.wav', 'runon-01.wav', 'cmd-00.wav', 'cmd-21.wav', 'cmd-1.wav', 'talk.wav ', 'JARVIS-01.wav', '../x.wav', 'jarvis-01.wav/../x', 'jarvis-01.mp3', 'manifest.json'])
      expect((await t.clip(run, n)).status, n).toBe(400)
    expect((await t.clip(run, 7)).status).toBe(400)
    expect(readdirSync(join(t.dir, run))).toEqual(['manifest.json'])
  })

  it('path traversal or an unknown run is 404', async () => {
    const t = mk()
    expect((await t.clip('..%2f..%2fx', 'jarvis-01.wav')).status).toBe(404)
    expect((await t.finish('..%2f..%2fx')).status).toBe(404)
    expect((await t.clip(GHOST, 'jarvis-01.wav')).status).toBe(404)
    expect((await t.finish(GHOST)).status).toBe(404)
    expect(readdirSync(t.dir)).toEqual([])
    // a real run is not reached under an id without, or with another, speaker
    const run = await t.begin()
    for (const id of [run.replace(/-me$/, ''), run.replace(/-me$/, '-other'), run.replace(/-me$/, '-bob')]) {
      expect((await t.clip(id, 'jarvis-01.wav')).status, id).toBe(404)
      expect((await t.finish(id)).status, id).toBe(404)
    }
    expect(readdirSync(join(t.dir, run))).toEqual(['manifest.json'])
  })

  it('oversize is 413', async () => {
    const t = mk()
    const run = await t.begin()
    expect((await t.clip(run, 'jarvis-01.wav', { wavBase64: 'A'.repeat(150_001) })).status).toBe(413)
    expect((await t.clip(run, 'run-on-01.wav', { wavBase64: 'A'.repeat(150_001) })).status).toBe(413)
    expect((await t.clip(run, 'talk.wav', { wavBase64: 'A'.repeat(2_600_001) })).status).toBe(413)
    expect((await t.clip(run, 'cmd-01.wav', { wavBase64: 'A'.repeat(220_001) })).status).toBe(413)
    expect(readdirSync(join(t.dir, run))).toEqual(['manifest.json'])
  })

  it('the wrong length or format is 400', async () => {
    const t = mk()
    const run = await t.begin()
    const bad: [string, string][] = [
      ['jarvis-01.wav', b64(wav(30400))], // 1.9 s
      ['jarvis-01.wav', b64(wav(32000, 1000, 8000))], // 8 kHz
      ['jarvis-01.wav', 'bm9wZQ=='], // not a WAV
      ['jarvis-01.wav', RUNON],
      ['jarvis-01.wav', b64(Buffer.concat([wav(32000), Buffer.alloc(2)]))], // trailing bytes
      ['talk.wav', SHORT],
      ['run-on-01.wav', SHORT],
      ['run-on-01.wav', b64(wav(54400))], // 3.4 s
      ['run-on-01.wav', b64(Buffer.concat([wav(56000), Buffer.alloc(2)]))],
    ]
    for (const [name, wavBase64] of bad) expect((await t.clip(run, name, { wavBase64 })).status, `${name} ${wavBase64.length}`).toBe(400)
    expect((await t.clip(run, 'jarvis-01.wav', { wavBase64: TALK })).status).toBe(413) // a 60 s body on a short name: the size cap runs first
    expect(readdirSync(join(t.dir, run))).toEqual(['manifest.json'])
  })

  it('bad level, retakes or routed is 400', async () => {
    const t = mk()
    const run = await t.begin()
    for (const extra of [{ level: 'fine' }, { level: 5 }, { retakes: -1 }, { retakes: 10 }, { retakes: 1.5 }, { routed: -2 }, { routed: 101 }, { routed: 'x' }])
      expect((await t.clip(run, 'jarvis-01.wav', extra)).status, JSON.stringify(extra)).toBe(400)
    expect(readdirSync(join(t.dir, run))).toEqual(['manifest.json'])
  })

  it('a retry of the same clip overwrites: one file, one row', async () => {
    const t = mk()
    const run = await t.begin()
    expect((await t.clip(run, 'jarvis-01.wav')).status).toBe(200)
    expect((await t.clip(run, 'jarvis-01.wav', { retakes: 2, level: 'quiet' })).status).toBe(200)
    expect(readdirSync(join(t.dir, run)).sort()).toEqual(['jarvis-01.wav', 'manifest.json'])
    const m = t.manifest(run)
    expect(m.clips).toHaveLength(1)
    expect(m.clips[0]).toMatchObject({ name: 'jarvis-01.wav', retakes: 2, level: 'quiet' })
  })

  it('a Brixo run (since the 2026-11-30 rename) finishes with brixo-NN in place of jarvis-NN; a run missing brixo-40 does not', async () => {
    const t = mk()
    const run = await t.begin()
    const brixo = WAKE_CLIP_NAMES.map((n) => n.replace(/^jarvis-/, 'brixo-'))
    for (const n of brixo.filter((n) => n !== 'brixo-40.wav')) expect((await t.clip(run, n)).status).toBe(200)
    expect((await t.finish(run)).body.missing).toEqual(['brixo-40.wav'])
    expect((await t.clip(run, 'brixo-40.wav')).status).toBe(200)
    expect(await t.finish(run)).toEqual({ status: 200, body: { ok: true, run, clips: 81 } })
    expect((await t.clip(run, 'brixo-41.wav')).status).toBe(409)
  }, 60_000)

  it('finish before all 81 is 409 with the missing names; then it finishes once', async () => {
    const t = mk()
    const run = await t.begin()
    for (const n of WAKE_CLIP_NAMES.slice(0, -1)) expect((await t.clip(run, n)).status).toBe(200)
    const early = await t.finish(run)
    expect(early.status).toBe(409)
    expect(early.body.missing).toEqual(['cmd-20.wav'])
    expect(t.manifest(run).finishedAt).toBeNull()
    expect((await t.clip(run, 'cmd-20.wav')).status).toBe(200)
    const done = await t.finish(run)
    expect(done).toEqual({ status: 200, body: { ok: true, run, clips: 81 } })
    expect(await t.finish(run, {})).toEqual(done)
    expect((await t.clip(run, 'jarvis-01.wav')).status).toBe(409)
  }, 60_000)

  it('bad start and bad finish are 400', async () => {
    const t = mk()
    for (const b of [{}, { speaker: 'me' }, { build: '', speaker: 'me' }, { build: 'x'.repeat(41), speaker: 'me' }, { build: 7, speaker: 'me' }, { build: 'abc1234 14:10' }])
      expect((await t.post('/api/desk/wakeclips/start', b)).status, JSON.stringify(b)).toBe(400)
    for (const who of ['', 'Me', 'bob', 'me ', 7, null, ['me']]) expect((await t.start(who)).status, JSON.stringify(who)).toBe(400)
    expect(readdirSync(t.dir)).toEqual([])
    const run = await t.begin()
    for (const n of WAKE_CLIP_NAMES) await t.clip(run, n)
    for (const b of [{}, { mic: 'x' }, { mic: [] }]) expect((await t.finish(run, b)).status).toBe(400)
    expect(t.manifest(run).finishedAt).toBeNull()
  }, 60_000)

  it('a fresh app on the same dir carries the run on', async () => {
    const a = mk()
    const run = await a.begin()
    for (const n of WAKE_CLIP_NAMES.slice(0, 3)) await a.clip(run, n)
    const b = mk({ dir: a.dir })
    const r = await b.clip(run, WAKE_CLIP_NAMES[3])
    expect(r.status).toBe(200)
    expect(r.body.clips).toBe(4)
  })

  it('each speaker gets a run of their own, named in the id and the manifest', async () => {
    const t = mk()
    const j = (await t.start('me')).body.run as string
    const n = (await t.start('other')).body.run as string
    expect(j).toMatch(/^20261117-141502-[0-9a-f]{4}-me$/)
    expect(n).toMatch(/^20261117-141502-[0-9a-f]{4}-other$/)
    expect(t.manifest(j).speaker).toBe('me')
    expect(t.manifest(n).speaker).toBe('other')
    expect((await t.clip(n, 'jarvis-01.wav')).status).toBe(200)
    expect(readdirSync(join(t.dir, j))).toEqual(['manifest.json'])
    expect(readdirSync(join(t.dir, n)).sort()).toEqual(['jarvis-01.wav', 'manifest.json'])
  })

  it("The other speaker's run finishes with 75 clips: its 14 commands keep the first run's numbers", async () => {
    const t = mk()
    const run = (await t.start('other')).body.run as string
    const names = clipNamesFor('other')
    expect(names).toHaveLength(75)
    expect(names.filter((n) => n.startsWith('cmd-'))).toEqual([1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 13, 14, 17, 18].map((n) => `cmd-${String(n).padStart(2, '0')}.wav`))
    expect(clipNamesFor('me')).toEqual(WAKE_CLIP_NAMES)
    for (const n of names.slice(0, -1)) expect((await t.clip(run, n)).status).toBe(200)
    expect(await t.finish(run)).toEqual({ status: 409, body: { error: 'incomplete', missing: ['cmd-18.wav'] } })
    expect((await t.clip(run, 'cmd-18.wav')).status).toBe(200)
    expect(await t.finish(run)).toEqual({ status: 200, body: { ok: true, run, clips: 75 } })
    expect(t.manifest(run).clips.map((c: { name: string }) => c.name)).toEqual(names)
  }, 60_000)

  it('the 20 commands of step 5 are these, in this order', () => {
    expect(WAKE_CLIP_CMDS).toEqual(CMDS)
    expect(WAKE_CLIP_NAMES.slice(61)).toEqual(CMDS.map((_, i) => `cmd-${String(i + 1).padStart(2, '0')}.wav`))
  })

  it('a command clip is 1 s to 5 s and carries its own prompt', async () => {
    const t = mk()
    const run = await t.begin()
    const cmd = (extra: object) => t.clip(run, 'cmd-02.wav', extra)
    for (const samples of [15999, 80001]) expect((await cmd({ wavBase64: b64(wav(samples)) })).status, `${samples}`).toBe(400)
    expect((await cmd({ wavBase64: b64(Buffer.concat([wav(40000), Buffer.alloc(2)])) })).status).toBe(400) // trailing bytes
    expect((await cmd({ wavBase64: b64(wav(40000, 800, 8000)) })).status).toBe(400) // 8 kHz
    const odd = wav(40000).subarray(0, 44 + 79999); odd.writeUInt32LE(79999, 40); odd.writeUInt32LE(36 + 79999, 4)
    expect((await cmd({ wavBase64: b64(odd) })).status).toBe(400) // half a sample
    for (const text of [undefined, '', 7, "what's the weather like", 'How many people are in the spa', 'how many people are in the spa '])
      expect((await cmd({ text })).status, JSON.stringify(text)).toBe(400)
    expect((await t.clip(run, 'jarvis-01.wav', { text: 'how many people are in the spa' })).status).toBe(400) // only a command has a prompt
    expect(readdirSync(join(t.dir, run))).toEqual(['manifest.json'])
    for (const samples of [16000, 80000]) expect((await cmd({ wavBase64: b64(wav(samples)) })).status, `${samples}`).toBe(200)
    expect(statSync(join(t.dir, run, 'cmd-02.wav')).size).toBe(160044)
    expect(t.manifest(run).clips).toEqual([{ name: 'cmd-02.wav', peak: 1000, rms: 1000, level: 'ok', retakes: 0, routed: 15, at: NOW, text: 'how many people are in the spa' }])
  })
})

describe('desk wakeaudio (audio around every wake)', () => {
  const good = (o: object = {}) => ({ wavBase64: b64(wav(48000)), model: 'brixo_v2', score: 0.9712, at: '2026-12-06T10:11:12.000Z', ...o })
  it('saves a good clip under the day folder with model and score in the name', async () => {
    const t = mk()
    const r = await t.app.request('/api/desk/wakeaudio', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(good()) })
    expect(r.status).toBe(204)
    const files = readdirSync(join(t.audio, '20261206'))
    expect(files).toHaveLength(1)
    expect(files[0]).toMatch(/^101112-[0-9a-f]{4}-brixo_v2-0\.97\.wav$/)
  })
  it('hands a good clip to the name check, never a refused one', async () => {
    const got: [number, number, string][] = []
    const t = mk({ onWake: (w, s, from) => got.push([w.length, s, from]) })
    await t.post('/api/desk/wakeaudio', good({ model: 'nope' }))
    await t.post('/api/desk/wakeaudio', good())
    expect(got).toEqual([[44 + 96000, 0.9712, '']])
  })
  it('403 when not allowed, nothing written', async () => {
    const t = mk({ allowed: false })
    expect((await t.post('/api/desk/wakeaudio', good())).status).toBe(403)
    expect(() => readdirSync(t.audio)).toThrow()
  })
  it('rejects a bad model, score, format and an over-long clip with 400', async () => {
    const t = mk()
    for (const bad of [{ model: 'nope' }, { score: 1.5 }, { score: NaN }, { score: 'x' }, { wavBase64: b64(wav(48000, 1000, 8000)) }, { wavBase64: b64(Buffer.from('not a wav')) }, { wavBase64: b64(wav(60000)) }, { at: '0999-01-01T00:00:00Z' }, { at: '+012026-01-01T00:00:00Z' }]) {
      expect((await t.post('/api/desk/wakeaudio', good(bad))).status).toBe(400)
    }
    expect(() => readdirSync(t.audio)).toThrow()
  })
  it('413 over 160 kB', async () => {
    const t = mk()
    expect((await t.post('/api/desk/wakeaudio', good({ wavBase64: b64(wav(90000)) }))).status).toBe(413)
  })
  it('over the cap, the oldest day folder goes first', async () => {
    const t = mk({ audioCap: 200_000 })
    for (const at of ['2026-12-04T10:00:00.000Z', '2026-12-05T10:00:00.000Z', '2026-12-06T10:00:00.000Z']) expect((await t.post('/api/desk/wakeaudio', good({ at }))).status).toBe(204)
    expect(readdirSync(t.audio).sort()).toEqual(['20261205', '20261206'])
  })
})
