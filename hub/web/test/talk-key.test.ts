import { describe, expect, it } from 'vitest'
import { keyLook } from '../src/talk/TalkScreen'
import { initialView, talkView, type TalkView } from '../src/talk/talkView'

const v = (o: Partial<TalkView>): TalkView => ({ ...initialView(), ...o })

describe('keyLook: the big hold-to-talk key', () => {
  it('connecting waits, whether or not the key is down', () => {
    expect(keyLook(v({ state: 'connecting' }), false)).toEqual({ cls: 'wait', label: 'Connecting' })
    expect(keyLook(v({ state: 'connecting' }), true)).toEqual({ cls: 'wait', label: 'Connecting' })
  })
  it('ended offers Talk again', () => { expect(keyLook(v({ state: 'ended' }), false)).toEqual({ cls: '', label: 'Talk again' }) })
  it('held is Listening with the ring on, in every live state', () => {
    for (const state of ['listening', 'speaking', 'thinking'] as const) expect(keyLook(v({ state }), true)).toEqual({ cls: 'on', label: 'Listening' })
    expect(keyLook(v({ state: 'listening', acting: true }), true)).toEqual({ cls: 'on', label: 'Listening' })
  })
  it('while she speaks the key says Hold to cut in', () => { expect(keyLook(v({ state: 'speaking' }), false)).toEqual({ cls: 'her', label: 'Hold to cut in' }) })
  it('thinking or acting is One sec', () => {
    expect(keyLook(v({ state: 'thinking' }), false)).toEqual({ cls: 'wait', label: 'One sec' })
    expect(keyLook(v({ state: 'listening', acting: true }), false)).toEqual({ cls: 'wait', label: 'One sec' })
  })
  it('just let go, before Hub starts thinking, is One sec', () => { expect(keyLook(v({ state: 'listening' }), false, true)).toEqual({ cls: 'wait', label: 'One sec' }) })
  it('otherwise Hold to talk', () => { expect(keyLook(v({ state: 'listening' }), false)).toEqual({ cls: '', label: 'Hold to talk' }) })
})

describe('talkView: a name question', () => {
  it('keeps the name flag so the screen shows the key, not Yes and No', () => {
    expect(talkView(v({ state: 'listening' }), { type: 'ask', id: 3, text: 'What should I call it?', name: true }).ask).toEqual({ id: 3, text: 'What should I call it?', name: true })
    expect(talkView(v({ state: 'listening' }), { type: 'ask', id: 4, text: 'Send it?' }).ask).toEqual({ id: 4, text: 'Send it?' })
  })
})

describe('keyLook: a name question', () => {
  const ask = { id: 3, text: 'What should I call it?', name: true }
  it('invites a name once she has finished asking, even while the action runs', () => {
    expect(keyLook(v({ state: 'listening', acting: true, ask }), false)).toEqual({ cls: '', label: 'Hold to say a name' })
  })
  it('waits while she is still asking, so a press cannot cancel the question', () => {
    expect(keyLook(v({ state: 'speaking', acting: true, ask }), false)).toEqual({ cls: 'wait', label: 'One sec' })
    expect(keyLook(v({ state: 'listening', ask }), false, true)).toEqual({ cls: 'wait', label: 'One sec' })
  })
})
