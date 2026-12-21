import { describe, it, expect } from 'vitest'
import { search, latest, updateItemText } from '../src/brain.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { runningBlock, startBlock } from '../src/blocks.js'
import { totalXp } from '../src/day.js'
import { buildContext, ingestText, removeEntry, resolveEntries } from '../src/ingest.js'
import { fakeAi } from './fakes.js'

const AT = '2026-10-29T10:00:00.000Z'
const store = () => createStore(openDb(':memory:'))
const rows = (s: ReturnType<typeof store>, table: string) => s.db.prepare(`SELECT * FROM ${table} ORDER BY id`).all() as any[]
const task = (s: ReturnType<typeof store>, title: string, side: 'work' | 'life', lane: 'client' | 'own' | null, firstStep: string | null = null) =>
  s.addTask({ title, side, lane, estMinutes: null, firstStep })
const deferred = <T,>() => { let resolve!: (v: T) => void; const promise = new Promise<T>((r) => { resolve = r }); return { promise, resolve } }

describe('note / idea -> logs row + linked item', () => {
  it('idea: item + mirrored note log carrying the side; reply names it; key is the log', async () => {
    const s = store()
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'idea', text: 'gym tracker for lifters', side: 'work' }] }), 'idea: gym tracker for lifters', AT)
    expect(r.reply).toBe('Idea: gym tracker for lifters')
    const log = rows(s, 'logs')[0]
    expect(log).toMatchObject({ kind: 'note', side: 'work', name: 'gym tracker for lifters' })
    expect(r.entryKeys).toEqual([`log_${log.id}`])
    const [item] = latest(s.db)
    expect(item).toMatchObject({ kind: 'idea', side: 'work', text: 'idea: gym tracker for lifters', logId: log.id, at: AT })
    expect(search(s.db, 'lifters', AT)).toHaveLength(1)
  })

  it('note: now carries a side onto the log and the item', async () => {
    const s = store()
    await ingestText(s, fakeAi({ actions: [{ type: 'note', text: 'call back Acme re invoice', side: 'work' }] }), 'call back Acme re invoice', AT)
    expect(rows(s, 'logs')[0]).toMatchObject({ kind: 'note', side: 'work' })
    expect(latest(s.db)[0]).toMatchObject({ kind: 'note', side: 'work' })
  })

  it('understand failed -> no junk note, no item (the raw text stays in captures)', async () => {
    const s = store()
    await ingestText(s, fakeAi({ understand: async () => { throw new Error('down') } }), 'hmm', AT)
    expect(rows(s, 'logs')).toHaveLength(0)
    expect(latest(s.db)).toHaveLength(0)
  })

  it('removing the note by reply deletes its item (and it leaves search)', async () => {
    const s = store()
    const first = await ingestText(s, fakeAi({ actions: [{ type: 'idea', text: 'pricing experiment', side: 'work' }] }), 'pricing experiment', AT)
    expect(search(s.db, 'pricing', AT)).toHaveLength(1)
    const key = first.entryKeys[0]
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'remove', key }] }), 'remove that', AT, resolveEntries(s, [key]))
    expect(r.reply).toMatch(/^Removed/)
    expect(rows(s, 'logs')).toHaveLength(0)
    expect(rows(s, 'items')).toHaveLength(0)
    expect(search(s.db, 'pricing', AT)).toHaveLength(0)
  })
})

