import { describe, expect, it } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ruImport } from '../src/russian.js'

const tick = () => new Promise((r) => setTimeout(r, 3)) // the queue orders by touched_at: give each tap its own millisecond
const rows = Array.from({ length: 5 }, (_, i) => ({ key: 'k' + i, kind: 'phrase', pos: i + 1, en: 'en' + i, ru: 'Как дела\u0301?'.replace('Как', 'Так' + i), note: null, source: 't' }))
function rig(wav: Buffer | null = null, stories?: NonNullable<Parameters<typeof createApi>[1]>['russian'] extends infer D ? (D extends { stories?: infer S } ? S : never) : never) {
  const db = openDb(':memory:')
  ruImport(db, rows, 'plain', new Date().toISOString())
  const topped: number[] = []
  const app = createApi(db, { russian: { has: () => !!wav, wav: () => wav, topUp: () => { topped.push(1) }, stories } })
  const get = async (p: string) => app.request(p)
  const post = async (p: string, b: unknown) => app.request(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
  return { db, get, post, topped }
}

describe('russian routes', () => {
  it('walks intro, test, review over HTTP', async () => {
    const r = rig()
    let s = await (await r.get('/api/russian')).json()
    expect(s).toMatchObject({ deck: 5, gate: false, next: { mode: 'intro', card: { en: 'en0', audio: false, sounds: expect.stringMatching(/^tak0 /) } }, progress: { newLeft: 3 } })
    const id = s.next.card.id
    await tick()
    s = await (await r.post('/api/russian/intro', { cardId: id })).json()
    expect(s.next.mode).toBe('intro')
    for (let i = 0; i < 2; i++) { await tick(); s = await (await r.post('/api/russian/intro', { cardId: s.next.card.id })).json() }
    expect(s.next).toMatchObject({ mode: 'test', card: { id } })
    s = await (await r.post('/api/russian/review', { cardId: id, grade: 'good' })).json()
    expect(s.progress.doneToday).toBe(1)
    expect(r.db.prepare('SELECT surface, first, due_after FROM ru_reviews').all()).toEqual([expect.objectContaining({ surface: 'app', first: 1 })])
    expect(r.topped.length).toBe(4)
    expect(((await (await r.get('/api/russian/cards')).json()) as unknown[]).length).toBe(1)
  })
  it('409 on a stale card, 400 on a bad grade or card', async () => {
    const r = rig()
    expect((await r.post('/api/russian/review', { cardId: 1, grade: 'good' })).status).toBe(409)
    expect((await r.post('/api/russian/review', { cardId: 1, grade: 'hard' })).status).toBe(400)
    expect(await (await r.post('/api/russian/review', { cardId: 1, grade: 'hard' })).json()).toEqual({ error: 'grade must be good or again' })
    expect((await r.post('/api/russian/review', { cardId: 1, grade: 'good', surface: 'jarvis' })).status).toBe(400)
    expect((await r.post('/api/russian/intro', {})).status).toBe(400)
    expect((await r.post('/api/russian/review', { cardId: 99, grade: 'good' })).status).toBe(404)
  })
  it('audio is 404 without a clip, 200 audio/wav with one', async () => {
    expect((await rig().get('/api/russian/audio/1')).status).toBe(404)
    const res = await rig(Buffer.from('RIFFxxxx')).get('/api/russian/audio/1')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('audio/wav')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('cache-control')).toBe('private, max-age=86400')
  })
  it('the watch route never returns an intro, and returns caps stress', async () => {
    const r = rig()
    expect(await (await r.get('/api/watch/russian')).json()).toEqual({ card: null })
    for (let i = 0; i < 3; i++) { await tick(); await r.post('/api/russian/intro', { cardId: i + 1 }) }
    const w = await (await r.get('/api/watch/russian')).json()
    expect(w.card).toMatchObject({ id: 1, ru: 'так0 делА?', say: expect.stringMatching(/^tak0 .*A\?$/) })
  })
  it('/later: 400, 404, 200 with a different next card; undo 200 brings it back', async () => {
    const r = rig()
    expect((await r.post('/api/russian/later', {})).status).toBe(400)
    expect((await r.post('/api/russian/later', { cardId: 99 })).status).toBe(404)
    expect((await r.post('/api/russian/later', { cardId: 99, undo: true })).status).toBe(404)
    const first = (await (await r.get('/api/russian')).json()).next.card.id
    const res = await r.post('/api/russian/later', { cardId: first })
    expect(res.status).toBe(200)
    expect((await res.json()).next.card.id).not.toBe(first)
    expect(await (await r.get('/api/russian/cards')).json()).toEqual([expect.objectContaining({ id: first, laterUntil: expect.any(String) })])
    const back = await r.post('/api/russian/later', { cardId: first, undo: true })
    expect(back.status).toBe(200)
    expect((await back.json()).next.card.id).toBe(first)
    expect(r.db.prepare('SELECT COUNT(*) AS n FROM ru_reviews').get()).toEqual({ n: 0 })
  })
  it('hide takes a card out of the queue and the seen list', async () => {
    const r = rig()
    for (let i = 0; i < 3; i++) { await tick(); await r.post('/api/russian/intro', { cardId: i + 1 }) }
    await r.post('/api/russian/review', { cardId: 1, grade: 'good' })
    await r.post('/api/russian/hide', { cardId: 1 })
    expect(await (await r.get('/api/russian/cards')).json()).toEqual([])
    expect((await r.post('/api/russian/hide', { cardId: 99 })).status).toBe(404)
    r.db.prepare('UPDATE ru_cards SET suspended = 1 WHERE id IN (2, 3)').run()
    expect((await (await r.get('/api/russian')).json()).next.card.id).toBe(4)
  })
})

