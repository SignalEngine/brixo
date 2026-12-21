import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { addBook } from '../src/books.js'
import { addNote, setPlace } from '../src/bookMemory.js'
import { briefInput, briefsMuted, catchUp, muteBriefs, pushBriefs, type BriefParts, type BriefWriter } from '../src/briefs.js'
import type { Listen } from '../src/audibleLive.js'

const NOW = '2026-11-07T14:00:00.000Z' // 14:00 London (GMT in November)
const PARTS: BriefParts = { last: 'a', stage: 'b', stakes: 'c', thread: 'd' }
function setup(place = 10) {
  const db = openDb(':memory:'), store = createStore(db)
  const b = addBook(db, { title: 'Defiance 13', author: 'A' }, NOW)!
  db.prepare("UPDATE books SET status = 'reading' WHERE id = ?").run(b.id)
  for (let c = 1; c <= 12; c++) addNote(db, b.id, { chapter: c, page: null, note: `event of chapter ${c}`, source: 'research' }, NOW)
  setPlace(db, b.id, { chapter: place, page: null, pct: null, source: 'audible' }, NOW)
  return { db, store, id: b.id }
}
const listen = (id: number, over: Partial<Listen> = {}): Listen => ({ bookId: id, positionMs: 1, heardAt: '2026-11-07T13:50:00.000Z', prevAt: null, prevHeardAt: '2026-11-07T08:00:00.000Z', forward: true, ...over })

