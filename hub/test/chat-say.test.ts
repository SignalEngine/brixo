import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { describe, it, expect, vi } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { chatTurns } from '../src/turns.js'

const dir = mkdtempSync(join(tmpdir(), 'say-'))
const file = (n: string) => { const p = join(dir, n); writeFileSync(p, 'x'); return p }
const setup = () => {
  const db = openDb(':memory:')
  const app = createApi(db, { rootPeer: () => true, tell: async () => 1, photosDir: mkdtempSync(join(tmpdir(), 'say-kept-')) })
  const say = (b: unknown) => app.request('/api/say', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
  return { db, say }
}
describe('/api/say with Telegram off', () => {
  const mk = (o: { announce?: () => Promise<void>; appAlert?: boolean } = {}) => {
    const db = openDb(':memory:'), told: string[] = [], said: any[] = [], photosDir = mkdtempSync(join(tmpdir(), 'say-off-'))
    const app = createApi(db, { rootPeer: () => true, telegramOut: () => false, photosDir, appAlert: o.appAlert === false ? undefined : async () => {}, tell: async (t) => { told.push(t) }, announce: async (x) => { said.push(x); await o.announce?.() } })
    const say = (b: unknown) => app.request('/api/say', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
    return { db, say, told, said, photosDir }
  }
  it('goes to the chat and the phone, never Telegram; a link is the tap target', async () => {
    const t = mk()
    expect((await t.say({ text: 'done', link: 'https://a.b/' })).status).toBe(200)
    expect(t.told).toEqual([])
    expect(t.said[0]).toMatchObject({ reply: 'done', click: 'https://a.b/' })
    expect(chatTurns(t.db).map((x) => x.text)).toEqual(['done https://a.b/'])
  })
  it('a refused alert still lands in the chat, says it was not alerted, and a retry is not needed', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = mk({ announce: async () => { throw new Error('ntfy 429') } })
    const r = await t.say({ text: 'hi' })
    expect(r.status).toBe(200); expect(await r.json()).toEqual({ ok: true, alerted: false })
    expect(chatTurns(t.db).map((x) => x.text)).toEqual(['hi'])
    err.mockRestore()
  })
  it('no phone alerts set up is a 503', async () => {
    const t = mk({ appAlert: false })
    expect((await t.say({ text: 'hi' })).status).toBe(503)
    expect(t.said).toEqual([]); expect(chatTurns(t.db)).toEqual([])
  })
  it('a chat turn that fails to save is a 500', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = mk()
    t.db.exec('DROP TABLE lily_turns')
    expect((await t.say({ text: 'hi' })).status).toBe(500)
    err.mockRestore()
  })
  it('a refused alert keeps the picture in the chat', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = mk({ announce: async () => { throw new Error('ntfy 429') } })
    expect((await t.say({ text: 'pic', file: file('x.png') })).status).toBe(200)
    expect(readdirSync(t.photosDir)).toHaveLength(1)
    expect(chatTurns(t.db)[0].media).toMatchObject([{ kind: 'photo', name: 'x.png' }])
    err.mockRestore()
  })
  it('a file stays in the chat after the session deletes the original', async () => {
    const t = mk(), p = file('gone.png')
    expect((await t.say({ text: 'pic', file: p })).status).toBe(200)
    rmSync(p)
    expect(existsSync(chatTurns(t.db)[0].media![0].path)).toBe(true)
  })
})

