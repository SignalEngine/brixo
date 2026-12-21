import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { awardXp, localDay, totalXp } from '../src/day.js'
import { AI_DOWN, ingestPhoto, ingestText, resolveEntries } from '../src/ingest.js'
import { MEAL, fakeAi } from './fakes.js'

const AT = '2026-10-29T10:00:00.000Z'
const DAY = localDay(AT)
const store = () => createStore(openDb(':memory:'))
const NOTE_FAILED = "Saved as a note — couldn't sort it."
const blank = { value: null, unit: null, kcal: null, proteinG: null, carbsG: null, fatG: null, photoPath: null }
const yogurt = (s: ReturnType<typeof store>) =>
  s.addLog({ ...blank, kind: 'meal', side: 'life', name: 'yogurt', kcal: 125, proteinG: 12, carbsG: 10, fatG: 3, raw: 'yogurt', at: AT })
const rows = (s: ReturnType<typeof store>, table: string) => s.db.prepare(`SELECT * FROM ${table} ORDER BY id`).all() as any[]

describe('ingestText (Claude understands, code applies)', () => {
  it('"did legs, 82kg after" -> habit + metric, one judgment each with the exact prompt input', async () => {
    const s = store()
    const ai = fakeAi({ actions: [{ type: 'habit', name: 'legs' }, { type: 'metric', name: 'weight', value: 82, unit: 'kg' }] })
    const r = await ingestText(s, ai, 'did legs, 82kg after', AT)
    expect(s.logsOn(DAY).map((l) => [l.kind, l.name, l.value])).toEqual([['habit', 'legs', null], ['metric', 'weight', 82]])
    expect(totalXp(s.db)).toBe(4)
    expect(r.reply).toBe('Habit: legs\nMetric: weight 82 kg')
    const j = rows(s, 'judgments')
    expect(j).toHaveLength(2)
    expect(j[0]).toMatchObject({ source: 'capture', question: 'capture.understand', version: 1, action: 'habit', record_type: 'log', model: 'claude-sonnet-5-5' })
    expect(j[0].payload).toBe(JSON.stringify({ message: 'did legs, 82kg after', entries: [], replyTo: null, now: 'Thu 2026-10-29 10:00', waterGlassMl: 300 }))
    expect(JSON.parse(j[1].answer)).toEqual({ type: 'metric', name: 'weight', value: 82, unit: 'kg' })
  })

  it('task action: work/client and life (life has no lane)', async () => {
    const s = store()
    const ai = fakeAi({ actions: [
      { type: 'task', title: 'call Dave', side: 'work', lane: 'client' },
      { type: 'task', title: 'buy milk', side: 'life', lane: 'own' },
    ] })
    const r = await ingestText(s, ai, 'call Dave, buy milk', AT)
    expect(s.listTasks()).toMatchObject([{ title: 'call Dave', side: 'work', lane: 'client' }, { title: 'buy milk', side: 'life', lane: null }])
    expect(r.reply).toBe('Task: call Dave (work/client)\nTask: buy milk (life)')
  })

  it('"remove the yogurt, I had butter" -> yogurt demoted to note AND butter meal', async () => {
    const s = store()
    const y = yogurt(s)
    const ai = fakeAi({ actions: [{ type: 'remove', key: `log_${y.id}` }, { type: 'meal', ...MEAL, description: 'butter' }] })
    const r = await ingestText(s, ai, "remove the yogurt, I had butter", AT)
    expect(ai.inputs[0].entries.map((e) => e.key)).toEqual([`log_${y.id}`])
    const logs = s.logsOn(DAY)
    expect(logs.find((l) => l.id === y.id)).toMatchObject({ kind: 'note', kcal: null })
    expect(logs.find((l) => l.name === 'butter')).toMatchObject({ kind: 'meal', kcal: 200 })
    expect(r.reply.startsWith('Removed: meal: yogurt')).toBe(true)
  })

  it('removing a meal takes its XP back', async () => {
    const s = store()
    const y = yogurt(s)
    awardXp(s.db, 'meal', AT, `log:${y.id}`) // meal awards are keyed by their log row
    await ingestText(s, fakeAi({ actions: [{ type: 'remove', key: `log_${y.id}` }] }), 'undo yogurt', AT)
    expect(totalXp(s.db)).toBe(0)
  })

  it('remove a task -> dropped', async () => {
    const s = store()
    const t = s.addTask({ title: 'Dave', side: 'work', lane: 'client', estMinutes: null, firstStep: null })
    await ingestText(s, fakeAi({ actions: [{ type: 'remove', key: `task_${t.id}` }] }), 'drop the Dave task', AT)
    expect(s.listTasks()[0].status).toBe('dropped')
  })

  it('remove a task already done -> dropped and its XP taken back', async () => {
    const s = store()
    const t = s.addTask({ title: 'Dave', side: 'work', lane: 'client', estMinutes: null, firstStep: null })
    s.finishTask(t.id)
    await ingestText(s, fakeAi({ actions: [{ type: 'remove', key: `task_${t.id}` }] }), 'remove that', AT, resolveEntries(s, [`task_${t.id}`]))
    expect(s.listTasks()[0].status).toBe('dropped')
    expect(totalXp(s.db)).toBe(0)
  })

  it('remove writes no correction (but a judgment)', async () => {
    const s = store()
    const y = yogurt(s)
    await ingestText(s, fakeAi({ actions: [{ type: 'remove', key: `log_${y.id}` }] }), 'remove yogurt', AT)
    expect(rows(s, 'corrections')).toEqual([])
    expect(rows(s, 'judgments').map((j) => j.action)).toEqual(['remove'])
  })

  it('reply "no that\'s work" to a life task -> task side work + correction row', async () => {
    const s = store()
    const first = await ingestText(s, fakeAi({ actions: [{ type: 'task', title: 'call Dave', side: 'life', lane: null }] }), 'call Dave', AT)
    expect(first.entryKeys).toEqual(['task_1'])
    const replyTo = resolveEntries(s, first.entryKeys)
    const ai = fakeAi({ actions: [{ type: 'correct', key: 'task_1', field: 'side', to: 'work' }] })
    const r = await ingestText(s, ai, "no that's work", AT, replyTo)
    expect(ai.inputs[0].replyTo).toEqual([{ key: 'task_1', label: 'task: call Dave' }])
    expect(s.listTasks()[0]).toMatchObject({ side: 'work' })
    expect(rows(s, 'corrections')).toMatchObject([{ judgment_id: 1, field: 'side', from_value: 'life', to_value: 'work' }])
    expect(r.reply).toBe('Moved to work: call Dave')
  })

  it('correct on an entry with no creating judgment still applies, without a correction row', async () => {
    const s = store()
    const t = s.addTask({ title: 'old', side: 'life', lane: null, estMinutes: null, firstStep: null })
    await ingestText(s, fakeAi({ actions: [{ type: 'correct', key: `task_${t.id}`, field: 'lane', to: 'own' }] }), 'that is mine', AT)
    expect(s.listTasks()[0]).toMatchObject({ side: 'work', lane: 'own' })
    expect(rows(s, 'corrections')).toEqual([])
  })

  it('unknown key in remove -> nothing changed, reply says nothing removed', async () => {
    const s = store()
    const y = yogurt(s)
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'remove', key: 'log_999' }] }), 'remove it', AT)
    expect(r.reply).toBe("Nothing removed — couldn't find that entry.")
    expect(s.logsOn(DAY).find((l) => l.id === y.id)?.kind).toBe('meal')
  })

  it('unclear -> reply is the question, nothing changed', async () => {
    const s = store()
    const y = yogurt(s)
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'unclear', question: 'Which yogurt?' }] }), 'remove it', AT)
    expect(r.reply).toBe('Which yogurt?')
    expect(s.logsOn(DAY)).toHaveLength(1)
    expect(s.logsOn(DAY)[0].kind).toBe('meal')
    expect(rows(s, 'judgments')).toEqual([])
    expect(y.id).toBe(1)
  })

  it('AI throws -> capture row failed (raw kept there), no junk note, honest reply', async () => {
    const s = store()
    const r = await ingestText(s, fakeAi({ understand: async () => { throw new Error('timeout') } }), 'whatever I said', AT)
    expect(r.reply).toBe(AI_DOWN)
    expect(rows(s, 'captures')).toMatchObject([{ raw: 'whatever I said', status: 'failed' }])
    expect(s.logsOn(DAY)).toEqual([])
  })

  it('AI throws on a bare weigh-in -> weight still logged in kg', async () => {
    for (const msg of ['Weight 70', 'weight 70 kg', 'my weight is 71']) {
      const s = store()
      const r = await ingestText(s, fakeAi({ understand: async () => { throw new Error('limit') } }), msg, AT)
      expect(r.reply).toMatch(/^Metric: weight \d+(\.\d+)? kg$/)
      expect(s.logsOn(DAY)).toMatchObject([{ kind: 'metric', name: 'weight', unit: 'kg' }])
      expect(rows(s, 'captures')[0].status).toBe('done')
    }
    const s = store() // not a bare weigh-in: no guessing
    await ingestText(s, fakeAi({ understand: async () => { throw new Error('limit') } }), 'weight 95 and a coffee', AT)
    expect(s.logsOn(DAY)).toEqual([])
  })

  it('capture row exists (status new) before the AI call resolves, then done', async () => {
    const s = store()
    let during: any[] = []
    const ai = fakeAi({ understand: async () => { during = rows(s, 'captures'); return [{ type: 'note', text: 'hi' }] } })
    await ingestText(s, ai, 'hi', AT)
    expect(during).toMatchObject([{ raw: 'hi', status: 'new' }])
    expect(rows(s, 'captures')[0].status).toBe('done')
  })

  it('no valid actions -> raw note, nothing lost', async () => {
    const s = store()
    const r = await ingestText(s, fakeAi({ actions: [] }), 'mumble', AT)
    expect(r.reply).toBe(NOTE_FAILED)
    expect(s.logsOn(DAY)).toMatchObject([{ kind: 'note', raw: 'mumble' }])
  })

  it('entries shown to the model: open tasks + non-note logs, newest first, max 20', async () => {
    const s = store()
    for (let i = 0; i < 25; i++) s.addTask({ title: `t${i}`, side: 'life', lane: null, estMinutes: null, firstStep: null })
    const ai = fakeAi()
    await ingestText(s, ai, 'x', AT)
    expect(ai.inputs[0].entries).toHaveLength(20)
  })
})

