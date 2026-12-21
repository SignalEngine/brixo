// Brixo 2b A4: work off -> a part request never starts a session or calls a model; the owner is told it is off.
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openDb } from '../src/db.js'
import { ingestPhotos, ingestText } from '../src/ingest.js'
import { offReply } from '../src/features.js'
import type { Exec } from '../src/stack.js'
import { createStore } from '../src/store.js'
import { fakeAi } from './fakes.js'

const AT = '2026-12-18T21:40:00.000Z'
afterEach(() => vi.unstubAllEnvs())

function setup() {
  const store = createStore(openDb(':memory:'))
  const commands: string[][] = []
  const exec: Exec = async (_c, args) => { commands.push([...args]); return '{}' }
  return { store, commands, deps: { allowStack: true, stack: { exec, copyPhotos: vi.fn() } } }
}

describe('work switch', () => {
  it('work off: an explicit part request gets the off line, starts nothing', async () => {
    vi.stubEnv('HUB_FEATURES', 'health')
    const r = setup()
    const partIntent = vi.fn(async () => 'design' as const)
    const res = await ingestText(r.store, { ...fakeAi({}), partIntent }, 'Make a part for this. A cable clip.', AT, null, r.deps)
    expect(res.reply).toBe(offReply('work'))
    expect(r.commands).toEqual([])
    expect(r.store.db.prepare('SELECT id FROM lily_sessions').all()).toEqual([])
    expect(partIntent).not.toHaveBeenCalled()
  })
  it('work off: a photo caption never reaches the part classifier (no model call)', async () => {
    vi.stubEnv('HUB_FEATURES', 'health')
    const r = setup()
    const jpeg = Buffer.from('not a real picture')
    const partIntent = vi.fn(async () => 'design' as const)
    const ai = { ...fakeAi({ understandPhoto: async () => ({ isFood: false, meal: null, description: 'A desk' }) }), partIntent }
    await ingestPhotos(r.store, ai, [{ jpeg, photoPath: '/tmp/none.jpg' }], 'i want to make something to close this door', AT, r.deps)
    expect(partIntent).not.toHaveBeenCalled()
    expect(r.commands).toEqual([])
  })
  it('work on: the same request is routed on (control)', async () => {
    vi.stubEnv('HUB_FEATURES', 'work,health')
    const r = setup()
    const res = await ingestText(r.store, fakeAi({}), 'Make a part for this. A cable clip.', AT, null, r.deps)
    expect(res.reply).not.toBe(offReply('work'))
  })
})
