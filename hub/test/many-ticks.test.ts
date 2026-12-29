import { describe, expect, it } from 'vitest'
import type { Action } from '../src/ai.js'
import { addDaily, dailiesToday } from '../src/dailies.js'
import { openDb } from '../src/db.js'
import { ingestText } from '../src/ingest.js'
import { runProposal, saveProposals, isTickYes } from '../src/proposals.js'
import { createStore } from '../src/store.js'
import { fakeAi } from './fakes.js'

// "All of them" once ticked a whole work list in one go. Three or more tasks from one message now need a yes first.
const AT = '2026-11-02T10:00:00.000Z', LATER = '2026-11-02T10:01:00.000Z'
function setup(work = 4, life = 0, daily: string[] = []) {
  const store = createStore(openDb(':memory:'))
  for (let i = 0; i < work; i++) store.addTask({ title: `Paint fence ${i}`, side: 'work', lane: 'own', estMinutes: null, firstStep: null })
  for (let i = 0; i < life; i++) store.addTask({ title: `Water plant ${i}`, side: 'life', lane: null, estMinutes: null, firstStep: null })
  for (const title of daily) addDaily(store.db, { title }, '2026-11-01T08:00:00.000Z')
  const ids = store.listTasks(undefined, 'open').map((t) => t.id)
  const go = (actions: Action[], extra: object = {}, text = 'all of them', at = AT) => ingestText(store, fakeAi({ actions }), text, at, actions.length ? ids.map((id) => ({ key: `task_${id}`, label: 'x' })) : null, extra)
  const done = (n = ids.length): Action[] => ids.slice(0, n).map((id) => ({ type: 'done', key: `task_${id}` }))
  const ticks = (): Action[] => daily.map((title) => ({ type: 'tick', title }))
  return { store, ids, go, done, ticks, open: () => store.listTasks(undefined, 'open').length, ticked: () => dailiesToday(store.db, AT).filter((d) => d.done).length }
}

