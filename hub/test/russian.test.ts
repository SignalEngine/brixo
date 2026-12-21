import { describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { dbFileFor } from '../src/pairing.js'
import { buildDeck, buildWords, importBundled, importDeck, loadForms, loadLemmas, loadNouns, writeAtomic, pickSentences, topLemmas, validPhrases } from '../scripts/russian-deck.js'
import { decide, loadTraps, PERMS, scoreCode, type V } from '../scripts/russian-voice-gate.js'
import { openDb } from '../src/db.js'
import { seedBundledDeck } from '../src/russian.js'
import { capsStress, normRu, REVIEW_CAP, RuError, ruCards, ruImport, ruIntroduce, ruLater, ruNext, ruPractice, ruPracticePool, ruProgress, ruReview, ruTopUpSays, ruShownPic, ruStoryTargets, ruAddObject, loadNounMap, ruMatches, ruWordCheck, sayText, soundKey, stripStress, translit } from '../src/russian.js'

const CSV = 'bare\taccented\ttranslations_en\tsg_gen\nсобака\tсоба\'ка\tdog\tсоба\'ки\nзамок\tза\'мок\tcastle\tзамка\'\nзамок\tзамо\'к\tlock\t\n'

describe('sources', () => {
  it('loadForms maps a bare form to its accented forms', () => {
    const d = mkdtempSync(join(tmpdir(), 'ru-'))
    mkdirSync(join(d, 'src'))
    writeFileSync(join(d, 'src', 'nouns.csv'), CSV)
    const m = loadForms(join(d, 'src'))
    expect([...m.get('собака')!]).toEqual(['соба\u0301ка'])
    expect(m.get('замок')).toEqual(new Set(['за\u0301мок', 'замо\u0301к']))
    expect(m.get('собаки')).toEqual(new Set(['соба\u0301ки']))
    expect(loadNouns(join(d, 'src'))[0]).toEqual({ bare: 'собака', accented: 'соба\u0301ка', en: 'dog' })
  })
})

describe('text helpers', () => {
  it('strips and capitalises stress', () => {
    expect(stripStress('дела\u0301')).toBe('дела')
    expect(capsStress('Как дела\u0301?')).toBe('как делА?')
    expect(normRu('Ёлка, дела\u0301!')).toBe('елка дела')
    expect(sayText('дела\u0301', 'plain')).toBe('дела')
    expect(sayText('дела\u0301', 'acute')).toBe('дела\u0301')
  })
  it('translit', () => {
    expect(translit('Как дела\u0301?')).toBe('kak delA?')
    expect(translit('Е\u0301сли')).toBe('YEslee')
    expect(translit('моё')).toBe('moYO')
  })
  it('ruMatches', () => {
    expect(ruMatches('Как дела\u0301?', 'как дела')).toBe(true)
    expect(ruMatches('Спаси\u0301бо большо\u0301е', 'спасибо')).toBe(false)
    expect(ruMatches('Спаси\u0301бо', 'спасиба')).toBe(true)
    expect(ruMatches('Я хочу\u0301', 'я не хочу')).toBe(false)
    expect(ruMatches('Я не зна\u0301ю', 'я знаю')).toBe(false)
    expect(ruMatches('Я не зна\u0301ю', 'я не знаю')).toBe(true)
    expect(ruMatches('Как дела\u0301?', '')).toBe(false)
  })
})

describe('voice gate', () => {
  const traps = loadTraps()
  const code = (want: V[], skip = new Set<number>()) => 'RU1-' + traps.map((t) => PERMS[(t.n - 1) % 6].map((v) => (want.includes(v) && !skip.has(t.n) ? '1' : '0')).join('')).join('')
  it('the code round-trips through the permutation', () => {
    expect(scoreCode(code(['A']), traps)).toMatchObject({ A: 30, B: 0, C: 0 })
    expect(scoreCode(code(['B']), traps)).toMatchObject({ A: 0, B: 30, C: 0 })
    expect(scoreCode(code(['C']), traps)).toMatchObject({ A: 0, B: 0, C: 30 })
  })
  it('29 of 30 passes and 28 fails', () => {
    expect(decide(scoreCode(code(['A'], new Set([5])), traps))).toMatchObject({ pass: true, form: 'plain' })
    expect(decide(scoreCode(code(['A'], new Set([5, 6])), traps)).pass).toBe(false)
  })
  it('a tie picks plain; B wins only when higher', () => {
    expect(decide(scoreCode(code(['A', 'B']), traps))).toMatchObject({ pass: true, form: 'plain' })
    expect(decide({ A: 29, B: 30, C: 0 }).form).toBe('acute')
  })
  it('only C passing is a fail', () => { expect(decide(scoreCode(code(['C']), traps))).toMatchObject({ pass: false, onlyC: true }) })
  it('a bad code throws', () => { expect(() => scoreCode('RU1-101', traps)).toThrow() })
})

describe('queue and scheduler', () => {
  const T0 = Date.parse('2026-11-22T09:00:00Z')
  const at = (min: number) => new Date(T0 + min * 60_000).toISOString()
  const mk = (n: number, kind = 'phrase') => Array.from({ length: n }, (_, i) => ({ key: `k${i + 1}`, kind, pos: i + 1, en: `en${i + 1}`, ru: `ру${i + 1}`, note: null, source: 'test' }))
  const fresh = (n: number, kind = 'phrase') => { const db = openDb(':memory:'); ruImport(db, mk(n, kind), 'plain', at(0)); return db }
  const rows = (db: ReturnType<typeof openDb>) => db.prepare('SELECT * FROM ru_reviews ORDER BY id').all() as Record<string, unknown>[]

  it('a new card is intro, then two other cards, then its test', () => {
    const db = fresh(4)
    const a = ruNext(db, at(1))!
    expect(a).toMatchObject({ mode: 'intro', card: { en: 'en1' } })
    ruIntroduce(db, a.card.id, at(1))
    const b = ruNext(db, at(2))!; expect(b).toMatchObject({ mode: 'intro', card: { en: 'en2' } }); ruIntroduce(db, b.card.id, at(2))
    const c = ruNext(db, at(3))!; expect(c).toMatchObject({ mode: 'intro', card: { en: 'en3' } }); ruIntroduce(db, c.card.id, at(3))
    expect(ruNext(db, at(4))).toMatchObject({ mode: 'test', card: { en: 'en1' } })
  })
  it('Got it on a first test writes first = 1 and a later due date', () => {
    const db = fresh(1)
    const id = ruNext(db, at(1))!.card.id
    ruIntroduce(db, id, at(1))
    ruReview(db, { cardId: id, grade: 'good', surface: 'app' }, at(5))
    const r = rows(db)[0]
    expect(r).toMatchObject({ first: 1, retry: 0, grade: 'good', surface: 'app' })
    expect(String(r.due_after) > at(10)).toBe(true) // Good waits the 10 min step; Again would be due in 1 min
  })
  it('a card missed today: a first-try miss after 5 dots still clears it for today (Robin 11-27: Not bad came back 4 times)', () => {
    const db = fresh(1)
    const id = ruNext(db, at(1))!.card.id
    ruIntroduce(db, id, at(1))
    ruReview(db, { cardId: id, grade: 'again', surface: 'app' }, at(5))
    const due = (db.prepare('SELECT due_at FROM ru_cards WHERE id = ?').get(id) as { due_at: string }).due_at
    ruReview(db, { cardId: id, grade: 'again', surface: 'app' }, at(6))
    expect(ruNext(db, at(7))).toMatchObject({ card: { id } }) // no dots: still missed
    ruReview(db, { cardId: id, grade: 'again', surface: 'app', drilled: true }, at(8))
    expect(ruNext(db, at(9))).toBeNull()
    expect((db.prepare('SELECT due_at FROM ru_cards WHERE id = ?').get(id) as { due_at: string }).due_at).toBe(due) // schedule keeps the first mark
  })
  it('Missed then Got it the same day is practice only: retry = 1, schedule unchanged', () => {
    const db = fresh(1)
    const id = ruNext(db, at(1))!.card.id
    ruIntroduce(db, id, at(1))
    ruReview(db, { cardId: id, grade: 'again', surface: 'app' }, at(5))
    const due = (db.prepare('SELECT due_at FROM ru_cards WHERE id = ?').get(id) as { due_at: string }).due_at
    expect(ruNext(db, at(6))).toMatchObject({ mode: 'test', card: { id } }) // a missed card comes back today
    ruReview(db, { cardId: id, grade: 'good', surface: 'app' }, at(7))
    expect(rows(db)[1]).toMatchObject({ retry: 1, first: 0 })
    expect((db.prepare('SELECT due_at FROM ru_cards WHERE id = ?').get(id) as { due_at: string }).due_at).toBe(due)
    expect(ruNext(db, at(8))).toBeNull()
  })
  it('a stale card is 409 not due, an unknown card 404', () => {
    const db = fresh(2)
    expect(() => ruReview(db, { cardId: 1, grade: 'good', surface: 'bot' }, at(1))).toThrow(RuError)
    expect(() => ruReview(db, { cardId: 99, grade: 'good', surface: 'bot' }, at(1))).toThrow(/no such card/)
    ruIntroduce(db, 1, at(1))
    expect(() => ruIntroduce(db, 1, at(2))).toThrow(/not new/)
  })
  const overdue = (db: ReturnType<typeof openDb>, n: number) => {
    ruImport(db, mk(n), 'plain', at(0))
    db.prepare("UPDATE ru_cards SET fsrs = '{\"due\":\"2026-11-10T09:00:00.000Z\",\"stability\":3,\"difficulty\":5,\"elapsed_days\":0,\"scheduled_days\":3,\"reps\":2,\"lapses\":0,\"learning_steps\":0,\"state\":2,\"last_review\":\"2026-11-07T09:00:00.000Z\"}', due_at = '2026-11-10T09:00:00.000Z', introduced_day = '2026-11-07', touched_at = '2026-11-07T09:00:00.000Z'").run()
  }
  it('a missed week never shows more than 12', () => {
    const db = openDb(':memory:')
    overdue(db, 100)
    expect(ruProgress(db, at(1)).due).toBe(12)
    expect(ruProgress(db, at(1)).newLeft).toBe(0)
    const seen = new Set<number>()
    for (let i = 0; i < 200; i++) {
      const n = ruNext(db, at(2 + i))
      if (!n) break
      expect(n.mode).toBe('test')
      seen.add(n.card.id)
      expect(ruProgress(db, at(2 + i)).due).toBeLessThanOrEqual(REVIEW_CAP)
      ruReview(db, { cardId: n.card.id, grade: i % 7 === 0 ? 'again' : 'good', surface: 'app' }, at(2 + i))
    }
    expect(seen.size).toBe(REVIEW_CAP)
    expect(ruNext(db, at(300))).toBeNull()
  })
  it('the 4th new card of a day is not offered; an empty deck has 0 new', () => {
    const db = fresh(12)
    let n = 0
    for (let i = 0; i < 40; i++) { const x = ruNext(db, at(1 + i)); if (!x) break; if (x.mode === 'intro') { n++; ruIntroduce(db, x.card.id, at(1 + i)) } else ruReview(db, { cardId: x.card.id, grade: 'good', surface: 'app' }, at(1 + i)) }
    expect(n).toBe(3)
    expect(ruProgress(db, at(60)).newLeft).toBe(0)
    expect(ruProgress(openDb(':memory:'), at(1)).newLeft).toBe(0)
  })
  it('skipLetters never returns a letter', () => {
    const db = openDb(':memory:')
    ruImport(db, [{ key: 'letter:a', kind: 'letter', pos: 1, en: 'А а', ru: 'адрес', note: null, source: 'hub' }, ...mk(1).map((r) => ({ ...r, pos: 2 }))], 'plain', at(0))
    expect(ruNext(db, at(1))!.card.kind).toBe('letter')
    expect(ruNext(db, at(1), { skipLetters: true })!.card.kind).toBe('phrase')
  })
  it('a re-import keeps the schedule', () => {
    const db = fresh(1)
    ruIntroduce(db, 1, at(1)); ruReview(db, { cardId: 1, grade: 'good', surface: 'app' }, at(2))
    const before = db.prepare('SELECT fsrs, due_at FROM ru_cards WHERE id = 1').get()
    expect(ruImport(db, [{ ...mk(1)[0], en: 'changed' }], 'plain', at(3))).toEqual({ added: 0, updated: 1 })
    expect(db.prepare('SELECT fsrs, due_at FROM ru_cards WHERE id = 1').get()).toEqual(before)
    expect((db.prepare('SELECT en FROM ru_cards WHERE id = 1').get() as { en: string }).en).toBe('changed')
  })
  it('a card shown as New yesterday but never graded is offered again today', () => {
    const db = fresh(1)
    ruIntroduce(db, 1, '2026-11-21T10:00:00Z')
    expect(ruNext(db, at(1))).toMatchObject({ mode: 'test', card: { id: 1 } })
  })
  const sched = (db: ReturnType<typeof openDb>, id = 1) => db.prepare('SELECT fsrs, due_at, introduced_day, touched_at, suspended FROM ru_cards WHERE id = ?').get(id)
  const DAY = 1440
  it('too hard: a parked reviewed card leaves every queue for 14 days and its schedule is untouched', () => {
    const db = fresh(1)
    ruIntroduce(db, 1, at(1)); ruReview(db, { cardId: 1, grade: 'good', surface: 'app' }, at(2))
    expect(ruPracticePool(db, at(3)).map((c) => c.id)).toEqual([1]) // control: it is in practice before the park
    expect(ruNext(db, at(3 * DAY))).toMatchObject({ card: { id: 1 } }) // control: and due 3 days later
    const before = sched(db), log = rows(db)
    ruLater(db, 1, at(3))
    const until = new Date(Date.parse(at(3)) + 14 * 864e5).toISOString()
    expect(db.prepare('SELECT later_until AS u FROM ru_cards WHERE id = 1').get()).toEqual({ u: until })
    for (const t of [at(4), at(3 * DAY), at(14 * DAY)]) expect(ruNext(db, t)).toBeNull() // (a)
    expect(ruPracticePool(db, at(4))).toEqual([]) // (b)
    expect(() => ruReview(db, { cardId: 1, grade: 'good', surface: 'app' }, at(3 * DAY))).toThrow('not due')
    expect(sched(db)).toEqual(before); expect(rows(db)).toEqual(log) // (c)
    expect(ruNext(db, new Date(Date.parse(until) + 60_000).toISOString())).toMatchObject({ mode: 'test', card: { id: 1 } }) // (d)
    expect(() => ruLater(db, 99, at(3))).toThrow('no such card')
  })
  it('too hard: parking a card met today does not free a new-card slot (daily limit holds)', () => {
    const db = fresh(10)
    for (let id = 1; id <= 3; id++) ruIntroduce(db, id, at(id))
    expect(ruProgress(db, at(20)).newLeft).toBe(0) // control: 3 met today = limit reached
    ruLater(db, 1, at(21))
    expect(ruProgress(db, at(22)).newLeft).toBe(0)
  })
  it('too hard: undo on a reviewed due card makes it due at once, fsrs and due_at untouched', () => {
    const db = fresh(1)
    ruIntroduce(db, 1, at(1)); ruReview(db, { cardId: 1, grade: 'good', surface: 'app' }, at(2))
    const before = sched(db), log = rows(db)
    expect(before).toMatchObject({ fsrs: expect.any(String), due_at: expect.any(String) })
    ruLater(db, 1, at(3 * DAY))
    expect(ruNext(db, at(3 * DAY + 1))).toBeNull()
    ruLater(db, 1, at(3 * DAY + 2), true)
    expect(ruNext(db, at(3 * DAY + 3))).toMatchObject({ mode: 'test', card: { id: 1 } })
    expect(sched(db)).toEqual(before); expect(rows(db)).toEqual(log)
  })
  it('too hard: a parked introduced new card leaves the queue and is back after 14 days; undo brings it back at once, schedule untouched', () => {
    const db = fresh(1)
    ruIntroduce(db, 1, at(1))
    const before = sched(db)
    ruLater(db, 1, at(2))
    expect(ruNext(db, at(3))).toBeNull()
    expect(ruNext(db, at(14 * DAY + 3))).toMatchObject({ mode: 'test', card: { id: 1 } })
    ruLater(db, 1, at(4), true)
    expect(ruNext(db, at(5))).toMatchObject({ mode: 'test', card: { id: 1 } })
    expect(sched(db)).toEqual(before); expect(rows(db)).toEqual([])
  })
  it('too hard from the intro screen: the card is in the seen list with its date, and gone from it after undo', () => {
    const db = fresh(2)
    ruLater(db, 1, at(1))
    expect(ruNext(db, at(2))).toMatchObject({ mode: 'intro', card: { id: 2 } })
    expect(ruCards(db)).toEqual([{ id: 1, en: 'en1', ru: 'ру1', good: 0, total: 0, dueAt: null, laterUntil: new Date(Date.parse(at(1)) + 14 * 864e5).toISOString() }])
    ruLater(db, 1, at(3), true)
    expect(ruCards(db)).toEqual([])
    expect(ruNext(db, at(4))).toMatchObject({ mode: 'intro', card: { id: 1 } })
  })
  it('too hard in a practice round: parking a middle card and then the last one leaves only the others, then nothing', () => {
    const db = fresh(3)
    for (const id of [1, 2, 3]) { ruIntroduce(db, id, at(id)); ruReview(db, { cardId: id, grade: 'good', surface: 'app' }, at(id + 3)) }
    const pool = () => ruPracticePool(db, at(10)).map((c) => c.id)
    expect(pool()).toEqual([1, 2, 3])
    ruPractice(db, { cardId: 1, grade: 'good' }, at(8))
    ruLater(db, 2, at(9)); expect(pool()).toEqual([3])
    ruLater(db, 3, at(9)); expect(pool()).toEqual([])
  })
  it('streak, recall and the seen list on a fixture', () => {
    const db = fresh(3)
    const ins = db.prepare("INSERT INTO ru_reviews (card_id, at, day, grade, surface, first, retry) VALUES (1, ?, ?, ?, 'app', ?, 0)")
    ins.run('2026-11-20T10:00:00Z', '2026-11-20', 'good', 1); ins.run('2026-11-21T10:00:00Z', '2026-11-21', 'good', 0); ins.run('2026-11-21T11:00:00Z', '2026-11-21', 'again', 0)
    db.prepare("UPDATE ru_cards SET fsrs = '{}', due_at = '2026-12-01T00:00:00Z' WHERE id = 1").run()
    const p = ruProgress(db, at(1))
    expect(p.streak).toBe(2); expect(p.recall).toBe(50); expect(p.doneToday).toBe(0)
    expect(ruCards(db)).toEqual([{ id: 1, en: 'en1', ru: 'ру1', good: 2, total: 3, dueAt: '2026-12-01T00:00:00Z', laterUntil: null }])
  })
  it('an object: unknown noun is null; a known one is a card next in line for a test and does not use up a new-card slot', () => {
    const db = fresh(12)
    const nouns = new Map([['чашка', 'ча\u0301шка']])
    expect(ruAddObject(db, { en: 'a gizmo', ru: 'абракадабра' }, nouns, 'plain', at(1))).toBeNull()
    const c = ruAddObject(db, { en: 'a cup', ru: 'чашка' }, nouns, 'plain', at(1))!
    expect(c).toMatchObject({ en: 'a cup', ru: 'ча\u0301шка', say: 'чашка' })
    expect(ruAddObject(db, { en: 'a cup', ru: 'чашка' }, nouns, 'acute', at(2))).toEqual(c) // an existing key comes back unchanged
    // two other cards later, the object is tested
    ruIntroduce(db, 1, at(2)); ruIntroduce(db, 2, at(3))
    expect(ruNext(db, at(4))).toMatchObject({ mode: 'test', card: { id: c.id } })
    ruReview(db, { cardId: c.id, grade: 'good', surface: 'jarvis', heard: 'чашка' }, at(5))
    expect(ruProgress(db, at(6)).newLeft).toBe(1) // 3 minus the 2 new cards; the object took none
  })
  it('top-up lists the queue, then new cards, once each', () => {
    const db = fresh(40)
    const says = ruTopUpSays(db, at(1))
    expect(new Set(says).size).toBe(says.length)
    expect(says.length).toBe(16)
  })
})

describe('deck build and import', () => {
  const forms = new Map([['привет', new Set(['приве\u0301т'])], ['спасибо', new Set(['спаси\u0301бо'])], ['дома', new Set(['до\u0301ма', 'дома\u0301'])]])
  const letters = [['А а', 'a in father', 'адрес', 'address']]
  it('resolves by the map, by an override, drops an unknown word, and keeps order', () => {
    const b = buildDeck({
      letters: [['Д д', 'd', 'дом', 'house']],
      phrases: [{ en: 'Hi', ru: 'Привет!' }, { en: 'At home', ru: 'Я дома' }, { en: 'Odd', ru: 'Абракадабра' }],
      forms, overrides: [{ key: 'p:0002', word: 'дома', accented: 'до\u0301ма', by: 'brain' }],
    })
    expect(b.rows.map((r) => [r.key, r.ru, r.pos])).toEqual([['letter:д', 'дом', 1], ['p:0001', 'Приве\u0301т!', 2], ['p:0002', 'Я до\u0301ма', 4]])
    expect(b.dropped).toEqual([{ key: 'p:0003', ru: 'Абракадабра', why: 'абракадабра' }])
    expect(letters.length).toBe(1)
  })
  it('asks the model once for a two-candidate word and lists the pick', () => {
    const asked: string[] = []
    const b = buildDeck({ letters: [], phrases: [{ en: 'At home', ru: 'Я дома' }], forms, overrides: [], ask: (p) => { asked.push(p); return 'дома\u0301' } })
    expect(asked).toHaveLength(1)
    expect(b.rows[0].ru).toBe('Я дома\u0301')
    expect(b.modelPicks).toEqual([{ key: 'p:0001', word: 'дома', accented: 'дома\u0301', by: 'model' }])
    expect(buildDeck({ letters: [], phrases: [{ en: 'x', ru: 'Я дома' }], forms, overrides: [], ask: () => 'nonsense' }).rows).toHaveLength(0)
  })
  it('validPhrases keeps clean pairs only', () => {
    const seen = new Set<string>()
    expect(validPhrases('Hi\tПривет\nbad line\nTwo words\tОчень хорошо\nDigit\tЭто 5\nDup\tпривет!\nLong\tодин два три четыре пять шесть семь', seen)).toEqual([{ en: 'Hi', ru: 'Привет' }, { en: 'Two words', ru: 'Очень хорошо' }])
  })
  it('import refuses without the gate setting, then runs and keeps schedules', () => {
    const db = openDb(':memory:')
    const lines = [['k1', 'phrase', '1', 'Hi', 'Приве\u0301т', '', 'hub']]
    expect(() => importDeck(db, lines)).toThrow('voice gate not passed')
    db.prepare("INSERT INTO settings (key, value) VALUES ('ru_voice_gate', 'pass'), ('ru_say_form', 'plain')").run()
    expect(importDeck(db, lines)).toEqual({ added: 1, updated: 0 })
    expect((db.prepare('SELECT say FROM ru_cards').get() as { say: string }).say).toBe('Привет')
  })
})

describe('words', () => {
  const CSVN = 'bare\taccented\ttranslations_en\tsg_gen\nвода\tвода\'\twater\tводы\'\nдом\tдо\'м\thouse; home\tдо\'ма\nстол\tсто\'л\ttable\tстола\'\n'
  const dir = mkdtempSync(join(tmpdir(), 'ruw-'))
  writeFileSync(join(dir, 'nouns.csv'), CSVN)
  const forms = loadForms(dir)
  const { lemmaOf, info } = loadLemmas(dir)
  const lemmas = topLemmas('вода 50\nстола 40\nдом 30\nводы 10\n', lemmaOf, info, new Set())
  it('lemmas by summed frequency, with English; a phrase already in the deck is skipped', () => {
    expect(lemmas.map((l) => [l.lemma, l.en])).toEqual([['вода', 'water'], ['стол', 'table'], ['дом', 'house']])
    expect(topLemmas('вода 5\n', lemmaOf, info, new Set(['вода'])).length).toBe(0)
  })
  it('picks the shortest valid sentence, skips an ambiguous word, falls back to a word-only card', () => {
    const rus = new Map([[1, 'Дай мне воду.'], [2, 'Вода тут.'], [3, 'Мой дом большой.'], [4, 'Это стола дом.']])
    const eng = new Map([[11, 'Give me water.'], [12, 'Water is here.'], [13, 'My house is big.'], [14, 'x'.repeat(61)]])
    const links = new Map([[1, [11]], [2, [12]], [3, [13]], [4, [14]]])
    const forms2 = new Map(forms); forms2.set('вода', new Set(['вода\u0301'])); forms2.set('тут', new Set(['тут'])); forms2.set('дай', new Set(['дай'])); forms2.set('мне', new Set(['мне'])); forms2.set('мой', new Set(['мо\u0301й'])); forms2.set('большой', new Set(['большо\u0301й'])); forms2.set('это', new Set(['э\u0301то']))
    forms2.set('воду', new Set(['во\u0301ду', 'воду\u0301'])) // ambiguous: sentence 1 is skipped
    const sentences = pickSentences({ lemmas, lemmaOf, forms: forms2, rus, eng, links })
    expect(sentences.get('вода')).toEqual({ id: 2, en: 'Water is here.', ru: 'Вода\u0301 тут.' })
    expect(sentences.has('стол')).toBe(false) // its only sentence has no short English line
    const rows = buildWords({ lemmas, lemmaOf, forms: forms2, sentences })
    expect(rows.map((r) => [r.key, r.pos, r.source])).toEqual([['w:вода', 2001, 'tatoeba:2'], ['w:стол', 2002, 'openrussian'], ['w:дом', 2003, 'tatoeba:3']])
    expect(rows[1]).toMatchObject({ en: 'table', ru: 'сто\u0301л' })
  })
  it('a model line is kept only with a form of the lemma and every word stressed', () => {
    const forms2 = new Map(forms); forms2.set('пью', new Set(['пью\u0301'])); forms2.set('воду', new Set(['во\u0301ду']))
    const ask = () => 'вода\tI drink water\tЯ пью воду\nстол\tbad\tСовсем другое'
    const rows = buildWords({ lemmas: lemmas.slice(0, 2), lemmaOf: new Map([...lemmaOf, ['воду', 'вода']]), forms: forms2, sentences: new Map(), ask })
    expect(rows.find((r) => r.key === 'w:вода')).toMatchObject({ source: 'model', en: 'I drink water' })
    expect(rows.find((r) => r.key === 'w:стол')!.source).toBe('openrussian')
  })
})

describe('object game noun map', () => {
  it('a missing file is not cached, so nouns.tsv written later is read', () => {
    const d = mkdtempSync(join(tmpdir(), 'ru-nouns-'))
    const p = join(d, 'nouns.tsv')
    expect(loadNounMap(p).size).toBe(0)
    writeFileSync(p, 'чашка\tча\u0301шка\tcup\n')
    expect(loadNounMap(p).get('чашка')).toBe('ча\u0301шка')
  })
})

describe('the preferred noun file wins when it appears after the bundled one was read (fix round 3, item I)', () => {
  it('re-checks the preferred path while the cache came from the bundled file', async () => {
    const d = mkdtempSync(join(tmpdir(), 'ru-pref-'))
    const pref = join(d, 'data.tsv'), bundled = join(d, 'bundled.tsv')
    writeFileSync(bundled, 'чашка\tбундл\tcup\n')
    vi.resetModules()
    const { loadNounMap: load } = await import('../src/russian.js')
    expect(load(pref, bundled).get('чашка')).toBe('бундл')
    expect(load(pref, bundled).get('чашка')).toBe('бундл') // still bundled while the preferred file is absent
    writeFileSync(pref, 'чашка\tпреферед\tcup\n')
    expect(load(pref, bundled).get('чашка')).toBe('преферед')
    writeFileSync(pref, 'чашка\tдругой\tcup\n')
    expect(load(pref, bundled).get('чашка')).toBe('преферед') // once the preferred file is the source it is cached
  })
})

describe('the copy ships its noun list and deck in russian/ (fix round 2, item F)', () => {
  it('the default noun map falls back to russian/nouns.tsv', async () => {
    const keep = process.cwd(), d = mkdtempSync(join(tmpdir(), 'ru-ship-'))
    try {
      mkdirSync(join(d, 'russian'))
      writeFileSync(join(d, 'russian/nouns.tsv'), 'чашка\tча\u0301шка\tcup\n')
      process.chdir(d)
      vi.resetModules() // the noun map is cached once read
      expect((await import('../src/russian.js')).loadNounMap().get('чашка')).toBe('ча\u0301шка')
    } finally { process.chdir(keep) }
  })
  it('a new database gets the bundled deck once; a database with cards is left alone', () => {
    const db = openDb(':memory:'), lines = [['k1', 'phrase', '1', 'hello', 'привет', '', 'test'], ['k2', 'phrase', '2', 'thanks', 'спасибо', '', 'test']]
    expect(importBundled(db, lines)).toEqual({ added: 2 })
    expect(importBundled(db, [...lines, ['k3', 'phrase', '3', 'yes', 'да', '', 'test']])).toBeNull()
    expect((db.prepare('SELECT COUNT(*) AS n FROM ru_cards').get() as { n: number }).n).toBe(2)
  })
  it('a cut-short second row rolls the whole import back, and the repaired deck imports on retry', () => {
    const db = openDb(':memory:'), good = [['k1', 'phrase', '1', 'hello', 'привет', '', 'test'], ['k2', 'phrase', '2', 'thanks', 'спасибо', '', 'test']]
    const count = () => (db.prepare('SELECT COUNT(*) AS n FROM ru_cards').get() as { n: number }).n
    expect(() => importBundled(db, [good[0]!, ['k2', 'phrase', '2']])).toThrow(/cut short at row 2/)
    expect(count()).toBe(0)
    expect(() => importBundled(db, [])).toThrow(/no rows/)
    expect(importBundled(db, good)).toEqual({ added: 2 })
    // a failure inside the writer (duplicate key makes the count short) also leaves nothing behind
    const db2 = openDb(':memory:')
    expect(() => importBundled(db2, [good[0]!, good[0]!])).toThrow(/only 1 of 2/)
    expect((db2.prepare('SELECT COUNT(*) AS n FROM ru_cards').get() as { n: number }).n).toBe(0)
  })
  it('server startup seeds the bundled deck into the database the server opened: empty deck + file = cards; filled deck = no import; a bad row = zero cards and no throw', () => {
    const d = mkdtempSync(join(tmpdir(), 'ru-seed-')), file = join(d, 'deck.tsv')
    const row = (k: string) => [k, 'phrase', '1', 'hello', 'привет', '', 'x'].join('\t')
    writeFileSync(file, row('a') + '\n' + row('b') + '\n')
    const dbFile = join(d, 'server.db')
    const db = openDb(dbFile)
    const log: string[] = []
    seedBundledDeck(db, file, (l) => log.push(l))
    const count = (x: ReturnType<typeof openDb>) => (x.prepare('SELECT COUNT(*) AS n FROM ru_cards').get() as { n: number }).n
    expect(count(db)).toBe(2)
    expect(count(openDb(dbFile))).toBe(2) // a second connection to the server's file sees them
    writeFileSync(file, row('c') + '\n')
    seedBundledDeck(db, file, (l) => log.push(l))
    expect(count(db)).toBe(2) // already filled: nothing added
    const db2 = openDb(':memory:'), bad: string[] = []
    writeFileSync(file, row('a') + '\ncut\tshort\n')
    expect(() => seedBundledDeck(db2, file, (l) => bad.push(l))).not.toThrow()
    expect(count(db2)).toBe(0)
    expect(bad).toHaveLength(1)
    const db3 = openDb(':memory:'), none: string[] = []
    seedBundledDeck(db3, join(d, 'missing.tsv'), (l) => none.push(l))
    expect(count(db3)).toBe(0); expect(none).toHaveLength(1)
  })
  it('an empty HUB_DB counts as unset', () => {
    expect(dbFileFor({ HUB_DB: '' })).toBe(dbFileFor({}))
  })
  it('import-bundled refuses to run without --db', () => {
    const r = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/russian-deck.ts', 'import-bundled'], { encoding: 'utf8' })
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('usage: import-bundled --db <path>')
  })
})

describe('fix round 5 E: two writers never share a temp file or show a partial one', () => {
  it('writer 2 runs completely in the middle of writer 1: the reader sees nothing partial, and no temp file is left', () => {
    const d = mkdtempSync(join(tmpdir(), 'ru-two-')), dest = join(d, 'nouns.tsv')
    const seen: string[] = []
    const tmps = new Set<string>()
    writeAtomic(dest, (t1) => {
      tmps.add(t1)
      writeFileSync(t1, 'one\n') // writer 1 has written half
      writeAtomic(dest, (t2) => { tmps.add(t2); writeFileSync(t2, 'two\ntwo\n') }) // writer 2 starts, finishes and publishes
      seen.push(readFileSync(dest, 'utf8')) // the reader now sees writer 2's whole file, not writer 1's half
      writeFileSync(t1, 'one\none\n')
    })
    expect(tmps.size).toBe(2) // two different temp names
    expect(seen).toEqual(['two\ntwo\n'])
    expect(readFileSync(dest, 'utf8')).toBe('one\none\n')
    expect(readdirSync(d)).toEqual(['nouns.tsv'])
  })
  it('a failed write deletes its temp file and says one line', () => {
    const d = mkdtempSync(join(tmpdir(), 'ru-fail-')), dest = join(d, 'x.tsv')
    expect(() => writeAtomic(dest, (t) => { writeFileSync(t, 'half'); throw new Error('disk full') })).toThrow(/could not write .*disk full/)
    expect(readdirSync(d)).toEqual([])
  })
})

describe('a broken preferred noun file keeps the working list (fix round 4 F)', () => {
  it('a folder at the preferred path keeps the cached bundled map and logs one line', async () => {
    const d = mkdtempSync(join(tmpdir(), 'ru-broken-'))
    const pref = join(d, 'data.tsv'), bundled = join(d, 'bundled.tsv')
    writeFileSync(bundled, 'чашка\tбундл\tcup\n')
    vi.resetModules()
    const { loadNounMap: load } = await import('../src/russian.js')
    expect(load(pref, bundled).get('чашка')).toBe('бундл')
    mkdirSync(pref) // exists, but cannot be read as a file (EISDIR)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(load(pref, bundled).get('чашка')).toBe('бундл')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]![0])).toMatch(/^nouns: preferred file unreadable, keeping current list: /)
    warn.mockRestore()
  })
  it('the fetch command writes nouns.tsv through nouns.tsv.tmp and leaves no temp file', () => {
    const d = mkdtempSync(join(tmpdir(), 'ru-fetch-')), src = join(d, 'src')
    mkdirSync(src)
    writeFileSync(join(src, 'nouns.csv'), 'bare\taccented\ttranslations_en\nчашка\tча\'шка\tcup\n')
    expect(loadNouns(src)).toHaveLength(1)
    expect(readdirSync(d).sort()).toEqual(['nouns.tsv', 'src'])
    expect(readFileSync(join(d, 'nouns.tsv'), 'utf8')).toBe('чашка\tча\u0301шка\tcup\n')
  })
})

describe('story targets', () => {
  const T0 = Date.parse('2026-11-22T09:00:00Z')
  const at = (min: number) => new Date(T0 + min * 60_000).toISOString()
  const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `k${i + 1}`, kind: 'phrase', pos: i + 1, en: `en${i + 1}`, ru: `ру${i + 1}`, note: null, source: 'test' }))
  const rig = () => { const db = openDb(':memory:'); ruImport(db, mk(20), 'plain', at(0)); ruIntroduce(db, 1, at(1)); ruIntroduce(db, 2, at(2)); return db }
  const ids = (db: ReturnType<typeof openDb>) => ruStoryTargets(db).map((t) => t.id)
  it('next 8 new cards, then the met ones, then 8 more new', () => {
    expect(ids(rig())).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 1, 2, 11, 12, 13, 14, 15, 16, 17, 18])
  })
  it('a suspended card is absent, and so is the 17th new card', () => {
    const db = rig(); db.prepare('UPDATE ru_cards SET suspended = 1 WHERE id = 3').run()
    expect(ids(db)).not.toContain(3)
    expect(ids(db)).not.toContain(20)
  })
  it('a met card with a story and a picture is absent; one with a story and a meaning but no picture stays', () => {
    const db = rig()
    db.prepare("UPDATE ru_cards SET mem_story = 's', mem_pic = '1-1.jpg' WHERE id = 1").run()
    db.prepare("UPDATE ru_cards SET mem_story = 's', mem_meaning = 'm' WHERE id = 2").run()
    expect(ids(db)).not.toContain(1)
    expect(ids(db)).toContain(2)
  })
  it('a met card with a story but no meaning cannot be drawn, so it is not a target and never fills the met places', () => {
    const db = rig()
    db.prepare("UPDATE ru_cards SET mem_story = 's' WHERE id = 1").run()
    expect(ids(db)).not.toContain(1); expect(ids(db)).toContain(2) // 2 has no story yet: still a target
  })
  it('letter cards are targets again, met and new (shape pictures, Robin 2026-11-29)', () => {
    const db = rig(); db.prepare("UPDATE ru_cards SET kind = 'letter' WHERE id IN (2, 3)").run()
    expect(ids(db)).toContain(2); expect(ids(db)).toContain(3); expect(ids(db)).toContain(4)
  })
})

