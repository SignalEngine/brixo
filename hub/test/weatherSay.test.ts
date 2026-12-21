import { describe, it, expect, vi } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { forecastTick, weatherLine } from '../src/weatherSay.js'
import { homePlace, placeKey } from '../src/home.js'

const PLACE = placeKey(homePlace()!) // the made-up home of test/setup.ts

const NOW = '2026-11-16T12:00:00.000Z' // a Monday, GMT
// Mon..Sun 16-22 Nov
const data = {
  current: { temperature_2m: 8.6, weather_code: 3 },
  daily: {
    time: ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22'],
    weather_code: [3, 61, 0, 2, 63, 0, 1],
    temperature_2m_max: [10.4, 12.2, 9, 8, 11, 7.5, 8],
    temperature_2m_min: [5.2, 8.7, 3, 2, 6, 1.4, 2],
    precipitation_probability_max: [10, 70, 0, 5, 85, 0, null],
  },
}
const fresh = (at = NOW) => { const s = createStore(openDb(':memory:')); s.setSetting('weather_forecast', JSON.stringify({ place: PLACE, at, data })); return s }

describe('weatherLine', () => {
  it('today: right now plus the day range', () => {
    expect(weatherLine("what's the weather", fresh(), NOW)).toBe('Testville right now 9 degrees and cloudy. Today: cloudy, 5 to 10 degrees, 10% chance of rain.')
  })
  it('tomorrow, a weekday, the weekend, the week', () => {
    const s = fresh()
    expect(weatherLine('what is the weather tomorrow', s, NOW)).toBe('Testville tomorrow: light rain, 9 to 12 degrees, 70% chance of rain.')
    expect(weatherLine('will it rain on friday', s, NOW)).toBe('Testville friday: rain, 6 to 11 degrees, 85% chance of rain.')
    expect(weatherLine('weather this weekend', s, NOW)).toBe('Testville saturday: clear, 1 to 8 degrees, 0% chance of rain. Sunday: mostly clear, 2 to 8 degrees.')
    expect(weatherLine('what is the forecast for the week', s, NOW)).toBe('Testville this week: highs 8 to 12 degrees.') // Sunday's rain is unknown: no rain claim
  })
  it('a weekday that is today answers today', () => {
    expect(weatherLine('weather on monday', fresh(), NOW)).toMatch(/^Testville today: cloudy/)
  })
  it('null: a named place, not a question, stale or empty cache, day past the data', () => {
    const s = fresh()
    expect(weatherLine('what is the weather in leeds', s, NOW)).toBeNull()
    expect(weatherLine('add umbrella to the shopping list', s, NOW)).toBeNull()
    expect(weatherLine('remind me to check the weather', s, NOW)).toBeNull()
    expect(weatherLine('turn off the lights', s, NOW)).toBeNull()
    expect(weatherLine('what is the weather', fresh('2026-11-16T08:59:00.000Z'), NOW)).toBeNull() // over 3 h
    expect(weatherLine('what is the weather', createStore(openDb(':memory:')), NOW)).toBeNull()
    expect(weatherLine('weather tomorrow', s, '2026-11-22T12:00:00.000Z')).toBeNull() // Sunday is the last day held
  })
})

