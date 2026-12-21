import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { assistantName } from '../src/turns.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { resolveProject, startSession, type Exec } from '../src/stack.js'
import { folderOf } from '../src/track.js'
import { keepJobNotes } from '../src/sessionInfo.js'
import { eventLabel } from '../src/events.js'
import { TELL_ASK } from '../src/ingest.js'
const R = homedir() // never a literal /root: the tests also run where the home folder is another path

describe('Brixo rename (2026-12-01)', () => {
  it('assistantName with no setting is Brixo', () => expect(assistantName(createStore(openDb(':memory:')))).toBe('Brixo'))

  it('a new stack session and its generated folder are named brixo-', async () => {
    expect(resolveProject(null, false, { isDir: () => false, now: '2026-12-01T10:05:00Z' }).cwd).toBe(`${R}/brixo-20261201-1005`)
    const calls: string[][] = []
    const exec: Exec = async (_c, args) => { calls.push(args); return args[0] === 'workspace' ? JSON.stringify({ result: { workspaces: [{ label: 'Lily projects', workspace_id: 'wL' }] } }) : args[0] === 'tab' ? JSON.stringify({ result: { root_pane: { pane_id: 'wL:p9' } } }) : '{}' }
    const r = startSession({ store: createStore(openDb(':memory:')), exec }, { text: 'x', project: null, isNew: false, at: '2026-12-01T10:05:00Z' })
    await r.launch
    expect(r.reply).toBe('Starting brixo-1: x') // a generated brixo- folder is not repeated as "in <folder>"
    expect(calls.find((a) => a[0] === 'agent' && a[1] === 'start')![2]).toBe('brixo-1')
    expect(calls.some((a) => a[0] === 'workspace' && a[1] === 'create')).toBe(false) // the old workspace is still found
  })

  it('a Brixo projects workspace is reused', async () => {
    const calls: string[][] = []
    const exec: Exec = async (_c, args) => { calls.push(args); return args[0] === 'workspace' ? JSON.stringify({ result: { workspaces: [{ label: 'Brixo projects', workspace_id: 'wB' }] } }) : args[0] === 'tab' ? JSON.stringify({ result: { root_pane: { pane_id: 'wB:p1' } } }) : '{}' }
    await startSession({ store: createStore(openDb(':memory:')), exec }, { text: 'x', project: null, isNew: false, at: '2026-12-01T10:05:00Z' }).launch
    expect(calls.find((a) => a[0] === 'tab')).toContain('wB')
    expect(calls.some((a) => a[0] === 'workspace' && a[1] === 'create')).toBe(false)
  })

  it.each([`${R}/lily-20261031-1458`, `${R}/brixo-20261201-1005`, `${R}/brixo-20261201-1005-2`])('%s is not his own work', (cwd) => expect(folderOf(cwd)).toBeNull())
  it.each([[`${R}/brixo-arm/src`, 'brixo-arm'], [`${R}/lily-book`, 'lily-book']])('%s is his own project', (cwd, f) => expect(folderOf(cwd)).toBe(f))

  it.each(['lily-20261031-1458', 'brixo-20261201-1005'])('notes of a generated job folder %s are kept', (folder) => {
    const root = mkdtempSync(join(tmpdir(), 'brixo-notes-'))
    mkdirSync(join(root, folder, 'vault'), { recursive: true }); writeFileSync(join(root, folder, 'vault/a.md'), 'n')
    keepJobNotes(join(root, folder), join(root, 'keep'))
    expect(existsSync(join(root, 'keep', folder, 'a.md'))).toBe(true)
  })

  it.each(['lily-7', 'brixo-7'])('old and new session names read the same: %s', (n) => {
    expect(eventLabel({ kind: 'session', text: `Started session ${n} in hub: x` })).toBe(`started session ${n}`)
    expect(eventLabel({ kind: 'session', text: `Told session ${n}: x` })).toBe(`told session ${n}`)
    expect(eventLabel({ kind: 'session', text: `Stopped session ${n}` })).toBe(`stopped session ${n}`)
    expect(TELL_ASK.test(`${n} run the tests`)).toBe(true)
  })
})