describe('ingestText reminders', () => {
  const rem = (over: object = {}) => ({ type: 'reminder' as const, text: 'call mum', side: 'life' as const, lane: null, kind: 'ping' as const, at: '2026-10-30 09:00', repeat: null, ...over })

  it('model is told the London time', async () => {
    const ai = fakeAi()
    await ingestText(store(), ai, 'x', AT)
    expect(ai.inputs[0].now).toBe('Thu 2026-10-29 10:00')
  })

  it('one-off: stored at the UTC instant, key reminder:<id>, reply line, judgment', async () => {
    const s = store()
    const r = await ingestText(s, fakeAi({ actions: [rem()] }), 'remind me tomorrow 9 to call mum', AT)
    expect(rows(s, 'reminders')).toMatchObject([{ text: 'call mum', side: 'life', kind: 'ping', due_at: '2026-10-30T09:00:00.000Z', repeat: null, status: 'open' }])
    expect(r.entryKeys).toEqual(['reminder:1'])
    expect(r.reply).toBe('Reminder: call mum — Fri 30 Oct 09:00')
    expect(rows(s, 'judgments')).toMatchObject([{ action: 'reminder', record_type: 'reminder', record_id: 1 }])
  })

  it('one-off in BST converts to UTC', async () => {
    const s = store()
    await ingestText(s, fakeAi({ actions: [rem({ at: '2026-10-24 09:00' })] }), 'x', '2026-10-20T10:00:00.000Z')
    expect(rows(s, 'reminders')[0].due_at).toBe('2026-10-24T08:00:00.000Z')
  })

  it('repeat: due_at = next slot, reply says Every ...', async () => {
    const s = store()
    const days = ['mon', 'tue', 'wed', 'thu', 'fri'] as const
    const r = await ingestText(s, fakeAi({ actions: [rem({ text: 'standup', at: null, repeat: { days: [...days], time: '08:00' } })] }), 'x', AT)
    expect(rows(s, 'reminders')[0]).toMatchObject({ due_at: '2026-10-30T08:00:00.000Z', repeat: JSON.stringify({ days: [...days], time: '08:00' }) })
    expect(r.reply).toBe('Weekdays 08:00: standup')
  })

  it('"remove" on a reminder key drops it; today\'s entries offer it', async () => {
    const s = store()
    await ingestText(s, fakeAi({ actions: [rem()] }), 'x', AT)
    const ai = fakeAi({ actions: [{ type: 'remove', key: 'reminder:1' }] })
    const r = await ingestText(s, ai, 'forget that reminder', AT)
    expect(ai.inputs[0].entries.map((e) => e.key)).toEqual(['reminder:1'])
    expect(rows(s, 'reminders')[0].status).toBe('dropped')
    expect(r.reply.startsWith('Removed: reminder: call mum')).toBe(true)
    expect(resolveEntries(s, ['reminder:1'])).toEqual([])
  })

  it('a correct on a reminder changes nothing', async () => {
    const s = store()
    await ingestText(s, fakeAi({ actions: [rem()] }), 'x', AT)
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'correct', key: 'reminder:1', field: 'side', to: 'work' }] }), 'x', AT)
    expect(r.reply).toBe("Couldn't change that — only tasks have a side or lane.")
    expect(rows(s, 'reminders')[0].side).toBe('life')
  })

  it('a correct on a task and its reminder (one reply): only the task line', async () => {
    const s = store()
    await ingestText(s, fakeAi({ actions: [rem(), { type: 'task', title: 'call Dave', side: 'work', lane: 'own' }] }), 'x', AT)
    const task = rows(s, 'tasks')[0]
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'correct', key: `task_${task.id}`, field: 'lane', to: 'client' }, { type: 'correct', key: 'reminder:1', field: 'lane', to: 'client' }] }), "that's client", AT)
    expect(r.reply).toBe('Moved to work/client: call Dave')
  })
})

