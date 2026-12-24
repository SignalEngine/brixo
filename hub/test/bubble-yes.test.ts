import { describe, expect, it } from 'vitest'
import { answerBubble, bubbleTick, declineBubble, type BubbleDeps } from '../src/bubbles.js'
import { openDb } from '../src/db.js'
import { ingestText } from '../src/ingest.js'
import { isAffirmation, offeredProposals, runProposal, saveProposals } from '../src/proposals.js'
import { createStore } from '../src/store.js'
import { addTurn } from '../src/turns.js'
import { fakeAi, MEAL } from './fakes.js'

const T0 = '2026-12-01T12:00:00.000Z'
const ahead = (m: number) => new Date(Date.parse(T0) + m * 60_000).toISOString()
const deps: BubbleDeps = { events: async () => [], talkOpen: () => false }
const noModel = () => fakeAi({ understand: async () => { throw new Error('model must not run') } })
// A water bubble the desk has drawn at T0.
async function shown() {
  const s = createStore(openDb(':memory:'))
  s.setSetting('water_goal_ml', '2500'); s.setSetting('desk_last_seen', T0)
  await bubbleTick(s, T0, deps)
  s.db.prepare('UPDATE bubbles SET shown_at = ?').run(T0)
  const b = s.db.prepare('SELECT * FROM bubbles').get() as { id: number; proposal_id: number }
  return { s, b }
}
const waterRows = (s: ReturnType<typeof createStore>) => s.db.prepare("SELECT value, unit FROM logs WHERE kind = 'water'").all()

describe('bubble yes: phrases', () => {
  it.each(['go on', 'go on then', 'sounds good', 'yeah sounds good', "let's do it", 'why not', 'Why not.'])('%j is a yes', (t) => expect(isAffirmation(t)).toBe(true))
  it.each(['yeah but not now', 'yeah no', 'ok wait'])('%j is not a yes', (t) => expect(isAffirmation(t)).toBe(false))
})

describe('bubble yes: water', () => {
  it('water yes writes exactly one glass-sized water row, with an Undo key, and runs once', async () => {
    const { s, b } = await shown()
    const r = runProposal(s, b.proposal_id, ahead(1))
    expect(r).toMatchObject({ status: 'ok', reply: 'Logged a glass, 300 of 2500 ml' })
    expect(waterRows(s)).toEqual([{ value: 300, unit: 'ml' }])
    expect('entryKeys' in r && r.entryKeys).toEqual([expect.stringMatching(/^log_\d+$/)])
    expect(s.db.prepare('SELECT outcome, answered_at FROM bubbles').get()).toEqual({ outcome: 'yes', answered_at: ahead(1) })
    expect(runProposal(s, b.proposal_id, ahead(2)).status).toBe('done')
    expect(waterRows(s)).toHaveLength(1)
  })
  it('water no writes no row and mutes the kind for 60 min', async () => {
    const { s, b } = await shown()
    expect(declineBubble(s, b.id, ahead(1))).toEqual({ ok: true, reply: 'OK, not today.' })
    expect(waterRows(s)).toEqual([])
    expect(s.db.prepare('SELECT outcome FROM bubbles').get()).toEqual({ outcome: 'no' })
    expect(runProposal(s, b.proposal_id, ahead(2)).status).toBe('done')
    await bubbleTick(s, ahead(40), deps)
    expect(s.db.prepare('SELECT COUNT(*) AS n FROM bubbles').get()).toEqual({ n: 2 }) // one skipped:gap row, no new bubble
    expect(s.db.prepare("SELECT COUNT(*) AS n FROM bubbles WHERE outcome IS NULL").get()).toEqual({ n: 0 })
  })
  // 23 Dec: he tapped a pop-up before its full draw time, "shown" was never saved, and the same question came back 2 min later.
  it.each(['yes', 'no'] as const)('an answer before the shown post counts as shown: %s, then the hour gap holds', async (how) => {
    const s = createStore(openDb(':memory:'))
    s.setSetting('water_goal_ml', '2500'); s.setSetting('desk_last_seen', T0)
    await bubbleTick(s, T0, deps)
    const b = s.db.prepare('SELECT id, proposal_id FROM bubbles').get() as { id: number; proposal_id: number }
    if (how === 'yes') runProposal(s, b.proposal_id, ahead(0.3)); else declineBubble(s, b.id, ahead(0.3))
    expect(s.db.prepare('SELECT shown_at, outcome FROM bubbles').get()).toEqual({ shown_at: ahead(0.3), outcome: how })
    s.setSetting('desk_last_seen', ahead(2))
    await bubbleTick(s, ahead(2), deps)
    expect(s.db.prepare("SELECT COUNT(*) AS n FROM bubbles WHERE text != ''").get()).toEqual({ n: 1 })
  })
  it('a bubble proposal expires 30 min after it was made, not after 24 h', async () => {
    const { s, b } = await shown()
    expect(runProposal(s, b.proposal_id, ahead(31)).status).toBe('expired')
    expect(waterRows(s)).toEqual([])
  })
  it('the other kinds answer with their plan lines', async () => {
    const s = createStore(openDb(':memory:'))
    const line = (kind: 'gym' | 'spa' | 'race' | 'lunch' | 'dinner') => {
      const [ref] = saveProposals(s, [{ type: 'bubble', kind }], T0)
      s.db.prepare("INSERT INTO bubbles (kind, text, proposal_id, created_at, expires_at) VALUES (?, 'x', ?, ?, ?)").run(kind, ref.id, T0, ahead(10))
      const r = runProposal(s, ref.id, ahead(1))
      return r.reply
    }
    expect(line('gym')).toBe("Go get it!")
    expect(line('spa')).toBe("Here's the spa")
    expect(line('race')).toBe("Here's your list")
    expect(line('lunch')).toBe('Tell me what you ate.')
  })
})

