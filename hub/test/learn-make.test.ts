// "Learn languages": the lesson maker, with a fake claude runner. No real AI call.
import { afterEach, describe, expect, it } from 'vitest'
import type { DatabaseSync as DB } from 'node:sqlite'
import { openDb } from '../src/db.js'
import { ALPHABETS, setLang } from '../src/learnLang.js'
import { createLearnMaker, learnState } from '../src/learnMake.js'
import { newOrder } from '../src/russian.js'
import { whyFailed } from '../src/russianStories.js'

afterEach(() => setLang('ru'))

type Row = { en: string; text: string; sounds: string; topic?: string }
type LetterRow = { letter: string; sound: string; anchor: string; word: string; sounds: string; meaning: string }
type In = {
  job: 'phrases' | 'words' | 'check' | 'chats' | 'letters' | 'ask'; count?: number; letters?: string[]
  cards?: { n?: number; key?: string; text?: string; letter?: string; word?: string }[]
  topics?: { topic: string; count: number }[]; not?: { en: string; text: string }[]; again?: string[]
}
const envelope = (structured: unknown) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, structured_output: structured })
const WORD = ['uno', 'dos', 'tres', 'sol', 'mar', 'pan', 'luz', 'flor', 'gato', 'casa']
let serial = 0
const good = (): Row => { const i = serial++; return { en: `thing ${i}`, text: `hola ${WORD[i % 10]} ${WORD[Math.floor(i / 10) % 10]} ${WORD[Math.floor(i / 100) % 10]}`, sounds: 'OH-lah a b c' } }

/** The sign itself from the shown form "Σ σ ς", and a made-up word that has it. */
const letterRow = (shown: string): LetterRow => {
  const sign = shown.replace(/ /g, '')
  return { letter: sign, sound: 'a in father', anchor: 'A as in car', word: sign.slice(-1).repeat(2), sounds: 'OH-lah', meaning: `word ${sign}` }
}
/** A fake claude: writes `rows(count)` over the asked topics, one row per asked letter, the second reader says ok, chats use the first keys. */
function fake(o: { rows?: (n: number) => Row[]; letters?: (l: string[]) => LetterRow[]; verdict?: (c: NonNullable<In['cards']>[number]) => string | null; fail?: (i: In) => Error | string | Promise<string> | undefined } = {}) {
  const seen: In[] = []
  const run = async (args: string[], prompt: string) => {
    const input = JSON.parse(prompt) as In
    seen.push(input)
    expect(args).toContain('--json-schema')
    const f = o.fail?.(input)
    if (f instanceof Error) throw f
    if (f) return f
    if (input.job === 'check') return envelope({ rows: input.cards!.flatMap((c) => { const v = o.verdict ? o.verdict(c) : 'ok'; return v ? [{ n: c.n, verdict: v, why: '' }] : [] }) })
    if (input.job === 'letters') return envelope({ rows: (o.letters ?? ((l: string[]) => l.map(letterRow)))(input.letters!) })
    if (input.job === 'chats') return envelope({ chats: [0, 1, 2].map((i) => ({ name: `chat ${i}`, lines: [{ who: 'them', key: input.cards![i].key }, { who: 'you', key: input.cards![i + 1].key }] })) })
    const topics = (input.topics ?? []).flatMap((t) => Array<string>(t.count).fill(t.topic))
    return envelope({ rows: (o.rows ?? ((n: number) => Array.from({ length: n }, good)))(input.count!).map((r, i) => ({ topic: topics[i % topics.length], ...r })) })
  }
  return { run, seen }
}
/** The error runSubscription rejects with: `why` comes from the real whyFailed. */
const exit = (result: string, extra: object = {}) => Object.assign(new Error('exit 1'), { why: whyFailed(JSON.stringify({ type: 'result', is_error: true, result, ...extra })) })

const set = (db: DB, key: string, value: unknown) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, typeof value === 'string' ? value : JSON.stringify(value))
const get = (db: DB, key: string) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value
const count = (db: DB) => (db.prepare('SELECT COUNT(*) AS n FROM ru_cards').get() as { n: number }).n

