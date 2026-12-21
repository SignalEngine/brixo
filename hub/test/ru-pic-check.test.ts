import { describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/db.js'
import { ruImport, ruShownPic, ruWordKey } from '../src/russian.js'
import { createPicChecker, createRuStories, letterCard, MEANING_PROMPT, RU_PIC_STYLE_LETTER, RU_PIC_STYLE_MEANING, type PicCheck } from '../src/russianStories.js'

const MEANING = 'Two adults meet in a street and one asks how the other is.'
const T0 = '2026-11-29T12:00:00.000Z'
/** One phrase card; the checker answers from `verdicts` in order ('error' = it could not run), then passes. */
function rig(verdicts: (boolean | 'error')[] = [], n = 1) {
  const db = openDb(':memory:'), dir = mkdtempSync(join(tmpdir(), 'ru-check-'))
  ruImport(db, Array.from({ length: n }, (_, i) => ({ key: 'k' + (i + 1), kind: 'phrase', pos: i + 1, en: 'en' + (i + 1), ru: 'ру' + (i + 1), note: null, source: 't' })), 'plain', T0)
  const s = { left: 40, drawRes: 'ok' as 'ok' | 'failed' | 'cap', now: Date.parse(T0) }
  const hour = () => { s.now += 3_600_000 }
  const draw = vi.fn(async (_p: string, out: string) => { if (s.drawRes !== 'ok') return s.drawRes; s.left--; writeFileSync(out, Buffer.from([0xff, 0xd8, 0xff, 0xe0])); return 'ok' as const })
  const check = vi.fn<PicCheck>(async () => { const v = verdicts.shift() ?? true; if (v === 'error') throw new Error('timeout'); return { pass: v, reason: v ? 'shows it' : 'no street' } })
  const write = vi.fn(async (i: Record<string, unknown>) => ({ keyword: 'kw', word: ruWordKey(String(i.russian)), story: 'A KW [jumps].', prompt: 'A small green frog jumps over a sleepy grey cat on a sofa.', meaning: MEANING }))
  const st = createRuStories({ db, write, draw, check, dir, left: () => s.left, now: () => new Date(s.now).toISOString() })
  const row = (id = 1) => db.prepare('SELECT mem_pic AS pic, mem_pic_ok AS ok, mem_pic_fails AS fails, mem_ver AS ver, mem_story AS story, mem_keyword AS keyword FROM ru_cards WHERE id = ?').get(id) as { pic: string | null; ok: number | null; fails: number | null; ver: number; story: string; keyword: string }
  return { db, dir, s, hour, draw, check, write, st, row }
}
const settle = () => new Promise((r) => setTimeout(r, 20))

describe('the picture check', () => {
  it('pass: marked checked and shown; the check sees the meaning and the file; one log line', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const r = rig(); await r.st.topUp()
    expect(r.row()).toMatchObject({ ok: 1, pic: '1-1.jpg' }); expect(ruShownPic(r.db, 1)).toBe('1-1.jpg')
    expect(r.draw).toHaveBeenCalledTimes(1)
    expect(r.check.mock.calls[0][0]).toMatchObject({ kind: 'phrase', asked: MEANING, mediaType: 'image/jpeg' })
    expect(log).toHaveBeenCalledWith('ru-pic-check k1 pass=true shows it'); log.mockRestore()
  })
  it('one fail: drawn once more under a new name, then shown', async () => {
    const r = rig([false, true]); await r.st.topUp()
    expect(r.draw).toHaveBeenCalledTimes(2); expect(r.s.left).toBe(38) // the redraw counts in the daily cap
    expect(r.row()).toMatchObject({ ok: 1, pic: '1-2.jpg' }); expect(existsSync(join(r.dir, '1-1.jpg'))).toBe(false) // the failed file is removed
  })
  it('a failed file that another card still uses is kept', async () => {
    const r = rig(['error', true, false], 2) // card 1 unjudged, card 2 passes, then card 1 fails
    r.draw.mockImplementationOnce(async (_p, out) => { writeFileSync(out, 'x'); return 'ok' })
    await r.st.topUp()
    r.db.prepare("UPDATE ru_cards SET mem_pic = '1-1.jpg', mem_meaning = 'another meaning', mem_pic_ok = 1 WHERE id = 2").run()
    r.hour(); await r.st.topUp()
    expect(r.row(1).pic).toBe('1-2.jpg'); expect(existsSync(join(r.dir, '1-1.jpg'))).toBe(true)
  })
  it('two fails: hidden for good, the file kept, never drawn or checked again', async () => {
    const r = rig([false, false]); await r.st.topUp(); await r.st.topUp()
    expect(r.draw).toHaveBeenCalledTimes(2); expect(r.check).toHaveBeenCalledTimes(2)
    expect(r.row()).toMatchObject({ ok: 0, pic: '1-2.jpg' }); expect(ruShownPic(r.db, 1)).toBeNull()
  })
  it('a check that cannot run leaves it unjudged, never passed; a top-up an hour later asks again without drawing', async () => {
    const r = rig(['error']); await r.st.topUp()
    expect(r.row()).toMatchObject({ ok: null, pic: '1-1.jpg' }); expect(ruShownPic(r.db, 1)).toBeNull()
    r.s.now += 3_599_000; await r.st.topUp(); expect(r.check).toHaveBeenCalledTimes(1)
    r.s.now += 1000; await r.st.topUp()
    expect(r.row().ok).toBe(1); expect(r.draw).toHaveBeenCalledTimes(1); expect(r.check).toHaveBeenCalledTimes(2)
  })
  it('while the check cannot run, each unjudged picture is tried at most once an hour and nothing more is drawn', async () => {
    const r = rig(Array(20).fill('error'), 3)
    for (let i = 0; i < 3; i++) await r.st.topUp()
    expect(r.draw).toHaveBeenCalledTimes(3); expect(r.check).toHaveBeenCalledTimes(3)
    r.hour(); await r.st.topUp(); await r.st.topUp()
    expect(r.draw).toHaveBeenCalledTimes(3); expect(r.check).toHaveBeenCalledTimes(6)
  })
  it('an error on the second check does not allow a third picture', async () => {
    const r = rig([false, 'error', false]); await r.st.topUp(); expect(r.row()).toMatchObject({ ok: null, fails: 1 })
    r.hour(); await r.st.topUp(); await r.st.topUp()
    expect(r.row().ok).toBe(0); expect(r.draw).toHaveBeenCalledTimes(2)
  })
  it('a redraw that hits the cap is drawn by a later top-up, and its fail is the final one', async () => {
    const r = rig([false, false])
    r.draw.mockImplementationOnce(async (_p, out) => { writeFileSync(out, 'x'); return 'ok' }).mockImplementationOnce(async () => 'cap')
    await r.st.topUp(); expect(r.row()).toMatchObject({ pic: null, fails: 1 })
    await r.st.topUp(); await r.st.topUp()
    expect(r.row().ok).toBe(0); expect(r.draw).toHaveBeenCalledTimes(3); expect(r.check).toHaveBeenCalledTimes(2)
  })
  it('a background redraw keeps the reserve; so does the redraw of a picture judged late', async () => {
    const r = rig([false]); r.s.left = 11; await r.st.topUp()
    expect(r.draw).toHaveBeenCalledTimes(1); expect(r.row()).toMatchObject({ pic: null, fails: 1 })
    const late = rig(['error', false]); await late.st.topUp(); late.s.left = 10; late.hour(); await late.st.topUp()
    expect(late.draw).toHaveBeenCalledTimes(1); expect(late.row()).toMatchObject({ pic: null, fails: 1 })
  })
  it('New picture: same meaning, story kept, nothing rejected, new name, old file gone, one more chance after a fail', async () => {
    const r = rig([false, false]); await r.st.topUp(); expect(r.row().ok).toBe(0)
    const before = r.row(), writes = r.write.mock.calls.length
    expect(r.st.repicture(1)).toBe('started'); expect(r.st.busy(1)).toBe('picture'); await settle()
    expect(r.row()).toMatchObject({ ok: 1, fails: null, story: before.story, keyword: before.keyword })
    expect(r.row().pic).not.toBe(before.pic); expect(existsSync(join(r.dir, before.pic!))).toBe(false)
    expect(r.draw.mock.calls.at(-1)![0]).toContain(MEANING); expect(r.write.mock.calls.length).toBe(writes)
    expect(r.db.prepare('SELECT COUNT(*) AS n FROM ru_story_rejects').get()).toEqual({ n: 0 })
  })
  it('New story (renew) records the reject, writes again and checks the new picture', async () => {
    const r = rig(); await r.st.topUp(); const writes = r.write.mock.calls.length
    expect(r.st.renew(1)).toBe('started'); await settle()
    expect(r.write.mock.calls.length).toBe(writes + 1); expect(r.db.prepare('SELECT COUNT(*) AS n FROM ru_story_rejects').get()).toEqual({ n: 1 })
    expect(r.row().ok).toBe(1)
  })
  it('New picture with nothing to draw from, or a hidden card, does nothing', () => {
    const r = rig()
    expect(r.st.repicture(1)).toBe('none'); expect(r.st.repicture(99)).toBe('none'); expect(r.draw).not.toHaveBeenCalled()
  })
})