describe('/api/say appOnly', () => {
  const mk = (appAlert?: (t: string) => Promise<void>) => {
    const db = openDb(':memory:'), told: string[] = [], spoken: string[] = []
    const app = createApi(db, { rootPeer: () => true, appAlert, tell: async (t) => { told.push(t) }, announce: async (o) => { spoken.push(o.reply) } })
    const say = (b: unknown) => app.request('/api/say', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
    return { db, say, told, spoken }
  }
  it('alerts the phone and adds the chat turn, with no Telegram or voice', async () => {
    const alerts: string[] = []
    const t = mk(async (x) => { alerts.push(x) })
    expect((await t.say({ text: ' Slot at 16:00 ', appOnly: true })).status).toBe(200)
    expect(alerts).toEqual(['Slot at 16:00'])
    expect(t.told).toEqual([]); expect(t.spoken).toEqual([])
    expect(chatTurns(t.db).map((x) => x.text)).toEqual(['Slot at 16:00'])
  })
  it('a refused app-only alert still lands in the chat with alerted false', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = mk(async () => { throw new Error('ntfy 429') })
    const r = await t.say({ text: 'hi', appOnly: true })
    expect(r.status).toBe(200); expect(await r.json()).toEqual({ ok: true, alerted: false })
    expect(chatTurns(t.db).map((x) => x.text)).toEqual(['hi']); expect(t.told).toEqual([])
    err.mockRestore()
  })
  it('quiet: the chat only, no alert, no Telegram, no voice', async () => {
    const alerts: string[] = []
    const t = mk(async (x) => { alerts.push(x) })
    const r = await t.say({ text: 'Book: research is in', quiet: true })
    expect(r.status).toBe(200); expect(await r.json()).toEqual({ ok: true, alerted: false })
    expect(alerts).toEqual([]); expect(t.told).toEqual([]); expect(t.spoken).toEqual([])
    expect(chatTurns(t.db).map((x) => x.text)).toEqual(['Book: research is in'])
  })
  it('a chat turn that fails to save is a 500: the chat is the only full copy', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = mk(async () => {})
    t.db.close()
    expect((await t.say({ text: 'hi', appOnly: true })).status).toBe(500)
    err.mockRestore()
  })
  it('no phone alert set up is a 503, never a silent success or a Telegram send', async () => {
    const t = mk()
    expect((await t.say({ text: 'hi', appOnly: true })).status).toBe(503)
    expect(chatTurns(t.db)).toEqual([]); expect(t.told).toEqual([])
  })
  it('without the flag it still goes to Telegram and voice, not the app alert', async () => {
    const alerts: string[] = []
    const t = mk(async (x) => { alerts.push(x) })
    expect((await t.say({ text: 'hi', appOnly: false })).status).toBe(200)
    expect(alerts).toEqual([]); expect(t.told).toEqual(['hi']); expect(t.spoken).toEqual(['hi'])
    expect((await t.say({ text: 'hi', appOnly: 'yes' })).status).toBe(400)
  })
  it('hub say --app-only sends the flag, exits non-zero on an error, and says when he was not pinged', async () => {
    const { parseArgs, run } = await import('../src/cli.js')
    expect(parseArgs(['say', '--app-only', 'hi'])).toEqual({ cmd: 'say', text: 'hi', appOnly: true })
    expect(parseArgs(['say', 'hi'])).toEqual({ cmd: 'say', text: 'hi' })
    const real = globalThis.fetch, bodies: unknown[] = [], out: string[] = [], err: string[] = []
    let status = 200
    globalThis.fetch = (async (_u: string, o: { body: string }) => { bodies.push(JSON.parse(o.body)); return new Response(JSON.stringify(status === 200 ? { ok: true } : { error: 'phone alert was not accepted' }), { status }) }) as typeof fetch
    try {
      expect(await run(['say', 'hi', '--app-only'], 'http://x', (s) => out.push(s), (s) => err.push(s))).toBe(0)
      expect(bodies[0]).toEqual({ text: 'hi', appOnly: true })
      expect(out[0]).toContain('Hub app')
      status = 502
      expect(await run(['say', 'hi', '--app-only'], 'http://x', (s) => out.push(s), (s) => err.push(s))).toBe(1)
      expect(err[0]).toBe('phone alert was not accepted')
      globalThis.fetch = (async () => new Response(JSON.stringify({ ok: true, alerted: false }), { status: 200 })) as typeof fetch
      expect(await run(['say', 'hi', '--app-only'], 'http://x', (s) => out.push(s), (s) => err.push(s))).toBe(0)
      expect(out.at(-1)).toContain('he was not pinged')
    } finally { globalThis.fetch = real }
  })
})

describe('/api/say media', () => {
  it.each([['a.jpg', 'photo'], ['b.PNG', 'photo'], ['c.webp', 'photo'], ['d.mp4', 'video'], ['e.mov', 'video'], ['f.pdf', 'doc'], ['g.html', 'doc']])('%s is a %s', async (n, kind) => {
    const t = setup()
    const p = file(n)
    expect((await t.say({ text: 'here', file: p })).status).toBe(200)
    const turns = chatTurns(t.db)
    expect(turns).toHaveLength(1) // one hub say = one turn
    expect(turns[0].media).toMatchObject([{ kind, name: n }])
    expect(turns[0].media![0].path).not.toBe(p) // the chat's own copy
    expect(extname(turns[0].media![0].path)).toBe(extname(p))
    expect(existsSync(turns[0].media![0].path)).toBe(true)
  })
  it('text only is one turn with no media', async () => {
    const t = setup()
    await t.say({ text: 'hi' })
    const turns = chatTurns(t.db)
    expect(turns).toHaveLength(1)
    expect(turns[0].media).toBeNull()
  })
})
