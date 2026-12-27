// "Learn languages": putting a language away and getting it back, row for row.
import { afterEach, describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { setLang } from '../src/learnLang.js'
import { dropSeeded, restore, shelve, shelved } from '../src/learnShelf.js'
import { USED_NOW, usedRussianDb } from './learn-used-db.js'

afterEach(() => setLang('ru'))

const TABLES = ['ru_cards', 'ru_reviews', 'ru_story_rejects']
const all = (db: DatabaseSync) => TABLES.map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY id`).all().map((r) => ({ ...r })))
const set = (db: DatabaseSync, key: string, value: string) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
const get = (db: DatabaseSync, key: string) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value
const spanish = (db: DatabaseSync) => {
  set(db, 'learn_language', 'es-ES'); set(db, 'learn_state', '{"state":"ready"}'); set(db, 'ru_voice_gate', 'pass')
  db.prepare("INSERT INTO ru_cards (kind, key, pos, en, ru, say, sounds, source, introduced_day, at) VALUES ('phrase', 'es-ES:p:0001', 1, 'hi', 'hola', 'hola', 'OH-lah', 'ai', '2026-12-27', '2026-12-27')").run()
}
const used = () => {
  const db = usedRussianDb()
  db.prepare("INSERT INTO ru_story_rejects (card_id, at, keyword, story, prompt, pic) VALUES (1, '2026-11-01', 'k', 's', 'p', NULL)").run()
  set(db, 'ru_voice_gate', 'pass'); set(db, 'ru_voice_id', 'voice-ru'); set(db, 'ru_nudge', 'off')
  return db
}

describe('shelf', () => {
  it('away, Spanish, back: every Russian row equal; then Spanish comes back too', () => {
    const db = used(), before = all(db)
    expect((before[1] as unknown[]).length).toBeGreaterThanOrEqual(500)
    expect(shelve(db, USED_NOW)).toBe('ru')
    expect(all(db).map((t) => t.length)).toEqual([0, 0, 0])
    expect([get(db, 'ru_voice_gate'), get(db, 'ru_voice_id'), get(db, 'ru_nudge')]).toEqual([undefined, undefined, 'off'])
    expect(shelved(db)).toEqual(['ru'])

    spanish(db)
    const es = all(db)
    expect(shelve(db, USED_NOW)).toBe('es-ES')
    expect(restore(db, 'ru')).toBe(true)
    expect(all(db)).toEqual(before)
    expect([get(db, 'ru_voice_gate'), get(db, 'ru_voice_id'), get(db, 'learn_language'), get(db, 'learn_state')]).toEqual(['pass', 'voice-ru', undefined, undefined]) // an existing learner comes back as they were
    expect(shelved(db)).toEqual(['es-ES'])

    shelve(db, USED_NOW)
    expect(restore(db, 'es-ES')).toBe(true)
    expect(all(db)).toEqual(es)
    expect(get(db, 'learn_language')).toBe('es-ES')
  })

  it('nothing on the shelf for that language: false, nothing touched', () => {
    const db = used(), before = all(db)
    expect(restore(db, 'fr')).toBe(false)
    expect(all(db)).toEqual(before)
  })

  it('a row that reads back short: rolled back, "Nothing was changed."', () => {
    const db = used(), before = all(db)
    // the shelf row is damaged as it is written
    db.exec("CREATE TRIGGER cut AFTER INSERT ON learn_shelf BEGIN UPDATE learn_shelf SET json = json_set(json, '$.cards', json('[]')); END")
    expect(() => shelve(db, USED_NOW)).toThrow('Nothing was changed.')
    expect(all(db)).toEqual(before)
    expect(get(db, 'ru_voice_gate')).toBe('pass')
    expect(shelved(db)).toEqual([])
  })

  it('a restore that loses a row: rolled back, the shelf keeps it', () => {
    const db = used()
    shelve(db, USED_NOW)
    db.exec('CREATE TRIGGER lose AFTER INSERT ON ru_cards WHEN NEW.id = 2 BEGIN DELETE FROM ru_cards WHERE id = NEW.id; END')
    expect(() => restore(db, 'ru')).toThrow('Nothing was changed.')
    expect(all(db)[0]).toEqual([])
    expect(shelved(db)).toEqual(['ru'])
  })

  it('seeded, never started Russian cards are deleted, not shelved', () => {
    const db = used()
    expect(dropSeeded(db)).toBe(false) // with progress: left for the shelf
    db.exec('DELETE FROM ru_story_rejects; DELETE FROM ru_reviews; UPDATE ru_cards SET introduced_day = NULL')
    expect(dropSeeded(db)).toBe(true)
    expect(all(db)[0]).toEqual([])
  })
})
