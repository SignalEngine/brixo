// A failed wizard says why in one line and has a button that tries again.
import { describe, expect, it, vi } from 'vitest'
import type { VNode } from 'preact'
import { Failed, Letters, Making, Start } from '../src/cards/LearnViews'
import { copyMessage, SIGN_STEPS, WHICH_SUB } from '../src/learnView'
import type { LearnState } from '../src/types'

const walk = (v: unknown, text: string[], buttons: VNode<any>[]) => {
  if (typeof v === 'string' || typeof v === 'number') text.push(String(v))
  else if (Array.isArray(v)) v.forEach((c) => walk(c, text, buttons))
  else if (v && typeof v === 'object') {
    const n = v as VNode<any>
    if (typeof n.type === 'function') return walk((n.type as (p: any) => unknown)(n.props), text, buttons)
    if (n.type === 'button') buttons.push(n)
    walk(n.props?.children, text, buttons)
  }
}

describe('the failed wizard', () => {
  it.each([
    ["Claude is not signed in on the Hub's computer.", 'Claude is signed out on '],
    ["Claude's usage limit is reached. Try again later.", "Claude's usage limit is reached"],
    ['The voice could not be made.', 'The voice could not be made.'],
  ])('%s', (why, line) => {
    const retry = vi.fn(), text: string[] = [], buttons: VNode<any>[] = []
    const s = { why, made: 0, computer: 'desk', hello: null, voiced: false, shelved: [], languages: [] } as unknown as LearnState
    walk(Failed({ s, busy: false, help: null, copied: false, tries: 0, stillOut: false, onHelp: vi.fn(), onCopy: vi.fn(), onRetry: retry, onPlay: vi.fn(), onBackTo: vi.fn(), onChange: vi.fn() }), text, buttons)
    expect(text.join('')).toContain(line)
    const again = buttons.filter((b) => b.props.children === 'Try again')
    expect(again).toHaveLength(1)
    expect(again[0].props.disabled).toBe(false)
    again[0].props.onClick()
    expect(retry).toHaveBeenCalledOnce()
  })
})

const read = (v: unknown) => { const text: string[] = [], buttons: VNode<any>[] = []; walk(v, text, buttons); return { text: text.join(''), buttons } }

describe('the letters question', () => {
  it('says how long the letters take and answers yes or no', () => {
    const onPick = vi.fn()
    const v = read(Letters({ spoken: 'Ukrainian', count: 33, busy: false, onPick, onBack: vi.fn() }))
    expect(v.text).toContain('33 letters take about 17 days.')
    expect(v.text).toContain("You'll be able to sound out Ukrainian words.")
    v.buttons.slice(0, 2).forEach((b) => b.props.onClick())
    expect(onPick.mock.calls).toEqual([[true], [false]])
  })
})

describe('small words', () => {
  const s = { why: "Claude is not signed in on the Hub's computer.", made: 0, computer: 'desk', hello: null, voiced: false, shelved: [], languages: [] } as unknown as LearnState
  const view = (help: 'copy' | 'copy-own' | 'copy-rented') => read(Failed({ s, busy: false, help, copied: false, tries: 0, stillOut: false, onHelp: vi.fn(), onCopy: vi.fn(), onRetry: vi.fn(), onPlay: vi.fn(), onBackTo: vi.fn(), onChange: vi.fn() })).text

  it('the helper message asks which computer first and never carries a login', () => {
    expect(view('copy')).toContain('Which computer is it?')
    expect(view('copy')).not.toContain('Hi, my desk robot')
    expect(view('copy-rented')).toContain('I will give you its login by phone, not in this message.')
    expect(view('copy-own')).toContain('You need to be at that computer.')
    expect(view('copy-own')).toContain('Paste this into a message to them.')
    expect(copyMessage('desk', false)).toContain("At /login pick 'Claude account with subscription'.")
    expect(SIGN_STEPS[2]).toContain("'API usage billing'")
  })

  it('about a minute, and a line when it takes longer', () => {
    const making = (slow: boolean) => read(Making({ s, spoken: 'Greek', slow, busy: false, onPlay: vi.fn(), onBackTo: vi.fn(), onChange: vi.fn() })).text
    expect(WHICH_SUB).toContain('about a minute')
    expect(making(false)).toContain('The first cards take about a minute.')
    expect(making(false)).not.toContain('Taking longer')
    expect(making(true)).toContain('Taking longer than usual. Still working.')
  })
})

describe('U4 a way out when nothing is saved', () => {
  const OTHER = 'Choose another language'
  const state = (shelved: string[]) => ({ why: 'The voice could not be made.', made: 0, computer: 'desk', hello: null, voiced: false, sound: true, mic: true, note: null, step: 'phrases', state: 'failed', shelved, languages: [{ code: 'fr', name: 'French', spoken: 'French' }] }) as unknown as LearnState
  const pages = (s: LearnState, busy: boolean, onChange: () => void) => {
    const f = vi.fn()
    const failed = { s, busy, help: null, copied: false, tries: 0, stillOut: false, onHelp: f, onCopy: f, onRetry: f, onPlay: f, onBackTo: f, onChange }
    return {
      making: read(Making({ s, spoken: 'Greek', busy, onPlay: f, onBackTo: f, onChange })),
      failed: read(Failed(failed)),
      start: read(Start({ s, spoken: 'Greek', busy, onStart: f, onTest: f, onBackTo: f, onChange })),
      folded: read(Failed({ ...failed, folded: true })),
    }
  }
  const named = (v: ReturnType<typeof read>, text: string) => v.buttons.filter((b) => read(b.props.children).text.startsWith(text))

  it.each(['making', 'failed', 'start'] as const)('%s: shown with nothing saved, and calls change', (page) => {
    const onChange = vi.fn()
    const [button] = named(pages(state([]), false, onChange)[page], OTHER)
    expect(button).toBeDefined()
    expect(button.props.disabled).toBe(false)
    button.props.onClick()
    expect(onChange).toHaveBeenCalledOnce()
    expect(named(pages(state([]), true, onChange)[page], OTHER)[0].props.disabled).toBe(true)
  })

  it('one saved: "Go back" instead, off while busy; never on the folded block', () => {
    const saved = pages(state(['fr']), true, vi.fn())
    for (const page of [saved.making, saved.failed, saved.start]) {
      expect(named(page, OTHER)).toHaveLength(0)
      expect(named(page, 'Go back to ')[0].props.disabled).toBe(true)
    }
    expect(named(pages(state([]), false, vi.fn()).folded, OTHER)).toHaveLength(0)
  })
})
