// A used Russian database, built the same way every time (plan "Answers to the readiness check", E):
// the bundled deck, 60 cards introduced, 500 reviews over 40 days, 5 hidden, 3 parked, 2 stories.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createEmptyCard, fsrs, generatorParameters, Rating } from 'ts-fsrs'
import { openDb } from '../src/db.js'
import { importBundled } from '../src/russian.js'
import { localDay } from '../src/day.js'
import type { DatabaseSync } from 'node:sqlite'

export const USED_NOW = '2026-11-20T10:00:00.000Z'
const at = (daysAgo: number, mins = 0) => new Date(Date.parse(USED_NOW) - daysAgo * 864e5 + mins * 60_000).toISOString()

export function usedRussianDb(file = ':memory:'): DatabaseSync {
  const db = openDb(file)
  const lines = readFileSync(join(import.meta.dirname, '../russian/deck.tsv'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t'))
  importBundled(db, lines, at(41))
  const ids = (db.prepare('SELECT id FROM ru_cards ORDER BY pos, id').all() as { id: number }[]).map((r) => r.id)
  const F = fsrs(generatorParameters({ enable_fuzz: false, request_retention: 0.9, maximum_interval: 365 }))
  const met = ids.slice(0, 60)
  met.forEach((id, i) => {
    const day = 40 - Math.floor((i * 39) / 60)
    const r = F.next(createEmptyCard(new Date(at(day))), new Date(at(day, i)), i % 7 === 0 ? Rating.Again : Rating.Good)
    db.prepare('UPDATE ru_cards SET introduced_day = ?, touched_at = ?, fsrs = ?, due_at = ? WHERE id = ?')
      .run(localDay(at(day)), at(day, i), JSON.stringify(r.card), at((i % 20) - 10, i), id)
  })
  const ins = db.prepare('INSERT INTO ru_reviews (card_id, at, day, grade, surface, first, retry, heard, due_before, due_after, log) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL)')
  for (let i = 0; i < 500; i++) {
    const day = 39 - Math.floor((i * 39) / 500) // days 39..1 ago
    ins.run(met[i % 60], at(day, i % 90), localDay(at(day)), i % 9 === 0 ? 'again' : 'good', ['app', 'bot', 'jarvis'][i % 3], i < 60 ? 1 : 0, i % 11 === 0 ? 1 : 0, i % 5 === 0 ? 'heard text' : null, at(day))
  }
  for (const id of ids.slice(60, 65)) db.prepare('UPDATE ru_cards SET suspended = 1 WHERE id = ?').run(id)
  for (const id of met.slice(10, 13)) db.prepare('UPDATE ru_cards SET later_until = ? WHERE id = ?').run(at(-10), id)
  for (const [i, id] of [met[0]!, met[27]!].entries()) {
    db.prepare("UPDATE ru_cards SET mem_keyword = ?, mem_story = ?, mem_prompt = 'a scene', mem_meaning = 'a meaning', mem_word = ?, mem_ver = 1 WHERE id = ?").run('TEA pot', 'A TEA pot says [hello] to the vicar.', 'word' + i, id)
  }
  db.prepare("UPDATE ru_cards SET mem_pic = '1-1.jpg', mem_pic_kind = 'meaning', mem_pic_ok = 1 WHERE id = ?").run(met[0]!)
  return db
}
