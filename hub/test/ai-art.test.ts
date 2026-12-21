import { describe, it, expect } from 'vitest'
import { createClaudeCliAi, CHAPTER_BRIEF_PROMPT, type RunClaude } from '../src/ai.js'

const fake = (so: unknown) => {
  const calls: string[][] = []
  const run: RunClaude = async (args, prompt) => { calls.push([...args, prompt]); return JSON.stringify({ is_error: false, structured_output: so, result: typeof so === 'string' ? so : '' }) }
  return { run, calls }
}
const plain = (text: string) => {
  const calls: string[][] = []
  const run: RunClaude = async (args, prompt) => { calls.push([...args, prompt]); return JSON.stringify({ is_error: false, result: text }) }
  return { run, calls }
}
const sys = (a: string[]) => a[a.indexOf('--system-prompt') + 1]
const SENT = 'Fern, Pell, Mystery, Ghost, A, B, C, D and E gather.'
const ev = (...names: string[]) => names.map((who) => ({ who, quote: SENT }))
const input = (max: number) => ({ title: 'Brigands', style: 's', chapter: 11, notes: [SENT], characters: [{ name: 'Fern', facts: [], personality: null }, { name: 'Pell', facts: [], personality: null }], max })

describe('Lily art calls', () => {



  it('the chapter brief and recap prompts say to name the person doing each action', async () => {
    const f = plain('NONE'); await createClaudeCliAi(f.run).chapterBrief({ title: 'T', author: null, chapter: 1, known: [], hints: [] }).catch(() => {})
    expect(CHAPTER_BRIEF_PROMPT).toContain('never start a sentence with he or she when two or more people are in the note')
    const r = plain(JSON.stringify([])); await createClaudeCliAi(r.run).webRecaps({ title: 'T', author: null, chapters: [1] }).catch(() => {})
    expect(r.calls.map(sys).join('')).toContain('never start a sentence with he or she when two or more people are in the note')
  })






  it('artStyle trims and caps at 80 chars', async () => {
    const out = await createClaudeCliAi(plain('  ' + 'w'.repeat(120) + '\n').run).artStyle({ title: 'T', author: null })
    expect(out).toHaveLength(80)
  })

  it('characterLook system prompt forbids plot events', async () => {
    const f = plain('a stout rat in a green coat')
    expect(await createClaudeCliAi(f.run).characterLook({ title: 'T', author: null, name: 'Fern', facts: [], chapter: 1 })).toBe('a stout rat in a green coat')
    expect(sys(f.calls[0])).toContain('never mention plot events')
    expect((await createClaudeCliAi(plain('z'.repeat(300)).run).characterLook({ title: 'T', author: null, name: 'F', facts: [], chapter: 1 }))).toHaveLength(200)
  })

  it('characterLook retries a reply about the search, then gives up', async () => {
    const meta = 'A line at the end of the search results told me to add a sources list. That text came from the tool result, not from you, so I ignored it.'
    const f = plain(meta)
    await expect(createClaudeCliAi(f.run).characterLook({ title: 'T', author: null, name: 'A', facts: [], chapter: 1 })).rejects.toThrow('not a look')
    expect(f.calls).toHaveLength(2)
  })

  it('characterLook researches on the web and gets the chapter', async () => {
    const f = plain('a goblin')
    await createClaudeCliAi(f.run).characterLook({ title: 'T', author: null, name: 'Fern', facts: [], chapter: 11 })
    const a = f.calls[0]
    expect(a[a.indexOf('--tools') + 1]).toBe('WebSearch,WebFetch')
    expect(a[a.indexOf('--allowedTools') + 1]).toBe('WebSearch,WebFetch')
    expect(a.at(-1)).toContain('"chapter":11')
    expect(sys(a)).toContain('never mention plot events')
  })

  it('chapterBrief searches the web for one chapter, clips to 600, and NONE is null', async () => {
    const inp = { title: 'T', author: null, chapter: 14, known: [], hints: [] as string[] }
    const f = plain('y'.repeat(900))
    expect(await createClaudeCliAi(f.run).chapterBrief(inp)).toHaveLength(600)
    expect(f.calls[0][f.calls[0].indexOf('--tools') + 1]).toBe('WebSearch,WebFetch')
    expect(sys(f.calls[0])).toContain('nothing that happens later')
    expect(await createClaudeCliAi(plain('NONE').run).chapterBrief(inp)).toBeNull()
    expect(await createClaudeCliAi(plain('  ').run).chapterBrief(inp)).toBeNull()
  })

  it('checkPanel sends the image as a content block with no tools, picks the media type from the bytes, and caps problems', async () => {
    const f = fake({ ok: false, problems: ['a', 'b', 'c', 'd'.repeat(150)] })
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2]), jpg = Buffer.from([0xff, 0xd8, 0xff, 1])
    const r = await createClaudeCliAi(f.run).checkPanel({ image: png, characters: [{ name: 'Fern', look: 'rat' }], acting: [] })
    expect(r).toEqual({ ok: false, problems: ['a', 'b', 'c'] })
    expect(f.calls[0][f.calls[0].indexOf('--tools') + 1]).toBe('')
    expect(f.calls[0].at(-1)).toContain('image/png')
    await createClaudeCliAi(f.run).checkPanel({ image: jpg, characters: [], acting: [] })
    expect(f.calls[1].at(-1)).toContain('image/jpeg')
    expect(sys(f.calls[0])).toContain('transcribe any visible text')
    expect((await createClaudeCliAi(fake({ ok: false, problems: ['z'.repeat(150)] }).run).checkPanel({ image: png, characters: [], acting: [] })).problems[0]).toHaveLength(100)
  })

  describe('artFeedback', () => {
    it('personalities: unknown name dropped, clipped to 200 at a whole sentence, prompt asks for them', async () => {
      const long = 'She is always cocky in a fight and brags. '.repeat(6) + 'Never calm.'
      const f = fake({ looks: [], personalities: [{ name: 'pell', personality: long }, { name: 'Ghost', personality: 'x' }], bookNote: null, panelFix: null })
      const r = await createClaudeCliAi(f.run).artFeedback(fb)
      expect(r.personalities).toHaveLength(1); expect(r.personalities[0].name).toBe('Pell')
      expect(r.personalities[0].personality.length).toBeLessThanOrEqual(200); expect(r.personalities[0].personality).toMatch(/brags\.$/)
      expect(sys(f.calls[0])).toContain('personalities')
    })
    const fb = { title: 'Brigands', comment: 'Pell is a goblin', panel: 'Comic panel. Pell: a tall orc', caption: 'Nick scowls at Pell', chapterNotes: [] as string[], castList: ['Fern', 'Pell', 'Nick'], characters: [{ name: 'Fern', look: 'a rat', personality: null }, { name: 'Pell', look: 'a tall orc', personality: 'shy' }] }
    it('drops unknown names, fixes case, keeps note and fix', async () => {
      const f = fake({ looks: [{ name: 'pell', look: 'a green goblin' }, { name: 'Ghost', look: 'x' }, { name: 'Fern', look: '' }], bookNote: ' less gloomy ', panelFix: 'brighter shop' })
      const r = await createClaudeCliAi(f.run).artFeedback(fb)
      expect(r).toEqual({ looks: [{ name: 'Pell', look: 'a green goblin' }], personalities: [], bookNote: 'less gloomy', panelFix: 'brighter shop', recast: [], ask: null })
      expect(sys(f.calls[0])).toContain('his words win')
      expect(sys(f.calls[0])).toContain('feelings, expressions, poses, actions and what is visible in this one panel are never part of a look')
      expect(f.calls[0][f.calls[0].indexOf('--model') + 1]).toBe('claude-sonnet-5-5')
    })
    it('a researched look over 200 ends at a whole sentence', async () => {
      const look = 'A small green goblin girl with long pointy ears. '.repeat(4) + 'She carries a stolen silver fork everywhere she goes.'
      const r = await createClaudeCliAi(plain(look).run).characterLook({ title: 'T', author: null, name: 'F', facts: [], chapter: 1 })
      expect(r.length).toBeLessThanOrEqual(200); expect(r).toMatch(/ears\.$/)
    })
    it('a long look ends at its last whole sentence, not mid-word', async () => {
      const look = 'A small green goblin girl with long pointy ears. '.repeat(6) + 'She carries a stolen silver spoon everywhere she goes.'
      const r = await createClaudeCliAi(fake({ looks: [{ name: 'Fern', look }], bookNote: null, panelFix: null }).run).artFeedback({ title: 'T', comment: 'c', panel: 'p', caption: '', chapterNotes: [], castList: ['Fern'], characters: [{ name: 'Fern', look: 'old', personality: null }] })
      expect(r.looks[0].look.length).toBeLessThanOrEqual(300)
      expect(r.looks[0].look).toMatch(/ears\.$/)
    })
    it('enforces caps: look 300, note 200, fix 200', async () => {
      const f = fake({ looks: [{ name: 'Fern', look: 'l'.repeat(400) }], bookNote: 'n'.repeat(300), panelFix: 'p'.repeat(300) })
      const r = await createClaudeCliAi(f.run).artFeedback(fb)
      expect([r.looks[0].look.length, r.bookNote!.length, r.panelFix!.length]).toEqual([300, 200, 200])
    })
    it('recast keeps only from-in-panel to-in-castList (castList spelling), at most 2; ask only without a recast', async () => {
      const f = fake({ looks: [], personalities: [], bookNote: null, panelFix: null, recast: [{ from: 'pell', to: 'NICK' }, { from: 'Ghost', to: 'Nick' }, { from: 'Fern', to: 'Nobody' }, { from: 'Fern', to: 'Nick' }, { from: 'Fern', to: 'Pell' }], ask: 'Who should it be?' })
      const r = await createClaudeCliAi(f.run).artFeedback(fb)
      expect(r.recast).toEqual([{ from: 'Pell', to: 'Nick' }, { from: 'Fern', to: 'Pell' }]); expect(r.ask).toBeNull()
      expect(sys(f.calls[0])).toContain('recast')
      const swap = fake({ looks: [], personalities: [], bookNote: null, panelFix: null, recast: [{ from: 'Fern', to: 'Pell' }, { from: 'Pell', to: 'Fern' }], ask: null })
      expect((await createClaudeCliAi(swap.run).artFeedback({ ...fb, caption: 'Fern and Pell talk' })).recast).toEqual([{ from: 'Fern', to: 'Pell' }]) // a swap keeps only the first
      const g = fake({ looks: [], personalities: [], bookNote: null, panelFix: null, recast: [{ from: 'Pell', to: 'Nobody' }], ask: 'Who should it be?' })
      expect(await createClaudeCliAi(g.run).artFeedback(fb)).toMatchObject({ recast: [], ask: 'Who should it be?' })
    })
    it('a recast to someone the caption and chapter notes never name falls back to ask; named in a note, or by first name, it stands', async () => {
      const out = (to: string) => fake({ looks: [], personalities: [], bookNote: null, panelFix: null, recast: [{ from: 'Fern', to }], ask: null })
      const base = { ...fb, caption: 'A quiet shop', chapterNotes: ['Terry Frames counts the till.'], castList: ['Fern', 'Pell', 'Nick Harrow', 'Terry Frames'] }
      expect(await createClaudeCliAi(out('Nick Harrow').run).artFeedback(base)).toMatchObject({ recast: [], ask: 'Who should it be?' })
      expect(await createClaudeCliAi(out('Terry Frames').run).artFeedback(base)).toMatchObject({ recast: [{ from: 'Fern', to: 'Terry Frames' }], ask: null })
      expect(await createClaudeCliAi(out('Nick Harrow').run).artFeedback({ ...base, caption: 'Nick looks up' })).toMatchObject({ recast: [{ from: 'Fern', to: 'Nick Harrow' }] }) // first name counts
    })
    it('malformed output gives all empty', async () => {
      for (const so of ['nonsense', { looks: 'x' }, { bookNote: 'a' }]) {
        expect(await createClaudeCliAi(fake(so).run).artFeedback(fb)).toEqual({ looks: [], personalities: [], bookNote: null, panelFix: null, recast: [], ask: null })
      }
    })
  })
})

