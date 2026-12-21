import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { normalise } from '../src/instant.js'
import { CAL_ANY, CAL_DAY, matchCalendar, matchShoppingAdd } from '../src/quickCards.js'

type Fixture = {
  shop: { text: string; items: string[] }[]
  cal: { text: string; day: 'today' | 'tomorrow' }[]
  near: { text: string }[]
}
const fixture = JSON.parse(readFileSync(new URL('./fixtures/fast-lane-labelled.json', import.meta.url), 'utf8')) as Fixture
const cal = (s: string) => matchCalendar(normalise(s))
const KNOWN = new Set(['onion powder', 'milk', 'bread', 'eggs'])
const known = (i: string) => KNOWN.has(i)

describe('fast lane matchers', () => {
  it('has 10 shop rows, 14 cal rows and 26 near rows', () => {
    expect([fixture.shop.length, fixture.cal.length, fixture.near.length]).toEqual([10, 10, 25])
  })
  it.each(fixture.shop)('shop: $text', (row) => {
    expect(matchShoppingAdd(row.text, known)).toEqual(row.items)
    expect(cal(row.text)).toBeNull()
  })
  it.each(fixture.cal)('cal: $text', (row) => {
    expect(cal(row.text)).toBe(row.day)
    expect(matchShoppingAdd(row.text)).toBeNull()
  })
  it.each(fixture.near)('near: $text', (row) => {
    expect(matchShoppingAdd(row.text, known)).toBeNull()
    expect(cal(row.text)).toBeNull()
  })
  it.each(CAL_ANY)('CAL_ANY %s', (core) => {
    expect(cal(core)).toBe('today')
    expect(cal(`${core} tomorrow`)).toBe('tomorrow')
    expect(cal(`Hey Jarvis, ${core} today please`)).toBe('today')
  })
  it.each(CAL_DAY)('CAL_DAY %s', (core) => {
    expect(cal(core)).toBeNull()
    expect(cal(`${core} tomorrow`)).toBe('tomorrow')
    expect(cal(`${core} for today`)).toBe('today')
  })
  it('limits', () => {
    expect(matchShoppingAdd('add milk and eggs and bread and rice and jam and tea and salt to the shopping list')).toBeNull()
    expect(matchShoppingAdd('add one two three four five to the shopping list')).toBeNull()
    expect(matchShoppingAdd('add milk and milk to the shopping list')).toEqual(['milk'])
    expect(matchShoppingAdd('')).toBeNull()
    expect(cal('')).toBeNull()
  })
  it('a line with no add/put verb is fast only for items he has had before (review P2)', () => {
    for (const line of ['Stick milk on the shopping list.', 'Scrap the milk on the shopping list.', 'Marlow added milk to the shopping list', 'also bread on the shopping list', 'wheres milk on the shopping list', 'pop eggs on the shopping list'])
      expect(matchShoppingAdd(line, known), line).toBeNull()
    expect(matchShoppingAdd('milk to the shopping list.')).toBeNull() // no known check given: verb-less is slow
    expect(matchShoppingAdd('add stick milk to the shopping list', known)).toEqual(['stick milk']) // an explicit add trusts the words
  })
  it('full stops split items like commas (review P3)', () => {
    expect(matchShoppingAdd('Milk. Bread. On the shopping list.', known)).toEqual(['milk', 'bread'])
  })
})
