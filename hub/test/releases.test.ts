import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { addBook } from '../src/books.js'
import { addReleased, checkReleases, releaseLine, releaseTick } from '../src/releases.js'
import type { AudibleApi } from '../src/audibleLive.js'
import { addTurn } from '../src/turns.js'

const NOW = '2026-11-07T14:00:00.000Z'
function setup() {
  const db = openDb(':memory:'), store = createStore(db)
  const b = addBook(db, { title: 'Defiance of the Fall 13', author: 'TheFirstDefier' }, NOW)!
  db.prepare("UPDATE books SET asin = 'B13', series = 'Defiance of the Fall', series_no = 13, status = 'reading', format = 'audio' WHERE id = ?").run(b.id)
  const calls: string[] = []
  const api: AudibleApi = async (ep) => {
    calls.push(ep)
    if (ep.endsWith('/B13')) return { product: { relationships: [{ relationship_type: 'series', relationship_to_product: 'parent', asin: 'SER', sequence: '13' }] } }
    if (ep.endsWith('/SER')) return { product: { relationships: [12, 13, 14, 15].map((n) => ({ relationship_type: 'series', relationship_to_product: 'child', asin: n === 13 ? 'B13' : `B${n}`, sequence: String(n), sort: String(n) })).concat([{ relationship_type: 'series', relationship_to_product: 'parent', asin: 'X', sequence: '99', sort: '99' } as never]) } }
    if (ep.endsWith('/B14')) return { product: { title: 'Defiance of the Fall 14', release_date: '2026-10-01' } }
    if (ep.endsWith('/B15')) return { product: { title: 'Defiance of the Fall 15', release_date: '2026-12-12' } }
    throw new Error('unexpected ' + ep)
  }
  return { db, store, api, calls }
}