function hub(o: Parameters<typeof fake>[0] = {}, ask: object = { level: 'none', reasons: ['chat'], letters: false, note: '' }, db = openDb(':memory:'), voice?: () => Promise<void>) {
  set(db, 'learn_language', 'es-ES'); set(db, 'learn_ask', ask); setLang('es-ES')
  const f = fake(o)
  const events: string[] = []
  let now = '2026-12-27T10:00:00.000Z'
  const maker = createLearnMaker({ db, run: f.run, nowIso: () => now, voice: voice ?? (async () => { events.push(`voice ${count(db)}`) }), signedOut: () => events.push('signed out') })
  return { db, maker, events, seen: f.seen, at: (iso: string) => { now = iso } }
}

describe('first batch', () => {
  it('good batch: 10 phrases, voice test, 20 more, chats, ready', async () => {
    const h = hub()
    await h.maker.start()
    expect(learnState(h.db)).toEqual({ state: 'ready', step: 'chats', made: 30, why: null })
    expect(h.events).toEqual(['voice 10'])
    expect(h.seen.map((s) => `${s.job}${s.count ?? ''}`)).toEqual(['phrases10', 'check', 'phrases20', 'check', 'chats'])
    const first = h.db.prepare('SELECT kind, key, pos, say, sounds, note, source FROM ru_cards ORDER BY pos LIMIT 1').get()
    expect({ ...first }).toEqual({ kind: 'phrase', key: 'es-ES:p:0001', pos: 1, say: 'hola uno uno uno', sounds: 'OH-lah a b c', note: null, source: 'ai' })
    const chats = JSON.parse(get(h.db, 'learn_chats')!) as { lines: { key: string }[] }[]
    expect(chats).toHaveLength(3)
    expect(chats[0].lines[0].key).toBe('es-ES:p:0001')
  })

  it('bad rows: each code check and the second reader drop their row', async () => {
    const bad: Row[] = [
      { en: 'long', text: 'a b c d e f g', sounds: 'a b c d e f g' },
      { en: 'digit', text: 'son las 3', sounds: 'a b c' },
      { en: 'bracket', text: 'hola (amigo)', sounds: 'a b' },
      { en: 'script', text: 'hola привет', sounds: 'a b' },
      { en: 'chunks', text: 'buenos días', sounds: 'BWEH-nos' },
      { en: 'sound letters', text: 'buenas noches', sounds: 'BWEH-nas NOH-chés' },
      { en: 'first', text: 'muy bien', sounds: 'mwee BYEN' },
      { en: 'repeat', text: '¡Muy bien!', sounds: 'mwee BYEN' },
      { en: 'reader drops', text: 'qué tal', sounds: 'keh TAHL' },
      { en: 'reader skips', text: 'hasta luego', sounds: 'AHS-tah LWEH-go' },
      { en: '', text: 'gracias', sounds: 'GRAH-syahs' },
      { en: 'spaced mark', text: 'qué pasa ?', sounds: 'keh PAH-sah' },
      { en: 'First!', text: 'muy mal', sounds: 'mwee MAHL' },
      { en: 'no topic', text: 'vale', sounds: 'BAH-leh', topic: 'the weather' },
    ]
    let first = true
    const h = hub({
      rows: (n) => (first ? (first = false, bad) : Array.from({ length: n }, good)),
      verdict: (c) => (c.text === 'qué tal' ? 'drop' : c.text === 'hasta luego' ? null : 'ok'),
    })
    await h.maker.start()
    const texts = (h.db.prepare('SELECT ru FROM ru_cards').all() as { ru: string }[]).map((r) => r.ru)
    for (const r of bad.filter((r) => !['first', 'spaced mark'].includes(r.en))) if (r.text !== '¡Muy bien!') expect(texts).not.toContain(r.text)
    expect(texts).toContain('muy bien')
    expect(texts).toContain('qué pasa ?')
    expect(texts).not.toContain('¡Muy bien!')
    // 2 of 10 kept: under 60 %, so the 8 missing rows are asked for once more
    expect(h.seen.filter((s) => s.job === 'phrases').map((s) => s.count)).toEqual([10, 8, 20])
    expect(learnState(h.db)?.state).toBe('ready')
  })

  it('bad twice: nothing goes in, failed', async () => {
    const h = hub({ rows: () => [] })
    await h.maker.start()
    expect(learnState(h.db)).toEqual({ state: 'failed', step: 'phrases', made: 0, why: 'The lessons came back wrong twice.' })
    expect(count(h.db)).toBe(0)
    expect(h.events).toEqual([])
  })

  it('usage limit, then retry goes on from the failed step', async () => {
    let limited = true
    const h = hub({ fail: (i) => (limited && i.job === 'phrases' && i.count === 20 ? exit("You've hit your usage limit", { api_error_status: 429 }) : undefined) })
    await h.maker.start()
    expect(learnState(h.db)).toEqual({ state: 'failed', step: 'more', made: 10, why: "Claude's usage limit is reached. Try again later." })
    limited = false
    const before = h.seen.length
    await h.maker.retry()
    expect(h.seen.slice(before).map((s) => s.job)).toEqual(['phrases', 'check', 'chats'])
    expect(learnState(h.db)).toEqual({ state: 'ready', step: 'chats', made: 30, why: null })
    expect(h.events).toEqual(['voice 10']) // not tested twice
  })

  it('not signed in: thrown, or an error envelope on a clean exit', async () => {
    const say = 'Invalid API key · Please run /login'
    for (const fail of [() => exit(say), () => JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: say })]) {
      const h = hub({ fail })
      await h.maker.start()
      expect(learnState(h.db)?.why).toBe("Claude is not signed in on the Hub's computer.")
    }
  })

  it('a second reader that fails twice fails the step; once is retried', async () => {
    let left = 1
    const once = hub({ fail: (i) => (i.job === 'check' && left-- > 0 ? new Error('boom') : undefined) })
    await once.maker.start()
    expect(learnState(once.db)?.state).toBe('ready')
    setLang('ru')
    const always = hub({ fail: (i) => (i.job === 'check' ? new Error('boom') : undefined) })
    await always.maker.start()
    expect(learnState(always.db)).toMatchObject({ state: 'failed', step: 'phrases', why: 'Something went wrong.' })
  })

  it('restart: making turns into failed, cards stay', () => {
    const db = openDb(':memory:')
    set(db, 'learn_state', { state: 'making', step: 'more', made: 10, why: null })
    hub({}, undefined, db)
    expect(learnState(db)).toEqual({ state: 'failed', step: 'more', made: 10, why: 'The Hub restarted.' })
  })

  it('stop throws away a late result', async () => {
    const h = hub()
    const p = h.maker.start()
    h.maker.stop()
    await p
    expect(count(h.db)).toBe(0)
  })

  it('level "some" skips greetings and polite words', async () => {
    const h = hub({}, { level: 'some', reasons: ['work'], letters: false, note: 'I fix bikes' })
    await h.maker.start()
    const first = h.seen[0] as In & { note: string }
    expect(first.topics).toEqual([{ topic: 'plans, time and days', count: 4 }, { topic: 'how are you and feelings', count: 3 }, { topic: "getting by (I don't understand, say it again, slower)", count: 3 }])
    expect(first.note).toBe('I fix bikes')
  })
})

