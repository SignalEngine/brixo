import { describe, it, expect } from 'vitest'
import { mkdtempSync, existsSync } from 'node:fs'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { openDb } from '../src/db.js'
import { addBook } from '../src/books.js'
import { addFact, addNote, bookMemory, setPlace } from '../src/bookMemory.js'
import { createArt } from '../src/bookArt.js'
import { picturesLeft, type Engine } from '../src/artDraw.js'
import type { Ai, ComicBeat } from '../src/ai.js'

type ComicBeatsInput = { title: string; style: string; chapter: number; notes: string[]; characters: { name: string; facts: string[]; personality: string | null }[]; max: number }
import { fakeAi } from './fakes.js'
import { setOwner } from '../src/ai.js'

setOwner(() => 'Robin') // these tests assert the owner's own wording

const T0 = '2026-11-06T10:00:00.000Z'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
const events = (db: ReturnType<typeof openDb>) => (db.prepare("SELECT text FROM lily_events WHERE kind = 'art' ORDER BY id").all() as { text: string }[]).map((e) => e.text)
const beat = (i: number, who: string[] = ['Fern']): ComicBeat => ({ scene: `scene ${i}`, shot: 'medium', place: '', acting: [], who, caption: `cap ${i}`, bubbles: [{ who: 'Fern', text: 'hi' }] })

function setup(opts: { beats?: ComicBeat[]; aiOver?: Partial<Ai>; engine?: (p: string, refs: string[], out: string, n: number) => 'ok' | 'failed'; notify?: () => Promise<void> } = {}) {
  const db = openDb(':memory:')
  const book = addBook(db, { title: 'Brigands and Breadknives', author: 'Travis Baldree' }, T0)!
  setPlace(db, book.id, { chapter: 11, page: 79, pct: null, source: 'photo' }, T0)
  addNote(db, book.id, { chapter: 10, page: 40, note: 'ten note Fern', source: 'photo' }, T0)
  addNote(db, book.id, { chapter: 11, page: 70, note: 'eleven note Fern Pell Big Joel: a shop, lamplight, the shop, the road', source: 'photo' }, T0)
  addFact(db, book.id, { name: 'Fern', chapter: 10, page: 40, fact: 'a rat', look: null }, T0)
  addFact(db, book.id, { name: 'Pell', chapter: 11, page: 70, fact: 'owns the shop', look: 'a tall orc' }, T0)
  const dir = mkdtempSync(join(tmpdir(), 'art-'))
  const calls = { beats: [] as ComicBeatsInput[], looks: [] as string[], styles: 0, recaps: [] as number[][], briefs: [] as { chapter: number; known: string[] }[] }
  const draws: { prompt: string; refs: string[]; out: string }[] = []
  let live = 0, maxLive = 0, n = 0
  const order: string[] = []
  const engine: Engine = async (prompt, refs, out) => {
    live++; maxLive = Math.max(maxLive, live); n++
    draws.push({ prompt, refs, out }); order.push(prompt)
    await new Promise((r) => setTimeout(r, 5))
    live--
    if ((opts.engine?.(prompt, refs, out, n) ?? 'ok') === 'failed') return 'failed'
    mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, PNG)
    return 'ok'
  }
  const never: Engine = async () => 'failed'
  const notes: { text: string; file?: string }[] = []
  const ai = fakeAi({
    artStyle: async () => { calls.styles++; return 'warm watercolour' },
    characterLook: async (i) => { calls.looks.push(i.name); return `look of ${i.name}` },
    // The comic now goes tags -> storyboard -> gate. This stub plays the model: every sentence is `now`, and each wanted beat cites ALL sentences, so it names every character the notes name.
    comicPlaces: async () => ['a shop, lamplight', 'the shop', 'the road'],
    comicTags: async (ss) => Object.fromEntries(ss.map((x) => [x.id, ['now']])),
    comicStoryboard: async (i) => {
      calls.beats.push({ title: i.title, style: i.style, chapter: i.chapter, notes: i.sentences.map((x) => x.text), characters: i.characters, max: i.max })
      const src = i.sentences.map((x) => x.id)
      const wanted = (opts.beats ?? Array.from({ length: 8 }, (_, k) => beat(k + 1))).slice(0, i.max)
      return { beats: wanted.map((b) => ({ src, cast: b.who.map((w) => i.characters.find((c) => c.name.toLowerCase() === w.toLowerCase())?.name ?? w), place_id: i.places.find((p) => p.text === b.place)?.id ?? null, shot: b.shot, scene: b.scene, caption: b.caption, bubbles: b.bubbles, acting: b.acting })), skipped: [] }
    },
    webRecaps: async (i) => { calls.recaps.push(i.chapters); return i.chapters.map((chapter) => ({ chapter, note: 'web recap' })) },
    ...opts.aiOver,
  })
  const art = createArt({ db, ai, engines: { codex: engine, api: never }, artDir: join(dir, 'art'), notify: async (text, file) => { await opts.notify?.(); notes.push({ text, file }) }, now: () => T0 })
  return { db, id: book.id, art, calls, draws, notes, maxLive: () => maxLive, order, dir }
}
const arts = (db: ReturnType<typeof setup>['db']) => db.prepare('SELECT * FROM book_art ORDER BY id').all() as Record<string, unknown>[]

