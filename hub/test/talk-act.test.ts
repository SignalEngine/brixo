import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { normalizeSpoken, type Action } from '../src/ai.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { ingestText, talkLine } from '../src/ingest.js'
import { fakeAi } from './fakes.js'

describe('talkLine', () => {
  it('speaks the aside and the reply', () => {
    expect(talkLine({ reply: 'Nice one.\nAll lights off.' })).toBe(normalizeSpoken('Nice one.\nAll lights off.'))
    expect(talkLine({ reply: 'All lights off.' })).toBe('All lights off.')
  })
})

const AT = '2026-10-29T09:00:00.000Z'
const TASK: Action = { type: 'task', title: 'ring the vet', side: 'life', lane: null }
const setup = () => createStore(openDb(':memory:'))

describe('ingestText with an early understand and a routed model', () => {
  it('uses deps.early and never calls ai.understand', async () => {
    let calls = 0
    const ai = fakeAi({ understand: async () => { calls++; return [] } })
    const r = await ingestText(setup(), ai, 'ring the vet', AT, null, { early: Promise.resolve([TASK]) })
    expect(calls).toBe(0)
    expect(r.saved.map((x) => (x as { title?: string }).title)).toEqual(['ring the vet'])
  })
  it('falls back to ai.understand when early rejects', async () => {
    const ai = fakeAi({ actions: [TASK] })
    const early = Promise.reject(new Error('early died'))
    const r = await ingestText(setup(), ai, 'ring the vet', AT, null, { early })
    expect(r.saved).toHaveLength(1)
    expect(ai.inputs).toHaveLength(1)
  })
  it('passes the routed model to understand; none without it', async () => {
    const seen: unknown[] = []
    const ai = fakeAi({ understand: async (_i, _a, _m, opts) => { seen.push(opts); return [] } })
    await ingestText(setup(), ai, 'hello', AT, null, { understandModel: 'claude-sonnet-5-5' })
    await ingestText(setup(), ai, 'hello', AT, null, {})
    expect(seen.map((o) => (o as { model?: string }).model)).toEqual(['claude-sonnet-5-5', undefined])
  })
  it('the judgment row records the model that ran', async () => {
    const store = setup()
    await ingestText(store, fakeAi({ actions: [TASK] }), 'ring the vet', AT, null, { understandModel: 'claude-haiku-5-5' })
    await ingestText(store, fakeAi({ actions: [{ ...TASK, title: 'ring the gp' }] }), 'ring the gp', AT, null, {})
    const rows = store.db.prepare("SELECT model FROM judgments WHERE action = 'task' ORDER BY id").all() as { model: string }[]
    expect(rows.map((r) => r.model)).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5'])
  })
})

describe('a meal logged by voice speaks only what was logged', () => {
  const MEAL: Action = { type: 'meal', description: 'three crab sticks', kcal: 57, proteinG: 4.2, carbsG: 0, fatG: 0, alcoholUnits: null } as Action
  const SHOP: Action = { type: 'shopping_add', items: [{ item: 'milk', qty: null }] }
  it('talk: no kcal, protein or left-today in the spoken line; the app reply keeps them', async () => {
    const r = await ingestText(setup(), fakeAi({ actions: [MEAL] }), 'log three crab sticks', AT, null, { source: 'talk' })
    expect(r.reply).toMatch(/57 kcal/)
    expect(talkLine(r)).toBe('Logged three crab sticks.')
  })
  it('talk: other actions in the same turn are still spoken in full', async () => {
    const r = await ingestText(setup(), fakeAi({ actions: [MEAL, SHOP] }), 'crab sticks and add milk', AT, null, { source: 'talk', allowStack: true })
    expect(talkLine(r)).toBe("Logged three crab sticks. Shopping: added milk.")
    expect(talkLine(r)).not.toMatch(/kcal|protein|left/i)
    expect(talkLine(r)).toMatch(/milk/i)
  })
  it('talk: removing a logged meal says only the food, no kcal', async () => {
    const store = setup()
    await ingestText(store, fakeAi({ actions: [MEAL] }), 'log three crab sticks', AT, null, { source: 'app' })
    const BUTTER = { ...MEAL, description: 'butter', kcal: 74 } as Action
    const fix = [{ type: 'remove', key: 'log_1' }, BUTTER] as Action[]
    const r = await ingestText(store, fakeAi({ actions: fix }), 'remove the crab sticks, I had butter', AT, null, { source: 'talk' })
    expect(r.reply).toMatch(/Removed: meal: three crab sticks \(57 kcal/)
    expect(talkLine(r)).toBe('Removed three crab sticks. Logged butter.')
  })
  it('app and telegram get no short line', async () => {
    const r = await ingestText(setup(), fakeAi({ actions: [MEAL] }), 'log three crab sticks', AT, null, { source: 'app' })
    expect(r.spoken).toBeUndefined()
    expect(talkLine(r)).toMatch(/57 calories/)
  })
})

describe('what the desk ding rule reads from a real act result', () => {
  const MEAL = { type: 'meal', description: 'toast', kcal: 200, proteinG: 6, carbsG: 30, fatG: 3, alcoholUnits: null } as Action
  const run = (actions: Action[], o: Partial<Parameters<typeof fakeAi>[0]> = {}) => ingestText(setup(), fakeAi({ actions, ...o }), 'x', AT, null, { source: 'talk', allowStack: true })
  it("the server's act passes that mark to the talk session as answered", () => {
    expect(readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8')).toContain('...(r.untrusted ? { answered: true as const } : {})')
  })
  it('a log alone is not marked as answering', async () => {
    const r = await run([MEAL])
    expect(r.entryKeys.length).toBeGreaterThan(0)
    expect(r.untrusted).toBeUndefined()
  })
  it('a log plus a question, or plus a web question, is marked untrusted: it carries an answer', async () => {
    const q = await run([MEAL, { type: 'question', text: 'how much protein is left' } as Action])
    expect(q.entryKeys.length).toBeGreaterThan(0)
    expect(q.untrusted).toBe(true)
    const w = await run([MEAL, { type: 'web_question', text: 'is the spa open' } as Action])
    expect(w.untrusted).toBe(true)
  })
  it('the filing fallback saves a note and sets no flag: only its line says it failed', async () => {
    const r = await run([])
    expect(r.entryKeys).toHaveLength(1)
    expect(r.untrusted).toBeUndefined()
    expect(r.deviceFailed).toBeUndefined()
    expect(talkLine(r)).toMatch(/couldn['’]t/i)
  })
})