describe('link', () => {
  it('replies "Saved link: <host>" BEFORE the fetch resolves, then fills title + summary', async () => {
    const s = store()
    const page = deferred<{ title: string; text: string }>()
    const bg: Promise<unknown>[] = []
    const ai = fakeAi({ actions: [{ type: 'link', url: 'https://www.bread.test/sourdough', side: 'life' }], summarize: async (t, x) => `S:${t}:${x}` })
    const r = await ingestText(s, ai, 'https://www.bread.test/sourdough', AT, null, { fetchPage: () => page.promise, onBackground: (p) => bg.push(p) })
    expect(r.reply).toBe('Saved link: www.bread.test')
    let item = latest(s.db)[0]
    expect(item).toMatchObject({ kind: 'link', side: 'life', url: 'https://www.bread.test/sourdough', title: null, summary: null })
    page.resolve({ title: 'Bread', text: 'bake it' })
    await Promise.all(bg)
    item = latest(s.db)[0]
    expect(item).toMatchObject({ title: 'Bread', summary: 'S:Bread:bake it' })
    expect(search(s.db, 'bake', AT)).toHaveLength(1) // the summary is indexed
  })

  it('a label edited while the page is fetching is not covered by the fetched title', async () => {
    const s = store()
    const page = deferred<{ title: string; text: string }>()
    const bg: Promise<unknown>[] = []
    const ai = fakeAi({ actions: [{ type: 'link', url: 'https://a.test/', side: 'life' }], summarize: async () => 'sum' })
    await ingestText(s, ai, 'https://a.test/', AT, null, { fetchPage: () => page.promise, onBackground: (p) => bg.push(p) })
    updateItemText(s.db, latest(s.db)[0].id, 'My edited label')
    page.resolve({ title: 'Page Title', text: 'body' })
    await Promise.all(bg)
    expect(latest(s.db)[0]).toMatchObject({ text: 'My edited label', title: null, summary: 'sum' })
  })

  it('a captured link can be undone', async () => {
    const s = store()
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'link', url: 'https://a.test/', side: 'life' }] }), 'https://a.test/', AT, null, { fetchPage: async () => { throw new Error('x') } })
    expect(r.entryKeys).toHaveLength(1)
    expect(removeEntry(s, r.entryKeys[0], AT)).toBe(true)
    expect(latest(s.db)).toHaveLength(0)
  })

  it('a saved link can be removed by replying "remove that" to the bot', async () => {
    const s = store()
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'link', url: 'https://a.test/', side: 'life' }] }), 'https://a.test/', AT, null, { fetchPage: async () => { throw new Error('x') } })
    const replyTo = resolveEntries(s, r.entryKeys)
    expect(replyTo).toHaveLength(1)
    await ingestText(s, fakeAi({ actions: [{ type: 'remove', key: r.entryKeys[0] }] }), 'remove that', AT, replyTo)
    expect(latest(s.db)).toHaveLength(0)
  })

  it('a failed fetch leaves summary null and surfaces no error', async () => {
    const s = store()
    const bg: Promise<unknown>[] = []
    const ai = fakeAi({ actions: [{ type: 'link', url: 'http://10.0.0.1/', side: 'work' }] })
    const r = await ingestText(s, ai, 'http://10.0.0.1/', AT, null, { fetchPage: async () => { throw new Error('refused') }, onBackground: (p) => bg.push(p) })
    await expect(Promise.all(bg)).resolves.toBeDefined()
    expect(r.reply).toBe('Saved link: 10.0.0.1')
    expect(latest(s.db)[0]).toMatchObject({ title: null, summary: null })
  })

  it('a failed summarize keeps the fetched title', async () => {
    const s = store()
    const bg: Promise<unknown>[] = []
    const ai = fakeAi({ actions: [{ type: 'link', url: 'https://a.test/x', side: 'life' }], summarize: async () => { throw new Error('down') } })
    await ingestText(s, ai, 'https://a.test/x', AT, null, { fetchPage: async () => ({ title: 'T', text: 'x' }), onBackground: (p) => bg.push(p) })
    await Promise.all(bg)
    expect(latest(s.db)[0]).toMatchObject({ title: 'T', summary: null })
  })
})

describe('done', () => {
  it('completes the task, +10 XP, same reply as /done', async () => {
    const s = store()
    const t = task(s, 'send the quote', 'work', 'client')
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'done', key: `task_${t.id}` }] }), 'done with the quote', AT)
    expect(r.reply).toBe('Done: send the quote +10 XP')
    expect(s.listTasks('work', 'done')).toHaveLength(1)
    expect(totalXp(s.db)).toBe(10)
  })

  it('an unknown or already-done task changes nothing and pays nothing', async () => {
    const s = store()
    const t = task(s, 'x', 'work', 'client')
    s.completeTask(t.id)
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'done', key: `task_${t.id}` }, { type: 'done', key: 'task_77' }] }), 'done', AT)
    expect(r.reply).toBe("Couldn't find that entry — nothing changed.\nCouldn't find that entry — nothing changed.")
    expect(totalXp(s.db)).toBe(0)
  })
})

