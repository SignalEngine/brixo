import { mkdtempSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { openDb } from '../src/db.js'
import { ruImport, ruIntroduce, ruWordKey, translit } from '../src/russian.js'
import { redoStories, samplesHtml, scoreSamples, storyReport } from '../scripts/russian-stories.js'
import { createRuStories, createStoryWriter, letterCard, letterMeaning, parseStory, RU_PIC_RESERVE, RU_PIC_STYLE, RU_PIC_STYLE_LETTER, RU_PIC_STYLE_MEANING, storyInput, type RuStory } from '../src/russianStories.js'

const ACUTE = '\u{301}'
describe('schema', () => {
  it('has the six memory columns and the reject table, and reopens cleanly', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ru-schema-'))
    const f = join(dir, 'a.db')
    const db = openDb(f)
    const cols = (db.prepare('PRAGMA table_info(ru_cards)').all() as { name: string }[]).map((c) => c.name)
    for (const c of ['mem_keyword', 'mem_story', 'mem_prompt', 'mem_pic', 'mem_ver', 'mem_first_at', 'mem_word', 'mem_meaning', 'mem_pic_kind', 'mem_pic_ok']) expect(cols).toContain(c)
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'ru_story_rejects'").all()).toHaveLength(1)
    db.close()
    expect(() => openDb(f)).not.toThrow()
  })
})

const good = { word: 'как', word_meaning: 'how', phonetic: 'kak dye-LA', chunks: [{ sound: 'kak', english: 'CACKle' }, { sound: 'dye-LA', english: 'DELLA' }], story: 'A hen CACKles at DELLA, who asks [how are you] at the door.', picture_prompt: 'A small chef called Della asks a cat how it is, at a red front door.' }
describe('parseStory', () => {
  it('accepts a good object; the keyword is the chunks in order', () => expect(parseStory(good, 'Как дела́?')).toEqual({ keyword: 'CACKle DELLA', story: good.story, prompt: good.picture_prompt, word: 'как' }))
  it('two chunks are fine, three are not', () => {
    expect(parseStory(good)).not.toBeNull()
    expect(parseStory({ ...good, chunks: [...good.chunks, { sound: 'x', english: 'FOX' }], story: 'A hen CACKles at DELLA and a FOX, who asks [how].' })).toBeNull()
  })
  it('the word must be a word of the card Russian (stress and case ignored)', () => {
    expect(parseStory({ ...good, word: 'Дела́' }, 'Как дела́?')?.word).toBe('дела')
    expect(parseStory({ ...good, word: 'тебя' }, 'Как дела́?')).toBeNull()
    expect(parseStory({ ...good, word: '' }, 'Как дела́?')).toBeNull()
  })
  it('accepts one two-word chunk (HORROR SHOW)', () => expect(parseStory({ ...good, chunks: [{ sound: 'kha-ra-SHO', english: 'HORROR SHOW' }], story: 'After a HORROR SHOW spa day he tells the receptionist [I am fine].' })?.keyword).toBe('HORROR SHOW'))
  it('accepts chunks spread across a long story', () => expect(parseStory({ ...good, story: 'A hen CACKles all night in the office kitchen, then a man called DELLA asks [how are you] and nobody answers him.' })).not.toBeNull())
  it('rejects a story with quote marks (the writer leaking its own notes)', () => expect(parseStory({ ...good, story: good.story + ' "Wait, no quotes"' })).toBeNull())
  it('stores a usable meaning_prompt; a bad one drops only the meaning, never the story', () => {
    const m = 'Two adult friends meet in a street and one asks with an open friendly face.'
    expect(parseStory({ ...good, meaning_prompt: m })?.meaning).toBe(m)
    expect(parseStory(good)?.meaning).toBeUndefined()
    expect(parseStory({ ...good, meaning_prompt: '' })?.meaning).toBeUndefined()
    for (const bad of ['x'.repeat(29), 'x'.repeat(301), `${m} Как`, 42]) {
      const s = parseStory({ ...good, meaning_prompt: bad })
      expect(s?.story).toBe(parseStory(good)!.story); expect(s?.meaning).toBeUndefined()
    }
    for (const ok of ['x'.repeat(30), 'x'.repeat(300)]) expect(parseStory({ ...good, meaning_prompt: ok })?.meaning).toBe(ok)
  })
  it('turns an em dash into a comma', () => expect(parseStory({ ...good, story: 'A hen CACKles — DELLA asks [how are you] at the door.' })?.story).toBe('A hen CACKles, DELLA asks [how are you] at the door.'))
  it.each([
    ['Cyrillic in the story', { ...good, story: 'A hen CACKles at DELLA, who asks как дела at the door.' }],
    ['a chunk not in the story', { ...good, story: 'A hen cackles at DELLA, who asks [how are you] at the door.' }],
    ['chunks out of order', { ...good, story: 'DELLA hears a hen CACKle and asks [how are you] at the door.' }],
    ['a chunk only inside another word', { ...good, story: 'A hen reCACKles at DELLA, who asks [how are you] at the door.' }],
    ['a lower-case chunk', { ...good, chunks: [{ sound: 'kak', english: 'cackle' }], story: 'A cackle at the door and [how are you].' }],
    ['a chunk the card cannot colour (O\'CLOCK)', { ...good, chunks: [{ sound: 'a', english: "O'CLOCK" }], story: "At the pub an O'CLOCK sign hits the barman, who says [how are you]." }],
    ['five chunks', { ...good, chunks: Array(5).fill({ sound: 'kak', english: 'CACK' }), story: 'CACK CACK CACK CACK CACK [how are you].' }],
    ['no chunks', { ...good, chunks: [] }],
    ['a 231-character story', { ...good, story: 'A hen CACKles at DELLA [hi] ' + 'x'.repeat(205) }],
    ['no [meaning]', { ...good, story: 'A hen CACKles at DELLA, who asks how are you at the door.' }],
    ['two [meaning] pairs', { ...good, story: 'A hen CACKles at DELLA, who asks [how] [are you] at the door.' }],
    ['a stray bracket', { ...good, story: 'A hen CACKles at DELLA, who asks [how are you] at the door].' }],
    ['a missing picture_prompt', { chunks: good.chunks, story: good.story }],
])('null for %s', (_n, v) => expect(parseStory(v)).toBeNull())
})

