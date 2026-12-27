// "Learn languages": one language is in the card tables; the others wait on the shelf with their progress.
// Each move is one transaction: copy, read back and count, only then delete. Any difference rolls back.
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { currentLang } from './learnLang.js'

const TABLES = [['cards', 'ru_cards'], ['reviews', 'ru_reviews'], ['rejects', 'ru_story_rejects']] as const // parents first
const SETTINGS = ['learn_language', 'learn_state', 'learn_ask', 'learn_voice', 'learn_topup', 'learn_chats', 'learn_redo', 'learn_topics', 'ru_voice_gate', 'ru_say_form', 'ru_voice_id']
const IN = SETTINGS.map(() => '?').join(',')
type Row = Record<string, SQLInputValue>
type Shelf = Record<(typeof TABLES)[number][0], Row[]> & { settings: { key: string; value: string }[] }
export const NOTHING_CHANGED = 'Nothing was changed.'

function move<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const out = work()
    db.exec('COMMIT')
    return out
  } catch { db.exec('ROLLBACK'); throw new Error(NOTHING_CHANGED) }
}
const read = (db: DatabaseSync, code: string): Shelf | null => {
  const row = db.prepare('SELECT json FROM learn_shelf WHERE lang = ?').get(code) as { json: string } | undefined
  return row ? (JSON.parse(row.json) as Shelf) : null
}
const live = (db: DatabaseSync): Shelf => ({
  ...(Object.fromEntries(TABLES.map(([name, table]) => [name, db.prepare(`SELECT * FROM ${table} ORDER BY id`).all()])) as Pick<Shelf, 'cards' | 'reviews' | 'rejects'>),
  settings: db.prepare(`SELECT key, value FROM settings WHERE key IN (${IN})`).all(...SETTINGS) as Shelf['settings'],
})
const same = (a: Shelf, b: Shelf) => [...TABLES.map(([name]) => name), 'settings' as const].every((k) => a[k]?.length === b[k].length)
const clear = (db: DatabaseSync) => {
  for (const [, table] of [...TABLES].reverse()) db.exec(`DELETE FROM ${table}`)
  db.prepare(`DELETE FROM settings WHERE key IN (${IN})`).run(...SETTINGS)
}

export function shelved(db: DatabaseSync): string[] {
  return (db.prepare('SELECT lang FROM learn_shelf ORDER BY at DESC, rowid DESC').all() as { lang: string }[]).map((r) => r.lang)
}

/** Put the current language away. Returns its code, or null when there is none. */
export function shelve(db: DatabaseSync, nowIso: string): string | null {
  const code = currentLang(db)?.code
  if (!code) return null
  return move(db, () => {
    const rows = live(db)
    db.prepare('INSERT INTO learn_shelf (lang, at, json) VALUES (?, ?, ?)').run(code, nowIso, JSON.stringify(rows))
    const back = read(db, code)
    if (!back || !same(back, rows)) throw new Error('the shelf row does not match')
    clear(db)
    return code
  })
}

/** Bring a put-away language back with the same ids. False = it is not on the shelf. The card tables must be empty. */
export function restore(db: DatabaseSync, code: string): boolean {
  if (!shelved(db).includes(code)) return false
  return move(db, () => {
    const rows = read(db, code)!
    if (live(db).cards.length) throw new Error('a language is still in the tables')
    clear(db)
    for (const [name, table] of TABLES) for (const r of rows[name]) {
      const cols = Object.keys(r)
      db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => r[c]))
    }
    const put = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)')
    for (const s of rows.settings) put.run(s.key, s.value)
    if (!same(live(db), rows)) throw new Error('the restored rows do not match')
    db.prepare('DELETE FROM learn_shelf WHERE lang = ?').run(code)
    return true
  })
}

/** Cards seeded by an old install and never started (no card introduced, no review): deleted when a language is picked. */
export function dropSeeded(db: DatabaseSync): boolean {
  if (db.prepare('SELECT 1 FROM ru_cards WHERE introduced_day IS NOT NULL LIMIT 1').get() || db.prepare('SELECT 1 FROM ru_reviews LIMIT 1').get()) return false
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'learn_language'").get()) return false // picked already: not a bare seed
  db.exec("DELETE FROM ru_story_rejects; DELETE FROM ru_cards; DELETE FROM settings WHERE key IN ('ru_voice_gate', 'ru_say_form', 'ru_voice_id')") // a Russian voice is not the next language's
  return true
}
