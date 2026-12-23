import { describe, expect, it } from 'vitest'
import { answerBubble, bubbleTick } from '../src/bubbles.js'
import { openDb } from '../src/db.js'
import { createDeskApi } from '../src/deskApi.js'
import { createStore } from '../src/store.js'

const NOW = '2026-12-01T12:00:00.000Z'
const ahead = (m: number) => new Date(Date.parse(NOW) + m * 60_000).toISOString()
function mk(clock = { t: NOW }) {
  const store = createStore(openDb(':memory:'))
  store.setSetting('water_goal_ml', '2500'); store.setSetting('desk_last_seen', NOW)
  const app = createDeskApi(store, { allowed: () => true, now: () => clock.t })
  const post = (path: string, body?: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const status = async () => (await app.request('/api/desk/status')).json() as Promise<any>
  const tick = () => bubbleTick(store, clock.t, { events: async () => [], talkOpen: () => false })
  return { store, app, post, status, tick, clock }
}
const waterRows = (s: ReturnType<typeof createStore>) => s.db.prepare("SELECT value FROM logs WHERE kind = 'water'").all()

describe('desk presence', () => {
  it('"seen" writes desk_last_seen; away and greet do not', async () => {
    const r = mk(); r.store.setSetting('desk_last_seen', '')
    await r.post('/api/desk/presence', { kind: 'away' })
    expect(r.store.getSetting('desk_last_seen', '')).toBe('')
    expect((await r.post('/api/desk/presence', { kind: 'seen', who: false, score: 0.9 })).status).toBe(204) // a stranger is not Robin at the desk
    expect(r.store.getSetting('desk_last_seen', '')).toBe('')
    await r.post('/api/desk/presence', { kind: 'seen', who: null, score: 0.93 }); expect(r.store.getSetting('desk_last_seen', '')).toBe('') // who null with face ID on = still deciding: does not count (review r4: a fresh enrolment's pending window)
    await r.post('/api/desk/who', { off: true }); await r.post('/api/desk/presence', { kind: 'seen', who: null, score: 0.93 }); expect(r.store.getSetting('desk_last_seen', '')).toBe('') // an earlier off report is not remembered
    await r.post('/api/desk/presence', { kind: 'seen', who: null, id: false, score: 0.93 }) // live: face ID off (nobody enrolled), the report says so: any face counts
    expect(r.store.getSetting('desk_last_seen', '')).toBe(NOW)
    await r.post('/api/desk/presence', { kind: 'away' }); expect(r.store.getSetting('desk_last_seen', '')).toBe('')
    await r.post('/api/desk/presence', { kind: 'seen', who: null, score: 0.9 }); await r.post('/api/desk/presence', { kind: 'seen', who: false, score: 0.9 })
    expect(r.store.getSetting('desk_last_seen', '')).toBe('') // a later stranger decision clears it
    // face ID on: an unnamed face no longer counts; a named one does; a stranger decision clears it
    await r.post('/api/desk/who', { name: 'Robin', score: 0.8, tries: 1 }); expect(r.store.getSetting('desk_last_seen', '')).toBe(NOW)
    await r.post('/api/desk/presence', { kind: 'away' })
    await r.post('/api/desk/presence', { kind: 'seen', who: null, id: false, score: 0.9 }); expect(r.store.getSetting('desk_last_seen', '')).toBe(NOW)
    await r.post('/api/desk/presence', { kind: 'seen', who: null, score: 0.9 }); expect(r.store.getSetting('desk_last_seen', '')).toBe('') // review r5: a pending face after an off-mode sighting clears it
    await r.post('/api/desk/presence', { kind: 'seen', who: 'Robin', score: 0.9 }); expect(r.store.getSetting('desk_last_seen', '')).toBe(NOW)
    await r.post('/api/desk/who', { name: null, score: 0.2, tries: 3 }); expect(r.store.getSetting('desk_last_seen', '')).toBe('')
    await r.post('/api/desk/presence', { kind: 'seen', who: null, id: false, score: 0.9 }); expect(r.store.getSetting('desk_last_seen', '')).toBe(NOW) // off again: any face
    const res = await r.post('/api/desk/presence', { kind: 'seen', who: 'Robin', score: 0.9 })
    expect(res.status).toBe(204)
    expect(r.store.getSetting('desk_last_seen', '')).toBe(NOW)
    await r.post('/api/desk/presence', { kind: 'away' })
    expect(r.store.getSetting('desk_last_seen', '')).toBe('') // away clears it
  })
})

describe('desk status bubble', () => {
  it('none when nothing is made; the live one with its action flag after a tick; gone after 10 min', async () => {
    const r = mk()
    expect((await r.status()).bubble).toBeNull()
    await r.tick()
    const b = (await r.status()).bubble
    expect(b).toMatchObject({ kind: 'water', action: true, text: expect.any(String) })
    r.clock.t = ahead(11)
    expect((await r.status()).bubble).toBeNull()
  })
  it('an answered bubble no longer shows', async () => {
    const r = mk(); await r.tick()
    const id = (await r.status()).bubble.id
    await r.post(`/api/desk/bubble/${id}/answer`, { answer: 'no' })
    expect((await r.status()).bubble).toBeNull()
  })
  it('bubbles off: the old worried meeting event comes back, no bubble', async () => {
    const store = createStore(openDb(':memory:'))
    const events = async () => [{ id: 'abc', title: 'Standup', start: ahead(9), end: ahead(30), allDay: false }]
    const app = createDeskApi(store, { allowed: () => true, now: () => NOW, events })
    const on = await (await app.request('/api/desk/status?since=0')).json() as any
    expect(on.events).toEqual([]) // with bubbles on, the meeting bubble carries it
    store.setSetting('bubbles', 'off')
    const off = await (await app.request('/api/desk/status?since=0')).json() as any
    expect(off.events).toEqual([{ key: 'meeting:abc', mood: 'worried', text: 'Standup at 12:09' }])
  })
})

describe('desk bubble routes', () => {
  it('shown: sets shown_at once; unknown id 404', async () => {
    const r = mk(); await r.tick()
    const id = (await r.status()).bubble.id
    expect((await r.post(`/api/desk/bubble/${id}/shown`)).status).toBe(204)
    r.clock.t = ahead(3)
    await r.post(`/api/desk/bubble/${id}/shown`)
    expect(r.store.db.prepare('SELECT shown_at FROM bubbles WHERE id = ?').get(id)).toEqual({ shown_at: NOW })
    expect((await r.post('/api/desk/bubble/999/shown')).status).toBe(404)
  })
  it('Yes: logs one glass, returns the desk line; a second Yes does nothing', async () => {
    const r = mk(); await r.tick()
    const id = (await r.status()).bubble.id
    const a = await r.post(`/api/desk/bubble/${id}/answer`, { answer: 'yes' })
    expect(a.status).toBe(200)
    expect(await a.json()).toMatchObject({ ok: true, line: 'Logged a glass' })
    const again = await r.post(`/api/desk/bubble/${id}/answer`, { answer: 'yes' })
    expect(again.status).toBe(409)
    expect(waterRows(r.store)).toHaveLength(1)
  })
  it('Not now: "OK, not today.", nothing logged; then Yes does nothing', async () => {
    const r = mk(); await r.tick()
    const id = (await r.status()).bubble.id
    expect(await (await r.post(`/api/desk/bubble/${id}/answer`, { answer: 'no' })).json()).toMatchObject({ ok: true, line: 'OK, not today.' })
    expect((await r.post(`/api/desk/bubble/${id}/answer`, { answer: 'yes' })).status).toBe(409)
    expect(waterRows(r.store)).toEqual([])
  })
  it('after 10 min the desk answer is 410 and logs nothing, though the app button still has its 30 min', async () => {
    const r = mk(); await r.tick()
    const id = (await r.status()).bubble.id
    r.clock.t = ahead(11)
    expect((await r.post(`/api/desk/bubble/${id}/answer`, { answer: 'yes' })).status).toBe(410)
    expect(waterRows(r.store)).toEqual([])
    const pid = (r.store.db.prepare('SELECT proposal_id FROM bubbles').get() as { proposal_id: number }).proposal_id
    const { runProposal } = await import('../src/proposals.js')
    expect(runProposal(r.store, pid, ahead(11)).status).toBe('ok')
  })
  it('a bad answer or a comment bubble (no proposal) is 400', async () => {
    const r = mk(); await r.tick()
    const id = (await r.status()).bubble.id
    expect((await r.post(`/api/desk/bubble/${id}/answer`, { answer: 'maybe' })).status).toBe(400)
    r.store.db.prepare('UPDATE bubbles SET proposal_id = NULL').run()
    expect((await r.post(`/api/desk/bubble/${id}/answer`, { answer: 'yes' })).status).toBe(400)
  })
})

describe('desk tap and voice take the same server path', () => {
  it('same path: a desk Yes and a voice yes leave the same water row and the same bubble outcome', async () => {
    const outcome = (st: ReturnType<typeof createStore>) => st.db.prepare('SELECT outcome, proposal_id IS NOT NULL AS p FROM bubbles ORDER BY id').all()
    const a = mk(); await a.tick()
    await a.post(`/api/desk/bubble/${(await a.status()).bubble.id}/answer`, { answer: 'yes' })
    const b = mk(); await b.tick(); await b.post(`/api/desk/bubble/${(await b.status()).bubble.id}/shown`)
    expect(answerBubble(b.store, 'yes', NOW)).toBeTruthy()
    expect(waterRows(a.store)).toEqual(waterRows(b.store)); expect(waterRows(a.store)).toHaveLength(1)
    expect(outcome(a.store)).toEqual(outcome(b.store))
  })
})

describe('one validity check (review round 1, item 5)', () => {
  it('status carries expiresAt; bubbles=off hides a live row and refuses the tap and the voice', async () => {
    const r = mk(); await r.tick()
    const b = (await r.status()).bubble
    expect(b.expiresAt).toBe(ahead(10))
    r.store.setSetting('bubbles', 'off')
    expect((await r.status()).bubble).toBeNull()
    expect((await r.post(`/api/desk/bubble/${b.id}/shown`)).status).toBe(204)
    expect((await r.post(`/api/desk/bubble/${b.id}/answer`, { answer: 'yes' })).status).toBe(410)
    expect(answerBubble(r.store, 'yes', NOW)).toBeNull()
    expect(waterRows(r.store)).toHaveLength(0)
    r.store.setSetting('bubbles', 'on')
    expect((await r.post(`/api/desk/bubble/${b.id}/answer`, { answer: 'yes' })).status).toBe(200)
  })
  it('an expired row is refused by the tap and the voice alike', async () => {
    const r = mk(); await r.tick()
    const id = (await r.status()).bubble.id
    await r.post(`/api/desk/bubble/${id}/shown`)
    r.clock.t = ahead(11)
    expect((await r.post(`/api/desk/bubble/${id}/answer`, { answer: 'yes' })).status).toBe(410)
    expect(answerBubble(r.store, 'yes', r.clock.t)).toBeNull()
  })
  it('review r6: a face still being identified hides a bubble already showing', async () => {
    const r = mk()
    await r.tick(); expect((await r.status()).bubble).not.toBeNull()
    await r.post('/api/desk/presence', { kind: 'seen', who: null, id: true, score: 0.9 })
    expect((await r.status()).bubble).toBeNull()
  })
  it('review r3: a stranger at the desk hides a bubble already showing', async () => {
    const r = mk()
    await r.post('/api/desk/who', { off: true })
    await r.tick()
    expect((await r.status()).bubble).not.toBeNull()
    await r.post('/api/desk/presence', { kind: 'seen', who: false, score: 0.9 })
    expect((await r.status()).bubble).toBeNull()
  })
})