/** The new cards in the order they will be met: p = phrase, l = letter, w = word. */
const order = (db: DB) => (db.prepare('SELECT kind FROM ru_cards WHERE introduced_day IS NULL AND suspended = 0 ORDER BY pos').all() as { kind: string }[]).map((c) => c.kind[0]).join('')
const kinds = (db: DB, kind: string) => (db.prepare('SELECT COUNT(*) AS n FROM ru_cards WHERE kind = ? AND suspended = 0').get(kind) as { n: number }).n
const topics = (db: DB) => JSON.parse(get(db, 'learn_topics') ?? '{}') as Record<string, number>
const WITH_LETTERS = { level: 'none', reasons: ['chat'], letters: true, note: '' }
function greek(o: Parameters<typeof fake>[0] = {}, code = 'el') {
  const h = hub(o, WITH_LETTERS)
  set(h.db, 'learn_language', code); setLang(code)
  return h
}
// Good phrase rows in Greek, so the letter cases can use the Greek alphabet.
const GREEK = ['ένα', 'δύο', 'τρία', 'ήλιος', 'νερό', 'ψωμί', 'φως', 'άνθος', 'γάτα', 'σπίτι']
const greekRows = (n: number): Row[] => Array.from({ length: n }, () => { const i = serial++; return { en: `thing ${i}`, text: `γεια ${GREEK[i % 10]} ${GREEK[Math.floor(i / 10) % 10]} ${GREEK[Math.floor(i / 100) % 10]}`, sounds: 'YAH a b c' } })
const without = (bad: string[]) => (l: string[]) => l.map(letterRow).filter((r) => !bad.includes(r.letter))