describe('ingestPhoto', () => {
  it('not food -> note, no meal', async () => {
    const s = store()
    const r = await ingestPhoto(s, fakeAi({ understandPhoto: async () => ({ isFood: false, meal: null }) }), Buffer.from([1]), 'cat', 'data/photos/1.jpg', AT)
    expect(r.reply).not.toContain("doesn't look like food")
    expect(s.logsOn(DAY)).toMatchObject([{ kind: 'note', name: 'photo', photoPath: 'data/photos/1.jpg' }, { kind: 'note', raw: 'cat' }])
  })

  it('food photo -> meal with kcal and a judgment', async () => {
    const s = store()
    const r = await ingestPhoto(s, fakeAi({ understandPhoto: async () => ({ isFood: true, meal: MEAL }) }), Buffer.from([1]), 'toast', 'data/photos/1.jpg', AT)
    expect(s.logsOn(DAY)[0]).toMatchObject({ kind: 'meal', kcal: 200, raw: 'toast' })
    expect(r.entryKeys).toEqual(['log_1'])
    expect(rows(s, 'judgments')).toMatchObject([{ question: 'capture.photo', action: 'meal' }])
  })

  it('photo call fails once -> retried, caption + photo still a meal', async () => {
    const s = store()
    let calls = 0
    const understandPhoto = async () => { if (++calls === 1) throw new Error('blip'); return { isFood: true, meal: MEAL } }
    await ingestPhoto(s, fakeAi({ understandPhoto }), Buffer.from([1]), '150g of this', 'data/photos/1.jpg', AT)
    expect(calls).toBe(2)
    expect(s.logsOn(DAY)[0]).toMatchObject({ kind: 'meal', kcal: 200, raw: '150g of this' })
  })

  it('AI throws or food without a meal -> note, nothing lost', async () => {
    // A throw is a photo note, then the caption goes through the text path (no actions here, so a second note).
    const cases: [() => Promise<any>, number][] = [[async () => { throw new Error('x') }, 2], [async () => ({ isFood: true, meal: null }), 1]]
    for (const [understandPhoto, notes] of cases) {
      const s = store()
      const r = await ingestPhoto(s, fakeAi({ understandPhoto }), Buffer.from([1]), 'lunch', 'data/photos/1.jpg', AT)
      expect(r.reply).toBe(NOTE_FAILED)
      expect(s.logsOn(DAY)).toHaveLength(notes)
      expect(s.logsOn(DAY).every((l) => l.kind === 'note' && l.raw === 'lunch')).toBe(true)
    }
  })
})

describe('hub_replies', () => {
  it('survives reopen of the db', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'hub-replies-')), 'hub.db')
    const a = createStore(openDb(path))
    a.saveReply(77, ['task_1', 'log_2'])
    const b = createStore(openDb(path))
    expect(b.replyKeys(77)).toEqual(['task_1', 'log_2'])
    expect(b.replyKeys(78)).toEqual([])
  })
})
