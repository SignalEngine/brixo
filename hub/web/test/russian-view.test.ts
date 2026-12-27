import { describe, it, expect, vi } from 'vitest'
// @ts-expect-error plain .mjs script, no types
import { run } from '../scripts/contrast.mjs'
import type { VNode } from 'preact'
import { RussianView } from '../src/cards/RussianCard'
import { LIFE_PAGES, TILE_IDS, tiles } from '../src/homeView'
import { askReminderRound, countCard, roundLine, progressMinutes, readRound, roundRunning, startReminderRound, takeReminderRound, writeRound, type Round, CHECK_FAILED, dailyNote, DIDNT, MIC_BLOCKED, dueText, hintFor, progressLine, renewOutcome, storyParts, stressParts } from '../src/russianView'
import type { RuCard, RuProgress, RuState } from '../src/types'
import { RUSSIAN, setPageLang } from '../src/learnView'

setPageLang(RUSSIAN) // these are the Russian learner's words; with no language known the page says Learn languages

type Node = VNode<any> | string | number | null | false | undefined | Node[]
// Expands function components (Body) so the walk sees the keys inside.
const expand = (v: Node): Node => {
  if (Array.isArray(v)) return v.map(expand)
  if (v && typeof v === 'object') {
    if (typeof v.type === 'function') return expand((v.type as (p: any) => Node)(v.props))
    return { ...v, props: { ...v.props, children: expand(v.props?.children) } } as VNode<any>
  }
  return v
}
function buttons(v: Node, out: VNode<any>[] = []): VNode<any>[] {
  if (Array.isArray(v)) v.forEach((c) => buttons(c, out))
  else if (v && typeof v === 'object') { if (v.type === 'button') out.push(v); buttons(v.props?.children, out) }
  return out
}
const text = (v: Node): string => (Array.isArray(v) ? v.map(text).join('') : typeof v === 'string' || typeof v === 'number' ? String(v) : v && typeof v === 'object' ? text(v.props?.children) : '')

const PROG: RuProgress = { due: 12, newLeft: 8, streak: 3, recall: 86, doneToday: 4 }
const card = (o: Partial<RuCard> = {}): RuCard => ({ id: 7, kind: 'phrase', en: 'How are you?', ru: 'Как дела́?', sounds: 'kak dyelA?', note: null, audio: true, mem: null, memBusy: null, ...o })
const st = (o: Partial<RuState> = {}): RuState => ({ deck: 300, gate: true, progress: PROG, credit: 'Words: OpenRussian (CC BY-SA 4.0).', next: { mode: 'test', card: card() }, practice: { count: 0, card: null, recent: false }, nudge: 'on', ...o })
const mk = (o: Partial<Parameters<typeof RussianView>[0]> = {}) => {
  const h = { onRetry: vi.fn(), onShow: vi.fn(), onPlay: vi.fn(), onNext: vi.fn(), onGrade: vi.fn(), onHide: vi.fn(), onNewStory: vi.fn(), onNewPicture: vi.fn() }
  const tree = expand(RussianView({ state: st(), error: false, shown: false, busy: false, failed: false, storyFailed: false, seen: null, seenFailed: false, ...h, ...o }) as VNode<any>)
  return { h, tree, bs: buttons(tree), labels: buttons(tree).map((b) => text(b.props.children)), t: text(tree) }
}

describe('RussianView states', () => {
  it('loading, error, empty', () => {
    expect(mk({ state: null }).t).toContain('Loading your cards...')
    const e = mk({ state: null, error: true })
    expect(e.t).toContain("Couldn't load your cards. Try again."); expect(e.labels).toEqual(['Try again'])
    const empty = mk({ state: st({ deck: 0, next: null }) })
    expect(empty.t).toContain('No Russian cards yet. A Russian speaker is checking the voice first. You get a Hub message when cards are ready.'); expect(empty.labels).toEqual([])
  })
  it('a new card: tag, sound, Play and Next', () => {
    const v = mk({ state: st({ next: { mode: 'intro', card: card({ note: 'a note' }) } }) })
    expect(v.t).toContain('New'); expect(v.t).toContain('Sounds likekak dyelA?'); expect(v.t).toContain('a note')
    expect(v.t).toContain('Listen, say it out loud, then tap Next.')
    expect(v.labels).toEqual(['Play', 'Make a story', 'Next', 'Too hard'])
  })
  it('a letter card: the letter is the hero, the anchor line, then the example word', () => {
    const L = card({ kind: 'letter', en: 'В в', ru: 'во́дка', sounds: 'vOdka', note: 'looks like B, but says v · V as in vodka · водка = vodka' })
    const v = mk({ state: st({ next: { mode: 'intro', card: L } }) })
    expect(v.t).toContain('New letter'); expect(v.t).toContain('V as in vodka'); expect(v.t).toContain('Example: во́дка (vodka)'); expect(v.t).toContain('Say the sound, then tap Next.')
    expect(v.t).toContain('Looks like B, but says v')
    for (const gone of ['looks like B', 'sounds like', 'Example word', 'Listen to the example']) expect(v.t.split('About this drill')[0]).not.toContain(gone)
    expect(v.t.indexOf('В в')).toBeLessThan(v.t.indexOf('V as in vodka')); expect(v.t.indexOf('V as in vodka')).toBeLessThan(v.t.indexOf('во́дка')); expect(v.labels).toEqual(['Play', 'Next', 'Too hard'])
    const a = mk({ state: st({ next: { mode: 'test', card: L } }), shown: true })
    expect(a.t).toContain('V as in vodka'); expect(a.t).toContain('Example: во́дка (vodka)'); expect(a.t).not.toContain('Say the sound'); expect(a.labels).toEqual(['Play again', 'Missed', 'Got it', 'Too hard'])
  })
  it('prompt then answer', () => {
    const p = mk(); expect(p.labels).toEqual(['Show answer', 'Too hard']); expect(p.t).toContain('Say it in Russian, out loud.')
    const a = mk({ shown: true })
    expect(a.labels).toEqual(['Play again', 'Make a story', 'Missed', 'Got it', 'Too hard'])
    expect(a.t).not.toContain('Counted as missed') // self-grade screen: he picks Missed or Got it, no drill follows
    expect(hintFor('letter')).toBe('What sound? Think of its word, then tap Show answer.')
  })
  it('Play is absent without a clip, and says why', () => {
    const v = mk({ shown: true, state: st({ next: { mode: 'test', card: card({ audio: false }) } }) })
    expect(v.labels).toEqual(['Make a story', 'Missed', 'Got it', 'Too hard'])
    expect(v.t).toContain('No audio for this card yet. It is still being made, try again in a few minutes.')
  })
  it('busy disables every key; failed shows the notice', () => {
    const v = mk({ shown: true, busy: true, failed: true })
    expect(v.bs.every((b) => b.props.disabled)).toBe(true)
    expect(v.t).toContain("That didn't save. Tap again.")
  })
  it('done: with and without cards done today', () => {
    expect(mk({ state: st({ next: null }) }).t).toContain('Done for today.4 cards today. More tomorrow.')
    expect(mk({ state: st({ next: null, progress: { ...PROG, doneToday: 0 } }) }).t).toContain('New cards come tomorrow.')
    expect(mk({ state: st({ next: null }) }).t).toContain('The accent mark (´) shows the vowel to stress.')
  })
  it('seen list, credit and the two help lines', () => {
    const v = mk({ seen: [{ id: 3, en: 'Hi', ru: 'Приве́т', good: 2, total: 3, dueAt: '2026-11-25T10:00:00Z', laterUntil: null }] })
    expect(v.t).toContain("Cards you've seen (1)"); expect(v.t).toContain('2 of 3'); expect(v.labels).toContain('Hide')
    expect(v.t).toContain('Words: OpenRussian'); expect(v.t).toContain('The accent mark (´) shows the vowel to stress.'); expect(v.t).toContain('Your watch buzzes at 10:30, 14:30 and 19:30 only when a card is due.')
    expect(mk({ seen: [] }).t).not.toContain("Cards you've seen")
    expect(mk({ seenFailed: true }).t).toContain("Couldn't load the list.")
  })
  it('the handlers get the card id', () => {
    const intro = mk({ state: st({ next: { mode: 'intro', card: card() } }) })
    intro.bs.find((b) => text(b.props.children) === 'Next')!.props.onClick(); expect(intro.h.onNext).toHaveBeenCalledWith(7)
    intro.bs.find((b) => text(b.props.children) === 'Play')!.props.onClick(); expect(intro.h.onPlay).toHaveBeenCalledWith(7)
    const a = mk({ shown: true, seen: [{ id: 3, en: 'Hi', ru: 'Привет', good: 1, total: 1, dueAt: null, laterUntil: null }] })
    a.bs.find((b) => text(b.props.children) === 'Got it')!.props.onClick(); expect(a.h.onGrade).toHaveBeenCalledWith(7, 'good')
    a.bs.find((b) => text(b.props.children) === 'Missed')!.props.onClick(); expect(a.h.onGrade).toHaveBeenCalledWith(7, 'again')
    a.bs.find((b) => text(b.props.children) === 'Hide')!.props.onClick(); expect(a.h.onHide).toHaveBeenCalledWith(3)
  })
})

