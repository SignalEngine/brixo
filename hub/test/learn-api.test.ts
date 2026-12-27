// "Learn languages": the routes and `hub learn`. A fake claude and a fake voice test.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApi } from '../src/api.js'
import { run } from '../src/cli.js'
import { openDb } from '../src/db.js'
import { setLang } from '../src/learnLang.js'
import { createLearnMaker } from '../src/learnMake.js'
import { createVoiceTest } from '../src/learnVoice.js'
import { seedBundledDeck } from '../src/russian.js'
import { join } from 'node:path'
import { USED_NOW, usedRussianDb } from './learn-used-db.js'

afterEach(() => { setLang('ru'); vi.unstubAllGlobals() })

const WORDS = 'abcdefghijklmnopqrstuvwxyz'
const word = (i: number) => `pa${WORDS[Math.floor(i / 26)]}${WORDS[i % 26]}`
const env = (o: unknown) => JSON.stringify({ type: 'result', structured_output: o })
let n = 0
const claude = async (_a: string[], prompt: string) => {
  const i = JSON.parse(prompt) as { job: string; count: number; cards: { n: number; key: string }[]; letters?: string[]; topics?: { topic: string; count: number }[]; again?: string[] }
  const topics = (i.topics ?? []).flatMap((t) => Array<string>(t.count).fill(t.topic))
  if (i.job === 'letters') return env({ rows: i.letters!.map((l) => { const sign = l.replace(/ /g, ''); return { letter: sign, sound: 'a in father', anchor: 'A as in car', word: sign.slice(-1).repeat(2), sounds: 'PAH', meaning: `letter word ${sign}` } }) })
  if (i.job === 'check') return env({ rows: i.cards.map((c) => ({ n: c.n, verdict: 'ok', why: '' })) })
  if (i.job === 'chats') return env({ chats: [1, 2].map((c) => ({ name: `Chat ${c}`, lines: [{ who: 'them', key: i.cards[0].key }, { who: 'you', key: i.cards[1].key }] })) })
  // Greek words for the Greek lessons: the code checks the script
  const greek = /"language":"Greek"/.test(prompt), say = (k: number) => (greek ? `πα${'αβγδεζηθικλμνξοπρστυφχψω'[Math.floor(k / 24) % 24]}${'αβγδεζηθικλμνξοπρστυφχψω'[k % 24]}` : word(k))
  return env({ rows: Array.from({ length: i.count }, (_, k) => ({ en: (++n, i.again?.[k] ?? `m${n}`), text: say(n), sounds: 'PAH', topic: topics[k] })) })
}

