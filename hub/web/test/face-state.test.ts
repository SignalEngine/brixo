import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MOODS as SERVER_MOODS } from '../../src/moods'
import { CARD_APPS as SERVER_CARD_APPS } from '../../src/quickCards'
import { CARD_APPS, isCardApp } from '../src/desk/faceState'
import { MOODS, MOOD_HOLD_MS, REACTION_MS, CARD_HOLD_MS, cardHold, cardVisible, faceFor, moodNow, previewFace, previewMood, type DeskState } from '../src/desk/faceState'

const NOON = 12 * 60
const st = (app: DeskState['app'], muted = false): DeskState => ({ app, muted })

describe('faceFor', () => {
  it.each([['waiting', 'idle'], ['listening', 'listening'], ['thinking', 'thinking'], ['speaking', 'talking'], ['nothing', 'nothing'], ['error', 'error'], ['offline', 'offline']] as const)('%s -> %s', (app, face) => {
    expect(faceFor(st(app), NOON)).toBe(face)
  })
  it('muted beats offline and listening', () => {
    expect(faceFor(st('offline', true), NOON)).toBe('muted')
    expect(faceFor(st('listening', true), NOON)).toBe('muted')
    expect(faceFor(st('waiting', true), 23 * 60)).toBe('muted')
  })
  it('offline beats sleepy; active states beat sleepy', () => {
    expect(faceFor(st('offline'), 23 * 60)).toBe('offline')
    expect(faceFor(st('listening'), 23 * 60)).toBe('listening')
    expect(faceFor(st('speaking'), 2 * 60)).toBe('talking')
  })
  it('waiting is sleepy from 22:30 until 07:30', () => {
    expect(faceFor(st('waiting'), 23 * 60)).toBe('sleepy')
    expect(faceFor(st('waiting'), 22 * 60 + 30)).toBe('sleepy')
    expect(faceFor(st('waiting'), 22 * 60 + 29)).toBe('idle')
    expect(faceFor(st('waiting'), 7 * 60 + 29)).toBe('sleepy')
    expect(faceFor(st('waiting'), 7 * 60 + 30)).toBe('idle')
  })
})

describe('moods', () => {
  it('the web list is the server list', () => { expect([...MOODS]).toEqual([...SERVER_MOODS]) })
  const base = { mood: 'proud' as const, app: 'waiting' as const, speakingEndedAt: null, reaction: null, now: 100_000 }
  it('while she speaks: the mood', () => { expect(moodNow({ ...base, app: 'speaking' })).toBe('proud') })
  it('held 4 s after she stops, then gone', () => {
    expect(MOOD_HOLD_MS).toBe(4000)
    expect(moodNow({ ...base, speakingEndedAt: base.now - 3999 })).toBe('proud')
    expect(moodNow({ ...base, speakingEndedAt: base.now - 4000 })).toBeNull()
  })
  it('no mood from Hub: none', () => { expect(moodNow({ ...base, mood: null, app: 'speaking' })).toBeNull() })
  it('a day reaction shows for 3 s, only while waiting', () => {
    expect(REACTION_MS).toBe(3000)
    const reaction = { mood: 'excited' as const, at: base.now - 2999 }
    expect(moodNow({ ...base, mood: null, reaction })).toBe('excited')
    expect(moodNow({ ...base, mood: null, reaction: { ...reaction, at: base.now - 3000 } })).toBeNull()
    expect(moodNow({ ...base, mood: null, app: 'listening', reaction })).toBeNull()
  })
  it('a held reply mood wins over a reaction', () => {
    expect(moodNow({ ...base, speakingEndedAt: base.now - 1000, reaction: { mood: 'excited', at: base.now - 10 } })).toBe('proud')
  })
})

describe('preview moods (?face=<mood> in a plain browser)', () => {
  it('a mood draws the idle face with that mood', () => {
    expect(previewFace('?desk=1&face=proud', false)).toBe('idle'); expect(previewMood('?desk=1&face=proud', false)).toBe('proud')
  })
  it('thinking and sleepy are faces first: no preview mood', () => {
    expect(previewFace('?face=thinking', false)).toBe('thinking'); expect(previewMood('?face=thinking', false)).toBeNull()
    expect(previewFace('?face=sleepy', false)).toBe('sleepy'); expect(previewMood('?face=sleepy', false)).toBeNull()
  })
  it('ignored with the app present, and for unknown values', () => {
    expect(previewMood('?face=proud', true)).toBeNull(); expect(previewFace('?face=proud', true)).toBeNull()
    expect(previewMood('?face=dancing', false)).toBeNull()
  })
})

describe('cardVisible', () => {
  const NOW = 100_000
  it('held 8 s after she stops talking', () => {
    expect(CARD_HOLD_MS).toBe(8000)
    expect(cardVisible({ shownAt: NOW - 20_000, speakingEndedAt: NOW - 7999, dismissed: false, now: NOW })).toBe(true)
    expect(cardVisible({ shownAt: NOW - 20_000, speakingEndedAt: NOW - 8000, dismissed: false, now: NOW })).toBe(false)
  })
  it('dismissed is gone at once', () => { expect(cardVisible({ shownAt: NOW, speakingEndedAt: NOW, dismissed: true, now: NOW })).toBe(false) })
  it('a card with no speaking: 8 s from when it was shown', () => {
    expect(cardVisible({ shownAt: NOW - 7999, speakingEndedAt: null, dismissed: false, now: NOW })).toBe(true)
    expect(cardVisible({ shownAt: NOW - 8000, speakingEndedAt: null, dismissed: false, now: NOW })).toBe(false)
  })
  it('a card shown after an older reply ended counts from the card', () => {
    expect(cardVisible({ shownAt: NOW - 1000, speakingEndedAt: NOW - 60_000, dismissed: false, now: NOW })).toBe(true)
  })
  it('a card with its own hold (the quiet-mode reply) stays that long', () => {
    expect(cardVisible({ shownAt: NOW - 11_999, speakingEndedAt: null, dismissed: false, now: NOW, holdMs: 12_000 })).toBe(true)
    expect(cardVisible({ shownAt: NOW - 12_000, speakingEndedAt: null, dismissed: false, now: NOW, holdMs: 12_000 })).toBe(false)
  })
  it('a ding caption holds exactly 3 s, the same number Hub sends', () => {
    expect(cardHold({ holdMs: 3000 })).toBe(3000)
    expect(cardHold({ holdMs: 2999 })).toBe(8000)
    expect(readFileSync(new URL('../../src/deskCards.ts', import.meta.url), 'utf8')).toContain('export const CAPTION_MS = 3000')
  })
  it('cardHold: the card\'s own holdMs from 8 s to 30 s, else 8 s', () => {
    expect([cardHold({ holdMs: 12_000 }), cardHold({}), cardHold({ holdMs: 500 }), cardHold({ holdMs: 999_999 }), cardHold({ holdMs: 'x' })]).toEqual([12_000, 8000, 8000, 8000, 8000])
  })
})

describe('app cards', () => {
  it('the web app list is the server list', () => { expect([...CARD_APPS]).toEqual([...SERVER_CARD_APPS]) })
  it('isCardApp knows the list and nothing else', () => { expect(isCardApp('spa')).toBe(true); expect(isCardApp('banana')).toBe(false); expect(isCardApp(undefined)).toBe(false) })
})