describe('russianView helpers', () => {
  it('progressLine', () => {
    expect(progressLine({ ...PROG, newLeft: 3 })).toBe('12 to review · 3 new · about 10 min · 3 days in a row · 86% right (30 days)')
    expect(progressLine({ ...PROG, streak: 1, recall: null, due: 0, newLeft: 0 })).toBe('1 day in a row')
    expect(progressLine({ ...PROG, streak: 0, recall: null, due: 0, newLeft: 3 })).toBe('3 new · about 2 min') // first day: no zeros, no dash
    expect(progressLine({ ...PROG, streak: 0, recall: null, due: 0, newLeft: 0 })).toBe('Nothing left today')
  })
  it('dueText', () => {
    const now = Date.parse('2026-11-22T12:00:00Z')
    expect(dueText('2026-11-22T20:00:00Z', now)).toBe('due today'); expect(dueText('2026-11-21T09:00:00Z', now)).toBe('due today')
    expect(dueText('2026-11-23T09:00:00Z', now)).toBe('due tomorrow'); expect(dueText('2026-11-27T09:00:00Z', now)).toBe('due in 5 days')
  })
})

describe('Russian tile', () => {
  const today: any = { tasks: [], dailies: [], reminders: [], logs: [], water: null, streak: { days: 0 }, lanes: { client: 0, own: 0 }, targets: { client: 0, own: 0 } }
  const tile = (russian: any) => { const t = tiles(today, 'life', { now: 0, russian }).find((k) => k.id === 'russian')!; return [t.label, t.big, t.small] }
  it('sits between mail and read, with its own page', () => {
    const i = TILE_IDS.life.indexOf('russian' as any)
    expect(TILE_IDS.life[i - 1]).toBe('mail'); expect(TILE_IDS.life[i + 1]).toBe('read'); expect(LIFE_PAGES.russian).toEqual(['russian'])
  })
  it('data, empty deck, failed and absent', () => {
    expect(tile({ due: 4, newLeft: 8, deck: 300 })).toEqual(['Russian', '12', 'due today'])
    expect(tile({ due: 0, newLeft: 0, deck: 300 })).toEqual(['Russian', '0', 'done for today'])
    expect(tile({ due: 0, newLeft: 0, deck: 0 })).toEqual(['Russian', '–', 'not ready yet'])
    expect(tile(null)).toEqual(['Russian', '–', "can't check"])
    expect(tile(undefined)).toEqual(['Russian', '–', 'checking'])
  })
})

const MEM = { keyword: 'cack della', story: 'A CACK DELLA asks how are you at the door.', pic: '/api/russian/pic/7-1.jpg', capped: false, canRepicture: true }
function imgs(v: Node, out: VNode<any>[] = []): VNode<any>[] {
  if (Array.isArray(v)) v.forEach((c) => imgs(c, out))
  else if (v && typeof v === 'object') { if (v.type === 'img') out.push(v); imgs(v.props?.children, out) }
  return out
}
const find1 = (v: Node, type: string, out: VNode<any>[] = []): VNode<any>[] => {
  if (Array.isArray(v)) v.forEach((c) => find1(c, type, out))
  else if (v && typeof v === 'object') { if (v.type === type) out.push(v); find1(v.props?.children, type, out) }
  return out
}
/** The story paragraph is on the card only inside a closed "Show story". */
const storyHidden = (tree: Node, shownText: string) => {
  const d = find1(tree, 'details').filter((x) => x.props.class === 'ru-more'); expect(d).toHaveLength(1); expect(d[0].props.open).toBeUndefined()
  expect(text(find1(d, 'summary'))).toBe('Show story')
  expect(find1(tree, 'p').filter((x) => x.props.class === 'ru-story')).toHaveLength(find1(d, 'p').filter((x) => x.props.class === 'ru-story').length)
  expect(text(d)).toContain(shownText)
  return d[0]
}
const intro = (o: Partial<RuCard>, p: Partial<Parameters<typeof RussianView>[0]> = {}) => mk({ state: st({ next: { mode: 'intro', card: card(o) } }), ...p })

describe('stories', () => {
  it('intro with a story: picture, then the keyword line; the story sits closed behind Show story', () => {
    const v = intro({ mem: MEM })
    expect(v.labels).toEqual(['Play', 'New picture', 'Next', 'Too hard'])
    const kids = [...find1(v.tree, 'img'), ...find1(v.tree, 'p').filter((x) => String(x.props.class).includes('ru-keyword'))]
    expect(kids).toHaveLength(2); expect(text(kids[1])).toBe('Memory word: cack della')
    expect(v.t.indexOf('Memory word: cack della')).toBeLessThan(v.t.indexOf('Show story'))
    expect(storyHidden(v.tree, 'asks how are you').key).toBe(7) // a new card gets a new, closed one
    const im = imgs(v.tree); expect(im).toHaveLength(1); expect(im[0].props.src).toBe(MEM.pic); expect(im[0].props.alt).toBe('')
    const i = (s: string) => v.t.indexOf(s)
    expect(i('Sounds like')).toBeGreaterThan(-1)
    expect(i('Sounds like')).toBeLessThan(i('Picture this scene. The orange word sounds like the Russian. The teal words are the meaning.'))
    expect(i('Picture this scene.')).toBeLessThan(i(MEM.story))
  })
  it('the test front shows the picture as a cue, but not the story or the memory word', () => {
    const v = mk({ state: st({ next: { mode: 'test', card: card({ mem: MEM }) } }), shown: false })
    expect(imgs(v.tree)).toHaveLength(1); expect(imgs(v.tree)[0].props.class).toBe('ru-pic ru-cue')
    expect(v.t).not.toContain('CACK'); expect(v.t).not.toContain('Memory word:')
    expect(mk({ state: st({ next: { mode: 'test', card: card({ mem: MEM }) } }) }).labels).toEqual(['Show answer', 'Too hard'])
    const none = mk({ state: st({ next: { mode: 'test', card: card({ mem: { ...MEM, pic: null } }) } }) }) // no picture yet: no waiting line on the front either
    expect(imgs(none.tree)).toHaveLength(0); expect(none.t).not.toContain('Picture coming')
  })
  it('the answer with a story shows the picture, the keyword line and New picture; the story is closed', () => {
    const v = mk({ state: st({ next: { mode: 'test', card: card({ mem: MEM }) } }), shown: true })
    expect(v.labels).toEqual(['Play again', 'New picture', 'Missed', 'Got it', 'Too hard']); expect(imgs(v.tree)).toHaveLength(1)
    expect(v.t).toContain('Memory word: cack della'); storyHidden(v.tree, 'asks how are you')
  })
  it('waiting copy for the picture and the story, and the no-picture lines', () => {
    expect(intro({ mem: { ...MEM, pic: null } }).t).toContain('Picture coming soon.')
    expect(intro({ mem: { ...MEM, pic: null, capped: true } }).t).toContain("No picture yet. Today's pictures are used up. It comes tomorrow.")
    const d = intro({ mem: { ...MEM, pic: null }, memBusy: 'picture' }); expect(d.t).toContain('Drawing the picture (about 1 minute)...'); expect(imgs(d.tree)).toHaveLength(0)
    const w = intro({ mem: MEM, memBusy: 'story' }); expect(w.t).toContain('Writing a new story (about 30 seconds)...'); expect(w.labels).not.toContain('New picture')
  })
  it('a card with no story offers Make a story and says nothing else', () => {
    const v = intro({}); expect(v.labels).toEqual(['Play', 'Make a story', 'Next', 'Too hard']); expect(imgs(v.tree)).toHaveLength(0); expect(v.t).not.toContain('Picture this scene')
    const w = intro({ memBusy: 'story' }); expect(w.t).toContain('Writing a new story (about 30 seconds)...'); expect(w.labels).toEqual(['Play', 'Next', 'Too hard'])
  })
  it('a letter intro shows no story text, even if one is stored', () => {
    const L = card({ kind: 'letter', en: 'В в', ru: 'во́дка', sounds: 'vOdka', note: 'looks like B, but says v · V as in vodka · водка = vodka', mem: MEM })
    const v = mk({ state: st({ next: { mode: 'intro', card: L } }) })
    expect(v.t).not.toContain(MEM.story); expect(v.t).toContain('V as in vodka'); expect(v.labels).toEqual(['Play', 'Next', 'Too hard'])
  })
  it('a card with no memory at all says nothing about a picture', () => {
    expect(intro({}).t).not.toContain('Picture coming')
    expect(mk({ state: st({ next: { mode: 'test', card: card() } }) }).t).not.toContain('Picture coming')
  })
  it('a letter shows its shape picture when new, on the answer, and as the test-front cue', () => {
    const L = card({ kind: 'letter', en: 'Ж ж', ru: 'жук', sounds: 'zhuk', note: 's in pleasure · жук = beetle', mem: MEM })
    const fresh = mk({ state: st({ next: { mode: 'intro', card: L } }) })
    expect(imgs(fresh.tree)).toHaveLength(1); expect(fresh.t).not.toContain(MEM.story)
    expect(fresh.t).not.toContain('Memory word:'); expect(find1(fresh.tree, 'details').filter((x) => x.props.class === 'ru-more')).toHaveLength(0) // the anchor line is a letter's hint
    const ans = mk({ state: st({ next: { mode: 'test', card: L } }), shown: true })
    expect(imgs(ans.tree)).toHaveLength(1); expect(ans.t).not.toContain(MEM.story)
    expect(imgs(mk({ state: st({ next: { mode: 'test', card: L } }) }).tree)).toHaveLength(1)
    expect(mk({ state: st({ next: { mode: 'intro', card: { ...L, mem: null } } }) }).t).not.toContain('Picture coming')
    expect(mk({ state: st({ next: { mode: 'intro', card: { ...L, mem: { ...MEM, pic: null } } } }) }).t).toContain('Picture coming soon.')
  })
  it('a false-friend letter shows its look-alike line under the anchor line, when new and on the answer, not on the test front', () => {
    const R = card({ kind: 'letter', en: 'Р р', ru: 'ра́дио', sounds: 'rAdio', note: 'looks like P, but says a rolled r · R as in radio · радио = radio', mem: MEM })
    const front = mk({ state: st({ next: { mode: 'test', card: R } }) })
    expect(front.t).not.toContain('Looks like P'); expect(front.t).not.toContain('R as in radio')
    for (const v of [mk({ state: st({ next: { mode: 'intro', card: R } }) }), mk({ state: st({ next: { mode: 'test', card: R } }), shown: true })]) {
      const lines = find1(v.tree, 'p'), i = lines.findIndex((x) => text(x) === 'R as in radio')
      expect(i).toBeGreaterThan(-1); expect(text(lines[i + 1])).toBe('Looks like P, but says a rolled r'); expect(lines[i + 1].props.class).toBe('muted ru-help')
    }
    const plain = card({ kind: 'letter', en: 'Ж ж', ru: 'жанр', note: 's in pleasure · ZH as the s in pleasure · жанр = genre', mem: MEM })
    expect(mk({ state: st({ next: { mode: 'intro', card: plain } }) }).t).not.toContain('S in pleasure')
  })
  it('tapping New picture calls the handler; a failure shows the retry line', () => {
    const v = intro({ mem: MEM }); v.bs.find((b) => text(b.props.children) === 'New picture')!.props.onClick(); expect(v.h.onNewPicture).toHaveBeenCalledWith(7); expect(v.h.onNewStory).not.toHaveBeenCalled()
    expect(intro({ mem: MEM }, { storyFailed: true }).t).toContain("Couldn't make a story. Tap the button to try again.")
  })
  it('Make a story still renews', () => {
    const v = intro({}); v.bs.find((b) => text(b.props.children) === 'Make a story')!.props.onClick(); expect(v.h.onNewStory).toHaveBeenCalledWith(7); expect(v.h.onNewPicture).not.toHaveBeenCalled()
  })
  it('a drawn, unchecked picture says it is being checked and offers no re-roll', () => {
    const v = intro({ mem: { ...MEM, pic: null, picState: 'checking' } })
    expect(v.t).toContain('Checking the picture...'); expect(v.t).not.toContain('Picture coming'); expect(v.labels).toEqual(['Play', 'Next', 'Too hard']); expect(imgs(v.tree)).toHaveLength(0)
  })
  it('a picture that failed the check twice shows no picture line; New picture stays', () => {
    const v = intro({ mem: { ...MEM, pic: null, picState: 'failed', capped: true } })
    for (const gone of ['Picture coming', 'Checking the picture', 'No picture yet']) expect(v.t).not.toContain(gone)
    expect(v.labels).toEqual(['Play', 'New picture', 'Next', 'Too hard'])
  })
  it('a card with nothing to draw from offers no New picture', () => {
    expect(intro({ mem: { ...MEM, canRepicture: false } }).labels).toEqual(['Play', 'Next', 'Too hard'])
  })
  it('busy disables every key on the answer view with a story', () => {
    const v = mk({ state: st({ next: { mode: 'test', card: card({ mem: MEM }) } }), shown: true, busy: true })
    expect(v.bs.every((b) => b.props.disabled)).toBe(true)
  })
})

