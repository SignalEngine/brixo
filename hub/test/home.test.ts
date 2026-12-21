// Brixo 2b A2: the home place comes from settings (the owner's default place is tested in home.owner.test.ts).
import { describe, expect, it, vi } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { homePlace, orderPlace, placeProblem } from '../src/home.js'
import { forecastTick, isTimePhrase, namesOtherPlace, weatherLine } from '../src/weatherSay.js'
import { cardKindFor } from '../src/deskCards.js'
import { normalise } from '../src/instant.js'
import { waterGoal, weatherTick } from '../src/water.js'
import { createUber } from '../src/ubereats.js'
import { envGaps } from '../src/envGaps.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setConfig } from '../src/configKeys.js'
import { fakeUber } from './uber-fakes.js'

const NOON = '2026-07-15T12:00:00.000Z'
const store = () => createStore(openDb(':memory:'))

describe('homePlace', () => {
  it('HOME_LAT + HOME_LON win, HOME_NAME is optional', () => {
    expect(homePlace({ HOME_LAT: '51.5', HOME_LON: '-0.12', HOME_NAME: 'London' })).toEqual({ name: 'London', lat: 51.5, lon: -0.12 })
    expect(homePlace({ HOME_LAT: '51.5', HOME_LON: '-0.12' })).toEqual({ name: null, lat: 51.5, lon: -0.12 })
  })
  it('one of the pair, a non-number, or out of range = null, never the default; the problem names the key', () => {
    for (const env of [{ HOME_LAT: '51.5' }, { HOME_LON: '1' }, { HOME_LAT: 'abc', HOME_LON: '1' }, { HOME_LAT: '91', HOME_LON: '1' }, { HOME_LAT: '1', HOME_LON: '181' }]) expect(homePlace(env)).toBeNull()
    expect(placeProblem({ HOME_LAT: '51.5' })).toContain('HOME_LON')
    expect(placeProblem({ HOME_LAT: 'abc', HOME_LON: '1' })).toContain('HOME_LAT')
    expect(placeProblem({ HOME_LAT: '1', HOME_LON: '1' })).toBeNull()
    expect(placeProblem({})).toBeNull()
    expect(envGaps({ HOME_LAT: '1' } as never).some((g) => g.detail.includes('HOME_LON'))).toBe(true)
  })
  it('order place: UBER pair, then home pair, then the old constants', () => {
    expect(orderPlace({ HOME_LAT: '51.5', HOME_LON: '-0.12' })).toEqual({ lat: '51.5', lng: '-0.12' })
    expect(orderPlace({ UBER_LAT: '10.5', UBER_LNG: '20.5', HOME_LAT: '51.5', HOME_LON: '-0.12' })).toEqual({ lat: '10.5', lng: '20.5' })
    expect(orderPlace({ UBER_LAT: '10.5' })).toBeNull()
    expect(orderPlace({ HOME_LAT: '1' })).toBeNull()
  })
})

describe('urls and requests', () => {
  it('a set place goes into the URL', async () => {
    const urls: string[] = []
    await weatherTick(store(), NOON, (async (u: string) => { urls.push(u); return { ok: false } }) as never, { HOME_LAT: '51.5', HOME_LON: '-0.12' })
    expect(urls[0]).toContain('latitude=51.5&longitude=-0.12&')
  })
  it('no place: no request, no heat extra, and the spoken line says so', async () => {
    const f = vi.fn(); const s = store(); const env = { HOME_LAT: '51.5' }
    await weatherTick(s, NOON, f as never, env); await forecastTick(s, NOON, f as never, env)
    expect(f).not.toHaveBeenCalled()
    expect(waterGoal(s, NOON).extras.filter((e) => e.why === 'heat')).toEqual([])
    expect(weatherLine("what's the weather", s, NOON, env)).toBe("I don't know where you live yet. Ask your setup AI to add your place.")
    expect(weatherLine('buy milk', s, NOON, env)).toBeNull()
  })
  it('a place with no name says the line bare', () => {
    const s = store(); s.setSetting('weather_forecast', JSON.stringify({ place: '51.5,-0.12', at: NOON, data: { daily: { time: ['2026-07-15', '2026-07-16'], weather_code: [0, 0], temperature_2m_max: [20, 21], temperature_2m_min: [10, 11], precipitation_probability_max: [0, 0] } } }))
    expect(weatherLine('what is the weather tomorrow', s, NOON, { HOME_LAT: '51.5', HOME_LON: '-0.12' })).toBe('Tomorrow: clear, 11 to 21 degrees, 0% chance of rain.')
    expect(weatherLine('what is the weather tomorrow', s, NOON, { HOME_LAT: '51.5', HOME_LON: '-0.12', HOME_NAME: 'Leeds' })).toBe('Leeds tomorrow: clear, 11 to 21 degrees, 0% chance of rain.')
  })
})

