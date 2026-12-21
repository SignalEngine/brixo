import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { breakdown, placeList, gate, buildComic, isNamed, type Beat } from '../src/comicScript.js'
import type { StoryboardBeat, ComicStoryboard } from '../src/ai.js'

const load = (f: string) => JSON.parse(readFileSync(new URL(`./fixtures/comic/${f}`, import.meta.url), 'utf8'))
const { notes, cast } = load('baited-ch6-notes.json') as { notes: { id: number; text: string; james: boolean }[]; cast: { name: string; aliases: string[] }[] }
const gold = load('baited-ch6-tags.json') as { sentences: { id: string; text: string; tags: string[] }[] }
const sents = breakdown(notes, cast)
const tags: Record<string, string[]> = Object.fromEntries(gold.sentences.map((s) => [s.id, s.tags]))
const beat = (o: Partial<Beat>): Beat => ({ scene: '', caption: '', bubbles: [], acting: '', src: [], place_id: null, ...o })

describe('breakdown', () => {
  it('reproduces the 34 gold ids and texts exactly', () => {
    expect(sents.map((s) => ({ id: s.id, text: s.text }))).toEqual(gold.sentences.map((s) => ({ id: s.id, text: s.text })))
  })
  it('names: whole-word cast, alias counts', () => {
    expect(sents.find((s) => s.id === '5152.1')!.names).toEqual(expect.arrayContaining(['Tariq']))
    expect(sents.find((s) => s.id === '5152.1')!.names).not.toContain('Wendell Cross')
    expect(sents.find((s) => s.id === '5153.2')!.names).toContain('Wendell Cross')
  })
})

describe('placeList', () => {
  it('keeps only phrases found word for word', () => {
    const p = placeList(['the security office', 'Moon base', 'Warehouse A'], notes)
    expect(p.map((x) => x.text)).toEqual(['the security office', 'Warehouse A'])
    expect(p.map((x) => x.id)).toEqual(['P1', 'P2'])
  })
})

describe('gate', () => {
  const places = placeList(['the security office'], notes)
  const run = (beats: Beat[], skipped: number[] = []) => gate(beats, sents, places, cast, tags, skipped)
  it('passes a clean beat', () => {
    const r = run([beat({ scene: 'Tariq shows the CCTV', src: ['5152.1'] })])
    expect(r.violations).toEqual([])
    expect(r.ok).toHaveLength(1)
  })
  it('rejects Wendell injected into a 5152 beat', () => {
    const r = run([beat({ scene: 'Wendell starts the tour', src: ['5152.1'] })])
    expect(r.ok).toHaveLength(0)
    expect(r.violations.join()).toMatch(/Wendell/)
  })
  it('alias counts as named', () => {
    const s2 = [{ id: 'x.1', noteId: 1, text: 'Little Mo waves.', names: ['Hector'] }]
    const r = gate([beat({ scene: 'Hector waves', src: ['x.1'] })], s2, [], cast, { 'x.1': ['now'] }, [])
    expect(r.violations).toEqual([])
  })
  it('Tesla / ANPR pass', () => {
    const r = run([beat({ scene: 'The marked Tesla and ANPR at the gates', src: ['5156.1'] })])
    expect(r.violations).toEqual([])
  })
  it('rejects a thought-only beat with a scene', () => {
    const r = run([beat({ scene: 'Wendell fears activists', src: ['5155.1'] })])
    expect(r.violations.join()).toMatch(/non-action/)
    expect(r.ok).toHaveLength(0)
  })
  it('rejects unknown src and place ids', () => {
    expect(run([beat({ scene: 'x', src: ['9.9'] })]).violations.join()).toMatch(/unknown/)
    expect(run([beat({ scene: 'x', src: ['5150.3'], place_id: 'P9' })]).violations.join()).toMatch(/unknown/)
  })
  it('coverage: a dropped note is uncovered unless skipped', () => {
    const b = [beat({ scene: 'Tariq shows the CCTV', src: ['5152.1'] })]
    const r = run(b)
    expect(r.uncovered).toContain(5148)
    expect(r.uncovered).not.toContain(5152)
    expect(run(b, [5148]).uncovered).not.toContain(5148)
  })
})

describe('isNamed via gate', () => {
  it('"a big grin" does not name Big Mal; "Big Mal" and "Mal" do', () => {
    const one = (text: string) => breakdown([{ id: 1, text, james: true }], cast)[0].names
    expect(one('Tariq gives a big grin.')).not.toContain('Big Mal')
    expect(one('Big Mal waves.')).toContain('Big Mal')
    expect(one('Mal waves.')).toContain('Big Mal')
  })
})