describe('G7 letters', () => {
  it('Greek with letters ends ready: 24 letters, 30 phrases, one phrase then two letters, also after the second batch', async () => {
    const h = greek({ rows: greekRows })
    const seenOrder: string[] = []
    const h2 = h.maker.start()
    await h2
    seenOrder.push(order(h.db))
    expect(learnState(h.db)).toEqual({ state: 'ready', step: 'chats', made: 54, why: null })
    expect([kinds(h.db, 'letter'), kinds(h.db, 'phrase')]).toEqual([24, 30])
    expect(seenOrder[0]).toBe('pll'.repeat(12) + 'p'.repeat(18))
    expect(h.events).toEqual(['voice 34'])
    const alpha = h.db.prepare("SELECT key, en, ru, say, sounds, note, source FROM ru_cards WHERE kind = 'letter' ORDER BY key LIMIT 1").get()
    expect({ ...alpha }).toEqual({ key: 'el:l:0001', en: 'Α α', ru: 'αα', say: 'αα', sounds: 'OH-lah', note: 'a in father · A as in car · αα = word Αα', source: 'ai' })
    expect((h.db.prepare("SELECT en FROM ru_cards WHERE key = 'el:l:0018'").get() as { en: string }).en).toBe('Σ σ ς')
    const chats = JSON.parse(get(h.db, 'learn_chats')!) as { lines: { key: string }[] }[]
    expect(chats.flatMap((c) => c.lines).every((l) => l.key.startsWith('el:p:'))).toBe(true)
    // the second reader gets the letter fields; meanings of letter example words do not block phrases
    const check = h.seen.find((s) => s.job === 'check' && s.cards![0].letter)!
    expect(Object.keys(check.cards![0])).toEqual(['n', 'letter', 'sound', 'anchor', 'word', 'sounds', 'meaning'])
    const later = h.seen.filter((s) => s.job === 'phrases').at(-1)!
    expect(later.not!.every((x) => x.en.startsWith('thing '))).toBe(true)
  })

  it('a met card is never moved, and the next tick keeps the pattern', async () => {
    const h = greek({ rows: greekRows })
    await h.maker.start()
    h.db.prepare("UPDATE ru_cards SET introduced_day = '2026-12-27' WHERE key IN ('el:p:0001', 'el:l:0001')").run()
    const met = () => h.db.prepare('SELECT key, pos FROM ru_cards WHERE introduced_day IS NOT NULL ORDER BY key').all().map((r) => ({ ...r }))
    const before = met()
    await h.maker.topUp()
    expect(met()).toEqual(before)
    expect(order(h.db).startsWith('pll'.repeat(11))).toBe(true)
  })

  it('code checks: a letter row is dropped', async () => {
    const bad: Partial<LetterRow>[] = [
      { word: 'ββ ββ' }, { word: 'aa' }, { word: 'δδ' }, { sound: 'x'.repeat(41) }, { anchor: 'x'.repeat(41) },
      { sounds: 'two chunks' }, { meaning: 'a · b' }, { anchor: 'B = b' }, { sound: '' },
    ]
    let round = 0
    const h = greek({ rows: greekRows, letters: (l) => l.map(letterRow).map((r) => (r.letter === 'Ββ' && round++ < bad.length ? { ...r, ...bad[round - 1] } : r)) })
    for (let i = 0; i < 3; i++) await (i ? h.maker.topUp() : h.maker.start())
    expect(h.db.prepare("SELECT 1 FROM ru_cards WHERE key = 'el:l:0002'").get()).toBeUndefined() // bad in all 3 rounds
    expect(kinds(h.db, 'letter')).toBe(23)
  })

  it('a stress mark on the letter does not hide it; a Korean consonant counts at the start of a syllable only', async () => {
    const el = greek({ rows: greekRows, letters: (l) => l.map(letterRow).map((r) => (r.letter === 'Αα' ? { ...r, word: 'άνθος' } : r)) })
    await el.maker.start()
    expect((el.db.prepare("SELECT ru FROM ru_cards WHERE key = 'el:l:0001'").get() as { ru: string }).ru).toBe('άνθος')
    setLang('ru')
    const first = ALPHABETS.ko.split(' ')[0]
    const ko = greek({ rows: () => [], letters: (l) => l.map(letterRow).map((r) => (r.letter === first ? { ...r, word: '악' } : { ...r, word: r.letter.normalize('NFKD') === r.letter ? r.letter : r.letter })) }, 'ko')
    await ko.maker.start()
    expect(ko.db.prepare("SELECT 1 FROM ru_cards WHERE key = 'ko:l:0001'").get()).toBeUndefined() // ㄱ only closes 악
  })
})

