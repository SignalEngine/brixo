import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { ANSWER_PROMPT, LILY_VOICE, normalizeLine } from '../src/ai.js'
import { ingestText } from '../src/ingest.js'
import { recentTurns, understandHistory } from '../src/turns.js'
import { briefFor } from '../src/stack.js'
import { fakeAi, MEAL } from './fakes.js'

const AT = '2026-11-02T12:00:00.000Z'
const said = async (actions: unknown[]) => (await ingestText(createStore(openDb(':memory:')), fakeAi({ understand: async () => actions as never }), 'x', AT)).reply

describe('normalizeLine', () => {
  it('keeps a plain line, and drops tags', () => {
    expect(normalizeLine('[dry] Living dangerously, Robin.')).toBe('Living dangerously, Robin.')
    expect(normalizeLine('Nonetheless, a bold choice.')).toBe('Nonetheless, a bold choice.')
  })
  it('refuses a number, NONE, empty and non-text', () => {
    for (const bad of ['That is 300 kcal.', 'That is lots of calories.', 'NONE', 'none.', 'NONE, this is about his health.', '"NONE"', '  ', null, 7]) expect(normalizeLine(bad)).toBeNull()
  })
})

describe('her line on a logged reply', () => {
  const aside = { type: 'aside', text: 'Living dangerously, Robin.' }
  it('sits above the numbers on a meal, which stay as code wrote them', async () => {
    const lines = (await said([{ type: 'meal', ...MEAL }, aside])).split('\n')
    expect(lines[0]).toBe(aside.text)
    expect(lines[1]).toContain('Logged toast: 200 kcal')
    expect(lines[1]).toContain('200 kcal')
  })
  it('stays off a question and off an unsure reply', async () => {
    expect(await said([{ type: 'unclear', question: 'Tell which session?' }, aside])).not.toContain(aside.text)
  })
  it('alone it is not an action: the message is saved as a note', async () => {
    const r = await said([aside])
    expect(r).not.toContain(aside.text)
  })
})

describe('her aside and history', () => {
  it('the chat shows it, but understand never sees it as history', async () => {
    const s = createStore(openDb(':memory:'))
    const ai = fakeAi({ understand: async () => [{ type: 'meal', ...MEAL }, { type: 'aside', text: 'Bold, Robin.' }] as never })
    await ingestText(s, ai, 'toast', AT, null, { source: 'app' })
    const later = new Date(Date.parse(AT) + 60_000).toISOString()
    expect(recentTurns(s.db, later).at(-1)?.text).toContain('Bold, Robin.')
    const hist = understandHistory(s.db, later)
    expect(hist.at(-1)?.text).toContain('Logged toast: 200 kcal')
    expect(JSON.stringify(hist)).not.toContain('Bold')
  })
})

describe('text uses her voice', () => {
  it('the answer prompt carries the same voice as speech', () => expect(ANSWER_PROMPT).toContain(LILY_VOICE))
})

// Robin's standing corrections (2026-10-31): each rule stays in the prompt that carries it.
describe('Lily keeps his corrections', () => {
  it('uses his name one reply in five, humour one in four, texts back like a person', () => {
    expect(LILY_VOICE).toMatch(/about one reply in five, never in two replies in a row/)
    expect(LILY_VOICE).toMatch(/Roughly one reply in four/)
    expect(LILY_VOICE).toMatch(/react to what he said first, then the facts\. Don't use the same phrasing twice in a day/)
  })
  it('calls him Robin, never boss', () => expect(LILY_VOICE).toMatch(/never call him boss/))
  it('a session looks at what he sent and reports with links, not paths', () => {
    const b = briefFor('what is this', ['/root/x/a.jpg'])
    expect(b).toContain('Read them with the Read tool')
    expect(b).toContain('/root/x/a.jpg')
    expect(b).toMatch(/publish anything long as an Artifact/)
    expect(b).toContain('--link <url>')
  })
})
