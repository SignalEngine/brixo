import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { createApi } from '../src/api.js'
import type { Engine } from '../src/artDraw.js'
import { cleanLook, drawing, ensurePortrait, fileOf, getLook, portraitPrompt, PORTRAIT_STYLE, setLook, wanted } from '../src/game/portrait.js'
import { equip } from '../src/game/gear.js'
import { insertRow } from '../src/game/ledger.js'
import { gameSheet } from '../src/game/sheet.js'

const AT = '2026-11-08T10:00:00.000Z'
const settle = async () => { for (let i = 0; i < 200 && drawing(); i++) await new Promise((x) => setTimeout(x, 10)) }
beforeEach(() => { process.env.HUB_PORTRAIT_DIR = mkdtempSync(join(tmpdir(), 'portraits-')) })

function rig(over: { delay?: number; result?: 'ok' | 'failed' } = {}) {
  const db = openDb(':memory:'), store = createStore(db)
  const calls: { prompt: string; refs: string[] }[] = []
  const engine: Engine = async (prompt, refs, out) => {
    calls.push({ prompt, refs })
    if (over.delay) await new Promise((r) => setTimeout(r, over.delay))
    if (over.result === 'failed') return 'failed'
    writeFileSync(out, 'not really a picture')
    return 'ok'
  }
  const never: Engine = async () => 'failed'
  return { db, store, calls, engines: { codex: engine, api: never } }
}

describe('portrait prompt', () => {
  it('includes the look, class and gear; plain clothes with none', () => {
    const p = portraitPrompt('tall, glasses', 'Bard', ['Iron Bracers', "Traveller's Cloak"])
    expect(p).toContain(PORTRAIT_STYLE); expect(p).toContain('tall, glasses'); expect(p).toContain('"Bard"'); expect(p).toContain("Wearing: Iron Bracers, Traveller's Cloak.")
    expect(portraitPrompt('x', 'Bard', [])).toContain('Wearing: plain everyday clothes.')
  })
  it('the look is data: newlines collapsed and capped at 400', () => {
    expect(cleanLook('  a\n\nb \t c  ')).toBe('a b c')
    expect(cleanLook('z'.repeat(900))).toHaveLength(400)
  })
})

