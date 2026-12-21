import { describe, it, expect } from 'vitest'
import { optionLabel, playLabel, settingsPayload } from '../src/voiceView'
import type { Settings } from '../src/types'

const S = { focus_min: '20', voice: 'on', voice_id: '', assistant_name: ' Sam ' } as unknown as Settings

describe('voiceView', () => {
  it('option label joins name and about; bare name when no about', () => {
    expect(optionLabel({ id: 'a', name: 'Lily', about: 'Velvety Actress', preview: null })).toBe('Lily, Velvety Actress')
    expect(optionLabel({ id: 'a', name: 'Zed', about: '', preview: null })).toBe('Zed')
  })
  it('play label names the voice', () => {
    const v = { id: 'a', name: 'Lily', about: '', preview: 'x' }
    expect(playLabel(v, false)).toBe('Play sample of Lily')
    expect(playLabel(v, true)).toBe('Stop sample of Lily')
  })
  it('voice_id is sent only when changed; the name goes up trimmed', () => {
    expect(settingsPayload(S, '').assistant_name).toBe('Sam')
    expect('voice_id' in settingsPayload(S, '')).toBe(false)
    expect('owner_name' in settingsPayload({ ...S, owner_name: 'Sam' }, '')).toBe(false) // the sheet does not edit it: a stale value must not overwrite
    expect('brixo_mood' in settingsPayload({ ...S, brixo_mood: 'grumpy' }, '', 'grumpy')).toBe(false) // unchanged: a voice-set mood is not undone
    expect(settingsPayload({ ...S, brixo_mood: 'rude' }, '', 'grumpy').brixo_mood).toBe('rude')
    expect(settingsPayload(S, 'abcdefghij')).toMatchObject({ focus_min: '20', voice_id: 'abcdefghij' })
  })
})
