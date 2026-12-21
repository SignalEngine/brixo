import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/db.js'
import { ruImport } from '../src/russian.js'
import { createMeaningWriter, createRuStories, letterMeaning, MEANING_PROMPT, STORY_PROMPT } from '../src/russianStories.js'
import { ruRedraw } from '../scripts/ru-redraw.js'

const NOW = '2026-11-29T12:00:00.000Z'
const MEANING = 'Two adult friends meet in a street and one asks how the other is.'
function box() {
  const db = openDb(':memory:')
  ruImport(db, [
    { key: 'p:1', kind: 'phrase', pos: 2, en: 'How are you?', ru: 'Как дела́?', note: null, source: 'hub' },
    { key: 'letter:ж', kind: 'letter', pos: 41, en: 'Ж ж', ru: 'жанр', note: 's in pleasure · ZH as the s in pleasure · жанр = genre', source: 'hub' },
    { key: 'p:2', kind: 'phrase', pos: 4, en: 'Not met.', ru: 'Нет.', note: null, source: 'hub' },
  ], 'plain', NOW)
  db.prepare("UPDATE ru_cards SET introduced_day = '2026-11-28' WHERE key != 'p:2'").run()
  db.prepare("UPDATE ru_cards SET mem_keyword = 'CACK', mem_story = 'old story', mem_prompt = 'OLD PICTURE PROMPT', mem_pic = id || '-1.jpg', mem_ver = 1 WHERE key = 'p:1'").run()
  const row = (key: string) => db.prepare('SELECT id, mem_keyword AS keyword, mem_story AS story, mem_prompt AS prompt, mem_meaning AS meaning, mem_pic AS pic, mem_ver AS ver FROM ru_cards WHERE key = ?').get(key) as any
  return { db, row }
}

describe('ru-redraw', () => {
  it('writes meanings, keeps keyword and story, clears pictures with a new version; a second run changes nothing', async () => {
    const b = box(), write = vi.fn(async () => MEANING)
    const r = await ruRedraw(b.db, write, NOW)
    expect(r.missing).toEqual([]); expect(r.cleared).toEqual([b.row('letter:ж').id, b.row('p:1').id]) // letters first
    expect(write).toHaveBeenCalledTimes(1) // a letter needs no writer
    expect(b.row('p:1')).toMatchObject({ keyword: 'CACK', story: 'old story', prompt: 'OLD PICTURE PROMPT', meaning: MEANING, pic: null, ver: 2 })
    expect(b.row('letter:ж')).toMatchObject({ keyword: 'ZH as the s in pleasure', meaning: letterMeaning('Ж ж', 'a beetle'), pic: null })
    expect(b.row('p:2').meaning).toBeNull()
    const again = await ruRedraw(b.db, write, NOW)
    expect(again.cleared).toEqual([]); expect(again.kept).toHaveLength(2); expect(write).toHaveBeenCalledTimes(1); expect(b.row('p:1').ver).toBe(2)
  })
  it('a card with a meaning but still an old story picture is not done: the picture is cleared, the meaning kept', async () => {
    const b = box(), write = vi.fn(async () => MEANING)
    b.db.prepare("UPDATE ru_cards SET mem_meaning = 'its own meaning', mem_pic_kind = NULL WHERE key = 'p:1'").run()
    const r = await ruRedraw(b.db, write, NOW)
    expect(r.cleared).toContain(b.row('p:1').id); expect(write).not.toHaveBeenCalled()
    expect(b.row('p:1')).toMatchObject({ meaning: 'its own meaning', pic: null, ver: 2 })
    b.db.prepare("UPDATE ru_cards SET mem_pic = 'new.jpg', mem_pic_kind = 'meaning' WHERE key = 'p:1'").run()
    expect((await ruRedraw(b.db, write, NOW)).kept).toContain(b.row('p:1').id) // a meaning picture is done
  })
  it('a letter whose keyword is not the current anchor line is redone, even with the right meaning', async () => {
    const b = box()
    await ruRedraw(b.db, async () => MEANING, NOW)
    b.db.prepare("UPDATE ru_cards SET mem_keyword = 'ZH as in beetle', mem_pic = 'x-1.jpg' WHERE key = 'letter:ж'").run()
    const ver = b.row('letter:ж').ver
    const r = await ruRedraw(b.db, async () => MEANING, NOW)
    expect(r.cleared).toEqual([b.row('letter:ж').id]); expect(b.row('letter:ж')).toMatchObject({ keyword: 'ZH as the s in pleasure', pic: null, ver: ver + 1 })
  })
  it('a letter with the old note stops the whole run before any change', async () => {
    const b = box()
    b.db.prepare("UPDATE ru_cards SET note = 's in pleasure · жук = beetle' WHERE key = 'letter:ж'").run()
    await expect(ruRedraw(b.db, async () => MEANING, NOW)).rejects.toThrow('run russian-deck.ts import first')
    expect(b.row('p:1')).toMatchObject({ meaning: null, ver: 1 }); expect(b.row('p:1').pic).not.toBeNull()
  })
  it('no usable meaning: the card is listed and left alone', async () => {
    const b = box()
    const r = await ruRedraw(b.db, async () => null, NOW)
    expect(r.missing.map((m) => m.en)).toEqual(['How are you?']); expect(b.row('p:1')).toMatchObject({ meaning: null, ver: 1 })
  })
  it('after the redraw the top-up draws letters first, from the meaning only, and old files stay', async () => {
    const b = box(), dir = mkdtempSync(join(tmpdir(), 'ru-redraw-'))
    const oldFile = join(dir, `${b.row('p:1').id}-1.jpg`); writeFileSync(oldFile, 'old')
    await ruRedraw(b.db, async () => MEANING, NOW)
    const prompts: string[] = []
    const stories = createRuStories({ db: b.db, dir, left: () => 99, write: async () => null, draw: async (p, out) => { prompts.push(p); writeFileSync(out, 'new'); return 'ok' } })
    await stories.topUp()
    expect(prompts).toHaveLength(2); expect(prompts[0]).toContain('Cyrillic capital Ж'); expect(prompts[1]).toContain(MEANING)
    expect(prompts.join()).not.toContain('OLD PICTURE PROMPT')
    expect(existsSync(oldFile)).toBe(true); expect(readFileSync(oldFile, 'utf8')).toBe('old')
  })
  it('the meaning writer returns only a usable meaning prompt, and shares its rule with the story writer', async () => {
    const answer = (m: string) => async () => JSON.stringify({ type: 'result', structured_output: { meaning_prompt: m } })
    expect(await createMeaningWriter(answer(MEANING))({ en: 'a', ru: 'б' })).toBe(MEANING)
    for (const bad of ['', 'short', 'x'.repeat(301), `${MEANING} Как`]) expect(await createMeaningWriter(answer(bad))({ en: 'a', ru: 'б' })).toBeNull()
    const rule = MEANING_PROMPT.split('\n\n')[1]
    expect(rule).toMatch(/^meaning_prompt: at most 300 characters.*light comic touch/); expect(STORY_PROMPT).toContain(rule)
  })
})
