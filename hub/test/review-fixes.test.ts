import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { openDb } from '../src/db.js'
import { addBook } from '../src/books.js'
import { addFact, setPlace } from '../src/bookMemory.js'
import { createArt } from '../src/bookArt.js'
import type { Ai } from '../src/ai.js'
import type { Engine } from '../src/artDraw.js'
import { fakeAi } from './fakes.js'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
const T0 = '2026-11-08T23:00:00.000Z'
const STYLE = 'Crime graphic novel'
const HEAD = 'Characters, matching the reference images exactly (same species, face, hair, clothes; only pose and expression change): '
const panelOf = (scene: string, cast: [string, string][]) => `Comic panel, medium shot. ${scene}.. Setting: x. ${HEAD}${cast.map(([n, l]) => `${n}: ${l}`).join('; ')}. Acting: ${cast.map(([n]) => `${n} — stands`).join('; ')}. ${STYLE}. no text, no speech bubbles, no letters`

function world(opts: { prompt: string; caption?: string; bubbles?: unknown; chars: string[]; recast: { from: string; to: string }[]; artChapter?: number }) {
  const db = openDb(':memory:')
  const book = addBook(db, { title: 'Baited', author: null }, T0)!
  setPlace(db, book.id, { chapter: 12, page: 100, pct: null, source: 'photo' }, T0)
  for (const c of opts.chars) db.prepare("INSERT INTO book_characters (book_id, name, look, look_src, look_chapter, at) VALUES (?, ?, ?, 'research', 1, ?)").run(book.id, c, `look of ${c}`, T0)
  db.prepare("INSERT INTO book_art (id, book_id, kind, chapter, upto_page, style, status, created_at) VALUES (7, ?, 'comic', ?, NULL, ?, 'ready', ?)").run(book.id, opts.artChapter ?? 2, STYLE, T0)
  db.prepare("INSERT INTO book_panels (art_id, n, prompt, caption, bubbles, status) VALUES (7, 1, ?, ?, ?, 'ready')").run(opts.prompt, opts.caption ?? 'cap', JSON.stringify(opts.bubbles ?? []))
  const dir = mkdtempSync(join(tmpdir(), 'rf-'))
  const draws: string[] = []
  const engine: Engine = async (prompt, _refs, out) => { draws.push(prompt); mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, PNG); return 'ok' }
  const ai = fakeAi({ artFeedback: async () => ({ looks: [], personalities: [], bookNote: null, panelFix: null, recast: opts.recast, ask: null }), characterLook: async (i: { name: string }) => `guess ${i.name}` } as Partial<Ai>)
  const art = createArt({ db, ai, engines: { codex: engine, api: async () => 'failed' }, artDir: join(dir, 'art'), notify: async () => {}, now: () => T0 })
  const row = () => db.prepare('SELECT prompt, caption, bubbles FROM book_panels WHERE art_id = 7 AND n = 1').get() as { prompt: string; caption: string; bubbles: string | null }
  return { db, book, art, draws, row }
}

describe('review fixes', () => {
  it('2: recasting a chapter-2 panel uses the chapter-2 look of the target, not the chapter-10 one', async () => {
    const w = world({ prompt: panelOf('Fern waits', [['Fern', 'look of Fern']]), chars: ['Fern'], recast: [{ from: 'Fern', to: 'Nick' }] })
    addFact(w.db, w.book.id, { name: 'Nick', chapter: 2, page: 5, fact: 'a lad', look: 'young lean Nick' }, T0)
    addFact(w.db, w.book.id, { name: 'Nick', chapter: 10, page: 5, fact: 'grown', look: 'old grey Nick' }, T0)
    w.art.panelFeedback(7, 1, 'wrong person'); await w.art.idle()
    expect(w.row().prompt).toContain('Nick: young lean Nick')
    expect(w.row().prompt).not.toContain('old grey Nick')
  })
  it('3: a chain Fern → Nick then Pell → Fern keeps one entry each', async () => {
    const w = world({ prompt: panelOf('Fern and Pell talk', [['Fern', 'look of Fern'], ['Pell', 'look of Pell']]), chars: ['Fern', 'Pell', 'Nick'], recast: [{ from: 'Fern', to: 'Nick' }, { from: 'Pell', to: 'Fern' }] })
    w.art.panelFeedback(7, 1, 'wrong people'); await w.art.idle()
    const p = w.row().prompt, cast = p.slice(p.indexOf(HEAD))
    expect(cast).toContain('Nick: look of Nick; Fern: look of Fern. Acting:')
    expect(cast.match(/Fern:/g)).toHaveLength(1); expect(cast.match(/Nick:/g)).toHaveLength(1); expect(cast).not.toContain('Pell')
  })
  it('4: a recast rewrites the caption and bubbles that named the old character', async () => {
    const w = world({ prompt: panelOf('Big Joel waits', [['Big Joel', 'look of Big Joel']]), caption: 'Big Joel opens the door', bubbles: [{ who: 'Big Joel', text: 'Come in' }], chars: ['Big Joel', 'Nick Harrow'], recast: [{ from: 'Big Joel', to: 'Nick Harrow' }] })
    w.art.panelFeedback(7, 1, 'not john'); await w.art.idle()
    const r = w.row()
    expect(r.caption).toBe('Nick Harrow opens the door'); expect(JSON.parse(r.bubbles!)).toEqual([{ who: 'Nick Harrow', text: 'Come in' }])
  })
})
