import { startBlock } from '../src/blocks.js'
import { describe, expect, it, vi } from 'vitest'
import type { CalEvent } from '../src/calendar.js'
import { openDb } from '../src/db.js'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach } from 'vitest'
import { createApi } from '../src/api.js'
import { addDaily, toggleTick } from '../src/dailies.js'
import { appCard, buildCard, calendarDayCard, calendarLine, CARD_BUDGET_MS, cardFor, cardKindFor, clip, menuAppCard, MENU_BUDGET_MS, createPictureStore, createQuick, HOOVER_ERROR, HOOVER_LOADING, HOOVER_TRIAL_CARD, hooverCard, parseTimer, replyCard, shopAddCard, timerWords, TIMER_STOP, type Card } from '../src/deskCards.js'
import { proteinTarget, proteinToday } from '../src/evening.js'
import { shoppingAdd } from '../src/foods.js'
import { saveGym } from '../src/gym.js'
import { burnLine, foodHero, proteinLine, sleepLength, sleepSpoken } from '../web/src/healthWords.js'
import { HooverTrial, type Hoover } from '../src/hoover.js'
import { normalise } from '../src/instant.js'
import { kcalTarget } from '../src/kcal.js'
import { CAL_FAIL_LINE } from '../src/quickCards.js'
import { ingestHealth } from '../src/night.js'
import { createStore } from '../src/store.js'

const NOW = '2026-11-13T12:00:00.000Z'

describe('cardKindFor', () => {
  const k = (words: string, keys: string[] = []) => cardKindFor({ words, keys })
  it('keys win over words', () => {
    expect(k('protein shake', ['log_362'])).toEqual({ kind: 'meal' })
    expect(k('remind me at 3', ['reminder:18'])).toEqual({ kind: 'reminder' })
    expect(k('add buy milk', ['task_13'])).toEqual({ kind: 'tasks' })
    expect(k('show me a red panda', ['log_1'])).toEqual({ kind: 'meal' })
  })
  it('words', () => {
    expect(k("what's on my calendar today")).toEqual({ kind: 'calendar' })
    expect(k('any meetings this afternoon')).toEqual({ kind: 'calendar' })
    expect(k('will it rain')).toEqual({ kind: 'weather' })
    expect(k('do I need an umbrella')).toEqual({ kind: 'weather' })
    expect(k('what are my tasks')).toEqual({ kind: 'tasks' })
    expect(k("how's it going")).toBeNull()
  })
  it('his own things are never a picture search: the data words win over "show me"', () => {
    expect(k('show me my calendar')).toEqual({ kind: 'calendar' })
    expect(k('show me my tasks')).toEqual({ kind: 'tasks' })
    expect(k('show me my day')).toEqual({ kind: 'calendar' })
    expect(k('show me the weather')).toEqual({ kind: 'weather' })
    expect(k('show me my holiday photos')).toBeNull()
  })
  it('an explicit picture of something is always a picture', () => {
    expect(k('show me a picture of my calendar')).toEqual({ kind: 'picture', query: 'my calendar' })
    expect(k('a photo of rain')).toEqual({ kind: 'picture', query: 'rain' })
    expect(k('show me a tiger')).toEqual({ kind: 'picture', query: 'tiger' })
  })
  it('picture: the query is the thing he named', () => {
    expect(k('show me a red panda')).toEqual({ kind: 'picture', query: 'red panda' })
    expect(k('Show me a picture of the Eiffel Tower, please.')).toEqual({ kind: 'picture', query: 'Eiffel Tower' })
    expect(k('what does an axolotl look like?')).toEqual({ kind: 'picture', query: 'axolotl' })
  })
})

describe('parseTimer', () => {
  it.each([['Set a timer for twenty five minutes.', 1500], ['set a thirty-two minute timer', 1920], ['set a timer for fifty five seconds', 55], ['set a timer for thirteen minutes', 780], ['set a timer for eighteen minutes', 1080], ['set a timer for twenty minutes', 1200], ['set a timer for twenty two and a half minutes', 1350], ['set a timer for one hour and twenty five minutes', 5100]])('27 Dec: "twenty five minutes" set 5 minutes: %s', (w, s) => expect(parseTimer(w)).toBe(s))
  it('her timer question answered in a longer line', () => expect(parseTimer('is six and a half minute time. (then he said: a timer.)', true)).toBe(390))
  it.each([['Two minute timer. Two minute timer.', 120], ['set a timer for thirty minutes plus fifteen minutes', 2700], ['set a timer for 2 minutes plus 2 minutes', 240], ['set a timer for two minutes and two minutes', 240], ['set a 10 minute timer', 600], ['timer for 5 minutes', 300], ['ten minute timer', 600], ['a one hour timer', 3600], ['set a timer for an hour and 30 minutes', 5400], ['30 second timer', 30], ['Change that timer to an eight minute timer.', 480], ['switch it to a three minute timer instead', 180], ['this two minute time.', 120], ['Time of about six minutes.', 360], ["It's in the time of one minute.", 60], ['Imminent timer.', 60], ['forty minute timer.', 2400], ['is six and a half minute time.', 390], ['set a timer for a minute and a half', 90], ['half an hour timer', 1800], ['six point five minute timer', 390], ['two and a half minute timer', 150]] as const)('%s -> %i s', (w, s) => { expect(parseTimer(w)).toBe(s) })
  it.each(['remind me in 10 minutes', '3 second timer', 'a 5 hour timer', 'cancel the timer', 'how long is left on the timer', 'how much time is left on my 10-minute timer', 'how long is left on my 5 minute timer?', 'what time is it in five minutes', 'I spent ten minutes on it this time', 'Your two minute timer is already down for twenty forty seven, so that part at least started.'])('%s -> null', (w) => { expect(parseTimer(w)).toBeNull() })
  it('TIMER_STOP', () => {
    expect(TIMER_STOP.test('cancel the timer')).toBe(true)
    expect(TIMER_STOP.test('Dot the timer.')).toBe(true) // 'stop' misheard, 11-22
    expect(TIMER_STOP.test('Jarvis, dot the timer.')).toBe(true)
    expect(TIMER_STOP.test('What does the dot on the timer mean?')).toBe(false)
    expect(TIMER_STOP.test('Stop the timer please')).toBe(true)
    expect(TIMER_STOP.test('set a 10 minute timer')).toBe(false)
    expect(TIMER_STOP.test('No. Counsel -- The timer.')).toBe(true) // a mishearing
    expect(TIMER_STOP.test('council the timers')).toBe(true)
    expect(TIMER_STOP.test('turn off the timer')).toBe(true)
    expect(TIMER_STOP.test('how long is left on the timer')).toBe(false)
  })
  it('timerWords says the length the way people do', () => {
    expect(timerWords(600)).toBe('10 minutes'); expect(timerWords(60)).toBe('1 minute'); expect(timerWords(30)).toBe('30 seconds')
    expect(timerWords(3600)).toBe('1 hour'); expect(timerWords(5400)).toBe('1 hour 30 minutes')
  })
})