describe('story helpers', () => {
  it('storyParts: only the caps run is caps; a lone A is not', () => {
    const p = storyParts(MEM.story)
    expect(p.map((x) => x.text)).toEqual(['A ', 'CACK DELLA', ' asks how are you at the door.'])
    expect(p.filter((x) => x.caps).map((x) => x.text)).toEqual(['CACK DELLA'])
    expect(storyParts('A VODKA bottle that pours out plain water.').filter((x) => x.caps).map((x) => x.text)).toEqual(['VODKA'])
  })
  it('storyParts: a start-of-word chunk marks only its CAPS part; I and I\'m stay plain', () => {
    expect(storyParts("At the SPA, I SEE a BArman, I'm sure, and say [thank you].").filter((x) => x.caps).map((x) => x.text)).toEqual(['SPA', 'SEE', 'BA'])
  })
  it('storyParts: the [meaning] shows in CAPS as its own run, apart from the keyword', () => {
    const p = storyParts('A man at the HORROR SHOW SPA tells the nurse [I\'m fine, thanks].')
    expect(p.filter((x) => x.caps).map((x) => x.text)).toEqual(['HORROR SHOW SPA'])
    expect(p.filter((x) => x.meaning).map((x) => x.text)).toEqual(["I'M FINE, THANKS"])
    expect(p.map((x) => x.text).join('')).not.toContain('[')
  })
  it('stressParts', () => {
    expect(stressParts('Как дела́?').map((x) => x.text)).toEqual(['Как дел', 'а́', '?'])
    expect(stressParts('Как дела́?').map((x) => x.stress)).toEqual([false, true, false])
    expect(stressParts('ёж').find((x) => x.stress)?.text).toBe('ё')
    expect(stressParts('дом').some((x) => x.stress)).toBe(false)
  })
  it('renewOutcome', () => {
    expect(renewOutcome('a', { mem: { story: 'b' }, memBusy: null })).toBe('done')
    expect(renewOutcome('a', { mem: { story: 'a' }, memBusy: 'story' })).toBe('wait')
    expect(renewOutcome('a', { mem: { story: 'a' }, memBusy: null })).toBe('failed')
    expect(renewOutcome(null, { mem: null, memBusy: null })).toBe('failed')
  })
})

describe('sticker book css', () => {
  const read = async (f: string): Promise<string> => { const mod = 'node:fs'; return (await import(/* @vite-ignore */ mod)).readFileSync(new URL('../src/' + f, import.meta.url), 'utf8') }
  const rule = (css: string, sel: string) => css.match(new RegExp('\\n' + sel.replace(/\./g, '\\.') + '\\s*\\{([^}]*)\\}'))?.[1] ?? ''
  it('story text is 20px / 1.6', async () => { const r = rule(await read('app.css'), '.ru-story'); expect(r).toContain('font-size: 1.25rem'); expect(r).toContain('line-height: 1.6') })
  it('the main key strip sits in the page flow, never pinned over the phrase', async () => { const r = rule(await read('app.css'), '.ru-act'); expect(r).not.toContain('sticky'); expect(r).not.toMatch(/position:\s*(fixed|absolute)/) })
  const lum = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
  it('contrast is at least 4.5 in light and dark', async () => {
    const css = await read('tokens.css')
    // the ru-* tokens now point at the palette; the pairs they resolve to are measured in scripts/contrast.mjs
    for (const [n, v] of [['ru-page', 'slab'], ['ru-ink', 'ink'], ['ru-muted', 'dim'], ['ru-accent', 'warn'], ['ru-go', 'accent'], ['ru-go-ink', 'on-accent']]) expect(css, n).toContain(`--${n}: var(--${v})`)
    const rows = run() as { body: string; name: string; ratio: number }[]
    for (const body of ['black', 'white']) for (const name of ['ink on slab', 'dim on slab', 'ru-accent (warn) on slab', 'ru-go ink on accent']) expect(rows.find((r) => r.body === body && r.name === name)!.ratio, `${body} ${name}`).toBeGreaterThanOrEqual(4.5)
  })
})