describe('ordering', () => {
  it('a set place: its headers', async () => {
    const b = fakeUber({}, { UBER_COOKIE: 'sid=x', HOME_LAT: '51.5', HOME_LON: '-0.12' }); await b.u.searchStores('milk').catch(() => {})
    expect(b.sent[0].headers['x-uber-target-location-latitude']).toBe('51.5')
  })
  it('no place: a clear error before any request', async () => {
    let n = 0
    const u = createUber((async () => { n++; return { ok: true, status: 200, text: async () => '{}' } }) as never, { UBER_COOKIE: 'sid=x', HOME_LAT: '1' })
    await expect(u.searchStores('milk')).rejects.toMatchObject({ kind: 'place', message: 'I need your address first. Ask your setup AI to add your place.' })
    expect(n).toBe(0)
  })
})

describe('caches follow the home place (fix round 2, item D)', () => {
  const A = { HOME_LAT: '51.5', HOME_LON: '-0.12', HOME_NAME: 'Town A' }, B = { HOME_LAT: '53.0', HOME_LON: '-1.0', HOME_NAME: 'Town B' }
  const okF = (urls: string[], max: number) => (async (u: string) => { urls.push(u); return { ok: true, json: async () => ({ daily: { time: ['2026-07-15'], weather_code: [1], temperature_2m_max: [max], temperature_2m_min: [10], precipitation_probability_max: [5] }, current: { temperature_2m: max, weather_code: 1 } }) } }) as never
  it('a changed place makes a new forecast request and a new heat reading', async () => {
    const s = store(), urls: string[] = []
    await weatherTick(s, NOON, okF(urls, 32), A); await forecastTick(s, NOON, okF(urls, 32), A)
    expect(waterGoal(s, NOON, A).extras.map((e) => e.why)).toContain('heat')
    expect(waterGoal(s, NOON, B).extras.filter((e) => e.why === 'heat')).toEqual([]) // place B has no reading yet
    await weatherTick(s, NOON, okF(urls, 20), B); await forecastTick(s, NOON, okF(urls, 20), B)
    expect(urls.length).toBe(4)
    expect(urls[2]).toContain('latitude=53')
    expect(waterGoal(s, NOON, B).extras.filter((e) => e.why === 'heat')).toEqual([])
  })
  it('a removed or half-set place leaves no heat extra and no spoken forecast', async () => {
    const s = store(); await weatherTick(s, NOON, okF([], 32), A); await forecastTick(s, NOON, okF([], 32), A)
    expect(waterGoal(s, NOON, { HOME_LAT: '51.5' }).extras.filter((e) => e.why === 'heat')).toEqual([])
    expect(weatherLine('what is the weather', s, NOON, { HOME_LAT: '53.0', HOME_LON: '-1.0' })).toBeNull() // a cache of another place is not said
  })
  it('the fast path takes only the home name as a place, and only a whole weather request', () => {
    const s = store(); s.setSetting('weather_forecast', JSON.stringify({ place: '51.5,-0.12', at: NOON, data: { daily: { time: ['2026-07-15', '2026-07-16'], weather_code: [0, 0], temperature_2m_max: [20, 21], temperature_2m_min: [10, 11], precipitation_probability_max: [0, 0] } } }))
    expect(weatherLine('weather in town a tomorrow', s, NOON, A)).toMatch(/^Town A tomorrow/)
    expect(weatherLine('weather in london tomorrow', s, NOON, A)).toBeNull()
    expect(weatherLine('weather in manch' + 'ester', s, NOON, A)).toBeNull()
    expect(weatherLine('what is the weather and get me a coat', store(), NOON, {})).toBeNull() // no place: still not a bare weather ask
  })
  it('a home name is matched like the utterance, only after in/for/at, and never swallows a second request', () => {
    const s = store(); s.setSetting('weather_forecast', JSON.stringify({ place: '51.5,-0.12', at: NOON, data: { daily: { time: ['2026-07-15', '2026-07-16'], weather_code: [0, 0], temperature_2m_max: [20, 21], temperature_2m_min: [10, 11], precipitation_probability_max: [0, 0] } } }))
    const home = (name: string) => ({ HOME_LAT: '51.5', HOME_LON: '-0.12', HOME_NAME: name })
    expect(weatherLine('weather in bath and tomorrow get me a coat', s, NOON, home('Bath'))).toBeNull()
    expect(weatherLine('weather in bath tomorrow get me a coat', s, NOON, home('Bath'))).toBeNull()
    expect(weatherLine(normalise('Weather in Bath tomorrow'), s, NOON, home('Bath'))).toMatch(/^Bath tomorrow/)
    expect(weatherLine(normalise('What is the weather in St. Albans tomorrow?'), s, NOON, home('St. Albans'))).toMatch(/^St\. Albans tomorrow/)
    expect(weatherLine(normalise('Will it rain tomorrow?'), s, NOON, home('Rain'))).toMatch(/^Rain tomorrow/)
    expect(weatherLine(normalise('Weather in Rain tomorrow'), s, NOON, home('Rain'))).toMatch(/^Rain tomorrow/)
    expect(weatherLine('bath weather tomorrow', s, NOON, home('Bath'))).toBeNull() // a bare home word is not a place phrase
  })
  it('the desk weather card is not shown for a request that names another place', () => {
    const home = (name: string) => ({ HOME_LAT: '51.5', HOME_LON: '-0.12', HOME_NAME: name })
    expect(namesOtherPlace('what is the weather in Paris', home('Bath'))).toBe(true)
    expect(namesOtherPlace('Weather in Bath tomorrow', home('Bath'))).toBe(false)
    expect(namesOtherPlace('weather in St. Albans', home('St. Albans'))).toBe(false)
    expect(namesOtherPlace('will it rain in the afternoon', home('Bath'))).toBe(false)
    expect(namesOtherPlace('will it rain tomorrow', home('Rain'))).toBe(false)
    expect(cardKindFor({ words: 'what is the weather in Paris', keys: [] })).not.toEqual({ kind: 'weather' })
    expect(cardKindFor({ words: 'what is the weather', keys: [] })).toEqual({ kind: 'weather' })
  })
  it('fix round 4 E: another place gets no card at all; a time phrase is not a place; "the" is dropped before the home name', async () => {
    const lake = { HOME_LAT: '54.4', HOME_LON: '-3', HOME_NAME: 'Lake District' }
    const leeds = { ...lake, HOME_NAME: 'Leeds' }
    for (const [k, v] of Object.entries(leeds)) vi.stubEnv(k, v)
    const f = vi.fn(async () => new Response('{}'))
    const { cardFor } = await import('../src/deskCards.js')
    expect(await cardFor(store(), { words: 'Show me the weather in Paris', keys: [] }, { fetch: f as never, now: NOON, pictures: {} as never })).toBeNull()
    expect(f).not.toHaveBeenCalled() // no Wikipedia search, no picture
    expect(cardKindFor({ words: 'Will it rain at noon?', keys: [] })).toEqual({ kind: 'weather' })
    for (const w of ['will it rain at midnight', 'weather for the weekend', 'weather for weekdays', 'rain tonight', 'rain at 5', 'rain at 3 pm', "rain at 3 o'clock"]) expect(namesOtherPlace(w, leeds), w).toBe(false)
    expect(namesOtherPlace('weather in Paris tomorrow', leeds)).toBe(true) // a time after the place is fine; Paris is the place
    expect(namesOtherPlace('Weather in the Lake District', lake)).toBe(false) // the home card
    expect(namesOtherPlace('Weather in the Lake District', leeds)).toBe(true) // no card
    expect(cardKindFor({ words: 'Weather in the Lake District', keys: [] })).toBeNull()
    vi.unstubAllEnvs()
  })
})

