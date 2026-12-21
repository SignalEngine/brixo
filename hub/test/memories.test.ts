import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { insertRow } from '../src/game/ledger.js'
import { memoryScene } from '../src/game/memories.js'

const FROM = '2026-11-01T00:00:00.000Z', TO = '2026-11-05T00:00:00.000Z', IN = '2026-11-02T10:00:00.000Z'
const TEA = 'a quiet day at home with a cup of tea'
const meal = (db: ReturnType<typeof openDb>, name: string, at = IN) => db.prepare("INSERT INTO logs (kind, side, name, raw, at) VALUES ('meal', 'life', ?, '', ?)").run(name, at)
const ev = (db: ReturnType<typeof openDb>, reason: string, points: number, at = IN, stat: 'VIT' | 'FOCUS' | 'STR' = 'VIT') => insertRow(db, { reason, points, at, stat })

describe('memoryScene', () => {
  it('names the most common meal when meals earned the most', () => {
    const db = openDb(':memory:')
    for (let i = 1; i <= 3; i++) ev(db, `meal:log:${i}`, 4)
    meal(db, 'Cheese string'); meal(db, 'cheese string'); meal(db, 'protein shake')
    db.prepare("INSERT INTO tasks (title, side, status, created_at) VALUES ('Fix bike', 'life', 'done', '2026-11-01')").run()
    ev(db, 'task:1', 3, IN, 'FOCUS')
    expect(memoryScene(db, FROM, TO)).toContain('cheese string')
  })
  it('points beat row count', () => {
    const db = openDb(':memory:')
    for (let i = 1; i <= 3; i++) ev(db, `meal:log:${i}`, 1)
    db.prepare("INSERT INTO tasks (title, side, status, created_at) VALUES ('Fix bike', 'life', 'done', '2026-11-01')").run()
    ev(db, 'task:1', 10, IN, 'FOCUS')
    meal(db, 'cheese string')
    expect(memoryScene(db, FROM, TO)).toContain('"Fix bike"')
  })
  it('ties go to most rows, then newest', () => {
    const db = openDb(':memory:')
    ev(db, 'meal:log:1', 2); ev(db, 'meal:log:2', 2); meal(db, 'porridge')
    ev(db, 'steps:2026-11-02:1', 4, IN, 'STR')
    expect(memoryScene(db, FROM, TO)).toContain('porridge')
    const d2 = openDb(':memory:')
    ev(d2, 'steps:2026-11-02:1', 4, '2026-11-02T10:00:00.000Z', 'STR'); ev(d2, 'meal:log:1', 4, '2026-11-03T10:00:00.000Z'); meal(d2, 'porridge', '2026-11-03T10:00:00.000Z')
    expect(memoryScene(d2, FROM, TO)).toContain('porridge')
  })
  it('ignores a lone undo, level and rested rows, and rows outside the window (from, to]', () => {
    const db = openDb(':memory:')
    ev(db, 'undo:meal:log:1', -4); ev(db, 'rested:5', 50); ev(db, 'meal:log:9', 99, '2026-10-30T10:00:00.000Z'); ev(db, 'meal:log:10', 99, '2026-11-05T00:00:00.001Z'); ev(db, 'meal:log:11', 99, FROM)
    insertRow(db, { reason: 'level:3', points: 0, at: IN, stat: null })
    expect(memoryScene(db, FROM, TO)).toBe(TEA)
  })
  it('window is (from, to]: an award at the same ms as its level:N row belongs to level N', () => {
    const db = openDb(':memory:')
    db.prepare("INSERT INTO tasks (title, side, status, created_at) VALUES ('Fix bike', 'life', 'done', '2026-11-01')").run()
    ev(db, 'meal:log:1', 5, '2026-11-02T09:00:00.000Z'); ev(db, 'task:1', 6, TO, 'FOCUS'); insertRow(db, { reason: 'level:2', points: 0, at: TO, stat: null })
    expect(memoryScene(db, FROM, TO)).toContain('"Fix bike"')
    expect(memoryScene(db, TO, '2026-11-09T00:00:00.000Z')).toBe(TEA) // the next window does not re-count it
  })
  it('an undone award does not count: meal +5 then undo -5, task +1 → the task', () => {
    const db = openDb(':memory:')
    db.prepare("INSERT INTO tasks (title, side, status, created_at) VALUES ('Fix bike', 'life', 'done', '2026-11-01')").run()
    ev(db, 'meal:log:1', 5); ev(db, 'undo:meal:log:1', -5); ev(db, 'task:1', 1, IN, 'FOCUS')
    expect(memoryScene(db, FROM, TO)).toContain('"Fix bike"')
  })
  it('empty ledger gives the tea line', () => { expect(memoryScene(openDb(':memory:'), FROM, TO)).toBe(TEA) })
  it('steps and unmapped kinds', () => {
    const db = openDb(':memory:'); ev(db, 'steps:2026-11-02:1', 4, IN, 'STR')
    expect(memoryScene(db, FROM, TO)).toBe('out walking through the streets of town')
    const d2 = openDb(':memory:'); ev(d2, 'pottery:1', 4, IN, 'STR')
    expect(memoryScene(d2, FROM, TO)).toBe('pottery practice')
  })
  it('detail is one line, quotes swapped, 60 chars', () => {
    const db = openDb(':memory:')
    db.prepare("INSERT INTO tasks (title, side, status, created_at) VALUES (?, 'life', 'done', '2026-11-01')").run('Do "the\nthing" ' + 'x'.repeat(100))
    ev(db, 'task:1', 5, IN, 'FOCUS')
    const s = memoryScene(db, FROM, TO)
    expect(s).not.toMatch(/\n/); expect(s.match(/"([^"]*)"/)![1].length).toBeLessThanOrEqual(60)
  })
  it('a meal row with no log names still gives a scene', () => {
    const db = openDb(':memory:'); ev(db, 'meal:log:1', 4)
    expect(memoryScene(db, FROM, TO)).toBe('cooking and eating a good meal')
  })
})

