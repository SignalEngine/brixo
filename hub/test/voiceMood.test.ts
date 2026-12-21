import { describe, expect, it } from 'vitest'
import { createClaudeCliAi, SPEAK_PROMPT, TALK_PROMPT, type RunClaude } from '../src/ai.js'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { MOOD_FLOOR, MOOD_TIMING, MOOD_VOICE, moodAsk, moodInput, moodLine, moodPrompt } from '../src/voiceMood.js'
import { MOOD_BANK } from '../src/moodBank.js'

describe('moodAsk: a mood command as the whole utterance', () => {
  it.each([
    ['be cheeky', 'cheeky'], ['Be grumpy.', 'grumpy'], ['be rude', 'rude'], ['be mean', 'rude'],
    ['go into cheeky mode', 'cheeky'], ['switch to grumpy mode', 'grumpy'], ['turn on rude mode', 'rude'], ['mean mode', 'rude'], ['cheeky mode on', 'cheeky'], ['grumpy mode', 'grumpy'],
    ['back to normal', 'normal'], ['go back to normal', 'normal'], ['turn off grumpy mode', 'normal'], ['rude mode off', 'normal'], ['be grumpy please', 'grumpy'], ['back to normal please', 'normal'], ['normal mode', 'normal'],
    ['stop being cheeky', 'normal'], ['stop being grumpy', 'normal'], ['stop being rude', 'normal'], ['stop being mean', 'normal'],
    ['Brixo, be grumpy', 'grumpy'], ['Hey Brixo, back to normal.', 'normal'], ['Jarvis, be rude', 'rude'],
  ])('"%s" -> %s', (w, m) => { expect(moodAsk(w)).toBe(m) })
  it.each(['why are you grumpy', 'are you being rude', 'what does cheeky mean', 'normal', 'grumpy', 'be grumpy with the cat', 'what is rude mode', 'be nice', 'be nice again', 'be normal', ''])('"%s" is not a mood ask', (w) => { expect(moodAsk(w)).toBeNull() })
})

describe('mood line', () => {
  it('normal adds nothing; every mood carries the safety floor', () => {
    expect(moodLine('normal')).toBe('')
    for (const m of ['cheeky', 'grumpy', 'rude'] as const) {
      expect(moodLine(m)).toContain(MOOD_VOICE[m])
      expect(moodLine(m)).toContain(MOOD_FLOOR)
    }
  })
  it('both spoken prompts let the mood override the tone rules', () => {
    for (const [p, from] of [[TALK_PROMPT, 'the context has a mood'], [SPEAK_PROMPT, 'input.mood is set']]) expect(p).toContain(`If ${from}, it overrides the tone rules in Voice (how often to joke, "never mean", "never tell him off"); every other rule still holds.`)
  })
  it('speak input has the mood when one is set and no mood key when normal', async () => {
    const sent: string[] = []
    const run: RunClaude = async (_args, input) => { sent.push(input); return JSON.stringify({ is_error: false, result: 'Fine.' }) }
    const ai = createClaudeCliAi(run)
    const rude = moodInput('rude')
    await ai.speak({ heard: 'a', reply: 'b', now: 'n', ...rude })
    await ai.speak({ heard: 'a', reply: 'b', now: 'n', ...moodInput('normal') })
    expect(JSON.parse(sent[0])).toEqual({ heard: 'a', reply: 'b', now: 'n', ...rude })
    expect(JSON.parse(sent[1])).toEqual({ heard: 'a', reply: 'b', now: 'n' })
  })

  it('passes a complete prompt override to speak', async () => {
    const sent: string[] = []
    const run: RunClaude = async (_args, input) => { sent.push(input); return JSON.stringify({ is_error: false, result: 'Fine.' }) }
    const ai = createClaudeCliAi(run)
    await ai.speak({ heard: 'a', reply: 'b', now: 'n', ...moodInput('rude', 'custom full prompt') })
    expect(JSON.parse(sent[0])).toMatchObject({ mood: 'custom full prompt' })
  })
})

describe('moodPrompt', () => {
  it('normal adds nothing; every mood keeps the safety floor', () => {
    expect(moodPrompt('normal')).toBe('')
    for (const m of ['rude', 'grumpy', 'cheeky'] as const) expect(moodPrompt(m)).toContain(MOOD_FLOOR)
  })

  it('chooses five distinct tone examples from the bank and liked lines', () => {
    let seed = 41
    const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
    const liked = ['Liked line one', 'Liked line two']
    const prompt = moodPrompt('rude', { liked }, rand)
    const examples = prompt.match(/Style examples, for tone only; never repeat their words: (.+)/)?.[1].split(' / ') ?? []
    const unquoted = examples.map((x) => x.slice(1, -1))
    expect(unquoted).toHaveLength(5)
    expect(new Set(unquoted).size).toBe(5)
    expect(unquoted.every((x) => [...MOOD_BANK.rude, ...liked].includes(x))).toBe(true)
  })

  it('caps recent lines at eight and disliked lines at thirty newest entries', () => {
    const recent = Array.from({ length: 10 }, (_, i) => `recent-${i}`)
    const banned = Array.from({ length: 35 }, (_, i) => `banned-${i}`)
    const prompt = moodPrompt('grumpy', { recent, banned }, () => 0)
    expect(prompt).toContain('"recent-0"')
    expect(prompt).toContain('"recent-7"')
    expect(prompt).not.toContain('"recent-8"')
    expect(prompt).toContain('"banned-0"')
    expect(prompt).toContain('"banned-29"')
    expect(prompt).not.toContain('"banned-30"')
  })

  it('keeps the explicit rude-word ban', () => {
    expect(MOOD_VOICE.rude).toContain('Never use the words bloody, sod')
    expect(MOOD_VOICE.rude).toContain('Never use the phrase "you absolute"')
    expect(MOOD_VOICE.rude).not.toMatch(/every reply/)
    for (const m of ['rude', 'grumpy', 'cheeky'] as const) expect(moodPrompt(m)).toContain(MOOD_TIMING)
  })
})

describe('brixo_mood setting', () => {
  it('defaults to normal and takes only the four moods', async () => {
    const api = createApi(openDb(':memory:'), {})
    const put = (v: unknown) => api.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ brixo_mood: v }) })
    expect(await (await api.request('/api/settings')).json()).toMatchObject({ brixo_mood: 'normal' })
    for (const v of ['cheeky', 'grumpy', 'rude', 'normal']) {
      expect((await put(v)).status).toBe(200)
      expect(await (await api.request('/api/settings')).json()).toMatchObject({ brixo_mood: v })
    }
    for (const bad of ['angry', '', 1]) expect((await put(bad)).status).toBe(400)
  })
})