describe('weatherLine says only checked values', () => {
  const withDaily = (patch: Record<string, unknown[]>, at = NOW) => { const s = createStore(openDb(':memory:')); s.setSetting('weather_forecast', JSON.stringify({ place: PLACE, at, data: { ...data, daily: { ...data.daily, ...patch } } })); return s }
  it('no "Right now" from a cache over 90 min old, the day line is still said', () => {
    expect(weatherLine('what is the weather', fresh('2026-11-16T10:29:00.000Z'), NOW)).toBe('Testville today: cloudy, 5 to 10 degrees, 10% chance of rain.')
    expect(weatherLine('what is the weather', fresh('2026-11-16T10:31:00.000Z'), NOW)).toMatch(/^Testville right now 9 degrees/)
  })
  it('a null temperature is never said as 0', () => {
    expect(weatherLine('weather tomorrow', withDaily({ temperature_2m_min: [5.2, null, 3, 2, 6, 1.4, 2] }), NOW)).toBeNull()
    expect(weatherLine('weather this weekend', withDaily({ temperature_2m_max: [10.4, 12.2, 9, 8, 11, null, 8] }), NOW)).toBeNull()
    expect(weatherLine('what is the weather', withDaily({ weather_code: [null, 61, 0, 2, 63, 0, 1] }), NOW)).toBeNull()
  })
  it('the week leaves out a null high', () => {
    expect(weatherLine('weather this week', withDaily({ temperature_2m_max: [10.4, null, 9, 8, 11, 7.5, 8] }), NOW)).toBe('Testville this week: highs 8 to 11 degrees.')
  })
  it('the week names the wettest day only when every day has a rain value', () => {
    expect(weatherLine('weather this week', withDaily({ precipitation_probability_max: [10, 70, 0, 5, 85, 0, 30] }), NOW)).toBe('Testville this week: highs 8 to 12 degrees. Wettest is Friday, 85% chance of rain.')
    expect(weatherLine('weather this week', withDaily({ precipitation_probability_max: [10, 5, 0, 5, 15, 0, 0] }), NOW)).toBe('Testville this week: highs 8 to 12 degrees. Dry all week.')
  })
  it('a bad cache date is stale', () => {
    expect(weatherLine('what is the weather', fresh('garbage'), NOW)).toBeNull()
  })
  it('never says half a weekend or part of a week', () => {
    const six = Object.fromEntries(Object.entries(data.daily).map(([k, v]) => [k, v.slice(0, 6)])) // Mon..Sat
    expect(weatherLine('weather this weekend', withDaily(six), NOW)).toBeNull()
    expect(weatherLine('weather this week', withDaily(six), NOW)).toBeNull()
  })
})

describe('weatherLine allowlist', () => {
  it('answers plain local questions', () => {
    const s = fresh()
    for (const q of ["what's the weather", 'is it going to rain tomorrow', 'do i need an umbrella', 'tell me the weather']) expect(weatherLine(q, s, NOW), q).not.toBeNull()
  })
  it('statements and picture asks made of weather words are not forecasts', () => {
    const s = fresh()
    for (const q of ['i need a coat', 'we need a jacket', 'get me a coat', 'coat', 'jacket on', 'what is snow', 'i like snow', 'its raining', 'what does snow look like', 'what does a coat look like']) expect(weatherLine(q, s, NOW), q).toBeNull()
    for (const q of ['whats the weather', 'is it going to rain tomorrow', 'do i need an umbrella', 'tell me the weather', 'will it snow', 'is it raining']) expect(weatherLine(q, s, NOW), q).not.toBeNull()
  })
  it('reads every day word it accepts', () => {
    const s = fresh()
    expect(weatherLine('tomorrows weather', s, NOW)).toMatch(/^Testville tomorrow/)
  })
  it('leaves anything else to the slow path', () => {
    const s = fresh()
    for (const q of ['weather in the lake district', 'leeds weather tomorrow', 'rain near leeds', 'weather next week', 'weather yesterday', 'weather for the next 3 days', 'weather next monday', 'play stormy weather', 'set a reminder to check the weather on friday', 'i need a coat add it to the shopping list', 'i need a coat and an umbrella', 'do i need a coat and add it to the list', 'tell me the weather and get me a coat', 'whats the weather and the forecast', 'weather tomorrow and', 'create a task to check the forecast', 'sales forecast', 'snowboard', 'rainbow']) expect(weatherLine(q, s, NOW), q).toBeNull()
  })
  it('part-of-day asks, chat and statements go to the slow path; leading filler is fine', () => {
    const s = fresh()
    for (const q of ['will it rain tonight', 'do i need an umbrella tomorrow evening', 'whats the weather like there', 'i like the weather', 'the weather is rainy today']) expect(weatherLine(q, s, NOW), q).toBeNull()
    expect(weatherLine('hey will it rain', s, NOW)).not.toBeNull()
  })
})

describe('weatherLine: two time words', () => {
  it('a range or two days answers the first one said', () => {
    const s = fresh()
    expect(weatherLine('weather saturday sunday', s, NOW)).toMatch(/^Testville saturday: clear/)
    expect(weatherLine('how is the weather looking for saturday this week', s, NOW)).toMatch(/^Testville saturday: clear/)
    expect(weatherLine('do i need a coat on thursday to saturday', s, NOW)).toMatch(/^Testville thursday: partly cloudy/)
    expect(weatherLine('whats the weather monday to friday', s, NOW)).toMatch(/^Testville today: cloudy/) // Monday is today
    expect(weatherLine('what is the weather today tomorrow', s, NOW)).toMatch(/^Testville (right now|today)/)
    expect(weatherLine('weather tomorrow or the weekend', s, NOW)).toMatch(/^Testville tomorrow: light rain/)
    expect(weatherLine('weather this week and the weekend', s, NOW)).toMatch(/^Testville this week: highs/)
  })
  it('week phrasings give the week', () => {
    const s = fresh()
    for (const q of ['weather for a week', 'tell me about the weather this week', 'whats the weather for the week ahead', 'weather for the week']) expect(weatherLine(q, s, NOW), q).toMatch(/^Testville this week: highs 8 to 12 degrees/)
  })
})

