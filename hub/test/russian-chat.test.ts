import { describe, expect, it, vi } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { ruImport } from '../src/russian.js'
import { CHAT_SCRIPTS, chatScripts } from '../src/russianChat.js'

const keys = [...new Set(CHAT_SCRIPTS.flatMap((s) => s.lines.map((l) => l.key)))].sort()
function rig() {
  const db = openDb(':memory:')
  ruImport(db, keys.map((key, i) => ({ key, kind: 'phrase', pos: i + 1, en: 'en ' + key, ru: 'Так' + i + ' дела́?', note: null, source: 't' })), 'plain', new Date().toISOString())
  const meet = (...ks: string[]) => ks.forEach((k) => db.prepare("UPDATE ru_cards SET introduced_day = '2026-11-25' WHERE key = ?").run(k))
  return { db, meet }
}
const two = [
  { name: 'a', lines: [{ who: 'them' as const, key: 'p:0001' }, { who: 'you' as const, key: 'p:0006' }] },
  { name: 'b', lines: [{ who: 'them' as const, key: 'p:0001' }, { who: 'you' as const, key: 'p:0008' }] },
]

describe('chat scripts', () => {
  it('offers only scripts where every card is introduced', () => {
    const { db, meet } = rig()
    expect(chatScripts(db, () => true, two)).toEqual([])
    meet('p:0001', 'p:0006') // p:0008 not met: one line of script b
    expect(chatScripts(db, () => true, two).map((s) => s.name)).toEqual(['a'])
  })
  it('drops a script with a suspended or missing card', () => {
    const { db, meet } = rig()
    meet('p:0001', 'p:0006', 'p:0008')
    db.prepare("UPDATE ru_cards SET suspended = 1 WHERE key = 'p:0006'").run()
    expect(chatScripts(db, () => true, two).map((s) => s.name)).toEqual(['b'])
    expect(chatScripts(db, () => true, [{ name: 'x', lines: [{ who: 'you', key: 'p:9999' }] }])).toEqual([])
  })
  it('each line carries the card fields', () => {
    const { db, meet } = rig()
    meet('p:0001', 'p:0006')
    const line = chatScripts(db, () => false, two)[0].lines[1]
    expect(line).toEqual({ who: 'you', id: expect.any(Number), ru: expect.stringContaining('дела́'), en: 'en p:0006', sounds: expect.stringContaining('tak'), audio: false })
  })
  it('the three written scripts are as planned', () => {
    const short = CHAT_SCRIPTS.map((s) => [s.name, s.lines.map((l) => `${l.who === 'them' ? 't' : 'y'}${Number(l.key.slice(2))}`).join(' ')])
    expect(short).toEqual([['Hi, how are you', 't1 y1 t6 y8 y10 t9'], ["How's life", 't3 y3 t7 y9 y10 t8'], ['Long time', 't11 y11 t6 y8 y10 t9']])
  })
})

describe('chat routes', () => {
  const app = (db: ReturnType<typeof openDb>) => createApi(db, { russian: { has: () => true, wav: () => null, topUp: () => { throw new Error('chat never tops up') } } })
  const post = (a: ReturnType<typeof app>, b: unknown) => a.request('/api/russian/chat/done', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
  it('lists the playable scripts', async () => {
    const { db, meet } = rig()
    meet(...keys)
    const r = await (await app(db).request('/api/russian/chat')).json()
    expect(r.scripts.length).toBe(3)
    expect(r.scripts[0].lines[0]).toMatchObject({ who: 'them', audio: true })
  })
  it('done only logs: no review row, no schedule change', async () => {
    const { db, meet } = rig()
    meet(...keys)
    const snap = () => JSON.stringify([db.prepare('SELECT * FROM ru_cards').all(), db.prepare('SELECT * FROM ru_reviews').all()])
    const before = snap()
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    expect((await post(app(db), { name: 'Long time', lines: 3, misses: 1 })).status).toBe(200)
    expect(log).toHaveBeenCalledWith('ru-chat', JSON.stringify({ name: 'Long time', lines: 3, misses: 1 }))
    log.mockRestore()
    expect(snap()).toBe(before)
    for (const bad of [{ lines: 1, misses: 0 }, { name: 'a', lines: -1, misses: 0 }, { name: 'a', lines: 1, misses: 'x' }]) expect((await post(app(db), bad)).status).toBe(400)
  })
})
