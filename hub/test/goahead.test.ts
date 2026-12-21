import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { ingestText, AI_DOWN } from '../src/ingest.js'
import { saveProposals, isAffirmation } from '../src/proposals.js'
import { recordEvent } from '../src/events.js'
import { joinShortReply } from '../src/conversation.js'
import { addTurn } from '../src/turns.js'
import { fakeAi, MEAL } from './fakes.js'

const at = (hm: string) => `2026-11-07T${hm}:00.000Z`
const deps = { source: 'telegram' as const, allowStack: true }
// Lily offered these buttons in her newest turn at 17:00.
function offered(ids: number[], when = at('17:00')) {
  const s = createStore(openDb(':memory:'))
  const made = ids.map(() => saveProposals(s, [{ type: 'meal', ...MEAL, description: 'cheese' }], when)[0])
  addTurn(s.db, { at: when, source: 'telegram', who: 'lily', text: 'Want me to log it?', keys: made.map((p) => ({ text: p.label, data: `p:${p.id}` })) })
  return { s, made }
}
const noModel = () => fakeAi({ understand: async () => { throw new Error('model must not run') } })
const mealRows = (s: ReturnType<typeof createStore>) => s.db.prepare("SELECT name FROM logs WHERE kind = 'meal'").all() as { name: string }[]

describe('isAffirmation', () => {
  it.each(['yes', 'Yeah.', 'ok', 'Okay!', 'sure', 'go ahead', 'Do it', 'please do', 'go for it', 'Yeah. Go ahead.', 'yeah, go ahead', ' yes ', 'Yes do that', 'do that', 'Yes, do that.', 'yes please'])('%j is', (t) => expect(isAffirmation(t)).toBe(true))
  it.each(['yes and tell lily-2 to stop', 'go ahead and delete everything', 'no', 'maybe', 'yes do that tomorrow', "don't do that", ''])('%j is not', (t) => expect(isAffirmation(t)).toBe(false))
})

describe('"yes / go ahead" runs what she just offered', () => {
  it('one proposal: runs once, as the button would; the model is not asked', async () => {
    const { s } = offered([1])
    const r = await ingestText(s, noModel(), 'yeah go ahead', at('17:02'), null, deps)
    expect(mealRows(s)).toEqual([{ name: 'cheese' }])
    expect(r.reply).toMatch(/^Logged cheese:/)
    expect(r.entryKeys).toHaveLength(1)
    const again = await ingestText(s, noModel(), 'yes', at('17:03'), null, deps) // her newest turn is now the Logged reply, which has no buttons
    expect(mealRows(s)).toHaveLength(1)
    void again
  })
  it('already done by the button: its normal done reply, nothing logged twice', async () => {
    const { s, made } = offered([1])
    s.db.prepare('UPDATE proposals SET done_at = ? WHERE id = ?').run(at('17:01'), made[0].id)
    const r = await ingestText(s, noModel(), 'yes', at('17:02'), null, deps)
    expect(mealRows(s)).toHaveLength(0)
    expect(r.reply).toMatch(/already/i)
  })
  it('two buttons: asks which, runs neither', async () => {
    const { s } = offered([1, 2])
    const r = await ingestText(s, noModel(), 'go ahead', at('17:02'), null, deps)
    expect(r.reply).toBe('Which one? Tap it above.')
    expect(mealRows(s)).toHaveLength(0)
  })
  it('an offer from a slow photo batch still counts 11 min after his message arrived', async () => {
    const { s } = offered([1])
    await ingestText(s, noModel(), 'yes', at('17:11'), null, deps)
    expect(mealRows(s)).toEqual([{ name: 'cheese' }])
  })
  it('a "yes" sent as a reply to a particular message goes to the model, not the newest offer', async () => {
    const { s } = offered([1])
    const ai = fakeAi({ actions: [{ type: 'unclear', question: 'Yes to what?' }] })
    const r = await ingestText(s, ai, 'yes', at('17:02'), [{ key: 'log_99', kind: 'workout', label: 'run' } as never], deps)
    expect(r.reply).toBe('Yes to what?')
    expect(mealRows(s)).toHaveLength(0)
  })
  it('older than 30 min, no buttons, or a forwarded "yes": the model sees it exactly as today', async () => {
    const stale = offered([1])
    const ai = fakeAi({ actions: [{ type: 'unclear', question: 'Yes to what?' }] })
    expect((await ingestText(stale.s, ai, 'yes', at('17:31'), null, deps)).reply).toBe('Yes to what?')
    const bare = createStore(openDb(':memory:'))
    expect((await ingestText(bare, ai, 'yes', at('17:02'), null, deps)).reply).toBe('Yes to what?')
    const fresh = offered([1])
    expect((await ingestText(fresh.s, ai, 'yes', at('17:02'), null, { ...deps, forwarded: true })).reply).toBe('Yes to what?')
    expect(mealRows(fresh.s)).toHaveLength(0)
  })
})

describe('the stack_tell guard on an affirmation', () => {
  const tellAi = () => fakeAi({ actions: [{ type: 'stack_tell', target: 'goblin', text: 'go ahead' }] })
  const withTold = (minsAgo: number) => {
    const s = createStore(openDb(':memory:'))
    addTurn(s.db, { at: at('16:50'), source: 'telegram', who: 'james', text: 'ask the goblin session about the comic' })
    recordEvent(s.db, new Date(Date.parse(at('17:00')) - minsAgo * 60_000).toISOString(), 'session', 'Told session Goblin: about the comic')
    return s
  }
  it('Told Goblin 2 min ago, "Yeah. Go ahead." -> "Goblin already has it.", no tell', async () => {
    const s = withTold(2)
    const exec: string[][] = []
    const r = await ingestText(s, tellAi(), 'Yeah. Go ahead.', at('17:00'), null, { ...deps, stack: { exec: async (c, a) => { exec.push([c, ...a]); return '{}' } } })
    expect(r.reply).toBe('Goblin already has it.')
    expect(exec).toEqual([])
  })
  it('no session event in the last 10 min: today\'s "Tell which session what?"', async () => {
    const s = withTold(30)
    const r = await ingestText(s, tellAi(), 'Yeah. Go ahead.', at('17:00'), null, deps)
    expect(r.reply).toMatch(/^Tell which session what/)
  })
})

