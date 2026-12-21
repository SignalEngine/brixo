import { describe, it, expect } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { normalizeActions, type Action } from '../src/ai.js'
import { createApi } from '../src/api.js'
import { totalXp } from '../src/day.js'
import { openDb } from '../src/db.js'
import { leftSentence } from '../src/evening.js'
import { ingestPhoto, ingestText } from '../src/ingest.js'
import { kcalTarget } from '../src/kcal.js'
import { runProposal, saveProposals, ALREADY_DONE, EXPIRED } from '../src/proposals.js'
import { createStore } from '../src/store.js'
import { MEAL, fakeAi } from './fakes.js'

const AT = '2026-10-29T10:00:00.000Z'
const rows = (db: DatabaseSync, table: string) => db.prepare(`SELECT * FROM ${table} ORDER BY id`).all() as any[]
const metric = (db: DatabaseSync, name: string, value: number, unit: string) =>
  db.prepare("INSERT INTO logs (kind, side, name, value, unit, raw, at) VALUES ('metric','life',?,?,?,?,?)").run(name, value, unit, name, '2026-09-01T10:00:00Z')
// Profile for target 2160 kcal (see kcal.test.ts).
const withTarget = (db: DatabaseSync) => { metric(db, 'height', 171, 'cm'); metric(db, 'age', 36, 'years'); metric(db, 'weight', 98.95, 'kg') }
const mars = { type: 'consider', description: 'mars bar', kcal: 230, proteinG: 2, carbsG: 35, fatG: 9, tip: 'Try a banana instead.' } as const satisfies Action
const stripMeal = ({ type: _t, tip: _p, ...m }: any) => m

describe('normalize consider', () => {
  it('keeps the meal numbers, trims and caps the tip, keeps null, drops negative kcal', () => {
    const out = normalizeActions({ actions: [
      { type: 'consider', description: 'mars', kcal: 230, proteinG: 2, tip: '  swap it  ' },
      { type: 'consider', description: 'pint', kcal: 180, tip: null },
      { type: 'consider', description: 'long', kcal: 10, tip: 'x'.repeat(200) },
      { type: 'consider', description: 'bad', kcal: -5, tip: 'hi' },
      { type: 'consider', description: 'none', kcal: null },
    ] }, new Set())
    expect(out).toEqual([
      { type: 'consider', description: 'mars', kcal: 230, proteinG: 2, carbsG: 0, fatG: 0, alcoholUnits: null, tip: 'swap it' },
      { type: 'consider', description: 'pint', kcal: 180, proteinG: 0, carbsG: 0, fatG: 0, alcoholUnits: null, tip: null },
      { type: 'consider', description: 'long', kcal: 10, proteinG: 0, carbsG: 0, fatG: 0, alcoholUnits: null, tip: 'x'.repeat(120) },
    ])
  })
})

describe('ingestText consider', () => {
  it('saves no log and no XP; reply has numbers, left-of-target and tip; one meal proposal', async () => {
    const s = createStore(openDb(':memory:')); withTarget(s.db)
    s.addLog({ value: null, unit: null, kcal: 500, proteinG: 0, carbsG: 0, fatG: 0, photoPath: null, kind: 'meal', side: 'life', name: 'lunch', raw: 'lunch', at: AT })
    const logs = rows(s.db, 'logs').length
    const r = await ingestText(s, fakeAi({ actions: [mars] }), 'should I eat a mars bar?', AT)
    expect(r.reply).toBe('mars bar ≈ 230 kcal, 2 g protein.\nIf you eat it: 1430 kcal left of 2160 today.\nTry a banana instead.')
    expect(rows(s.db, 'logs')).toHaveLength(logs)
    expect(r.saved).toEqual([]); expect(r.entryKeys).toEqual([])
    expect(totalXp(s.db)).toBe(0)
    expect(r.proposals).toEqual([{ id: 1, label: 'Log it: mars bar (230 kcal)' }])
    expect(JSON.parse(rows(s.db, 'proposals')[0].action)).toEqual({ type: 'meal', ...stripMeal(mars) })
  })

  it('over the target -> "n over"; no target -> no line 2; null tip -> no tip line', async () => {
    const s = createStore(openDb(':memory:')); withTarget(s.db)
    const big = { ...mars, kcal: 2220, tip: null }
    expect((await ingestText(s, fakeAi({ actions: [big] }), 'x', AT)).reply).toBe("mars bar ≈ 2220 kcal, 2 g protein.\nIf you eat it: 60 over today's 2160.")
    const bare = createStore(openDb(':memory:'))
    expect((await ingestText(bare, fakeAi({ actions: [{ ...mars, tip: null }] }), 'x', AT)).reply).toBe('mars bar ≈ 230 kcal, 2 g protein.')
  })
})