function hub(db = openDb(':memory:'), ai = claude) {
  const made: Promise<void>[] = []
  const voice = async () => { db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('learn_voice', ?)").run(JSON.stringify({ sound: true, mic: true, note: null })) }
  const maker = createLearnMaker({ db, run: ai, nowIso: () => new Date().toISOString(), voice, importRussian: () => seedBundledDeck(db, join(import.meta.dirname, '../russian/deck.tsv'), () => {}) })
  const learn = { maker: () => ({ ...maker, start: () => (made.push(maker.start()), made.at(-1)!), retry: () => (made.push(maker.retry()), made.at(-1)!), resume: () => (made.push(maker.resume()), made.at(-1)!) }), voiceTest: voice, hello: () => {}, clip: () => null, alerts: () => false }
  const app = createApi(db, { learn })
  const get = async () => (await app.request('/api/learn')).json() as Promise<Record<string, any>>
  const post = async (path: string, body?: unknown) => {
    const r = await app.request(`/api/learn/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })
    return { status: r.status, body: (await r.json()) as Record<string, any> }
  }
  return { db, app, learn, get, post, maker, done: () => Promise.all(made) }
}
const FR = { code: 'fr', level: 'none', reasons: [], letters: false }

describe('/api/learn', () => {
  it('nothing picked; start makes the lessons; /api/russian names the language', async () => {
    const h = hub()
    expect(await h.get()).toMatchObject({ language: null, state: null, shelved: [], made: 0 })
    expect((await h.post('start', FR)).body).toMatchObject({ language: 'fr', state: 'making' })
    expect((await h.post('start', FR)).status).toBe(409)
    await h.done()
    expect(await h.get()).toMatchObject({ state: 'ready', made: 30, sound: true, why: null })
    expect((await (await h.app.request('/api/russian')).json() as any).language).toEqual({ code: 'fr', name: 'French', spoken: 'French' })
  })

  it('400 on anything else, nothing written', async () => {
    const h = hub()
    for (const bad of [{ ...FR, code: 'ar' }, { ...FR, level: 'lots' }, { ...FR, reasons: ['fun'] }, { ...FR, letters: 'yes' }, { ...FR, note: 'x'.repeat(201) }]) expect((await h.post('start', bad)).status).toBe(400)
    expect((await h.get()).language).toBeNull()
    expect((await h.post('retry')).status).toBe(409)
  })

  it('an existing Russian learner: ready; change, French, change, back with every card', async () => {
    const h = hub(usedRussianDb())
    const before = h.db.prepare('SELECT * FROM ru_cards ORDER BY id').all()
    expect(await h.get()).toMatchObject({ language: 'ru', state: 'ready', shelved: [] })
    expect((await h.post('change')).body).toMatchObject({ language: null, shelved: ['ru'] })
    await h.post('start', FR); await h.done()
    await h.post('change')
    expect((await h.post('start', { code: 'ru' })).body).toMatchObject({ language: 'ru', state: 'ready', shelved: ['fr'] })
    expect(h.db.prepare('SELECT * FROM ru_cards ORDER BY id').all()).toEqual(before)
    expect((await h.post('start', { code: 'fr' })).body).toMatchObject({ language: 'fr', state: 'ready', made: 30, shelved: ['ru'] }) // straight over, no questions
    await h.post('change')
    expect((await h.get()).shelved).toEqual(['fr', 'ru']) // newest put away first: "Keep {old}"
  })

  it('Russian for a new owner: the bundled deck and the voice test, no claude', async () => {
    const h = hub(), was = n
    await h.post('start', { code: 'ru' }); await h.done()
    expect(await h.get()).toMatchObject({ language: 'ru', state: 'ready' })
    expect((await h.get()).made).toBeGreaterThan(100)
    expect(n).toBe(was)
  })

  it('seeded, never started Russian cards are deleted by another pick', async () => {
    const h = hub()
    seedBundledDeck(h.db, join(import.meta.dirname, '../russian/deck.tsv'), () => {})
    await h.post('start', FR); await h.done()
    expect((await h.get())).toMatchObject({ made: 30, shelved: [] })
  })

  it('a phrase of your own goes next in line; 5 asks a day', async () => {
    const h = hub()
    expect((await h.post('ask', { text: 'congratulations' })).status).toBe(409)
    await h.post('start', FR); await h.done()
    for (let i = 0; i < 5; i++) expect((await h.post('ask', { text: 'congratulations' })).body).toMatchObject({ added: 3 })
    expect((await h.post('ask', { text: 'more' })).status).toBe(429)
    const first = h.db.prepare('SELECT source, id FROM ru_cards ORDER BY pos LIMIT 3').all() as { id: number }[]
    expect(first.every((c) => c.id > 30)).toBe(true)
    expect((await h.post('for', { reasons: ['work'], note: 'a builder' })).status).toBe(200)
    expect((await h.post('ask', { text: 'x'.repeat(121) })).status).toBe(400)
  })

  it('a paired phone that is not the owner cannot write', async () => {
    const write = async (callers: { login: string; ips: string[] } | undefined, p: string) => {
      const app = createApi(openDb(':memory:'), { learn: hub().learn, rootPeer: () => false, paired: () => true, stackCallers: callers })
      return (await app.request(`/api/learn/${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status
    }
    for (const p of ['start', 'retry', 'voice', 'change', 'ask', 'for']) {
      expect(await write({ login: 'me@github', ips: ['100.1.1.1'] }, p)).toBe(403)
      if (p !== 'voice') expect(await write(undefined, p)).not.toBe(403) // the control: the owner's own phone gets through
    }
  })
})