describe('book art jobs', () => {
  it('comic past his chapter is refused and queues nothing', async () => {
    const s = setup()
    expect(s.art.comic(s.id, 12)).toBe("You haven't reached chapter 12 yet.")
    await s.art.idle()
    expect(arts(s.db)).toHaveLength(0)
    expect(s.draws).toHaveLength(0)
  })

  it("no place → Snap the page you're on first.", async () => {
    const s = setup()
    s.db.prepare('UPDATE books SET pos_chapter = NULL, pos_page = NULL WHERE id = ?').run(s.id)
    expect(s.art.comic(s.id, 11)).toBe("Snap the page you're on first.")
    expect(s.art.scene(s.id, 'Fern: a note', 11, 79)).toBe("Snap the page you're on first.")
  })

  it('comic of his chapter stores upto_page 79 and uses only visible notes', async () => {
    const s = setup()
    addNote(s.db, s.id, { chapter: 11, page: 90, note: 'SPOILER later page', source: 'photo' }, T0)
    expect(s.art.comic(s.id, 11)).toBe("Making a comic of chapter 11. I'll tell you when it's ready.")
    await s.art.idle()
    expect(arts(s.db)[0]).toMatchObject({ kind: 'comic', chapter: 11, upto_page: 79, status: 'ready', style: 'warm watercolour' })
    expect(JSON.stringify(s.calls.beats[0])).not.toContain('SPOILER')
    expect(s.calls.beats[0].notes).toEqual(['eleven note Fern Pell Big Joel: a shop, lamplight, the shop, the road', 'web recap']) // Task 10: his own visible notes plus the chapter's web recap
    expect(s.notes.at(-1)!.text).toBe('Brigands and Breadknives chapter 11 comic is ready (8 panels).')
    expect(s.notes.at(-1)!.file).toMatch(/\.jpg$/)
    expect(existsSync(s.notes.at(-1)!.file!)).toBe(true)
  })

  it('a chapter 10 comic never sees a chapter 11 fact (beats and look inputs)', async () => {
    const s = setup()
    addFact(s.db, s.id, { name: 'Fern', chapter: 11, page: 50, fact: 'X is secretly a dragon', look: null }, T0)
    addFact(s.db, s.id, { name: 'Pell', chapter: 10, page: 5, fact: 'sells bread', look: null }, T0)
    const looks: string[] = []
    const t = setup({ aiOver: { characterLook: async (i) => { looks.push(JSON.stringify(i)); return `look of ${i.name}` } } })
    addFact(t.db, t.id, { name: 'Fern', chapter: 11, page: 50, fact: 'X is secretly a dragon', look: null }, T0)
    s.art.comic(s.id, 10); await s.art.idle()
    t.art.comic(t.id, 10); await t.art.idle()
    expect(JSON.stringify(s.calls.beats[0])).not.toContain('dragon')
    expect(JSON.stringify(s.calls.beats[0])).toContain('a rat')
    expect(looks.length).toBeGreaterThan(0)
    expect(looks.join('')).not.toContain('dragon')
  })

  it('panel prompts end with the no-text line and carry the references', async () => {
    const s = setup()
    s.art.comic(s.id, 11); await s.art.idle()
    const panel = s.draws.find((d) => d.prompt.startsWith('Comic panel'))!
    expect(panel.prompt.endsWith('no text, no speech bubbles, no letters')).toBe(true)
    expect(panel.prompt).toContain('Fern: ')
    expect(panel.refs).toHaveLength(1)
    const ref = s.draws.find((d) => d.prompt.startsWith('Character reference portrait'))!
    expect(ref.prompt.endsWith('no text, no speech bubbles, no letters')).toBe(true)
  })

  it('finished chapter without web note runs webRecaps for exactly [N]', async () => {
    const s = setup()
    s.art.comic(s.id, 10); await s.art.idle()
    expect(s.calls.recaps).toEqual([[10]])
    expect(arts(s.db)[0]).toMatchObject({ chapter: 10, upto_page: null })
    s.art.comic(s.id, 10); await s.art.idle()
    expect(s.calls.recaps).toEqual([[10]]) // the web note now exists
  })

  it('a chapter with no notes, no web recap and no brief is short: beats are never asked for', async () => {
    const s = setup({ aiOver: { webRecaps: async () => [], chapterBrief: async () => null } })
    s.art.comic(s.id, 9); await s.art.idle()
    expect(s.calls.beats).toHaveLength(0)
    expect(arts(s.db)[0].status).toBe('short')
    expect(s.draws).toHaveLength(0)
  })

  it('3 beats → short + snap-more notify, nothing drawn', async () => {
    const s = setup({ beats: [beat(1), beat(2), beat(3)] })
    s.art.comic(s.id, 11); await s.art.idle()
    expect(arts(s.db)[0].status).toBe('short')
    expect(s.notes.at(-1)!.text).toBe('Snap a few more pages from chapter 11 first.')
    expect(s.draws).toHaveLength(0)
  })

  it('cap too small → nothing drawn, cap message notified', async () => {
    const s = setup()
    s.db.prepare("INSERT INTO settings (key, value) VALUES ('art_cap', '5')").run()
    s.art.comic(s.id, 11); await s.art.idle()
    expect(s.draws).toHaveLength(0)
    expect(arts(s.db)[0].status).toBe('failed')
    expect(s.notes.at(-1)!.text).toBe("Today's picture limit is used (5 left, this needs 9).")
  })

  it('names differing only in case are one character: one ref, cap counts it once', async () => {
    const s = setup({ beats: [beat(1, ['Fern']), beat(2, ['fern']), beat(3, ['FERN']), beat(4, ['Fern'])] })
    s.db.prepare("INSERT INTO settings (key, value) VALUES ('art_cap', '5')").run()
    s.art.comic(s.id, 11); await s.art.idle()
    expect(s.draws.filter((d) => d.prompt.startsWith('Character reference'))).toHaveLength(1)
    expect(s.draws).toHaveLength(5)
  })

  it('refs are reused: a second comic draws no new ref for the same character and style', async () => {
    const s = setup()
    s.art.comic(s.id, 11); await s.art.idle()
    const refs1 = s.draws.filter((d) => d.prompt.startsWith('Character reference')).length
    expect(refs1).toBe(1)
    s.art.comic(s.id, 11); await s.art.idle()
    expect(s.draws.filter((d) => d.prompt.startsWith('Character reference')).length).toBe(1)
    expect(s.calls.styles).toBe(1)
  })

  it('style change remakes refs on next use but keeps old comic panel paths', async () => {
    const s = setup()
    s.art.comic(s.id, 11); await s.art.idle()
    const old = (s.db.prepare('SELECT path FROM book_panels WHERE art_id = 1 ORDER BY n').all() as { path: string }[]).map((r) => r.path)
    expect(s.art.setStyle(s.id, 'manga')).toBe('New pictures of Brigands and Breadknives will be manga.')
    s.art.comic(s.id, 11); await s.art.idle()
    expect(s.draws.filter((d) => d.prompt.startsWith('Character reference')).length).toBe(2)
    expect(arts(s.db)[1].style).toBe('manga')
    expect((s.db.prepare('SELECT path FROM book_panels WHERE art_id = 1 ORDER BY n').all() as { path: string }[]).map((r) => r.path)).toEqual(old)
    for (const p of old) expect(existsSync(p)).toBe(true)
  })

  it("failed panel doesn't stop the rest; art ready with the others", async () => {
    const s = setup({ engine: (p) => (p.includes('scene 3') ? 'failed' : 'ok') })
    s.art.comic(s.id, 11); await s.art.idle()
    const st = (s.db.prepare('SELECT status FROM book_panels ORDER BY n').all() as { status: string }[]).map((r) => r.status)
    expect(st.filter((x) => x === 'failed')).toHaveLength(1)
    expect(st.filter((x) => x === 'ready')).toHaveLength(7)
    expect(arts(s.db)[0].status).toBe('ready')
    expect(s.notes.at(-1)!.text).toBe('Brigands and Breadknives chapter 11 comic is ready (7 panels).')
  })

  it('all panels failing makes the art failed', async () => {
    const s = setup({ engine: (p) => (p.startsWith('Comic panel') ? 'failed' : 'ok') })
    s.art.comic(s.id, 11); await s.art.idle()
    expect(arts(s.db)[0].status).toBe('failed')
    expect(events(s.db)).toEqual(['Brigands and Breadknives chapter 11 comic failed'])
  })

  it('a ready comic and a ready picture each write one art event naming the book', async () => {
    const s = setup({ beats: [beat(1)] })
    s.art.scene(s.id, 'Fern bakes', 11, 79); await s.art.idle()
    expect(events(s.db)).toEqual(['Made a picture from Brigands and Breadknives chapter 11'])
    const c = setup()
    c.art.comic(c.id, 11); await c.art.idle()
    expect(events(c.db)).toEqual(['Made the Brigands and Breadknives chapter 11 comic (8 panels)'])
  })

  it('a ready comic whose notify fails stays ready: one ready event, no failed event, no "couldn\'t make" message (R6)', async () => {
    const s = setup({ notify: async () => { throw new Error('telegram down') } })
    s.art.comic(s.id, 11); await s.art.idle()
    expect(arts(s.db)[0].status).toBe('ready')
    expect(events(s.db)).toEqual(['Made the Brigands and Breadknives chapter 11 comic (8 panels)'])
    expect(s.notes).toHaveLength(0)
    expect(s.db.prepare("SELECT untrusted FROM lily_events WHERE kind = 'art'").get()).toEqual({ untrusted: 1 }) // the title is a book's (R1)
  })

  it('jobs run one at a time', async () => {
    const s = setup()
    s.art.comic(s.id, 11)
    s.art.comic(s.id, 10)
    await s.art.idle()
    expect(arts(s.db).map((a) => a.status)).toEqual(['ready', 'ready'])
    expect(s.maxLive()).toBeLessThanOrEqual(2)
    const firstRows = s.db.prepare('SELECT path FROM book_panels WHERE art_id = 1').all() as { path: string }[]
    const secondRows = s.db.prepare('SELECT path FROM book_panels WHERE art_id = 2').all() as { path: string }[]
    const idx = (p: string) => s.draws.findIndex((d) => d.out === p)
    expect(Math.max(...firstRows.map((r) => idx(r.path)))).toBeLessThan(Math.min(...secondRows.map((r) => idx(r.path))))
  })

  it('a scene sticks to its page: a later fact on the same chapter, past that page, is not seen', async () => {
    const s = setup()
    s.art.scene(s.id, 'Fern: a note', 11, 79)
    s.db.prepare("UPDATE books SET pos_page = 120 WHERE id = ?").run(s.id)
    addFact(s.db, s.id, { name: 'Fern', chapter: 11, page: 100, fact: 'is secretly a dragon', look: null }, T0)
    await s.art.idle()
    expect(s.calls.beats).toHaveLength(1)
    expect(JSON.stringify(s.calls.beats[0])).not.toContain('dragon')
    expect(JSON.stringify(s.calls.beats[0])).toContain('a rat')
  })

  it('the cap is checked when the job starts, not when queued', async () => {
    const s = setup()
    s.art.comic(s.id, 11)
    s.art.comic(s.id, 10)
    s.db.prepare("INSERT INTO settings (key, value) VALUES ('art_cap', '12')").run()
    await s.art.idle()
    // first job: 8 panels + 1 ref = 9 of 12; second needs 8 with 3 left
    expect(arts(s.db).map((a) => a.status)).toEqual(['ready', 'failed'])
  })

  it('failStale marks making rows failed', () => {
    const s = setup()
    s.db.prepare("INSERT INTO book_art (book_id, kind, chapter, upto_page, style, status, created_at) VALUES (?, 'comic', 11, 79, 's', 'making', ?)").run(s.id, T0)
    s.db.prepare("INSERT INTO book_panels (art_id, n, prompt, caption, status) VALUES (1, 1, 'p', 'c', 'making')").run()
    expect(s.art.failStale()).toBe(1)
    expect(arts(s.db)[0].status).toBe('failed')
    expect((s.db.prepare('SELECT status FROM book_panels').get() as { status: string }).status).toBe('failed')
  })

  it('failStale puts a redraw that still has its old picture back to ready', () => {
    const s = setup()
    s.db.prepare("INSERT INTO book_art (book_id, kind, chapter, upto_page, style, status, created_at) VALUES (?, 'comic', 11, 79, 's', 'ready', ?)").run(s.id, T0)
    s.db.prepare("INSERT INTO book_panels (art_id, n, prompt, caption, status, path) VALUES (1, 1, 'p', 'c', 'making', '/old.jpg')").run()
    s.art.failStale()
    expect((s.db.prepare('SELECT status, path FROM book_panels').get() as { status: string; path: string })).toEqual({ status: 'ready', path: '/old.jpg' })
  })

  it('failStale releases pending cap reservations', () => {
    const s = setup()
    s.db.prepare("INSERT INTO art_images (at, engine, ok) VALUES (?, 'codex', 0)").run(T0)
    const before = picturesLeft(s.db, T0)
    s.art.failStale()
    expect(picturesLeft(s.db, T0)).toBe(before + 1)
  })

  it('beat names someone who is not a known character → the gate refuses it; nothing is drawn for Mystery', async () => {
    const s = setup({ beats: Array.from({ length: 5 }, (_, k) => beat(k + 1, ['Mystery'])) })
    s.art.comic(s.id, 11); await s.art.idle()
    expect(s.calls.looks).not.toContain('Mystery')
    expect(arts(s.db)[0].status).toBe('short') // every beat refused: under the 4-panel minimum
    expect(s.calls.beats).toHaveLength(3) // first try + 2 retries
  })

  it('a throwing ai fails the art and the queue keeps going', async () => {
    const s = setup({ aiOver: { comicStoryboard: async () => { throw new Error('boom') } } })
    s.art.comic(s.id, 11); await s.art.idle()
    expect(arts(s.db)[0].status).toBe('failed')
    expect(s.notes.at(-1)!.text).toBe("Couldn't make the chapter 11 comic.")
  })

  it('scene: one picture, kind scene, notify with the picture', async () => {
    const s = setup({ beats: [beat(1)] })
    expect(s.art.scene(s.id, 'Fern bakes', 11, 79)).toBe('Drawing that page…')
    await s.art.idle()
    expect(arts(s.db)[0]).toMatchObject({ kind: 'scene', chapter: 11, upto_page: 79, status: 'ready' })
    expect(s.calls.beats[0]).toMatchObject({ max: 1, notes: ['Fern bakes'] })
    expect(s.notes.at(-1)!.text).toBe("Here's that page from Brigands and Breadknives chapter 11.")
    expect(s.notes.at(-1)!.file).toBeTruthy()
  })

  it('redraw replaces one ref; unknown name is refused', async () => {
    const s = setup()
    s.art.comic(s.id, 11); await s.art.idle()
    expect(s.art.redraw(s.id, 'Nobody')).toBe("I don't know Nobody in this book yet.")
    expect(s.art.redraw(s.id, 'fern')).toBe('Redrawing Fern.')
    await s.art.idle()
    expect(s.draws.filter((d) => d.prompt.startsWith('Character reference')).length).toBe(2)
  })

  it('redoPanel redraws one panel; a missing panel is refused', async () => {
    const s = setup()
    s.art.comic(s.id, 11); await s.art.idle()
    const before = s.draws.length
    expect(s.art.redoPanel(1, 99)).toBe("I can't find that panel.")
    expect(s.art.redoPanel(1, 2)).toBe('Redrawing panel 2.')
    expect((s.db.prepare('SELECT status FROM book_panels WHERE art_id = 1 AND n = 2').get() as { status: string }).status).toBe('making') // before the queue reaches it
    await s.art.idle()
    expect(s.draws.length).toBe(before + 1)
    expect((s.db.prepare('SELECT status FROM book_panels WHERE art_id = 1 AND n = 2').get() as { status: string }).status).toBe('ready')
  })

  it('comic of his current chapter uses the whole-chapter web recap, while bookMemory still hides it', async () => {
    const s = setup()
    s.art.comic(s.id, 11); await s.art.idle()
    expect(s.calls.recaps).toEqual([[11]])
    expect(s.calls.beats[0].notes).toEqual(['eleven note Fern Pell Big Joel: a shop, lamplight, the shop, the road', 'web recap'])
    expect(bookMemory(s.db, s.id)!.notes.some((n) => n.note === 'web recap')).toBe(false)
  })

  it('a cached guessed look (look_src NULL) is re-researched once and its refs are dropped', async () => {
    const s = setup()
    const fern = s.db.prepare("SELECT id FROM book_characters WHERE name = 'Fern'").get() as { id: number }
    s.db.prepare("UPDATE book_characters SET look = 'guess' WHERE id = ?").run(fern.id)
    s.db.prepare("INSERT INTO book_character_refs (character_id, style, path, made_at) VALUES (?, 'warm watercolour', '/old/ref.png', ?)").run(fern.id, T0)
    s.art.comic(s.id, 10); await s.art.idle()
    expect(s.calls.looks).toEqual(['Fern'])
    expect(s.db.prepare('SELECT look, look_src FROM book_characters WHERE id = ?').get(fern.id)).toMatchObject({ look: 'look of Fern', look_src: 'research' })
    expect(s.db.prepare('SELECT path FROM book_character_refs WHERE character_id = ?').all(fern.id).map((r) => (r as { path: string }).path)).not.toContain('/old/ref.png')
    expect(s.draws.some((d) => d.prompt.startsWith('Character reference portrait') && d.prompt.includes('look of Fern'))).toBe(true)
    s.art.comic(s.id, 10); await s.art.idle()
    expect(s.calls.looks).toEqual(['Fern'])
  })

  it('an old look with no chapter is not known to be safe: looked up again, and a failed lookup does not draw it', async () => {
    const old = (s: ReturnType<typeof setup>, src: string | null = 'research') => s.db.prepare("UPDATE book_characters SET look = 'a crowned queen', look_src = ?, look_chapter = NULL WHERE name = 'Fern'").run(src)
    const s = setup(); old(s); s.art.comic(s.id, 11); await s.art.idle()
    expect(s.calls.looks).toContain('Fern'); expect(JSON.stringify(s.draws)).not.toContain('crowned')
    const t = setup({ aiOver: { characterLook: async () => { throw new Error('down') } } }); old(t); t.art.comic(t.id, 11); await t.art.idle()
    expect(JSON.stringify(t.draws)).not.toContain('crowned')
    const u = setup({ aiOver: { characterLook: async () => { throw new Error('down') } } }); old(u, null); u.art.comic(u.id, 11); await u.art.idle()
    expect(JSON.stringify(u.draws)).not.toContain('crowned')
  })
  it.each([20, null])('a Redo never uses a portrait from a chapter he has not reached, or an unknown one (%s)', async (chapter) => {
    const s = setup(); s.art.comic(s.id, 11); await s.art.idle()
    const later = join(s.dir, 'later.png'); writeFileSync(later, PNG)
    s.db.prepare('UPDATE book_character_refs SET chapter = ?, path = ?').run(chapter, later)
    const before = s.draws.length; s.art.redoPanel(1, 1); await s.art.idle()
    const fresh = s.draws.slice(before)
    expect(fresh.some((d) => d.prompt.startsWith('Character reference portrait'))).toBe(true)
    expect(fresh.flatMap((d) => d.refs)).not.toContain(later)
  })
  it('a Redo does not pay for a portrait it could not use (a look of unknown chapter)', async () => {
    const s = setup(); s.art.comic(s.id, 11); await s.art.idle()
    s.db.prepare('DELETE FROM book_character_refs').run()
    s.db.prepare("UPDATE book_characters SET look = 'another look', look_src = 'research'").run()
    s.db.prepare("UPDATE book_panels SET prompt = replace(prompt, 'Fern: ', 'Fern: once ')").run()
    const before = s.draws.length; s.art.redoPanel(1, 1); await s.art.idle()
    expect(s.draws.slice(before).map((d) => d.prompt.startsWith('Character reference portrait'))).toEqual([false])
  })
  it('a style he picks while the AI looks for one is kept and used', async () => {
    let pick = () => {}
    const s = setup({ aiOver: { artStyle: async () => { pick(); return 'warm watercolour' } } })
    pick = () => { s.db.prepare("UPDATE books SET art_style = 'inky' WHERE id = ?").run(s.id) }
    s.art.comic(s.id, 11); await s.art.idle()
    expect(arts(s.db)[0]).toMatchObject({ style: 'inky' }); expect(s.db.prepare('SELECT art_style FROM books').get()).toEqual({ art_style: 'inky' })
  })
  it('a failed web lookup falls back to the cached look; the comic is still drawn', async () => {
    const s = setup({ aiOver: { characterLook: async () => { throw new Error('search timed out') } } })
    const fern = s.db.prepare("SELECT id FROM book_characters WHERE name = 'Fern'").get() as { id: number }
    s.db.prepare("UPDATE book_characters SET look = 'guess', look_chapter = 10 WHERE id = ?").run(fern.id)
    s.art.comic(s.id, 10); await s.art.idle()
    expect(arts(s.db)[0].status).toBe('ready')
    expect(s.draws.some((d) => d.prompt.includes('Fern: guess'))).toBe(true)
    expect(s.db.prepare('SELECT look_src FROM book_characters WHERE id = ?').get(fern.id)).toMatchObject({ look_src: null })
  })
})

