import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { openDb } from '../src/db.js'
import { ruImport } from '../src/russian.js'
import { picSamples, SAMPLE_KEYS } from '../scripts/ru-pic-samples.js'
import { letterMeaning, RU_PIC_STYLE_LETTER, RU_PIC_STYLE_MEANING, type RuStory } from '../src/russianStories.js'

const deck = readFileSync('russian/deck.tsv', 'utf8').split('\n').map((l) => l.split('\t')).filter((r) => SAMPLE_KEYS.includes(r[0]))
const setup = () => {
  const db = openDb(':memory:')
  ruImport(db, deck.map(([key, kind, pos, en, ru, note, source]) => ({ key, kind, pos: Number(pos), en, ru, note: note || null, source })), 'plain', '2026-11-01T00:00:00Z')
  return db
}
const write = async (): Promise<RuStory> => ({ keyword: 'KW', word: '', story: 's', prompt: 'p', meaning: 'Two adults meet.' })

describe('picSamples', () => {
  it('draws the six chosen cards with the meaning styles and writes nothing to ru_cards', async () => {
    const db = setup(), dir = join(mkdtempSync(join(tmpdir(), 'ru-s-')), 'out'), prompts: string[] = []
    const before = JSON.stringify(db.prepare('SELECT * FROM ru_cards').all())
    const rows = await picSamples({ db, write, dir, draw: async (p, out) => { prompts.push(p); writeFileSync(out, 'img'); return 'ok' } })
    expect(rows.map((r) => r.key)).toEqual(['p:0009', 'p:0006', 'letter:в', 'letter:д', 'letter:н', 'letter:р'])
    expect(rows.every((r) => r.result === 'ok' && existsSync(r.path))).toBe(true)
    expect(prompts[0]).toBe(`${RU_PIC_STYLE_MEANING} Scene: Two adults meet.`)
    expect(prompts[2]).toBe(`${RU_PIC_STYLE_LETTER} Scene: ${letterMeaning('В в', 'a clear vodka bottle with a red foil cap and a small shot glass beside it')}`)
    expect(rows[2].keyword).toBe('V as in vodka')
    expect(JSON.parse(readFileSync(join(dir, 'samples.json'), 'utf8'))).toHaveLength(6)
    expect(JSON.stringify(db.prepare('SELECT * FROM ru_cards').all())).toBe(before)
  })
  it('stops drawing at the daily cap and reports it', async () => {
    const db = setup(), dir = mkdtempSync(join(tmpdir(), 'ru-s-')), draw = vi.fn(async () => 'cap' as const)
    const rows = await picSamples({ db, write, dir, draw })
    expect(draw).toHaveBeenCalledTimes(1); expect(rows.map((r) => r.result)).toEqual(Array(6).fill('cap'))
  })
  it('a phrase with no meaning_prompt is not drawn', async () => {
    const db = setup(), dir = mkdtempSync(join(tmpdir(), 'ru-s-')), draw = vi.fn(async () => 'failed' as const)
    const rows = await picSamples({ db, write: async () => null, dir, draw })
    expect(rows.slice(0, 2).map((r) => r.result)).toEqual(['no prompt', 'no prompt']); expect(draw).toHaveBeenCalledTimes(4)
  })
})
