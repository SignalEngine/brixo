import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { DatabaseSync } from 'node:sqlite'
import { openDb } from '../src/db.js'
import { createMeaningWriter, letterCard } from '../src/russianStories.js'

// Plan ru-meaning-pics-2026-11-29 step 7: give every introduced card a meaning_prompt, then clear its picture so the
// server's top-up draws it again inside the daily cap. Draws nothing and deletes no file. Safe to run again.
// Run AFTER `russian-deck.ts import` (letters need the new notes):  npx tsx scripts/ru-redraw.ts --db <path to hub.db>
type Card = { id: number; kind: string; en: string; ru: string; note: string | null; keyword: string | null; story: string | null; meaning: string | null; pic: string | null; picKind: string | null; ver: number }
export type Redraw = { cleared: number[]; kept: number[]; missing: { id: number; en: string; why: string }[] }

export async function ruRedraw(db: DatabaseSync, writeMeaning: (c: { en: string; ru: string }) => Promise<string | null>, nowIso: string): Promise<Redraw> {
  // suspended cards too: one brought back later must not be left without a meaning
  const cards = db.prepare("SELECT id, kind, en, ru, note, mem_keyword AS keyword, mem_story AS story, mem_meaning AS meaning, mem_pic AS pic, mem_pic_kind AS picKind, mem_ver AS ver FROM ru_cards WHERE introduced_day IS NOT NULL ORDER BY kind != 'letter', id").all() as Card[]
  const old = cards.filter((c) => c.kind === 'letter' && !letterCard(c.en, c.note))
  if (old.length) throw new Error(`${old.length} letters still have the old note (${old.map((c) => c.en).join(', ')}): run russian-deck.ts import first. Nothing was changed.`)
  const out: Redraw = { cleared: [], kept: [], missing: [] }
  // A new mem_ver gives the new picture a new file name, so the old file stays; it also drops any draw in flight.
  const clear = 'mem_meaning = ?, mem_pic = NULL, mem_pic_kind = NULL, mem_pic_ok = NULL, mem_pic_fails = NULL, mem_ver = mem_ver + 1'
  for (const c of cards) {
    const l = c.kind === 'letter' ? letterCard(c.en, c.note) : null
    const noOldPic = !c.pic || c.picKind === 'meaning' // an old story picture still on the card is never done
    if (noOldPic && (l ? c.meaning === l.meaning && c.keyword === l.keyword : !!c.meaning)) { out.kept.push(c.id); continue }
    let n: number | bigint
    if (l) { // no writer: keyword = the anchor line, and a letter's story is never shown
      n = db.prepare(`UPDATE ru_cards SET mem_keyword = ?, mem_story = ?, mem_prompt = ?, mem_first_at = COALESCE(mem_first_at, ?), ${clear} WHERE id = ? AND mem_ver = ?`).run(l.keyword, l.keyword, l.meaning, nowIso, l.meaning, c.id, c.ver).changes
    } else if (c.meaning) { // it has its meaning; only the old picture is in the way
      n = db.prepare(`UPDATE ru_cards SET ${clear} WHERE id = ? AND mem_ver = ?`).run(c.meaning, c.id, c.ver).changes
    } else {
      if (!c.story) { out.missing.push({ id: c.id, en: c.en, why: 'no story yet: the server writes story and meaning together' }); continue }
      let m: string | null = null
      for (let i = 0; i < 2 && !m; i++) m = await writeMeaning(c).catch(() => null)
      if (!m) { out.missing.push({ id: c.id, en: c.en, why: 'the writer gave no usable meaning prompt' }); continue }
      n = db.prepare(`UPDATE ru_cards SET ${clear} WHERE id = ? AND mem_ver = ?`).run(m, c.id, c.ver).changes
    }
    if (n) out.cleared.push(c.id)
    else out.missing.push({ id: c.id, en: c.en, why: 'the card changed while the script ran: run it again' })
  }
  return out
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--db'), path = i > 0 ? process.argv[i + 1] : undefined
  if (!path || !existsSync(path)) { console.error('usage: ru-redraw.ts --db <path to an existing hub.db>'); process.exit(2) } // no default: it never finds the live DB by accident
  const db = openDb(path)
  const r = await ruRedraw(db, createMeaningWriter(), new Date().toISOString()).catch((e: Error) => { console.error(e.message); process.exit(1) })
  console.log(`cleared ${r.cleared.length}, already done ${r.kept.length}, missing ${r.missing.length}`)
  for (const row of db.prepare('SELECT kind, COUNT(*) AS cards, COUNT(mem_meaning) AS meanings FROM ru_cards WHERE introduced_day IS NOT NULL GROUP BY kind').all() as { kind: string; cards: number; meanings: number }[]) console.log(`introduced ${row.kind}: ${row.cards}, with a meaning_prompt: ${row.meanings}`)
  for (const m of r.missing) console.log(`MISSING ${m.id} ${m.en}: ${m.why}`)
  if (r.missing.length) process.exit(1)
}