describe('russian stories routes', () => {
  const fake = (o: Partial<{ pic: string | null; busy: 'story' | 'picture' | null; renew: 'started' | 'busy' | 'none'; capped: boolean }> = {}) => {
    const renewed: number[] = [], repictured: number[] = []
    return { renewed, repictured, s: { repicture: (id: number) => { repictured.push(id); return o.renew ?? 'started' }, picFile: () => o.pic ?? null, busy: () => o.busy ?? null, renew: (id: number) => { renewed.push(id); return o.renew ?? 'started' }, capped: () => o.capped ?? false } }
  }
  it('without stories a card has mem null and memBusy null', async () => {
    const s = await (await rig().get('/api/russian')).json()
    expect(s.next.card).toMatchObject({ mem: null, memBusy: null })
  })
  it('mem carries the story and the picture URL only when the file exists; memBusy mirrors busy()', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ru-api-'))
    const f = join(dir, '1-1.jpg'); writeFileSync(f, Buffer.from([0xff, 0xd8, 0xff, 0xe0]))
    const r = rig(null, fake({ pic: f, busy: 'picture' }).s)
    r.db.prepare("UPDATE ru_cards SET mem_keyword = 'k', mem_story = 'A KAY', mem_pic = '1-1.jpg', mem_pic_kind = 'meaning', mem_pic_ok = 1 WHERE id = 1").run()
    const s = await (await r.get('/api/russian')).json()
    expect(s.next.card.mem).toEqual({ keyword: 'k', story: 'A KAY', pic: '/api/russian/pic/1-1.jpg', capped: false, canRepicture: false })
    expect(s.next.card.memBusy).toBe('picture')
    const r2 = rig(null, fake({ pic: null, capped: true }).s)
    r2.db.prepare("UPDATE ru_cards SET mem_keyword = 'k', mem_story = 'A KAY', mem_pic = '1-1.jpg', mem_pic_kind = 'meaning', mem_pic_ok = 1 WHERE id = 1").run()
    expect((await (await r2.get('/api/russian')).json()).next.card.mem).toMatchObject({ pic: null, capped: true })
  })
  it('an old story picture, or an unchecked meaning picture, is never sent', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ru-api-'))
    const f = join(dir, '1-1.jpg'); writeFileSync(f, Buffer.from([0xff, 0xd8, 0xff, 0xe0]))
    const r = rig(null, fake({ pic: f }).s)
    for (const [kind, ok] of [[null, null], ['meaning', null]] as const) {
      r.db.prepare("UPDATE ru_cards SET mem_keyword = 'k', mem_story = 'A KAY', mem_pic = '1-1.jpg', mem_pic_kind = ?, mem_pic_ok = ? WHERE id = 1").run(kind, ok)
      expect((await (await r.get('/api/russian')).json()).next.card.mem.pic).toBeNull()
    }
  })
  it('mem carries the word as the card writes it, with the stress mark', async () => {
    const r = rig(null, fake().s)
    r.db.prepare("UPDATE ru_cards SET ru = 'Как дела\u{301}?', mem_keyword = 'k', mem_story = 'A KAY', mem_word = 'дела' WHERE id = 1").run()
    expect((await (await r.get('/api/russian')).json()).next.card.mem.word).toBe('дела\u{301}')
  })
  it('POST story: 400 without id, 503 without stories, 404 for none, 200 with state', async () => {
    expect((await rig(null, fake().s).post('/api/russian/story', {})).status).toBe(400)
    expect((await rig().post('/api/russian/story', { cardId: 1 })).status).toBe(503)
    expect((await rig(null, fake({ renew: 'none' }).s).post('/api/russian/story', { cardId: 1 })).status).toBe(404)
    const f = fake(); const res = await rig(null, f.s).post('/api/russian/story', { cardId: 1 })
    expect(res.status).toBe(200); expect((await res.json()).next).toBeTruthy(); expect(f.renewed).toEqual([1])
  })
  it('mem says when a drawn picture is waiting for its check, failed it, or can be drawn again', async () => {
    const r = rig(null, fake().s)
    const mem = async (kind: string | null, ok: number | null) => {
      r.db.prepare("UPDATE ru_cards SET mem_keyword = 'k', mem_story = 'A KAY', mem_meaning = 'm', mem_pic = '1-1.jpg', mem_pic_kind = ?, mem_pic_ok = ? WHERE id = 1").run(kind, ok)
      return (await (await r.get('/api/russian')).json()).next.card.mem
    }
    expect(await mem('meaning', null)).toMatchObject({ picState: 'checking', canRepicture: true, pic: null })
    expect(await mem('meaning', 0)).toMatchObject({ picState: 'failed', pic: null })
    expect((await mem('meaning', 1)).picState).toBeUndefined()
    expect((await mem(null, null)).picState).toBeUndefined() // an old story picture is not "being checked"
  })
  it('POST picture redraws only the picture: 400, 503, 404, 200, and never renews', async () => {
    expect((await rig(null, fake().s).post('/api/russian/picture', {})).status).toBe(400)
    expect((await rig().post('/api/russian/picture', { cardId: 1 })).status).toBe(503)
    expect((await rig(null, fake({ renew: 'none' }).s).post('/api/russian/picture', { cardId: 1 })).status).toBe(404)
    const f = fake(); expect((await rig(null, f.s).post('/api/russian/picture', { cardId: 1 })).status).toBe(200)
    expect(f.repictured).toEqual([1]); expect(f.renewed).toEqual([])
  })
  it('GET pic serves a jpeg with the safe headers, 404 for an unknown file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ru-api-'))
    const f = join(dir, '1-1.jpg'); writeFileSync(f, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]))
    const r = rig(null, { picFile: (n) => (n === '1-1.jpg' ? f : null), busy: () => null, renew: () => 'started', repicture: () => 'started' })
    const res = await r.get('/api/russian/pic/1-1.jpg')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/jpeg')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('cache-control')).toContain('immutable')
    expect((await r.get('/api/russian/pic/x.jpg')).status).toBe(404)
  })
  it('state carries the practice pool and the reminder switch; /nudge flips it', async () => {
    const r = rig()
    let s = await (await r.get('/api/russian')).json()
    expect(s).toMatchObject({ practice: { count: 0, card: null, recent: false }, nudge: 'on' })
    expect((await r.post('/api/russian/nudge', { on: 'yes' })).status).toBe(400)
    s = await (await r.post('/api/russian/nudge', { on: false })).json(); expect(s.nudge).toBe('off')
    s = await (await r.post('/api/russian/nudge', { on: true })).json(); expect(s.nudge).toBe('on')
    // one card met and answered earlier this week, due later: it is in the pool with the card fields a test card has
    r.db.prepare("UPDATE ru_cards SET fsrs = ?, due_at = ?, introduced_day = ?, touched_at = ? WHERE id = 1").run('{"due":"2999-01-01T00:00:00.000Z","stability":3,"difficulty":5,"elapsed_days":0,"scheduled_days":3,"reps":2,"lapses":0,"learning_steps":0,"state":2}', '2999-01-01T00:00:00.000Z', new Date().toISOString().slice(0, 10), new Date().toISOString())
    s = await (await r.get('/api/russian')).json()
    expect(s.practice).toMatchObject({ count: 1, recent: true, card: { id: 1, en: 'en0', sounds: expect.any(String), audio: false, mem: null } })
  })
})
