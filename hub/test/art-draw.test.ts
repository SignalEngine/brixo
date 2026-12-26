import { describe, it, expect } from 'vitest'
import { mkdtempSync, writeFileSync, existsSync, readFileSync, chmodSync, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/db.js'
import { codexEngine, draw, openaiEngine, picturesLeft, type Engine } from '../src/artDraw.js'

const NOW = '2026-11-06T12:00:00.000Z'
const eng = (r: 'ok' | 'failed') => { const calls: string[] = []; const e: Engine = async (p) => { calls.push(p); return r }; return { e, calls } }
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

describe('drawing choke point', () => {
  it('draw uses codex first and records one image', async () => {
    const db = openDb(':memory:'), c = eng('ok'), a = eng('ok')
    expect(await draw(db, { codex: c.e, api: a.e }, 'p', [], '/x/out.png', NOW)).toBe('ok')
    expect(a.calls).toHaveLength(0)
    expect(db.prepare('SELECT engine, ok FROM art_images').all()).toEqual([{ engine: 'codex', ok: 1 }])
  })

  it('cap used up by another job while codex ran: the api is not called', async () => {
    const db = openDb(':memory:'), a = eng('ok')
    db.prepare("INSERT INTO settings (key, value) VALUES ('art_cap', '1')").run()
    const codex: Engine = async () => { db.prepare("INSERT INTO art_images (at, engine, ok) VALUES (?, 'codex', 1)").run(NOW); return 'failed' }
    expect(await draw(db, { codex, api: a.e }, 'p', [], '/x/out.png', NOW)).toBe('cap')
    expect(a.calls).toHaveLength(0)
  })

  it('codex failure falls back to the api', async () => {
    const db = openDb(':memory:'), c = eng('failed'), a = eng('ok')
    expect(await draw(db, { codex: c.e, api: a.e }, 'p', [], '/x/out.png', NOW)).toBe('ok')
    expect(db.prepare('SELECT engine, ok FROM art_images ORDER BY id').all()).toEqual([{ engine: 'codex', ok: -1 }, { engine: 'api', ok: 1 }])
  })

  it('both engines failing returns failed and uses no cap', async () => {
    const db = openDb(':memory:')
    expect(await draw(db, { codex: eng('failed').e, api: eng('failed').e }, 'p', [], '/x/out.png', NOW)).toBe('failed')
    expect(picturesLeft(db, NOW)).toBe(40)
  })

  it('codex gets none of the Hub keys, and a link or a pipe it leaves is not a picture', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cx-')), bin = join(dir, 'codex'), out = join(dir, 'o.png')
    writeFileSync(join(dir, 'real.png'), Buffer.from(PNG_B64, 'base64'))
    const fake = (make: string) => { writeFileSync(bin, `#!/bin/bash\nenv > ${dir}/env\n${make}\n`); chmodSync(bin, 0o755) }
    process.env.HUB_TEST_SECRET = 'sk-hub-secret'
    try {
      fake(`cp ${dir}/real.png "$PWD/out.png"; cp ${dir}/real.png ${out}`)
      await codexEngine({ bin })('p', [], out)
      const env = readFileSync(join(dir, 'env'), 'utf8')
      expect(env).toContain('PATH='); expect(env).not.toContain('sk-hub-secret')
    } finally { delete process.env.HUB_TEST_SECRET }
    for (const make of [`ln -s ${dir}/real.png out.png`, 'mkfifo out.png']) { fake(make); expect(await codexEngine({ bin })('p', [], join(dir, 'no.png'))).toBe('failed'); expect(existsSync(join(dir, 'no.png'))).toBe(false) }
  })
  it('no api key: openaiEngine fails at once', async () => {
    let called = false
    const f = (async () => { called = true; return new Response('{}') }) as typeof fetch
    expect(await openaiEngine(undefined, f)('p', [], '/x/o.png')).toBe('failed')
    expect(called).toBe(false)
  })

  it('openaiEngine without refs posts JSON to generations and writes the png', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'api-'))
    const seen: { url: string; body: string; auth: string | null }[] = []
    const f = (async (url: string, init: RequestInit) => { seen.push({ url, body: String(init.body), auth: new Headers(init.headers).get('authorization') }); return new Response(JSON.stringify({ data: [{ b64_json: PNG_B64 }] })) }) as unknown as typeof fetch
    const out = join(dir, 'o.png')
    expect(await openaiEngine('k', f)('a prompt', [], out)).toBe('ok')
    expect(seen[0].url).toBe('https://api.openai.com/v1/images/generations')
    expect(JSON.parse(seen[0].body)).toMatchObject({ model: 'gpt-image-2', prompt: 'a prompt', size: '1024x1536', quality: 'medium', moderation: 'low' })
    expect(readFileSync(out).subarray(1, 4).toString()).toBe('PNG')
  })

  it('openaiEngine with refs posts multipart to edits; an http error is failed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'api-'))
    const ref = join(dir, 'r.png'); writeFileSync(ref, Buffer.from(PNG_B64, 'base64'))
    const seen: { url: string; body: unknown }[] = []
    let status = 200
    const f = (async (url: string, init: RequestInit) => { seen.push({ url, body: init.body }); return status === 200 ? new Response(JSON.stringify({ data: [{ b64_json: PNG_B64 }] })) : new Response('no', { status }) }) as unknown as typeof fetch
    expect(await openaiEngine('k', f)('p', [ref], join(dir, 'o.png'))).toBe('ok')
    expect(seen[0].url).toBe('https://api.openai.com/v1/images/edits')
    const fd = seen[0].body as FormData
    expect(fd.getAll('image[]')).toHaveLength(1)
    expect(fd.get('model')).toBe('gpt-image-2')
    status = 500
    expect(await openaiEngine('k', f)('p', [], join(dir, 'o2.png'))).toBe('failed')
  })

  it('cap reached returns cap and draws nothing', async () => {
    const db = openDb(':memory:'), c = eng('ok'), a = eng('ok')
    db.prepare("INSERT INTO settings (key, value) VALUES ('art_cap', '2')").run()
    for (let i = 0; i < 2; i++) db.prepare("INSERT INTO art_images (at, engine, ok) VALUES (?, 'codex', 1)").run(NOW)
    expect(await draw(db, { codex: c.e, api: a.e }, 'p', [], '/x/o.png', NOW)).toBe('cap')
    expect(c.calls.length + a.calls.length).toBe(0)
  })

  it('cap is reserved before the engine runs: two concurrent draws, cap 1 → one engine call, other is cap', async () => {
    const db = openDb(':memory:')
    db.prepare("INSERT INTO settings (key, value) VALUES ('art_cap', '1')").run()
    let calls = 0
    const slow: Engine = async () => { calls++; await new Promise((r) => setTimeout(r, 30)); return 'ok' }
    const none = eng('failed')
    const [a, b] = await Promise.all([draw(db, { codex: slow, api: none.e }, 'p', [], '/x/o.png', NOW), draw(db, { codex: slow, api: none.e }, 'p', [], '/x/o.png', NOW)])
    expect([a, b].sort()).toEqual(['cap', 'ok'])
    expect(calls).toBe(1)
    expect(picturesLeft(db, NOW)).toBe(0)
    expect(db.prepare('SELECT ok FROM art_images').all()).toEqual([{ ok: 1 }])
  })

  it('openaiEngine: a fetch that never resolves is failed once the timeout hits', async () => {
    const f = ((_u: string, init: RequestInit) => new Promise((_res, rej) => { init.signal?.addEventListener('abort', () => rej(new Error('aborted'))) })) as unknown as typeof fetch
    expect(await openaiEngine('k', f, 50)('p', [], '/x/o.png')).toBe('failed')
  })

  it('an engine that throws marks its row -1 and the next engine is tried', async () => {
    const db = openDb(':memory:'), a = eng('ok')
    const boom: Engine = async () => { throw new Error('boom') }
    expect(await draw(db, { codex: boom, api: a.e }, 'p', [], '/x/o.png', NOW)).toBe('ok')
    expect(db.prepare('SELECT engine, ok FROM art_images ORDER BY id').all()).toEqual([{ engine: 'codex', ok: -1 }, { engine: 'api', ok: 1 }])
  })

  it('openaiEngine removes its temp dir after a success and after an invalid png', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'apiout-'))
    const tmps = () => readdirSync(tmpdir()).filter((n) => n.startsWith('api-art-')).length
    const before = tmps()
    const resp = (b64: string) => (async () => new Response(JSON.stringify({ data: [{ b64_json: b64 }] }), { status: 200 })) as unknown as typeof fetch
    expect(await openaiEngine('k', resp(PNG_B64))('p', [], join(dir, 'a.png'))).toBe('ok')
    expect(await openaiEngine('k', resp(Buffer.from('not a png').toString('base64')))('p', [], join(dir, 'b.png'))).toBe('failed')
    expect(tmps()).toBe(before)
  })

  it('picturesLeft counts only today (London day)', () => {
    const db = openDb(':memory:')
    db.prepare("INSERT INTO art_images (at, engine, ok) VALUES ('2026-11-05T12:00:00.000Z', 'codex', 1)").run()
    db.prepare("INSERT INTO art_images (at, engine, ok) VALUES (?, 'codex', 1)").run(NOW)
    expect(picturesLeft(db, NOW)).toBe(39)
  })

  it('codexEngine fails when no out.png is written, succeeds when a valid png is', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stub-'))
    const none = join(dir, 'none.sh'); writeFileSync(none, '#!/bin/sh\ncat >/dev/null\nexit 0\n'); chmodSync(none, 0o755)
    const good = join(dir, 'good.sh'); writeFileSync(good, `#!/bin/sh\ncat >/dev/null\necho '${PNG_B64}' | base64 -d > out.png\n`); chmodSync(good, 0o755)
    const bad = join(dir, 'bad.sh'); writeFileSync(bad, '#!/bin/sh\ncat >/dev/null\necho notpng > out.png\n'); chmodSync(bad, 0o755)
    const out = join(dir, 'o.png')
    expect(await codexEngine({ bin: none })('p', [], out)).toBe('failed')
    expect(await codexEngine({ bin: bad })('p', [], out)).toBe('failed')
    expect(existsSync(out)).toBe(false)
    expect(await codexEngine({ bin: good })('p', [], out)).toBe('ok')
    expect(existsSync(out)).toBe(true)
  })

  it('codexEngine times out as failed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stub-'))
    const slow = join(dir, 'slow.sh'); writeFileSync(slow, '#!/bin/sh\nsleep 5\n'); chmodSync(slow, 0o755)
    expect(await codexEngine({ bin: slow, timeoutMs: 200 })('p', [], join(dir, 'o.png'))).toBe('failed')
  })

  it('cap counts pictures, not attempts: cap 1, codex fails, api succeeds → ok, none left', async () => {
    const db = openDb(':memory:'), c = eng('failed'), a = eng('ok')
    db.prepare("INSERT INTO settings (key, value) VALUES ('art_cap', '1')").run()
    expect(await draw(db, { codex: c.e, api: a.e }, 'p', [], '/x/o.png', NOW)).toBe('ok')
    expect(a.calls.length).toBe(1)
    expect(picturesLeft(db, NOW)).toBe(0)
  })

  it('a failed picture does not use up the cap', async () => {
    const db = openDb(':memory:'), c = eng('failed'), a = eng('failed')
    db.prepare("INSERT INTO settings (key, value) VALUES ('art_cap', '2')").run()
    expect(await draw(db, { codex: c.e, api: a.e }, 'p', [], '/x/o.png', NOW)).toBe('failed')
    expect(picturesLeft(db, NOW)).toBe(2)
  })

  it('codexEngine asks for a portrait 1024x1536 image on stdin', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stub-'))
    const cap = join(dir, 'stdin.txt')
    const stub = join(dir, 'cap.sh'); writeFileSync(stub, `#!/bin/sh\ncat > ${cap}\necho '${PNG_B64}' | base64 -d > out.png\n`); chmodSync(stub, 0o755)
    expect(await codexEngine({ bin: stub })('a prompt', [], join(dir, 'o.png'))).toBe('ok')
    const text = readFileSync(cap, 'utf8')
    expect(text).toContain('portrait')
    expect(text).toContain('1024x1536')
  })

  const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0
  it.skipIf(!hasFfmpeg)('draw to a .jpg path transcodes the png to a jpeg', async () => {
    const db = openDb(':memory:'), dir = mkdtempSync(join(tmpdir(), 'jpg-'))
    const e: Engine = async (_p, _r, out) => { writeFileSync(out, Buffer.from(PNG_B64, 'base64')); return 'ok' }
    const out = join(dir, 'p.jpg')
    expect(await draw(db, { codex: e, api: e }, 'p', [], out, NOW)).toBe('ok')
    expect(readFileSync(out).subarray(0, 2).toString('hex')).toBe('ffd8')
  })

  it('a failed transcode keeps the original bytes and still returns ok', async () => {
    const db = openDb(':memory:'), dir = mkdtempSync(join(tmpdir(), 'jpg-'))
    const e: Engine = async (_p, _r, out) => { writeFileSync(out, 'not an image'); return 'ok' }
    const out = join(dir, 'p.jpg')
    expect(await draw(db, { codex: e, api: e }, 'p', [], out, NOW)).toBe('ok')
    expect(readFileSync(out, 'utf8')).toBe('not an image')
  })
})
