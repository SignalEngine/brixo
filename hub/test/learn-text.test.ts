// Plan "Learn languages" choices 2, 3, 5, 6 and J, M: the language table, the text rules, the sound line and the keys.
import { afterEach, describe, expect, it } from 'vitest'
import { openDb } from '../src/db.js'
import { cardKey, currentLang, LANGS, setLang } from '../src/learnLang.js'
import { capsStress, normRu, ruImport, ruMatches, ruNext, ruWordCheck, ruWordKey, sayText, soundKey, soundsOf, stripStress, wordSounds } from '../src/russian.js'

afterEach(() => setLang('ru'))

const CODES = ['bg', 'hr', 'cs', 'da', 'nl', 'fi', 'fr', 'de', 'el', 'hi', 'hu', 'id', 'it', 'ko', 'nb', 'pl', 'pt-BR', 'pt-PT', 'ro', 'ru', 'sk', 'es-419', 'es-ES', 'sv', 'tr', 'uk', 'vi']
const row = (code: string) => LANGS.find((l) => l.code === code)!

describe('the language table', () => {
  it('has the 27 rows, their codes, letters and hello words', () => {
    expect(LANGS.map((l) => l.code)).toEqual(CODES)
    expect(LANGS.filter((l) => l.letters).map((l) => l.code)).toEqual(['bg', 'el', 'hi', 'ko', 'ru', 'uk'])
    expect(LANGS.filter((l) => l.azure === null).map((l) => l.code)).toEqual(['bg', 'hr', 'cs', 'el', 'hu', 'id', 'ro', 'sk', 'tr', 'uk'])
    expect(['nb', 'pt-PT', 'pt-BR', 'es-ES', 'es-419', 'de'].map((c) => row(c).stt)).toEqual(['no', 'pt-PT', 'pt-BR', 'es', 'es-419', 'de'])
    expect([row('nb').azure, row('es-419').azure, row('es-ES').azure]).toEqual(['nb-NO', 'es-MX', 'es-ES'])
    expect(row('el').hello).toEqual({ word: 'Γεια σας', sounds: 'YAH sahs' })
    expect(row('es-419').spoken).toBe('Spanish')
    for (const l of LANGS) expect(l.hello.word && l.hello.sounds && l.neg.length).toBeTruthy()
  })
  it('has a hello word written in the language own script', () => {
    for (const l of LANGS) expect(l.hello.word.replace(/[^\p{L}]/gu, ''), l.code).toMatch(new RegExp(`^(?:\\p{Script=${l.script}}\\p{M}*)+$`, 'u'))
  })
})