describe('clip', () => {
  it('cuts at a word boundary and adds an ellipsis, never over the limit', () => {
    expect(clip('short', 28)).toBe('short')
    const c = clip('Quarterly planning with the whole team', 28)
    expect(c).toBe('Quarterly planning with the…')
    expect(c.length).toBeLessThanOrEqual(28)
    expect(clip('Supercalifragilisticexpialidocious-and-more', 22)).toHaveLength(22)
  })
})

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const noFetch = (async () => { throw new Error('no network in this test') }) as unknown as typeof fetch
function mk() {
  const db = openDb(':memory:'); const store = createStore(db)
  const pictures = createPictureStore()
  const build = (k: Parameters<typeof buildCard>[1], deps: Partial<Parameters<typeof buildCard>[2]> = {}) => buildCard(store, k, { fetch: noFetch, now: NOW, pictures, ...deps })
  return { db, store, pictures, build }
}
const ev = (id: string, start: string, title: string, o: Partial<CalEvent> = {}): CalEvent => ({ id, title, start, end: start, allDay: false, ...o })

describe('buildCard calendar', () => {
  it('today from now: HH:MM Title, all-day first as sent, cancelled left out, at most 5, long titles clipped', async () => {
    const list = [ev('a', '2026-11-13', 'Bin day', { allDay: true }), ev('b', '2026-11-13T14:30:00Z', 'Quarterly planning with the whole team'), ev('x', '2026-11-13T15:00:00Z', 'Gone', { cancelled: true }), ...[16, 17, 18, 19].map((h) => ev(`h${h}`, `2026-11-13T${h}:00:00Z`, `Call ${h}`))]
    let asked: string[] = []
    const c = await mk().build({ kind: 'calendar', keys: [] }, { events: async (a, b) => { asked = [a, b]; return list } })
    expect(c).toEqual({ kind: 'calendar', state: 'ok', heading: 'Today', lines: ['All day Bin day', '14:30 Quarterly planning…', '16:00 Call 16', '17:00 Call 17', '18:00 Call 18'] })
    expect(asked).toEqual([NOW, '2026-11-14T00:00:00.000Z'])
    for (const l of c.lines) expect(l.length).toBeLessThanOrEqual(28)
  })
  it('nothing left today: the empty state', async () => {
    expect(await mk().build({ kind: 'calendar', keys: [] }, { events: async () => [] })).toMatchObject({ state: 'empty', lines: ['Nothing else today'] })
  })
  it('not connected, unavailable or throwing: the error state', async () => {
    for (const events of [undefined, async () => null, async () => { throw new Error('boom') }]) expect(await mk().build({ kind: 'calendar', keys: [] }, { events })).toMatchObject({ state: 'error', lines: ['Calendar not connected'] })
  })
})

describe('calendarDayCard (fast calendar lane)', () => {
  const day = (d: 'today' | 'tomorrow', list: CalEvent[] | null | 'throw' | undefined, now = NOW, ms?: number) => {
    let asked: string[] = []
    const events = list === undefined ? undefined : async (a: string, b: string) => { asked = [a, b]; if (list === 'throw') throw new Error('boom'); return list }
    return calendarDayCard(d, { events, now }, ms).then((r) => ({ ...r, asked }))
  }
  it('tomorrow: the whole next London day, cancelled left out, count line', async () => {
    const r = await day('tomorrow', [ev('a', '2026-11-14', 'Bin day', { allDay: true }), ev('b', '2026-11-14T09:30:00Z', 'Dentist'), ev('x', '2026-11-14T10:00:00Z', 'Gone', { cancelled: true })])
    expect(r.card).toEqual({ kind: 'calendar', state: 'ok', heading: 'Tomorrow', lines: ['All day Bin day', '09:30 Dentist'] })
    expect(r.line).toBe('2 things tomorrow.')
    expect(r.asked).toEqual(['2026-11-14T00:00:00.000Z', '2026-11-15T00:00:00.000Z'])
  })
  it('today: from now to the next London midnight', async () => {
    const r = await day('today', [ev('b', '2026-11-13T14:30:00Z', 'Dentist')])
    expect(r.asked).toEqual([NOW, '2026-11-14T00:00:00.000Z'])
    expect(r.card.heading).toBe('Today'); expect(r.line).toBe('1 thing left today.')
  })
  it('empty', async () => {
    const t = await day('today', []); expect(t.card.lines).toEqual(['Nothing else today']); expect(t.line).toBe('Nothing else today.')
    const m = await day('tomorrow', []); expect(m.card.lines).toEqual(['Nothing tomorrow']); expect(m.line).toBe('Nothing tomorrow.')
  })
  it('error: not connected, null or throwing', async () => {
    for (const list of [undefined, null, 'throw' as const]) {
      const r = await day('tomorrow', list)
      expect(r.card).toEqual({ kind: 'calendar', state: 'error', heading: 'Tomorrow', lines: ['Calendar not connected'] }); expect(r.line).toBe(CAL_FAIL_LINE)
    }
  })
  it('timeout: the card says so and a late answer is ignored', async () => {
    const r = await calendarDayCard('today', { events: () => new Promise(() => {}), now: NOW }, 5)
    expect(r.card).toEqual({ kind: 'calendar', state: 'error', heading: 'Today', lines: ['Took too long'] }); expect(r.line).toBe(CAL_FAIL_LINE)
  })
  it('BST change day: tomorrow is 23 h', async () => {
    expect((await day('tomorrow', [], '2026-03-28T12:00:00.000Z')).asked).toEqual(['2026-03-29T00:00:00.000Z', '2026-03-29T23:00:00.000Z'])
  })
  it('calendarLine', () => {
    expect(calendarLine('tomorrow', 'ok', 1)).toBe('1 thing tomorrow.'); expect(calendarLine('today', 'ok', 7)).toBe('7 things left today.')
  })
})

describe('shopAddCard (fast shopping lane)', () => {
  it('adds by code, shows the shopping card; a repeat adds no row', () => {
    const s = mkStore()
    const r = shopAddCard(s, ['milk', 'bread'], NOW)
    expect(r.line).toBe('Shopping: added milk, bread.')
    expect(r.card).toMatchObject({ kind: 'app', app: 'shopping', state: 'ok', heading: 'Shopping', lines: ['Shopping: added milk, bread.'] })
    const items = (r.card.data as { items: { item: string; qty: string | null }[] }).items
    expect(items.map((i) => i.item)).toEqual(['bread', 'milk']); expect(items.every((i) => i.qty === null)).toBe(true)
    expect(r.keys).toHaveLength(2); for (const k of r.keys) expect(k).toMatch(/^shopping:\d+$/)
    const again = shopAddCard(s, ['milk'], NOW)
    expect(again.line).toBe('Shopping: added milk.'); expect(again.keys).toEqual([])
    expect((again.card.data as { items: unknown[] }).items).toHaveLength(2)
  })
})