describe('previously on', () => {
  it('on demand uses chapters up to N-1, push up to N-2, never the chapter he is in or later', () => {
    const { db, id } = setup(10)
    const d = briefInput(db, id, 'demand')!, p = briefInput(db, id, 'push')!
    expect(Math.max(...d.notes.map((n) => n.chapter))).toBe(9)
    expect(Math.max(...p.notes.map((n) => n.chapter))).toBe(8)
    expect(JSON.stringify(d)).not.toMatch(/chapter (10|11|12)\b/)
  })
  it('a chapter-1 start has nothing behind it: no brief input', () => {
    expect(briefInput(setup(1).db, setup(1).id, 'demand')).toBeNull()
  })
  it('a series adds the earlier finished books compactly', () => {
    const { db, id } = setup(10)
    const e = addBook(db, { title: 'Defiance 12', author: 'A' }, NOW)!
    db.prepare("UPDATE books SET status = 'read', series = 'DotF', series_no = 12 WHERE id = ?").run(e.id)
    db.prepare("UPDATE books SET series = 'DotF', series_no = 13 WHERE id = ?").run(id)
    addNote(db, e.id, { chapter: 78, page: null, note: 'the book 12 ending', source: 'research' }, NOW)
    expect(briefInput(db, id, 'demand')!.earlier).toEqual([{ title: 'Defiance 12', chapters: ['78: the book 12 ending'] }])
  })
  it('6 h dedupe: a second ask returns the stored brief without calling the writer', async () => {
    const { db, id } = setup(10)
    let calls = 0
    const w: BriefWriter = async () => { calls++; return PARTS }
    const a = await catchUp(db, id, NOW, w, 'demand'), b = await catchUp(db, id, '2026-11-07T18:00:00.000Z', w, 'demand'), c = await catchUp(db, id, '2026-11-07T20:30:00.000Z', w, 'demand')
    expect([a!.reused, b!.reused, c!.reused, calls]).toEqual([false, true, false, 2])
  })
  it('a cached brief is not reused after the place is rewound (no later-chapter text)', async () => {
    const { db, id } = setup(20)
    for (let c = 13; c <= 20; c++) addNote(db, id, { chapter: c, page: null, note: `event of chapter ${c}`, source: 'research' }, NOW)
    const w: BriefWriter = async (i) => ({ ...PARTS, last: `up to ${i.upto}` })
    expect((await catchUp(db, id, NOW, w, 'demand'))!.text).toMatch(/up to 19/)
    setPlace(db, id, { chapter: 5, page: null, pct: null, source: 'chat' }, '2026-11-07T14:30:00.000Z')
    const b = (await catchUp(db, id, '2026-11-07T15:00:00.000Z', w, 'demand'))!
    expect(b.reused).toBe(false)
    expect(b.text).toMatch(/up to 4/)
    expect(b.text).not.toMatch(/19/)
  })
  it('a rejected send records nothing: no count, and the next pass sends the brief', async () => {
    const { store, id } = setup(10)
    const w: BriefWriter = async () => PARTS
    expect(await pushBriefs(store, [listen(id)], NOW, w, async () => { throw new Error('telegram down') })).toBe(0)
    expect(store.getSetting('reading_push', '')).toMatch(/ 0$/)
    const sent: string[] = []
    expect(await pushBriefs(store, [listen(id)], NOW, w, async (t) => void sent.push(t))).toBe(1)
    expect(sent.length).toBe(1)
  })
  it('the shared cap is taken before awaiting: count 2, two concurrent passes send one', async () => {
    const a = setup(10), b2 = addBook(a.db, { title: 'Other', author: 'A' }, NOW)!
    a.db.prepare("UPDATE books SET status = 'reading' WHERE id = ?").run(b2.id)
    for (let c = 1; c <= 12; c++) addNote(a.db, b2.id, { chapter: c, page: null, note: `ev ${c}`, source: 'research' }, NOW)
    setPlace(a.db, b2.id, { chapter: 10, page: null, pct: null, source: 'audible' }, NOW)
    a.store.setSetting('reading_push', '2026-11-07 2')
    const sent: string[] = []
    const w: BriefWriter = async () => { await new Promise((r) => setTimeout(r, 5)); return PARTS }
    const send = async (t: string) => { await new Promise((r) => setTimeout(r, 5)); sent.push(t) }
    await Promise.all([pushBriefs(a.store, [listen(a.id)], NOW, w, send), pushBriefs(a.store, [listen(b2.id)], NOW, w, send)])
    expect(sent.length).toBe(1)
  })
  it('pushes only after a ≥4 h gap, forward moves only, and Not now mutes for 3 days', async () => {
    const { db, store, id } = setup(10)
    const sent: string[] = []
    const w: BriefWriter = async () => PARTS, send = async (t: string) => void sent.push(t)
    expect(await pushBriefs(store, [listen(id, { prevHeardAt: '2026-11-07T11:00:00.000Z' })], NOW, w, send)).toBe(0) // 2h50 gap: same session
    expect(await pushBriefs(store, [listen(id, { forward: false })], NOW, w, send)).toBe(0)
    expect(await pushBriefs(store, [listen(id, { prevHeardAt: null })], NOW, w, send)).toBe(0) // first sample ever: no earlier move
    muteBriefs(store, id, NOW)
    expect(briefsMuted(store, id, '2026-11-09T14:00:00.000Z')).toBe(true)
    expect(briefsMuted(store, id, '2026-11-10T14:01:00.000Z')).toBe(false)
    expect(await pushBriefs(store, [listen(id)], NOW, w, send)).toBe(0)
    expect(await pushBriefs(store, [listen(id)], '2026-11-11T14:00:00.000Z', w, send)).toBe(1)
    expect(sent[0]).toMatch(/^Previously on Defiance 13\nLast time: a/)
  })
  it('no push in quiet hours, and the shared daily cap stops the fourth', async () => {
    const { db, store, id } = setup(10)
    const w: BriefWriter = async () => PARTS, send = async () => {}
    expect(await pushBriefs(store, [listen(id)], '2026-11-07T23:00:00.000Z', w, send)).toBe(0)
    expect(await pushBriefs(store, [listen(id)], '2026-11-07T06:00:00.000Z', w, send)).toBe(0)
    store.setSetting('reading_push', '2026-11-07 3')
    expect(await pushBriefs(store, [listen(id)], NOW, w, send)).toBe(0)
    expect(db.prepare('SELECT count(*) AS n FROM book_briefs').get()).toEqual({ n: 0 })
  })
})

describe('catch me up from chat', () => {
  it('routes "catch me up" and "previously on" before the model, with an optional title', async () => {
    const { ingestText } = await import('../src/ingest.js')
    const { fakeAi } = await import('./fakes.js')
    const { db, store } = setup(10)
    const w: BriefWriter = async () => PARTS
    const r = await ingestText(store, fakeAi(), 'catch me up', NOW, null, { briefWriter: w })
    expect(r.reply).toMatch(/^Previously on Defiance 13/)
    const r2 = await ingestText(store, fakeAi(), 'Previously on Defiance 13', NOW, null, { briefWriter: w })
    expect(r2.reply).toMatch(/^Previously on Defiance 13/)
    const r3 = await ingestText(store, fakeAi(), 'catch me up on Nonexistent Book', NOW, null, { briefWriter: w })
    expect(r3.reply).toMatch(/don't know a book/)
    expect(db.prepare('SELECT count(*) AS n FROM book_briefs').get()).toEqual({ n: 1 })
  })
  it('a finished prologue (chapter 0) can be briefed from chapter 1', () => {
    const { db, id } = setup(1)
    addNote(db, id, { chapter: 0, page: null, note: 'the prologue happens', source: 'research' }, NOW)
    expect(briefInput(db, id, 'demand')!.notes).toEqual([{ chapter: 0, note: 'the prologue happens' }])
  })
})