describe('ingestPhoto consider', () => {
  const ai = (consider: boolean, tip: string | null = null) => fakeAi({ understandPhoto: async () => ({ isFood: true, meal: MEAL, consider, tip }) })
  it('asking caption -> no log, no XP, proposal carrying photoPath; running it keeps the photo', async () => {
    const s = createStore(openDb(':memory:'))
    const r = await ingestPhoto(s, ai(true, 'Add yogurt.'), Buffer.from([1]), 'ok to eat?', 'data/photos/1.jpg', AT)
    expect(r.reply).toBe('toast ≈ 200 kcal, 6 g protein.\nAdd yogurt.')
    expect(rows(s.db, 'logs')).toHaveLength(0); expect(totalXp(s.db)).toBe(0)
    expect(r.proposals).toEqual([{ id: 1, label: 'Log it: toast (200 kcal)' }])
    expect(JSON.parse(rows(s.db, 'proposals')[0].action).photoPath).toBe('data/photos/1.jpg')
    runProposal(s, 1, AT)
    expect(rows(s.db, 'logs')).toMatchObject([{ kind: 'meal', kcal: 200, photo_path: 'data/photos/1.jpg' }])
  })

  it('a logged food says what is left of today, and over or hit once past it', async () => {
    const s = createStore(openDb(':memory:'))
    withTarget(s.db)
    const r = await ingestPhoto(s, ai(false), Buffer.from([1]), undefined, 'data/photos/1.jpg', AT)
    const target = kcalTarget(s.db, AT)!.target
    expect(r.reply).toBe(`Logged toast: 200 kcal, 6 g protein. ${new Intl.NumberFormat('en-GB').format(target - 200)} kcal and 152 g protein left today.`) // a rest day: 98.95 kg x 1.6 = 158 g
    s.addLog({ kind: 'meal', side: 'life', name: 'feast', value: null, unit: null, kcal: target + 100, proteinG: 200, carbsG: null, fatG: null, photoPath: null, raw: '', at: AT })
    const kt = kcalTarget(s.db, AT)!, fmt = new Intl.NumberFormat('en-GB').format, under = kt.tdee + kt.stepsBonus - target - 300
    expect(under).toBeGreaterThan(0) // the 0.5 kg/week goal sits ~550 below maintenance
    expect(leftSentence(s.db, AT)).toBe(`300 kcal over your goal, ${fmt(under)} under maintenance, protein target hit.`)
    s.addLog({ kind: 'meal', side: 'life', name: 'pudding', value: null, unit: null, kcal: under + 50, proteinG: 0, carbsG: null, fatG: null, photoPath: null, raw: '', at: AT })
    expect(leftSentence(s.db, AT)).toBe(`${fmt(300 + under + 50)} kcal over your goal, 50 over maintenance, protein target hit.`)
  })

  it('two foods in one message get one left line, and the manual form gets it too', async () => {
    const s = createStore(openDb(':memory:'))
    withTarget(s.db)
    const two = await ingestText(s, fakeAi({ understand: async () => [{ type: 'meal', ...MEAL }, { type: 'meal', ...MEAL }] }), 'eggs and toast', AT)
    expect(two.reply.match(/left today/g)).toHaveLength(1)
    const res = await (await createApi(s.db).request('/api/logs', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify({ kind: 'meal', side: 'life', name: 'apple', kcal: 50 }) })).json() as { left?: string }
    expect(res.left).toMatch(/^Today: /)
    expect(res).toHaveProperty('food')
  })

  it('no caption / consider false -> logs as before', async () => {
    const s = createStore(openDb(':memory:'))
    const r = await ingestPhoto(s, ai(false), Buffer.from([1]), undefined, 'data/photos/1.jpg', AT)
    expect(r.reply).toBe('Logged toast: 200 kcal, 6 g protein.')
    expect(rows(s.db, 'logs')).toHaveLength(1)
    expect(r.proposals).toBeUndefined()
  })
})