describe('buildCard meal, tasks, reminder', () => {
  it('meal: the numbers come from the logged row and today\'s totals', async () => {
    const r = mk()
    for (const [name, value, unit] of [['weight', 80, 'kg'], ['height', 180, 'cm'], ['age', 40, 'years']] as const) r.store.addLog({ kind: 'metric', side: 'life', name, value, unit, kcal: null, proteinG: null, carbsG: null, fatG: null, photoPath: null, raw: name, at: NOW })
    r.db.prepare("INSERT INTO settings (key, value) VALUES ('protein_g_per_kg', '1.6')").run()
    const log = r.store.addLog({ kind: 'meal', side: 'life', name: 'Protein shake', value: null, unit: null, kcal: 220, proteinG: 30, carbsG: null, fatG: null, photoPath: null, raw: 'protein shake', at: NOW })
    const c = await r.build({ kind: 'meal', keys: [`log_${log.id}`] })
    expect(c.state).toBe('ok'); expect(c.heading).toBe('Protein shake')
    expect(c.lines[0]).toBe('220 kcal · 30 g protein')
    expect(c.lines[1]).toMatch(/^\d+ kcal left today$/)
    expect(c.lines[2]).toMatch(/^\d+ g protein to go$/)
  })
  it('meal with no profile: only the meal line', async () => {
    const r = mk()
    const log = r.store.addLog({ kind: 'meal', side: 'life', name: 'Crumpet', value: null, unit: null, kcal: 100, proteinG: 3, carbsG: null, fatG: null, photoPath: null, raw: 'crumpet', at: NOW })
    expect((await r.build({ kind: 'meal', keys: [`log_${log.id}`] })).lines).toEqual(['100 kcal · 3 g protein'])
  })
  it('cardFor gives no card when the logged thing is not a meal', async () => {
    const r = mk()
    const log = r.store.addLog({ kind: 'metric', side: 'life', name: 'weight', value: 80, unit: 'kg', kcal: null, proteinG: null, carbsG: null, fatG: null, photoPath: null, raw: '80kg', at: NOW })
    expect(await cardFor(r.store, { words: 'I weigh 80', keys: [`log_${log.id}`] }, { fetch: noFetch, now: NOW, pictures: r.pictures })).toBeNull()
    expect(await cardFor(r.store, { words: "how's it going", keys: [] }, { fetch: noFetch, now: NOW, pictures: r.pictures })).toBeNull()
  })
  it('tasks: the keyed task first, then important, at most 5', async () => {
    const r = mk()
    const ids = ['one', 'two', 'three', 'four', 'five', 'six'].map((t) => r.store.addTask({ title: t, side: 'life', lane: null, estMinutes: null, firstStep: null }).id)
    r.db.prepare('UPDATE tasks SET important = 1 WHERE id = ?').run(ids[3])
    const c = await r.build({ kind: 'tasks', keys: [`task_${ids[5]}`] })
    expect(c).toMatchObject({ state: 'ok', heading: 'Tasks', lines: ['six', 'four', 'one', 'two', 'three'] })
  })
  it('tasks: none open is the empty state', async () => { expect(await mk().build({ kind: 'tasks', keys: ['task_99'] })).toMatchObject({ state: 'empty', lines: ['No open tasks'] }) })
  it('Robin 12-01: asked to see his tasks (no task touched) is the tickable tasks app, not the read-only list', async () => {
    expect(await mk().build({ kind: 'tasks', keys: [] })).toMatchObject({ kind: 'app', app: 'tasks' })
  })
  it('reminder: when, then the text', async () => {
    const r = mk()
    r.db.prepare("INSERT INTO reminders (text, side, kind, due_at, created_at) VALUES ('Call the dentist', 'life', 'ping', '2026-11-13T15:00:00.000Z', ?)").run(NOW)
    expect(await r.build({ kind: 'reminder', keys: ['reminder:1'] })).toEqual({ kind: 'reminder', state: 'ok', heading: 'Reminder', lines: ['Fri 13 Nov 15:00', 'Call the dentist'] })
  })
})