describe('bubble yes: desk and app answer once', () => {
  it('desk Yes then app tap: one glass, the tap says already done', async () => {
    const { s, b } = await shown()
    runProposal(s, b.proposal_id, ahead(1))
    expect(runProposal(s, b.proposal_id, ahead(2)).status).toBe('done')
    expect(waterRows(s)).toHaveLength(1)
  })
  it('app tap then desk Not now: the no does nothing, still one glass', async () => {
    const { s, b } = await shown()
    runProposal(s, b.proposal_id, ahead(1))
    expect(declineBubble(s, b.id, ahead(2)).ok).toBe(false)
    expect(s.db.prepare('SELECT outcome FROM bubbles').get()).toEqual({ outcome: 'yes' })
  })
})

describe('bubble yes: which offer a bare yes means', () => {
  it('a live shown bubble is the offer', async () => {
    const { s, b } = await shown()
    expect(offeredProposals(s, ahead(2))).toEqual([b.proposal_id])
  })
  it('a bubble the desk has not drawn is no offer', async () => {
    const { s } = await shown(); s.db.prepare('UPDATE bubbles SET shown_at = NULL').run()
    expect(offeredProposals(s, ahead(2))).toEqual([])
  })
  it('expired for voice at 10 min even though its chat button lives 30 min', async () => {
    const { s } = await shown()
    expect(offeredProposals(s, ahead(11))).toEqual([])
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'unclear', question: 'Yes to what?' }] }), 'yeah', ahead(11), null, { source: 'talk', allowStack: true })
    expect(r.reply).toBe('Yes to what?')
    expect(waterRows(s)).toEqual([])
  })
  it('a newer Brixo turn with buttons beats the bubble', async () => {
    const { s } = await shown()
    const [m] = saveProposals(s, [{ type: 'meal', ...MEAL, description: 'cheese' }], ahead(1))
    addTurn(s.db, { at: ahead(1), source: 'telegram', who: 'lily', text: 'Log it?', keys: [{ text: m.label, data: `p:${m.id}` }] })
    expect(offeredProposals(s, ahead(2))).toEqual([m.id])
  })
  it('a bubble newer than an older buttons turn wins', async () => {
    const s = createStore(openDb(':memory:'))
    const [m] = saveProposals(s, [{ type: 'meal', ...MEAL, description: 'cheese' }], ahead(-5))
    addTurn(s.db, { at: ahead(-5), source: 'telegram', who: 'lily', text: 'Log it?', keys: [{ text: m.label, data: `p:${m.id}` }] })
    s.setSetting('water_goal_ml', '2500'); s.setSetting('desk_last_seen', T0)
    await bubbleTick(s, T0, deps)
    s.db.prepare('UPDATE bubbles SET shown_at = ?').run(T0)
    const b = s.db.prepare('SELECT proposal_id FROM bubbles').get() as { proposal_id: number }
    expect(offeredProposals(s, ahead(2))).toEqual([b.proposal_id])
  })
  it('a spoken "yeah" through ingest logs the glass, with no model call', async () => {
    const { s } = await shown()
    const r2 = await ingestText(s, noModel(), 'yeah', ahead(2), null, { source: 'talk', allowStack: true }) // the talk lane strips "Brixo," before this
    expect(r2.reply).toBe('Logged a glass, 300 of 2500 ml')
    expect(waterRows(s)).toEqual([{ value: 300, unit: 'ml' }])
  })
})

describe('bubble yes: the talk lane line', () => {
  it('yes logs a glass and says "Logged a glass."; no says "OK, not today." and logs nothing', async () => {
    const a = await shown()
    expect(answerBubble(a.s, 'yes', ahead(2))).toBe('Logged a glass.')
    expect(waterRows(a.s)).toHaveLength(1)
    const b = await shown()
    expect(answerBubble(b.s, 'no', ahead(2))).toBe('OK, not today.')
    expect(waterRows(b.s)).toEqual([])
  })
  it('nothing on the desk (none drawn, or expired at 10 min): null, nothing logged', async () => {
    const a = await shown()
    expect(answerBubble(a.s, 'yes', ahead(11))).toBeNull()
    const b = await shown(); b.s.db.prepare('UPDATE bubbles SET shown_at = NULL').run()
    expect(answerBubble(b.s, 'yes', ahead(2))).toBeNull()
    expect(waterRows(a.s).concat(waterRows(b.s))).toEqual([])
  })
})