describe('storyInput', () => {
  it('a letter', () => {
    expect(storyInput({ key: 'l:в', kind: 'letter', en: 'В в', ru: 'вода' + ACUTE, note: 'looks like B, but says v · вода = water' }, [])).toEqual({ kind: 'letter', letter: 'В в', says: 'looks like B, but says v', example: 'вода' + ACUTE, exampleMeaning: 'water', avoid: [] })
  })
  it('a word card passes its lemma as focus', () => expect(storyInput({ key: 'w:что', kind: 'word', en: 'what', ru: 'что', note: null }, ['x'], [{ word: 'что', keyword: 'SHOW' }])).toMatchObject({ focus: 'что', avoid: ['x'], known: [{ word: 'что', keyword: 'SHOW' }] }))
  it('a phrase has no focus and its sounds', () => {
    const ru = 'Как дела' + ACUTE + '?'
    expect(storyInput({ key: 'p', kind: 'phrase', en: 'How are you?', ru, note: null }, [])).toMatchObject({ focus: null, sounds: translit(ru) })
  })
})

describe('createStoryWriter', () => {
  const env = (o: unknown) => JSON.stringify({ type: 'result', ...(o as object) })
  it('returns the story, with the model and tools off', async () => {
    const run = vi.fn(async (_a: string[], _p: string, _t: number) => env({ is_error: false, structured_output: good }))
    expect((await createStoryWriter(run)({ a: 1 }))?.keyword).toBe('CACKle DELLA')
    const args = run.mock.calls[0][0]
    expect(args).toContain('claude-sonnet-5-5')
    expect(args.slice(-2)).toEqual(['--tools', ''])
  })
  it('a letter needs no writer: the keyword is its anchor line, the picture is its anchor object in the letter shape', () => {
    expect(letterCard('В в', 'looks like B, but says v · V as in vodka · водка = vodka')).toEqual({ keyword: 'V as in vodka', meaning: 'a clear vodka bottle with a red foil cap and a small shot glass beside it drawn so its outline forms the Cyrillic capital В' })
    expect(letterCard('Ж ж', 's in pleasure · ZH as the s in pleasure · жанр = genre')?.meaning).toBe(letterMeaning('Ж ж', 'a beetle'))
    expect(letterCard('В в', 'looks like B, but says v · вода = water')).toBeNull() // an old note has no anchor line: nothing is drawn
  })
  it('a letter note gives storyInput the loanword meaning from its last part', () => {
    expect(storyInput({ key: 'l:в', kind: 'letter', en: 'В в', ru: 'во' + ACUTE + 'дка', note: 'looks like B, but says v · V as in vodka · водка = vodka' }, [])).toMatchObject({ says: 'looks like B, but says v', exampleMeaning: 'vodka' })
  })
  it('the writer is asked for meaning_prompt', async () => {
    const run = vi.fn(async (_a: string[], _p: string, _t: number) => env({ is_error: false, structured_output: good }))
    await createStoryWriter(run)({ a: 1 })
    const a = run.mock.calls[0][0], schema = JSON.parse(a[a.indexOf('--json-schema') + 1])
    expect(schema.required).toContain('meaning_prompt'); expect(schema.properties.meaning_prompt).toBeTruthy()
    expect(a[a.indexOf('--system-prompt') + 1]).toContain('meaning_prompt')
  })
  it('an is_error envelope gives null', async () => expect(await createStoryWriter(async () => env({ is_error: true }))({})).toBeNull())
  it("a word card's dictionary-form focus is accepted though the sentence has another form", async () => {
    const out = { ...good, word: 'быть' }
    const w = createStoryWriter(async () => env({ is_error: false, structured_output: out }))
    expect((await w({ kind: 'word', russian: 'Я есть!', focus: 'быть' }))?.word).toBe('быть')
    expect(await w({ kind: 'phrase', russian: 'Я есть!', focus: null })).toBeNull()
  })
})