const METEO = { current: { temperature_2m: 9.4, weather_code: 61 }, hourly: { time: ['2026-11-13T12:00', '2026-11-13T13:00', '2026-11-13T14:00', '2026-11-13T15:00', '2026-11-13T16:00', '2026-11-13T17:00'], temperature_2m: [9.4, 9.8, 10.1, 10.4, 9.9, 9], precipitation_probability: [30, 40, 70, 40, 20, 10] } }
describe('buildCard weather', () => {
  it('now, the rain chance for 6 h, and three hours as rows', async () => {
    let url = ''
    const c = await mk().build({ kind: 'weather', keys: [] }, { fetch: (async (u: string) => { url = u; return json(METEO) }) as unknown as typeof fetch })
    expect(c).toEqual({ kind: 'weather', state: 'ok', heading: 'Weather', lines: ['Now 9°C, light rain', 'Rain chance next 6 h: 70%'], rows: [['13:00', '10°C', '40%'], ['15:00', '10°C', '40%'], ['17:00', '9°C', '10%']] })
    expect(url).toContain('latitude=51.5&longitude=-0.12&current=temperature_2m,weather_code&hourly=temperature_2m,precipitation_probability&forecast_hours=6&timezone=Europe/London')
  })
  it('a 500, a throw or a broken body: the error state', async () => {
    for (const f of [async () => json({}, 500), async () => { throw new Error('down') }, async () => json({ current: {} })]) expect(await mk().build({ kind: 'weather', keys: [] }, { fetch: f as unknown as typeof fetch })).toMatchObject({ state: 'error', heading: 'Weather', lines: ['Weather not available'] })
  })
  it('is cached for 10 minutes when a cache is given; an error is not cached', async () => {
    let calls = 0, fail = true
    const f = (async () => { calls++; return fail ? json({}, 500) : json(METEO) }) as unknown as typeof fetch
    const r = mk(); const cache = new Map()
    await r.build({ kind: 'weather', keys: [] }, { fetch: f, cache })
    fail = false
    await r.build({ kind: 'weather', keys: [] }, { fetch: f, cache })
    await r.build({ kind: 'weather', keys: [] }, { fetch: f, cache, now: '2026-11-13T12:09:00.000Z' })
    expect(calls).toBe(2)
    await r.build({ kind: 'weather', keys: [] }, { fetch: f, cache, now: '2026-11-13T12:10:01.000Z' })
    expect(calls).toBe(3)
  })
  it('a changed home place is a new request, not the old place card', async () => {
    let calls = 0
    const f = (async () => { calls++; return json(METEO) }) as unknown as typeof fetch
    const r = mk(); const cache = new Map()
    const keep = { ...process.env }
    try {
      await r.build({ kind: 'weather', keys: [] }, { fetch: f, cache })
      process.env.HOME_LAT = '53.0'; process.env.HOME_LON = '-1.0'
      await r.build({ kind: 'weather', keys: [] }, { fetch: f, cache })
      expect(calls).toBe(2)
    } finally { process.env.HOME_LAT = keep.HOME_LAT; process.env.HOME_LON = keep.HOME_LON }
  })
})

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100)])
const wiki = (thumb: string | null) => json({ pages: thumb === null ? [] : [{ title: 'Red panda', description: 'Species of mammal in Asia', thumbnail: { url: thumb } }] })
function pictureFetch(thumb: string | null, image: () => Response) {
  const urls: string[] = []
  const f = (async (u: string) => { urls.push(u); return u.includes('/w/rest.php/') ? wiki(thumb) : image() }) as unknown as typeof fetch
  return { f, urls }
}
describe('buildCard picture', () => {
  const img = (buf: Buffer, type = 'image/jpeg') => () => new Response(new Uint8Array(buf), { status: 200, headers: { 'content-type': type } })
  it('finds the article, fetches the 500 px thumbnail from Wikimedia, and serves it from Hub', async () => {
    const { f, urls } = pictureFetch('//upload.wikimedia.org/wikipedia/commons/thumb/e/e6/Red.jpg/60px-Red.jpg', img(JPEG))
    const r = mk()
    const c = await r.build({ kind: 'picture', query: 'red panda', keys: [] }, { fetch: f })
    expect(c).toMatchObject({ kind: 'picture', state: 'ok', heading: 'Red panda', lines: ['Species of mammal in Asia'] })
    expect(c.image).toMatch(/^\/api\/desk\/picture\/[0-9a-f]+$/)
    expect(urls).toEqual(['https://en.wikipedia.org/w/rest.php/v1/search/title?q=red%20panda&limit=1', 'https://upload.wikimedia.org/wikipedia/commons/thumb/e/e6/Red.jpg/500px-Red.jpg'])
    expect(r.pictures.get(c.image!.split('/').pop()!)).toEqual({ buf: JPEG, type: 'image/jpeg' })
  })
  it('through cardFor, the search and the image fetch share one 12 s abort signal (one budget for the whole card)', async () => {
    const signals: unknown[] = []
    const f = (async (u: string, init?: { signal?: AbortSignal }) => { signals.push(init?.signal); return u.includes('/w/rest.php/') ? wiki('//upload.wikimedia.org/wikipedia/commons/thumb/e/e6/Red.jpg/60px-Red.jpg') : img(JPEG)() }) as unknown as typeof fetch
    const r = mk()
    expect(await cardFor(r.store, { words: 'show me a red panda', keys: [] }, { fetch: f, now: NOW, pictures: r.pictures })).toMatchObject({ kind: 'picture', state: 'ok' })
    expect(signals).toHaveLength(2)
    expect(signals[0]).toBeInstanceOf(AbortSignal)
    expect(signals[1]).toBe(signals[0])
    expect(CARD_BUDGET_MS).toBe(12_000)
  })
  it('no result, or no thumbnail: the empty state', async () => {
    const { f, urls } = pictureFetch(null, img(JPEG))
    expect(await mk().build({ kind: 'picture', query: 'zzzz', keys: [] }, { fetch: f })).toMatchObject({ state: 'empty', lines: ['No picture found'] })
    expect(urls).toHaveLength(1)
  })
  it('both Wikimedia hosts are allowed, at 500 px', async () => {
    for (const host of ['thumb.wikimedia.org', 'upload.wikimedia.org']) {
      const { f, urls } = pictureFetch(`//${host}/wikipedia/commons/thumb/e/e6/Red.jpg/60px-Red.jpg?utm_source=en.wikipedia.org`, img(JPEG))
      const c = await mk().build({ kind: 'picture', query: 'red panda', keys: [] }, { fetch: f })
      expect(c.state).toBe('ok')
      expect(urls[1]).toBe(`https://${host}/wikipedia/commons/thumb/e/e6/Red.jpg/500px-Red.jpg`)
    }
  })
  it('a thumbnail on any other host or not https is never fetched', async () => {
    for (const bad of ['https://evil.example/a/60px-a.jpg', 'http://upload.wikimedia.org/a/60px-a.jpg', 'https://upload.wikimedia.org.evil.example/a/60px-a.jpg', 'https://commons.wikimedia.org/a/60px-a.jpg']) {
      const { f, urls } = pictureFetch(bad, img(JPEG))
      const c = await mk().build({ kind: 'picture', query: 'x', keys: [] }, { fetch: f })
      expect(c.state).toBe('empty'); expect(c.image).toBeUndefined()
      expect(urls).toHaveLength(1)
    }
  })
  it('an image over 2 MB, or one that is not a JPEG or PNG: the error state, nothing stored', async () => {
    for (const body of [Buffer.concat([JPEG, Buffer.alloc(3 * 1024 * 1024)]), Buffer.from('<html>not an image</html>')]) {
      const { f } = pictureFetch('//upload.wikimedia.org/a/60px-a.jpg', img(body))
      const c = await mk().build({ kind: 'picture', query: 'x', keys: [] }, { fetch: f })
      expect(c.state).toBe('error'); expect(c.image).toBeUndefined()
    }
  })
  it('the search failing: the error state', async () => {
    const c = await mk().build({ kind: 'picture', query: 'x', keys: [] }, { fetch: (async () => json({}, 503)) as unknown as typeof fetch })
    expect(c.state).toBe('error')
  })
})

describe('picture store', () => {
  it('keeps the last 10', () => {
    const p = createPictureStore()
    const ids = Array.from({ length: 11 }, (_, i) => p.put(Buffer.from([i]), 'image/png'))
    expect(p.get(ids[0])).toBeUndefined()
    expect(p.get(ids[10])).toEqual({ buf: Buffer.from([10]), type: 'image/png' })
    expect(new Set(ids).size).toBe(11)
  })
})

it('every card keeps to one heading of 22 and at most 5 lines of 28', async () => {
  const r = mk()
  for (let i = 0; i < 8; i++) r.store.addTask({ title: `A very long task title number ${i} that goes on and on`, side: 'life', lane: null, estMinutes: null, firstStep: null })
  const c: Card = await r.build({ kind: 'tasks', keys: ['task_1'] })
  expect(c.lines).toHaveLength(5)
  for (const l of c.lines) expect(l.length).toBeLessThanOrEqual(28)
  expect(c.heading.length).toBeLessThanOrEqual(22)
})

describe('replyCard (quiet mode: the reply itself)', () => {
  it('one line of text, no heading, kept 8 s at least', () => { expect(replyCard('Yes.')).toEqual({ kind: 'reply', state: 'ok', heading: '', lines: ['Yes.'], holdMs: 8000 }) })
  it('a longer reply is kept longer: 4 s and 400 ms a word', () => { expect(replyCard(Array.from({ length: 30 }, () => 'word').join(' ')).holdMs).toBe(16_000) })
  it('never over 240 characters or 30 s', () => {
    const c = replyCard(Array.from({ length: 200 }, () => 'a').join(' '))
    expect(c.lines[0].length).toBeLessThanOrEqual(240); expect(c.lines[0].endsWith('…')).toBe(true); expect(c.holdMs).toBe(30_000)
  })
})