describe('RussianView say-it drill', () => {
  const W = (text: string, state: 'ok' | 'close' | 'miss', sounds = 's') => ({ text, state, sounds })
  const dr = (o: Partial<import('../src/russianView').DrillUi> = {}): import('../src/russianView').DrillUi => ({
    on: true, note: null, mic: 'idle', left: 6, msg: null, words: null, stage: 'start', step: null, dots: 0, resets: 0, grade: null, flipped: false, count: 3, limit: 10,
    onMic: vi.fn(), onSlow: vi.fn(), onFlip: vi.fn(), onMove: vi.fn(), onEnough: vi.fn(), onNext: vi.fn(), ...o,
  })
  type Dr = Partial<import('../src/russianView').DrillUi>
  const byClass = (n: Node, c: string, out: VNode<any>[] = []): VNode<any>[] => {
    if (Array.isArray(n)) n.forEach((x) => byClass(x, c, out))
    else if (n && typeof n === 'object') { if (String(n.props?.class ?? '').split(' ').includes(c)) out.push(n); byClass(n.props?.children, c, out) }
    return out
  }
  const verdict = (v: ReturnType<typeof mk>) => byClass(v.tree, 'ru-verdict').map((x) => text(x))
  const primary = (v: ReturnType<typeof mk>) => v.bs.filter((b) => /\bgo\b/.test(b.props.class ?? '')).map((b) => text(b.props.children))
  const ok2 = [W('Как', 'ok', 'kak'), W('дела́', 'ok', 'delA')]
  const miss2 = [W('Как', 'ok', 'kak'), W('дела́', 'miss', 'delA')]
  const step = (misses = 0, passed = false, n = 1, state: 'miss' | null = null) => ({ n, of: 2, words: [{ text: 'дела́', sounds: 'delA', state }], misses, passed })
  const row = (o: Dr = {}) => mk({ drill: dr({ words: ok2, stage: 'row', grade: 'good', ...o }) })

  it('front: one mic key, Show answer as a link, the count under it; privacy line in the footer', () => {
    const v = mk({ drill: dr() })
    expect(v.labels).toEqual(['Say it in Russian', 'Show answer', 'Too hard']); expect(primary(v)).toEqual(['Say it in Russian'])
    expect(v.bs[1].props.class).toBe('ru-new')
    expect(v.t).toContain('Mic drill: 3 of 10 today'); expect(verdict(v)).toEqual([])
    expect(v.t).not.toContain('today. The mic only checks') // after the first mic use the line lives only in About
    expect(mk({ drill: dr({ count: 0 }) }).t).toContain('Mic drill: 0 of 10 today. The mic only checks what you say. Nothing is kept.')
    const i = (s: string) => v.t.indexOf(s)
    expect(i('The accent mark (´) shows the vowel to stress.')).toBeLessThan(i('The mic only checks what you say. Nothing is kept.'))
    expect(i('The mic only checks')).toBeLessThan(i('Your watch buzzes'))
    expect(v.t).not.toContain('You can stop any time.')
  })
  it('recording: the key carries Stop and the countdown, also read out; checking disables it', () => {
    const rec = mk({ drill: dr({ mic: 'rec', left: 4 }) })
    expect(primary(rec)).toEqual(['Stop · 4 s']); expect(rec.t).not.toContain('Recording…')
    expect(byClass(rec.tree, 'sr').map((x) => [x.props['aria-live'], text(x)])).toContainEqual(['polite', 'Stop · 4 s'])
    expect(mk({ drill: dr({ mic: 'checking' }) }).bs.find((b) => text(b.props.children) === 'Checking…')!.props.disabled).toBe(true)
  })
  it('first right answer: verdict, one mic key, Next card as a link, rule line once, no sounds-like on right words', () => {
    const v = row()
    expect(verdict(v)).toEqual(['✓ Right! Now 5 in a row.']); expect(primary(v)).toEqual(['Say it again'])
    expect(v.labels).toEqual(expect.arrayContaining(['Play slowly', 'Next card']))
    expect(byClass(v.tree, 'ru-ws')).toEqual([])
    expect(v.t).not.toContain('A miss starts the count again.') // Robin 11-26: one verdict, no extra help lines
    expect(v.t).toContain('0 of 5 in a row'); expect(v.t).not.toContain('Add a gesture as you say it.')
    expect(v.t.indexOf('How are you?')).toBeLessThan(v.t.indexOf('✓ Right!'))
    expect(v.t).toContain('Counts as Got it. It comes back later.')
  })
  it('a one-word miss: the verdict names the word, It heard me wrong flips, only the miss gets sounds-like', () => {
    const onFlip = vi.fn()
    const v = mk({ drill: dr({ words: [W('дом', 'miss', 'dom')], stage: 'row', grade: 'again', onFlip }) })
    expect(verdict(v)).toEqual(['No dot. Say “дом” again.']); expect(primary(v)).toEqual(['Say it again'])
    expect(byClass(v.tree, 'ru-ws').map((x) => text(x))).toEqual(['dom'])
    v.bs.find((b) => text(b.props.children) === 'It heard me wrong')!.props.onClick(); expect(onFlip).toHaveBeenCalled()
  })
  it('amber words get a Nearly line, no sounds-like', () => {
    const v = row({ words: [W('Как', 'close', 'kak'), W('дела́', 'ok', 'delA')] })
    expect(v.t).toContain('Nearly: Как'); expect(byClass(v.tree, 'ru-ws')).toEqual([]); expect(row().t).not.toContain('Nearly:')
  })
  it('build stage: first verdict, later parts, passed, Move on after 2 misses, one list of words', () => {
    const b = (s: ReturnType<typeof step>) => mk({ drill: dr({ words: miss2, stage: 'build', grade: 'again', step: s }) })
    expect(verdict(b(step()))).toEqual(['Say “дела́” again. Start with just: дела́']); expect(primary(b(step()))).toEqual(['Say this part'])
    expect(verdict(b(step(1, false, 1, 'miss')))).toEqual(['Now say just: дела́']); expect(verdict(b(step(0, false, 2)))).toEqual(['Now say just: дела́'])
    expect(verdict(b(step(0, true)))).toEqual(['✓ Good'])
    expect(b(step(1)).labels).not.toContain('Move on'); expect(b(step(2)).labels).toContain('Move on'); expect(b(step(2, true)).labels).not.toContain('Move on')
    expect(byClass(b(step()).tree, 'ru-words')).toHaveLength(1); expect(byClass(b(step()).tree, 'ru-dots')).toEqual([])
    // the latest part check wins over the first whole-phrase mark
    const fixed = mk({ drill: dr({ words: miss2, stage: 'build', step: { ...step(0, true), words: [{ text: 'дела́', sounds: 'delA', state: 'ok' }] } }) })
    expect(byClass(fixed.tree, 'ru-w-miss')).toEqual([])
  })
  it('row: 2 dots, a reset, Good enough after 3 resets, 5 done makes Next card primary', () => {
    const v = row({ dots: 2 })
    expect(verdict(v)).toEqual(['✓ Right! Say it again']); expect(v.t).toContain('2 of 5 in a row')
    expect(byClass(v.tree, 'ru-dots')[0].props.children.filter((s: VNode<any>) => s.props.class === 'on')).toHaveLength(2)
    expect(v.labels).not.toContain('Good enough')
    const reset = row({ words: miss2, resets: 3 })
    expect(verdict(reset)).toEqual(['No dot. Say the whole phrase again. Fix the red word.']); expect(reset.labels).toContain('Good enough')
    const onNext = vi.fn(), onMic = vi.fn(), done = row({ dots: 5, onNext, onMic })
    expect(verdict(done)).toEqual(['✓ 5 in a row. Done.']); expect(primary(done)).toEqual(['Next card'])
    expect(done.t).not.toContain('A miss starts the count again.')
    done.bs.find((b) => text(b.props.children) === 'Next card')!.props.onClick(); expect(onNext).toHaveBeenCalled()
    done.bs.find((b) => text(b.props.children) === 'Say it again')!.props.onClick(); expect(onMic).toHaveBeenCalled()
    expect(primary(row({ dots: 5, mic: 'rec', left: 3 }))).toEqual(['Stop · 3 s'])
  })
  it('practice right: only the verdict and Next card until he says it again; no grade line', () => {
    const pr = { n: 2, of: 5 }, v = row({ practice: pr })
    expect(verdict(v)).toEqual(['✓ Right!']); expect(primary(v)).toEqual(['Next card']); expect(v.labels).toContain('Say it again')
    expect(byClass(v.tree, 'ru-dots')).toEqual([])
    for (const s of ['in a row.', 'A miss starts', 'Add a gesture', 'Practice only', 'Counts as']) expect(v.t.split('Cards')[0]).not.toContain(s)
    const again = row({ practice: pr, mic: 'rec' })
    expect(byClass(again.tree, 'ru-dots')).toHaveLength(1); expect(primary(again)).toEqual(['Stop · 6 s'])
    expect(primary(row({ practice: pr, msg: DIDNT }))).toEqual(['Say it again'])
    expect(primary(mk({ drill: dr({ practice: pr, words: miss2, stage: 'build', grade: 'again', step: step() }) }))).toEqual(['Say this part'])
  })
  it('It heard me wrong: the counted-as-right state comes from flipped only', () => {
    const flipped = (o: Dr = {}) => row({ words: miss2, resets: 1, grade: 'good', flipped: true, ...o })
    for (const v of [flipped(), flipped({ resets: 0, stage: 'build', step: step(2) })]) {
      expect(verdict(v)).toEqual(['✓ Counted as right.']); expect(primary(v)).toEqual(['Next card'])
      expect(v.labels).toContain('Say it again'); expect(v.labels).not.toContain('It heard me wrong'); expect(v.labels).not.toContain('Move on')
      expect(v.t).toContain('OK, counted as Got it.'); expect(byClass(v.tree, 'ru-w-miss')).toEqual([]); expect(byClass(v.tree, 'ru-ws')).toEqual([])
    }
    // a real miss after a right answer has the same grade and words, and is not flipped
    const real = flipped({ flipped: false })
    expect(verdict(real)).toEqual(['No dot. Say the whole phrase again. Fix the red word.']); expect(real.t).not.toContain('OK, counted'); expect(byClass(real.tree, 'ru-w-miss')).toHaveLength(1)
  })
  it('practice: the whole phrase right after the build parts looks like a practice right answer', () => {
    const v = row({ practice: { n: 2, of: 5 }, grade: 'again', dots: 1 })
    expect(verdict(v)).toEqual(['✓ Right!']); expect(primary(v)).toEqual(['Next card']); expect(v.labels).toContain('Say it again'); expect(byClass(v.tree, 'ru-dots')).toEqual([])
    // not after build parts: a second right answer, or a normal card
    for (const o of [{ practice: { n: 2, of: 5 }, grade: 'good' as const, dots: 1 }, { grade: 'again' as const, dots: 1 }]) expect(verdict(row(o))).toEqual(['✓ Right! Say it again'])
  })
  it('practice: a passing whole phrase makes Next card the main key on every path, a miss keeps the mic', () => {
    const practice = { n: 2, of: 5 }, one = [W('дом', 'ok')]
    for (const o of [{ words: one, grade: 'again' as const, dots: 1 }, { resets: 1, dots: 1, grade: 'again' as const }, { grade: 'good' as const, dots: 1 }, { grade: 'good' as const, dots: 3, resets: 2 }]) {
      const v = row({ practice, ...o })
      expect(primary(v)).toEqual(['Next card']); expect(v.labels).toContain('Say it again')
    }
    for (const o of [{ words: miss2, resets: 1 }, { words: [W('дом', 'miss')], grade: 'again' as const }, { words: miss2, grade: 'again' as const }]) expect(primary(row({ practice, ...o }))).not.toContain('Next card')
    expect(primary(row({ practice, dots: 1, msg: DIDNT }))).toEqual(['Say it again'])
    expect(primary(row({ dots: 1 }))).toEqual(['Say it again'])
  })
  it('no speech and a failed check take the verdict line with one mic key', () => {
    for (const msg of [DIDNT, CHECK_FAILED]) {
      const front = mk({ drill: dr({ msg }) })
      expect(verdict(front)).toEqual([msg]); expect(primary(front)).toEqual(['Say it again'])
      const res = row({ msg })
      expect(verdict(res)).toEqual([msg]); expect(primary(res)).toEqual(['Say it again'])
    }
    expect(DIDNT).toBe("Didn't catch that. Hold the phone closer and try again."); expect(CHECK_FAILED).toBe("Couldn't check that. Try again.")
  })
  it('mic blocked and the daily limit: verdict line over the plain card', () => {
    for (const note of [MIC_BLOCKED(false), dailyNote(10)]) {
      const v = mk({ drill: dr({ on: false, note }) })
      expect(verdict(v)).toEqual([note]); expect(primary(v)).toEqual(['Show answer'])
    }
    const i = mk({ state: st({ next: { mode: 'intro', card: card() } }), drill: dr({ on: false, note: MIC_BLOCKED(true) }) })
    expect(verdict(i)).toEqual([MIC_BLOCKED(true)]); expect(primary(i)).toEqual(['Next'])
    expect(MIC_BLOCKED(true)).toContain('For now, tap Next.')
    expect(dailyNote(10)).toBe('Mic drill done for today (10 cards). The rest are plain cards. It comes back tomorrow.')
  })
  it('the colour legend and old instruction lines are in no state', () => {
    const all = [mk({ drill: dr() }), row(), row({ dots: 2 }), row({ dots: 5 }), row({ words: miss2, resets: 1 }), mk({ drill: dr({ words: miss2, stage: 'build', step: step() }) })]
    for (const v of all) {
      for (const s of ['Green = right', 'Fix the end first', 'Say the whole phrase 5 times', 'Optional. Tap Next card']) expect(v.t).not.toContain(s)
      expect(primary(v)).toHaveLength(1)
    }
  })
  it('the English comes first, then the actions, then the story', () => {
    const v = mk({ state: st({ next: { mode: 'test', card: card({ mem: MEM }) } }), drill: dr({ words: ok2, stage: 'row', grade: 'good' }) })
    expect(v.t.indexOf('How are you?')).toBeLessThan(v.t.indexOf('Next card')); expect(v.t.indexOf('Next card')).toBeLessThan(v.t.indexOf('CACK'))
  })
  it('intro: mic + Skip before a try, mic + Next card after; Skip is the old Next', () => {
    const intro = st({ next: { mode: 'intro', card: card() } })
    const a = mk({ state: intro, drill: dr() })
    expect(a.labels).toEqual(expect.arrayContaining(['Say it in Russian', 'Skip'])); expect(a.labels).not.toContain('Next'); expect(a.labels).not.toContain('Next card')
    a.bs.find((b) => text(b.props.children) === 'Skip')!.props.onClick(); expect(a.h.onNext).toHaveBeenCalledWith(7)
    const b = mk({ state: intro, drill: dr({ words: ok2, stage: 'row' }) })
    expect(b.labels).toEqual(expect.arrayContaining(['Say it again', 'Next card'])); expect(b.t).toContain('New'); expect(b.t).not.toContain('Counts as')
  })
  it('plain flow: off, letters and notes keep today\'s keys', () => {
    const off = mk({ drill: dr({ on: false, note: 'Mic check is off right now, so this is the plain card.' }) })
    expect(off.labels).toEqual(['Show answer', 'Too hard']); expect(off.t).toContain('Mic check is off right now, so this is the plain card.')
    const noDrill = mk({ drill: undefined, shown: true }); expect(noDrill.labels).toEqual(expect.arrayContaining(['Missed', 'Got it']))
  })
})

