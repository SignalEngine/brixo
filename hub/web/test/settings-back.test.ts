import { describe, expect, it } from 'vitest'
import { deadSettings, settingsPop } from '../src/settings/table'

describe('Back while Settings is open', () => {
  it('is not handled when Settings is closed', () => {
    expect(settingsPop(null, { settings: 'home' })).toBeUndefined()
    expect(settingsPop(null, null)).toBeUndefined()
  })
  it('steps from a page to its group, then the first page, then closes', () => {
    expect(settingsPop('mood', { settings: 'brixo' })).toBe('brixo')
    expect(settingsPop('brixo', { settings: 'home' })).toBe('home')
    expect(settingsPop('home', null)).toBeNull()
    expect(settingsPop('home', { tile: 'fun' })).toBeNull()
  })
})

describe('a history entry with no Settings to show', () => {
  it('is one from before a reload, or any while Settings is closed', () => {
    expect(deadSettings(null, { settings: 'home', load: 1 }, 2)).toBe(true)
    expect(deadSettings('home', { settings: 'home', load: 1 }, 2)).toBe(true)
    expect(deadSettings(null, { settings: 'home', load: 2 }, 2)).toBe(true)
    expect(deadSettings('brixo', { settings: 'home', load: 2 }, 2)).toBe(false)
    expect(deadSettings('home', { tile: 'fun' }, 2)).toBe(false)
    expect(deadSettings('home', null, 2)).toBe(false)
  })
})