describe('"Log it" proposal', () => {
  const P = { type: 'meal', description: 'toast', kcal: 200, proteinG: 6, carbsG: 30, fatG: 5 } as const
  it('creates the same rows + XP as the typed meal (once only, 409 via API)', async () => {
    const typed = createStore(openDb(':memory:')), prop = createStore(openDb(':memory:'))
    const t = await ingestText(typed, fakeAi({ actions: [{ ...P }] }), 'x', AT)
    const [p] = saveProposals(prop, [P], AT)
    const ran = runProposal(prop, p.id, AT)
    const strip = (xs: any[]) => xs.map(({ id: _i, raw: _r, ...x }) => x)
    expect(strip(rows(prop.db, 'logs'))).toEqual(strip(rows(typed.db, 'logs')))
    const xp = (d: any) => rows(d, 'xp_events').map((r: any) => ({ ...r, reason: r.reason.replace(/:[0-9a-f]{4}$/, ':rnd') })) // meal keys carry a random suffix
    expect(xp(prop.db)).toEqual(xp(typed.db))
    expect(ran).toMatchObject({ status: 'ok', entryKeys: t.entryKeys })
    expect(runProposal(prop, p.id, AT)).toEqual({ status: 'done', reply: ALREADY_DONE })
    expect(rows(prop.db, 'logs')).toHaveLength(1)
  })

  it('expires after 24 h and creates nothing', () => {
    const s = createStore(openDb(':memory:'))
    const [p] = saveProposals(s, [P], AT)
    expect(runProposal(s, p.id, '2026-10-30T10:00:01.000Z')).toEqual({ status: 'expired', reply: EXPIRED })
    expect(rows(s.db, 'logs')).toHaveLength(0)
  })

  it('API: capture result carries the Log it proposal; run 200 then 409', async () => {
    const db = openDb(':memory:')
    const app = createApi(db, { ai: fakeAi({ actions: [mars] }) })
    const post = (path: string, body: unknown = {}) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const cap = await (await post('/api/capture', { text: 'should I eat a mars bar?' })).json()
    expect(cap.proposals).toEqual([{ id: 1, label: 'Log it: mars bar (230 kcal)' }])
    expect((await post('/api/proposals/1/run')).status).toBe(200)
    expect((await post('/api/proposals/1/run')).status).toBe(409)
    expect(rows(db, 'logs')).toMatchObject([{ kind: 'meal', name: 'mars bar' }])
  })
})

describe('several considers = one pick', () => {
  const three = [mars, { ...mars, description: 'pint' }, { ...mars, description: 'wrap' }]
  it('shared group, "I had this" labels; running one closes the other two without logging them', async () => {
    const s = createStore(openDb(':memory:'))
    const r = await ingestText(s, fakeAi({ actions: three }), 'which one?', AT)
    expect(r.proposals!.map((p) => p.label)).toEqual(['I had this: mars bar (230 kcal)', 'I had this: pint (230 kcal)', 'I had this: wrap (230 kcal)'])
    const ids = r.proposals!.map((p) => p.id)
    expect(runProposal(s, ids[1], AT).status).toBe('ok')
    expect(rows(s.db, 'logs')).toMatchObject([{ kind: 'meal', name: 'pint' }])
    expect(runProposal(s, ids[0], AT)).toMatchObject({ status: 'done', reply: ALREADY_DONE })
    expect(runProposal(s, ids[2], AT).status).toBe('done')
    expect(rows(s.db, 'logs')).toHaveLength(1)
  })
  it('a single consider keeps "Log it:"; a group never closes another group', async () => {
    const s = createStore(openDb(':memory:'))
    const one = await ingestText(s, fakeAi({ actions: [mars] }), 'x', AT)
    expect(one.proposals![0].label).toBe('Log it: mars bar (230 kcal)')
    const g1 = await ingestText(s, fakeAi({ actions: three.slice(0, 2) }), 'y', AT)
    const g2 = await ingestText(s, fakeAi({ actions: three.slice(0, 2) }), 'z', AT)
    runProposal(s, g1.proposals![0].id, AT)
    expect(runProposal(s, g2.proposals![0].id, AT).status).toBe('ok')
    expect(runProposal(s, one.proposals![0].id, AT).status).toBe('ok')
  })
})

describe('one maintenance figure', () => {
  it('buildContext carries the same maintenance the over-goal line uses; null with no profile; the prompt says to quote only it', async () => {
    const { buildContext } = await import('../src/ingest.js')
    const { ANSWER_PROMPT } = await import('../src/ai.js')
    const s = createStore(openDb(':memory:'))
    expect((buildContext(s, 'q', AT) as any).kcal.maintenance).toBeNull()
    withTarget(s.db)
    const kt = kcalTarget(s.db, AT)!
    expect((buildContext(s, 'q', AT) as any).kcal.maintenance).toBe(kt.tdee + kt.stepsBonus)
    expect(ANSWER_PROMPT).toContain('quote only kcal.maintenance')
  })
})