describe('RussianView practice', () => {
  const pcard = card({ id: 9, en: 'Thank you' })
  const prac = (count: number, recent = true, nudge: 'on' | 'off' = 'on') => st({ next: null, nudge, practice: { count, card: count ? pcard : null, recent } })
  const dr = (o: Partial<import('../src/russianView').DrillUi> = {}): import('../src/russianView').DrillUi => ({ on: true, note: null, mic: 'idle', left: 6, msg: null, words: null, stage: 'start', step: null, dots: 0, resets: 0, grade: null, flipped: false, count: 3, limit: 10, onMic: vi.fn(), onSlow: vi.fn(), onFlip: vi.fn(), onMove: vi.fn(), onEnough: vi.fn(), onNext: vi.fn(), ...o })
  const W = (text: string, state: 'ok' | 'close' | 'miss') => ({ text, state, sounds: text })

  it('done screen with practice: the key, the line, the reminders link', () => {
    const v = mk({ state: prac(12) })
    expect(v.labels).toEqual(['Practise 5 cards (about 2 min)', 'Turn off practice reminders'])
    expect(v.t).toContain("Extra practice with this week's cards. Your review dates stay the same.")
    const onPractice = vi.fn(); const onNudge = vi.fn()
    const w = mk({ state: prac(12), onPractice, onNudge })
    w.bs[0].props.onClick(); expect(onPractice).toHaveBeenCalled()
    w.bs[1].props.onClick(); expect(onNudge).toHaveBeenCalledWith(false)
    expect(mk({ state: prac(2, true, 'off'), onNudge }).labels).toContain('Turn on practice reminders')
    expect(mk({ state: prac(2) }).t).toContain('Practise 2 cards (about 2 min)')
  })
  it('done screen without practice: as today, plus the reminders link and the J5 line only with recent cards', () => {
    const a = mk({ state: prac(0, true) })
    expect(a.labels).toEqual(['Turn off practice reminders']); expect(a.t).toContain('Practice opens after your next card.'); expect(a.t).toContain('4 cards today. More tomorrow.')
    const b = mk({ state: prac(0, false) })
    expect(b.t).not.toContain('Practice opens after your next card.'); expect(b.t).not.toContain('Practise')
  })
  it('a practice card: no counter of its own, the practice grade line, no schedule words', () => {
    const front = mk({ state: st({ next: { mode: 'test', card: pcard } }), drill: dr({ practice: { n: 2, of: 5 } }) })
    expect(front.t).not.toContain('Practice 2 of 5'); expect(front.t).not.toContain('Mic drill:') // the round line is the one counter
    const words = [W('Спасибо', 'miss')]
    const ans = mk({ state: st({ next: { mode: 'test', card: pcard } }), drill: dr({ practice: { n: 2, of: 5 }, words, stage: 'build', grade: 'again', step: { n: 1, of: 1, words: [{ text: 'Спасибо', sounds: 'x', state: null }], misses: 0, passed: false } }) })
    expect(ans.t).not.toContain('Practice only.'); expect(ans.t).not.toContain('It comes back today.'); expect(ans.labels).toContain('It heard me wrong')
    const plain = mk({ state: st({ next: { mode: 'test', card: pcard } }), drill: dr({ on: false, practice: { n: 1, of: 5 } }), shown: true })
    expect(plain.t).toContain('Practice only. Your schedule is not changed.'); expect(plain.labels).toEqual(expect.arrayContaining(['Missed', 'Got it']))
  })
  it('a normal test card is unchanged: no counter, the old grade line', () => {
    const ans = mk({ drill: dr({ words: [W('Как', 'miss')], stage: 'row', grade: 'again' }) })
    expect(ans.t).not.toContain('Practice'); expect(ans.t).toContain('Counts as Missed. It comes back today.')
  })
  it('round done: Practice done, Practise again only while the pool has cards, the reminders link', () => {
    const a = mk({ state: prac(3), round: { kind: 'practice', reminder: false, of: 5, done: 5 } })
    expect(a.t).toContain('Practice done.'); expect(a.labels).toEqual(['Practise again', 'Turn off practice reminders']); expect(a.t).not.toContain('from this week')
    const b = mk({ state: prac(0), round: { kind: 'practice', reminder: false, of: 5, done: 2 } })
    expect(b.t).toContain('Practice done.'); expect(b.labels).toEqual(['Turn off practice reminders'])
  })
})

