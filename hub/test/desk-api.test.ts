import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { CalEvent } from '../src/calendar.js'
import { openDb } from '../src/db.js'
import { createDeskApi } from '../src/deskApi.js'
import { createOnScreen } from '../src/onScreen.js'
import { createPictureStore } from '../src/deskCards.js'
import { saveCook } from '../src/cooking.js'
import { buildRecipe, newCook } from '../src/cookSlides.js'
import { createStore } from '../src/store.js'
import { waterToday } from '../src/water.js'

const NOW = '2026-11-13T12:00:00.000Z'
const blankLog = { kcal: null, proteinG: null, carbsG: null, fatG: null, photoPath: null }
type Deps = Parameters<typeof createDeskApi>[1]
function mk(o: Partial<Deps> = {}) {
  const db = openDb(':memory:')
  const app = createDeskApi(createStore(db), { allowed: () => true, now: () => NOW, ...o })
  const xp = (reason: string) => db.prepare('INSERT INTO xp_events (reason, points, at) VALUES (?, 1, ?)').run(reason, NOW)
  const get = async (path: string) => { const r = await app.request(path); return { status: r.status, body: r.status === 200 ? await r.json() : null } }
  return { db, app, xp, get }
}
const ev = (id: string, startIso: string, o: Partial<CalEvent> = {}): CalEvent => ({ id, title: `Meeting ${id}`, start: startIso, end: startIso, allDay: false, ...o })
const inMin = (m: number) => new Date(Date.parse(NOW) + m * 60_000).toISOString()

describe('GET /api/desk/status', () => {
  it('says whether the engineer is making or waiting, and nothing else about the job', async () => {
    expect((await mk({ design: () => 'making' }).get('/api/desk/status')).body.design).toBe('making')
    expect((await mk().get('/api/desk/status')).body.design).toBeNull()
  })
  it('403 when the caller is not allowed', async () => {
    const r = mk({ allowed: () => false })
    expect((await r.get('/api/desk/status')).status).toBe(403)
    expect((await r.get('/api/desk/status?since=0')).status).toBe(403)
  })
  it('with no since: a cursor only, never old events', async () => {
    const r = mk()
    r.xp('steps:2026-11-13:1'); r.xp('level:6')
    const { status, body } = await r.get('/api/desk/status')
    expect(status).toBe(200)
    expect(body.events).toEqual([])
    expect(body.cursor).toBe(2)
  })
  it('carries the owner name setting, "" when unset', async () => {
    const r = mk()
    expect((await r.get('/api/desk/status')).body.owner).toBe('')
    createStore(r.db).setSetting('owner_name', ' Sam ')
    expect((await r.get('/api/desk/status')).body.owner).toBe('Sam')
  })
  it('an empty table has cursor 0', async () => { expect((await mk().get('/api/desk/status')).body.cursor).toBe(0) })
  it('events after the cursor: goals are proud, level and quest excited, anything else ignored', async () => {
    const r = mk()
    r.xp('water:2026-11-12')
    const { cursor } = (await r.get('/api/desk/status')).body
    r.xp('steps:2026-11-13:1'); r.xp('level:7'); r.xp('meal:log:1'); r.xp('protein:2026-11-13'); r.xp('quest:4')
    const { body } = await r.get(`/api/desk/status?since=${cursor}`)
    expect(body.events).toEqual([
      { key: 'steps:2026-11-13:1', mood: 'proud', text: 'Step goal hit' }, { key: 'level:7', mood: 'excited', text: 'Level 7' },
      { key: 'protein:2026-11-13', mood: 'proud', text: 'Protein goal hit' }, { key: 'quest:4', mood: 'excited', text: 'Quest done' },
    ])
    expect(body.cursor).toBe(cursor + 5)
  })
  it('water has its own words, and a long meeting title is clipped', async () => {
    const r = mk({ events: async () => [ev('abc', inMin(5), { title: 'Quarterly planning with the whole team and guests' })] })
    r.db.prepare("INSERT INTO settings (key, value) VALUES ('bubbles', 'off')").run() // with bubbles on, the meeting bubble carries this; off keeps the old caption
    r.xp('water:2026-11-13')
    const { body } = await r.get('/api/desk/status?since=0')
    expect(body.events.map((e: { text: string }) => e.text)).toEqual(['Water goal hit', 'Quarterly planning with the… at 12:05'])
  })
  it('a since that is not a whole number is treated as none', async () => {
    const r = mk(); r.xp('level:7')
    expect((await r.get('/api/desk/status?since=abc')).body.events).toEqual([])
  })
  it('a meeting starting within 10 minutes is a worried event, and the next meeting is named', async () => {
    const r = mk({ events: async () => [ev('past', inMin(-30)), ev('allday', '2026-11-13', { allDay: true }), ev('gone', inMin(5), { cancelled: true }), ev('abc', inMin(9)), ev('later', inMin(90))] })
    r.db.prepare("INSERT INTO settings (key, value) VALUES ('bubbles', 'off')").run() // with bubbles on, the meeting bubble carries this; off keeps the old caption
    const { body } = await r.get('/api/desk/status?since=0')
    expect(body.events).toEqual([{ key: 'meeting:abc', mood: 'worried', text: 'Meeting abc at 12:09' }])
    expect(body.nextMeeting).toEqual({ title: 'Meeting abc', at: inMin(9) })
  })
  it('a meeting 11 minutes away is the next meeting but not an event yet', async () => {
    const r = mk({ events: async () => [ev('abc', inMin(11))] })
    const { body } = await r.get('/api/desk/status?since=0')
    expect(body.events).toEqual([])
    expect(body.nextMeeting).toEqual({ title: 'Meeting abc', at: inMin(11) })
  })
  it('the calendar failing or missing: 200 with no next meeting', async () => {
    for (const events of [async () => { throw new Error('boom') }, async () => null, undefined]) {
      const { status, body } = await mk({ events }).get('/api/desk/status?since=0')
      expect(status).toBe(200)
      expect(body.nextMeeting).toBeNull()
    }
  })
  it('the calendar list is read once in 5 minutes', async () => {
    let calls = 0, now = NOW
    const r = mk({ events: async () => { calls++; return [] }, now: () => now })
    await r.get('/api/desk/status'); await r.get('/api/desk/status')
    expect(calls).toBe(1)
    now = inMin(5.1)
    await r.get('/api/desk/status')
    expect(calls).toBe(2)
  })
  it('today\'s numbers: null with no profile, steps from the steps table', async () => {
    const r = mk()
    expect((await r.get('/api/desk/status')).body).toMatchObject({ kcalLeft: null, proteinLeft: null, steps: null })
    r.db.prepare('INSERT INTO steps (day, count, at) VALUES (?, ?, ?)').run('2026-11-13', 4321, NOW)
    expect((await r.get('/api/desk/status')).body.steps).toBe(4321)
  })
  it("today's water: ml from the water rows and the goal, the same as waterToday", async () => {
    const db = openDb(':memory:'), store = createStore(db)
    const app = createDeskApi(store, { allowed: () => true, now: () => NOW })
    const water = async () => (await (await app.request('/api/desk/status')).json()).water
    expect(await water()).toEqual({ ml: 0, goal: waterToday(store, NOW).goal })
    store.addLog({ ...blankLog, kind: 'water', side: 'life', name: 'Water', value: 300, unit: 'ml', raw: 'water 300', at: NOW })
    store.addLog({ ...blankLog, kind: 'water', side: 'life', name: 'Water', value: 250, unit: 'ml', raw: 'water 250', at: '2026-11-12T12:00:00.000Z' }) // yesterday: not counted
    expect(await water()).toEqual({ ml: 300, goal: waterToday(store, NOW).goal })
    expect(waterToday(store, NOW).goal).toBeGreaterThan(0)
  })
})