describe('chapter deep dive', () => {
  const brief = (calls: { briefs: unknown[] }, text = 'dusk, the shop; Fern and Pell argue over a knife') => async (i: { chapter: number; known: string[]; hints: string[] }) => { calls.briefs.push({ chapter: i.chapter, known: i.known, hints: i.hints }); return text }
  const withBrief = (text?: string) => { const c = { briefs: [] as { chapter: number; known: string[]; hints: string[] }[] }; return { c, over: { chapterBrief: brief(c, text) } as Partial<Ai> } }
  const stored = (db: ReturnType<typeof setup>['db']) => db.prepare('SELECT chapter, brief FROM book_chapter_briefs ORDER BY chapter').all() as { chapter: number; brief: string }[]

  it('fetches the brief once, stores it, and it reaches the storyboard notes last', async () => {
    const { c, over } = withBrief()
    const s = setup({ aiOver: over })
    s.art.comic(s.id, 11); await s.art.idle()
    expect(c.briefs).toEqual([{ chapter: 11, known: ['eleven note Fern Pell Big Joel: a shop, lamplight, the shop, the road'], hints: ['web recap'] }]) // the web recap only steers the search, never counts as his
    expect(stored(s.db)).toEqual([{ chapter: 11, brief: 'dusk, the shop; Fern and Pell argue over a knife' }])
    expect(s.calls.beats[0].notes).toEqual(['eleven note Fern Pell Big Joel: a shop, lamplight, the shop, the road', 'web recap', 'dusk, the shop; Fern and Pell argue over a knife'])
  })

  it('a research note on the chapter steers the search as a hint, never as his own', async () => {
    const { c, over } = withBrief()
    const s = setup({ aiOver: over })
    s.db.prepare("INSERT INTO book_notes (book_id, chapter, note, source, at) VALUES (?, 11, 'research eleven', 'research', '2026-11-01T00:00:00Z')").run(s.id)
    s.art.comic(s.id, 11); await s.art.idle()
    expect(c.briefs).toEqual([{ chapter: 11, known: ['eleven note Fern Pell Big Joel: a shop, lamplight, the shop, the road'], hints: ['research eleven'] }])
  })

  it('his place moves back during the web search: no comic, the spoiler refusal is sent', async () => {
    let s!: ReturnType<typeof setup>
    s = setup({ aiOver: { chapterBrief: async () => { s.db.prepare('UPDATE books SET pos_chapter = 10 WHERE id = ?').run(s.id); return 'a brief' } } })
    s.art.comic(s.id, 11); await s.art.idle()
    expect(s.calls.beats).toHaveLength(0)
    expect(s.db.prepare("SELECT COUNT(*) n FROM book_art").get()).toMatchObject({ n: 0 })
    expect(s.notes.at(-1)!.text).not.toMatch(/ready/)
  })

  it('a second comic reuses the stored brief without searching again', async () => {
    const { c, over } = withBrief()
    const s = setup({ aiOver: over })
    s.art.comic(s.id, 11); await s.art.idle()
    s.art.comic(s.id, 11); await s.art.idle()
    expect(c.briefs).toHaveLength(1)
    expect(s.calls.beats).toHaveLength(2)
    expect(s.calls.beats[1].notes.at(-1)).toContain('Fern and Pell')
  })

  it('chapterBrief throwing: the comic is still made from the notes, no row', async () => {
    const s = setup({ aiOver: { chapterBrief: async () => { throw new Error('boom') } } })
    s.art.comic(s.id, 11); await s.art.idle()
    expect(arts(s.db)[0].status).toBe('ready')
    expect(s.calls.beats[0].notes).toEqual(['eleven note Fern Pell Big Joel: a shop, lamplight, the shop, the road', 'web recap'])
    expect(stored(s.db)).toEqual([])
  })

  it('null brief: no row, comic from the notes', async () => {
    const s = setup({ aiOver: { chapterBrief: async () => null } })
    s.art.comic(s.id, 11); await s.art.idle()
    expect(stored(s.db)).toEqual([])
    expect(s.calls.beats[0].notes).toEqual(['eleven note Fern Pell Big Joel: a shop, lamplight, the shop, the road', 'web recap'])
  })

  it('an empty first search gets one retry, and the retry\'s brief is used', async () => {
    let n = 0
    const s = setup({ aiOver: { chapterBrief: async () => (++n === 1 ? null : 'retry brief') } })
    s.art.comic(s.id, 11); await s.art.idle()
    expect(n).toBe(2)
    expect(s.calls.beats[0].notes).toContain('retry brief')
  })

  it('chapter past his place: no chapterBrief call', async () => {
    const { c, over } = withBrief()
    const s = setup({ aiOver: over })
    s.art.comic(s.id, 12); await s.art.idle()
    expect(c.briefs).toEqual([])
    expect(stored(s.db)).toEqual([])
  })

  it('a stored brief is clipped to 600 characters', async () => {
    const { over } = withBrief('x'.repeat(900))
    const s = setup({ aiOver: over })
    s.art.comic(s.id, 11); await s.art.idle()
    expect(stored(s.db)[0].brief).toHaveLength(600)
  })

  it('a scene (visualise this) never searches or uses the brief', async () => {
    const { c, over } = withBrief()
    const s = setup({ aiOver: over })
    s.art.scene(s.id, 'a pig in a hat', 11, 70); await s.art.idle()
    expect(c.briefs).toEqual([])
    expect(s.calls.beats[0].notes).toEqual(['a pig in a hat'])
  })

  it('a place-and-mood page (no now sentence, nobody in it) is drawn, not refused', async () => {
    const note = 'The shop is dim, rain on the glass.'
    const s = setup({
      beats: [beat(1, [])],
      aiOver: { comicPlaces: async () => [], comicTags: async (ss) => Object.fromEntries(ss.map((x) => [x.id, ['place', 'mood']])) },
    })
    s.art.scene(s.id, note, 11, 70); await s.art.idle()
    expect(s.notes.map((n) => n.text).join()).not.toMatch(/Couldn't picture that page/)
    expect(s.draws.length).toBeGreaterThan(0)
  })

  it('F1: a james look wins over a page look and a research look; characterLook is not called', async () => {
    const s = setup({ beats: Array.from({ length: 4 }, (_, k) => beat(k + 1, ['Pell'])) })
    s.db.prepare("UPDATE book_characters SET look = 'green goblin', look_src = 'james' WHERE name = 'Pell'").run()
    addFact(s.db, s.id, { name: 'Pell', chapter: 11, page: 71, fact: 'sells bread', look: 'a page look' }, T0) // a later page look must not replace his
    expect(s.db.prepare("SELECT look FROM book_characters WHERE name = 'Pell'").get()).toEqual({ look: 'green goblin' })
    s.art.comic(s.id, 11); await s.art.idle()
    expect(s.calls.looks).toEqual([])
    expect(s.draws.find((d) => d.prompt.startsWith('Comic panel'))!.prompt).toContain('Pell: green goblin')
    expect(s.draws.find((d) => d.prompt.startsWith('Comic panel'))!.prompt).not.toContain('a tall orc')
    expect(s.db.prepare("SELECT look_src FROM book_characters WHERE name = 'Pell'").get()).toEqual({ look_src: 'james' })
  })

  describe('F3 panelFeedback', () => {
    type Fb = Awaited<ReturnType<Ai['artFeedback']>>
    const fbAi = (r: Omit<Fb, 'personalities' | 'recast' | 'ask'> & Partial<Pick<Fb, 'personalities' | 'recast' | 'ask'>>, seen: unknown[] = []): Partial<Ai> => ({ artFeedback: async (i) => { seen.push(i); return { personalities: [], recast: [], ask: null, ...r } } })
    const two = Array.from({ length: 4 }, (_, k) => beat(k + 1, ['Fern', 'Pell']))
    const panel = (s: ReturnType<typeof setup>, n = 1) => s.db.prepare('SELECT prompt, status FROM book_panels WHERE art_id = 1 AND n = ?').get(n) as { prompt: string; status: string }
    const pell = (s: ReturnType<typeof setup>) => s.db.prepare("SELECT id, look, look_src FROM book_characters WHERE name = 'Pell'").get() as { id: number; look: string; look_src: string | null }

    describe('recast', () => {
      const bj = { ...beat(1, ['Big Joel', 'Fern']), scene: 'Big Joel laughs at the bar', acting: [{ who: 'Big Joel', how: 'laughs' }, { who: 'Fern', how: 'frowns' }] }
      const beatsBJ = [bj, beat(2), beat(3), beat(4)]
      const seenIn: Parameters<Ai['artFeedback']>[0][] = []
      const withBigJohn = <T extends ReturnType<typeof setup>>(s: T): T => { addFact(s.db, s.id, { name: 'Big Joel', chapter: 11, page: 70, fact: 'runs the bar', look: null }, T0); return s }
      const mk = (r: Partial<Awaited<ReturnType<Ai['artFeedback']>>>) => withBigJohn(setup({ beats: beatsBJ, aiOver: { artFeedback: async (i) => { seenIn.push(i); return { looks: [], personalities: [], bookNote: null, panelFix: null, recast: [], ask: null, ...r } } } }))
      it("'this is not Nick' on a Big Joel panel → Nick Harrow replaces Big Joel everywhere, Fern untouched, old Fix removed, caption/notes/castList sent", async () => {
        const s = mk({ recast: [{ from: 'Big Joel', to: 'Nick Harrow' }] })
        s.art.comic(s.id, 11); await s.art.idle()
        const old = panel(s).prompt
        s.db.prepare('UPDATE book_panels SET prompt = ? WHERE art_id = 1 AND n = 1').run(old.replace(' warm watercolour. no text', ' Fix: this character is not Nick. Show Big Joel. warm watercolour. no text'))
        const before = s.draws.length
        s.art.panelFeedback(1, 1, 'This is not nick'); await s.art.idle()
        const p = panel(s).prompt
        expect(p).toContain('Nick Harrow: look of Nick Harrow; Fern: look of Fern')
        expect(p).toContain('Nick Harrow laughs at the bar')
        expect(p).toContain('Acting: Nick Harrow — laughs; Fern — frowns')
        expect(p).not.toContain('Big Joel'); expect(p).not.toContain(' Fix:')
        expect(p).toContain('Fern: look of Fern')
        expect(seenIn[0]).toMatchObject({ caption: 'cap 1', chapterNotes: expect.arrayContaining(['eleven note Fern Pell Big Joel: a shop, lamplight, the shop, the road']), castList: expect.arrayContaining(['Big Joel', 'Fern']) })
        expect(s.draws.slice(before).some((d) => d.prompt.startsWith('Character reference portrait') && d.prompt.includes('look of Nick Harrow'))).toBe(true) // the new face has a portrait
        expect(s.draws.at(-1)!.prompt).toContain('Nick Harrow: look of Nick Harrow')
        expect(panel(s).status).toBe('ready')
      })
      it('a recast to someone already in the panel drops the wrong one and keeps one acting line each', async () => {
        const s = mk({ recast: [{ from: 'Big Joel', to: 'Fern' }] })
        s.art.comic(s.id, 11); await s.art.idle()
        s.art.panelFeedback(1, 1, 'that should be Fern'); await s.art.idle()
        const p = panel(s).prompt
        expect(p).not.toContain('Big Joel'); expect(p).toContain('Acting: Fern — frowns'); expect(p).not.toContain('Fern — laughs')
        expect(p.match(/Fern: look of Fern/g)).toHaveLength(1)
      })
      it('ask → notifies the question, settles the panel, draws nothing, prompt unchanged', async () => {
        const s = mk({ ask: 'Who should it be?' })
        s.art.comic(s.id, 11); await s.art.idle()
        const old = panel(s).prompt, before = s.draws.length
        s.art.panelFeedback(1, 1, 'wrong person'); await s.art.idle()
        expect(s.notes.at(-1)!.text).toBe('Who should it be?')
        expect(s.draws.length).toBe(before); expect(panel(s)).toEqual({ prompt: old, status: 'ready' })
      })
      it('his next message naming a character answers the ask: the fix reruns with the name; other text or a stale ask is left to chat', async () => {
        const s = mk({ ask: 'Who should it be?' })
        s.art.comic(s.id, 11); await s.art.idle()
        s.art.panelFeedback(1, 1, 'wrong character, takes him on a tour'); await s.art.idle()
        expect(s.art.answerAsk('what is for dinner')).toBeNull()
        const n = seenIn.length
        expect(s.art.answerAsk('Fern')).toBe('Fixing panel 1.'); await s.art.idle()
        expect(seenIn.length).toBe(n + 1)
        expect(seenIn.at(-1)!.comment).toBe('wrong character, takes him on a tour. It should be Fern: Fern')
        // the rerun asked again (this fake always asks): an old ask is no longer answered
        s.db.prepare("UPDATE settings SET value = json_set(value, '$.at', '2000-01-01T00:00:00Z') WHERE key = 'art_ask'").run()
        expect(s.art.answerAsk('Fern')).toBeNull()
      })
    })

    it('saves his look as james, drops that portrait, draws it then the panel with the new look and the fix; event and notify', async () => {
      const seen: unknown[] = []
      const s = setup({ beats: two, aiOver: fbAi({ looks: [{ name: 'Pell', look: 'green goblin, long ears' }], bookNote: null, panelFix: 'brighter shop' }, seen) })
      s.art.comic(s.id, 11); await s.art.idle()
      const z0 = pell(s), refsBefore = s.db.prepare('SELECT path FROM book_character_refs WHERE character_id = ?').get(z0.id) as { path: string }
      const before = s.draws.length
      expect(s.art.panelFeedback(1, 1, 'Pell is a goblin')).toBe('Fixing panel 1.')
      expect(panel(s).status).toBe('making')
      await s.art.idle()
      expect(seen[0]).toMatchObject({ title: 'Brigands and Breadknives', comment: 'Pell is a goblin', characters: [{ name: 'Fern', look: 'look of Fern', personality: null }, { name: 'Pell', look: 'a tall orc', personality: null }] })
      expect(pell(s)).toMatchObject({ look: 'green goblin, long ears', look_src: 'james' })
      expect(s.draws.slice(before).map((d) => d.prompt.split(':')[0])).toEqual(['Character reference portrait of ONE figure, full body, standing relaxed, neutral expression, even lighting, plain background', 'Comic panel, medium shot. scene 1. Characters, matching the reference images exactly (same species, face, hair, clothes; only pose and expression change)'])
      const redrawn = s.draws.at(-1)!.prompt
      expect(redrawn).toContain('Fern: look of Fern; Pell: green goblin, long ears. Fix: brighter shop. Reference images in order: 1 = Fern, 2 = Pell. warm watercolour. no text')
      expect(redrawn).not.toContain('a tall orc')
      expect(panel(s).prompt).toBe(redrawn.replace(/ Reference images in order: [^.]*\./, '')) // the roles line is draw-time only
      expect((s.db.prepare('SELECT path FROM book_character_refs WHERE character_id = ?').get(z0.id) as { path: string }).path).toBe(refsBefore.path) // same path, remade
      expect(s.draws.at(-1)!.refs).toHaveLength(2)
      expect(s.notes.at(-1)).toMatchObject({ text: 'Panel 1 is redrawn with your fix.' })
      expect(s.notes.at(-1)!.file).toBeTruthy()
      expect(events(s.db).at(-1)).toBe('Robin said panel 1 of the Brigands and Breadknives chapter 11 comic was wrong: Pell is a goblin')
    })

    it('the old portrait row is gone before the new one is drawn; a failed portrait leaves none', async () => {
      const s = setup({ beats: two, aiOver: fbAi({ looks: [{ name: 'Pell', look: 'goblin' }], bookNote: null, panelFix: null }), engine: (p) => (p.startsWith('Character reference') && p.includes('goblin') ? 'failed' : 'ok') })
      s.art.comic(s.id, 11); await s.art.idle()
      s.art.panelFeedback(1, 1, 'goblin'); await s.art.idle()
      expect(s.db.prepare('SELECT 1 FROM book_character_refs WHERE character_id = ?').get(pell(s).id)).toBeUndefined()
      expect(panel(s).status).toBe('ready')
    })

    it('a book note reaches the next comic panel prompts and drawRef, newest 5, and never another book', async () => {
      const s = setup({ aiOver: fbAi({ looks: [], bookNote: 'less gloomy', panelFix: null }) })
      const other = addBook(s.db, { title: 'Other', author: null }, T0)!
      s.art.comic(s.id, 11); await s.art.idle()
      s.art.panelFeedback(1, 1, 'too dark'); await s.art.idle()
      expect(s.db.prepare('SELECT book_id, note FROM book_art_notes').all()).toEqual([{ book_id: s.id, note: 'less gloomy' }])
      expect(panel(s).prompt).not.toContain('less gloomy') // this panel is redrawn from its stored prompt
      for (let k = 2; k <= 7; k++) s.db.prepare('INSERT INTO book_art_notes (book_id, at, note) VALUES (?, ?, ?)').run(s.id, T0, `note ${k}`)
      s.db.prepare('INSERT INTO book_art_notes (book_id, at, note) VALUES (?, ?, ?)').run(other.id, T0, 'other book note')
      const before = s.draws.length
      s.db.prepare("UPDATE books SET art_style = 'inky' WHERE id = ?").run(s.id) // new style: refs are remade too
      s.art.comic(s.id, 11); await s.art.idle()
      const fresh = s.draws.slice(before)
      const line = " Reader notes for this book's pictures: note 7; note 6; note 5; note 4; note 3. "
      expect(fresh.filter((d) => d.prompt.startsWith('Comic panel')).every((d) => d.prompt.includes(line + 'inky. no text'))).toBe(true)
      expect(fresh.some((d) => d.prompt.startsWith('Character reference portrait') && d.prompt.includes(line))).toBe(true)
      expect(fresh.every((d) => !d.prompt.includes('other book note'))).toBe(true)
    })

    it('cap short: nothing drawn, looks and note still saved, panel keeps its picture, cap message', async () => {
      const s = setup({ beats: two, aiOver: fbAi({ looks: [{ name: 'Pell', look: 'goblin' }], bookNote: 'keep it cartoony', panelFix: 'x' }) })
      s.art.comic(s.id, 11); await s.art.idle()
      s.db.prepare("INSERT INTO settings (key, value) VALUES ('art_cap', '?')").run()
      s.db.prepare("UPDATE settings SET value = ? WHERE key = 'art_cap'").run(String(s.draws.length + 1)) // one picture left, this needs 3
      const before = s.draws.length
      s.art.panelFeedback(1, 1, 'goblin'); await s.art.idle()
      expect(s.draws).toHaveLength(before)
      expect(pell(s)).toMatchObject({ look: 'goblin', look_src: 'james' })
      expect(s.db.prepare('SELECT note FROM book_art_notes').all()).toEqual([{ note: 'keep it cartoony' }])
      expect(panel(s).status).toBe('ready')
      expect(s.notes.at(-1)!.text).toBe("Today's picture limit is used (1 left, this needs 3).") // the panel, Pell's new portrait, and Fern's (the book note drops every portrait)
    })

    it('a redo after feedback keeps the fixed prompt; two feedbacks queued both land, the second reads the first', async () => {
      let k = 0
      const s = setup({ beats: two, aiOver: { artFeedback: async (i) => { k++; return { personalities: [], looks: k === 1 ? [{ name: 'Pell', look: 'goblin' }] : [{ name: 'Pell', look: `${i.characters[1].look}, scarred` }], recast: [], ask: null, bookNote: null, panelFix: k === 1 ? 'one' : 'two' } } } })
      s.art.comic(s.id, 11); await s.art.idle()
      s.art.panelFeedback(1, 1, 'a'); s.art.panelFeedback(1, 1, 'b'); await s.art.idle()
      expect(pell(s).look).toBe('goblin, scarred')
      expect(panel(s).prompt).toContain('Pell: goblin, scarred. Fix: two. warm') // the newer fix replaces the older
      s.art.redoPanel(1, 1); await s.art.idle()
      expect(s.draws.at(-1)!.prompt.replace(/ Reference images in order: [^.]*\./, '')).toBe(panel(s).prompt) // the roles line is draw-time only
      expect(s.draws.at(-1)!.prompt).toContain('Fix: two.')
    })

    it('a look fix swaps the character list, never the same words in the scene; a new note drops the cached portraits', async () => {
      const s = setup({ beats: two, aiOver: fbAi({ looks: [{ name: 'Pell', look: 'green goblin' }], bookNote: 'everyone in red', panelFix: null }) })
      s.art.comic(s.id, 11); await s.art.idle()
      const p0 = panel(s).prompt, head = p0.indexOf('Characters, matching')
      s.db.prepare('UPDATE book_panels SET prompt = ? WHERE art_id = 1 AND n = 1').run(p0.slice(0, head) + 'Pell: a tall orc stands here. ' + p0.slice(head))
      s.art.panelFeedback(1, 1, 'goblin, and everyone in red'); await s.art.idle()
      expect(panel(s).prompt).toContain('Pell: a tall orc stands here.'); expect(panel(s).prompt).toContain('Pell: green goblin')
      expect(s.draws.filter((d) => d.prompt.startsWith('Character reference portrait') && d.prompt.includes('everyone in red'))).toHaveLength(2) // Fern and Pell
    })

    it('Redo on another panel draws his saved look, not the one it was drawn with, and draws the missing portrait first', async () => {
      const s = setup({ beats: two, aiOver: fbAi({ looks: [{ name: 'Pell', look: 'green goblin' }], bookNote: null, panelFix: null }) })
      s.art.comic(s.id, 11); await s.art.idle()
      s.art.panelFeedback(1, 1, 'Pell is a goblin'); await s.art.idle()
      s.db.prepare('DELETE FROM book_character_refs').run() // as after a removed note
      const before = s.draws.length
      s.art.redoPanel(1, 2); await s.art.idle()
      const drawn = s.draws.slice(before).map((d) => d.prompt)
      expect(drawn.filter((p) => p.startsWith('Character reference portrait'))).toHaveLength(2) // Fern and Pell
      expect(drawn.at(-1)).toContain('Pell: green goblin'); expect(drawn.at(-1)).not.toContain('a tall orc')
      expect(s.draws.at(-1)!.refs).toHaveLength(2)
      expect(panel(s, 2).prompt).toContain('Pell: green goblin')
    })

    it('feedback on a second panel sends his saved fix, not the stale look that panel was drawn with, and swaps the stale look out', async () => {
      const seen: unknown[] = []
      let reply: Awaited<ReturnType<Ai['artFeedback']>> = { personalities: [], looks: [{ name: 'Pell', look: 'green goblin' }], recast: [], ask: null, bookNote: null, panelFix: null }
      const s = setup({ beats: two, aiOver: { artFeedback: async (i) => { seen.push(i); return reply } } })
      s.art.comic(s.id, 11); await s.art.idle()
      s.art.panelFeedback(1, 1, 'Pell is a goblin'); await s.art.idle()
      reply = { personalities: [], looks: [{ name: 'Pell', look: 'green goblin in a red hat' }], recast: [], ask: null, bookNote: null, panelFix: null }
      s.art.panelFeedback(1, 2, 'Pell wears a red hat'); await s.art.idle()
      expect((seen[1] as { characters: { name: string; look: string }[] }).characters.find((c) => c.name === 'Pell')!.look).toBe('green goblin')
      expect(panel(s, 2).prompt).toContain('Pell: green goblin in a red hat')
      expect(panel(s, 2).prompt).not.toContain('a tall orc')
    })

    it('C1: each redraw is a new file; old files stay (older chat messages show them)', async () => {
      let fail = false
      const s = setup({ beats: two, aiOver: fbAi({ looks: [], bookNote: null, panelFix: 'x' }), engine: () => (fail ? 'failed' : 'ok') })
      s.art.comic(s.id, 11); await s.art.idle()
      const path = () => (s.db.prepare('SELECT path FROM book_panels WHERE art_id = 1 AND n = 1').get() as { path: string }).path
      const p0 = path()
      expect(p0).toMatch(/1-1\.jpg$/)
      s.art.redoPanel(1, 1); await s.art.idle()
      const p1 = path()
      expect(p1).toMatch(/1-1-\d{13}\.jpg$/); expect(p1).not.toBe(p0)
      expect(existsSync(p0)).toBe(true); expect(existsSync(p1)).toBe(true)
      s.art.panelFeedback(1, 1, 'x'); await s.art.idle()
      const p2 = path()
      expect(p2).not.toBe(p1); expect(existsSync(p1)).toBe(true); expect(existsSync(p2)).toBe(true)
      fail = true
      s.art.redoPanel(1, 1); await s.art.idle()
      expect(path()).toBe(p2); expect(existsSync(p2)).toBe(true); expect(panel(s).status).toBe('ready')
    })

    it('C2: notes are added at draw time and never stored; a note-only comment reaches its redraw; a deleted note stops reaching Redo', async () => {
      const s = setup({ beats: two, aiOver: fbAi({ looks: [], bookNote: 'less gloomy', panelFix: null }) })
      s.art.comic(s.id, 11); await s.art.idle()
      s.art.panelFeedback(1, 1, 'too dark'); await s.art.idle()
      expect(s.draws.at(-1)!.prompt).toContain(" Reader notes for this book's pictures: less gloomy. warm watercolour. no text")
      expect(panel(s).prompt).not.toContain('less gloomy')
      s.art.redoPanel(1, 1); await s.art.idle()
      expect(s.draws.at(-1)!.prompt).toContain('less gloomy')
      s.db.prepare('DELETE FROM book_art_notes').run()
      s.art.redoPanel(1, 1); await s.art.idle()
      expect(s.draws.at(-1)!.prompt).not.toContain("Robin's notes")
      expect((s.db.prepare('SELECT prompt FROM book_panels').all() as { prompt: string }[]).every((r) => !r.prompt.includes("Robin's notes"))).toBe(true)
    })

    it('nothing to change: no draw, no cap used, said so; a throwing ai says it could not; unknown panel refused', async () => {
      const s = setup({ beats: two, aiOver: fbAi({ looks: [], bookNote: null, panelFix: null }) })
      s.art.comic(s.id, 11); await s.art.idle()
      const before = s.draws.length
      expect(s.art.panelFeedback(1, 99, 'x')).toBe("I can't find that panel.")
      s.art.panelFeedback(1, 1, 'x'); await s.art.idle()
      expect(s.draws).toHaveLength(before)
      expect(s.notes.at(-1)!.text).toBe("I couldn't tell what to change in panel 1. Say who or what is wrong.")
      expect(panel(s).status).toBe('ready')
      const t = setup({ beats: two, aiOver: { artFeedback: async () => { throw new Error('boom') } } })
      t.art.comic(t.id, 11); await t.art.idle()
      t.art.panelFeedback(1, 1, 'x'); await t.art.idle()
      expect(t.notes.at(-1)!.text).toBe("Couldn't fix panel 1.")
      expect(panel(t).status).toBe('ready')
    })
  })
})

describe('comic acting', () => {
  const acted = (i: number, over: Partial<ComicBeat> = {}): ComicBeat => ({ ...beat(i), shot: 'wide', place: 'a shop, lamplight', acting: [{ who: 'Fern', how: 'hunched, hands clutching her satchel' }], ...over })
  const four = (f: (i: number) => Partial<ComicBeat> = () => ({})) => Array.from({ length: 4 }, (_, k) => acted(k + 1, f(k + 1)))
  const panelRow = (s: ReturnType<typeof setup>, n = 1) => s.db.prepare('SELECT prompt, place, path, status FROM book_panels WHERE art_id = 1 AND n = ?').get(n) as { prompt: string; place: string | null; path: string | null; status: string }
  const comics = (s: ReturnType<typeof setup>) => s.draws.filter((d) => d.prompt.startsWith('Comic panel'))

  it('fix2 item G: a stored prompt with the old owner-name notes mark still parses its acting line; new notes use a fixed mark', async () => {
    const s = setup({ beats: four() })
    s.art.comic(s.id, 11); await s.art.idle()
    const old = " Robin's notes for this book's pictures: keep it warm."
    const stored = panelRow(s).prompt.replace('. warm watercolour. no text', `.${old} warm watercolour. no text`)
    expect(stored).toContain(old)
    s.db.prepare('UPDATE book_panels SET prompt = ? WHERE art_id = 1 AND n = 1').run(stored)
    s.art.redoPanel(1, 1); await s.art.idle()
    const drawn = s.draws.at(-1)!.prompt
    expect(drawn).toContain('Acting: Fern — hunched, hands clutching her satchel')
    expect(drawn.split("notes for this book's pictures").length - 1).toBe(1) // the old mark counts as the notes: none added twice
    s.db.prepare('INSERT INTO book_art_notes (book_id, at, note) VALUES (?, ?, ?)').run(s.id, '2026-01-01T00:00:00Z', 'brighter')
    s.art.redoPanel(1, 2); await s.art.idle()
    expect(s.draws.at(-1)!.prompt).toContain(" Reader notes for this book's pictures: brighter.")
  })

  it('prompt has shot, setting and acting; place is stored; the beats input carries personality', async () => {
    const s = setup({ beats: four() })
    s.db.prepare("UPDATE book_characters SET personality = 'jumpy' WHERE name = 'Fern'").run()
    s.art.comic(s.id, 11); await s.art.idle()
    const p = panelRow(s).prompt
    expect(p).toContain('Comic panel, wide shot. scene 1. Setting: a shop, lamplight. Characters,')
    expect(p).toContain('Acting: Fern — hunched, hands clutching her satchel. warm watercolour. no text')
    expect(panelRow(s).place).toBe('a shop, lamplight')
    expect(s.calls.beats[0].characters.find((c) => c.name === 'Fern')).toMatchObject({ personality: 'jumpy' })
  })

  it('swapLook still works on a prompt with the OLD head and leaves the acting line alone', async () => {
    const s = setup({ beats: four((i) => ({ who: ['Fern', 'Pell'], acting: [{ who: 'Pell', how: 'points at Pell: a tall orc' }] })), aiOver: { artFeedback: async () => ({ personalities: [], looks: [{ name: 'Pell', look: 'goblin' }], recast: [], ask: null, bookNote: null, panelFix: null }) } })
    s.art.comic(s.id, 11); await s.art.idle()
    const NEW = 'same species, face, hair, clothes; only pose and expression change', OLD = 'same face, hair, clothes'
    const old = panelRow(s).prompt.replace(NEW, OLD)
    s.db.prepare('UPDATE book_panels SET prompt = ? WHERE art_id = 1 AND n = 1').run(old)
    s.art.panelFeedback(1, 1, 'Pell is a goblin'); await s.art.idle()
    const p = panelRow(s).prompt
    expect(p).toContain(OLD); expect(p).toContain('Pell: goblin.')
    expect(p).toContain('Acting: Pell — points at Pell: a tall orc.') // not rewritten
    // and the new head
    s.art.panelFeedback(1, 2, 'Pell is a goblin'); await s.art.idle()
    expect(panelRow(s, 2).prompt).toContain('Pell: goblin.')
  })

  it('an old portrait (v=1) is redrawn once, new ones are v=2 and neutral', async () => {
    const s = setup({ beats: four() })
    s.art.comic(s.id, 11); await s.art.idle()
    const refs = () => s.db.prepare('SELECT v FROM book_character_refs').all() as { v: number }[]
    expect(refs().every((r) => r.v === 2)).toBe(true)
    const portraits = () => s.draws.filter((d) => d.prompt.startsWith('Character reference portrait'))
    expect(portraits()[0].prompt).toContain('neutral expression')
    const n = portraits().length
    s.db.prepare('UPDATE book_character_refs SET v = 1').run()
    s.art.comic(s.id, 11); await s.art.idle()
    expect(portraits().length).toBe(n + 1) // Fern only
    expect(refs().every((r) => r.v === 2)).toBe(true)
    s.art.comic(s.id, 11); await s.art.idle()
    expect(portraits().length).toBe(n + 1) // not again
  })

  it('the earlier panel in the same place is the last ref; a new place has none; the roles line names the images in order', async () => {
    const s = setup({ beats: four((i) => ({ place: i % 2 ? 'the shop' : 'the road' })) })
    s.art.comic(s.id, 11); await s.art.idle()
    const d = (n: number) => comics(s).find((x) => x.prompt.includes(`scene ${n}.`))!
    expect(d(1).prompt).toContain('Reference images in order: 1 = Fern.'); expect(d(1).prompt).not.toContain('earlier panel')
    expect(d(2).refs).toHaveLength(1)
    expect(d(3).refs.at(-1)).toBe(panelRow(s, 1).path); expect(d(3).refs).toHaveLength(2)
    expect(d(3).prompt).toContain('Reference images in order: 1 = Fern, 2 = an earlier panel (setting and light only).')
    expect(d(3).prompt).toContain('The last image is an earlier panel in the same place')
    expect(d(4).refs.at(-1)).toBe(panelRow(s, 2).path)
    expect(panelRow(s, 3).prompt).not.toContain('earlier panel') // draw time only
  })

  it('a panel with no place gets no place ref and does not crash', async () => {
    const s = setup({ beats: four(() => ({ place: '' })) })
    s.art.comic(s.id, 11); await s.art.idle()
    expect(panelRow(s, 3).place).toBeNull(); expect(panelRow(s, 3).status).toBe('ready')
    expect(comics(s).every((d) => d.refs.length === 1)).toBe(true)
  })

  describe('panel check', () => {
    const bad = (seen: unknown[] = []): Partial<Ai> => ({ checkPanel: async (i) => { seen.push(i); return { ok: false, problems: ['Pell is human', 'text visible'] } } })
    it('not ok → one more draw with Avoid, the second picture is kept; ok → one draw', async () => {
      const seen: unknown[] = []
      const s = setup({ beats: [acted(1)], aiOver: bad(seen) })
      s.art.scene(s.id, 'Fern: a note', 11, 79); await s.art.idle()
      const c = comics(s)
      expect(c).toHaveLength(2)
      expect(c[0].prompt).not.toContain('Avoid:'); expect(c[1].prompt).toContain(' Avoid: Pell is human; text visible. warm watercolour. no text')
      expect(c[1].out).toBe(c[0].out)
      expect((seen[0] as { characters: unknown[]; acting: string[] }).acting).toEqual(['Fern — hunched, hands clutching her satchel'])
      expect(panelRow(s).status).toBe('ready')
      const ok = setup({ beats: [acted(1)], aiOver: { checkPanel: async () => ({ ok: true, problems: [] }) } })
      ok.art.scene(ok.id, 'Fern: a note', 11, 79); await ok.art.idle()
      expect(comics(ok)).toHaveLength(1)
    })
    it('cap used up → no redraw; a throwing check → ready with one draw', async () => {
      const s = setup({ beats: [acted(1)], aiOver: bad() })
      s.db.prepare("INSERT INTO settings (key, value) VALUES ('art_cap', '2')").run() // the portrait and the panel use it all
      s.art.scene(s.id, 'Fern: a note', 11, 79); await s.art.idle()
      expect(s.draws).toHaveLength(2); expect(panelRow(s).status).toBe('ready')
      const t = setup({ beats: [acted(1)], aiOver: { checkPanel: async () => { throw new Error('boom') } } })
      t.art.scene(t.id, 'Fern: a note', 11, 79); await t.art.idle()
      expect(comics(t)).toHaveLength(1); expect(panelRow(t).status).toBe('ready')
    })
    it('a Redo is checked and redrawn the same way', async () => {
      const s = setup({ beats: [acted(1)], aiOver: bad() })
      s.art.scene(s.id, 'Fern: a note', 11, 79); await s.art.idle()
      const n = comics(s).length
      s.art.redoPanel(1, 1); await s.art.idle()
      expect(comics(s)).toHaveLength(n + 2)
    })
  })

  it('a check redraw never takes a picture a later panel of the same comic needs', async () => {
    const s = setup({ beats: four(), aiOver: { checkPanel: async () => ({ ok: false, problems: ['wrong'] }) } })
    s.db.prepare("INSERT INTO settings (key, value) VALUES ('art_cap', '5')").run() // 4 panels + Fern's portrait, nothing spare
    s.art.comic(s.id, 11); await s.art.idle()
    expect((s.db.prepare("SELECT status FROM book_panels WHERE art_id = 1").all() as { status: string }[]).map((r) => r.status)).toEqual(['ready', 'ready', 'ready', 'ready'])
    expect(comics(s).some((d) => d.prompt.includes('Avoid:'))).toBe(false)
  })

  it('a panel fix counts old (v1) portraits it will redraw before promising the fix', async () => {
    const s = setup({ beats: four(), aiOver: { artFeedback: async () => ({ personalities: [], looks: [], recast: [], ask: null, bookNote: null, panelFix: 'brighter' }) } })
    s.art.comic(s.id, 11); await s.art.idle()
    s.db.prepare('UPDATE book_character_refs SET v = 1').run()
    s.db.prepare("INSERT INTO settings (key, value) VALUES ('art_cap', '6')").run() // 5 used: 1 left, the fix needs the panel + Fern's portrait
    const before = s.draws.length
    s.art.panelFeedback(1, 1, 'brighter please'); await s.art.idle()
    expect(s.draws.length).toBe(before)
    expect(s.notes.at(-1)!.text).toContain('limit')
  })

  it('a Redo after his look fix checks the picture against the NEW look, not the one the panel was first drawn with', async () => {
    const seen: { characters: { name: string; look: string }[] }[] = []
    const s = setup({ beats: four(), aiOver: { checkPanel: async (i) => { seen.push(i); return { ok: true, problems: [] } } } })
    s.art.comic(s.id, 11); await s.art.idle()
    s.db.prepare("UPDATE book_characters SET look = 'a brave rattkin in a red scarf', look_src = 'james' WHERE name = 'Fern'").run()
    s.art.redoPanel(1, 1); await s.art.idle()
    expect(seen.at(-1)!.characters).toEqual([{ name: 'Fern', look: 'a brave rattkin in a red scarf' }])
  })

  it('a personality-only fix drops that character\'s old acting and redraws the panel true to the new personality', async () => {
    const s = setup({ beats: four(), aiOver: { artFeedback: async () => ({ personalities: [{ name: 'Fern', personality: 'brave in a fight' }], looks: [], recast: [], ask: null, bookNote: null, panelFix: null }) } })
    s.art.comic(s.id, 11); await s.art.idle()
    s.art.panelFeedback(1, 1, 'Fern never cowers'); await s.art.idle()
    const p = s.db.prepare('SELECT prompt FROM book_panels WHERE art_id = 1 AND n = 1').get() as { prompt: string }
    expect(p.prompt).not.toContain('hunched')
    expect(p.prompt).not.toContain('Acting:')
    expect(p.prompt).toContain('Fix: Fern acts true to character — brave in a fight.')
  })

  it('panelFeedback hands the model the description as the old personality, so a correction rewrites it instead of replacing it', async () => {
    const seen: { personality: string | null }[][] = []
    const s = setup({ beats: four(), aiOver: { artFeedback: async (i) => { seen.push(i.characters); return { personalities: [], looks: [], recast: [], ask: null, bookNote: null, panelFix: 'x' } } } })
    s.art.comic(s.id, 11); await s.art.idle()
    s.db.prepare("UPDATE book_characters SET description = 'small and anxious bookseller', first_chapter = 1 WHERE name = 'Fern'").run()
    s.art.panelFeedback(1, 1, 'she would be scared'); await s.art.idle()
    expect(seen[0].find((c) => (c as unknown as { name: string }).name === 'Fern')?.personality).toBe('small and anxious bookseller')
  })

  it('panelFeedback with a personality saves it, keeps the portraits, and the reply says so', async () => {
    const s = setup({ beats: four(), aiOver: { artFeedback: async (i) => ({ personalities: [{ name: 'Fern', personality: `cocky (was ${i.characters[0].personality})` }], looks: [], recast: [], ask: null, bookNote: null, panelFix: null }) } })
    s.art.comic(s.id, 11); await s.art.idle()
    const refsBefore = (s.db.prepare('SELECT COUNT(*) n FROM book_character_refs').get() as { n: number }).n
    s.art.panelFeedback(1, 1, "she'd never be calm in a fight"); await s.art.idle()
    expect(s.db.prepare("SELECT personality FROM book_characters WHERE name = 'Fern'").get()).toEqual({ personality: 'cocky (was null)' })
    expect((s.db.prepare('SELECT COUNT(*) n FROM book_character_refs').get() as { n: number }).n).toBe(refsBefore)
    expect(s.notes.at(-1)!.text).toContain("I'll remember that about Fern for the next pictures.")
    expect(panelRow(s).status).toBe('ready')
  })
})