// ---- app cards (quick cards): the Hub app's own data, one spoken line ----
const blankLog = { kcal: null, proteinG: null, carbsG: null, fatG: null, photoPath: null }
const metric = (db: DatabaseSync, name: string, value: number, unit: string, at: string) =>
  db.prepare("INSERT INTO logs (kind, side, name, value, unit, raw, at) VALUES ('metric','life',?,?,?,?,?)").run(name, value, unit, name, at)
const profile = (db: DatabaseSync, at: string) => { metric(db, 'height', 171, 'cm', at); metric(db, 'age', 36, 'years', at); metric(db, 'weight', 90, 'kg', at) }
const meal = (s: ReturnType<typeof createStore>, kcal: number, at: string) => s.addLog({ ...blankLog, kind: 'meal', side: 'life', name: 'Meal', value: null, unit: null, raw: 'meal', kcal, at })
const drink = (s: ReturnType<typeof createStore>, ml: number, at: string) => s.addLog({ ...blankLog, kind: 'water', side: 'life', name: 'Water', value: ml, unit: 'ml', raw: `water ${ml}`, at })
const night = (db: DatabaseSync, day: string, mins: number) => ingestHealth(db, { sleep: [{ session_end_time: `${day}T07:00:00Z`, duration_seconds: mins * 60, stages: [] }] })
const mkStore = () => createStore(openDb(':memory:'))
const LONG_AGO = '2026-10-01T07:00:00.000Z'

describe('appCard', () => {
  const env = { state: process.env.SPA_STATE, history: process.env.SPA_HISTORY }
  afterEach(() => {
    if (env.state === undefined) delete process.env.SPA_STATE; else process.env.SPA_STATE = env.state
    if (env.history === undefined) delete process.env.SPA_HISTORY; else process.env.SPA_HISTORY = env.history
  })
  const spaFile = (state: unknown) => {
    const dir = mkdtempSync(join(tmpdir(), 'spa-'))
    process.env.SPA_HISTORY = join(dir, 'none.jsonl')
    process.env.SPA_STATE = join(dir, 'state.json')
    if (state !== null) writeFileSync(process.env.SPA_STATE, JSON.stringify(state))
  }

  it('spa: no state file is the empty state', () => {
    spaFile(null)
    expect(appCard(mkStore(), 'spa', NOW)).toEqual({ kind: 'app', app: 'spa', state: 'empty', heading: 'Spa', lines: ['No spa reading yet.'], data: { spa: null } })
  })

  it('kcal: what is left of the target, then how far over', () => {
    const s = mkStore(); profile(s.db, LONG_AGO)
    const target = kcalTarget(s.db, NOW)!
    meal(s, 450.4, '2026-11-13T08:00:00.000Z'); meal(s, 730, '2026-11-13T11:00:00.000Z')
    const c = appCard(s, 'kcal', NOW)
    expect(c).toEqual({ kind: 'app', app: 'kcal', state: 'ok', heading: 'Food', lines: [`${target.target - 1180} kcals left.`], data: { kcal: 1180.4, target } })
    meal(s, 5000, '2026-11-13T11:30:00.000Z')
    expect(appCard(s, 'kcal', NOW).lines).toEqual([`${6180 - target.target} over.`])
  })
  it('kcal: no target is the empty state', () => {
    const s = mkStore(); meal(s, 450, '2026-11-13T08:00:00.000Z')
    expect(appCard(s, 'kcal', NOW)).toEqual({ kind: 'app', app: 'kcal', state: 'empty', heading: 'Food', lines: ['No calorie target yet.'], data: { kcal: 450, target: null } })
  })

  it('tasks: the morning dailies and the work tasks, whatever the clock', () => {
    const s = mkStore()
    expect(appCard(s, 'tasks', NOW)).toEqual({ kind: 'app', app: 'tasks', state: 'empty', heading: 'Tasks', lines: ['No tasks today.'], data: { side: 'work', tasks: [], dailies: [], total: 0 }, holdMs: 30000 })
    s.addTask({ title: 'Quote', side: 'work', lane: 'client', estMinutes: 15, firstStep: null })
    s.addTask({ title: 'Bins', side: 'life', lane: 'own', estMinutes: 5, firstStep: null })
    const one = appCard(s, 'tasks', NOW)
    expect(one.state).toBe('ok'); expect(one.lines).toEqual(['1 work task.'])
    expect((one.data as { tasks: { title: string }[] }).tasks.map((t) => t.title)).toEqual(['Quote'])
    const bed = addDaily(s.db, { title: 'Make bed' }, LONG_AGO); addDaily(s.db, { title: 'Coffee' }, LONG_AGO); toggleTick(s.db, bed.id, NOW)
    s.addTask({ title: 'Invoice', side: 'work', lane: 'client', estMinutes: 15, firstStep: null })
    const both = appCard(s, 'tasks', NOW)
    expect(both.lines).toEqual(['1 of 2 morning tasks left, 2 work tasks.'])
    expect((both.data as { dailies: { title: string; done: boolean }[] }).dailies.map((d) => [d.title, d.done])).toEqual([['Make bed', true], ['Coffee', false]])
    expect((appCard(s, 'tasks', '2026-11-14T12:00:00.000Z').data as { tasks: unknown[] }).tasks).toHaveLength(2) // Saturday: still the work tasks
  })

  it.each([[430, '7 hours 10 minutes sleep.'], [420, '7 hours sleep.'], [70, '1 hour 10 minutes sleep.'], [45, '45 minutes sleep.'], [60, '1 hour sleep.'], [61, '1 hour 1 minute sleep.']])('sleep: %i min asleep → "%s"', (mins, line) => {
    const s = mkStore(); night(s.db, '2026-11-13', mins)
    const c = appCard(s, 'sleep', NOW)
    expect(c.state).toBe('ok'); expect(c.heading).toBe('Sleep'); expect(c.lines).toEqual([line])
    expect(c.data).toMatchObject({ night: { asleep_min: mins }, napMin: 0 })
    expect(Object.keys(c.data as object).sort()).toEqual(['dayShape', 'healthStatus', 'napMin', 'night'])
  })
  it('sleep: no night is the empty state', () => {
    const c = appCard(mkStore(), 'sleep', NOW)
    expect(c.state).toBe('empty'); expect(c.lines).toEqual(['No night in yet.']); expect(c.data).toMatchObject({ night: null })
  })

  it('shopping: how many are on the list', () => {
    const s = mkStore()
    expect(appCard(s, 'shopping', NOW)).toEqual({ kind: 'app', app: 'shopping', state: 'empty', heading: 'Shopping', lines: ['Nothing on the list.'], data: { items: [] } })
    shoppingAdd(s.db, 'Milk', null, NOW); shoppingAdd(s.db, 'Onion powder', '1 jar', NOW)
    const c = appCard(s, 'shopping', NOW)
    expect(c.state).toBe('ok'); expect(c.lines).toEqual(['2 on the list.'])
    expect((c.data as { items: { item: string }[] }).items.map((i) => i.item)).toEqual(['Milk', 'Onion powder'])
  })

  it('water: litres so far, always the ok state', () => {
    const s = mkStore()
    const none = appCard(s, 'water', NOW)
    expect(none.state).toBe('ok'); expect(none.heading).toBe('Water'); expect(none.lines).toEqual(['No water logged yet.'])
    drink(s, 1000, '2026-11-13T09:00:00.000Z')
    expect(appCard(s, 'water', NOW).lines).toEqual(['1 litre so far.'])
    drink(s, 250, '2026-11-13T10:00:00.000Z')
    const c = appCard(s, 'water', NOW)
    expect(c.lines).toEqual(['1.25 litres so far.']); expect(c.data).toMatchObject({ water: { ml: 1250, goal: 2000 } })
  })

  it('habits: done of today, kept 20 s for a tap', () => {
    const s = mkStore()
    expect(appCard(s, 'habits', NOW)).toEqual({ kind: 'app', app: 'habits', state: 'empty', heading: 'Daily', lines: ['No dailies today.'], data: { dailies: [], total: 0 }, holdMs: 20000 })
    const a = addDaily(s.db, { title: 'Stretch' }, LONG_AGO); addDaily(s.db, { title: 'Shower' }, LONG_AGO)
    addDaily(s.db, { title: 'Gym', days: ['sat'] }, LONG_AGO) // not a Friday daily
    toggleTick(s.db, a.id, NOW)
    const c = appCard(s, 'habits', NOW)
    expect(c.state).toBe('ok'); expect(c.lines).toEqual(['1 of 2 dailies done.']); expect(c.holdMs).toBe(20000)
    expect(c.data).toMatchObject({ dailies: [{ title: 'Stretch', done: true }, { title: 'Shower', done: false }], total: 3 })
  })

  it('the numbers are the ones /today gives on the same db', async () => {
    const db = openDb(':memory:'), s = createStore(db)
    const now = new Date().toISOString(), day = now.slice(0, 10)
    profile(db, LONG_AGO); meal(s, 640, now); drink(s, 500, now); night(db, day, 430)
    const d = addDaily(db, { title: 'Stretch' }, LONG_AGO); toggleTick(db, d.id, now)
    s.addTask({ title: 'Quote', side: 'work', lane: 'client', estMinutes: 15, firstStep: null })
    s.addTask({ title: 'Bins', side: 'life', lane: 'own', estMinutes: 5, firstStep: null })
    const api = createApi(db)
    const today = async (side: string) => (await api.request(`/api/today?side=${side}`)).json() as Promise<Record<string, unknown>>
    const body = await today('life')
    const data = (app: Parameters<typeof appCard>[1]) => JSON.parse(JSON.stringify(appCard(s, app, now).data)) as Record<string, unknown>
    expect(data('kcal').kcal).toBe(body.kcalToday)
    expect(body.kcalTarget).not.toBeNull(); expect(data('kcal').target).toEqual(body.kcalTarget)
    expect(data('water').water).toEqual(body.water)
    expect(data('habits').dailies).toEqual(body.dailies); expect(data('habits').total).toBe(body.dailiesTotal)
    expect(body.night).not.toBeNull(); expect(data('sleep').night).toEqual(body.night)
    expect(data('sleep').napMin).toEqual(body.napMin); expect(data('sleep').dayShape).toEqual(body.dayShape)
    expect(data('tasks').tasks).toEqual((await today('work')).tasks)
    expect(data('tasks').dailies).toEqual(body.dailies)
    expect((data('tasks').tasks as unknown[]).length).toBe(1)
  })

  it('buildCard never builds an app card: they come from appCard and hooverCard', async () => {
    expect(await buildCard(mkStore(), { kind: 'app', keys: [] }, { fetch: noFetch, now: NOW, pictures: createPictureStore() })).toEqual({ kind: 'app', state: 'error', heading: 'Card', lines: ['Not available'] })
  })
})

