import { describe, it, expect } from 'vitest'
import { normalizeActions, normalizeMeal } from '../src/ai.js'

const keys = new Set(['log_1', 'task_2'])

describe('model output normalisation', () => {
  it('actions: keeps well-formed ones in order, drops the rest', () => {
    const raw = { actions: [
      { type: 'task', title: ' call Dave ', side: 'work', lane: 'client' },
      { type: 'task', title: 'buy milk', side: 'life', lane: 'own' },
      { type: 'task', title: '', side: 'work' },
      { type: 'task', title: 'x', side: 'mars' },
      { type: 'habit', name: 'legs' },
      { type: 'metric', name: 'weight', value: 82, unit: null },
      { type: 'metric', name: 'weight', value: 'heavy' },
      { type: 'meal', description: 'toast', kcal: 200 },
      { type: 'meal', description: 'air', kcal: null },
      { type: 'note', text: 'hi' },
      { type: 'unclear', question: 'Which?' },
      { type: 'bogus' }, null, 7,
    ] }
    expect(normalizeActions(raw, keys)).toEqual([
      { type: 'task', title: 'call Dave', side: 'work', lane: 'client', important: false },
      { type: 'task', title: 'buy milk', side: 'life', lane: null, important: false },
      { type: 'habit', name: 'legs' },
      { type: 'metric', name: 'weight', value: 82, unit: 'kg' },
      { type: 'meal', description: 'toast', kcal: 200, proteinG: 0, carbsG: 0, fatG: 0, alcoholUnits: null },
      { type: 'note', text: 'hi', side: 'life' },
      { type: 'unclear', question: 'Which?' },
    ])
  })

  it('note keeps its side; a missing or bad side defaults to life', () => {
    expect(normalizeActions({ actions: [
      { type: 'note', text: 'a', side: 'work' }, { type: 'note', text: 'b', side: 'mars' }, { type: 'note', text: 'c' },
    ] }, keys)).toEqual([
      { type: 'note', text: 'a', side: 'work' }, { type: 'note', text: 'b', side: 'life' }, { type: 'note', text: 'c', side: 'life' },
    ])
  })

  it('idea / link / question / stop: well-formed kept, the rest dropped; link url must be http(s)', () => {
    expect(normalizeActions({ actions: [
      { type: 'idea', text: ' gym tracker ', side: 'work' },
      { type: 'idea', text: 'no side' },
      { type: 'idea', text: '', side: 'life' },
      { type: 'link', url: 'https://a.test/x', side: 'life' },
      { type: 'link', url: ' http://a.test ', side: 'work' },
      { type: 'link', url: 'javascript:alert(1)', side: 'life' },
      { type: 'link', url: 'ftp://a.test', side: 'life' },
      { type: 'link', url: 'not a url', side: 'life' },
      { type: 'link', url: 'https://a.test', side: null },
      { type: 'question', text: 'what was that gym idea?' },
      { type: 'question', text: '' },
      { type: 'stop' },
    ] }, keys)).toEqual([
      { type: 'idea', text: 'gym tracker', side: 'work' },
      { type: 'link', url: 'https://a.test/x', side: 'life' },
      { type: 'link', url: 'http://a.test/', side: 'work' },
      { type: 'question', text: 'what was that gym idea?' },
      { type: 'stop' },
    ])
  })

  it('done needs a shown task key; start takes a shown task key and/or a lane', () => {
    expect(normalizeActions({ actions: [
      { type: 'done', key: 'task_2' }, { type: 'done', key: 'log_1' }, { type: 'done', key: 'task_9' }, { type: 'done' },
      { type: 'start', key: 'task_2', lane: null },
      { type: 'start', key: null, lane: 'own' },
      { type: 'start', key: null, lane: null },
      { type: 'start', key: 'task_9', lane: 'client' },
      { type: 'start', key: 'log_1', lane: null },
      { type: 'start', key: null, lane: 'bad' },
    ] }, keys)).toEqual([
      { type: 'done', key: 'task_2' },
      { type: 'start', key: 'task_2', lane: null },
      { type: 'start', key: null, lane: 'own' },
      { type: 'start', key: null, lane: null },
      { type: 'start', key: null, lane: null }, // bad lane -> null
    ])
  })

  it('remove / correct with unknown keys or bad values are dropped', () => {
    const raw = { actions: [
      { type: 'remove', key: 'log_1' }, { type: 'remove', key: 'log_9' }, { type: 'remove' },
      { type: 'correct', key: 'task_2', field: 'side', to: 'work' },
      { type: 'correct', key: 'task_2', field: 'lane', to: 'work' },
      { type: 'correct', key: 'task_9', field: 'side', to: 'work' },
      { type: 'correct', key: 'task_2', field: 'kcal', to: '1' },
    ] }
    expect(normalizeActions(raw, keys)).toEqual([
      { type: 'remove', key: 'log_1' },
      { type: 'correct', key: 'task_2', field: 'side', to: 'work' },
    ])
  })

  it('garbage input gives no actions', () => {
    expect(normalizeActions(undefined, keys)).toEqual([])
    expect(normalizeActions({ actions: 'x' }, keys)).toEqual([])
  })

  it('meal: no kcal -> null, full meal, defaults', () => {
    expect(normalizeMeal({ kcal: null })).toBeNull()
    expect(normalizeMeal({ description: 'pasta', kcal: 700, proteinG: 25, carbsG: 90, fatG: 20 })).toEqual({ description: 'pasta', kcal: 700, proteinG: 25, carbsG: 90, fatG: 20, alcoholUnits: null })
    expect(normalizeMeal({ kcal: 300 })).toEqual({ description: 'meal', kcal: 300, proteinG: 0, carbsG: 0, fatG: 0, alcoholUnits: null })
  })

  it('negative kcal, protein or metric values are dropped', () => {
    expect(normalizeMeal({ kcal: -500 })).toBeNull()
    expect(normalizeMeal({ kcal: 300, proteinG: -5 })).toMatchObject({ kcal: 300, proteinG: 0 })
    expect(normalizeActions({ actions: [{ type: 'metric', name: 'weight', value: -82, unit: 'kg' }] }, keys)).toEqual([])
  })

  describe('reminder', () => {
    const NOW = '2026-10-29T13:20:00.000Z'
    const n = (a: object) => normalizeActions({ actions: [{ type: 'reminder', text: 'call mum', side: 'life', lane: 'own', kind: 'ping', at: null, days: null, time: null, ...a }] }, keys, NOW)

    it('one-off with a future London time; lane dropped on life', () => {
      expect(n({ at: '2026-10-30 09:00' })).toEqual([{ type: 'reminder', text: 'call mum', side: 'life', lane: null, kind: 'ping', at: '2026-10-30 09:00', repeat: null }])
    })
    it('repeat with valid days/time; duplicate days collapsed; work keeps lane; kind task', () => {
      expect(n({ side: 'work', lane: 'own', kind: 'task', days: ['mon', 'mon', 'tue'], time: '08:00' })).toEqual([
        { type: 'reminder', text: 'call mum', side: 'work', lane: 'own', kind: 'task', at: null, repeat: { days: ['mon', 'tue'], time: '08:00' } }])
    })
    it('rejects bad days, bad time, past or malformed at', () => {
      expect(n({ days: ['mon', 'funday'], time: '08:00' })).toEqual([])
      expect(n({ days: [], time: '08:00' })).toEqual([])
      expect(n({ days: ['mon'], time: '8am' })).toEqual([])
      expect(n({ days: ['mon'], time: '25:00' })).toEqual([])
      expect(n({ at: '2026-10-29 13:00' })).toEqual([]) // past (now is 13:20 London)
      expect(n({ at: '2026-10-29 13:20' })).toEqual([]) // not strictly future
      expect(n({ at: 'tomorrow 9am' })).toEqual([])
      expect(n({ at: '2026-13-45 09:00' })).toEqual([])
      expect(n({})).toEqual([])
    })
    it('bad repeat falls back to a valid future at; unknown kind is a ping; no side/text drops it', () => {
      expect(n({ at: '2026-11-01 09:00', days: ['xx'], time: '08:00', kind: 'weird' })).toMatchObject([{ kind: 'ping', at: '2026-11-01 09:00', repeat: null }])
      expect(n({ side: null, at: '2026-11-01 09:00' })).toEqual([])
      expect(n({ text: ' ', at: '2026-11-01 09:00' })).toEqual([])
    })
  })

  describe('heater', () => {
    const n = (a: object) => normalizeActions({ actions: [{ type: 'heater', ...a }] }, keys, '2026-11-14T10:00:00.000Z')
    it('a named heater with a temperature', () => expect(n({ name: ' main bedroom ', heaterTemp: 21.4 })).toEqual([{ type: 'heater', name: 'main bedroom', on: null, temp: 21, mode: null }]))
    it('on and mode pass through', () => expect(n({ name: 'living room', heaterOn: true, heaterMode: 'Low' })).toEqual([{ type: 'heater', name: 'living room', on: true, temp: null, mode: 'Low' }]))
    it('no name means all heaters, only for off', () => {
      expect(n({ name: null, heaterOn: false })).toEqual([{ type: 'heater', name: null, on: false, temp: null, mode: null }])
      for (const x of [{ heaterOn: true }, { heaterTemp: 21 }, { heaterMode: 'High' }]) expect(n({ name: null, ...x })).toEqual([])
    })
    it('nothing to set is dropped', () => expect(n({ name: 'bedroom 2' })).toEqual([]))
    it('a bad mode is ignored', () => expect(n({ name: 'bedroom 2', heaterOn: true, heaterMode: 'Mid' })).toEqual([{ type: 'heater', name: 'bedroom 2', on: true, temp: null, mode: null }]))
  })

  describe('music', () => {
    const n = (a: object) => normalizeActions({ actions: [{ type: 'music', ...a }] }, keys, '2026-11-15T10:00:00.000Z')
    it('"play some jazz"', () => expect(n({ cmd: 'play', query: ' jazz ' })).toEqual([{ type: 'music', cmd: 'play', query: 'jazz', volume: null }]))
    it('"skip" and "pause" carry no query', () => {
      expect(n({ cmd: 'next', query: 'x' })).toEqual([{ type: 'music', cmd: 'next', query: null, volume: null }])
      expect(n({ cmd: 'pause' })).toEqual([{ type: 'music', cmd: 'pause', query: null, volume: null }])
    })
    it('volume is rounded and kept within 0 to 100; without a level it is dropped', () => {
      expect(n({ cmd: 'volume', volume: 140.2 })).toEqual([{ type: 'music', cmd: 'volume', query: null, volume: 100 }])
      expect(n({ cmd: 'volume' })).toEqual([])
    })
    it('an unknown cmd is dropped', () => expect(n({ cmd: 'shuffle' })).toEqual([]))
  })
  describe('lights', () => {
    const n = (a: object) => normalizeActions({ actions: [{ type: 'lights', ...a }] }, keys, '2026-11-15T10:00:00.000Z')
    it('"lights off" = all lamps', () => expect(n({ name: null, lightsOn: false })).toEqual([{ type: 'lights', name: null, on: false, brightness: null, colour: null }]))
    it('"bedroom lamp blue"', () => expect(n({ name: ' bedroom lamp ', colour: 'Blue' })).toEqual([{ type: 'lights', name: 'bedroom lamp', on: null, brightness: null, colour: 'blue' }]))
    it('brightness is kept within 1 to 100', () => expect(n({ name: 'floor lamp', brightness: 0 })).toEqual([{ type: 'lights', name: 'floor lamp', on: null, brightness: 1, colour: null }]))
    it('nothing to do is dropped', () => expect(n({ name: 'floor lamp' })).toEqual([]))
  })
  describe('hoover', () => {
    const n = (a: object) => normalizeActions({ actions: [a] }, keys, '2026-11-07T10:00:00.000Z')
    it('keeps trimmed room names', () => expect(n({ type: 'hoover_clean', rooms: [' bedroom 3 ', 'lounge'] })).toEqual([{ type: 'hoover_clean', rooms: ['bedroom 3', 'lounge'] }]))
    it('no rooms means the whole house', () => {
      for (const rooms of [[], null, [' ', 3]]) expect(n({ type: 'hoover_clean', rooms })).toEqual([{ type: 'hoover_clean', rooms: [] }]) // never widened to a whole-house clean
    })
    it('start, dock and pause pass through', () => {
      for (const t of ['hoover_start', 'hoover_dock', 'hoover_pause']) expect(n({ type: t })).toEqual([{ type: t }])
    })
  })

  describe('calendar_move / calendar_remove', () => {
    const NOW = '2026-10-31T10:00:00.000Z'
    const mv = { type: 'calendar_move', title: 'Sam', from_date: null, from_time: null, date: null, time: null, minutes: null }
    const n = (a: object) => normalizeActions({ actions: [{ ...mv, ...a }] }, keys, NOW)
    it('keeps a valid move and remove', () => {
      expect(n({ from_date: '2026-11-02', from_time: '15:00', time: '16:00', minutes: 30 })).toEqual([{ type: 'calendar_move', title: 'Sam', fromDate: '2026-11-02', fromTime: '15:00', date: null, time: '16:00', minutes: 30 }])
      expect(n({ date: '2026-11-03' })).toHaveLength(1)
      expect(n({ type: 'calendar_remove', from_date: '2026-11-02' })).toEqual([{ type: 'calendar_remove', title: 'Sam', fromDate: '2026-11-02', fromTime: null }])
    })
    it('drops a move with no date and no time, a no-title one, and nulls bad values', () => {
      expect(n({})).toEqual([])
      expect(n({ time: '99:00', date: 'Dec 1' })).toEqual([])
      expect(n({ title: '  ', time: '16:00' })).toEqual([])
      expect(n({ type: 'calendar_remove', title: '' })).toEqual([])
      expect(n({ time: '16:00', minutes: 2, from_date: '2026-02-30', from_time: '3pm' })).toEqual([{ type: 'calendar_move', title: 'Sam', fromDate: null, fromTime: null, date: null, time: '16:00', minutes: null }])
    })
  })

  describe('calendar_add', () => {
    const NOW = '2026-10-31T23:30:00.000Z' // London is GMT: still 31 Oct
    const base = { type: 'calendar_add', title: 'Pay NHS', date: '2026-12-01', time: null, minutes: null, notes: null, repeats: null }
    const n = (a: object, now = NOW) => normalizeActions({ actions: [{ ...base, ...a }] }, keys, now)
    it('keeps a good all-day event, notes and repeat flag', () => {
      expect(n({ notes: ' https://x.test ', repeats: true })).toEqual([{ type: 'calendar_add', title: 'Pay NHS', date: '2026-12-01', time: null, minutes: null, notes: 'https://x.test', repeats: true }])
    })
    it('keeps a timed event with length; today is allowed', () => {
      expect(n({ date: '2026-10-31', time: '23:45', minutes: 30 })).toEqual([{ type: 'calendar_add', title: 'Pay NHS', date: '2026-10-31', time: '23:45', minutes: 30, notes: null, repeats: false }])
    })
    it('drops a bad date, an impossible date, a past date, a bad time, an empty title, bad minutes', () => {
      for (const bad of [{ date: 'Dec 1' }, { date: null }, { date: '2026-13-01' }, { date: '2026-02-30' }, { time: '25:00' }, { time: '2pm' }, { title: '  ' }, { time: '14:00', minutes: 4 }, { time: '14:00', minutes: 1441 }, { time: '14:00', minutes: 1.5 }]) {
        expect(n(bad), JSON.stringify(bad)).toEqual([])
      }
    })
    it('a past date, or a time already gone today, asks instead of vanishing', () => {
      for (const past of [{ date: '2026-10-30' }, { date: '2026-10-31', time: '09:00' }]) expect(n(past)[0], JSON.stringify(past)).toMatchObject({ type: 'unclear' })
    })
    it('past is judged in London: 00:30 BST on 1 Jun is still 31 May UTC', () => {
      expect(n({ date: '2026-06-01' }, '2026-05-31T23:30:00.000Z')).toHaveLength(1)
      expect(n({ date: '2026-05-31' }, '2026-05-31T23:30:00.000Z')[0]).toMatchObject({ type: 'unclear' })
    })
    it('a reminder stays a reminder', () => {
      expect(normalizeActions({ actions: [{ type: 'reminder', text: 'pay NHS', side: 'life', kind: 'ping', at: '2026-11-30 09:00', days: null, time: null }] }, keys, NOW)[0]).toMatchObject({ type: 'reminder' })
    })
  })
})

