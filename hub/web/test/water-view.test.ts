import { describe, expect, it } from 'vitest'
import { LIFE_PAGES, TILE_IDS, tiles, type Extras } from '../src/homeView'
import type { Today, Water } from '../src/types'
import { extrasText, litres, paceText, pct, waterKeys } from '../src/waterView'

const x: Extras = { now: Date.parse('2026-10-31T10:00:00Z'), mail: 3, sessions: 2 }
const today = (water?: Water) => ({ side: 'life', logs: [], kcalToday: 0, tasks: [], reminders: [], water } as unknown as Today)
const w = (o: Partial<Water> = {}): Water => ({ ml: 600, goal: 2500, glass: 300, byNow: 1250, lastId: 1, ...o })

describe('water tile', () => {
  it('sits third, between sleep and today, with its own page', () => {
    expect(TILE_IDS.life).toEqual(['food', 'sleep', 'water', 'today', 'reminders', 'spa', 'hoover', 'heaters', 'music', 'mail', 'russian', 'read', 'engineer', 'history'])
    expect(LIFE_PAGES.water).toEqual(['water'])
  })
  it('big litres, small goal', () => {
    const t = tiles(today(w()), 'life', x).find((k) => k.id === 'water')!
    expect(t).toMatchObject({ label: 'Water', big: '0.6 L', small: 'of 2.5 L' })
  })
  it('before the server sends water, shows 0 L of the default goal', () => {
    expect(tiles(today(), 'life', x).find((k) => k.id === 'water')).toMatchObject({ big: '0 L', small: 'of 2 L' })
  })
  it('follows a changed goal', () => {
    expect(tiles(today(w({ ml: 1250, goal: 3000 })), 'life', x).find((k) => k.id === 'water')).toMatchObject({ big: '1.25 L', small: 'of 3 L' })
  })
})

describe('water view', () => {
  it('litres drops the trailing zero', () => { expect(litres(2500)).toBe('2.5'); expect(litres(1250)).toBe('1.25'); expect(litres(2000)).toBe('2'); expect(litres(0)).toBe('0') })
  it('pace', () => {
    expect(paceText(w({ ml: 1250 }))).toBe('On track')
    expect(paceText(w({ ml: 1500 }))).toBe('On track')
    expect(paceText(w({ ml: 750 }))).toBe('500 ml behind')
  })
  it('pct clamps', () => { expect(pct(1250, 2500)).toBe(50); expect(pct(9000, 2500)).toBe(100); expect(pct(-5, 2500)).toBe(0); expect(pct(5, 0)).toBe(0) })
  it('keys: half glass, glass, 500', () => {
    expect(waterKeys(300)).toEqual([{ label: '+½ glass', ml: 150 }, { label: '+Glass', ml: 300 }, { label: '+500 ml', ml: 500 }])
    expect(waterKeys(250)[0].ml).toBe(125)
    expect(waterKeys(75)[0].ml).toBe(38)
  })
})

describe('extrasText when the doctor limit caps the goal', () => {
  it('says it is capped', () => expect(extrasText({ ml: 0, goal: 1500, base: 2000, extras: [{ why: 'heat', ml: 500 }], heatC: 31, glass: 300, byNow: 0, lastId: null })).toBe('Hot day +500 · capped at 1.5 L'))
  it('no cap line when the extras are all counted', () => expect(extrasText({ ml: 0, goal: 2400, base: 2000, extras: [{ why: 'gym', ml: 400 }], heatC: null, glass: 300, byNow: 0, lastId: null })).toBe('Gym +400'))
})

describe('extrasText with no extras', () => {
  it('names the base', () => expect(extrasText({ ml: 0, goal: 2000, base: 2000, extras: [], heatC: 11, glass: 300, byNow: 0, lastId: null })).toBe('Base 2 L, no gym or heat extra today'))
  it('names a limit below the base', () => expect(extrasText({ ml: 0, goal: 1500, base: 2000, extras: [], heatC: null, glass: 300, byNow: 0, lastId: null })).toBe('Your limit, 1.5 L'))
  it('nothing before the server answers', () => expect(extrasText({ ml: 0, goal: 2000, glass: 300, byNow: 0, lastId: null })).toBe(''))
})
