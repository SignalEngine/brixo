import { describe, expect, it } from 'vitest'
import { heardNote } from '../src/stack.js'

describe('heardNote: spoken tells to a Claude session', () => {
  it('a spoken sentence gets the mishearing note', () => {
    const out = heardNote('merge the brixo pull request now')
    expect(out.startsWith('merge the brixo pull request now\n')).toBe(true)
    expect(out).toMatch(/speech-to-text can mishear/)
  })
  it('a short menu answer stays bare', () => {
    for (const t of ['1', 'yes', 'option two', ' go ahead now ']) expect(heardNote(t)).toBe(t)
  })
})