describe('chapter brief', () => {
  it('clipSentence keeps whole sentences under the cap', async () => {
    const { clipSentence } = await import('../src/ai.js')
    const t = 'A'.repeat(400) + '. ' + 'She buys parchment and runs after the cart toward the hills while the bells ring out over the town square below.'.repeat(3)
    const c = clipSentence(t, 600)
    expect(c.length).toBeLessThanOrEqual(600)
    expect(c.endsWith('.')).toBe(true)
    expect(clipSentence('short.', 600)).toBe('short.')
  })
  it('the brief prompt never describes what a named character is', async () => {
    const { CHAPTER_BRIEF_PROMPT } = await import('../src/ai.js')
    expect(CHAPTER_BRIEF_PROMPT).toContain('Never say what species')
  })
})

import { normalizeGroceryOrder } from '../src/ai.js'
describe('normalizeGroceryOrder (P3-5)', () => {
  const p = { kcal: 100, proteinG: 1, carbsG: 1, fatG: 1, fibreG: 1 }
  it('a missing unit falls back to 100 g with unitGrams null, even if the model gave grams', () => {
    expect(normalizeGroceryOrder([{ name: 'A', count: 1, pack: null, unit: '', unitGrams: 61, per100: p }])![0]).toMatchObject({ unit: '100 g', unitGrams: null })
    expect(normalizeGroceryOrder([{ name: 'A', count: 1, pack: null, unit: '100 g', unitGrams: 100, per100: p }])![0].unitGrams).toBeNull()
    expect(normalizeGroceryOrder([{ name: 'A', count: 1, pack: null, unit: 'wrap', unitGrams: 61, per100: p }])![0].unitGrams).toBe(61)
  })
})