describe('start / stop', () => {
  it('start with a task key: block on its lane, reply carries minutes, title, lane, first step', async () => {
    const s = store()
    const t = task(s, 'pricing page', 'work', 'own', 'open the file')
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'start', key: `task_${t.id}`, lane: null }] }), 'start a block on the pricing page', AT)
    expect(r.reply).toBe('Started 20 min on pricing page (own). First step: open the file')
    expect(runningBlock(s.db)).toMatchObject({ taskId: t.id, side: 'work', lane: 'own', startedAt: AT })
  })

  it('start with no first step omits that sentence', async () => {
    const s = store()
    const t = task(s, 'pricing page', 'work', 'own')
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'start', key: `task_${t.id}`, lane: null }] }), 'start', AT)
    expect(r.reply).toBe('Started 20 min on pricing page (own).')
  })

  it('start on a life task is a life block', async () => {
    const s = store()
    const t = task(s, 'book dentist', 'life', null)
    await ingestText(s, fakeAi({ actions: [{ type: 'start', key: `task_${t.id}`, lane: null }] }), 'start', AT)
    expect(runningBlock(s.db)).toMatchObject({ taskId: t.id, side: 'life', lane: null })
  })

  it('start with only a lane picks that lane\'s top open task', async () => {
    const s = store()
    task(s, 'client one', 'work', 'client')
    const own1 = task(s, 'own one', 'work', 'own')
    task(s, 'own two', 'work', 'own')
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'start', key: null, lane: 'own' }] }), 'start an own block', AT)
    expect(r.reply).toBe('Started 20 min on own one (own).')
    expect(runningBlock(s.db)).toMatchObject({ taskId: own1.id, lane: 'own' })
  })

  it('start with neither: the lane furthest behind target, with its top task', async () => {
    const s = store()
    task(s, 'client one', 'work', 'client')
    const own = task(s, 'own one', 'work', 'own')
    // client already did 120/240 today, own 0/120 -> own
    s.db.prepare("INSERT INTO blocks (side, lane, planned_min, started_at, ended_at, completed) VALUES ('work','client',120,?,?,1)").run('2026-10-29T08:00:00.000Z', '2026-10-29T08:30:00.000Z')
    await ingestText(s, fakeAi({ actions: [{ type: 'start', key: null, lane: null }] }), 'start a block', AT)
    expect(runningBlock(s.db)).toMatchObject({ taskId: own.id, lane: 'own' })
  })

  it('start with a lane but no task still starts a block on that lane', async () => {
    const s = store()
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'start', key: null, lane: 'client' }] }), 'start a client block', AT)
    expect(r.reply).toBe('Started 20 min (client).')
    expect(runningBlock(s.db)).toMatchObject({ taskId: null, side: 'work', lane: 'client' })
  })

  it('a block already running: refuses with title and time left, starts nothing new', async () => {
    const s = store()
    const t = task(s, 'pricing page', 'work', 'own')
    startBlock(s.db, { taskId: t.id, side: 'work', lane: 'own' }, '2026-10-29T09:50:00.000Z') // 10 min elapsed, 20 planned
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'start', key: null, lane: 'client' }] }), 'start', AT)
    expect(r.reply).toBe('A block is already running: pricing page, 10:00 left.')
    expect(rows(s, 'blocks')).toHaveLength(1)
  })

  it('stop ends the running block as not completed, no XP; with none running says so', async () => {
    const s = store()
    const none = await ingestText(s, fakeAi({ actions: [{ type: 'stop' }] }), 'stop the block', AT)
    expect(none.reply).toBe('No block running.')
    const t = task(s, 'pricing page', 'work', 'own')
    startBlock(s.db, { taskId: t.id, side: 'work', lane: 'own' }, '2026-10-29T09:55:00.000Z')
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'stop' }] }), "I'm done for now", AT)
    expect(r.reply).toBe('Stopped the block on pricing page.')
    expect(runningBlock(s.db)).toBeNull()
    expect(rows(s, 'blocks')[0]).toMatchObject({ completed: 0 })
    expect(totalXp(s.db)).toBe(0)
    startBlock(s.db, { side: 'work', lane: 'own' }, '2026-10-29T09:58:00.000Z')
    expect((await ingestText(s, fakeAi({ actions: [{ type: 'stop' }] }), 'stop', AT)).reply).toBe('Stopped the own block.')
  })
})