describe('forecastTick', () => {
  const ok = () => vi.fn(async () => new Response(JSON.stringify(data)))
  it('fetches, then skips within the hour, then fetches again', async () => {
    const s = createStore(openDb(':memory:')), f = ok()
    await forecastTick(s, NOW, f as unknown as typeof fetch)
    await forecastTick(s, '2026-11-16T12:59:00.000Z', f as unknown as typeof fetch)
    expect(f).toHaveBeenCalledTimes(1)
    await forecastTick(s, '2026-11-16T13:00:00.000Z', f as unknown as typeof fetch)
    expect(f).toHaveBeenCalledTimes(2)
    expect(weatherLine('weather tomorrow', s, '2026-11-16T13:00:00.000Z')).toMatch(/^Testville tomorrow/)
  })
  it('stores only the checked fields', async () => {
    const s = createStore(openDb(':memory:'))
    await forecastTick(s, NOW, vi.fn(async () => new Response(JSON.stringify({ ...data, junk: 'x'.repeat(1000), daily: { ...data.daily, extra: [1] } }))) as unknown as typeof fetch)
    const kept = JSON.parse(s.getSetting('weather_forecast', 'null')).data
    expect(Object.keys(kept).sort()).toEqual(['current', 'daily'])
    expect(kept.daily.extra).toBeUndefined()
  })
  it('a failed fetch keeps the last good forecast and waits 10 min to retry', async () => {
    const s = fresh('2026-11-16T10:30:00.000Z')
    const bad = vi.fn(async () => { throw new Error('down') })
    await forecastTick(s, NOW, bad as unknown as typeof fetch)
    await forecastTick(s, '2026-11-16T12:05:00.000Z', bad as unknown as typeof fetch)
    expect(bad).toHaveBeenCalledTimes(1)
    expect(weatherLine('weather tomorrow', s, '2026-11-16T12:05:00.000Z')).toMatch(/^Testville tomorrow/)
    const junk = vi.fn(async () => new Response('{"error":true}'))
    await forecastTick(s, '2026-11-16T12:11:00.000Z', junk as unknown as typeof fetch)
    expect(junk).toHaveBeenCalledTimes(1)
    expect(weatherLine('weather tomorrow', s, '2026-11-16T12:11:00.000Z')).toMatch(/^Testville tomorrow/)
  })
  it('a forecast with a missing or short array is refused and the old one kept', async () => {
    const s = fresh('2026-11-16T10:30:00.000Z')
    const { precipitation_probability_max: _, ...noRain } = data.daily
    const short = { ...data, daily: { ...data.daily, temperature_2m_min: [1, 2] } }
    await forecastTick(s, NOW, vi.fn(async () => new Response(JSON.stringify({ ...data, daily: noRain }))) as unknown as typeof fetch)
    await forecastTick(s, '2026-11-16T12:11:00.000Z', vi.fn(async () => new Response(JSON.stringify(short))) as unknown as typeof fetch)
    expect(JSON.parse(s.getSetting('weather_forecast', 'null')).at).toBe('2026-11-16T10:30:00.000Z')
    expect(weatherLine('weather tomorrow', s, '2026-11-16T12:11:00.000Z')).toBe('Testville tomorrow: light rain, 9 to 12 degrees, 70% chance of rain.')
  })
  it('a forecast with a wrong element type is refused and the old one kept', async () => {
    const s = fresh('2026-11-16T10:30:00.000Z')
    const bad = { ...data, daily: { ...data.daily, weather_code: ['x', 61, 0, 2, 63, 0, 1] } }
    await forecastTick(s, NOW, vi.fn(async () => new Response(JSON.stringify(bad))) as unknown as typeof fetch)
    expect(JSON.parse(s.getSetting('weather_forecast', 'null')).at).toBe('2026-11-16T10:30:00.000Z')
  })
})