describe('many tasks from one message', () => {
  it('talk: says the count and the list, asks once, and a no ticks nothing', async () => {
    const t = setup(4), asked: string[] = []
    const r = await t.go(t.done(), { confirmStack: async (q: string) => { asked.push(q); return false } })
    expect(asked).toEqual(['That ticks off 4 work tasks. Tick them all?'])
    expect(r.reply).toBe('Okay, left that.')
    expect(t.open()).toBe(4)
  })
  it('talk: a yes ticks them all and says the count done', async () => {
    const t = setup(3, 1)
    const r = await t.go(t.done(), { confirmStack: async () => true })
    expect(r.reply).toBe('Done: 3 work tasks and 1 life task.')
    expect(t.open()).toBe(0)
  })
  it('talk: nothing is ticked while the question is open', async () => {
    const t = setup(3)
    let during = -1
    await t.go(t.done(), { confirmStack: async () => { during = t.open(); return true } })
    expect(during).toBe(3)
  })
  it('daily ones in the same message wait for the same yes', async () => {
    const t = setup(3, 0, ['Stretch', 'Shower']), asked: string[] = []
    await t.go([...t.ticks(), ...t.done()], { confirmStack: async (q: string) => { asked.push(q); expect(t.ticked()).toBe(0); return true } })
    expect(asked).toEqual(['That ticks off 3 work tasks and 2 daily ones. Tick them all?'])
    expect([t.open(), t.ticked()]).toEqual([0, 2])
  })
  it('chat: a button waits; a typed yes runs it', async () => {
    const t = setup(4)
    const r = await t.go(t.done())
    expect(r.reply).toBe('That ticks off 4 work tasks. Tick them all?')
    expect(r.proposals?.map((p) => p.label)).toEqual(['Tick 4 work tasks'])
    expect(t.open()).toBe(4)
    t.store.db.prepare("INSERT INTO lily_turns (who, source, text, at, keys) VALUES ('lily', 'app', ?, ?, ?)").run(r.reply, AT, JSON.stringify([{ text: 'x', data: `p:${r.proposals![0].id}` }]))
    expect((await t.go([], { allowStack: true }, 'Yes, tick them all.', LATER)).reply).toBe('Done: 4 work tasks.')
    expect(t.open()).toBe(0)
  })
  it.each(['tick them all', 'All of them.', 'yes, tick them'])('chat: "%s" is a yes to this question and to no other offer', async (said) => {
    const t = setup(4), offer = (reply: string, id: number) => t.store.db.prepare("INSERT INTO lily_turns (who, source, text, at, keys) VALUES ('lily', 'app', ?, ?, ?)").run(reply, AT, JSON.stringify([{ text: 'x', data: `p:${id}` }]))
    const [other] = saveProposals(t.store, [{ type: 'task', title: 'Buy paint', side: 'life', lane: null, estMinutes: null, firstStep: null } as never], AT)
    offer('Shall I add it?', other.id)
    await t.go([{ type: 'question', text: said } as never], { allowStack: true }, said, LATER).catch(() => {})
    expect(t.open()).toBe(4)
    const r = await t.go(t.done()); offer(r.reply, r.proposals![0].id)
    expect((await t.go([], { allowStack: true }, said, LATER)).reply).toBe('Done: 4 work tasks.')
  })
  it('chat: asked twice, only the newest button can run', async () => {
    const t = setup(4)
    const a = await t.go(t.done()), b = await t.go(t.done(3), {}, 'those three', LATER)
    expect(runProposal(t.store, a.proposals![0].id, LATER).status).toBe('done')
    expect(runProposal(t.store, b.proposals![0].id, LATER).status).toBe('ok')
    expect(t.open()).toBe(1)
  })
  it('one ticked in the meantime is not counted or paid again', async () => {
    const t = setup(4), r = await t.go(t.done())
    t.store.finishTask(t.ids[0])
    expect(runProposal(t.store, r.proposals![0].id, LATER).reply).toBe('Done: 3 work tasks.')
    expect((t.store.db.prepare("SELECT COUNT(*) n FROM xp_events WHERE reason LIKE 'task:%'").get() as { n: number }).n).toBe(4)
  })
  it('a task and its own step: both counted, the step paid with its task as ever', async () => {
    const t = setup(3)
    const [p, c] = t.ids
    t.store.db.prepare('UPDATE tasks SET parent_id = ? WHERE id = ?').run(p, c)
    const r = await t.go([{ type: 'done', key: `task_${c}` }, { type: 'done', key: `task_${p}` }, { type: 'done', key: `task_${t.ids[2]}` }], { confirmStack: async () => true })
    expect(r.reply).toBe('Done: 3 work tasks.')
    expect(t.open()).toBe(0)
    expect((t.store.db.prepare("SELECT COUNT(*) n FROM xp_events WHERE reason LIKE 'task:%'").get() as { n: number }).n).toBe(2)
  })
  it('a yes the next day leaves the new day\'s daily ones alone', async () => {
    const t = setup(3, 0, ['Stretch']), r = await t.go([...t.done(), ...t.ticks()], {}, 'all', '2026-11-02T22:00:00.000Z')
    const next = '2026-11-03T08:00:00.000Z'
    expect(runProposal(t.store, r.proposals![0].id, next).reply).toBe('Done: 3 work tasks.')
    expect(dailiesToday(t.store.db, next)[0].done).toBe(false)
  })
  it('two named tasks, the same task twice, and daily ones alone stay instant', async () => {
    const ask = { confirmStack: async () => { throw new Error('asked') } }
    const two = setup(4); await two.go(two.done(2), ask); expect(two.open()).toBe(2)
    const same = setup(4); await same.go([...same.done(1), ...same.done(1), ...same.done(1)], ask); expect(same.open()).toBe(3)
    const day = setup(0, 0, ['Stretch', 'Shower', 'Teeth']); await day.go(day.ticks(), ask); expect(day.ticked()).toBe(3)
  })
})

it.each(['yup, tick them all', 'go ahead, tick them all', 'tick all of them', 'yes please, tick them all', 'please tick them all', 'Tick them all, thanks.', 'all of them'])('"%s" is a yes to the lot', (t) => expect(isTickYes(t)).toBe(true))
it.each(['tick it', 'tick it off', 'not all of them', 'no, all of them', 'all but one', 'all of them except the first', 'please', 'go ahead'])('"%s" is not', (t) => expect(isTickYes(t)).toBe(false))
