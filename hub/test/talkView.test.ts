import { describe, expect, it } from 'vitest'
import { initialView, talkView, type TalkMsg, type TalkView } from '../web/src/talk/talkView.js'

const run = (...ms: TalkMsg[]): TalkView => ms.reduce(talkView, initialView())

describe('talkView', () => {
  it('a visemes message (the desk robot\'s mouth shapes) changes nothing', () => {
    const before = run({ type: 'ready' }, { type: 'state', state: 'speaking' }, { type: 'clause', turn: 1, text: 'Mum.' })
    expect(talkView(before, { type: 'visemes' })).toBe(before)
  })
  it('starts connecting; ready means listening', () => {
    expect(initialView().state).toBe('connecting')
    expect(run({ type: 'ready' }).state).toBe('listening')
  })
  it('state follows the server', () => {
    expect(run({ type: 'ready' }, { type: 'state', state: 'thinking' }).state).toBe('thinking')
    expect(run({ type: 'state', state: 'speaking' }).state).toBe('speaking')
  })
  it('you keeps his latest words, interim or final', () => {
    expect(run({ type: 'you', text: 'add mi', final: false }, { type: 'you', text: 'add milk', final: true }).you).toBe('add milk')
  })
  it('clauses of one turn join; a new turn replaces lily', () => {
    const one = run({ type: 'clause', turn: 1, text: 'Hello Robin.' }, { type: 'clause', turn: 1, text: 'How are you' })
    expect(one.lily).toBe('Hello Robin. How are you')
    expect(talkView(one, { type: 'clause', turn: 2, text: 'Fine.' }).lily).toBe('Fine.')
  })
  it('acting then actDone gives the result; empty text gives none', () => {
    const a = run({ type: 'acting' })
    expect(a).toMatchObject({ acting: true, result: null })
    expect(talkView(a, { type: 'actDone', text: 'Added milk.' })).toMatchObject({ acting: false, result: 'Added milk.' })
    expect(talkView(a, { type: 'actDone', text: '' })).toMatchObject({ acting: false, result: null })
  })
  it('his next words clear the result and any old error, interim or final', () => {
    const v = run({ type: 'actDone', text: 'Added milk.' }, { type: 'error', message: 'Voice failed' })
    expect(talkView(v, { type: 'you', text: 'and', final: false })).toMatchObject({ result: null, error: null, you: 'and' })
    expect(talkView(run({ type: 'error', message: 'Voice failed' }), { type: 'clause', turn: 2, text: 'Hello.' }).error).toBeNull()
  })
  it('the end says why, keeps an earlier error, and a plain End says nothing', () => {
    expect(run({ type: 'ended', reason: 'error' }).error).toBe('Lost the connection.')
    expect(run({ type: 'error', message: 'Daily voice limit reached' }, { type: 'ended', reason: 'cap' }).error).toBe('Daily voice limit reached')
    expect(run({ type: 'ended', reason: 'end' }).error).toBeNull()
    expect(run({ type: 'ended', reason: 'silence' }, { type: 'ended' }).error).toBe('Ended after a quiet spell.')
  })
  it('a second action still queued keeps the chip on', () => {
    expect(run({ type: 'acting' }, { type: 'acting' }, { type: 'actDone', text: 'One.', more: true })).toMatchObject({ acting: true, result: 'One.' })
  })
  it('a new acting clears the old result', () => {
    expect(run({ type: 'actDone', text: 'old' }, { type: 'acting' }).result).toBeNull()
  })
  it('ask sets the question; asked clears only the same id', () => {
    const v = run({ type: 'ask', id: 3, text: 'Start it?' })
    expect(v.ask).toEqual({ id: 3, text: 'Start it?' })
    expect(talkView(v, { type: 'asked', id: 2 }).ask).toEqual({ id: 3, text: 'Start it?' })
    expect(talkView(v, { type: 'asked', id: 3 }).ask).toBeNull()
  })
  it('error is kept', () => { expect(run({ type: 'error', message: 'Voice failed' }).error).toBe('Voice failed') })
  it('ended closes the screen, drops ask and acting, and nothing changes after', () => {
    const v = run({ type: 'acting' }, { type: 'ask', id: 1, text: 'q' }, { type: 'ended', reason: 'end' })
    expect(v).toMatchObject({ state: 'ended', acting: false, ask: null })
    expect(talkView(v, { type: 'state', state: 'listening' })).toBe(v)
    expect(talkView(v, { type: 'you', text: 'x', final: true })).toBe(v)
  })
  it('audio-only messages change nothing', () => {
    const v = run({ type: 'ready' })
    for (const type of ['duck', 'restore', 'flush', 'timing', 'turnDone'] as const) expect(talkView(v, { type })).toBe(v)
  })
})

import { turnRows } from '../web/src/talk/talkView.js'
import { NO_MEMORY, forgetLabel } from '../web/src/memoryView.js'

describe('turnRows', () => {
  const T = (source: any, who: any, text: string) => ({ at: '2026-10-31T10:00:00Z', source, who, text })
  it('the name setting labels her rows', () => {
    expect(turnRows([{ at: 'x', source: 'app', who: 'lily', text: 'hi' }], 12, 'Sam')[0].who).toBe('Sam')
  })
  it('You/Brixo labels, a source tag only for telegram and session turns, oldest first, last 12', () => {
    expect(turnRows([T('telegram', 'james', 'a'), T('talk', 'lily', 'b'), T('app', 'james', 'c'), T('say', 'lily', 'd')])).toEqual([
      { who: 'You', text: 'a', tag: 'on Telegram' }, { who: 'Brixo', text: 'b', tag: null },
      { who: 'You', text: 'c', tag: null }, { who: 'Brixo', text: 'd', tag: 'from a session' },
    ])
    expect(turnRows(Array.from({ length: 20 }, (_, i) => T('talk', 'james', `t${i}`))).map((r) => r.text)[0]).toBe('t8')
  })
  it('a failed or odd fetch shows nothing', () => {
    expect(turnRows(null)).toEqual([])
    expect(turnRows(undefined)).toEqual([])
    expect(turnRows({} as any)).toEqual([])
    expect(turnRows([T('weird', 'james', 'x')])[0].tag).toBeNull()
  })
})

describe('memory view', () => {
  it('empty text and the accessible delete label', () => {
    expect(NO_MEMORY).toBe('Nothing yet. Tell Brixo a fact and tap Remember.')
    expect(forgetLabel('a glass of water is 300 ml')).toBe('Forget: a glass of water is 300 ml')
  })
})
