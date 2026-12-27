// Learn languages, plan task 7: what is heard, said and sent in another language. Russian stays as it is.
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { createClaudeCliAi } from '../src/ai.js'
import { fluxUrl } from '../src/conversation.js'
import { openDb } from '../src/db.js'
import { FEATURE_NAME, botFeature } from '../src/features.js'
import { setLang, langByCode } from '../src/learnLang.js'
import { ruAddObject, ruImport } from '../src/russian.js'
import { chatScripts, CHAT_SCRIPTS } from '../src/russianChat.js'
import { drillNothing, drillStart, objectUnknown, russianAsk } from '../src/russianDrill.js'
import { ruNudgeTick } from '../src/russianNudge.js'
import { createStoryWriter, MEANING_PROMPT, parseStory, STORY_PROMPT } from '../src/russianStories.js'
import { moodPrompt } from '../src/voiceMood.js'
import { httpBot, ok, CHAT } from './bot-http.js'

afterEach(() => setLang(null))
const golden = JSON.parse(readFileSync('test/fixtures/story-prompts.json', 'utf8'))
const card = (key: string, en: string, ru: string) => ({ key, kind: 'phrase', pos: 1, en, ru, note: null, source: 't' })

describe('asks', () => {
  it.each(['Spanish', "let's do some Spanish practice", 'language drill', 'start my language lesson', 'language practice', 'learn languages', 'Jarvis, learn languages'])('"%s" starts the drill', (w) => {
    setLang('es-ES'); expect(russianAsk(w)).toBe('drill')
  })
  it('the object game takes the spoken name, and another language goes to the model', () => {
    setLang('es-ES')
    expect(russianAsk("what's this in Spanish")).toBe('object')
    expect(russianAsk('Russian')).toBeNull(); expect(russianAsk('is Spanish hard')).toBeNull(); expect(russianAsk('language')).toBeNull()
    setLang('pt-BR'); expect(russianAsk('Portuguese')).toBe('drill')
  })
  it('"teach me X" asks him to pick', () => {
    expect(russianAsk('teach me Spanish')).toBe('pick'); expect(russianAsk('Brixo, teach me some Greek')).toBe('pick')
    expect(russianAsk('teach me to cook')).toBeNull()
  })
  it('the drill lines take the name; Russian is as before', () => {
    expect(drillStart()).toBe('Russian drill, up to 5 minutes. I say it in English, you say it in Russian. You have 8 seconds each. Say stop any time.')
    setLang('el')
    expect(drillStart()).toBe('Greek drill, up to 5 minutes. I say it in English, you say it in Greek. You have 8 seconds each. Say stop any time.')
    expect(drillNothing()).toBe('No Greek phrases are ready. Open Greek in the Hub app.')
    expect(objectUnknown()).toBe("I can't name that one in Greek yet.")
  })
  it('the listening keyterm is the spoken name: Russian byte for byte, none with no language', () => {
    const today = 'wss://api.deepgram.com/v2/listen?model=flux-general-en&encoding=linear16&sample_rate=16000&keyterm=Brixo&keyterm=Jarvis&keyterm=stop&keyterm=timer&keyterm=minute&keyterm=Russian&eot_threshold=0.9'
    expect(fluxUrl('Russian')).toBe(today)
    expect(fluxUrl('Greek')).toBe(today.replace('Russian', 'Greek'))
    expect(fluxUrl(null)).toBe(today.replace('&keyterm=Russian', ''))
  })
  it('the feature is called Learn languages and /learn belongs to it', () => {
    expect(FEATURE_NAME.language).toBe('Learn languages')
    expect(botFeature('/learn', undefined)).toBe('language')
  })
})

describe('bot and nudge', () => {
  const rig = () => {
    const t = httpBot(() => ok())
    let id = 1
    const cmd = (text: string) => t.bot.handleUpdate({ update_id: id++, message: { message_id: id, date: 0, chat: { id: CHAT, type: 'private' }, from: { id: CHAT, is_bot: false, first_name: 'J' }, text, entities: [{ type: 'bot_command', offset: 0, length: text.length }] } } as never)
    const last = () => t.http.filter((h) => h.method === 'sendMessage').at(-1)!.payload.text as string
    return { ...t, cmd, last }
  }
  it('/learn with no language asks him to pick one', async () => {
    const t = rig(); await t.cmd('/learn')
    expect(t.last()).toBe('Pick a language first. Open Learn languages in the Hub app.')
  })
  it('/learn and its texts use the language name', async () => {
    const t = rig(); setLang('es-ES')
    t.store.db.prepare("INSERT INTO settings (key, value) VALUES ('learn_language', 'es-ES')").run()
    await t.cmd('/learn'); expect(t.last()).toBe('No Spanish cards yet.')
    ruImport(t.store.db, [card('es-ES:phrase:hola', 'hello', 'hola')], 'plain', '2026-11-01T09:00:00Z')
    t.store.db.prepare("UPDATE ru_cards SET introduced_day = '2026-11-07', touched_at = '2026-11-07T09:00:00.000Z', fsrs = ?, due_at = '2026-11-10T09:00:00.000Z'").run('{"due":"2026-11-10T09:00:00.000Z","stability":3,"difficulty":5,"elapsed_days":0,"scheduled_days":3,"reps":2,"lapses":0,"learning_steps":0,"state":2,"last_review":"2026-11-07T09:00:00.000Z"}')
    await t.cmd('/learn'); expect(t.last()).toBe('Say it in Spanish:\nhello')
  })
  it('the reminder names the language', async () => {
    const db = openDb(':memory:'); setLang('es-ES')
    ruImport(db, [card('es-ES:phrase:hola', 'hello', 'hola')], 'plain', '2026-11-01T09:00:00Z')
    db.prepare("UPDATE ru_cards SET introduced_day = '2026-11-20', touched_at = '2026-11-20T09:00:00.000Z', due_at = '2026-12-30T09:00:00.000Z', fsrs = '{}'").run()
    db.prepare("INSERT INTO ru_reviews (card_id, grade, surface, at, day, first, retry) VALUES (1, 'good', 'web', '2026-11-20T10:00:00.000Z', '2026-11-20', 1, 0)").run()
    const sent: string[] = []
    await ruNudgeTick(db, '2026-11-20T10:21:00.000Z', async (p) => void sent.push(p.message))
    expect(sent).toEqual([expect.stringMatching(/^Spanish: 2-minute practice\./)])
  })
})