describe('G8 letters that fail', () => {
  it('2 always wrong: still ready, and the next tick asks for those 2 first, over 60 unmet cards too', async () => {
    const h = greek({ rows: greekRows, letters: without(['Ββ', 'Ωω']) })
    await h.maker.start()
    expect(learnState(h.db)).toMatchObject({ state: 'ready', made: 52 })
    expect(h.seen.filter((s) => s.job === 'letters').map((s) => s.letters!.length)).toEqual([24, 2, 2])
    const before = h.seen.length
    await h.maker.topUp()
    expect(h.seen[before]).toMatchObject({ job: 'letters', letters: ['Β β', 'Ω ω'] })
    expect(JSON.parse(get(h.db, 'learn_topup')!)).toMatchObject({ count: 2, fails: 0, why: null }) // the letters batch, then 30 phrases
    const ins = h.db.prepare("INSERT INTO ru_cards (kind, key, pos, en, ru, say, source, at) VALUES ('phrase', ?, ?, ?, ?, 'x', 'ai', '2026-12-01')")
    for (let i = 0; i < 40; i++) ins.run(`el:p:${9000 + i}`, 9000 + i, `filler ${i}`, `φ ${i}`)
    h.at('2026-12-28T10:00:00.000Z')
    const next = h.seen.length
    await h.maker.topUp()
    expect(h.seen.slice(next).map((s) => s.job)).toEqual(['letters', 'letters', 'letters']) // only the letters: enough unmet cards
  })

  it('10 wrong: failed, the phrases stay, and Try again makes only the letters', async () => {
    const ten = ALPHABETS.el.split(' ').slice(0, 10)
    let bad = true
    const h = greek({ rows: greekRows, letters: (l) => without(bad ? ten : [])(l) })
    await h.maker.start()
    expect(learnState(h.db)).toEqual({ state: 'failed', step: 'phrases', made: 10, why: 'The lessons came back wrong twice.' })
    expect(kinds(h.db, 'letter')).toBe(0)
    expect(h.events).toEqual([])
    bad = false
    const before = h.seen.length
    await h.maker.retry()
    expect(h.seen.slice(before).map((s) => `${s.job}${s.count ?? ''}`)).toEqual(['letters', 'check', 'phrases20', 'check', 'chats'])
    expect(learnState(h.db)).toMatchObject({ state: 'ready', made: 54 })
  })

  it('a letter called wrong gets a new card and the old one keeps its history', async () => {
    const h = greek({ rows: greekRows })
    await h.maker.start()
    h.db.prepare("UPDATE ru_cards SET suspended = 1, introduced_day = '2026-12-27' WHERE key = 'el:l:0002'").run()
    set(h.db, 'learn_redo', ['Β β'])
    await h.maker.topUp()
    expect(h.seen.filter((s) => s.job === 'phrases').at(-1)!.again).toEqual([])
    expect(h.db.prepare("SELECT suspended FROM ru_cards WHERE key = 'el:l:0002'").get()).toMatchObject({ suspended: 0 })
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM ru_cards WHERE key LIKE 'el:l:0002:x%' AND suspended = 1").get()).toMatchObject({ n: 1 })
    expect(JSON.parse(get(h.db, 'learn_redo')!)).toEqual([])
  })
})