describe('what the routes leave alone', () => {
  it('the voice test found no ear: /api/russian/check answers 503', async () => {
    const db = usedRussianDb()
    const app = createApi(db, { russian: { listen: async () => [], score: async () => null } as never })
    const check = () => app.request('/api/russian/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect((await check()).status).toBe(400) // the control: with a mic it gets as far as reading the body
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('learn_voice', ?)").run(JSON.stringify({ sound: true, mic: false, note: null }))
    expect((await check()).status).toBe(503)
  })

  it('change while making: the late answer is thrown away', async () => {
    let release = () => {}, asked = 0
    const gate = new Promise<void>((r) => (release = r))
    const h = hub(openDb(':memory:'), async (a, p) => { asked++; await gate; return claude(a, p) })
    await h.post('start', FR)
    expect((await h.post('change')).body).toMatchObject({ language: null })
    release(); await h.done()
    expect(asked).toBeGreaterThan(0)
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM ru_cards').get()).toEqual({ n: 0 })
    expect((await h.get()).state).toBeNull()
  })

  it('away while making, then back: the lessons carry on, never stuck at making', async () => {
    let release = () => {}, hold = true
    const gate = new Promise<void>((r) => (release = r))
    const h = hub(openDb(':memory:'), async (a, p) => { if (hold) await gate; return claude(a, p) })
    await h.post('start', FR)
    await h.post('change')
    hold = false
    expect((await h.post('start', { code: 'fr' })).status).toBe(200)
    release(); await h.done()
    expect(await h.get()).toMatchObject({ language: 'fr', state: 'ready', made: 30 })
  })

  it('"This looks wrong": hidden, Undo brings it back, and the next batch is asked to write the meaning again', async () => {
    const seen: string[][] = []
    const h = hub(openDb(':memory:'), async (a, p) => { const i = JSON.parse(p); if (i.job === 'phrases') seen.push(i.again); return claude(a, p) })
    await h.post('start', FR); await h.done()
    const card = h.db.prepare('SELECT id, en FROM ru_cards ORDER BY pos LIMIT 1').get() as { id: number; en: string }
    const hide = (b: object) => h.app.request('/api/russian/hide', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cardId: card.id, ...b }) })
    const hidden = () => (h.db.prepare('SELECT suspended AS s FROM ru_cards WHERE id = ?').get(card.id) as { s: number }).s
    await hide({ wrong: true }); await hide({ undo: true })
    expect(hidden()).toBe(0)
    seen.length = 0; await h.maker.topUp(); expect(seen[0]).toEqual([])
    await hide({ wrong: true }); expect(hidden()).toBe(1)
    seen.length = 0; await h.maker.topUp(); expect(seen[0]).toEqual([card.en])
    expect((h.db.prepare("SELECT value FROM settings WHERE key = 'learn_redo'").get() as { value: string }).value).toBe('[]') // asked for once only
  })

  it('the page gets what it draws from: voiced, started, the answers, the made credit', async () => {
    const h = hub(openDb(':memory:'), claude)
    await h.post('start', FR); await h.done()
    expect(await h.get()).toMatchObject({ voiced: true, started: false, ask: { reasons: ['chat'] } })
    const r = await (await h.app.request('/api/russian')).json() as { credit: string }
    expect(r.credit).toBe('Your AI made these lessons and a second pass checked them. They can still have mistakes.')
    h.db.prepare("UPDATE ru_cards SET introduced_day = '2026-12-27' WHERE pos = (SELECT MIN(pos) FROM ru_cards)").run()
    expect((await h.get()).started).toBe(true)
  })

  it('the hourly tick for a Russian learner or no language: no claude call, nothing written', async () => {
    for (const db of [usedRussianDb(), openDb(':memory:')]) {
      let asked = 0
      const h = hub(db, async (a, p) => (asked++, claude(a, p)))
      const rows = () => [db.prepare('SELECT * FROM settings ORDER BY key').all(), db.prepare('SELECT COUNT(*) AS n FROM ru_cards').get()]
      const before = rows()
      await h.maker.topUp(); await h.maker.retry()
      expect(asked).toBe(0); expect(rows()).toEqual(before); expect((await h.get()).why).toBeNull()
    }
  })
})