describe('question -> assistant answer', () => {
  it('answers from a context holding matching items, tasks, the running block, lane minutes, reminders; logs a judgment', async () => {
    const s = store()
    await ingestText(s, fakeAi({ actions: [{ type: 'idea', text: 'gym tracker for lifters', side: 'work' }] }), 'gym tracker for lifters', '2026-10-20T10:00:00.000Z')
    const t = task(s, 'pricing page', 'work', 'own')
    startBlock(s.db, { taskId: t.id, side: 'work', lane: 'own' }, '2026-10-29T09:50:00.000Z')
    s.db.prepare("INSERT INTO reminders (text, side, kind, due_at, created_at) VALUES ('call mum', 'life', 'ping', '2026-10-29T18:00:00.000Z', ?)").run(AT)
    let seen: { question: string; now: string; context: string } | undefined
    const ai = fakeAi({ actions: [{ type: 'question', text: 'what was that gym idea?' }], answer: async (i) => { seen = i; return { answer: 'A gym tracker for lifters.\nBlock running: pricing page.', sources: [], proposals: [] } } })
    const r = await ingestText(s, ai, 'what was that gym idea?', AT)
    expect(r.reply).toBe('A gym tracker for lifters.\nBlock running: pricing page.')
    expect(seen).toMatchObject({ question: 'what was that gym idea?', now: 'Thu 2026-10-29 10:00' })
    const ctx = JSON.parse(seen!.context)
    expect(ctx.items[0]).toMatchObject({ kind: 'idea', date: '2026-10-20', text: 'gym tracker for lifters' })
    expect(ctx.openTasks).toEqual([{ title: 'pricing page', side: 'work', lane: 'own', estMinutes: null, important: false }])
    expect(ctx.runningBlock).toEqual({ title: 'pricing page', minutesLeft: 10 })
    expect(ctx.laneMinutes).toEqual({ client: { done: 0, target: 240 }, own: { done: 0, target: 120 }, life: 0 })
    expect(ctx.reminders).toEqual([{ text: 'call mum', side: 'life', due: expect.stringContaining('18:00') }])
    const [j] = rows(s, 'judgments').filter((x) => x.source === 'assistant')
    expect(j).toMatchObject({ source: 'assistant', question: 'assistant.answer', action: 'question', model: 'claude-opus-5-5' })
    expect(JSON.parse(j.payload)).toEqual(seen)
    expect(JSON.parse(j.answer)).toEqual({ answer: 'A gym tracker for lifters.\nBlock running: pricing page.', sources: [], proposals: [] })
  })

  it('a question after a task in the same message is told the task was just added (2026-11-09: "I haven\'t added anything twice")', async () => {
    const s = store()
    let seen: { justDone?: string[] } | undefined
    const ai = fakeAi({ actions: [{ type: 'task', title: 'Northwind meeting at 3pm', side: 'work', lane: 'client' }, { type: 'question', text: 'read the email' }], answer: async (i) => { seen = i; return { answer: 'Added.', sources: [], proposals: [] } } })
    await ingestText(s, ai, 'add a task and read the email', AT)
    expect(seen?.justDone).toEqual(['Task: Northwind meeting at 3pm (work/client)'])
    let alone: { justDone?: string[] } | undefined
    await ingestText(s, fakeAi({ actions: [{ type: 'question', text: 'what is next?' }], answer: async (i) => { alone = i; return { answer: 'x', sources: [], proposals: [] } } }), 'what is next?', AT)
    expect(alone && 'justDone' in alone).toBe(false)
  })

  it('answer failure: "Couldn\'t answer that right now.", the question stays as a capture', async () => {
    const s = store()
    const ai = fakeAi({ actions: [{ type: 'question', text: 'what is next?' }], answer: async () => { throw new Error('down') } })
    const r = await ingestText(s, ai, 'what is next?', AT)
    expect(r.reply).toBe("Couldn't answer that right now.")
    expect(rows(s, 'captures')).toEqual([expect.objectContaining({ raw: 'what is next?', status: 'failed' })])
    expect(rows(s, 'judgments')).toHaveLength(0)
  })

  it('a sleep question pulls from the phone first and still answers if the pull fails; other questions do not pull', async () => {
    const s = store()
    let pulls = 0
    const refreshHealth = async () => { pulls++; throw new Error('phone offline') }
    const ask = (text: string) => ingestText(s, fakeAi({ actions: [{ type: 'question', text }], answer: async () => ({ answer: 'ok', sources: [], proposals: [] }) }), text, AT, null, { refreshHealth })
    expect((await ask('pull in the latest of my sleep')).reply).toBe('ok')
    expect(pulls).toBe(1)
    await ask('what is next?')
    expect(pulls).toBe(1)
  })

  it('a workout message fetches Larkspur Lifts first and still answers if that fails; other messages do not', async () => {
    const s = store()
    let pulls = 0
    const refreshGym = async () => { pulls++; throw new Error('convex down') }
    const ask = (text: string) => ingestText(s, fakeAi({ actions: [{ type: 'question', text }], answer: async () => ({ answer: 'ok', sources: [], proposals: [] }) }), text, AT, null, { refreshGym })
    expect((await ask('I just did a workout, check larkspur lifts and tell me what you see')).reply).toBe('ok')
    expect(pulls).toBe(1)
    await ask('what is next?')
    expect(pulls).toBe(1)
  })

  it('buildContext carries the week, dailies, stress and recent nights for reviews, health and planning', () => {
    const s = store()
    s.db.prepare("INSERT INTO blocks (side, lane, planned_min, started_at, ended_at, completed, notified) VALUES ('work', 'own', 30, ?, ?, 1, 1)")
      .run('2026-10-29T09:00:00.000Z', '2026-10-29T09:30:00.000Z')
    const c = buildContext(s, 'how did my week go', AT)
    expect(c.week.minutes.own).toBe(30)
    expect(c.dailies).toEqual(expect.any(Array))
    expect(c.recentNights).toEqual([])
    expect(c.stressToday).toBeNull()
  })

  it('buildContext with nothing stored is empty, not an error', () => {
    const c = buildContext(store(), 'anything', AT)
    expect(c).toMatchObject({ items: [], openTasks: [], runningBlock: null, reminders: [], research: [], recentWeighIns: [], mealsToday: [] })
  })

  it('buildContext carries matching research, the last 5 weigh-ins (newest first) and today\'s meals', async () => {
    const s = store()
    s.db.prepare("INSERT INTO research_chunks (path, title, heading, text, mtime) VALUES ('/x.md', 'Sleep', 'Naps', 'magnesium helps sleep', 1)").run()
    s.db.prepare("INSERT INTO research_chunks (path, title, heading, text, mtime) VALUES ('/y.md', 'Other', '', 'unrelated', 1)").run()
    const ai = fakeAi({ actions: (i) => [{ type: 'metric', name: 'weight', value: Number(i.message), unit: 'kg' }] })
    for (let d = 1; d <= 6; d++) await ingestText(s, ai, String(80 + d), `2026-10-2${d}T08:00:00.000Z`)
    await ingestText(s, fakeAi({ actions: [{ type: 'meal', description: 'toast', kcal: 200, proteinG: 6, carbsG: 30, fatG: 5 }] }), 'toast', AT)
    const c = buildContext(s, 'does magnesium help', AT)
    expect(c.research).toEqual([{ title: 'Sleep', heading: 'Naps', text: 'magnesium helps sleep' }])
    expect(c.recentWeighIns).toEqual([86, 85, 84, 83, 82].map((kg, i) => ({ day: `2026-10-2${6 - i}`, kg })))
    expect(c.mealsToday).toEqual([{ name: 'toast', kcal: 200, proteinG: 6 }])
  })

  it('a question whose answer proposes actions returns them as proposals; nothing is created until run', async () => {
    const s = store()
    const ai = fakeAi({
      actions: [{ type: 'question', text: 'when should I weigh in?' }],
      answer: async () => ({ answer: 'Weekly.', sources: [], proposals: [{ type: 'reminder', text: 'weigh in', side: 'life', lane: null, kind: 'ping', at: '2026-10-30 07:00', repeat: null }] }),
    })
    const r = await ingestText(s, ai, 'when should I weigh in?', AT)
    expect(r.proposals).toEqual([{ id: 1, label: expect.stringContaining('Remind me:') }])
    expect(r.proposals![0].label).toContain('weigh in')
    expect(rows(s, 'reminders')).toHaveLength(0)
    expect(rows(s, 'proposals')).toHaveLength(1)
  })
})
