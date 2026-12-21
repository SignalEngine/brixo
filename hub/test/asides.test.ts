import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { ingestText } from '../src/ingest.js'
import { takeAside } from '../src/asides.js'
import { fakeAi, MEAL } from './fakes.js'

const AT = '2026-11-02T12:00:00.000Z'
const at = (min: number) => new Date(Date.parse(AT) + min * 60_000).toISOString()
const say = (s: ReturnType<typeof createStore>, aside: string, min: number) =>
  ingestText(s, fakeAi({ understand: async () => [{ type: 'meal', ...MEAL }, { type: 'aside', text: aside }] as never }), 'toast', at(min), null, { source: 'app' })

describe('asides are rare and never repeat', () => {
  it('shows one, then none for her next 3 replies, then the 4th may', async () => {
    const s = createStore(openDb(':memory:'))
    expect((await say(s, 'Bold, Robin.', 0)).reply).toMatch(/^Bold, Robin\.\n/)
    for (const [i, a] of ['One.', 'Two.', 'Three.'].entries()) expect((await say(s, a, 1 + i)).reply).not.toContain(a)
    expect((await say(s, 'Four.', 10)).reply).toMatch(/^Four\.\n/)
  })

  it('the same words, in any case, are dropped for 7 days and allowed after', () => {
    const s = createStore(openDb(':memory:'))
    expect(takeAside(s, 'Bold, Robin.', AT)).toBe(true)
    expect(takeAside(s, 'bold, robin.', at(60 * 24 * 6))).toBe(false)
    expect(takeAside(s, 'Different.', at(60 * 24 * 6))).toBe(true)
    expect(takeAside(s, 'Bold, Robin.', at(60 * 24 * 8))).toBe(true)
  })

  it('a dropped aside is not recorded, so plain stays equal to text', async () => {
    const s = createStore(openDb(':memory:'))
    await say(s, 'Bold, Robin.', 0)
    await say(s, 'Bold, Robin.', 20)
    const rows = s.db.prepare("SELECT text, plain FROM lily_turns WHERE who = 'lily' ORDER BY id").all() as { text: string; plain: string | null }[]
    expect(rows[0].plain).not.toBe(rows[0].text)
    expect(rows[1].plain ?? rows[1].text).toBe(rows[1].text)
  })
})