describe('"Yes go" after a session offered in words', () => {
  const OFFER = 'The UI is not refreshing the query. We can get a session on it to track down the cache bug and get it rendering properly—just say the word.'
  const run = async (said: string, offer = OFFER, when = at('10:30'), seed?: (s: ReturnType<typeof createStore>) => void) => {
    const s = createStore(openDb(':memory:')); seed?.(s)
    addTurn(s.db, { at: at('10:20'), source: 'app', who: 'lily', text: offer })
    const exec: string[][] = []
    const fake = async (c: string, a: string[]) => {
      exec.push([c, ...a])
      if (a[0] === 'agent' && a[1] === 'list') return JSON.stringify({ result: { agents: [] } })
      if (a[0] === 'workspace') return JSON.stringify({ result: { workspaces: [{ label: 'Lily', workspace_id: 'wL' }] } })
      if (a[0] === 'tab') return JSON.stringify({ result: { root_pane: { pane_id: 'wL:p9' } } })
      return '{}'
    }
    const r = await ingestText(s, noModel(), said, when, null, { ...deps, stack: { exec: fake } })
    await new Promise((res) => setTimeout(res, 30))
    return { r, prompt: exec.find((c) => c.includes('prompt'))?.join(' ') ?? '' }
  }
  it('"Yes go" is a yes', () => expect(isAffirmation('Yes go')).toBe(true))
  it('starts a session on her offer, without the model', async () => {
    const { prompt } = await run('Yes go')
    expect(prompt).toContain('track down the cache bug')
  })
  it('"Yes do that" starts a new one, even when an old session shares words with the offer (17 Dec)', async () => {
    const { r, prompt } = await run('Yes do that', OFFER, at('10:30'), (s) => s.db.prepare("INSERT INTO lily_sessions (name, pane, cwd, text, status, started_at, agent_session) VALUES ('brixo-21', '', '/root/brixo', 'cache query rendering', 'closed', ?, 'abc')").run(at('09:00')))
    expect(r.reply).toMatch(/^Starting brixo-/)
    expect(prompt).toContain('track down the cache bug')
  })
  it('more than 30 min later it does not', async () => {
    const { r, prompt } = await run('Yes go', OFFER, at('11:00'))
    expect(prompt).toBe(''); expect(r.reply).toContain(AI_DOWN) // fell through to the model, which threw
  })
  it('an offer with no session in it does not', async () => {
    const { r, prompt } = await run('yes', 'Want me to log it?')
    expect(prompt).toBe(''); expect(r.reply).toContain(AI_DOWN)
  })
})

describe('Talk: a short answer to her question joins his previous utterance (R4)', () => {
  const prev = 'start a session on the goblin comic'
  it('joins only after a question, for <=6 words that are not a yes', () => {
    expect(joinShortReply(prev, 'the second one', 'Which project?')).toBe(`${prev} (then he said: the second one)`)
    expect(joinShortReply(prev, 'the second one', 'Done.')).toBe('the second one') // her last line was not a question
    expect(joinShortReply(prev, 'the second one', undefined)).toBe('the second one')
    expect(joinShortReply(prev, 'yes', 'Shall I start it?')).toBe('yes') // a yes goes as it is: ingestText runs what she offered
    expect(joinShortReply(prev, 'Yeah. Go ahead.', 'Shall I start it?')).toBe('Yeah. Go ahead.')
    expect(joinShortReply(prev, 'the one about the goblin comic please now', 'Which?')).toBe('the one about the goblin comic please now')
    expect(joinShortReply(undefined, 'the second one', 'Which project?')).toBe('the second one') // first thing he says
  })
})

describe('R5: every offered button counts, mail drafts included', () => {
  it('one meal button plus one mail draft: asks which, runs neither', async () => {
    const s = createStore(openDb(':memory:'))
    const [m] = saveProposals(s, [{ type: 'meal', ...MEAL, description: 'cheese' }], at('17:00'))
    const [d] = saveProposals(s, [{ type: 'mail_draft', mailId: 1, from: 'Bob', subject: 'Hi' }], at('17:00'))
    addTurn(s.db, { at: at('17:00'), source: 'telegram', who: 'lily', text: 'Two things', keys: [{ text: m.label, data: `p:${m.id}` }, { text: d.label, data: `p:${d.id}` }] })
    const r = await ingestText(s, noModel(), 'yes', at('17:02'), null, deps)
    expect(r.reply).toBe('Which one? Tap it above.')
    expect(mealRows(s)).toHaveLength(0)
  })
  it('a lone mail draft is left to its button: the model sees the yes as today', async () => {
    const s = createStore(openDb(':memory:'))
    const [d] = saveProposals(s, [{ type: 'mail_draft', mailId: 1, from: 'Bob', subject: 'Hi' }], at('17:00'))
    addTurn(s.db, { at: at('17:00'), source: 'telegram', who: 'lily', text: 'Draft a reply?', keys: [{ text: d.label, data: `p:${d.id}` }] })
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'unclear', question: 'Yes to what?' }] }), 'yes', at('17:02'), null, deps)
    expect(r.reply).toBe('Yes to what?')
  })
})