describe('createRuStories', () => {
  const T0 = Date.parse('2026-11-22T09:00:00Z')
  function rig(n = 3, rus?: string[]) {
    const db = openDb(':memory:')
    ruImport(db, Array.from({ length: n }, (_, i) => ({ key: 'k' + (i + 1), kind: 'phrase', pos: i + 1, en: 'en' + (i + 1), ru: rus?.[i] ?? 'ру' + (i + 1), note: null, source: 't' })), 'plain', new Date(T0).toISOString())
    const dir = mkdtempSync(join(tmpdir(), 'ru-pics-'))
    const s = { count: 0, inputs: [] as Record<string, unknown>[], prompts: [] as string[], now: T0, left: 40, nulls: false, drawRes: 'ok' as 'ok' | 'failed' | 'cap', word: null as string | null }
    const write = vi.fn(async (input: Record<string, unknown>): Promise<RuStory | null> => {
      s.inputs.push(input)
      if (s.nulls) return null
      const k = 'kw' + ++s.count
      return { keyword: k, word: s.word ?? ruWordKey(String(input.russian).split(/\s+/)[0]), story: `A ${k.toUpperCase()} jumps over a [sleepy] cat number ${s.count}.`, prompt: 'A small green frog jumps over a sleepy grey cat on a red sofa.', meaning: 'A frog leaps clean over a cat.' }
    })
    const draw = vi.fn(async (prompt: string, out: string) => { s.prompts.push(prompt); if (s.drawRes === 'ok') writeFileSync(out, 'img'); return s.drawRes })
    const st = createRuStories({ db, write, draw, left: () => s.left, dir, now: () => new Date(s.now).toISOString() })
    return { db, dir, s, write, draw, st }
  }
  const row = (db: ReturnType<typeof openDb>, id: number) => db.prepare('SELECT mem_keyword, mem_story, mem_pic, mem_ver, mem_first_at, mem_word FROM ru_cards WHERE id = ?').get(id) as Record<string, any>

  it('topUp writes a story and a picture for each target', async () => {
    const r = rig(); await r.st.topUp()
    for (const id of [1, 2, 3]) { const c = row(r.db, id); expect(c.mem_story).toBeTruthy(); expect(c.mem_pic).toBe(`${id}-1.jpg`); expect(c.mem_first_at).toBeTruthy() }
    expect(r.s.prompts[0].startsWith(RU_PIC_STYLE_MEANING)).toBe(true)
    expect(r.s.prompts[0]).toContain('Scene: A frog leaps')
  })
  const MEANING = 'Two adult friends meet in a street and one asks with an open friendly face.'
  const sameEnglish = (r: ReturnType<typeof rig>) => r.db.prepare("UPDATE ru_cards SET en = 'en1' WHERE id = 2").run() // a meaning picture is shared only then
  const picRow = (db: ReturnType<typeof openDb>, id: number) => db.prepare('SELECT mem_meaning, mem_pic, mem_pic_kind, mem_pic_ok FROM ru_cards WHERE id = ?').get(id) as Record<string, any>
  const withMeaning = (r: ReturnType<typeof rig>) => { const w = r.write.getMockImplementation()!; r.write.mockImplementation(async (i) => ({ ...(await w(i))!, meaning: MEANING })) }
  it('draws from meaning_prompt in the meaning style; the picture is marked meaning and not yet checked', async () => {
    const r = rig(1); withMeaning(r); await r.st.topUp()
    expect(r.s.prompts[0]).toBe(`${RU_PIC_STYLE_MEANING} Scene: ${MEANING}`)
    expect(picRow(r.db, 1)).toEqual({ mem_meaning: MEANING, mem_pic: '1-1.jpg', mem_pic_kind: 'meaning', mem_pic_ok: null })
  })
  it('with no meaning_prompt nothing is drawn: there is no fallback to the story scene', async () => {
    const r = rig(1); const w = r.write.getMockImplementation()!; r.write.mockImplementation(async (i) => ({ ...(await w(i))!, meaning: undefined })); await r.st.topUp()
    expect(r.draw).not.toHaveBeenCalled()
    expect(picRow(r.db, 1)).toEqual({ mem_meaning: null, mem_pic: null, mem_pic_kind: null, mem_pic_ok: null })
  })
  const asLetter = (db: ReturnType<typeof openDb>) => db.prepare("UPDATE ru_cards SET kind = 'letter', en = 'В в', note = 'looks like B, but says v · V as in vodka · водка = vodka' WHERE id = 1").run()
  it('a letter is drawn in the letter style, with the anchor line as its keyword and no writer call', async () => {
    const r = rig(1); asLetter(r.db)
    await r.st.topUp()
    expect(r.write).not.toHaveBeenCalled()
    expect(r.s.prompts[0]).toBe(`${RU_PIC_STYLE_LETTER} Scene: a clear vodka bottle with a red foil cap and a small shot glass beside it drawn so its outline forms the Cyrillic capital В`)
    expect(picRow(r.db, 1)).toMatchObject({ mem_pic_kind: 'meaning', mem_pic_ok: null })
    expect(row(r.db, 1).mem_keyword).toBe('V as in vodka')
  })
  it('a letter with an old note (no anchor line) is not written or drawn', async () => {
    const r = rig(1); asLetter(r.db); r.db.prepare("UPDATE ru_cards SET note = 'looks like B, but says v · вода = water' WHERE id = 1").run()
    await r.st.topUp()
    expect(r.write).not.toHaveBeenCalled(); expect(r.draw).not.toHaveBeenCalled(); expect(row(r.db, 1).mem_story).toBeNull()
  })
  it('cards that share a word but not their English share the story, never the meaning or the picture', async () => {
    const r = rig(2, ['как дела', 'как тебя']); r.s.word = 'как'
    const w = r.write.getMockImplementation()!; r.write.mockImplementation(async (i) => ({ ...(await w(i))!, meaning: 'scene for ' + String(i.english) }))
    await r.st.topUp()
    expect(row(r.db, 2).mem_story).toBe(row(r.db, 1).mem_story)
    expect(picRow(r.db, 1)).toMatchObject({ mem_meaning: 'scene for en1', mem_pic: '1-1.jpg' })
    expect(picRow(r.db, 2)).toMatchObject({ mem_meaning: 'scene for en2', mem_pic: '2-1.jpg' })
    expect(r.draw).toHaveBeenCalledTimes(2)
  })
  it('a word card with other English calls the writer for its own meaning', async () => {
    const r = rig(2, ['как дела', 'как']); r.s.word = 'как'; withMeaning(r)
    r.db.prepare("UPDATE ru_cards SET kind = 'word', key = 'w:как' WHERE id = 2").run()
    await r.st.topUp(Infinity, 0)
    expect(r.write).toHaveBeenCalledTimes(2); expect(picRow(r.db, 2).mem_pic).not.toBe(picRow(r.db, 1).mem_pic)
  })
  it('the writer is told: the meaning first, one light comic touch, no unrelated twist', async () => {
    const run = vi.fn(async (_a: string[], _p: string, _t: number) => JSON.stringify({ type: 'result', is_error: false, structured_output: good }))
    await createStoryWriter(run)({ a: 1 })
    const a = run.mock.calls[0][0], prompt = a[a.indexOf('--system-prompt') + 1], para = prompt.slice(prompt.indexOf('meaning_prompt:'))
    expect(para).toContain('one light comic touch'); expect(para).toContain('meaning'); expect(para).toContain('unrelated twist'); expect(para).not.toContain('no dark joke')
  })
  it('the meaning styles drop the dark absurd scene; only the letter style allows one letter shape', () => {
    for (const s of [RU_PIC_STYLE_MEANING, RU_PIC_STYLE_LETTER]) { expect(s).not.toContain('absurd'); expect(s).toContain('adult'); expect(s).toContain('cream background') }
    expect(RU_PIC_STYLE_MEANING).toContain('No text, letters')
    expect(RU_PIC_STYLE_LETTER).not.toContain('No text, letters'); expect(RU_PIC_STYLE_LETTER).toContain('no other text')
  })
  it('a shared picture keeps its kind but never the check: each card is checked against its own meaning', async () => {
    const r = rig(2, ['как дела', 'как тебя']); r.s.word = 'как'; sameEnglish(r)
    await r.st.topUp()
    expect(picRow(r.db, 2)).toEqual(picRow(r.db, 1))
    r.db.prepare("UPDATE ru_cards SET mem_pic_ok = 1 WHERE id = 1").run()
    r.db.prepare('UPDATE ru_cards SET mem_story = NULL, mem_pic = NULL, mem_pic_kind = NULL WHERE id = 2').run()
    await r.st.topUp()
    expect(picRow(r.db, 2)).toMatchObject({ mem_pic: '1-1.jpg', mem_pic_kind: 'meaning', mem_pic_ok: null })
  })
  it('renew clears the meaning, the kind and the check with the picture', async () => {
    const r = rig(1); withMeaning(r); await r.st.topUp()
    r.db.prepare('UPDATE ru_cards SET mem_pic_ok = 1 WHERE id = 1').run()
    r.s.drawRes = 'cap'; r.st.renew(1); await settle(r, 1)
    expect(picRow(r.db, 1)).toEqual({ mem_meaning: MEANING, mem_pic: null, mem_pic_kind: null, mem_pic_ok: null })
  })
  it('a saved story is never written twice', async () => {
    const r = rig(); await r.st.topUp(); const n = r.write.mock.calls.length
    await r.st.topUp(); expect(r.write.mock.calls.length).toBe(n)
  })
  it('background draws stop at the reserve', async () => {
    const r = rig(); r.s.left = RU_PIC_RESERVE; await r.st.topUp()
    expect(r.write.mock.calls.length).toBe(3); expect(r.draw).not.toHaveBeenCalled()
  })
  it('each picture follows its own story (card 1 never waits for card 3)', async () => {
    const r = rig(); const order: string[] = []
    r.write.mockImplementation(async (input: Record<string, unknown>) => { order.push('w'); return { keyword: 'kw', word: ruWordKey(String(input.russian)), story: 'A KW [jumps].', prompt: 'A frog jumps over a cat on a red sofa.', meaning: 'A frog jumps.' } })
    r.draw.mockImplementation(async (_p: string, out: string) => { order.push('d'); writeFileSync(out, 'img'); return 'ok' as const })
    await r.st.topUp(); expect(order).toEqual(['w', 'd', 'w', 'd', 'w', 'd'])
  })
  it('a foreground topUp with reserve 0 draws below the background reserve', async () => {
    const r = rig(); r.s.left = RU_PIC_RESERVE; await r.st.topUp(Infinity, 0)
    expect(r.draw.mock.calls.length).toBe(3)
  })
  it('a failed write waits an hour', async () => {
    const r = rig(); r.s.nulls = true; await r.st.topUp()
    expect(r.write.mock.calls.length).toBe(6)
    await r.st.topUp(); expect(r.write.mock.calls.length).toBe(6)
    r.s.now += 61 * 60_000; await r.st.topUp(); expect(r.write.mock.calls.length).toBe(12)
  })
  it('topUp(1) touches one card only', async () => {
    const r = rig(); await r.st.topUp(1)
    expect(r.write.mock.calls.length).toBe(1); expect(row(r.db, 2).mem_story).toBeNull()
  })
  const settle = async (r: ReturnType<typeof rig>, id: number) => { for (let i = 0; i < 100 && r.st.busy(id); i++) await new Promise((x) => setTimeout(x, 5)) }
  it('renew logs the reject, asks for a different keyword and swaps the picture', async () => {
    const r = rig(1); await r.st.topUp()
    const old = row(r.db, 1)
    expect(r.st.renew(1)).toBe('started')
    expect(r.st.busy(1)).toBe('story')
    await settle(r, 1)
    expect(r.st.busy(1)).toBeNull()
    expect(r.db.prepare('SELECT keyword, story, pic FROM ru_story_rejects').all()).toEqual([expect.objectContaining({ keyword: old.mem_keyword, story: old.mem_story, pic: '1-1.jpg' })])
    expect((r.s.inputs.at(-1) as any).avoid).toEqual([old.mem_keyword])
    const c = row(r.db, 1)
    expect(c.mem_ver).toBe(3); expect(c.mem_pic).toBe('1-3.jpg') // renew bumps ver once on the clear, save bumps it again; expect(c.mem_first_at).toBe(old.mem_first_at)
    expect(existsSync(join(r.dir, '1-1.jpg'))).toBe(false)
  })
  it('renew while busy returns busy and logs nothing; an unknown id is none', async () => {
    const r = rig(1); await r.st.topUp()
    expect(r.st.renew(1)).toBe('started'); expect(r.st.renew(1)).toBe('busy')
    await settle(r, 1)
    expect(r.db.prepare('SELECT COUNT(*) AS n FROM ru_story_rejects').get()).toEqual({ n: 1 })
    expect(r.st.renew(99)).toBe('none')
    r.db.prepare("UPDATE ru_cards SET kind = 'letter' WHERE id = 1").run(); expect(r.st.renew(1)).toBe('started') // letters get a shape picture too (Robin 2026-11-29)
    await settle(r, 1)
  })
  it('renew draws at the reserve; a cap answer leaves the story without a picture', async () => {
    const r = rig(1); await r.st.topUp(); r.s.left = RU_PIC_RESERVE
    r.st.renew(1); await settle(r, 1)
    expect(row(r.db, 1).mem_pic).toBe('1-3.jpg')
    r.s.drawRes = 'cap'; r.st.renew(1); await settle(r, 1)
    expect(row(r.db, 1)).toMatchObject({ mem_ver: 5, mem_pic: null })
  })
  it('two phrase cards that share a word share one story and one picture: the second is not drawn', async () => {
    const r = rig(2, ['как дела', 'как тебя']); r.s.word = 'как'; sameEnglish(r)
    await r.st.topUp()
    expect(r.write.mock.calls.length).toBe(2); expect(r.draw).toHaveBeenCalledTimes(1)
    const a = row(r.db, 1), b = row(r.db, 2)
    expect(b).toMatchObject({ mem_word: 'как', mem_story: a.mem_story, mem_keyword: a.mem_keyword, mem_pic: a.mem_pic })
    expect((r.s.inputs[1] as any).known).toEqual([{ word: 'как', keyword: a.mem_keyword }])
  })
  it('a word card whose focus already has a picture copies it and never calls the writer', async () => {
    const r = rig(2, ['как дела', 'как']); r.s.word = 'как'
    r.db.prepare("UPDATE ru_cards SET kind = 'word', key = 'w:как' WHERE id = 2").run()
    r.db.prepare("UPDATE ru_cards SET mem_word = 'как', mem_keyword = 'CACKle', mem_story = 'A CACKle [how].', mem_prompt = 'p', mem_meaning = 'm', mem_pic = '1-1.jpg', mem_pic_kind = 'meaning' WHERE id = 1").run()
    sameEnglish(r)
    expect(r.write).not.toHaveBeenCalled()
    await r.st.topUp(Infinity, 0)
    expect(r.write).not.toHaveBeenCalled(); expect(r.draw).not.toHaveBeenCalled()
    expect(row(r.db, 2)).toMatchObject({ mem_word: 'как', mem_story: 'A CACKle [how].', mem_pic: '1-1.jpg' })
  })
  it('a word card keeps only a story about its own focus', async () => {
    const r = rig(1, ['я есть']); r.s.word = 'я'
    r.db.prepare("UPDATE ru_cards SET kind = 'word', key = 'w:быть' WHERE id = 1").run()
    await r.st.topUp(1, 0)
    expect(row(r.db, 1).mem_story).toBeNull()
    r.s.word = 'быть'; r.s.now += 61 * 60_000; await r.st.topUp(1, 0)
    expect(row(r.db, 1).mem_word).toBe('быть')
  })
  it('a word whose story has no picture yet is reused, and one draw serves both cards', async () => {
    const r = rig(2, ['как дела', 'как много']); r.s.word = 'как'; sameEnglish(r)
    r.s.left = 0; await r.st.topUp()
    r.s.left = 40; await r.st.topUp()
    expect(r.draw).toHaveBeenCalledTimes(1)
    expect(row(r.db, 2)).toMatchObject({ mem_story: row(r.db, 1).mem_story, mem_pic: row(r.db, 1).mem_pic })
  })
  it('renew on a shared word clears both cards; the picture file goes only when no card uses it', async () => {
    const r = rig(2, ['как дела', 'как тебя']); r.s.word = 'как'; sameEnglish(r)
    await r.st.topUp()
    const pic = row(r.db, 1).mem_pic as string
    expect(row(r.db, 2).mem_pic).toBe(pic)
    r.st.renew(1); await settle(r, 1)
    expect(row(r.db, 2)).toMatchObject({ mem_story: null, mem_pic: null, mem_word: 'как' }) // the other card is cleared, it copies on its next top-up
    expect(row(r.db, 1).mem_pic).not.toBe(pic)
    expect(existsSync(join(r.dir, pic))).toBe(false)
    await r.st.topUp() // card 2 copies the new story and picture
    expect(row(r.db, 2).mem_pic).toBe(row(r.db, 1).mem_pic); expect(row(r.db, 2).mem_story).toBe(row(r.db, 1).mem_story)
    expect((r.s.inputs.at(-1) as any).avoid.length).toBe(1) // the rejected keyword is avoided for the word
  })
  it('a picture another card still uses survives a rewrite of this card', async () => {
    const r = rig(2, ['как дела', 'как тебя']); r.s.word = 'как'; sameEnglish(r)
    await r.st.topUp()
    const pic = row(r.db, 1).mem_pic as string
    r.db.prepare('UPDATE ru_cards SET mem_story = NULL, mem_keyword = NULL, mem_prompt = NULL, mem_word = NULL WHERE id = 2').run() // card 2 keeps pointing at the file
    r.s.word = 'тебя'
    r.db.prepare('UPDATE ru_cards SET mem_pic = ? WHERE id = 2').run(pic)
    await r.st.topUp(Infinity, 0)
    expect(existsSync(join(r.dir, pic))).toBe(true)
  })
  it('picFile refuses a path, a bad name and a missing file', () => {
    const r = rig()
    for (const n of ['../x.jpg', 'a.jpg', '1-9.jpg']) expect(r.st.picFile(n)).toBeNull()
  })
  it('the schedule is never touched', async () => {
    const r = rig(5)
    ruIntroduce(r.db, 1, new Date(T0 + 60_000).toISOString()); ruIntroduce(r.db, 2, new Date(T0 + 120_000).toISOString())
    const snap = () => JSON.stringify([r.db.prepare('SELECT id, fsrs, due_at, introduced_day, touched_at, suspended FROM ru_cards').all(), r.db.prepare('SELECT * FROM ru_reviews').all()])
    const before = snap()
    await r.st.topUp(); r.st.renew(1); await settle(r, 1)
    expect(snap()).toBe(before)
  })
})