describe('RussianView too hard + page rows', () => {
  const find = (n: Node, ok: (v: VNode<any>) => boolean, out: VNode<any>[] = []): VNode<any>[] => {
    if (Array.isArray(n)) n.forEach((x) => find(x, ok, out))
    else if (n && typeof n === 'object') { if (ok(n)) out.push(n); find(n.props?.children, ok, out) }
    return out
  }
  const cls = (v: ReturnType<typeof mk>, c: string) => find(v.tree, (x) => String(x.props?.class ?? '').split(' ').includes(c))
  const drill = (o: Partial<import('../src/russianView').DrillUi> = {}): import('../src/russianView').DrillUi => ({
    on: true, note: null, mic: 'idle', left: 6, msg: null, words: null, stage: 'start', step: null, dots: 0, resets: 0, grade: null, flipped: false, count: 3, limit: 10,
    onMic: vi.fn(), onSlow: vi.fn(), onFlip: vi.fn(), onMove: vi.fn(), onEnough: vi.fn(), onNext: vi.fn(), ...o,
  })
  const words = [{ text: 'Как', state: 'ok' as const, sounds: 'kak' }]
  const intro = st({ next: { mode: 'intro', card: card() } })
  const states: [string, Parameters<typeof mk>[0]][] = [
    ['drill front', { drill: drill() }],
    ['drill result', { drill: drill({ words, stage: 'row', grade: 'good' }) }],
    ['plain front', {}],
    ['plain answer', { shown: true }],
    ['plain intro', { state: intro }],
    ['drill intro', { state: intro, drill: drill() }],
    ['practice', { round: { kind: 'practice', reminder: false, of: 3, done: 1 }, drill: drill({ practice: { n: 2, of: 3 } }) }],
  ]
  it.each(states)('%s: Too hard is the last button, a quiet link, one tap', (_n, o) => {
    const onLater = vi.fn()
    const v = mk({ ...o, onLater })
    // A drill result has a links row (the story button sits below it): "Too hard" ends that row.
    const links = cls(v, 'ru-links')[0]
    const keys = links ? buttons(links) : v.bs
    const last = keys[keys.length - 1]
    expect(text(last.props.children)).toBe('Too hard')
    expect(last.props.class).toBe('ru-new')
    last.props.onClick(); expect(onLater).toHaveBeenCalledWith(7)
  })
  it('no Too hard without a card', () => { expect(mk({ state: st({ next: null }) }).labels).not.toContain('Too hard') })
  const UNTIL = '2026-12-10T23:30:00.000Z', NOW = Date.parse('2026-11-26T12:00:00Z')
  const row = { id: 3, en: 'Hello! (polite)', ru: 'Здра́вствуйте!', good: 1, total: 2, dueAt: '2026-11-26T09:00:00Z', laterUntil: UNTIL }
  const parked = { id: 3, ru: row.ru, en: row.en, back: false }
  it.each<[string, Parameters<typeof mk>[0]]>([...states, ['done screen', { state: st({ next: null }) }], ['practice done', { state: st({ next: null }), round: { kind: 'practice', reminder: false, of: 1, done: 1 } }]])('%s: the line names the card, the date and Undo, at the top of the card', (_n, o) => {
    const onUndo = vi.fn()
    const v = mk({ ...o, parked, seen: [row], now: NOW, onUndo })
    expect(text(cls(v, 'ru-parked')[0])).toBe('Здра́вствуйте! (Hello! (polite)) is back on 10 Dec. Undo')
    const first = ([] as Node[]).concat(cls(v, 'ru-card')[0].props.children).flat().find(Boolean) as VNode<any>
    expect(first.props.class).toContain('ru-parked')
    const undo = v.bs.find((b) => text(b.props.children) === 'Undo')!
    expect(undo.props.class).toBe('ru-new'); undo.props.onClick(); expect(onUndo).toHaveBeenCalledWith(3)
  })
  it('after Undo the line says the card is back, with no link', () => {
    const v = mk({ parked: { ...parked, back: true }, seen: [{ ...row, laterUntil: null }], now: NOW })
    expect(text(cls(v, 'ru-parked')[0])).toBe('Здра́вствуйте! (Hello! (polite)) is back in your cards.')
    expect(v.labels).not.toContain('Undo')
  })
  it('seen list: a parked row shows its date and Bring back before Hide; an expired or unparked row is unchanged', () => {
    const onBringBack = vi.fn()
    const v = mk({ seen: [row], now: NOW, onBringBack })
    expect(v.t).toContain('1 of 2 · Back on 10 Dec'); expect(v.t).not.toContain('due today')
    expect(v.labels.slice(-2)).toEqual(['Bring back', 'Hide'])
    const b = v.bs[v.bs.length - 2]
    expect(b.props.class).toBe('key-sm'); b.props.onClick(); expect(onBringBack).toHaveBeenCalledWith(3)
    for (const laterUntil of [null, '2026-11-20T00:00:00.000Z']) {
      const u = mk({ seen: [{ ...row, laterUntil }], now: NOW })
      expect(u.t).toContain('1 of 2 · due today'); expect(u.labels).not.toContain('Bring back')
    }
  })
  it('About this drill holds the accent, privacy, watch and credit lines, after the seen list', () => {
    const v = mk({ seen: [row], now: NOW })
    const about = find(v.tree, (x) => x.type === 'details' && String(x.props.class).includes('ru-about'))
    expect(about).toHaveLength(1)
    expect(about[0].props.class).toBe('ru-seen ru-about')
    expect(text(find(about[0], (x) => x.type === 'summary'))).toBe('About this drill')
    for (const s of ['The accent mark (´)', 'The mic only checks what you say.', 'Your watch buzzes', 'Words: OpenRussian']) {
      expect(text(about[0])).toContain(s)
      expect(v.t.split(s)).toHaveLength(2)
    }
    expect(v.t.indexOf("Cards you've seen")).toBeLessThan(v.t.indexOf('About this drill'))
  })
})

describe('RussianView short round', () => {
  const ONLY = 'Practice only. Your review dates stay the same.'
  const ON = 'Turn off practice reminders'
  const pcard = card({ id: 9, en: 'Thank you' })
  const practice = (count: number) => ({ count, card: count ? pcard : null, recent: true })
  const r = (o: Partial<Round & { more: boolean }> = {}): Round & { more: boolean } => ({ kind: 'due', of: 5, done: 0, reminder: true, more: false, ...o })
  const top = (v: ReturnType<typeof mk>) => v.t.split('This round:').length - 1

  it('a due round: the round line replaces the progress line, Finish all now sits under the card', () => {
    const onFinish = vi.fn()
    const v = mk({ round: r({ done: 1 }), onFinish })
    expect(v.t).toContain('This round: 2 of 5 · about 2 min'); expect(top(v)).toBe(1)
    expect(v.t).not.toContain('to review'); expect(v.t).not.toContain('about 6 min'); expect(v.t).not.toContain(ONLY)
    expect(v.labels).toEqual(['Show answer', 'Too hard', 'Finish all now'])
    const f = v.bs[2]; expect(f.props.class).toBe('ru-new'); f.props.onClick(); expect(onFinish).toHaveBeenCalled()
  })
  it('a practice round: one counter, the practice line on every card, about 1 min for 2 cards', () => {
    const state = st({ next: { mode: 'test', card: pcard }, practice: practice(2) })
    for (const shown of [false, true]) {
      const v = mk({ state, shown, round: r({ kind: 'practice', of: 2 }) })
      expect(v.t).toContain('This round: 1 of 2 · about 1 min' + ONLY); expect(top(v)).toBe(1)
      expect(v.t).not.toMatch(/Practice \d of \d/); expect(v.t).not.toContain('to review'); expect(v.labels).not.toContain('Finish all now')
    }
    expect(mk({ state, round: r({ kind: 'practice', of: 3, reminder: false }) }).t).toContain('This round: 1 of 3 · about 2 min')
    expect(mk({ state, round: r({ kind: 'practice', of: 1 }) }).t).toContain('about 1 min')
  })
  it('reminder end with cards left: Done for now, the count and time, the three keys', () => {
    const onAnother = vi.fn(), onFinish = vi.fn()
    const v = mk({ state: st({ next: null }), round: r({ done: 5, more: true }), onAnother, onFinish })
    expect(v.t).toContain('Done for now.20 more cards · about 14 min')
    expect(v.labels).toEqual(['Another 2 min', 'Finish all now', ON])
    expect(v.bs.map((b) => b.props.class)).toEqual(['key go', 'ru-new', 'ru-new'])
    expect(v.t).not.toContain(ONLY); expect(v.t).not.toContain('That was practice.'); expect(v.t).not.toContain('Done for today.')
    expect(v.t).toContain('Practice reminders are on: 20 min, 1 h and 3 h after your last card, never after 21:00.')
    v.bs[0].props.onClick(); expect(onAnother).toHaveBeenCalled(); v.bs[1].props.onClick(); expect(onFinish).toHaveBeenCalled()
  })
  it('reminder end with nothing left: no Finish all now, and Another 2 min says it is practice', () => {
    const v = mk({ state: st({ next: null, practice: practice(4) }), round: r({ done: 5 }) })
    expect(v.t).toContain('Done for now.Nothing else due.'); expect(v.labels).toEqual(['Another 2 min', ON]); expect(v.t).toContain(ONLY)
  })
  it('reminder practice end adds the practice line; no Another without a pool', () => {
    const a = mk({ state: st({ next: null, practice: practice(4) }), round: r({ kind: 'practice', done: 5 }) })
    expect(a.t).toContain('Done for now.Nothing else due.That was practice. Your review dates stay the same.')
    expect(a.labels).toEqual(['Another 2 min', ON]); expect(a.t).not.toContain('Practice done.')
    expect(mk({ state: st({ next: null }), round: r({ kind: 'practice', of: 2, done: 2 }) }).labels).toEqual([ON])
  })
  it('empty reminder landing: the title is Nothing else due, with no Done for now and no Another', () => {
    const v = mk({ state: st({ next: null }), round: r({ of: 0 }) })
    expect(v.t.split('Nothing else due.')).toHaveLength(2); expect(v.t).not.toContain('Done for now.'); expect(v.t).not.toContain('This round')
    expect(v.labels).toEqual([ON])
  })
})

