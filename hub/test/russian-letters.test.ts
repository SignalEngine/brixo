import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildDeck, deckLine } from '../scripts/russian-deck.js'
import { letterCard } from '../src/russianStories.js'

const tsv = (p: string) => readFileSync(p, 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t'))
const deck = tsv('russian/deck.tsv').filter((r) => r[1] === 'letter')

describe('the letter deck', () => {
  it('33 letters, new ones come in the planned groups; keys unchanged', () => {
    const byPos = [...deck].sort((a, b) => Number(a[2]) - Number(b[2]))
    expect(byPos.map((r) => r[3].split(' ')[0]).join('')).toBe('АКМОТ' + 'ВНРСУХЕ' + 'ГДЛПФЗИБ' + 'ЖШЩЧЦЙЫЭЮЯЁ' + 'ЪЬ')
    expect(new Set(deck.map((r) => r[0]))).toEqual(new Set([...'абвгдеёжзийклмнопрстуфхцчшщъыьэюя'].map((c) => 'letter:' + c)))
    expect(byPos.map((r) => Number(r[2]))).toEqual(Array.from({ length: 33 }, (_, i) => 2 * i + 1))
  })
  it('every letter has a three-part note, an anchor line and a picture subject', () => {
    for (const r of deck) {
      const parts = r[5].split(' · ')
      expect(parts).toHaveLength(3); expect(parts[2]).toContain(' = ')
      expect(letterCard(r[3], r[5])?.keyword).toBe(parts[1])
    }
    const v = deck.find((r) => r[0] === 'letter:в')!
    expect([v[4], v[5]]).toEqual(['во́дка', 'looks like B, but says v · V as in vodka · водка = vodka'])
  })
  it('build from letters.tsv gives the same letter lines, stress marks included', () => {
    const b = buildDeck({ letters: tsv('russian/letters.tsv'), phrases: [], forms: new Map(), overrides: [] })
    expect(b.letterGaps).toEqual([])
    expect(b.rows.map(deckLine)).toEqual([...deck].sort((a, b) => Number(a[2]) - Number(b[2])).map((r) => r.join('\t')))
  })
})
