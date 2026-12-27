// Gate (c), the pages: a Spanish or Greek lesson page never says "Russian".
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VNode } from 'preact'
import { Failed, ForWhat, Hello, Letters, Level, Making, Picker, Start } from '../src/cards/LearnViews'
import { RussianView } from '../src/cards/RussianCard'
import { menuTiles } from '../src/desk/menu'
import { tileLabel } from '../src/homeView'
import { hintFor } from '../src/russianView'
import { lessonName, RUSSIAN, setPageLang } from '../src/learnView'
import type { LearnState, RuCard, RuState } from '../src/types'

// every string a view holds: text and attributes (aria-label, placeholder, alt, title)
const strings = (v: unknown, out: string[] = []): string[] => {
  if (typeof v === 'string') out.push(v)
  else if (Array.isArray(v)) v.forEach((c) => strings(c, out))
  else if (v && typeof v === 'object') {
    const n = v as VNode<any>
    if (typeof n.type === 'function') return strings((n.type as (p: any) => unknown)(n.props), out)
    if (n.props) Object.values(n.props).forEach((p) => strings(p, out))
  }
  return out
}

afterEach(() => setPageLang(RUSSIAN))

describe.each([['es-ES', 'Spanish'], ['el', 'Greek']])('pages set to %s', (code, spoken) => {
  const language = { code, name: spoken, spoken }
  const f = vi.fn()
  const s = (o: Partial<LearnState> = {}) => ({ language: code, languages: [{ ...language, letters: false, letterCount: 0 }], state: 'ready', made: 30, started: false, shelved: ['fr'], sound: true, mic: true, note: null, why: null, step: 1, level: 'none', reasons: [], computer: 'desk', alerts: false, hello: { word: 'Hola', sounds: 'OH-lah' }, ...o }) as unknown as LearnState
  const card: RuCard = { id: 7, kind: 'phrase', en: 'hello', ru: 'x', sounds: 'PAH', note: null, audio: true, mem: null, memBusy: null }
  const st = (o: Partial<RuState> = {}): RuState => ({ deck: 30, gate: true, progress: { due: 1, newLeft: 2, streak: 3, recall: 80, doneToday: 3 }, credit: 'Your AI made these lessons.', next: { mode: 'test', card }, practice: { count: 0, card: null, recent: false }, nudge: 'on', language, ...o })
  const page = (o: Partial<RuState> = {}, x: object = {}) => RussianView({ state: st(o), error: false, shown: false, busy: false, failed: false, storyFailed: false, seen: null, seenFailed: false, tips: true, onRetry: f, onShow: f, onPlay: f, onNext: f, onGrade: f, onHide: f, onNewStory: f, onNewPicture: f, ...x } as never)

  it('never says Russian', () => {
    setPageLang(language)
    const views: unknown[] = [
      Level({ onLevel: f, onBack: f }), ForWhat({ reasons: [], note: '', busy: false, onReasons: f, onNote: f, onNext: f, onBack: f }),
      Letters({ spoken, count: 24, busy: false, onPick: f, onBack: f }), Hello({ s: s(), onPlay: f }), Making({ s: s({ state: 'making' }), spoken, busy: false, onPlay: f, onBackTo: f, onChange: f }),
      Start({ s: s(), spoken, busy: false, onStart: f, onTest: f, onBackTo: f, onChange: f }),
      ...(['signedout', 'limit', 'other'] as const).flatMap((why) => ([null, 'which', 'own', 'rented', 'copy', 'copy-own', 'copy-rented'] as const).map((help) => Failed({ s: s({ state: 'failed', why }), spoken, help, busy: false, onHelp: f, onRetry: f, onBackTo: f, onSend: f, copied: false } as never))),
      page({ next: { mode: 'intro', card: { ...card, kind: 'letter', en: 'Α α', note: 'a in father · A as in car · άλφα = alpha' } } }),
      page(), page({}, { shown: true }), page({ next: { mode: 'intro', card } }), page({ next: null }), page({ deck: 0, next: null }),
      page({}, { state: null }), page({}, { state: null, error: true }),
    ]
    const picker = strings(Picker({ s: s({ language: null }), busy: false, onPick: f })).filter((x) => x !== 'Russian' && x !== spoken)
    const all = [...views.flatMap((v) => strings(v)), ...picker, tileLabel('russian'), ...menuTiles(['russian']).flatMap((t) => [t.name, t.full])]
    expect(all.join('\n')).toContain(spoken) // positive control
    expect(all.filter((x) => /\bRussian\b/.test(x))).toEqual([])
  })
})

describe('pages with no language picked', () => {
  it('never says Russian', () => {
    setPageLang(null)
    const f = vi.fn()
    const page = (o: object, x: object = {}) => RussianView({ state: null, error: false, shown: false, busy: false, failed: false, storyFailed: false, seen: null, seenFailed: false, onRetry: f, onShow: f, onPlay: f, onNext: f, onGrade: f, onHide: f, onNewStory: f, onNewPicture: f, ...o, ...x } as never)
    const none: RuState = { deck: 0, gate: false, progress: { due: 0, newLeft: 3, streak: 0, recall: null, doneToday: 0 }, credit: '', next: null, practice: { count: 0, card: null, recent: false }, nudge: 'on', language: null } as never
    const all = [page({}), page({ error: true }), page({ state: none }), page({ state: none }, { tips: true })].flatMap((v) => strings(v))
    all.push(hintFor('phrase'), lessonName(), tileLabel('russian'), ...menuTiles(['russian']).flatMap((t) => [t.name, t.full]))
    expect(all).toContain('No cards yet. Pick a language first.') // positive control
    expect(all.filter((x) => /\bRussian\b/.test(x))).toEqual([])
  })
})

// The parts that hold state cannot be rendered here: their source may name Russian only in these guarded places.
describe('components with state', () => {
  const allowed: Record<string, RegExp[]> = {
    'cards/LearnCard.tsx': [/RussianCard/], 'cards/LearnViews.tsx': [],
    'cards/RussianChat.tsx': [/RussianCard|RussianChat/],
    'cards/RussianCard.tsx': [/RussianChat|RussianView|RussianCard/, /const STORY_HELP|STORY_HELP\.replace\('Russian'/, /replace\('Russian'/, /pageLang\(\)\.code === 'ru' \?/],
    'desk/DeskScreen.tsx': [/the letter Ya for Russian/],
  }
  it.each(Object.keys(allowed))('%s', (file) => {
    const left = readFileSync(`src/${file}`, 'utf8').split('\n')
      .filter((l) => /Russian/.test(l) && !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l) && !allowed[file].some((r) => r.test(l)))
    expect(left).toEqual([])
  })
})