describe('gate: cast list', () => {
  it('rejects a cast name the cited sentences do not name', () => {
    const r = gate([beat({ scene: 'Tariq shows the CCTV', src: ['5152.1'], cast: ['Tariq', 'Wendell Cross'] })], sents, [], cast, tags, [])
    expect(r.violations.join()).toMatch(/Wendell Cross is not named/)
  })
})

describe('buildComic', () => {
  const chars = cast.map((c) => ({ ...c, facts: [], personality: null }))
  const sb = (o: Partial<StoryboardBeat>): StoryboardBeat => ({ src: [], cast: [], place_id: null, shot: 'wide', scene: 'x', caption: '', bubbles: [], acting: [], ...o })
  // One valid beat per note: its first sentence tagged now (or the fixture's first now sentence).
  const good = (): StoryboardBeat[] => notes.flatMap((n) => {
    const s = sents.find((x) => x.noteId === n.id && tags[x.id].includes('now'))
    return s ? [sb({ src: [s.id], scene: s.names.length ? '{A} acts' : 'A man acts', cast: s.names.slice(0, 1) })] : []
  })
  const fake = (rounds: ComicStoryboard[]) => {
    const calls: (string[] | undefined)[] = []
    return { calls, ai: { comicTags: async () => tags, comicStoryboard: async (i: { problems?: string[] }) => { calls.push(i.problems); return rounds[Math.min(calls.length - 1, rounds.length - 1)] } } }
  }
  const run = (ai: ReturnType<typeof fake>['ai'], max = 12) => buildComic(ai, { title: 'Cold Chain', style: 's', chapter: 6, notes, characters: chars, places: ['the security office'], max })

  it('a clean storyboard: all 11 notes drawn, nothing in Meanwhile', async () => {
    const f = fake([{ beats: good(), skipped: [] }])
    const r = await run(f.ai)
    expect(r.rounds).toBe(0)
    expect(r.beats).toHaveLength(11)
    expect(r.meanwhile).toEqual([])
  })
  it('Wendell injected into a 5152 beat is sent back with the violation, then fixed', async () => {
    const bad = good().map((b) => (b.src[0] === '5152.1' ? { ...b, scene: 'Wendell starts the tour' } : b))
    const f = fake([{ beats: bad, skipped: [] }, { beats: good(), skipped: [] }])
    const r = await run(f.ai)
    expect(f.calls[1]!.join('\n')).toMatch(/1\. beat \d+: names Wendell Cross/)
    expect(r.violations).toEqual([])
    expect(r.beats.every((b) => !/Wendell/.test(b.scene))).toBe(true)
  })
  it('still failing after 2 retries: 3 calls, the beat is dropped and its note goes to Meanwhile', async () => {
    const bad = good().map((b) => (b.src[0] === '5152.1' ? { ...b, scene: 'Wendell starts the tour' } : b))
    const f = fake([{ beats: bad, skipped: [] }])
    const r = await run(f.ai)
    expect(f.calls).toHaveLength(3)
    expect(r.beats.some((b) => /Wendell/.test(b.scene))).toBe(false)
    expect(r.meanwhile.find((m) => m.ids[0] === 5152)?.reason).toBe('could not be checked')
  })
  it('a dropped beat with no skip is uncovered and retried', async () => {
    const f = fake([{ beats: good().filter((b) => b.src[0] !== '5152.1'), skipped: [] }, { beats: good(), skipped: [] }])
    await run(f.ai)
    expect(f.calls[1]!.join()).toMatch(/note 5152 is neither drawn nor skipped/)
  })
  it('a thought-only beat is refused', async () => {
    const f = fake([{ beats: [...good(), sb({ src: ['5155.1'], scene: 'Kids throw stones' })], skipped: [] }])
    const r = await run(f.ai)
    expect(f.calls).toHaveLength(3)
    expect(r.violations.join()).toMatch(/non-action/)
  })
  it('more notes than room: Robin first, overflow is "no room"', async () => {
    const f = fake([{ beats: good(), skipped: [] }])
    const r = await buildComic(f.ai, { title: 't', style: 's', chapter: 6, notes: notes.map((n) => ({ ...n, james: n.id === 5158 })), characters: chars, places: [], max: 3 })
    expect(r.beats).toHaveLength(3)
    expect(r.beats.some((b) => b.src!.some((id) => id.startsWith('5158')))).toBe(true)
    expect(r.meanwhile.filter((m) => m.reason === 'no room').length).toBeGreaterThan(0)
  })
  it('a slot with no cast member is refused', async () => {
    // every note has a valid beat; only beat 1 carries an unfilled {A} (no cast), so the slot is the single violation
    const bad = good().map((b, i) => (i === 0 ? { ...b, scene: '{A} stands at the gates', cast: [] } : b))
    const f = fake([{ beats: bad, skipped: [] }])
    const r = await run(f.ai)
    expect(f.calls).toHaveLength(3)
    expect(r.violations.join()).toMatch(/unfilled slot/)
    expect(r.violations).toHaveLength(1)
  })
})