describe('GET /api/desk/game-line/:id', () => {
  const gameLine = (id: string) => (id === 'win0' ? Buffer.from('RIFFxxxx') : null)
  it('serves a recorded line as audio/wav, 404 for one that is not recorded, 403 for a caller that is not allowed', async () => {
    const r = await mk({ gameLine }).app.request('/api/desk/game-line/win0')
    expect(r.status).toBe(200); expect(r.headers.get('content-type')).toBe('audio/wav')
    expect(Buffer.from(await r.arrayBuffer())).toEqual(Buffer.from('RIFFxxxx'))
    expect((await mk({ gameLine }).app.request('/api/desk/game-line/win9')).status).toBe(404)
    expect((await mk({ gameLine, allowed: () => false }).app.request('/api/desk/game-line/win0')).status).toBe(403)
  })
})

describe('GET /api/desk/picture/:id', () => {
  it('serves a stored picture with its type and nosniff; unknown ids are 404', async () => {
    const pictures = createPictureStore()
    const id = pictures.put(Buffer.from([0xff, 0xd8, 0xff, 1, 2]), 'image/jpeg')
    const r = mk({ pictures })
    const res = await r.app.request(`/api/desk/picture/${id}`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/jpeg')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(Buffer.from(await res.arrayBuffer())).toEqual(Buffer.from([0xff, 0xd8, 0xff, 1, 2]))
    expect((await r.app.request('/api/desk/picture/nope')).status).toBe(404)
  })
  it('403 when the caller is not allowed', async () => {
    const pictures = createPictureStore()
    const id = pictures.put(Buffer.from([1]), 'image/png')
    expect((await mk({ pictures, allowed: () => false }).app.request(`/api/desk/picture/${id}`)).status).toBe(403)
  })
  it('with no picture store every id is 404', async () => { expect((await mk().app.request('/api/desk/picture/abc')).status).toBe(404) })
})

describe('POST /api/desk/wakenear', () => {
  const post = (app: ReturnType<typeof mk>['app'], body: unknown) => app.request('/api/desk/wakenear', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  it('logs a near miss as numbers, and refuses anything else', async () => {
    const { app } = mk()
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    expect((await post(app, { peak: 0.37, model: 'jarvis_v1', rms: 812, routed: 15 })).status).toBe(204)
    expect(log).toHaveBeenCalledWith('desk wake near: peak 0.37, model jarvis_v1, rms 812, routed 15')
    expect((await post(app, { peak: 0.62, model: 'jarvis_v2', rms: 812, routed: 15 })).status).toBe(204)
    expect((await post(app, { peak: 0.62, model: 'brixo_v2', rms: 812, routed: 15 })).status).toBe(204) // bare Brixo since 2026-11-30
    for (const bad of [{ peak: 1.5, model: 'jarvis_v1', rms: 1, routed: 15 }, { peak: 0.3, model: 'other', rms: 1, routed: 15 }, { peak: 0.3, model: 'jarvis_v1', rms: -1, routed: 15 }, { peak: 0.3, model: 'jarvis_v1', rms: 1 }, null])
      expect((await post(app, bad)).status).toBe(400)
    log.mockRestore()
  })
})

describe('POST /api/desk/hands', () => {
  const post = (app: ReturnType<typeof mk>['app'], body: unknown) => app.request('/api/desk/hands', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const frame = (ms: number) => [ms, ...Array.from({ length: 42 }, (_, i) => i / 100)]
  it('logs a good clip on one journal line', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect((await post(mk().app, { brow: 0.31, fired: 'wave', frames: [frame(0), frame(100)] })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith(`desk hands: fired wave, brow 0.31, 2 frames ${JSON.stringify([frame(0), frame(100)])}`)
      expect((await post(mk().app, { brow: null, fired: null, frames: [frame(0)] })).status).toBe(204)
      expect(log.mock.lastCall?.[0]).toMatch(/^desk hands: fired none, brow none, 1 frames /)
    } finally { log.mockRestore() }
  })
  it('refuses a bad clip', async () => {
    const { app } = mk()
    for (const b of [{}, { frames: [] }, { frames: [[1, 2]] }, { frames: Array(41).fill(frame(0)) }, { frames: [frame(0)], fired: 'punch' },
      { frames: [frame(0)], brow: 'x' }, { frames: [[...frame(0).slice(1), 'x']] }]) expect((await post(app, b)).status).toBe(400)
  })
  it('a pump clip and a throw clip are logged with their label', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect((await post(mk().app, { brow: null, fired: 'pump', frames: [frame(0)] })).status).toBe(204)
      expect(log.mock.lastCall?.[0]).toMatch(/^desk hands: fired pump, /)
      expect((await post(mk().app, { brow: null, fired: 'rps', frames: [frame(0)] })).status).toBe(204)
      expect(log.mock.lastCall?.[0]).toMatch(/^desk hands: fired rps, /)
    } finally { log.mockRestore() }
  })
  it('a dropped count and a count that reached 3 are logged with their label', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect((await post(mk().app, { brow: null, fired: 'drop', frames: [frame(0)] })).status).toBe(204)
      expect(log.mock.lastCall?.[0]).toMatch(/^desk hands: fired drop, /)
      expect((await post(mk().app, { brow: null, fired: 'count', frames: [frame(0)] })).status).toBe(204)
      expect(log.mock.lastCall?.[0]).toMatch(/^desk hands: fired count, /)
    } finally { log.mockRestore() }
  })
  it('a crossed-arms clip and a pointing clip are logged with their label', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect((await post(mk().app, { brow: null, fired: 'cross', frames: [frame(0)] })).status).toBe(204)
      expect(log.mock.lastCall?.[0]).toMatch(/^desk hands: fired cross, /)
      expect((await post(mk().app, { brow: null, fired: 'ttt', frames: [frame(0)] })).status).toBe(204)
      expect(log.mock.lastCall?.[0]).toMatch(/^desk hands: fired ttt, /)
    } finally { log.mockRestore() }
  })
  it('a fists clip and a connect 4 pointing clip are logged with their label', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect((await post(mk().app, { brow: null, fired: 'thumbs', frames: [frame(0)] })).status).toBe(204)
      expect(log.mock.lastCall?.[0]).toMatch(/^desk hands: fired thumbs, /)
      expect((await post(mk().app, { brow: null, fired: 'c4', frames: [frame(0)] })).status).toBe(204)
      expect(log.mock.lastCall?.[0]).toMatch(/^desk hands: fired c4, /)
      expect((await post(mk().app, { brow: null, fired: 'fists', frames: [frame(0)] })).status).toBe(204)
      expect(log.mock.lastCall?.[0]).toMatch(/^desk hands: fired fists, /)
      expect((await post(mk().app, { brow: null, fired: 'menu', frames: [frame(0)] })).status).toBe(204)
      expect(log.mock.lastCall?.[0]).toMatch(/^desk hands: fired menu, /)
    } finally { log.mockRestore() }
  })
  it('403 when the caller is not allowed', async () => { expect((await post(mk({ allowed: () => false }).app, { frames: [frame(0)] })).status).toBe(403) })
})