describe('hub learn', () => {
  const cli = async (h: ReturnType<typeof hub>, ...argv: string[]) => {
    vi.stubGlobal('fetch', async (u: string, o: RequestInit) => h.app.request(new URL(u).pathname, o))
    const out: string[] = []
    const code = await run(['learn', ...argv], 'http://hub.test', (s) => out.push(s), (s) => out.push(s), { HUB_OWNER_LOGIN: 'me@x' })
    return { code, text: out.join('\n') }
  }
  it('G7: hub learn Greek with no flags ends ready, letters too', async () => {
    const h = hub()
    expect((await cli(h, 'Greek')).code).toBe(0)
    await h.done()
    expect(await h.get()).toMatchObject({ language: 'el', state: 'ready', made: 54, letterCount: 24 })
    expect((await h.get()).languages.find((l: { code: string }) => l.code === 'ko')).toMatchObject({ letters: true, letterCount: 24 })
  })
  it('lists, asks which Spanish, says no to the unknown, starts, reports', async () => {
    const h = hub()
    expect((await cli(h)).text).toContain('Vietnamese')
    expect(await cli(h, 'spanish')).toEqual({ code: 1, text: 'Pick one:\nSpanish (Latin America)\nSpanish (Spain)' })
    expect((await cli(h, 'Klingon')).text).toMatch(/^I can't teach that one yet\. These work: Bulgarian, /)
    const s = await cli(h, 'FRENCH', '--for', 'travel,work', '--note', 'hi')
    expect(s.code).toBe(0)
    expect(s.text).toContain('Look at it any time: hub learn status')
    await h.done()
    expect((await cli(h, 'status')).text).toContain('French: ready, 30 cards.')
    expect((await cli(h, 'french', '--level', 'lots')).code).toBe(2)
  })
})

/** Every row of the cards and every setting. */
const everything = (db: ReturnType<typeof openDb>) => ['SELECT * FROM ru_cards ORDER BY id', 'SELECT * FROM ru_reviews ORDER BY id', 'SELECT key, value FROM settings ORDER BY key'].map((q) => db.prepare(q).all())
const tick = () => new Promise((r) => setTimeout(r, 20))
const ES = { ...FR, code: 'es-ES' }
/** French is ready and put away, Spanish is being made and its batch of 20 is held. */
async function heldSpanish() {
  let release = () => {}, reject = (_e: unknown) => {}, hold = false
  const gate = new Promise<void>((a, b) => { release = a; reject = b })
  gate.catch(() => {})
  const h = hub(openDb(':memory:'), async (a, p) => { if (hold && JSON.parse(p).count === 20) await gate; return claude(a, p) })
  await h.post('start', FR); await h.done()
  const before = everything(h.db)
  await h.post('change')
  hold = true
  await h.post('start', ES); await tick()
  return { ...h, before, release: () => { hold = false; release() }, reject }
}

describe('final review fixes', () => {
  it('U1: a usage limit that lands after the change to Russian writes nothing', async () => {
    const h = await heldSpanish()
    await h.post('change')
    await h.post('start', { code: 'ru' }); await tick()
    const before = everything(h.db), page = await h.get()
    expect(page).toMatchObject({ language: 'ru', state: 'ready', voiced: true })
    h.reject(Object.assign(new Error('exit 1'), { why: 'usage limit' })); await h.done(); await tick()
    expect(everything(h.db)).toEqual(before)
    expect(await h.get()).toEqual(page)
  })

  it('U3: a saved language can be picked while lessons are being made; the unfinished one carries on', async () => {
    const h = await heldSpanish()
    expect((await h.get()).state).toBe('making')
    const r = await h.post('start', { code: 'fr' })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ language: 'fr', state: 'ready' })
    expect(everything(h.db)).toEqual(h.before)
    h.release()
    expect((await h.post('start', { code: 'es-ES' })).status).toBe(200)
    await h.done()
    expect(await h.get()).toMatchObject({ language: 'es-ES', state: 'ready', made: 30 })
  })

  it('U9: the picked one cannot be restored: the old one is live again, every row equal, and still being made', async () => {
    const h = await heldSpanish()
    h.db.prepare("UPDATE learn_shelf SET json = ? WHERE lang = 'fr'").run(JSON.stringify({ cards: [{ no_such_column: 1 }], reviews: [], rejects: [], settings: [] }))
    const before = everything(h.db)
    const r = await h.post('start', { code: 'fr' })
    expect(r).toMatchObject({ status: 409, body: { error: 'Nothing was changed.' } })
    expect((await h.get()).language).toBe('es-ES')
    expect(everything(h.db)).toEqual(before)
    h.release(); await h.done()
    expect(await h.get()).toMatchObject({ language: 'es-ES', state: 'ready', made: 30 })
  })

  it('U8: one voice test at a time', async () => {
    const h = hub()
    await h.post('start', ES); await h.done()
    const said: string[] = []
    const voiceTest = createVoiceTest({ db: h.db, record: async (s) => { said.push(s); await tick() }, pcm: (s) => Buffer.from(s), listen: async (w) => w.subarray(44).toString() })
    const app = createApi(h.db, { learn: { ...h.learn, voiceTest } })
    const test = () => app.request('/api/learn/voice', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    const [one, two] = await Promise.all([test(), test()])
    expect([one.status, two.status]).toEqual([200, 409])
    expect(await two.json()).toEqual({ error: 'Still testing the voice.' })
    expect(said).toHaveLength(3)
    expect((await test()).status).toBe(200) // and the next one may run
  })
})