describe('Russian short round helpers', () => {
  const mem = () => { const m = new Map<string, string>(); return { m, s: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } } }
  const pool = (count: number) => st({ next: null, practice: { count, card: count ? card() : null, recent: true } })

  it('a stored round comes back after a reload as a reminder round; null removes it; junk reads as none', () => {
    const { m, s } = mem()
    writeRound({ kind: 'practice', of: 5, done: 2, reminder: true }, s)
    expect(JSON.parse(m.get('ru-round')!)).toEqual({ kind: 'practice', of: 5, done: 2 })
    expect(readRound(s)).toEqual({ kind: 'practice', of: 5, done: 2, reminder: true })
    writeRound(null, s); expect(m.size).toBe(0); expect(readRound(s)).toBeNull()
    for (const bad of ['x', 'null', '{"kind":"due","of":5,"done":5}', '{"kind":"no","of":5,"done":1}', '{"kind":"due","of":"5","done":1}']) { m.set('ru-round', bad); expect(readRound(s), bad).toBeNull() }
  })
  it('a new reminder landing replaces the stored round, and is taken once', () => {
    const { m, s } = mem()
    expect(takeReminderRound()).toBe(false)
    writeRound({ kind: 'practice', of: 5, done: 2, reminder: true }, s)
    askReminderRound(s); expect(m.size).toBe(0)
    expect(takeReminderRound()).toBe(true); expect(takeReminderRound()).toBe(false)
  })
  it('with due or new cards the reminder starts a due round of up to 5 cards (a new card is one card)', () => {
    const s = (due: number, newLeft: number) => st({ progress: { ...PROG, due, newLeft } })
    expect(startReminderRound(s(12, 8))).toEqual({ kind: 'due', of: 5, done: 0, ids: [], reminder: true })
    expect(startReminderRound(s(0, 1))).toEqual({ kind: 'due', of: 1, done: 0, ids: [], reminder: true })
    expect(startReminderRound(s(2, 1))!.of).toBe(3)
  })
  it('a due round counts each card id once; a practice round counts each answer', () => {
    let r: Round = { kind: 'due', of: 5, done: 0, ids: [], reminder: true }
    r = countCard(r, 7); r = countCard(r, 7); expect(r).toMatchObject({ done: 1, ids: [7] })
    r = countCard(r, 9); expect(r).toMatchObject({ done: 2, ids: [7, 9] })
    let p: Round = { kind: 'practice', of: 5, done: 0, reminder: true }
    p = countCard(p, 7); expect(countCard(p, 7).done).toBe(2)
  })
  it('a due round ends at 5 counted cards or when no card is left; a returning card never reads past <of>', () => {
    const one = countCard({ kind: 'due', of: 1, done: 0, ids: [], reminder: true }, 7) // the missed card comes back
    expect(roundRunning(one, st())).toBe(true); expect(roundRunning(one, st({ next: null }))).toBe(false)
    expect(roundLine(one)).toBe('This round: 1 of 1 · about 1 min')
    const five = [1, 2, 3, 4, 5].reduce(countCard, { kind: 'due', of: 5, done: 0, ids: [], reminder: true } as Round)
    expect(roundRunning(five, st())).toBe(false)
  })
  it('a stored due round keeps its counted ids, also past <of>', () => {
    const { m, s } = mem()
    const r: Round = { kind: 'due', of: 1, done: 1, ids: [7], reminder: true }
    writeRound(r, s); expect(JSON.parse(m.get('ru-round')!)).toEqual({ kind: 'due', of: 1, done: 1, ids: [7] }); expect(readRound(s)).toEqual(r)
    for (const bad of ['{"kind":"due","of":5,"done":1}', '{"kind":"due","of":5,"done":2,"ids":[7]}', '{"kind":"due","of":5,"done":1,"ids":["7"]}', '{"kind":"due","of":5,"done":5,"ids":[1,2,3,4,5]}', '{"kind":"due","of":0,"done":0,"ids":[]}']) { m.set('ru-round', bad); expect(readRound(s), bad).toBeNull() }
  })
  it('without due cards the reminder starts practice, or the empty end screen', () => {
    expect(startReminderRound(pool(12))).toEqual({ kind: 'practice', of: 5, done: 0, reminder: true })
    expect(startReminderRound(pool(2))).toEqual({ kind: 'practice', of: 2, done: 0, reminder: true })
    expect(startReminderRound(pool(0))).toEqual({ kind: 'due', of: 0, done: 0, reminder: true })
  })
  it('a round runs until its count is reached or no card is left', () => {
    const due = { kind: 'due' as const, of: 5, done: 4, ids: [1, 2, 3, 4], reminder: true }
    expect(roundRunning(due, st())).toBe(true); expect(roundRunning({ ...due, done: 5 }, st())).toBe(false); expect(roundRunning(due, st({ next: null }))).toBe(false)
    const p = { ...due, kind: 'practice' as const }
    expect(roundRunning(p, pool(3))).toBe(true); expect(roundRunning(p, pool(0))).toBe(false)
  })
  it('the end screen time is the progress line time', () => expect(progressMinutes(PROG)).toBe(14))
})