describe('G9 topics', () => {
  const SIZES: Record<string, number> = { 'greetings and goodbyes': 30, 'how are you and feelings': 40, 'polite words and fillers': 30, "getting by (I don't understand, say it again, slower)": 30, home: 40, 'food and drink': 50, 'family and people': 30, 'plans, time and days': 50 }
  it('a traveller from nothing gets 4, 3, 3; new reasons come next; no topic over its size; 300 in all', async () => {
    const h = hub({}, { level: 'none', reasons: ['travel'], letters: false, note: '' })
    await h.maker.start()
    expect(h.seen[0].topics!.map((t) => `${t.count} ${t.topic.split(' ')[0]}`)).toEqual(['4 greetings', '3 getting', '3 polite'])
    set(h.db, 'learn_ask', { level: 'none', reasons: ['family'], letters: false, note: '' })
    const before = h.seen.length
    await h.maker.topUp()
    expect(h.seen[before].topics!.map((t) => t.topic)).toEqual(['greetings and goodbyes', 'family and people', 'how are you and feelings'])
    for (let day = 1; day <= 8; day++) {
      h.at(`2027-01-0${day}T10:00:00.000Z`)
      h.db.prepare("UPDATE ru_cards SET introduced_day = '2026-12-27'").run()
      await h.maker.topUp()
      await h.maker.topUp()
    }
    expect(topics(h.db)).toEqual(SIZES)
    expect(kinds(h.db, 'phrase')).toBe(300)
    expect(kinds(h.db, 'word')).toBeGreaterThan(0)
  })
})

describe('one card per meaning', () => {
  it('the same meaning twice in one answer and again in the second batch is kept once', async () => {
    let batch = 0
    const h = hub({ rows: (n) => { batch++; return Array.from({ length: n }, (_, i) => (i < 2 ? { ...good(), en: i ? 'see you  later.' : 'See you later' } : good())) } })
    await h.maker.start()
    expect(batch).toBe(2)
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM ru_cards WHERE lower(en) LIKE 'see you%'").get()).toMatchObject({ n: 1 })
  })

  it('ask: a meaning the lessons have already, even on a hidden card', async () => {
    const h = hub({ rows: () => [{ ...good(), en: 'Thank you' }] })
    h.db.prepare("INSERT INTO ru_cards (kind, key, pos, en, ru, say, source, suspended, at) VALUES ('phrase', 'es-ES:p:0001', 1, 'thank you!', 'gracias', 'gracias', 'ai', 1, '2026-12-01')").run()
    expect(await h.maker.ask('thank you')).toEqual({ added: 0, why: 'You have that one already.' })
    expect(count(h.db)).toBe(1)
  })

  it('ask: an added phrase goes first and counts for no topic', async () => {
    const h = hub()
    set(h.db, 'learn_state', { state: 'ready', step: 'chats', made: 0, why: null })
    await h.maker.topUp()
    const was = topics(h.db)
    expect((await h.maker.ask('thanks'))?.added).toBe(3)
    expect(topics(h.db)).toEqual(was)
    expect(h.db.prepare('SELECT source FROM ru_cards ORDER BY pos LIMIT 1').get()).toMatchObject({ source: 'ask' })
  })
})

describe('later batches', () => {
  const ready = async (o: Parameters<typeof fake>[0] = {}) => {
    const h = hub(o)
    set(h.db, 'learn_state', { state: 'ready', step: 'chats', made: 0, why: null })
    return h
  }

  it('30 more when under 60 are unmet, at most 2 a day, learn_state untouched', async () => {
    const h = await ready()
    await h.maker.topUp()
    await h.maker.topUp()
    await h.maker.topUp()
    expect(count(h.db)).toBe(60)
    h.at('2026-12-28T10:00:00.000Z')
    await h.maker.topUp() // 60 unmet: enough
    expect(count(h.db)).toBe(60)
    expect(learnState(h.db)?.made).toBe(0)
  })

  it('words after 300 phrases', async () => {
    const h = await ready()
    const ins = h.db.prepare("INSERT INTO ru_cards (kind, key, pos, en, ru, say, source, introduced_day, at) VALUES ('phrase', ?, ?, 'x', ?, 'x', 'ai', '2026-12-01', '2026-12-01')")
    for (let i = 1; i <= 300; i++) ins.run(`es-ES:p:${String(i).padStart(4, '0')}`, i, `frase ${i}`)
    await h.maker.topUp()
    expect(h.seen[0]).toMatchObject({ job: 'words', count: 30 })
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM ru_cards WHERE kind = 'word' AND key LIKE 'es-ES:w:%'").get()).toMatchObject({ n: 30 })
  })

  it('signed out: one alert per sign-out, failing days counted', async () => {
    let out = true
    const h = await ready({ fail: () => (out ? exit('Please run /login') : undefined) })
    await h.maker.topUp()
    await h.maker.topUp()
    h.at('2026-12-28T10:00:00.000Z')
    await h.maker.topUp()
    expect(h.events).toEqual(['signed out'])
    expect(JSON.parse(get(h.db, 'learn_topup')!)).toEqual({ day: '2026-12-28', count: 0, fails: 2, why: "Claude is not signed in on the Hub's computer." })
    expect(learnState(h.db)?.state).toBe('ready')
    out = false
    await h.maker.topUp()
    expect(JSON.parse(get(h.db, 'learn_topup')!)).toEqual({ day: '2026-12-28', count: 1, fails: 0, why: null })
    out = true
    await h.maker.topUp()
    expect(h.events).toEqual(['signed out', 'signed out'])
  })
})

