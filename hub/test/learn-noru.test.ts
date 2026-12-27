// Gate (c): on a fresh Hub set to Spanish, or Greek, no served, spoken or bot line says "Russian".
import { afterEach, describe, expect, it } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { setLang } from '../src/learnLang.js'
import { createLearnMaker } from '../src/learnMake.js'
import { talkPrompt } from '../src/conversation.js'
import { TALK_PROMPT } from '../src/ai.js'
import * as drill from '../src/russianDrill.js'
import { ruNudgeTick } from '../src/russianNudge.js'
import { MOOD_BANK } from '../src/moodBank.js'
import { moodPrompt } from '../src/voiceMood.js'
import { httpBot, ok, CHAT } from './bot-http.js'

afterEach(() => setLang(null))

const env = (o: unknown) => JSON.stringify({ type: 'result', structured_output: o })
const fake = (letters: string) => {
  let n = 0
  return async (_a: string[], prompt: string) => {
    const i = JSON.parse(prompt) as { job: string; count: number; cards: { n: number; key: string }[]; topics?: { topic: string; count: number }[] }
    const topics = (i.topics ?? []).flatMap((t) => Array<string>(t.count).fill(t.topic))
    if (i.job === 'check') return env({ rows: i.cards.map((c) => ({ n: c.n, verdict: 'ok', why: '' })) })
    if (i.job === 'chats') return env({ chats: [1, 2].map((c) => ({ name: `Chat ${c}`, lines: [{ who: 'them', key: i.cards[0].key }, { who: 'you', key: i.cards[1].key }] })) })
    return env({ rows: Array.from({ length: i.count }, (_, k) => { n++; return { topic: topics[k], en: `m${n}`, text: `${letters[0]}${letters[Math.floor(n / 20)]}${letters[n % 20]}`, sounds: 'PAH' } }) })
  }
}