describe('ruShownPic', () => {
  it('only a checked meaning picture is shown: old story pictures never show again', () => {
    const db = openDb(':memory:')
    ruImport(db, [{ key: 'a', kind: 'phrase', pos: 1, en: 'a', ru: 'а', note: null, source: 't' }], 'plain', '2026-11-01T00:00:00Z')
    const set = (kind: string | null, ok: number | null) => { db.prepare("UPDATE ru_cards SET mem_pic = '1-1.jpg', mem_pic_kind = ?, mem_pic_ok = ? WHERE id = 1").run(kind, ok); return ruShownPic(db, 1) }
    expect(set(null, null)).toBeNull()
    expect(set(null, 1)).toBeNull()
    expect(set('meaning', null)).toBeNull()
    expect(set('meaning', 0)).toBeNull()
    expect(set('meaning', 1)).toBe('1-1.jpg')
    expect(ruShownPic(db, 99)).toBeNull()
  })
})

describe('ruWordCheck', () => {
  const w = (word: string, confidence: number) => ({ word, confidence })
  it('a word that sounds right but is spelled another way is close, a pass (spoken clips)', () => {
    expect(ruWordCheck('Как дела́?', [w('как', 0.91), w('тело', 0.84)])).toEqual([{ text: 'Как', state: 'ok' }, { text: 'дела́', state: 'close' }])
    expect(ruWordCheck('Как дела́?', [w('как', 0.64), w('диля', 0.5)])).toEqual([{ text: 'Как', state: 'ok' }, { text: 'дела́', state: 'close' }])
    expect(ruWordCheck('До́брый день!', [w('дублатен', 0.7)]).map((x) => x.state)).toEqual(['close', 'close']) // said right
    expect(ruWordCheck('До́брое у́тро!', [w('дубле', 0.8), w('утра', 0.8)]).every((x) => x.state !== 'miss')).toBe(true)
  })
  it('a different phrase or a wrong word is still a miss', () => {
    expect(ruWordCheck('До́брый день!', [w('доброе', 0.9), w('утро', 0.9)]).some((x) => x.state === 'miss')).toBe(true)
    expect(ruWordCheck('Как дела́?', [w('спасибо', 0.9)]).every((x) => x.state === 'miss')).toBe(true)
    expect(ruWordCheck('Как дела́?', [w('как', 0.9), w('дом', 0.9)]).map((x) => x.state)).toEqual(['ok', 'miss'])
    expect(ruWordCheck('Спаси́бо', [w('пожалуйста', 0.9)])[0].state).toBe('miss')
    expect(soundKey('добрый день')).toBe(soundKey('дублатен'))
  })
  it('both words green; low confidence is close; from slices the end', () => {
    expect(ruWordCheck('Доброе утро', [w('доброе', 0.99), w('утро', 0.88)]).map((x) => x.state)).toEqual(['ok', 'ok'])
    expect(ruWordCheck('Здравствуйте', [w('здравствуйте', 0.47)])).toEqual([{ text: 'Здравствуйте', state: 'close' }])
    expect(ruWordCheck('Как дела́?', [w('дела', 0.9)], 1)).toEqual([{ text: 'дела́', state: 'ok' }])
  })
  it('uses each heard word once and allows one edit in long words', () => {
    expect(ruWordCheck('да да', [w('да', 0.9)]).map((x) => x.state)).toEqual(['ok', 'miss'])
    expect(ruWordCheck('здравствуйте', [w('здравствуите', 0.9)])[0].state).toBe('ok')
    expect(ruWordCheck('Как дела́?', [])).toEqual([{ text: 'Как', state: 'miss' }, { text: 'дела́', state: 'miss' }])
  })
  it("an added negation fails every word (review P2)", () => {
    expect(ruWordCheck("Я хочу чай", [w("я", 0.9), w("не", 0.9), w("хочу", 0.9), w("чай", 0.9)]).every((x) => x.state === "miss")).toBe(true)
    expect(ruWordCheck("Я не хочу", [w("я", 0.9), w("не", 0.9), w("хочу", 0.9)]).every((x) => x.state === "ok")).toBe(true)
  })
  it("a build-up step matches only its own words (review P2)", () => {
    expect(ruWordCheck("да да", [w("да", 0.9)], 1)).toEqual([{ text: "да", state: "ok" }])
  })
})

