import { describe, expect, it } from 'vitest'
import { MOODS, moodOfVoice, splitMood, stripMoodTags } from '../src/moods.js'

describe('splitMood', () => {
  it('takes a leading mood tag and keeps the other tags', () => {
    expect(splitMood('[proud] ')).toEqual({ mood: 'proud', rest: '' })
    expect(splitMood('[excited] [warm] ')).toEqual({ mood: 'excited', rest: '[warm] ' })
  })
  it('leaves an unknown tag alone', () => { expect(splitMood('[banana] ')).toEqual({ mood: null, rest: '[banana] ' }) })
  it('no tag: no mood', () => { expect(splitMood('')).toEqual({ mood: null, rest: '' }) })
})

describe('moodOfVoice', () => {
  it('maps the first voice tag to a mood', () => {
    expect(moodOfVoice('[concerned] Hmm.')).toBe('worried')
    expect(moodOfVoice('[warm] Nice.')).toBe('happy')
    expect(moodOfVoice('[gently] Rough night.')).toBe('sorry')
    expect(moodOfVoice('[whispers] A secret.')).toBe('calm')
  })
  it('no tag or an unknown tag is calm', () => {
    expect(moodOfVoice('No tag.')).toBe('calm')
    expect(moodOfVoice('[banana] What.')).toBe('calm')
  })
})

describe('stripMoodTags', () => {
  it('removes mood tags that are not voice tags, keeps voice tags', () => {
    expect(stripMoodTags('[proud] [warm] Ten thousand.')).toBe('[warm] Ten thousand.')
    expect(stripMoodTags('[excited] Wow. [Sorry] Oops.')).toBe('[excited] Wow. Oops.')
  })
  it('removes a [dead] tag: it is a face mood, never a voice tag', () => { expect(stripMoodTags('[dead] [laughs] Stop it.')).toBe('[laughs] Stop it.') })
})

it('has the eleven moods', () => { expect(MOODS).toEqual(['happy', 'proud', 'excited', 'calm', 'thinking', 'curious', 'surprised', 'sorry', 'worried', 'sleepy', 'dead']) })