describe('gate: review fixes', () => {
  const C = [{ name: 'Tariq', aliases: [] }, { name: 'Wendell', aliases: [] }]
  const S = [
    { id: '1.1', noteId: 1, text: 'Tariq shows the CCTV.', names: ['Tariq'] },
    { id: '1.2', noteId: 1, text: 'He worries about Wendell.', names: ['Wendell'] },
  ]
  const T = { '1.1': ['now'], '1.2': ['thought'] }
  const g = (b: Beat, o: Parameters<typeof gate>[6] = {}, sents = S, tg: Record<string, string[]> = T) => gate([b], sents, [], C, tg, [], o)
  it('1. a name only a thought sentence carries cannot be in the picture', () => {
    const r = g(beat({ scene: '{B} shows the CCTV'.replace('{B}', 'Wendell'), src: ['1.1', '1.2'], cast: ['Tariq', 'Wendell'] }))
    expect(r.ok).toHaveLength(0)
    expect(r.violations.join()).toMatch(/Wendell/)
  })
  it('1. ...but the caption may use it', () => {
    const r = g(beat({ scene: 'Tariq shows the CCTV', caption: 'Tariq worries about Wendell', src: ['1.1', '1.2'], cast: ['Tariq'] }))
    expect(r.violations).toEqual([])
  })
  it('2. an unfilled slot is a violation (scene, caption, bubbles, acting)', () => {
    for (const o of [{ scene: 'Tariq hands {C} the tape' }, { caption: '{C}' }, { bubbles: ['hi {C}'] }, { acting: '{C} nods' }]) {
      const r = g(beat({ scene: 'Tariq shows the CCTV', src: ['1.1'], cast: ['Tariq'], ...o }))
      expect(r.violations.join(), JSON.stringify(o)).toMatch(/unfilled slot/)
    }
  })
  it('3. an empty scene is a violation', () => {
    const r = g(beat({ scene: '', src: ['1.2'] }))
    expect(r.violations.join()).toMatch(/no scene/)
  })
  it('5. skipping his own note is a violation; skipping a web note is fine', () => {
    const mk = (jamesIds: number[]) => gate([beat({ scene: 'Tariq shows the CCTV', src: ['1.1'], cast: ['Tariq'] })], [...S, { id: '2.1', noteId: 2, text: 'Rain.', names: [] }], [], C, T, [2], { james: jamesIds })
    expect(mk([2]).violations.join()).toMatch(/his note skipped/)
    expect(mk([]).violations).toEqual([])
  })
  it('4. picture mode: a no-now beat with empty cast may draw a scene, naming nobody', () => {
    const sp = [{ id: '1.1', noteId: 1, text: 'The shop is dim, rain on the glass.', names: [] }]
    const tg = { '1.1': ['place', 'mood'] }
    const b = beat({ scene: 'A dim shop, rain on the glass', src: ['1.1'], cast: [] })
    expect(g(b, {}, sp, tg).violations.join()).toMatch(/non-action/)
    expect(g(b, { picture: true }, sp, tg).violations).toEqual([])
    expect(g({ ...b, cast: ['Tariq'] }, { picture: true }, sp, tg).violations.join()).toMatch(/non-action|Tariq/)
  })
})

describe('isNamed / placeList: review fixes', () => {
  it('6. a Capitalised single-word name is case-sensitive: Ed, Will', () => {
    const ed = { name: 'Ed', aliases: [] }, will = { name: 'Will', aliases: [] }
    expect(isNamed('Ed waves.', ed)).toBe(true)
    expect(isNamed('She edited it, ed said.', ed)).toBe(false)
    expect(isNamed('It will rain.', will)).toBe(false)
    expect(isNamed('Will nods.', will)).toBe(true)
    expect(isNamed('Big Mal waves.', { name: 'Big Mal', aliases: [] })).toBe(true)
  })
  it('7. an empty or blank alias names nobody', () => {
    expect(isNamed('The van left.', { name: 'Tariq', aliases: ['', '  '] })).toBe(false)
  })
  it('8. placeList matches whole words', () => {
    expect(placeList(['the shop'], [{ text: 'The shopkeeper left.' }])).toEqual([])
    expect(placeList(['the shop'], [{ text: 'Inside the shop, dim.' }]).map((p) => p.text)).toEqual(['the shop'])
  })
})