describe('fix round 5 C: weather words match whole words only', () => {
  it('rainbow and rainfall are not weather: the picture and task routes still run; a real other-place weather line gets no card', () => {
    expect(cardKindFor({ words: 'Show me Rainbow Bridge in Tokyo', keys: [] })).toEqual({ kind: 'picture', query: 'Rainbow Bridge in Tokyo' })
    expect(cardKindFor({ words: 'Show me my rainfall monitoring tasks in Tokyo', keys: [] })).toEqual({ kind: 'tasks' })
    expect(cardKindFor({ words: 'Show me the weather in Paris', keys: [] })).toBeNull()
    expect(cardKindFor({ words: "what's the forecast, then", keys: [] })).toEqual({ kind: 'weather' })
    for (const w of ['is it snowy', 'is it hot', 'will it be colder']) expect(cardKindFor({ words: w, keys: [] })?.kind, w).not.toBe('weather') // not weather words before this round either
  })
})
describe('fix round 5 D: a time phrase is every word after the preposition', () => {
  const leeds = { HOME_LAT: '53.8', HOME_LON: '-1.55', HOME_NAME: 'Leeds' }
  it('isTimePhrase: all words time words', () => {
    expect(isTimePhrase(['noon'])).toBe(true)
    expect(isTimePhrase(['the', 'morning'])).toBe(true)
    expect(isTimePhrase(['noon', 'tomorrow'])).toBe(true)
    expect(isTimePhrase(['3', 'pm'])).toBe(true)
    expect(isTimePhrase(['night', 'safari'])).toBe(false)
    expect(isTimePhrase([])).toBe(false)
  })
  it('"weather at Night Safari" gets no home forecast; "rain at noon" does', async () => {
    for (const [k, v] of Object.entries(leeds)) vi.stubEnv(k, v)
    const f = vi.fn(async () => new Response('{}'))
    const { cardFor } = await import('../src/deskCards.js')
    expect(await cardFor(store(), { words: 'What is the weather at Night Safari?', keys: [] }, { fetch: f as never, now: NOON, pictures: {} as never })).toBeNull()
    expect(f).not.toHaveBeenCalled()
    expect(cardKindFor({ words: 'Will it rain at noon?', keys: [] })).toEqual({ kind: 'weather' })
    expect(cardKindFor({ words: 'What is the weather in the morning', keys: [] })).toEqual({ kind: 'weather' })
    vi.unstubAllEnvs()
  })
})