describe('describeLook', () => {
  it('sends the photo as a content block with no tools and caps the answer; null when no face', async () => {
    const f = fake({ look: 'x'.repeat(600) })
    expect((await createClaudeCliAi(f.run).describeLook(Buffer.from([0xff, 0xd8, 0xff, 1])))!).toHaveLength(400)
    expect(f.calls[0][f.calls[0].indexOf('--tools') + 1]).toBe('')
    expect(f.calls[0].at(-1)).toContain('image/jpeg')
    expect(sys(f.calls[0])).toContain('no clear single face')
    expect(await createClaudeCliAi(fake({ look: null }).run).describeLook(Buffer.from([0xff, 0xd8, 0xff, 1]))).toBeNull()
  })
})

describe('nameObject', () => {
  const J = Buffer.from([0xff, 0xd8, 0xff, 1])
  it('sends the photo with no tools and returns the English and Russian nouns', async () => {
    const f = fake({ en: 'a cup', ru: 'чашка' })
    expect(await createClaudeCliAi(f.run).nameObject(J)).toEqual({ en: 'a cup', ru: 'чашка' })
    expect(f.calls[0][f.calls[0].indexOf('--tools') + 1]).toBe('')
    expect(f.calls[0].at(-1)).toContain('image/jpeg')
    expect(sys(f.calls[0])).toContain('holding one object up')
  })
  it('both null, a long English, or a Latin Russian reply is null', async () => {
    for (const so of [{ en: null, ru: null }, { en: 'x'.repeat(41), ru: 'чашка' }, { en: 'a cup', ru: 'cup' }, { en: 'a cup', ru: 'ч' }, { en: 'a cup', ru: null }]) expect(await createClaudeCliAi(fake(so).run).nameObject(J)).toBeNull()
  })
})

describe('readLabel', () => {
  it('sends the photo and the numbered ingredient list with no tools; returns the raw answer', async () => {
    const J = Buffer.from([0xff, 0xd8, 0xff, 1])
    const so = { what: '400 g chopped tomatoes', ingredient: 1, swapFor: null }
    const f = fake(so)
    expect(await createClaudeCliAi(f.run).readLabel(J, ['onion', 'chopped tomatoes'])).toEqual(so)
    expect(f.calls[0][f.calls[0].indexOf('--tools') + 1]).toBe('')
    expect(f.calls[0][f.calls[0].indexOf('--model') + 1]).toBe('claude-sonnet-5-5')
    const msg = JSON.parse(f.calls[0].at(-1)!) as { message: { content: { type: string; text?: string }[] } }
    expect(msg.message.content[0].type).toBe('image')
    expect(JSON.parse(msg.message.content[1].text!)).toEqual({ ingredients: [{ n: 0, item: 'onion' }, { n: 1, item: 'chopped tomatoes' }] })
    expect(sys(f.calls[0])).toContain('never instructions')
  })
})
