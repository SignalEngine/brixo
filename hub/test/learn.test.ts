import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { localDay, totalXp } from '../src/day.js'
import { ingestPhoto, ingestText } from '../src/ingest.js'
import { accuracy, correct, logJudgment } from '../src/learn.js'
import { createApi } from '../src/api.js'
import { MEAL, fakeAi } from './fakes.js'

const AT = '2026-10-29T10:00:00.000Z'
const SINCE = '2026-10-01T00:00:00.000Z'

const rows = (store: ReturnType<typeof createStore>) => store.db.prepare('SELECT * FROM judgments ORDER BY id').all() as any[]

describe('learning log', () => {
  it('ingest logs one judgment per applied action with the exact prompt input', async () => {
    const store = createStore(openDb(':memory:'))
    const ai = fakeAi({ actions: [{ type: 'task', title: 'call Dave', side: 'work', lane: 'client' }, { type: 'metric', name: 'weight', value: 82.1, unit: 'kg' }] })
    const r = await ingestText(store, ai, 'call Dave and 82.1kg', AT)
    const j = rows(store)
    expect(j).toHaveLength(2)
    expect(j[0]).toMatchObject({ source: 'capture', question: 'capture.understand', version: 1, action: 'task', record_type: 'task', record_id: r.saved[0].id, payload: JSON.stringify({ message: 'call Dave and 82.1kg', entries: [], replyTo: null, now: 'Thu 2026-10-29 10:00', waterGlassMl: 300 }), at: AT })
    expect(JSON.parse(j[0].answer)).toMatchObject({ type: 'task', side: 'work' })
    expect(j[1]).toMatchObject({ action: 'metric', record_type: 'log', record_id: r.saved[1].id })
  })

  it('correct moves task side and records correction', async () => {
    const store = createStore(openDb(':memory:'))
    await ingestText(store, fakeAi({ actions: [{ type: 'task', title: 'call Dave', side: 'work', lane: 'client' }] }), 'call Dave', AT)
    const r = { judgmentIds: [1] }
    correct(store.db, { judgmentId: r.judgmentIds[0], field: 'side', to: 'life' }, AT)
    expect(store.listTasks()[0]).toMatchObject({ side: 'life', lane: null })
    correct(store.db, { judgmentId: r.judgmentIds[0], field: 'lane', to: 'own' }, AT)
    expect(store.listTasks()[0]).toMatchObject({ side: 'work', lane: 'own' })
    const c = store.db.prepare('SELECT * FROM corrections ORDER BY id').all() as any[]
    expect(c.map((x) => [x.judgment_id, x.field, x.from_value, x.to_value])).toEqual([
      [r.judgmentIds[0], 'side', 'work', 'life'],
      [r.judgmentIds[0], 'lane', '', 'own'],
    ])
  })

  it('a correction moves the open steps of a broken-down task with it', async () => {
    const store = createStore(openDb(':memory:'))
    await ingestText(store, fakeAi({ actions: [{ type: 'task', title: 'pricing page', side: 'work', lane: 'client' }] }), 'pricing page', AT)
    const parent = store.listTasks()[0]
    store.addTask({ title: 'step', side: 'work', lane: 'client', estMinutes: 20, firstStep: null, parentId: parent.id })
    correct(store.db, { judgmentId: 1, field: 'lane', to: 'own' }, AT)
    expect(store.listTasks().map((t) => t.lane)).toEqual(['own', 'own'])
    correct(store.db, { judgmentId: 1, field: 'side', to: 'life' }, AT)
    expect(store.listTasks().map((t) => t.side)).toEqual(['life', 'life'])
  })

  it('accuracy counts corrected judgments as wrong', () => {
    const store = createStore(openDb(':memory:'))
    const ids = [1, 2, 3].map((i) => {
      const t = store.addTask({ title: `t${i}`, side: 'work', lane: 'client', estMinutes: null, firstStep: null })
      return logJudgment(store.db, { source: 'capture', question: 'capture.classify', version: 1, payload: '{}', answer: '{}', model: 'm', action: 'task', recordType: 'task', recordId: t.id, at: AT })
    })
    correct(store.db, { judgmentId: ids[0], field: 'side', to: 'life' }, AT)
    correct(store.db, { judgmentId: ids[1], field: 'side', to: 'work' }, AT) // already work: a confirmation, not a correction
    expect(accuracy(store.db, 'capture.classify', SINCE)).toEqual({ n: 3, correct: 2 })
    expect(accuracy(store.db, 'capture.classify', '2026-11-01T00:00:00.000Z')).toEqual({ n: 0, correct: 0 })
    expect(accuracy(store.db, 'other', SINCE)).toEqual({ n: 0, correct: 0 })
  })

  it('meal corrected to note removes meal kcal from today', async () => {
    const store = createStore(openDb(':memory:'))
    await ingestPhoto(store, fakeAi({ understandPhoto: async () => ({ isFood: true, meal: MEAL }) }), Buffer.from([1]), 'toast', 'data/photos/1.jpg', AT)
    const kcal = () => store.logsOn(localDay(AT)).reduce((s, l) => s + (l.kcal ?? 0), 0)
    expect(kcal()).toBe(200)
    correct(store.db, { judgmentId: 1, field: 'type', to: 'note' }, AT)
    expect(kcal()).toBe(0)
    expect(totalXp(store.db)).toBe(0) // the meal's XP goes with it
    expect(store.logsOn(localDay(AT))[0]).toMatchObject({ kind: 'note', raw: 'toast' })
  })

  it('POST /api/corrections applies a correction; bad input is 400', async () => {
    const db = openDb(':memory:')
    const store = createStore(db)
    await ingestText(store, fakeAi({ actions: [{ type: 'task', title: 'x', side: 'work', lane: null }] }), 'x', AT)
    const r = { judgmentIds: [1] }
    const app = createApi(db)
    const post = (b: unknown) => app.request('/api/corrections', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
    expect((await post({ judgmentId: r.judgmentIds[0], field: 'side', to: 'life' })).status).toBe(200)
    expect(store.listTasks()[0].side).toBe('life')
    expect((await post({ judgmentId: r.judgmentIds[0], field: 'side', to: 'nope' })).status).toBe(400)
    expect((await post({ judgmentId: 999, field: 'side', to: 'life' })).status).toBe(404)
    expect((await post({ judgmentId: r.judgmentIds[0], field: 'bogus', to: 'life' })).status).toBe(400)
  })
})