describe('createQuick: the list match and the daily voice tick', () => {
  const ticks = (db: DatabaseSync) => (db.prepare('SELECT count(*) n FROM daily_ticks').get() as { n: number }).n
  it('a tick line with one matching daily ticks it once; said again it stays ticked', () => {
    const s = mkStore(); const d = addDaily(s.db, { title: 'Stretching' }, LONG_AGO); addDaily(s.db, { title: 'Vitamins' }, LONG_AGO)
    const q = createQuick(s, () => NOW)
    const hit = q.match(normalise('Done stretching.'))
    expect(hit).toEqual({ app: 'habits', tick: { id: d.id, title: 'Stretching', done: false } })
    const b = q.build(hit!)
    expect(b.line).toBe('Stretching ticked.'); expect(b.card.lines).toEqual(['Stretching ticked.'])
    expect(b.card).toMatchObject({ kind: 'app', app: 'habits', state: 'ok', holdMs: 20000, data: { dailies: [{ title: 'Stretching', done: true }, { title: 'Vitamins', done: false }] } })
    expect(ticks(s.db)).toBe(1)
    const again = q.match(normalise('done stretching'))
    expect(again).toEqual({ app: 'habits', tick: { id: d.id, title: 'Stretching', done: true } })
    const b2 = q.build(again!)
    expect(b2.line).toBe('Already ticked.'); expect(b2.card.lines).toEqual(['Already ticked.'])
    expect(ticks(s.db)).toBe(1)
    expect((b2.card.data as { dailies: { done: boolean }[] }).dailies[0].done).toBe(true)
  })
  it('a stale hit never un-ticks: build on a daily ticked since the match leaves it ticked', () => {
    const s = mkStore(); const d = addDaily(s.db, { title: 'Stretching' }, LONG_AGO)
    const q = createQuick(s, () => NOW)
    const hit = q.match('done stretching')!
    toggleTick(s.db, d.id, NOW)
    q.build(hit)
    expect(ticks(s.db)).toBe(1)
  })
  it('two dailies with the same title: no tick, the line falls through to the list', () => {
    const s = mkStore(); addDaily(s.db, { title: 'Stretching' }, LONG_AGO); addDaily(s.db, { title: 'Stretching' }, LONG_AGO)
    const q = createQuick(s, () => NOW)
    expect(q.match('done stretching')).toBeNull()
    expect(ticks(s.db)).toBe(0)
  })
  it('"done" alone and a title that is not a daily match nothing', () => {
    const s = mkStore(); addDaily(s.db, { title: 'Stretching' }, LONG_AGO)
    const q = createQuick(s, () => NOW)
    expect(q.match('done')).toBeNull(); expect(q.match('done hoovering')).toBeNull()
  })
  it('a list phrase gives the card and its own line', () => {
    const s = mkStore(); const q = createQuick(s, () => NOW)
    expect(q.match(normalise('Hey Jarvis, shopping list'))).toEqual({ app: 'shopping' })
    const b = q.build({ app: 'shopping' })
    expect(b.line).toBe('Nothing on the list.'); expect(b.card).toEqual(appCard(s, 'shopping', NOW))
    expect(q.match(normalise('is the spa open on Sunday'))).toBeNull()
  })
})