describe.each([
  ['es-ES', 'abcdefghijklmnopqrstuvwxyz', 'Spanish'],
  ['el', 'αβγδεζηθικλμνξοπρστυφχψω', 'Greek'],
])('a Hub set to %s', (code, letters, spoken) => {
  it('never says Russian', async () => {
    const db = openDb(':memory:')
    const made: Promise<void>[] = []
    const voice = async () => { db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('learn_voice', ?)").run(JSON.stringify({ sound: true, mic: true, note: null })) }
    const maker = createLearnMaker({ db, run: fake(letters), nowIso: () => new Date().toISOString(), voice })
    const app = createApi(db, { learn: { maker: () => ({ ...maker, start: () => (made.push(maker.start()), made.at(-1)!) }), voiceTest: voice, hello: () => {}, clip: () => null, alerts: () => false } })
    const r = await app.request('/api/learn/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, level: 'none', reasons: [], letters: false }) })
    expect(r.status).toBe(200)
    await Promise.all(made)

    const lines: string[] = []
    const learn = (await (await app.request('/api/learn')).json()) as Record<string, unknown>
    expect(learn).toMatchObject({ language: code, state: 'ready' })
    delete learn.languages // the picker's list names every language, Russian too
    lines.push(JSON.stringify(learn))
    for (const path of ['/api/russian', '/api/russian/cards', '/api/russian/chat']) {
      const got = await app.request(path); expect(got.status, path).toBe(200); lines.push(await got.text())
    }

    // every fixed desk line
    for (const [name, v] of Object.entries(drill)) {
      if (typeof v === 'string') lines.push(v)
      else if (/^(drillStart|drillNothing|objectUnknown)$/.test(name)) lines.push((v as () => string)())
    }
    // a prompt carries only 5 examples, so walk each pool: the first pick lands on line t
    const moods = (russian: boolean) => (Object.keys(MOOD_BANK) as (keyof typeof MOOD_BANK)[]).flatMap((m) => {
      const n = new Set(MOOD_BANK[m]).size
      return Array.from({ length: n }, (_, t) => { let first = true; return moodPrompt(m, {}, () => { const r = first ? (t + 0.5) / n : 0; first = false; return r }, russian) })
    })
    expect(moods(true).join('\n')).toContain('Russian') // positive control: the walk reaches those lines
    lines.push(...moods(false))

    // the bot, on the same cards
    const t = httpBot(() => ok())
    const cards = db.prepare('SELECT * FROM ru_cards').all() as Record<string, string | number | null>[]
    expect(cards.length).toBeGreaterThan(0)
    t.store.db.prepare("INSERT INTO settings (key, value) VALUES ('learn_language', ?)").run(code)
    let id = 1
    const cmd = (text: string) => t.bot.handleUpdate({ update_id: id++, message: { message_id: id, date: 0, chat: { id: CHAT, type: 'private' }, from: { id: CHAT, is_bot: false, first_name: 'J' }, text, entities: [{ type: 'bot_command', offset: 0, length: text.length }] } } as never)
    await cmd('/learn') // no cards yet
    const cols = Object.keys(cards[0])
    for (const c of cards) t.store.db.prepare(`INSERT INTO ru_cards (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((k) => c[k]))
    await cmd('/learn') // nothing due
    t.store.db.prepare("UPDATE ru_cards SET introduced_day = '2026-11-07', touched_at = '2026-11-07T09:00:00.000Z', due_at = '2026-11-10T09:00:00.000Z', fsrs = ?").run('{"due":"2026-11-10T09:00:00.000Z","stability":3,"difficulty":5,"elapsed_days":0,"scheduled_days":3,"reps":2,"lapses":0,"learning_steps":0,"state":2,"last_review":"2026-11-07T09:00:00.000Z"}')
    await cmd('/learn') // a due card
    const bot = t.http.map((h) => JSON.stringify(h.payload ?? {}))
    expect(t.http.filter((h) => h.method === 'sendMessage').length).toBeGreaterThanOrEqual(3)
    expect(bot.join('\n')).toContain(spoken)
    lines.push(...bot)

    // the reminder
    db.prepare("UPDATE ru_cards SET introduced_day = '2026-11-20', touched_at = '2026-11-20T09:00:00.000Z', due_at = '2026-12-30T09:00:00.000Z', fsrs = '{}'").run()
    db.prepare("INSERT INTO ru_reviews (card_id, grade, surface, at, day, first, retry) VALUES ((SELECT id FROM ru_cards LIMIT 1), 'good', 'web', '2026-11-20T10:00:00.000Z', '2026-11-20', 1, 0)").run()
    const sent: string[] = []
    await ruNudgeTick(db, '2026-11-20T10:21:00.000Z', async (p) => void sent.push(p.message))
    expect(sent).toHaveLength(1)
    lines.push(...sent)

    lines.push(talkPrompt()) // what he is told a misheard request means
    expect(drill.russianAsk(`${spoken} drill`)).toBe('drill')

    const all = lines.join('\n')
    expect(all).toContain(spoken) // positive control: these lines do name the language
    expect(lines.filter((l) => /russian/i.test(l.replace(/\/api\/russian|\/russian\b/g, '')))).toEqual([])
  })
})

// The state every new owner starts in, and the one after "Learn another language".
describe('a Hub with no language picked', () => {
  const learn = { maker: () => ({ start: async () => {}, stop: () => {}, resume: async () => {}, retry: async () => {}, topUp: async () => {}, busy: () => false }) as never, voiceTest: async () => {}, hello: () => {}, clip: () => null, alerts: () => false }
  it.each(['new', 'after a change'])('%s: never says Russian and asks to pick', async (when) => {
    const db = openDb(':memory:'), app = createApi(db, { learn })
    setLang(null) // as server.ts does at start
    if (when !== 'new') {
      setLang('es-ES'); db.prepare("INSERT INTO settings (key, value) VALUES ('learn_language', 'es-ES')").run()
      expect((await app.request('/api/learn/change', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(200)
    }
    const lines: string[] = [talkPrompt()]
    const state = (await (await app.request('/api/learn')).json()) as Record<string, unknown>
    expect(state).toMatchObject({ language: null, state: null, hello: null })
    delete state.languages
    lines.push(JSON.stringify(state))
    for (const path of ['/api/russian', '/api/russian/cards', '/api/russian/chat']) lines.push(await (await app.request(path)).text())
    const t = httpBot(() => ok())
    await t.bot.handleUpdate({ update_id: 1, message: { message_id: 1, date: 0, chat: { id: CHAT, type: 'private' }, from: { id: CHAT, is_bot: false, first_name: 'J' }, text: '/learn', entities: [{ type: 'bot_command', offset: 0, length: 6 }] } } as never)
    lines.push(...t.http.map((h) => JSON.stringify(h.payload ?? {})))
    expect(lines.join('\n')).toContain(drill.PICK_LINE) // positive control
    const sent: string[] = []
    await ruNudgeTick(db, '2026-11-20T10:21:00.000Z', async (p) => void sent.push(p.message))
    expect(sent).toEqual([])
    expect(drill.russianAsk('learn languages')).toBe('drill') // conversation.ts turns any ask into "pick" while none is picked
    expect(drill.russianAsk('language drill')).toBe('drill') // what the talk prompt names it
    expect(lines.filter((l) => /russian/i.test(l.replace(/\/api\/russian|\/russian\b/g, '')))).toEqual([])
  })
  it("a Russian learner's talk prompt is unchanged", () => { setLang('ru'); expect(talkPrompt()).toBe(TALK_PROMPT) })
})
