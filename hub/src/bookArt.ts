import type { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { namedIn, ownerName, type Ai, type ComicBeat } from './ai.js'
import { buildComic, placeList, type Meanwhile, type ScriptNote } from './comicScript.js'
import { draw, picturesLeft, type Engine } from './artDraw.js'
import { addNote, bookMemory, type BookMemory } from './bookMemory.js'
import { recordEvent } from './events.js'

// Comics and single pictures of a book. Everything drawn comes from bookMemory(), which already hides what is past his place.
export type ArtDeps = {
  db: DatabaseSync; ai: Ai; engines: { codex: Engine; api: Engine }; artDir: string
  notify: (text: string, file?: string) => Promise<void>; now?: () => string
  canDraw?: () => boolean // is codex on this computer; People tab pictures need it
}

const NO_TEXT = 'no text, no speech bubbles, no letters'
const NO_PLACE = "Snap the page you're on first."
const NOTES_MARK = " Reader notes for this book's pictures:" // fixed: the owner's name is not part of stored text
const oldNotesMark = (): string => ` ${ownerName()}'s notes for this book's pictures:` // prompts stored before the fixed wording still carry this one
const notesMarks = (): string[] => [NOTES_MARK, oldNotesMark()]
const HEAD = 'Characters, matching the reference images exactly (same species, face, hair, clothes; only pose and expression change): '
const OLD_HEADS = ['Characters, matching the reference images exactly (same face, hair, clothes): '] // stored prompts from before the species wording still swap and redo
const headOf = (prompt: string): { at: number; len: number } | null => {
  for (const h of [HEAD, ...OLD_HEADS]) { const at = prompt.indexOf(h); if (at >= 0) return { at, len: h.length } }
  return null
}
const PLACE_REF = ' The last image is an earlier panel in the same place: keep its room, light and props; do not copy its poses or framing.'
type Picked = { beats: ComicBeat[]; meanwhile?: Meanwhile[] }
const MIN_PANELS = 4, MAX_PANELS = 12, POOL = 2

type Char = { id: number; name: string; look: string; facts: string[] }
type Checked = { name: string; look: string }
type Art = { id: number; bookId: number; style: string }

// How far he has read, for pictures: a finished book shows everything.
const readTo = (m: BookMemory): number => m.book.status === 'read' ? 1e9 : m.place.chapter ?? 0
// The portrait to show for a character: the one in this style, else the newest of any style. Rows whose file is gone, or drawn when he was further on, don't count.
export function portraitOf(db: DatabaseSync, characterId: number, m: BookMemory): { path: string; made_at: string } | null {
  const style = m.artStyle ?? null
  const rows = (db.prepare('SELECT style, path, made_at FROM book_character_refs WHERE character_id = ? AND v >= 2 AND coalesce(chapter, 1e9) <= ? ORDER BY made_at DESC').all(characterId, readTo(m)) as { style: string; path: string; made_at: string }[]).filter((r) => existsSync(r.path))
  return rows.find((r) => r.style === style) ?? rows[0] ?? null
}
export const characterId = (db: DatabaseSync, bookId: number, name: string): number | null =>
  (db.prepare('SELECT id FROM book_characters WHERE book_id = ? AND lower(name) = lower(?)').get(bookId, name) as { id: number } | undefined)?.id ?? null
// A picture note came or went: every portrait stays on the People tab, and a comic draws its own again.
export const portraitsOutdated = (db: DatabaseSync, bookId: number): void => { db.prepare('UPDATE book_character_refs SET v = 3 WHERE v = 2 AND character_id IN (SELECT id FROM book_characters WHERE book_id = ?)').run(bookId) }
const NO_CODEX = 'Drawing needs Codex on this computer. Install it, then try again.'
const PORTRAIT_FAIL = "I couldn't draw the characters now. Try again later."

export function createArt(deps: ArtDeps) {
  const { db, ai, engines, artDir } = deps
  const now = () => deps.now?.() ?? new Date().toISOString()

  // One job at a time, in order. A job never rejects the chain.
  let tail: Promise<void> = Promise.resolve()
  const enqueue = (job: () => Promise<void>) => { tail = tail.then(job).catch(() => {}) }

  const spoilerCheck = (m: BookMemory, chapter: number): string | null => {
    if (m.place.chapter === null) return NO_PLACE
    if (chapter > m.place.chapter) return `You haven't reached chapter ${chapter} yet.`
    return null
  }
  const slug = (style: string) => createHash('sha1').update(style).digest('hex').slice(0, 8)
  const capMsg = (left: number, need: number) => `Today's picture limit is used (${left} left, this needs ${need}).`

  async function styleFor(bookId: number, title: string, author: string | null): Promise<string> {
    const cur = (db.prepare('SELECT art_style FROM books WHERE id = ?').get(bookId) as { art_style: string | null }).art_style
    if (cur) return cur
    const tone = (db.prepare('SELECT tone FROM books WHERE id = ?').get(bookId) as { tone: string | null }).tone
    const s = (await ai.artStyle({ title, author, ...(tone ? { tone } : {}) })).trim()
    db.prepare("UPDATE books SET art_style = ? WHERE id = ? AND coalesce(art_style, '') = ''").run(s, bookId) // he may have picked one meanwhile
    return (db.prepare('SELECT art_style FROM books WHERE id = ?').get(bookId) as { art_style: string }).art_style
  }

  // The character row (made on the spot for a name the beats use that has no visible facts) and the look every picture of them uses.
  async function charFor(m: BookMemory, name: string, chapter: number): Promise<Char> {
    const seen = m.characters.find((c) => c.name.toLowerCase() === name.toLowerCase())
    db.prepare('INSERT OR IGNORE INTO book_characters (book_id, name, look, at) VALUES (?, ?, NULL, ?)').run(m.book.id, name, now())
    const row = db.prepare('SELECT id, name, look, look_src, look_chapter FROM book_characters WHERE book_id = ? AND lower(name) = lower(?)').get(m.book.id, name) as { id: number; name: string; look: string | null; look_src: string | null; look_chapter: number | null }
    if (row.look_src === 'james' && row.look) return { id: row.id, name: row.name, look: row.look, facts: seen?.facts ?? [] } // his correction beats every other source
    // His own page look wins; then a researched look; a cached guess (look_src NULL) is researched once and its portraits are dropped so they are redrawn.
    let look = seen?.look ?? (row.look_src === 'research' && (row.look_chapter ?? 1e9) <= readTo(m) ? row.look : null) // no chapter: from before chapters were kept, so not known to be safe. Found further on than he is now: looked up again
    if (!look) {
      try {
        look = (await ai.characterLook({ title: m.book.title, author: m.book.author, name: row.name, facts: seen?.facts ?? [], chapter })).trim()
      } catch (e) {
        if (!row.look || (row.look_chapter ?? 1e9) > readTo(m)) throw e
        return { id: row.id, name: row.name, look: row.look, facts: seen?.facts ?? [] } // web lookup failed: the old look still draws; researched next time
      }
      db.prepare("UPDATE book_characters SET look = ?, look_src = 'research', look_chapter = ? WHERE id = ?").run(look, readTo(m), row.id) // cached so later pictures of them match
      db.prepare('DELETE FROM book_character_refs WHERE character_id = ?').run(row.id)
    }
    return { id: row.id, name: row.name, look, facts: seen?.facts ?? [] }
  }

  // His "Not right?" notes for this book's pictures, newest 5, as a sentence for every prompt ('' when none).
  const notesLine = (bookId: number): string => {
    const ns = (db.prepare('SELECT note FROM book_art_notes WHERE book_id = ? ORDER BY id DESC LIMIT 5').all(bookId) as { note: string }[]).map((r) => r.note)
    return ns.length ? `${NOTES_MARK} ${ns.join('; ')}.` : ''
  }

  // The current notes go in at draw time, just before the style, so a new note reaches the redraw it came with and a deleted one stops reaching Redo. Stored prompts never hold them.
  // Draw-time-only sentences (reference roles, "avoid") go in just before the style, like notes, so a prompt still ends with the no-text line.
  const before = (prompt: string, style: string, extra: string): string => {
    if (!extra) return prompt
    const tail = ` ${style}. ${NO_TEXT}`, at = prompt.lastIndexOf(tail)
    return at >= 0 ? prompt.slice(0, at) + extra + prompt.slice(at) : prompt + extra
  }
  const withNotes = (bookId: number, prompt: string, style: string): string => {
    const notes = notesLine(bookId), tail = ` ${style}. ${NO_TEXT}`, at = prompt.lastIndexOf(tail)
    if (!notes || notesMarks().some((m) => prompt.includes(m))) return prompt // an older stored prompt already carries its notes
    return at >= 0 ? prompt.slice(0, at) + notes + prompt.slice(at) : prompt + notes
  }

  const refPath = (art: Art, c: Char) => join(artDir, String(art.bookId), `ref-${c.id}-${slug(art.style)}.png`)
  // at: how far he has read; a portrait drawn further on is no reference for a new picture. Unknown (NULL) counts as further on.
  const refOf = (c: Char, style: string, at = 1e9) => (db.prepare('SELECT path FROM book_character_refs WHERE character_id = ? AND style = ? AND v = 2 AND coalesce(chapter, 1e9) <= ?').get(c.id, style, at) as { path: string } | undefined)?.path ?? null

  // The place this look belongs to: 0 = his own words, NULL = not known (say, from an old panel's prompt), so shown only when the book is finished.
  // shortcut: chapters only, so moving back inside a chapter keeps the picture; use pages when that matters.
  const lookFrom = (bookId: number, c: Char): number | null => {
    const m = bookMemory(db, bookId), seen = m?.characters.find((x) => x.name.toLowerCase() === c.name.toLowerCase())
    if (!m || seen?.yours) return m ? 0 : null
    if (seen?.look === c.look) return readTo(m)
    const row = db.prepare('SELECT look, look_src, look_chapter FROM book_characters WHERE id = ?').get(c.id) as { look: string | null; look_src: string | null; look_chapter: number | null } | undefined
    return row?.look_src === 'research' && row.look === c.look ? Math.max(readTo(m), row.look_chapter ?? 0) : null
  }
  // A new portrait of an unknown or later chapter could not be used, so it would only cost a picture.
  const canKeep = (bookId: number, c: { id: number; name: string; look: string }, at: number): boolean => (lookFrom(bookId, { ...c, facts: [] }) ?? 1e9) <= at

  async function drawRef(art: Art, c: Char, eng = engines): Promise<boolean> {
    const path = refPath(art, c), chapter = lookFrom(art.bookId, c)
    const r = await draw(db, eng, `Character reference portrait of ONE figure, full body, standing relaxed, neutral expression, even lighting, plain background: ${c.look}.${notesLine(art.bookId)} ${art.style}. ${NO_TEXT}`, [], path, now())
    if (r !== 'ok') return false
    db.prepare('INSERT OR REPLACE INTO book_character_refs (character_id, style, path, made_at, v, chapter) VALUES (?, ?, ?, ?, 2, ?)').run(c.id, art.style, path, now(), chapter)
    return true
  }

  // ---- People tab portraits ----
  const making = new Map<number, number>() // character id -> book id
  const portraitFailed = new Set<number>() // book ids whose last ask had a failure
  const freeOnly = { codex: engines.codex, api: async () => 'failed' as const } // the paid engine never draws these

  // charFor drops the rows when it researches a look, so a draw that then fails puts them back.
  const keepRefs = (id: number): (() => void) => {
    const old = db.prepare('SELECT style, path, made_at, chapter FROM book_character_refs WHERE character_id = ? AND v >= 2').all(id) as { style: string; path: string; made_at: string; chapter: number | null }[]
    return () => { for (const r of old) db.prepare('INSERT OR IGNORE INTO book_character_refs (character_id, style, path, made_at, v, chapter) VALUES (?, ?, ?, ?, 3, ?)').run(id, r.style, r.path, r.made_at, r.chapter) }
  }

  async function drawPortrait(bookId: number, c: { id: number; name: string }, style: string, again: boolean): Promise<boolean> {
    const m = bookMemory(db, bookId)
    if (!m || !m.characters.some((x) => x.name.toLowerCase() === c.name.toLowerCase())) return true // his place moved back: not drawn, not a failure
    if (!again && portraitOf(db, c.id, m)) return true // a comic drew them while they waited
    const putBack = keepRefs(c.id)
    let ok = false
    try {
      const chapter = m.place.chapter ?? Math.max(1, ...m.characters.map((x) => x.firstChapter).filter((n) => n < 1e9))
      ok = await drawRef({ id: 0, bookId, style }, await charFor(m, c.name, chapter), freeOnly)
    } finally {
      if (!ok) putBack()
    }
    return ok
  }

  // One job per portrait, each queuing the next, so a comic asked for meanwhile is not stuck behind the whole cast.
  function portraitBatch(bookId: number, list: { id: number; name: string }[], again: boolean): void {
    let style = '', fails = 0, failures = 0
    const end = async (from: number) => {
      for (const c of list.slice(from)) making.delete(c.id) // only the undrawn: a finished one may be queued again by "Draw again"
      if (failures) await deps.notify(PORTRAIT_FAIL)
    }
    const step = (i: number) => enqueue(async () => {
      let ok = false
      try {
        if (picturesLeft(db, now()) <= 0) return end(i) // the limit ran out: the rest wait, that is no failure
        ok = await drawPortrait(bookId, list[i], style, again)
      } catch { /* counted below */ }
      making.delete(list[i].id)
      if (ok) fails = 0
      else { fails++; failures++; portraitFailed.add(bookId) }
      if (fails >= 2 || i + 1 >= list.length) return end(i + 1)
      step(i + 1)
    })
    enqueue(async () => {
      try {
        const m = bookMemory(db, bookId)
        if (!m) return end(0)
        style = await styleFor(bookId, m.book.title, m.book.author)
      } catch { failures++; portraitFailed.add(bookId); return end(0) }
      step(0)
    })
  }

  async function pool<T>(items: T[], fn: (x: T) => Promise<void>) {
    let i = 0
    await Promise.all(Array.from({ length: Math.min(POOL, items.length) }, async () => { while (i < items.length) await fn(items[i++]) }))
  }

  const newArt = (bookId: number, kind: 'scene' | 'comic', chapter: number, upto: number | null, style: string) =>
    Number(db.prepare("INSERT INTO book_art (book_id, kind, chapter, upto_page, style, status, created_at) VALUES (?, ?, ?, ?, ?, 'making', ?)").run(bookId, kind, chapter, upto, style, now()).lastInsertRowid)
  const setArt = (id: number, status: string) => db.prepare('UPDATE book_art SET status = ? WHERE id = ?').run(status, id)
  const firstPanel = (artId: number) => (db.prepare("SELECT path FROM book_panels WHERE art_id = ? AND status = 'ready' ORDER BY n LIMIT 1").get(artId) as { path: string } | undefined)?.path

  // The newest earlier ready panel of this art set in the same place, so the room, light and props carry over. Null place (older panels, pictures of a page): none.
  const placeRef = (artId: number, n: number, place: string | null): string | null =>
    place ? (db.prepare("SELECT path FROM book_panels WHERE art_id = ? AND n < ? AND place = ? AND status = 'ready' AND path IS NOT NULL ORDER BY n DESC LIMIT 1").get(artId, n, place) as { path: string } | undefined)?.path ?? null : null

  // The reference images of a panel in draw order (characters with a portrait, then the earlier same-place panel) and the line naming each one's role. Draw time only, never stored.
  const refSet = (chars: { id: number; name: string; look: string }[], style: string, pr: string | null, at?: number): { refs: string[]; tail: string } => {
    const have = chars.flatMap((c) => { const p = refOf({ ...c, facts: [] }, style, at); return p ? [{ name: c.name, p }] : [] }) // a name the beats repeat in another case is one character
    const items = [...have.map((x, i) => `${i + 1} = ${x.name}`), ...(pr ? [`${have.length + 1} = an earlier panel (setting and light only)`] : [])]
    return { refs: [...have.map((x) => x.p), ...(pr ? [pr] : [])], tail: `${items.length ? ` Reference images in order: ${items.join(', ')}.` : ''}${pr ? PLACE_REF : ''}` }
  }

  // The one panel prompt shape. "Acting: Name — how" uses a dash, never "Name: ", so swapLook can't touch it.
  const panelPrompt = (b: ComicBeat, who: Char[], style: string): string =>
    `Comic panel, ${b.shot} shot. ${b.scene}.${b.place ? ` Setting: ${b.place}.` : ''} ${HEAD}${who.map((c) => `${c.name}: ${c.look}`).join('; ') || 'none'}.${b.acting.length ? ` Acting: ${b.acting.map((a) => `${a.who} — ${a.how}`).join('; ')}.` : ''} ${style}. ${NO_TEXT}`

  // Draws, has the picture checked, and redraws ONCE with what was wrong when the check says so and the daily cap still allows it. A check that throws never blocks.
  async function drawChecked(label: string, style: string, prompt: string, refs: string[], path: string, chars: Checked[], acting: string[], held: () => number = () => 0, firstDone: () => void = () => {}): Promise<'ok' | 'cap' | 'failed'> {
    const r = await draw(db, engines, prompt, refs, path, now())
    firstDone()
    if (r !== 'ok') return r
    let c: { ok: boolean; problems: string[] }
    try { c = await ai.checkPanel({ image: readFileSync(path), characters: chars, acting }) } catch { return 'ok' }
    if (c.ok || !c.problems.length || picturesLeft(db, now()) <= held()) return 'ok' // held: pictures this job still needs for panels not drawn yet
    console.log(`art check: panel ${label} redrawn: ${c.problems.join('; ')}`)
    await draw(db, engines, before(prompt, style, ` Avoid: ${c.problems.join('; ')}.`), refs, path, now()) // a failed second draw leaves the first picture in place
    return 'ok'
  }

  // Shared by comic and scene: beats are given; this checks the cap, makes the missing references, then draws the panels.
  async function drawBeats(m: BookMemory, artId: number, art: Art, chapter: number, beats: ComicBeat[]): Promise<'cap' | 'done'> {
    const names = [...new Set(beats.flatMap((b) => b.who))]
    const chars = new Map<string, Char>()
    await pool(names, async (n) => { chars.set(n, await charFor(m, n, chapter)) }) // web lookups, 2 at a time
    const missing = [...new Map([...chars.values()].map((c) => [c.id, c])).values()].filter((c) => !refOf(c, art.style, readTo(m))) // one per character: names differ only in case
    const need = beats.length + missing.length, left = picturesLeft(db, now())
    if (need > left) { await deps.notify(capMsg(left, need)); return 'cap' }
    const ins = db.prepare("INSERT INTO book_panels (art_id, n, prompt, caption, bubbles, loc, status) VALUES (?, ?, ?, ?, ?, ?, 'making')")
    const prompts = beats.map((b, i) => {
      const who = b.who.map((n) => chars.get(n)!)
      const prompt = panelPrompt(b, who, art.style)
      ins.run(artId, i + 1, prompt, b.caption, JSON.stringify(b.bubbles), b.loc ?? null)
      db.prepare('UPDATE book_panels SET place = ? WHERE art_id = ? AND n = ?').run(b.place || null, artId, i + 1)
      return prompt
    })
    await pool(missing, (c) => drawRef(art, c).then(() => {}))
    // A later panel in a place waits for that place's first panel, so the establishing picture is always there as its place reference (it started earlier, so no deadlock).
    const firstIn = new Map<string, Promise<void>>()
    let undrawn = beats.length // panels whose first draw hasn't finished: a check redraw never takes their pictures
    const done = beats.map(() => { let r!: () => void; const p = new Promise<void>((x) => { r = x }); return { p, r } })
    beats.forEach((b, i) => { if (b.place && !firstIn.has(b.place)) firstIn.set(b.place, done[i].p) })
    await pool(beats.map((b, i) => i), async (i) => {
      try {
        const path = join(artDir, String(art.bookId), `${artId}-${i + 1}.jpg`)
        const who = beats[i].who.map((n) => chars.get(n)!)
        const first = beats[i].place ? firstIn.get(beats[i].place) : undefined
        if (first && first !== done[i].p) await first
        const set = refSet(who, art.style, placeRef(artId, i + 1, beats[i].place || null), readTo(m))
        const r = await drawChecked(`${artId}-${i + 1}`, art.style, withNotes(art.bookId, before(prompts[i], art.style, set.tail), art.style), set.refs, path, who.map((c) => ({ name: c.name, look: c.look })), beats[i].acting.map((a) => `${a.who} — ${a.how}`), () => undrawn, () => { undrawn-- })
        db.prepare('UPDATE book_panels SET status = ?, path = ? WHERE art_id = ? AND n = ?').run(r === 'ok' ? 'ready' : 'failed', r === 'ok' ? path : null, artId, i + 1)
      } finally { done[i].r() }
    })
    return 'done'
  }

  async function run(label: string, kind: 'scene' | 'comic', bookId: number, chapter: number, page: number | null, pick: (m: BookMemory, style: string) => Promise<Picked>, readyText: string) {
    let artId = 0, title = '', settled = false
    // The timeline entry for a finished picture, written once when the outcome is known. The title is a book's, so the event is untrusted.
    const logged = (k: number) => { settled = true; if (title) recordEvent(db, now(), 'art', k ? (kind === 'comic' ? `Made the ${title} chapter ${chapter} comic (${k} panels)` : `Made a picture from ${title} chapter ${chapter}`) : `${title} chapter ${chapter} ${kind === 'comic' ? 'comic' : 'picture'} failed`) }
    try {
      let m = bookMemory(db, bookId)
      if (!m) return
      title = m.book.title
      if (kind === 'comic' && chapter <= (m.place.chapter ?? 0) && !(db.prepare("SELECT 1 FROM book_notes WHERE book_id = ? AND chapter = ? AND source IN ('web', 'research')").get(bookId, chapter))) {
        try {
          const r = (await ai.webRecaps({ title: m.book.title, author: m.book.author, chapters: [chapter] })).find((x) => x.chapter === chapter && x.note.trim())
          if (r) addNote(db, bookId, { chapter, page: null, note: r.note.trim().slice(0, 300), source: 'web' }, now())
        } catch { /* no web note: the comic uses his own notes */ }
        m = bookMemory(db, bookId)!
      }
      const refused = spoilerCheck(m, chapter)
      if (refused) { await deps.notify(refused); return }
      if (kind === 'comic') await ensureBrief(m, chapter)
      m = bookMemory(db, bookId, { maxChapter: chapter, ...(kind === 'scene' && page !== null ? { maxPage: page } : {}) })! // facts and looks only up to this chapter (and, for a scene, this page)
      const style = await styleFor(bookId, m.book.title, m.book.author)
      const upto = kind === 'scene' ? page : chapter === m.place.chapter ? m.place.page : null
      // The brief and style lookups wait on the web: his place may have moved back meanwhile, so check again right before writing the beats.
      const late = spoilerCheck(bookMemory(db, bookId)!, chapter)
      if (late) { await deps.notify(late); return }
      artId = newArt(bookId, kind, chapter, upto, style)
      const { beats, meanwhile } = await pick(m, style)
      if (meanwhile?.length) db.prepare('UPDATE book_art SET meanwhile = ? WHERE id = ?').run(JSON.stringify(meanwhile), artId)
      if (kind === 'comic' && beats.length < MIN_PANELS) {
        setArt(artId, 'short')
        await deps.notify(`Snap a few more pages from chapter ${chapter} first.`)
        return
      }
      if (!beats.length) { setArt(artId, 'failed'); logged(0); await deps.notify("Couldn't picture that page."); return }
      if (await drawBeats(m, artId, { id: artId, bookId, style }, chapter, beats) === 'cap') { setArt(artId, 'failed'); logged(0); return }
      const ready = (db.prepare("SELECT COUNT(*) n FROM book_panels WHERE art_id = ? AND status = 'ready'").get(artId) as { n: number }).n
      setArt(artId, ready ? 'ready' : 'failed')
      logged(ready)
      if (ready) await deps.notify(readyText.replace('{B}', () => title).replace('{P}', String(ready)), firstPanel(artId))
      else await deps.notify(`Couldn't make the ${label}.`)
    } catch {
      // A throw after the outcome was written (the ready notify failed) leaves a ready picture ready: no second, failed event and no "couldn't make".
      if (settled) return
      if (artId) { logged(0); setArt(artId, 'failed'); db.prepare("UPDATE book_panels SET status = 'failed' WHERE art_id = ? AND status = 'making'").run(artId) }
      await deps.notify(`Couldn't make the ${label}.`).catch(() => {})
    }
  }

  // His visible notes of the chapter plus its web recap, read directly: visible() hides the web note of the chapter he is in, but the comic may use the whole chapter.
  const chapterNoteRows = (m: BookMemory, chapter: number): ScriptNote[] => {
    const mine = m.notes.filter((n) => n.chapter === chapter).map((n) => ({ id: n.id, text: n.note, james: n.source !== 'web' && n.source !== 'research' }))
    // Every web/research note of the chapter: research comes as ~10 short [Loc] notes, and one alone misses who did what.
    const web = (db.prepare("SELECT id, note FROM book_notes WHERE book_id = ? AND chapter = ? AND source IN ('web', 'research') ORDER BY source = 'research' DESC, id").all(m.book.id, chapter) as { id: number; note: string }[]).map((r) => ({ id: r.id, text: r.note, james: false }))
    return [...mine, ...web.filter((w) => !mine.some((x) => x.text === w.text))]
  }
  const chapterNotes = (m: BookMemory, chapter: number): string[] => chapterNoteRows(m, chapter).map((n) => n.text)

  // Place phrases for a book, asked once and asked again only when the chapter holds a note the last ask did not see.
  const placesFor = async (m: BookMemory, notes: ScriptNote[]): Promise<string[]> => {
    const key = `comic_places:${m.book.id}`
    let cached: { noteIds: number[]; places: string[] } | null = null
    try { cached = JSON.parse((db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? 'null') } catch { /* ask again */ }
    const real = notes.filter((n) => n.id > 0)
    if (cached && real.every((n) => cached!.noteIds.includes(n.id))) return cached.places
    const places = await ai.comicPlaces({ title: m.book.title, notes: notes.map((n) => n.text) }).catch(() => [] as string[])
    const out = [...new Set([...(cached?.places ?? []), ...places])]
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, JSON.stringify({ noteIds: [...new Set([...(cached?.noteIds ?? []), ...real.map((n) => n.id)])], places: out }))
    return out
  }

  const script = async (m: BookMemory, style: string, chapter: number, notes: ScriptNote[], max: number, places: string[], single = false): Promise<Picked> => {
    const r = await buildComic(ai, { title: m.book.title, style, chapter, notes, characters: m.characters.map((c) => ({ name: c.name, aliases: c.aliases, facts: c.facts, personality: c.personality })), places, max, single })
    return { beats: r.beats, meanwhile: r.meanwhile }
  }

  const briefOf = (bookId: number, chapter: number): string | null =>
    (db.prepare('SELECT brief FROM book_chapter_briefs WHERE book_id = ? AND chapter = ?').get(bookId, chapter) as { brief: string } | undefined)?.brief ?? null

  // The web deep dive on this chapter, fetched once per (book, chapter). Failure or nothing found: no row, the comic runs on the notes.
  async function ensureBrief(m: BookMemory, chapter: number): Promise<void> {
    if (briefOf(m.book.id, chapter)) return
    try {
      const known = m.notes.filter((n) => n.chapter === chapter && (n.source === 'photo' || n.source === 'chat')).map((n) => n.note)
      // web recaps may be mis-numbered, so they only steer the search (without them it finds nothing); read like chapterNotes, as memory hides his current chapter's
      const hints = (db.prepare("SELECT note FROM book_notes WHERE book_id = ? AND chapter = ? AND source IN ('web', 'research')").all(m.book.id, chapter) as { note: string }[]).map((r) => r.note)
      const ask = () => ai.chapterBrief({ title: m.book.title, author: m.book.author, chapter, known, hints })
      const brief = ((await ask()) ?? (await ask()))?.trim().slice(0, 600) // web search is uneven: one empty run gets one retry
      if (brief) db.prepare('INSERT OR IGNORE INTO book_chapter_briefs (book_id, chapter, brief, at) VALUES (?, ?, ?, ?)').run(m.book.id, chapter, brief, now())
    } catch { /* no brief: the comic uses the notes */ }
  }

  const place = (bookId: number, chapter: number): { m: BookMemory } | { refusal: string } => {
    const m = bookMemory(db, bookId)
    if (!m) return { refusal: "I can't find that book." }
    const refusal = spoilerCheck(m, chapter)
    return refusal ? { refusal } : { m }
  }

  const panelRow = (artId: number, n: number) => db.prepare('SELECT a.book_id, a.chapter, a.style, p.prompt, p.path, p.place FROM book_panels p JOIN book_art a ON a.id = p.art_id WHERE p.art_id = ? AND p.n = ?').get(artId, n) as { book_id: number; chapter: number; style: string; prompt: string; path: string | null; place: string | null } | undefined
  // A panel that is still 'making' goes back to ready (it has a picture) or failed (it never had one).
  const settle = (artId: number, n: number) => db.prepare("UPDATE book_panels SET status = CASE WHEN path IS NULL THEN 'failed' ELSE 'ready' END WHERE art_id = ? AND n = ? AND status = 'making'").run(artId, n)

  // Swaps one character's look in the character list only (after HEAD), never in the scene text before it.
  const swapLook = (prompt: string, name: string, from: string, to: string): string => {
    const h = headOf(prompt), at = h?.at ?? -1
    return at < 0 ? prompt : prompt.slice(0, at) + prompt.slice(at).replace(`${name}: ${from}`, () => `${name}: ${to}`)
  }

  // Whole-word, case-insensitive rename of a character in free text.
  const renameWord = (text: string, from: string, to: string): string => text.replace(new RegExp(`(?<![\\w])${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`, 'gi'), () => to)

  // Swaps who is in a panel: the character entry, the acting item and the name in the scene text become `to`'s; an earlier Fix naming `from` is dropped. Other characters stay as they are.
  const recastPrompt = (prompt: string, style: string, from: { name: string; look: string }, to: { name: string; look: string }, toInPanel: boolean): string => {
    const h = headOf(prompt)
    if (!h) return prompt
    const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const scene = prompt.slice(0, h.at).replace(new RegExp(`(?<![\\w])${esc(from.name)}(?![\\w])`, 'gi'), () => to.name)
    let rest = prompt.slice(h.at)
    const entry = `${from.name}: ${from.look}`
    rest = toInPanel // `to` is already in the panel: just drop `from`
      ? rest.replace(`; ${entry}`, () => '').replace(`${entry}; `, () => '')
      : rest.replace(entry, () => `${to.name}: ${to.look}`)
    const items = actingOf(rest, style)
    const toActs = items.some((x) => x.startsWith(`${to.name} — `)) // then `from`'s line goes, so `to` keeps one acting line
    if (items.length) rest = rest.replace(`. Acting: ${items.join('; ')}`, `. Acting: ${items.flatMap((x) => !x.startsWith(`${from.name} — `) ? [x] : toActs ? [] : [`${to.name} — ${x.slice(from.name.length + 3)}`]).join('; ')}`)
    const tail = ` ${style}. ${NO_TEXT}`, end = rest.lastIndexOf(tail) >= 0 ? rest.lastIndexOf(tail) : rest.length, fixAt = rest.indexOf(' Fix: ')
    if (fixAt >= 0 && fixAt < end && rest.slice(fixAt, end).toLowerCase().includes(from.name.toLowerCase())) rest = rest.slice(0, fixAt) + rest.slice(end)
    return scene + rest
  }

  // The characters a panel prompt names and the look each was drawn with: "Name: look; Name: look" between HEAD and the notes, fix or style that follow.
  function looksInPrompt(prompt: string, chars: { id: number; name: string }[], style: string): { id: number; name: string; look: string }[] {
    const h = headOf(prompt)
    if (!h) return []
    const rest = prompt.slice(h.at + h.len)
    const ends = [...notesMarks().map((m) => `.${m}`), '. Acting: ', '. Fix: ', `. ${style}. ${NO_TEXT}`].map((m) => rest.indexOf(m)).filter((i) => i >= 0)
    const seg = ends.length ? rest.slice(0, Math.min(...ends)) : rest
    const at = chars.flatMap((c) => { const j = seg.indexOf(`; ${c.name}: `), i = seg.startsWith(`${c.name}: `) ? 0 : j >= 0 ? j + 2 : -1; return i >= 0 ? [{ ...c, i }] : [] }).sort((a, b) => a.i - b.i)
    return at.map((c, k) => ({ id: c.id, name: c.name, look: seg.slice(c.i + c.name.length + 2, k + 1 < at.length ? at[k + 1].i - 2 : undefined) }))
  }

  // The prompt with the named characters' items dropped from its acting line (the whole line when none is left).
  const withoutActing = (prompt: string, style: string, names: Set<string>): string => {
    const items = actingOf(prompt, style)
    if (!items.length) return prompt
    const line = `. Acting: ${items.join('; ')}`, keep = items.filter((x) => !names.has(x.split(' — ')[0]))
    return prompt.replace(line, keep.length ? `. Acting: ${keep.join('; ')}` : '')
  }

  // The "Name — how" items of a stored prompt's acting line (none on older prompts).
  const actingOf = (prompt: string, style: string): string[] => {
    const i = prompt.indexOf('. Acting: ')
    if (i < 0) return []
    const rest = prompt.slice(i + 10), ends = [...notesMarks().map((m) => `.${m}`), '. Fix: ', `. ${style}. ${NO_TEXT}`].map((m) => rest.indexOf(m)).filter((x) => x >= 0)
    return (ends.length ? rest.slice(0, Math.min(...ends)) : rest).split('; ')
  }

  // Redraws one stored panel prompt with the references of the characters it names; a failed draw keeps the old picture.
  async function drawPanel(artId: number, n: number, doneText: string): Promise<void> {
    const row = panelRow(artId, n)
    if (!row) return
    // The panel prompt names its characters ("Fern: look"). His saved fix replaces whatever look this panel was drawn with, so a Redo anywhere uses it,
    // and a portrait that is missing (his fix or a removed note dropped it) is drawn first; then their references for this art's style go back in.
    const chars = db.prepare('SELECT id, name, look, look_src FROM book_characters WHERE book_id = ?').all(row.book_id) as { id: number; name: string; look: string | null; look_src: string | null }[]
    const inPrompt = looksInPrompt(row.prompt, chars, row.style)
    let prompt = row.prompt
    for (const c of inPrompt) {
      const fixed = chars.find((x) => x.id === c.id && x.look_src === 'james')?.look
      if (fixed && fixed !== c.look) prompt = swapLook(prompt, c.name, c.look, fixed)
    }
    if (prompt !== row.prompt) db.prepare('UPDATE book_panels SET prompt = ? WHERE art_id = ? AND n = ?').run(prompt, artId, n)
    const art = { id: artId, bookId: row.book_id, style: row.style }
    const m = bookMemory(db, row.book_id), read = m ? readTo(m) : 0 // never a portrait from a chapter he has not reached
    for (const c of looksInPrompt(prompt, chars, row.style)) if (!refOf({ ...c, facts: [] }, row.style, read) && canKeep(row.book_id, c, read)) await drawRef(art, { ...c, facts: [] })
    // A redraw is a NEW file (name carries the time), so no cache can keep showing the old picture; the old file stays: an earlier chat message still shows it.
    const prevMs = Number(row.path?.match(/-(\d{13})\.jpg$/)?.[1] ?? 0)
    const path = join(artDir, String(row.book_id), `${artId}-${n}-${Math.max(Date.now(), prevMs + 1)}.jpg`)
    const drawn = looksInPrompt(prompt, chars, row.style) // after the swap: the check must judge the look this picture is drawn with
    const set = refSet(drawn, row.style, placeRef(artId, n, row.place), read)
    const r = await drawChecked(`${artId}-${n}`, row.style, withNotes(row.book_id, before(prompt, row.style, set.tail), row.style), set.refs, path, drawn.map((c) => ({ name: c.name, look: c.look })), actingOf(prompt, row.style))
    const keep = row.path && existsSync(row.path)
    db.prepare('UPDATE book_panels SET status = ?, path = ? WHERE art_id = ? AND n = ?').run(r === 'ok' || keep ? 'ready' : 'failed', r === 'ok' ? path : keep ? row.path : null, artId, n)
    if (r === 'cap') await deps.notify(capMsg(Math.max(0, picturesLeft(db, now())), 1))
    else if (r === 'failed') await deps.notify(`Couldn't redraw panel ${n}.`)
    else await deps.notify(doneText, path)
  }

  return {
    comic(bookId: number, chapter: number): string {
      const p = place(bookId, chapter)
      if ('refusal' in p) return p.refusal
      enqueue(() => run(`chapter ${chapter} comic`, 'comic', bookId, chapter, null, async (m, style) => {
        const brief = briefOf(bookId, chapter)
        const notes = [...chapterNoteRows(m, chapter), ...(brief ? [{ id: 0, text: brief, james: false }] : [])]
        // Nothing on this chapter: the character facts alone make a comic of the whole book, so ask for pages instead.
        if (!notes.length) return { beats: [] }
        return script(m, style, chapter, notes, MAX_PANELS, await placesFor(m, notes))
      },
      `{B} chapter ${chapter} comic is ready ({P} panels).`))
      return `Making a comic of chapter ${chapter}. I'll tell you when it's ready.`
    },

    scene(bookId: number, note: string, chapter: number, page: number | null): string {
      const p = place(bookId, chapter)
      if ('refusal' in p) return p.refusal
      enqueue(() => run('picture', 'scene', bookId, chapter, page, async (m, style) =>
      {
        // A page may be a place or mood picture: the note's own place phrases, else the note itself clipped at a word.
        const phrases = await ai.comicPlaces({ title: m.book.title, notes: [note] }).catch(() => [] as string[])
        const clip = note.length <= 120 ? note : note.slice(0, 120).replace(/\s+\S*$/, '')
        const places = placeList(phrases, [{ text: note }]).length ? phrases : [clip.trim()]
        return script(m, style, chapter, [{ id: 1, text: note, james: true }], 1, places, true)
      },
      `Here's that page from {B} chapter ${chapter}.`))
      return 'Drawing that page…'
    },

    redoPanel(artId: number, n: number): string {
      if (!panelRow(artId, n)) return "I can't find that panel."
      db.prepare("UPDATE book_panels SET status = 'making' WHERE art_id = ? AND n = ?").run(artId, n) // at once, so the viewer keeps polling while it queues
      enqueue(async () => {
        try { await drawPanel(artId, n, `Panel ${n} is redrawn.`) } catch { settle(artId, n) }
      })
      return `Redrawing panel ${n}.`
    },

    // His "Not right?" on one panel: looks he corrects are kept as his (look_src 'owner'), a general preference becomes a book note, then the panel is redrawn.
    panelFeedback(artId: number, n: number, comment: string): string {
      if (!panelRow(artId, n)) return "I can't find that panel."
      db.prepare("UPDATE book_panels SET status = 'making' WHERE art_id = ? AND n = ?").run(artId, n)
      enqueue(async () => {
        try {
          const cur = panelRow(artId, n)! // read when the job runs: an earlier feedback on this panel may have changed the prompt
          const title = (db.prepare('SELECT title FROM books WHERE id = ?').get(cur.book_id) as { title: string }).title
          const art = { id: artId, bookId: cur.book_id, style: cur.style }
          recordEvent(db, now(), 'art', `${ownerName()} said panel ${n} of the ${title} chapter ${cur.chapter} comic was wrong: ${comment.slice(0, 80)}`)
          // drawn = the look this panel's prompt carries (what gets swapped out); look = his saved fix when he made one, so a stale panel can't undo an earlier fix.
          const saved = new Map((db.prepare("SELECT id, look FROM book_characters WHERE book_id = ? AND look_src = 'james' AND look IS NOT NULL").all(cur.book_id) as { id: number; look: string }[]).map((r) => [r.id, r.look]))
          const inPanel = looksInPrompt(cur.prompt, (db.prepare('SELECT id, name FROM book_characters WHERE book_id = ?').all(cur.book_id) as { id: number; name: string }[]), cur.style).map((c) => ({ ...c, drawn: c.look, look: saved.get(c.id) ?? c.look }))
          const shown = new Map((bookMemory(db, cur.book_id)?.characters ?? []).map((c) => [c.name, c.personality])) // what the comic uses now (his fix, else the spoiler-gated description), so a correction is applied to it, never replaces it with one line
          let fb: Awaited<ReturnType<Ai['artFeedback']>>
          const allChars = db.prepare('SELECT id, name FROM book_characters WHERE book_id = ?').all(cur.book_id) as { id: number; name: string }[]
          const mem = bookMemory(db, cur.book_id, { maxChapter: cur.chapter }) // the target's look and the notes only up to this panel's chapter
          const caption = (db.prepare('SELECT caption FROM book_panels WHERE art_id = ? AND n = ?').get(artId, n) as { caption: string }).caption
          try { fb = await ai.artFeedback({ title, comment, panel: cur.prompt, caption, chapterNotes: mem ? chapterNotes(mem, cur.chapter) : [], castList: allChars.map((c) => c.name), characters: inPanel.map((c) => ({ name: c.name, look: c.look, personality: shown.get(c.name) ?? null })) }) } catch { settle(artId, n); await deps.notify(`Couldn't fix panel ${n}.`); return }
          if (fb.ask) { // can't tell who it should be: nothing is redrawn; his next chat message naming a character answers it
            settle(artId, n)
            db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('art_ask', JSON.stringify({ artId, n, comment, bookId: cur.book_id, at: now() }))
            await deps.notify(fb.ask); return
          }
          const gone = new Set(fb.recast.map((r) => r.from)) // a character being replaced gets no look or personality edit
          fb = { ...fb, looks: fb.looks.filter((l) => !gone.has(l.name)), personalities: fb.personalities.filter((x) => !gone.has(x.name)) }
          for (const x of fb.personalities) { // who they are: kept for every later comic, but a portrait never shows it, so no portrait is dropped
            const c = inPanel.find((y) => y.name === x.name)
            if (c) db.prepare('UPDATE book_characters SET personality = ? WHERE id = ?').run(x.personality, c.id)
          }
          const changed: (Char & { old: string })[] = []
          for (const l of fb.looks) {
            const c = inPanel.find((x) => x.name === l.name)
            if (!c || changed.some((x) => x.id === c.id)) continue
            db.prepare("UPDATE book_characters SET look = ?, look_src = 'james' WHERE id = ?").run(l.look, c.id)
            db.prepare('DELETE FROM book_character_refs WHERE character_id = ?').run(c.id)
            changed.push({ id: c.id, name: c.name, look: l.look, facts: [], old: c.drawn })
          }
          if (fb.bookNote) {
            db.prepare('INSERT INTO book_art_notes (book_id, at, note) VALUES (?, ?, ?)').run(cur.book_id, now(), fb.bookNote)
            portraitsOutdated(db, cur.book_id)
          }
          if (!changed.length && !fb.recast.length && !fb.bookNote && !fb.panelFix && !fb.personalities.length) { settle(artId, n); await deps.notify(`I couldn't tell what to change in panel ${n}. Say who or what is wrong.`); return }
          let prompt = cur.prompt
          const renamed: { from: string; to: string }[] = []
          for (const r of fb.recast) {
            const f = inPanel.find((x) => x.name === r.from)
            if (!f || !mem) continue
            renamed.push({ from: f.name, to: r.to })
            const t = await charFor(mem, r.to, cur.chapter)
            prompt = recastPrompt(prompt, cur.style, { name: f.name, look: f.drawn }, { name: t.name, look: saved.get(t.id) ?? t.look }, looksInPrompt(prompt, allChars, cur.style).some((x) => x.name === t.name)) // against the prompt as earlier recasts left it
          }
          for (const c of changed) prompt = swapLook(prompt, c.name, c.old, c.look)
          if (fb.personalities.length) {
            const names = new Set(fb.personalities.map((x) => x.name))
            prompt = withoutActing(prompt, cur.style, names) // the old acting line came from the old personality
            if (!fb.panelFix) fb = { ...fb, panelFix: fb.personalities.map((x) => `${x.name} acts true to character — ${x.personality}`).join('; ') }
          }
          if (fb.panelFix) {
            // His newest fix replaces the last one ("sunny", then "actually rainy"): one Fix per panel.
            const tail = ` ${cur.style}. ${NO_TEXT}`, at = prompt.lastIndexOf(tail), fix = ` Fix: ${fb.panelFix}.`, was = prompt.indexOf(' Fix: ')
            const end = at >= 0 ? at : prompt.length, from = was >= 0 && was < end ? was : end
            prompt = prompt.slice(0, from) + fix + prompt.slice(end)
          }
          db.prepare('UPDATE book_panels SET prompt = ? WHERE art_id = ? AND n = ?').run(prompt, artId, n) // saved so a later Redo keeps the fix
          if (renamed.length) { // the caption and bubbles named the old character too
            const row = db.prepare('SELECT caption, bubbles FROM book_panels WHERE art_id = ? AND n = ?').get(artId, n) as { caption: string; bubbles: string }
            const swap = (t: string) => renamed.reduce((x, r) => renameWord(x, r.from, r.to), t)
            let bubbles = row.bubbles
            try { bubbles = JSON.stringify((JSON.parse(row.bubbles) as { who: string; text: string }[]).map((b) => ({ ...b, who: swap(b.who), text: swap(b.text) }))) } catch { /* unreadable bubbles stay as they were */ }
            db.prepare('UPDATE book_panels SET caption = ?, bubbles = ? WHERE art_id = ? AND n = ?').run(swap(row.caption), bubbles, artId, n)
          }
          const need = 1 + changed.length + looksInPrompt(prompt, allChars, cur.style).filter((c) => !changed.some((x) => x.id === c.id) && !refOf({ ...c, facts: [] }, cur.style, mem ? readTo(mem) : 0) && canKeep(cur.book_id, c, mem ? readTo(mem) : 0)).length, left = picturesLeft(db, now()) // drawPanel also draws any portrait still missing (old v1 ones)
          if (need > left) { settle(artId, n); await deps.notify(capMsg(Math.max(0, left), need)); return }
          await pool(changed, (c) => drawRef(art, c).then(() => {}))
          await drawPanel(artId, n, `Panel ${n} is redrawn with your fix.${fb.personalities.length ? ` I'll remember that about ${fb.personalities.map((x) => x.name).join(' and ')} for the next pictures.` : ''}`)
        } catch { settle(artId, n) }
      })
      return `Fixing panel ${n}.`
    },

    // His answer to "Who should it be?": within 30 min, a message naming one of the book's characters reruns that panel's fix with the name added.
    answerAsk(text: string): string | null {
      const row = db.prepare("SELECT value FROM settings WHERE key = 'art_ask'").get() as { value: string } | undefined
      if (!row) return null
      let ask: { artId: number; n: number; comment: string; bookId: number; at: string }
      try { ask = JSON.parse(row.value) } catch { return null }
      if (Date.parse(now()) - Date.parse(ask.at) > 30 * 60_000) return null
      const chars = db.prepare('SELECT name, aliases FROM book_characters WHERE book_id = ?').all(ask.bookId) as { name: string; aliases: string | null }[]
      const hit = chars.filter((c) => [c.name, ...(((): string[] => { try { return JSON.parse(c.aliases ?? '[]') } catch { return [] } })())].some((w) => namedIn(text, w)))
      if (hit.length !== 1 || text.length > 200) return null
      db.prepare("DELETE FROM settings WHERE key = 'art_ask'").run()
      return this.panelFeedback(ask.artId, ask.n, `${ask.comment}. It should be ${hit[0].name}: ${text}`)
    },

    portraits(bookId: number, name?: string, again = false): string {
      const m = bookMemory(db, bookId)
      if (!m) return "I can't find that book."
      if (m.place.chapter === null && !m.characters.length) return NO_PLACE
      let people = m.characters
      if (name !== undefined) {
        people = people.filter((c) => c.name.toLowerCase() === name.trim().toLowerCase())
        if (!people.length) return `I don't know ${name.trim()} in this book yet.`
      }
      if (deps.canDraw && !deps.canDraw()) return NO_CODEX
      portraitFailed.delete(bookId)
      const open = people.flatMap((c) => { const id = characterId(db, bookId, c.name); return id !== null && (again || !portraitOf(db, id, m)) ? [{ id, name: c.name }] : [] })
      const todo = open.filter((c) => !making.has(c.id))
      if (!todo.length) return open.length ? 'Already drawing.' : 'Everyone here has a picture already.'
      const left = Math.max(0, picturesLeft(db, now()) - making.size) // shortcut: the one being drawn now can count twice, so the offer may be one short, never one over
      if (!left) return capMsg(left, todo.length)
      const take = todo.slice(0, left), more = todo.length - take.length
      for (const c of take) making.set(c.id, bookId)
      portraitBatch(bookId, take, again)
      return (take.length === 1 ? `Drawing ${take[0].name}, about 2 minutes.` : `Drawing ${take.length} people, about 2 minutes each.`) + (more ? ` ${more} more tomorrow: today's picture limit is used.` : '')
    },

    portraitState(bookId: number): { making: number[]; failed: boolean; canDraw: boolean } {
      return { canDraw: deps.canDraw?.() ?? true, making: [...making].filter(([, b]) => b === bookId).map(([id]) => id), failed: portraitFailed.has(bookId) }
    },

    redraw(bookId: number, name: string): string {
      const c = db.prepare('SELECT id, name FROM book_characters WHERE book_id = ? AND lower(name) = lower(?)').get(bookId, name.trim()) as { id: number; name: string } | undefined
      if (!c) return `I don't know ${name.trim()} in this book yet.`
      enqueue(async () => {
        try {
          const m = bookMemory(db, bookId)
          if (!m) return
          const style = await styleFor(bookId, m.book.title, m.book.author)
          const putBack = keepRefs(c.id)
          let ok = false
          const ch = await charFor(m, c.name, m.place.chapter ?? 1)
          try { ok = await drawRef({ id: 0, bookId, style }, ch) } finally { if (!ok) putBack() }
          await deps.notify(ok ? `${ch.name} is redrawn.` : `Couldn't redraw ${ch.name}.`, ok ? refOf(ch, style) ?? undefined : undefined)
        } catch { await deps.notify(`Couldn't redraw ${c.name}.`).catch(() => {}) }
      })
      return `Redrawing ${c.name}.`
    },

    setStyle(bookId: number, style: string): string {
      const m = bookMemory(db, bookId)
      if (!m) return "I can't find that book."
      db.prepare('UPDATE books SET art_style = ? WHERE id = ?').run(style.trim().slice(0, 80), bookId)
      return `New pictures of ${m.book.title} will be ${style.trim().slice(0, 80)}.`
    },

    async idle(): Promise<void> {
      for (let t = tail; ; t = tail) { await t; if (t === tail) return }
    },

    failStale(): number {
      const n = Number(db.prepare("UPDATE book_art SET status = 'failed' WHERE status = 'making'").run().changes)
      // A Redo or "Not right?" cut off by a restart still has its old picture: it goes back to ready, not "Couldn't draw this one".
      db.prepare("UPDATE book_panels SET status = CASE WHEN path IS NULL THEN 'failed' ELSE 'ready' END WHERE status = 'making'").run()
      db.prepare('UPDATE art_images SET ok = -1 WHERE ok = 0').run() // a draw cut off by the restart gives its cap slot back
      return n
    },
  }
}