describe('new card order', () => {
  const letter = { kind: 'letter', pos: 2, id: 1 }, phrase = { kind: 'phrase', pos: 1, id: 2 }
  it('Russian keeps letters first; other languages go by pos', () => {
    expect([phrase, letter].sort(newOrder)[0]).toBe(letter)
    setLang('el')
    expect([letter, phrase].sort(newOrder)[0]).toBe(phrase)
  })
})

/** A promise that the test settles later. */
function late<T = string>() {
  let resolve!: (v: T) => void, reject!: (e: unknown) => void
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b })
  return { promise, resolve, reject }
}
const settings = (db: DB) => db.prepare('SELECT key, value FROM settings ORDER BY key').all().map((r) => ({ ...r }))
const toRussian = (h: ReturnType<typeof hub>) => { h.maker.stop(); set(h.db, 'learn_language', 'ru'); set(h.db, 'learn_state', { state: 'ready', step: 'voice', made: 1, why: null }); setLang('ru') }
const made = (h: ReturnType<typeof hub>) => { set(h.db, 'learn_state', { state: 'ready', step: 'chats', made: 0, why: null }); return h }

describe('U1 a late failure of a dead job writes nothing', () => {
  it('a pending top-up that rejects signed out: no row, no alert', async () => {
    const gate = late()
    const h = made(hub({ fail: () => gate.promise }))
    const job = h.maker.topUp()
    toRussian(h)
    const before = settings(h.db)
    gate.reject(exit('Please run /login')); await job
    expect(settings(h.db)).toEqual(before)
    expect(h.events).toEqual([])
  })

  it('a voice step that throws late', async () => {
    const gate = late<void>(), reached = late<void>()
    const h = hub({}, undefined, openDb(':memory:'), () => { reached.resolve(); return gate.promise })
    const job = h.maker.start()
    await reached.promise
    toRussian(h)
    const before = settings(h.db)
    gate.reject(new Error('voice service')); await job
    expect(settings(h.db)).toEqual(before)
  })
})

describe('U5 only the meanings really written again leave the list', () => {
  it('two marked wrong, one comes back; one marked wrong while the batch runs stays', async () => {
    let first = true
    const h = made(hub({ rows: (n) => {
      const rows = Array.from({ length: n }, good)
      if (first) { first = false; rows[0].en = 'Thank you'; set(h.db, 'learn_redo', ['Thank you', 'Good night', 'See you']) }
      return rows
    } }))
    set(h.db, 'learn_redo', ['Thank you', 'Good night'])
    await h.maker.topUp()
    expect(JSON.parse(get(h.db, 'learn_redo')!)).toEqual(['Good night', 'See you'])
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM ru_cards WHERE en = 'Thank you' AND suspended = 0").get()).toMatchObject({ n: 1 })
    await h.maker.topUp()
    expect(h.seen.filter((s) => s.job === 'phrases').at(-1)!.again).toEqual(['Good night', 'See you'])
  })
})

describe('U6 unusable answers use up the day', () => {
  it('24 hourly ticks = 2 tries; the owner gets one more; the next day tries again', async () => {
    const h = made(hub({ rows: () => [] }))
    const calls = () => h.seen.filter((s) => s.job === 'phrases').length // one try asks twice
    for (let i = 0; i < 24; i++) await h.maker.topUp()
    expect(calls()).toBe(4)
    await h.maker.retry()
    expect(calls()).toBe(6)
    h.at('2026-12-28T10:00:00.000Z')
    await h.maker.topUp()
    expect(calls()).toBe(8)
  })
})
