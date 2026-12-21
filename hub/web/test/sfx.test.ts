import { describe, it, expect } from 'vitest'
import { soundAllowed } from '../src/game/sfx'

const at = (iso: string) => new Date(iso)
describe('soundAllowed (London time)', () => {
  it('GMT winter: 21:59 on, 22:00 off, 06:59 off, 07:00 on', () => {
    expect(soundAllowed(at('2026-12-10T21:59:00Z'), false, null)).toBe(true)
    expect(soundAllowed(at('2026-12-10T22:00:00Z'), false, null)).toBe(false)
    expect(soundAllowed(at('2026-12-11T06:59:00Z'), false, null)).toBe(false)
    expect(soundAllowed(at('2026-12-11T07:00:00Z'), false, null)).toBe(true)
  })
  it('BST summer: London 22:00 is 21:00 UTC', () => {
    expect(soundAllowed(at('2026-07-10T20:59:00Z'), false, null)).toBe(true)
    expect(soundAllowed(at('2026-07-10T21:00:00Z'), false, null)).toBe(false)
    expect(soundAllowed(at('2026-07-11T05:59:00Z'), false, null)).toBe(false)
    expect(soundAllowed(at('2026-07-11T06:00:00Z'), false, null)).toBe(true)
  })
  it('muted is always off', () => { expect(soundAllowed(at('2026-12-10T12:00:00Z'), true, null)).toBe(false) })
  it('bed_by 21:30 goes quiet from 21:00', () => {
    expect(soundAllowed(at('2026-12-10T20:59:00Z'), false, '21:30')).toBe(true)
    expect(soundAllowed(at('2026-12-10T21:00:00Z'), false, '21:30')).toBe(false)
  })
  it('bed_by 23:30 is off from 23:00, bed_by 00:30 is off from 00:00', () => {
    expect(soundAllowed(at('2026-12-10T23:00:00Z'), false, '23:30')).toBe(false)
    expect(soundAllowed(at('2026-12-11T00:00:00Z'), false, '00:30')).toBe(false)
  })
  it('a bed_by quest does not silence the afternoon', () => {
    expect(soundAllowed(at('2026-12-10T14:00:00Z'), false, '00:30')).toBe(true)
    expect(soundAllowed(at('2026-12-10T14:00:00Z'), false, '23:30')).toBe(true)
  })
})

import { vi } from 'vitest'
import { play, buzz, setMuted } from '../src/game/sfx'
describe('muted means no Audio and no buzz at all', () => {
  it('play and buzz do nothing when muted', () => {
    const made = vi.fn(); const vib = vi.fn()
    vi.stubGlobal('Audio', class { constructor() { made() } })
    vi.stubGlobal('navigator', { vibrate: vib })
    setMuted(true)
    play('level'); buzz([30])
    expect(made).not.toHaveBeenCalled(); expect(vib).not.toHaveBeenCalled()
    setMuted(false); vi.unstubAllGlobals()
  })
})