describe('practice pool', () => {
  const T0 = Date.parse('2026-11-22T09:00:00Z')
  const at = (min: number) => new Date(T0 + min * 60_000).toISOString()
  const NOW = at(180) // 12:00 London
  const rig = (n: number) => { const db = openDb(':memory:'); ruImport(db, Array.from({ length: n }, (_, i) => ({ key: 'k' + (i + 1), kind: 'phrase', pos: i + 1, en: 'en' + (i + 1), ru: 'ру' + (i + 1), note: null, source: 'test' })), 'plain', at(0)); return db }
  const FSRS = '{"due":"2026-11-30T09:00:00.000Z","stability":3,"difficulty":5,"elapsed_days":0,"scheduled_days":3,"reps":2,"lapses":0,"learning_steps":0,"state":2,"last_review":"2026-11-20T09:00:00.000Z"}'
  // A reviewed card: fsrs set, due later, introduced on `intro`.
  const mark = (db: ReturnType<typeof openDb>, id: number, o: { intro?: string; due?: string; touched?: string; kind?: string; suspended?: number; fsrs?: string | null } = {}) =>
    db.prepare('UPDATE ru_cards SET fsrs = ?, due_at = ?, introduced_day = ?, touched_at = ?, kind = ?, suspended = ? WHERE id = ?')
      .run(o.fsrs === undefined ? FSRS : o.fsrs, o.due ?? '2026-11-30T09:00:00.000Z', o.intro ?? '2026-11-20', o.touched ?? '2026-11-20T09:00:00.000Z', o.kind ?? 'phrase', o.suspended ?? 0, id)
  const ids = (db: ReturnType<typeof openDb>, limit = 5) => ruPracticePool(db, NOW, limit).map((c) => c.id)
  const review = (db: ReturnType<typeof openDb>, id: number, grade: string, retry: number, day: string, when: string) =>
    db.prepare("INSERT INTO ru_reviews (card_id, at, day, grade, surface, first, retry, due_before, due_after) VALUES (?, ?, ?, ?, 'app', 0, ?, NULL, NULL)").run(id, when, day, grade, retry)

  it('cards met today with the real scheduler reach the pool (review P2)', () => {
    const db = rig(4)
    for (const id of [1, 2, 3]) ruIntroduce(db, id, at(60))
    for (const id of [1, 2, 3]) ruReview(db, { cardId: id, grade: id === 3 ? 'again' : 'good', surface: 'app' }, at(70))
    // 1 and 2: Got it, due again in minutes but R skips cards met today. 3: Missed, still in P, so not practice.
    expect(ids(db).sort()).toEqual([1, 2])
  })
  it('a card from this week that is not due qualifies', () => {
    const db = rig(2); mark(db, 1); expect(ids(db)).toEqual([1])
  })
  it('each exclusion has its own case', () => {
    const cases: [string, (db: ReturnType<typeof openDb>) => void][] = [
      ['suspended', (db) => mark(db, 1, { suspended: 1 })],
      ['a letter', (db) => mark(db, 1, { kind: 'letter' })],
      ['never reviewed (no fsrs)', (db) => mark(db, 1, { fsrs: null })],
      ['introduced 7 days ago', (db) => mark(db, 1, { intro: '2026-11-15' })],
      ['never introduced', (db) => db.prepare('UPDATE ru_cards SET introduced_day = NULL WHERE id = 1').run()],
      ['due now (in R)', (db) => mark(db, 1, { due: '2026-11-22T10:00:00.000Z' })],
      ['due later today', (db) => mark(db, 1, { due: '2026-11-22T20:00:00.000Z' })],
      ['missed today (in P)', (db) => { mark(db, 1); review(db, 1, 'again', 0, '2026-11-22', at(120)) }],
      ['practised 10 min ago', (db) => { mark(db, 1); review(db, 1, 'good', 1, '2026-11-22', at(170)) }],
    ]
    for (const [name, setup] of cases) { const db = rig(1); mark(db, 1); setup(db); expect(ids(db), name).toEqual([]) }
  })
  it('introduced 6 days ago still counts; today counts', () => {
    const db = rig(2); mark(db, 1, { intro: '2026-11-16' }); mark(db, 2, { intro: '2026-11-22' }); expect(ids(db).sort()).toEqual([1, 2])
  })
  it('the 20-minute rule ends after 20 minutes', () => {
    const db = rig(1); mark(db, 1); review(db, 1, 'good', 1, '2026-11-22', at(158)); expect(ids(db)).toEqual([1])
  })
  it('order: introduced today, then missed this week, then oldest touched', () => {
    const db = rig(4)
    mark(db, 1, { touched: '2026-11-21T09:00:00.000Z' })
    mark(db, 2, { touched: '2026-11-19T09:00:00.000Z' })
    mark(db, 3, { intro: '2026-11-22', touched: '2026-11-22T08:00:00.000Z' })
    mark(db, 4, { touched: '2026-11-21T12:00:00.000Z' }); review(db, 4, 'again', 0, '2026-11-21', '2026-11-21T12:00:00.000Z')
    expect(ids(db)).toEqual([3, 4, 2, 1])
    expect(ids(db, 2)).toEqual([3, 4])
  })
  it('practice writes only retry=1 and leaves card bytes and a due card in the queue', () => {
    const db = rig(2)
    mark(db, 1)
    mark(db, 2, { due: at(120) })
    const cardsHash = () => createHash('md5').update(JSON.stringify(db.prepare('SELECT * FROM ru_cards ORDER BY id').all())).digest('hex')
    const before = cardsHash()
    expect(ruNext(db, NOW)?.card.id).toBe(2)
    ruPractice(db, { cardId: 1, grade: 'again', heard: 'ру' }, NOW)
    expect(cardsHash()).toBe(before)
    expect(ruNext(db, NOW)?.card.id).toBe(2)
    expect(db.prepare('SELECT grade, surface, first, retry, heard, due_before, due_after, log FROM ru_reviews').all()).toEqual([
      { grade: 'again', surface: 'app', first: 0, retry: 1, heard: 'ру', due_before: '2026-11-30T09:00:00.000Z', due_after: '2026-11-30T09:00:00.000Z', log: null },
    ])
    expect(() => ruPractice(db, { cardId: 2, grade: 'good' }, NOW)).toThrowError(new RuError(409, 'not in practice'))
    expect(() => ruPractice(db, { cardId: 99, grade: 'good' }, NOW)).toThrowError(new RuError(404, 'no such card'))
  })
  it('a practice retry cannot hide a due card when the due time arrives', () => {
    const db = rig(1)
    mark(db, 1, { due: at(24 * 60) })
    ruPractice(db, { cardId: 1, grade: 'again' }, NOW)
    expect(ruNext(db, at(24 * 60 + 1))?.card.id).toBe(1)
  })
})

