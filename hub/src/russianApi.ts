import type { Hono } from 'hono'
import type { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { bodyLimit } from 'hono/body-limit'
import { sniffImage } from './artDraw.js'
import { scoreState } from './ruScore.js'
import { capsStress, RuError, ruCards, ruIntroduce, ruLater, ruNext, ruPractice, ruPracticePool, ruProgress, ruRecentCount, ruReview, ruShownPic, ruWordCheck, ruWordKey, soundsOf, stripStress, wordSounds } from './russian.js'
import { AUDIO_EXT } from './api.js'
import { ruNudgeOn, setRuNudge } from './russianNudge.js'
import { chatScripts } from './russianChat.js'
import { currentLang, lang } from './learnLang.js'
import { learnSetting, wantAgain } from './learnMake.js'
import type { LearnVoice } from './learnVoice.js'

const MADE_CREDIT = 'Your AI made these lessons and a second pass checked them. They can still have mistakes.'
export type RussianApiDeps = {
  has(say: string): boolean; wav(say: string): Buffer | null; topUp(): void
  listen?(audio: Buffer, mime: string, hint: string[]): Promise<{ transcript: string; words: { word: string; confidence: number }[] }> // absent = no mic check
  score?(audio: Buffer, ref: string): Promise<{ word: string; acc: number; err: string }[]> // Azure sound scorer; absent or failing = the listen word check
  stories?: { picFile(name: string): string | null; busy(cardId: number): 'story' | 'picture' | null; renew(cardId: number): 'started' | 'busy' | 'none'; repicture(cardId: number): 'started' | 'busy' | 'none'; capped?(): boolean } // absent = no stories shown; capped = today's pictures are all used
}

const CREDIT = 'Words: OpenRussian (CC BY-SA 4.0). Sentences: Tatoeba (CC BY 2.0 FR). Frequency: FrequencyWords (CC BY-SA 4.0).'
const cut = (s: string) => s.slice(0, 60)
const now = () => new Date().toISOString()

// Russian routes (src/russian.ts). Every state-changing route tops up the clips and answers with the new state.
export function addRussianRoutes(app: Hono, db: DatabaseSync, deps?: RussianApiDeps) {
  const say = (id: number) => (db.prepare('SELECT say FROM ru_cards WHERE id = ?').get(id) as { say: string } | undefined)?.say
  const mem = (id: number) => {
    const r = db.prepare('SELECT mem_keyword AS keyword, mem_story AS story, mem_word AS word, ru, mem_meaning IS NOT NULL AS drawable, mem_pic IS NOT NULL AND mem_pic_kind = \'meaning\' AS drawn, mem_pic_ok AS ok FROM ru_cards WHERE id = ?').get(id) as { keyword: string | null; story: string | null; word: string | null; ru: string; drawable: number; drawn: number | null; ok: number | null } | undefined
    // The word as this card writes it (with its stress mark), not the plain key.
    const word = r?.word ? (r.ru.split(/\s+/).find((w) => ruWordKey(w) === r.word)?.replace(/^[^\p{L}\p{M}]+|[^\p{L}\p{M}]+$/gu, '') ?? r.word) : undefined
    const pic = ruShownPic(db, id)
    const picState = !r?.drawn ? undefined : r.ok === null ? 'checking' as const : r.ok === 0 ? 'failed' as const : undefined
    return r?.story ? { picState, canRepicture: !!r.drawable, keyword: r.keyword ?? '', story: r.story, pic: pic && deps?.stories?.picFile(pic) ? `/api/russian/pic/${pic}` : null, capped: deps?.stories?.capped?.() ?? false, word } : null
  }
  const stored = (id: number) => db.prepare('SELECT say, sounds FROM ru_cards WHERE id = ?').get(id) as { say: string; sounds: string | null }
  const cardOut = (c: { id: number; kind: string; en: string; ru: string; note: string | null }) => ({ id: c.id, kind: c.kind, en: c.en, ru: c.ru, sounds: soundsOf({ ru: c.ru, sounds: stored(c.id).sounds }), note: c.note, audio: deps?.has(stored(c.id).say) ?? false, mem: mem(c.id), memBusy: deps?.stories?.busy(c.id) ?? null })
  const state = (t: string) => {
    const n = ruNext(db, t)
    const pool = ruPracticePool(db, t, 1000)
    return {
      deck: (db.prepare('SELECT COUNT(*) AS n FROM ru_cards WHERE suspended = 0').get() as { n: number }).n,
      gate: (db.prepare("SELECT value FROM settings WHERE key = 'ru_voice_gate'").get() as { value: string } | undefined)?.value === 'pass',
      progress: ruProgress(db, t),
      credit: currentLang(db)?.code === 'ru' ? CREDIT : MADE_CREDIT,
      next: n ? { mode: n.mode, card: cardOut(n.card) } : null,
      practice: { count: pool.length, card: pool[0] ? cardOut(pool[0]) : null, recent: ruRecentCount(db, t) > 0 },
      nudge: ruNudgeOn(db) ? 'on' : 'off',
    }
  }
  const fail = (c: any, e: unknown) => {
    if (e instanceof RuError) return c.json({ error: e.message }, e.status)
    throw e
  }
  const body = async (c: any) => ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const idOf = (b: Record<string, unknown>) => (Number.isInteger(b.cardId) && (b.cardId as number) > 0 ? (b.cardId as number) : null)

  app.get('/api/russian', (c) => { const L = currentLang(db); return c.json({ ...state(now()), language: L && { code: L.code, name: L.name, spoken: L.spoken } }) })
  app.post('/api/russian/intro', async (c) => {
    const id = idOf(await body(c))
    if (!id) return c.json({ error: 'cardId required' }, 400)
    try { ruIntroduce(db, id, now()) } catch (e) { return fail(c, e) }
    deps?.topUp()
    return c.json(state(now()))
  })
  app.post('/api/russian/review', async (c) => {
    const b = await body(c)
    const id = idOf(b)
    if (!id) return c.json({ error: 'cardId required' }, 400)
    if (b.grade !== 'good' && b.grade !== 'again') return c.json({ error: 'grade must be good or again' }, 400)
    const surface = b.surface === undefined ? 'app' : b.surface
    if (surface !== 'app' && surface !== 'watch') return c.json({ error: 'surface must be app or watch' }, 400)
    const heard = typeof b.heard === 'string' && b.heard ? b.heard.slice(0, 200) : undefined
    try { ruReview(db, { cardId: id, grade: b.grade, surface, heard, drilled: b.drilled === true }, now()) } catch (e) { return fail(c, e) }
    deps?.topUp()
    return c.json(state(now()))
  })
  app.post('/api/russian/practice', async (c) => {
    const b = await body(c)
    const id = idOf(b)
    if (!id) return c.json({ error: 'cardId required' }, 400)
    if (b.grade !== 'good' && b.grade !== 'again') return c.json({ error: 'grade must be good or again' }, 400)
    const heard = typeof b.heard === 'string' && b.heard ? b.heard.slice(0, 200) : undefined
    try { ruPractice(db, { cardId: id, grade: b.grade, heard }, now()) } catch (e) { return fail(c, e) }
    return c.json(state(now()))
  })
  app.post('/api/russian/nudge', async (c) => {
    const b = await body(c)
    if (typeof b.on !== 'boolean') return c.json({ error: 'on must be true or false' }, 400)
    setRuNudge(db, b.on)
    return c.json(state(now()))
  })
  // Mic check: what he said, word by word, against the card. Writes nothing; the audio is not kept.
  app.post('/api/russian/check', bodyLimit({ maxSize: 2 * 1024 * 1024, onError: (c) => c.json({ error: 'audio too large' }, 413) }), async (c) => {
    const score = lang().azure ? deps?.score : undefined // Azure has no score for every language
    if ((!deps?.listen && !score) || learnSetting<LearnVoice>(db, 'learn_voice')?.mic === false) return c.json({ error: 'mic check is not available' }, 503)
    const b = await body(c)
    const id = idOf(b)
    if (!id) return c.json({ error: 'cardId required' }, 400)
    const mime = typeof b.mime === 'string' ? b.mime.split(';')[0].trim() : ''
    if (!['audio/webm', 'audio/ogg', 'audio/mp4'].includes(mime) || !AUDIO_EXT[mime]) return c.json({ error: 'mime must be audio/webm, audio/ogg or audio/mp4' }, 400)
    if (typeof b.audioBase64 !== 'string' || !b.audioBase64) return c.json({ error: 'audioBase64 required' }, 400)
    const from = Number.isInteger(b.from) && (b.from as number) > 0 ? (b.from as number) : 0
    const card = db.prepare('SELECT ru, sounds FROM ru_cards WHERE id = ?').get(id) as { ru: string; sounds: string | null } | undefined
    if (!card) return c.json({ error: 'no such card' }, 404)
    const audio = Buffer.from(b.audioBase64, 'base64')
    if (score) {
      const exp = ruWordCheck(card.ru, [], from) // the expected words (texts only)
      try {
        const sc = await score(audio, stripStress(exp.map((w) => w.text).join(' ')))
        console.log('ru-check', JSON.stringify({ card: id, from, by: 'azure', words: sc.map((w) => [w.word, w.acc, w.err]) })) // text and scores only, no audio
        if (!sc.length) return c.json({ heard: '', words: [] })
        if (sc.length === exp.length) return c.json({ heard: sc.map((w) => w.word).join(' '), words: exp.map((w, i) => ({ text: w.text, state: scoreState(sc[i]), sounds: wordSounds(card, w.text, from + i) })) })
      } catch (e) { console.log('ru-check azure failed, word check instead:', (e as Error).message) }
      if (!deps?.listen) return c.json({ error: "Couldn't check that. Try again." }, 502)
    }
    let r
    const hint = [...new Set(stripStress(card.ru).toLowerCase().split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{M}]+|[^\p{L}\p{M}]+$/gu, '')).filter(Boolean))]
    try { r = await deps!.listen!(audio, mime, hint) } catch { return c.json({ error: "Couldn't check that. Try again." }, 502) }
    const checked = r.words.length ? ruWordCheck(card.ru, r.words, from) : []
    console.log('ru-check', JSON.stringify({ card: id, from, heard: r.transcript, words: r.words.map((w) => [w.word, Math.round(w.confidence * 100)]), states: checked.map((w) => w.state) })) // text only, no audio: shows why a try failed (Robin 11-26)
    if (!r.words.length) return c.json({ heard: '', words: [] })
    return c.json({ heard: r.transcript, words: checked.map((w, i) => ({ ...w, sounds: wordSounds(card, w.text, from + i) })) })
  })
  app.get('/api/russian/audio/:id', (c) => {
    const s = say(Number(c.req.param('id')))
    const wav = s ? deps?.wav(s) : null
    if (!wav) return c.json({ error: 'no audio' }, 404)
    return new Response(new Uint8Array(wav), { headers: { 'content-type': 'audio/wav', 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' } })
  })
  app.get('/api/russian/cards', (c) => c.json(ruCards(db)))
  app.get('/api/russian/chat', (c) => c.json({ scripts: chatScripts(db, (s) => deps?.has(s) ?? false) }))
  // Practice only: the deck stays the review source of truth, so a finished chat is just a log line.
  app.post('/api/russian/chat/done', async (c) => {
    const b = await body(c)
    const count = (v: unknown) => Number.isInteger(v) && (v as number) >= 0
    if (typeof b.name !== 'string' || !b.name || !count(b.lines) || !count(b.misses)) return c.json({ error: 'name, lines and misses required' }, 400)
    console.log('ru-chat', JSON.stringify({ name: cut(b.name), lines: b.lines, misses: b.misses }))
    return c.json({ ok: true })
  })
  app.post('/api/russian/hide', async (c) => {
    const b = await body(c), id = idOf(b)
    if (!id) return c.json({ error: 'cardId required' }, 400)
    const r = db.prepare('UPDATE ru_cards SET suspended = ? WHERE id = ?').run(b.undo === true ? 0 : 1, id)
    if (!r.changes) return c.json({ error: 'no such card' }, 404)
    if (b.wrong === true || b.undo === true) wantAgain(db, id, b.undo !== true) // "This looks wrong": a later batch writes a new card for the meaning
    return c.json(state(now()))
  })
  app.post('/api/russian/later', async (c) => {
    const b = await body(c)
    const id = idOf(b)
    if (!id) return c.json({ error: 'cardId required' }, 400)
    try { ruLater(db, id, now(), b.undo === true) } catch (e) { return fail(c, e) }
    return c.json(state(now()))
  })
  app.get('/api/russian/pic/:file', (c) => {
    const file = deps?.stories?.picFile(c.req.param('file'))
    if (!file) return c.json({ error: 'not found' }, 404)
    return new Response(new Uint8Array(readFileSync(file)), { headers: { 'content-type': sniffImage(file) ?? 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' } })
  })
  // New story: his one-tap "I don't like this one" (or "make one" on a card with none). Owner only like every /api route (it can spend a picture).
  app.post('/api/russian/story', async (c) => {
    const id = idOf(await body(c))
    if (!id) return c.json({ error: 'cardId required' }, 400)
    if (!deps?.stories) return c.json({ error: 'stories are off' }, 503)
    if (deps.stories.renew(id) === 'none') return c.json({ error: 'no such card' }, 404)
    return c.json(state(now()))
  })
  // New picture: the same meaning drawn again; the story stays. Owner only like every /api route (it spends a picture).
  app.post('/api/russian/picture', async (c) => {
    const id = idOf(await body(c))
    if (!id) return c.json({ error: 'cardId required' }, 400)
    if (!deps?.stories) return c.json({ error: 'stories are off' }, 503)
    if (deps.stories.repicture(id) === 'none') return c.json({ error: 'no picture to redo on this card' }, 404)
    return c.json(state(now()))
  })
  // The watch only ever sees a test card, with the stress as a capital vowel.
  app.get('/api/watch/russian', (c) => {
    const n = ruNext(db, now())
    if (!n || n.mode !== 'test') return c.json({ card: null })
    return c.json({ card: { id: n.card.id, en: cut(n.card.en), ru: cut(capsStress(n.card.ru)), say: cut(soundsOf(n.card)) } })
  })
}
