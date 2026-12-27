// "Learn languages": the alphabets (plan P1), the spelling folds (plan R1) and the matcher (plan S1).
import { afterEach, describe, expect, it } from 'vitest'
import { ALPHABETS, LANGS, inScript, langByCode, setLang } from '../src/learnLang.js'
import { openDb } from '../src/db.js'
import { normRu, ruMatches, ruStoryTargets, ruWordCheck } from '../src/russian.js'

afterEach(() => setLang('ru'))

describe('alphabets', () => {
  it('counts, no doubles, every sign in its script, and letters means an alphabet', () => {
    expect(Object.fromEntries(Object.entries(ALPHABETS).map(([c, a]) => [c, a.split(' ').length]))).toEqual({ bg: 30, el: 24, uk: 33, hi: 42, ko: 24 })
    for (const [code, a] of Object.entries(ALPHABETS)) {
      const signs = a.split(' ').flatMap((e) => [...e])
      expect(new Set(signs).size, code).toBe(signs.length)
      expect(inScript(a, langByCode(code)!), code).toBe(true)
    }
    for (const L of LANGS.filter((l) => l.code !== 'ru')) expect(L.letters, L.code).toBe(L.code in ALPHABETS)
  })
})

describe('two spellings of one sound', () => {
  const same: [string, string, string][] = [
    ['hi', 'मैं ठीक हूँ', 'मैं ठीक हूं'], ['el', 'Πώς είσαι;', 'πως είσαι'], ['de', 'Straße', 'strasse'], ['uk', 'п’ять', 'пʼять'], ['uk', "м'ясо", 'мʼясо'],
  ]
  it.each(same)('%s: %s = %s', (code, a, b) => { setLang(code); expect(normRu(a)).toBe(normRu(b)) })
  const other: [string, string, string][] = [['uk', 'й', 'и'], ['el', 'δεν ξέρω', 'ξέρω']]
  it.each(other)('%s: %s is not %s', (code, a, b) => { setLang(code); expect(normRu(a)).not.toBe(normRu(b)) })
})

describe('opposites are never a match', () => {
  const never: [string, string, string][] = [
    ['de', 'einem', 'keinem'], ['nl', 'iemand', 'niemand'], ['cs', 'někdy', 'nikdy'], ['cs', 'vím', 'nevím'], ['sk', 'niekto', 'nikto'], ['hr', 'nekad', 'nikad'],
    ['bg', 'някога', 'никога'], ['ko', '재미있어요', '재미없어요'], ['tr', 'biliyorum', 'bilmiyorum'], ['vi', 'Đúng rồi', 'Đừng rồi'], ['id', 'Saya makan', 'Saya belum makan'], ['ro', 'Eu am timp', 'Eu n-am timp'],
    ['cs', 'to já dobře vím dnes', 'to já dobře nevím dnes'], // a long phrase: every word, not 80 %
  ]
  it.each(never)('%s: %s / %s', (code, a, b) => { setLang(code); expect([ruMatches(a, b), ruMatches(b, a)]).toEqual([false, false]) })
  const always: [string, string, string][] = [
    ['es-ES', 'encantado', 'encantada'], ['it', 'sono stanco', 'sono stanca'], ['fr', 'Je ne sais pas', 'Je sais pas'], ['hi', 'नहीं', 'नही'],
  ]
  it.each(always)('%s: %s = %s', (code, a, b) => { setLang(code); expect([ruMatches(a, b), ruMatches(b, a)]).toEqual([true, true]) })
  const said = (heard: string) => heard.split(' ').map((word) => ({ word, confidence: 1 }))
  const passes = (card: string, heard: string) => ruWordCheck(card, said(heard)).every((w) => w.state !== 'miss')
  it.each(never)('%s on the mic card: %s / %s', (code, a, b) => { setLang(code); expect([passes(a, b), passes(b, a)]).toEqual([false, false]) })
  it('Korean: other word breaks pass on the mic card', () => {
    setLang('ko')
    expect(passes('감사합니다', '감사 합니다')).toBe(true)
  })
  it('French "ne" left out is no miss on the mic card', () => {
    setLang('fr')
    expect(ruWordCheck('Je ne sais pas', ['je', 'sais', 'pas'].map((word) => ({ word, confidence: 1 }))).map((w) => w.state)).toEqual(['ok', 'ok', 'ok', 'ok'])
  })
})

describe('letter pictures are Russian only', () => {
  it.each([['el', 0], ['ru', 1]])('%s', (code, n) => {
    setLang(code as string)
    const db = openDb(':memory:')
    db.prepare("INSERT INTO ru_cards (kind, key, pos, en, ru, say, source, at) VALUES ('letter', 'k', 1, 'Α α', 'άλφα', 'άλφα', 'ai', '2026-12-27')").run()
    expect(ruStoryTargets(db)).toHaveLength(n as number)
  })
})

describe('U7 French "n\'" may be left out, as "ne" may', () => {
  const marks = (card: string, heard: string) => ruWordCheck(card, heard.split(' ').map((word) => ({ word, confidence: 1 })))
  const passes = (card: string, heard: string) => marks(card, heard).every((w) => w.state !== 'miss')
  it.each(["Je n'ai pas faim", 'Je n’ai pas faim'])('%s', (card) => {
    setLang('fr')
    for (const heard of ["J'ai pas faim", "Je n'ai pas faim"]) expect([ruMatches(card, heard), passes(card, heard)]).toEqual([true, true])
    for (const heard of ["Je n'ai faim", "J'ai faim"]) expect([ruMatches(card, heard), passes(card, heard)]).toEqual([false, false])
    expect(marks(card, "J'ai pas faim").map((w) => w.state)).toEqual(['ok', 'ok', 'ok', 'ok'])
  })
  it('other n words are untouched, in French and elsewhere', () => {
    setLang('fr')
    expect([ruMatches("Il n'a rien", 'Il a rien'), ruMatches('Non merci', 'Non merci'), ruMatches('Non merci', 'on merci'), ruMatches('Nous avons faim', 'ous avons faim')]).toEqual([true, true, false, false])
    setLang('ru')
    expect(ruMatches('я не знаю', 'я не знаю')).toBe(true)
  })
})
