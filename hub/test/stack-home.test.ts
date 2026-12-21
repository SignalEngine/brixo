// Brixo 2b A5: work sessions on another computer use that computer's home folder, and skip helper scripts that are not there.
import { describe, expect, it, vi } from 'vitest'

vi.mock('node:fs', async (orig) => ({ ...(await orig<typeof import('node:fs')>()), existsSync: () => false }))

import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import type { Exec } from '../src/stack.js'

// os.homedir() reads $HOME; stack.ts reads it once at load, so load it fresh with HOME set.
vi.stubEnv('HOME', '/home/pat')
vi.resetModules()
const { resolveProject, startSession } = await import('../src/stack.js')

describe('another computer', () => {
  it('new project folders and the herdr workspace live under the home folder', () => {
    expect(resolveProject('Lily Test', true, { isDir: () => false }).cwd).toBe('/home/pat/lily-test')
    expect(resolveProject('x1', false, { isDir: (p) => p === '/home/pat/x1' }).cwd).toBe('/home/pat/x1')
  })
  it('no helper scripts there: they are not run; folder, workspace and prompt still are', async () => {
    const calls: string[][] = []
    const exec: Exec = async (cmd, args) => {
      calls.push([cmd, ...args])
      if (args[0] === 'workspace' && args[1] === 'list') return JSON.stringify({ result: { workspaces: [] } })
      if (args[0] === 'workspace') return JSON.stringify({ result: { workspace: { workspace_id: 'w1' } } })
      if (args[0] === 'tab') return JSON.stringify({ result: { root_pane: { pane_id: 'w1:p1' } } })
      return '{}'
    }
    const store = createStore(openDb(':memory:'))
    const r = startSession({ store, exec, send: async () => undefined, announce: async () => undefined } as never, { text: 'x', project: 'Lily Test', isNew: true, at: '2026-10-30T10:00:00Z' })
    await r.launch
    expect(calls.map((c) => c.slice(0, 2).join(' '))).not.toContain('bash /home/pat/.claude/scripts/stack-init.sh')
    expect(calls.some((c) => c[0] === 'bash')).toBe(false)
    expect(calls[0]).toEqual(['mkdir', '-p', '/home/pat/lily-test'])
    expect(calls.find((c) => c[2] === 'create' && c[1] === 'workspace')).toContain('/home/pat')
  })
})