describe('ensurePortrait', () => {
  it('no look: nolook and no draw', async () => {
    const r = rig()
    expect(await ensurePortrait(r.db, r.store, r.engines, AT)).toBe('nolook')
    expect(r.calls).toHaveLength(0)
  })
  it('draws with NO reference images, then the same prompt again points at the file without drawing', async () => {
    const r = rig(); setLook(r.store, 'a man with short dark hair')
    expect(await ensurePortrait(r.db, r.store, r.engines, AT)).toBe('ok')
    expect(r.calls).toHaveLength(1); expect(r.calls[0].refs).toEqual([])
    const h = r.store.getSetting('game_portrait', ''); expect(existsSync(fileOf(h))).toBe(true)
    r.store.setSetting('game_portrait', '')
    expect(await ensurePortrait(r.db, r.store, r.engines, AT)).toBe('same')
    expect(r.calls).toHaveLength(1); expect(r.store.getSetting('game_portrait', '')).toBe(h)
  })
  it('two calls at once draw once', async () => {
    const r = rig({ delay: 30 }); setLook(r.store, 'a man with short dark hair')
    const [a, b] = await Promise.all([ensurePortrait(r.db, r.store, r.engines, AT), ensurePortrait(r.db, r.store, r.engines, AT)])
    expect([a, b]).toEqual(['ok', 'ok']); expect(r.calls).toHaveLength(1)
  })
  it('cap: the old portrait stays, state waiting, and the next sheet fetch retries once the cap frees', async () => {
    const r = rig(); setLook(r.store, 'a man with short dark hair')
    expect(await ensurePortrait(r.db, r.store, r.engines, AT)).toBe('ok')
    const old = r.store.getSetting('game_portrait', '')
    r.db.prepare("INSERT INTO settings (key, value) VALUES ('art_cap', '0')").run()
    equip(r.db, r.store, 'back', null) // no gear owned: no change to the prompt, so force a different one via a new look
    setLook(r.store, 'a man with a beard')
    expect(await ensurePortrait(r.db, r.store, r.engines, AT)).toBe('cap')
    expect(r.store.getSetting('game_portrait', '')).toBe(old)
    expect(gameSheet(r.db, AT).portrait).toMatchObject({ state: 'waiting', url: `/api/game/portrait/${old}.jpg` })
    r.db.prepare("UPDATE settings SET value = '40' WHERE key = 'art_cap'").run()
    const s = gameSheet(r.db, AT, r.engines) // frees: this fetch retries
    expect(s.portrait.state).toBe('drawing')
    await settle()
    expect(gameSheet(r.db, AT).portrait.state).toBe('ready')
    expect(r.store.getSetting('game_portrait', '')).not.toBe(old); expect(r.calls).toHaveLength(2)
  })
  it('sheet: no look draws nothing; fetches while a draw runs start exactly one', async () => {
    const r = rig({ delay: 40 })
    expect(gameSheet(r.db, AT, r.engines)).toMatchObject({ look: false, portrait: { url: null, state: 'none' } })
    expect(r.calls).toHaveLength(0)
    setLook(r.store, 'a man with short dark hair')
    expect(gameSheet(r.db, AT, r.engines).portrait.state).toBe('drawing')
    expect(gameSheet(r.db, AT, r.engines).portrait.state).toBe('drawing')
    await settle()
    expect(r.calls).toHaveLength(1)
    expect(gameSheet(r.db, AT, r.engines)).toMatchObject({ look: true, portrait: { state: 'ready' } })
  })
  it('a changed class or gear redraws from the sheet; a failed draw is not retried until the prompt changes', async () => {
    const r = rig({ result: 'failed' }); setLook(r.store, 'a man with short dark hair')
    gameSheet(r.db, AT, r.engines); await settle()
    gameSheet(r.db, AT, r.engines); await settle()
    expect(r.calls).toHaveLength(1)
    insertRow(r.db, { reason: 'ach:level_5', points: 25, gold: 15, at: AT, stat: null, meta: { achievement: 'Level 5', gear: "Traveller's Cloak" } })
    gameSheet(r.db, AT, r.engines); await settle()
    expect(r.calls).toHaveLength(2); expect(r.calls[1].prompt).toContain("Wearing: Traveller's Cloak")
  })
  it('redraw on request adds a variation and gives a new hash', async () => {
    const r = rig(); setLook(r.store, 'a man with short dark hair')
    await ensurePortrait(r.db, r.store, r.engines, AT)
    const first = r.store.getSetting('game_portrait', '')
    expect(await ensurePortrait(r.db, r.store, r.engines, AT, { again: true })).toBe('ok')
    expect(r.calls[1].prompt).toContain('Variation 1.')
    expect(r.store.getSetting('game_portrait', '')).not.toBe(first)
    expect(wanted(r.db, r.store)!.hash).toBe(r.store.getSetting('game_portrait', '')) // the sheet does not undo it
  })
})

describe('portrait routes', () => {
  it('serves a drawn file by its 12-hex name; anything else is 404', async () => {
    const r = rig(); const app = createApi(r.db, { engines: r.engines } as never)
    setLook(r.store, 'a man with short dark hair'); await ensurePortrait(r.db, r.store, r.engines, AT)
    const h = r.store.getSetting('game_portrait', '')
    expect((await app.request(`/api/game/portrait/${h}.jpg`)).status).toBe(200)
    for (const bad of ['..%2fsecret.jpg', 'zzzzzzzzzzzz.jpg', `${h}.png`, 'abc.jpg', `${'a'.repeat(12)}.jpg`]) expect((await app.request(`/api/game/portrait/${bad}`)).status).toBe(404)
    expect(getLook(r.store)).toContain('short dark hair')
  })
  it('POST /api/game/portrait: 403 for a stranger, 400 with no look, 202 and one new draw with one', async () => {
    const r = rig(); const app = createApi(r.db, { engines: r.engines, rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } } as never)
    const post = (own: boolean) => app.request('/api/game/portrait', { method: 'POST', headers: { 'content-type': 'application/json', ...(own ? { 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' } : {}) }, body: '{}' })
    expect((await post(false)).status).toBe(403)
    expect((await post(true)).status).toBe(400)
    setLook(r.store, 'a man with short dark hair')
    expect((await post(false)).status).toBe(403); expect(r.calls).toHaveLength(0)
    expect((await post(true)).status).toBe(202)
    await settle()
    expect(r.calls).toHaveLength(1); expect(r.calls[0].prompt).toContain('Variation 1.')
  })
})