import { syncMemories } from '../src/game/memories.js'
const rows = (db: ReturnType<typeof openDb>) => db.prepare('SELECT kind, n, scene, status FROM game_memories ORDER BY id').all() as { kind: string; n: number; scene: string; status: string }[]

describe('syncMemories', () => {
  it('level rows become memories; an older undrawn one is skipped; re-run inserts nothing', () => {
    const db = openDb(':memory:')
    ev(db, 'meal:log:1', 4, '2026-11-02T09:00:00.000Z'); meal(db, 'porridge', '2026-11-02T09:00:00.000Z')
    insertRow(db, { reason: 'level:3', points: 0, at: '2026-11-03T00:00:00.000Z', stat: null })
    syncMemories(db, '2026-11-03T01:00:00.000Z')
    expect(rows(db)).toEqual([{ kind: 'level', n: 3, scene: 'cooking and eating porridge', status: 'queued' }])
    insertRow(db, { reason: 'level:4', points: 0, at: '2026-11-05T00:00:00.000Z', stat: null })
    syncMemories(db, '2026-11-05T01:00:00.000Z')
    expect(rows(db).map((r) => [r.n, r.status])).toEqual([[3, 'queued'], [4, 'queued']]) // never tried, so not skipped
    db.prepare("UPDATE game_memories SET status = 'waiting' WHERE n = 3").run() // it hit the cap
    insertRow(db, { reason: 'level:5', points: 0, at: '2026-11-06T00:00:00.000Z', stat: null })
    syncMemories(db, '2026-11-06T01:00:00.000Z')
    expect(rows(db).map((r) => [r.n, r.status])).toEqual([[3, 'skipped'], [4, 'queued'], [5, 'queued']])
    expect(rows(db)[1].scene).toBe(TEA) // level 4's window holds no rows (the meal belongs to 3's)
    syncMemories(db, '2026-11-06T02:00:00.000Z')
    expect(rows(db)).toHaveLength(3)
  })
  it('a drawn older memory is left alone; level 4 window is level 3 .. level 4', () => {
    const db = openDb(':memory:')
    insertRow(db, { reason: 'level:3', points: 0, at: '2026-11-03T00:00:00.000Z', stat: null })
    syncMemories(db, '2026-11-03T01:00:00.000Z')
    db.prepare("UPDATE game_memories SET status = 'ready' WHERE n = 3").run()
    ev(db, 'steps:2026-11-04:1', 4, '2026-11-04T10:00:00.000Z', 'STR')
    insertRow(db, { reason: 'level:4', points: 0, at: '2026-11-05T00:00:00.000Z', stat: null })
    syncMemories(db, '2026-11-05T01:00:00.000Z')
    expect(rows(db).map((r) => [r.n, r.status])).toEqual([[3, 'ready'], [4, 'queued']])
    expect(rows(db)[1].scene).toBe('out walking through the streets of town')
  })
  it('two level-ups 1 s apart before any tick: neither is skipped', () => {
    const db = openDb(':memory:')
    insertRow(db, { reason: 'level:2', points: 0, at: '2026-11-03T00:00:00.000Z', stat: null }); insertRow(db, { reason: 'level:3', points: 0, at: '2026-11-03T00:00:01.000Z', stat: null })
    syncMemories(db, '2026-11-03T01:00:00.000Z')
    expect(rows(db).map((r) => [r.n, r.status])).toEqual([[2, 'queued'], [3, 'queued']])
  })
  it('seasonend gives four rows from the recap; re-run adds none', () => {
    const db = openDb(':memory:')
    insertRow(db, { reason: 'seasonend:0', points: 0, at: '2026-12-20T00:00:00.000Z', stat: null, meta: { recap: { xpByStat: { STR: 50, VIT: 10 }, records: ['Most steps in a day'], achievements: ['First Blood'] } } })
    syncMemories(db, '2026-12-20T01:00:00.000Z'); syncMemories(db, '2026-12-20T02:00:00.000Z')
    expect(rows(db).map((r) => [r.kind, r.n, r.status])).toEqual([['season', 1, 'queued'], ['season', 2, 'queued'], ['season', 3, 'queued'], ['season', 4, 'queued']])
    expect(rows(db)[0].scene).toBe('out walking through the streets of town')
    expect(rows(db)[1].scene).toBe('Most steps in a day')
    expect(rows(db)[2].scene).toContain('First Blood')
    expect(rows(db)[3].scene).toBe('standing proudly at the end of the season, Season of the Long Night')
  })
  it('an empty recap still gives four scenes', () => {
    const db = openDb(':memory:')
    insertRow(db, { reason: 'seasonend:1', points: 0, at: '2026-12-20T00:00:00.000Z', stat: null, meta: { recap: { xpByStat: {}, records: [], achievements: [] } } })
    syncMemories(db, '2026-12-20T01:00:00.000Z')
    expect(rows(db).map((r) => r.n)).toEqual([11, 12, 13, 14])
    expect(rows(db)[3].scene).toContain('Iron Spring')
  })
})

import { mkdtempSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../src/store.js'
import type { Engine } from '../src/artDraw.js'
import { drawNextMemory, MEMORY_STYLE, memoryDrawing } from '../src/game/memories.js'

const NOW = '2026-11-08T10:00:00.000Z'
function rig(result: 'ok' | 'failed' = 'ok', delay = 0) {
  process.env.HUB_MEMORY_DIR = mkdtempSync(join(tmpdir(), 'memories-'))
  const db = openDb(':memory:'), store = createStore(db)
  const calls: { prompt: string; refs: string[] }[] = [], told: { text: string; file?: string }[] = []
  const engine: Engine = async (prompt, refs, out) => { calls.push({ prompt, refs }); if (delay) await new Promise((r) => setTimeout(r, delay)); if (result === 'failed') return 'failed'; writeFileSync(out, 'x'); return 'ok' }
  const never: Engine = async () => 'failed'
  const go = () => drawNextMemory(db, store, { codex: engine, api: never }, (text, file) => { told.push({ text, file }) }, NOW)
  const lvl = (n: number, scene = 'a scene', status = 'waiting') => db.prepare('INSERT INTO game_memories (kind, n, scene, status, at) VALUES (?, ?, ?, ?, ?)').run('level', n, scene, status, NOW)
  return { db, store, calls, told, go, lvl }
}
const status = (db: ReturnType<typeof openDb>) => (db.prepare('SELECT n, status FROM game_memories ORDER BY id').all() as { n: number; status: string }[]).map((r) => [r.n, r.status])

describe('drawNextMemory', () => {
  it('ok: prompt has style, look, class, scene and no refs; row ready; chat told with the file', async () => {
    const r = rig(); r.store.setSetting('game_look', 'tall, glasses'); r.lvl(4, 'cooking and eating porridge')
    expect(await r.go()).toBe('ok')
    expect(r.calls).toHaveLength(1); expect(r.calls[0].refs).toEqual([])
    expect(r.calls[0].prompt).toContain(MEMORY_STYLE); expect(r.calls[0].prompt).toContain('tall, glasses'); expect(r.calls[0].prompt).toContain('Scene: cooking and eating porridge.')
    expect(status(r.db)).toEqual([[4, 'ready']])
    expect(r.told).toHaveLength(1); expect(r.told[0].text).toBe("Level 4 memory: cooking and eating porridge. It's on your sheet under Memories."); expect(existsSync(r.told[0].file!)).toBe(true)
    expect(memoryDrawing()).toBe(false)
  })
  it('cap: back to waiting, nothing told; the next call after the cap lifts draws it', async () => {
    const r = rig(); r.store.setSetting('game_look', 'x'); r.lvl(4); r.db.prepare("INSERT INTO settings (key, value) VALUES ('art_cap', '0')").run()
    expect(await r.go()).toBe('cap'); expect(status(r.db)).toEqual([[4, 'waiting']]); expect(r.told).toHaveLength(0); expect(r.calls).toHaveLength(0)
    r.db.prepare("UPDATE settings SET value = '40' WHERE key = 'art_cap'").run()
    expect(await r.go()).toBe('ok')
  })
  it('failed is not retried', async () => {
    const r = rig('failed'); r.store.setSetting('game_look', 'x'); r.lvl(4)
    expect(await r.go()).toBe('failed'); expect(status(r.db)).toEqual([[4, 'failed']])
    expect(await r.go()).toBe('none'); expect(r.told).toHaveLength(0)
  })
  it('no look: nolook, no draw; drawn once a look exists', async () => {
    const r = rig(); r.lvl(4)
    expect(await r.go()).toBe('nolook'); expect(status(r.db)).toEqual([[4, 'nolook']]); expect(r.calls).toHaveLength(0)
    r.store.setSetting('game_look', 'x')
    expect(await r.go()).toBe('ok')
  })
  it('concurrent calls draw once', async () => {
    const r = rig('ok', 30); r.store.setSetting('game_look', 'x'); r.lvl(4); r.lvl(5)
    const [a, b] = await Promise.all([r.go(), r.go()])
    expect([a, b].sort()).toEqual(['none', 'ok']); expect(r.calls).toHaveLength(1)
  })
  it('a drawing row with no flight is picked again; oldest first; skipped rows ignored', async () => {
    const r = rig(); r.store.setSetting('game_look', 'x'); r.lvl(2, 'old', 'skipped'); r.lvl(3, 'stuck', 'drawing'); r.lvl(4)
    expect(await r.go()).toBe('ok'); expect(r.calls[0].prompt).toContain('Scene: stuck.')
    expect(status(r.db)).toEqual([[2, 'skipped'], [3, 'ready'], [4, 'waiting']])
  })
  it('season: one panel per call, one notice with panel 4 after all four', async () => {
    const r = rig(); r.store.setSetting('game_look', 'x')
    insertRow(r.db, { reason: 'seasonend:0', points: 0, at: NOW, stat: null, meta: { recap: { xpByStat: {}, records: [], achievements: [] } } })
    syncMemories(r.db, NOW)
    for (let i = 0; i < 3; i++) { expect(await r.go()).toBe('ok'); expect(r.told).toHaveLength(0) }
    expect(await r.go()).toBe('ok')
    expect(r.told).toHaveLength(1); expect(r.told[0].text).toBe("Season of the Long Night in four pictures. They're on your sheet.")
    expect(r.told[0].file).toMatch(/4\.jpg$/); expect(r.calls).toHaveLength(4)
    expect(await r.go()).toBe('none')
  })
})

import { createApi } from '../src/api.js'
import { gameSheet } from '../src/game/sheet.js'

describe('sheet + route', () => {
  it('sheet lists memories newest first, skipped hidden, labels, url only when the file exists; capped at 12', async () => {
    const r = rig(); r.store.setSetting('game_look', 'x')
    for (let n = 2; n <= 16; n++) r.lvl(n, `scene ${n}`)
    r.db.prepare("UPDATE game_memories SET status = 'skipped' WHERE n = 3").run()
    insertRow(r.db, { reason: 'seasonend:0', points: 0, at: NOW, stat: null, meta: { recap: { xpByStat: {}, records: [], achievements: [] } } })
    syncMemories(r.db, '2026-11-09T00:00:00.000Z')
    await r.go() // draws level 2
    const m = gameSheet(r.db, NOW).memories
    expect(m).toHaveLength(12)
    expect(m[0].label).toBe('Season of the Long Night 4/4'); expect(m.some((x) => x.label === 'Level 3')).toBe(false)
    r.db.prepare("DELETE FROM game_memories WHERE n > 5 AND kind = 'level'").run(); r.db.prepare("DELETE FROM game_memories WHERE kind = 'season'").run()
    const done = gameSheet(r.db, NOW).memories.find((x) => x.label === 'Level 2')!
    expect(done.status).toBe('ready'); expect(done.url).toBe(`/api/game/memory/${done.id}.jpg`)
    r.db.prepare('UPDATE game_memories SET path = ? WHERE id = ?').run('/nonexistent/x.jpg', done.id)
    expect(gameSheet(r.db, NOW).memories.find((x) => x.id === done.id)!.url).toBeNull()
  })
  it('memory pictures are asked for as tall 2:3, matching what both engines return', () => { expect(MEMORY_STYLE).toContain('Tall 2:3'); expect(MEMORY_STYLE).not.toMatch(/landscape|wide/i) })
  it('GET /api/game/memory/:id.jpg serves an existing file, 404 for bad names or missing files', async () => {
    const r = rig(); r.store.setSetting('game_look', 'x'); r.lvl(4); await r.go()
    const id = (r.db.prepare('SELECT id FROM game_memories').get() as { id: number }).id
    const app = createApi(r.db, {} as never)
    expect((await app.request(`/api/game/memory/${id}.jpg`)).status).toBe(200)
    for (const bad of ['..%2fsecret.jpg', 'abc.jpg', `${id}.png`, '999.jpg', '-1.jpg', '1.5.jpg', `${id}`]) expect((await app.request(`/api/game/memory/${bad}`)).status).toBe(404)
  })
})
