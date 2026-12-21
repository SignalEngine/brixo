import { describe, expect, it } from 'vitest'
import { openDb } from '../src/db.js'
import { ruImport } from '../src/russian.js'
import { ruNudgeDue, ruNudgeOn, ruNudgeTick, setRuNudge, type NudgeState } from '../src/russianNudge.js'

// 2026-11-22 is GMT, so London = UTC.
const A = '2026-11-22T10:00:00.000Z' // his last answer
const plus = (min: number, from = A) => new Date(Date.parse(from) + min * 60_000).toISOString()
const base: NudgeState = { nowIso: plus(20), lastActivity: A, sentToday: 0, sentSinceActivity: 0, pool: 3, due: 0, on: true }
const due = (o: Partial<NudgeState>) => ruNudgeDue({ ...base, ...o })

describe('ruNudgeDue', () => {
  it('ladder: 20, 60, 180 minutes after the last answer', () => {
    expect(due({ nowIso: plus(19) })).toBe(false)
    expect(due({ nowIso: plus(20) })).toBe(true)
    expect(due({ nowIso: plus(59), sentSinceActivity: 1, sentToday: 1 })).toBe(false)
    expect(due({ nowIso: plus(60), sentSinceActivity: 1, sentToday: 1 })).toBe(true)
    expect(due({ nowIso: plus(179), sentSinceActivity: 2, sentToday: 2 })).toBe(false)
    expect(due({ nowIso: plus(180), sentSinceActivity: 2, sentToday: 2 })).toBe(true)
    expect(due({ nowIso: plus(400), sentSinceActivity: 3, sentToday: 3 })).toBe(false) // never a 4th since activity
  })
  it('the day cap is 4', () => {
    expect(due({ nowIso: plus(20), sentToday: 3 })).toBe(true)
    expect(due({ nowIso: plus(20), sentToday: 4 })).toBe(false)
  })
  it('quiet hours: not at 07:59, yes at 08:00, not at 21:00', () => {
    const early = '2026-11-22T07:00:00.000Z'
    expect(due({ lastActivity: early, nowIso: '2026-11-22T07:59:00.000Z' })).toBe(false)
    expect(due({ lastActivity: early, nowIso: '2026-11-22T08:00:00.000Z' })).toBe(true)
    const late = '2026-11-22T20:00:00.000Z'
    expect(due({ lastActivity: late, nowIso: '2026-11-22T20:59:00.000Z' })).toBe(true)
    expect(due({ lastActivity: late, nowIso: '2026-11-22T21:00:00.000Z' })).toBe(false)
  })
  it('no: cards due, empty pool, off, no activity today, activity on another day', () => {
    expect(due({ due: 1 })).toBe(false)
    expect(due({ pool: 0 })).toBe(false)
    expect(due({ on: false })).toBe(false)
    expect(due({ lastActivity: null })).toBe(false)
    expect(due({ lastActivity: '2026-11-21T10:00:00.000Z', nowIso: plus(60 * 24 + 20) })).toBe(false)
  })
})

describe('ruNudgeTick', () => {
  const FSRS = '{"due":"2026-11-30T09:00:00.000Z","stability":3,"difficulty":5,"elapsed_days":0,"scheduled_days":3,"reps":2,"lapses":0,"learning_steps":0,"state":2,"last_review":"2026-11-20T09:00:00.000Z"}'
  const rig = () => {
    const db = openDb(':memory:')
    ruImport(db, [1, 2, 3].map((i) => ({ key: 'k' + i, kind: 'phrase', pos: i, en: 'en' + i, ru: 'ру' + i, note: null, source: 'test' })), 'plain', A)
    db.prepare("UPDATE ru_cards SET fsrs = ?, due_at = '2026-11-30T09:00:00.000Z', introduced_day = '2026-11-22', touched_at = ?").run(FSRS, A)
    // an answer for card 1 at A (a retry row, so it does not change any queue)
    db.prepare("INSERT INTO ru_reviews (card_id, at, day, grade, surface, first, retry) VALUES (1, ?, '2026-11-22', 'good', 'app', 0, 0)").run(A)
    const sent: { message: string; click?: string }[] = []
    return { db, sent, push: async (p: { message: string; click?: string }) => void sent.push(p) }
  }
  it('sends at +20, +60 and +180 minutes, with the link, and never a 4th', async () => {
    const { db, sent, push } = rig()
    await ruNudgeTick(db, plus(19), push); expect(sent).toHaveLength(0)
    await ruNudgeTick(db, plus(20), push); expect(sent).toHaveLength(1)
    expect(sent[0].message).toBe('Russian: 2-minute practice. 3 words ready.')
    expect(sent[0].click).toMatch(/\?tile=russian&round=1$/)
    await ruNudgeTick(db, plus(21), push); expect(sent).toHaveLength(1)
    await ruNudgeTick(db, plus(60), push); expect(sent).toHaveLength(2)
    await ruNudgeTick(db, plus(180), push); expect(sent).toHaveLength(3)
    await ruNudgeTick(db, plus(400), push); expect(sent).toHaveLength(3)
  })
  it('a new answer restarts the ladder, and the 4-a-day cap holds', async () => {
    const { db, sent, push } = rig()
    await ruNudgeTick(db, plus(20), push); await ruNudgeTick(db, plus(60), push); await ruNudgeTick(db, plus(180), push)
    const B = plus(200)
    db.prepare("INSERT INTO ru_reviews (card_id, at, day, grade, surface, first, retry) VALUES (2, ?, '2026-11-22', 'good', 'app', 0, 0)").run(B)
    await ruNudgeTick(db, plus(220), push); expect(sent).toHaveLength(4)
    await ruNudgeTick(db, plus(260), push); expect(sent).toHaveLength(4) // 5th: cap
  })
  it('a failing push is not recorded: the next tick retries', async () => {
    const { db, sent, push } = rig()
    let fail = true
    const flaky = async (p: { message: string }) => { if (fail) throw new Error('down'); await push(p) }
    const err = console.error; console.error = () => {}
    try { await ruNudgeTick(db, plus(20), flaky) } finally { console.error = err }
    expect(sent).toHaveLength(0)
    fail = false
    await ruNudgeTick(db, plus(21), flaky); expect(sent).toHaveLength(1)
  })
  it('off sends nothing; the setting round-trips; state resets on a new day', async () => {
    const { db, sent, push } = rig()
    expect(ruNudgeOn(db)).toBe(true)
    setRuNudge(db, false); expect(ruNudgeOn(db)).toBe(false)
    await ruNudgeTick(db, plus(20), push); expect(sent).toHaveLength(0)
    setRuNudge(db, true)
    await ruNudgeTick(db, plus(20), push); expect(sent).toHaveLength(1)
    const next = '2026-11-23T10:00:00.000Z'
    db.prepare("INSERT INTO ru_reviews (card_id, at, day, grade, surface, first, retry) VALUES (2, ?, '2026-11-23', 'good', 'app', 0, 0)").run(next)
    await ruNudgeTick(db, plus(20, next), push); expect(sent).toHaveLength(2)
  })
})