describe('POST /api/desk/who', () => {
  const post = (app: ReturnType<typeof mk>['app'], body: unknown) => app.request('/api/desk/who', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  it('logs a name, a stranger and off', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect((await post(mk().app, { name: 'Robin', score: 0.61234, tries: 1 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk who: "Robin", score 0.612, tries 1')
      expect((await post(mk().app, { name: null, score: 0.12, tries: 4 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk who: stranger, score 0.120, tries 4')
      expect((await post(mk().app, { off: true })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk who: face id off (model did not start)')
      expect((await post(mk().app, { off: true, why: 'nobody enrolled\n' })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk who: face id off (nobody enrolled)')
    } finally { log.mockRestore() }
  })
  it('refuses a bad report', async () => {
    const { app } = mk()
    for (const b of [{}, { name: 'Robin', score: 2, tries: 1 }, { name: 'Robin', score: 0.5, tries: 0 }, { name: 'a\nb', score: 0.5, tries: 1 }, { name: 'x'.repeat(31), score: 0.5, tries: 1 }, { name: 5, score: 0.5, tries: 1 }]) expect((await post(app, b)).status).toBe(400)
  })
})

describe('POST /api/desk/presence', () => {
  const post = (app: ReturnType<typeof mk>['app'], body: unknown) => app.request('/api/desk/presence', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  it('logs a seen, a greet, a skipped greet and away', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const { app } = mk()
      for (const [body, line] of [
        [{ kind: 'seen', who: 'Robin', score: 0.934 }, 'desk presence: seen, who "Robin", score 0.93'],
        [{ kind: 'seen', who: false, score: 0.8 }, 'desk presence: seen, who stranger, score 0.80'],
        [{ kind: 'seen', who: null, score: null }, 'desk presence: seen, who null, score none'],
        [{ kind: 'greet', said: 'Hi, Robin', why: null }, 'desk presence: greet "Hi, Robin"'],
        [{ kind: 'greet', said: null, why: 'muted' }, 'desk presence: no greet (muted)'],
        [{ kind: 'away' }, 'desk presence: away'],
      ] as const) { expect((await post(app, body)).status).toBe(204); expect(log).toHaveBeenLastCalledWith(line) }
    } finally { log.mockRestore() }
  })
  it('refuses a bad report', async () => {
    const { app } = mk()
    for (const b of [{}, { kind: 'x' }, { kind: 'seen', who: 'a\nb' }, { kind: 'seen', who: null, score: 2 }, { kind: 'greet', said: null, why: null }, { kind: 'greet', said: 'hi', why: 'muted' }, { kind: 'seen', who: 5 }]) expect((await post(app, b)).status).toBe(400)
  })
  it('403 when the caller is not allowed', async () => { expect((await post(mk({ allowed: () => false }).app, { kind: 'away' })).status).toBe(403) })
})

describe('POST /api/desk/camera', () => {
  const post = (app: ReturnType<typeof mk>['app'], body: unknown) => app.request('/api/desk/camera', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  it('logs a good report', async () => { expect((await post(mk().app, { frames: 60, faces: 12 })).status).toBe(204) })
  it('refuses a bad report', async () => {
    const { app } = mk()
    for (const b of [{}, { frames: -1, faces: 0 }, { frames: 60, faces: 'x' }, { frames: 1.5, faces: 1 }]) expect((await post(app, b)).status).toBe(400)
  })
  it('logs the hand, wave and salute counts; a report without them (an older app) is still 204 and logs 0', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect((await post(mk().app, { frames: 60, faces: 12, hands: 31, waves: 2, salutes: 1 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk camera: 12/60 frames had a face, hands 31, waves 2, salutes 1')
      expect((await post(mk().app, { frames: 60, faces: 12 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk camera: 12/60 frames had a face, hands 0, waves 0, salutes 0')
    } finally { log.mockRestore() }
  })
  it('refuses a bad hand, wave or salute count', async () => {
    const { app } = mk()
    for (const extra of [{ waves: -1 }, { hands: 'x' }, { salutes: 1.5 }, { hands: null }]) expect((await post(app, { frames: 60, faces: 12, ...extra })).status).toBe(400)
  })
  it('403 when the caller is not allowed', async () => { expect((await post(mk({ allowed: () => false }).app, { frames: 1, faces: 1 })).status).toBe(403) })
})

describe('POST /api/desk/game', () => {
  const post = (app: ReturnType<typeof mk>['app'], body: unknown) => app.request('/api/desk/game', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const good = { game: 'rps', state: 'count', round: 1, james: 0, jarvis: 0, n: 3, pick: 'scissors', by: 'pumps', at: 81234567 }
  const tttGood = { game: 'ttt', state: 'think', board: '....X....', cur: -1, fill: 0, n: 1, cell: 4, via: 'point', move: 0, tip: [1.02, 0.97], path: [4], at: 81234567 }
  const B0 = '.'.repeat(42), B1 = '.'.repeat(38) + 'X...'
  const c4Good = { game: 'c4', state: 'think', board: B1, cur: -1, fill: 0, n: 1, g: 1, left: 290000, col: 3, via: 'point', move: 3, how: 'search', score: 12, tip: 3.02, path: [3], at: 81234567 }
  const menuPicked = { game: 'menu', state: 'picked', cur: -1, fill: 0, tall: false, pick: 'focus', via: 'point', tip: 2.02, path: [1, 2], at: 9 }
  it('logs every menu change on one line', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect((await post(mk().app, { game: 'menu', state: 'open', cur: -1, fill: 0, tall: true, by: 'fists', fists: [0.98, 0.02, 0.81, 0.47, 1, 1000], at: 5 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk game: menu open cur -1 fill 0 tall true by fists fists 0.98/0.02/0.81/0.47/1/1000 at 5')
      expect((await post(mk().app, { game: 'menu', state: 'open', cur: 2, fill: 1000, tall: false, at: 7 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk game: menu open cur 2 fill 1000 tall false at 7')
      expect((await post(mk().app, menuPicked)).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk game: menu picked cur -1 fill 0 tall false pick focus via point tip 2.02 path 1/2 at 9')
      expect((await post(mk().app, { game: 'menu', state: 'off', cur: -1, fill: 0, tall: true, why: 'voice', at: 11 })).status).toBe(204)
      // A4: fists held too high for 1 s
      expect((await post(mk().app, { game: 'menu', state: 'hint', cur: -1, fill: 0, tall: true, at: 12 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk game: menu hint cur -1 fill 0 tall true at 12')
    } finally { log.mockRestore() }
  })
  it('takes the app-tile menu: 10 tiles, top, the scroll strip, the games grid; clears the on-screen context at a new menu; rejects unknown names', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const apps = ['games', 'weather', 'cook', 'spa', 'health', 'hoover', 'tasks', 'shopping', 'water', 'russian']
    const games = ['rps', 'focus', 'edge', 'dots', 'countdown', 'back']
    const base = { game: 'menu', state: 'open', fill: 700, tall: true, at: 5 }
    expect((await post(mk().app, { ...base, cur: 9, tiles: apps, top: 1 })).status).toBe(204)
    expect(log).toHaveBeenLastCalledWith('desk game: menu open cur 9 fill 700 tall true tiles games/weather/cook/spa/health/hoover/tasks/shopping/water/russian top 1 at 5')
    expect((await post(mk().app, { ...base, cur: -1, tiles: apps, top: 1, strip: 'down' })).status).toBe(204)
    expect((await post(mk().app, { ...base, cur: 5, tiles: games, top: 0 })).status).toBe(204)
    expect((await post(mk().app, { game: 'menu', state: 'picked', cur: -1, fill: 0, tall: true, tiles: apps, pick: 'spa', via: 'point', tip: 8.2, path: [8, 9], at: 9 })).status).toBe(204)
    expect((await post(mk().app, { ...base, cur: 17, tiles: Array(18).fill('spa') })).status, '18 tiles').toBeLessThan(300)
    for (const bad of [{ cur: 6, tiles: games }, { cur: 8 }, { cur: 0, tiles: ['nope'] }, { cur: 0, tiles: Array(19).fill('spa') }, { cur: 0, top: 16 }, { cur: 0, strip: 'left' }]) expect((await post(mk().app, { ...base, ...bad })).status, JSON.stringify(bad)).toBe(400)
    const screen = createOnScreen(); screen.set({ app: 'spa', at: 1, text: 'Spa' })
    await post(mk({ screen }).app, { ...base, cur: -1, tiles: apps, top: 0 })
    expect(screen.get()).not.toBeNull()
    await post(mk({ screen }).app, { ...base, cur: -1, tiles: apps, top: 0, by: 'arms' })
    expect(screen.get()).toBeNull()
    // the face closed the loading card: Hub is told, and the next menu clears it
    expect((await post(mk({ screen }).app, { game: 'menu', state: 'closed', cur: -1, fill: 0, at: 6 })).status).toBe(204)
    expect(screen.closed()).toBe(true)
    await post(mk({ screen }).app, { ...base, cur: -1, tiles: apps, top: 0, by: 'arms' })
    expect(screen.closed()).toBe(false)
    log.mockRestore()
  })
  it('the Engineer tile is a name a phone may send (2026-12-27)', async () => {
    expect((await post(mk().app, { game: 'menu', state: 'picked', cur: -1, fill: 0, tall: true, tiles: ['cook', 'engineer'], pick: 'engineer', via: 'tap', at: 9 })).status).toBe(204)
  })

  it('takes the menu pictures that carry the Russian tile', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const tiles = ['rps', 'focus', 'edge', 'dots', 'countdown', 'russian']
      expect((await post(mk().app, { game: 'menu', state: 'open', cur: -1, fill: 0, tall: true, tiles, by: 'arms', at: 5 })).status).toBe(204)
      expect((await post(mk().app, { game: 'menu', state: 'picked', cur: -1, fill: 0, tall: true, tiles, pick: 'russian', via: 'tap', at: 9 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk game: menu picked cur -1 fill 0 tall true tiles rps/focus/edge/dots/countdown/russian pick russian via tap at 9')
    } finally { log.mockRestore() }
  })
  it('takes the Menu button and overtime events (2026-11-27)', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect((await post(mk().app, { game: 'menu', state: 'open', cur: -1, fill: 0, tall: true, by: 'back', at: 5 })).status).toBe(204)
      expect((await post(mk().app, { game: 'countdown', state: 'off', g: 1, why: 'menu', at: 6 })).status).toBe(204)
      expect((await post(mk().app, { game: 'dots', state: 'off', g: 1, why: 'menu', at: 6 })).status).toBe(204)
      expect((await post(mk().app, { game: 'menu', state: 'off', cur: -1, fill: 0, tall: true, why: 'menu', at: 6 })).status).toBe(204)
      expect((await post(mk().app, { game: 'countdown', state: 'round', g: 1, k: 'step', a: 50, op: 'add', b: 8, c: 58, n: 1, t: 1_800_000, at: 7 })).status).toBe(204)
      expect((await post(mk().app, { game: 'countdown', state: 'over', g: 1, score: 10, off: 0, steps: 3, ms: 1_800_000, late: true, at: 8 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk game: countdown over g 1 score 10 off 0 steps 3 ms 1800000 late true at 8')
      for (const bad of [{ ms: 1_800_001 }, { late: 'yes' }]) expect((await post(mk().app, { game: 'countdown', state: 'over', g: 1, score: 10, off: 0, steps: 3, at: 9, ...bad })).status, JSON.stringify(bad)).toBe(400)
    } finally { log.mockRestore() }
  })
  it('logs every Copy Me picture on one line and refuses a bad one', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect((await post(mk().app, { game: 'copy', state: 'show', len: 2, i: 0, seq: ['rock', 'paper'], by: 'menu', at: 5 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk game: copy show len 2 i 0 seq rock/paper by menu at 5')
      expect((await post(mk().app, { game: 'copy', state: 'over', len: 4, span: 3, best: 3, new: true, at: 9 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk game: copy over len 4 span 3 best 3 new true at 9')
      expect((await post(mk().app, { game: 'menu', state: 'picked', cur: -1, fill: 0, tall: true, pick: 'copy', via: 'tap', at: 3 })).status).toBe(204)
      for (const bad of [{ state: 'dance' }, { len: -1 }, { seq: ['point'] }, { read: 'point' }, { ph: 'x' }, { down: 'yes' }, { by: 'pumps' }, { at: 'x' }])
        expect((await post(mk().app, { game: 'copy', state: 'turn', len: 2, at: 1, ...bad })).status, JSON.stringify(bad)).toBe(400)
    } finally { log.mockRestore() }
  })
  it('logs every Edge Spot picture on one line and refuses a bad one', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect((await post(mk().app, { game: 'edge', state: 'play', g: 1, best: 0, by: 'menu', at: 5 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk game: edge play g 1 best 0 by menu at 5')
      expect((await post(mk().app, { game: 'edge', state: 'round', g: 1, r: 3, lvl: 8, frames: 8, shown: 8, shape: 'car', spot: 5, said: 'car', tap: 5, ok: true, next: 4, rev: 0, at: 1763900000000 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk game: edge round g 1 r 3 lvl 8 frames 8 shown 8 shape car spot 5 said car tap 5 ok true next 4 rev 0 at 1763900000000')
      expect((await post(mk().app, { game: 'edge', state: 'round', g: 1, r: 2, lvl: 90, frames: 90, shown: 90, shape: 'truck', spot: 0, said: 'car', tap: 1, ok: false, next: 30, rev: 0, practice: true, at: 7 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk game: edge round g 1 r 2 lvl 90 frames 90 shown 90 shape truck spot 0 said car tap 1 ok false next 30 rev 0 practice true at 7')
      expect((await post(mk().app, { game: 'edge', state: 'over', g: 1, ms: 58, best: 58, new: true, fms: 16.67, rounds: 14, at: 9 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk game: edge over g 1 ms 58 best 58 new true fms 16.67 rounds 14 at 9')
      expect((await post(mk().app, { game: 'menu', state: 'picked', cur: -1, fill: 0, tall: true, pick: 'edge', via: 'tap', at: 3 })).status).toBe(204)
      const ok = { game: 'edge', state: 'play', g: 1, at: 1 }
      for (const bad of [{ g: -1 }, { state: 'dance' }, { state: 'over' }, { ms: 60001 }, { fms: 'x' }, { spot: 8 }, { shape: 'bus' }, { by: 'pumps' }, { why: 'bored' }, { ok: 'yes' }, { at: undefined }])
        expect((await post(mk().app, { ...ok, ...bad })).status, JSON.stringify(bad)).toBe(400)
    } finally { log.mockRestore() }
  })
  it('logs the Edge Spot levels and the menu tile list, and refuses a bad one (2026-11-24)', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const line = async (body: Record<string, unknown>, text: string) => { expect((await post(mk().app, body)).status, text).toBe(204); expect(log).toHaveBeenLastCalledWith(text) }
      await line({ game: 'menu', state: 'open', cur: -1, fill: 0, tall: true, tiles: ['rps', 'focus', 'edge', 'dots'], by: 'arms', at: 5 }, 'desk game: menu open cur -1 fill 0 tall true tiles rps/focus/edge/dots by arms at 5')
      await line({ game: 'edge', state: 'play', g: 2, stage: 2, from: 30, intro: true, best: 0, by: 'menu', at: 5 }, 'desk game: edge play g 2 stage 2 from 30 intro true best 0 by menu at 5')
      await line({ game: 'edge', state: 'round', g: 2, stage: 2, r: 3, lvl: 8, nd: 3, frames: 8, shown: 8, shape: 'car', spot: 5, said: 'car', tap: 5, ok: true, next: 8, rev: 0, at: 1763900000000 }, 'desk game: edge round g 2 stage 2 r 3 lvl 8 nd 3 frames 8 shown 8 shape car spot 5 said car tap 5 ok true next 8 rev 0 at 1763900000000')
      await line({ game: 'edge', state: 'over', g: 2, stage: 2, ms: 83, best: 83, new: true, nstage: 3, fms: 16.67, rounds: 14, at: 9 }, 'desk game: edge over g 2 stage 2 ms 83 best 83 new true nstage 3 fms 16.67 rounds 14 at 9')
      const menu = { game: 'menu', state: 'open', cur: -1, fill: 0, tall: true, at: 1 }, edge = { game: 'edge', state: 'play', g: 1, at: 1 }
      for (const bad of [{ tiles: ['northwind'] }, { tiles: [] }, { tiles: 'x' }]) expect((await post(mk().app, { ...menu, ...bad })).status, JSON.stringify(bad)).toBe(400)
      for (const bad of [{ stage: 4 }, { nstage: 9 }, { from: 61 }, { nd: 8 }, { intro: 'yes' }]) expect((await post(mk().app, { ...edge, ...bad })).status, JSON.stringify(bad)).toBe(400)
    } finally { log.mockRestore() }
  })
  it('logs every Join the Dots picture on one line and refuses a bad one', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const line = async (body: Record<string, unknown>, text: string) => { expect((await post(mk().app, body)).status, text).toBe(204); expect(log).toHaveBeenLastCalledWith(text) }
      await line({ game: 'dots', state: 'play', g: 1, best: 0, by: 'menu', at: 5 }, 'desk game: dots play g 1 best 0 by menu at 5')
      await line({ game: 'dots', state: 'round', g: 1, k: 'start', r: 25, seed: 7, w: 396, h: 816, n: 25, at: 6 }, 'desk game: dots round g 1 k start r 25 seed 7 w 396 h 816 n 25 at 6')
      await line({ game: 'dots', state: 'round', g: 1, k: 'join', i: 3, want: 3, t: 4210, x: 120, y: 340, d: 24, r: 25, at: 1763900000000 }, 'desk game: dots round g 1 k join i 3 want 3 t 4210 x 120 y 340 d 24 r 25 at 1763900000000')
      await line({ game: 'dots', state: 'round', g: 1, k: 'error', i: 5, want: 2, t: 900, x: 80, y: 90, d: 140, r: 25, practice: true, at: 7 }, 'desk game: dots round g 1 k error i 5 want 2 t 900 x 80 y 90 d 140 r 25 practice true at 7')
      await line({ game: 'dots', state: 'over', g: 1, ms: 47312, errors: 1, n: 25, best: 47312, new: true, at: 9 }, 'desk game: dots over g 1 ms 47312 errors 1 n 25 best 47312 new true at 9')
      expect((await post(mk().app, { game: 'menu', state: 'picked', cur: -1, fill: 0, tall: true, pick: 'dots', via: 'tap', at: 3 })).status).toBe(204)
      const ok = { game: 'dots', state: 'play', g: 1, at: 1 }
      for (const bad of [{ g: -1 }, { state: 'dance' }, { state: 'over' }, { state: 'round' }, { ms: 300001 }, { k: 'tap' }, { i: 25 }, { n: 26 }, { errors: 1000 }, { seed: -1 }, { practice: 'yes' }, { by: 'pumps' }, { why: 'bored' }, { at: undefined }])
        expect((await post(mk().app, { ...ok, ...bad })).status, JSON.stringify(bad)).toBe(400)
    } finally { log.mockRestore() }
  })
  it('logs every Countdown picture on one line and refuses a bad one', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const line = async (body: Record<string, unknown>, text: string) => { expect((await post(mk().app, body)).status, text).toBe(204); expect(log).toHaveBeenLastCalledWith(text) }
      await line({ game: 'countdown', state: 'play', g: 1, daily: true, day: 20781, seed: 0, done: -1, streak: 2, run: 0, best: 41, by: 'menu', at: 5 }, 'desk game: countdown play g 1 daily true day 20781 seed 0 done -1 streak 2 run 0 best 41 by menu at 5')
      await line({ game: 'countdown', state: 'round', g: 1, k: 'start', seed: 123456, nums: [75, 50, 8, 7, 3, 2], target: 812, ops: 3, ways: 4, solve: 12, tries: 2, at: 6 }, 'desk game: countdown round g 1 k start seed 123456 nums 75/50/8/7/3/2 target 812 ops 3 ways 4 solve 12 tries 2 at 6')
      await line({ game: 'countdown', state: 'round', g: 1, k: 'step', a: 50, op: 'add', b: 8, c: 58, n: 1, t: 4210, at: 7 }, 'desk game: countdown round g 1 k step a 50 op add b 8 c 58 n 1 t 4210 at 7')
      await line({ game: 'countdown', state: 'round', g: 1, k: 'bad', a: 75, op: 'div', b: 7, t: 9000, why: 'frac', at: 8 }, 'desk game: countdown round g 1 k bad a 75 op div b 7 t 9000 why frac at 8')
      await line({ game: 'countdown', state: 'round', g: 1, k: 'undo', n: 0, t: 9900, at: 9 }, 'desk game: countdown round g 1 k undo n 0 t 9900 at 9')
      await line({ game: 'countdown', state: 'over', g: 1, daily: true, day: 20781, seed: 0, score: 10, off: 0, steps: 3, ms: 21500, streak: 3, run: 10, best: 41, new: false, at: 10 }, 'desk game: countdown over g 1 daily true day 20781 seed 0 score 10 off 0 steps 3 ms 21500 streak 3 run 10 best 41 new false at 10')
      const menu = { game: 'menu', state: 'open', cur: 7, fill: 1000, tall: true, tiles: ['rps', 'focus', 'edge', 'dots', 'countdown', 'rps', 'focus', 'edge'], at: 1 }
      expect((await post(mk().app, menu)).status).toBe(204)
      expect((await post(mk().app, { game: 'menu', state: 'picked', cur: -1, fill: 0, tall: true, pick: 'countdown', via: 'tap', at: 3 })).status).toBe(204)
      const ok = { game: 'countdown', state: 'play', g: 1, at: 1 }
      for (const bad of [{ g: -1 }, { state: 'dance' }, { state: 'over' }, { state: 'round' }, { k: 'tap' }, { op: 'pow' }, { nums: [1, 2, 3] }, { nums: [101, 1, 1, 1, 1, 1] }, { target: 1000 }, { steps: 6 }, { score: 11 }, { done: -2 }, { daily: 'yes' }, { by: 'pumps' }, { why: 'bored' }, { at: undefined }])
        expect((await post(mk().app, { ...ok, ...bad })).status, JSON.stringify(bad)).toBe(400)
    } finally { log.mockRestore() }
  })
  it('refuses a bad menu event', async () => {
    for (const bad of [{ state: 'ready' }, { cur: 8 }, { fill: 6000 }, { pick: 'northwind' }, { via: 'kick' }, { by: 'pumps' }, { why: 'a\nb' }, { fists: [1, 2] }, { path: [8] }, { tall: 'yes' }, { at: 'x' }])
      expect((await post(mk().app, { ...menuPicked, ...bad })).status, JSON.stringify(bad)).toBe(400)
  })
  it('a game started from the menu says so', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect((await post(mk().app, { ...good, state: 'ready', n: 0, pick: undefined, by: 'menu' })).status).toBe(204)
      expect((await post(mk().app, { game: 'ttt', state: 'ready', board: '.........', cur: -1, fill: 0, n: 0, by: 'menu', at: 5 })).status).toBe(204)
      expect((await post(mk().app, { game: 'c4', state: 'ready', board: B0, cur: -1, fill: 0, n: 0, g: 1, left: 300000, by: 'menu', at: 5 })).status).toBe(204)
    } finally { log.mockRestore() }
  })
  it('logs the pick at the 3rd pump and the read, each on one line', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect((await post(mk().app, good)).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk game: rps count round 1 score 0-0 n 3 pick scissors by pumps at 81234567')
      expect((await post(mk().app, { game: 'rps', state: 'reveal', round: 1, james: 0, jarvis: 1, n: 0, pick: 'scissors', his: 'paper', winner: 'jarvis', votes: [0, 9, 1, 2], window: 1, at: 81235999 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk game: rps reveal round 1 score 0-1 n 0 pick scissors his paper winner jarvis votes 0/9/1/2 window 1 at 81235999')
      expect((await post(mk().app, { game: 'rps', state: 'off', round: 2, james: 1, jarvis: 0, n: 0, why: 'busy', at: 5 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk game: rps off round 2 score 1-0 n 0 why busy at 5')
      expect((await post(mk().app, { game: 'rps', state: 'dots1', round: 0, james: 0, jarvis: 0, n: 1, at: 9 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk game: rps dots1 round 0 score 0-0 n 1 at 9')
    } finally { log.mockRestore() }
  })
  it('logs a dropped count with why, its numbers and low', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const drop = { game: 'rps', state: 'ready', round: 2, james: 1, jarvis: 0, n: 0, drop: 'gap', dn: [1, 2650, 50, 0, 100, 0, 105], low: true, at: 9 }
      expect((await post(mk().app, drop)).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk game: rps ready round 2 score 1-0 n 0 drop gap dn 1/2650/50/0/100/0/105 low true at 9')
      const { app } = mk()
      for (const b of [{ ...drop, drop: 'bored' }, { ...drop, dn: [1, 2, 3, 4, 5, 6] }, { ...drop, low: 'yes' }]) expect((await post(app, b)).status).toBe(400)
    } finally { log.mockRestore() }
  })
  it('refuses a bad event', async () => {
    const { app } = mk()
    for (const b of [{}, { ...good, game: 'northwind' }, { ...good, state: 'dance' }, { ...good, pick: 'lizard' }, { ...good, james: 3 }, { ...good, n: 4 }, { ...good, votes: [1, 2] },
      { ...good, window: 3 }, { ...good, at: 'x' }, { ...good, why: 'a\nb' }, { ...good, winner: 'nobody' }]) expect((await post(app, b)).status).toBe(400)
  })
  it('logs every noughts and crosses change on one line', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect((await post(mk().app, { game: 'ttt', state: 'ready', board: '.........', cur: -1, fill: 0, n: 0, by: 'cross', cross: [82.5, 3.1, 1.25, 1.31], at: 5 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk game: ttt ready board ......... n 0 cur -1 fill 0 by cross cross 82.5/3.1/1.25/1.31 at 5')
      expect((await post(mk().app, tttGood)).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk game: ttt think board ....X.... n 1 cur -1 fill 0 cell 4 via point move 0 tip 1.02/0.97 path 4 at 81234567')
      expect((await post(mk().app, { game: 'ttt', state: 'turn', board: 'O...X....', cur: 2, fill: 1000, n: 2, at: 7 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk game: ttt turn board O...X.... n 2 cur 2 fill 1000 at 7')
      expect((await post(mk().app, { game: 'ttt', state: 'result', board: 'XXOXO.O..', cur: -1, fill: 0, n: 6, cell: 6, winner: 'jarvis', line: [2, 4, 6], at: 9 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith('desk game: ttt result board XXOXO.O.. n 6 cur -1 fill 0 cell 6 winner jarvis line 2/4/6 at 9')
      expect((await post(mk().app, { game: 'ttt', state: 'off', board: '.........', cur: -1, fill: 0, n: 0, why: 'busy', at: 5 })).status).toBe(204)
    } finally { log.mockRestore() }
  })
  it('refuses a bad noughts and crosses event', async () => {
    const { app } = mk(), good = tttGood
    for (const b of [{ ...good, board: 'XXX' }, { ...good, state: 'count' }, { ...good, cur: 9 }, { ...good, fill: 6000 }, { ...good, n: 10 }, { ...good, cell: 9 }, { ...good, move: -1 }, { ...good, via: 'kick' },
      { ...good, winner: 'nobody' }, { ...good, line: [1, 2] }, { ...good, by: 'pumps' }, { ...good, cross: [1, 2, 3] }, { ...good, tip: ['x', 1] }, { ...good, path: Array(13).fill(0) }, { ...good, at: 'x' }, { ...good, why: 'a\nb' }]) expect((await post(app, b)).status).toBe(400)
  })
  it('logs every connect 4 change on one line', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect((await post(mk().app, { game: 'c4', state: 'ready', board: B0, cur: -1, fill: 0, n: 0, g: 1, left: 300000, by: 'thumbs', fists: [0.98, 0.02, 0.91, 0.88, 3, 4], at: 5 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith(`desk game: c4 ready board ${B0} n 0 g 1 left 300000 cur -1 fill 0 by thumbs fists 0.98/0.02/0.91/0.88/3/4 at 5`)
      expect((await post(mk().app, c4Good)).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith(`desk game: c4 think board ${B1} n 1 g 1 left 290000 cur -1 fill 0 col 3 via point move 3 how search score 12 tip 3.02 path 3 at 81234567`)
      expect((await post(mk().app, { game: 'c4', state: 'turn', board: B1, cur: 5, fill: 1000, n: 1, g: 1, left: 280000, at: 7 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith(`desk game: c4 turn board ${B1} n 1 g 1 left 280000 cur 5 fill 1000 at 7`)
      expect((await post(mk().app, { game: 'c4', state: 'result', board: B1, cur: -1, fill: 0, n: 7, g: 2, left: 100000, col: 6, via: 'tap', winner: 'james', line: [38, 39, 40, 41], at: 9 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith(`desk game: c4 result board ${B1} n 7 g 2 left 100000 cur -1 fill 0 col 6 via tap winner james line 38/39/40/41 at 9`)
      expect((await post(mk().app, { game: 'c4', state: 'result', board: B1, cur: -1, fill: 0, n: 7, g: 2, left: 99000, col: 6, winner: 'james', line: [38, 39, 40, 41], lock: 2, at: 10 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith(`desk game: c4 result board ${B1} n 7 g 2 left 99000 cur -1 fill 0 col 6 winner james line 38/39/40/41 lock 2 at 10`)
      expect((await post(mk().app, { game: 'c4', state: 'result', board: B1, cur: -1, fill: 0, n: 7, g: 2, left: 97000, col: 6, winner: 'james', line: [38, 39, 40, 41], lock: 0, at: 12 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith(`desk game: c4 result board ${B1} n 7 g 2 left 97000 cur -1 fill 0 col 6 winner james line 38/39/40/41 lock 0 at 12`)
      expect((await post(mk().app, { game: 'c4', state: 'turn', board: B1, cur: -1, fill: 0, n: 1, g: 1, left: 250000, warn: true, at: 13 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith(`desk game: c4 turn board ${B1} n 1 g 1 left 250000 cur -1 fill 0 warn true at 13`)
      expect((await post(mk().app, { game: 'c4', state: 'over', board: B1, cur: -1, fill: 0, n: 1, g: 1, left: 0, why: 'time', at: 9 })).status).toBe(204)
      expect(log).toHaveBeenLastCalledWith(`desk game: c4 over board ${B1} n 1 g 1 left 0 cur -1 fill 0 why time at 9`)
      expect((await post(mk().app, { game: 'c4', state: 'off', board: B0, cur: -1, fill: 0, n: 0, g: 1, left: 5, why: 'busy', at: 5 })).status).toBe(204)
    } finally { log.mockRestore() }
  })
  it('refuses a bad connect 4 event', async () => {
    const { app } = mk(), good = c4Good
    for (const b of [{ ...good, board: 'XXX' }, { ...good, board: '.........' }, { ...good, state: 'count' }, { ...good, cur: 7 }, { ...good, fill: 6000 }, { ...good, n: 43 }, { ...good, g: 100 }, { ...good, left: 300001 },
      { ...good, col: 7 }, { ...good, move: -1 }, { ...good, via: 'kick' }, { ...good, how: 'luck' }, { ...good, score: 1.5 }, { ...good, winner: 'nobody' }, { ...good, line: [1, 2, 3] }, { ...good, lock: 4 }, { ...good, lock: -1 }, { ...good, lock: 1.5 }, { ...good, lock: '3' }, { ...good, warn: 'yes' }, { ...good, warn: 1 }, { ...good, by: 'cross' }, { ...good, why: 'a\nb' },
      { ...good, fists: [1, 2] }, { ...good, tip: 'x' }, { ...good, path: Array(13).fill(0) }, { ...good, at: 'x' }]) expect((await post(app, b)).status).toBe(400)
  })
  it('403 when the caller is not allowed', async () => { expect((await post(mk({ allowed: () => false }).app, good)).status).toBe(403) })
})

describe('/api/desk/cooking (the face reads the saved recipe and sends his taps)', () => {
  const recipe = buildRecipe({ title: 'Pesto', ingredients: [{ id: 'basil', item: 'basil', qty: '50 g', kcal: 100, proteinG: 4 }, { id: 'garlic', item: 'garlic', qty: '1', kcal: 5, proteinG: 0 }], slides: [{ text: 'Blend' }, { text: 'Boil', timer: { name: 'Pasta', seconds: 600 } }, { text: 'Toss' }] }, 2)
  const post = async (app: ReturnType<typeof mk>['app'], body: unknown) => { const r = await app.request('/api/desk/cooking', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() } }
  it('403 when not allowed; status has cook null with no recipe', async () => {
    expect((await post(mk({ allowed: () => false }).app, { op: 'stop' })).status).toBe(403)
    expect((await mk().get('/api/desk/status')).body.cook).toBeNull()
  })
  it('a tap ticks and unticks an ingredient, moves the step, and Done cooking clears it', async () => {
    const r = mk()
    saveCook(r.db, newCook(recipe, NOW, 'abc'))
    expect((await post(r.app, { op: 'got', i: 1 })).body.cook.got).toEqual([1])
    expect((await post(r.app, { op: 'got', i: 1 })).body.cook.got).toEqual([])
    expect((await post(r.app, { op: 'step', i: 1 })).body.cook).toMatchObject({ step: 1, started: true }) // a tap on Next: his next "next" goes on from the screen
    expect((await post(r.app, { op: 'step', i: 7 })).body.cook.step).toBe(1) // out of range: unchanged
    saveCook(r.db, { ...newCook(recipe, NOW, 'abc'), missing: { ids: ['basil'], line: 'q', tries: 0 } })
    expect((await post(r.app, { op: 'step', i: 0 })).body.cook.missing).toBeDefined() // same step: the question stays
    expect((await post(r.app, { op: 'step', i: 1 })).body.cook.missing).toBeUndefined() // moved on: the held question is gone
    expect((await post(r.app, { op: 'bogus' })).status).toBe(400)
    expect((await r.get('/api/desk/status')).body.cook.step).toBe(1) // saved: a reloaded face sees it
    expect((await post(r.app, { op: 'stop' })).body).toEqual({ cook: null })
    expect((await r.get('/api/desk/status')).body.cook).toBeNull()
  })
})

describe('/api/desk/cooking ops (v2)', () => {
  const ing = (item: string, kcal: number, proteinG: number) => ({ id: item.toLowerCase().replace(/[^a-z0-9]+/g, '-'), item, qty: '1', kcal, proteinG })
  const recipe = buildRecipe({ title: 'Curry', ingredients: [ing('chicken', 984, 52), ing('rice', 984, 52)], slides: [
    { text: 'Boil the rice', timer: { name: 'Rice', seconds: 600 } }, { text: 'While it boils, chop:', items: [{ item: 'onion', how: 'diced' }, { item: 'garlic', how: '' }], during: 'Rice' }, { text: 'Serve' }] }, 2)
  const post = async (app: ReturnType<typeof mk>['app'], body: unknown) => { const r = await app.request('/api/desk/cooking', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() } }
  const seed = (o: object = {}) => { const r = mk({ cookAlert: undefined }); saveCook(r.db, { ...newCook(recipe, NOW, 'c1'), ...o }); return r }

  it('status and GET cooking carry Hub now; a v1 row is migrated', async () => {
    const r = seed()
    expect((await r.get('/api/desk/status')).body.cook).toMatchObject({ v: 2, now: Date.parse(NOW) })
    expect((await r.get('/api/desk/cooking')).body.cook).toMatchObject({ id: 'c1', now: Date.parse(NOW) })
  })
  it('tick toggles an item only on the current slide that has it', async () => {
    const r = seed({ step: 2, reached: 2 })
    expect((await post(r.app, { op: 'tick', i: 2, j: 1 })).body.cook.ticks).toEqual({ '2': [1] })
    expect((await post(r.app, { op: 'tick', i: 2, j: 1 })).body.cook.ticks).toEqual({ '2': [] })
    expect((await post(r.app, { op: 'tick', i: 1, j: 0 })).body.cook.ticks).toEqual({}) // not the current slide
    expect((await post(r.app, { op: 'tick', i: 2, j: 5 })).body.cook.ticks).toEqual({}) // no such item
  })
  it('timer starts the current slide timer; on another slide it changes nothing; timerStop cancels it', async () => {
    const r = seed({ step: 1, reached: 1 })
    expect((await post(r.app, { op: 'timer', i: 2 })).body.cook.timers).toEqual([])
    const t = (await post(r.app, { op: 'timer', i: 1 })).body.cook.timers
    expect(t).toMatchObject([{ name: 'Rice', seconds: 600, slide: 1, endsAt: Date.parse(NOW) + 600_000 }])
    expect((await post(r.app, { op: 'timerStop', name: 'Rice' })).body.cook.timers).toEqual([])
  })
  it('finish opens the split; split takes 0.5, 0.6, 0.7 and nothing else; log writes once and the alert fires once', async () => {
    let alerts = 0; const r = mk({ cookAlert: () => { alerts++ } }); saveCook(r.db, { ...newCook(recipe, NOW, 'c1'), step: 3, reached: 3 })
    expect((await post(r.app, { op: 'split', v: 0.6 })).body.cook.split).toBe(0.5) // not at split yet
    expect((await post(r.app, { op: 'finish' })).body.cook.stage).toBe('split')
    expect((await post(r.app, { op: 'split', v: 0.9 })).body.cook.split).toBe(0.5)
    expect((await post(r.app, { op: 'split', v: 0.6 })).body.cook.split).toBe(0.6)
    expect((await post(r.app, { op: 'log' })).body.cook).toMatchObject({ stage: 'logged', logged: { kcal: 1181, proteinG: 62 } })
    expect((await post(r.app, { op: 'log' })).body.cook.stage).toBe('logged')
    const rows = r.db.prepare("SELECT kcal FROM logs WHERE kind = 'meal'").all()
    expect(rows).toHaveLength(1); expect(alerts).toBe(1)
  })
  it('skip clears the cook only at the split screen; stop always clears', async () => {
    const r = seed(); expect((await post(r.app, { op: 'skip' })).body.cook).not.toBeNull()
    expect((await post(r.app, { op: 'stop' })).body).toEqual({ cook: null })
  })
  it('the photo route: 404 with no photo, the bytes with one, 404 for a file outside the folder', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'desk-cook-'))
    const r = mk({ cookDir: dir } as Partial<Deps>); saveCook(r.db, newCook(recipe, NOW, 'c1'))
    expect((await r.app.request('/api/desk/cooking/photo')).status).toBe(404)
    const file = join(dir, 'c1.jpg'); writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32)]))
    saveCook(r.db, { ...newCook({ ...recipe, photo: { url: 'https://a.example/x.jpg', page: 'https://a.example', file } }, NOW, 'c1') })
    const ok = await r.app.request('/api/desk/cooking/photo'); expect(ok.status).toBe(200); expect(ok.headers.get('content-type')).toBe('image/jpeg')
    saveCook(r.db, { ...newCook({ ...recipe, photo: { url: 'https://a.example/x.jpg', page: 'https://a.example', file: '/etc/passwd' } }, NOW, 'c1') })
    expect((await r.app.request('/api/desk/cooking/photo')).status).toBe(404)
    rmSync(dir, { recursive: true, force: true })
  })
})