describe('text rules for other languages', () => {
  it('Spanish: accents, punctuation and a dropped negation', () => {
    setLang('es-419')
    expect(normRu('¿Cómo estás?')).toBe('como estas')
    expect(ruMatches('¿Cómo estás?', 'como estas')).toBe(true)
    expect(ruMatches('No quiero', 'quiero')).toBe(false)
    expect(ruMatches('Quiero', 'no quiero')).toBe(false)
    expect([stripStress('é'.normalize('NFD')), capsStress('Sí'), sayText('café', 'plain'), sayText('café', 'stress')]).toEqual(['é'.normalize('NFD'), 'Sí', 'café', 'café'])
  })
  it('French: apostrophes and hyphens are dropped', () => {
    setLang('fr')
    expect(normRu("J'ai un rendez-vous.")).toBe('jai un rendezvous')
    expect(ruMatches('Aujourd’hui', "aujourd'hui")).toBe(true)
    expect(ruMatches('peut-être', 'peut être')).toBe(true) // equal with all spaces removed
  })
  it('German: umlauts fold, negation counts', () => {
    setLang('de')
    expect(ruMatches('Schön, danke', 'schon danke')).toBe(true)
    expect(ruMatches('Ich habe keine Zeit', 'ich habe Zeit')).toBe(false)
  })
  it('Greek: the stress mark folds in matching and stays in word keys', () => {
    setLang('el')
    expect(normRu('Όχι, ευχαριστώ')).toBe('οχι ευχαριστω')
    expect(ruWordKey('Ευχαριστώ!')).toBe('ευχαριστώ')
    expect(ruMatches('Δεν ξέρω', 'ξέρω')).toBe(false)
    expect(soundKey('Γεια σας')).toBe('γειασασ')
  })
  it('Hindi: vowel signs are part of the word', () => {
    setLang('hi')
    expect(normRu('मैं नहीं जानता।')).toBe('मैं नहीं जानता')
    expect(ruWordKey('नहीं,')).toBe('नहीं')
    expect(ruMatches('मैं नहीं जानता', 'मैं जानता')).toBe(false)
    expect(ruWordCheck('पानी दीजिए।', [{ word: 'पानी', confidence: 0.9 }, { word: 'दीजिए', confidence: 0.9 }])).toEqual([{ text: 'पानी', state: 'ok' }, { text: 'दीजिए', state: 'ok' }])
  })
  it('Korean: syllables stay whole, spacing does not matter', () => {
    setLang('ko')
    expect(normRu('안녕하세요!')).toBe('안녕하세요')
    expect(ruMatches('감사 합니다', '감사합니다')).toBe(true)
    expect(ruMatches('안 가요', '가요')).toBe(false)
  })
  it('Turkish: I lowers to dotless ı, İ to i', () => {
    setLang('tr')
    expect(normRu('IŞIK İyi')).toBe('ısık iyi')
    expect(ruMatches('Hayır', 'hayır')).toBe(true)
  })
  it('Vietnamese: tone marks stay', () => {
    setLang('vi')
    expect(normRu('Xin chào, cảm ơn')).toBe('xin chào cảm ơn')
    expect(ruMatches('Không sao', 'sao')).toBe(false)
  })
  it('Russian is as before', () => {
    expect(normRu('Ещё не-ра\u0301з, OK!')).toBe('еще не раз')
    expect(ruWordKey('чёрный,')).toBe('черный')
    expect(capsStress('дела\u0301')).toBe('делА')
  })
})

describe('sound line and keys', () => {
  it('uses the stored sounds, else Russian spelling, else nothing', () => {
    expect(soundsOf({ ru: 'да' })).toBe('da')
    setLang('es-ES')
    expect(soundsOf({ ru: 'hola', sounds: 'OH-lah' })).toBe('OH-lah')
    expect(soundsOf({ ru: 'hola', sounds: null })).toBe('')
    expect([0, 1, 2].map((i) => wordSounds({ ru: 'x', sounds: 'KOH-moh es-TAHS' }, 'estás', i))).toEqual(['KOH-moh', 'es-TAHS', ''])
  })
  it('a card from the queue carries its stored sounds', () => {
    const db = openDb(':memory:')
    ruImport(db, [{ key: 'es-ES:p:0001', kind: 'phrase', pos: 1, en: 'Hello', ru: 'Hola', note: null, source: 't' }], 'plain', new Date().toISOString())
    setLang('es-ES')
    expect(ruNext(db, new Date().toISOString())!.card).not.toHaveProperty('sounds')
    db.prepare("UPDATE ru_cards SET sounds = 'OH-lah'").run()
    expect(ruNext(db, new Date().toISOString())!.card.sounds).toBe('OH-lah')
  })
  it('keys start with the code, except Russian', () => {
    expect(cardKey('p:0001')).toBe('p:0001')
    setLang('el')
    expect(cardKey('l:01')).toBe('el:l:01')
  })
  it('knows which language is on: the setting, else an existing learner, else none', () => {
    const db = openDb(':memory:')
    expect(currentLang(db)).toBeNull()
    ruImport(db, [{ key: 'p:1', kind: 'phrase', pos: 1, en: 'a', ru: 'да', note: null, source: 't' }], 'plain', new Date().toISOString())
    expect(currentLang(db)).toBeNull() // seeded but never started
    db.prepare("UPDATE ru_cards SET introduced_day = '2026-11-01'").run()
    const settings = () => db.prepare('SELECT * FROM settings').all()
    const before = settings()
    expect(currentLang(db)?.code).toBe('ru')
    expect(settings()).toEqual(before) // nothing is written for an existing learner
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('learn_language', 'fr')").run()
    expect(currentLang(db)?.code).toBe('fr')
  })
})