describe('new-card order (Robin 11-27: alphabet first)', () => {
  it('every letter comes before any phrase or word, then deck position', async () => {
    const { newOrder, ruNext, ruImport } = await import('../src/russian.js')
    const c = (kind: string, pos: number, id: number) => ({ kind, pos, id })
    expect([c('phrase', 1, 1), c('letter', 50, 2), c('word', 0, 3), c('letter', 10, 4)].sort(newOrder).map((x) => x.id)).toEqual([4, 2, 3, 1])
    const db = openDb(':memory:')
    ruImport(db, [{ key: 'p', kind: 'phrase', pos: 1, en: 'Hi', ru: 'Приве́т', note: null, source: 't' }, { key: 'l', kind: 'letter', pos: 9, en: 'А а', ru: 'а́дрес', note: null, source: 't' }], 'plain', new Date().toISOString())
    expect(ruNext(db, new Date().toISOString())?.card.kind).toBe('letter')
  })
})

describe('review round 5 F6: --db takes a path, never another option', () => {
  it('dbArg', async () => {
    const { dbArg } = await import('../scripts/russian-deck.js')
    expect(dbArg(1, ['x', '--db', 'data/a.db'])).toBe('data/a.db')
    expect(dbArg(1, ['x', '--db', '--no-say'])).toBeUndefined()
    expect(dbArg(1, ['x', '--db'])).toBeUndefined()
    expect(dbArg(-1, ['x'])).toBeUndefined()
  })
})