describe('hands-free drill and Show answer', () => {
  type D = import('../src/russianView').DrillUi
  const dr = (o: Partial<D> = {}): D => ({ on: true, hands: true, note: null, mic: 'idle', left: 6, msg: null, words: null, stage: 'start', step: null, dots: 0, resets: 0, grade: null, flipped: false, count: 3, limit: 10, onMic: vi.fn(), onSlow: vi.fn(), onFlip: vi.fn(), onMove: vi.fn(), onEnough: vi.fn(), onNext: vi.fn(), ...o })
  const miss = [{ text: 'дела́', sounds: 'delA', state: 'miss' as const }]
  const ok = [{ text: 'дела́', sounds: 'delA', state: 'ok' as const }]
  const find = (n: Node, c: string): VNode<any> | null => {
    if (Array.isArray(n)) { for (const x of n) { const r = find(x, c); if (r) return r } return null }
    if (!n || typeof n !== 'object') return null
    return String(n.props?.class ?? '').split(' ').includes(c) ? n : find(n.props?.children, c)
  }
  const body = (tree: Node) => [find(tree, 'ru-card')!.props.children].flat(5).filter((x) => x && typeof x === 'object') as VNode<any>[]
  const intro = (o: Partial<D> = {}) => mk({ state: st({ next: { mode: 'intro', card: card({ mem: MEM }) } }), drill: dr(o) })

  it('English first, then the big sounds-like: intro, after a try, after Show answer; no sounds-like on the test front', () => {
    for (const v of [intro(), intro({ listening: true }), mk({ drill: dr({ words: ok, stage: 'row' }) }), mk({ drill: dr({ revealed: true }), shown: true }), mk({ shown: true })]) {
      const [first, second] = body(v.tree)
      expect(first.props.class).toBe('ru-en ru-meaning-top'); expect(text(first)).toBe('How are you?')
      expect(second.props.class).toBe('ru-soundbox'); expect(text(second)).toBe('Sounds likekak dyelA?'); expect(find(second, 'ru-sound-top')).not.toBeNull()
      expect(v.t).not.toContain('loud part in capitals')
      expect(v.t).toContain('Capitals in "sounds like" are the loud part.')
    }
    for (const front of [mk({ drill: dr() }), mk({ drill: dr({ listening: true }) }), mk()]) { expect(find(front.tree, 'ru-sound-top')).toBeNull(); expect(front.t).not.toContain('kak dyelA') }
  })
  // plan ru-screen-fixes-2026-11-29, check (a)
  const parked = { id: 3, ru: 'Приве́т', en: 'Hi', back: true }
  const kids = (tree: Node) => body(tree).filter((x) => !String(x.props?.class ?? '').includes('ru-parked'))
  const exact = (n: Node, s: string): number => Array.isArray(n) ? n.reduce<number>((a, x) => a + exact(x, s), 0) : n && typeof n === 'object' ? (text(n) === s && ['p', 'span', 'b', 'div'].includes(n.type as string) ? 1 : exact(n.props?.children, s)) : 0
  const next = (mode: 'intro' | 'test') => st({ next: { mode, card: card({ mem: MEM }) } })
  it.each<[string, Parameters<typeof mk>[0]]>([
    ['test front', { state: next('test'), drill: dr({ listening: true }) }],
    ['new card', { state: next('intro'), drill: dr({ listening: true }) }],
    ['after a result', { state: next('test'), drill: dr({ listening: true, words: miss, resets: 1 }) }],
    ['after Show answer', { state: next('test'), drill: dr({ listening: true, revealed: true }), shown: true }],
    ['answer after 5 in a row', { state: next('test'), drill: dr({ listening: true, words: ok, stage: 'row', dots: 5, grade: 'good' }), shown: true }],
    // the same screens when the mic is not listening, and the plain card
    ['new card before the tap', { state: next('intro'), drill: dr() }],
    ['result, mic stopped', { state: next('test'), drill: dr({ words: ok, stage: 'row' }) }],
    ['plain new card', { state: next('intro') }],
    ['plain test front', { state: next('test') }],
    ['plain answer', { state: next('test'), shown: true }],
  ])('the English is first after the parked line, once: %s', (_, o) => {
    const v = mk({ ...o, parked })
    expect(text(body(v.tree)[0])).toContain('is back in your cards.') // control: the parked line is on top
    expect(text(kids(v.tree)[0])).toBe('How are you?')
    expect(exact(find(v.tree, 'ru-card'), 'How are you?')).toBe(1)
  })
  // check (b): letters have no mic drill (brain 11-29), so only the plain card exists for them
  const L = card({ kind: 'letter', en: 'Ж ж', ru: 'жанр', sounds: 'zhanr', note: 's in pleasure · ZH as the s in pleasure · жанр = genre', mem: null })
  it('a letter test front: the letter and one instruction; no meaning, no Play, no anchor line, no Russian word', () => {
    const v = mk({ state: st({ next: { mode: 'test', card: L } }) })
    expect(kids(v.tree).slice(0, 2).map((x) => [x.props.class, text(x)])).toEqual([['ru-big', 'Ж ж'], ['muted ru-help', 'What sound? Think of its word, then tap Show answer.']])
    expect(v.labels).toEqual(['Show answer', 'Too hard'])
    for (const s of ['жанр', 'zhanr', 'genre', 'beetle', 'Example', 'sounds like', 'pleasure']) expect(text(find(v.tree, 'ru-card'))).not.toContain(s)
  })
  it('a letter answer and new card: hero letter, the anchor line big, then the example with its meaning', () => {
    for (const v of [mk({ state: st({ next: { mode: 'test', card: L } }), shown: true }), mk({ state: st({ next: { mode: 'intro', card: L } }) })]) {
      expect(text(find(v.tree, 'ru-hero'))).toBe('Ж ж')
      expect(text(find(v.tree, 'ru-anchor'))).toBe('ZH as the s in pleasure'); expect(find(v.tree, 'ru-anchor')!.props.class).toBe('ru-big ru-anchor')
      expect(text(find(v.tree, 'ru-example'))).toBe('Example: жанр (genre)')
    }
  })
  it('a word test front keeps its hint', () => { expect(mk().t).toContain('Say it in Russian, out loud.') })
  it('the mic test front shows the picture cue, also while listening; no story or memory word', () => {
    for (const d of [dr(), dr({ listening: true })]) {
      const v = mk({ state: st({ next: { mode: 'test', card: card({ mem: MEM }) } }), drill: d })
      expect(imgs(v.tree)).toHaveLength(1); expect(imgs(v.tree)[0].props.class).toBe('ru-pic ru-cue')
      expect(v.t).not.toContain('CACK'); expect(v.t).not.toContain('Memory word:')
    }
  })
  it('before the tap: the tap-once line and 0 of 5; listening: the key, the shorter line, the picture stays', () => {
    for (const v of [intro(), mk({ drill: dr() })]) { expect(v.t).toContain('Tap once. Say it, pause, say it again.'); expect(v.t).toContain('0 of 5 in a row'); expect(v.labels).toContain('Say it in Russian') }
    expect(imgs(intro().tree)).toHaveLength(1)
    const on = intro({ listening: true })
    expect(on.labels).toContain('Listening… tap to stop'); expect(on.t).toContain('Say it, pause, say it again.'); expect(on.t).not.toContain('Tap once'); expect(imgs(on.tree)).toHaveLength(1); expect(imgs(on.tree)[0].props.class).toBe('ru-pic ru-cue'); expect(on.t).not.toContain('Memory word:')
    const key = on.bs.find((b) => text(b.props.children) === 'Listening… tap to stop')!
    expect(key.props['data-listen']).toBe('1'); expect(key.props.disabled).toBe(false)
    expect(mk({ drill: dr({ listening: true }) }).labels).toEqual(['Listening… tap to stop', 'Show answer', 'Too hard'])
  })
  it('status lines: right, miss, empty clip, quiet stop; Checking… beside the dots', () => {
    const row = (o: Partial<D>) => mk({ drill: dr({ words: ok, stage: 'row', grade: 'good', ...o }) })
    expect(text(find(row({ listening: true, dots: 1, msg: 'Say it again' }).tree, 'ru-verdict'))).toBe('✓ Right! Say it again')
    expect(text(find(row({ words: miss, resets: 1, missed: true, listening: true }).tree, 'ru-verdict'))).toBe('No dot. Say “дела́” again.')
    expect(row({ msg: "Didn't catch that. Say it again.", listening: true }).t).toContain("Didn't catch that. Say it again.")
    const q = row({ dots: 2, msg: 'Stopped listening. Tap the mic to go on.' })
    expect(q.t).toContain('Stopped listening. Tap the mic to go on.'); expect(q.t).toContain('2 of 5 in a row'); expect(q.labels).toContain('Again')
    expect(text(find(row({ checking: true, listening: true }).tree, 'ru-dotline'))).toContain('Checking…')
    expect(row({ listening: true }).t).not.toContain('Checking…')
  })
  it('Show answer: no Got it or Missed; the drill key, the counted line, Next card; heard-me-wrong only under a miss', () => {
    const v = mk({ drill: dr({ revealed: true, grade: 'again' }), shown: true })
    expect(v.labels).not.toContain('Got it'); expect(v.labels).not.toContain('Missed')
    expect(v.labels).toEqual(expect.arrayContaining(['Say it in Russian', 'Next card', 'Too hard']))
    expect(v.t).toContain('Counted as missed. Now say it 5 times in a row.'); expect(v.t).toContain('Tap once. Say it, pause, say it again.'); expect(v.t).toContain('Mic drill: 3 of 10 today')
    expect(v.t).not.toContain('Counts as Missed.'); expect(v.labels).not.toContain('It heard me wrong')
    expect(v.bs.find((b) => text(b.props.children) === 'Next card')!.props.class).toBe('ru-new')
    expect(mk({ drill: dr({ revealed: true, grade: 'again', words: miss, stage: 'row', missed: true }), shown: true }).labels).toContain('It heard me wrong')
    expect(mk({ drill: dr({ revealed: true, grade: 'again', words: ok, stage: 'row', dots: 1 }), shown: true }).labels).not.toContain('It heard me wrong')
  })
  it('Show answer without the mic: Missed / Got it self-grade (else the card never passes); the limit and blocked lines show', () => {
    const v = mk({ shown: true, drill: dr({ on: false, note: dailyNote(10) }) })
    expect(v.labels).toEqual(['Play again', 'Make a story', 'Missed', 'Got it', 'Too hard']); expect(v.t).toContain(dailyNote(10))
    v.bs.find((x) => text(x.props.children) === 'Got it')!.props.onClick(); expect(v.h.onGrade).toHaveBeenCalledWith(7, 'good')
    expect(MIC_BLOCKED(false, true)).toContain('For now, tap Missed or Got it.')
  })
  it('the listening ring pulses, and is steady with reduced motion', async () => {
    const mod = 'node:fs'; const css: string = (await import(/* @vite-ignore */ mod)).readFileSync(new URL('../src/app.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.ru-mic\[data-listen\]::after \{[^}]*animation: ru-ring 1\.2s ease-in-out infinite/)
    expect(css).toMatch(/@keyframes ru-ring \{ 50% \{ opacity: \.25; transform: scale\(1\.04\); \} \}/)
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{ \.ru-card \.ru-mic\[data-listen\]::after \{ animation: none; \} \}/)
  })
})

describe('an empty deck in another language', () => {
  it('names that language and says nothing about Russian', () => {
    const html = mk({ state: st({ deck: 0, next: null, credit: 'Your AI made these lessons.', language: { code: 'es-ES', name: 'Spanish', spoken: 'Spanish' } }) }).t
    expect(html).toContain('No Spanish cards yet.'); expect(html).not.toContain('Russian')
  })
})