describe('hooverCard', () => {
  const state = { status: 'Charging', battery: 96, rooms: [{ id: 1, name: 'Kitchen' }], active: [] }
  const fake = (s: () => Promise<typeof state>) => ({ state: s }) as unknown as Hoover
  it('ok: the hoover state as the app card data', async () => {
    expect(await hooverCard(fake(async () => state))).toEqual({ kind: 'app', app: 'hoover', state: 'ok', heading: 'Hoover', lines: [], data: { state } })
  })
  it('a hoover that cannot be reached is the error card, never a throw', async () => {
    expect(await hooverCard(fake(async () => { throw new Error('offline') }))).toBe(HOOVER_ERROR)
    expect(HOOVER_ERROR).toEqual({ kind: 'app', app: 'hoover', state: 'error', heading: 'Hoover', lines: [], data: { state: null } })
    expect(HOOVER_LOADING).toEqual({ kind: 'app', app: 'hoover', state: 'loading', heading: 'Hoover', lines: [], data: { state: null } })
  })
  it('an ended Tuya trial is the trial card', async () => {
    expect(await hooverCard(fake(async () => { throw new HooverTrial() }))).toBe(HOOVER_TRIAL_CARD)
    expect(HOOVER_TRIAL_CARD).toEqual({ kind: 'app', app: 'hoover', state: 'error', heading: 'Hoover', lines: [], data: { state: null, why: 'trial' } })
  })
})

describe('how long he slept: one form for the screen, one for the voice', () => {
  const CASES: [number, string, string][] = [[430, '7 h 10 min', '7 hours 10 minutes'], [420, '7 h', '7 hours'], [61, '1 h 1 min', '1 hour 1 minute'], [45, '45 min', '45 minutes'], [1, '1 min', '1 minute'], [429.6, '7 h 10 min', '7 hours 10 minutes']]
  it.each(CASES)('%s min on screen: %s', (min, screen) => { expect(sleepLength(min)).toBe(screen) })
  it.each(CASES)('%s min spoken: %#', (min, _screen, spoken) => { expect(sleepSpoken(min)).toBe(spoken) })
  it('the quick sleep ask speaks words, never "h" or "min"', () => {
    const s = mkStore(); night(s.db, '2026-11-13', 430)
    const { line, card } = createQuick(s, () => NOW).build({ app: 'sleep' })
    expect(line).toBe('7 hours 10 minutes sleep.'); expect(card.lines).toEqual([line])
  })
  it('the Health card shows the short form and gives Jarvis the words', () => {
    const s = mkStore(); night(s.db, '2026-11-13', 430)
    const c = appCard(s, 'health', NOW)
    expect((c.data as { rows: { label: string; value: string }[] }).rows.find((r) => r.label === 'Sleep')!.value).toBe('7 h 10 min')
    expect(c.lines).toContain('7 hours 10 minutes sleep.'); expect(c.lines.join(' ')).not.toMatch(/\d (h|min)\b/)
  })
})

describe('Health: what is synced shows, whatever else is missing', () => {
  const NAP = ['2026-11-13T15:00:00.000Z', '2026-11-13T15:25:00.000Z', 1500, '[]'] as const // an afternoon nap: ends after 14:00, so it is no night
  const rowsOf = (c: Card) => (c.data as { rows: unknown[] }).rows
  it('steps with no profile: a Steps row and sentence, no Burnt, and the card is not empty', () => {
    const s = mkStore(); s.db.prepare('INSERT INTO steps (day, count, at) VALUES (?, ?, ?)').run('2026-11-13', 5210, NOW)
    const c = appCard(s, 'health', NOW)
    expect(c.state).toBe('ok')
    expect(rowsOf(c)).toEqual([{ label: 'Steps', value: '5,210' }, { label: 'Sleep', value: 'No night in yet.' }])
    expect(c.lines).toEqual(['Add height, age and weight to get a calorie target.', '5,210 steps', 'No night in yet.'])
  })
  it('a nap with no night: the nap on the Health card and in the sleep ask, never "No night in yet", and not empty', () => {
    const s = mkStore(); s.db.prepare('INSERT INTO sleep_sessions (start, end, duration_s, stages) VALUES (?, ?, ?, ?)').run(...NAP)
    const h = appCard(s, 'health', NOW), sleep = appCard(s, 'sleep', NOW)
    expect(h.state).toBe('ok'); expect(rowsOf(h)).toEqual([{ label: 'Sleep', value: '25 min nap' }])
    expect(h.lines).toEqual(['Add height, age and weight to get a calorie target.', '25 minutes nap.'])
    expect(sleep.state).toBe('ok'); expect(sleep.lines).toEqual(['25 minutes nap.']); expect(sleep.data).toMatchObject({ night: null, napMin: 25 })
  })
})

