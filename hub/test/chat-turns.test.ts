import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { ingestMedia, ingestText } from '../src/ingest.js'
import { addTurn, recentTurns, understandHistory } from '../src/turns.js'
import { fakeAi } from './fakes.js'

const AT = '2026-10-31T10:00:00.000Z'
const mk = () => createStore(openDb(':memory:'))
const rows = (s: ReturnType<typeof mk>) => s.db.prepare('SELECT source, who, text, media, keys, entry_keys FROM lily_turns ORDER BY id').all() as Record<string, string | null>[]

describe('ingest records media, keys and entry keys', () => {
  it('a photo and a video are stored as media on his turn, and onRecorded gets his turn id before the model runs', async () => {
    const s = mk()
    let seen: number | null | undefined
    let modelRan = false
    const ai = fakeAi({ understandPhoto: async () => { modelRan = true; return { isFood: false, description: 'a letter' } as never } })
    const p = ingestMedia(s, ai, { photos: [{ jpeg: Buffer.from([1]), photoPath: 'data/photos/1.jpg' }], videos: ['data/videos/v.mp4'] }, undefined, AT, { source: 'app', onRecorded: (id) => { seen = id; expect(modelRan).toBe(false) } })
    expect(seen).toBeTypeOf('number')
    await p
    const r = rows(s)
    expect(JSON.parse(r[0].media!)).toEqual([{ kind: 'photo', path: 'data/photos/1.jpg', name: '1.jpg' }, { kind: 'video', path: 'data/videos/v.mp4', name: 'v.mp4' }])
    expect(r[1].who).toBe('lily')
    expect(JSON.parse(r[1].entry_keys!).length).toBeGreaterThan(0)
  })
  it('her reply keeps proposals as keys and the entry keys it made', async () => {
    const s = mk()
    const ai = fakeAi({ actions: [{ type: 'note', text: 'a note' }] })
    await ingestText(s, ai, 'hello', AT, null, { source: 'app' })
    const r = rows(s)
    expect(r[0].keys).toBeNull()
    expect(JSON.parse(r[1].entry_keys!)).toHaveLength(1)
  })
})

describe('understandHistory and pushes', () => {
  it('pushes do not crowd out his real turns', () => {
    const db = openDb(':memory:')
    addTurn(db, { at: '2026-10-31T10:00:00.000Z', source: 'app', who: 'james', text: 'the real question' })
    for (let i = 0; i < 20; i++) addTurn(db, { at: '2026-10-31T10:01:00.000Z', source: 'push', who: 'lily', text: `reminder ${i}` })
    expect(understandHistory(db, '2026-10-31T10:02:00.000Z')).toEqual([{ who: 'james', text: 'the real question' }])
    expect(recentTurns(db, '2026-10-31T10:02:00.000Z').at(-1)?.text).toBe('reminder 19')
  })
})
