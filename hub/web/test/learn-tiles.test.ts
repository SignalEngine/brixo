import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { langOf, RUSSIAN, setPageLang, tileStatus } from '../src/learnView'
import { menuTiles } from '../src/desk/menu'
import { tileLabel } from '../src/homeView'
import type { LearnState } from '../src/types'

const es = { code: 'es-ES', name: 'Spanish', spoken: 'Spanish', letters: false }
const s = (o: Partial<LearnState>) => ({ language: 'es-ES', languages: [es], state: 'ready', made: 30, started: true, ...o }) as LearnState
const desk = () => { const t = menuTiles(['russian'])[0]; return [t.name, t.full] }

describe('the language tiles', () => {
  beforeEach(() => setPageLang(RUSSIAN))
  afterEach(() => vi.unstubAllGlobals())
  it('keeps the Russian names', () => { expect(tileLabel('russian')).toBe('Russian'); expect(desk()).toEqual(['Russian', 'Russian practice']) })
  it('takes the picked language', () => { setPageLang(langOf(s({}))); expect(tileLabel('russian')).toBe('Spanish'); expect(desk()).toEqual(['Spanish', 'Spanish practice']) })
  it('says Learn languages before one is picked', () => { setPageLang(null); expect(tileLabel('russian')).toBe('Learn languages'); expect(desk()).toEqual(['Languages', 'Learn languages']) })
  it('before the Hub answers: the last language this device saw, or Learn languages', async () => {
    const box = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => box.set(k, v) })
    const fresh = async () => { vi.resetModules(); return (await import('../src/learnView')) }
    expect((await fresh()).lessonName()).toBe('Learn languages')
    for (const l of [langOf(s({})), RUSSIAN]) { (await fresh()).setPageLang(l); expect((await fresh()).lessonName()).toBe(l!.spoken) }
    ;(await fresh()).setPageLang(null); expect((await fresh()).lessonName()).toBe('Learn languages')
    box.set('page-lang', '{broken'); expect((await fresh()).lessonName()).toBe('Learn languages')
  })
  it('words the state under the tile', () => {
    expect([s({ language: null }), s({ state: 'making' }), s({ state: 'failed' }), s({ started: false }), s({})].map(tileStatus))
      .toEqual(['pick one', 'making…', 'needs you', 'ready', null])
  })
})
