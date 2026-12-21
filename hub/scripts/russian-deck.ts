import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { dirname, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import type { DatabaseSync } from 'node:sqlite'
import { openDb } from '../src/db.js'
import { importBundled, normRu, ruImport, stripStress, type DeckRow } from '../src/russian.js'
export { importBundled }

// Russian deck builder. Subcommands: fetch, phrases, build, import, words.
const SRC = 'https://raw.githubusercontent.com/Badestrand/russian-dictionary/master'
export const SOURCES: [string, string][] = [
  ['nouns.csv', `${SRC}/nouns.csv`], ['verbs.csv', `${SRC}/verbs.csv`], ['adjectives.csv', `${SRC}/adjectives.csv`], ['others.csv', `${SRC}/others.csv`],
  ['ru_50k.txt', 'https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/ru/ru_50k.txt'],
]
const SKIP = new Set(['bare', 'translations_en', 'translations_de'])

function table(text: string): { head: string[]; rows: string[][] } {
  const lines = text.split(/\r?\n/).filter((l) => l.length)
  return { head: lines[0].split('\t'), rows: lines.slice(1).map((l) => l.split('\t')) }
}

/** Lower-case bare form to its accented forms (U+0301 style), from every column of the OpenRussian CSVs. */
export function loadForms(dir: string): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  for (const f of ['nouns.csv', 'verbs.csv', 'adjectives.csv', 'others.csv']) {
    const p = join(dir, f)
    if (!existsSync(p)) continue
    const { head, rows } = table(readFileSync(p, 'utf8'))
    for (const r of rows) {
      head.forEach((h, i) => {
        if (SKIP.has(h) || !r[i]) return
        for (const tok of r[i].split(/[,;]\s*/)) {
          const t = tok.trim().toLowerCase()
          if (!/^[а-яё'-]+$/i.test(t)) continue
          const bare = t.replaceAll("'", '')
          let set = out.get(bare)
          if (!set) out.set(bare, (set = new Set()))
          set.add(t.replaceAll("'", '\u0301'))
        }
      })
    }
  }
  return out
}

export type Noun = { bare: string; accented: string; en: string }
/** Rows of nouns.csv; also writes nouns.tsv beside src/ for the object game. */
export function loadNouns(dir: string): Noun[] {
  const { head, rows } = table(readFileSync(join(dir, 'nouns.csv'), 'utf8'))
  const b = head.indexOf('bare'), a = head.indexOf('accented'), e = head.indexOf('translations_en')
  const out = rows.filter((r) => r[b]).map((r) => ({ bare: r[b], accented: (r[a] || r[b]).replaceAll("'", '\u0301'), en: r[e] ?? '' }))
  writeAtomic(join(dir, '..', 'nouns.tsv'), (f) => writeFileSync(f, out.map((n) => [n.bare, n.accented, n.en].join('\t')).join('\n') + '\n'))
  return out
}

/** Every writer fills its OWN temp file in the same folder (<name>.<pid>.<random>.tmp), then renames it over the name: a reader never sees half a file, and two writers never share a temp file.
 *  A failed write deletes its temp file. A rename that fails (Windows, file open) is tried once more after 100 ms, then it fails with one line. */
/** The value after --db, or undefined when it is missing or is another option ("--db --no-say"). */
export const dbArg = (i: number, argv = process.argv): string | undefined => { const v = i > 0 ? argv[i + 1] : undefined; return v && !v.startsWith('-') ? v : undefined }
export function writeAtomic(dest: string, fill: (tmp: string) => void): void {
  const tmp = `${dest}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  try {
    fill(tmp)
    try { renameSync(tmp, dest) } catch { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); renameSync(tmp, dest) }
  } catch (e) { rmSync(tmp, { force: true }); throw new Error(`could not write ${dest}: ${(e as Error).message}`) }
}

async function fetchAll(dir: string) {
  mkdirSync(dir, { recursive: true })
  for (const [name, url] of SOURCES) {
    const p = join(dir, name)
    if (existsSync(p)) continue
    const r = await fetch(url)
    if (!r.ok) throw new Error(`${url}: ${r.status}`)
    const bytes = Buffer.from(await r.arrayBuffer())
    writeAtomic(p, (f) => writeFileSync(f, bytes))
    console.log('saved', name)
  }
  const head = readFileSync(join(dir, 'nouns.csv'), 'utf8').split(/\r?\n/)[0]
  if (!head.startsWith('bare\taccented\ttranslations_en')) { console.error('STOP: nouns.csv header is', JSON.stringify(head.slice(0, 80))); process.exit(1) }
  console.log('nouns.tsv:', loadNouns(dir).length, 'nouns for the object game') // the object game reads data/russian/nouns.tsv
}

// ---- phrases: the model drafts the English/Russian pairs ----
const TOPICS: [string, number][] = [
  ['greetings and goodbyes', 30], ['how are you and feelings', 40], ['polite words and fillers', 30], ["getting by (I don't understand, say it again, slower)", 30],
  ['home', 40], ['food and drink', 50], ['family and people', 30], ['plans, time and days', 50],
]
const PROMPT = (n: number, topic: string, already: string) => `Write ${n} everyday spoken Russian phrases on the topic "${topic}" for an English adult beginner who wants to talk with a Russian-speaking friend.
Rules:
- One per line: English<TAB>Russian. Output only these lines.
- Russian: 1 to 6 words, what a native speaker really says aloud.
- Use the informal "ты" form unless the phrase is a fixed polite formula.
- No names of people. No digits. No stress marks. Write ё where it is spelled.
- Do not repeat any of these: ${already}`

export type Ask = (prompt: string) => string
const claude: Ask = (prompt) => execFileSync('claude', ['-p', '--model', 'claude-sonnet-5-5', '--tools', ''], { input: prompt, encoding: 'utf8', timeout: 300_000 })

export function validPhrases(text: string, seen: Set<string>): { en: string; ru: string }[] {
  const out: { en: string; ru: string }[] = []
  for (const line of text.split(/\r?\n/)) {
    const p = line.split('\t')
    if (p.length !== 2) continue
    const en = p[0].trim(), ru = p[1].trim()
    const words = ru.split(/\s+/).filter(Boolean).length
    if (!en || !/^[А-Яа-яЁё ,.!?—-]+$/.test(ru) || words < 1 || words > 6) continue
    const k = normRu(ru)
    if (!k || seen.has(k)) continue
    seen.add(k); out.push({ en, ru })
  }
  return out
}

export function phrasesCmd(file = 'russian/phrases.tsv', ask: Ask = claude) {
  const have = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []
  const doneTopics = new Set(have.map((l) => l.split('\t')[0]))
  const seen = new Set(have.map((l) => normRu(l.split('\t')[2] ?? '')))
  for (const [topic, n] of TOPICS) {
    if (doneTopics.has(topic)) continue
    const kept: { en: string; ru: string }[] = []
    for (let run = 0; run < 2 && kept.length < n; run++) {
      const already = [...seen].join('; ')
      kept.push(...validPhrases(ask(PROMPT(n - kept.length, topic, already)), seen).slice(0, n - kept.length))
    }
    have.push(...kept.map((k) => [topic, k.en, k.ru].join('\t')))
    writeFileSync(file, have.join('\n') + '\n')
    console.log(topic, kept.length, 'of', n)
  }
}

// ---- build: stress every word, drop what cannot be resolved ----
export type Override = { key: string; word: string; accented: string; by: string }
const SYL = /[аеёиоуыэюя]/g
const applyStress = (word: string, accented: string): string => { let i = 0; return [...accented].map((c) => (c === '\u0301' ? c : word[i++])).join('') }

export type Resolve = { ru: string; unresolved: { word: string; candidates: string[] }[] }
export function resolveStress(key: string, ru: string, forms: Map<string, Set<string>>, overrides: Override[]): Resolve {
  const unresolved: Resolve['unresolved'] = []
  const out = ru.replace(/[А-Яа-яЁё]+/g, (w) => {
    const lw = w.toLowerCase()
    if ((lw.match(SYL) ?? []).length < 2 || lw.includes('ё')) return w
    const ov = overrides.find((o) => o.key === key && o.word === lw)
    if (ov) return applyStress(w, ov.accented)
    const c = [...(forms.get(lw) ?? [])]
    if (c.length === 1) return applyStress(w, c[0])
    unresolved.push({ word: lw, candidates: c })
    return w
  })
  return { ru: out, unresolved }
}

export type Built = { rows: DeckRow[]; dropped: { key: string; ru: string; why: string }[]; modelPicks: Override[]; todo: string[]; letterGaps: string[] }
export function buildDeck(o: { letters: string[][]; phrases: { en: string; ru: string }[]; forms: Map<string, Set<string>>; overrides: Override[]; ask?: Ask }): Built {
  const rows: DeckRow[] = [], dropped: Built['dropped'] = [], modelPicks: Override[] = [], todo: string[] = [], letterGaps: string[] = []
  const overrides = [...o.overrides]
  const resolve = (key: string, ru: string): Resolve => {
    const r = resolveStress(key, ru, o.forms, overrides)
    for (const u of r.unresolved) {
      todo.push([key, u.word, u.candidates.join(',')].join('\t'))
      if (u.candidates.length >= 2 && o.ask) {
        const reply = o.ask(`Russian phrase: "${ru}". Which stress is right for "${u.word}" here? Options: ${u.candidates.join(', ')}. Reply with one option only.`).trim()
        if (u.candidates.includes(reply)) { const ov = { key, word: u.word, accented: reply, by: 'model' }; overrides.push(ov); modelPicks.push(ov) }
      }
    }
    return resolveStress(key, ru, o.forms, overrides)
  }
  o.letters.forEach(([letter, sound, word, gloss, anchor], i) => {
    const key = `letter:${letter.split(' ')[1] ?? letter}`
    const r = word.includes('\u0301') ? { ru: word, unresolved: [] } : resolve(key, word) // a word already stressed in letters.tsv is used as it is
    if (r.unresolved.length) letterGaps.push(`${key} ${word}`)
    rows.push({ key, kind: 'letter', pos: 2 * (i + 1) - 1, en: letter, ru: r.ru, note: [sound, anchor, `${stripStress(word)} = ${gloss}`].filter(Boolean).join(' · '), source: 'hub' })
  })
  let j = 0
  o.phrases.forEach((p, i) => {
    const key = `p:${String(i + 1).padStart(4, '0')}`
    const r = resolve(key, p.ru)
    if (r.unresolved.length) { dropped.push({ key, ru: p.ru, why: r.unresolved.map((u) => u.word).join(',') }); return }
    j++
    rows.push({ key, kind: 'phrase', pos: j <= 33 ? 2 * j : j + 33, en: p.en, ru: r.ru, note: null, source: 'hub' })
  })
  return { rows, dropped, modelPicks, todo, letterGaps }
}

const CREDIT = '# Words: OpenRussian (CC BY-SA 4.0). Sentences: Tatoeba (CC BY 2.0 FR). Frequency: FrequencyWords (CC BY-SA 4.0).'
const readTsv = (p: string) => (existsSync(p) ? readFileSync(p, 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t')) : [])
export const deckLine = (r: DeckRow) => [r.key, r.kind, r.pos, r.en, r.ru, r.note ?? '', r.source].join('\t')

function buildCmd() {
  const forms = loadForms('data/russian/src')
  const overrides = readTsv('russian/overrides.tsv').slice(1).map(([key, word, accented, by]) => ({ key, word, accented, by }))
  const phrases = readTsv('russian/phrases.tsv').map(([, en, ru]) => ({ en, ru }))
  const b = buildDeck({ letters: readTsv('russian/letters.tsv'), phrases, forms, overrides, ask: claude })
  mkdirSync('data/russian', { recursive: true })
  writeAtomic('russian/deck.tsv', (f) => writeFileSync(f, [CREDIT, ...b.rows.map(deckLine)].join('\n') + '\n')) // the server seeds from this file: never let it see half of it
  if (b.modelPicks.length) writeFileSync('russian/overrides.tsv', readFileSync('russian/overrides.tsv', 'utf8') + b.modelPicks.map((m) => [m.key, m.word, m.accented, m.by].join('\t')).join('\n') + '\n')
  writeFileSync('data/russian/todo-stress.tsv', ['key\tword\tcandidates', ...b.todo].join('\n') + '\n')
  const letters = b.rows.filter((r) => r.kind === 'letter').length
  writeFileSync('data/russian/build-report.txt', [
    `letters ${letters}, phrases ${b.rows.length - letters}, dropped ${b.dropped.length}`,
    ...b.dropped.map((d) => `dropped ${d.key} ${d.ru} (${d.why})`),
    ...(b.letterGaps.length ? ['letter words without stress:', ...b.letterGaps] : []),
    'Check these stresses:', ...b.modelPicks.map((m) => `${m.key} ${m.word} -> ${m.accented}`),
  ].join('\n') + '\n')
  console.log(`letters ${letters}, phrases ${b.rows.length - letters}, dropped ${b.dropped.length}`)
}

// ---- import: refuses until the voice gate has passed ----
export function importDeck(db: DatabaseSync, lines: string[][], nowIso = new Date().toISOString()): { added: number; updated: number } {
  const get = (k: string) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(k) as { value: string } | undefined)?.value
  if (get('ru_voice_gate') !== 'pass') throw new Error('voice gate not passed')
  const rows: DeckRow[] = lines.map(([key, kind, pos, en, ru, note, source]) => ({ key, kind, pos: Number(pos), en, ru, note: note || null, source }))
  return ruImport(db, rows, get('ru_say_form') ?? 'plain', nowIso)
}

/** Manual use only: add the bundled deck to ONE named database. The server seeds its own database at startup; this never guesses which one. */
function importBundledCmd() {
  const i = process.argv.indexOf('--db')
  const dbPath = dbArg(i)
  if (!dbPath) { console.error('usage: import-bundled --db <path>'); process.exit(2) }
  try {
    if (!existsSync('russian/deck.tsv')) throw new Error('russian/deck.tsv is missing')
    mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 })
    const r = importBundled(openDb(dbPath), readTsv('russian/deck.tsv'))
    console.log(r ? `Russian cards: added ${r.added}` : 'Russian cards: already there, left as they are')
  } catch (e) { console.error('Russian cards were not added:', (e as Error).message); process.exit(1) }
}

function importCmd() {
  const i = process.argv.indexOf('--db')
  if (i > 0 && !dbArg(i)) { console.error('usage: import [--db <path>] [--no-say]'); process.exit(2) }
  const db = openDb(i > 0 ? dbArg(i)! : 'data/hub.db')
  let r
  try { r = importDeck(db, readTsv('russian/deck.tsv')) } catch (e) { console.error((e as Error).message); process.exit(1) }
  console.log(`added ${r.added}, updated ${r.updated}`)
  // a test import (--db copy or --no-say) must not ping his phone
  if (r.added > 0 && i < 0 && !process.argv.includes('--no-say')) try { execFileSync('hub', ['say', 'Russian cards are ready. Open Life, then Russian.', '--app-only'], { stdio: 'inherit' }) } catch (e) { console.log('hub say failed:', (e as Error).message) }
}

// ---- words: about 1,000 spoken words, each in a short phrase ----
export const WORD_POS = 2001
export type Lemma = { lemma: string; en: string; accented: string }

/** Every form to its lemma (first file wins: nouns, verbs, adjectives, others) and each lemma's English and accented form. */
export function loadLemmas(dir: string): { lemmaOf: Map<string, string>; info: Map<string, Lemma> } {
  const lemmaOf = new Map<string, string>(), info = new Map<string, Lemma>()
  for (const f of ['nouns.csv', 'verbs.csv', 'adjectives.csv', 'others.csv']) {
    const p = join(dir, f)
    if (!existsSync(p)) continue
    const { head, rows } = table(readFileSync(p, 'utf8'))
    const b = head.indexOf('bare'), a = head.indexOf('accented'), e = head.indexOf('translations_en')
    for (const r of rows) {
      const lemma = (r[b] ?? '').toLowerCase()
      if (!lemma) continue
      if (!info.has(lemma)) info.set(lemma, { lemma, en: (r[e] ?? '').split(/[,;]/)[0].trim(), accented: (r[a] || lemma).replaceAll("'", '\u0301') })
      lemmaOf.set(lemma, lemmaOf.get(lemma) ?? lemma)
      head.forEach((h, i) => {
        if (SKIP.has(h) || !r[i]) return
        for (const tok of r[i].split(/[,;]\s*/)) {
          const t = tok.trim().toLowerCase().replaceAll("'", '')
          if (/^[а-яё-]+$/.test(t) && !lemmaOf.has(t)) lemmaOf.set(t, lemma)
        }
      })
    }
  }
  return { lemmaOf, info }
}

/** The top lemmas by spoken frequency that have an English meaning and are not already a phrase in the deck. */
export function topLemmas(freq: string, lemmaOf: Map<string, string>, info: Map<string, Lemma>, have: Set<string>, n = 1000): Lemma[] {
  const sum = new Map<string, number>()
  for (const line of freq.split('\n')) {
    const [w, c] = line.split(' ')
    const lemma = w && lemmaOf.get(w.toLowerCase())
    if (lemma) sum.set(lemma, (sum.get(lemma) ?? 0) + Number(c || 0))
  }
  return [...sum.entries()].sort((x, y) => y[1] - x[1]).map(([l]) => info.get(l)!).filter((l) => l && l.en && !have.has(normRu(l.lemma))).slice(0, n)
}

const SENTENCE_OK = /^[А-Яа-яЁё ,.!?—-]+$/
/** One short Tatoeba sentence per lemma: 2 to 6 words, every word stressed by the single-form rule, a linked English line of at most 60 characters. Shortest wins, then the lowest id. */
export function pickSentences(o: { lemmas: Lemma[]; lemmaOf: Map<string, string>; forms: Map<string, Set<string>>; rus: Map<number, string>; eng: Map<number, string>; links: Map<number, number[]> }): Map<string, { id: number; en: string; ru: string }> {
  const want = new Set(o.lemmas.map((l) => l.lemma))
  const best = new Map<string, { id: number; en: string; ru: string }>()
  for (const [id, text] of [...o.rus.entries()].sort((a, b) => a[0] - b[0])) {
    const ru = text.trim()
    const words = ru.split(/\s+/).filter(Boolean).length
    if (!SENTENCE_OK.test(ru) || words < 2 || words > 6) continue
    const en = (o.links.get(id) ?? []).map((e) => o.eng.get(e)).find((e) => e && e.length <= 60)
    if (!en) continue
    const r = resolveStress('w', ru, o.forms, [])
    if (r.unresolved.length) continue
    for (const w of new Set(normRu(ru).split(' '))) {
      const lemma = o.lemmaOf.get(w)
      if (!lemma || !want.has(lemma)) continue
      const cur = best.get(lemma)
      if (!cur || ru.length < cur.ru.length) best.set(lemma, { id, en, ru: r.ru }) // ids ascend, so a tie keeps the lowest id
    }
  }
  return best
}

const WORDS_PROMPT = (words: string[]) => `For each Russian word, write one natural spoken phrase of 2 to 5 words that contains it, as word<TAB>English<TAB>Russian, no stress marks. Words: ${words.join(', ')}`

export function buildWords(o: { lemmas: Lemma[]; lemmaOf: Map<string, string>; forms: Map<string, Set<string>>; sentences: Map<string, { id: number; en: string; ru: string }>; ask?: Ask }): DeckRow[] {
  const rows = new Map<string, DeckRow>()
  const rank = new Map(o.lemmas.map((l, i) => [l.lemma, i]))
  const put = (l: Lemma, en: string, ru: string, source: string) => rows.set(l.lemma, { key: `w:${l.lemma}`, kind: 'word', pos: WORD_POS + rank.get(l.lemma)!, en, ru, note: null, source })
  for (const l of o.lemmas) { const s = o.sentences.get(l.lemma); if (s) put(l, s.en, s.ru, `tatoeba:${s.id}`) }
  const missing = o.lemmas.filter((l) => !rows.has(l.lemma))
  if (o.ask) for (let i = 0; i < missing.length; i += 50) {
    const batch = missing.slice(i, i + 50)
    let reply = ''
    try { reply = o.ask(WORDS_PROMPT(batch.map((l) => l.lemma))) } catch (e) { console.error('words prompt failed', (e as Error).message.slice(0, 80)) }
    for (const line of reply.split(/\r?\n/)) {
      const [w, en, ru] = line.split('\t').map((x) => x?.trim())
      const l = batch.find((x) => x.lemma === w?.toLowerCase())
      if (!l || !en || !ru || rows.has(l.lemma) || !SENTENCE_OK.test(ru)) continue
      const n = ru.split(/\s+/).length
      if (n < 2 || n > 5 || !normRu(ru).split(' ').some((x) => o.lemmaOf.get(x) === l.lemma)) continue
      const r = resolveStress('w', ru, o.forms, [])
      if (!r.unresolved.length) put(l, en, r.ru, 'model')
    }
  }
  for (const l of o.lemmas) if (!rows.has(l.lemma)) put(l, l.en, l.accented, 'openrussian') // a word-only card
  return [...rows.values()].sort((a, b) => a.pos - b.pos)
}

async function lines(path: string, fn: (l: string) => void) { for await (const l of createInterface({ input: createReadStream(path), crlfDelay: Infinity })) fn(l) }

async function wordsCmd() {
  const dir = 'data/russian/src'
  const get = (name: string, url: string) => { if (!existsSync(join(dir, name))) execFileSync('curl', ['-sSfL', '-o', join(dir, name), url], { stdio: 'inherit' }) }
  get('rus_sentences.tsv.bz2', 'https://downloads.tatoeba.org/exports/per_language/rus/rus_sentences.tsv.bz2')
  get('eng_sentences.tsv.bz2', 'https://downloads.tatoeba.org/exports/per_language/eng/eng_sentences.tsv.bz2')
  get('links.tar.bz2', 'https://downloads.tatoeba.org/exports/links.tar.bz2')
  if (!existsSync(join(dir, 'rus_sentences.tsv'))) execFileSync('bzip2', ['-dk', join(dir, 'rus_sentences.tsv.bz2')])
  if (!existsSync(join(dir, 'eng_sentences.tsv'))) execFileSync('bzip2', ['-dk', join(dir, 'eng_sentences.tsv.bz2')])
  if (!existsSync(join(dir, 'links.csv'))) execFileSync('tar', ['-xjf', join(dir, 'links.tar.bz2'), '-C', dir])
  const forms = loadForms(dir)
  const { lemmaOf, info } = loadLemmas(dir)
  const deckLines = existsSync('russian/deck.tsv') ? readFileSync('russian/deck.tsv', 'utf8').split('\n') : []
  const have = new Set(deckLines.filter((l) => l && !l.startsWith('#')).map((l) => normRu(l.split('\t')[4] ?? '')))
  const lemmas = topLemmas(readFileSync(join(dir, 'ru_50k.txt'), 'utf8'), lemmaOf, info, have)
  const rus = new Map<number, string>()
  await lines(join(dir, 'rus_sentences.tsv'), (l) => { const [id, , t] = l.split('\t'); if (t && SENTENCE_OK.test(t) && t.split(/\s+/).length <= 6) rus.set(Number(id), t) })
  const links = new Map<number, number[]>(), need = new Set<number>()
  await lines(join(dir, 'links.csv'), (l) => { const [a, b] = l.split('\t').map(Number); if (rus.has(a)) { (links.get(a) ?? links.set(a, []).get(a)!).push(b); need.add(b) } })
  const eng = new Map<number, string>()
  await lines(join(dir, 'eng_sentences.tsv'), (l) => { const [id, , t] = l.split('\t'); if (t && t.length <= 60 && need.has(Number(id))) eng.set(Number(id), t) })
  const sentences = pickSentences({ lemmas, lemmaOf, forms, rus, eng, links })
  const rows = buildWords({ lemmas, lemmaOf, forms, sentences, ask: claude })
  const keep = deckLines.filter((l) => l && !l.split('\t')[0].startsWith('w:'))
  writeAtomic('russian/deck.tsv', (f) => writeFileSync(f, [...keep, ...rows.map(deckLine)].join('\n') + '\n'))
  const by = (s: string) => rows.filter((r) => r.source.startsWith(s)).length
  const line = `words ${rows.length}: tatoeba ${by('tatoeba')}, model ${by('model')}, word-only ${by('openrussian')}`
  writeFileSync('data/russian/build-report.txt', readFileSync('data/russian/build-report.txt', 'utf8').replace(/^words .*\n/m, '') + line + '\n')
  console.log(line)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2]
  if (cmd === 'fetch') await fetchAll('data/russian/src')
  else if (cmd === 'phrases') phrasesCmd()
  else if (cmd === 'build') buildCmd()
  else if (cmd === 'import') importCmd()
  else if (cmd === 'import-bundled') importBundledCmd()
  else if (cmd === 'words') await wordsCmd()
  else { console.error('usage: russian-deck.ts fetch|phrases|build|import|import-bundled|words'); process.exit(2) }
}
