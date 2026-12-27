// "Learn languages": pick, start, try again, test the voice, change. The lesson routes themselves stay /api/russian*.
import type { Hono } from 'hono'
import type { DatabaseSync } from 'node:sqlite'
import { hostname } from 'node:os'
import { localDay } from './day.js'
import { currentLang, lang, langByCode, LANGS, setLang, letterCount } from './learnLang.js'
import { learnPaused, learnSetting, learnState, type createLearnMaker, type LearnAsk, type LearnTopUp } from './learnMake.js'
import { dropSeeded, restore, shelve, shelved } from './learnShelf.js'
import type { LearnVoice } from './learnVoice.js'

export type LearnApiDeps = {
  maker(): ReturnType<typeof createLearnMaker>
  voiceTest(): Promise<void>
  hello(say: string): void // record the hello word, when there is a voice
  clip(say: string): Buffer | null // a saved clip as WAV
  alerts(): boolean // Phone alerts are on
}

const REASONS = ['travel', 'family', 'work', 'chat']
const ASKS_A_DAY = 5

export function addLearnRoutes(app: Hono, db: DatabaseSync, deps: LearnApiDeps) {
  const put = (key: string, value: string) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
  const now = () => new Date().toISOString()
  const making = () => learnState(db)?.state === 'making'
  const cards = () => (db.prepare('SELECT COUNT(*) AS n FROM ru_cards').get() as { n: number }).n

  const state = () => {
    const L = currentLang(db), s = learnState(db), v = learnSetting<LearnVoice>(db, 'learn_voice')
    // an existing learner has a language and no wizard settings: ready, with the voice as it was checked by hand
    const gate = (db.prepare("SELECT value FROM settings WHERE key = 'ru_voice_gate'").get() as { value: string } | undefined)?.value === 'pass'
    return {
      language: L?.code ?? null,
      languages: LANGS.map((l) => ({ code: l.code, name: l.name, spoken: l.spoken, letters: l.letters, letterCount: letterCount(l.code) })),
      letterCount: L ? letterCount(L.code) : 0,
      state: L ? (s?.state ?? 'ready') : null,
      sound: v ? v.sound : !!L && gate, mic: v ? v.mic : !!L, note: v?.note ?? null,
      voiced: !!v || (!!L && s === null), started: !!db.prepare('SELECT 1 FROM ru_cards WHERE introduced_day IS NOT NULL LIMIT 1').get(), ask: learnSetting<LearnAsk>(db, 'learn_ask') ?? null,
      shelved: shelved(db), made: L ? cards() : 0, step: s?.step ?? null, why: L ? learnPaused(db) : null,
      hello: L ? { ...L.hello, clip: !!deps.clip(L.hello.word) } : null,
      computer: hostname(), alerts: deps.alerts(),
    }
  }
  const run = (job: Promise<unknown>) => void job.catch((e) => console.error('learn job failed', e instanceof Error ? e.message : 'error'))
  const body = async (c: { req: { json(): Promise<unknown> } }) => (await c.req.json().catch(() => null) ?? {}) as Record<string, unknown>

  /** The answers of the wizard, or null when anything is wrong. */
  const answers = (b: Record<string, unknown>): LearnAsk | null => {
    const note = b.note ?? ''
    if ((b.level !== 'none' && b.level !== 'some') || typeof b.letters !== 'boolean' || typeof note !== 'string' || note.length > 200) return null
    if (!Array.isArray(b.reasons) || !b.reasons.every((r) => REASONS.includes(r as string))) return null
    return { level: b.level, reasons: b.reasons.length ? [...new Set(b.reasons as string[])] : ['chat'], letters: b.letters, note: note.trim() }
  }

  app.get('/api/learn', (c) => c.json(state()))
  app.get('/api/learn/hello', (c) => {
    const L = currentLang(db), wav = L && deps.clip(L.hello.word)
    return wav ? c.body(new Uint8Array(wav), 200, { 'content-type': 'audio/wav' }) : c.json({ error: 'no clip' }, 404)
  })

  app.post('/api/learn/start', async (c) => {
    const b = await body(c)
    const L = typeof b.code === 'string' ? langByCode(b.code) : undefined
    if (!L) return c.json({ error: 'unknown language' }, 400)
    const saved = shelved(db).includes(L.code)
    const bare = saved || L.code === 'ru' // no questions: its lessons exist already
    const ask = bare ? { level: 'none', reasons: ['chat'], letters: false, note: '' } : answers(b)
    if (!ask) return c.json({ error: 'level, reasons and letters are required; note is at most 200 characters' }, 400)
    if (making() && !saved) return c.json({ error: 'Still making lessons.' }, 409)
    let current = currentLang(db)?.code
    if (current === L.code) return c.json(state())
    deps.maker().stop()
    try {
      // cards with reviews but none introduced: still progress, so it is put away as Russian
      if (!current && L.code !== 'ru' && cards() && !dropSeeded(db)) { put('learn_language', 'ru'); current = 'ru' }
      if (current) shelve(db, now())
      setLang(L.code)
      if (saved) { restore(db, L.code); run(deps.maker().resume()); return c.json(state()) }
    } catch (e) {
      // the old one was put away already: bring it back, with its making, so that "Nothing was changed." is true
      const back = !!current && !cards() && restore(db, current!)
      setLang(currentLang(db)?.code ?? null) // before resume(): it writes in the live language
      if (back) run(deps.maker().resume())
      return c.json({ error: (e as Error).message }, 409)
    }
    put('learn_language', L.code)
    if (L.code !== 'ru') put('learn_ask', JSON.stringify(ask))
    deps.hello(L.hello.word)
    run(deps.maker().start())
    return c.json(state())
  })

  app.post('/api/learn/retry', (c) => {
    const failed = learnState(db)?.state === 'failed' || !!learnSetting<LearnTopUp>(db, 'learn_topup')?.why
    if (!failed || !currentLang(db)) return c.json({ error: 'Nothing to try again.' }, 409)
    run(deps.maker().retry())
    return c.json(state())
  })

  let testing = false
  app.post('/api/learn/voice', async (c) => {
    if (making() || deps.maker().busy()) return c.json({ error: 'Still making lessons.' }, 409)
    if (testing) return c.json({ error: 'Still testing the voice.' }, 409)
    testing = true
    try { await deps.voiceTest() } catch (e) {
      console.error('voice test failed', e instanceof Error ? e.message : 'error')
      return c.json({ error: 'Something went wrong.' }, 502)
    } finally { testing = false }
    return c.json(state())
  })

  app.post('/api/learn/change', (c) => {
    deps.maker().stop() // a job still running is thrown away
    try { shelve(db, now()) } catch (e) { return c.json({ error: (e as Error).message }, 409) }
    setLang(null)
    return c.json(state())
  })

  app.post('/api/learn/for', async (c) => {
    const b = await body(c), old = learnSetting<LearnAsk>(db, 'learn_ask')
    if (!old) return c.json({ error: 'No lessons to change.' }, 409)
    const next = answers({ level: old.level, letters: old.letters, reasons: b.reasons, note: b.note })
    if (!next) return c.json({ error: 'reasons are required; note is at most 200 characters' }, 400)
    put('learn_ask', JSON.stringify(next))
    return c.json(state())
  })

  app.post('/api/learn/ask', async (c) => {
    const { text } = await body(c)
    if (typeof text !== 'string' || !text.trim() || text.length > 120) return c.json({ error: 'text is required, at most 120 characters' }, 400)
    if (!currentLang(db) || lang().code === 'ru' || learnState(db)?.state !== 'ready') return c.json({ error: 'Your lessons are not ready for this yet.' }, 409)
    const today = localDay(now()), used = learnSetting<{ day: string; n: number }>(db, 'learn_asks')
    const n = used?.day === today ? used.n : 0
    if (n >= ASKS_A_DAY) return c.json({ error: `That is ${ASKS_A_DAY} for today. Ask again tomorrow.` }, 429)
    const job = deps.maker().ask(text.trim())
    if (!job) return c.json({ error: 'Still making lessons. Try again in a minute.' }, 409)
    put('learn_asks', JSON.stringify({ day: today, n: n + 1 }))
    return c.json(await job)
  })
}