describe('new-release alerts', () => {
  it('tells once per new book above his highest, with released vs preorder wording, never adds', async () => {
    const { db, store, api, calls } = setup()
    const sent: { text: string; keys: { text: string; data: string }[] }[] = []
    const send = async (text: string, keys: { text: string; data: string }[]) => void sent.push({ text, keys })
    expect(await checkReleases(store, api, NOW, send)).toBe(1) // 14 came out 37 days ago: silent baseline; 15 is a preorder
    expect(sent.map((s) => s.text)).toEqual(['New in your series: Defiance of the Fall 15 comes out 12 Dec'])
    expect(sent[0].keys).toEqual([{ text: 'Add Defiance of the Fall 15', data: 'ra:B15' }])
    expect(db.prepare('SELECT count(*) AS n FROM books').get()).toEqual({ n: 1 }) // no auto-add
    sent.length = 0
    store.setSetting('reading_push', '') // cap/quiet state is not what stops a repeat
    expect(await checkReleases(store, api, '2026-11-08T14:00:00.000Z', send)).toBe(0)
    expect(sent).toEqual([])
    expect(calls.filter((c) => c.endsWith('/B13')).length).toBe(1) // series asin resolved once
  })
  it('a book already in the list is skipped; ones not above his highest are skipped', async () => {
    const { db, store, api } = setup()
    addBook(db, { title: 'Defiance 14 in another title', author: null }, NOW)
    db.prepare("UPDATE books SET asin = 'B14' WHERE title LIKE '%another%'").run()
    const sent: string[] = []
    await checkReleases(store, api, NOW, async (t) => void sent.push(t))
    expect(sent).toEqual(['New in your series: Defiance of the Fall 15 comes out 12 Dec'])
  })
  it('Add to my list creates a Not started audio book with asin and series', async () => {
    const { db, store, api } = setup()
    await checkReleases(store, api, NOW, async () => {})
    expect(addReleased(db, 'B15', NOW)).toBe('Added Defiance of the Fall 15 to your list.')
    expect(db.prepare("SELECT title, status, source, format, asin, series, series_no, author FROM books WHERE asin = 'B15'").get()).toMatchObject({ title: 'Defiance of the Fall 15', status: 'want', source: 'audible', format: 'audio', series: 'Defiance of the Fall', series_no: 15, author: 'TheFirstDefier' })
    expect(addReleased(db, 'B15', NOW)).toMatch(/already on your list/)
  })
  it('respects quiet hours and the shared cap without using the day up; one pass a day', async () => {
    const { store, api } = setup()
    const sent: string[] = []
    const send = async (t: string) => void sent.push(t)
    await releaseTick(store, '2026-11-07T23:00:00.000Z', send, api, () => true)
    expect(sent).toEqual([])
    await releaseTick(store, NOW, send, api, () => false) // no login
    expect(sent).toEqual([])
    await releaseTick(store, NOW, send, api, () => true)
    expect(sent.length).toBe(1)
    await releaseTick(store, '2026-11-07T15:00:00.000Z', send, api, () => true)
    expect(sent.length).toBe(1)
  })
  it('wording', () => {
    expect(releaseLine('X', null, '2026-11-07')).toBe('X is out'); expect(releaseLine('X', '2026-11-07', '2026-11-07')).toBe('X is out')
    expect(releaseLine('X', '2027-01-01', '2026-11-07')).toBe('X is coming in 2027 (no date yet)'); expect(releaseLine('X', '2026-12-08', '2026-11-07')).toBe('X comes out 8 Dec')
    expect(releaseLine('X', '2026-01-01', '2026-11-07')).toBe('X is out')
  })
  it('F3: a rejected send records no alert and does not use the push cap; the next pass tells it', async () => {
    const { db, store, api } = setup()
    await expect(checkReleases(store, api, NOW, async () => { throw new Error('down') })).rejects.toThrow()
    expect(db.prepare("SELECT count(*) AS n FROM release_alerts WHERE told = 1").get()).toEqual({ n: 0 })
    expect(store.getSetting('reading_push', '')).toMatch(/ 0$/)
    const sent: string[] = []
    expect(await checkReleases(store, api, NOW, async (t) => void sent.push(t))).toBe(1)
    expect(sent).toEqual(['New in your series: Defiance of the Fall 15 comes out 12 Dec'])
  })
  it('a refused phone alert after the chat turn was saved keeps the rows: his Add keys work (2026-11-07)', async () => {
    const { db, store, api } = setup()
    const send = async (t: string) => { addTurn(db, { at: NOW, source: 'push', who: 'lily', text: t, keys: [] }); throw new Error('ntfy 429') }
    expect(await checkReleases(store, api, NOW, send)).toBe(1)
    const asin = (db.prepare('SELECT asin FROM release_alerts WHERE told = 1').get() as { asin: string }).asin
    expect(addReleased(db, asin, NOW)).toBe('Added Defiance of the Fall 15 to your list.')
    expect(store.getSetting('reading_push', '')).toMatch(/ 1$/)
  })
  it('F6: the cap slot is taken before awaiting: count 2, two concurrent passes send one', async () => {
    const { store, api } = setup()
    store.setSetting('reading_push', '2026-11-07 2')
    const sent: string[] = []
    const send = async (t: string) => { await new Promise((r) => setTimeout(r, 5)); sent.push(t) }
    await Promise.all([checkReleases(store, api, NOW, send), checkReleases(store, api, NOW, send)])
    expect(sent.length).toBe(1)
  })
  it('F7: the highest known book counts every status but dropped: 13 reading + 15 want = no alert for 14; a dropped top book silences the series', async () => {
    const { db, store, api } = setup()
    const w = addBook(db, { title: 'Defiance 15 wanted', author: null }, NOW)!
    db.prepare("UPDATE books SET asin = 'B15', series = 'Defiance of the Fall', series_no = 15, status = 'want' WHERE id = ?").run(w.id)
    db.prepare("INSERT INTO release_alerts (asin, title, series, series_no, at) VALUES ('OLD', 'Defiance of the Fall 1', 'Defiance of the Fall', 1, ?)").run(NOW) // not a first pass
    const sent: string[] = []
    await checkReleases(store, api, NOW, async (t) => void sent.push(t))
    expect(sent).toEqual([]) // 14 is below the 15 he already has
    db.prepare("UPDATE books SET series_no = 16, status = 'dropped' WHERE id = ?").run(w.id)
    await checkReleases(store, api, NOW, async (t) => void sent.push(t))
    expect(sent).toEqual([]) // top book dropped: series quiet (14 and 15 would otherwise alert)
  })
  it('F2: a book with an asin and no series fields gets them from the catalogue once, then is checked; stored values are never overwritten', async () => {
    const db = openDb(':memory:'), store = createStore(db)
    const b = addBook(db, { title: 'Defiance 13', author: 'A' }, NOW)!
    db.prepare("UPDATE books SET asin = 'B13', status = 'reading', format = 'audio' WHERE id = ?").run(b.id)
    const k = addBook(db, { title: 'Kept', author: 'A' }, NOW)!
    db.prepare("UPDATE books SET asin = 'K1', series = 'Mine', status = 'reading' WHERE id = ?").run(k.id) // series_no null: only the number may fill
    const calls: string[] = []
    const api: AudibleApi = async (ep) => {
      calls.push(ep)
      if (ep.endsWith('/B13')) return { product: { relationships: [{ relationship_type: 'series', relationship_to_product: 'parent', asin: 'SER', sequence: '13' }] } }
      if (ep.endsWith('/K1')) return { product: { relationships: [{ relationship_type: 'series', relationship_to_product: 'parent', asin: 'SK', sequence: '2' }] } }
      if (ep.endsWith('/SK')) return { product: { title: 'Other Name', relationships: [] } }
      if (ep.endsWith('/SER') && calls.filter((c) => c.endsWith('/SER')).length === 1) return { product: { title: 'Defiance of the Fall', relationships: [] } }
      if (ep.endsWith('/SER')) return { product: { relationships: [14, 15].map((n) => ({ relationship_type: 'series', relationship_to_product: 'child', asin: `B${n}`, sequence: String(n) })) } }
      if (ep.endsWith('/B15')) return { product: { title: 'Defiance of the Fall 15', release_date: '2026-12-12' } }
      return { product: { title: 'Defiance of the Fall 14', release_date: '2026-10-01' } }
    }
    const sent: string[] = []
    await checkReleases(store, api, NOW, async (t) => void sent.push(t))
    expect(db.prepare('SELECT series, series_no FROM books WHERE id = ?').get(b.id)).toEqual({ series: 'Defiance of the Fall', series_no: 13 })
    expect(db.prepare('SELECT series, series_no FROM books WHERE id = ?').get(k.id)).toEqual({ series: 'Mine', series_no: 2 })
    expect(sent).toEqual(['New in your series: Defiance of the Fall 15 comes out 12 Dec'])
    const n = calls.filter((c) => c.endsWith('/B13')).length
    await checkReleases(store, api, '2026-11-08T14:00:00.000Z', async () => {})
    expect(calls.filter((c) => c.endsWith('/B13')).length).toBe(n) // lookup cached per asin
  })
  it('F8: the 59-alert shape (editions, old releases, 01-01) is a short deduped baseline; a new book next day is one message', async () => {
    const db = openDb(':memory:'), store = createStore(db)
    const b = addBook(db, { title: 'Children of Time', author: 'A' }, NOW)!
    db.prepare("UPDATE books SET asin = 'BT', series = 'Children', series_no = 1, status = 'read', format = 'audio' WHERE id = ?").run(b.id)
    const kids: Record<string, [string, string, number]> = {
      R1: ['Children of Ruin', '2019-05-14', 2], R2: ['Children of Ruin [Dramatized Adaptation]', '2026-10-25', 2], R3: ['Children of Ruin: A Novel', '2019-05-14', 2],
      M1: ['Children of Memory (1 of 2)', '2023-05-25', 3], M2: ['Children of Memory', '2023-05-25', 3],
      O1: ['Old Short Story', '2015-03-03', 4], F1: ['Children of Future', '2027-01-01', 5], N1: ['Fresh Release', '2026-10-20', 6], P1: ['Placeholder Listing', '2200-01-01', 7],
    }
    const extra: Record<string, [string, string, number]> = {}
    const api: AudibleApi = async (ep) => {
      if (ep.endsWith('/BT')) return { product: { relationships: [{ relationship_type: 'series', relationship_to_product: 'parent', asin: 'SER', sequence: '1' }] } }
      if (ep.endsWith('/SER')) return { product: { relationships: Object.entries({ ...kids, ...extra }).map(([asin, [, , seq]]) => ({ relationship_type: 'series', relationship_to_product: 'child', asin, sequence: String(seq) })) } }
      const k = { ...kids, ...extra }[ep.split('/').pop()!]
      return { product: { title: k[0], release_date: k[1] } }
    }
    const sent: { text: string; keys: { text: string; data: string }[] }[] = []
    const send = async (text: string, keys: { text: string; data: string }[]) => void sent.push({ text, keys })
    expect(await checkReleases(store, api, NOW, send)).toBe(2)
    expect(sent.length).toBe(1)
    expect(sent[0].text).toBe('New in your series: Children of Future is coming in 2027 (no date yet) · Fresh Release is out')
    expect(sent[0].keys.map((k) => k.data).sort()).toEqual(['ra:F1', 'ra:N1'])
    expect(db.prepare('SELECT count(*) AS n FROM release_alerts').get()).toEqual({ n: 8 }) // everything recorded, 6 silently
    expect(db.prepare("SELECT 1 FROM release_alerts WHERE asin = 'P1'").get()).toBeUndefined() // Audible's 2200-01-01 "no date": not news, not recorded, looked at again later
    extra.X1 = ['Brand New Book', '2026-11-06', 7]
    sent.length = 0
    store.setSetting('reading_push', '')
    expect(await checkReleases(store, api, '2026-11-08T14:00:00.000Z', send)).toBe(1)
    expect(sent.map((s) => s.text)).toEqual(['New in your series: Brand New Book is out'])
  })

  it('round 2: "Series, Book 14" and "Book 15" are two books, not editions', async () => {
    const db = openDb(':memory:'), store = createStore(db)
    const b = addBook(db, { title: 'Saga, Book 13', author: 'A' }, NOW)!
    db.prepare("UPDATE books SET asin = 'S13', series = 'Saga', series_no = 13, status = 'reading', format = 'audio' WHERE id = ?").run(b.id)
    const api: AudibleApi = async (ep) => {
      if (ep.endsWith('/S13')) return { product: { relationships: [{ relationship_type: 'series', relationship_to_product: 'parent', asin: 'SG', sequence: '13' }] } }
      if (ep.endsWith('/SG')) return { product: { relationships: [14, 15].map((n) => ({ relationship_type: 'series', relationship_to_product: 'child', asin: `S${n}`, sequence: String(n) })) } }
      return { product: { title: `Saga, Book ${ep.endsWith('/S14') ? 14 : 15}`, release_date: '2026-12-12' } }
    }
    const sent: string[] = []
    await checkReleases(store, api, NOW, async (t) => void sent.push(t))
    expect(sent[0]).toContain('Saga, Book 14'); expect(sent[0]).toContain('Saga, Book 15')
  })
  it('round 2: a failed send does not use the day up, and waits an hour before the next try', async () => {
    const { store, api } = setup()
    let fail = true; const sent: string[] = []
    const send = async (t: string) => { if (fail) throw new Error('down'); sent.push(t) }
    await releaseTick(store, NOW, send, api, () => true)
    fail = false
    await releaseTick(store, '2026-11-07T14:30:00.000Z', send, api, () => true)
    expect(sent).toEqual([])
    await releaseTick(store, '2026-11-07T15:01:00.000Z', send, api, () => true)
    expect(sent.length).toBe(1)
  })
})