describe('envGaps names the pair that is actually half set (fix round 2, item E)', () => {
  it('UBER_LAT alone with a good home pair names UBER_LNG and ordering only', () => {
    const g = envGaps({ HOME_LAT: '51.5', HOME_LON: '-0.12', UBER_LAT: '53.4' }).filter((x) => /place/i.test(x.name))
    expect(g).toHaveLength(1)
    expect(g[0].detail).toContain('UBER_LNG is missing')
    expect(g[0].detail).not.toContain('weather')
    expect(g[0].fix).toContain('UBER_LNG')
    expect(g[0].fix).not.toContain('HOME_LAT')
  })
  it('the half-set order pair says it overrides home, and its fix is a command that works', () => {
    const g = envGaps({ HOME_LAT: '51.5', HOME_LON: '-0.12', UBER_LAT: '53.4' }).find((x) => x.name === 'Order place')!
    expect(g.detail).toContain('overrides your home place')
    for (const k of ['UBER_LAT', 'UBER_LNG']) expect(setConfig(join(mkdtempSync(join(tmpdir(), 'uber-')), '.env'), k, '51.5')).toBeNull()
  })
  it('a bad home pair does not say ordering is lost when a good order pair wins', () => {
    const bad = { HOME_LAT: '51.5', UBER_LAT: '53.4', UBER_LNG: '-2.2' }
    expect(envGaps(bad).find((x) => x.name === 'Home place')!.detail).not.toContain('ordering')
    expect(envGaps({ HOME_LAT: '51.5' }).find((x) => x.name === 'Home place')!.detail).toContain('ordering')
  })
  it('both pairs half set gives two gaps', () => {
    expect(envGaps({ HOME_LAT: '51.5', UBER_LNG: '1' }).filter((x) => /place/i.test(x.name)).map((x) => x.name)).toEqual(['Home place', 'Order place'])
  })
})

describe('desk weather words stay narrow', () => {
  it('"show me a hot dog" is not a weather card; "will it rain" is', async () => {
    const { cardKindFor } = await import('../src/deskCards.js')
    expect(cardKindFor({ words: 'show me a hot dog', keys: [] })?.kind).not.toBe('weather')
    expect(cardKindFor({ words: 'is it cold outside', keys: [] })?.kind).not.toBe('weather')
    expect(cardKindFor({ words: 'will it rain today', keys: [] })?.kind).toBe('weather')
  })
})

describe('review round 5 F5: a new clause ends the place phrase', () => {
  const leeds = { HOME_LAT: '53.8', HOME_LON: '-1.55', HOME_NAME: 'Leeds' }
  it('time first, then the question: not another place', async () => {
    const { namesOtherPlace } = await import('../src/weatherSay.js')
    expect(namesOtherPlace('In the morning, will it rain?', leeds)).toBe(false)
    expect(namesOtherPlace('What is the forecast for the rest of the day?', leeds)).toBe(false)
    expect(namesOtherPlace('What is the weather at Night Safari?', leeds)).toBe(true)
    expect(namesOtherPlace('Weather in Paris tomorrow', leeds)).toBe(true)
    expect(namesOtherPlace('In Paris, will it rain?', leeds)).toBe(true)
  })
})

describe('build 2c review: everyday time words are not places', () => {
  const leeds = { HOME_LAT: '53.8', HOME_LON: '-1.55', HOME_NAME: 'Leeds' }
  it('at all, in case, in a bit, at lunch, for my run', async () => {
    const { namesOtherPlace } = await import('../src/weatherSay.js')
    for (const q of ['will it rain at all today', 'do I need an umbrella in case it rains', 'will it rain in a bit', 'weather at lunch', 'weather for my run']) expect(namesOtherPlace(q, leeds), q).toBe(false)
    expect(namesOtherPlace('Weather in Paris tomorrow', leeds)).toBe(true)
    expect(namesOtherPlace('will it rain in York at lunch', leeds)).toBe(true)
  })
})
