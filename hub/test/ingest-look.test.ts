import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { ingestPhoto, ingestText } from '../src/ingest.js'
import { getLook } from '../src/game/portrait.js'
import { fakeAi } from './fakes.js'

const AT = '2026-11-08T10:00:00.000Z'
const mk = () => createStore(openDb(':memory:'))
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 1])

describe('"my look"', () => {
  it('a photo captioned "my look" goes to describeLook, not understandPhoto, saves the look and is still logged', async () => {
    const s = mk(); let described = 0
    const ai = fakeAi({ describeLook: async () => { described++; return 'a man, short hair, glasses' }, understandPhoto: async () => { throw new Error('must not run') } })
    const r = await ingestPhoto(s, ai, JPEG, 'My look', 'data/photos/a.jpg', AT, { source: 'app' })
    expect(r.reply).toBe('Got your look. Drawing your portrait now.')
    expect(described).toBe(1); expect(getLook(s)).toBe('a man, short hair, glasses')
    expect(s.db.prepare("SELECT count(*) AS n FROM logs WHERE photo_path = 'data/photos/a.jpg'").get()).toEqual({ n: 1 })
    expect(s.db.prepare("SELECT count(*) AS n FROM logs WHERE kind IN ('meal','reading')").get()).toEqual({ n: 0 })
  })
  it('no usable face keeps the old look', async () => {
    const s = mk(); s.setSetting('game_look', 'old look')
    const r = await ingestPhoto(s, fakeAi({ describeLook: async () => null }), JPEG, 'my look', 'data/photos/b.jpg', AT, { source: 'app' })
    expect(r.reply).toBe("I couldn't see a face in that one. Try a clearer selfie.")
    expect(getLook(s)).toBe('old look')
  })
  it('a throwing describeLook is the same as no face', async () => {
    const s = mk(); s.setSetting('game_look', 'old look')
    const r = await ingestPhoto(s, fakeAi({ describeLook: async () => { throw new Error('x') } }), JPEG, 'my look', 'data/photos/c.jpg', AT, { source: 'app' })
    expect(r.reply).toContain("couldn't see a face"); expect(getLook(s)).toBe('old look')
  })
  it('a different caption is untouched: understandPhoto runs and describeLook does not', async () => {
    const s = mk(); let looked = 0, saw = 0
    const ai = fakeAi({ describeLook: async () => { looked++; return 'x' }, understandPhoto: async () => { saw++; return { kitchen: [], meals: [], bookPage: null, kindle: null, note: 'a dog' } as never } })
    await ingestPhoto(s, ai, JPEG, 'look at my dog', 'data/photos/d.jpg', AT, { source: 'app' }).catch(() => {})
    await ingestPhoto(s, ai, JPEG, 'my look at this book', 'data/photos/d2.jpg', AT, { source: 'app' }).catch(() => {})
    expect(looked).toBe(0); expect(saw).toBe(2); expect(getLook(s)).toBeNull()
  })
  it('a forwarded "my look" photo does not set his look', async () => {
    const s = mk()
    await ingestPhoto(s, fakeAi({ understandPhoto: async () => { throw new Error('unused') } }), JPEG, 'my look', 'data/photos/e.jpg', AT, { source: 'telegram', forwarded: true }).catch(() => {})
    expect(getLook(s)).toBeNull()
  })
  it('text form saves the cleaned text (newlines collapsed, 400 cap) and short text asks for more', async () => {
    const s = mk(); const ai = fakeAi()
    const r = await ingestText(s, ai, `my look: tall\n\nwith  a beard ${'x'.repeat(500)}`, AT, null, { source: 'app' })
    expect(r.reply).toBe('Got your look. Drawing your portrait now.')
    const look = getLook(s)!; expect(look).toHaveLength(400); expect(look.startsWith('tall with a beard x')).toBe(true); expect(look).not.toContain('\n')
    expect(ai.inputs).toHaveLength(0)
    const r2 = await ingestText(s, ai, 'my look - tall', AT, null, { source: 'app' })
    expect(r2.reply).toBe('Tell me a bit more: hair, beard, glasses, build.'); expect(getLook(s)).toBe(look)
  })
  it('text and photo both start the portrait draw when engines are wired', async () => {
    const s = mk(); const prompts: string[] = []
    const engines = { codex: async (p: string, _r: string[], out: string) => { prompts.push(p); (await import('node:fs')).writeFileSync(out, 'x'); return 'ok' as const }, api: async () => 'failed' as const }
    process.env.HUB_PORTRAIT_DIR = (await import('node:fs')).mkdtempSync((await import('node:os')).tmpdir() + '/pt-')
    await ingestText(s, fakeAi(), 'my look: bald, glasses, broad build', AT, null, { source: 'app', engines })
    await new Promise((r) => setTimeout(r, 50))
    expect(prompts).toHaveLength(1); expect(prompts[0]).toContain('bald, glasses, broad build')
  })
})