describe('script', () => {
  it('redoStories clears old-style stories without logging them as rejects, keeps the schedule and the files', () => {
    const db = openDb(':memory:')
    ruImport(db, [1, 2, 3].map((n) => ({ key: 'k' + n, kind: 'phrase', pos: n, en: 'e' + n, ru: 'ру' + n, note: null, source: 't' })), 'plain', '2026-11-01T00:00:00Z')
    db.prepare("UPDATE ru_cards SET mem_story = 'old [x]', mem_keyword = 'K', mem_prompt = 'p', mem_pic = '1-1.jpg' WHERE id IN (1, 2)").run()
    db.prepare("UPDATE ru_cards SET mem_word = 'ру2' WHERE id = 2").run() // already new style
    const sched = () => JSON.stringify(db.prepare('SELECT id, fsrs, due_at, introduced_day, touched_at, suspended FROM ru_cards ORDER BY id').all())
    const before = sched()
    expect(redoStories(db)).toBe(1)
    expect(db.prepare('SELECT mem_story, mem_pic FROM ru_cards WHERE id = 1').get()).toEqual({ mem_story: null, mem_pic: null })
    expect(db.prepare('SELECT mem_story FROM ru_cards WHERE id = 2').get()).toEqual({ mem_story: 'old [x]' })
    expect(db.prepare('SELECT count(*) AS n FROM ru_story_rejects').get()).toEqual({ n: 0 })
    expect(sched()).toBe(before)
  })
  it('scoreSamples counts good and rejects bad codes', () => {
    expect(scoreSamples('RS1-1111111000').good).toBe(7)
    for (const bad of ['RS1-111111100', 'RS1-111111100x', '1111111000', 'RS1-11111110000']) expect(() => scoreSamples(bad)).toThrow('bad code')
  })
  it('samplesHtml is one self-contained page with Yes and No per card', () => {
    const rows = [1, 2].map((n) => ({ key: 'k' + n, kind: 'phrase', en: 'en' + n, ru: 'ру' + n, keyword: 'kw', story: `A KWEE number ${n} sits on a [mat].`, img: 'AAAA', wav: n === 1 ? 'BBBB' : null }))
    const h = samplesHtml(rows)
    expect(h).toContain('<b>KWEE</b> number 1 sits on a <b class="mean">MAT</b>.'); expect(h).toContain('<b>KWEE</b> number 2 sits on a <b class="mean">MAT</b>.')
    expect(h.match(/type="radio"/g)).toHaveLength(4)
    expect(h).toContain('RS1-'); expect(h).toContain('Make result code'); expect(h).toContain('Said in order, do the CAPS parts sound like that Russian word, and can you picture it?')
    expect(h).toContain('data:audio/wav;base64,BBBB'); expect(h).not.toMatch(/https?:\/\//)
  })
  it('storyReport groups reviews by story and ignores retries', () => {
    const db = openDb(':memory:')
    ruImport(db, [{ key: 'a', kind: 'phrase', pos: 1, en: 'a', ru: 'а', note: null, source: 't' }, { key: 'b', kind: 'phrase', pos: 2, en: 'b', ru: 'б', note: null, source: 't' }], 'plain', '2026-11-01T00:00:00Z')
    db.prepare("UPDATE ru_cards SET mem_first_at = '2026-11-10T12:00:00Z' WHERE id = 1").run()
    const ins = db.prepare('INSERT INTO ru_reviews (card_id, at, day, grade, surface, first, retry) VALUES (?, ?, ?, ?, ?, ?, ?)')
    ins.run(1, '2026-11-09T10:00:00Z', '2026-11-09', 'good', 'app', 0, 0)   // before the story: plain
    ins.run(1, '2026-11-11T10:00:00Z', '2026-11-11', 'good', 'app', 0, 0)   // story
    ins.run(1, '2026-11-12T10:00:00Z', '2026-11-12', 'again', 'app', 1, 0)  // first, story
    ins.run(1, '2026-11-12T11:00:00Z', '2026-11-12', 'good', 'app', 0, 1)   // retry: ignored
    ins.run(2, '2026-11-11T10:00:00Z', '2026-11-11', 'again', 'app', 1, 0)  // first, plain
    ins.run(1, '2026-11-11T12:00:00Z', '2026-11-11', 'again', 'bot', 0, 0)  // bot shows no story: not counted
    db.prepare("INSERT INTO ru_story_rejects (card_id, at, keyword, story, prompt) VALUES (1, '2026-11-11T00:00:00Z', 'k', 's', 'p')").run()
    expect(storyReport(db, '2026-11-01')).toEqual({ story: { n: 1, good: 1 }, plain: { n: 1, good: 1 }, firstStory: { n: 1, good: 0 }, firstPlain: { n: 1, good: 0 }, rejects: 1 })
  })
})