describe('moods, chats, object, stories', () => {
  const all = (russian: boolean) => { const seen = new Set<string>(); for (const m of ['rude', 'grumpy', 'cheeky'] as const) for (let i = 0; i < 400; i++) seen.add(moodPrompt(m, {}, Math.random, russian)); return [...seen].join('\n') }
  it('Russian keeps its two mood lines; else the two neutral ones', () => {
    expect(all(true)).toContain('Russian practice?'); expect(all(true)).toContain('Russian, is it?')
    const other = all(false)
    expect(other).not.toContain('Russian')
    expect(other).toContain('Language practice? Fucking hell, fine. There. Bilingual. Happy?')
    expect(other).toContain("Languages, is it? Look at you, all international. Next you'll find the bins on bin day.")
  })
  it('another language plays the chats made with its lessons', () => {
    const db = openDb(':memory:'); setLang('es-ES')
    ruImport(db, [card('es-ES:phrase:hola', 'hello', 'hola')], 'plain', '2026-11-01T09:00:00Z')
    db.prepare("UPDATE ru_cards SET introduced_day = '2026-11-20'").run()
    expect(chatScripts(db, () => false)).toEqual([])
    const made = [{ name: 'Hello', lines: [{ who: 'them', key: 'es-ES:phrase:hola' }, { who: 'you', key: 'es-ES:phrase:hola' }] }]
    db.prepare("INSERT INTO settings (key, value) VALUES ('learn_chats', ?)").run(JSON.stringify(made))
    expect(chatScripts(db, () => false).map((s) => s.name)).toEqual(['Hello'])
    setLang(null); expect(chatScripts(db, () => false)).toEqual([]); expect(CHAT_SCRIPTS).toHaveLength(3)
  })
  it('the object game names in the language, checked by script, with no noun list', async () => {
    let asked = ''
    const ai = (o: object) => createClaudeCliAi(async (args) => { asked = args[args.indexOf('--system-prompt') + 1]; return JSON.stringify({ type: 'result', is_error: false, structured_output: o }) })
    setLang('el')
    expect(await ai({ en: 'a cup', ru: 'ένα φλιτζάνι', sounds: 'EH-na flee-DZA-nee' }).nameObject(Buffer.from('x'), langByCode('el'))).toEqual({ en: 'a cup', ru: 'ένα φλιτζάνι', sounds: 'EH-na flee-DZA-nee' })
    expect(asked).toContain('Greek'); expect(asked).not.toContain('Russian')
    expect(await ai({ en: 'a cup', ru: 'cup', sounds: 'kup' }).nameObject(Buffer.from('x'), langByCode('el'))).toBeNull()
    expect(await ai({ en: 'a cup', ru: 'φλιτζάνι', sounds: null }).nameObject(Buffer.from('x'), langByCode('el'))).toBeNull()
    const db = openDb(':memory:')
    const c = ruAddObject(db, { en: 'a cup', ru: 'φλιτζάνι', sounds: 'flee-DZA-nee' }, new Map(), 'plain', '2026-11-20T10:00:00.000Z')
    expect(c).toMatchObject({ ru: 'φλιτζάνι', say: 'φλιτζάνι', sounds: 'flee-DZA-nee' })
    expect((db.prepare('SELECT key, sounds FROM ru_cards').get())).toMatchObject({ key: 'el:obj:φλιτζάνι', sounds: 'flee-DZA-nee' })
  })
  it('the Russian story and picture prompts are byte for byte as before', () => {
    expect(STORY_PROMPT).toBe(golden.STORY_PROMPT); expect(MEANING_PROMPT).toBe(golden.MEANING_PROMPT)
  })
  it('another language gets its own name and examples, never Russian', async () => {
    let sys = '', input = ''
    setLang('el')
    const write = createStoryWriter(async (args, stdin) => { sys = args[args.indexOf('--system-prompt') + 1]; input = stdin; return JSON.stringify({ type: 'result', is_error: true }) })
    await write({ kind: 'phrase', english: 'a cup', russian: 'φλιτζάνι', sounds: 'flee-DZA-nee', focus: null, known: [], avoid: [] })
    expect(sys).toContain('Greek flashcard'); expect(sys).not.toMatch(/Russian|Cyrillic|privet|spasibo|zdravstv|"letter"/i); expect(sys).not.toContain('{language}')
    expect(JSON.parse(input)).toMatchObject({ text: 'φλιτζάνι' }); expect(input).not.toContain('russian')
  })
  it('a story in the language\'s own script is refused', () => {
    setLang('el')
    const story = { word: 'φλιτζάνι', chunks: [{ english: 'FLEa' }], story: 'A FLEa drowns in my [cup] at the office desk.', picture_prompt: 'A flea drowning in a mug on an office desk, a man looking.', meaning_prompt: '' }
    expect(parseStory(story, 'φλιτζάνι')).not.toBeNull()
    expect(parseStory({ ...story, story: 'A FLEa drowns in my φλιτζάνι [cup] at the desk.' }, 'φλιτζάνι')).toBeNull()
  })
})