describe('the Health card (the menu\'s Health tile)', () => {
  const full = () => {
    const s = mkStore(); profile(s.db, LONG_AGO); meal(s, 640, NOW)
    s.db.prepare('INSERT INTO steps (day, count, at) VALUES (?, ?, ?)').run('2026-11-13', 5210, NOW)
    night(s.db, '2026-11-13', 430)
    return s
  }
  const health = (s: ReturnType<typeof mkStore>) => appCard(s, 'health', NOW)
  it('calories as the app says them, then protein, steps and burn, and last night', () => {
    const s = full(), kt = kcalTarget(s.db, NOW)!, c = health(s)
    const hero = foodHero(640, kt.target, kt.steps ? { bonus: kt.stepsBonus, today: kt.steps.today } : undefined)!
    expect(c).toMatchObject({ kind: 'app', app: 'health', state: 'ok', heading: 'Health' })
    expect(c.lines).toEqual([
      `${hero.num} kcal ${hero.word}`, hero.sub,
      proteinLine({ eaten: proteinToday(s.db, '2026-11-13'), target: proteinTarget(s.db, '2026-11-13')! }).text,
      burnLine(kt.burn), '7 hours 10 minutes sleep.',
    ])
    expect(burnLine(kt.burn)).toMatch(/^5,210 steps · about [\d,]+ kcal burnt so far$/)
    const eaten = proteinToday(s.db, '2026-11-13'), goal = proteinTarget(s.db, '2026-11-13')!
    expect(c.data).toEqual({ kcal: 640, target: kt, rows: [
      { label: 'Protein', value: `${eaten} of ${goal} g · ${goal - eaten} g to go`, frac: eaten / goal },
      { label: 'Steps', value: '5,210' },
      { label: 'Burnt', value: `about ${kt.burn.soFar.toLocaleString('en-GB')} kcal so far` },
      { label: 'Sleep', value: '7 h 10 min' },
    ] })
  })
  it('over the target says over', () => {
    const s = full(); meal(s, 5000, NOW)
    expect(health(s).lines[0]).toMatch(/^[\d,]+ kcal over$/)
  })
  it('naps, the gym lifts and today\'s units each add one row; yesterday\'s drink does not', () => {
    const s = full()
    s.db.prepare('INSERT INTO sleep_sessions (start, end, duration_s, stages) VALUES (?, ?, ?, ?)').run('2026-11-13T10:00:00.000Z', '2026-11-13T10:25:00.000Z', 1500, '[]')
    const ex = (name: string) => ({ exId: name, name, sets: [{ w: 40, r: 12, e: 3, at: null }] })
    saveGym(s.db, { days: ['2026-11-13'], restDays: [], weekTarget: 3, rampSteps: [], rampTicks: [], at: NOW, sessions: [{ start: '2026-11-13T09:00:00.000Z', end: '2026-11-13T09:45:00.000Z', dayId: null, mets: 5, exercises: ['Bench press', 'Squat', 'Row', 'Curl'].map(ex) }] })
    const drinkUnits = (units: number, at: string) => s.addLog({ kind: 'meal', side: 'life', name: 'Beer', value: null, unit: null, kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, alcoholUnits: units, photoPath: null, raw: 'x', at })
    drinkUnits(2.3, NOW); drinkUnits(1.1, NOW); drinkUnits(4, '2026-11-12T20:00:00.000Z')
    expect((health(s).data as { rows: { label: string; value: string; sub?: string }[] }).rows.slice(-3)).toEqual([
      { label: 'Sleep', value: '7 h 10 min', sub: 'Plus a 25m nap: 7h 35m in total.' },
      { label: 'Training', value: 'Bench press, Squat +2 more' },
      { label: 'Alcohol', value: '3.4 units today' },
    ])
    expect(health(s).lines.slice(-4)).toEqual(['7 hours 10 minutes sleep.', 'Plus a 25m nap: 7h 35m in total.', 'Gym today: Bench press, Squat +2 more', 'Alcohol: 3.4 units today'])
  })
  it('no steps synced: the burn is said without the steps half', () => {
    const s = full(); s.db.exec('DELETE FROM steps')
    expect(health(s).lines.find((l) => l.includes('burnt'))).toMatch(/^about [\d,]+ kcal burnt so far$/)
    expect((health(s).data as { rows: { label: string }[] }).rows.map((r) => r.label)).toEqual(['Protein', 'Burnt', 'Sleep'])
  })
  it('no profile and no night: the app\'s two lines, and the card is empty', () => {
    const c = health(mkStore())
    expect(c.state).toBe('empty'); expect(c.lines).toEqual(['Add height, age and weight to get a calorie target.', 'No night in yet.'])
    expect(c.data).toEqual({ kcal: 0, target: null, rows: [{ label: 'Sleep', value: 'No night in yet.' }] })
  })
  it('no profile but a night in: not empty', () => {
    const s = mkStore(); night(s.db, '2026-11-13', 430)
    expect(health(s).state).toBe('ok')
  })
})


describe('menuAppCard: a slow tile still lands its error card before the 10 s menu pick drops it', () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })
  it('the menu budget is under the pick window', () => { expect(MENU_BUDGET_MS).toBeLessThan(10_000) })
  it('weather aborts its fetch at the menu budget (AbortSignal.timeout ignores fake timers, so the wait asked for is checked)', async () => {
    const t = vi.spyOn(AbortSignal, 'timeout')
    const store = createStore(openDb(':memory:'))
    expect(await menuAppCard(store, 'weather', { fetch: (async () => { throw new Error('offline') }) as typeof fetch, now: NOW, pictures: createPictureStore() })).toMatchObject({ kind: 'weather', state: 'error' })
    expect(t).toHaveBeenCalledWith(MENU_BUDGET_MS)
  })
  it('a hoover that never answers: the hoover error card by the menu budget', async () => {
    vi.useFakeTimers()
    const store = createStore(openDb(':memory:'))
    const hoover = { state: () => new Promise(() => {}) } as unknown as Hoover
    const c = menuAppCard(store, 'hoover', { fetch: (async () => { throw new Error('x') }) as typeof fetch, now: NOW, pictures: createPictureStore(), hoover })
    await vi.advanceTimersByTimeAsync(MENU_BUDGET_MS + 10)
    await expect(c).resolves.toBe(HOOVER_ERROR)
  })
})

describe('menuAppCard: the Hub page tiles (desk tiles, 12-08)', () => {
  const deps = () => ({ fetch: (async () => { throw new Error('offline') }) as typeof fetch, now: NOW, pictures: createPictureStore() })
  // These three pages fetch for themselves: the card only picks the kind.
  it.each([['music', 'Music'], ['heaters', 'Heaters'], ['history', 'History'], ['reminders', 'Reminders'], ['reading', 'Reading'], ['mail', 'Mail']] as const)('%s: a bare app card', async (a, heading) => {
    expect(await menuAppCard(createStore(openDb(':memory:')), a, deps())).toEqual({ kind: 'app', app: a, state: 'ok', heading, lines: [''], data: {} })
  })
  it('sleep: the Hub page data (data.today) on top of the voice card; the voice card itself has none', async () => {
    const store = createStore(openDb(':memory:'))
    const c = await menuAppCard(store, 'sleep', deps())
    expect(c).toMatchObject({ app: 'sleep', state: 'empty', lines: ['No night in yet.'] })
    expect(Object.keys((c.data as { today: object }).today).sort()).toEqual(['dayShape', 'healthStatus', 'napMin', 'night', 'nightDetail', 'sleepRegularity', 'stress'])
    expect((appCard(store, 'sleep', NOW).data as { today?: unknown }).today).toBeUndefined()
  })
  it('work: the clock and hour bars get the numbers GET /api/today?side=work gives', async () => {
    const db = openDb(':memory:'), store = createStore(db), now = new Date().toISOString()
    store.addTask({ title: 'Quote', side: 'work', lane: 'client', estMinutes: 15, firstStep: null })
    startBlock(db, { side: 'work', lane: 'client' }, now)
    store.setSetting('focus_min', '25')
    const c = await menuAppCard(store, 'work', { ...deps(), now })
    const body = await (await createApi(db).request('/api/today?side=work')).json() as Record<string, unknown>
    const sent = JSON.parse(JSON.stringify(c.data)) as { today: Record<string, unknown>; focusMin: number }
    expect(c).toMatchObject({ kind: 'app', app: 'work', state: 'ok', heading: 'Work' })
    expect(sent.focusMin).toBe(25)
    expect(Object.keys(sent.today).sort()).toEqual(['blocksToday', 'lanes', 'running', 'targets', 'tasks'])
    for (const k of Object.keys(sent.today)) expect(sent.today[k], k).toEqual(body[k])
    expect((sent.today.blocksToday as unknown[]).length).toBe(1)
  })
  it('sleep: a broken database is an error, which the talk session shows as "Couldn\'t open"', async () => {
    const db = openDb(':memory:'), store = createStore(db)
    db.close()
    await expect(menuAppCard(store, 'sleep', deps())).rejects.toThrow()
  })
})
