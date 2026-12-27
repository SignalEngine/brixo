import { existsSync, readFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { createEmptyCard, fsrs, generatorParameters, Rating, type Card } from 'ts-fsrs'
import { localDay } from './day.js'
import { lang, cardKey } from './learnLang.js'

// Russian: one deck, one review log, fed by the app, the bot, Jarvis and the watch. Text helpers first.
// The same code teaches the other languages (learnLang.ts): each text helper keeps the Russian rule and has one general rule beside it.
const ACUTE = '\u0301'

const isRu = (): boolean => lang().code === 'ru'

// Only Russian carries stress marks; elsewhere U+0301 is part of a letter.
export const stripStress = (s: string): string => (isRu() ? s.replaceAll(ACUTE, '') : s)

/** Stress as a capital vowel: the watch font may not draw the accent mark. */
export function capsStress(s: string): string {
  if (!isRu()) return s
  return s.toLowerCase().replace(/([а-яё])\u0301/g, (_, v: string) => v.toUpperCase()).replace(/ё/g, 'Ё')
}

/** Words only: lower case, no punctuation, single spaces. Russian: no stress, ё as е. Latin script: no accents (Vietnamese keeps its marks: đúng is not đừng). */
export function normRu(s: string): string {
  if (isRu()) return stripStress(s).toLowerCase().replace(/ё/g, 'е').replace(/[^а-я]+/g, ' ').trim().replace(/ +/g, ' ')
  let t = s.normalize('NFC').toLocaleLowerCase(lang().code).replace(/['’ʼ-]/g, '')
  // Two spellings of one sound are one word: a listener writes either.
  const { script } = lang()
  if (script === 'Latin') t = (lang().code === 'vi' ? t : t.normalize('NFD').replace(/\p{Mn}/gu, '')).replace(/ß/g, 'ss')
  if (script === 'Greek') t = t.normalize('NFD').replace(/\u0301/g, '').normalize('NFC').replace(/ς/g, 'σ')
  if (script === 'Devanagari') t = t.replace(/\u0901/g, '\u0902')
  t = t.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
  return script === 'Devanagari' ? t.replace(/(^| )नही(?= |$)/g, '$1नहीं') : t
}

export const sayText = (ru: string, form: string): string => (form === 'plain' ? stripStress(ru) : ru)

const SOUND: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'ye', ё: 'yo', ж: 'zh', з: 'z', и: 'ee', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'oo', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya',
}

/** A Russian word in one form for matching: lower case, no stress mark, ё as е, no punctuation. shortcut: exact word form (тебя and ты are 2 words), upgrade to lemmas only if Robin asks. */
export const ruWordKey = (s: string): string => (isRu()
  ? s.toLowerCase().replace(/\u{301}/gu, '').replace(/ё/g, 'е').replace(/[^\p{L}\p{N}-]/gu, '')
  : s.normalize('NFC').toLocaleLowerCase(lang().code).replace(/[^\p{L}\p{M}\p{N}-]/gu, ''))
/** The words of a Russian text as ruWordKey forms. */
export const ruWordKeys = (ru: string): string[] => ru.split(/\s+/).map(ruWordKey).filter(Boolean)

/** A plain English sound line. The sound of the stressed vowel, or of ё, is upper-cased. */
export function translit(ru: string): string {
  let out = ''
  const chars = [...ru.toLowerCase()]
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]
    if (c === ACUTE) continue
    let s = SOUND[c]
    if (s === undefined) { out += c; continue }
    // е after a consonant sounds like "e" (дела = deLA); "ye" only at a word start or after a vowel or sign
    const prev = chars[i - 1] === ACUTE ? chars[i - 2] : chars[i - 1]
    if (c === 'е' && prev && /[бвгджзйклмнпрстфхцчшщ]/.test(prev)) s = 'e'
    out += chars[i + 1] === ACUTE || c === 'ё' ? s.toUpperCase() : s
  }
  return out
}

/** The sound line of a card: the stored one, else the Russian spelling rules, else none. */
export const soundsOf = (card: { ru: string; sounds?: string | null }): string => card.sounds || (isRu() ? translit(card.ru) : '')
/** The sound of word `i` of the card: a stored sound line has one chunk per word. */
export const wordSounds = (card: { ru: string; sounds?: string | null }, word: string, i: number): string => (isRu() ? translit(word) : card.sounds?.split(/\s+/)[i] ?? '')

