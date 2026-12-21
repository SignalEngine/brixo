import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { addBook } from '../src/books.js'
import { addNote, setPlace } from '../src/bookMemory.js'
import { fellAsleep, missedRecap } from '../src/fellAsleep.js'
import { morningNote } from '../src/morning.js'

const M = 60_000
// Chapters of 30 min each: Ch 1 at 0, Ch 2 at 30 min, ... Ch 6 at 150 min.
function setup() {
  const db = openDb(':memory:')
  const b = addBook(db, { title: 'Defiance 13', author: 'A' }, '2026-11-01T00:00:00.000Z')!
  db.prepare("UPDATE books SET asin = 'A1', status = 'reading' WHERE id = ?").run(b.id)
  const ins = db.prepare('INSERT INTO book_chapters (book_id, idx, n, title, start_ms, length_ms) VALUES (?, ?, ?, ?, ?, ?)')
  for (let i = 0; i < 6; i++) ins.run(b.id, i, i + 1, `Chapter ${i + 1}`, i * 30 * M, 30 * M)
  for (let c = 1; c <= 6; c++) addNote(db, b.id, { chapter: c, page: null, note: `note ${c}`, source: 'research' }, '2026-11-01T00:00:00.000Z')
  return { db, id: b.id }
}
const listen = (db: ReturnType<typeof openDb>, id: number, posMin: number, heard: string) => db.prepare('INSERT INTO book_listens (book_id, at, position_ms, heard_at) VALUES (?, ?, ?, ?)').run(id, heard, posMin * M, heard)
const NIGHT = { start: '2026-11-06T23:40:00.000Z', end: '2026-11-07T07:00:00.000Z' } // London = UTC in November

describe('fell asleep to an audiobook', () => {
  it('fixture night: last pre-sleep sample, audio ran on past onset', () => {
    const { db, id } = setup()
    listen(db, id, 72, '2026-11-06T23:38:00.000Z') // Ch 3, 12 min in
    listen(db, id, 120, '2026-11-07T00:30:00.000Z') // Ch 5, 50 min after sleep start
    const [f] = fellAsleep(db, NIGHT)
    expect(f.line).toBe('You fell asleep around 23:40 in Defiance 13, about Ch 3 (12 min in). It kept playing to Ch 5. Rewind to Ch 3, 12:00.')
    expect(f.key.data).toBe(`fm:${id}:3:5`)
  })
  it('no pre-sleep sample: extrapolates back from the last one at 1x', () => {
    const { db, id } = setup()
    listen(db, id, 100, '2026-11-07T00:40:00.000Z') // 60 min after onset -> est 40 min = Ch 2, 10 min in
    expect(fellAsleep(db, NIGHT)[0].line).toContain('about Ch 2 (10 min in)')
  })
  it('no card when the audio stopped before sleep or within 10 min of it', () => {
    const { db, id } = setup()
    listen(db, id, 72, '2026-11-06T23:38:00.000Z')
    expect(fellAsleep(db, NIGHT)).toEqual([])
    listen(db, id, 80, '2026-11-06T23:48:00.000Z') // 8 min past onset
    expect(fellAsleep(db, NIGHT)).toEqual([])
    listen(db, id, 120, '2026-11-06T23:48:00.000Z') // a big jump, but heard only 8 min past onset: still not 10 min of audio
    expect(fellAsleep(db, NIGHT)).toEqual([])
  })
  it('appears on the morning card with its key, and only when he slept', async () => {
    const { db, id } = setup()
    listen(db, id, 72, '2026-11-06T23:38:00.000Z'); listen(db, id, 120, '2026-11-07T00:30:00.000Z')
    db.prepare('INSERT INTO sleep_sessions (start, end, duration_s, stages) VALUES (?, ?, ?, ?)').run(NIGHT.start, NIGHT.end, 26400, '[]')
    const now = '2026-11-07T09:30:00.000Z'
    const sleepNote = await morningNote(db, now, 'sleep')
    expect(sleepNote.lines.some((l) => l.startsWith('You fell asleep around 23:40'))).toBe(true)
    expect(sleepNote.keys).toEqual([{ text: 'What did I miss?', data: `fm:${id}:3:5` }])
    expect((await morningNote(db, now, 'backstop')).keys).toEqual([])
  })
  it('"What did I miss?" shows only chapters behind his place', () => {
    const { db, id } = setup()
    setPlace(db, id, { chapter: 5, page: null, pct: null, source: 'audible' }, '2026-11-07T07:00:00.000Z')
    const r = missedRecap(db, id, 3, 5)
    expect(r).toContain('Ch 3: note 3'); expect(r).toContain('Ch 4: note 4'); expect(r).not.toContain('note 5')
  })
  it('"What did I miss?" stays under the Telegram limit with many long notes', () => {
    const { db, id } = setup()
    for (let c = 1; c <= 9; c++) addNote(db, id, { chapter: c, page: null, note: 'x'.repeat(600), source: 'research' }, '2026-11-07T06:00:00.000Z')
    setPlace(db, id, { chapter: 10, page: null, pct: null, source: 'audible' }, '2026-11-07T07:00:00.000Z')
    expect(missedRecap(db, id, 1, 9).length).toBeLessThanOrEqual(3500)
  })
})
