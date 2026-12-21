import { describe, it, expect } from 'vitest'
import { TALK_PROMPT } from '../src/ai.js'
import { MOODS } from '../src/moods.js'

describe('TALK_PROMPT personality pack', () => {
  it('lists every mood the face knows', () => {
    const list = TALK_PROMPT.match(/Mood tags: ([^.]*)\./)![1] // the list itself, not the usage notes after it
    for (const m of MOODS) expect(list, m).toContain(`[${m}]`)
  })
  it('carries the variety, humour and memory-slot rules, and marks examples as format only', () => {
    expect(TALK_PROMPT).toMatch(/if your last reply was a joke, sympathy or a question back, make this one a different kind/)
    expect(TALK_PROMPT).toMatch(/Humour only when the talk is casual or he jokes first/)
    expect(TALK_PROMPT).toMatch(/only when what he just said opens the door to it.*never at a goodbye/)
    expect(TALK_PROMPT).toMatch(/Examples, for the format only \(never reuse their words\)/)
  })
})
