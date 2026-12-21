// One small test per rule the assistant must keep, with invented sentences (no real messages).
// Deterministic: these check what the code puts in front of the model, not what a model says.
import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { buildContext, ingestPhotos, ingestText } from '../src/ingest.js'
import { mealLog } from '../src/create.js'
import { recordEvent } from '../src/events.js'
import { addTurn } from '../src/turns.js'
import { ANSWER_PROMPT, LILY_VOICE, LINE_PROMPT, SPEAK_PROMPT, TALK_PROMPT, type PhotoDayContext } from '../src/ai.js'
import type { Exec } from '../src/stack.js'
import { fakeAi } from './fakes.js'

const mk = () => createStore(openDb(':memory:'))

describe('no nickname', () => {
  it('every prompt that speaks to him carries the no-nickname rule', () => {
    expect(LILY_VOICE).toContain('never call him boss or any other nickname')
    for (const p of [ANSWER_PROMPT, TALK_PROMPT, SPEAK_PROMPT, LINE_PROMPT]) expect(p).toContain(LILY_VOICE)
  })
})

describe('reads the caption against what was just logged', () => {
  it('the photo call is shown the meal logged a minute earlier, so it can replace it', async () => {
    const s = mk()
    const voice = mealLog(s, { description: 'toast and eggs', kcal: 500, proteinG: 25, carbsG: 40, fatG: 25 }, 'two eggs on toast', '2026-11-03T10:32:19.324Z')
    const seen: (PhotoDayContext | undefined)[] = []
    const ai = fakeAi({ understandPhoto: async (_j, _c, ctx) => { seen.push(ctx); return { isFood: true, meal: { description: 'eggs on toast', kcal: 520, proteinG: 26, carbsG: 41, fatG: 26 }, replacesKey: ctx?.meals[0]?.key ?? null } } })
    await ingestPhotos(s, ai, [{ jpeg: Buffer.from('x'), photoPath: '/data/photos/b.jpg' }], 'Here is the plate I just had', '2026-11-03T10:33:25.728Z')
    expect(seen[0]?.meals.map((m) => m.name)).toContain('toast and eggs')
    expect(voice).toBeTruthy()
    expect(s.db.prepare("SELECT COUNT(*) AS n FROM logs WHERE kind = 'meal'").get()).toEqual({ n: 1 }) // offered as a swap, not a second meal
  })
})

describe('knows what it just did', () => {
  it('a comic made a few minutes ago is in the timeline when asked about it', () => {
    const s = mk()
    recordEvent(s.db, '2026-11-07T17:32:46.000Z', 'art', 'Made the Sample Book chapter 14 comic (5 panels)') // bookArt.ts format
    const c = buildContext(s, 'the comic that you just made for my book', '2026-11-07T17:36:53.000Z') as { timeline?: string[] }
    expect(c.timeline?.join('\n')).toMatch(/chapter 14 comic/)
  })
  it('"Yeah. Go ahead." soon after a session was told something is not "Tell which session what?"', async () => {
    const s = mk()
    recordEvent(s.db, '2026-11-07T17:36:53.000Z', 'session', 'Started session demo-10 in demo-20261107-1736: The cat in the comic looks too human')
    recordEvent(s.db, '2026-11-07T17:38:43.000Z', 'session', 'Told session Cat references: Yes, the cat is the one to look up')
    addTurn(s.db, { at: '2026-11-07T17:38:43.000Z', source: 'talk', who: 'james', text: 'Yes, that is the one to look up. Go and correct that session now.' })
    addTurn(s.db, { at: '2026-11-07T17:38:43.000Z', source: 'talk', who: 'lily', text: 'Told Cat references (it is busy, it will read this next)', untrusted: true })
    const exec: Exec = async () => '{}'
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'stack_tell', target: 'demo-10', text: 'Yeah. Go ahead.' }] }), 'Yeah. Go ahead.', '2026-11-07T17:40:07.000Z', null, { source: 'talk', allowStack: true, stack: { exec } })
    expect(r.reply).not.toContain('Tell which session what?')
    expect(r.reply).toContain('already has it')
  })
})