describe('createPicChecker', () => {
  const run = (o: unknown, isError = false) => vi.fn(async () => JSON.stringify({ type: 'result', is_error: isError, structured_output: o }))
  const ask = (r: ReturnType<typeof run>) => createPicChecker(r)({ kind: 'letter', asked: 'a door', image: Buffer.from([1, 2, 3]), mediaType: 'image/jpeg' })
  it('passes only a picture that shows the meaning and has no text', async () => {
    expect((await ask(run({ shows_meaning: true, has_text: false, reason: 'ok' }))).pass).toBe(true)
    expect((await ask(run({ shows_meaning: true, has_text: true, reason: 'the word DOOR' }))).pass).toBe(false)
    expect((await ask(run({ shows_meaning: false, has_text: false, reason: 'a radio' }))).pass).toBe(false)
  })
  it('no verdict is an error, never a pass', async () => {
    for (const r of [run({ shows_meaning: true, has_text: false }, true), run({ shows_meaning: true }), run({ shows_meaning: 'true', has_text: false }), run(undefined)]) await expect(ask(r)).rejects.toThrow()
  })
  it('sends the picture as a block to haiku with no tools, over the subscription CLI arguments', async () => {
    const r = run({ shows_meaning: true, has_text: false, reason: 'ok' }); await ask(r)
    const [args, message] = r.mock.calls[0] as unknown as [string[], string]
    expect(args[args.indexOf('--model') + 1]).toBe('claude-haiku-5-5'); expect(args[args.indexOf('--tools') + 1]).toBe(''); expect(args[args.indexOf('--input-format') + 1]).toBe('stream-json')
    const content = JSON.parse(message).message.content
    expect(content[0].source).toEqual({ type: 'base64', media_type: 'image/jpeg', data: 'AQID' }); expect(JSON.parse(content[1].text)).toEqual({ kind: 'letter', asked: 'a door' })
  })
  it('the hand-sign ban is for phrase scenes: the letter style allows the thumbs up and pointing finger and says so', () => {
    expect(RU_PIC_STYLE_MEANING).toContain('and no hand signs.')
    expect(RU_PIC_STYLE_LETTER).not.toContain('and no hand signs.')
    expect(RU_PIC_STYLE_LETTER).toContain('The hand-sign ban is for phrase scenes only: when a letter scene asks for a thumbs up or a pointing finger, draw it, and no other hand sign.')
    expect(RU_PIC_STYLE_LETTER).toContain('could read as a salute')
    expect(letterCard('Е е', 'x · YE as in yeah · евро = euro')?.meaning).toContain('a thumbs up')
    expect(letterCard('Ю ю', 'you · YOU as in you · юмор = humour')?.meaning).toContain('a pointing finger')
  })
  it('the meaning writer asks for no hand gestures or raised arms', () => {
    expect(MEANING_PROMPT).toContain('No hand gestures of any kind (no wave, no thumbs up, no pointing) and no raised, outstretched or flung-open arms')
  })
})
