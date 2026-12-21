import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { buildContext, ingestText, todayEntries } from '../src/ingest.js'
import { UNDERSTAND_PROMPT, ANSWER_PROMPT } from '../src/ai.js'
import type { Exec } from '../src/stack.js'
import { morningNote } from '../src/morning.js'
import { fakeAi } from './fakes.js'

const AT = '2026-10-31T10:00:00.000Z' // GMT (BST ended 25 Oct)
const mk = () => createStore(openDb(':memory:'))
const session = (s: ReturnType<typeof mk>, name: string, status: string, startedAt: string) =>
  Number(s.db.prepare('INSERT INTO lily_sessions (name, pane, cwd, text, status, started_at) VALUES (?, ?, ?, ?, ?, ?)').run(name, 'p', '/x', 'weather in Leeds please', status, startedAt).lastInsertRowid)

describe('1. spa and cinema reach Lily', () => {
  const env = { ...process.env }
  afterEach(() => { process.env = { ...env } })
  const dir = () => mkdtempSync(join(tmpdir(), 'spa-'))

  it('prompts route spa/cinema as questions from context', () => {
    expect(ANSWER_PROMPT).toContain('context.spa')
    expect(ANSWER_PROMPT).toContain('context.cinema')
    expect(UNDERSTAND_PROMPT).toContain("what's the spa like for the next hour")
    expect(UNDERSTAND_PROMPT).toContain('never weather')
  })
})

describe('2. same meal counted once', () => {
  it('todayEntries carries London HH:MM per entry (June = BST, UTC 08:05 is 09:05)', () => {
    const s = mk()
    s.addLog({ value: null, unit: null, kcal: 200, proteinG: null, carbsG: null, fatG: null, photoPath: null, kind: 'meal', side: 'life', name: 'toast', raw: 'toast', at: '2026-06-15T08:05:00.000Z' })
    expect(todayEntries(s, '2026-06-15T10:00:00.000Z').map((e) => e.at)).toEqual(['09:05'])
  })
  it('understand prompt has the replace-the-earlier-meal and missing-part rules', () => {
    expect(UNDERSTAND_PROMPT).toContain('counted once')
    expect(UNDERSTAND_PROMPT).toContain('log only that missing part')
  })
})

describe('3. "no, the spa" stops the session just started', () => {
  it('recent live session is an entry; old, stopped, failed ones are not; allowStack false hides it', () => {
    const s = mk()
    const live = session(s, 'lily-8', 'running', '2026-10-31T09:50:00.000Z')
    session(s, 'old', 'running', '2026-10-31T09:30:00.000Z')
    session(s, 'dead', 'stopped', '2026-10-31T09:55:00.000Z')
    session(s, 'bad', 'failed', '2026-10-31T09:56:00.000Z')
    const e = todayEntries(s, AT)
    expect(e).toEqual([{ key: `session:${live}`, label: 'Session lily-8: weather in Leeds please', at: '09:50' }])
    expect(todayEntries(s, AT, false)).toEqual([])
  })
  it('understand remove session:<id> stops it; prompt has the rule', async () => {
    const s = mk()
    const id = session(s, 'lily-8', 'running', '2026-10-31T09:50:00.000Z')
    const exec: Exec = async () => '{}'
    const r = await ingestText(s, fakeAi({ actions: [{ type: 'remove', key: `session:${id}` }] }), 'No the spa', AT, null, { source: 'app', allowStack: true, stack: { exec } })
    expect(r.reply).toContain('Stopped that session')
    expect(s.db.prepare('SELECT status FROM lily_sessions WHERE id = ?').get(id)).toEqual({ status: 'stopped' })
    expect(UNDERSTAND_PROMPT).toContain('straight after you started a session')
  })
})

describe('4. one sleep figure', () => {
  it('morning briefing quotes asleep time (stages), not time in bed', async () => {
    const db = openDb(':memory:')
    const stages = [{ stage: 'light', start: '2026-10-29T23:00:00.000Z', end: '2026-10-30T04:00:00.000Z' }, { stage: 'awake', start: '2026-10-30T04:00:00.000Z', end: '2026-10-30T04:30:00.000Z' }, { stage: 'deep', start: '2026-10-30T04:30:00.000Z', end: '2026-10-30T06:00:00.000Z' }]
    db.prepare('INSERT INTO sleep_sessions (start, end, duration_s, stages) VALUES (?, ?, ?, ?)').run('2026-10-29T23:00:00.000Z', '2026-10-30T06:00:00.000Z', 7 * 3600, JSON.stringify(stages))
    const { lines } = await morningNote(db, '2026-10-30T07:00:00.000Z', 'sleep')
    expect(lines).toContain('Slept 6 h 30 min.')
  })
})