/** How many negations: one added or dropped flips the meaning. */
const negs = (ws: string[]): number => { const list = lang().neg.map(normRu); return ws.filter((w) => list.includes(w)).length }

const edit1 = (a: string, b: string): boolean => {
  if (a === b) return true
  if (Math.abs(a.length - b.length) > 1) return false
  // Not Russian: only the very last letter is forgiven (cansado, cansada), so iemand is never niemand.
  if (!isRu()) { const n = Math.max(a.length, b.length) - 1; return a.slice(0, n) === b.slice(0, n) }
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1)
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : b.slice(i + 1) === a.slice(i)
}

/** French "ne" is optional in speech, so it is never compared. */
const optional = (w: string): boolean => lang().code === 'fr' && w === 'ne'

/** French "n'" before a vowel or h is "ne" elided: it is left out too, and "je n'ai" is then said "j'ai". */
const noNe = (s: string): string => (lang().code !== 'fr' ? s : s.normalize('NFC').replace(/(?<!\p{L})(je\s+)?n['’](?=[aàâeéèêëiîïoôuùûœæyh])/giu, (_m, je) => (je ? "j'" : '')))
/** The words to compare. "je" + "n'ai" are one, as "j'ai" is heard; `texts` keeps the words as written. */
function saidAs(words: { word: string; confidence: number }[]) {
  const out: { texts: string[]; key: string; conf: number }[] = []
  for (let i = 0; i < words.length; i++) {
    const next = words[i + 1]?.word
    const part = words.slice(i, i + (words[i].word.toLowerCase() === 'je' && next && noNe(next) !== next ? 2 : 1))
    out.push({ texts: part.map((p) => p.word), key: normRu(noNe(part.map((p) => p.word).join(' '))), conf: Math.min(...part.map((p) => p.confidence)) })
    i += part.length - 1
  }
  return out
}

/** Did he say (about) this phrase? Words in any order, one edit allowed in long words. Russian: 80% of a long phrase; others: every word. */
export function ruMatches(expectedRu: string, heard: string): boolean {
  const exp = normRu(noNe(expectedRu)).split(' ').filter((w) => w && !optional(w))
  const got = normRu(noNe(heard)).split(' ').filter((w) => w && !optional(w))
  if (!exp.length || !got.length) return false
  // the same letters with other word breaks (peut-être, 감사 합니다) is the same phrase
  if (!isRu() && exp.join('') === got.join('')) return true
  // a negation he added or dropped flips the meaning (хочу vs не хочу), so it is never a match
  if (negs(exp) !== negs(got)) return false
  const used = new Set<number>()
  let found = 0
  for (const w of exp) {
    const j = got.findIndex((g, k) => !used.has(k) && (g === w || (g.length >= 5 && w.length >= 5 && edit1(g, w))))
    if (j >= 0) { used.add(j); found++ }
  }
  return found >= (!isRu() || exp.length <= 3 ? exp.length : Math.ceil(exp.length * 0.8))
}

/** Each word of the card from index `from` on, against what Deepgram heard. Only that window is matched (a build-up step says only those words). Match rule = ruMatches's word rule; each heard word is used once; order is ignored. A match under 0.6 confidence is 'close'. An added не/нет/ни flips the meaning, so every word is then a miss (as in ruMatches). */
// How a word sounds to a learner's ear, not how it is spelled: vowels and soft/hard signs fold together (Russian reduces unstressed о to а),
// voiced/unvoiced pairs fold (final д sounds т), р/л fold (an English р). "добрый день" and Deepgram's "дублатен" give the same key.
const EAR: Record<string, string> = { б: 'p', п: 'p', в: 'f', ф: 'f', г: 'k', к: 'k', х: 'k', д: 't', т: 't', з: 's', с: 's', ж: 'w', ш: 'w', щ: 'w', ч: 'c', ц: 'c', р: 'r', л: 'r', м: 'm', н: 'n' }
export const soundKey = (s: string): string => !isRu() ? normRu(s).replace(/ /g, '') : [...normRu(s).replace(/ /g, '')].map((ch) => EAR[ch] ?? ('аоуыэеияюё'.includes(ch) ? 'a' : '')).join('').replace(/a+/g, 'a')
const lev = (a: string, b: string): number => { let row = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { const nx = [i]; for (let j = 1; j <= b.length; j++) nx[j] = Math.min(row[j] + 1, nx[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = nx } return row[b.length] }
/** The whole phrase sounds right: Russian sound keys at most 1 edit in 5 apart. Every other language 0 edits, so only other word breaks pass. */
export const soundsRight = (exp: string, heard: string): boolean => { const a = soundKey(exp), b = soundKey(heard); return a.length > 0 && b.length > 0 && lev(a, b) <= (isRu() ? Math.floor(a.length / 5) : 0) }

export function ruWordCheck(expectedRu: string, heard: { word: string; confidence: number }[], from = 0): { text: string; state: 'ok' | 'close' | 'miss' }[] {
  const exp = expectedRu.split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{M}]+|[^\p{L}\p{M}]+$/gu, '')).filter((w) => normRu(w)).slice(from)
  const got = saidAs(heard), units = saidAs(exp.map((word) => ({ word, confidence: 1 })))
  if (negs(got.map((g) => g.key)) > negs(units.map((u) => u.key))) return exp.map((text) => ({ text, state: 'miss' as const }))
  const used = new Set<number>()
  const hit = (w: string, loose: boolean) => got.findIndex((g, k) => !used.has(k) && g.key && (loose ? g.key.length >= 5 && w.length >= 5 && edit1(g.key, w) : g.key === w))
  const out = units.flatMap(({ texts, key: w }) => {
    const j = hit(w, false) >= 0 ? hit(w, false) : hit(w, true)
    if (j >= 0) used.add(j)
    const state = j < 0 ? (optional(w) ? ('ok' as const) : ('miss' as const)) : got[j].conf < 0.6 ? ('close' as const) : ('ok' as const)
    return texts.map((text) => ({ text, state: state as 'ok' | 'close' | 'miss' }))
  })
  // Spelling missed but the whole phrase sounds right (an accent, words run together): the missed words count as close, a pass.
  if (out.some((o) => o.state === 'miss') && soundsRight(noNe(exp.join(' ')), noNe(heard.map((h) => h.word).join(' ')))) return out.map((o) => (o.state === 'miss' ? { ...o, state: 'close' as const } : o))
  return out
}

// ---- Scheduler and queue ----
export const NEW_CAP = 3, REVIEW_CAP = 12, RIPE_AFTER = 2
const F = fsrs(generatorParameters({ enable_fuzz: false, request_retention: 0.9, maximum_interval: 365 }))

export class RuError extends Error { constructor(public status: 404 | 409, message: string) { super(message) } }

export type RuCard = { id: number; kind: string; en: string; ru: string; say: string; note: string | null; sounds?: string | null }
export type Next = { mode: 'intro' | 'test'; card: RuCard }
type Row = RuCard & { pos: number; fsrs: string | null; due_at: string | null; introduced_day: string | null; touched_at: string | null }

const toRuCard = (r: Row): RuCard => ({ id: r.id, kind: r.kind, en: r.en, ru: r.ru, say: r.say, note: r.note, ...(r.sounds ? { sounds: r.sounds } : {}) })
const readCard = (j: string): Card => { const c = JSON.parse(j); c.due = new Date(c.due); if (c.last_review) c.last_review = new Date(c.last_review); return c }

type Queues = { D: string; R: Row[]; Rp: Row[]; P: Row[]; N: Row | null; newLeft: number; reviewedToday: number; all: Row[] }

function queues(db: DatabaseSync, nowIso: string, skipLetters = false): Queues {
  const D = localDay(nowIso)
  // Daily-limit counters read every card; only the queues skip parked ones, so Too hard never frees a new-card slot.
  const every = db.prepare('SELECT id, kind, en, ru, say, note, sounds, pos, fsrs, due_at, introduced_day, touched_at, later_until FROM ru_cards WHERE suspended = 0').all() as (Row & { later_until: string | null })[]
  const all: Row[] = every.filter((c) => c.later_until === null || c.later_until <= nowIso)
  const today = db.prepare('SELECT id, card_id, grade, retry FROM ru_reviews WHERE day = ? ORDER BY id').all(D) as { id: number; card_id: number; grade: string; retry: number }[]
  // Retry rows are practice-only. They must never remove a due card or put it in P.
  const gradedRows = today.filter((t) => t.retry === 0)
  const hasRow = new Set(gradedRows.map((t) => t.card_id))
  const latest = new Map<number, string>()
  for (const t of gradedRows) latest.set(t.card_id, t.grade)
  // A retry can clear a same-day Missed card, but a practice row cannot add one.
  for (const t of today) if (t.retry === 1 && t.grade === 'good' && latest.get(t.card_id) === 'again') latest.set(t.card_id, 'good')
  const byId = new Map(every.map((c) => [c.id, c]))
  const graded = hasRow
  let reviewedToday = 0
  for (const id of graded) if (byId.get(id) && byId.get(id)!.introduced_day !== D) reviewedToday++
  const keep = (c: Row) => !(skipLetters && c.kind === 'letter')
  const R = all.filter((c) => c.fsrs !== null && c.due_at !== null && c.due_at <= nowIso && c.introduced_day !== D && !hasRow.has(c.id) && keep(c))
    .sort((a, b) => (a.due_at! < b.due_at! ? -1 : a.due_at! > b.due_at! ? 1 : a.id - b.id))
  const Rp = R.slice(0, Math.max(0, REVIEW_CAP - reviewedToday))
  const P = all.filter((c) => keep(c) && ((c.introduced_day !== null && c.fsrs === null && !hasRow.has(c.id)) || latest.get(c.id) === 'again'))
    .sort((a, b) => ((a.touched_at ?? '') < (b.touched_at ?? '') ? -1 : (a.touched_at ?? '') > (b.touched_at ?? '') ? 1 : a.id - b.id))
  const fresh = all.filter((c) => c.fsrs === null && c.introduced_day === null)
  const introducedToday = every.filter((c) => c.introduced_day === D && c.kind !== 'object').length
  const newLeft = R.length + reviewedToday > REVIEW_CAP ? 0 : Math.min(fresh.length, Math.max(0, NEW_CAP - introducedToday))
  const N = newLeft > 0 ? fresh.filter(keep).sort(newOrder)[0] ?? null : null
  return { D, R, Rp, P, N, newLeft, reviewedToday, all }
}

/** New cards: every letter before any phrase or word (Robin 11-27: alphabet first), then deck position. */
export const newOrder = (a: { kind: string; pos: number; id: number }, b: { kind: string; pos: number; id: number }): number =>
  (isRu() ? Number(b.kind === 'letter') - Number(a.kind === 'letter') : 0) || a.pos - b.pos || a.id - b.id // a made language mixes them in pos

/** The next card: a new card is shown first (intro) and tested later, after at least RIPE_AFTER other cards. */
export function ruNext(db: DatabaseSync, nowIso: string, o: { skipLetters?: boolean } = {}): Next | null {
  const q = queues(db, nowIso, o.skipLetters)
  const p0 = q.P[0]
  const ripe = p0 && q.all.filter((c) => (c.touched_at ?? '') > (p0.touched_at ?? '')).length >= RIPE_AFTER
  if (p0 && ripe) return { mode: 'test', card: toRuCard(p0) }
  if (q.Rp[0]) return { mode: 'test', card: toRuCard(q.Rp[0]) }
  if (q.N) return { mode: 'intro', card: toRuCard(q.N) }
  if (p0) return { mode: 'test', card: toRuCard(p0) }
  return null
}

export function ruIntroduce(db: DatabaseSync, cardId: number, nowIso: string): void {
  const c = db.prepare('SELECT introduced_day FROM ru_cards WHERE id = ?').get(cardId) as { introduced_day: string | null } | undefined
  if (!c) throw new RuError(404, 'no such card')
  if (c.introduced_day !== null) throw new RuError(409, 'not new')
  db.prepare('UPDATE ru_cards SET introduced_day = ?, touched_at = ? WHERE id = ?').run(localDay(nowIso), nowIso, cardId)
}

export const LATER_DAYS = 14
/** "Too hard": the card sits out for LATER_DAYS (queues() is the one filter). Only later_until changes. */
export function ruLater(db: DatabaseSync, cardId: number, nowIso: string, undo = false): void {
  const until = undo ? null : new Date(Date.parse(nowIso) + LATER_DAYS * 864e5).toISOString()
  if (!db.prepare('UPDATE ru_cards SET later_until = ? WHERE id = ?').run(until, cardId).changes) throw new RuError(404, 'no such card')
}

export type Surface = 'app' | 'bot' | 'jarvis' | 'watch'
export function ruReview(db: DatabaseSync, a: { cardId: number; grade: 'good' | 'again'; surface: Surface; heard?: string; drilled?: boolean }, nowIso: string): void {
  const c = db.prepare('SELECT id, fsrs, due_at FROM ru_cards WHERE id = ?').get(a.cardId) as { id: number; fsrs: string | null; due_at: string | null } | undefined
  if (!c) throw new RuError(404, 'no such card')
  const q = queues(db, nowIso)
  if (!q.R.some((x) => x.id === c.id) && !q.P.some((x) => x.id === c.id)) throw new RuError(409, 'not due')
  const heard = a.heard ? a.heard.slice(0, 200) : null
  const gradedToday = db.prepare('SELECT 1 FROM ru_reviews WHERE card_id = ? AND day = ? AND retry = 0').get(c.id, q.D)
  if (gradedToday) {
    db.prepare('INSERT INTO ru_reviews (card_id, at, day, grade, surface, first, retry, heard, due_before, due_after, log) VALUES (?, ?, ?, ?, ?, 0, 1, ?, ?, ?, NULL)')
      .run(c.id, nowIso, q.D, a.drilled ? 'good' : a.grade, a.surface, heard, c.due_at, c.due_at) // Robin 11-27: 5 dots on a card missed today clears it for today; the schedule keeps the day's first mark
  } else {
    const card = c.fsrs ? readCard(c.fsrs) : createEmptyCard(new Date(nowIso))
    const r = F.next(card, new Date(nowIso), a.grade === 'good' ? Rating.Good : Rating.Again)
    const due = r.card.due.toISOString()
    db.prepare('UPDATE ru_cards SET fsrs = ?, due_at = ? WHERE id = ?').run(JSON.stringify(r.card), due, c.id)
    db.prepare('INSERT INTO ru_reviews (card_id, at, day, grade, surface, first, retry, heard, due_before, due_after, log) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)')
      .run(c.id, nowIso, q.D, a.grade, a.surface, c.fsrs === null ? 1 : 0, heard, c.due_at, due, JSON.stringify(r.log))
  }
  db.prepare('UPDATE ru_cards SET touched_at = ? WHERE id = ?').run(nowIso, c.id)
}

/** Practice: cards from the last 7 London days that are NOT due, so a round never touches the schedule. Introduced today first, then cards last answered 'again' this week, then the oldest touched. A card answered in practice in the last 20 minutes waits (skipRecent exempts the card being answered now). */
export function ruPracticePool(db: DatabaseSync, nowIso: string, limit = 5, skipRecent?: number): RuCard[] {
  const q = queues(db, nowIso)
  const since = new Date(Date.parse(q.D + 'T12:00:00Z') - 6 * 864e5).toISOString().slice(0, 10)
  const queued = new Set([...q.R, ...q.P].map((c) => c.id))
  const cutoff = new Date(Date.parse(nowIso) - 20 * 60_000).toISOString()
  const recent = new Set((db.prepare('SELECT DISTINCT card_id FROM ru_reviews WHERE retry = 1 AND at > ?').all(cutoff) as { card_id: number }[]).map((r) => r.card_id))
  const latest = new Map<number, string>()
  for (const r of db.prepare('SELECT card_id, grade FROM ru_reviews WHERE retry = 0 AND day >= ? ORDER BY id').all(since) as { card_id: number; grade: string }[]) latest.set(r.card_id, r.grade)
  const tier = (c: Row) => (c.introduced_day === q.D ? 0 : latest.get(c.id) === 'again' ? 1 : 2)
  return q.all
    .filter((c) => c.kind !== 'letter' && c.fsrs !== null && c.introduced_day !== null && c.introduced_day >= since && !queued.has(c.id) && c.due_at !== null && (c.introduced_day === q.D || localDay(c.due_at) > q.D) && /* a card met today is due again in minutes (FSRS learning step) but R skips it today */ (c.id === skipRecent || !recent.has(c.id)))
    .sort((a, b) => tier(a) - tier(b) || ((a.touched_at ?? '') < (b.touched_at ?? '') ? -1 : (a.touched_at ?? '') > (b.touched_at ?? '') ? 1 : a.id - b.id))
    .slice(0, limit).map(toRuCard)
}

/** How many cards Robin met in the last 7 London days (any kind): the done screen says "Practice opens after your next card" while this is above 0 and the pool is empty. */
export function ruRecentCount(db: DatabaseSync, nowIso: string): number {
  const since = new Date(Date.parse(localDay(nowIso) + 'T12:00:00Z') - 6 * 864e5).toISOString().slice(0, 10)
  return (db.prepare('SELECT COUNT(*) AS n FROM ru_cards WHERE suspended = 0 AND introduced_day >= ?').get(since) as { n: number }).n
}

/** A practice answer is a log row only. It cannot change FSRS, card timestamps or queues. */
export function ruPractice(db: DatabaseSync, a: { cardId: number; grade: 'good' | 'again'; heard?: string }, nowIso: string): void {
  const c = db.prepare('SELECT id, due_at FROM ru_cards WHERE id = ?').get(a.cardId) as { id: number; due_at: string | null } | undefined
  if (!c) throw new RuError(404, 'no such card')
  if (!ruPracticePool(db, nowIso, 1000, c.id).some((x) => x.id === c.id)) throw new RuError(409, 'not in practice')
  db.prepare("INSERT INTO ru_reviews (card_id, at, day, grade, surface, first, retry, heard, due_before, due_after, log) VALUES (?, ?, ?, ?, 'app', 0, 1, ?, ?, ?, NULL)")
    .run(c.id, nowIso, localDay(nowIso), a.grade, a.heard ? a.heard.slice(0, 200) : null, c.due_at, c.due_at)
}

const dayBefore = (d: string): string => new Date(Date.parse(d + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10)

export type RuProgress = { due: number; newLeft: number; streak: number; recall: number | null; doneToday: number }
export function ruProgress(db: DatabaseSync, nowIso: string): RuProgress {
  const q = queues(db, nowIso)
  const days = new Set((db.prepare('SELECT DISTINCT day FROM ru_reviews').all() as { day: string }[]).map((r) => r.day))
  let d = days.has(q.D) ? q.D : dayBefore(q.D), streak = 0
  while (days.has(d)) { streak++; d = dayBefore(d) }
  const since = localDay(new Date(Date.parse(nowIso) - 30 * 864e5).toISOString())
  const t = db.prepare("SELECT COUNT(*) AS total, COALESCE(SUM(grade = 'good'), 0) AS good FROM ru_reviews WHERE retry = 0 AND first = 0 AND day >= ?").get(since) as { total: number; good: number }
  const done = db.prepare('SELECT COUNT(DISTINCT card_id) AS n FROM ru_reviews WHERE day = ? AND retry = 0').get(q.D) as { n: number }
  return { due: q.Rp.length + q.P.length, newLeft: q.newLeft, streak, recall: t.total ? Math.round((100 * t.good) / t.total) : null, doneToday: done.n }
}

export type RuSeen = { id: number; en: string; ru: string; good: number; total: number; dueAt: string | null; laterUntil: string | null }
export function ruCards(db: DatabaseSync): RuSeen[] {
  return db.prepare(`SELECT c.id, c.en, c.ru, c.due_at AS dueAt, c.later_until AS laterUntil,
      COALESCE((SELECT SUM(grade = 'good') FROM ru_reviews r WHERE r.card_id = c.id AND r.retry = 0), 0) AS good,
      (SELECT COUNT(*) FROM ru_reviews r WHERE r.card_id = c.id AND r.retry = 0) AS total
    FROM ru_cards c WHERE (c.fsrs IS NOT NULL OR c.later_until IS NOT NULL) AND c.suspended = 0 ORDER BY c.due_at, c.id LIMIT 500`).all() as RuSeen[]
}

/** The clip texts to have saved: what is queued now, then the next new cards (and the next new non-letters, so Jarvis has phrases from day 1). */
export function ruTopUpSays(db: DatabaseSync, nowIso: string): string[] {
  const q = queues(db, nowIso)
  const fresh = q.all.filter((c) => c.fsrs === null && c.introduced_day === null).sort(newOrder)
  const list = [...q.P, ...q.Rp, ...fresh.slice(0, 16), ...fresh.filter((c) => c.kind !== 'letter').slice(0, 16)]
  return [...new Set(list.map((c) => c.say))]
}

export type StoryTarget = { id: number; key: string; kind: string; en: string; ru: string; note: string | null; story: string | null; prompt: string | null; pic: string | null; ver: number; sounds?: string | null }
/** The picture a card may show (a file name), or null: only a meaning picture that was checked (mem_pic_ok). Every display goes through here. */
export const ruShownPic = (db: DatabaseSync, id: number): string | null =>
  (db.prepare("SELECT mem_pic AS pic FROM ru_cards WHERE id = ? AND mem_pic_kind = 'meaning' AND mem_pic_ok = 1").get(id) as { pic: string | null } | undefined)?.pic ?? null

/** Cards that should have a memory story, most urgent first: the next 8 new cards, every met card still missing a story or picture, then 8 more new cards. */
export function ruStoryTargets(db: DatabaseSync): StoryTarget[] {
  const sel = 'SELECT id, key, kind, en, ru, note, sounds, mem_story AS story, mem_prompt AS prompt, mem_pic AS pic, mem_ver AS ver FROM ru_cards WHERE suspended = 0' + (isRu() ? '' : " AND kind != 'letter'") // Russian letters included: they get a shape picture; their story text is never shown (Robin 2026-11-29). Other letters get none
  const fresh = db.prepare(`${sel} AND introduced_day IS NULL AND fsrs IS NULL ORDER BY pos, id LIMIT 16`).all() as StoryTarget[]
  const met = db.prepare(`${sel} AND introduced_day IS NOT NULL AND (mem_story IS NULL OR mem_pic IS NULL) AND (mem_story IS NULL OR mem_meaning IS NOT NULL) ORDER BY kind != 'letter', id LIMIT 40`).all() as StoryTarget[]
  return [...fresh.slice(0, 8), ...met, ...fresh.slice(8)]
}

export type DeckRow = { key: string; kind: string; pos: number; en: string; ru: string; note: string | null; source: string }
/** Upsert by key. A re-import updates text and order and never touches the schedule columns. */
export function ruImport(db: DatabaseSync, rows: DeckRow[], form: string, nowIso: string): { added: number; updated: number } {
  let added = 0, updated = 0
  const find = db.prepare('SELECT id FROM ru_cards WHERE key = ?')
  const ins = db.prepare('INSERT INTO ru_cards (kind, key, pos, en, ru, say, note, source, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
  const upd = db.prepare('UPDATE ru_cards SET kind = ?, pos = ?, en = ?, ru = ?, say = ?, note = ?, source = ? WHERE id = ?')
  for (const r of rows) {
    const e = find.get(r.key) as { id: number } | undefined
    const say = sayText(r.ru, form)
    if (e) { upd.run(r.kind, r.pos, r.en, r.ru, say, r.note, r.source, e.id); updated++ } else { ins.run(r.kind, r.key, r.pos, r.en, r.ru, say, r.note, r.source, nowIso); added++ }
  }
  return { added, updated }
}

/** A new install: the bundled deck goes in once, when the card table is empty. No voice gate: it guards the owner's own voice pipeline; the cards carry the plain say form.
 *  All or nothing: one transaction, and it counts as done only when every row went in. A bad row or a short count rolls back and throws, so a retry starts clean. */
export function importBundled(db: DatabaseSync, lines: string[][], nowIso = new Date().toISOString()): { added: number } | null {
  if ((db.prepare('SELECT COUNT(*) AS n FROM ru_cards').get() as { n: number }).n > 0) return null // already has cards: leave them alone
  if (!lines.length) throw new Error('the bundled Russian deck has no rows')
  lines.forEach((l, i) => { if (l.length < 7 || !l[0] || !l[1] || !l[3] || !l[4] || !Number.isFinite(Number(l[2]))) throw new Error(`the bundled Russian deck is cut short at row ${i + 1}`) })
  const rows: DeckRow[] = lines.map(([key, kind, pos, en, ru, note, source]) => ({ key: key!, kind: kind!, pos: Number(pos), en: en!, ru: ru!, note: note || null, source: source! }))
  db.exec('BEGIN')
  try {
    const { added } = ruImport(db, rows, 'plain', nowIso)
    if (added !== rows.length) throw new Error(`only ${added} of ${rows.length} Russian cards went in`)
    db.exec('COMMIT')
    return { added }
  } catch (e) { db.exec('ROLLBACK'); throw e }
}

/** Server startup: a database with no Russian cards gets the bundled deck, all or nothing. A missing file or a failure logs one line and the Hub still starts. */
export function seedBundledDeck(db: DatabaseSync, file: string, log: (line: string) => void = console.log): void {
  try {
    if ((db.prepare('SELECT COUNT(*) AS n FROM ru_cards').get() as { n: number }).n > 0) return
    if (!existsSync(file)) return log('Russian cards: the bundled deck file is missing, so none were added')
    const lines = readFileSync(file, 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t'))
    const r = importBundled(db, lines)
    if (r) log(`Russian cards: added ${r.added} from the bundled deck`)
  } catch (e) { log(`Russian cards were not added: ${(e as Error).message}`) }
}

let nounCache: Map<string, string> | null = null
let nounFrom = '' // the file the cache came from
/** bare noun to its accented form. Default: data/russian/nouns.tsv (written by russian-deck.ts fetch), else russian/nouns.tsv (the copy ships it there). A missing file gives an empty map. While the cache came from a later path, one existsSync per lookup picks up an earlier (preferred) file that appears afterwards. */
export function loadNounMap(...paths: string[]): Map<string, string> {
  const list = paths.length ? paths : ['data/russian/nouns.tsv', 'russian/nouns.tsv']
  if (nounCache && !list.slice(0, Math.max(0, list.indexOf(nounFrom))).some((p) => existsSync(p))) return nounCache
  const m = new Map<string, string>()
  let from = ''
  for (const path of list) {
    if (!existsSync(path)) continue
    let text: string
    try { text = readFileSync(path, 'utf8') } catch (e) {
      if (!nounCache) continue // nothing cached yet: try the next file
      console.warn(`nouns: preferred file unreadable, keeping current list: ${(e as Error).message}`) // a broken new file must not defeat the working list
      return nounCache
    }
    for (const l of text.split('\n')) { const [bare, accented] = l.split('\t'); if (bare && accented && !m.has(bare)) m.set(bare, accented) }
    if (m.size) { from = path; break }
  }
  if (m.size) { nounCache = m; nounFrom = from } // an empty map is not cached, so a later fetch works without a restart
  return m
}

/** The object game: a noun he held up becomes a card, introduced today, outside the daily new cards. Unknown noun: null. */
export function ruAddObject(db: DatabaseSync, o: { en: string; ru: string; sounds?: string | null }, nouns: Map<string, string>, form: string, nowIso: string): { id: number; en: string; ru: string; say: string; sounds?: string | null } | null {
  const bare = o.ru.toLowerCase()
  const accented = isRu() ? nouns.get(bare) : o.ru // the noun list is Russian only: other languages are checked by script (ai.ts)
  if (!accented) return null
  const key = cardKey(`obj:${bare}`)
  const sounds = isRu() ? null : o.sounds ?? null
  const have = db.prepare('SELECT id, en, ru, say, sounds FROM ru_cards WHERE key = ?').get(key) as { id: number; en: string; ru: string; say: string } | undefined
  if (have) return have
  const low = (db.prepare('SELECT MIN(pos) AS p FROM ru_cards WHERE introduced_day IS NULL').get() as { p: number | null }).p ?? 1
  const say = sayText(accented, form)
  const r = db.prepare("INSERT INTO ru_cards (kind, key, pos, en, ru, say, sounds, note, source, introduced_day, touched_at, at) VALUES ('object', ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)").run(key, low - 1, o.en, accented, say, sounds, isRu() ? 'openrussian' : 'ai', localDay(nowIso), nowIso, nowIso)
  return { id: Number(r.lastInsertRowid), en: o.en, ru: accented, say, sounds }
}
